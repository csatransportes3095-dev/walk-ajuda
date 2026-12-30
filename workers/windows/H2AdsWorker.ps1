param(
  [switch]$Install,
  [switch]$Run,
  [switch]$Update,
  [switch]$EnableExtensionBrowser,
  [switch]$SnapshotQueueWorker,
  [string]$PanelUrl = "https://h2colombiano.com",
  [string]$PairingCode
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
$AgentVersion = "1.4.16"
$WorkerDirectory = Join-Path $env:LOCALAPPDATA "H2AdsWorker"
$ConfigPath = Join-Path $WorkerDirectory "worker.json"
$InstalledScriptPath = Join-Path $WorkerDirectory "H2AdsWorker.ps1"
$RunnerPath = Join-Path $WorkerDirectory "browser-runner.mjs"
$SessionRunnerPath = Join-Path $WorkerDirectory "browser-session.mjs"
$SessionJsonIoPath = Join-Path $WorkerDirectory "session-json-io.mjs"
$CurrentWorkerScriptPath = if ($PSCommandPath) { $PSCommandPath } else { $InstalledScriptPath }
$MobileRemotePath = Join-Path $WorkerDirectory "mobile-remote.mjs"
$PhoneWindowPath = Join-Path $WorkerDirectory "h2ads-phone-window.ps1"
$ProfilesDirectory = Join-Path $WorkerDirectory "profiles"
$SnapshotQueueDirectory = Join-Path $WorkerDirectory "snapshot-queue"
$DeletionPriorityPath = Join-Path $WorkerDirectory "snapshot-queue-deletion-priority.signal"
$PackagePath = Join-Path $WorkerDirectory "package.json"
$ProxyChainPackagePath = Join-Path $WorkerDirectory "node_modules\proxy-chain\package.json"
$DedicatedBrowserDirectory = Join-Path $WorkerDirectory "browser\chrome"
$DedicatedChromePath = Join-Path $DedicatedBrowserDirectory "chrome.exe"
$TestingDirectory = Join-Path $WorkerDirectory "browser\chrome-for-testing"
$TestingChromePath = Join-Path $TestingDirectory "chrome-win64\chrome.exe"
$TestingV4Rule = "H2ADS Testing Chrome - Block Direct IPv4"
$TestingV6Rule = "H2ADS Testing Chrome - Block Direct IPv6"
$TestingRelease = "156.0.8078.80"
$FirewallRuleV4Name = "H2ADS Dedicated Chrome - Block Direct IPv4"
$FirewallRuleV6Name = "H2ADS Dedicated Chrome - Block Direct IPv6"
$TaskName = "H2 Ads Browser Worker"
$ShortcutName = "Iniciar H2Ads Worker.lnk"
$LauncherPath = Join-Path $WorkerDirectory "StartH2AdsWorker.vbs"

function Get-ComputerLabel {
  $name = $env:COMPUTERNAME
  if ([string]::IsNullOrWhiteSpace($name)) { throw "Não foi possível identificar este computador." }
  return $name.Trim()
}

function Test-IsAdministrator {
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  $principal = New-Object Security.Principal.WindowsPrincipal($identity)
  return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Get-SystemChromeExecutable {
  $candidates = @(
    (Join-Path $env:ProgramFiles "Google\Chrome\Application\chrome.exe"),
    $(if (${env:ProgramFiles(x86)}) { Join-Path ${env:ProgramFiles(x86)} "Google\Chrome\Application\chrome.exe" }),
    $(if ($env:LOCALAPPDATA) { Join-Path $env:LOCALAPPDATA "Google\Chrome\Application\chrome.exe" })
  ) | Where-Object { $_ -and (Test-Path $_) }
  return $candidates | Select-Object -First 1
}

function Assert-GoogleChromeSignature([string]$Path) {
  if (!(Test-Path $Path)) { throw "Chrome dedicado do H2ADS não está disponível." }
  $signature = Get-AuthenticodeSignature -FilePath $Path
  if ($signature.Status -ne "Valid") { throw "A assinatura do Chrome usado pelo H2ADS não pôde ser validada." }
}

function Ensure-DedicatedBrowser {
  if (Test-Path $DedicatedChromePath) {
    Assert-GoogleChromeSignature $DedicatedChromePath
    return
  }
  $sourceChrome = Get-SystemChromeExecutable
  if (!$sourceChrome) { throw "Google Chrome não está instalado neste Worker." }
  Assert-GoogleChromeSignature $sourceChrome
  $sourceDirectory = Split-Path $sourceChrome -Parent
  if (Test-Path $DedicatedBrowserDirectory) { Remove-Item -Recurse -Force $DedicatedBrowserDirectory }
  New-Item -ItemType Directory -Force -Path $DedicatedBrowserDirectory | Out-Null
  Copy-Item -Path (Join-Path $sourceDirectory "*") -Destination $DedicatedBrowserDirectory -Recurse -Force
  Assert-GoogleChromeSignature $DedicatedChromePath
}

function Test-H2AdsTestingFirewall {
  if (!(Test-Path $TestingChromePath)) { return $false }
  foreach ($name in @($TestingV4Rule, $TestingV6Rule)) {
    $rule = Get-NetFirewallRule -DisplayName $name -ErrorAction SilentlyContinue | Where-Object { $_.Enabled -eq "True" -and $_.Direction -eq "Outbound" -and $_.Action -eq "Block" } | Select-Object -First 1
    if (!$rule) { return $false }
    $filter = $rule | Get-NetFirewallApplicationFilter
    if (!$filter -or [string]::IsNullOrWhiteSpace([string]$filter.Program)) { return $false }
    try {
      $programPath = [System.IO.Path]::GetFullPath([string]$filter.Program)
      $expectedPath = [System.IO.Path]::GetFullPath($TestingChromePath)
      if (!$programPath.Equals($expectedPath, [StringComparison]::OrdinalIgnoreCase)) { return $false }
    } catch { return $false }
  }
  return $true
}

function Ensure-H2AdsTestingFirewall {
  if (Test-H2AdsTestingFirewall) { return }
  if (!(Test-IsAdministrator)) { throw "Chrome for Testing sem firewall validado. Execute como Administrador." }
  foreach ($name in @($TestingV4Rule, $TestingV6Rule)) {
    Get-NetFirewallRule -DisplayName $name -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue
  }
  New-NetFirewallRule -DisplayName $TestingV4Rule -Direction Outbound -Program $TestingChromePath -Action Block -Protocol Any -RemoteAddress @("0.0.0.0-126.255.255.255", "128.0.0.0-255.255.255.255") -Profile Any -Enabled True | Out-Null
  New-NetFirewallRule -DisplayName $TestingV6Rule -Direction Outbound -Program $TestingChromePath -Action Block -Protocol Any -RemoteAddress "Internet6" -Profile Any -Enabled True | Out-Null
  if (!(Test-H2AdsTestingFirewall)) { throw "Kill switch do Chrome for Testing nao validado." }
}

function Assert-H2AdsTestingExecutable {
  if (!(Test-Path $TestingChromePath)) { return $false }
  $actual = (Get-Item $TestingChromePath).VersionInfo.ProductVersion
  if ($actual -ne $TestingRelease) { throw "Versao inesperada do Chrome for Testing: $actual" }
  return $true
}

function Install-H2AdsTestingBrowser {
  # O Worker executa via tarefa agendada sem elevacao. Abrir um Chrome for
  # Testing JA instalado e protegido nao deve exigir permissao administrativa.
  # Instalar ou reparar o firewall continua obrigatoriamente elevado.
  $needsInstall = !(Test-Path $TestingChromePath)
  if (!$needsInstall) {
    $actual = (Get-Item $TestingChromePath).VersionInfo.ProductVersion
    $needsInstall = $actual -ne $TestingRelease
  }
  if (!$needsInstall) {
    Assert-H2AdsTestingExecutable | Out-Null
    if (Test-H2AdsTestingFirewall) { return }
    if (!(Test-IsAdministrator)) {
      throw "Firewall do Chrome for Testing nao confirmado. Execute -EnableExtensionBrowser como Administrador."
    }
    Ensure-H2AdsTestingFirewall
    return
  }
  if (!(Test-IsAdministrator)) {
    throw "Chrome for Testing ausente ou desatualizado. Execute -EnableExtensionBrowser como Administrador."
  }
  $running = @(Get-CimInstance Win32_Process -Filter "Name = 'chrome.exe'" -ErrorAction Stop | Where-Object {
    [string]$_.ExecutablePath -like "$WorkerDirectory*"
  })
  if ($running.Count -gt 0) { throw "Feche normalmente todas as instancias H2ADS antes da instalacao. Nenhum navegador foi encerrado." }
  $temp = Join-Path $WorkerDirectory "cft-setup-$([guid]::NewGuid().ToString('N'))"
  $url = "https://storage.googleapis.com/chrome-for-testing-public/$TestingRelease/win64/chrome-win64.zip"
  try {
    New-Item -ItemType Directory -Force -Path $temp | Out-Null
    $archive = Join-Path $temp "chrome-win64.zip"
    Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $archive
    if ((Get-Item $archive).Length -lt 10000000) { throw "Arquivo do Chrome for Testing incompleto." }
    $staging = Join-Path $temp "unpacked"
    Expand-Archive -LiteralPath $archive -DestinationPath $staging -Force
    $stagedExecutable = Join-Path $staging "chrome-win64\chrome.exe"
    if (!(Test-Path $stagedExecutable)) { throw "Pacote oficial invalido." }
    if ((Get-Item $stagedExecutable).VersionInfo.ProductVersion -ne $TestingRelease) { throw "Versao do navegador nao corresponde ao pacote solicitado." }
    # Never overwrite the signed Chrome installation. The testing binary stays in a separate directory.
    New-Item -ItemType Directory -Force -Path (Split-Path $TestingDirectory -Parent) | Out-Null
    $backup = $null
    if (Test-Path $TestingDirectory) {
      $backup = "$TestingDirectory.previous-$([guid]::NewGuid().ToString('N'))"
      Move-Item -LiteralPath $TestingDirectory -Destination $backup
    }
    try {
      Move-Item -LiteralPath $staging -Destination $TestingDirectory
      Ensure-H2AdsTestingFirewall
      Assert-H2AdsTestingExecutable | Out-Null
      if ($backup) { Remove-Item -LiteralPath $backup -Recurse -Force -ErrorAction SilentlyContinue }
    } catch {
      Remove-Item -LiteralPath $TestingDirectory -Recurse -Force -ErrorAction SilentlyContinue
      if ($backup -and (Test-Path $backup)) { Move-Item -LiteralPath $backup -Destination $TestingDirectory -Force }
      throw
    }
  } finally {
    Remove-Item -LiteralPath $temp -Recurse -Force -ErrorAction SilentlyContinue
  }
}

function Test-H2AdsBrowserFirewall {
  if (!(Get-Command Get-NetFirewallRule -ErrorAction SilentlyContinue)) { return $false }
  foreach ($ruleName in @($FirewallRuleV4Name, $FirewallRuleV6Name)) {
    $rule = Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue | Where-Object { $_.Enabled -eq "True" -and $_.Direction -eq "Outbound" -and $_.Action -eq "Block" } | Select-Object -First 1
    if (!$rule) { return $false }
    $application = $rule | Get-NetFirewallApplicationFilter
    if (!$application -or !([string]$application.Program).Equals($DedicatedChromePath, [StringComparison]::OrdinalIgnoreCase)) { return $false }
  }
  return $true
}

function Ensure-H2AdsBrowserFirewall {
  if (Test-H2AdsBrowserFirewall) { return }
  if (!(Test-IsAdministrator)) {
    throw "Firewall H2ADS obrigatório ausente. Execute a atualização do Worker como Administrador."
  }
  Get-NetFirewallRule -DisplayName $FirewallRuleV4Name -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue
  Get-NetFirewallRule -DisplayName $FirewallRuleV6Name -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue
  New-NetFirewallRule -DisplayName $FirewallRuleV4Name -Direction Outbound -Program $DedicatedChromePath -Action Block -Protocol Any -RemoteAddress @("0.0.0.0-126.255.255.255", "128.0.0.0-255.255.255.255") -Profile Any -Enabled True | Out-Null
  New-NetFirewallRule -DisplayName $FirewallRuleV6Name -Direction Outbound -Program $DedicatedChromePath -Action Block -Protocol Any -RemoteAddress "Internet6" -Profile Any -Enabled True | Out-Null
  if (!(Test-H2AdsBrowserFirewall)) { throw "O kill switch rígido do H2ADS não foi aplicado corretamente." }
}

function Test-H2AdsLeakProtection {
  Ensure-DedicatedBrowser
  Ensure-H2AdsBrowserFirewall

  if (!(Test-H2AdsBrowserFirewall)) {
    throw "Protecao de vazamento H2ADS falhou: firewall IPv4/IPv6 do Chrome dedicado nao confirmado."
  }
  if (!(Test-Path $SessionRunnerPath)) {
    throw "Protecao de vazamento H2ADS falhou: componente de sessao ausente."
  }

  $sessionSource = Get-Content -Raw -Path $SessionRunnerPath
  foreach ($requiredFlag in @(
    "--proxy-server=http://127.0.0.1:",
    "--disable-quic",
    "--dns-prefetch-disable",
    "--force-webrtc-ip-handling-policy=disable_non_proxied_udp"
  )) {
    if ($sessionSource.IndexOf($requiredFlag, [StringComparison]::Ordinal) -lt 0) {
      throw "Protecao de vazamento H2ADS falhou: camada obrigatoria ausente."
    }
  }

  return [ordered]@{
    ipv4DirectBlocked = $true
    ipv6DirectBlocked = $true
    proxyOnlyBrowser = $true
    quicDisabled = $true
    dnsPrefetchDisabled = $true
    webrtcNonProxiedUdpDisabled = $true
  }
}

function Read-PairingCode {
  if ([string]::IsNullOrWhiteSpace($PairingCode)) {
    $securePairingCode = Read-Host "Cole o código temporário criado no painel H2 Ads" -AsSecureString
    $credential = [System.Management.Automation.PSCredential]::new("pairing", $securePairingCode)
    $PairingCode = $credential.GetNetworkCredential().Password
  }
  $candidate = $PairingCode.Trim()
  if ($candidate -notmatch '^H2W-[A-Za-z0-9_-]{24}$') {
    throw "Código de pareamento inválido. Crie um novo código no painel e cole somente o código solicitado pelo agente."
  }
  return $candidate
}

function Save-WorkerConfig([object]$Claimed) {
  $secureToken = ConvertTo-SecureString -String $Claimed.workerToken -AsPlainText -Force
  $protectedToken = ConvertFrom-SecureString -SecureString $secureToken
  $config = [ordered]@{
    panelUrl = $PanelUrl.TrimEnd("/")
    workerKey = $Claimed.workerKey
    protectedToken = $protectedToken
    workerName = $Claimed.workerName
    capacity = $Claimed.capacity
    agentVersion = $AgentVersion
  }
  $config | ConvertTo-Json | Set-Content -Path $ConfigPath -Encoding UTF8 -NoNewline
}

function Get-WorkerToken([object]$Config) {
  $secureToken = ConvertTo-SecureString -String $Config.protectedToken
  $credential = [System.Management.Automation.PSCredential]::new("worker", $secureToken)
  return $credential.GetNetworkCredential().Password
}

function Get-WorkerComponentHashes {
  $agentPath = if (Test-Path -LiteralPath $CurrentWorkerScriptPath) { $CurrentWorkerScriptPath } else { $InstalledScriptPath }
  $agentScriptHash = if (Test-Path -LiteralPath $agentPath) { (Get-FileHash -Algorithm SHA256 -LiteralPath $agentPath).Hash.ToLowerInvariant() } else { $null }
  $runnerScriptHash = if (Test-Path -LiteralPath $RunnerPath) { (Get-FileHash -Algorithm SHA256 -LiteralPath $RunnerPath).Hash.ToLowerInvariant() } else { $null }
  $sessionScriptHash = if (Test-Path -LiteralPath $SessionRunnerPath) { (Get-FileHash -Algorithm SHA256 -LiteralPath $SessionRunnerPath).Hash.ToLowerInvariant() } else { $null }
  $sessionIoScriptHash = if (Test-Path -LiteralPath $SessionJsonIoPath) { (Get-FileHash -Algorithm SHA256 -LiteralPath $SessionJsonIoPath).Hash.ToLowerInvariant() } else { $null }
  return @{
    agentScriptHash = $agentScriptHash
    runnerScriptHash = $runnerScriptHash
    sessionScriptHash = $sessionScriptHash
    sessionIoScriptHash = $sessionIoScriptHash
  }
}

function Get-WorkerHeaders([object]$Config) {
  $hashes = Get-WorkerComponentHashes
  $headers = @{
    Authorization = "Bearer $(Get-WorkerToken $Config)"
    "X-H2ADS-Worker-Key" = $Config.workerKey
    "X-H2ADS-Agent-Version" = $AgentVersion
  }
  if ($hashes.agentScriptHash) { $headers["X-H2ADS-Agent-Script-SHA256"] = $hashes.agentScriptHash }
  if ($hashes.runnerScriptHash) { $headers["X-H2ADS-Runner-Script-SHA256"] = $hashes.runnerScriptHash }
  if ($hashes.sessionScriptHash) { $headers["X-H2ADS-Session-Script-SHA256"] = $hashes.sessionScriptHash }
  if ($hashes.sessionIoScriptHash) { $headers["X-H2ADS-Session-IO-Script-SHA256"] = $hashes.sessionIoScriptHash }
  return $headers
}

# Read existing session records only. No browser commands, proxy changes or firewall changes.
function Get-H2AdsRuntimeDiagnostics {
  $items = @()
  $firewallRulesReported = $null
  try { $firewallRulesReported = [bool](Test-H2AdsBrowserFirewall) } catch { }
  $candidates = @()
  foreach ($directory in @(Get-ChildItem -LiteralPath $ProfilesDirectory -Directory -ErrorAction SilentlyContinue)) {
    if ($directory.Name -notmatch '^instance-([1-9][0-9]*)$') { continue }
    $instanceId = [int]$Matches[1]
    try {
      $record = Get-Item -LiteralPath (Join-Path $directory.FullName "h2ads-browser-session.json") -ErrorAction Stop
      $session = Get-Content -Raw -LiteralPath $record.FullName -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop
      if ([int]$session.instanceId -ne $instanceId -or !$session.startedAt -or $session.networkState -eq "closed") { continue }
      $started = [DateTimeOffset]::Parse([string]$session.startedAt)
      $candidates += [pscustomobject]@{ instanceId = $instanceId; directory = $directory.FullName; record = $record; session = $session; started = $started }
    } catch { }
  }
  foreach ($candidate in @($candidates | Sort-Object { $_.record.LastWriteTimeUtc } -Descending | Select-Object -First 40)) {
    try {
      $session = $candidate.session
      $browserConfirmed = $false
      $runnerConfirmed = $false
      # Existing ownership verifier only opens a process handle; never invokes Close/Kill here.
      $handle = $null
      try {
        $handle = Get-H2AdsOwnedCloseProcess ([int]$session.browserPid) $candidate.started "chrome.exe" $candidate.directory
        $browserConfirmed = $true
      } catch { } finally { if ($null -ne $handle) { $handle.Dispose(); $handle = $null } }
      try {
        $handle = Get-H2AdsOwnedCloseProcess ([int]$session.nodePid) $candidate.started "node.exe" $candidate.directory
        $runnerConfirmed = $true
      } catch { } finally { if ($null -ne $handle) { $handle.Dispose() } }
      $lastVerifiedAt = $null
      $lastVerified = $candidate.started.AddTicks(-1)
      foreach ($value in @($session.lastIpCheckedAt, $session.killSwitchLastVerifiedAt, $session.networkRestoredAt, $session.browserProxyVerifiedAt)) {
        if (!$value) { continue }
        try {
          $at = [DateTimeOffset]::Parse([string]$value)
          if ($at -ge $candidate.started -and $at -gt $lastVerified) {
            $lastVerified = $at
            $lastVerifiedAt = $at.ToUniversalTime().ToString("o")
          }
        } catch { }
      }
      $items += @{
        instanceId = $candidate.instanceId
        startedAt = $candidate.started.ToUniversalTime().ToString("o")
        recordAt = $candidate.record.LastWriteTimeUtc.ToString("o")
        lastVerifiedAt = $lastVerifiedAt
        networkState = [string]$session.networkState
        networkFailureCategory = [string]$session.networkFailureCategory
        killSwitchReason = [string]$session.killSwitchReason
        browserVerification = [string]$session.browserProxyVerification
        rotationPolicy = [string]$session.proxyRotationPolicy
        browserConfirmed = $browserConfirmed
        runnerConfirmed = $runnerConfirmed
        firewallRulesReported = $firewallRulesReported
      }
    } catch { }
  }
  return $items
}

function Invoke-WorkerHeartbeat([object]$Config) {
  $hashes = Get-WorkerComponentHashes
  $payload = @{
    computerName = Get-ComputerLabel
    agentVersion = $AgentVersion
    agentScriptHash = $hashes.agentScriptHash
    runnerScriptHash = $hashes.runnerScriptHash
    sessionScriptHash = $hashes.sessionScriptHash
    sessionIoScriptHash = $hashes.sessionIoScriptHash
  }
  try { $payload.diagnostics = @(Get-H2AdsRuntimeDiagnostics) } catch { }
  $body = $payload | ConvertTo-Json -Depth 5 -Compress
  Invoke-WebRequest -UseBasicParsing -Method Post -Uri "$($Config.panelUrl)/api/h2ads/worker/heartbeat" -Headers (Get-WorkerHeaders $Config) -ContentType "application/json" -Body $body -TimeoutSec 8 | Out-Null
}

function Ensure-BrowserPreparationComponent([object]$Config) {
  if (!(Get-Command node.exe -ErrorAction SilentlyContinue)) { throw "Node.js não está disponível neste Worker." }
  if (!(Get-Command npm.cmd -ErrorAction SilentlyContinue)) { throw "npm não está disponível neste Worker." }
  Invoke-WebRequest -UseBasicParsing -Uri "$($Config.panelUrl)/api/h2ads/worker/windows-browser-runner.mjs" -OutFile $RunnerPath -TimeoutSec 20
  Invoke-WebRequest -UseBasicParsing -Uri "$($Config.panelUrl)/api/h2ads/worker/windows-browser-session.mjs" -OutFile $SessionRunnerPath -TimeoutSec 20
  Invoke-WebRequest -UseBasicParsing -Uri "$($Config.panelUrl)/api/h2ads/worker/windows-session-json-io.mjs" -OutFile $SessionJsonIoPath -TimeoutSec 20
  Invoke-WebRequest -UseBasicParsing -Uri "$($Config.panelUrl)/api/h2ads/worker/windows-extension-sync.mjs" -OutFile (Join-Path $WorkerDirectory "h2ads-extension-sync.mjs") -TimeoutSec 20
  Invoke-WebRequest -UseBasicParsing -Uri "$($Config.panelUrl)/api/h2ads/worker/windows-mobile-remote.mjs" -OutFile $MobileRemotePath -TimeoutSec 20
  # Cosmetic companion only: failure to download never blocks preparation or Chrome.
  try {
    Invoke-WebRequest -UseBasicParsing -Uri "$($Config.panelUrl)/api/h2ads/worker/windows-phone-window.ps1" -OutFile $PhoneWindowPath -TimeoutSec 12
  } catch {
    Remove-Item -LiteralPath $PhoneWindowPath -Force -ErrorAction SilentlyContinue
  }
  @{ name = "h2ads-worker-local"; private = $true; type = "module"; dependencies = @{ "proxy-chain" = "3.0.0" } } | ConvertTo-Json -Compress | Set-Content -Path $PackagePath -Encoding UTF8 -NoNewline
  if (!(Test-Path $ProxyChainPackagePath)) {
    & npm.cmd install --omit=dev --ignore-scripts --no-audit --no-fund --prefix $WorkerDirectory | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Não foi possível preparar o relay local deste Worker." }
  }
}

function Test-H2AdsProfileHasBrowserData([string]$ProfileDirectory) {
  if (!(Test-Path $ProfileDirectory)) { return $false }
  foreach ($relative in @("Local State", "Default\Preferences", "Default\Network\Cookies", "Default\Cookies")) {
    if (Test-Path (Join-Path $ProfileDirectory $relative)) { return $true }
  }
  return $false
}

# The backup worker must NEVER tar a profile being used by Chrome or the Node
# session runner. Read-only inspection; uncertainty delays upload, not user work.
function Test-H2AdsProfileBusy([string]$ProfileDirectory) {
  $lockPath = Join-Path $ProfileDirectory "h2ads-session-runner.lock"
  if (Test-Path -LiteralPath $lockPath) {
    try {
      $lock = Get-Content -Raw -LiteralPath $lockPath -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop
      $lockPid = [int]$lock.pid
      if ($lockPid -gt 0 -and (Get-Process -Id $lockPid -ErrorAction SilentlyContinue)) { return $true }
    } catch {
      # Treat unreadable lock files as busy until they can be inspected.
      return $true
    }
  }

  return (Test-H2AdsProfileChromeBusy $ProfileDirectory)
}

function Test-H2AdsProfileChromeBusy([string]$ProfileDirectory) {
  $processes = @(Get-CimInstance Win32_Process -Filter "Name = 'chrome.exe'" -ErrorAction Stop)
  foreach ($process in $processes) {
    # Both supported H2ADS executables may use this profile. Never snapshot while either one is running.
    $executable = [string]$process.ExecutablePath
    if ([string]::IsNullOrWhiteSpace($executable)) { return $true }
    try {
      $normalized = [System.IO.Path]::GetFullPath($executable)
      $oldChrome = [System.IO.Path]::GetFullPath($DedicatedChromePath)
      $testingChrome = [System.IO.Path]::GetFullPath($TestingChromePath)
      if (!$normalized.Equals($oldChrome, [StringComparison]::OrdinalIgnoreCase) -and
          !$normalized.Equals($testingChrome, [StringComparison]::OrdinalIgnoreCase)) { continue }
    } catch { return $true }
    $commandLine = [string]$process.CommandLine
    if ([string]::IsNullOrWhiteSpace($commandLine)) { return $true }
    if ($commandLine.IndexOf("--user-data-dir=", [StringComparison]::OrdinalIgnoreCase) -ge 0 -and
        $commandLine.IndexOf($ProfileDirectory, [StringComparison]::OrdinalIgnoreCase) -ge 0) { return $true }
  }
  return $false
}

# Persist only approved diagnostic categories. Never write HTTP bodies, keys,
# profile paths or proxy credentials to diagnostic files.
function Get-H2AdsSnapshotFailureCode([object]$ErrorRecord) {
  $message = [string]$ErrorRecord.Exception.Message
  $details = [string]$ErrorRecord.ErrorDetails.Message
  $status = 0
  try { $status = [int]$ErrorRecord.Exception.Response.StatusCode } catch { }

  if ($status -eq 409 -and [string]::IsNullOrWhiteSpace($details)) {
    try {
      $stream = $ErrorRecord.Exception.Response.GetResponseStream()
      if ($stream) {
        $reader = New-Object System.IO.StreamReader($stream)
        try { $details = $reader.ReadToEnd() } finally { $reader.Dispose() }
      }
    } catch { }
  }
  $reason = "$message $details"
  if ($reason -match "snapshot_compression_stop_failed") { return "snapshot_compression_stop_failed" }
  if ($reason -match "snapshot_compression_timeout") { return "snapshot_compression_timeout" }
  if ($reason -match "profile_busy_local") { return "profile_busy_local" }
  if ($reason -match "profile_not_ready") { return "profile_not_ready" }
  if ($reason -match "(?i)snapshot bloqueado enquanto.*browser.*aberto") { return "server_browser_open" }
  if ($reason -match "(?i)BACKUP_ENCRYPTION_KEY") { return "encryption_key_unavailable" }
  if ($reason -match "(?i)\b(R2|bucket|storage)\b") { return "storage_unavailable" }
  if ($reason -match "(?i)banco indispon") { return "database_unavailable" }
  if ($reason -match "(?i)inst.ncia n.o atribu") { return "assignment_rejected" }
  if ($status -eq 409) { return "http_409_unclassified" }
  if ($status -eq 401 -or $status -eq 403) { return "authentication_rejected" }
  if ($status -eq 429) { return "rate_limited" }
  if ($status -ge 500) { return "server_unavailable" }
  if ($reason -match "(?i)timed out|timeout|tempo limite") { return "network_timeout" }
  if ($reason -match "(?i)connect|dns|resolve|conex") { return "network_unavailable" }
  return "snapshot_upload_failed"
}

# Called only while holding the named snapshot-worker mutex. Existing
# .pending markers win: never overwrite one, and never remove a working marker.
function Restore-H2AdsAbandonedSnapshotQueue {
  $cutoff = (Get-Date).ToUniversalTime().AddMinutes(-30)
  $abandoned = @(Get-ChildItem -LiteralPath $SnapshotQueueDirectory -Filter "*.pending.working" -File -ErrorAction SilentlyContinue |
    Where-Object { $_.LastWriteTimeUtc -lt $cutoff } | Sort-Object LastWriteTimeUtc)
  foreach ($item in $abandoned) {
    $retryPath = $item.FullName -replace '\.working$', ''
    if (Test-Path -LiteralPath $retryPath) { continue }
    try {
      Move-Item -LiteralPath $item.FullName -Destination $retryPath -ErrorAction Stop
    } catch {
      # Keep the source .working marker intact for later review/recovery.
    }
  }
}

# A native tar process has its own deadline; the HTTP timeout does not bound it.
# Keep the original process handle and never kill processes by executable name.
function Wait-H2AdsSnapshotCompressor([System.Diagnostics.Process]$Process, [int]$TimeoutMs = 300000) {
  if ($Process.WaitForExit($TimeoutMs)) { return $Process.ExitCode }
  try {
    if (!$Process.HasExited) { $Process.Kill() }
  } catch {
    if (!$Process.HasExited) { throw "snapshot_compression_stop_failed" }
  }
  if (!$Process.WaitForExit(10000)) { throw "snapshot_compression_stop_failed" }
  throw "snapshot_compression_timeout"
}

function Invoke-H2AdsSnapshotCompression([string]$ArchivePath, [string]$ProfileDirectory, [int]$TimeoutMs = 300000) {
  $tarCommand = Get-Command tar.exe -CommandType Application -ErrorAction Stop
  $arguments = "-czf `"$ArchivePath`" -C `"$ProfileDirectory`" ."
  $compressor = Start-Process -FilePath $tarCommand.Source -ArgumentList $arguments -WindowStyle Hidden -PassThru -ErrorAction Stop
  try {
    # Retain the native handle for identity-safe cancellation and exit status.
    $null = $compressor.Handle
    return (Wait-H2AdsSnapshotCompressor $compressor $TimeoutMs)
  } finally {
    $compressor.Dispose()
  }
}

function Send-H2AdsProfileSnapshot([object]$Config, [int]$InstanceId) {
  $profileDirectory = Join-Path $ProfilesDirectory "instance-$InstanceId"
  if (!(Test-H2AdsProfileHasBrowserData $profileDirectory)) { return $false }
  if (Test-H2AdsProfileBusy $profileDirectory) { throw "profile_busy_local" }
  if (!(Get-Command tar.exe -ErrorAction SilentlyContinue)) { throw "tar.exe não está disponível para criar o snapshot H2ADS." }
  $archivePath = Join-Path $env:TEMP "h2ads-profile-$InstanceId-$([guid]::NewGuid().ToString('N')).tar.gz"
  $cleanupArchive = $true
  try {
    $compressionExit = Invoke-H2AdsSnapshotCompression $archivePath $profileDirectory
    if ($compressionExit -ne 0 -or !(Test-Path -LiteralPath $archivePath)) { throw "Não foi possível compactar o perfil H2ADS." }
    $file = Get-Item $archivePath
    if ($file.Length -lt 1) { throw "Snapshot H2ADS vazio." }
    if (Test-H2AdsProfileBusy $profileDirectory) { throw "profile_busy_local" }
    $sha256 = (Get-FileHash -Algorithm SHA256 -Path $archivePath).Hash.ToLowerInvariant()
    $headers = Get-WorkerHeaders $Config
    $headers["X-H2ADS-Snapshot-Size"] = [string]$file.Length
    $headers["X-H2ADS-Snapshot-SHA256"] = $sha256
    Invoke-WebRequest -UseBasicParsing -Method Post -Uri "$($Config.panelUrl)/api/h2ads/worker/profiles/$InstanceId/snapshot" -Headers $headers -ContentType "application/octet-stream" -InFile $archivePath -TimeoutSec 45 | Out-Null
    return $true
  } catch {
    # If termination cannot be confirmed, do not remove an archive still in use.
    if ($_.Exception.Message -eq "snapshot_compression_stop_failed") { $cleanupArchive = $false }
    throw
  } finally {
    if ($cleanupArchive) { Remove-Item -LiteralPath $archivePath -Force -ErrorAction SilentlyContinue }
  }
}

# A solicitação de exclusão deve passar na frente de novos backups. Sinal
# temporário por Worker: o backup em curso termina, os próximos aguardam a
# limpeza; um sinal abandonado expira após 5 minutos.
function Test-H2AdsDeletionPriority {
  if (!(Test-Path -LiteralPath $DeletionPriorityPath)) { return $false }
  try {
    $flag = Get-Item -LiteralPath $DeletionPriorityPath -ErrorAction Stop
    if ($flag.LastWriteTimeUtc -ge (Get-Date).ToUniversalTime().AddMinutes(-5)) { return $true }
    Remove-Item -LiteralPath $DeletionPriorityPath -Force -ErrorAction Stop
    return $false
  } catch {
    # Falha de leitura nunca pode permitir um backup durante exclusão.
    return $true
  }
}

function Start-H2AdsSnapshotQueueWorker {
  if (Test-H2AdsSnapshotUpdateActive) { return }
  if (Test-H2AdsDeletionPriority) { return }
  if (!(Test-Path $SnapshotQueueDirectory)) { return }
  $pending = Get-ChildItem -LiteralPath $SnapshotQueueDirectory -Filter "*.pending" -File -ErrorAction SilentlyContinue | Select-Object -First 1
  $staleWorking = Get-ChildItem -LiteralPath $SnapshotQueueDirectory -Filter "*.pending.working" -File -ErrorAction SilentlyContinue |
    Where-Object { $_.LastWriteTimeUtc -lt (Get-Date).ToUniversalTime().AddMinutes(-30) } | Select-Object -First 1
  if (!$pending -and !$staleWorking) { return }
  $arguments = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$InstalledScriptPath`" -SnapshotQueueWorker"
  $process = Start-Process -FilePath "powershell.exe" -ArgumentList $arguments -WindowStyle Hidden -PassThru
  try { $process.PriorityClass = "BelowNormal" } catch { }
}

function Queue-H2AdsProfileSnapshot([int]$InstanceId, [switch]$RecentClose) {
  if ($InstanceId -lt 1) { return }
  New-Item -ItemType Directory -Force -Path $SnapshotQueueDirectory | Out-Null
  # Recovery scans reuse old requests. A confirmed explicit close records new
  # priority without rewriting an older marker that may be claimed concurrently.
  $existing = Get-ChildItem -LiteralPath $SnapshotQueueDirectory -Filter "*-instance-$InstanceId-*.pending" -File -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($existing -and !$RecentClose) { Start-H2AdsSnapshotQueueWorker; return }
  $stamp = (Get-Date).ToUniversalTime().ToString("yyyyMMddHHmmssfff")
  $pendingPath = Join-Path $SnapshotQueueDirectory "$stamp-instance-$InstanceId-$([guid]::NewGuid().ToString('N')).pending"
  [string]$InstanceId | Set-Content -Path $pendingPath -Encoding ASCII -NoNewline
  Start-H2AdsSnapshotQueueWorker
}

function Restore-H2AdsProfileSnapshot([object]$Config, [int]$InstanceId) {
  $profileDirectory = Join-Path $ProfilesDirectory "instance-$InstanceId"
  if (Test-H2AdsProfileHasBrowserData $profileDirectory) { return $false }
  if (!(Get-Command tar.exe -ErrorAction SilentlyContinue)) { throw "tar.exe não está disponível para restaurar o snapshot H2ADS." }
  $archivePath = Join-Path $env:TEMP "h2ads-restore-$InstanceId-$([guid]::NewGuid().ToString('N')).tar.gz"
  $stagingDirectory = Join-Path $env:TEMP "h2ads-restore-$InstanceId-$([guid]::NewGuid().ToString('N'))"
  $headers = Get-WorkerHeaders $Config
  try {
    try {
      $response = Invoke-WebRequest -UseBasicParsing -Method Get -Uri "$($Config.panelUrl)/api/h2ads/worker/profiles/$InstanceId/snapshot" -Headers $headers -OutFile $archivePath -PassThru -TimeoutSec 45
    } catch {
      $statusCode = $null
      try { $statusCode = [int]$_.Exception.Response.StatusCode } catch { }
      if ($statusCode -eq 404) { return $false }
      throw
    }
    if (!(Test-Path $archivePath)) { throw "Snapshot H2ADS não foi baixado." }
    $expectedHash = [string]$response.Headers["X-H2ADS-Snapshot-SHA256"]
    $actualHash = (Get-FileHash -Algorithm SHA256 -Path $archivePath).Hash.ToLowerInvariant()
    if ([string]::IsNullOrWhiteSpace($expectedHash) -or $actualHash -ne $expectedHash.Trim().ToLowerInvariant()) { throw "Integridade do snapshot H2ADS restaurado não confere." }
    New-Item -ItemType Directory -Force -Path $stagingDirectory | Out-Null
    & tar.exe -xzf $archivePath -C $stagingDirectory
    if ($LASTEXITCODE -ne 0) { throw "Não foi possível extrair o snapshot H2ADS." }
    if (!(Test-H2AdsProfileHasBrowserData $stagingDirectory)) { throw "O snapshot H2ADS não contém dados de navegador válidos." }
    if (Test-Path $profileDirectory) { Remove-Item -Recurse -Force $profileDirectory }
    Move-Item -Path $stagingDirectory -Destination $profileDirectory
    $body = @{ state = "restored" } | ConvertTo-Json -Compress
    Invoke-WebRequest -UseBasicParsing -Method Post -Uri "$($Config.panelUrl)/api/h2ads/worker/profiles/$InstanceId/restore-result" -Headers $headers -ContentType "application/json" -Body $body -TimeoutSec 8 | Out-Null
    return $true
  } catch {
    try {
      $body = @{ state = "failed" } | ConvertTo-Json -Compress
      Invoke-WebRequest -UseBasicParsing -Method Post -Uri "$($Config.panelUrl)/api/h2ads/worker/profiles/$InstanceId/restore-result" -Headers $headers -ContentType "application/json" -Body $body -TimeoutSec 8 | Out-Null
    } catch { }
    throw
  } finally {
    Remove-Item -Force $archivePath -ErrorAction SilentlyContinue
    Remove-Item -Recurse -Force $stagingDirectory -ErrorAction SilentlyContinue
  }
}

function Invoke-BrowserSession([object]$Config, [object]$Payload) {
  $profileDirectory = Join-Path $ProfilesDirectory "instance-$($Payload.command.instanceId)"
  if (!(Test-Path (Join-Path $profileDirectory "h2ads-profile.json"))) { throw "Perfil local não preparado." }
  # A sessão interativa usa o Chrome normal assinado. O Chrome for Testing fica
  # separado para validações técnicas e não deve marcar a navegação como teste.
  Ensure-DedicatedBrowser
  Ensure-H2AdsBrowserFirewall
  $env:H2ADS_PANEL_URL = $Config.panelUrl
  $env:H2ADS_WORKER_KEY = $Config.workerKey
  $env:H2ADS_WORKER_TOKEN = Get-WorkerToken $Config
  $env:H2ADS_INSTANCE_ID = [string]$Payload.command.instanceId
  $env:H2ADS_COMMAND_ID = [string]$Payload.command.id
  $env:H2ADS_PROXY_JSON = ($Payload.proxy | ConvertTo-Json -Compress)
  $componentHashes = Get-WorkerComponentHashes
  $env:H2ADS_AGENT_VERSION = [string]$AgentVersion
  $env:H2ADS_AGENT_SCRIPT_SHA256 = [string]$componentHashes.agentScriptHash
  $env:H2ADS_RUNNER_SCRIPT_SHA256 = [string]$componentHashes.runnerScriptHash
  $env:H2ADS_SESSION_SCRIPT_SHA256 = [string]$componentHashes.sessionScriptHash
  $env:H2ADS_SESSION_IO_SCRIPT_SHA256 = [string]$componentHashes.sessionIoScriptHash
  $env:H2ADS_PROFILE_DIRECTORY = $profileDirectory
  if (!(Test-H2AdsBrowserFirewall)) { throw "Chrome H2ADS sem kill switch verificado. Nao abrir instancia." }
  $env:H2ADS_BROWSER_EXECUTABLE = $DedicatedChromePath
  # Sessões normais não expõem CDP/remote debugging: esse sinal pode marcar
  # navigator.webdriver e provocar desafios em sites que não são da Uber.
  # O modo remoto deverá ser iniciado por uma sessão separada e explícita.
  $env:H2ADS_REMOTE_DEBUG = "0"
  try {
    Start-Process -FilePath "node.exe" -ArgumentList "`"$SessionRunnerPath`"" -WindowStyle Hidden | Out-Null
  } finally {
    Remove-Item Env:H2ADS_PANEL_URL, Env:H2ADS_WORKER_KEY, Env:H2ADS_WORKER_TOKEN, Env:H2ADS_INSTANCE_ID, Env:H2ADS_COMMAND_ID, Env:H2ADS_PROXY_JSON, Env:H2ADS_AGENT_VERSION, Env:H2ADS_AGENT_SCRIPT_SHA256, Env:H2ADS_RUNNER_SCRIPT_SHA256, Env:H2ADS_SESSION_SCRIPT_SHA256, Env:H2ADS_SESSION_IO_SCRIPT_SHA256, Env:H2ADS_PROFILE_DIRECTORY, Env:H2ADS_BROWSER_EXECUTABLE, Env:H2ADS_REMOTE_DEBUG -ErrorAction SilentlyContinue
  }
}

function Get-H2AdsProfileLastSnapshotAt([string]$ProfileDirectory) {
  $manifestPath = Join-Path $ProfileDirectory "h2ads-profile.json"
  if (!(Test-Path $manifestPath)) { return $null }
  try {
    $manifest = Get-Content -Raw -Path $manifestPath | ConvertFrom-Json
    return [string]$manifest.lastSnapshotAt
  } catch {
    return $null
  }
}


# Reconcile a persisted session only with positive evidence that its recorded
# processes are gone. A PID may now belong to another process after restart.
function Test-H2AdsRecordedProcessGone([int]$RecordedId, [DateTimeOffset]$RecordedAt, [string]$ExpectedName, [DateTimeOffset]$BootTime) {
  if ($RecordedId -lt 1) { return $false }
  if ($BootTime -ne [DateTimeOffset]::MinValue -and $RecordedAt -lt $BootTime) { return $true }
  $process = Get-CimInstance Win32_Process -Filter "ProcessId = $RecordedId" -ErrorAction Stop
  if ($null -eq $process) { return $true }
  if ([string]::IsNullOrWhiteSpace([string]$process.Name)) { return $false }
  if ($process.Name -ne $ExpectedName) { return $true }
  if ($null -eq $process.CreationDate) { return $false }
  # Allow for the small interval between process launch and metadata persistence.
  return ([DateTimeOffset]$process.CreationDate -gt $RecordedAt.AddSeconds(5))
}

function Get-H2AdsRecoveryBootTime {
  try {
    $os = Get-CimInstance Win32_OperatingSystem -ErrorAction Stop
    if ($null -ne $os.LastBootUpTime) { return [DateTimeOffset]$os.LastBootUpTime }
  } catch { }
  return [DateTimeOffset]::MinValue
}

# Never terminate a process here. Only remove a verified orphan runner lock.
# The session JSON and all profile files stay intact.
function Repair-H2AdsOrphanSession([int]$InstanceId, [DateTimeOffset]$BootTime) {
  if ($InstanceId -lt 1) { return $false }
  $profileDirectory = Join-Path $ProfilesDirectory "instance-$InstanceId"
  $sessionPath = Join-Path $profileDirectory "h2ads-browser-session.json"
  $lockPath = Join-Path $profileDirectory "h2ads-session-runner.lock"
  if (!(Test-Path -LiteralPath $sessionPath)) { return $false }
  try {
    $rawSession = Get-Content -Raw -LiteralPath $sessionPath -ErrorAction Stop
    $session = $rawSession | ConvertFrom-Json -ErrorAction Stop
    if ([int]$session.instanceId -ne $InstanceId -or [string]::IsNullOrWhiteSpace([string]$session.startedAt)) { return $false }
    $started = [DateTimeOffset]::Parse([string]$session.startedAt)
    if (!(Test-H2AdsRecordedProcessGone ([int]$session.nodePid) $started "node.exe" $BootTime)) { return $false }
    if (!(Test-H2AdsRecordedProcessGone ([int]$session.browserPid) $started "chrome.exe" $BootTime)) { return $false }
    $rawLock = $null
    if (Test-Path -LiteralPath $lockPath) {
      $rawLock = Get-Content -Raw -LiteralPath $lockPath -ErrorAction Stop
      $lock = $rawLock | ConvertFrom-Json -ErrorAction Stop
      if ([string]::IsNullOrWhiteSpace([string]$lock.startedAt)) { return $false }
      $lockStarted = [DateTimeOffset]::Parse([string]$lock.startedAt)
      if (!(Test-H2AdsRecordedProcessGone ([int]$lock.pid) $lockStarted "node.exe" $BootTime)) { return $false }
    }
    # A current browser using this profile vetoes reconciliation regardless of PID.
    if (Test-H2AdsProfileChromeBusy $profileDirectory) { return $false }
    if ((Get-Content -Raw -LiteralPath $sessionPath -ErrorAction Stop) -cne $rawSession) { return $false }
    if ($null -ne $rawLock) {
      if ((Get-Content -Raw -LiteralPath $lockPath -ErrorAction Stop) -cne $rawLock) { return $false }
      Remove-Item -LiteralPath $lockPath -Force -ErrorAction Stop
    } elseif (Test-Path -LiteralPath $lockPath) { return $false }
    if (Test-H2AdsProfileBusy $profileDirectory) { return $false }
    return $true
  } catch { return $false }
}

$script:H2AdsRecoveredSessions = @{}

function Invoke-H2AdsSessionReconciliation([object]$Config) {
  $bootTime = Get-H2AdsRecoveryBootTime
  if ($bootTime -eq [DateTimeOffset]::MinValue) { return }
  foreach ($directory in @(Get-ChildItem -LiteralPath $ProfilesDirectory -Directory -ErrorAction SilentlyContinue)) {
    if ($directory.Name -notmatch '^instance-([1-9][0-9]*)$') { continue }
    $instanceId = [int]$Matches[1]
    $sessionPath = Join-Path $directory.FullName "h2ads-browser-session.json"
    try {
      if (!(Test-Path -LiteralPath $sessionPath)) { continue }
      $session = Get-Content -Raw -LiteralPath $sessionPath -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop
      if ([string]::IsNullOrWhiteSpace([string]$session.startedAt)) { continue }
      # Automatic recovery is strictly limited to sessions from before this boot.
      if ([DateTimeOffset]::Parse([string]$session.startedAt) -ge $bootTime) { continue }
      $fingerprint = "$($session.startedAt)|$($session.nodePid)|$($session.browserPid)|$($session.lastClosedAt)"
      if ($script:H2AdsRecoveredSessions[$instanceId] -eq $fingerprint) { continue }
      if (!(Repair-H2AdsOrphanSession $instanceId $bootTime)) { continue }
      # Existing authenticated, assignment-checked runtime state endpoint.
      $body = @{ state = "closed"; recoveryBootAt = $bootTime.ToUniversalTime().ToString("o") } | ConvertTo-Json -Compress
      Invoke-WebRequest -UseBasicParsing -Method Post -Uri "$($Config.panelUrl)/api/h2ads/worker/runs/$instanceId/state" -Headers (Get-WorkerHeaders $Config) -ContentType "application/json" -Body $body -TimeoutSec 5 -ErrorAction Stop | Out-Null
      $script:H2AdsRecoveredSessions[$instanceId] = $fingerprint
      if ([string]::IsNullOrWhiteSpace([string]$session.lastClosedAt) -and (Test-H2AdsProfileHasBrowserData $directory.FullName)) {
        try { Queue-H2AdsProfileSnapshot $instanceId } catch { }
      }
    } catch { }
  }
}


# A live PID is not sufficient evidence of ownership. Obtain a process handle
# only after checking its image, command line, creation time and session lock.
function Get-H2AdsOwnedCloseProcess([int]$RecordedId, [DateTimeOffset]$RecordedAt, [string]$ExpectedName, [string]$ProfileDirectory) {
  $cim = Get-CimInstance Win32_Process -Filter "ProcessId = $RecordedId" -ErrorAction Stop
  if ($null -eq $cim -or $cim.Name -ne $ExpectedName -or $null -eq $cim.CreationDate -or
      [string]::IsNullOrWhiteSpace([string]$cim.CommandLine) -or [string]::IsNullOrWhiteSpace([string]$cim.ExecutablePath)) {
    throw "close_identity_unverified"
  }
  $created = [DateTimeOffset]$cim.CreationDate
  if ($created -gt $RecordedAt) { throw "close_identity_unverified" }
  if ($ExpectedName -eq "chrome.exe") {
    $image = [System.IO.Path]::GetFullPath([string]$cim.ExecutablePath)
    if (!$image.Equals([System.IO.Path]::GetFullPath($DedicatedChromePath), [StringComparison]::OrdinalIgnoreCase) -and
        !$image.Equals([System.IO.Path]::GetFullPath($TestingChromePath), [StringComparison]::OrdinalIgnoreCase)) { throw "close_identity_unverified" }
    $profile = [regex]::Escape($ProfileDirectory)
    $argumentPattern = '(?i)(?:^|\s)"?--user-data-dir=(?:"?' + $profile + '")(?=\s|$)|(?:^|\s)--user-data-dir=' + $profile + '(?=\s|$)'
    if ([string]$cim.CommandLine -notmatch $argumentPattern) { throw "close_identity_unverified" }
  } elseif ($ExpectedName -eq "node.exe") {
    $lockPath = Join-Path $ProfileDirectory "h2ads-session-runner.lock"
    $lock = Get-Content -Raw -LiteralPath $lockPath -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop
    $lockAt = [DateTimeOffset]::Parse([string]$lock.startedAt)
    if ([int]$lock.pid -ne $RecordedId -or $created -gt $lockAt -or $created -lt $lockAt.AddSeconds(-60)) { throw "close_identity_unverified" }
    $runner = [regex]::Escape($SessionRunnerPath)
    if ([string]$cim.CommandLine -notmatch ('(?i)(?:^|\s)(?:"' + $runner + '"|' + $runner + ')(?=\s|$)')) { throw "close_identity_unverified" }
  } else { throw "close_identity_unverified" }
  $process = Get-Process -Id $RecordedId -ErrorAction Stop
  $null = $process.Handle
  if ([Math]::Abs((([DateTimeOffset]$process.StartTime) - $created).TotalSeconds) -gt 1 -or $process.HasExited) {
    $process.Dispose()
    throw "close_identity_unverified"
  }
  return $process
}

function Close-BrowserSession([object]$Config, [object]$Payload) {
  $instanceId = [int]$Payload.command.instanceId
  $profileDirectory = Join-Path $ProfilesDirectory "instance-$instanceId"
  $sessionPath = Join-Path $profileDirectory "h2ads-browser-session.json"
  $snapshotBefore = Get-H2AdsProfileLastSnapshotAt $profileDirectory
  $nodePid = $null
  $browserPid = $null

  if (Test-Path $sessionPath) {
    try {
      $session = Get-Content -Raw -Path $sessionPath | ConvertFrom-Json
      if ($session.nodePid) { $nodePid = [int]$session.nodePid }
      if ($session.browserPid) { $browserPid = [int]$session.browserPid }
    } catch { }
  }

  # Resolve both identities before acting on either process. Missing proof
  # blocks the close; never use taskkill with a numeric PID from disk.
  $browserProcess = $null
  $nodeProcess = $null
  try {
    if ($nodePid -or $browserPid) {
      if ([int]$session.instanceId -ne $instanceId -or [string]::IsNullOrWhiteSpace([string]$session.startedAt)) { throw "close_identity_unverified" }
      $started = [DateTimeOffset]::Parse([string]$session.startedAt)
      $bootTime = Get-H2AdsRecoveryBootTime
      if (Repair-H2AdsOrphanSession $instanceId $bootTime) {
        $nodePid = $null
        $browserPid = $null
      } else {
        if ($nodePid -and !(Test-H2AdsRecordedProcessGone $nodePid $started "node.exe" $bootTime)) {
          $nodeProcess = Get-H2AdsOwnedCloseProcess $nodePid $started "node.exe" $profileDirectory
        }
        if ($browserPid -and !(Test-H2AdsRecordedProcessGone $browserPid $started "chrome.exe" $bootTime)) {
          $browserProcess = Get-H2AdsOwnedCloseProcess $browserPid $started "chrome.exe" $profileDirectory
        }
      }
    }
    if ($null -ne $browserProcess -and !$browserProcess.HasExited) {
      $null = $browserProcess.CloseMainWindow()
      if (!$browserProcess.WaitForExit(15000)) {
        $browserProcess.Kill()
        if (!$browserProcess.WaitForExit(3000)) { throw "close_process_still_running" }
      }
    }
    if ($null -ne $nodeProcess -and !$nodeProcess.HasExited) {
      if (!$nodeProcess.WaitForExit(25000)) {
        $nodeProcess.Kill()
        if (!$nodeProcess.WaitForExit(3000)) { throw "close_process_still_running" }
      }
    }
  } catch {
    $category = if ($_.Exception.Message -eq "close_process_still_running") { "close_process_still_running" } else { "close_verification_failed" }
    Complete-LocalCommandFailure $Config $Payload $category
    return
  } finally {
    if ($null -ne $browserProcess) { $browserProcess.Dispose() }
    if ($null -ne $nodeProcess) { $nodeProcess.Dispose() }
  }

  # Remove only an explicitly identified orphan lock. Unreadable locks fail closed.
  $runnerLockPath = Join-Path $profileDirectory "h2ads-session-runner.lock"
  if (Test-Path -LiteralPath $runnerLockPath) {
    try {
      $lockPid = [int]((Get-Content -Raw -LiteralPath $runnerLockPath -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop).pid)
      if ($lockPid -gt 0 -and !(Get-Process -Id $lockPid -ErrorAction SilentlyContinue)) {
        Remove-Item -LiteralPath $runnerLockPath -Force -ErrorAction Stop
      } else {
        Complete-LocalCommandFailure $Config $Payload "close_process_still_running"
        return
      }
    } catch {
      Complete-LocalCommandFailure $Config $Payload "close_verification_failed"
      return
    }
  }

  # Read-only verification also catches a browser whose session metadata is missing.
  try {
    if (Test-H2AdsProfileBusy $profileDirectory) {
      Complete-LocalCommandFailure $Config $Payload "close_process_still_running"
      return
    }
  } catch {
    Complete-LocalCommandFailure $Config $Payload "close_verification_failed"
    return
  }

  # Preserve the local profile and queue its backup independently of panel I/O.
  try {
    $snapshotAfter = Get-H2AdsProfileLastSnapshotAt $profileDirectory
    if ([string]::IsNullOrWhiteSpace($snapshotAfter) -or $snapshotAfter -eq $snapshotBefore) {
      Queue-H2AdsProfileSnapshot $instanceId -RecentClose
    }
  } catch { Write-Warning "H2ADS: backup pendente; perfil local preservado." }

  $body = @{ command = "close_browser"; state = "closed" } | ConvertTo-Json -Compress
  for ($ackAttempt = 0; $ackAttempt -lt 2; $ackAttempt++) {
    try {
      Invoke-WebRequest -UseBasicParsing -Method Post -Uri "$($Config.panelUrl)/api/h2ads/worker/commands/$($Payload.command.id)/result" -Headers (Get-WorkerHeaders $Config) -ContentType "application/json" -Body $body -TimeoutSec 8 | Out-Null
      return
    } catch {
      # Never execute the close again; only retry the same acknowledgement.
      if ($_.Exception.Response -and [int]$_.Exception.Response.StatusCode -eq 409) { break }
      if ($ackAttempt -eq 0) { Start-Sleep -Milliseconds 750 }
    }
  }
  Write-Warning "H2ADS: browser encerrado localmente; confirmacao do painel indisponivel."
}

function Initialize-InstanceProfile([int]$InstanceId) {
  $profileDirectory = Join-Path $ProfilesDirectory "instance-$InstanceId"
  New-Item -ItemType Directory -Force -Path $profileDirectory | Out-Null
  $manifestPath = Join-Path $profileDirectory "h2ads-profile.json"
  if (!(Test-Path $manifestPath)) {
    @{ instanceId = $InstanceId; profileVersion = 1; createdAt = (Get-Date).ToUniversalTime().ToString("o") } | ConvertTo-Json -Compress | Set-Content -Path $manifestPath -Encoding UTF8 -NoNewline
  }
}

function Get-WorkerErrorCategory([object]$ErrorRecord) {
  $message = [string]$ErrorRecord.Exception.Message
  if ($message -like "*Node.js*") { return "node_missing" }
  if ($message -like "*npm*") { return "npm_missing" }
  if ($message -like "*Perfil local*") { return "profile_missing" }
  if ($message -like "*snapshot H2ADS*" -or $message -like "*Snapshot H2ADS*") { return "profile_snapshot_failed" }
  if ($message -like "*relay local*") { return "relay_setup_failed" }
  if ($message -like "*Chrome for Testing*" -and $message -like "*Administrador*") { return "testing_browser_admin_required" }
  if ($message -like "*Versao inesperada do Chrome for Testing*") { return "testing_browser_version_mismatch" }
  if ($message -like "*Firewall do Chrome for Testing*" -or $message -like "*Kill switch do Chrome for Testing*") { return "testing_browser_firewall_unavailable" }
  if ($message -like "*Firewall H2ADS*" -or $message -like "*kill switch rígido*") { return "hard_kill_switch_unavailable" }
  if ($message -like "*Chrome dedicado*" -or $message -like "*Google Chrome*") { return "dedicated_browser_unavailable" }
  if ($message -like "*Protecao de vazamento H2ADS*") { return "leak_protection_failed" }
  return "worker_execution_failed"
}

function Complete-LocalCommandFailure([object]$Config, [object]$Payload, [string]$ErrorCategory) {
  if ($null -eq $Payload -or $null -eq $Payload.command) { return }
  $commandName = [string]$Payload.command.command
  if ($commandName -notin @("prepare_browser", "launch_browser", "close_browser")) { return }
  $body = @{ command = $commandName; state = "blocked"; errorCategory = $ErrorCategory } | ConvertTo-Json -Compress
  try {
    Invoke-WebRequest -UseBasicParsing -Method Post -Uri "$($Config.panelUrl)/api/h2ads/worker/commands/$($Payload.command.id)/result" -Headers (Get-WorkerHeaders $Config) -ContentType "application/json" -Body $body -TimeoutSec 8 | Out-Null
  } catch { }
}

function Invoke-H2AdsPendingInstanceDeletion([object]$Config) {
  $headers = Get-WorkerHeaders $Config
  try {
    $response = Invoke-WebRequest -UseBasicParsing -Method Get -Uri "$($Config.panelUrl)/api/h2ads/worker/deletions/next" -Headers $headers -TimeoutSec 12
  } catch { return }
  if ($response.StatusCode -eq 204 -or [string]::IsNullOrWhiteSpace($response.Content)) { return }
  $request = $response.Content | ConvertFrom-Json
  $instanceId = [int]$request.instanceId
  if ($instanceId -le 0) { return }
  if ($request.state -eq "pending") {
    $profile = Join-Path $ProfilesDirectory "instance-$instanceId"
    $sessionFile = Join-Path $profile "h2ads-browser-session.json"
    $lockFile = Join-Path $profile "h2ads-session-runner.lock"
    if (Test-Path -LiteralPath $lockFile) {
      try {
        $locked = Get-Content -Raw -LiteralPath $lockFile | ConvertFrom-Json
        if ($locked.pid -and (Get-Process -Id ([int]$locked.pid) -ErrorAction SilentlyContinue)) { return }
      } catch { return }
    }
    if (Test-Path -LiteralPath $sessionFile) {
      try {
        $session = Get-Content -Raw -LiteralPath $sessionFile | ConvertFrom-Json
        foreach ($pidToCheck in @($session.nodePid, $session.browserPid)) {
          if ($pidToCheck -and (Get-Process -Id ([int]$pidToCheck) -ErrorAction SilentlyContinue)) { return }
        }
      } catch { return }
    }
    try {
      $all = @(Get-CimInstance Win32_Process -Filter "Name = 'chrome.exe' OR Name = 'node.exe' OR Name = 'tar.exe'" -ErrorAction Stop)
      foreach ($proc in $all) {
        $line = [string]$proc.CommandLine
        if ([string]::IsNullOrWhiteSpace($line)) { return }
        if ($line.IndexOf($profile, [StringComparison]::OrdinalIgnoreCase) -ge 0) { return }
      }
    } catch { return }
    # Mutex below is shared with the snapshot process. A running but idle
    # snapshot worker is safe; it cannot overlap this cleanup.
    $safeWorkerKey = ([string]$Config.workerKey) -replace '[^A-Za-z0-9_-]', '_'
    $createdNew = $false
    $queueMutex = New-Object System.Threading.Mutex($true, "Local\H2AdsSnapshotQueue-$safeWorkerKey", [ref]$createdNew)
    # Antes de tentar o mutex, pede ao processador de snapshots para
    # ceder a vez após o arquivo atual, sem interromper uma gravação.
    [string]$instanceId | Set-Content -LiteralPath $DeletionPriorityPath -Encoding ASCII -NoNewline -ErrorAction Stop
    if (!$createdNew) { $queueMutex.Dispose(); return }
    try {
      if (!(Test-Path -LiteralPath $SnapshotQueueDirectory)) {
        New-Item -ItemType Directory -Path $SnapshotQueueDirectory -Force -ErrorAction Stop | Out-Null
      }
      if (Test-Path -LiteralPath $profile) {
        $rootInfo = Get-Item -LiteralPath $profile -Force -ErrorAction Stop
        if ($rootInfo.Attributes -band [System.IO.FileAttributes]::ReparsePoint) { return }
        $linked = @(Get-ChildItem -LiteralPath $profile -Recurse -Force -Attributes ReparsePoint -ErrorAction Stop)
        if ($linked.Count -gt 0) { return }
      }
      $files = @(Get-ChildItem -LiteralPath $SnapshotQueueDirectory -File -ErrorAction Stop |
        Where-Object { $_.Name -match "^(?:\d+-)?instance-$instanceId(?:-|\.)" })
      foreach ($file in $files) { Remove-Item -LiteralPath $file.FullName -Force -ErrorAction Stop }
      if (Test-Path -LiteralPath $profile) { Remove-Item -LiteralPath $profile -Force -Recurse -ErrorAction Stop }
      if (Test-Path -LiteralPath $profile) { return }
      $remaining = @(Get-ChildItem -LiteralPath $SnapshotQueueDirectory -File -ErrorAction Stop |
        Where-Object { $_.Name -match "^(?:\d+-)?instance-$instanceId(?:-|\.)" })
      if ($remaining.Count -gt 0) { return }

      # Limpa arquivos temporários órfãos desta instância, inclusive arquivos
      # criados por um snapshot ou restauração interrompidos abruptamente.
      if (Test-Path -LiteralPath $env:TEMP) {
        foreach ($pattern in @("h2ads-profile-$instanceId-*.tar.gz", "h2ads-restore-$instanceId-*.tar.gz")) {
          $tempArchives = @(Get-ChildItem -LiteralPath $env:TEMP -Filter $pattern -File -ErrorAction Stop)
          foreach ($archive in $tempArchives) {
            if ($archive.Attributes -band [System.IO.FileAttributes]::ReparsePoint) { return }
            Remove-Item -LiteralPath $archive.FullName -Force -ErrorAction Stop
          }
          if (@(Get-ChildItem -LiteralPath $env:TEMP -Filter $pattern -File -ErrorAction Stop).Count -gt 0) { return }
        }
        $tempDirs = @(Get-ChildItem -LiteralPath $env:TEMP -Filter "h2ads-restore-$instanceId-*" -Directory -ErrorAction Stop)
        foreach ($dir in $tempDirs) {
          if ($dir.Attributes -band [System.IO.FileAttributes]::ReparsePoint) { return }
          if (@(Get-ChildItem -LiteralPath $dir.FullName -Recurse -Force -Attributes ReparsePoint -ErrorAction Stop).Count -gt 0) { return }
          Remove-Item -LiteralPath $dir.FullName -Recurse -Force -ErrorAction Stop
        }
        if (@(Get-ChildItem -LiteralPath $env:TEMP -Filter "h2ads-restore-$instanceId-*" -Directory -ErrorAction Stop).Count -gt 0) { return }
      }
    } finally {
      try { $queueMutex.ReleaseMutex() } catch { }
      $queueMutex.Dispose()
      Remove-Item -LiteralPath $DeletionPriorityPath -Force -ErrorAction SilentlyContinue
    }
  }
  try {
    Invoke-WebRequest -UseBasicParsing -Method Post -Uri "$($Config.panelUrl)/api/h2ads/worker/deletions/$instanceId/local-removed" -Headers $headers -TimeoutSec 15 | Out-Null
  } catch { }
}

function Invoke-PendingBrowserCommand([object]$Config) {
  $headers = Get-WorkerHeaders $Config
  $payload = $null
  try {
    $response = Invoke-WebRequest -UseBasicParsing -Method Post -Uri "$($Config.panelUrl)/api/h2ads/worker/commands/next" -Headers $headers -TimeoutSec 15
    if ($response.StatusCode -eq 204 -or [string]::IsNullOrWhiteSpace($response.Content)) { return }
    $payload = $response.Content | ConvertFrom-Json
    if ($payload.command.command -eq "prepare_browser") {
      Ensure-BrowserPreparationComponent $Config
      $leakProtection = Test-H2AdsLeakProtection
      $runnerInput = @{ command = $payload.command.command; proxy = $payload.proxy } | ConvertTo-Json -Depth 5 -Compress
      $runnerOutput = $runnerInput | & node.exe $RunnerPath
      $result = $runnerOutput | ConvertFrom-Json
      if ($result.state -eq "proxy_verified" -and ![string]::IsNullOrWhiteSpace($result.observedIp)) {
        Restore-H2AdsProfileSnapshot $Config ([int]$payload.command.instanceId) | Out-Null
        Initialize-InstanceProfile ([int]$payload.command.instanceId)
        $resultBody = @{
          command = "prepare_browser"
          state = "proxy_verified"
          observedIp = $result.observedIp
          leakProtection = $leakProtection
        } | ConvertTo-Json -Depth 4 -Compress
      } else {
        $runnerError = [string]$result.errorCategory
        if ([string]::IsNullOrWhiteSpace($runnerError)) { $runnerError = "proxy_unavailable" }
        $resultBody = @{ command = "prepare_browser"; state = "blocked"; errorCategory = $runnerError } | ConvertTo-Json -Compress
      }
      Invoke-WebRequest -UseBasicParsing -Method Post -Uri "$($Config.panelUrl)/api/h2ads/worker/commands/$($payload.command.id)/result" -Headers $headers -ContentType "application/json" -Body $resultBody -TimeoutSec 8 | Out-Null
      return
    }
    if ($payload.command.command -eq "launch_browser") {
      Ensure-BrowserPreparationComponent $Config
      Invoke-BrowserSession $Config $payload
      return
    }
    if ($payload.command.command -eq "close_browser") {
      Close-BrowserSession $Config $payload
      return
    }
  } catch {
    Complete-LocalCommandFailure $Config $payload (Get-WorkerErrorCategory $_)
  }
}

# Match only the official installed script and exact mode, never another
# PowerShell script or a browser/session process. The old updater creates the
# .previous file before replacing the script and invokes -EnableExtensionBrowser.
function Get-H2AdsInstalledWorkerProcesses([string]$Mode) {
  $escapedPath = [regex]::Escape($InstalledScriptPath)
  $escapedMode = [regex]::Escape($Mode)
  $pattern = '(?i)(?:^|\s)-File\s+(?:"' + $escapedPath + '"|' + $escapedPath + ')\s+-' + $escapedMode + '(?:\s|$)'
  return @(Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe' OR Name = 'pwsh.exe'" -ErrorAction Stop |
    Where-Object { $_.CommandLine -match $pattern })
}

function Test-H2AdsSnapshotUpdateActive {
  # A stale rollback file alone must never suspend the queue indefinitely.
  if (!(Test-Path -LiteralPath "$InstalledScriptPath.previous")) { return $false }
  return (@(Get-H2AdsInstalledWorkerProcesses "Update").Count -gt 0)
}

function Get-H2AdsSnapshotTarInstanceId([object]$NativeProcess) {
  if ($NativeProcess.Name -ne 'tar.exe') { return $null }
  $tempRoot = [regex]::Escape($env:TEMP.TrimEnd('\'))
  $profileRoot = [regex]::Escape($ProfilesDirectory.TrimEnd('\'))
  $pattern = '(?i)(?:^|\s)-czf\s+"?' + $tempRoot + '\\h2ads-profile-(?<id>[1-9]\d*)-[a-f0-9]{32}\.tar\.gz"?\s+-C\s+"?' + $profileRoot + '\\instance-\k<id>"?\s+\.(?:\s|$)'
  $match = [regex]::Match([string]$NativeProcess.CommandLine, $pattern)
  if (!$match.Success) { return $null }
  return $match.Groups['id'].Value
}

function Test-H2AdsSnapshotTarActive {
  # A surviving compressor must not overlap a new compression round.
  foreach ($native in @(Get-CimInstance Win32_Process -Filter "Name = 'tar.exe'" -ErrorAction Stop)) {
    if (Get-H2AdsSnapshotTarInstanceId $native) { return $true }
  }
  return $false
}

function Stop-H2AdsVerifiedSnapshotProcess([object]$Recorded) {
  $process = Get-Process -Id ([int]$Recorded.ProcessId) -ErrorAction SilentlyContinue
  if (!$process) { return }
  try {
    $null = $process.Handle
    if (!$Recorded.CreationDate -or
        $process.ProcessName -ne [IO.Path]::GetFileNameWithoutExtension([string]$Recorded.Name) -or
        [Math]::Abs(($process.StartTime.ToUniversalTime() - $Recorded.CreationDate.ToUniversalTime()).TotalMilliseconds) -ge 1000) {
      throw "snapshot_update_process_identity_unverified"
    }
    if (!$process.HasExited) {
      try { $process.Kill() } catch { if (!$process.HasExited) { throw } }
    }
    if (!$process.WaitForExit(10000)) { throw "snapshot_update_process_stop_failed" }
  } finally {
    $process.Dispose()
  }
}

function Get-H2AdsOwnedSnapshotTarChildren([object]$WorkerProcess) {
  $workerPid = [int]$WorkerProcess.ProcessId
  foreach ($native in @(Get-CimInstance Win32_Process -Filter "ParentProcessId = $workerPid AND Name = 'tar.exe'" -ErrorAction Stop)) {
    if (!$native.CreationDate -or !$WorkerProcess.CreationDate -or
        $native.CreationDate -lt $WorkerProcess.CreationDate -or !(Get-H2AdsSnapshotTarInstanceId $native)) {
      throw "snapshot_update_child_identity_unverified"
    }
    $native
  }
}

function Stop-H2AdsSnapshotWorkersForUpdate {
  if (!(Test-H2AdsSnapshotUpdateActive)) { throw "snapshot_update_context_unverified" }
  foreach ($worker in @(Get-H2AdsInstalledWorkerProcesses "SnapshotQueueWorker")) {
    if ([int]$worker.ProcessId -eq $PID) { throw "snapshot_update_process_identity_unverified" }
    # Validate children before stopping the parent. Then scan again for a child
    # spawned in the interval. Leave every .pending/.working marker untouched.
    $children = @(Get-H2AdsOwnedSnapshotTarChildren $worker)
    Stop-H2AdsVerifiedSnapshotProcess $worker
    $children += @(Get-H2AdsOwnedSnapshotTarChildren $worker)
    foreach ($child in @($children | Sort-Object ProcessId, CreationDate -Unique)) {
      Stop-H2AdsVerifiedSnapshotProcess $child
    }
  }
  # Refuse a successful update if a verified old worker/compressor survived.
  # Never kill an unowned orphan or remove its archive.
  if (@(Get-H2AdsInstalledWorkerProcesses "SnapshotQueueWorker").Count -gt 0 -or (Test-H2AdsSnapshotTarActive)) {
    throw "snapshot_update_process_stop_failed"
  }
}

function Stop-ExistingWorkerProcesses {
  try {
    $processes = Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe' OR Name = 'pwsh.exe'" | Where-Object {
      $_.ProcessId -ne $PID -and
      $_.CommandLine -like "*$InstalledScriptPath*" -and
      $_.CommandLine -match '(?i)(?:^|\s)-Run(?:\s|$)'
    }
    foreach ($process in $processes) {
      Stop-Process -Id $process.ProcessId -Force -ErrorAction SilentlyContinue
    }
  } catch { }
}

function Ensure-WorkerScheduledTask {
  $action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$InstalledScriptPath`" -Run"
  $trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
  $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Description "Presença autenticada e controle local do H2 Ads Browser Worker" -Force | Out-Null
}

function Ensure-BackgroundLauncher {
  $taskNameEscaped = $TaskName.Replace('"', '""')
  $launcherContent = @"
Set shell = CreateObject("WScript.Shell")
shell.Run "schtasks.exe /Run /TN ""$taskNameEscaped""", 0, False
Set shell = Nothing
"@
  $launcherContent | Set-Content -Path $LauncherPath -Encoding ASCII -NoNewline
}

function Start-InstalledWorker {
  try {
    Start-ScheduledTask -TaskName $TaskName -ErrorAction Stop
    return
  } catch { }
  Start-Process -FilePath "powershell.exe" -ArgumentList "-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$InstalledScriptPath`" -Run" -WindowStyle Hidden
}

function Ensure-DesktopShortcut {
  $desktop = [Environment]::GetFolderPath("Desktop")
  if ([string]::IsNullOrWhiteSpace($desktop)) { return }
  Ensure-BackgroundLauncher
  $shortcutPath = Join-Path $desktop $ShortcutName
  $shell = New-Object -ComObject WScript.Shell
  $shortcut = $shell.CreateShortcut($shortcutPath)
  $shortcut.TargetPath = "$env:SystemRoot\System32\wscript.exe"
  $shortcut.Arguments = "`"$LauncherPath`""
  $shortcut.WorkingDirectory = $WorkerDirectory
  $shortcut.Description = "Iniciar H2 Ads Browser Worker em segundo plano"
  $shortcut.IconLocation = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe,0"
  $shortcut.Save()
}

function Acquire-WorkerMutex([object]$Config) {
  $safeWorkerKey = ([string]$Config.workerKey) -replace '[^A-Za-z0-9_-]', '_'
  $createdNew = $false
  $mutex = New-Object System.Threading.Mutex($true, "Local\H2AdsWorker-$safeWorkerKey", [ref]$createdNew)
  if (!$createdNew) {
    $mutex.Dispose()
    return $null
  }
  return $mutex
}

# Prefer the latest closed/used profile, not the oldest pending request.
# Retry deadlines decide eligibility only. Never snapshot a profile in use.
function Get-H2AdsSnapshotQueueCandidates([DateTime]$NowUtc) {
  $items = @(Get-ChildItem -LiteralPath $SnapshotQueueDirectory -Filter "*.pending" -File -ErrorAction SilentlyContinue)
  $groups = @{}
  foreach ($pending in $items) {
    if ($pending.Name -notmatch 'instance-([1-9]\d*)-') { continue }
    $instanceId = 0
    if (![int]::TryParse($Matches[1], [ref]$instanceId) -or $instanceId -lt 1) { continue }
    if (!$groups.ContainsKey($instanceId)) { $groups[$instanceId] = New-Object 'System.Collections.Generic.List[object]' }
    $groups[$instanceId].Add($pending)
  }
  $candidates = @(
    foreach ($instanceId in $groups.Keys) {
      $markers = @($groups[$instanceId] | Sort-Object LastWriteTimeUtc, Name -Descending)
      $pending = $markers[0]
      $lastRequestedAt = $pending.LastWriteTimeUtc
      $eligibleAt = $lastRequestedAt
      $lastErrorPath = Join-Path $SnapshotQueueDirectory "instance-$instanceId.last-error.txt"
      if (Test-Path -LiteralPath $lastErrorPath) {
        try {
          $previousFailure = (Get-Content -Raw -LiteralPath $lastErrorPath -ErrorAction Stop).Trim()
          $lastFailureAt = (Get-Item -LiteralPath $lastErrorPath -ErrorAction Stop).LastWriteTimeUtc
          # Preserve the existing retry deadlines even after a new close request.
          $delayMinutes = 1
          if ($previousFailure -in @("assignment_rejected", "snapshot_compression_timeout", "snapshot_compression_stop_failed")) { $delayMinutes = 30 }
          elseif ($previousFailure -in @("profile_busy_local", "server_browser_open", "http_409_unclassified") -or $previousFailure -match '\b409\b') { $delayMinutes = 5 }
          elseif ($previousFailure -in @("encryption_key_unavailable", "storage_unavailable", "authentication_rejected", "rate_limited", "database_unavailable")) { $delayMinutes = 5 }
          $retryAt = $lastFailureAt.AddMinutes($delayMinutes)
          if ($retryAt -gt $eligibleAt) { $eligibleAt = $retryAt }
        } catch { continue }
      }
      if ($eligibleAt -gt $NowUtc) { continue }
      # Freeze marker metadata before upload. Requests created or modified during
      # upload must survive acknowledgement of the current snapshot.
      $covered = @($markers | ForEach-Object {
        [pscustomobject]@{ FullName = $_.FullName; LastWriteTimeUtc = $_.LastWriteTimeUtc; Length = $_.Length }
      })
      [pscustomobject]@{ Pending = $pending; InstanceId = $instanceId; EligibleAt = $eligibleAt; LastRequestedAt = $lastRequestedAt; CoveredMarkers = $covered }
    }
  )
  return ($candidates | Sort-Object @{Expression={$_.LastRequestedAt};Descending=$true}, @{Expression={$_.InstanceId};Descending=$false})
}

function Invoke-H2AdsSnapshotQueueRound([object]$config) {
  # Rescan after each completed attempt so a newly closed profile can jump ahead
  # of the older backlog. Never interrupt an upload or retry one ID twice per round.
  $attempts = 0
  $seen = @{}
  while ($true) {
    if (Test-H2AdsDeletionPriority) { break }
    if (Test-H2AdsSnapshotUpdateActive) { break }
    if (Test-H2AdsSnapshotTarActive) { break }
    if ($attempts -ge 8) { break }
    $candidate = $null
    foreach ($next in @(Get-H2AdsSnapshotQueueCandidates ([DateTime]::UtcNow))) {
      if (Test-H2AdsDeletionPriority) { break }
      $instanceId = $next.InstanceId
      if ($seen.ContainsKey($instanceId)) { continue }
      $seen[$instanceId] = $true
      $pending = $next.Pending
      $profileDirectory = Join-Path $ProfilesDirectory "instance-$instanceId"
      try {
        if (Test-H2AdsProfileBusy $profileDirectory) { continue }
      } catch { continue }
      $workingPath = "$($pending.FullName).working"
      if (Test-Path -LiteralPath $workingPath) { continue }
      try {
        Move-Item -LiteralPath $pending.FullName -Destination $workingPath -ErrorAction Stop
      } catch { continue }
      $candidate = $next
      break
    }
    if ($null -eq $candidate) { break }
    $attempts++

    $saved = $false
    $lastError = $null
    foreach ($delaySeconds in @(1, 3, 8)) {
      try {
        Start-Sleep -Seconds $delaySeconds
        $saved = [bool](Send-H2AdsProfileSnapshot $config $instanceId)
        if ($saved) { break }
        $lastError = "profile_not_ready"
      } catch {
        $lastError = Get-H2AdsSnapshotFailureCode $_
        # Conflicts, busy profiles and missing configuration do not improve
        # with immediate repetition. Retry them in a later queue cycle.
        if ($lastError -in @("profile_busy_local", "server_browser_open", "http_409_unclassified", "encryption_key_unavailable", "storage_unavailable", "assignment_rejected", "snapshot_compression_timeout", "snapshot_compression_stop_failed")) { break }
      }
    }

    if ($saved) {
      # The markers contain only instance IDs, not distinct snapshot archives.
      # A successful current-profile upload covers only unchanged markers seen
      # before that upload. Keep new requests, collisions and unreadable markers.
      Remove-Item -LiteralPath $workingPath -Force -ErrorAction SilentlyContinue
      foreach ($covered in $candidate.CoveredMarkers) {
        if ($covered.FullName -eq $pending.FullName) { continue }
        try {
          if (Test-Path -LiteralPath "$($covered.FullName).working") { continue }
          $currentMarker = Get-Item -LiteralPath $covered.FullName -ErrorAction Stop
          if ($currentMarker.LastWriteTimeUtc -ne $covered.LastWriteTimeUtc -or $currentMarker.Length -ne $covered.Length) { continue }
          if ((Get-Content -LiteralPath $covered.FullName -Raw -ErrorAction Stop).Trim() -ne [string]$instanceId) { continue }
          Remove-Item -LiteralPath $covered.FullName -Force -ErrorAction Stop
        } catch { }
      }
      Remove-Item -Force (Join-Path $SnapshotQueueDirectory "instance-$instanceId.last-error.txt") -ErrorAction SilentlyContinue
      continue
    }

    $retryPath = $workingPath -replace '\.working$', ''
    if ((Test-Path -LiteralPath $workingPath) -and !(Test-Path -LiteralPath $retryPath)) {
      Move-Item -LiteralPath $workingPath -Destination $retryPath -ErrorAction SilentlyContinue
    }
    $safeError = if ([string]::IsNullOrWhiteSpace($lastError)) { "profile_snapshot_failed" } else { $lastError }
    if ($safeError.Length -gt 240) { $safeError = $safeError.Substring(0, 240) }
    $safeError | Set-Content -Path (Join-Path $SnapshotQueueDirectory "instance-$instanceId.last-error.txt") -Encoding UTF8 -NoNewline
    # Continua para a proxima instancia; nao usa break aqui.
  }
}

if ($SnapshotQueueWorker) {
  if (Test-H2AdsSnapshotUpdateActive) { exit 0 }
  if (!(Test-Path $ConfigPath)) { exit 0 }
  $config = Get-Content -Raw -Path $ConfigPath | ConvertFrom-Json
  New-Item -ItemType Directory -Force -Path $SnapshotQueueDirectory | Out-Null
  $safeWorkerKey = ([string]$config.workerKey) -replace '[^A-Za-z0-9_-]', '_'
  $createdNew = $false
  $snapshotMutex = New-Object System.Threading.Mutex($true, "Local\H2AdsSnapshotQueue-$safeWorkerKey", [ref]$createdNew)
  if (!$createdNew) {
    $snapshotMutex.Dispose()
    exit 0
  }
  try {
    # Do not claim markers while an update or an orphan compressor is active.
    if ((Test-H2AdsSnapshotUpdateActive) -or (Test-H2AdsSnapshotTarActive)) { exit 0 }
    # Restore only abandoned requests while holding the exclusive snapshot mutex.
    Restore-H2AdsAbandonedSnapshotQueue
    Invoke-H2AdsSnapshotQueueRound $config
  } finally {
    try { $snapshotMutex.ReleaseMutex() } catch { }
    $snapshotMutex.Dispose()
  }
  exit 0
}

if ($EnableExtensionBrowser) {
  Install-H2AdsTestingBrowser
  # Migration from 1.4.16 / PR896: the old -Update invokes this new script
  # after replacing the file, but never stopped the old snapshot subprocess.
  if (Test-H2AdsSnapshotUpdateActive) { Stop-H2AdsSnapshotWorkersForUpdate }
  Write-Output "Chrome for Testing H2ADS instalado e firewall isolado validado. Chrome original preservado."
  exit 0
}

if ($Install) {
  if (!(Test-IsAdministrator)) { throw "Instale o H2ADS como Administrador para ativar o kill switch obrigatório." }
  if (!(Get-SystemChromeExecutable)) { throw "Google Chrome não está instalado neste computador." }
  New-Item -ItemType Directory -Force -Path $WorkerDirectory | Out-Null
  $validatedPairingCode = Read-PairingCode
  $claimBody = @{ pairingCode = $validatedPairingCode; computerName = Get-ComputerLabel; agentVersion = $AgentVersion } | ConvertTo-Json -Compress
  Remove-Variable -Name validatedPairingCode -ErrorAction SilentlyContinue
  $claimed = Invoke-RestMethod -Method Post -Uri "$($PanelUrl.TrimEnd('/'))/api/h2ads/worker/claim" -ContentType "application/json" -Body $claimBody
  Save-WorkerConfig $claimed
  Copy-Item -Path $PSCommandPath -Destination $InstalledScriptPath -Force
  Ensure-DedicatedBrowser
  Ensure-H2AdsBrowserFirewall
  Ensure-WorkerScheduledTask
  Ensure-BackgroundLauncher
  Ensure-DesktopShortcut
  Stop-ExistingWorkerProcesses
  Start-InstalledWorker
  Write-Output "Worker H2 Ads pareado com isolamento rígido e iniciado."
  exit 0
}

if ($Update) {
  if (!(Test-IsAdministrator)) { throw "Atualize o H2ADS como Administrador para instalar/verificar o kill switch obrigatório." }
  if (!(Test-Path $ConfigPath)) { throw "Configuração do Worker não encontrada. Faça o pareamento primeiro." }
  $config = Get-Content -Raw -Path $ConfigPath | ConvertFrom-Json
  $downloadPath = Join-Path $WorkerDirectory "H2AdsWorker.ps1.download"
  Invoke-WebRequest -UseBasicParsing -Uri "$($config.panelUrl)/api/h2ads/worker/windows-agent.ps1" -OutFile $downloadPath
  if (!(Test-Path $downloadPath) -or (Get-Item $downloadPath).Length -lt 1000) { throw "O agente atualizado não foi baixado corretamente." }
  $previousScriptPath = "$InstalledScriptPath.previous"
  Copy-Item -Path $InstalledScriptPath -Destination $previousScriptPath -Force
  try {
    Stop-ExistingWorkerProcesses
    Stop-H2AdsSnapshotWorkersForUpdate
    Copy-Item -Path $downloadPath -Destination $InstalledScriptPath -Force
    Remove-Item -Force $downloadPath -ErrorAction SilentlyContinue
    # Executa o script recém-baixado para aplicar a versão nova do CFT.
    & powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $InstalledScriptPath -EnableExtensionBrowser
    if ($LASTEXITCODE -ne 0) { throw "A atualização do Chrome for Testing terminou com código $LASTEXITCODE." }
    Ensure-DedicatedBrowser
    Ensure-H2AdsBrowserFirewall
    Remove-Item -Force $previousScriptPath -ErrorAction SilentlyContinue
    Start-InstalledWorker
    Write-Output "Agente H2 Ads e Chrome for Testing atualizados com rollback disponível."
    exit 0
  } catch {
    Copy-Item -Path $previousScriptPath -Destination $InstalledScriptPath -Force -ErrorAction SilentlyContinue
    Remove-Item -Force $previousScriptPath -ErrorAction SilentlyContinue
    Start-InstalledWorker
    throw
  }
}

if ($Run) {
  if (!(Test-Path $ConfigPath)) { throw "Configuração do Worker não encontrada. Faça o pareamento primeiro." }
  $config = Get-Content -Raw -Path $ConfigPath | ConvertFrom-Json
  try { Ensure-WorkerScheduledTask } catch { }
  try { Ensure-BackgroundLauncher } catch { }
  try { Ensure-DesktopShortcut } catch { }
  Stop-ExistingWorkerProcesses
  Start-Sleep -Milliseconds 250
  $workerMutex = Acquire-WorkerMutex $config
  if ($null -eq $workerMutex) { exit 0 }
  $nextHeartbeatAt = Get-Date
  $nextSnapshotQueueCheckAt = Get-Date
  $nextSessionReconciliationAt = Get-Date
  try {
    Ensure-BrowserPreparationComponent $config
    while ($true) {
      $now = Get-Date
      if ($now -ge $nextHeartbeatAt) {
        try { Invoke-WorkerHeartbeat $config } catch { Write-Warning "Heartbeat H2 Ads falhou; os hashes serão enviados na próxima tentativa." }
        $nextHeartbeatAt = $now.AddSeconds(20)
      }
      # A exclusão tem prioridade sobre o disparo de novos backups.
      try { Invoke-H2AdsPendingInstanceDeletion $config } catch { }
      if ($now -ge $nextSessionReconciliationAt) {
        try { Invoke-H2AdsSessionReconciliation $config } catch { }
        $nextSessionReconciliationAt = $now.AddSeconds(20)
      }
      if ($now -ge $nextSnapshotQueueCheckAt) {
        try { Start-H2AdsSnapshotQueueWorker } catch { }
        $nextSnapshotQueueCheckAt = $now.AddSeconds(20)
      }
      try { Invoke-PendingBrowserCommand $config } catch { }
      Start-Sleep -Seconds 2
    }
  } finally {
    try { $workerMutex.ReleaseMutex() } catch { }
    $workerMutex.Dispose()
  }
}

Write-Output "Use -Install para iniciar o pareamento ou -Update para atualizar um Worker já pareado."
