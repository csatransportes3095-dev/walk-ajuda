$ErrorActionPreference = 'Stop'
$tokens = $null
$errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot 'H2AdsWorker.ps1'), [ref]$tokens, [ref]$errors)
if ($errors.Count) { throw ($errors | Out-String) }
foreach ($name in @('Get-H2AdsSnapshotQueueCandidates','Invoke-H2AdsSnapshotQueueRound','Queue-H2AdsProfileSnapshot')) {
  $definition = $ast.Find({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name }, $true)
  if (!$definition) { throw "Missing function $name" }
  . ([scriptblock]::Create($definition.Extent.Text))
}
function Assert-True($value,$message) { if (!$value) { throw $message } }
$root = Join-Path ([IO.Path]::GetTempPath()) ('h2ads-queue-test-'+[guid]::NewGuid().ToString('N'))
$SnapshotQueueDirectory = Join-Path $root 'queue'
$ProfilesDirectory = Join-Path $root 'profiles'
$script:calls = New-Object 'System.Collections.Generic.List[int]'
$script:reject = @{}
$script:busyProfiles = @{}
$script:deleting = $false
$script:onSend = $null
function Start-H2AdsSnapshotQueueWorker { }
function Test-H2AdsSnapshotUpdateActive { return $false }
function Test-H2AdsSnapshotTarActive { return $false }
$script:timeoutProfiles = @{}
function Test-H2AdsDeletionPriority { return $script:deleting }
function Test-H2AdsProfileBusy([string]$ProfileDirectory) {
  return $script:busyProfiles.ContainsKey([int]([IO.Path]::GetFileName($ProfileDirectory) -replace '^instance-',''))
}
function Start-Sleep { param([int]$Seconds) }
function Send-H2AdsProfileSnapshot([object]$Config,[int]$InstanceId) {
  $script:calls.Add($InstanceId)
  if ($script:timeoutProfiles.ContainsKey($InstanceId)) { throw 'snapshot_compression_timeout' }
  if ($script:reject.ContainsKey($InstanceId)) { throw 'assignment_rejected' }
  if ($script:onSend) { & $script:onSend $InstanceId }
  return $true
}
function Get-H2AdsSnapshotFailureCode($ErrorRecord) { return $ErrorRecord.Exception.Message }
function New-Pending([int]$id,[int]$age,[string]$suffix='fixture') {
  $p = Join-Path $SnapshotQueueDirectory "20261214000000-instance-$id-$suffix.pending"
  [string]$id | Set-Content -LiteralPath $p -Encoding ASCII -NoNewline
  (Get-Item -LiteralPath $p).LastWriteTimeUtc = [DateTime]::UtcNow.AddMinutes(-$age)
  return $p
}
function Set-Failure([int]$id,[string]$reason,[int]$age) {
  $p = Join-Path $SnapshotQueueDirectory "instance-$id.last-error.txt"
  $reason | Set-Content -LiteralPath $p -Encoding UTF8 -NoNewline
  (Get-Item -LiteralPath $p).LastWriteTimeUtc = [DateTime]::UtcNow.AddMinutes(-$age)
}
try {
  New-Item -ItemType Directory -Path $SnapshotQueueDirectory,$ProfilesDirectory -Force | Out-Null
  # More than eight oldest entries are ineligible. None may block newer valid entries.
  foreach ($id in 1..12) {
    New-Pending $id 120 | Out-Null
    Set-Failure $id 'assignment_rejected' 1
  }
  $legacy = New-Pending 13 120
  Set-Failure 13 'O servidor remoto retornou um erro: (409) Conflito.' 1
  $busyMarker = New-Pending 14 0
  $script:busyProfiles[14] = $true
  $collision = New-Pending 15 120
  'keep-working' | Set-Content -LiteralPath "$collision.working"
  $good = New-Pending 16 120
  $duplicate = New-Pending 16 0 'other'
  $good2 = New-Pending 17 2
  $sentinel = Join-Path $ProfilesDirectory 'cookie-sentinel'
  'preserve' | Set-Content -LiteralPath $sentinel
  Invoke-H2AdsSnapshotQueueRound @{}
  Assert-True ($script:calls.Count -eq 2) 'Only eligible distinct profiles should upload'
  Assert-True (($script:calls -join ',') -eq '16,17') 'Newest request per profile must win over older eligible work'
  Assert-True (!(Test-Path -LiteralPath $good2)) 'Successful request should be acknowledged'
  Assert-True (!(Test-Path -LiteralPath $good) -and !(Test-Path -LiteralPath $duplicate)) 'Only confirmed snapshot may acknowledge covered duplicate markers'
  Assert-True (Test-Path -LiteralPath $legacy) 'Legacy 409 evidence must remain'
  Assert-True (Test-Path -LiteralPath $busyMarker) 'Busy profile request must remain'
  Assert-True ((Get-Content -LiteralPath "$collision.working" -Raw).Trim() -eq 'keep-working') 'Working marker overwritten'
  Assert-True ((Get-Content -LiteralPath $sentinel -Raw).Trim() -eq 'preserve') 'Profile data was modified'
  # Expired rejects get a bounded fair retry, then the next batch advances.
  foreach ($id in 1..12) { Set-Failure $id 'assignment_rejected' 60; $script:reject[$id]=$true }
  $script:calls.Clear()
  Invoke-H2AdsSnapshotQueueRound @{}
  Assert-True ($script:calls.Count -eq 8) 'At most eight distinct attempts per round'
  $first = $script:calls.ToArray()
  $script:calls.Clear()
  Invoke-H2AdsSnapshotQueueRound @{}
  Assert-True (@($script:calls | Where-Object { $_ -in $first }).Count -eq 0) 'Rejected first batch immediately retried'
  foreach ($id in 1..12) {
    Assert-True (@(Get-ChildItem -LiteralPath $SnapshotQueueDirectory -Filter "*-instance-$id-*.pending").Count -eq 1) 'Rejected pending marker lost'
  }
  # Independent ordering fixture: a recent close during an upload jumps ahead
  # at the next opportunity; an open profile remains untouched.
  Get-ChildItem -LiteralPath $SnapshotQueueDirectory -File | Remove-Item -Force
  $script:calls.Clear()
  $script:reject.Clear()
  $script:busyProfiles.Clear()
  $old = New-Pending 101 90 'old'
  $recent = New-Pending 101 2 'recent'
  $middle = New-Pending 102 5
  $ancient = New-Pending 103 120
  $open = New-Pending 105 0
  $script:busyProfiles[105] = $true
  $script:newSame = $null
  $script:onSend = {
    param($sent)
    if ($sent -eq 101) {
      $script:newSame = New-Pending 101 0 'during-upload'
      New-Pending 104 0 'new-close' | Out-Null
    }
  }
  Invoke-H2AdsSnapshotQueueRound @{}
  Assert-True (($script:calls -join ',') -eq '101,104,102,103') 'Newest first, including a new close during upload; no duplicate upload in a round'
  Assert-True (Test-Path -LiteralPath $script:newSame) 'New same-profile marker was acknowledged incorrectly'
  Assert-True (!(Test-Path -LiteralPath $old) -and !(Test-Path -LiteralPath $recent)) 'Covered duplicate markers not acknowledged'
  Assert-True (Test-Path -LiteralPath $open) 'Open profile must not be compressed or acknowledged'
  $script:onSend = $null
  $script:busyProfiles.Clear()
  $script:calls.Clear()
  Invoke-H2AdsSnapshotQueueRound @{}
  Assert-True ($script:calls.Count -eq 2 -and $script:calls.Contains(105) -and $script:calls.Contains(101)) 'Previously open and newly queued profiles must advance'
  # A recently requested rejected assignment must not bypass its cooldown.
  $rejectedOld = New-Pending 106 120
  $rejectedNew = New-Pending 106 0 'new'
  Set-Failure 106 'assignment_rejected' 1
  $validOld = New-Pending 107 90
  $script:calls.Clear()
  Invoke-H2AdsSnapshotQueueRound @{}
  Assert-True (($script:calls -join ',') -eq '107') 'Recent use bypassed assignment cooldown'
  Assert-True ((Test-Path -LiteralPath $rejectedOld) -and (Test-Path -LiteralPath $rejectedNew)) 'Rejected duplicate markers lost'
  Set-Failure 106 'assignment_rejected' 60
  $script:reject[106] = $true
  Invoke-H2AdsSnapshotQueueRound @{}
  Assert-True ((Test-Path -LiteralPath $rejectedOld) -and (Test-Path -LiteralPath $rejectedNew)) 'Upload failure must preserve all markers'
  # Only a confirmed explicit close creates a fresh priority marker.
  $fallback = New-Pending 108 120
  Queue-H2AdsProfileSnapshot 108
  Assert-True (@(Get-ChildItem -LiteralPath $SnapshotQueueDirectory -Filter '*-instance-108-*.pending').Count -eq 1) 'Recovery scan multiplied requests'
  Queue-H2AdsProfileSnapshot 108 -RecentClose
  Assert-True (@(Get-ChildItem -LiteralPath $SnapshotQueueDirectory -Filter '*-instance-108-*.pending').Count -eq 2) 'Explicit close did not refresh priority'
  Assert-True (Test-Path -LiteralPath $fallback) 'Explicit close overwrote existing marker'
  # Compression timeout retains the marker, defers retry, and advances the queue.
  Get-ChildItem -LiteralPath $SnapshotQueueDirectory -File | Remove-Item -Force
  $script:reject.Clear()
  $script:calls.Clear()
  $slow = New-Pending 201 0
  $next = New-Pending 202 2
  $script:timeoutProfiles[201] = $true
  Invoke-H2AdsSnapshotQueueRound @{}
  Assert-True (($script:calls -join ',') -eq '201,202') 'Timeout must not retry three times or block the next profile'
  Assert-True (Test-Path -LiteralPath $slow) 'Timed out marker lost'
  Assert-True (!(Test-Path -LiteralPath $next)) 'Next profile not acknowledged'
  Assert-True ((Get-Content -Raw (Join-Path $SnapshotQueueDirectory 'instance-201.last-error.txt')) -eq 'snapshot_compression_timeout') 'Timeout diagnostic missing'
  $script:calls.Clear()
  Invoke-H2AdsSnapshotQueueRound @{}
  Assert-True ($script:calls.Count -eq 0) 'Timeout cooldown bypassed'
  Assert-True ((Get-Content -LiteralPath $sentinel -Raw).Trim() -eq 'preserve') 'Profile modified'
  # Deletion priority is unchanged.
  $script:deleting=$true
  $script:calls.Clear()
  New-Pending 99 1 | Out-Null
  Invoke-H2AdsSnapshotQueueRound @{}
  Assert-True ($script:calls.Count -eq 0) 'Deletion priority violated'
  # Native deadline test uses a disposable PowerShell process, never a real profile.
  foreach ($name in @('Wait-H2AdsSnapshotCompressor','Get-H2AdsSnapshotTarInstanceId')) {
    $definition = $ast.Find({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name }, $true)
    Assert-True ($null -ne $definition) "Missing $name"
    . ([scriptblock]::Create($definition.Extent.Text))
  }
  $child = Start-Process -FilePath powershell.exe -ArgumentList '-NoProfile -NonInteractive -Command Start-Sleep -Seconds 60' -PassThru -WindowStyle Hidden
  try {
    $null = $child.Handle
    $timedOut = $false
    try { Wait-H2AdsSnapshotCompressor $child 250 | Out-Null } catch { $timedOut = $_.Exception.Message -eq 'snapshot_compression_timeout' }
    Assert-True $timedOut 'Native deadline did not report timeout'
    Assert-True $child.HasExited 'Timed out process survived'
  } finally {
    if (!$child.HasExited) { $child.Kill(); $child.WaitForExit() }
    $child.Dispose()
  }
  $archive = Join-Path $env:TEMP 'h2ads-profile-201-0123456789abcdef0123456789abcdef.tar.gz'
  $profile = Join-Path $ProfilesDirectory 'instance-201'
  $native = [pscustomobject]@{ Name='tar.exe'; CommandLine=('tar.exe -czf "'+$archive+'" -C "'+$profile+'" .') }
  Assert-True ((Get-H2AdsSnapshotTarInstanceId $native) -eq '201') 'Owned tar identity not recognized'
  $native.CommandLine = $native.CommandLine.Replace('instance-201','instance-202')
  Assert-True (!(Get-H2AdsSnapshotTarInstanceId $native)) 'Unrelated profile accepted'
  Write-Host 'Snapshot queue fairness tests passed'
} finally {
  Remove-Item -LiteralPath $root -Recurse -Force
}
