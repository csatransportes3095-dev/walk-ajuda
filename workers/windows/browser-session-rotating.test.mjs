import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("./browser-session.mjs", import.meta.url), "utf8");

function rotatingRecoveryHarness({ routeError = false, probeError = false } = {}) {
  const records = [];
  const state = {
    networkSuspended: true,
    browserExitHandled: false,
    browserProbeInProgress: false,
    sessionIpChanged: false,
    sessionLockedIp: "8.8.8.8",
    proxy: { proxyMode: "rotating" },
    backendRelay: null,
    frontRelay: { port: 9000 },
    relayPort: 9000,
    activeBackendPort: undefined,
    verifierRetryCount: 0,
    nextVerifierRetryAt: 0,
    consecutiveNetworkFailures: 0,
    lastNetworkFailureCategory: null,
    recoveryAttemptCount: 0,
    TRANSIENT_FAILURE_THRESHOLD: 2,
    RECOVERY_BACKOFF_BASE_MS: 5_000,
    RECOVERY_BACKOFF_MAX_MS: 60_000,
    suspendingProxyTraffic: null,
    records,
    getProxyMode: (route = state.proxy) => route?.proxyMode === "rotating" ? "rotating" : "fixed",
    registerNetworkFailure: category => {
      if (state.lastNetworkFailureCategory === category) state.consecutiveNetworkFailures += 1;
      else {
        state.lastNetworkFailureCategory = category;
        state.consecutiveNetworkFailures = 1;
      }
      return state.consecutiveNetworkFailures;
    },
    clearNetworkFailures: () => {
      state.consecutiveNetworkFailures = 0;
      state.lastNetworkFailureCategory = null;
      state.recoveryAttemptCount = 0;
      state.nextVerifierRetryAt = 0;
    },
    isImmediateFailClosedCategory: category => [
      "local_relay_down", "invalid_exit_ip", "exit_ip_mismatch", "session_ip_changed",
    ].includes(category),
    requestAutomaticFailover: async category => {
      records.push({ automaticFailover: category });
    },
    createBackendRelay: () => ({ port: 9001, listen: async () => {} }),
    checkIpThroughPort: async () => {
      if (routeError) throw Object.assign(new Error("verifier_unavailable"), { category: "verifier_unavailable" });
      return "1.1.1.1";
    },
    normalizeIp: value => String(value).trim().toLowerCase(),
    classifyNetworkError: error => error?.category || error?.message || "proxy_path_unverified",
    chromeExecutable: () => "chrome.exe",
    verifyChromeProxyPath: async (_executable, _port, expectedIp) => {
      state.expectedIp = expectedIp;
      if (probeError) throw Object.assign(new Error("browser_probe_invalid_response"), { category: "browser_probe_invalid_response" });
      return "9.9.9.9";
    },
    checkIp: async () => "8.8.4.4",
    writeSession: record => records.push(record),
    reportRuntimeTelemetry: () => {},
    syncPanelOpening: async () => {},
    post: async () => {},
    panelFailure: () => {},
    suspendProxyTraffic: async reason => {
      state.networkSuspended = true;
      state.activeBackendPort = undefined;
      records.push({ reason });
    },
  };
  vm.createContext(state);
  const start = source.indexOf("async function resumeProxyTraffic()");
  const end = source.indexOf("async function reportObservedIp()", start);
  vm.runInContext(source.slice(start, end) + "\nthis.resume = resumeProxyTraffic;", state);
  return state;
}

test("rotating proxy recovery accepts different public IPs across upstream, Chrome, and front relay checks", async () => {
  const state = rotatingRecoveryHarness();
  await state.resume();

  assert.equal(state.networkSuspended, false);
  assert.equal(state.activeBackendPort, 9001);
  assert.equal(state.expectedIp, undefined);
  assert.equal(state.sessionLockedIp, "8.8.4.4");
  assert.equal(state.sessionIpChanged, false);
  assert.ok(state.records.some(record => record.proxyIpChangedAt));
});

test("rotating proxy recovery remains blocked if its authorized route cannot be confirmed", async () => {
  const state = rotatingRecoveryHarness({ routeError: true });
  await state.resume();

  assert.equal(state.networkSuspended, true);
  assert.equal(state.activeBackendPort, undefined);
  assert.ok(state.records.some(record => record.reason?.category === "verifier_unavailable"));
});

test("rotating proxy recovery remains blocked if the independent Chrome probe fails", async () => {
  const state = rotatingRecoveryHarness({ probeError: true });
  await state.resume();

  assert.equal(state.networkSuspended, true);
  assert.equal(state.activeBackendPort, undefined);
  assert.ok(state.records.some(record => record.reason?.category === "browser_probe_invalid_response"));
});

