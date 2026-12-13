import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("./browser-session.mjs", import.meta.url), "utf8");
const section = (start, end) => {
  const a = source.indexOf(start);
  const b = source.indexOf(end, a);
  assert.ok(a >= 0 && b > a);
  return source.slice(a, b);
};
const classifierCode = section("function explicitNetworkErrorCategory", "function registerNetworkFailure");
function classifyHarness(extra = {}) {
  const state = {
    H2ADS_ERROR_CATEGORIES: new Set(["local_relay_down", "verifier_unavailable", "proxy_connect_denied", "proxy_auth_407", "invalid_exit_ip"]),
    ...extra,
  };
  vm.createContext(state);
  vm.runInContext(classifierCode + "\nthis.classify = classifyNetworkError;", state);
  return state;
}
function curlError(stderr, includeStderr = true) {
  const error = new Error(`Command failed: curl.exe --fail --proxy http://127.0.0.1:9001 https://api.ipify.org?format=json\n${stderr}`);
  if (includeStderr) error.stderr = stderr;
  return error;
}
for (const stderr of [
  "curl: (22) The requested URL returned error: 429",
  "curl: (28) Operation timed out after 20001 milliseconds",
  "curl: (60) SSL certificate problem: certificate has expired",
  "curl: (22) The requested URL returned error: 503 Service Unavailable",
]) {
  test(`argv loopback is not proof of local relay failure: ${stderr}`, () => {
    for (const includeStderr of [true, false]) {
      assert.equal(classifyHarness().classify(curlError(stderr, includeStderr), "verifier_unavailable"), "verifier_unavailable");
    }
  });
}
test("real failure to connect to loopback remains immediate fail-closed", () => {
  assert.equal(classifyHarness().classify(curlError("curl: (7) Failed to connect to 127.0.0.1 port 9001: Connection refused")), "local_relay_down");
  assert.equal(classifyHarness().classify(Object.assign(new Error("local_relay_down"), { category: "local_relay_down" })), "local_relay_down");
});
test("actual CONNECT failure and proxy authentication are not ignored", () => {
  assert.equal(classifyHarness().classify(curlError("curl: (56) CONNECT tunnel failed, response 502")), "proxy_connect_denied");
  assert.equal(classifyHarness().classify(curlError("curl: (56) CONNECT tunnel failed, response 407")), "proxy_auth_407");
});
test("rate-limited primary verifier uses fallback without tearing down healthy relay", async () => {
  const calls = [];
  const state = classifyHarness({
    verifyLocalRelay: async () => {},
    isPublicExitIp: ip => ip === "8.8.8.8",
    execFileAsync: async (_exe, args) => {
      calls.push(args);
      assert.ok(args.includes("--proxy"));
      assert.equal(args[args.indexOf("--noproxy") + 1], "");
      if (calls.length === 1) throw curlError("curl: (22) The requested URL returned error: 429");
      return { stdout: '{"ip":"8.8.8.8"}' };
    },
  });
  vm.runInContext(section("async function checkIpThroughPort(localPort)", "async function checkIp()") + "\nthis.check = checkIpThroughPort;", state);
  assert.equal(await state.check(9001), "8.8.8.8");
  assert.equal(calls.length, 2);
  assert.ok(calls[1].at(-1).includes("ipapi.co"));
});
function telemetryHarness() {
  const payloads = [];
  let unblock;
  const gate = new Promise(resolve => { unblock = resolve; });
  const state = {
    runtimeTelemetryInProgress: false, runtimeTelemetryPending: false,
    lastTelemetryErrorCategory: null, browserExitHandled: false,
    browser: { exitCode: null }, panelRuntimeConfirmed: true,
    networkSuspended: false, frontRelay: {}, activeBackendPort: 9001,
    instanceId: 1, lastReportedIp: "8.8.8.8", initialObservedIp: "8.8.8.8",
    sessionPath: "session", sessionRecoveryPath: "recovery",
    session: { browserProxyVerified: true },
    readJsonWithRecovery: () => state.session,
    panelFailure: () => {},
    post: async (_route, body) => {
      payloads.push(body);
      if (payloads.length === 1) await gate;
    },
  };
  vm.createContext(state);
  vm.runInContext(section("async function reportRuntimeTelemetry(", "// The panel reports *observations*") + "\nthis.report = reportRuntimeTelemetry;", state);
  return { state, payloads, unblock };
}
test("suspension during in-flight telemetry flushes the newest blocked state", async () => {
  const { state, payloads, unblock } = telemetryHarness();
  const sending = state.report(null);
  state.networkSuspended = true;
  state.activeBackendPort = undefined;
  await state.report("local_relay_down");
  unblock();
  await sending;
  assert.equal(payloads.length, 2);
  assert.equal(payloads[0].relayStatus, "online");
  assert.equal(payloads[1].relayStatus, "suspended");
  assert.equal(payloads[1].proxyStatus, "suspended");
  assert.equal(payloads[1].errorCategory, "local_relay_down");
  assert.equal(state.runtimeTelemetryInProgress, false);
});
test("panel ACK alone cannot declare proxy verified before Chrome proof", async () => {
  const { state, payloads, unblock } = telemetryHarness();
  state.session.browserProxyVerified = false;
  unblock();
  await state.report();
  assert.equal(payloads[0].proxyStatus, "unverified");
});
test("periodic panel sync preserves unresolved tunnel failure category", async () => {
  const categories = [];
  const state = {
    panelSyncInProgress: false, browserExitHandled: false,
    browser: { exitCode: null }, openingCommandConfirmed: true,
    panelRuntimeConfirmed: true, initialObservedIp: "8.8.8.8",
    writeSession: () => {}, post: async () => {}, panelFailure: () => {},
    reportRuntimeTelemetry: (category = "local_relay_down") => categories.push(category),
  };
  vm.createContext(state);
  vm.runInContext(section("async function syncPanelOpening(", "// Close CONNECT tunnels") + "\nthis.sync = syncPanelOpening;", state);
  await state.sync();
  assert.deepEqual(categories, ["local_relay_down"]);
});
test("unavailable Chrome verifier does not close an already verified upstream", async () => {
  const events = [];
  const state = {
    browserExitHandled: false, browser: { exitCode: null }, relayPort: 9001,
    verifyChromeProxyPath: async () => { throw Object.assign(new Error("verifier_unavailable"), { category: "verifier_unavailable" }); },
    classifyNetworkError: e => e.category || e.message,
    writeSession: row => events.push(row), reportRuntimeTelemetry: () => {},
    suspendProxyTraffic: () => events.push("suspended"),
  };
  vm.createContext(state);
  vm.runInContext(section("async function verifyChromeProxyAfterLaunch(", "// A local relay") + "\nthis.verify = verifyChromeProxyAfterLaunch;", state);
  await state.verify("chrome.exe");
  assert.ok(!events.includes("suspended"));
  assert.ok(events.some(row => row.browserProxyVerified === false));
});
test("real initial Chrome path failure still suspends traffic without killing Chrome", async () => {
  const events = [];
  const browser = { exitCode: null };
  const state = {
    browserExitHandled: false, browser, relayPort: 9001,
    verifyChromeProxyPath: async () => { throw new Error("proxy_connect_denied"); },
    classifyNetworkError: e => e.message,
    writeSession: () => {}, reportRuntimeTelemetry: () => {},
    suspendProxyTraffic: () => events.push("suspended"),
  };
  vm.createContext(state);
  vm.runInContext(section("async function verifyChromeProxyAfterLaunch(", "// A local relay") + "\nthis.verify = verifyChromeProxyAfterLaunch;", state);
  await state.verify("chrome.exe");
  assert.deepEqual(events, ["suspended"]);
  assert.equal(browser.exitCode, null);
});

