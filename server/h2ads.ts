import { beginH2AdsInstanceDeletion, assertH2AdsInstanceNotDeleting, getH2AdsDeletionRequest, finishH2AdsDeletionRequest } from "./h2adsDeletionState";
import { r2DeleteH2AdsInstanceSnapshotsVerified } from "./r2Storage";
import { deleteH2AdsIpHistory } from "./h2adsIpHistory";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { h2AdsBrowserWorkers, h2AdsGroups, h2AdsInstanceBrowserRuns, h2AdsInstanceNetworkProfiles, h2AdsInstanceProxyCredentials, h2AdsInstances, h2AdsInstanceWorkerAssignments, h2AdsProxyPendingActivations, h2AdsProxyPool, h2AdsWorkerBrowserCommands, h2AdsWorkerCommands, h2AdsWorkerPairingCodes, type H2AdsBrowserWorker, type H2AdsGroup, type H2AdsInstance, type H2AdsInstanceBrowserRun, type H2AdsInstanceNetworkProfile, type H2AdsInstanceWorkerAssignment } from "../drizzle/schema";
import { getDb } from "./db";
import { getH2AdsRuntimeDiagnostic, recordH2AdsDiagnosticBatch } from "./h2adsRuntimeDiagnostics";
import type { H2AdsRuntimeDiagnostic } from "../shared/h2adsRuntimeDiagnostics";
import { decryptH2AdsProxy } from "./h2adsProxySecurity";
import { H2ADS_REPREPARABLE_STATES, canRequestH2AdsPreparation, shouldWriteH2AdsBrowserCommandState, canRecoverH2AdsBrowserAfterBoot } from "./h2adsSessionStateGuards";
import { H2ADS_PREPARATION_RECOVERY_MS, isH2AdsPreparationStalled } from "../shared/h2adsOrderBrowserShortcut";
import { getH2AdsServedComponentHashes, getH2AdsWorkerRevisionStatus, type H2AdsWorkerComponentHashes } from "./h2adsWorkerRevision";

export type H2AdsDashboard = {
  groups: H2AdsGroup[];
  instances: H2AdsInstance[];
  networkProfiles: H2AdsInstanceNetworkProfile[];
  proxyCredentialStatuses: Array<{
    instanceId: number;
    updatedAt: Date;
    rotationMinutes: number | null;
    proxyMode: "fixed" | "rotating";
  }>;
  pendingProxyActivationInstanceIds: number[];
  browserWorkers: H2AdsBrowserWorkerSummary[];
  instanceWorkerAssignments: H2AdsInstanceWorkerAssignmentSummary[];
  instanceBrowserRuns: H2AdsInstanceBrowserRunSummary[];
};

export type H2AdsBrowserWorkerSummary = Omit<H2AdsBrowserWorker, "tokenHash" | "agentScriptHash" | "runnerScriptHash" | "sessionScriptHash" | "sessionIoScriptHash"> & { connectionStatus: "online" | "offline" | "revoked"; componentRevisionStatus: "current" | "outdated" | "incomplete" | "unknown" };
export type H2AdsInstanceWorkerAssignmentSummary = Pick<H2AdsInstanceWorkerAssignment, "instanceId" | "workerId" | "profileState" | "profileVersion" | "lastSnapshotAt" | "assignedAt" | "updatedAt">;
export type H2AdsInstanceBrowserRunSummary = Pick<
  H2AdsInstanceBrowserRun,
  "instanceId" | "workerId" | "state" | "relayStatus" | "chromeStatus" | "proxyStatus" |
  "observedIp" | "lastErrorCategory" | "preparedAt" | "lastChangedAt" | "telemetryAt"
> & { runtimeDiagnostic?: H2AdsRuntimeDiagnostic | null };
export const H2ADS_WORKER_ONLINE_WINDOW_MS = 70_000;

async function requireH2AdsDb() {
  const db = await getDb();
  if (!db) throw new Error("Banco indisponível para o H2 Ads.");
  return db;
}

function h2AdsSnapshotVersionFromKey(snapshotKey: string | null | undefined): number | null {
  const match = typeof snapshotKey === "string" ? snapshotKey.match(/\/v(\d+)-/i) : null;
  if (!match) return null;
  const version = Number(match[1]);
  return Number.isInteger(version) && version > 0 ? version : null;
}

function hasVerifiedH2AdsSnapshot(assignment: { snapshotKey?: string | null; integrityHash?: string | null; snapshotSizeBytes?: number | null }): boolean {
  return Boolean(
    assignment.snapshotKey &&
    assignment.integrityHash &&
    /^[a-f0-9]{64}$/i.test(assignment.integrityHash) &&
    assignment.snapshotSizeBytes &&
    assignment.snapshotSizeBytes > 0,
  );
}

async function repairH2AdsSnapshotProfileStates() {
  const db = await requireH2AdsDb();
  const rows = await db.select({
    id: h2AdsInstanceWorkerAssignments.id,
    profileState: h2AdsInstanceWorkerAssignments.profileState,
    profileVersion: h2AdsInstanceWorkerAssignments.profileVersion,
    snapshotKey: h2AdsInstanceWorkerAssignments.snapshotKey,
    integrityHash: h2AdsInstanceWorkerAssignments.integrityHash,
    snapshotSizeBytes: h2AdsInstanceWorkerAssignments.snapshotSizeBytes,
  }).from(h2AdsInstanceWorkerAssignments).where(eq(h2AdsInstanceWorkerAssignments.profileState, "local_only"));

  for (const assignment of rows) {
    if (!hasVerifiedH2AdsSnapshot(assignment)) continue;
    const snapshotVersion = h2AdsSnapshotVersionFromKey(assignment.snapshotKey);
    await db.update(h2AdsInstanceWorkerAssignments).set({
      profileState: "snapshot_ready",
      profileVersion: Math.max(assignment.profileVersion || 0, snapshotVersion || 0, 1),
      updatedAt: new Date(),
    }).where(eq(h2AdsInstanceWorkerAssignments.id, assignment.id));
  }
}