test("rotating mode records a changed exit IP without suspending the session", async () => {
  const records = [];
  let suspendCount = 0;
  const state = {
    browser: { exitCode: null },
    browserExitHandled: false,
    browserProbeInProgress: false,
    rotationInProgress: false,
    ipCheckInProgress: false,
    killSwitchCheckInProgress: false,
    networkSuspended: false,
    relayPort: 9000,
    proxy: { proxyMode: "rotating" },
    sessionLockedIp: "8.8.8.8",
    lastReportedIp: "8.8.8.8",
    consecutiveNetworkFailures: 0,
    lastNetworkFailureCategory: null,
    recoveryAttemptCount: 0,
    registerNetworkFailure: category => {
      if (state.lastNetworkFailureCategory === category) state.consecutiveNetworkFailures += 1;
      else {
        state.lastNetworkFailureCategory = category;
        state.consecutiveNetworkFailures = 1;
      }
      return state.consecutiveNetworkFailures;
    },
    clearNetworkFailures: () => {
      state.consecutiveNetworkFailures = 0;
      state.lastNetworkFailureCategory = null;
      state.recoveryAttemptCount = 0;
    },
    isImmediateFailClosedCategory: category => [
      "local_relay_down", "invalid_exit_ip", "exit_ip_mismatch", "session_ip_changed",
    ].includes(category),
    getProxyMode: (route = state.proxy) => route?.proxyMode === "rotating" ? "rotating" : "fixed",
    normalizeIp: value => String(value).trim().toLowerCase(),
    checkIp: async () => "1.1.1.1",
    writeSession: record => records.push(record),
    post: async () => {},
    reportRuntimeTelemetry: () => {},
    suspendProxyTraffic: async () => { suspendCount++; },
    classifyNetworkError: error => error?.message || "proxy_path_unverified",
    panelFailure: () => {},
  };
  vm.createContext(state);
  const start = source.indexOf("async function reportObservedIp()");
  const end = source.indexOf("async function enforceKillSwitch()", start);
  vm.runInContext(source.slice(start, end) + "\nthis.report = reportObservedIp;", state);

  await state.report();

  assert.equal(state.sessionLockedIp, "1.1.1.1");
  assert.equal(state.sessionIpChanged, false);
  assert.equal(suspendCount, 0);
  assert.ok(records.some(record => record.proxyIpChangedAt));
});

test("scheduled reconnect can replace the upstream while Chrome stays open", async () => {
  const records = [];
  const events = [];
  const browser = { exitCode: null };
  const oldBackend = { port: 9000 };
  const state = {
    browser,
    browserExitHandled: false,
    frontRelay: { port: 7999 },
    backendRelay: oldBackend,
    relayPort: 7999,
    activeBackendPort: 9000,
    rotationInProgress: false,
    networkSuspended: false,
    proxy: { proxyMode: "rotating" },
    sessionLockedIp: "8.8.8.8",
    lastReportedIp: "8.8.8.8",
    rotationMinutes: 12,
    instanceId: 7,
    getProxyMode: (route = state.proxy) => route?.proxyMode === "rotating" ? "rotating" : "fixed",
    normalizeIp: value => String(value).trim().toLowerCase(),
    createBackendRelay: () => ({ port: 9001, listen: async () => events.push("candidate-listening") }),
    checkIpThroughPort: async port => port === 9001 ? "1.1.1.1" : "8.8.8.8",
    normalizeIp: value => String(value).trim().toLowerCase(),
    chromeExecutable: () => "chrome.exe",
    verifyChromeProxyPath: async (_executable, port, expectedIp) => {
      events.push({ probePort: port, expectedIp });
      return port === 9001 ? "9.9.9.9" : "8.8.8.8";
    },
    checkIp: async () => "8.8.4.4",
    writeSession: record => records.push(record),
    closeRelay: async relay => events.push({ closed: relay.port }),
    setTimeout,
    ROTATION_DRAIN_MS: 0,
    classifyNetworkError: error => error?.category || error?.message || "proxy_path_unverified",
    suspendProxyTraffic: async reason => { events.push({ suspended: reason }); state.networkSuspended = true; },
    reportObservedIp: () => {},
    reportRuntimeTelemetry: () => {},
  };
  vm.createContext(state);
  const start = source.indexOf("async function rotateRelay()");
  const end = source.indexOf("function isProcessRunning(", start);
  vm.runInContext(source.slice(start, end) + "\nthis.rotate = rotateRelay;", state);

  await state.rotate();

  assert.equal(browser.exitCode, null);
  assert.equal(state.networkSuspended, false, JSON.stringify(events));
  assert.equal(state.backendRelay.port, 9001, JSON.stringify({ events, records }));
  assert.equal(state.activeBackendPort, 9001);
  assert.equal(state.sessionLockedIp, "8.8.4.4");
  assert.ok(events.some(event => event.closed === 9000));
  assert.ok(records.some(record => record.rotationState === "verified" && record.rotationChangedExitIp));
});

test("admin-configured reconnect interval is scheduled in the live session", () => {
  const intervals = [];
  const state = {
    rotationTimer: undefined,
    rotationMinutes: 12,
    browser: { exitCode: null },
    browserExitHandled: false,
    setInterval: (callback, delay) => {
      intervals.push({ callback, delay });
      return { unref() {} };
    },
    clearInterval: () => {},
    rotateRelay: () => {},
  };
  vm.createContext(state);
  const start = source.indexOf("function configureProxyRotationTimer()");
  const end = source.indexOf("async function closeRelay(", start);
  vm.runInContext(source.slice(start, end) + "\nthis.configure = configureProxyRotationTimer;", state);

  state.configure();

  assert.equal(intervals.length, 1);
  assert.equal(intervals[0].delay, 12 * 60_000);
});
