import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("./browser-session.mjs", import.meta.url), "utf8");
const slice = (start, end) => {
  const a = source.indexOf(start);
  const b = source.indexOf(end, a);
  assert.ok(a >= 0 && b > a, `missing source section ${start}`);
  return source.slice(a, b);
};

function probeHarness(run) {
  const removed = [];
  const state = {
    browserProbeInProgress: false,
    instanceId: 7,
    tmpdir: () => "C:/Temp",
    join: (...parts) => parts.join("/"),
    mkdtempSync: (prefix) => `${prefix}profile`,
    rmSync: (path) => removed.push(path),
    isPublicExitIp: (ip) => ["8.8.8.8", "1.1.1.1", "9.9.9.9"].includes(ip),
    classifyNetworkError: (error, fallback) => error?.category || fallback,
    healthDispatches: 0,
    dispatchHealthTasks: () => { state.healthDispatches += 1; },
    execFileAsync: run,
  };
  vm.createContext(state);
  vm.runInContext(slice("async function verifyChromeProxyPath", "function writeSession") + "\nthis.verify = verifyChromeProxyPath;", state);
  return { state, removed };
}

test("Chrome dump-dom ERR_TUNNEL_CONNECTION_FAILED exit 0 is a staged proxy fault, not verifier_unavailable", async () => {
  let calls = 0;
  const { state, removed } = probeHarness(async () => {
    calls += 1;
    return { stdout: "<html><body>net::ERR_TUNNEL_CONNECTION_FAILED user=secret password=secret</body></html>" };
  });
  await assert.rejects(state.verify("chrome.exe", 9123), (error) => {
    assert.equal(error.category, "proxy_connect_denied");
    assert.equal(error.stage, "chrome_probe");
    assert.doesNotMatch(error.message, /secret/);
    return true;
  });
  assert.equal(calls, 1);
  assert.equal(state.browserProbeInProgress, false);
  assert.equal(removed.length, 1);
});

test("Chrome verifier falls back through the same loopback proxy within bounded endpoint timeouts", async () => {
  const calls = [];
  const { state, removed } = probeHarness(async (_executable, args, options) => {
    calls.push({ args, options });
    if (calls.length === 1) throw new Error("net::ERR_TIMED_OUT");
    return { stdout: '<html><body>{"ip":"8.8.8.8"}</body></html>' };
  });
  assert.equal(await state.verify("chrome.exe", 9123), "8.8.8.8");
  assert.equal(calls.length, 2);
  assert.match(calls[0].args.at(-1), /api\.ipify\.org/);
  assert.match(calls[1].args.at(-1), /ipapi\.co/);
  for (const call of calls) {
    assert.ok(call.options.timeout > 0 && call.options.timeout <= 35_000);
    assert.ok(call.args.includes("--proxy-server=http://127.0.0.1:9123"));
    assert.equal(call.args.at(-2), "--dump-dom");
  }
  assert.equal(state.browserProbeInProgress, false);
  assert.equal(removed.length, 1);
});

test("invalid public IP from Chrome remains fail-closed and does not fall through", async () => {
  let calls = 0;
  const { state, removed } = probeHarness(async () => {
    calls += 1;
    return { stdout: '{"ip":"127.0.0.1"}' };
  });
  await assert.rejects(state.verify("chrome.exe", 9123), (error) => {
    assert.equal(error.category, "browser_probe_invalid_response");
    assert.equal(error.stage, "chrome_probe");
    return true;
  });
  assert.equal(calls, 1);
  assert.equal(state.browserProbeInProgress, false);
  assert.equal(removed.length, 1);
});

