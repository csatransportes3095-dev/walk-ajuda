$ErrorActionPreference = 'Stop'
$tokens = $null
$errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot 'H2AdsWorker.ps1'), [ref]$tokens, [ref]$errors)
if ($errors.Count) { throw ($errors | Out-String) }
foreach ($name in @('Test-H2AdsRecordedProcessGone','Repair-H2AdsOrphanSession','Get-H2AdsOwnedCloseProcess','Invoke-H2AdsSessionReconciliation','Test-H2AdsProfileHasBrowserData','Install-H2AdsRestoredProfile','New-H2AdsWorkerTaskPrincipal','Assert-H2AdsStandardRuntime','Start-InstalledWorker')) {
  $definition = $ast.Find({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name }, $true)
  if (!$definition) { throw "Missing function $name" }
  . ([scriptblock]::Create($definition.Extent.Text))
}
function Assert-True($value, $message) { if (!$value) { throw $message } }
function Get-CimInstance { param($ClassName,$Filter,$ErrorAction) return $script:fakeProcess }
function Test-H2AdsProfileChromeBusy($ProfileDirectory) { return $script:busy }
function Test-H2AdsProfileBusy($ProfileDirectory) { return $script:busy }
$boot = [DateTimeOffset]::UtcNow.AddMinutes(-10)
$old = $boot.AddHours(-1)
$script:fakeProcess = [pscustomobject]@{Name='node.exe';CreationDate=$boot.AddMinutes(1).LocalDateTime}
Assert-True (Test-H2AdsRecordedProcessGone 123 $old 'node.exe' $boot) 'Preboot PID must be stale'
Assert-True (!(Test-H2AdsRecordedProcessGone 123 $boot.AddMinutes(2) 'node.exe' $boot)) 'Live same-boot PID must not be stale'
$script:fakeProcess = [pscustomobject]@{Name='node.exe';CreationDate=$null}
Assert-True (!(Test-H2AdsRecordedProcessGone 123 $boot.AddMinutes(2) 'node.exe' $boot)) 'Unknown creation time must fail closed'
$ProfilesDirectory = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString())
$profile = Join-Path $ProfilesDirectory 'instance-1'
New-Item -ItemType Directory -Path $profile -Force | Out-Null
try {
  $session = Join-Path $profile 'h2ads-browser-session.json'
  $lock = Join-Path $profile 'h2ads-session-runner.lock'
  $cookie = Join-Path $profile 'cookie-sentinel'
  @{instanceId=1;nodePid=123;browserPid=456;startedAt=$old.ToString('o')} | ConvertTo-Json | Set-Content $session
  @{pid=123;startedAt=$old.ToString('o')} | ConvertTo-Json | Set-Content $lock
  'preserve' | Set-Content $cookie
  $script:busy = $true
  Assert-True (!(Repair-H2AdsOrphanSession 1 $boot)) 'Active profile must veto recovery'
  Assert-True (Test-Path $lock) 'Active profile lock must remain'
  $script:busy = $false
  Assert-True (Repair-H2AdsOrphanSession 1 $boot) 'Preboot orphan must recover'
  Assert-True (!(Test-Path $lock)) 'Verified orphan lock must be removed'
  Assert-True (Test-Path $session) 'Session metadata must remain'
  Assert-True ((Get-Content $cookie) -eq 'preserve') 'Profile data must remain'
  $DedicatedChromePath = 'C:\H2ADS\chrome.exe'
  $TestingChromePath = 'C:\H2ADS\testing\chrome.exe'
  $script:fakeProcess = [pscustomobject]@{
    Name='chrome.exe'; CreationDate=$boot.AddMinutes(1).LocalDateTime
    ExecutablePath=$DedicatedChromePath
    CommandLine=('chrome.exe "--user-data-dir=' + $profile + '0"')
  }
  $rejected = $false
  try { Get-H2AdsOwnedCloseProcess 456 $boot.AddMinutes(2) 'chrome.exe' $profile | Out-Null } catch { $rejected = $_.Exception.Message -eq 'close_identity_unverified' }
  Assert-True $rejected 'Different profile with same prefix must not be closed'
  'invalid JSON' | Set-Content $lock
  Assert-True (!(Repair-H2AdsOrphanSession 1 $boot)) 'Malformed lock must fail closed'
  Assert-True (Test-Path $lock) 'Malformed lock must remain'
} finally { Remove-Item -LiteralPath $ProfilesDirectory -Recurse -Force }
Write-Host 'Session reconciliation tests passed'

