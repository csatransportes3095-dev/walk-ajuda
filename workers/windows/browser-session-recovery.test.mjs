import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("./browser-session.mjs", import.meta.url), "utf8");
const networkFailureSupport = source.slice(source.indexOf("function registerNetworkFailure"), source.indexOf("async function verifyLocalRelay"));
const networkFailureFixture = {
  TRANSIENT_FAILURE_THRESHOLD: 2,
  RECOVERY_BACKOFF_BASE_MS: 5_000,
  RECOVERY_BACKOFF_MAX_MS: 60_000,
  consecutiveNetworkFailures: 0,
  lastNetworkFailureCategory: null,
  recoveryAttemptCount: 0,
  nextVerifierRetryAt: 0,
};
const recovery = networkFailureSupport + "\n" + source.slice(source.indexOf("async function resumeProxyTraffic()"), source.indexOf("async function reportObservedIp()"));
function harness({ ip = "8.8.8.8", frontIp = ip, browserIp = ip, latched = false, probeError = false, routeError = false, rotationMinutes = null, proxyMode = "fixed" } = {}) {
  const records = [];
  const state = {
    ...networkFailureFixture,
    Error,
    browser: { pid: 12345, exitCode: null },
    proxy: { host: "configured-proxy.example", protocol: "socks5", port: 1080, username: "test", password: "test", rotationMinutes, proxyMode },
    instanceId: 1,
    networkSuspended: true, browserExitHandled: false, browserProbeInProgress: false, killSwitchCheckInProgress: false, sessionIpChanged: latched,
    sessionLockedIp: "8.8.8.8", backendRelay: null, frontRelay: { port: 9000 },
    relayPort: 9000, activeBackendPort: undefined, probes: 0, records,
    suspendingProxyTraffic: null,
    getProxyMode: (route = { proxyMode }) => route?.proxyMode === "rotating" ? "rotating" : "fixed",
    isPublicExitIp: (value) => ["8.8.8.8", "1.1.1.1", "9.9.9.9"].includes(value),
    createBackendRelay: (...args) => {
      assert.equal(args.length, 0, "recovery must use only the existing configured upstream");
      return { port: 9001, listen: async () => {} };
    },
    checkIpThroughPort: async () => { if (routeError) throw new Error("proxy_path_unverified"); return ip; },
    normalizeIp: (value) => value.trim().toLowerCase(),
    classifyNetworkError: (error) => error?.message || "proxy_path_unverified",
    chromeExecutable: () => "chrome.exe",
    verifyChromeProxyPath: async (_executable, port, expectedIp) => {
      state.probes++;
      assert.equal(port, 9001);
      assert.equal(state.networkSuspended, true);
      assert.equal(state.activeBackendPort, undefined);
      assert.equal(expectedIp, undefined);
      state.expectedIp = expectedIp;
      if (probeError) throw new Error("exit_ip_mismatch");
      return browserIp;
    },
    createFrontRelay: () => ({ listen: async () => {} }),
    checkIp: async () => frontIp,
    writeSession: (value) => records.push(value),
    reportRuntimeTelemetry: () => {},
    syncPanelOpening: async () => {},
    post: async () => {},
    panelFailure: () => {},
    suspendProxyTraffic: async (reason) => { state.networkSuspended = true; state.activeBackendPort = undefined; records.push({ reason }); },
  };
  vm.createContext(state);
  vm.runInContext(recovery + "\nthis.resume = resumeProxyTraffic;", state);
  return state;
}
test("same session IP resumes only after Chrome verification", async () => {
  const state = harness();
  await state.resume();
  assert.equal(state.probes, 1);
  assert.equal(state.networkSuspended, false);
  assert.equal(state.activeBackendPort, 9001);
});
test("fixed-mode recovery accepts a changed public IP after route and Chrome checks", async () => {
  const state = harness({ ip: "1.1.1.1" });
  await state.resume();
  assert.equal(state.sessionIpChanged, false);
  assert.equal(state.networkSuspended, false);
  assert.equal(state.activeBackendPort, 9001);
  assert.equal(state.sessionLockedIp, "1.1.1.1");
  assert.equal(state.probes, 1);
  assert.ok(state.records.some((row) => row.networkState === "online" && row.previousSessionLockedIp === "8.8.8.8"));
});
test("latched session recovery accepts the originally locked IP", async () => {
  const state = harness({ latched: true });
  await state.resume();
  assert.equal(state.networkSuspended, false);
  assert.equal(state.activeBackendPort, 9001);
  assert.equal(state.sessionIpChanged, false);
  assert.equal(state.probes, 1);
});
test("latched session accepts a different public exit IP after Chrome verification", async () => {
  const state = harness({ latched: true, ip: "1.1.1.1" });
  await state.resume();
  assert.equal(state.networkSuspended, false);
  assert.equal(state.sessionIpChanged, false);
  assert.equal(state.sessionLockedIp, "1.1.1.1");
  assert.equal(state.activeBackendPort, 9001);
  assert.equal(state.probes, 1);
});
test("recovery waits for an already running Chrome probe", async () => {
  const state = harness();
  state.browserProbeInProgress = true;
  await state.resume();
  assert.equal(state.networkSuspended, true);
  assert.equal(state.activeBackendPort, undefined);
  assert.equal(state.probes, 0);
});
test("unreachable proxy keeps traffic suspended", async () => {
  const state = harness({ routeError: true });
  await state.resume();
  assert.equal(state.networkSuspended, true);
  assert.equal(state.activeBackendPort, undefined);
  assert.equal(state.probes, 0);
});
test("Chrome verification failure keeps traffic suspended", async () => {
  const state = harness({ probeError: true });
  await state.resume();
  assert.equal(state.networkSuspended, true);
  assert.equal(state.activeBackendPort, undefined);
});
test("new session can accept its own newly locked IP", async () => {
  const state = harness({ ip: "1.1.1.1" });
  state.sessionLockedIp = "1.1.1.1";
  await state.resume();
  assert.equal(state.networkSuspended, false);
  assert.equal(state.activeBackendPort, 9001);
});

