import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";

export type H2AdsWorkerComponentHashes = {
  agentScriptHash: string | null;
  runnerScriptHash: string | null;
  sessionScriptHash: string | null;
  sessionIoScriptHash: string | null;
};

export type H2AdsServedComponentHashes = {
  agentScriptHash: string;
  runnerScriptHash: string;
  sessionScriptHash: string;
  sessionIoScriptHash: string;
};

export type H2AdsWorkerRevisionStatus = "current" | "outdated" | "incomplete" | "unknown";

export const H2ADS_MIN_WORKER_VERSION = "1.4.6";

export async function getH2AdsServedComponentHashes(): Promise<H2AdsServedComponentHashes> {
  const workerDirectory = path.resolve(process.cwd(), "workers", "windows");
  const [agent, runner, session, sessionIo] = await Promise.all([
    readFile(path.join(workerDirectory, "H2AdsWorker.ps1")),
    readFile(path.join(workerDirectory, "browser-runner.mjs")),
    readFile(path.join(workerDirectory, "browser-session.mjs")),
    readFile(path.join(workerDirectory, "session-json-io.mjs")),
  ]);
  return {
    agentScriptHash: createHash("sha256").update(agent).digest("hex"),
    runnerScriptHash: createHash("sha256").update(runner).digest("hex"),
    sessionScriptHash: createHash("sha256").update(session).digest("hex"),
    sessionIoScriptHash: createHash("sha256").update(sessionIo).digest("hex"),
  };
}

export function areH2AdsWorkerComponentHashesCurrent(
  reported: H2AdsWorkerComponentHashes,
  served: H2AdsServedComponentHashes,
): boolean {
  return reported.agentScriptHash?.toLowerCase() === served.agentScriptHash &&
    reported.runnerScriptHash?.toLowerCase() === served.runnerScriptHash &&
  reported.sessionScriptHash?.toLowerCase() === served.sessionScriptHash &&
  reported.sessionIoScriptHash?.toLowerCase() === served.sessionIoScriptHash;
}

export function isH2AdsWorkerVersionAtLeast(version: string | null, minimum = H2ADS_MIN_WORKER_VERSION): boolean {
  if (!version || !/^\d+(?:\.\d+)*$/.test(version)) return false;
  const left = version.split(".").map(part => Number(part));
  const right = minimum.split(".").map(part => Number(part));
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const currentPart = Number.isFinite(left[index]) ? left[index] : 0;
    const minimumPart = Number.isFinite(right[index]) ? right[index] : 0;
    if (currentPart !== minimumPart) return currentPart > minimumPart;
  }
  return true;
}

export function getH2AdsWorkerRevisionStatus(
  version: string | null,
  reported: H2AdsWorkerComponentHashes,
  served: H2AdsServedComponentHashes,
): H2AdsWorkerRevisionStatus {
  if (!version) return "unknown";
  if (!isH2AdsWorkerVersionAtLeast(version)) return "outdated";
  const hashes = [reported.agentScriptHash, reported.runnerScriptHash, reported.sessionScriptHash, reported.sessionIoScriptHash];
  if (hashes.some(hash => hash === null)) return "incomplete";
  return areH2AdsWorkerComponentHashesCurrent(reported, served) ? "current" : "outdated";
}