export async function listH2AdsDashboard(): Promise<H2AdsDashboard> {
  const db = await requireH2AdsDb();
  await repairH2AdsSnapshotProfileStates();
  const [groups, instances, networkProfiles, proxyCredentialStatuses, browserWorkers, instanceWorkerAssignments, instanceBrowserRuns, pendingProxyActivations, servedComponentHashes] = await Promise.all([
    db.select().from(h2AdsGroups).orderBy(asc(h2AdsGroups.sortOrder), asc(h2AdsGroups.id)),
    db.select().from(h2AdsInstances).orderBy(asc(h2AdsInstances.groupId), asc(h2AdsInstances.sortOrder), asc(h2AdsInstances.id)),
    db.select().from(h2AdsInstanceNetworkProfiles).orderBy(asc(h2AdsInstanceNetworkProfiles.instanceId)),
    db.select({ instanceId: h2AdsInstanceProxyCredentials.instanceId, updatedAt: h2AdsInstanceProxyCredentials.updatedAt, encryptedPayload: h2AdsInstanceProxyCredentials.encryptedPayload }).from(h2AdsInstanceProxyCredentials).orderBy(asc(h2AdsInstanceProxyCredentials.instanceId)),
    db.select({ id: h2AdsBrowserWorkers.id, workerKey: h2AdsBrowserWorkers.workerKey, name: h2AdsBrowserWorkers.name, operatingSystem: h2AdsBrowserWorkers.operatingSystem, status: h2AdsBrowserWorkers.status, capacity: h2AdsBrowserWorkers.capacity, computerName: h2AdsBrowserWorkers.computerName, agentVersion: h2AdsBrowserWorkers.agentVersion, agentScriptHash: h2AdsBrowserWorkers.agentScriptHash, runnerScriptHash: h2AdsBrowserWorkers.runnerScriptHash, sessionScriptHash: h2AdsBrowserWorkers.sessionScriptHash, sessionIoScriptHash: h2AdsBrowserWorkers.sessionIoScriptHash, lastSeenAt: h2AdsBrowserWorkers.lastSeenAt, revokedAt: h2AdsBrowserWorkers.revokedAt, createdAt: h2AdsBrowserWorkers.createdAt, updatedAt: h2AdsBrowserWorkers.updatedAt }).from(h2AdsBrowserWorkers).orderBy(asc(h2AdsBrowserWorkers.name), asc(h2AdsBrowserWorkers.id)),
    db.select({ instanceId: h2AdsInstanceWorkerAssignments.instanceId, workerId: h2AdsInstanceWorkerAssignments.workerId, profileState: h2AdsInstanceWorkerAssignments.profileState, profileVersion: h2AdsInstanceWorkerAssignments.profileVersion, lastSnapshotAt: h2AdsInstanceWorkerAssignments.lastSnapshotAt, assignedAt: h2AdsInstanceWorkerAssignments.assignedAt, updatedAt: h2AdsInstanceWorkerAssignments.updatedAt }).from(h2AdsInstanceWorkerAssignments).orderBy(asc(h2AdsInstanceWorkerAssignments.instanceId)),
    db.select({ instanceId: h2AdsInstanceBrowserRuns.instanceId, workerId: h2AdsInstanceBrowserRuns.workerId, state: h2AdsInstanceBrowserRuns.state, relayStatus: h2AdsInstanceBrowserRuns.relayStatus, chromeStatus: h2AdsInstanceBrowserRuns.chromeStatus, proxyStatus: h2AdsInstanceBrowserRuns.proxyStatus, observedIp: h2AdsInstanceBrowserRuns.observedIp, lastErrorCategory: h2AdsInstanceBrowserRuns.lastErrorCategory, preparedAt: h2AdsInstanceBrowserRuns.preparedAt, lastChangedAt: h2AdsInstanceBrowserRuns.lastChangedAt, telemetryAt: h2AdsInstanceBrowserRuns.telemetryAt }).from(h2AdsInstanceBrowserRuns).orderBy(asc(h2AdsInstanceBrowserRuns.instanceId)),
    db.select({ instanceId: h2AdsProxyPendingActivations.instanceId }).from(h2AdsProxyPendingActivations)
      .where(isNotNull(h2AdsProxyPendingActivations.validationResult))
      .orderBy(asc(h2AdsProxyPendingActivations.instanceId)),
    getH2AdsServedComponentHashes(),
  ]);
  const now = Date.now();
  return {
    groups,
    instances,
    networkProfiles,
    pendingProxyActivationInstanceIds: pendingProxyActivations.map(({ instanceId }) => instanceId),
proxyCredentialStatuses: proxyCredentialStatuses.map(({ encryptedPayload, ...credential }) => {
  try {
    const proxy = decryptH2AdsProxy(encryptedPayload);
    return { ...credential, rotationMinutes: proxy.rotationMinutes, proxyMode: proxy.proxyMode };
  } catch {
    return { ...credential, rotationMinutes: null, proxyMode: "fixed" as const };
  }
}),
    browserWorkers: browserWorkers.map(({ agentScriptHash, runnerScriptHash, sessionScriptHash, sessionIoScriptHash, ...worker }) => ({
      ...worker,
      connectionStatus: worker.status === "revoked" ? "revoked" : worker.lastSeenAt && now - worker.lastSeenAt.getTime() <= H2ADS_WORKER_ONLINE_WINDOW_MS ? "online" : "offline",
      componentRevisionStatus: getH2AdsWorkerRevisionStatus(worker.agentVersion, {
        agentScriptHash,
        runnerScriptHash,
        sessionScriptHash,
        sessionIoScriptHash,
      }, servedComponentHashes),
    })),
    instanceWorkerAssignments,
    instanceBrowserRuns: instanceBrowserRuns.map(run => ({ ...run, runtimeDiagnostic: run.state === "browser_open" && instanceWorkerAssignments.some(a => a.instanceId === run.instanceId && a.workerId === run.workerId) ? getH2AdsRuntimeDiagnostic(run.workerId, run.instanceId, now) : null })),
  };
}

export async function getH2AdsGroup(id: number): Promise<H2AdsGroup | undefined> {
  const db = await requireH2AdsDb();
  const rows = await db.select().from(h2AdsGroups).where(eq(h2AdsGroups.id, id)).limit(1);
  return rows[0];
}

export async function getH2AdsInstance(id: number): Promise<H2AdsInstance | undefined> {
  const db = await requireH2AdsDb();
  const rows = await db.select().from(h2AdsInstances).where(eq(h2AdsInstances.id, id)).limit(1);
  return rows[0];
}

export async function getH2AdsNetworkProfile(instanceId: number): Promise<H2AdsInstanceNetworkProfile | undefined> {
  const db = await requireH2AdsDb();
  const rows = await db.select().from(h2AdsInstanceNetworkProfiles).where(eq(h2AdsInstanceNetworkProfiles.instanceId, instanceId)).limit(1);
  return rows[0];
}

export async function createH2AdsGroup(input: Pick<H2AdsGroup, "name"> & Partial<Pick<H2AdsGroup, "description" | "status" | "cardColor" | "sortOrder">>): Promise<number> {
  const db = await requireH2AdsDb();
  const result = await db.insert(h2AdsGroups).values({
    name: input.name,
    description: input.description ?? null,
    status: input.status ?? "active",
    cardColor: input.cardColor ?? "#148CFF",
    sortOrder: input.sortOrder ?? 0,
  });
  return Number(result[0].insertId);
}

export async function updateH2AdsGroup(id: number, input: Partial<Pick<H2AdsGroup, "name" | "description" | "status" | "sortOrder">>): Promise<boolean> {
  const db = await requireH2AdsDb();
  if (Object.keys(input).length === 0) return false;
  const result = await db.update(h2AdsGroups).set(input).where(eq(h2AdsGroups.id, id));
  return Number(result[0].affectedRows) > 0;
}

export async function deleteH2AdsGroup(id: number): Promise<boolean> {
  const db = await requireH2AdsDb();
  const existing = await db.select({ id: h2AdsGroups.id }).from(h2AdsGroups).where(eq(h2AdsGroups.id, id)).limit(1);
  if (!existing[0]) return false;
  const child = await db.select({ id: h2AdsInstances.id }).from(h2AdsInstances).where(eq(h2AdsInstances.groupId, id)).limit(1);
  if (child[0]) throw new Error("Este grupo possui instâncias. Mova ou exclua as instâncias antes de apagar o grupo.");
  const deleted = await db.delete(h2AdsGroups).where(eq(h2AdsGroups.id, id));
  return Number(deleted[0].affectedRows) === 1;
}

export async function createH2AdsInstance(input: Pick<H2AdsInstance, "groupId" | "name"> & Partial<Pick<H2AdsInstance, "status" | "notes" | "sortOrder">>): Promise<number> {
  const db = await requireH2AdsDb();
  const result = await db.insert(h2AdsInstances).values({
    groupId: input.groupId,
    name: input.name,
    status: input.status ?? "draft",
    notes: input.notes ?? null,
    sortOrder: input.sortOrder ?? 0,
  });
  return Number(result[0].insertId);
}

export async function updateH2AdsInstance(id: number, input: Partial<Pick<H2AdsInstance, "groupId" | "name" | "status" | "notes" | "sortOrder">>): Promise<boolean> {
  const db = await requireH2AdsDb();
  if (Object.keys(input).length === 0) return false;
  const result = await db.update(h2AdsInstances).set(input).where(eq(h2AdsInstances.id, id));
  return Number(result[0].affectedRows) > 0;
}

export async function requestH2AdsInstancePermanentDeletion(id: number) {
  return beginH2AdsInstanceDeletion(id);
}

