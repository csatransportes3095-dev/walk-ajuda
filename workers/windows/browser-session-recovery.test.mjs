import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("./browser-session.mjs", import.meta.url), "utf8");
const recovery = source.slice(source.indexOf("async function verifyCandidateExit("),source.indexOf("function isPublicExitIp(")) + "\n" + source.slice(source.indexOf("async function resumeProxyTraffic()"), source.indexOf("async function reportObservedIp()"));
function harness({ ip = "8.8.8.8", frontIp = ip, browserIp = ip, latched = false, probeError = false, routeError = false, rotationMinutes = null, proxyMode = "fixed", denied = false } = {}) {
  const records = [];
  const routeState = { unavailable: routeError };
  const state = {
    Error,
    browser: { pid: 12345, exitCode: null },
    proxy: { host: "configured-proxy.example", protocol: "socks5", port: 1080, username: "test", password: "test", rotationMinutes, proxyMode },
    instanceId: 1,
    networkSuspended: true, browserExitHandled: false, browserProbeInProgress: false, killSwitchCheckInProgress: false, sessionIpChanged: latched,
    sessionLockedIp: "8.8.8.8", backendRelay: null, frontRelay: { port: 9000 },
    relayPort: 9000, activeBackendPort: undefined, probes: 0, records, routeState,
    suspendingProxyTraffic: null, recoveryRetryCount: 0, nextRecoveryRetryAt: 0,
    getProxyMode: (route = { proxyMode }) => route?.proxyMode === "rotating" ? "rotating" : "fixed",
    isPublicExitIp: (value) => ["8.8.8.8", "1.1.1.1", "9.9.9.9"].includes(value),
    createBackendRelay: (...args) => {
      assert.equal(args.length, 0, "recovery must use only the existing configured upstream");
      return { port: 9001, listen: async () => {} };
    },
    routeChecks: 0,
    checkIpThroughPort: async () => {
      state.routeChecks++;
      if (routeState.unavailable) throw new Error("proxy_path_unverified");
      return state.routeChecks % 2 === 0 ? frontIp : ip;
    },
    authorizeVerifiedExit: async (a,b) => {
      assert.equal(state.networkSuspended,true);
      assert.equal(state.activeBackendPort,undefined);
      if (a!==b) throw new Error("exit_ip_mismatch");
      if (denied) throw new Error("ip_exclusivity_conflict");
      return a;
    },
    verifyLocalRelay: async () => {},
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
    suspendProxyTraffic: async (reason) => {
      state.networkSuspended = true;
      state.activeBackendPort = undefined;
      state.backendRelay = undefined;
      records.push({ reason });
      if (typeof reason !== "string") {
        state.recoveryRetryCount++;
        state.nextRecoveryRetryAt = Date.now() + Math.min(60_000, 5_000 * (2 ** Math.min(state.recoveryRetryCount - 1, 4)));
      }
    },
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
test("latched session resumes only when the originally locked IP returns", async () => {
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
  assert.equal(state.browser.exitCode, null);
  assert.equal(state.routeChecks, 1);
  assert.ok(state.nextRecoveryRetryAt > Date.now());
  await state.resume();
  assert.equal(state.routeChecks, 1, "recovery must back off after a failed end-to-end route check");
  assert.equal(state.probes, 0);
});
test("fixed and rotating sessions recover after a temporary proxy outage without restarting Chrome", async () => {
  for (const proxyMode of ["fixed", "rotating"]) {
    const state = harness({ routeError: true, proxyMode, rotationMinutes: proxyMode === "rotating" ? 120 : null });
    const browser = state.browser;
    const proxy = state.proxy;
    await state.resume();
    assert.equal(state.networkSuspended, true);
    assert.equal(state.activeBackendPort, undefined);
    assert.ok(state.nextRecoveryRetryAt > Date.now());
    assert.equal(browser.exitCode, null);

    state.routeState.unavailable = false;
    state.nextRecoveryRetryAt = 0;
    await state.resume();

    assert.equal(state.networkSuspended, false);
    assert.equal(state.activeBackendPort, 9001);
    assert.equal(state.browser, browser);
    assert.equal(state.proxy, proxy);
    assert.equal(browser.exitCode, null);
    assert.equal(state.recoveryRetryCount, 0);
    assert.equal(state.nextRecoveryRetryAt, 0);
    assert.equal(state.routeChecks, 3);
  }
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
test("different public IPs across independent verification keep traffic suspended", async () => {
  for (const options of [
    {ip:"1.1.1.1",browserIp:"9.9.9.9",frontIp:"1.1.1.1"},
    {ip:"1.1.1.1",browserIp:"1.1.1.1",frontIp:"8.8.8.8"},
    {ip:"1.1.1.1",browserIp:"9.9.9.9",frontIp:"8.8.8.8"},
  ]) {
    const state=harness(options);
    await state.resume();
    assert.equal(state.networkSuspended,true);
    assert.equal(state.activeBackendPort,undefined);
    assert.equal(state.browser.exitCode,null);
  }
});
test("history conflict keeps a recovered browser suspended without closing it",async()=>{
  const state=harness({denied:true});
  await state.resume();
  assert.equal(state.networkSuspended,true);
  assert.equal(state.activeBackendPort,undefined);
  assert.equal(state.browser.exitCode,null);
  assert.ok(state.records.some(r=>r.reason?.message==="ip_exclusivity_conflict"));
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
    relayPort: 9000, suspendingProxyTraffic: null, recoveryRetryCount: 0, nextRecoveryRetryAt: 0,
    classifyNetworkError: error => error?.category || error?.message || "proxy_path_unverified",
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
test("suspension retains failure category, stage, and verifier diagnostics", async () => {
  const { state, records } = suspensionHarness();
  await state.suspend(Object.assign(new Error("verifier_unavailable"), {
    category: "verifier_unavailable",
    stage: "ip_verifier",
    failedVerifiers: ["ipify_json", "invalid value"],
    failedVerifierCategories: [
      { endpoint: "ipify_json", category: "verifier_unavailable" },
      { endpoint: "unsafe endpoint", category: "verifier_unavailable" },
    ],
  }));
  const record = records.at(-1);
  assert.equal(record.lastNetworkFailureCategory, "verifier_unavailable");
  assert.equal(record.lastNetworkFailureStage, "ip_verifier");
  assert.equal(record.lastFailedVerifiers.length, 1);
  assert.equal(record.lastFailedVerifiers[0], "ipify_json");
  assert.deepEqual(JSON.parse(JSON.stringify(record.lastFailedVerifierCategories)), [
    { endpoint: "ipify_json", category: "verifier_unavailable" },
  ]);
});

const ipCheckSource = source.slice(source.indexOf("async function checkIpThroughPort("), source.indexOf("async function checkIp()"));
assert.ok(ipCheckSource.includes("https://api.ipify.org?format=json"), "primary IP check must remain");
function ipCheckHarness({
  primaryFails = false,
  secondaryFails = false,
  primaryIp = "8.8.8.8",
  secondaryIp = "8.8.8.8",
  relayDown = false,
  localPort = 9001,
  supplierError = null,
  primaryError = null,
  secondaryError = null,
} = {}) {
  const calls = [];
  const state = {
    calls,
    verifyLocalRelay: async () => {
      if (relayDown) throw Object.assign(new Error("local_relay_down"), { category: "local_relay_down", stage: "relay" });
    },
    isPublicExitIp: (value) => ["8.8.8.8", "1.1.1.1", "9.9.9.9"].includes(value),
    execFileAsync: async (_exe, args) => {
      calls.push(args);
      const target = args.at(-1);
      assert.ok(args.includes("--proxy"), "probe must always use the proxy");
      assert.equal(args[args.indexOf("--noproxy") + 1], "", "NO_PROXY must not bypass the configured proxy");
      assert.ok(args.includes(`http://127.0.0.1:${localPort}`), "probe must use the dedicated relay");
      if (supplierError) throw supplierError;
      if (target.includes("ipify.org")) {
        if (primaryError) throw primaryError;
        if (primaryFails) throw new Error("primary_ip_provider_down");
        return { stdout: JSON.stringify({ ip: primaryIp }) };
      }
      if (secondaryError) throw secondaryError;
      if (secondaryFails) throw new Error("secondary_ip_provider_down");
      return { stdout: JSON.stringify({ ip: secondaryIp }) };
    },
    classifyNetworkError: error => {
      if (error?.category) return error.category;
      if (/proxy connection refused/i.test(`${error?.message || ""}\n${error?.stderr || ""}`)) return "proxy_connection_refused";
      return "verifier_unavailable";
    },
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
  await assert.rejects(s.checkIp(9001), error => {
    assert.equal(error.category, "verifier_unavailable");
    assert.equal(Array.from(error.failedVerifiers).length, 4);
    assert.equal(error.failedVerifierCategories.length, 4);
    return true;
  });
  assert.equal(s.calls.length, 4);
});
test("IP verifier timeouts remain distinguishable from supplier timeouts", async () => {
  const timeout = () => Object.assign(new Error("request timed out"), { code: "ETIMEDOUT" });
  const s = ipCheckHarness({
    primaryError: timeout(),
    secondaryError: timeout(),
  });
  await assert.rejects(s.checkIp(9001), error => {
    assert.equal(error.category, "verifier_unavailable");
    assert.ok(Array.from(error.failedVerifierCategories).every(row => row.category === "verifier_timeout"));
    return true;
  });
});
test("configured proxy refusal is distinguished from unavailable IP verifiers", async () => {
  const s = ipCheckHarness({ supplierError: new Error("proxy connection refused") });
  await assert.rejects(s.checkIp(9001), error => error.category === "proxy_connection_refused");
  assert.equal(s.calls.length, 1);
});
test("a failed local relay check is not reported as an IP verifier outage", async () => {
  const s = ipCheckHarness({ relayDown: true });
  await assert.rejects(s.checkIp(9001), error => error.category === "local_relay_down");
  assert.equal(s.calls.length, 0);
});
test("IP verifier fallback checks through the candidate relay", async () => {
  const candidatePort = 9002;
  const s = ipCheckHarness({ primaryFails: true, secondaryFails: true, localPort: candidatePort });
  await assert.rejects(s.checkIp(candidatePort), /verifier_unavailable/);
  assert.ok(s.calls.every(args => args.includes(`http://127.0.0.1:${candidatePort}`)));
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

const watchdogSource = source.slice(source.indexOf("async function reportObservedIp()"), source.indexOf("function escapeHtml("));
function watchdogHarness() {
  const records = [];
  const events = [];
  const state = {
    // Match the Error realm used by the simulated asynchronous network failure.
    Error,
    browser: { exitCode: null }, relayPort: 9000, browserExitHandled: false,
    frontRelay: { port: 9000 }, backendRelay: { port: 9001 }, activeBackendPort: 9001,
    rotationInProgress: false, ipCheckInProgress: false, killSwitchCheckInProgress: false,
    browserProbeInProgress: false, networkSuspended: false, sessionIpChanged: false, sessionLockedIp: "198.51.100.1",
    lastReportedIp: "198.51.100.1", instanceId: 1,
    recoveryRetryCount: 0, nextRecoveryRetryAt: 0,
    getProxyMode: () => "fixed",
    normalizeIp: value => String(value).trim().toLowerCase(),
    classifyNetworkError: error => error?.category || error?.message || "proxy_path_unverified",
    verifyLocalRelay: async () => {},
    checkIp: async () => "198.51.100.1",
    authorizeVerifiedExit: async ip=>ip,
    writeSession: row => records.push(row),
    suspendProxyTraffic: async reason => {
      state.networkSuspended = true;
      state.activeBackendPort = undefined;
      state.backendRelay = undefined;
      events.push(reason);
    },
    resumeProxyTraffic: async () => {},
    reportRuntimeTelemetry: () => {},
    post: async () => {}, panelFailure: () => {},
  };
  vm.createContext(state);
  vm.runInContext(watchdogSource + "\nthis.report = reportObservedIp; this.enforce = enforceKillSwitch;", state);
  return { state, records, events };
}
test("telemetry never starts a competing probe while the safety watchdog is checking", async () => {
  const { state, events } = watchdogHarness();
  let ipCalls = 0;
  const relayChecks = [];
  state.checkIp = () => { ipCalls++; return Promise.resolve("198.51.100.1"); };
  state.verifyLocalRelay = () => new Promise(resolve => relayChecks.push(resolve));
  const activeCheck = state.enforce();
  assert.equal(state.killSwitchCheckInProgress, true);
  await new Promise(resolve => setImmediate(resolve));
  await state.report();
  assert.equal(ipCalls, 0);
  assert.equal(relayChecks.length, 1);
  relayChecks.shift()();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(relayChecks.length, 1);
  relayChecks.shift()();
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
test("unexpected IP change suspends before granting a different route", async () => {
  const {state,events}=watchdogHarness();
  state.checkIp=async()=>"1.1.1.1";
  let checked=false;
  state.authorizeVerifiedExit=async ip=>{
    assert.equal(state.networkSuspended,true);
    assert.equal(state.activeBackendPort,undefined);
    checked=true; return ip;
  };
  await state.report();
  assert.equal(state.networkSuspended,true);
  assert.equal(state.sessionLockedIp,"198.51.100.1");
  assert.equal(events[0],"proxy_ip_changed_revalidating");
  assert.equal(checked,true);
});
test("stable IP with revoked ownership or unavailable registry is suspended",async()=>{
  for (const category of ["ip_exclusivity_conflict","ip_exclusivity_unavailable"]) {
    const {state,events}=watchdogHarness();
    state.authorizeVerifiedExit=async()=>{throw Object.assign(new Error(category),{category});};
    await state.report();
    assert.equal(state.networkSuspended,true);
    assert.equal(state.activeBackendPort,undefined);
    assert.equal(events[0].category,category);
    assert.equal(state.browser.exitCode,null);
  }
});
test("safety watchdog checks only local relays and leaves IP verification to telemetry", async () => {
  const { state, events, records } = watchdogHarness();
  let relayChecks = 0;
  let ipChecks = 0;
  state.verifyLocalRelay = async () => { relayChecks++; };
  state.checkIp = async () => { ipChecks++; throw new Error("IP verifier must not run in the safety watchdog"); };
  await state.enforce();
  assert.equal(state.networkSuspended, false);
  assert.equal(relayChecks, 2);
  assert.equal(ipChecks, 0);
  assert.deepEqual(events, []);
  assert.ok(records.some(row => row.killSwitchLastVerifiedAt));
});
test("verifier outage suspends the unverified route without closing Chrome", async () => {
  const { state, events } = watchdogHarness();
  let ipChecks = 0;
  state.checkIp = async () => {
    ipChecks++;
    throw Object.assign(new Error("verifier_unavailable"), {
      category: "verifier_unavailable",
      stage: "ip_verifier",
      failedVerifiers: ["ipify_json", "ipapi_json"],
    });
  };
  await state.report();
  assert.equal(state.networkSuspended, true);
  assert.equal(state.activeBackendPort, undefined);
  assert.equal(state.browser.exitCode, null);
  assert.equal(ipChecks, 1);
  assert.equal(events.length, 1);
  assert.equal(events[0].category, "verifier_unavailable");
  await state.report();
  assert.equal(ipChecks, 1, "suspended sessions must not run active-route IP telemetry");
});
test("supplier failure suspends traffic instead of being treated as an IP verifier outage", async () => {
  const { state, events } = watchdogHarness();
  state.checkIp = async () => {
    throw Object.assign(new Error("proxy_connection_refused"), {
      category: "proxy_connection_refused",
      stage: "proxy_tcp",
    });
  };
  await state.report();
  assert.equal(state.networkSuspended, true);
  assert.equal(events.length, 1);
  assert.equal(events[0].category, "proxy_connection_refused");
});
test("confirmed relay failure suspends traffic and retains its stage", async () => {
  const { state, events } = watchdogHarness();
  state.verifyLocalRelay = async () => {
    throw Object.assign(new Error("local_relay_down"), { category: "local_relay_down", stage: "relay_timeout" });
  };
  await state.enforce();
  assert.equal(state.networkSuspended, true);
  assert.equal(events.length, 1);
  assert.equal(events[0].category, "local_relay_down");
  assert.equal(events[0].stage, "relay_timeout");
});

test("verifier outage keeps the kill switch armed and records an automatic recovery retry", async () => {
  const records = [];
  const events = [];
  const state = {
    Error,
    browser: { exitCode: null },
    browserExitHandled: false,
    frontRelay: { port: 9000 },
    backendRelay: { port: 9001 },
    activeBackendPort: 9001,
    relayPort: 9000,
    networkSuspended: false,
    rotationInProgress: false,
    ipCheckInProgress: false,
    killSwitchCheckInProgress: false,
    browserProbeInProgress: false,
    sessionLockedIp: "198.51.100.1",
    sessionIpChanged: false,
    lastReportedIp: "198.51.100.1",
    instanceId: 7,
    recoveryRetryCount: 0,
    nextRecoveryRetryAt: 0,
    suspendingProxyTraffic: null,
    getProxyMode: () => "fixed",
    normalizeIp: value => String(value).trim().toLowerCase(),
    classifyNetworkError: error => error?.category || error?.message || "proxy_path_unverified",
    verifyLocalRelay: async () => {},
    closeRelay: async relay => { events.push({ closedPort: relay?.port }); },
    createFrontRelay: () => ({ port: 9000, listen: async () => {} }),
    checkIp: async () => {
      throw Object.assign(new Error("verifier_unavailable"), {
        category: "verifier_unavailable",
        stage: "ip_verifier",
        failedVerifiers: ["ipify_json"],
        failedVerifierCategories: [{ endpoint: "ipify_json", category: "verifier_timeout" }],
      });
    },
    writeSession: row => records.push(row),
    reportRuntimeTelemetry: () => {},
    post: async () => {},
    panelFailure: () => {},
  };
  vm.createContext(state);
  vm.runInContext(
    suspensionSource + watchdogSource + "\nthis.report = reportObservedIp;",
    state,
  );

  await state.report();

  assert.equal(state.networkSuspended, true);
  assert.equal(state.activeBackendPort, undefined);
  assert.equal(state.backendRelay, undefined);
  assert.equal(state.frontRelay.port, 9000);
  assert.equal(state.browser.exitCode, null);
  assert.equal(state.recoveryRetryCount, 1);
  assert.ok(state.nextRecoveryRetryAt > Date.now());
  const record = records.at(-1);
  assert.equal(record.networkState, "suspended");
  assert.equal(record.networkFailureCategory, "verifier_unavailable");
  assert.equal(record.networkFailureStage, "ip_verifier");
  assert.equal(record.privacyGuard, "blocked");
  assert.equal(record.killSwitch, "armed");
  assert.equal(record.lastNetworkFailureCategory, "verifier_unavailable");
  assert.deepEqual(JSON.parse(JSON.stringify(record.lastFailedVerifierCategories)), [
    { endpoint: "ipify_json", category: "verifier_timeout" },
  ]);
  assert.ok(record.ipVerifierRetryAt);
});


test("same-route verifier selection preserves all three observations and authorization", async () => {
  const events = [];
  const state = {
    normalizeIp: value => value,
    checkIpThroughPort: async (port, options) => {
      assert.equal(port, 9001);
      if (options.onVerifier) {
        events.push("initial");
        options.onVerifier("ipapi_json");
      } else {
        assert.equal(options.preferVerifier, "ipapi_json");
        events.push("final");
      }
      return "8.8.8.8";
    },
    verifyChromeProxyPath: async (_exe, port, verifier) => {
      assert.equal(port, 9001);
      assert.equal(verifier, "ipapi_json");
      events.push("chrome");
      return "8.8.8.8";
    },
    authorizeVerifiedExit: async (a, b) => {
      assert.equal(a, b);
      events.push("authorization");
      throw new Error("ip_exclusivity_conflict");
    },
  };
  vm.createContext(state);
  const helper = source.slice(source.indexOf("async function verifyCandidateExit("), source.indexOf("function isPublicExitIp("));
  vm.runInContext(helper + "\nthis.verify = verifyCandidateExit;", state);
  await assert.rejects(state.verify("chrome.exe", 9001), /ip_exclusivity_conflict/);
  assert.deepEqual(events, ["initial", "chrome", "final", "authorization"]);
});

test("Chrome verifier rejects error pages, local addresses and unlisted verifier names", async () => {
  const helper = source.slice(source.indexOf("async function verifyChromeProxyPath("), source.indexOf("function writeSession("));
  const state = {
    browserProbeInProgress: false, instanceId: 1, CHROME_PROBE_TIMEOUT_MS: 1000,
    mkdtempSync: () => "mock-profile", join: (...parts) => parts.join("/"), tmpdir: () => "mock",
    rmSync: () => {}, isPublicExitIp: value => value === "8.8.8.8",
    classifyNetworkError: error => error.category || error.message,
    execFileAsync: async (_exe, args) => {
      assert.ok(args.includes("--proxy-server=http://127.0.0.1:9001"));
      assert.ok(args.includes("--proxy-bypass-list=<-loopback>"));
      assert.ok(args.includes("--force-webrtc-ip-handling-policy=disable_non_proxied_udp"));
      return { stdout: state.payload };
    },
  };
  vm.createContext(state);
  vm.runInContext(helper + "\nthis.verify = verifyChromeProxyPath;", state);
  state.payload = '<html><body><p>8.8.8.8</p></body></html>';
  await assert.rejects(state.verify("chrome.exe", 9001, "ifconfig_text"), /verifier_unavailable/);
  state.payload = '<html><body><pre>{"ip":"127.0.0.1"}</pre></body></html>';
  await assert.rejects(state.verify("chrome.exe", 9001, "ipapi_json"), /browser_probe_invalid_response/);
  await assert.rejects(state.verify("chrome.exe", 9001, "unknown"), /browser_probe_invalid_response/);
  assert.equal(state.browserProbeInProgress, false);
});