test("configured rotating route recovers through the same proxy without closing Chrome", async () => {
  const state = harness({ ip: "198.51.100.2", rotationMinutes: 120, proxyMode: "rotating" });
  const browser = state.browser;
  const proxy = state.proxy;
  await state.resume();
  assert.equal(state.browser, browser);
  assert.equal(browser.exitCode, null);
  assert.equal(state.proxy, proxy);
  assert.equal(state.probes, 1);
  assert.equal(state.sessionLockedIp, "198.51.100.2");
  assert.equal(state.networkSuspended, false);
  assert.equal(state.activeBackendPort, 9001);
  assert.ok(state.records.some(row => row.networkState === "online" &&
    row.previousSessionLockedIp === "8.8.8.8" && row.killSwitchReason === null));
});
test("fixed-mode recovery accepts different public IPs across independent proxy checks", async () => {
  const state = harness({ ip: "1.1.1.1", browserIp: "9.9.9.9", frontIp: "8.8.8.8" });
  await state.resume();
  assert.equal(state.networkSuspended, false);
  assert.equal(state.activeBackendPort, 9001);
  assert.equal(state.sessionLockedIp, "8.8.8.8");
  assert.equal(state.browser.exitCode, null);
});
test("fixed-mode recovery records the frontend IP after validating its proxy route", async () => {
  const state = harness({ ip: "1.1.1.1", browserIp: "9.9.9.9", frontIp: "8.8.8.8" });
  await state.resume();
  assert.equal(state.networkSuspended, false);
  assert.equal(state.activeBackendPort, 9001);
  assert.equal(state.sessionLockedIp, "8.8.8.8");
  assert.ok(state.records.some(row => row.networkState === "online"));
});
test("fixed and rotating policies both accept IP changes regardless of reconnect schedule", async () => {
  for (const [proxyMode, rotationMinutes] of [["fixed", null], ["fixed", 120], ["rotating", null], ["rotating", 120]]) {
    const state = harness({ ip: "1.1.1.1", rotationMinutes, proxyMode });
    await state.resume();
    assert.equal(state.networkSuspended, false);
    assert.equal(state.activeBackendPort, 9001);
    assert.equal(state.sessionLockedIp, "1.1.1.1");
    assert.equal(state.probes, 1);
  }
});
test("explicit rotating mode accepts a changed IP without a scheduled interval", async () => {
  const state = harness({ ip: "1.1.1.1", proxyMode: "rotating" });
  await state.resume();
  assert.equal(state.networkSuspended, false);
  assert.equal(state.sessionLockedIp, "1.1.1.1");
  assert.equal(state.activeBackendPort, 9001);
});
test("configured rotating route with unreachable proxy never resumes direct traffic", async () => {
  const state = harness({ ip: "198.51.100.2", rotationMinutes: 120, proxyMode: "rotating", routeError: true });
  await state.resume();
  assert.equal(state.networkSuspended, true);
  assert.equal(state.activeBackendPort, undefined);
  assert.equal(state.browser.exitCode, null);
});