// Must only run after an authenticated Windows Worker confirms that local
// Chrome/profile/queue files have gone, or for a never-prepared instance.
export async function finalizeH2AdsInstancePermanentDeletion(id: number): Promise<boolean> {
  const request = await getH2AdsDeletionRequest(id);
  if (!request || request.state !== "local_removed") return false;
  await r2DeleteH2AdsInstanceSnapshotsVerified(id);
  await deleteH2AdsIpHistory(id);
  const db = await requireH2AdsDb();
  await db.transaction(async tx => {
    const found = await tx.execute(sql`SELECT id FROM h2ads_instance_deletion_requests
      WHERE instanceId = ${id} AND state = 'local_removed' FOR UPDATE`);
    if (!(found[0] as unknown as Array<{id:number}>)[0]) throw new Error("Exclusão ainda não confirmada pelo Worker.");
    await tx.delete(h2AdsWorkerBrowserCommands).where(eq(h2AdsWorkerBrowserCommands.instanceId,id));
    await tx.delete(h2AdsWorkerCommands).where(eq(h2AdsWorkerCommands.instanceId,id));
    await tx.delete(h2AdsProxyPendingActivations).where(eq(h2AdsProxyPendingActivations.instanceId, id));
    await tx.delete(h2AdsInstanceBrowserRuns).where(eq(h2AdsInstanceBrowserRuns.instanceId,id));
    await tx.delete(h2AdsInstanceWorkerAssignments).where(eq(h2AdsInstanceWorkerAssignments.instanceId,id));
    await tx.delete(h2AdsInstanceProxyCredentials).where(eq(h2AdsInstanceProxyCredentials.instanceId,id));
    await tx.delete(h2AdsInstanceNetworkProfiles).where(eq(h2AdsInstanceNetworkProfiles.instanceId,id));
    await tx.update(h2AdsProxyPool).set({status:"used",consumedAt:new Date(),assignedInstanceId:null})
      .where(eq(h2AdsProxyPool.assignedInstanceId,id));
    await tx.execute(sql`DELETE FROM h2ads_order_links WHERE instanceId = ${id}`);
    await tx.delete(h2AdsInstances).where(eq(h2AdsInstances.id,id));
    await tx.execute(sql`DELETE FROM h2ads_instance_deletion_requests WHERE instanceId = ${id}`);
  });
  return true;
}

export async function deleteH2AdsInstance(id: number): Promise<boolean> {
  const db = await requireH2AdsDb();
  const existing = await db.select({ id: h2AdsInstances.id }).from(h2AdsInstances).where(eq(h2AdsInstances.id, id)).limit(1);
  if (!existing[0]) return false;

  return db.transaction(async (tx) => {
    const run = await tx.select({ state: h2AdsInstanceBrowserRuns.state }).from(h2AdsInstanceBrowserRuns).where(eq(h2AdsInstanceBrowserRuns.instanceId, id)).limit(1);
    if (run[0]?.state === "browser_open") {
      throw new Error("Encerre o browser desta instância antes de excluí-la.");
    }

    // Remove somente dados pertencentes à instância escolhida. Worker e grupo permanecem intactos.
    await tx.delete(h2AdsWorkerBrowserCommands).where(eq(h2AdsWorkerBrowserCommands.instanceId, id));
    await tx.delete(h2AdsWorkerCommands).where(eq(h2AdsWorkerCommands.instanceId, id));
    await tx.delete(h2AdsProxyPendingActivations).where(eq(h2AdsProxyPendingActivations.instanceId, id));
    await tx.delete(h2AdsInstanceBrowserRuns).where(eq(h2AdsInstanceBrowserRuns.instanceId, id));
    await tx.delete(h2AdsInstanceWorkerAssignments).where(eq(h2AdsInstanceWorkerAssignments.instanceId, id));
    await tx.delete(h2AdsInstanceProxyCredentials).where(eq(h2AdsInstanceProxyCredentials.instanceId, id));
    await tx.delete(h2AdsInstanceNetworkProfiles).where(eq(h2AdsInstanceNetworkProfiles.instanceId, id));
    await tx.update(h2AdsProxyPool).set({ status: "used", consumedAt: new Date() }).where(and(eq(h2AdsProxyPool.assignedInstanceId, id), eq(h2AdsProxyPool.status, "assigned")));
    await tx.execute(sql`DELETE FROM h2ads_order_links WHERE instanceId = ${id}`);
    const deleted = await tx.delete(h2AdsInstances).where(eq(h2AdsInstances.id, id));
    return Number(deleted[0].affectedRows) === 1;
  });
}

export type H2AdsNetworkProfileInput = Partial<Pick<H2AdsInstanceNetworkProfile, "providerName" | "routeLabel" | "targetCountryCode" | "targetCity" | "expectedIsp" | "expectedAsn" | "setupStatus" | "healthStatus" | "observedIp" | "observedCountryCode" | "observedCity" | "observedIsp" | "observedAsn" | "latencyMs" | "lastCheckedAt" | "lastCheckMessage">>;

export async function saveH2AdsNetworkProfile(instanceId: number, input: H2AdsNetworkProfileInput): Promise<void> {
  const db = await requireH2AdsDb();
  const existing = await db.select({ id: h2AdsInstanceNetworkProfiles.id }).from(h2AdsInstanceNetworkProfiles).where(eq(h2AdsInstanceNetworkProfiles.instanceId, instanceId)).limit(1);
  if (existing[0]) {
    await db.update(h2AdsInstanceNetworkProfiles).set(input).where(eq(h2AdsInstanceNetworkProfiles.id, existing[0].id));
    return;
  }
  await db.insert(h2AdsInstanceNetworkProfiles).values({ instanceId, ...input });
}

export async function saveH2AdsProxyCredential(instanceId: number, encryptedPayload: string): Promise<void> {
  const db = await requireH2AdsDb();
  await db.transaction(async tx => {
    await tx.execute(sql`SELECT id FROM h2ads_instances WHERE id = ${instanceId} FOR UPDATE`);
    const pending = await tx.select({ proxyPoolId: h2AdsProxyPendingActivations.proxyPoolId })
      .from(h2AdsProxyPendingActivations)
      .where(eq(h2AdsProxyPendingActivations.instanceId, instanceId))
      .limit(1);
    if (pending[0]) {
      await tx.update(h2AdsProxyPool)
        .set({ status: "available", assignedInstanceId: null, assignedAt: null, consumedAt: null, lastErrorCategory: null })
        .where(and(
          eq(h2AdsProxyPool.id, pending[0].proxyPoolId),
          eq(h2AdsProxyPool.assignedInstanceId, instanceId),
          eq(h2AdsProxyPool.status, "assigned"),
        ));
      await tx.delete(h2AdsProxyPendingActivations)
        .where(eq(h2AdsProxyPendingActivations.instanceId, instanceId));
    }

    const existing = await tx.select({ id: h2AdsInstanceProxyCredentials.id })
      .from(h2AdsInstanceProxyCredentials)
      .where(eq(h2AdsInstanceProxyCredentials.instanceId, instanceId))
      .limit(1);
    if (existing[0]) {
      await tx.update(h2AdsInstanceProxyCredentials)
        .set({ cipherVersion: "v1", encryptedPayload })
        .where(eq(h2AdsInstanceProxyCredentials.id, existing[0].id));
      return;
    }
    await tx.insert(h2AdsInstanceProxyCredentials).values({ instanceId, cipherVersion: "v1", encryptedPayload });
  });
}

export async function getH2AdsProxyCredential(instanceId: number): Promise<string | undefined> {
  const db = await requireH2AdsDb();
  const rows = await db.select({ encryptedPayload: h2AdsInstanceProxyCredentials.encryptedPayload }).from(h2AdsInstanceProxyCredentials).where(eq(h2AdsInstanceProxyCredentials.instanceId, instanceId)).limit(1);
  return rows[0]?.encryptedPayload;
}

export type H2AdsNetworkValidationResult = Pick<H2AdsInstanceNetworkProfile, "healthStatus" | "observedIp" | "observedCountryCode" | "observedCity" | "observedIsp" | "observedAsn" | "latencyMs" | "lastCheckMessage">;

export async function recordH2AdsNetworkValidation(instanceId: number, result: H2AdsNetworkValidationResult): Promise<void> {
  await saveH2AdsNetworkProfile(instanceId, { ...result, lastCheckedAt: new Date(), setupStatus: result.healthStatus === "blocked" || result.healthStatus === "failed" ? "blocked" : "metadata_ready" });
}

