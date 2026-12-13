import { createHash, randomUUID } from "node:crypto";
import { execFile, spawn } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { createConnection, isIP } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { Server } from "proxy-chain";
import { readJsonWithRecovery, writeJsonWithRecovery } from "./session-json-io.mjs";

const execFileAsync = promisify(execFile);
const IP_CHECK_INTERVAL_MS = 15_000;
const KILL_SWITCH_CHECK_INTERVAL_MS = 5_000;
const LOCAL_RELAY_PROBE_TIMEOUT_MS = 2_000;
const LOCAL_RELAY_PROBE_RETRY_DELAY_MS = 200;
const CHROME_PROBE_TIMEOUT_MS = 35_000;
const H2ADS_ERROR_CATEGORIES = new Set([
  "proxy_auth_407",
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
  "proxy_ip_changed_revalidating",
  "ip_exclusivity_conflict",
  "ip_exclusivity_unavailable",
  "ip_origin_conflict",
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
const labelPagePath = join(profileDirectory, "h2ads-instance-label.html");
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
let recoveryRetryCount = 0;
let nextRecoveryRetryAt = 0;
let runtimeTelemetryInProgress = false;
let lastTelemetryErrorCategory = null;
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
  if (typeof value !== "string") return "";
  const ip = value.trim().toLowerCase();
  return isIP(ip) === 6 && !ip.includes("%") ? new URL("http://[" + ip + "]").hostname.slice(1,-1) : ip;
}

// All checks concern the existing proxy route only. No interaction with
// destination websites, authentication, CAPTCHA or profile contents.
async function authorizeVerifiedExit(proxyIp, browserIp) {
  if (!isPublicExitIp(proxyIp) || !isPublicExitIp(browserIp))
    throw Object.assign(new Error("invalid_exit_ip"), {category:"invalid_exit_ip",stage:"ip_exclusivity"});
  if (normalizeIp(proxyIp) !== normalizeIp(browserIp))
    throw Object.assign(new Error("exit_ip_mismatch"), {category:"exit_ip_mismatch",stage:"ip_exclusivity"});
  let response;
  try {
    response = await fetch(panelUrl.replace(/\/$/, "") + "/api/h2ads/worker/runs/" + instanceId + "/ip-authorization", {
      method:"POST", headers:headers(), body:JSON.stringify({commandId,observedIp:normalizeIp(proxyIp)}),
      signal:AbortSignal.timeout(12_000),
    });
    if (response.status === 204) return normalizeIp(proxyIp);
    const data = await response.json().catch(() => null);
    const category = ["ip_exclusivity_conflict","ip_origin_conflict","invalid_exit_ip"].includes(data?.error)
      ? data.error : "ip_exclusivity_unavailable";
    throw Object.assign(new Error(category),{category,stage:"ip_exclusivity"});
  } catch (error) {
    if (error?.stage === "ip_exclusivity") throw error;
    throw Object.assign(new Error("ip_exclusivity_unavailable"),{category:"ip_exclusivity_unavailable",stage:"ip_exclusivity"});
  }
}

async function verifyCandidateExit(executable, port) {
  // Use the verifier that actually responded through this same relay. Keep
  // independent Chrome observation, a fresh final check and server authorization.
  let verifierName;
  const proxyIp = await checkIpThroughPort(port, { onVerifier: (name) => { verifierName = name; } });
  const browserIp = await verifyChromeProxyPath(executable, port, verifierName);
  const finalIp = await checkIpThroughPort(port, { preferVerifier: verifierName });
  if (normalizeIp(proxyIp) !== normalizeIp(finalIp))
    throw Object.assign(new Error("exit_ip_mismatch"),{category:"exit_ip_mismatch",stage:"ip_exclusivity"});
  return authorizeVerifiedExit(finalIp,browserIp);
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
  // execFile includes the entire curl command in its error message. The local
  // proxy argument alone is not evidence of a listener outage.
  const diagnostic = String(error?.message || "").replace(/^Command failed:[^\r\n]*(?:\r?\n|$)/i, "");
  const message = `${diagnostic}\n${error?.stderr || ""}`.toLowerCase();
  if (message.includes("google.com/sorry") || message.includes("unusual traffic") || message.includes("google challenge")) return "proxy_google_challenge";
  if (message.includes("407") || message.includes("proxy authentication") || message.includes("authentication required")) return "proxy_auth_407";
  if (message.includes("could not resolve proxy")) return "proxy_dns_failed";
  if (message.includes("proxy connection refused") || message.includes("proxy econnrefused")) return "proxy_connection_refused";
  if (message.includes("could not connect to proxy") || message.includes("failed to connect to proxy")) return "proxy_unreachable";
  if (message.includes("tunnel connection failed") || message.includes("connect tunnel failed") || message.includes("proxy connect aborted")) return "proxy_connect_denied";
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

async function verifyLocalRelay(localPort) {
  if (!Number.isInteger(localPort) || localPort < 1 || localPort > 65_535) {
    throw Object.assign(new Error("local_relay_down"), { category: "local_relay_down", stage: "relay" });
  }
  let lastError;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await new Promise((resolve, reject) => {
        const socket = createConnection({ host: "127.0.0.1", port: localPort });
        let settled = false;
        const timer = setTimeout(() => finish(Object.assign(new Error("local_relay_probe_timeout"), { code: "ETIMEDOUT" })), LOCAL_RELAY_PROBE_TIMEOUT_MS);
        const finish = (error) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          socket.destroy();
          if (error) reject(error); else resolve();
        };
        socket.once("connect", () => finish());
        socket.once("error", finish);
      });
      return;
    } catch (error) {
      lastError = error;
      if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, LOCAL_RELAY_PROBE_RETRY_DELAY_MS));
    }
  }
  const stage = String(lastError?.code || "").toUpperCase() === "ETIMEDOUT" ? "relay_timeout" : "relay";
  throw Object.assign(new Error("local_relay_down"), {
    category: "local_relay_down",
    stage,
    cause: lastError,
  });
}