const suspensionSource = source.slice(source.indexOf("let suspendingProxyTraffic = null;"), source.indexOf("async function resumeProxyTraffic()"));
function suspensionHarness({ frontDown = false, failBind = false } = {}) {
  const records = [];
  const calls = { closes: 0, binds: 0 };
  const state = {
    browserExitHandled: false, networkSuspended: false,
    activeBackendPort: 9001, frontRelay: { port: 9000 }, backendRelay: { port: 9001 },
    relayPort: 9000, suspendingProxyTraffic: null,
    classifyNetworkError: () => "proxy_path_unverified",
    verifyLocalRelay: async () => { if (frontDown) throw new Error("local_relay_down"); },
    closeRelay: async () => { calls.closes++; await Promise.resolve(); },
    createFrontRelay: () => ({ port: 9000, listen: async () => { calls.binds++; if (failBind) throw new Error("EADDRINUSE"); } }),
    writeSession: (row) => records.push(row),
    reportRuntimeTelemetry: () => {},
  };
  vm.createContext(state);
  vm.runInContext(suspensionSource + "\nthis.suspend = suspendProxyTraffic;", state);
  return { state, calls, records };
}
test("concurrent tunnel failures rebind the local front only once", async () => {
  const { state, calls, records } = suspensionHarness();
  await Promise.all([state.suspend("proxy_path_unverified"), state.suspend("proxy_path_unverified")]);
  assert.equal(calls.closes, 1);
  assert.equal(calls.binds, 0);
  assert.equal(state.frontRelay.port, 9000);
  assert.equal(state.networkSuspended, true);
  assert.equal(state.activeBackendPort, undefined);
  assert.equal(records.at(-1).privacyGuard, "blocked");
});
test("failed local front bind never reports an active relay", async () => {
  const { state, calls } = suspensionHarness({ frontDown: true, failBind: true });
  await state.suspend("local_relay_down");
  assert.equal(calls.binds, 1);
  assert.equal(state.frontRelay, undefined);
  assert.equal(state.networkSuspended, true);
  assert.equal(state.activeBackendPort, undefined);
});

test("rebinds the front only when its listener is actually down", async () => {
  const { state, calls } = suspensionHarness({ frontDown: true });
  await state.suspend("proxy_path_unverified");
  assert.equal(calls.closes, 2);
  assert.equal(calls.binds, 1);
  assert.equal(state.frontRelay.port, 9000);
});

