import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("./browser-session.mjs", import.meta.url), "utf8");
const probeStart = source.indexOf("async function verifyLocalRelay(localPort)");
const probeEnd = source.indexOf("async function checkIpThroughPort(", probeStart);
assert.ok(probeStart >= 0 && probeEnd > probeStart, "local relay probe must exist");
const probeSource = source.slice(probeStart, probeEnd);

function probeHarness(createConnection, { relayTimeout = 5, retryDelay = 0 } = {}) {
  const context = {
    createConnection,
    setTimeout,
    clearTimeout,
    LOCAL_RELAY_PROBE_TIMEOUT_MS: relayTimeout,
    LOCAL_RELAY_PROBE_RETRY_DELAY_MS: retryDelay,
  };
  vm.createContext(context);
  vm.runInContext(
    `${probeSource}\nthis.verifyRelay = verifyLocalRelay;`,
    context,
  );
  return context;
}

function fakeSocket(emit) {
  const socket = new EventEmitter();
  socket.destroy = () => {};
  if (emit) queueMicrotask(() => emit(socket));
  return socket;
}

test("local relay probe retries one transient connection error", async () => {
  let attempts = 0;
  const context = probeHarness(() => {
    attempts++;
    return fakeSocket(socket => {
      if (attempts === 1) socket.emit("error", Object.assign(new Error("refused"), { code: "ECONNREFUSED" }));
      else socket.emit("connect");
    });
  });
  await context.verifyRelay(9000);
  assert.equal(attempts, 2);
});

test("persistent local relay failure is classified as a relay outage", async () => {
  let attempts = 0;
  const context = probeHarness(() => {
    attempts++;
    return fakeSocket(socket => socket.emit("error", Object.assign(new Error("refused"), { code: "ECONNREFUSED" })));
  });

  await assert.rejects(context.verifyRelay(9000), error => {
    assert.equal(error.category, "local_relay_down");
    assert.equal(error.stage, "relay");
    return true;
  });
  assert.equal(attempts, 2);
});

test("local relay timeout is distinguished from a refused connection", async () => {
  let attempts = 0;
  const context = probeHarness(() => {
    attempts++;
    return fakeSocket();
  }, { relayTimeout: 2, retryDelay: 0 });

  await assert.rejects(context.verifyRelay(9000), error => {
    assert.equal(error.category, "local_relay_down");
    assert.equal(error.stage, "relay_timeout");
    return true;
  });
  assert.equal(attempts, 2);
});
