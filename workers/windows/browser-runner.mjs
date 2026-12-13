import { execFile } from "node:child_process";
import { lookup } from "node:dns/promises";
import { createConnection, isIP } from "node:net";
import { promisify } from "node:util";
import { Server } from "proxy-chain";

const execFileAsync = promisify(execFile);
const DNS_TIMEOUT_MS = 8_000;
const TCP_TIMEOUT_MS = 10_000;
const VERIFIER_RETRY_DELAYS_MS = [0, 1_000, 3_000];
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
  "local_relay_down",
  "proxy_google_challenge",
  "verifier_unavailable",
]);

function output(value) {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

function explicitErrorCategory(error) {
  const category = typeof error?.category === "string" ? error.category : "";
  if (H2ADS_ERROR_CATEGORIES.has(category)) return category;
  const message = typeof error?.message === "string" ? error.message.trim() : "";
  return H2ADS_ERROR_CATEGORIES.has(message) ? message : null;
}

function validateProxy(proxy) {
  if (!proxy || typeof proxy.host !== "string" || proxy.host.trim().length < 1 || !Number.isInteger(proxy.port) || proxy.port < 1 || proxy.port > 65_535 || typeof proxy.username !== "string" || typeof proxy.password !== "string") {
    throw Object.assign(new Error("proxy_config_invalid"), { category: "proxy_config_invalid", stage: "config" });
  }
  if (!["http", "https", "socks5"].includes(proxy.protocol)) {
    throw Object.assign(new Error("proxy_protocol_invalid"), { category: "proxy_config_invalid", stage: "config" });
  }
}

function upstreamUrl(proxy) {
  validateProxy(proxy);
  const protocol = proxy.protocol === "socks5" ? "socks5" : proxy.protocol === "https" ? "https" : "http";
  return `${protocol}://${encodeURIComponent(proxy.username)}:${encodeURIComponent(proxy.password)}@${proxy.host}:${proxy.port}`;
}

async function readInput() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

async function withTimeout(promise, timeoutMs, category, stage) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Object.assign(new Error(category), { category, stage })), timeoutMs);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function verifyProxyDns(host) {
  if (isIP(host)) return;
  try {
    await withTimeout(lookup(host), DNS_TIMEOUT_MS, "proxy_dns_timeout", "dns");
  } catch (error) {
    if (error?.category) throw error;
    const code = String(error?.code || "").toUpperCase();
    const category = code === "ENOTFOUND" ? "proxy_dns_failed" : code === "EAI_AGAIN" ? "proxy_dns_temporary_failure" : "proxy_dns_failed";
    throw Object.assign(new Error(category), { category, stage: "dns" });
  }
}

async function verifyProxyTcp(host, port) {
  await new Promise((resolve, reject) => {
    const socket = createConnection({ host, port });
    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (error) reject(error); else resolve();
    };
    socket.setTimeout(TCP_TIMEOUT_MS, () => finish(Object.assign(new Error("proxy_tcp_timeout"), { category: "proxy_tcp_timeout", stage: "tcp" })));
    socket.once("connect", () => finish());
    socket.once("error", (error) => {
      const code = String(error?.code || "").toUpperCase();
      const category = code === "ECONNREFUSED" ? "proxy_connection_refused"
        : code === "ETIMEDOUT" ? "proxy_tcp_timeout"
          : code === "ENETUNREACH" || code === "EHOSTUNREACH" ? "proxy_unreachable"
            : "proxy_tcp_failed";
      finish(Object.assign(new Error(category), { category, stage: "tcp" }));
    });
  });
}

function classifyRelayError(error) {
  const explicit = explicitErrorCategory(error);
  if (explicit) return { category: explicit, stage: error?.stage || "verifier" };
  // The echoed curl command contains the local proxy address even when only
  // the external verifier failed. Classify the actual diagnostic, not argv.
  const diagnostic = String(error?.message || "").replace(/^Command failed:[^\r\n]*(?:\r?\n|$)/i, "");
  const message = `${diagnostic}\n${error?.stderr || ""}`.toLowerCase();
  if (message.includes("google.com/sorry") || message.includes("unusual traffic") || message.includes("google challenge")) return { category: "proxy_google_challenge", stage: "verifier" };
  if (message.includes("407") || message.includes("proxy authentication") || message.includes("authentication required")) return { category: "proxy_auth_407", stage: "auth" };
  if (message.includes("tunnel connection failed") || message.includes("connect tunnel failed") || message.includes("proxy connect aborted")) return { category: "proxy_connect_denied", stage: "connect" };
  if (message.includes("proxy tls") || message.includes("tls handshake with proxy") || message.includes("proxy_tls_failed")) return { category: "proxy_tls_failed", stage: "tls" };
  if (message.includes("could not resolve proxy")) return { category: "proxy_dns_failed", stage: "dns" };
  if (message.includes("127.0.0.1") || message.includes("local relay") || message.includes("backend_relay") || message.includes("econnrefused")) return { category: "local_relay_down", stage: "relay" };
  return { category: "verifier_unavailable", stage: "verifier" };
}