function manualSwapHarness({ candidateError, browserMissing = false, confirmationError } = {}) {
  const events = [];
  const oldBackend = { port: 8000 };
  const state = {
    events,
    rotationInProgress: false,
    ipCheckInProgress: false,
    killSwitchCheckInProgress: false,
    browserProbeInProgress: false,
    browserExitHandled: false,
    browser: { exitCode: null },
    proxy: { host: "old.example", port: 3128, username: "u", password: "p", protocol: "http", proxyMode: "fixed" },
    backendRelay: oldBackend,
    frontRelay: { port: 7999 },
    activeBackendPort: 8000,
    networkSuspended: false,
    sessionLockedIp: "8.8.8.8",
    sessionIpChanged: false,
    lastReportedIp: "8.8.8.8",
    instanceId: 9,
    rotationMinutes: null,
    getProxyMode: (route) => route?.proxyMode === "rotating" ? "rotating" : "fixed",
    normalizeRotationMinutes: (value) => Number.isInteger(Number(value)) && Number(value) >= 1 ? Number(value) : null,
    configureProxyRotationTimer: () => {},
    createBackendRelay: () => ({ port: 8001, listen: async () => events.push("candidate-listening") }),
    checkIpThroughPort: async () => {
      if (candidateError) throw Object.assign(new Error(candidateError), { category: candidateError });
      return "1.1.1.1";
    },
    chromeExecutable: () => browserMissing ? undefined : "chrome.exe",
    verifyChromeProxyPath: async () => "1.1.1.1",
    suspendProxyTraffic: async () => { events.push("suspended"); state.networkSuspended = true; state.activeBackendPort = undefined; },
    checkIp: async () => "1.1.1.1",
    writeSession: (row) => events.push(row),
    post: async (route, body) => {
      events.push({ route, body });
      if (route.endsWith("/confirm") && confirmationError) throw new Error(confirmationError);
      if (route.endsWith("/reject") && confirmationError) throw new Error(confirmationError);
    },
    syncPanelOpening: async () => {},
    closeRelay: async () => events.push("closed-candidate"),
    classifyNetworkError: (error) => error?.category || error?.message || "proxy_path_unverified",
  };
  vm.createContext(state);
  vm.runInContext(slice("async function applyVerifiedManualProxySwap(next)", "async function syncCurrentProxyCredential") + "\nthis.apply = applyVerifiedManualProxySwap;", state);
  return { state, events, next: { ...state.proxy, host: "new.example", activationPoolId: 55 } };
}

test("failed staged candidate is rejected before close while old route remains active", async () => {
  const { state, next } = manualSwapHarness({ candidateError: "proxy_connect_denied" });
  await state.apply(next);
  const rejectIndex = state.events.findIndex((event) => event?.route?.endsWith("/reject"));
  const closeIndex = state.events.indexOf("closed-candidate");
  assert.ok(rejectIndex >= 0);
  assert.ok(closeIndex > rejectIndex);
  assert.equal(state.events[rejectIndex].body.activationPoolId, 55);
  assert.equal(state.events[rejectIndex].body.errorCategory, "proxy_connect_denied");
  assert.equal(state.proxy.host, "old.example");
  assert.equal(state.activeBackendPort, 8000);
});

test("browser-not-found candidate failure never rejects or changes the old route", async () => {
  const { state, next } = manualSwapHarness({ browserMissing: true });
  await state.apply(next);
  assert.ok(!state.events.some((event) => event?.route?.endsWith("/reject")));
  assert.equal(state.proxy.host, "old.example");
  assert.equal(state.activeBackendPort, 8000);
});

test("panel confirmation failure never rejects a candidate or promotes it", async () => {
  const { state, next } = manualSwapHarness({ confirmationError: "panel_http_409" });
  await state.apply(next);
  assert.ok(state.events.some((event) => event?.route?.endsWith("/confirm")));
  assert.ok(!state.events.some((event) => event?.route?.endsWith("/reject")));
  assert.equal(state.proxy.host, "old.example");
  assert.equal(state.activeBackendPort, 8000);
});

test("rejection HTTP failure persists a bounded pending record without discarding old route", async () => {
  const { state, next } = manualSwapHarness({ candidateError: "proxy_connect_denied", confirmationError: "panel_http_503" });
  await state.apply(next);
  const pending = state.events.find((event) => event?.pendingCandidateRejection?.activationPoolId === 55);
  assert.ok(pending);
  assert.equal(pending.pendingCandidateRejection.errorCategory, "proxy_connect_denied");
  assert.ok(pending.pendingCandidateRejection.nextRetryAt > Date.now());
  assert.equal(state.proxy.host, "old.example");
  assert.equal(state.activeBackendPort, 8000);
});

