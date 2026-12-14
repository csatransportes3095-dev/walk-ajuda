param(
  [Parameter(Mandatory=$true)][string]$Baseline,
  [Parameter(Mandatory=$true)][string]$Candidate,
  [Parameter(Mandatory=$true)][string]$ReportDirectory
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
if ($PSVersionTable.PSVersion.Major -ne 5) { throw 'Windows PowerShell 5.1 required' }
New-Item -ItemType Directory -Path $ReportDirectory -Force | Out-Null
$report = Join-Path $ReportDirectory 'migration-results.txt'
$results = New-Object 'System.Collections.Generic.List[object]'
$root = Join-Path $env:RUNNER_TEMP ('h2ads audit '+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $root -Force | Out-Null
$originalTemp = $env:TEMP
$originalPath = $env:PATH
function Assert-True($value,[string]$message) { if (!$value) { throw $message } }
function Note([string]$message) {
  Write-Host $message
  Add-Content -LiteralPath $report -Value $message -Encoding UTF8
}
function Read-Ast([string]$path) {
  $tokens = $null; $errors = $null
  $ast = [System.Management.Automation.Language.Parser]::ParseFile($path,[ref]$tokens,[ref]$errors)
  if ($errors.Count) { throw ($errors | Out-String) }
  return $ast
}
function Get-FunctionText($ast,[string]$name) {
  $node = $ast.Find({param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name},$true)
  if (!$node) { throw "Missing function: $name" }
  return $node.Extent.Text
}
function Get-ModeText($ast,[string]$mode) {
  $nodes = @($ast.EndBlock.Statements | Where-Object {
    $_ -is [System.Management.Automation.Language.IfStatementAst] -and $_.Clauses[0].Item1.Extent.Text -eq ('$'+$mode)
  })
  Assert-True ($nodes.Count -eq 1) "Expected one top-level $mode block"
  return $nodes[0].Extent.Text
}
$oldAst = Read-Ast $Baseline
$newAst = Read-Ast $Candidate
Note ('PowerShell '+$PSVersionTable.PSVersion.ToString())
Note ('BASELINE SHA256 '+(Get-FileHash -LiteralPath $Baseline -Algorithm SHA256).Hash)
Note ('CANDIDATE SHA256 '+(Get-FileHash -LiteralPath $Candidate -Algorithm SHA256).Hash)
# Original AST functions and mode branches, unchanged. Only external dependencies
# (download, browser/firewall installation, scheduler startup, network, profile
# busy state) are replaced with local fixtures. No credentials or real profiles.
$prefix = @'
param([switch]$Update,[switch]$EnableExtensionBrowser,[switch]$SnapshotQueueWorker,[switch]$Run)
$ErrorActionPreference = 'Stop'
$WorkerDirectory = $env:H2ADS_AUDIT_ROOT
$InstalledScriptPath = Join-Path $WorkerDirectory 'H2AdsWorker.ps1'
$ProfilesDirectory = Join-Path $WorkerDirectory 'profiles'
$SnapshotQueueDirectory = Join-Path $WorkerDirectory 'snapshot-queue'
$DeletionPriorityPath = Join-Path $WorkerDirectory 'deletion.signal'
$ConfigPath = Join-Path $WorkerDirectory 'worker.json'
function Test-IsAdministrator { return $true }
function Test-H2AdsProfileBusy([string]$ProfileDirectory) { return $false }
function Get-WorkerHeaders($Config) { return @{} }
function Invoke-WebRequest {
  param([switch]$UseBasicParsing,$Uri,$OutFile)
  if (!$OutFile) { throw 'Fixture disallows network uploads' }
  Copy-Item -LiteralPath $env:H2ADS_AUDIT_DOWNLOAD -Destination $OutFile -Force
}
function Install-H2AdsTestingBrowser { Set-Content -LiteralPath (Join-Path $WorkerDirectory 'browser-stub.log') -Value 'fixture' }
function Ensure-DedicatedBrowser { }
function Ensure-H2AdsBrowserFirewall {
  if ($env:H2ADS_AUDIT_FAILURE -eq 'firewall') { throw 'fixture_firewall_failure' }
}
function Start-InstalledWorker {
  $startLog = Join-Path $WorkerDirectory 'restart.log'
  $hash = (Get-FileHash -LiteralPath $InstalledScriptPath -Algorithm SHA256).Hash
  Add-Content -LiteralPath $startLog -Value $hash
  $failureMarker = Join-Path $WorkerDirectory 'restart-failed-once'
  if ($env:H2ADS_AUDIT_FAILURE -eq 'restart' -and !(Test-Path -LiteralPath $failureMarker)) {
    New-Item -ItemType File -Path $failureMarker | Out-Null
    throw 'fixture_restart_failure'
  }
}
'@
$commonFunctions = @('Test-H2AdsProfileHasBrowserData','Get-H2AdsSnapshotFailureCode','Restore-H2AdsAbandonedSnapshotQueue','Send-H2AdsProfileSnapshot','Test-H2AdsDeletionPriority','Stop-ExistingWorkerProcesses','Get-H2AdsSnapshotQueueCandidates','Invoke-H2AdsSnapshotQueueRound')
$newFunctions = @('Wait-H2AdsSnapshotCompressor','Invoke-H2AdsSnapshotCompression','Get-H2AdsInstalledWorkerProcesses','Test-H2AdsSnapshotUpdateActive','Get-H2AdsSnapshotTarInstanceId','Test-H2AdsSnapshotTarActive','Stop-H2AdsVerifiedSnapshotProcess','Get-H2AdsOwnedSnapshotTarChildren','Stop-H2AdsSnapshotWorkersForUpdate')
function Write-Harness($ast,[string]$path,[bool]$isNew,[string]$label) {
  $parts = @($prefix,('# '+$label))
  foreach ($name in $commonFunctions) { $parts += Get-FunctionText $ast $name }
  if ($isNew) { foreach ($name in $newFunctions) { $parts += Get-FunctionText $ast $name } }
  # A deliberately mismatched child for the refusal fixture, not production code.
  $parts += @'
if ($SnapshotQueueWorker -and $env:H2ADS_AUDIT_BAD_CHILD -eq '1') {
  $archive = Join-Path $env:TEMP 'h2ads-profile-201-0123456789abcdef0123456789abcdef.tar.gz'
  $wrongProfile = Join-Path $ProfilesDirectory 'instance-202'
  & tar.exe -czf $archive -C $wrongProfile .
  exit 0
}
'@
  foreach ($mode in @('SnapshotQueueWorker','EnableExtensionBrowser','Update')) { $parts += Get-ModeText $ast $mode }
  Set-Content -LiteralPath $path -Value ($parts -join "\r\n\r\n") -Encoding UTF8
  $null = Read-Ast $path
}
function Start-AuditPowerShell([string]$scriptPath,[string]$mode,[string]$logPrefix) {
  $arguments = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "'+$scriptPath+'" -'+$mode
  $p = Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -ArgumentList $arguments -PassThru -WindowStyle Hidden -RedirectStandardOutput ($logPrefix+'.out') -RedirectStandardError ($logPrefix+'.err')
  $null = $p.Handle
  return $p
}
function Stop-AuditHandle($p) {
  if (!$p) { return }
  try { if (!$p.HasExited) { $p.Kill(); $null = $p.WaitForExit(10000) } } finally { $p.Dispose() }
}
function Wait-AuditTar([int]$workerPid) {
  $deadline = [DateTime]::UtcNow.AddSeconds(30)
  do {
    $child = @(Get-CimInstance Win32_Process -Filter "ParentProcessId = $workerPid AND Name = 'tar.exe'" -ErrorAction Stop)
    if ($child.Count -eq 1) {
      $p = Get-Process -Id ([int]$child[0].ProcessId) -ErrorAction Stop
      $null = $p.Handle
      return $p
    }
    Start-Sleep -Milliseconds 250
  } while ([DateTime]::UtcNow -lt $deadline)
  throw 'Fixture tar was not started'
}
function Test-Case([string]$name,[bool]$fromNew,[string]$failure,[bool]$badChild) {
  $caseRoot = Join-Path $root $name
  $env:H2ADS_AUDIT_ROOT = $caseRoot
  $env:TEMP = Join-Path $caseRoot 'temp'
  $env:H2ADS_AUDIT_FAILURE = $failure
  $env:H2ADS_AUDIT_BAD_CHILD = if ($badChild) {'1'} else {'0'}
  $queue = Join-Path $caseRoot 'snapshot-queue'
  $profile = Join-Path $caseRoot 'profiles\instance-201'
  $env:H2ADS_AUDIT_DOWNLOAD = Join-Path $caseRoot 'download-fixture.ps1'
  $installed = Join-Path $caseRoot 'H2AdsWorker.ps1'
  New-Item -ItemType Directory -Path $caseRoot,$queue,$profile,$env:TEMP -Force | Out-Null
  $localState = Join-Path $profile 'Local State'
  Set-Content -LiteralPath $localState -Value 'synthetic profile must survive' -Encoding UTF8
  $profileHash = (Get-FileHash -LiteralPath $localState).Hash
  Set-Content -LiteralPath (Join-Path $caseRoot 'worker.json') -Value '{"workerKey":"isolated-fixture-201","panelUrl":"https://invalid.invalid"}'
  $marker = Join-Path $queue '20261214000000000-instance-201-0123456789abcdef0123456789abcdef.pending'
  Set-Content -LiteralPath $marker -Value '201' -Encoding ASCII -NoNewline
  $markerHash = (Get-FileHash -LiteralPath $marker).Hash
  $startAst = if ($fromNew) {$newAst} else {$oldAst}
  Write-Harness $startAst $installed $fromNew 'original'
  Write-Harness $newAst $env:H2ADS_AUDIT_DOWNLOAD $true 'downloaded candidate'
  $oldHash = (Get-FileHash -LiteralPath $installed).Hash
  $newHash = (Get-FileHash -LiteralPath $env:H2ADS_AUDIT_DOWNLOAD).Hash
  Assert-True ($oldHash -ne $newHash) 'Fixture versions must be distinct'
  $worker = $null; $tar = $null; $update = $null
  $problems = New-Object 'System.Collections.Generic.List[string]'
  try {
    $worker = Start-AuditPowerShell $installed 'SnapshotQueueWorker' (Join-Path $caseRoot 'worker')
    $tar = Wait-AuditTar $worker.Id
    if (!$badChild) { Assert-True (Test-Path -LiteralPath "$marker.working") 'Actual queue did not claim fixture marker' }
    $update = Start-AuditPowerShell $installed 'Update' (Join-Path $caseRoot 'update')
    if (!$update.WaitForExit(60000)) { throw 'Update exceeded fixture deadline' }
    $exitCode = $update.ExitCode
    $actualHash = (Get-FileHash -LiteralPath $installed).Hash
    $expectedSuccess = ($failure -eq '' -and !$badChild)
    $expectedHash = if ($expectedSuccess) {$newHash} else {$oldHash}
    if (($exitCode -eq 0) -ne $expectedSuccess) { $problems.Add("unexpected update exit $exitCode") }
    if ($actualHash -ne $expectedHash) { $problems.Add('installed script hash does not match expected version; rollback failed') }
    if ($badChild) {
      if ($worker.HasExited -or $tar.HasExited) { $problems.Add('ambiguous child or worker terminated despite failed identity') }
    } else {
      if (!$worker.HasExited) { $problems.Add('old snapshot worker survived update') }
      if (!$tar.HasExited) { $problems.Add('old compressor survived update') }
    }
    if ((Get-FileHash -LiteralPath $localState).Hash -ne $profileHash) { $problems.Add('profile modified') }
    $remaining = @(Get-ChildItem -LiteralPath $queue -File | Where-Object {$_.Name -eq (Split-Path $marker -Leaf) -or $_.Name -eq ((Split-Path $marker -Leaf)+'.working')})
    if ($remaining.Count -ne 1 -or (Get-FileHash -LiteralPath $remaining[0].FullName).Hash -ne $markerHash) { $problems.Add('queue marker missing, duplicated or modified') }
    $restartLog = Join-Path $caseRoot 'restart.log'
    if (!(Test-Path -LiteralPath $restartLog)) { $problems.Add('restart was not attempted') }
    else {
      $lastRestart = @(Get-Content -LiteralPath $restartLog)[-1]
      if ($lastRestart -ne $expectedHash) { $problems.Add('restart attempted with unexpected script version') }
    }
    Note ("CASE $name exit=$exitCode workerExited=$($worker.HasExited) tarExited=$($tar.HasExited) markerCount=$($remaining.Count) expectedHash=$expectedHash actualHash=$actualHash")
  } catch { $problems.Add($_.Exception.Message) }
  finally {
    foreach ($p in @($update,$worker,$tar)) { try { Stop-AuditHandle $p } catch { $problems.Add('fixture cleanup: '+$_.Exception.Message) } }
    foreach ($log in @(Get-ChildItem -LiteralPath $caseRoot -Filter '*.out' -File; Get-ChildItem -LiteralPath $caseRoot -Filter '*.err' -File)) {
      Copy-Item -LiteralPath $log.FullName -Destination (Join-Path $ReportDirectory ($name+'-'+$log.Name)) -Force
    }
  }
  $ok = $problems.Count -eq 0
  Note ("RESULT $name "+$(if ($ok) {'PASS'} else {'FAIL: '+($problems -join '; ')}))
  $results.Add([pscustomobject]@{case=$name;passed=$ok;problems=@($problems.ToArray())})
}
try {
  # Exercise the actual candidate compression function against real Windows tar
  # on a tiny synthetic profile before substituting the deterministic slow child.
  foreach ($name in @('Wait-H2AdsSnapshotCompressor','Invoke-H2AdsSnapshotCompression')) {
    . ([scriptblock]::Create((Get-FunctionText $newAst $name)))
  }
  $nativeProfile = Join-Path $root 'native profile'
  New-Item -ItemType Directory -Path $nativeProfile | Out-Null
  Set-Content -LiteralPath (Join-Path $nativeProfile 'sentinel') -Value 'fixture'
  $nativeArchive = Join-Path $root 'native archive.tar.gz'
  Assert-True ((Invoke-H2AdsSnapshotCompression $nativeArchive $nativeProfile 30000) -eq 0) 'Native tar compression failed'
  Assert-True ((Get-Item -LiteralPath $nativeArchive).Length -gt 0) 'Native archive empty'
  Note 'RESULT actual-windows-tar PASS'
  $results.Add([pscustomobject]@{case='actual-windows-tar';passed=$true;problems=@()})
  # Real Windows processes, deterministic synthetic tar executable. It creates
  # a partial archive and waits. No real browser/profile or upload is involved.
  $bin = Join-Path $root 'bin'
  New-Item -ItemType Directory -Path $bin | Out-Null
  $fakeTar = Join-Path $bin 'tar.exe'
  Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.Threading;
public static class AuditTar {
  public static int Main(string[] args) {
    if (args.Length != 5 || args[0] != "-czf" || args[2] != "-C") return 17;
    File.WriteAllText(args[1], "incomplete fixture archive");
    Thread.Sleep(120000);
    return 0;
  }
}
'@ -OutputAssembly $fakeTar -OutputType ConsoleApplication
  $env:PATH = $bin+';'+$originalPath
  Assert-True ((Get-Command tar.exe -CommandType Application).Source -eq $fakeTar) 'Fixture tar was not resolved'
  Test-Case 'legacy-success' $false '' $false
  Test-Case 'legacy-firewall-rollback' $false 'firewall' $false
  Test-Case 'legacy-restart-rollback' $false 'restart' $false
  Test-Case 'legacy-unverified-child' $false '' $true
  Test-Case 'candidate-success' $true '' $false
  Test-Case 'candidate-restart-rollback' $true 'restart' $false
} finally {
  $env:TEMP = $originalTemp
  $env:PATH = $originalPath
  foreach ($name in @('H2ADS_AUDIT_ROOT','H2ADS_AUDIT_DOWNLOAD','H2ADS_AUDIT_FAILURE','H2ADS_AUDIT_BAD_CHILD')) { Remove-Item "Env:$name" -ErrorAction SilentlyContinue }
  @($results.ToArray()) | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $ReportDirectory 'migration-results.json') -Encoding UTF8
  Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue
}
if (@($results | Where-Object {!$_.passed}).Count -gt 0 -or $results.Count -ne 7) { throw 'Migration acceptance failed; inspect evidence' }
Note 'All isolated migration cases passed'