async function verifyLocalRelay(localPort) {
  await new Promise((resolve, reject) => {
    const socket = createConnection({ host: "127.0.0.1", port: localPort });
    let settled = false;
    const timer = setTimeout(() => finish(Object.assign(new Error("local_relay_down"), { category: "local_relay_down", stage: "relay" })), 2_000);
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      if (error) reject(error); else resolve();
    };
    socket.once("connect", () => finish());
    socket.once("error", () => finish(Object.assign(new Error("local_relay_down"), { category: "local_relay_down", stage: "relay" })));
  });
}

async function checkIp(localPort) {
  await verifyLocalRelay(localPort);
  const endpoints = [
    { url: "https://api.ipify.org?format=json", parse: (body) => JSON.parse(body).ip, name: "ipify" },
    { url: "https://ifconfig.me/ip", parse: (body) => body.trim(), name: "ifconfig_me" },
    { url: "https://api64.ipify.org?format=json", parse: (body) => JSON.parse(body).ip, name: "ipify64" },
    { url: "https://ipapi.co/json/", parse: (body) => JSON.parse(body).ip, name: "ipapi" },
    { url: "https://www.cloudflare.com/cdn-cgi/trace", parse: (body) => body.match(/(?:^|\n)ip=([^\r\n]+)/)?.[1], name: "cloudflare_trace" },
  ];
  let failures = [];
  for (const retryDelay of VERIFIER_RETRY_DELAYS_MS) {
    if (retryDelay) await new Promise((resolve) => setTimeout(resolve, retryDelay));
    await verifyLocalRelay(localPort);
    try {
      return await Promise.any(endpoints.map(async (endpoint) => {
        try {
          const { stdout } = await execFileAsync("curl.exe", [
            "--silent",
            "--show-error",
            "--fail",
            "--connect-timeout",
            "5",
            "--max-time",
            "10",
            "--proxy",
            `http://127.0.0.1:${localPort}`,
            endpoint.url,
          ], { windowsHide: true, timeout: 12_000, maxBuffer: 8_192 });
          const ip = String(endpoint.parse(stdout) || "").trim();
          if (ip.length < 3 || ip.length > 64) throw new Error("invalid_verifier_response");
          return { ip, endpoint: endpoint.name };
        } catch (error) {
          const classified = classifyRelayError(error);
          throw Object.assign(new Error(classified.category), { ...classified, cause: error });
        }
      }));
    } catch (aggregate) {
      failures = Array.isArray(aggregate?.errors) ? aggregate.errors : [aggregate];
    }
  }
  const proxyFailure = failures.find((error) => {
    const category = explicitErrorCategory(error);
    return category && category !== "verifier_unavailable";
  });
  if (proxyFailure) throw proxyFailure;
  throw Object.assign(new Error("verifier_unavailable"), {
    category: "verifier_unavailable",
    stage: "verifier",
    cause: failures[0],
  });
}

async function run() {
  let server;
  try {
    const input = await readInput();
    if (input?.command !== "prepare_browser") throw Object.assign(new Error("command_not_allowed"), { category: "command_not_allowed", stage: "command" });
    validateProxy(input.proxy);
    await verifyProxyDns(input.proxy.host);
    await verifyProxyTcp(input.proxy.host, input.proxy.port);

    server = new Server({
      host: "127.0.0.1",
      port: 0,
      verbose: false,
      prepareRequestFunction: () => ({ upstreamProxyUrl: upstreamUrl(input.proxy) }),
    });
    await server.listen();
    const observed = await checkIp(server.port);
    output({ state: "proxy_verified", observedIp: observed.ip, diagnostics: { dns: "ok", tcp: "ok", https: "ok", ipEndpoint: observed.endpoint } });
  } catch (error) {
    output({
      state: "blocked",
      errorCategory: error?.category || (error instanceof SyntaxError ? "proxy_input_invalid_json" : "proxy_unavailable"),
      stage: error?.stage || "unknown",
    });
  } finally {
    if (server) await server.close(true).catch(() => undefined);
  }
}

run();
