import { and, eq, sql } from "drizzle-orm";
import { h2AdsInstanceBrowserRuns, h2AdsInstanceWorkerAssignments } from "../drizzle/schema";
import { getDb } from "./db";
import { h2AdsIpOwnershipDenied, matchesH2AdsWorkerOrigin, publicH2AdsIp, type H2AdsIpDenial } from "./h2adsIpExclusivityPolicy";

let historyTableReady = false;

async function requireDb() {
  const db = await getDb();
  if (!db) throw new Error("Banco indisponível para o histórico de IP H2 Ads.");
  return db;
}

async function ensureHistoryTable() {
  if (historyTableReady) return;
  const db = await requireDb();
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS h2ads_instance_ip_history (
      id INT NOT NULL AUTO_INCREMENT,
      instanceId INT NOT NULL,
      workerId INT NOT NULL,
      observedIp VARCHAR(64) NOT NULL,
      observedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY h2ads_ip_history_instance_time_idx (instanceId, observedAt),
      KEY h2ads_ip_history_worker_idx (workerId)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  historyTableReady = true;
}


// Permanent security ledger. No FK/cascade to the deletable profile, and no
// customer data, credentials or browser activity. Quarantine is monotonic.
let ownershipReady: Promise<void> | undefined;

type HistoryDb = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type Owner = { ownerInstanceId: number; conflicted: number | boolean };
type HistoryRow = { id: number; instanceId: number; observedIp: string };

async function seedIpOwnership(db: HistoryDb) {
  await ensureHistoryTable();
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS h2ads_ip_exclusivity (
      ipKey VARCHAR(45) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
      ownerInstanceId INT NOT NULL,
      conflicted TINYINT NOT NULL DEFAULT 0,
      createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (ipKey)
    ) ENGINE=InnoDB
  `);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS h2ads_ip_security_events (
      ipKey VARCHAR(45) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
      instanceId INT NOT NULL,
      reason VARCHAR(40) NOT NULL,
      ownerInstanceId INT NULL,
      firstAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      lastAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      occurrences BIGINT NOT NULL DEFAULT 1,
      PRIMARY KEY (ipKey,instanceId,reason)
    ) ENGINE=InnoDB
  `);
  // Keyset batches avoid holding all history in memory. Every server process
  // finishes its own idempotent import before issuing any new authorization.
  let cursor = 0;
  for (;;) {
    const page = await db.execute(sql`
      SELECT id,instanceId,observedIp FROM h2ads_instance_ip_history
      WHERE id > ${cursor} ORDER BY id LIMIT 500
    `);
    const rows = page[0] as unknown as HistoryRow[];
    if (!rows.length) break;
    const values = rows.flatMap(row => {
      const ip = publicH2AdsIp(row.observedIp);
      return ip ? [sql`(${ip},${row.instanceId},0)`] : [];
    });
    if (values.length) await db.execute(sql`
      INSERT INTO h2ads_ip_exclusivity (ipKey,ownerInstanceId,conflicted)
      VALUES ${sql.join(values, sql`, `)}
      ON DUPLICATE KEY UPDATE conflicted=IF(ownerInstanceId<>VALUES(ownerInstanceId),1,conflicted)
    `);
    cursor = rows[rows.length-1].id;
  }
}
export async function ensureH2AdsIpOwnership(): Promise<void> {
  if (!ownershipReady) ownershipReady = (async () => seedIpOwnership(await requireDb()))()
    .catch(error => { ownershipReady = undefined; throw error; });
  await ownershipReady;
}

/** Existing/legacy observations are evidence, not authorizations. They
 * can permanently quarantine an address but never clear its owner. */
async function rememberObservedIp(db: HistoryDb, instanceId: number, value: string) {
  const ip = publicH2AdsIp(value);
  if (!ip) return;
  await db.execute(sql`
    INSERT INTO h2ads_ip_exclusivity (ipKey,ownerInstanceId,conflicted)
    VALUES (${ip},${instanceId},0)
    ON DUPLICATE KEY UPDATE conflicted=IF(ownerInstanceId<>VALUES(ownerInstanceId),1,conflicted)
  `);
}

