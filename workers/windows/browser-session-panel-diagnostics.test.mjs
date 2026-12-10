import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("./browser-session.mjs", import.meta.url), "utf8");
const start = source.indexOf("async function reportRuntimeTelemetry(");
const end = source.indexOf("// Close CONNECT tunnels", start);
assert.ok(start >= 0 && end > start);
const harness = source.slice(start, end);

test("successful panel heartbeat does not erase a suspended relay diagnostic", async () => {
  const posts = [];
  const state = {
    lastTelemetryErrorCategory: "local_relay_down",
    runtimeTelemetryInProgress: false,
    panelSyncInProgress: false,
    browserExitHandled: false,
    browser: { exitCode: null },
    panelRuntimeConfirmed: true,
    openingCommandConfirmed: true,
    networkSuspended: true,
    frontRelay: {},
    activeBackendPort: undefined,
    lastReportedIp: null,
    initialObservedIp: null,
    instanceId: 1,
    post: async (_path, data) => { posts.push(data); },
    writeSession: () => {},
    panelFailure: error => { throw error; },
  };
  vm.createContext(state);
  vm.runInContext(harness + "\nthis.sync = syncPanelOpening; this.report = reportRuntimeTelemetry;", state);
  await state.sync();
  assert.equal(state.lastTelemetryErrorCategory, "local_relay_down");
  assert.equal(posts.at(-1).errorCategory, "local_relay_down");
  assert.equal(posts.at(-1).relayStatus, "suspended");
  assert.equal(posts.at(-1).proxyStatus, "suspended");
  // Simulate a separately completed path verification, not a panel heartbeat.
  state.networkSuspended = false;
  state.activeBackendPort = 9001;
  await state.report(null);
  await state.sync();
  assert.equal(posts.at(-1).errorCategory, null);
  assert.equal(posts.at(-1).relayStatus, "online");
});
