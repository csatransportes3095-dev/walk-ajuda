import { createHash, randomUUID } from "node:crypto";
import { execFile, spawn } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { createConnection, isIP } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { Server } from "proxy-chain";
import { readJsonWithRecovery, writeJsonWithRecovery } from "./session-json-io.mjs";

const execFileAsync = promisify(execFile);
const IP_CHECK_INTERVAL_MS = 15_000;
const KILL_SWITCH_CHECK_INTERVAL_MS = 5_000;
const BROWSER_HEALTH_CHECK_INTERVAL_MS = 30_000;
const ROTATION_DRAIN_MS = 500;
const CHROME_PROBE_TIMEOUT_MS = 35_000;
const CANDIDATE_REJECTION_RETRY_MS = 5_000;
const TRANSIENT_FAILURE_THRESHOLD = 2;
const RECOVERY_BACKOFF_BASE_MS = 5_000;
const RECOVERY_BACKOFF_MAX_MS = 60_000;
const H2ADS_ERROR_CATEGORIES = new Set([
  "proxy_auth_407",
  "proxy_authentication",
  "proxy_dns_failed",
  "proxy_dns_temporary_failure",
  "proxy_dns_timeout",
  "proxy_connection_refused",
  "proxy_tcp_timeout",
  "proxy_unreachable",
  "proxy_tcp_failed",
  "proxy_connect_denied",
  "proxy_tls_failed",
  "proxy_google_challenge",
  "local_relay_down",
  "verifier_unavailable",
  "proxy_path_unverified",
  "exit_ip_mismatch",
  "session_ip_changed",
  "invalid_exit_ip",
  "browser_probe_invalid_response",
]);
const required = ["H2ADS_PANEL_URL", "H2ADS_WORKER_KEY", "H2ADS_WORKER_TOKEN", "H2ADS_INSTANCE_ID", "H2ADS_COMMAND_ID", "H2ADS_PROXY_JSON", "H2ADS_PROFILE_DIRECTORY", "H2ADS_BROWSER_EXECUTABLE"];
if (required.some((key) => !process.env[key])) process.exit(2);

const panelUrl = process.env.H2ADS_PANEL_URL;
const workerKey = process.env.H2ADS_WORKER_KEY;
const workerToken = process.env.H2ADS_WORKER_TOKEN;
const instanceId = Number(process.env.H2ADS_INSTANCE_ID);
const commandId = Number(process.env.H2ADS_COMMAND_ID);
const profileDirectory = process.env.H2ADS_PROFILE_DIRECTORY;
const browserExecutable = process.env.H2ADS_BROWSER_EXECUTABLE;
let proxy = JSON.parse(process.env.H2ADS_PROXY_JSON);
function getProxyMode(route = proxy) {
  return route?.proxyMode === "rotating" ? "rotating" : "fixed";
}

function normalizeRotationMinutes(value) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 1_440 ? parsed : null;
}

const sessionPath = join(profileDirectory, "h2ads-browser-session.json");
const sessionRecoveryPath = `${sessionPath}.recovery`;
const refreshPolicyPath = join(profileDirectory, "h2ads-auto-refresh-policy.json");
let lastRefreshIntervalSeconds = null;
let refreshPolicyBusy = false;
let refreshPolicyTimer;
const runnerLockPath = join(profileDirectory, "h2ads-session-runner.lock");
const snapshotQueueDirectory = join(profileDirectory, "..", "..", "snapshot-queue");
const privacyExtensionDirectory = join(profileDirectory, "h2ads-privacy-extension");
const instanceName = String(proxy.instanceName || `Instancia ${instanceId}`).trim().slice(0, 128);
const instanceWindowTitle = `H2ADS | ${instanceName}`;
let rotationMinutes = normalizeRotationMinutes(proxy.rotationMinutes);

let frontRelay;
let backendRelay;
let relayPort;
let activeBackendPort;
let browser;
let phoneWindowProcess = null; // cosmetic WinForms process, never part of the Chrome engine
let rotationTimer;
let ipTimer;
let killSwitchTimer;
let browserHealthTimer;
let rotationInProgress = false;
let lastReportedIp = null;
let ipCheckInProgress = false;
let killSwitchCheckInProgress = false;
let networkSuspended = false;
let browserExitHandled = false;
let panelSyncTimer;
let proxySyncTimer;
let proxySyncInProgress = false;
let panelSyncInProgress = false;
let openingCommandConfirmed = false;
let panelRuntimeConfirmed = false;
let initialObservedIp = null;
let sessionLockedIp = null;
let sessionIpChanged = false;
let runnerLockOwned = false;
let browserProbeInProgress = false;
let stopMobileRemote = null;
let nextVerifierRetryAt = 0;
let consecutiveNetworkFailures = 0;
let lastNetworkFailureCategory = null;
let recoveryAttemptCount = 0;
let runtimeTelemetryInProgress = false;
let runtimeTelemetryPending = false;
let lastTelemetryErrorCategory = null;
let pendingCandidateRejection = null;
let pendingCandidateRetry = false;
const staleCandidateActivationIds = new Set();
const HEALTH_TASK_ORDER = ["ip", "kill_switch", "browser_probe"];
const healthTaskQueue = new Map();
const healthTaskActive = new Set();
let healthTaskDispatchInProgress = false;
let healthTaskRoundRobinCursor = 0;
let healthTaskSchedulerStopped = false;
const mobileRemoteRequested = process.env.H2ADS_REMOTE_DEBUG === "1";

function upstreamUrl(route = proxy) {
  const protocol = route.protocol === "socks5" ? "socks5" : route.protocol === "https" ? "https" : "http";
  return `${protocol}://${encodeURIComponent(route.username)}:${encodeURIComponent(route.password)}@${route.host}:${route.port}`;
}

function createBackendRelay(port = 0, route = proxy) {
  // Pin the upstream to the relay when it is created; only an explicitly
  // validated manual switch may replace the active backend.
  const target = upstreamUrl(route);
  return new Server({ host: "127.0.0.1", port, verbose: false, prepareRequestFunction: () => ({ upstreamProxyUrl: target }) });
}

function createFrontRelay(port = 0) {
  return new Server({
    host: "127.0.0.1",
    port,
    verbose: false,
    prepareRequestFunction: () => {
      if (networkSuspended || !activeBackendPort) throw new Error("backend_relay_unavailable");
      return { upstreamProxyUrl: `http://127.0.0.1:${activeBackendPort}` };
    },
  });
}

function chromeExecutable() {
  if (!browserExecutable || !existsSync(browserExecutable)) return undefined;
  return browserExecutable;
}

function headers() {
  const result = { Authorization: `Bearer ${workerToken}`, "X-H2ADS-Worker-Key": workerKey, "Content-Type": "application/json" };
  const revisionHeaders = [
    ["X-H2ADS-Agent-Version", process.env.H2ADS_AGENT_VERSION],
    ["X-H2ADS-Agent-Script-SHA256", process.env.H2ADS_AGENT_SCRIPT_SHA256],
    ["X-H2ADS-Runner-Script-SHA256", process.env.H2ADS_RUNNER_SCRIPT_SHA256],
    ["X-H2ADS-Session-Script-SHA256", process.env.H2ADS_SESSION_SCRIPT_SHA256],
    ["X-H2ADS-Session-IO-Script-SHA256", process.env.H2ADS_SESSION_IO_SCRIPT_SHA256],
  ];
  for (const [name, value] of revisionHeaders) {
    if (typeof value === "string" && value.trim()) result[name] = value.trim();
  }
  return result;
}

async function post(path, body) {
  const response = await fetch(`${panelUrl.replace(/\/$/, "")}${path}`, { method: "POST", headers: headers(), body: JSON.stringify(body), signal: AbortSignal.timeout(12_000) });
  if (!response.ok) throw new Error(`panel_http_${response.status}`);
}

async function sha256File(filePath) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return hash.digest("hex");
}

function hasBrowserProfileData() {
  return ["Local State", join("Default", "Preferences"), join("Default", "Network", "Cookies"), join("Default", "Cookies")]
    .some((relativePath) => existsSync(join(profileDirectory, relativePath)));
}