const hashH2AdsWorkerSecret = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");

function isH2AdsWorkerSecretValid(received: string, expectedHash: string): boolean {
  const receivedHash = Buffer.from(hashH2AdsWorkerSecret(received), "utf8");
  const storedHash = Buffer.from(expectedHash, "utf8");
  return receivedHash.length === storedHash.length && timingSafeEqual(receivedHash, storedHash);
}

export type H2AdsWorkerPairingRequest = { name: string; capacity: number };
export type H2AdsWorkerPairingResult = { pairingCode: string; expiresAt: Date };
export type H2AdsWorkerClaimInput = { pairingCode: string; computerName: string; agentVersion: string };
export type H2AdsWorkerClaimResult = { workerKey: string; workerToken: string; workerName: string; capacity: number };

export async function createH2AdsWorkerPairingCode(input: H2AdsWorkerPairingRequest): Promise<H2AdsWorkerPairingResult> {
  const db = await requireH2AdsDb();
  const pairingCode = `H2W-${randomBytes(18).toString("base64url")}`;
  const expiresAt = new Date(Date.now() + 15 * 60_000);
  await db.insert(h2AdsWorkerPairingCodes).values({
    codeHash: hashH2AdsWorkerSecret(pairingCode),
    requestedName: input.name,
    requestedCapacity: input.capacity,
    expiresAt,
  });
  return { pairingCode, expiresAt };
}

export async function claimH2AdsWorker(input: H2AdsWorkerClaimInput): Promise<H2AdsWorkerClaimResult> {
  const db = await requireH2AdsDb();
  const codeHash = hashH2AdsWorkerSecret(input.pairingCode);
  const now = new Date();
  return db.transaction(async (tx) => {
    const rows = await tx.select().from(h2AdsWorkerPairingCodes).where(and(eq(h2AdsWorkerPairingCodes.codeHash, codeHash), isNull(h2AdsWorkerPairingCodes.usedAt), gt(h2AdsWorkerPairingCodes.expiresAt, now))).limit(1);
    const pairing = rows[0];
    if (!pairing) throw new Error("Código de pareamento inválido ou expirado.");
    const workerKey = `h2w_${randomBytes(16).toString("hex")}`;
    const workerToken = `h2wt_${randomBytes(32).toString("base64url")}`;
    await tx.insert(h2AdsBrowserWorkers).values({
      workerKey,
      name: pairing.requestedName,
      capacity: pairing.requestedCapacity,
      tokenHash: hashH2AdsWorkerSecret(workerToken),
      computerName: input.computerName,
      agentVersion: input.agentVersion,
      lastSeenAt: now,
    });
    const marked = await tx.update(h2AdsWorkerPairingCodes).set({ usedAt: now }).where(and(eq(h2AdsWorkerPairingCodes.id, pairing.id), isNull(h2AdsWorkerPairingCodes.usedAt)));
    if (Number(marked[0].affectedRows) !== 1) throw new Error("Código de pareamento já foi utilizado.");
    return { workerKey, workerToken, workerName: pairing.requestedName, capacity: pairing.requestedCapacity };
  });
}

async function getH2AdsBrowserWorkerByKey(workerKey: string): Promise<H2AdsBrowserWorker | undefined> {
  const db = await requireH2AdsDb();
  const rows = await db.select().from(h2AdsBrowserWorkers).where(eq(h2AdsBrowserWorkers.workerKey, workerKey)).limit(1);
  return rows[0];
}

export async function authenticateH2AdsWorker(workerKey: string, workerToken: string): Promise<Pick<H2AdsBrowserWorker, "id" | "workerKey" | "name" | "status" | "capacity"> | null> {
  const worker = await getH2AdsBrowserWorkerByKey(workerKey);
  if (!worker || worker.status !== "active" || !isH2AdsWorkerSecretValid(workerToken, worker.tokenHash)) return null;
  return { id: worker.id, workerKey: worker.workerKey, name: worker.name, status: worker.status, capacity: worker.capacity };
}

export async function recordH2AdsWorkerHeartbeat(input: {
  workerKey: string;
  workerToken: string;
  computerName: string;
  agentVersion: string;
  componentHashes: H2AdsWorkerComponentHashes;
  diagnostics?: unknown;
}): Promise<boolean> {
  const worker = await authenticateH2AdsWorker(input.workerKey, input.workerToken);
  if (!worker) return false;
  const db = await requireH2AdsDb();
  const updated = await db.update(h2AdsBrowserWorkers).set({
    computerName: input.computerName,
    agentVersion: input.agentVersion,
    ...input.componentHashes,
    lastSeenAt: new Date(),
  }).where(eq(h2AdsBrowserWorkers.id, worker.id));
  const accepted = Number(updated[0].affectedRows) === 1;
  if (accepted && Array.isArray(input.diagnostics) && input.diagnostics.length <= 40) {
    try {
      const assignedOpen = await db.select({ instanceId: h2AdsInstanceBrowserRuns.instanceId }).from(h2AdsInstanceBrowserRuns).innerJoin(h2AdsInstanceWorkerAssignments, and(eq(h2AdsInstanceBrowserRuns.instanceId, h2AdsInstanceWorkerAssignments.instanceId), eq(h2AdsInstanceWorkerAssignments.workerId, worker.id))).where(and(eq(h2AdsInstanceBrowserRuns.workerId, worker.id), eq(h2AdsInstanceBrowserRuns.state, "browser_open")));
      recordH2AdsDiagnosticBatch(worker.id, input.diagnostics, new Set(assignedOpen.map(row => row.instanceId)));
    } catch { /* Telemetry failure must not interrupt heartbeat or browser operations. */ }
  }
  return accepted;
}

export async function revokeH2AdsBrowserWorker(workerId: number): Promise<boolean> {
  const db = await requireH2AdsDb();
  const updated = await db.update(h2AdsBrowserWorkers).set({ status: "revoked", revokedAt: new Date() }).where(and(eq(h2AdsBrowserWorkers.id, workerId), eq(h2AdsBrowserWorkers.status, "active")));
  return Number(updated[0].affectedRows) === 1;
}

export async function assignH2AdsInstanceWorker(instanceId: number, workerId: number): Promise<void> {
  const db = await requireH2AdsDb();
  const workers = await db.select().from(h2AdsBrowserWorkers).where(and(eq(h2AdsBrowserWorkers.id, workerId), eq(h2AdsBrowserWorkers.status, "active"))).limit(1);
  if (!workers[0]) throw new Error("Worker H2 Ads indisponível para atribuição.");
  const assignments = await db.select().from(h2AdsInstanceWorkerAssignments).where(eq(h2AdsInstanceWorkerAssignments.instanceId, instanceId)).limit(1);
  const current = assignments[0];
  if (!current) {
    await db.insert(h2AdsInstanceWorkerAssignments).values({ instanceId, workerId });
    return;
  }
  if (current.workerId === workerId) return;
  if (current.profileState !== "not_started") throw new Error("A transferência de perfil desta instância ainda não está pronta. Pare e crie um snapshot íntegro antes de mover o Worker.");
  await db.update(h2AdsInstanceWorkerAssignments).set({ workerId, assignedAt: new Date() }).where(eq(h2AdsInstanceWorkerAssignments.id, current.id));
}

/**
 * Reconciles an expired preparation command and its run together. It NEVER
 * replays an expired command (the Windows Worker might still be executing it).
 * The ADM can explicitly queue a fresh preparation after the old command is
 * fenced. Chrome sessions in browser_open/closed/proxy_verified are untouched.
 */
