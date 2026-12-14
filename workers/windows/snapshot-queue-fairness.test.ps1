$ErrorActionPreference = 'Stop'
$tokens = $null
$errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot 'H2AdsWorker.ps1'), [ref]$tokens, [ref]$errors)
if ($errors.Count) { throw ($errors | Out-String) }
foreach ($name in @('Get-H2AdsSnapshotQueueCandidates','Invoke-H2AdsSnapshotQueueRound')) {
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
function Test-H2AdsDeletionPriority { return $script:deleting }
function Test-H2AdsProfileBusy([string]$ProfileDirectory) {
  return $script:busyProfiles.ContainsKey([int]([IO.Path]::GetFileName($ProfileDirectory) -replace '^instance-',''))
}
function Start-Sleep { param([int]$Seconds) }
function Send-H2AdsProfileSnapshot([object]$Config,[int]$InstanceId) {
  $script:calls.Add($InstanceId)
  if ($script:reject.ContainsKey($InstanceId)) { throw 'assignment_rejected' }
  return $true
}
function Get-H2AdsSnapshotFailureCode($ErrorRecord) { return 'assignment_rejected' }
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
  $busyMarker = New-Pending 14 120
  $script:busyProfiles[14] = $true
  $collision = New-Pending 15 120
  'keep-working' | Set-Content -LiteralPath "$collision.working"
  $good = New-Pending 16 1
  $duplicate = New-Pending 16 1 'other'
  $good2 = New-Pending 17 1
  $sentinel = Join-Path $ProfilesDirectory 'cookie-sentinel'
  'preserve' | Set-Content -LiteralPath $sentinel
  Invoke-H2AdsSnapshotQueueRound @{}
  Assert-True ($script:calls.Count -eq 2) 'Only eligible distinct profiles should upload'
  Assert-True ($script:calls.Contains(16) -and $script:calls.Contains(17)) 'New valid work was starved'
  Assert-True (!(Test-Path -LiteralPath $good2)) 'Successful request should be acknowledged'
  Assert-True ((Test-Path -LiteralPath $good) -xor (Test-Path -LiteralPath $duplicate)) 'One duplicate must remain untouched'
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
  # Deletion priority is unchanged.
  $script:deleting=$true
  $script:calls.Clear()
  New-Pending 99 1 | Out-Null
  Invoke-H2AdsSnapshotQueueRound @{}
  Assert-True ($script:calls.Count -eq 0) 'Deletion priority violated'
  Write-Host 'Snapshot queue fairness tests passed'
} finally {
  Remove-Item -LiteralPath $root -Recurse -Force
}