async function checkIpThroughPort(localPort, { preferVerifier, onVerifier } = {}) {
  if (!localPort) throw Object.assign(new Error("local_relay_down"), { category: "local_relay_down", stage: "relay" });
  const endpoints = [
    { name: "ipify_json", url: "https://api.ipify.org?format=json", parse: (body) => JSON.parse(body).ip, connectTimeout: "10", maxTime: "20", processTimeout: 25_000 },
    { name: "ipapi_json", url: "https://ipapi.co/json/", parse: (body) => JSON.parse(body).ip, connectTimeout: "5", maxTime: "10", processTimeout: 12_000 },
    { name: "ifconfig_text", url: "https://ifconfig.me/ip", parse: (body) => body.trim(), connectTimeout: "2", maxTime: "5", processTimeout: 6_000 },
    { name: "cloudflare_trace", url: "https://www.cloudflare.com/cdn-cgi/trace", parse: (body) => body.match(/(?:^|\n)ip=([^\r\n]+)/)?.[1], connectTimeout: "2", maxTime: "5", processTimeout: 6_000 },
  ];
  const preferredIndex = endpoints.findIndex((endpoint) => endpoint.name === preferVerifier);
  if (preferredIndex > 0) endpoints.unshift(...endpoints.splice(preferredIndex, 1));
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
      if (onVerifier) onVerifier(endpoint.name);
      return ip;
    } catch (error) {
      const classifiedCategory = classifyNetworkError(error, "verifier_unavailable");
      const errorMessage = `${error?.message || ""}\n${error?.stderr || ""}`.toLowerCase();
      const verifierTimeout = String(error?.code || "").toUpperCase() === "ETIMEDOUT" ||
        errorMessage.includes("timed out") || errorMessage.includes("timeout") || errorMessage.includes("etimedout");
      const category = classifiedCategory === "verifier_unavailable" && verifierTimeout
        ? "verifier_timeout"
        : classifiedCategory;
      if (category === "local_relay_down") {
        try {
          await verifyLocalRelay(localPort);
        } catch (relayError) {
          throw relayError;
        }
        failures.push({ endpoint: endpoint.name, category: "local_relay_recovered" });
        continue;
      }
      if (category !== "verifier_unavailable" && category !== "verifier_timeout") {
        throw Object.assign(new Error(category), { category, cause: error, stage: "ip_verifier" });
      }
      failures.push({ endpoint: endpoint.name, category });
    }
  }
  throw Object.assign(new Error("verifier_unavailable"), {
    category: "verifier_unavailable",
    stage: "ip_verifier",
    failedVerifiers: failures.map(({ endpoint }) => endpoint),
    failedVerifierCategories: failures.map(({ endpoint, category }) => ({ endpoint, category })),
  });
}