function schedulerHarness() {
  const state = {
    HEALTH_TASK_ORDER: ["ip", "kill_switch", "browser_probe"],
    healthTaskQueue: new Map(),
    healthTaskActive: new Set(),
    healthTaskDispatchInProgress: false,
    healthTaskRoundRobinCursor: 0,
    healthTaskSchedulerStopped: false,
    browserExitHandled: false,
    events: [],
    reportObservedIp: async () => state.run("ip"),
    enforceKillSwitch: async () => state.run("kill_switch"),
    probeBrowserProxyHealth: async () => state.run("browser_probe"),
    writeSession: () => {},
    classifyNetworkError: () => "proxy_path_unverified",
    active: 0,
    maximum: 0,
    blocked: false,
    async run(kind) {
      if (state.blocked) return false;
      state.active += 1;
      state.maximum = Math.max(state.maximum, state.active);
      state.events.push(kind);
      await Promise.resolve();
      state.active -= 1;
      return true;
    },
  };
  vm.createContext(state);
  vm.runInContext(slice("function enqueueHealthTask", "// A local relay"), state);
  return state;
}

test("health task queue deduplicates, serializes and releases after a blocked operation", async () => {
  const state = schedulerHarness();
  state.enqueueHealthTask("ip");
  state.enqueueHealthTask("ip");
  state.enqueueHealthTask("kill_switch");
  state.enqueueHealthTask("browser_probe");
  await new Promise((resolve) => setImmediate(resolve));
  await state.dispatchHealthTasks();
  assert.equal(state.maximum, 1);
  assert.deepEqual(state.events, ["ip", "kill_switch", "browser_probe"]);

  state.events.length = 0;
  state.blocked = true;
  state.enqueueHealthTask("ip");
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(state.healthTaskQueue.has("ip"));
  state.blocked = false;
  await state.dispatchHealthTasks();
  assert.ok(!state.healthTaskQueue.has("ip"));

  state.healthTaskSchedulerStopped = true;
  state.enqueueHealthTask("kill_switch");
  assert.ok(!state.healthTaskQueue.has("kill_switch"));
});


test("generic Chrome endpoint timeout and name resolution errors stay verifier_unavailable", async () => {
  for (const diagnostic of ["net::ERR_TIMED_OUT", "net::ERR_NAME_NOT_RESOLVED"]) {
    let calls = 0;
    const { state, removed } = probeHarness(async () => {
      calls += 1;
      return { stdout: `<html><body>${diagnostic}</body></html>` };
    });
    await assert.rejects(state.verify("chrome.exe", 9123), (error) => {
      assert.equal(error.category, "verifier_unavailable");
      assert.equal(error.stage, "chrome_probe");
      assert.doesNotMatch(error.message, /ERR_PROXY|secret|<html>/i);
      return true;
    });
    assert.equal(calls, 3);
    assert.equal(removed.length, 1);
    assert.equal(state.healthDispatches, 1);
  }
});

test("Chrome dump-dom authentication failure is controlled and sanitized", async () => {
  const { state, removed } = probeHarness(async () => ({
    stdout: "<html><body>ERR_PROXY_AUTH_REQUESTED user=admin password=top-secret</body></html>",
    stderr: "credentials admin:top-secret",
  }));
  await assert.rejects(state.verify("chrome.exe", 9123), (error) => {
    assert.equal(error.category, "proxy_auth_407");
    assert.equal(error.stage, "chrome_probe");
    assert.doesNotMatch(error.message, /admin|top-secret|<html>/i);
    return true;
  });
  assert.equal(removed.length, 1);
});