export async function authorizeH2AdsExitIp(input: {
  workerId: number; instanceId: number; commandId: number; observedIp: string;
  workerOrigins: readonly unknown[];
}): Promise<{ allowed: true } | { allowed: false; reason: H2AdsIpDenial }> {
  const ip = publicH2AdsIp(input.observedIp);
  if (!ip) return { allowed: false, reason: "invalid_exit_ip" };
  await ensureH2AdsIpOwnership();
  const db = await requireDb();
  return db.transaction(async tx => {
    const binding = await tx.execute(sql`
      SELECT c.id AS commandId,c.status AS commandStatus,r.state AS runState
      FROM h2ads_instance_worker_assignments a
      JOIN h2ads_instance_browser_runs r ON r.instanceId=a.instanceId AND r.workerId=a.workerId
      JOIN h2ads_worker_browser_commands c ON c.instanceId=a.instanceId
      WHERE a.instanceId=${input.instanceId} AND a.workerId=${input.workerId}
        AND c.command='launch_browser'
      ORDER BY c.id DESC LIMIT 1 FOR UPDATE
    `);
    const latest = (binding[0] as unknown as Array<{commandId:number;commandStatus:string;runState:string}>)[0];
    if (!latest || Number(latest.commandId)!==input.commandId ||
        !((["proxy_verified","closed"].includes(latest.runState) && latest.commandStatus==="claimed") ||
          (latest.runState==="browser_open" && ["claimed","succeeded"].includes(latest.commandStatus))))
      return { allowed: false, reason: "route_unavailable" } as const;
    const commandOwner = await tx.execute(sql`
      SELECT id FROM h2ads_worker_browser_commands
      WHERE id=${input.commandId} AND workerId=${input.workerId} LIMIT 1 FOR UPDATE
    `);
    if (!(commandOwner[0] as unknown[]).length) return {allowed:false,reason:"route_unavailable"} as const;
    const deny = async (reason: H2AdsIpDenial, ownerInstanceId: number | null) => {
      await tx.execute(sql`
        INSERT INTO h2ads_ip_security_events (ipKey,instanceId,reason,ownerInstanceId)
        VALUES (${ip},${input.instanceId},${reason},${ownerInstanceId})
        ON DUPLICATE KEY UPDATE lastAt=CURRENT_TIMESTAMP,occurrences=occurrences+1
      `);
      return { allowed: false, reason } as const;
    };
    if (matchesH2AdsWorkerOrigin(ip,input.workerOrigins)) return deny("ip_origin_conflict",null);
    // The primary key is the serialization point across ALL Workers. A race,
    // failed transaction or database outage cannot return permission.
    await tx.execute(sql`
      INSERT INTO h2ads_ip_exclusivity (ipKey,ownerInstanceId,conflicted)
      VALUES (${ip},${input.instanceId},0)
      ON DUPLICATE KEY UPDATE ipKey=ipKey
    `);
    const selected = await tx.execute(sql`
      SELECT ownerInstanceId,conflicted FROM h2ads_ip_exclusivity
      WHERE ipKey=${ip} LIMIT 1 FOR UPDATE
    `);
    const owner = (selected[0] as unknown as Owner[])[0] ?? null;
    if (h2AdsIpOwnershipDenied(input.instanceId,owner))
      return deny("ip_exclusivity_conflict",owner ? Number(owner.ownerInstanceId) : null);
    return { allowed: true } as const;
  });
}

export type H2AdsIpHistoryEntry = {
  id: number;
  instanceId: number;
  workerId: number;
  observedIp: string;
  observedAt: Date;
};

async function insertHistory(instanceId: number, workerId: number, observedIp: string): Promise<void> {
  const db = await requireDb();
  await ensureH2AdsIpOwnership();
  await rememberObservedIp(db,instanceId,observedIp);
  await db.execute(sql`
    INSERT INTO h2ads_instance_ip_history (instanceId, workerId, observedIp)
    VALUES (${instanceId}, ${workerId}, ${observedIp})
  `);
}

export async function recordH2AdsRuntimeIp(input: { workerId: number; instanceId: number; observedIp: string }): Promise<boolean> {
  const observedIp = input.observedIp.trim();
  if (!observedIp || observedIp.length > 64) return false;
  const db = await requireDb();
  await ensureHistoryTable();

  const assignments = await db.select({ id: h2AdsInstanceWorkerAssignments.id }).from(h2AdsInstanceWorkerAssignments).where(and(eq(h2AdsInstanceWorkerAssignments.instanceId, input.instanceId), eq(h2AdsInstanceWorkerAssignments.workerId, input.workerId))).limit(1);
  if (!assignments[0]) return false;

  const runs = await db.select({ id: h2AdsInstanceBrowserRuns.id, state: h2AdsInstanceBrowserRuns.state, observedIp: h2AdsInstanceBrowserRuns.observedIp }).from(h2AdsInstanceBrowserRuns).where(and(eq(h2AdsInstanceBrowserRuns.instanceId, input.instanceId), eq(h2AdsInstanceBrowserRuns.workerId, input.workerId))).limit(1);
  const run = runs[0];
  if (!run || run.state !== "browser_open") return false;

  await ensureH2AdsIpOwnership();
  await rememberObservedIp(db,input.instanceId,observedIp);
  const latest = await db.execute(sql`
    SELECT observedIp
    FROM h2ads_instance_ip_history
    WHERE instanceId = ${input.instanceId}
    ORDER BY id DESC
    LIMIT 1
  `);
  const latestRows = latest[0] as unknown as Array<{ observedIp: string }>;
  const latestIp = latestRows[0]?.observedIp ?? null;

  if (run.observedIp === observedIp) {
    if (latestIp !== observedIp) await insertHistory(input.instanceId, input.workerId, observedIp);
    return true;
  }

  if (!latestIp && run.observedIp) {
    await insertHistory(input.instanceId, input.workerId, run.observedIp);
  }

  await db.update(h2AdsInstanceBrowserRuns).set({ observedIp, lastChangedAt: new Date() }).where(eq(h2AdsInstanceBrowserRuns.id, run.id));
  if (latestIp !== observedIp) {
    await insertHistory(input.instanceId, input.workerId, observedIp);
  }
  return true;
}

export async function listH2AdsIpHistory(instanceId: number, limit = 20): Promise<H2AdsIpHistoryEntry[]> {
  const safeLimit = Math.max(1, Math.min(100, Math.trunc(limit)));
  const db = await requireDb();
  await ensureHistoryTable();
  const result = await db.execute(sql`
    SELECT id, instanceId, workerId, observedIp, observedAt
    FROM h2ads_instance_ip_history
    WHERE instanceId = ${instanceId}
    ORDER BY id DESC
    LIMIT ${safeLimit}
  `);
  return result[0] as unknown as H2AdsIpHistoryEntry[];
}

export async function deleteH2AdsIpHistory(instanceId: number): Promise<void> {
  const db = await requireDb();
  await ensureHistoryTable();
  // The permanent ownership ledger is retained even when detailed profile history is removed.
  await ensureH2AdsIpOwnership();
  await db.execute(sql`DELETE FROM h2ads_instance_ip_history WHERE instanceId = ${instanceId}`);
}