async function checkIp() {
  if (!relayPort) throw Object.assign(new Error("local_relay_down"), { category: "local_relay_down", stage: "relay" });
  return checkIpThroughPort(relayPort);
}

async function verifyChromeProxyPath(executable, localPort, verifierName = "ipify_json") {
  // Only existing, explicitly listed public IP verifiers are accepted.
  // This choice cannot change the configured upstream or target website.
  const verifiers = {
    ipify_json: { url: "https://api.ipify.org?format=json", format: "json" },
    ipapi_json: { url: "https://ipapi.co/json/", format: "json" },
    ifconfig_text: { url: "https://ifconfig.me/ip", format: "text" },
    cloudflare_trace: { url: "https://www.cloudflare.com/cdn-cgi/trace", format: "trace" },
  };
  if (!Object.hasOwn(verifiers, verifierName)) throw new Error("browser_probe_invalid_response");
  const verifier = verifiers[verifierName];
  if (browserProbeInProgress) throw new Error("browser_probe_busy");
  browserProbeInProgress = true;
  const probeProfile = mkdtempSync(join(tmpdir(), `h2ads-chrome-probe-${instanceId}-`));
  try {
    const { stdout } = await execFileAsync(executable, [
      "--headless=new", "--disable-gpu", "--disable-background-networking", "--disable-component-update", "--disable-sync", "--metrics-recording-only",
      `--user-data-dir=${probeProfile}`, `--proxy-server=http://127.0.0.1:${localPort}`, "--proxy-bypass-list=<-loopback>",
      "--disable-quic", "--dns-prefetch-disable", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp", "--no-first-run", "--no-default-browser-check",
      "--dump-dom", verifier.url,
    ], { windowsHide: true, timeout: CHROME_PROBE_TIMEOUT_MS, maxBuffer: 128_000 });
    // Chrome wraps JSON/text replies in a <pre> element. Only parse the
    // actual payload, not scripts or incidental IPs on an error page.
    const body = stdout.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i)?.[1]?.trim() ?? stdout.trim();
    const payload = (body.match(/^<pre\b[^>]*>([\s\S]*?)<\/pre>$/i)?.[1] ?? body).trim();
    let value;
    if (verifier.format === "json") {
      try { value = JSON.parse(payload)?.ip; } catch { }
    } else if (verifier.format === "trace") {
      value = !/[<>]/.test(payload) ? payload.match(/(?:^|\n)ip=([^\r\n]+)/)?.[1] : undefined;
    } else {
      value = !/[<>]/.test(payload) ? payload : undefined;
    }
    if (typeof value !== "string" || !value.trim()) throw Object.assign(new Error("verifier_unavailable"), { category: "verifier_unavailable" });
    const browserIp = value.trim();
    if (!isPublicExitIp(browserIp)) throw Object.assign(new Error("browser_probe_invalid_response"), { category: "browser_probe_invalid_response" });
    return browserIp;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message === "exit_ip_mismatch" || message === "browser_probe_invalid_response") throw error;
    const category = classifyNetworkError(error, "browser_proxy_probe_failed");
    const wrapped = new Error(category);
    wrapped.cause = error;
    throw wrapped;
  } finally {
    browserProbeInProgress = false;
    try { rmSync(probeProfile, { recursive: true, force: true }); } catch { }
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

async function privacyGuardPreflight(executable) {
  // User navigation and the front relay remain disabled until both probes
  // agree and the permanent, cross-instance registry authorizes the exit.
  const observedIp = await verifyCandidateExit(executable,backendRelay.port);
  writeSession({
    privacyGuard: "protected", privacyGuardCheckedAt: new Date().toISOString(), observedIp, browserProxyVerified: true,
    browserProxyVerification: "verified", browserProxyVerifiedAt: new Date().toISOString(),
    quicDisabled: true, dnsPrefetchDisabled: true,
    webrtcNonProxiedUdpDisabled: true, killSwitch: "armed", directBrowserEgress: "blocked_by_windows_firewall",
  });
  return { observedIp };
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
  if (rotationTimer) clearInterval(rotationTimer);
  if (ipTimer) clearInterval(ipTimer);
  if (killSwitchTimer) clearInterval(killSwitchTimer);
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

async function reportRuntimeTelemetry(errorCategory = lastTelemetryErrorCategory) {
  lastTelemetryErrorCategory = errorCategory;
  if (runtimeTelemetryInProgress) return;
  runtimeTelemetryInProgress = true;
  const chromeStatus = browserExitHandled ? "closed" : browser ? (panelRuntimeConfirmed ? "open" : "starting") : "unknown";
  const relayStatus = networkSuspended ? "suspended" : frontRelay && activeBackendPort ? "online" : "offline";
  const proxyStatus = networkSuspended ? "suspended" : !activeBackendPort ? "unknown" : panelRuntimeConfirmed ? "verified" : "unverified";
  try {
    await post("/api/h2ads/worker/runs/" + instanceId + "/telemetry", {
      relayStatus,
      chromeStatus,
      proxyStatus,
      observedIp: lastReportedIp || initialObservedIp || null,
      errorCategory: lastTelemetryErrorCategory,
    });
  } catch (error) {
    panelFailure(error);
  } finally {
    runtimeTelemetryInProgress = false;
  }
}

// The panel reports *observations*; failure to report is never permission to kill Chrome.
async function syncPanelOpening(observedIp = initialObservedIp) {
  if (panelSyncInProgress || browserExitHandled || !browser || browser.exitCode !== null) return;
  panelSyncInProgress = true;
  const approvedIp = lastReportedIp || observedIp;
  try {
    if (!openingCommandConfirmed) {
      await post("/api/h2ads/worker/commands/" + commandId + "/result", { command: "launch_browser", state: "browser_open", observedIp: approvedIp });
      openingCommandConfirmed = true;
    }
    if (!panelRuntimeConfirmed && approvedIp) {
      await post("/api/h2ads/worker/runs/" + instanceId + "/state", { state: "browser_open", observedIp: approvedIp });
      panelRuntimeConfirmed = true;
    }
    writeSession({ panelConnection: "online", panelLastErrorCategory: null, panelLastSyncedAt: new Date().toISOString() });
    // Panel connectivity is not a successful proxy-path verification.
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
  const failureAt = new Date().toISOString();
  const failedVerifiers = Array.isArray(reason?.failedVerifiers)
    ? reason.failedVerifiers.filter((value) => typeof value === "string" && /^[a-z0-9_]{1,32}$/i.test(value)).slice(0, 4)
    : [];
  const failedVerifierCategories = Array.isArray(reason?.failedVerifierCategories)
    ? reason.failedVerifierCategories.flatMap((value) =>
      value && typeof value.endpoint === "string" && /^[a-z0-9_]{1,32}$/i.test(value.endpoint) &&
      typeof value.category === "string" && /^[a-z0-9_]{1,48}$/i.test(value.category)
        ? [{ endpoint: value.endpoint, category: value.category }]
        : [],
    ).slice(0, 4)
    : [];
  networkSuspended = true;
  activeBackendPort = undefined;
  if (suspendingProxyTraffic) {
    await suspendingProxyTraffic;
    return;
  }
  if (typeof reason !== "string") {
    recoveryRetryCount += 1;
    nextRecoveryRetryAt = Date.now() + Math.min(60_000, 5_000 * (2 ** Math.min(recoveryRetryCount - 1, 4)));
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
        networkSuspendedAt: failureAt,
        lastNetworkFailureCategory: category,
        lastNetworkFailureStage: failureStage,
        lastNetworkFailureAt: failureAt,
        lastFailedVerifiers: failedVerifiers,
        lastFailedVerifierCategories: failedVerifierCategories,
        ipVerifierUnavailableAt: category === "verifier_unavailable" ? failureAt : null,
        ipVerifierRetryAt: category === "verifier_unavailable" && nextRecoveryRetryAt > Date.now()
          ? new Date(nextRecoveryRetryAt).toISOString()
          : null,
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
  if (!networkSuspended || browserExitHandled || browserProbeInProgress || Date.now() < nextRecoveryRetryAt) return;
  if (suspendingProxyTraffic) await suspendingProxyTraffic;
  if (!networkSuspended || browserExitHandled) return;
  try {
    if (!backendRelay) {
      backendRelay = createBackendRelay();
      await backendRelay.listen();
    }
    const executable = chromeExecutable();
    if (!executable) throw new Error("browser_not_found");
    const browserObservedIp = await verifyCandidateExit(executable,backendRelay.port);
    if (browserExitHandled) { await closeRelay(backendRelay); return; }

    if (!frontRelay) {
      const replacement = createFrontRelay(relayPort);
      await replacement.listen();
      frontRelay = replacement;
    }

    // The front listener can be checked without sending user traffic.
    // Point it to the candidate only after its exit has been reserved.
    await verifyLocalRelay(relayPort);
    if (browserExitHandled) return;
    const previousLockedIp = sessionLockedIp;
    const frontIp = browserObservedIp;
    activeBackendPort = backendRelay.port;
    networkSuspended = false;
    recoveryRetryCount = 0;
    nextRecoveryRetryAt = 0;
    sessionLockedIp = frontIp;
    sessionIpChanged = false;
    if (browserExitHandled) return;

    writeSession({
      networkState: "online",
      privacyGuard: "protected",
      killSwitch: "armed",
      networkFailureCategory: null,
      networkFailureStage: null,
      networkRecoveryFailureCategory: null,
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
      ipVerifierUnavailableAt: null,
      ipVerifierRetryAt: null,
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
    // Clear the network alarm only after successful path verification.
    void reportRuntimeTelemetry(null);
    void syncPanelOpening(frontIp);
  } catch (error) {
    await suspendProxyTraffic(error);
  }
}

// An explicit operator proxy replacement is different from an unexpected
// exit-IP change. Verify the candidate through its own loopback relay and
// an independent Chrome probe before changing the live browser route.
async function applyVerifiedManualProxySwap(next) {
  if (rotationInProgress || ipCheckInProgress || killSwitchCheckInProgress || browserProbeInProgress || browserExitHandled || !browser || browser.exitCode !== null) return;
  rotationInProgress = true;
  let candidateBackend;
  let committed = false;
  try {
    const hasActivation = next.activationPoolId !== undefined && next.activationPoolId !== null;
    const activationPoolId = Number(next.activationPoolId);
    const candidateMode = getProxyMode(next);
    if (hasActivation && (!Number.isSafeInteger(activationPoolId) || activationPoolId < 1)) {
      throw new Error("proxy_activation_invalid");
    }
    const candidateProxy = { ...next };
    delete candidateProxy.activationPoolId;
    delete candidateProxy.expectedIp;
    candidateBackend = createBackendRelay(0, candidateProxy);
    await candidateBackend.listen();
    const executable = chromeExecutable();
    if (!executable) throw new Error("browser_not_found");
    const browserObservedIp = await verifyCandidateExit(executable,candidateBackend.port);
    if (browserExitHandled) { await closeRelay(candidateBackend); return; }

    if (hasActivation) {
      await post("/api/h2ads/worker/proxy/" + instanceId + "/confirm", {
        activationPoolId,
        observedIp: browserObservedIp,
      });
    }

    // Disconnect old tunnels, never the Chrome window or its profile.
    await suspendProxyTraffic("authorized_proxy_swap");
    // Candidate remains disconnected from Chrome while the front is checked.
    await verifyLocalRelay(relayPort);
    if (browserExitHandled) { await closeRelay(candidateBackend); return; }
    proxy = { ...proxy, ...candidateProxy };
    rotationMinutes = normalizeRotationMinutes(proxy.rotationMinutes);
    backendRelay = candidateBackend;
    activeBackendPort = candidateBackend.port;
    networkSuspended = false;
    committed = true;
    configureProxyRotationTimer();
    const frontIp = browserObservedIp;
    recoveryRetryCount = 0;
    nextRecoveryRetryAt = 0;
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
      hotSwapCompletedAt: new Date().toISOString(), networkFailureCategory: null, networkFailureStage: null,
      ipVerifierUnavailableAt: null, ipVerifierRetryAt: null,
    });
    await post("/api/h2ads/worker/runs/" + instanceId + "/state", { state: "browser_open", observedIp: frontIp }).catch(panelFailure);
    // Clear the network alarm only after successful path verification.
    void reportRuntimeTelemetry(null);
    void syncPanelOpening(frontIp);
  } catch (error) {
    // Failed preflight leaves the previously working browser path unchanged;
    // any post-switch failure stays fail-closed, never falling back to direct IP.
    if (committed || networkSuspended) await suspendProxyTraffic(error);
    if (!committed && candidateBackend) await closeRelay(candidateBackend);
    writeSession({
      hotSwapState: "failed", hotSwapFailure: classifyNetworkError(error),
      hotSwapFailureAt: new Date().toISOString(),
      networkState: networkSuspended ? "suspended" : "online",
    });
  } finally {
    rotationInProgress = false;
  }
}

async function syncCurrentProxyCredential() {
  if (proxySyncInProgress || rotationInProgress || browserProbeInProgress || browserExitHandled || !browser || browser.exitCode !== null) return;
  proxySyncInProgress = true;
  try {
    const response = await fetch(`${panelUrl.replace(/\/$/, "")}/api/h2ads/worker/proxy/${instanceId}/current`, {
      headers: headers(),
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) throw new Error(`panel_http_${response.status}`);
    const data = await response.json();
    const next = data?.proxy;
    if (!next?.host || !next?.port || !next?.username || !next?.password) return;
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
  }
}

async function reportObservedIp() {
  // The safety watchdog owns the tunnel while it checks or restores it.
  // Telemetry must not start a competing check against a stale relay.
  if (!browser || browser.exitCode !== null || !relayPort || rotationInProgress || ipCheckInProgress ||
      killSwitchCheckInProgress || browserProbeInProgress || networkSuspended || browserExitHandled) return;
  ipCheckInProgress = true;
  try {
    let observedIp;
    try {
      observedIp = await checkIp();
      if (sessionLockedIp && normalizeIp(sessionLockedIp) !== normalizeIp(observedIp)) {
        // Stop the already-open tunnels immediately; a new IP must be
        // independently verified before Chrome receives traffic again.
        await suspendProxyTraffic("proxy_ip_changed_revalidating");
        try { await authorizeVerifiedExit(observedIp,observedIp); }
        catch (error) { await suspendProxyTraffic(error); }
        return;
      }
      await authorizeVerifiedExit(observedIp,observedIp);
      if (browserExitHandled || networkSuspended) return;
    } catch (error) {
      await suspendProxyTraffic(error);
      return;
    }
    recoveryRetryCount = 0;
    nextRecoveryRetryAt = 0;
    try {
      writeSession({
        observedIp,
        lastIpCheckedAt: new Date().toISOString(),
        killSwitch: "armed",
        networkFailureCategory: null,
        networkFailureStage: null,
        ipVerifierUnavailableAt: null,
        ipVerifierRetryAt: null,
      });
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
      void reportRuntimeTelemetry(null);
    } catch (error) {
      panelFailure(error);
    }
  } finally {
    ipCheckInProgress = false;
  }
}

async function enforceKillSwitch() {
  if (!browser || browser.exitCode !== null || !relayPort || rotationInProgress || browserExitHandled ||
      killSwitchCheckInProgress || ipCheckInProgress || browserProbeInProgress) return;
  killSwitchCheckInProgress = true;
  try {
    if (networkSuspended) {
      await resumeProxyTraffic();
    } else {
      if (!frontRelay || !backendRelay || !activeBackendPort) {
        throw Object.assign(new Error("local_relay_down"), { category: "local_relay_down", stage: "relay" });
      }
      await verifyLocalRelay(relayPort);
      await verifyLocalRelay(activeBackendPort);
      writeSession({ killSwitch: "armed", killSwitchLastVerifiedAt: new Date().toISOString() });
    }
  } catch (error) {
    await suspendProxyTraffic(error);
  } finally {
    killSwitchCheckInProgress = false;
  }
}

function escapeHtml(value) {
  return String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}



function createInstanceLabelPage() {
  const safeTitle = escapeHtml(instanceWindowTitle);
  const safeName = escapeHtml(instanceName);
  const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${safeTitle}</title><style>html,body{margin:0;min-height:100%;font-family:Arial,sans-serif;background:#0b1220;color:#e5eefc}main{min-height:100vh;display:grid;place-items:center;padding:32px;box-sizing:border-box}section{max-width:720px;text-align:center;border:1px solid #23324d;border-radius:20px;padding:32px;background:#101b2e}small{color:#7dd3fc;font-weight:700;letter-spacing:.14em}h1{font-size:32px;margin:12px 0}p{color:#a9bad3;margin:0}</style></head><body><main><section><small>H2 ADS · INSTANCIA LOCAL</small><h1>${safeName}</h1><p>Privacy Guard ativo. Esta aba serve somente para identificar esta janela.</p></section></main></body></html>`;
  writeFileSync(labelPagePath, html, { encoding: "utf8", mode: 0o600 });
  return pathToFileURL(labelPagePath).href;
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
      !activeBackendPort || rotationInProgress || ipCheckInProgress || killSwitchCheckInProgress ||
      browserProbeInProgress || networkSuspended || browserExitHandled) return;
  rotationInProgress = true;
  const previousLockedIp = sessionLockedIp;
  const fixedIp = getProxyMode() === "fixed";
  let candidateBackend;
  let committed = false;
  try {
    candidateBackend = createBackendRelay();
    await candidateBackend.listen();
    const executable = chromeExecutable();
    if (!executable) throw new Error("browser_not_found");
    const browserObservedIp = await verifyCandidateExit(executable,candidateBackend.port);
    if (browserExitHandled) return;
    // Close old CONNECT tunnels only after the candidate was authorized.
    // Never make an unapproved candidate the front relay's backend.
    await suspendProxyTraffic("authorized_proxy_rotation");
    await verifyLocalRelay(relayPort);
    if (browserExitHandled) return;
    backendRelay = candidateBackend;
    activeBackendPort = candidateBackend.port;
    networkSuspended = false;
    committed = true;
    const observedIp = browserObservedIp;
    const previousIp = previousLockedIp;
    sessionLockedIp = observedIp;
    sessionIpChanged = false;
    lastReportedIp = observedIp;
    writeSession({
      lastRotationAt: new Date().toISOString(), observedIp, browserObservedIp,
      rotationChangedExitIp: previousIp ? normalizeIp(observedIp) !== normalizeIp(previousIp) : null,
      previousSessionLockedIp: previousIp || null,
      sessionLockedIp, sessionIpChanged: false,
      proxyMode: getProxyMode(),
      proxyRotationPolicy: fixedIp ? "fixed_ip" : "provider_managed_rotating",
      configuredRotationMinutes: rotationMinutes,
      privacyGuard: "protected", killSwitch: "armed", rotationState: "verified",
      networkState:"online",networkFailureCategory:null,networkFailureStage:null,
    });
    await post("/api/h2ads/worker/runs/" + instanceId + "/state", {state:"browser_open",observedIp}).catch(panelFailure);
    void reportRuntimeTelemetry(null);
  } catch (error) {
    if (committed || networkSuspended) await suspendProxyTraffic(error);
    if (!networkSuspended) {
      const failureCategory = classifyNetworkError(error);
      try { writeSession({rotationState:"retained_current",rotationFailureCategory:failureCategory,
        rotationFailureAt:new Date().toISOString(),networkState:"online",privacyGuard:"protected",killSwitch:"armed"}); } catch {}
      void reportRuntimeTelemetry(failureCategory);
    }
  } finally {
    if (candidateBackend && !committed) await closeRelay(candidateBackend);
    rotationInProgress = false;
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

// Confirm the operating-system spawn event and a short survival window before
// the server is told that the browser is open. This checks process lifecycle
// only; it does not replace any connection or authorization checks.
function waitForBrowserStartup(child, graceMs = 750) {
  return new Promise((resolve, reject) => {
    let timer;
    const cleanup = () => {
      clearTimeout(timer);
      child.removeListener("spawn", onSpawn);
      child.removeListener("error", onError);
      child.removeListener("exit", onExit);
    };
    const onError = () => { cleanup(); reject(new Error("browser_spawn_failed")); };
    const onExit = () => { cleanup(); reject(new Error("browser_exited_during_startup")); };
    const onSpawn = () => {
      timer = setTimeout(() => {
        if (!child.pid || child.exitCode != null || child.signalCode != null) { onExit(); return; }
        cleanup();
        resolve();
      }, graceMs);
    };
    child.once("spawn", onSpawn);
    child.once("error", onError);
    child.once("exit", onExit);
    if (child.exitCode != null || child.signalCode != null) onExit();
  });
}

async function run() {
  if (!acquireRunnerLock()) return; // A delayed duplicate command cannot open the same profile twice.
  try {
    const executable = chromeExecutable();
    if (!executable) throw new Error("browser_not_found");
    backendRelay = createBackendRelay();
    await backendRelay.listen();
    frontRelay = createFrontRelay();
    await frontRelay.listen();
    relayPort = frontRelay.port;
    const initial = await privacyGuardPreflight(executable);
    await verifyLocalRelay(relayPort);
    activeBackendPort = backendRelay.port;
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
    // Preserve existing browser session/tab files; do not clear profile data on launch.
    const privacyGuardExtensionPath = createGoogleSorryPrivacyGuard();
    const chromeExtensionPaths = [...globalExtensionPaths, privacyGuardExtensionPath].filter(Boolean);
    const labelPageUrl = createInstanceLabelPage();
    // Extension preparation may take time. Recheck the approved exit just
    // before opening the real profile; do not use a stale preparation IP.
    await authorizeVerifiedExit(await checkIpThroughPort(backendRelay.port),initial.observedIp);
    browser = spawn(executable, [
      // Um pipe local entre Node e Chrome: nenhuma porta TCP de depuracao e aberta.
      ...(mobileRemoteRequested ? ["--remote-debugging-pipe"] : []),
      "--user-data-dir=" + profileDirectory, "--proxy-server=http://127.0.0.1:" + relayPort, "--proxy-bypass-list=<-loopback>",
      "--disable-quic", "--dns-prefetch-disable", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
      ...(chromeExtensionPaths.length ? ["--load-extension=" + chromeExtensionPaths.join(",")] : []), "--no-first-run", "--no-default-browser-check", labelPageUrl, ...startupSites,
    ], { detached: false, stdio: mobileRemoteRequested ? ["ignore", "ignore", "ignore", "pipe", "pipe"] : "ignore", windowsHide: false });

    // Early startup failures are handled by the launch catch, not reported as
    // a successful open followed by a normal close.
    let startupConfirmed = false;
    browser.once("error", (error) => { if (startupConfirmed) void finalizeBrowserExit("spawn_error", null, error?.code || null); });
    browser.once("exit", (code, signal) => { if (startupConfirmed) void finalizeBrowserExit("browser_exit", code, signal); });
    await waitForBrowserStartup(browser);
    startupConfirmed = true;
    // The same local launch runs for the ADM and for orders.
    // Never wait for the decorative companion before opening the real browser.
    void syncRefreshPolicy();
    void startNativePhoneVisual(browser.pid).catch(() => undefined);
    // The independent Chrome path and historical ownership were verified
    // before opening; the existing watchdog continues checking the route.
    ipTimer = setInterval(() => { void reportObservedIp(); }, IP_CHECK_INTERVAL_MS);
    ipTimer.unref?.();
    killSwitchTimer = setInterval(() => { void enforceKillSwitch(); }, KILL_SWITCH_CHECK_INTERVAL_MS);
    killSwitchTimer.unref?.();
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
        browserProxyVerified: true, browserProxyVerification: "verified",
        browserProxyVerifiedAt: new Date().toISOString(), browserProxyFailureAt: null,
        privacyGuard: "protected", googleSorryPrivacyGuard: "enabled",
        killSwitch: "armed", killSwitchReason: null,
        networkState: "online",
        networkFailureCategory: null,
        networkFailureStage: null,
        networkRecoveryFailureCategory: null,
        networkSuspendedAt: null,
        lastNetworkFailureCategory: null,
        lastNetworkFailureStage: null,
        lastNetworkFailureAt: null,
        lastFailedVerifiers: [],
        lastFailedVerifierCategories: [],
        ipVerifierUnavailableAt: null,
        ipVerifierRetryAt: null,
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
    if (browser && browser.pid && browser.exitCode == null && browser.signalCode == null && !browserExitHandled) {
      await suspendProxyTraffic("browser_session_setup_failed");
      return;
    }
    try { writeSession({ privacyGuard: "blocked", killSwitch: "triggered", killSwitchReason: classifyNetworkError({ message: reason }), privacyGuardFailureAt: new Date().toISOString() }); } catch { }
    const category = ["browser_not_found", "browser_spawn_failed", "browser_exited_during_startup"].includes(reason) ? reason
      : ["ip_exclusivity_conflict","ip_exclusivity_unavailable","ip_origin_conflict","invalid_exit_ip"].includes(reason) ? reason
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
