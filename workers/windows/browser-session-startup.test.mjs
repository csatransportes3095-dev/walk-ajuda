import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import vm from "node:vm";
import { readFileSync } from "node:fs";
const source = readFileSync(new URL("./browser-session.mjs", import.meta.url), "utf8");
const start = source.indexOf("function waitForBrowserStartup(");
const end = source.indexOf("async function run()", start);
assert.ok(start >= 0 && end > start);
const sandbox = { setTimeout, clearTimeout };
vm.createContext(sandbox);
vm.runInContext(source.slice(start, end) + "\nthis.wait = waitForBrowserStartup;", sandbox);
function child() {
  return Object.assign(new EventEmitter(), { pid: 123, exitCode: null, signalCode: null });
}
test("browser startup confirmation waits for spawn and survival window", async () => {
  const proc = child();
  let confirmed = false;
  const pending = sandbox.wait(proc, 2).then(() => { confirmed = true; });
  assert.equal(confirmed, false);
  proc.emit("spawn");
  assert.equal(confirmed, false);
  await pending;
  assert.equal(confirmed, true);
  assert.equal(proc.listenerCount("exit"), 0);
});
test("spawn errors and early exit never confirm startup", async () => {
  const proc = child();
  const failure = sandbox.wait(proc, 5);
  proc.emit("error", new Error("ENOENT"));
  await assert.rejects(failure, /browser_spawn_failed/);
  const early = child();
  const closed = sandbox.wait(early, 5);
  early.emit("spawn");
  early.exitCode = 0;
  early.emit("exit", 0, null);
  await assert.rejects(closed, /browser_exited_during_startup/);
});
test("launch keeps the security gate before spawn and confirms startup before panel ack", () => {
  const run = source.slice(source.indexOf("async function run()"));
  const authorize = run.indexOf("await authorizeVerifiedExit(await checkIpThroughPort(backendRelay.port),initial.observedIp)");
  const spawn = run.indexOf("browser = spawn(executable");
  const confirm = run.indexOf("await waitForBrowserStartup(browser)");
  const report = run.indexOf("await syncPanelOpening(initial.observedIp)");
  assert.ok(authorize >= 0 && spawn > authorize && confirm > spawn && report > confirm);
  assert.ok(!run.includes("clearPreviousBrowserTabs()"));
});