# Exercise actual directory operations only in a disposable local fixture.
$ProfilesDirectory = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString())
New-Item -ItemType Directory -Path $ProfilesDirectory -Force | Out-Null
try {
  $profile = Join-Path $ProfilesDirectory 'instance-2'
  $staging = Join-Path $ProfilesDirectory '.restore-test'
  New-Item -ItemType Directory -Path $profile,$staging -Force | Out-Null
  'existing data' | Set-Content (Join-Path $profile 'local-sentinel')
  'snapshot data' | Set-Content (Join-Path $staging 'Local State')
  $script:busy = $true
  $blocked = $false
  try { Install-H2AdsRestoredProfile $profile $staging | Out-Null } catch { $blocked = $true }
  Assert-True $blocked 'Busy profile must never be replaced'
  Assert-True (Test-Path (Join-Path $profile 'local-sentinel')) 'Busy profile sentinel must remain'
  $script:busy = $false
  Assert-True (Install-H2AdsRestoredProfile $profile $staging) 'Restore should install verified staging directory'
  $preserved = @(Get-ChildItem -LiteralPath $ProfilesDirectory -Directory -Force | Where-Object { $_.Name -like '.h2ads-preserved-instance-2-*' })
  Assert-True ($preserved.Count -eq 1) 'Original directory must be retained'
  Assert-True ((Get-Content (Join-Path $preserved[0].FullName 'local-sentinel')) -eq 'existing data') 'Original contents must survive'
  Assert-True ((Get-Content (Join-Path $profile 'Local State')) -eq 'snapshot data') 'Restored contents must survive'
  Assert-True (!(Install-H2AdsRestoredProfile $profile $staging)) 'Existing browser data must veto replacement'
  $other = Join-Path $ProfilesDirectory 'instance-3'
  New-Item -ItemType Directory -Path $other | Out-Null
  'preserve' | Set-Content (Join-Path $other 'sentinel')
  $rejected = $false
  try { Install-H2AdsRestoredProfile $other $staging | Out-Null } catch { $rejected = $true }
  Assert-True $rejected 'Missing staging directory must reject restore'
  Assert-True ((Get-Content (Join-Path $other 'sentinel')) -eq 'preserve') 'Failed restore must preserve original directory'
} finally { Remove-Item -LiteralPath $ProfilesDirectory -Recurse -Force }
Write-Host 'Profile preservation tests passed'

# The real Windows cmdlet constructs a limited interactive principal without
# registering or starting any production task.
$principal = New-H2AdsWorkerTaskPrincipal
Assert-True ([string]$principal.LogonType -eq 'Interactive') 'Worker task must require an interactive user'
Assert-True ([string]$principal.RunLevel -eq 'Limited') 'Worker task must not elevate'
$script:elevated = $true
function Test-IsAdministrator { return $script:elevated }
$rejected = $false
try { Assert-H2AdsStandardRuntime } catch { $rejected = $true }
Assert-True $rejected 'Elevated runtime must be rejected before profile work'
$script:elevated = $false
Assert-H2AdsStandardRuntime
$TaskName = 'mock H2ADS task'
$script:scheduledCalls = 0
$script:directCalls = 0
function Start-ScheduledTask {
  param($TaskName,$ErrorAction)
  $script:scheduledCalls++
  throw 'mock scheduler failure'
}
function Start-Process { $script:directCalls++; throw 'unexpected direct launch' }
$rejected = $false
try { Start-InstalledWorker } catch { $rejected = $true }
Assert-True $rejected 'Scheduler errors must remain visible'
Assert-True ($script:scheduledCalls -eq 1) 'One scheduler attempt expected'
Assert-True ($script:directCalls -eq 0) 'No privileged direct-launch fallback'
Write-Host 'Worker least privilege tests passed'
