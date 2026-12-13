import { randomUUID } from "node:crypto";
import { closeSync, existsSync, fsyncSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";

function parseJsonFile(filePath) {
  const value = JSON.parse(readFileSync(filePath, "utf8"));
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Session JSON must contain an object.");
  return value;
}

export function readJsonWithRecovery(primaryPath, recoveryPath) {
  if (!existsSync(primaryPath)) return existsSync(recoveryPath) ? parseJsonFile(recoveryPath) : {};
  try {
    return parseJsonFile(primaryPath);
  } catch (primaryError) {
    if (!existsSync(recoveryPath)) throw new Error("Primary session JSON is invalid and no recovery copy exists.", { cause: primaryError });
    try {
      return parseJsonFile(recoveryPath);
    } catch (recoveryError) {
      throw new AggregateError([primaryError, recoveryError], "Primary and recovery session JSON files are invalid.");
    }
  }
}

function writeAtomicFile(filePath, contents) {
  const temporaryPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
  let descriptor;
  try {
    descriptor = openSync(temporaryPath, "wx", 0o600);
    writeFileSync(descriptor, contents, { encoding: "utf8" });
    fsyncSync(descriptor);
    closeSync(descriptor);
    descriptor = undefined;
    renameSync(temporaryPath, filePath);
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
    try {
      unlinkSync(temporaryPath);
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
  }
}

export function writeJsonWithRecovery(primaryPath, recoveryPath, value) {
  const contents = JSON.stringify(value);
  if (typeof contents !== "string") throw new Error("Session state could not be serialized as JSON.");
  writeAtomicFile(primaryPath, contents);
  writeAtomicFile(recoveryPath, contents);
}
