import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("./browser-session.mjs", import.meta.url), "utf8");
const candidateHelper=source.slice(source.indexOf("async function verifyCandidateExit("),source.indexOf("function isPublicExitIp("));

function rotatingRecoveryHarness({ routeError = false, probeError = false, mismatch = false, conflict = false } = {}) {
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
    recoveryRetryCount: 0,
    nextRecoveryRetryAt: 0,
    suspendingProxyTraffic: null,
    records,
    getProxyMode: (route = state.proxy) => route?.proxyMode === "rotating" ? "rotating" : "fixed",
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
      return mismatch ? "9.9.9.9" : "1.1.1.1";
    },
    authorizeVerifiedExit: async(a,b)=>{
      assert.equal(state.networkSuspended,true);
      if(a!==b)throw Object.assign(new Error("exit_ip_mismatch"),{category:"exit_ip_mismatch"});
      if(conflict)throw Object.assign(new Error("ip_exclusivity_conflict"),{category:"ip_exclusivity_conflict"});
      return a;
    },
    verifyLocalRelay:async()=>{},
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
  vm.runInContext(candidateHelper+"\n"+source.slice(start, end) + "\nthis.resume = resumeProxyTraffic;", state);
  return state;
}

test("rotating proxy resumes with a changed but exclusively authorized IP", async()=>{
  const state=rotatingRecoveryHarness();
  await state.resume();
  assert.equal(state.networkSuspended,false);
  assert.equal(state.activeBackendPort,9001);
  assert.equal(state.expectedIp,undefined);
  assert.equal(state.sessionLockedIp,"1.1.1.1");
  assert.equal(state.sessionIpChanged,false);
  assert.ok(state.records.some(record=>record.proxyIpChangedAt));
});
test("rotating proxy rejects mismatched probes or an IP from another instance",async()=>{
  for(const options of [{mismatch:true},{conflict:true}]){
    const state=rotatingRecoveryHarness(options);
    await state.resume();
    assert.equal(state.networkSuspended,true);
    assert.equal(state.activeBackendPort,undefined);
    assert.ok(state.records.some(record=>["exit_ip_mismatch","ip_exclusivity_conflict"].includes(record.reason?.category)));
  }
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

test("rotating mode stops traffic on an unexpected exit until independently revalidated", async () => {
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
    recoveryRetryCount: 0,
    nextRecoveryRetryAt: 0,
    relayPort: 9000,
    proxy: { proxyMode: "rotating" },
    sessionLockedIp: "8.8.8.8",
    lastReportedIp: "8.8.8.8",
    getProxyMode: (route = state.proxy) => route?.proxyMode === "rotating" ? "rotating" : "fixed",
    normalizeIp: value => String(value).trim().toLowerCase(),
    checkIp: async () => "1.1.1.1",
    writeSession: record => records.push(record),
    post: async () => {},
    reportRuntimeTelemetry: () => {},
    suspendProxyTraffic: async () => { suspendCount++; state.networkSuspended=true; },
    authorizeVerifiedExit: async ip=>{assert.equal(state.networkSuspended,true);return ip;},
    classifyNetworkError: error => error?.message || "proxy_path_unverified",
    panelFailure: () => {},
  };
  vm.createContext(state);
  const start = source.indexOf("async function reportObservedIp()");
  const end = source.indexOf("async function enforceKillSwitch()", start);
  vm.runInContext(source.slice(start, end) + "\nthis.report = reportObservedIp;", state);

  await state.report();

  assert.equal(state.sessionLockedIp, "8.8.8.8");
  assert.equal(state.networkSuspended,true);
  assert.equal(suspendCount,1);
  assert.ok(!records.some(record => record.proxyIpChangedAt));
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
    ipCheckInProgress:false,killSwitchCheckInProgress:false,browserProbeInProgress:false,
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
      return port === 9001 ? "1.1.1.1" : "8.8.8.8";
    },
    authorizeVerifiedExit:async(a,b)=>{
      assert.equal(state.activeBackendPort,9000);
      assert.equal(a,b);
      events.push("authorized");
      return a;
    },
    verifyLocalRelay:async()=>{},
    post:async()=>{},
    panelFailure:()=>{},
    writeSession: record => records.push(record),
    closeRelay: async relay => events.push({ closed: relay.port }),
    setTimeout,
    ROTATION_DRAIN_MS: 0,
    classifyNetworkError: error => error?.category || error?.message || "proxy_path_unverified",
    suspendProxyTraffic: async reason => {
      assert.ok(events.includes("authorized"));
      events.push({suspended:reason});
      events.push({closed:state.backendRelay.port});
      state.backendRelay=undefined;state.activeBackendPort=undefined;state.networkSuspended=true;
    },
    reportObservedIp: () => {},
    reportRuntimeTelemetry: () => {},
  };
  vm.createContext(state);
  const start = source.indexOf("async function rotateRelay()");
  const end = source.indexOf("function isProcessRunning(", start);
  vm.runInContext(candidateHelper+"\n"+source.slice(start, end) + "\nthis.rotate = rotateRelay;", state);

  await state.rotate();

  assert.equal(browser.exitCode, null);
  assert.equal(state.networkSuspended, false, JSON.stringify(events));
  assert.equal(state.backendRelay.port, 9001, JSON.stringify({ events, records }));
  assert.equal(state.activeBackendPort, 9001);
  assert.equal(state.sessionLockedIp, "1.1.1.1");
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