test("all Chrome verifier endpoints remain on one temporary profile within the 35 second budget", async () => {
  const calls = [];
  const { state, removed } = probeHarness(async (_executable, args, options) => {
    calls.push({ args, options });
    return { stdout: "<html><body>net::ERR_CONNECTION_TIMED_OUT</body></html>" };
  });
  await assert.rejects(state.verify("chrome.exe", 9123), /verifier_unavailable/);
  assert.equal(calls.length, 3);
  assert.deepEqual(calls.map(({ args }) => args.at(-1)), [
    "https://api.ipify.org?format=json",
    "https://ipapi.co/json/",
    "https://www.cloudflare.com/cdn-cgi/trace",
  ]);
  assert.equal(new Set(calls.map(({ args }) => args.find((arg) => arg.startsWith("--user-data-dir=")))).size, 1);
  assert.ok(calls.every(({ args }) => args.includes("--proxy-server=http://127.0.0.1:9123")));
  assert.ok(calls.reduce((sum, { options }) => sum + options.timeout, 0) <= 35_000);
  assert.equal(removed.length, 1);
});

test("initial Chrome path fault suspends traffic and requests bounded automatic failover", async () => {
  const events = [];
  const state = {
    browserExitHandled: false,
    browser: { exitCode: null },
    relayPort: 9123,
    verifyChromeProxyPath: async () => {
      throw Object.assign(new Error("proxy_connect_denied"), { category: "proxy_connect_denied", stage: "chrome_probe" });
    },
    classifyNetworkError: (error) => error?.category || error?.message || "verifier_unavailable",
    writeSession: (row) => events.push(row),
    suspendProxyTraffic: async (reason) => events.push(`suspend:${reason.category}`),
    requestAutomaticFailover: async (category) => events.push(`failover:${category}`),
    reportRuntimeTelemetry: (category) => events.push(`telemetry:${category}`),
  };
  vm.createContext(state);
  vm.runInContext(slice("async function verifyChromeProxyAfterLaunch", "// A local relay") + "\nthis.verifyAfter = verifyChromeProxyAfterLaunch;", state);
  await state.verifyAfter("chrome.exe");
  assert.equal(state.browser.exitCode, null);
  assert.ok(events.includes("suspend:proxy_connect_denied"));
  assert.ok(events.includes("failover:proxy_connect_denied"));
  assert.equal(events.find((row) => row.browserProxyFailureStage)?.browserProxyFailureStage, "chrome_probe");
});

function rejectionHarness(postImpl) {
  const events = [];
  const state = {
    pendingCandidateRejection: null,
    staleCandidateActivationIds: new Set(),
    instanceId: 7,
    post: postImpl,
    writeSession: (row) => events.push(row),
    requestAutomaticFailover: async (category, options) => events.push({ failover: category, options }),
  };
  vm.createContext(state);
  vm.runInContext(slice("function rememberPendingCandidateRejection", "// An explicit operator proxy replacement") +
    "\nthis.sendReject = sendCandidateRejection; this.flushReject = flushPendingCandidateRejection;", state);
  return { state, events };
}

test("successful candidate rejection ACK asks for the next route without touching the active route", async () => {
  const calls = [];
  const { state, events } = rejectionHarness(async (route, body) => calls.push({ route, body }));
  const result = await state.sendReject({ activationPoolId: 55, errorCategory: "proxy_connect_denied", attempts: 0, nextRetryAt: 0 });
  assert.equal(result, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].route, "/api/h2ads/worker/proxy/7/reject");
  assert.equal(calls[0].body.activationPoolId, 55);
  assert.equal(calls[0].body.errorCategory, "proxy_connect_denied");
  assert.equal(state.pendingCandidateRejection, null);
  assert.equal(events.at(-1).failover, "proxy_connect_denied");
  assert.equal(events.at(-1).options.immediate, true);
});

