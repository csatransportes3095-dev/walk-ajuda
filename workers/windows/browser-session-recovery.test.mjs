import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("./browser-session.mjs", import.meta.url), "utf8");
const recovery = source.slice(source.indexOf("async function resumeProxyTraffic()"), source.indexOf("async function reportObservedIp()"));
function harness({ ip = "198.51.100.1", latched = false, probeError = false, routeError = false, rotationMinutes = null, frontIp = ip, browserIp = ip } = {}) {
  const records = [];
  const state = {
    Error,
    browser: { pid: 12345, exitCode: null },
    proxy: { host: "configured-proxy.example", protocol: "socks5", port: 1080, username: "test", password: "test", rotationMinutes },
    instanceId: 1,
    networkSuspended: true, browserExitHandled: false, browserProbeInProgress: false, sessionIpChanged: latched,
    sessionLockedIp: "198.51.100.1", backendRelay: null, frontRelay: { port: 9000 },
    relayPort: 9000, activeBackendPort: undefined, probes: 0, records,
    suspendingProxyTraffic: null, browserProbeInProgress: false,
    createBackendRelay: (...args) => {
      assert.equal(args.length, 0, "recovery must use only the existing configured upstream");
      return { port: 9001, listen: async () => {} };
    },
    checkIpThroughPort: async () => { if (routeError) throw new Error("proxy_path_unverified"); return ip; },
    normalizeIp: (value) => value.trim().toLowerCase(),
    chromeExecutable: () => "chrome.exe",
    verifyChromeProxyPath: async (_exe, port, expected) => {
      state.probes++;
      assert.equal(port, 9001);
      assert.equal(expected, ip);
      assert.equal(state.networkSuspended, true);
      assert.equal(state.activeBackendPort, undefined);
      if (probeError) throw new Error("exit_ip_mismatch");
      return browserIp;
    },
    createFrontRelay: () => ({ listen: async () => {} }),
    checkIp: async () => frontIp,
    writeSession: (value) => records.push(value),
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
test("changed IP after outage stays blocked before any Chrome probe", async () => {
  const state = harness({ ip: "198.51.100.2" });
  await state.resume();
  assert.equal(state.sessionIpChanged, true);
  assert.equal(state.networkSuspended, true);
  assert.equal(state.activeBackendPort, undefined);
  assert.equal(state.probes, 0);
  assert.ok(state.records.some((row) => row.killSwitchReason === "session_ip_changed"));
  await state.resume();
  assert.equal(state.probes, 0);
  assert.equal(state.activeBackendPort, undefined);
});
test("latched session resumes only when the originally locked IP returns", async () => {
  const state = harness({ latched: true });
  await state.resume();
  assert.equal(state.networkSuspended, false);
  assert.equal(state.activeBackendPort, 9001);
  assert.equal(state.sessionIpChanged, false);
  assert.equal(state.probes, 1);
});
test("latched session refuses a different exit IP before Chrome verification", async () => {
  const state = harness({ latched: true, ip: "198.51.100.2" });
  await state.resume();
  assert.equal(state.networkSuspended, true);
  assert.equal(state.sessionIpChanged, true);
  assert.equal(state.activeBackendPort, undefined);
  assert.equal(state.probes, 0);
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
  const state = harness({ ip: "198.51.100.2" });
  state.sessionLockedIp = "198.51.100.2";
  await state.resume();
  assert.equal(state.networkSuspended, false);
  assert.equal(state.activeBackendPort, 9001);
});

test("configured rotating route recovers through the same proxy without closing Chrome", async () => {
  const state = harness({ ip: "198.51.100.2", rotationMinutes: 120 });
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
    row.previousSessionLockedIp === "198.51.100.1" && row.killSwitchReason === null));
});
test("a configured rotating route remains blocked when independent browser verification disagrees", async () => {
  const state = harness({ ip: "198.51.100.2", browserIp: "198.51.100.3", rotationMinutes: 120 });
  await state.resume();
  assert.equal(state.networkSuspended, true);
  assert.equal(state.activeBackendPort, undefined);
  assert.equal(state.sessionLockedIp, "198.51.100.1");
  assert.equal(state.browser.exitCode, null);
});
test("a further IP change at frontend verification never commits the candidate lock", async () => {
  const state = harness({ ip: "198.51.100.2", frontIp: "198.51.100.3", rotationMinutes: 120 });
  await state.resume();
  assert.equal(state.networkSuspended, true);
  assert.equal(state.activeBackendPort, undefined);
  assert.equal(state.sessionLockedIp, "198.51.100.1");
  assert.ok(!state.records.some(row => row.networkState === "online"));
});
test("invalid or absent rotation settings cannot relax the fixed route policy", async () => {
  for (const rotationMinutes of [null, 0, -1, 1.5, 1441, "invalid"]) {
    const state = harness({ ip: "198.51.100.2", rotationMinutes });
    await state.resume();
    assert.equal(state.networkSuspended, true);
    assert.equal(state.activeBackendPort, undefined);
    assert.equal(state.probes, 0);
  }
});
test("configured rotating route with unreachable proxy never resumes direct traffic", async () => {
  const state = harness({ ip: "198.51.100.2", rotationMinutes: 120, routeError: true });
  await state.resume();
  assert.equal(state.networkSuspended, true);
  assert.equal(state.activeBackendPort, undefined);
  assert.equal(state.browser.exitCode, null);
});