async function uploadProfileSnapshot() {
  if (!hasBrowserProfileData()) return;
  const archivePath = join(tmpdir(), `h2ads-profile-${instanceId}-${Date.now()}-${process.pid}.tar.gz`);
  try {
    await execFileAsync("tar.exe", ["-czf", archivePath, "-C", profileDirectory, "."], { windowsHide: true, timeout: 180_000, maxBuffer: 16_384 });
    const size = statSync(archivePath).size;
    if (!Number.isSafeInteger(size) || size < 1) throw new Error("profile_snapshot_empty");
    const sha256 = await sha256File(archivePath);
    const response = await fetch(`${panelUrl.replace(/\/$/, "")}/api/h2ads/worker/profiles/${instanceId}/snapshot`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${workerToken}`,
        "X-H2ADS-Worker-Key": workerKey,
        "X-H2ADS-Snapshot-Size": String(size),
        "X-H2ADS-Snapshot-SHA256": sha256,
        "Content-Type": "application/octet-stream",
      },
      body: createReadStream(archivePath),
      duplex: "half",
    });
    if (!response.ok) throw new Error(`profile_snapshot_http_${response.status}`);
    const manifestPath = join(profileDirectory, "h2ads-profile.json");
    const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, "utf8")) : { instanceId, profileVersion: 1 };
    writeFileSync(manifestPath, JSON.stringify({ ...manifest, lastSnapshotAt: new Date().toISOString() }), "utf8");
  } finally {
    try { if (existsSync(archivePath)) unlinkSync(archivePath); } catch { }
  }
}

function normalizeIp(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function isPublicExitIp(value) {
  const address = normalizeIp(value).split("%")[0];
  const version = isIP(address);
  if (version === 4) {
    const [a, b] = address.split(".").map(Number);
    return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 0 || b === 168)) ||
      (a === 198 && (b === 18 || b === 19 || b === 51)) || (a === 203 && b === 0));
  }
  if (version !== 6 || address.startsWith("::ffff:") || address === "::" || address === "::1" ||
      address.startsWith("fc") || address.startsWith("fd") || address.startsWith("fe80:") ||
      address.startsWith("ff") || address.startsWith("2001:db8:")) return false;
  const firstHextet = Number.parseInt(address.split(":")[0] || "0", 16);
  return firstHextet >= 0x2000 && firstHextet <= 0x3fff;
}

function explicitNetworkErrorCategory(error) {
  const category = typeof error?.category === "string" ? error.category : "";
  if (H2ADS_ERROR_CATEGORIES.has(category)) return category;
  const causeCategory = typeof error?.cause?.category === "string" ? error.cause.category : "";
  if (H2ADS_ERROR_CATEGORIES.has(causeCategory)) return causeCategory;
  const message = typeof error?.message === "string" ? error.message.trim() : "";
  return H2ADS_ERROR_CATEGORIES.has(message) ? message : null;
}

function classifyNetworkError(error, fallback = "proxy_path_unverified") {
  const explicit = explicitNetworkErrorCategory(error);
  if (explicit) return explicit;
  // execFile includes the entire argv in Error.message, including --proxy
  // 127.0.0.1. That address is not evidence that the local listener failed.
  // Use the actual diagnostic, retaining the message when no stderr exists.
  const diagnostic = typeof error?.stderr === "string" && error.stderr.trim()
    ? error.stderr
    : String(error?.message || "").replace(/^Command failed:[^\r\n]*(?:\r?\n|$)/, "");
  const message = diagnostic.toLowerCase();
  if (message.includes("google.com/sorry") || message.includes("unusual traffic") || message.includes("google challenge")) return "proxy_google_challenge";
  if (message.includes("407") || message.includes("proxy authentication") || message.includes("authentication required") ||
      message.includes("err_proxy_auth")) return "proxy_auth_407";
  if (message.includes("could not resolve proxy") || message.includes("proxy name resolution") ||
      message.includes("err_proxy_name_not_resolved") || message.includes("err_proxy_dns")) return "proxy_dns_failed";
  if (message.includes("proxy connection refused") || message.includes("proxy econnrefused")) return "proxy_connection_refused";
  if (message.includes("proxy timed out") || message.includes("proxy timeout") || message.includes("err_proxy_timed_out") ||
      message.includes("err_proxy_connection_timed_out")) return "proxy_tcp_timeout";
  if (message.includes("could not connect to proxy") || message.includes("failed to connect to proxy")) return "proxy_unreachable";
  if (message.includes("err_tunnel_connection_failed") || message.includes("tunnel connection failed") ||
      message.includes("connect tunnel failed") || message.includes("proxy connect aborted")) return "proxy_connect_denied";
  if (message.includes("err_timed_out") || message.includes("err_name_not_resolved")) return "verifier_unavailable";
  if (message.includes("403")) return "verifier_unavailable";
  if (message.includes("proxy tls") || message.includes("tls handshake with proxy")) return "proxy_tls_failed";
  if (message.includes("127.0.0.1") || message.includes("local relay") || message.includes("backend_relay")) return "local_relay_down";
  if (message.includes("could not resolve host") || message.includes("name or service not known") ||
      message.includes("timed out") || message.includes("timeout") || message.includes("etimedout") ||
      message.includes("service unavailable") || message.includes("rate limit") || message.includes("429")) {
    return "verifier_unavailable";
  }
  if (message.includes("certificate") || message.includes("ssl") || message.includes("tls")) return "verifier_unavailable";
  if (message.includes("connection refused") || message.includes("econnrefused")) return "verifier_unavailable";
  return fallback;
}

function registerNetworkFailure(category) {
  if (lastNetworkFailureCategory === category) consecutiveNetworkFailures += 1;
  else {
    lastNetworkFailureCategory = category;
    consecutiveNetworkFailures = 1;
  }
  return consecutiveNetworkFailures;
}

function clearNetworkFailures() {
  consecutiveNetworkFailures = 0;
  lastNetworkFailureCategory = null;
  recoveryAttemptCount = 0;
  nextVerifierRetryAt = 0;
}

function isImmediateFailClosedCategory(category) {
  return ["local_relay_down", "invalid_exit_ip", "exit_ip_mismatch", "session_ip_changed"].includes(category);
}

async function verifyLocalRelay(localPort) {
  await new Promise((resolve, reject) => {
    const socket = createConnection({ host: "127.0.0.1", port: localPort });
    let settled = false;
    const timer = setTimeout(() => finish(Object.assign(new Error("local_relay_down"), { category: "local_relay_down" })), 2_000);
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      if (error) reject(error); else resolve();
    };
    socket.once("connect", () => finish());
    socket.once("error", () => finish(Object.assign(new Error("local_relay_down"), { category: "local_relay_down" })));
  });
}

async function checkIpThroughPort(localPort) {
  if (!localPort) throw Object.assign(new Error("local_relay_down"), { category: "local_relay_down" });
  const endpoints = [
    { name: "ipify_json", url: "https://api.ipify.org?format=json", parse: (body) => JSON.parse(body).ip, connectTimeout: "10", maxTime: "20", processTimeout: 25_000 },
    { name: "ipapi_json", url: "https://ipapi.co/json/", parse: (body) => JSON.parse(body).ip, connectTimeout: "5", maxTime: "10", processTimeout: 12_000 },
    { name: "ifconfig_text", url: "https://ifconfig.me/ip", parse: (body) => body.trim(), connectTimeout: "2", maxTime: "5", processTimeout: 6_000 },
    { name: "cloudflare_trace", url: "https://www.cloudflare.com/cdn-cgi/trace", parse: (body) => body.match(/(?:^|\n)ip=([^\r\n]+)/)?.[1], connectTimeout: "2", maxTime: "5", processTimeout: 6_000 },
  ];
  await verifyLocalRelay(localPort);
  const failures = [];
  for (const endpoint of endpoints) {
    try {
      const { stdout } = await execFileAsync("curl.exe", [
        "--silent", "--show-error", "--fail",
        "--connect-timeout", endpoint.connectTimeout, "--max-time", endpoint.maxTime,
        "--noproxy", "", "--proxy", `http://127.0.0.1:${localPort}`, endpoint.url,
      ], { windowsHide: true, timeout: endpoint.processTimeout, maxBuffer: 8_192 });
      const ip = String(endpoint.parse(stdout) || "").trim();
      if (!isPublicExitIp(ip)) throw Object.assign(new Error("invalid_verifier_response"), { category: "verifier_unavailable" });
      return ip;
    } catch (error) {
      const category = classifyNetworkError(error, "verifier_unavailable");
      if (category !== "verifier_unavailable") {
        throw Object.assign(new Error(category), { category, cause: error, stage: "ip_verifier" });
      }
      failures.push({ endpoint: endpoint.name, cause: error });
    }
  }
  throw Object.assign(new Error("verifier_unavailable"), {
    category: "verifier_unavailable",
    stage: "ip_verifier",
    failedVerifiers: failures.map(({ endpoint }) => endpoint),
  });
}

async function checkIp() {
  if (!relayPort) throw new Error("local_relay_down");
  return checkIpThroughPort(relayPort);
}