export async function expireH2AdsStalledPreparation(instanceId: number): Promise<boolean> {
  const db = await requireH2AdsDb();
  const cutoff = new Date(Date.now() - H2ADS_PREPARATION_RECOVERY_MS);
  return db.transaction(async tx => {
    const [run] = await tx.select({
      instanceId: h2AdsInstanceBrowserRuns.instanceId,
      workerId: h2AdsInstanceBrowserRuns.workerId,
      state: h2AdsInstanceBrowserRuns.state,
      lastChangedAt: h2AdsInstanceBrowserRuns.lastChangedAt,
    }).from(h2AdsInstanceBrowserRuns)
      .where(eq(h2AdsInstanceBrowserRuns.instanceId, instanceId))
      .limit(1);
    if (!run || !isH2AdsPreparationStalled(run.state, run.lastChangedAt)) return false;

    const active = await tx.select({
      id: h2AdsWorkerCommands.id, status: h2AdsWorkerCommands.status,
      createdAt: h2AdsWorkerCommands.createdAt, claimedAt: h2AdsWorkerCommands.claimedAt,
    }).from(h2AdsWorkerCommands)
      .where(and(
        eq(h2AdsWorkerCommands.instanceId, instanceId),
        eq(h2AdsWorkerCommands.workerId, run.workerId),
        eq(h2AdsWorkerCommands.command, "prepare_browser"),
        inArray(h2AdsWorkerCommands.status, ["queued", "claimed"]),
      )).orderBy(desc(h2AdsWorkerCommands.id)).limit(2);

    // The Worker acknowledges a command and updates the browser run in two
    // statements. Do not interpret that tiny transition as an orphaned run.
    const [latest] = await tx.select({
      status: h2AdsWorkerCommands.status,
      completedAt: h2AdsWorkerCommands.completedAt,
    }).from(h2AdsWorkerCommands)
      .where(and(
        eq(h2AdsWorkerCommands.instanceId, instanceId),
        eq(h2AdsWorkerCommands.workerId, run.workerId),
        eq(h2AdsWorkerCommands.command, "prepare_browser"),
      )).orderBy(desc(h2AdsWorkerCommands.id)).limit(1);
    if (!active.length && latest?.completedAt && latest.completedAt.getTime() > cutoff.getTime()) return false;

    // A newly queued or claimed command is active; do not overtake it.
    for (const command of active) {
      const relevantTime = command.status === "claimed" ? command.claimedAt : command.createdAt;
      if (!relevantTime || relevantTime.getTime() > cutoff.getTime()) return false;
    }

    // CAS fences the old worker acknowledgement. The entire operation rolls
    // back if another request has already consumed the command/run.
    for (const command of active) {
      const marked = await tx.update(h2AdsWorkerCommands)
        .set({ status: "cancelled", errorCategory: "preparation_timeout", completedAt: new Date() })
        .where(and(
          eq(h2AdsWorkerCommands.id, command.id),
          eq(h2AdsWorkerCommands.instanceId, instanceId),
          eq(h2AdsWorkerCommands.workerId, run.workerId),
          eq(h2AdsWorkerCommands.status, command.status),
          command.status === "claimed"
            ? lt(h2AdsWorkerCommands.claimedAt, cutoff)
            : lt(h2AdsWorkerCommands.createdAt, cutoff),
        ));
      if (Number(marked[0].affectedRows) !== 1) throw new Error("Preparação mudou durante a recuperação.");
    }

    const transitioned = await tx.update(h2AdsInstanceBrowserRuns)
      .set({ state: "blocked", lastErrorCategory: "preparation_timeout", lastChangedAt: new Date() })
      .where(and(
        eq(h2AdsInstanceBrowserRuns.instanceId, instanceId),
        eq(h2AdsInstanceBrowserRuns.workerId, run.workerId),
        eq(h2AdsInstanceBrowserRuns.state, run.state),
        lt(h2AdsInstanceBrowserRuns.lastChangedAt, cutoff),
      ));
    if (Number(transitioned[0].affectedRows) !== 1) throw new Error("Sessão mudou durante a recuperação.");
    return true;
  });
}

export async function expireH2AdsStalledPreparationsForWorker(workerId: number): Promise<void> {
  const db = await requireH2AdsDb();
  const cutoff = new Date(Date.now() - H2ADS_PREPARATION_RECOVERY_MS);
  const stale = await db.select({ instanceId: h2AdsInstanceBrowserRuns.instanceId })
    .from(h2AdsInstanceBrowserRuns)
    .where(and(
      eq(h2AdsInstanceBrowserRuns.workerId, workerId),
      inArray(h2AdsInstanceBrowserRuns.state, ["queued", "preparing"]),
      lt(h2AdsInstanceBrowserRuns.lastChangedAt, cutoff),
    )).limit(25);
  for (const item of stale) {
    try { await expireH2AdsStalledPreparation(item.instanceId); }
    catch { /* Keep the previous state when a concurrent Worker/ADM transition won. */ }
  }
}

export type H2AdsBrowserPreparationRequest = { commandId: number; instanceId: number; workerId: number };
type H2AdsWorkerCommandAction = "prepare_browser" | "launch_browser" | "close_browser";
export type H2AdsClaimedWorkerCommand = { id: number; instanceId: number; workerId: number; command: H2AdsWorkerCommandAction };

async function upsertH2AdsBrowserRun(instanceId: number, workerId: number, input: Pick<H2AdsInstanceBrowserRun, "state"> & Partial<Pick<H2AdsInstanceBrowserRun, "observedIp" | "lastErrorCategory" | "preparedAt">>): Promise<void> {
  const db = await requireH2AdsDb();
  const rows = await db.select({ id: h2AdsInstanceBrowserRuns.id }).from(h2AdsInstanceBrowserRuns).where(eq(h2AdsInstanceBrowserRuns.instanceId, instanceId)).limit(1);
  if (rows[0]) {
    await db.update(h2AdsInstanceBrowserRuns).set({ workerId, ...input, lastChangedAt: new Date() }).where(eq(h2AdsInstanceBrowserRuns.id, rows[0].id));
    return;
  }
  await db.insert(h2AdsInstanceBrowserRuns).values({ instanceId, workerId, ...input });
}

export async function requestH2AdsBrowserPreparation(instanceId: number): Promise<H2AdsBrowserPreparationRequest> {
  await assertH2AdsInstanceNotDeleting(instanceId);
  const db = await requireH2AdsDb();
  const assignments = await db.select().from(h2AdsInstanceWorkerAssignments).where(eq(h2AdsInstanceWorkerAssignments.instanceId, instanceId)).limit(1);
  const assignment = assignments[0];
  if (!assignment) throw new Error("A instância precisa ter um Worker atribuído antes da preparação.");
  const workers = await db.select().from(h2AdsBrowserWorkers).where(and(eq(h2AdsBrowserWorkers.id, assignment.workerId), eq(h2AdsBrowserWorkers.status, "active"))).limit(1);
  const worker = workers[0];
  if (!worker || !worker.lastSeenAt || Date.now() - worker.lastSeenAt.getTime() > H2ADS_WORKER_ONLINE_WINDOW_MS) throw new Error("O Worker atribuído precisa estar online antes da preparação.");
  const credentials = await db.select({ id: h2AdsInstanceProxyCredentials.id }).from(h2AdsInstanceProxyCredentials).where(eq(h2AdsInstanceProxyCredentials.instanceId, instanceId)).limit(1);
  if (!credentials[0]) throw new Error("A instância não possui uma rota protegida para validar.");
  const networkProfiles = await db.select({ healthStatus: h2AdsInstanceNetworkProfiles.healthStatus }).from(h2AdsInstanceNetworkProfiles).where(eq(h2AdsInstanceNetworkProfiles.instanceId, instanceId)).limit(1);
  if (networkProfiles[0]?.healthStatus !== "healthy") throw new Error("A rota precisa estar aprovada antes da preparação do browser.");
  const currentRun = await db.select({ state: h2AdsInstanceBrowserRuns.state }).from(h2AdsInstanceBrowserRuns).where(eq(h2AdsInstanceBrowserRuns.instanceId, instanceId)).limit(1);
  if (!canRequestH2AdsPreparation(currentRun[0]?.state ?? null)) throw new Error("Instância com navegador aberto ou preparação em andamento. Feche o navegador antes de preparar novamente.");
  const latestCommand = await db.select({ id: h2AdsWorkerCommands.id, status: h2AdsWorkerCommands.status }).from(h2AdsWorkerCommands).where(and(eq(h2AdsWorkerCommands.instanceId, instanceId), eq(h2AdsWorkerCommands.command, "prepare_browser"))).orderBy(desc(h2AdsWorkerCommands.id)).limit(1);
  if (latestCommand[0] && (latestCommand[0].status === "queued" || latestCommand[0].status === "claimed")) return { commandId: latestCommand[0].id, instanceId, workerId: worker.id };
  if (currentRun[0]) {
    const updated = await db.update(h2AdsInstanceBrowserRuns).set({ state: "queued", observedIp: null, lastErrorCategory: null, preparedAt: null, lastChangedAt: new Date() }).where(and(eq(h2AdsInstanceBrowserRuns.instanceId, instanceId), eq(h2AdsInstanceBrowserRuns.workerId, worker.id), inArray(h2AdsInstanceBrowserRuns.state, [...H2ADS_REPREPARABLE_STATES])));
    if (Number(updated[0].affectedRows) !== 1) throw new Error("Estado da sessão mudou. Preparação cancelada para proteger o navegador aberto.");
  } else await upsertH2AdsBrowserRun(instanceId, worker.id, { state: "queued", observedIp: null, lastErrorCategory: null, preparedAt: null });
  const inserted = await db.insert(h2AdsWorkerCommands).values({ workerId: worker.id, instanceId, command: "prepare_browser" });
  return { commandId: Number(inserted[0].insertId), instanceId, workerId: worker.id };
}