const suspensionSource = source.slice(source.indexOf("let suspendingProxyTraffic = null;"), source.indexOf("async function resumeProxyTraffic()"));
function suspensionHarness({ failBind = false } = {}) {
  const records = [];
  const calls = { closes: 0, binds: 0 };
  const state = {
    browserExitHandled: false, networkSuspended: false,
    activeBackendPort: 9001, frontRelay: { port: 9000 }, backendRelay: { port: 9001 },
    relayPort: 9000, suspendingProxyTraffic: null,
    classifyNetworkError: () => "proxy_path_unverified",
    closeRelay: async () => { calls.closes++; await Promise.resolve(); },
    createFrontRelay: () => ({ port: 9000, listen: async () => { calls.binds++; if (failBind) throw new Error("EADDRINUSE"); } }),
    writeSession: (row) => records.push(row),
  };
  vm.createContext(state);
  vm.runInContext(suspensionSource + "\nthis.suspend = suspendProxyTraffic;", state);
  return { state, calls, records };
}
test("concurrent tunnel failures rebind the local front only once", async () => {
  const { state, calls, records } = suspensionHarness();
  await Promise.all([state.suspend("proxy_path_unverified"), state.suspend("proxy_path_unverified")]);
  assert.equal(calls.closes, 2);
  assert.equal(calls.binds, 1);
  assert.equal(state.frontRelay.port, 9000);
  assert.equal(state.networkSuspended, true);
  assert.equal(state.activeBackendPort, undefined);
  assert.equal(records.at(-1).privacyGuard, "blocked");
});
test("failed local front bind never reports an active relay", async () => {
  const { state, calls } = suspensionHarness({ failBind: true });
  await state.suspend("local_relay_down");
  assert.equal(calls.binds, 1);
  assert.equal(state.frontRelay, undefined);
  assert.equal(state.networkSuspended, true);
  assert.equal(state.activeBackendPort, undefined);
});


const ipCheckSource = source.slice(source.indexOf("async function checkIpThroughPort(localPort)"), source.indexOf("async function checkIp()"));
assert.ok(ipCheckSource.includes("https://api.ipify.org?format=json"), "primary IP check must remain");
function ipCheckHarness({ primaryFails = false, secondaryFails = false, primaryIp = "198.51.100.1", secondaryIp = "198.51.100.1" } = {}) {
  const calls = [];
  const state = {
    calls,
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
    classifyNetworkError: () => "proxy_path_unverified",
  };
  vm.createContext(state);
  vm.runInContext(ipCheckSource + "\nthis.checkIp = checkIpThroughPort;", state);
  return state;
}
test("healthy primary IP check never calls fallback", async () => {
  const s = ipCheckHarness();
  assert.equal(await s.checkIp(9001), "198.51.100.1");
  assert.equal(s.calls.length, 1);
});
test("IP check recovers with same proxy when the primary provider fails", async () => {
  const s = ipCheckHarness({ primaryFails: true });
  assert.equal(await s.checkIp(9001), "198.51.100.1");
  assert.equal(s.calls.length, 2);
  assert.ok(s.calls[1].at(-1).includes("ipapi.co"));
});
test("both IP check providers down leaves the session protected", async () => {
  const s = ipCheckHarness({ primaryFails: true, secondaryFails: true });
  await assert.rejects(s.checkIp(9001), /proxy_path_unverified/);
  assert.equal(s.calls.length, 2);
});
test("changed IP from fallback is not silently replaced by the original IP", async () => {
  const s = ipCheckHarness({ primaryFails: true, secondaryIp: "198.51.100.2" });
  assert.equal(await s.checkIp(9001), "198.51.100.2");
  assert.equal(s.calls.length, 2);
  // Fixed routes still reject a changed IP; configured rotating routes require verification.
  assert.ok(recovery.includes("normalizeIp(observedIp) !== normalizeIp(sessionLockedIp)"));
});

const watchdogSource = source.slice(source.indexOf("async function reportObservedIp()"), source.indexOf("function escapeHtml("));
function watchdogHarness() {
  const records = [];
  const events = [];
  const state = {
    // Match the Error realm used by the simulated asynchronous network failure.
    Error,
    browser: { exitCode: null }, relayPort: 9000, browserExitHandled: false,
    rotationInProgress: false, ipCheckInProgress: false, killSwitchCheckInProgress: false,
    networkSuspended: false, sessionIpChanged: false, sessionLockedIp: "198.51.100.1",
    lastReportedIp: "198.51.100.1", instanceId: 1,
    normalizeIp: value => String(value).trim().toLowerCase(),
    checkIp: async () => "198.51.100.1",
    writeSession: row => records.push(row),
    suspendProxyTraffic: async reason => { state.networkSuspended = true; events.push(reason); },
    resumeProxyTraffic: async () => {},
    post: async () => {}, panelFailure: () => {},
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
test("watchdog still suspends a genuinely changed session IP", async () => {
  const { state, events } = watchdogHarness();
  state.checkIp = async () => "198.51.100.2";
  await state.enforce();
  assert.equal(state.networkSuspended, true);
  assert.equal(state.sessionLockedIp, "198.51.100.1");
  assert.deepEqual(events, ["proxy_ip_changed_revalidating"]);
});
test("watchdog still suspends traffic when the route cannot be verified", async () => {
  const { state, events } = watchdogHarness();
  state.checkIp = async () => { throw new Error("proxy_tcp_timeout"); };
  await state.enforce();
  assert.equal(state.networkSuspended, true);
  assert.deepEqual(events, ["proxy_tcp_timeout"]);
});
