import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("./browser-session.mjs", import.meta.url), "utf8");
const start = source.indexOf("async function applyVerifiedManualProxySwap(next)");
const end = source.indexOf("async function syncCurrentProxyCredential()", start);
assert.ok(start >= 0 && end > start, "manual swap handler must exist");
const code = source.slice(source.indexOf("async function verifyCandidateExit("),source.indexOf("function isPublicExitIp(")) + "\n" + source.slice(start, end);

function makeHarness({
  candidateIp = "1.1.1.1",
  browserIp = candidateIp,
  frontIp = candidateIp,
  proxyMode = "fixed",
  expectedIp,
  activationPoolId,
  failCandidate = false,
  failFront = false,
  failConfirmation = false,
  denyOwnership = false,
} = {}) {
  const events = [];
  const currentProxy = { host: "old.example", port: 3128, username: "u", password: "p", protocol: "http", proxyMode: "fixed", rotationMinutes: null };
  const next = { ...currentProxy, host: "new.example", proxyMode };
  if (activationPoolId !== undefined) Object.assign(next, { activationPoolId, expectedIp });
  const oldBackend = { port: 8000 };
  const state = {
    rotationInProgress: false, ipCheckInProgress: false, killSwitchCheckInProgress: false, browserProbeInProgress: false,
    browserExitHandled: false,
    browser: { exitCode: null },
    proxy: currentProxy,
    backendRelay: oldBackend,
    frontRelay: { port: 7999 },
    activeBackendPort: 8000,
    relayPort:7999,
    networkSuspended: false,
    sessionLockedIp: "8.8.8.8",
    sessionIpChanged: false,
    lastReportedIp: "8.8.8.8",
    instanceId: 9,
    rotationMinutes: null,
    events,
    getProxyMode: (route) => route?.proxyMode === "rotating" ? "rotating" : "fixed",
    normalizeRotationMinutes: value => Number.isInteger(Number(value)) && Number(value) >= 1 && Number(value) <= 1_440 ? Number(value) : null,
    configureProxyRotationTimer: () => events.push("rotation-timer-configured"),
    createBackendRelay: () => ({ port: 8001, listen: async () => events.push("candidate-listening") }),
    checkIpThroughPort: async port => {
      events.push({ candidateProxyProbePort: port });
      if (failCandidate) throw new Error("proxy_path_unverified");
      return events.filter(e=>e?.candidateProxyProbePort===port).length === 2 ? frontIp : candidateIp;
    },
    authorizeVerifiedExit: async (a,b)=>{
      assert.equal(state.activeBackendPort,8000);
      if(a!==b) throw new Error("exit_ip_mismatch");
      if(denyOwnership) throw new Error("ip_exclusivity_conflict");
      events.push("ownership-authorized");
      return a;
    },
    verifyLocalRelay: async()=>{if(failFront)throw new Error("local_relay_down");},
    chromeExecutable: () => "chrome.exe",
    verifyChromeProxyPath: async (_executable, _port, expected) => {
      events.push({ chromeExpectedIp: expected });
      return browserIp;
    },
    normalizeIp: (ip) => String(ip).toLowerCase(),
    suspendProxyTraffic: async (why) => {
      events.push("suspended:" + why);
      state.networkSuspended = true;
      state.activeBackendPort = undefined;
    },
    checkIp: async () => {
      if (failFront) throw new Error("exit_ip_mismatch");
      return frontIp;
    },
    writeSession: (record) => events.push(record),
    post: async (route, body) => {
      events.push({ route, body });
      if (failConfirmation && route.endsWith("/confirm")) throw new Error("panel_http_409");
    },
    panelFailure: () => {},
    reportRuntimeTelemetry: () => {},
    syncPanelOpening: async () => {},
    closeRelay: async () => events.push("closed-candidate"),
    classifyNetworkError: (e) => e.message,
  };
  vm.createContext(state);
  vm.runInContext(code + "\nthis.apply = applyVerifiedManualProxySwap;", state);
  return { state, next };
}

