import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";

const runnerSource = readFileSync(new URL("./browser-runner.mjs", import.meta.url), "utf8");
const runnerStart = runnerSource.indexOf("const H2ADS_ERROR_CATEGORIES");
const runnerEnd = runnerSource.indexOf("async function verifyLocalRelay", runnerStart);
assert.ok(runnerStart >= 0 && runnerEnd > runnerStart, "runner error classifier must exist");
const runnerContext = vm.createContext({});
vm.runInContext(`${runnerSource.slice(runnerStart, runnerEnd)}\nthis.classify = classifyRelayError;`, runnerContext);

const sessionSource = readFileSync(new URL("./browser-session.mjs", import.meta.url), "utf8");
const sessionStart = sessionSource.indexOf("function explicitNetworkErrorCategory");
const sessionEnd = sessionSource.indexOf("async function verifyLocalRelay", sessionStart);
assert.ok(sessionStart >= 0 && sessionEnd > sessionStart, "session error classifier must exist");
const sessionContext = vm.createContext({});
vm.runInContext(
  `const H2ADS_ERROR_CATEGORIES = new Set(["proxy_connect_denied", "proxy_auth_407", "verifier_unavailable"]);\n${sessionSource.slice(sessionStart, sessionEnd)}\nthis.classify = classifyNetworkError;`,
  sessionContext,
);

test("generic verifier 403 responses stay separate from proxy CONNECT denials", () => {
  assert.equal(runnerContext.classify({ message: "curl: (22) HTTP error 403" }).category, "verifier_unavailable");
  assert.equal(runnerContext.classify({ message: "tunnel connection failed: 403" }).category, "proxy_connect_denied");
  assert.equal(sessionContext.classify({ message: "curl: (22) HTTP error 403" }), "verifier_unavailable");
  assert.equal(sessionContext.classify({ message: "tunnel connection failed: 403" }), "proxy_connect_denied");
  assert.equal(sessionContext.classify({ message: "proxy connection refused" }), "proxy_connection_refused");
  assert.equal(sessionContext.classify({ message: "curl: (28) Operation timed out" }), "verifier_unavailable");
});

test("curl command echo is not evidence of a local relay failure", () => {
  const command = 'Command failed: curl.exe --proxy http://127.0.0.1:9000 https://example.invalid/ip';
  assert.equal(sessionContext.classify({ message: command + "\n", stderr: "curl: (28) Operation timed out" }), "verifier_unavailable");
  assert.equal(sessionContext.classify({ message: command + "\ncurl: (28) Operation timed out" }), "verifier_unavailable");
  assert.equal(sessionContext.classify({ message: command, stderr: "curl: (7) Failed to connect to 127.0.0.1 port 9000: Connection refused" }), "local_relay_down");
  assert.equal(sessionContext.classify({ message: command, stderr: "curl: (56) CONNECT tunnel failed, response 407" }), "proxy_auth_407");
});

test("preparation distinguishes verifier failures from actual relay and authentication errors", () => {
  const command = 'Command failed: curl.exe --proxy http://127.0.0.1:9000 https://example.invalid/ip';
  assert.equal(runnerContext.classify({ message: command + "\n", stderr: "curl: (28) Operation timed out" }).category, "verifier_unavailable");
  assert.equal(runnerContext.classify({ message: command + "\ncurl: (28) Operation timed out" }).category, "verifier_unavailable");
  assert.equal(runnerContext.classify({ message: command + "\r\ncurl: (22) HTTP error 403" }).category, "verifier_unavailable");
  assert.equal(runnerContext.classify({ message: command, stderr: "curl: (7) Failed to connect to 127.0.0.1 port 9000: Connection refused" }).category, "local_relay_down");
  assert.equal(runnerContext.classify({ message: command, stderr: "curl: (56) CONNECT tunnel failed, response 407" }).category, "proxy_auth_407");
  assert.equal(runnerContext.classify({ message: "local_relay_down", category: "local_relay_down", stage: "relay" }).category, "local_relay_down");
});