export async function claimNextH2AdsWorkerCommand(workerId: number): Promise<H2AdsClaimedWorkerCommand | null> {
  const db = await requireH2AdsDb();
  const preparation = await db.transaction(async (tx) => {
    const rows = await tx.select({ id: h2AdsWorkerCommands.id, workerId: h2AdsWorkerCommands.workerId, instanceId: h2AdsWorkerCommands.instanceId }).from(h2AdsWorkerCommands).where(and(eq(h2AdsWorkerCommands.workerId, workerId), eq(h2AdsWorkerCommands.status, "queued"))).orderBy(asc(h2AdsWorkerCommands.id)).limit(1);
    const command = rows[0];
    if (!command) return null;
    const marked = await tx.update(h2AdsWorkerCommands).set({ status: "claimed", claimedAt: new Date() }).where(and(eq(h2AdsWorkerCommands.id, command.id), eq(h2AdsWorkerCommands.status, "queued")));
    if (Number(marked[0].affectedRows) !== 1) return null;
    const stateChange = await tx.update(h2AdsInstanceBrowserRuns).set({ state: "preparing", lastChangedAt: new Date() }).where(and(eq(h2AdsInstanceBrowserRuns.instanceId, command.instanceId), eq(h2AdsInstanceBrowserRuns.workerId, workerId), eq(h2AdsInstanceBrowserRuns.state, "queued")));
    if (Number(stateChange[0].affectedRows) !== 1) {
      await tx.update(h2AdsWorkerCommands).set({ status: "cancelled", completedAt: new Date(), errorCategory: "stale_preparation" }).where(eq(h2AdsWorkerCommands.id, command.id));
      return null;
    }
    return { ...command, command: "prepare_browser" as const };
  });
  if (preparation) return preparation;
  return db.transaction(async (tx) => {
    const rows = await tx.select({ id: h2AdsWorkerBrowserCommands.id, workerId: h2AdsWorkerBrowserCommands.workerId, instanceId: h2AdsWorkerBrowserCommands.instanceId, command: h2AdsWorkerBrowserCommands.command }).from(h2AdsWorkerBrowserCommands).where(and(eq(h2AdsWorkerBrowserCommands.workerId, workerId), eq(h2AdsWorkerBrowserCommands.status, "queued"))).orderBy(asc(h2AdsWorkerBrowserCommands.id)).limit(1);
    const command = rows[0];
    if (!command) return null;
    const marked = await tx.update(h2AdsWorkerBrowserCommands).set({ status: "claimed", claimedAt: new Date() }).where(and(eq(h2AdsWorkerBrowserCommands.id, command.id), eq(h2AdsWorkerBrowserCommands.status, "queued")));
    if (Number(marked[0].affectedRows) !== 1) return null;
    return command;
  });
}

export async function claimNextH2AdsWorkerCloseCommand(workerId: number): Promise<H2AdsClaimedWorkerCommand | null> {
  const db = await requireH2AdsDb();
  return db.transaction(async tx => {
    const rows = await tx.select({
      id: h2AdsWorkerBrowserCommands.id,
      workerId: h2AdsWorkerBrowserCommands.workerId,
      instanceId: h2AdsWorkerBrowserCommands.instanceId,
      command: h2AdsWorkerBrowserCommands.command,
    }).from(h2AdsWorkerBrowserCommands).where(and(
      eq(h2AdsWorkerBrowserCommands.workerId, workerId),
      eq(h2AdsWorkerBrowserCommands.command, "close_browser"),
      eq(h2AdsWorkerBrowserCommands.status, "queued"),
    )).orderBy(asc(h2AdsWorkerBrowserCommands.id)).limit(1);
    const command = rows[0];
    if (!command) return null;
    const claimed = await tx.update(h2AdsWorkerBrowserCommands)
      .set({ status: "claimed", claimedAt: new Date() })
      .where(and(
        eq(h2AdsWorkerBrowserCommands.id, command.id),
        eq(h2AdsWorkerBrowserCommands.status, "queued"),
      ));
    if (Number(claimed[0].affectedRows) !== 1) return null;
    return command;
  });
}

export async function completeH2AdsWorkerPreparation(input: { workerId: number; commandId: number; state: "proxy_verified" | "blocked"; observedIp?: string | null; errorCategory?: string | null }): Promise<boolean> {
  const db = await requireH2AdsDb();
  const commands = await db.select().from(h2AdsWorkerCommands).where(and(eq(h2AdsWorkerCommands.id, input.commandId), eq(h2AdsWorkerCommands.workerId, input.workerId), eq(h2AdsWorkerCommands.command, "prepare_browser"), eq(h2AdsWorkerCommands.status, "claimed"))).limit(1);
  const command = commands[0];
  if (!command) return false;
  const acknowledged = await db.update(h2AdsWorkerCommands)
    .set({ status: input.state === "proxy_verified" ? "succeeded" : "failed", errorCategory: input.errorCategory ?? null, completedAt: new Date() })
    .where(and(
      eq(h2AdsWorkerCommands.id, command.id),
      eq(h2AdsWorkerCommands.workerId, input.workerId),
      eq(h2AdsWorkerCommands.status, "claimed"),
    ));
  if (Number(acknowledged[0].affectedRows) !== 1) return false; // Comando expirado nao confirma nova preparacao.
  const transitioned = await db.update(h2AdsInstanceBrowserRuns).set({ state: input.state, observedIp: input.observedIp ?? null, lastErrorCategory: input.errorCategory ?? null, preparedAt: input.state === "proxy_verified" ? new Date() : null, lastChangedAt: new Date() }).where(and(eq(h2AdsInstanceBrowserRuns.instanceId, command.instanceId), eq(h2AdsInstanceBrowserRuns.workerId, input.workerId), eq(h2AdsInstanceBrowserRuns.state, "preparing")));
  if (Number(transitioned[0].affectedRows) !== 1) return true; // Resposta atrasada nao sobrescreve sessao em andamento.
  if (input.state === "proxy_verified") {
    const assignments = await db.select({
      id: h2AdsInstanceWorkerAssignments.id,
      profileState: h2AdsInstanceWorkerAssignments.profileState,
      profileVersion: h2AdsInstanceWorkerAssignments.profileVersion,
      snapshotKey: h2AdsInstanceWorkerAssignments.snapshotKey,
      integrityHash: h2AdsInstanceWorkerAssignments.integrityHash,
      snapshotSizeBytes: h2AdsInstanceWorkerAssignments.snapshotSizeBytes,
    }).from(h2AdsInstanceWorkerAssignments).where(and(eq(h2AdsInstanceWorkerAssignments.instanceId, command.instanceId), eq(h2AdsInstanceWorkerAssignments.workerId, input.workerId))).limit(1);
    const assignment = assignments[0];
    if (assignment) {
      const hasSnapshot = hasVerifiedH2AdsSnapshot(assignment);
      const snapshotVersion = h2AdsSnapshotVersionFromKey(assignment.snapshotKey);
      await db.update(h2AdsInstanceWorkerAssignments).set({
        profileState: hasSnapshot ? "snapshot_ready" : (assignment.profileState === "snapshot_ready" ? "snapshot_ready" : "local_only"),
        profileVersion: Math.max(assignment.profileVersion || 0, hasSnapshot ? (snapshotVersion || 0) : 0, 1),
        updatedAt: new Date(),
      }).where(eq(h2AdsInstanceWorkerAssignments.id, assignment.id));
    }
  }
  return true;
}