async function verifyChromeProxyPath(executable, localPort) {
  const stage = "chrome_probe";
  const stagedError = (category) => Object.assign(new Error(category), { category, stage });
  if (browserProbeInProgress) throw stagedError("browser_probe_busy");
  browserProbeInProgress = true;
  let probeProfile;
  const endpoints = [
    { name: "ipify_json", url: "https://api.ipify.org?format=json", timeoutMs: 12_000,
      parse: (output) => output.match(/[\"']ip[\"']\s*:\s*[\"']([^\"'<>\s]+)[\"']/i)?.[1] },
    { name: "ipapi_json", url: "https://ipapi.co/json/", timeoutMs: 10_000,
      parse: (output) => output.match(/[\"']ip[\"']\s*:\s*[\"']([^\"'<>\s]+)[\"']/i)?.[1] },
    { name: "cloudflare_trace", url: "https://www.cloudflare.com/cdn-cgi/trace", timeoutMs: 8_000,
      parse: (output) => output.match(/(?:^|[\r\n>])ip=([^\r\n<]+)/i)?.[1] },
  ];
  const controlledProxyCategory = (output) => {
    const message = String(output || "").toLowerCase();
    if (message.includes("err_proxy_auth_requested") || message.includes("err_proxy_auth_unsupported") ||
        message.includes("err_proxy_authentication") || message.includes("err_proxy_auth_failed") ||
        /\b(?:http(?:\/[\d.]+)?(?:\s+error)?|status(?:\s+code)?)\s*[:=]?\s*407\b/.test(message) ||
        message.includes("407 proxy authentication") || message.includes("proxy authentication required") ||
        message.includes("proxy authentication failed")) return "proxy_auth_407";
    if (message.includes("err_proxy_name_not_resolved") || message.includes("err_proxy_dns") ||
        message.includes("proxy name resolution failed") || message.includes("could not resolve proxy")) return "proxy_dns_failed";
    if (message.includes("err_proxy_timed_out") || message.includes("err_proxy_connection_timed_out") ||
        message.includes("proxy timed out") || message.includes("proxy timeout")) return "proxy_tcp_timeout";
    if (message.includes("err_tunnel_connection_failed") || message.includes("tunnel connection failed") ||
        message.includes("err_proxy_connection_failed") || message.includes("err_no_supported_proxies") ||
        message.includes("proxy connect aborted")) return "proxy_connect_denied";
    if (message.includes("err_proxy_certificate_invalid")) return "proxy_tls_failed";
    if (message.includes("err_proxy_dns") || message.includes("proxy name resolution failed")) return "proxy_dns_failed";
    return null;
  };
  const genericVerifierCategory = (output) => {
    const message = String(output || "").toLowerCase();
    return message.includes("err_timed_out") || message.includes("err_name_not_resolved") ||
      message.includes("err_connection_timed_out") || message.includes("service unavailable")
      ? "verifier_unavailable" : null;
  };
  const outputFrom = (result) => `${String(result?.stdout || "")}\n${String(result?.stderr || "")}`;
  const probeArgs = (profile, url) => [
    "--headless=new", "--disable-gpu", "--disable-background-networking", "--disable-component-update", "--disable-sync", "--metrics-recording-only",
    `--user-data-dir=${profile}`, `--proxy-server=http://127.0.0.1:${localPort}`, "--proxy-bypass-list=<-loopback>",
    "--disable-quic", "--dns-prefetch-disable", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp", "--no-first-run", "--no-default-browser-check",
    "--dump-dom", url,
  ];
  const deadline = Date.now() + (typeof CHROME_PROBE_TIMEOUT_MS === "number" ? CHROME_PROBE_TIMEOUT_MS : 35_000);
  let lastFailure = null;
  try {
    probeProfile = mkdtempSync(join(tmpdir(), `h2ads-chrome-probe-${instanceId}-`));
    for (const endpoint of endpoints) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      const timeout = Math.max(1, Math.min(endpoint.timeoutMs, remaining));
      try {
        const result = await execFileAsync(executable, probeArgs(probeProfile, endpoint.url), {
          windowsHide: true, timeout, maxBuffer: 128_000,
        });
        const output = outputFrom(result);
        const controlledCategory = controlledProxyCategory(output);
        if (controlledCategory) throw stagedError(controlledCategory);
        const genericCategory = genericVerifierCategory(output);
        if (genericCategory) throw stagedError(genericCategory);
        const browserIp = String(endpoint.parse(String(result?.stdout || "")) || "").trim();
        if (!browserIp) throw stagedError("verifier_unavailable");
        if (!isPublicExitIp(browserIp)) throw stagedError("browser_probe_invalid_response");
        return browserIp;
      } catch (error) {
        if (["ENOENT", "EACCES", "EPERM", "ENOMEM", "EMFILE", "ENFILE", "EAGAIN"].includes(error?.code)) {
          throw stagedError("browser_not_found");
        }
        const output = outputFrom(error);
        const controlledCategory = controlledProxyCategory(`${error?.message || ""}\n${output}`);
        if (controlledCategory) throw stagedError(controlledCategory);
        if (error?.category === "browser_probe_invalid_response") throw stagedError("browser_probe_invalid_response");
        const category = error?.category === "verifier_unavailable" || genericVerifierCategory(`${error?.message || ""}\n${output}`)
          ? "verifier_unavailable"
          : classifyNetworkError(error, "verifier_unavailable");
        if (category !== "verifier_unavailable") throw stagedError(category);
        lastFailure = endpoint.name;
      }
    }
    throw stagedError(lastFailure ? "verifier_unavailable" : "verifier_unavailable");
  } catch (error) {
    const category = error?.category || classifyNetworkError(error, "verifier_unavailable");
    throw stagedError(category);
  } finally {
    browserProbeInProgress = false;
    try { if (probeProfile) rmSync(probeProfile, { recursive: true, force: true }); } catch { }
    if (typeof dispatchHealthTasks === "function") void dispatchHealthTasks();
  }
}

function writeSession(extra = {}) {
  const current = readJsonWithRecovery(sessionPath, sessionRecoveryPath);
  writeJsonWithRecovery(sessionPath, sessionRecoveryPath, {
    ...current,
    instanceId,
    instanceName,
    instanceWindowTitle,
    nodePid: process.pid,
    browserPid: browser?.pid ?? current.browserPid,
    rotationMinutes,
    relayArchitecture: "stable_front_dual_backend_v2",
    ...extra,
  });
}

async function privacyGuardPreflight() {
  const observedIp = await checkIp();
  if (!observedIp) throw new Error("privacy_guard_proxy_unavailable");
  writeSession({
    privacyGuard: "protected", privacyGuardCheckedAt: new Date().toISOString(), observedIp, browserProxyVerified: false,
    browserProxyVerification: "pending", quicDisabled: true, dnsPrefetchDisabled: true,
    webrtcNonProxiedUdpDisabled: true, killSwitch: "armed", directBrowserEgress: "blocked_by_windows_firewall",
  });
  return { observedIp };
}

async function verifyChromeProxyAfterLaunch(executable) {
  try {
    const browserObservedIp = await verifyChromeProxyPath(executable, relayPort);
    if (browserExitHandled || !browser || browser.exitCode !== null) return;
    sessionLockedIp = browserObservedIp;
    lastReportedIp = browserObservedIp;
    writeSession({
      browserObservedIp, sessionLockedIp, browserProxyVerified: true, browserProxyVerification: "verified",
      browserProxyVerifiedAt: new Date().toISOString(), privacyGuard: "protected", killSwitch: "armed",
      browserProxyFailureStage: null,
      browserHealthFailureCategory: null,
      networkFailureCategory: null,
    });
    void reportRuntimeTelemetry(null);
  } catch (error) {
    if (browserExitHandled || !browser || browser.exitCode !== null) return;
    const category = error?.category || classifyNetworkError(error, "verifier_unavailable");
    const stage = typeof error?.stage === "string" ? error.stage : "chrome_probe";
    try {
      writeSession({
        browserProxyVerified: false, browserProxyVerification: "failed",
        browserProxyFailureAt: new Date().toISOString(),
        browserProxyFailureStage: stage,
        browserHealthLastCheckedAt: new Date().toISOString(),
        browserHealthFailureCategory: category,
        networkFailureCategory: category,
      });
    } catch { }
    const routeDeadCategories = new Set([
      "proxy_auth_407", "proxy_dns_failed", "proxy_dns_temporary_failure", "proxy_dns_timeout",
      "proxy_connection_refused", "proxy_tcp_timeout", "proxy_unreachable", "proxy_tcp_failed",
      "proxy_connect_denied", "proxy_tls_failed", "proxy_path_unverified", "local_relay_down",
    ]);
    // An unavailable external verifier does not disprove the upstream already
    // validated by preflight. Keep firewall/relay isolation and retry the proof.
    // A malformed public-IP response remains fail-closed, but is not evidence
    // that the saved upstream route is dead and therefore does not trigger failover.
    if (category !== "verifier_unavailable" && category !== "browser_probe_busy" && category !== "browser_not_found") {
      await suspendProxyTraffic(error);
    }
    if (routeDeadCategories.has(category) && typeof requestAutomaticFailover === "function") {
      void requestAutomaticFailover(category);
    }
    void reportRuntimeTelemetry(category);
  }
}

function enqueueHealthTask(kind) {
  if (healthTaskSchedulerStopped || browserExitHandled || !HEALTH_TASK_ORDER.includes(kind)) return;
  if (healthTaskActive.has(kind)) return;
  if (healthTaskQueue.size < HEALTH_TASK_ORDER.length || healthTaskQueue.has(kind)) {
    healthTaskQueue.set(kind, { queuedAt: Date.now() });
  }
  void dispatchHealthTasks();
}

function nextHealthTask() {
  for (let offset = 0; offset < HEALTH_TASK_ORDER.length; offset += 1) {
    const index = (healthTaskRoundRobinCursor + offset) % HEALTH_TASK_ORDER.length;
    const kind = HEALTH_TASK_ORDER[index];
    if (!healthTaskQueue.has(kind)) continue;
    healthTaskQueue.delete(kind);
    healthTaskRoundRobinCursor = (index + 1) % HEALTH_TASK_ORDER.length;
    return kind;
  }
  return null;
}

async function dispatchHealthTasks() {
  if (healthTaskDispatchInProgress || healthTaskSchedulerStopped || browserExitHandled) return false;
  healthTaskDispatchInProgress = true;
  let dispatched = false;
  try {
    while (!healthTaskSchedulerStopped && !browserExitHandled && healthTaskQueue.size) {
      const kind = nextHealthTask();
      if (!kind) break;
      dispatched = true;
      healthTaskActive.add(kind);
      let ran = true;
      try {
        if (kind === "ip") ran = await reportObservedIp();
        else if (kind === "kill_switch") ran = await enforceKillSwitch();
        else if (kind === "browser_probe") ran = await probeBrowserProxyHealth();
      } catch (error) {
        // A watchdog task must release the dispatcher even when a future
        // implementation throws outside its own failure handling.
        ran = true;
        try { writeSession({ healthTaskFailureCategory: classifyNetworkError(error), healthTaskFailureAt: new Date().toISOString() }); } catch { }
      }
      if (ran === false) {
        healthTaskQueue.set(kind, { queuedAt: Date.now(), blocked: true });
      }
      healthTaskActive.delete(kind);
      if (ran === false) break;
    }
  } finally {
    healthTaskDispatchInProgress = false;
  }
  return dispatched;
}

// A local relay pode continuar a aceitar ligações enquanto o Chrome recebe
// ERR_TUNNEL_CONNECTION_FAILED. Esta prova usa um Chrome isolado através do
// mesmo front relay, sem tocar no processo, perfil ou separadores do utilizador.
async function probeBrowserProxyHealth() {
  if (!browser || browser.exitCode !== null || !relayPort || browserExitHandled ||
      rotationInProgress || networkSuspended || browserProbeInProgress ||
      killSwitchCheckInProgress || ipCheckInProgress || (typeof proxySyncInProgress !== "undefined" && proxySyncInProgress)) return false;
  const executable = chromeExecutable();
  if (!executable) return false;
  try {
    const browserObservedIp = await verifyChromeProxyPath(executable, relayPort);
    if (browserExitHandled || !browser || browser.exitCode !== null) return;
    writeSession({
      browserObservedIp,
      browserProxyVerified: true,
      browserProxyVerification: "verified",
      browserProxyVerifiedAt: new Date().toISOString(),
      browserHealthLastCheckedAt: new Date().toISOString(),
      browserProxyFailureStage: null,
      browserHealthFailureCategory: null,
      networkFailureCategory: null,
      killSwitch: "armed",
    });
    clearNetworkFailures();
    probeBrowserProxyHealth.failureCount = 0;
    probeBrowserProxyHealth.failureCategory = null;
    void reportRuntimeTelemetry(null);
    return true;
  } catch (error) {
    if (browserExitHandled || !browser || browser.exitCode !== null) return;
    const category = error?.category || classifyNetworkError(error, "verifier_unavailable");
    writeSession({
      browserProxyVerified: false,
      browserProxyVerification: "failed",
      browserProxyFailureAt: new Date().toISOString(),
      browserHealthLastCheckedAt: new Date().toISOString(),
      browserProxyFailureStage: error?.stage || "chrome_probe",
      browserHealthFailureCategory: category,
      networkFailureCategory: category,
    });
    // Uma falha isolada do túnel pode ser transitória. Só suspende e pede
    // failover depois de duas provas HTTPS consecutivas, excepto falhas que
    // comprovem imediatamente a ausência de uma rota segura.
    // Successful curl probes must not erase consecutive Chrome path failures.
    if (category !== "verifier_unavailable") {
      probeBrowserProxyHealth.failureCount = probeBrowserProxyHealth.failureCategory === category
        ? (probeBrowserProxyHealth.failureCount || 0) + 1 : 1;
      probeBrowserProxyHealth.failureCategory = category;
    }
    const failureCount = probeBrowserProxyHealth.failureCount || 0;
    if (category !== "verifier_unavailable" &&
        (isImmediateFailClosedCategory(category) || failureCount >= TRANSIENT_FAILURE_THRESHOLD)) {
      await suspendProxyTraffic(Object.assign(new Error(category), { category, stage: "browser_health_probe" }));
      if (typeof requestAutomaticFailover === "function") void requestAutomaticFailover(category);
    }
    void reportRuntimeTelemetry(category);
    return true;
  }
}

// Optional display-only timer policy, synced to this instance's local
// profile directory. No browser/CDP commands and no proxy state modifications.
async function syncRefreshPolicy() {
  if (refreshPolicyBusy || browserExitHandled || !browser || browser.exitCode !== null) return;
  refreshPolicyBusy = true;
  try {
    const response = await fetch(
      panelUrl.replace(/\/$/, "") + "/api/h2ads/worker/auto-refresh/" + instanceId,
      { headers: headers(), signal: AbortSignal.timeout(4000), cache: "no-store" },
    );
    if (!response.ok) return;
    const data = await response.json();
    const seconds = data?.intervalSeconds;
    if (!Number.isInteger(seconds) ||
        (seconds !== 0 && (seconds < 30 || seconds > 86400))) return;
    if (seconds === lastRefreshIntervalSeconds) return;
    // Local per-instance file: never writes a shared Chrome/proxy configuration.
    writeFileSync(refreshPolicyPath, JSON.stringify({
      instanceId, intervalSeconds: seconds,
    }), { encoding: "utf8", mode: 0o600 });
    lastRefreshIntervalSeconds = seconds;
  } catch {
    // Offline ADM must not interrupt Chrome; policy stays at last known value.
  } finally { refreshPolicyBusy = false; }
}

function stopSessionTimers() {
  healthTaskSchedulerStopped = true;
  healthTaskQueue.clear();
  if (rotationTimer) clearInterval(rotationTimer);
  if (ipTimer) clearInterval(ipTimer);
  if (killSwitchTimer) clearInterval(killSwitchTimer);
  if (browserHealthTimer) clearInterval(browserHealthTimer);
  if (panelSyncTimer) clearInterval(panelSyncTimer);
  if (proxySyncTimer) clearInterval(proxySyncTimer);
  if (refreshPolicyTimer) clearInterval(refreshPolicyTimer);
  if (stopMobileRemote) { stopMobileRemote(); stopMobileRemote = null; }
}

function configureProxyRotationTimer() {
  if (rotationTimer) clearInterval(rotationTimer);
  rotationTimer = undefined;
  if (rotationMinutes === null || !browser || browser.exitCode !== null || browserExitHandled) return;
  rotationTimer = setInterval(() => { void rotateRelay(); }, rotationMinutes * 60_000);
  rotationTimer.unref?.();
}

async function closeRelay(server) {
  if (!server) return;
  await server.close(true).catch(() => undefined);
}

function panelFailure(error) {
  const message = error instanceof Error ? error.message : String(error);
  const category = /^panel_http_\d{3}$/.test(message) ? message : "panel_unavailable";
  try { writeSession({ panelConnection: "offline", panelLastErrorCategory: category, panelLastFailureAt: new Date().toISOString() }); } catch { }
}

async function reportRuntimeTelemetry(errorCategory) {
  if (errorCategory !== undefined) lastTelemetryErrorCategory = errorCategory;
  if (runtimeTelemetryInProgress) {
    runtimeTelemetryPending = true;
    return;
  }
  runtimeTelemetryInProgress = true;
  try {
    do {
      runtimeTelemetryPending = false;
      const session = readJsonWithRecovery(sessionPath, sessionRecoveryPath);
      if (errorCategory === undefined && session.browserProxyVerified === true && !session.browserHealthFailureCategory) {
        lastTelemetryErrorCategory = null;
      }
      const chromeStatus = browserExitHandled ? "closed" : browser ? (panelRuntimeConfirmed ? "open" : "starting") : "unknown";
      const relayStatus = networkSuspended ? "suspended" : frontRelay && activeBackendPort ? "online" : "offline";
      const proxyStatus = networkSuspended ? "suspended" : !activeBackendPort ? "unknown"
        : panelRuntimeConfirmed && session.browserProxyVerified === true ? "verified" : "unverified";
      try {
        await post("/api/h2ads/worker/runs/" + instanceId + "/telemetry", {
          relayStatus, chromeStatus, proxyStatus,
          observedIp: lastReportedIp || initialObservedIp || null,
          errorCategory: lastTelemetryErrorCategory,
        });
      } catch (error) {
        panelFailure(error);
      }
      // A transition during the request must be sent with its current state,
      // not discarded. Failed HTTP alone never starts a tight retry loop.
    } while (runtimeTelemetryPending);
  } finally {
    runtimeTelemetryInProgress = false;
  }
}

// The panel reports *observations*; failure to report is never permission to kill Chrome.
async function syncPanelOpening(observedIp = initialObservedIp) {
  if (panelSyncInProgress || browserExitHandled || !browser || browser.exitCode !== null) return;
  panelSyncInProgress = true;
  try {
    if (!openingCommandConfirmed) {
      await post("/api/h2ads/worker/commands/" + commandId + "/result", { command: "launch_browser", state: "browser_open" });
      openingCommandConfirmed = true;
    }
    if (!panelRuntimeConfirmed && observedIp) {
      await post("/api/h2ads/worker/runs/" + instanceId + "/state", { state: "browser_open", observedIp });
      panelRuntimeConfirmed = true;
    }
    writeSession({ panelConnection: "online", panelLastErrorCategory: null, panelLastSyncedAt: new Date().toISOString() });
    void reportRuntimeTelemetry();
  } catch (error) {
    panelFailure(error);
  } finally {
    panelSyncInProgress = false;
  }
}

// Close CONNECT tunnels, not the Chrome process. The front relay remains bound on
// the same localhost port, so Chrome keeps its tabs and can resume on verification.
// Serialize concurrent watchdog failures so the protected local front
// port cannot be closed/rebound by two overlapping suspension attempts.
let suspendingProxyTraffic = null;
async function suspendProxyTraffic(reason = "proxy_path_unverified") {
  if (browserExitHandled) return;
  const category = classifyNetworkError(typeof reason === "string" ? { message: reason } : reason, "proxy_path_unverified");
  const failureStage = typeof reason?.stage === "string" && /^[a-z0-9_]{1,48}$/i.test(reason.stage)
    ? reason.stage
    : null;
  networkSuspended = true;
  activeBackendPort = undefined;
  if (suspendingProxyTraffic) {
    await suspendingProxyTraffic;
    return;
  }
  const transition = (async () => {
    const previousBackend = backendRelay;
    backendRelay = undefined;
    await closeRelay(previousBackend);
    let recoveryFailureCategory = null;
    if (frontRelay && relayPort) {
      try {
        await verifyLocalRelay(relayPort);
      } catch {
        const previousFront = frontRelay;
        frontRelay = undefined;
        await closeRelay(previousFront);
      }
    }
    if (!frontRelay && relayPort) {
      let replacement;
      try {
        replacement = createFrontRelay(relayPort);
        await replacement.listen();
        frontRelay = replacement;
      } catch {
        if (replacement) await closeRelay(replacement);
        frontRelay = undefined;
        recoveryFailureCategory = "local_relay_down";
      }
    }
    try {
      writeSession({
        networkState: "suspended", privacyGuard: "blocked", killSwitch: "armed",
        networkFailureCategory: category, networkFailureStage: failureStage,
        networkRecoveryFailureCategory: recoveryFailureCategory,
        networkSuspendedAt: new Date().toISOString(),
      });
    } catch { }
    void reportRuntimeTelemetry(category);
  })();
  suspendingProxyTraffic = transition;
  try { await transition; }
  finally {
    if (suspendingProxyTraffic === transition) suspendingProxyTraffic = null;
  }
}

async function resumeProxyTraffic() {
  // Keep the browser open during an outage. Revalidate the configured upstream
  // and Chrome path; provider exit IPs may change under either saved policy.
  // Never substitute credentials, bypass the proxy, reload tabs or interact
  // with a destination site's authentication or security challenges.
  if (!networkSuspended || browserExitHandled || browserProbeInProgress || Date.now() < nextVerifierRetryAt) return;
  if (suspendingProxyTraffic) await suspendingProxyTraffic;
  if (!networkSuspended || browserExitHandled) return;
  try {
    if (!backendRelay) {
      backendRelay = createBackendRelay();
      await backendRelay.listen();
    }
    await checkIpThroughPort(backendRelay.port);
    const executable = chromeExecutable();
    if (!executable) throw new Error("browser_not_found");
    const browserObservedIp = await verifyChromeProxyPath(executable, backendRelay.port);
    if (browserExitHandled) return;

    if (!frontRelay) {
      const replacement = createFrontRelay(relayPort);
      await replacement.listen();
      frontRelay = replacement;
    }

    // The frontend always points to the verified backend, never to direct
    // internet. Commit the observed exit IP only after the frontend agrees.
    if (browserExitHandled) return;
    const previousLockedIp = sessionLockedIp;
    activeBackendPort = backendRelay.port;
    networkSuspended = false;

    const frontIp = await checkIp();
    clearNetworkFailures();
    sessionLockedIp = frontIp;
    sessionIpChanged = false;
    if (browserExitHandled) return;

    writeSession({
      networkState: "online",
      privacyGuard: "protected",
      killSwitch: "armed",
      networkFailureCategory: null,
      killSwitchReason: null,
      networkRestoredAt: new Date().toISOString(),
      previousSessionLockedIp: previousLockedIp || null,
      sessionLockedIp,
      sessionIpChanged: false,
      sessionIpChangedAt: null,
      proxyIpChangedAt: previousLockedIp && normalizeIp(previousLockedIp) !== normalizeIp(frontIp)
        ? new Date().toISOString()
        : null,
      observedIp: frontIp,
      browserObservedIp,
      browserProxyVerified: true,
      browserProxyVerification: "verified",
    });
    lastReportedIp = frontIp;
    try {
      await post("/api/h2ads/worker/runs/" + instanceId + "/state", {
        state: "browser_open",
        observedIp: frontIp,
      });
      panelRuntimeConfirmed = true;
      writeSession({
        panelConnection: "online",
        panelLastErrorCategory: null,
        panelLastSyncedAt: new Date().toISOString(),
        hotSwapStateSyncedAt: new Date().toISOString(),
      });
    } catch (error) {
      panelFailure(error);
    }
    void syncPanelOpening(frontIp);
  } catch (error) {
    const category = classifyNetworkError(error);
    const failureCount = registerNetworkFailure(category);
    recoveryAttemptCount += 1;
    nextVerifierRetryAt = Date.now() + Math.min(
      RECOVERY_BACKOFF_MAX_MS,
      RECOVERY_BACKOFF_BASE_MS * (2 ** Math.max(0, recoveryAttemptCount - 1)),
    );
    try {
      writeSession({
        networkState: "suspended",
        networkFailureCategory: category,
        networkFailureCount: failureCount,
        networkRecoveryAttempt: recoveryAttemptCount,
        networkNextRecoveryAt: new Date(nextVerifierRetryAt).toISOString(),
      });
    } catch { }
    // A tentativa pode ter activado o backend antes da prova final pelo front
    // relay; nesse caso o tráfego tem de voltar a ficar bloqueado.
    await suspendProxyTraffic(error);
    if (isImmediateFailClosedCategory(category) || failureCount >= TRANSIENT_FAILURE_THRESHOLD) {
      void requestAutomaticFailover(category);
    }
  }
}

async function requestAutomaticFailover(errorCategory, { immediate = false } = {}) {
  const automaticFailoverCategories = new Set([
    "proxy_auth_407", "proxy_authentication", "proxy_dns_failed", "proxy_dns_temporary_failure", "proxy_dns_timeout",
    "proxy_connection_refused", "proxy_tcp_timeout", "proxy_unreachable", "proxy_tcp_failed",
    "proxy_connect_denied", "proxy_tls_failed", "proxy_path_unverified", "local_relay_down", "exit_ip_mismatch",
    "session_ip_changed", "invalid_exit_ip", "browser_probe_invalid_response",
  ]);
  if (!automaticFailoverCategories.has(errorCategory) || browserExitHandled || typeof browser === "undefined" || !browser || browser.exitCode !== null) return;
  if (requestAutomaticFailover.inProgress) {
    if (immediate) pendingCandidateRetry = true;
    return;
  }
  if (!immediate && Date.now() < (requestAutomaticFailover.nextAt || 0)) return;
  requestAutomaticFailover.inProgress = true;
  requestAutomaticFailover.nextAt = Date.now() + 30_000;
  try {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      pendingCandidateRetry = false;
      const response = await fetch(`${panelUrl.replace(/\/$/, "")}/api/h2ads/worker/proxy/${instanceId}/failover`, {
        method: "POST", headers: headers(), body: JSON.stringify({ errorCategory }), signal: AbortSignal.timeout(12_000),
      });
      if (!response.ok) return;
      const result = await response.json().catch(() => null);
      if (["reconnecting", "preparing"].includes(result?.status)) await syncCurrentProxyCredential();
      if (!pendingCandidateRetry) break;
    }
  } catch (error) {
    panelFailure(error);
  } finally {
    requestAutomaticFailover.inProgress = false;
  }
}

function candidateRejectionCategory(error) {
  const category = error?.category || classifyNetworkError(error, "proxy_path_unverified");
  const proxyFaultCategories = new Set([
    "proxy_auth_407", "proxy_authentication", "proxy_dns_failed", "proxy_dns_temporary_failure", "proxy_dns_timeout",
    "proxy_connection_refused", "proxy_tcp_timeout", "proxy_unreachable", "proxy_tcp_failed",
    "proxy_connect_denied", "proxy_tls_failed", "proxy_path_unverified", "local_relay_down",
    "exit_ip_mismatch", "invalid_exit_ip", "verifier_unavailable",
    "browser_probe_invalid_response",
  ]);
  return proxyFaultCategories.has(category) ? category : null;
}

function rememberPendingCandidateRejection(record, status = "retry_pending") {
  pendingCandidateRejection = {
    activationPoolId: record.activationPoolId,
    errorCategory: record.errorCategory,
    errorStage: record.errorStage || "candidate_probe",
    attempts: Number(record.attempts || 0),
    nextRetryAt: record.nextRetryAt,
    status,
  };
  try {
    writeSession({
      pendingCandidateRejection: pendingCandidateRejection ? { ...pendingCandidateRejection } : null,
      pendingCandidateRejectionAt: new Date().toISOString(),
      pendingCandidateRejectionStatus: status,
    });
  } catch { }
}

function candidateRejectionRetryDelayMs() {
  return typeof CANDIDATE_REJECTION_RETRY_MS === "number" ? CANDIDATE_REJECTION_RETRY_MS : 5_000;
}

async function sendCandidateRejection(record) {
  try {
    await post("/api/h2ads/worker/proxy/" + instanceId + "/reject", {
      activationPoolId: record.activationPoolId,
      errorCategory: record.errorCategory,
    });
    pendingCandidateRejection = null;
    try {
      writeSession({ pendingCandidateRejection: null, pendingCandidateRejectionStatus: "acked", pendingCandidateRejectionAckAt: new Date().toISOString() });
    } catch { }
    // A rejected candidate must advance even when its verifier was inconclusive;
    // keep the original rejection category without treating the active route as dead.
    const nextCandidateCategory = record.errorCategory === "verifier_unavailable" ? "proxy_path_unverified" : record.errorCategory;
    if (typeof requestAutomaticFailover === "function") void requestAutomaticFailover(nextCandidateCategory, { immediate: true });
    return true;
  } catch (error) {
    const category = error?.message || "";
    // A stale ownership/revision response is terminal for this activation id;
    // never retry or discard a different candidate as if it were the same one.
    if (category === "panel_http_409") {
      staleCandidateActivationIds.add(record.activationPoolId);
      pendingCandidateRejection = null;
      try {
        writeSession({ pendingCandidateRejection: null, pendingCandidateRejectionStatus: "stale", pendingCandidateRejectionAt: new Date().toISOString() });
      } catch { }
      return false;
    }
    const nextRecord = {
      ...record,
      attempts: Number(record.attempts || 0) + 1,
      nextRetryAt: Date.now() + candidateRejectionRetryDelayMs(),
    };
    rememberPendingCandidateRejection(nextRecord);
    return false;
  }
}

async function flushPendingCandidateRejection() {
  const pending = pendingCandidateRejection;
  if (!pending || Date.now() < Number(pending.nextRetryAt || 0) || staleCandidateActivationIds.has(pending.activationPoolId)) return false;
  return sendCandidateRejection(pending);
}

// An explicit operator proxy replacement is different from an unexpected
// exit-IP change. Verify the candidate through its own loopback relay and
// an independent Chrome probe before changing the live browser route.
async function applyVerifiedManualProxySwap(next) {
  if (rotationInProgress || ipCheckInProgress || killSwitchCheckInProgress || browserProbeInProgress || browserExitHandled || !browser || browser.exitCode !== null) return;
  let candidateBackend;
  let committed = false;
  const hasActivation = next.activationPoolId !== undefined && next.activationPoolId !== null;
  const activationPoolId = Number(next.activationPoolId);
  if (hasActivation && typeof staleCandidateActivationIds !== "undefined" && staleCandidateActivationIds.has(activationPoolId)) return;
  rotationInProgress = true;
  const localCandidateFailureCategory = (error) => {
    const rawCategory = error?.category || error?.message;
    if (!error?.category && (error?.code || error?.signal || error?.killed || error?.name === "AbortError")) return null;
    if (["browser_not_found", "browser_session_closed", "browser_probe_busy", "proxy_activation_invalid"].includes(rawCategory) ||
        /^panel_http_\d{3}$/.test(String(rawCategory || ""))) return null;
    const category = error?.category || classifyNetworkError(error, "proxy_path_unverified");
    return new Set([
      "proxy_auth_407", "proxy_authentication", "proxy_dns_failed", "proxy_dns_temporary_failure", "proxy_dns_timeout",
      "proxy_connection_refused", "proxy_tcp_timeout", "proxy_unreachable", "proxy_tcp_failed",
      "proxy_connect_denied", "proxy_tls_failed", "proxy_path_unverified", "local_relay_down",
      "exit_ip_mismatch", "invalid_exit_ip", "verifier_unavailable",
      "browser_probe_invalid_response",
    ]).has(category) ? category : null;
  };
  const rejectCandidate = async (record) => {
    if (typeof sendCandidateRejection === "function") return sendCandidateRejection(record);
    try {
      await post("/api/h2ads/worker/proxy/" + instanceId + "/reject", {
        activationPoolId: record.activationPoolId, errorCategory: record.errorCategory,
      });
      const nextCandidateCategory = record.errorCategory === "verifier_unavailable" ? "proxy_path_unverified" : record.errorCategory;
      if (typeof requestAutomaticFailover === "function") void requestAutomaticFailover(nextCandidateCategory, { immediate: true });
      return true;
    } catch (error) {
      if (error?.message === "panel_http_409") {
        if (typeof staleCandidateActivationIds !== "undefined") staleCandidateActivationIds.add(record.activationPoolId);
        if (typeof pendingCandidateRejection !== "undefined") pendingCandidateRejection = null;
        try { writeSession({ pendingCandidateRejection: null, pendingCandidateRejectionStatus: "stale", pendingCandidateRejectionAt: new Date().toISOString() }); } catch { }
        return false;
      }
      try {
        writeSession({
          pendingCandidateRejection: {
            activationPoolId: record.activationPoolId, errorCategory: record.errorCategory,
            errorStage: record.errorStage || "candidate_probe", attempts: 1,
            nextRetryAt: Date.now() + 5_000, status: "retry_pending",
          },
          pendingCandidateRejectionStatus: "retry_pending",
        });
      } catch { }
      return false;
    }
  };
  try {
    const candidateMode = getProxyMode(next);
    if (hasActivation && (!Number.isSafeInteger(activationPoolId) || activationPoolId < 1)) {
      throw new Error("proxy_activation_invalid");
    }
    const candidateProxy = { ...next };
    delete candidateProxy.activationPoolId;
    delete candidateProxy.expectedIp;
    candidateBackend = createBackendRelay(0, candidateProxy);
    await candidateBackend.listen();
    await checkIpThroughPort(candidateBackend.port);
    const executable = chromeExecutable();
    if (!executable) throw new Error("browser_not_found");
    const browserObservedIp = await verifyChromeProxyPath(executable, candidateBackend.port);
    if (browserExitHandled || !browser || browser.exitCode !== null) throw new Error("browser_session_closed");

    if (hasActivation) {
      await post("/api/h2ads/worker/proxy/" + instanceId + "/confirm", {
        activationPoolId,
        observedIp: browserObservedIp,
      });
    }
    if (browserExitHandled || !browser || browser.exitCode !== null) throw new Error("browser_session_closed");

    // Disconnect old tunnels, never the Chrome window or its profile.
    await suspendProxyTraffic("authorized_proxy_swap");
    if (browserExitHandled || !browser || browser.exitCode !== null) throw new Error("browser_session_closed");
    proxy = { ...proxy, ...candidateProxy };
    rotationMinutes = normalizeRotationMinutes(proxy.rotationMinutes);
    backendRelay = candidateBackend;
    activeBackendPort = candidateBackend.port;
    networkSuspended = false;
    committed = true;
    configureProxyRotationTimer();
    const frontIp = await checkIp();
    if (browserExitHandled || !browser || browser.exitCode !== null) throw new Error("browser_session_closed");
    const previousIp = sessionLockedIp;
    sessionLockedIp = frontIp;
    sessionIpChanged = false; // only after both candidate and front relay verified
    lastReportedIp = frontIp;
    writeSession({
      networkState: "online", privacyGuard: "protected", killSwitch: "armed",
      sessionLockedIp, sessionIpChanged: false, previousSessionLockedIp: previousIp,
      proxyMode: candidateMode,
      proxyRotationPolicy: candidateMode === "fixed" ? "fixed_ip" : "provider_managed_rotating",
      configuredRotationMinutes: rotationMinutes,
      browserProxyVerified: true, browserProxyVerification: "verified",
      observedIp: frontIp, browserObservedIp,
      proxyHotSwapDetectedAt: new Date().toISOString(), hotSwapState: "online",
      hotSwapCompletedAt: new Date().toISOString(), networkFailureCategory: null,
    });
    await post("/api/h2ads/worker/runs/" + instanceId + "/state", { state: "browser_open", observedIp: frontIp }).catch(panelFailure);
    void syncPanelOpening(frontIp);
  } catch (error) {
    // Failed preflight leaves the previously working browser path unchanged;
    // any post-switch failure stays fail-closed, never falling back to direct IP.
    if (committed) await suspendProxyTraffic(error);
    else {
      const errorCategory = localCandidateFailureCategory(error);
      if (hasActivation && errorCategory) {
        await rejectCandidate({ activationPoolId, errorCategory, errorStage: error?.stage || "candidate_probe" });
      }
      if (candidateBackend) await closeRelay(candidateBackend);
    }
    writeSession({
      hotSwapState: "failed", hotSwapFailure: error?.category || classifyNetworkError(error),
      hotSwapFailureAt: new Date().toISOString(),
      networkState: browserExitHandled ? "closed" : networkSuspended ? "suspended" : "online",
    });
  } finally {
    rotationInProgress = false;
    if (typeof dispatchHealthTasks === "function") void dispatchHealthTasks();
  }
}

async function syncCurrentProxyCredential() {
  if (proxySyncInProgress || rotationInProgress || browserProbeInProgress || browserExitHandled || !browser || browser.exitCode !== null) return;
  proxySyncInProgress = true;
  try {
    if (typeof pendingCandidateRetry !== "undefined" && pendingCandidateRetry && typeof requestAutomaticFailover === "function") {
      pendingCandidateRetry = false;
      await requestAutomaticFailover("proxy_path_unverified", { immediate: true });
      return;
    }
    if (typeof flushPendingCandidateRejection === "function") {
      const rejectionFlushed = await flushPendingCandidateRejection();
      if (pendingCandidateRejection) return;
      if (rejectionFlushed) return;
    }
    const response = await fetch(`${panelUrl.replace(/\/$/, "")}/api/h2ads/worker/proxy/${instanceId}/current`, {
      headers: headers(),
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) throw new Error(`panel_http_${response.status}`);
    const data = await response.json();
    const next = data?.proxy;
    if (!next?.host || !next?.port || !next?.username || !next?.password) return;
    if (next.activationPoolId !== undefined && next.activationPoolId !== null &&
        typeof staleCandidateActivationIds !== "undefined" && staleCandidateActivationIds.has(Number(next.activationPoolId))) return;
    if (browserExitHandled || !browser || browser.exitCode !== null || ipCheckInProgress || killSwitchCheckInProgress) return;
    const currentFingerprint = JSON.stringify([proxy.protocol, proxy.host, proxy.port, proxy.username, proxy.password]);
    const nextFingerprint = JSON.stringify([next.protocol, next.host, next.port, next.username, next.password]);
    if (currentFingerprint === nextFingerprint && !next.activationPoolId) {
      if (getProxyMode(next) !== getProxyMode()) {
        await applyVerifiedManualProxySwap(next);
        return;
      }
      const nextRotationMinutes = normalizeRotationMinutes(next.rotationMinutes);
      if (nextRotationMinutes !== rotationMinutes) {
        rotationMinutes = nextRotationMinutes;
        proxy = { ...proxy, rotationMinutes };
        configureProxyRotationTimer();
        writeSession({
          proxyMode: getProxyMode(),
          proxyRotationPolicy: getProxyMode() === "fixed" ? "fixed_ip" : "provider_managed_rotating",
          configuredRotationMinutes: rotationMinutes,
        });
      }
      return;
    }
    await applyVerifiedManualProxySwap(next);
  } catch (error) {
    panelFailure(error);
  } finally {
    proxySyncInProgress = false;
    if (typeof dispatchHealthTasks === "function") void dispatchHealthTasks();
  }
}

async function reportObservedIp() {
  // The safety watchdog owns the tunnel while it checks or restores it.
  // Telemetry must not start a competing check against a stale relay.
  if (!browser || browser.exitCode !== null || !relayPort || rotationInProgress || ipCheckInProgress ||
      killSwitchCheckInProgress || browserProbeInProgress || (typeof proxySyncInProgress !== "undefined" && proxySyncInProgress) || networkSuspended || browserExitHandled) return false;
  ipCheckInProgress = true;
  let observedIp;
  try {
    observedIp = await checkIp();
    writeSession({ observedIp, lastIpCheckedAt: new Date().toISOString(), killSwitch: "armed" });
    clearNetworkFailures();
  } catch (error) {
    const category = error?.category || classifyNetworkError(error);
    const checkedAt = new Date().toISOString();
    try {
      writeSession({
        lastIpCheckedAt: checkedAt,
        ipCheckFailureAt: checkedAt,
        ipCheckFailureCategory: category,
        sessionFailure: true,
        sessionFailureAt: checkedAt,
        sessionFailureCategory: category,
        sessionLastCheckedAt: checkedAt,
      });
    } catch { }
    if (category === "verifier_unavailable") {
      // No evidence of a broken local/proxy path: retain the pinned upstream
      // and firewall protection, report the unavailable verifier and retry.
      void reportRuntimeTelemetry(category);
      ipCheckInProgress = false;
      return true;
    }
    const failureCount = registerNetworkFailure(category);
    if (isImmediateFailClosedCategory(category) || failureCount >= TRANSIENT_FAILURE_THRESHOLD) {
      await suspendProxyTraffic(error);
      if (typeof requestAutomaticFailover === "function") void requestAutomaticFailover(category);
    }
    ipCheckInProgress = false;
    return true;
  }
  try {
    const previousLockedIp = sessionLockedIp;
    const ipChanged = Boolean(previousLockedIp && normalizeIp(previousLockedIp) !== normalizeIp(observedIp));
    sessionLockedIp = observedIp;
    sessionIpChanged = false;
    if (ipChanged) {
      writeSession({
        previousSessionLockedIp: previousLockedIp,
        sessionLockedIp,
        proxyIpChangedAt: new Date().toISOString(),
        sessionIpChanged: false,
        networkState: "online",
      });
    }
    if (observedIp !== lastReportedIp) {
      await post("/api/h2ads/worker/runs/" + instanceId + "/state", { state: "browser_open", observedIp });
      lastReportedIp = observedIp;
      writeSession({ observedIp, lastIpReportedAt: new Date().toISOString(), panelConnection: "online" });
    }
    void reportRuntimeTelemetry();
  } catch (error) {
    panelFailure(error);
  } finally {
    ipCheckInProgress = false;
    if (typeof dispatchHealthTasks === "function") void dispatchHealthTasks();
  }
  return true;
}

async function enforceKillSwitch() {
  if (!browser || browser.exitCode !== null || !relayPort || rotationInProgress || browserExitHandled ||
      killSwitchCheckInProgress || ipCheckInProgress || browserProbeInProgress || (typeof proxySyncInProgress !== "undefined" && proxySyncInProgress)) return false;
  killSwitchCheckInProgress = true;
  try {
    if (networkSuspended) {
      await resumeProxyTraffic();
    } else {
      if (!frontRelay || !backendRelay || !activeBackendPort) {
        throw Object.assign(new Error("local_relay_down"), { category: "local_relay_down" });
      }
      await verifyLocalRelay(relayPort);
      await verifyLocalRelay(activeBackendPort);
      const observedIp = await checkIp();
      const previousLockedIp = sessionLockedIp;
      const ipChanged = Boolean(previousLockedIp && normalizeIp(previousLockedIp) !== normalizeIp(observedIp));
      sessionLockedIp = observedIp;
      sessionIpChanged = false;
      if (ipChanged) {
        writeSession({
          previousSessionLockedIp: previousLockedIp,
          sessionLockedIp,
          proxyIpChangedAt: new Date().toISOString(),
          sessionIpChanged: false,
          observedIp,
          networkState: "online",
        });
      }
      writeSession({ killSwitch: "armed", killSwitchLastVerifiedAt: new Date().toISOString(), sessionLockedIp });
      clearNetworkFailures();
    }
  } catch (error) {
    const category = error?.category || (typeof classifyNetworkError === "function"
      ? classifyNetworkError(error)
      : "proxy_path_unverified");
    const checkedAt = new Date().toISOString();
    try {
      writeSession({
        lastKillSwitchCheckedAt: checkedAt,
        killSwitchFailureAt: checkedAt,
        killSwitchFailureCategory: category,
        sessionFailure: true,
        sessionFailureAt: checkedAt,
        sessionFailureCategory: category,
        sessionLastCheckedAt: checkedAt,
      });
    } catch { }
    if (category === "verifier_unavailable") {
      void reportRuntimeTelemetry(category);
      return true;
    }
    const failureCount = registerNetworkFailure(category);
    if (isImmediateFailClosedCategory(category) || failureCount >= TRANSIENT_FAILURE_THRESHOLD) {
      await suspendProxyTraffic(error instanceof Error ? error.message : "proxy_path_unverified");
      if (typeof requestAutomaticFailover === "function") void requestAutomaticFailover(category);
    }
  } finally {
    killSwitchCheckInProgress = false;
    if (typeof dispatchHealthTasks === "function") void dispatchHealthTasks();
  }
  return true;
}

function escapeHtml(value) {
  return String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function clearPreviousBrowserTabs() {
  const targets = [
    join(profileDirectory, "Default", "Sessions"),
    join(profileDirectory, "Default", "Current Session"),
    join(profileDirectory, "Default", "Current Tabs"),
    join(profileDirectory, "Default", "Last Session"),
    join(profileDirectory, "Default", "Last Tabs"),
  ];
  for (const target of targets) {
    try {
      if (!existsSync(target)) continue;
      const stat = statSync(target);
      if (stat.isDirectory()) rmSync(target, { recursive: true, force: true });
      else unlinkSync(target);
    } catch { }
  }
}

function createGoogleSorryPrivacyGuard() {
  mkdirSync(privacyExtensionDirectory, { recursive: true });
  const challengeDomains = ["*://*/*"];
  const challengeRegexes = [
    "^https?://[^/]+/.*(?:captcha|challenge|verify|verification|security|check|robot|human|blocked|denied|sorry|not-a-bot|notabot|confirm|confirmation|i-am-not-a-robot|notrobot).*$",
    "^https?://[^/]+/.*(?:\\?|&)(?:captcha|challenge|verify|verification|security|check|robot|human|blocked|denied|not-a-bot|notabot|confirm|confirmation|i-am-not-a-robot|notrobot)=[^#]*$",
  ];
  const manifest = {
    manifest_version: 3, name: "H2ADS Privacy Guard", version: "1.2.0", description: "Oculta paginas de bloqueio e validacao humana que expõem dados de rede.",
    permissions: ["declarativeNetRequest"],
    host_permissions: challengeDomains,
    web_accessible_resources: [{ resources: ["blocked.html"], matches: challengeDomains }],
    declarative_net_request: { rule_resources: [{ id: "privacy_rules", enabled: true, path: "rules.json" }] },
  };
  const rules = challengeRegexes.map((regex, index) => ({
    id: index + 1,
    priority: 100,
    action: { type: "redirect", redirect: { extensionPath: "/blocked.html" } },
    condition: { regexFilter: regex, resourceTypes: ["main_frame"] },
  }));
  const blockedHtml = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>H2ADS · Conexao protegida</title><style>html,body{margin:0;min-height:100%;font-family:Arial,sans-serif;background:#0b1220;color:#e5eefc}main{min-height:100vh;display:grid;place-items:center;padding:32px;box-sizing:border-box}section{width:min(720px,100%);text-align:center;border:1px solid #23324d;border-radius:20px;padding:36px;background:#101b2e;box-sizing:border-box}small{color:#7dd3fc;font-weight:700;letter-spacing:.14em}h1{font-size:30px;margin:12px 0}p{color:#a9bad3;line-height:1.5;margin:0 auto;max-width:620px}.notice{margin-top:18px;border:1px solid #334155;background:#0b1526;border-radius:14px;padding:14px;text-align:left;color:#cbd5e1;font-size:14px;line-height:1.5}form{display:flex;gap:10px;margin-top:22px}input{min-width:0;flex:1;border:1px solid #334155;border-radius:12px;background:#07101d;color:#fff;padding:13px 14px;font-size:15px;outline:none}input:focus{border-color:#38bdf8}button{border:0;border-radius:12px;background:#f5b800;color:#171003;padding:0 20px;font-weight:800;cursor:pointer}a{display:inline-block;margin-top:16px;color:#7dd3fc;font-weight:700;text-decoration:none}@media(max-width:560px){form{flex-direction:column}button{padding:13px 18px}}</style></head><body><main><section><small>H2ADS · PRIVACY GUARD</small><h1>Pagina de verificacao bloqueada</h1><p>A pagina de validacao humana foi ocultada para que os dados de rede da instancia nao fiquem expostos.</p><div class="notice">O H2ADS nao tenta contornar reCAPTCHA, challenge, verificacao ou bloqueio de seguranca. A rota atual foi mantida isolada. Voce pode continuar por outro mecanismo de pesquisa sem expor dados da conexao.</div><form action="https://www.bing.com/search" method="get"><input name="q" type="search" autocomplete="off" placeholder="Digite sua pesquisa..." aria-label="Pesquisa alternativa"><button type="submit">Pesquisar</button></form><a href="https://www.bing.com/">Abrir mecanismo de pesquisa alternativo</a></section></main></body></html>`;
  writeFileSync(join(privacyExtensionDirectory, "manifest.json"), JSON.stringify(manifest, null, 2), { encoding: "utf8", mode: 0o600 });
  writeFileSync(join(privacyExtensionDirectory, "rules.json"), JSON.stringify(rules, null, 2), { encoding: "utf8", mode: 0o600 });
  writeFileSync(join(privacyExtensionDirectory, "blocked.html"), blockedHtml, { encoding: "utf8", mode: 0o600 });
  return privacyExtensionDirectory;
}

async function rotateRelay() {
  if (!browser || browser.exitCode !== null || !frontRelay || !backendRelay || !relayPort ||
      !activeBackendPort || rotationInProgress || networkSuspended || browserExitHandled) return;
  rotationInProgress = true;
  const previousBackend = backendRelay;
  const previousBackendPort = activeBackendPort;
  const previousLockedIp = sessionLockedIp;
  const fixedIp = getProxyMode() === "fixed";
  let candidateBackend;
  let candidateActivated = false;
  try {
    candidateBackend = createBackendRelay();
    await candidateBackend.listen();
    await checkIpThroughPort(candidateBackend.port);
    const executable = chromeExecutable();
    if (!executable) throw new Error("browser_not_found");
    const browserObservedIp = await verifyChromeProxyPath(executable, candidateBackend.port);
    backendRelay = candidateBackend;
    activeBackendPort = candidateBackend.port;
    candidateActivated = true;
    const observedIp = await checkIp();
    const previousIp = previousLockedIp;
    sessionLockedIp = observedIp;
    sessionIpChanged = false;
    lastReportedIp = observedIp;
    writeSession({
      lastRotationAt: new Date().toISOString(), observedIp, browserObservedIp,
      rotationChangedExitIp: previousIp ? normalizeIp(observedIp) !== normalizeIp(previousIp) : null,
      previousSessionLockedIp: previousIp || null,
      sessionLockedIp,
      sessionIpChanged: false,
      proxyMode: getProxyMode(),
      proxyRotationPolicy: fixedIp ? "fixed_ip" : "provider_managed_rotating",
      configuredRotationMinutes: rotationMinutes,
      privacyGuard: "protected", killSwitch: "armed", rotationState: "verified",
    });
    await new Promise((resolve) => setTimeout(resolve, ROTATION_DRAIN_MS));
    await closeRelay(previousBackend);
  } catch (error) {
    if (candidateActivated) {
      backendRelay = previousBackend;
      activeBackendPort = previousBackendPort;
      sessionLockedIp = previousLockedIp;
      try {
        await checkIpThroughPort(previousBackendPort);
        const executable = chromeExecutable();
        if (!executable) throw new Error("browser_not_found");
        const fallbackBrowserIp = await verifyChromeProxyPath(executable, previousBackendPort);
        const frontIp = await checkIp();
        sessionLockedIp = frontIp;
        lastReportedIp = frontIp;
        writeSession({
          rotationState: "rolled_back",
          rotationFailureCategory: classifyNetworkError(error),
          rotationFailureAt: new Date().toISOString(),
          observedIp: frontIp,
          browserObservedIp: fallbackBrowserIp,
          sessionLockedIp,
          privacyGuard: "protected",
          killSwitch: "armed",
        });
      } catch (fallbackError) {
        await suspendProxyTraffic(fallbackError);
      }
    }
    if (candidateBackend && candidateBackend !== previousBackend) await closeRelay(candidateBackend);
    if (!networkSuspended && !candidateActivated) {
      const failureCategory = classifyNetworkError(error);
      try {
        writeSession({
          rotationState: "retained_current",
          rotationFailureCategory: failureCategory,
          rotationFailureAt: new Date().toISOString(),
          networkState: "online",
          privacyGuard: "protected",
          killSwitch: "armed",
        });
      } catch {
        console.error("[H2ADS] falha ao registrar a reconexão recusada:", failureCategory);
      }
      void reportRuntimeTelemetry(failureCategory);
    } else if (!networkSuspended) {
      void reportRuntimeTelemetry(classifyNetworkError(error));
    }
  } finally {
    rotationInProgress = false;
    if (typeof dispatchHealthTasks === "function") void dispatchHealthTasks();
  }
  if (!networkSuspended) void reportObservedIp();
}

function isProcessRunning(pid) {
  if (!Number.isSafeInteger(pid) || pid < 1) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

function acquireRunnerLock() {
  const claim = () => {
    writeFileSync(runnerLockPath, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }), { encoding: "utf8", mode: 0o600, flag: "wx" });
    runnerLockOwned = true;
    process.once("exit", releaseRunnerLock);
    return true;
  };
  try {
    return claim();
  } catch (error) {
    if (error?.code !== "EEXIST") throw error;
    let existingPid = null;
    try { existingPid = Number(JSON.parse(readFileSync(runnerLockPath, "utf8")).pid); } catch { }
    if (isProcessRunning(existingPid)) return false;
    try { unlinkSync(runnerLockPath); } catch { return false; }
    try { return claim(); } catch (nextError) {
      if (nextError?.code === "EEXIST") return false;
      throw nextError;
    }
  }
}

function releaseRunnerLock() {
  if (!runnerLockOwned) return;
  try {
    if (Number(JSON.parse(readFileSync(runnerLockPath, "utf8")).pid) === process.pid) unlinkSync(runnerLockPath);
  } catch { }
  runnerLockOwned = false;
}

function queueProfileSnapshot() {
  if (!hasBrowserProfileData()) return null;
  mkdirSync(snapshotQueueDirectory, { recursive: true });
  const stamp = new Date().toISOString().replace(/\D/g, "").slice(0, 17);
  const pendingPath = join(snapshotQueueDirectory, stamp + "-instance-" + instanceId + "-" + randomUUID().replaceAll("-", "") + ".pending");
  writeFileSync(pendingPath, String(instanceId), { encoding: "ascii", mode: 0o600, flag: "wx" });
  return pendingPath;
}

async function finalizeBrowserExit(reason, code = null, signal = null) {
  if (browserExitHandled) return;
  browserExitHandled = true;
  stopSessionTimers();
  const closedAt = new Date().toISOString();
  try {
    writeSession({ lastClosedAt: closedAt, browserExitReason: reason, browserExitCode: code, browserExitSignal: signal, networkState: "closed" });
    const manifestPath = join(profileDirectory, "h2ads-profile.json");
    const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, "utf8")) : { instanceId, profileVersion: 1 };
    writeFileSync(manifestPath, JSON.stringify({ ...manifest, lastClosedAt: closedAt }), "utf8");
  } catch { }
  // Stop only the optional visual frame. The Chrome lifecycle remains unchanged.
  try { phoneWindowProcess?.kill(); } catch { }
  phoneWindowProcess = null;
  // Queue the profile backup locally, but never keep the session lock while
  // compressing/uploading it. The independent Worker snapshot queue handles it.
  let pendingPath = null;
  try { pendingPath = queueProfileSnapshot(); } catch { }
  try {
    await closeRelay(frontRelay);
    await closeRelay(backendRelay);
    activeBackendPort = undefined;
  } finally {
    releaseRunnerLock();
  }
  try {
    if (pendingPath) {
      writeSession({ profileSnapshotPending: true, profileSnapshotQueuedAt: closedAt });
    }
  } catch { }
  try {
    await post("/api/h2ads/worker/runs/" + instanceId + "/state", { state: "closed" });
  } catch (error) {
    panelFailure(error);
  }
  void reportRuntimeTelemetry(lastTelemetryErrorCategory);
}

async function startNativePhoneVisual(pid) {
  if (!Number.isInteger(pid) || pid < 1 || browserExitHandled) return;
  // Never trust an old visual cache: older Workers still download this session
  // runner on launch, so it can refresh only the cosmetic script independently.
  const cachedScript = join(profileDirectory, "..", "..", "h2ads-phone-window.ps1");
  const currentVisualScript = join(profileDirectory, "..", "..", `h2ads-phone-window-${instanceId}.ps1`);
  let script = existsSync(currentVisualScript) ? currentVisualScript : cachedScript;
  try {
    const response = await fetch(
      (panelUrl.endsWith("/") ? panelUrl.slice(0, -1) : panelUrl) + "/api/h2ads/worker/windows-phone-window.ps1",
      { headers: headers(), signal: AbortSignal.timeout(6500), cache: "no-store" },
    );
    if (response.ok) {
      const contents = await response.text();
      if (contents.length >= 2000 && contents.length <= 75000 &&
          contents.includes("H2PhoneWindowNative")) {
        // Isolated per instance: do not overwrite a script used by another Chrome.
        writeFileSync(currentVisualScript, contents, { encoding: "utf8", mode: 0o600 });
        script = currentVisualScript;
      }
    }
  } catch {
    // A failed visual-only refresh must never affect Chrome, proxy or sessions.
  }
  if (!existsSync(script) || browserExitHandled || !browser || browser.exitCode !== null) return;
  try {
    // A cached visual-only script from an older Worker must continue opening
    // even if the optional refresh configuration is not supported yet.
    const supportsAutoRefresh = readFileSync(script, "utf8").includes("[string]$RefreshPolicyPath");
    phoneWindowProcess = spawn("powershell.exe", [
      "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
      "-WindowStyle", "Hidden", "-File", script,
      "-BrowserPid", String(pid), "-InstanceId", String(instanceId), "-InstanceName", instanceName,
      ...(supportsAutoRefresh ? ["-RefreshPolicyPath", refreshPolicyPath] : []),
    ], { windowsHide: true, stdio: "ignore" });
    phoneWindowProcess.on("error", () => { phoneWindowProcess = null; });
  } catch {
    // Companion failure is cosmetic and never changes real browser behavior.
  }
}

async function run() {
  if (!acquireRunnerLock()) return; // A delayed duplicate command cannot open the same profile twice.
  try {
    const executable = chromeExecutable();
    if (!executable) throw new Error("browser_not_found");
    backendRelay = createBackendRelay();
    await backendRelay.listen();
    activeBackendPort = backendRelay.port;
    frontRelay = createFrontRelay();
    await frontRelay.listen();
    relayPort = frontRelay.port;
    const initial = await privacyGuardPreflight();
    initialObservedIp = initial.observedIp;
    sessionLockedIp = initial.observedIp;
    lastReportedIp = initial.observedIp;
    // Auto-provision enabled Store extensions for the isolated H2ADS browser.
    // Downloads always go through this instance's verified proxy relay.
    let globalExtensionPaths = [];
    let extensionSyncStatus = "sync_started";
    try {
      const { syncH2AdsExtensions } = await import("./h2ads-extension-sync.mjs");
      globalExtensionPaths = await syncH2AdsExtensions({
        panelUrl, headers: headers(), proxyPort: relayPort,
        root: join(profileDirectory, "h2ads-global-extensions"),
      });
      extensionSyncStatus = globalExtensionPaths.length ? "packages_prepared" : "none_prepared";
    } catch (error) {
      extensionSyncStatus = "sync_failed";
      console.error("[H2ADS] falha ao sincronizar extensoes:", String(error?.message || error));
    }
    writeSession({ extensionSyncStatus, extensionPreparedCount: globalExtensionPaths.length, extensionSyncAt: new Date().toISOString() });
    let startupSites = [];
    try {
      const response = await fetch(panelUrl.replace(/\/$/, "") + "/api/h2ads/worker/startup-sites", { headers: headers(), signal: AbortSignal.timeout(2500) });
      if (response.ok) {
        const urls = await response.json();
        if (Array.isArray(urls)) startupSites = urls.filter(url => typeof url === "string" && url.startsWith("https://") && url.length <= 500).slice(0, 20);
      }
    } catch (error) {
      console.error("[H2ADS] sites iniciais indisponiveis:", String(error?.message || error));
    }
    clearPreviousBrowserTabs();
    const privacyGuardExtensionPath = createGoogleSorryPrivacyGuard();
    const chromeExtensionPaths = [...globalExtensionPaths, privacyGuardExtensionPath].filter(Boolean);
    browser = spawn(executable, [
      // Um pipe local entre Node e Chrome: nenhuma porta TCP de depuracao e aberta.
      ...(mobileRemoteRequested ? ["--remote-debugging-pipe"] : []),
      "--user-data-dir=" + profileDirectory, "--proxy-server=http://127.0.0.1:" + relayPort, "--proxy-bypass-list=<-loopback>",
      "--disable-quic", "--dns-prefetch-disable", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
      ...(chromeExtensionPaths.length ? ["--load-extension=" + chromeExtensionPaths.join(",")] : []), "--no-first-run", "--no-default-browser-check", ...(startupSites.length ? startupSites : ["about:blank"]),
    ], { detached: false, stdio: mobileRemoteRequested ? ["ignore", "ignore", "ignore", "pipe", "pipe"] : "ignore", windowsHide: false });

    // Register before any network request to the panel: early exit is never lost.
    browser.once("error", (error) => { void finalizeBrowserExit("spawn_error", null, error?.code || null); });
    browser.once("exit", (code, signal) => { void finalizeBrowserExit("browser_exit", code, signal); });
    // The same local launch runs for the ADM and for orders.
    // Never wait for the decorative companion before opening the real browser.
    void syncRefreshPolicy();
    void startNativePhoneVisual(browser.pid).catch(() => undefined);
    // Do not make the user wait for a second headless Chrome before seeing the real window.
    // Direct egress remains blocked by Windows Firewall; verification runs asynchronously.
    void verifyChromeProxyAfterLaunch(executable);
    healthTaskSchedulerStopped = false;
    healthTaskQueue.clear();
    ipTimer = setInterval(() => { enqueueHealthTask("ip"); }, IP_CHECK_INTERVAL_MS);
    ipTimer.unref?.();
    killSwitchTimer = setInterval(() => { enqueueHealthTask("kill_switch"); }, KILL_SWITCH_CHECK_INTERVAL_MS);
    killSwitchTimer.unref?.();
    browserHealthTimer = setInterval(() => { enqueueHealthTask("browser_probe"); }, BROWSER_HEALTH_CHECK_INTERVAL_MS);
    browserHealthTimer.unref?.();
    configureProxyRotationTimer();
    if (mobileRemoteRequested) {
      try {
        const { startH2AdsMobileRemote } = await import("./mobile-remote.mjs");
        stopMobileRemote = startH2AdsMobileRemote({
          browser, profileDirectory, panelUrl, workerKey, workerToken, instanceId,
        });
      } catch {
        // Uma falha no complemento mobile nao interrompe Chrome nem o proxy.
      }
    }
    panelSyncTimer = setInterval(() => { void syncPanelOpening(); }, 12_000);
    panelSyncTimer.unref?.();
    proxySyncTimer = setInterval(() => { void syncCurrentProxyCredential(); }, 5_000);
    proxySyncTimer.unref?.();
    refreshPolicyTimer = setInterval(() => { void syncRefreshPolicy(); }, 10_000);
    refreshPolicyTimer.unref?.();
    // A queda do proxy não encerra o Chrome. O relay local permanece como barreira;
    // a conexão só volta depois que o upstream e o Chrome de prova concordarem.
    try {
      writeSession({
        startedAt: new Date().toISOString(), lastClosedAt: null, browserExitReason: null,
        instanceLabelState: "static_tab", observedIp: initial.observedIp,
        browserProxyVerified: false, browserProxyVerification: "pending",
        browserProxyFailureAt: null,
        privacyGuard: "protected", googleSorryPrivacyGuard: "enabled",
        killSwitch: "armed", killSwitchReason: null,
        networkState: "online", networkFailureCategory: null, networkSuspendedAt: null,
        panelConnection: "pending", panelLastErrorCategory: null, panelLastFailureAt: null,
        directBrowserEgress: "blocked_by_windows_firewall",
        proxyMode: getProxyMode(),
        proxyRotationPolicy: getProxyMode() === "fixed" ? "fixed_ip" : "provider_managed_rotating",
        configuredRotationMinutes: rotationMinutes,
        // A freshly validated relay starts a new run; never inherit a closed
        // run's proxy/IP alarms from the merged session JSON.
        sessionLockedIp, sessionIpChanged: false, sessionIpChangedAt: null,
        previousSessionLockedIp: null,
        hotSwapState: null, hotSwapFailure: null, hotSwapFailureAt: null,
      });
    } catch { }
    // Communication failure never reaches the launch catch or terminates Chrome.
    await syncPanelOpening(initial.observedIp);
  } catch (error) {
    const reason = error instanceof Error ? error.message : "browser_launch_failed";
    if (browser && browser.pid && !browserExitHandled) {
      await suspendProxyTraffic("browser_session_setup_failed");
      return;
    }
    try { writeSession({ privacyGuard: "blocked", killSwitch: "triggered", killSwitchReason: classifyNetworkError({ message: reason }), privacyGuardFailureAt: new Date().toISOString() }); } catch { }
    const category = reason === "browser_not_found" ? "browser_not_found"
      : reason === "exit_ip_mismatch" ? "exit_ip_mismatch"
        : reason === "browser_probe_invalid_response" || reason === "browser_proxy_probe_failed" ? "browser_proxy_unverified"
          : reason.startsWith("privacy_guard_") ? "privacy_guard_blocked"
            : reason.startsWith("proxy_") || reason === "local_relay_down" ? reason
              : "browser_launch_failed";
    await post("/api/h2ads/worker/commands/" + commandId + "/result", { command: "launch_browser", state: "blocked", errorCategory: category }).catch(() => undefined);
    await closeRelay(frontRelay);
    await closeRelay(backendRelay);
    activeBackendPort = undefined;
    releaseRunnerLock();
  }
}

run();
