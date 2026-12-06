import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readJsonWithRecovery, writeJsonWithRecovery } from "./session-json-io.mjs";

function createPaths() {
  const directory = mkdtempSync(join(tmpdir(), "h2ads-session-json-"));
  return {
    directory,
    primaryPath: join(directory, "h2ads-browser-session.json"),
    recoveryPath: join(directory, "h2ads-browser-session.json.recovery"),
  };
}

test("writes a flushed primary JSON and a recovery copy", () => {
  const { directory, primaryPath, recoveryPath } = createPaths();
  try {
    const state = { instanceId: 7, networkState: "online" };
    writeJsonWithRecovery(primaryPath, recoveryPath, state);
    assert.deepEqual(JSON.parse(readFileSync(primaryPath, "utf8")), state);
    assert.deepEqual(JSON.parse(readFileSync(recoveryPath, "utf8")), state);
    assert.deepEqual(readJsonWithRecovery(primaryPath, recoveryPath), state);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("recovers a corrupt or missing primary file from the recovery copy", () => {
  const { directory, primaryPath, recoveryPath } = createPaths();
  try {
    const state = { instanceId: 9, networkState: "suspended" };
    writeJsonWithRecovery(primaryPath, recoveryPath, state);
    writeFileSync(primaryPath, "{", "utf8");
    assert.deepEqual(readJsonWithRecovery(primaryPath, recoveryPath), state);
    rmSync(primaryPath);
    assert.deepEqual(readJsonWithRecovery(primaryPath, recoveryPath), state);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("does not replace the recovery copy when the primary write fails", () => {
  const { directory, primaryPath, recoveryPath } = createPaths();
  try {
    writeFileSync(recoveryPath, JSON.stringify({ instanceId: 3 }), "utf8");
    assert.throws(() => writeJsonWithRecovery(join(directory, "missing", "session.json"), recoveryPath, { instanceId: 4 }));
    assert.deepEqual(JSON.parse(readFileSync(recoveryPath, "utf8")), { instanceId: 3 });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