const ipCheckSource = source.slice(source.indexOf("async function checkIpThroughPort(localPort)"), source.indexOf("async function checkIp()"));
assert.ok(ipCheckSource.includes("https://api.ipify.org?format=json"), "primary IP check must remain");
function ipCheckHarness({ primaryFails = false, secondaryFails = false, primaryIp = "8.8.8.8", secondaryIp = "8.8.8.8" } = {}) {
  const calls = [];
  const state = {
    calls,
    verifyLocalRelay: async () => {},
    isPublicExitIp: (value) => ["8.8.8.8", "1.1.1.1", "9.9.9.9"].includes(value),
    explicitNetworkErrorCategory: error => error?.category || null,
    execFileAsync: async (_exe, args) => {
      calls.push(args);
      const target = args.at(-1);
      assert.ok(args.includes("--proxy"), "probe must always use the proxy");
      assert.equal(args[args.indexOf("--noproxy") + 1], "", "NO_PROXY must not bypass the configured proxy");
      assert.ok(args.includes("http://127.0.0.1:9001"), "probe must use the dedicated relay");
      if (target.includes("ipify.org")) {
        if (primaryFails) throw new Error("primary_ip_provider_down");
        return { stdout: JSON.stringify({ ip: primaryIp }) };
      }
      if (secondaryFails) throw new Error("secondary_ip_provider_down");
      return { stdout: JSON.stringify({ ip: secondaryIp }) };
    },
    classifyNetworkError: () => "verifier_unavailable",
  };
  vm.createContext(state);
  vm.runInContext(ipCheckSource + "\nthis.checkIp = checkIpThroughPort;", state);
  return state;
}
test("healthy primary IP check never calls fallback", async () => {
  const s = ipCheckHarness();
  assert.equal(await s.checkIp(9001), "8.8.8.8");
  assert.equal(s.calls.length, 1);
});
test("IP check recovers with same proxy when the primary provider fails", async () => {
  const s = ipCheckHarness({ primaryFails: true });
  assert.equal(await s.checkIp(9001), "8.8.8.8");
  assert.equal(s.calls.length, 2);
  assert.ok(s.calls[1].at(-1).includes("ipapi.co"));
});
test("all IP verifiers down leave the session protected", async () => {
  const s = ipCheckHarness({ primaryFails: true, secondaryFails: true });
  await assert.rejects(s.checkIp(9001), /verifier_unavailable/);
  assert.equal(s.calls.length, 4);
});
test("changed IP from fallback is not silently replaced by the original IP", async () => {
  const s = ipCheckHarness({ primaryFails: true, secondaryIp: "1.1.1.1" });
  assert.equal(await s.checkIp(9001), "1.1.1.1");
  assert.equal(s.calls.length, 2);
});

test("an invalid IP response falls back to the next verifier instead of locking it", async () => {
  const s = ipCheckHarness({ primaryIp: "127.0.0.1" });
  assert.equal(await s.checkIp(9001), "8.8.8.8");
  assert.equal(s.calls.length, 2);
});

const watchdogSource = networkFailureSupport + "\n" + source.slice(source.indexOf("async function reportObservedIp()"), source.indexOf("function escapeHtml("));
function watchdogHarness() {
  const records = [];
  const events = [];
  const state = {
    ...networkFailureFixture,
    // Match the Error realm used by the simulated asynchronous network failure.
    Error,
    browser: { exitCode: null }, relayPort: 9000, browserExitHandled: false,
    frontRelay: { port: 9000 }, backendRelay: { port: 9001 }, activeBackendPort: 9001,
    rotationInProgress: false, ipCheckInProgress: false, killSwitchCheckInProgress: false,
    browserProbeInProgress: false, networkSuspended: false, sessionIpChanged: false, sessionLockedIp: "198.51.100.1",
    lastReportedIp: "198.51.100.1", instanceId: 1,
    getProxyMode: () => "fixed",
    normalizeIp: value => String(value).trim().toLowerCase(),
    verifyLocalRelay: async () => {},
    checkIp: async () => "198.51.100.1",
    writeSession: row => records.push(row),
    suspendProxyTraffic: async reason => { state.networkSuspended = true; events.push(reason); },
    resumeProxyTraffic: async () => {},
    post: async () => {}, panelFailure: () => {}, reportRuntimeTelemetry: () => {},
  };
  vm.createContext(state);
  vm.runInContext(watchdogSource + "\nthis.report = reportObservedIp; this.enforce = enforceKillSwitch;", state);
  return { state, records, events };
}
test("telemetry never starts a competing probe while the safety watchdog is checking", async () => {
  const { state, events } = watchdogHarness();
  let calls = 0;
  let finish;
  state.checkIp = () => { calls++; return new Promise(resolve => { finish = resolve; }); };
  const activeCheck = state.enforce();
  assert.equal(state.killSwitchCheckInProgress, true);
  await new Promise(resolve => setImmediate(resolve));
  await state.report();
  assert.equal(calls, 1);
  finish("198.51.100.1");
  await activeCheck;
  assert.equal(state.killSwitchCheckInProgress, false);
  assert.deepEqual(events, []);
});
test("safety watchdog also waits for an active telemetry probe", async () => {
  const { state, events } = watchdogHarness();
  let calls = 0;
  let finish;
  state.checkIp = () => { calls++; return new Promise(resolve => { finish = resolve; }); };
  const activeCheck = state.report();
  assert.equal(state.ipCheckInProgress, true);
  await state.enforce();
  assert.equal(calls, 1);
  finish("198.51.100.1");
  await activeCheck;
  assert.equal(state.ipCheckInProgress, false);
  assert.deepEqual(events, []);
});
test("IP telemetry records a changed provider IP without suspending fixed mode", async () => {
  const { state, events, records } = watchdogHarness();
  state.checkIp = async () => "1.1.1.1";
  await state.report();
  assert.equal(state.networkSuspended, false);
  assert.equal(state.sessionLockedIp, "1.1.1.1");
  assert.equal(state.sessionIpChanged, false);
  assert.deepEqual(events, []);
  assert.ok(records.some(row => row.proxyIpChangedAt));
});
test("watchdog records a changed public IP without suspending fixed mode", async () => {
  const { state, events, records } = watchdogHarness();
  state.checkIp = async () => "1.1.1.1";
  await state.enforce();
  assert.equal(state.networkSuspended, false);
  assert.equal(state.sessionLockedIp, "1.1.1.1");
  assert.deepEqual(events, []);
  assert.ok(records.some(row => row.proxyIpChangedAt));
});
test("watchdog suspends traffic after consecutive route verification failures", async () => {
  const { state, events } = watchdogHarness();
  state.checkIp = async () => { throw new Error("proxy_tcp_timeout"); };
  await state.enforce();
  assert.equal(state.networkSuspended, false);
  assert.deepEqual(events, []);
  await state.enforce();
  assert.equal(state.networkSuspended, true);
  assert.deepEqual(events, ["proxy_tcp_timeout"]);
});