function healthHarness() {
  const events = [];
  const state = {
    Error, browserExitHandled: false, browser: { exitCode: null }, relayPort: 9001,
    frontRelay: {}, backendRelay: {}, activeBackendPort: 9002,
    rotationInProgress: false, networkSuspended: false, browserProbeInProgress: false,
    killSwitchCheckInProgress: false, ipCheckInProgress: false,
    sessionLockedIp: "8.8.8.8", sessionIpChanged: false, lastReportedIp: "8.8.8.8", instanceId: 1,
    chromeExecutable: () => "chrome.exe",
    verifyChromeProxyPath: async () => { throw new Error("proxy_connect_denied"); },
    classifyNetworkError: e => e.category || e.message,
    writeSession: row => events.push(row),
    reportRuntimeTelemetry: category => events.push({ telemetry: category }),
    suspendProxyTraffic: async () => { state.networkSuspended = true; events.push("suspended"); },
    requestAutomaticFailover: async () => events.push("failover"),
    TRANSIENT_FAILURE_THRESHOLD: 2,
    networkFailureCount: 0,
    registerNetworkFailure: () => ++state.networkFailureCount,
    clearNetworkFailures: () => { state.networkFailureCount = 0; },
    isImmediateFailClosedCategory: category => category === "local_relay_down",
    verifyLocalRelay: async () => {}, checkIp: async () => "8.8.8.8",
    normalizeIp: ip => ip, post: async () => {}, panelFailure: () => {},
  };
  vm.createContext(state);
  vm.runInContext(section("async function probeBrowserProxyHealth", "// Optional display-only timer policy") +
    section("async function reportObservedIp()", "function escapeHtml(") +
    "\nthis.probe = probeBrowserProxyHealth; this.enforce = enforceKillSwitch; this.report = reportObservedIp;", state);
  return { state, events };
}
test("healthy IP watchdog cannot erase consecutive Chrome tunnel failures", async () => {
  const { state, events } = healthHarness();
  await state.probe();
  assert.equal(state.networkSuspended, false);
  await state.enforce();
  await state.probe();
  assert.equal(state.networkSuspended, true);
  assert.ok(events.includes("failover"));
  assert.equal(state.browser.exitCode, null);
});
test("external verifier outage never destroys a previously validated relay", async () => {
  const { state, events } = healthHarness();
  state.checkIp = async () => { throw new Error("verifier_unavailable"); };
  for (let i = 0; i < 3; i++) {
    await state.enforce();
    await state.report();
  }
  assert.equal(state.networkSuspended, false);
  assert.equal(state.activeBackendPort, 9002);
  assert.ok(!events.includes("suspended"));
  assert.ok(!events.includes("failover"));
  assert.equal(state.killSwitchCheckInProgress, false);
  assert.equal(state.ipCheckInProgress, false);
});
test("real listener loss still blocks immediately and requests failover", async () => {
  const { state, events } = healthHarness();
  state.verifyLocalRelay = async () => { throw new Error("local_relay_down"); };
  await state.enforce();
  assert.equal(state.networkSuspended, true);
  assert.ok(events.includes("suspended"));
  assert.ok(events.includes("failover"));
});
test("HTTP failure in telemetry never kills Chrome or creates a retry spin", async () => {
  const { state, unblock } = telemetryHarness();
  let calls = 0;
  state.post = async () => { calls++; throw new Error("panel_http_503"); };
  unblock();
  await state.report("proxy_connect_denied");
  assert.equal(calls, 1);
  assert.equal(state.networkSuspended, false);
  assert.equal(state.browser.exitCode, null);
  assert.equal(state.runtimeTelemetryInProgress, false);
});