async function getAssignedOnlineWorker(instanceId: number) {
  const db = await requireH2AdsDb();
  const assignments = await db.select().from(h2AdsInstanceWorkerAssignments).where(eq(h2AdsInstanceWorkerAssignments.instanceId, instanceId)).limit(1);
  const assignment = assignments[0];
  if (!assignment) throw new Error("A instância precisa ter um Worker atribuído.");
  const workers = await db.select().from(h2AdsBrowserWorkers).where(and(eq(h2AdsBrowserWorkers.id, assignment.workerId), eq(h2AdsBrowserWorkers.status, "active"))).limit(1);
  const worker = workers[0];
  if (!worker || !worker.lastSeenAt || Date.now() - worker.lastSeenAt.getTime() > H2ADS_WORKER_ONLINE_WINDOW_MS) throw new Error("O Worker atribuído precisa estar online.");
  return { db, assignment, worker };
}

export async function getH2AdsPreparedObservedIp(instanceId: number, workerId: number): Promise<string | null> {
  const db = await requireH2AdsDb();
  const rows = await db.select({
    state: h2AdsInstanceBrowserRuns.state,
    observedIp: h2AdsInstanceBrowserRuns.observedIp,
  }).from(h2AdsInstanceBrowserRuns).where(and(
    eq(h2AdsInstanceBrowserRuns.instanceId, instanceId),
    eq(h2AdsInstanceBrowserRuns.workerId, workerId),
  )).limit(1);
  const run = rows[0];
  return (run?.state === "proxy_verified" || run?.state === "closed") && run.observedIp ? run.observedIp : null;
}

export async function requestH2AdsBrowserLaunch(instanceId: number): Promise<{ commandId: number; instanceId: number; workerId: number }> {
  await assertH2AdsInstanceNotDeleting(instanceId);
  const { db, assignment, worker } = await getAssignedOnlineWorker(instanceId);
  if (assignment.profileState !== "local_only" && assignment.profileState !== "snapshot_ready") throw new Error("O perfil local precisa estar preparado antes da abertura.");
  const runs = await db.select().from(h2AdsInstanceBrowserRuns).where(and(eq(h2AdsInstanceBrowserRuns.instanceId, instanceId), eq(h2AdsInstanceBrowserRuns.workerId, worker.id))).limit(1);
  if (runs[0]?.state !== "proxy_verified" && runs[0]?.state !== "closed") throw new Error("A rota precisa ser confirmada pelo Worker antes da abertura.");
  const pending = await db.select({ id: h2AdsWorkerBrowserCommands.id, status: h2AdsWorkerBrowserCommands.status }).from(h2AdsWorkerBrowserCommands).where(and(eq(h2AdsWorkerBrowserCommands.instanceId, instanceId), eq(h2AdsWorkerBrowserCommands.command, "launch_browser"))).orderBy(desc(h2AdsWorkerBrowserCommands.id)).limit(1);
  if (pending[0] && (pending[0].status === "queued" || pending[0].status === "claimed")) return { commandId: pending[0].id, instanceId, workerId: worker.id };
  const inserted = await db.insert(h2AdsWorkerBrowserCommands).values({ workerId: worker.id, instanceId, command: "launch_browser" });
  return { commandId: Number(inserted[0].insertId), instanceId, workerId: worker.id };
}

export async function requestH2AdsBrowserClose(instanceId: number): Promise<{ commandId: number; instanceId: number; workerId: number }> {
  const { db, worker } = await getAssignedOnlineWorker(instanceId);
  return db.transaction(async tx => {
    const [run] = await tx.select().from(h2AdsInstanceBrowserRuns).where(and(eq(h2AdsInstanceBrowserRuns.instanceId, instanceId), eq(h2AdsInstanceBrowserRuns.workerId, worker.id))).limit(1).for("update");
    if (run?.state !== "browser_open") throw new Error("Não há browser aberto para encerrar nesta instância.");
    const [pending] = await tx.select({ id: h2AdsWorkerBrowserCommands.id, status: h2AdsWorkerBrowserCommands.status }).from(h2AdsWorkerBrowserCommands).where(and(eq(h2AdsWorkerBrowserCommands.instanceId, instanceId), eq(h2AdsWorkerBrowserCommands.workerId, worker.id), eq(h2AdsWorkerBrowserCommands.command, "close_browser"))).orderBy(desc(h2AdsWorkerBrowserCommands.id)).limit(1);
    if (pending && (pending.status === "queued" || pending.status === "claimed")) return { commandId: pending.id, instanceId, workerId: worker.id };
    const inserted = await tx.insert(h2AdsWorkerBrowserCommands).values({ workerId: worker.id, instanceId, command: "close_browser" });
    return { commandId: Number(inserted[0].insertId), instanceId, workerId: worker.id };
  });
}

/** Admin-only status lookup. Acknowledgement is not proof of process exit. */
export async function getH2AdsCloseCommandStatus(instanceId: number, commandId: number) {
  const db = await requireH2AdsDb();
  const [command] = await db.select({ status: h2AdsWorkerBrowserCommands.status, workerId: h2AdsWorkerBrowserCommands.workerId, errorCategory: h2AdsWorkerBrowserCommands.errorCategory }).from(h2AdsWorkerBrowserCommands).where(and(eq(h2AdsWorkerBrowserCommands.id, commandId), eq(h2AdsWorkerBrowserCommands.instanceId, instanceId), eq(h2AdsWorkerBrowserCommands.command, "close_browser"))).limit(1);
  if (!command) return null;
  const [run] = await db.select({ state: h2AdsInstanceBrowserRuns.state }).from(h2AdsInstanceBrowserRuns).where(and(eq(h2AdsInstanceBrowserRuns.instanceId, instanceId), eq(h2AdsInstanceBrowserRuns.workerId, command.workerId))).limit(1);
  return { status: command.status, state: run?.state ?? null, errorCategory: command.errorCategory };
}

