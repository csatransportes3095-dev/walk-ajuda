$ErrorActionPreference = 'Stop'
$tokens = $null
$errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot 'H2AdsWorker.ps1'), [ref]$tokens, [ref]$errors)
if ($errors.Count) { throw ($errors | Out-String) }
foreach ($name in @('Test-H2AdsRecordedProcessGone','Repair-H2AdsOrphanSession','Get-H2AdsOwnedCloseProcess','Invoke-H2AdsSessionReconciliation')) {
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