test("401 and 426 rejection failures remain pending for the five-second timer and then flush once", async () => {
  for (const status of [401, 426]) {
    let calls = 0;
    const { state } = rejectionHarness(async () => {
      calls += 1;
      if (calls === 1) throw new Error(`panel_http_${status}`);
    });
    assert.equal(await state.sendReject({ activationPoolId: 55, errorCategory: "proxy_connect_denied", attempts: 0, nextRetryAt: 0 }), false);
    assert.equal(calls, 1);
    assert.equal(state.pendingCandidateRejection.attempts, 1);
    assert.ok(state.pendingCandidateRejection.nextRetryAt >= Date.now() + 4_000);
    state.pendingCandidateRejection.nextRetryAt = 0;
    assert.equal(await state.flushReject(), true);
    assert.equal(calls, 2);
    assert.equal(state.pendingCandidateRejection, null);
  }
});

test("stale 409 clears only the old pending rejection and never loops", async () => {
  const { state, events } = rejectionHarness(async () => { throw new Error("panel_http_409"); });
  state.pendingCandidateRejection = { activationPoolId: 54, errorCategory: "proxy_dns_failed", attempts: 4, nextRetryAt: 0 };
  assert.equal(await state.sendReject({ activationPoolId: 55, errorCategory: "proxy_connect_denied", attempts: 0, nextRetryAt: 0 }), false);
  assert.equal(state.pendingCandidateRejection, null);
  assert.ok(state.staleCandidateActivationIds.has(55));
  assert.equal(events.at(-1).pendingCandidateRejectionStatus, "stale");
  assert.equal(await state.flushReject(), false);
});

test("automatic failover resolves reentrant requests serially, at most three times per call, and honors the thirty-second throttle", async () => {
  let active = 0;
  let maximum = 0;
  let calls = 0;
  const state = {
    browserExitHandled: false,
    browser: { exitCode: null },
    panelUrl: "https://panel.example",
    instanceId: 7,
    headers: () => ({}),
    AbortSignal,
    panelFailure: () => {},
    fetch: async () => {
      active += 1;
      maximum = Math.max(maximum, active);
      calls += 1;
      await Promise.resolve();
      active -= 1;
      return { ok: true, json: async () => ({ status: "preparing" }) };
    },
    syncCurrentProxyCredential: async () => state.request("proxy_connect_denied", { immediate: true }),
  };
  vm.createContext(state);
  vm.runInContext(slice("async function requestAutomaticFailover", "function candidateRejectionCategory") +
    "\nthis.request = requestAutomaticFailover;", state);
  await state.request("proxy_connect_denied", { immediate: true });
  assert.equal(calls, 3);
  assert.equal(maximum, 1);
  assert.equal(state.request.inProgress, false);
  assert.equal(state.pendingCandidateRetry, true);
  await state.request("proxy_connect_denied");
  assert.equal(calls, 3);
  state.browserExitHandled = true;
  await state.request("proxy_connect_denied", { immediate: true });
  assert.equal(calls, 3);
});

test("health dispatcher returns a boolean and is inert after timers stop", async () => {
  const state = schedulerHarness();
  state.healthTaskQueue.set("ip", { queuedAt: Date.now() });
  assert.equal(await state.dispatchHealthTasks(), true);
  state.healthTaskSchedulerStopped = true;
  assert.equal(await state.dispatchHealthTasks(), false);
  state.enqueueHealthTask("kill_switch");
  assert.equal(state.healthTaskQueue.size, 0);
});