export async function completeH2AdsWorkerBrowserCommand(input: { workerId: number; commandId: number; command: "launch_browser" | "close_browser"; state: "browser_open" | "closed" | "blocked"; errorCategory?: string | null; observedIp?: string | null }): Promise<boolean> {
  const db = await requireH2AdsDb();
  if (input.command === "close_browser") {
    if (input.state !== "closed" && input.state !== "blocked") return false;
    const resultState = input.state;
    return db.transaction(async tx => {
      const [command] = await tx.select().from(h2AdsWorkerBrowserCommands).where(and(eq(h2AdsWorkerBrowserCommands.id, input.commandId), eq(h2AdsWorkerBrowserCommands.workerId, input.workerId), eq(h2AdsWorkerBrowserCommands.command, "close_browser"))).limit(1);
      if (!command) return false;
      const expectedStatus = resultState === "closed" ? "succeeded" : "failed";
      if (command.status === expectedStatus) return true; // ACK retry, never mutate a new run
      if (command.status !== "claimed") return false;
      const [run] = await tx.select({ id: h2AdsInstanceBrowserRuns.id, state: h2AdsInstanceBrowserRuns.state }).from(h2AdsInstanceBrowserRuns).where(and(eq(h2AdsInstanceBrowserRuns.instanceId, command.instanceId), eq(h2AdsInstanceBrowserRuns.workerId, input.workerId))).limit(1).for("update");
      const changed = await tx.update(h2AdsWorkerBrowserCommands).set({ status: expectedStatus, errorCategory: input.errorCategory ?? null, completedAt: new Date() }).where(and(eq(h2AdsWorkerBrowserCommands.id, command.id), eq(h2AdsWorkerBrowserCommands.status, "claimed"), eq(h2AdsWorkerBrowserCommands.workerId, input.workerId)));
      if (Number(changed[0].affectedRows) !== 1) return false;
      // A newer launch or changed ownership must never be overwritten by an old close.
      const [newerLaunch] = await tx.select({ id: h2AdsWorkerBrowserCommands.id }).from(h2AdsWorkerBrowserCommands).where(and(eq(h2AdsWorkerBrowserCommands.instanceId, command.instanceId), eq(h2AdsWorkerBrowserCommands.command, "launch_browser"), gt(h2AdsWorkerBrowserCommands.id, command.id))).limit(1);
      if (run?.state === "browser_open" && !newerLaunch && resultState === "closed") {
        await tx.update(h2AdsInstanceBrowserRuns).set({ state: "closed", lastErrorCategory: null, lastChangedAt: new Date() }).where(and(eq(h2AdsInstanceBrowserRuns.id, run.id), eq(h2AdsInstanceBrowserRuns.workerId, input.workerId), eq(h2AdsInstanceBrowserRuns.state, "browser_open")));
      }
      return true;
    });
  }
  const commands = await db.select().from(h2AdsWorkerBrowserCommands).where(and(eq(h2AdsWorkerBrowserCommands.id, input.commandId), eq(h2AdsWorkerBrowserCommands.workerId, input.workerId), eq(h2AdsWorkerBrowserCommands.command, input.command))).limit(1);
  const command = commands[0];
  if (!command) return false;
  if (input.state !== "browser_open" && input.state !== "blocked") return false;
  if (command.status === "succeeded" && input.state === "browser_open") return true; // authorized ACK retry; never mutate a newer session
  if (command.status !== "claimed") return false;
  await db.update(h2AdsWorkerBrowserCommands).set({ status: input.state === "blocked" ? "failed" : "succeeded", errorCategory: input.errorCategory ?? null, completedAt: new Date() }).where(eq(h2AdsWorkerBrowserCommands.id, command.id));
  const currentRun = await db.select({ state: h2AdsInstanceBrowserRuns.state }).from(h2AdsInstanceBrowserRuns).where(and(eq(h2AdsInstanceBrowserRuns.instanceId, command.instanceId), eq(h2AdsInstanceBrowserRuns.workerId, input.workerId))).limit(1);
  if (shouldWriteH2AdsBrowserCommandState(input.command, input.state, currentRun[0]?.state ?? null)) {
    await upsertH2AdsBrowserRun(command.instanceId, input.workerId, { state: input.state, lastErrorCategory: input.errorCategory ?? null,
      ...(input.state==="browser_open" && input.observedIp ? {observedIp:input.observedIp} : {}) });
  }
  return true;
}

export async function recordH2AdsBrowserRuntimeState(input: { workerId: number; instanceId: number; state: "closed"; recoveryBootAt?: Date }): Promise<boolean> {
  const db = await requireH2AdsDb();
  return db.transaction(async tx => {
    const [assignment] = await tx.select({ id: h2AdsInstanceWorkerAssignments.id }).from(h2AdsInstanceWorkerAssignments).where(and(eq(h2AdsInstanceWorkerAssignments.instanceId, input.instanceId), eq(h2AdsInstanceWorkerAssignments.workerId, input.workerId))).limit(1).for("update");
    if (!assignment) return false;
    const [run] = await tx.select({ id: h2AdsInstanceBrowserRuns.id, state: h2AdsInstanceBrowserRuns.state, lastChangedAt: h2AdsInstanceBrowserRuns.lastChangedAt }).from(h2AdsInstanceBrowserRuns).where(and(eq(h2AdsInstanceBrowserRuns.instanceId, input.instanceId), eq(h2AdsInstanceBrowserRuns.workerId, input.workerId))).limit(1).for("update");
    if (!run) return false;
    if (run.state === "closed") return true;
    if (run.state !== "browser_open") return false;
    if (input.recoveryBootAt) {
      // lastChangedAt is also changed by runtime IP updates. It is not the
      // generation of a browser launch. Inspect the actual latest launch instead.
      const [latestLaunch] = await tx.select({
        workerId: h2AdsWorkerBrowserCommands.workerId,
        status: h2AdsWorkerBrowserCommands.status,
        createdAt: h2AdsWorkerBrowserCommands.createdAt,
        claimedAt: h2AdsWorkerBrowserCommands.claimedAt,
        completedAt: h2AdsWorkerBrowserCommands.completedAt,
      }).from(h2AdsWorkerBrowserCommands).where(and(eq(h2AdsWorkerBrowserCommands.instanceId, input.instanceId), eq(h2AdsWorkerBrowserCommands.command, "launch_browser"))).orderBy(desc(h2AdsWorkerBrowserCommands.id)).limit(1).for("update");
      if (!canRecoverH2AdsBrowserAfterBoot(input.workerId, input.recoveryBootAt, run.lastChangedAt, latestLaunch ?? null)) return false;
    }
    const updated = await tx.update(h2AdsInstanceBrowserRuns).set({ state: "closed", lastErrorCategory: null, lastChangedAt: new Date() }).where(and(eq(h2AdsInstanceBrowserRuns.id, run.id), eq(h2AdsInstanceBrowserRuns.workerId, input.workerId), eq(h2AdsInstanceBrowserRuns.state, "browser_open")));
    return Number(updated[0].affectedRows) === 1;
  });
}

export async function recordH2AdsBrowserRuntimeTelemetry(input: {
  workerId: number;
  instanceId: number;
  relayStatus: H2AdsInstanceBrowserRun["relayStatus"];
  chromeStatus: H2AdsInstanceBrowserRun["chromeStatus"];
  proxyStatus: H2AdsInstanceBrowserRun["proxyStatus"];
  observedIp?: string | null;
  errorCategory?: string | null;
}): Promise<boolean> {
  const db = await requireH2AdsDb();
  const assignments = await db.select({ id: h2AdsInstanceWorkerAssignments.id })
    .from(h2AdsInstanceWorkerAssignments)
    .where(and(
      eq(h2AdsInstanceWorkerAssignments.instanceId, input.instanceId),
      eq(h2AdsInstanceWorkerAssignments.workerId, input.workerId),
    ))
    .limit(1);
  if (!assignments[0]) return false;

  const runs = await db.select({
    id: h2AdsInstanceBrowserRuns.id,
    state: h2AdsInstanceBrowserRuns.state,
  }).from(h2AdsInstanceBrowserRuns).where(and(
    eq(h2AdsInstanceBrowserRuns.instanceId, input.instanceId),
    eq(h2AdsInstanceBrowserRuns.workerId, input.workerId),
  )).limit(1);
  const run = runs[0];
  if (!run || (run.state !== "browser_open" && !(run.state === "closed" && input.chromeStatus === "closed"))) return false;

  const updated = await db.update(h2AdsInstanceBrowserRuns).set({
    relayStatus: input.relayStatus,
    chromeStatus: input.chromeStatus,
    proxyStatus: input.proxyStatus,
    telemetryAt: new Date(),
    ...(input.observedIp !== undefined ? { observedIp: input.observedIp } : {}),
    ...(input.errorCategory !== undefined ? { lastErrorCategory: input.errorCategory } : {}),
  }).where(and(
    eq(h2AdsInstanceBrowserRuns.id, run.id),
    eq(h2AdsInstanceBrowserRuns.workerId, input.workerId),
  ));
  return Number(updated[0].affectedRows) === 1;
}