test("validated operator swap changes IP without closing Chrome", async () => {
  const { state, next } = makeHarness();
  await state.apply(next);
  assert.equal(state.browser.exitCode, null);
  assert.equal(state.proxy.host, "new.example");
  assert.equal(state.sessionLockedIp, "1.1.1.1");
  assert.equal(state.networkSuspended, false, JSON.stringify(state.events));
  assert.equal(state.activeBackendPort, 8001);
  assert.equal(state.sessionIpChanged, false);
  assert.ok(state.events.some(event => event?.candidateProxyProbePort === 8001));
  assert.ok(state.events.some((event) => event.hotSwapState === "online"));
});

test("invalid candidate keeps old proxy and Chrome running", async () => {
  const { state, next } = makeHarness({ failCandidate: true });
  await state.apply(next);
  assert.equal(state.proxy.host, "old.example");
  assert.equal(state.activeBackendPort, 8000);
  assert.equal(state.networkSuspended, false);
  assert.ok(state.events.includes("closed-candidate"));
});

test("staged candidate is confirmed only after both proxy and Chrome probes", async () => {
  const { state, next } = makeHarness({ activationPoolId: 55, expectedIp: "1.1.1.1" });
  await state.apply(next);
  const confirmationIndex = state.events.findIndex((event) => event?.route?.endsWith("/confirm"));
  const switchIndex = state.events.findIndex((event) => event === "suspended:authorized_proxy_swap");
  assert.ok(confirmationIndex >= 0);
  assert.ok(switchIndex > confirmationIndex);
  assert.ok(state.events.indexOf("ownership-authorized")<confirmationIndex);
  assert.equal(state.events[confirmationIndex].body.activationPoolId, 55);
  assert.equal(state.events[confirmationIndex].body.observedIp, "1.1.1.1");
  assert.equal(state.proxy.host, "new.example");
});

test("mismatched staged candidate is never confirmed or connected",async()=>{
  const {state,next}=makeHarness({activationPoolId:55,candidateIp:"1.1.1.1",browserIp:"9.9.9.9",frontIp:"8.8.8.8"});
  await state.apply(next);
  assert.equal(state.proxy.host,"old.example");
  assert.equal(state.activeBackendPort,8000);
  assert.equal(state.networkSuspended,false);
  assert.ok(!state.events.some(e=>e?.route?.endsWith("/confirm")));
});
test("candidate historically assigned to another instance is never connected",async()=>{
  const {state,next}=makeHarness({activationPoolId:55,denyOwnership:true});
  await state.apply(next);
  assert.equal(state.proxy.host,"old.example");
  assert.equal(state.activeBackendPort,8000);
  assert.ok(!state.events.some(e=>e?.route?.endsWith("/confirm")));
  assert.ok(state.events.some(e=>e.hotSwapFailure==="ip_exclusivity_conflict"));
});
test("rejected staged confirmation preserves the active route", async () => {
  const { state, next } = makeHarness({ activationPoolId: 55, expectedIp: "1.1.1.1", failConfirmation: true });
  await state.apply(next);
  assert.equal(state.proxy.host, "old.example");
  assert.equal(state.activeBackendPort, 8000);
  assert.equal(state.networkSuspended, false);
  assert.ok(state.events.includes("closed-candidate"));
});

test("failure after switching path leaves traffic blocked, not direct", async () => {
  const { state, next } = makeHarness({ failFront: true });
  await state.apply(next);
  assert.equal(state.browser.exitCode, null);
  assert.equal(state.networkSuspended, true);
  assert.equal(state.activeBackendPort, undefined);
});

test("rotating proxy may change IP only if independent checks agree and ownership is authorized",async()=>{
  const {state,next}=makeHarness({proxyMode:"rotating",activationPoolId:55,candidateIp:"1.1.1.1"});
  await state.apply(next);
  assert.equal(state.proxy.proxyMode,"rotating");
  assert.equal(state.sessionLockedIp,"1.1.1.1");
  assert.equal(state.networkSuspended,false);
  assert.ok(state.events.includes("ownership-authorized"));
});
test("an explicit operator action waits for an active safety check", async () => {
  const { state, next } = makeHarness();
  state.killSwitchCheckInProgress = true;
  await state.apply(next);
  assert.equal(state.proxy.host, "old.example");
  assert.equal(state.activeBackendPort, 8000);
  assert.deepEqual(state.events, []);
});