test("IP verifier failures record fresh session metadata while a successful curl check preserves Chrome failure state", async () => {
  const records = [];
  const session = { browserHealthFailureCategory: "proxy_connect_denied", networkFailureCategory: "proxy_connect_denied" };
  const state = {
    browser: { exitCode: null },
    browserExitHandled: false,
    relayPort: 9000,
    rotationInProgress: false,
    ipCheckInProgress: false,
    killSwitchCheckInProgress: false,
    browserProbeInProgress: false,
    proxySyncInProgress: false,
    networkSuspended: false,
    sessionLockedIp: "8.8.8.8",
    sessionIpChanged: false,
    lastReportedIp: "8.8.8.8",
    instanceId: 7,
    consecutiveNetworkFailures: 0,
    lastNetworkFailureCategory: null,
    recoveryAttemptCount: 0,
    nextVerifierRetryAt: 0,
    TRANSIENT_FAILURE_THRESHOLD: 2,
    registerNetworkFailure: () => 1,
    isImmediateFailClosedCategory: () => false,
    writeSession: (row) => { Object.assign(session, row); records.push(row); },
    reportRuntimeTelemetry: () => {},
    classifyNetworkError: (error) => error?.category || error?.message || "verifier_unavailable",
    checkIp: async () => { throw Object.assign(new Error("verifier_unavailable"), { category: "verifier_unavailable" }); },
    post: async () => {},
    panelFailure: () => {},
    dispatchHealthTasks: () => {},
  };
  vm.createContext(state);
  vm.runInContext(source.slice(source.indexOf("async function reportObservedIp()"), source.indexOf("function escapeHtml(")) +
    "\nthis.report = reportObservedIp;", state);
  await state.report();
  const failure = records.at(-1);
  assert.equal(failure.sessionFailure, true);
  assert.equal(failure.sessionFailureCategory, "verifier_unavailable");
  assert.equal(failure.sessionLastCheckedAt, failure.lastIpCheckedAt);
  state.checkIp = async () => "8.8.8.8";
  await state.report();
  assert.equal(session.browserHealthFailureCategory, "proxy_connect_denied");
  assert.equal(session.networkFailureCategory, "proxy_connect_denied");
});


test("candidate process failure keeps the pending activation and active route untouched", async () => {
  const { state, next } = manualSwapHarness();
  state.createBackendRelay = () => ({
    port: 8001,
    listen: async () => { throw Object.assign(new Error("candidate process closed"), { code: "EPIPE" }); },
  });
  await state.apply(next);
  assert.ok(!state.events.some((event) => event?.route?.endsWith("/reject")));
  assert.equal(state.proxy.host, "old.example");
  assert.equal(state.activeBackendPort, 8000);
});

test("valid Chrome IP data containing AS40700 is not mistaken for HTTP proxy authentication", async () => {
  const { state } = probeHarness(async () => ({ stdout: '{"ip":"8.8.8.8","asn":"AS40700"}' }));
  assert.equal(await state.verify("chrome.exe", 9123), "8.8.8.8");
});

test("explicit HTTP ERROR 407 remains a staged proxy authentication failure", async () => {
  const { state } = probeHarness(async () => ({ stdout: '<html><body>HTTP ERROR 407</body></html>' }));
  await assert.rejects(state.verify("chrome.exe", 9123), (error) => {
    assert.equal(error.category, "proxy_auth_407");
    assert.equal(error.stage, "chrome_probe");
    return true;
  });
});

test("unverified candidate rejection keeps its true category and requests the next candidate after ACK", async () => {
  const calls = [];
  const { state, events } = rejectionHarness(async (route, body) => calls.push({ route, body }));
  assert.equal(await state.sendReject({ activationPoolId: 55, errorCategory: "verifier_unavailable", attempts: 0, nextRetryAt: 0 }), true);
  assert.equal(calls[0].body.errorCategory, "verifier_unavailable");
  assert.equal(events.at(-1).failover, "proxy_path_unverified");
  assert.equal(events.at(-1).options.immediate, true);
});

test("Chrome executable spawn failures remain local errors and never become candidate proxy rejections", async () => {
  for (const code of ["ENOENT", "EACCES", "ENOMEM"]) {
    let calls = 0;
    const { state } = probeHarness(async () => {
      calls += 1;
      throw Object.assign(new Error(`spawn chrome.exe ${code}`), { code });
    });
    await assert.rejects(state.verify("chrome.exe", 9123), error => {
      assert.equal(error.category, "browser_not_found");
      assert.equal(error.stage, "chrome_probe");
      return true;
    });
    assert.equal(calls, 1);
    const swap = manualSwapHarness({ candidateError: "browser_not_found" });
    await swap.state.apply(swap.next);
    assert.ok(!swap.events.some(event => event?.route?.endsWith("/reject")));
    assert.equal(swap.state.proxy.host, "old.example");
  }
});