test("ERR_TUNNEL_CONNECTION_FAILED is classified as an upstream proxy failure", () => {
  const classifySource = source.slice(source.indexOf("function explicitNetworkErrorCategory"), source.indexOf("async function verifyLocalRelay"));
  const state = {
    H2ADS_ERROR_CATEGORIES: new Set(["proxy_connect_denied", "proxy_path_unverified"]),
  };
  vm.createContext(state);
  vm.runInContext(classifySource + "\nthis.classify = classifyNetworkError;", state);
  assert.equal(state.classify(new Error("net::ERR_TUNNEL_CONNECTION_FAILED")), "proxy_connect_denied");
});

test("browser tunnel health failure requests failover without closing Chrome", async () => {
  const healthSource = networkFailureSupport + "\n" + source.slice(source.indexOf("async function probeBrowserProxyHealth"), source.indexOf("// Optional display-only timer policy"));
  const records = [];
  const events = [];
  const state = {
    ...networkFailureFixture,
    Error,
    browser: { pid: 12345, exitCode: null },
    relayPort: 9000,
    browserExitHandled: false,
    rotationInProgress: false,
    networkSuspended: false,
    browserProbeInProgress: false,
    killSwitchCheckInProgress: false,
    ipCheckInProgress: false,
    chromeExecutable: () => "chrome.exe",
    verifyChromeProxyPath: async () => { throw new Error("net::ERR_TUNNEL_CONNECTION_FAILED"); },
    classifyNetworkError: (error) => String(error.message).includes("TUNNEL") ? "proxy_connect_denied" : "verifier_unavailable",
    writeSession: (row) => records.push(row),
    suspendProxyTraffic: async (reason) => { state.networkSuspended = true; events.push(reason.category); },
    requestAutomaticFailover: async (category) => events.push(`failover:${category}`),
    reportRuntimeTelemetry: () => {},
  };
  vm.createContext(state);
  vm.runInContext(healthSource + "\nthis.probe = probeBrowserProxyHealth;", state);
  await state.probe();
  assert.equal(state.browser.exitCode, null);
  assert.equal(state.networkSuspended, false);
  assert.deepEqual(events, []);
  await state.probe();
  assert.equal(state.browser.exitCode, null);
  assert.equal(state.networkSuspended, true);
  assert.deepEqual(events, ["proxy_connect_denied", "failover:proxy_connect_denied"]);
  assert.equal(records.at(-1).browserHealthFailureCategory, "proxy_connect_denied");
});
