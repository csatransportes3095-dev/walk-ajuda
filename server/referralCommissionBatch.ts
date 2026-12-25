import { sql } from "drizzle-orm";
import { ensureCommissionManualSchema } from "./referralCommissionManual";
import { classifyAdminCommission } from "../shared/adminCommissionFilters";
import { commissionReferrerKey, planCommissionConsolidation, validateCommissionConsolidation, type ConsolidationRow } from "../shared/commissionConsolidation";

type Db = NonNullable<Awaited<ReturnType<typeof import("./db").getDb>>>;
type BatchRow = ConsolidationRow & { batchStatus?: string | null };
type LoadRows = (db: Db) => Promise<BatchRow[]>;

let schemaReady: Promise<void> | null = null;
export async function ensureCommissionBatchSchema(db: Db) {
  await ensureCommissionManualSchema(db);
  if (!schemaReady) schemaReady = (async () => {
    await db.execute(sql`CREATE TABLE IF NOT EXISTS referralCommissionBatches (
      id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
      referrerPhone VARCHAR(11) NOT NULL,
      totalCents BIGINT NOT NULL,
      itemCount INT NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'liberado',
      releasedBy VARCHAR(100) NOT NULL,
      releasedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      paidBy VARCHAR(100) NULL,
      paidAt TIMESTAMP NULL,
      paymentReference VARCHAR(128) NULL,
      UNIQUE KEY uq_commission_batch_reference (paymentReference),
      KEY idx_commission_batch_referrer (referrerPhone,status)
    ) ENGINE=InnoDB`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS referralCommissionBatchItems (
      registrationId BIGINT NOT NULL PRIMARY KEY,
      batchId BIGINT NOT NULL,
      commissionValue BIGINT NOT NULL,
      KEY idx_commission_batch_items (batchId),
      CONSTRAINT fk_commission_batch_items FOREIGN KEY (batchId) REFERENCES referralCommissionBatches(id)
    ) ENGINE=InnoDB`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS referralCommissionBatchReversedItems (
      batchId BIGINT NOT NULL,
      registrationId BIGINT NOT NULL,
      commissionValue BIGINT NOT NULL,
      reversedBy VARCHAR(100) NOT NULL,
      reversedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (batchId,registrationId),
      KEY idx_commission_reversed_registration (registrationId),
      CONSTRAINT fk_commission_reversed_batch FOREIGN KEY (batchId) REFERENCES referralCommissionBatches(id)
    ) ENGINE=InnoDB`);
  })().catch(error => { schemaReady = null; throw error; });
  await schemaReady;
}

// The legacy ADM mutations and the new batch mutations share a connection-scoped
// MySQL lock. Hold it until all writes/transactions have completed. Never use a
// pooled db.execute for GET_LOCK/RELEASE_LOCK (they could use different sessions).
export async function withCommissionWriteLock<T>(db: Db, operation: () => Promise<T>): Promise<T> {
  // drizzle(connectionString) exposes mysql2's callback-based Pool as $client,
  // while drizzle(mysql2/promise.createPool(...)) exposes a PromisePool.
  // Calling raw getConnection() without a callback returns undefined AND emits
  // an uncaught exception later. Normalize before ever acquiring a connection.
  const rawPool = (db as any).$client;
  const pool = typeof rawPool?.promise === "function" ? rawPool.promise() : rawPool;
  if (!pool || typeof pool.getConnection !== "function") throw new Error("Bloqueio financeiro indisponível.");
  const conn = await pool.getConnection();
  if (!conn || typeof conn.query !== "function" || typeof conn.release !== "function" || typeof conn.destroy !== "function") {
    if (typeof conn?.destroy === "function") conn.destroy();
    throw new Error("Conexão de bloqueio financeiro indisponível.");
  }
  let acquired = false;
  let reusable = false;
  const key = "CONCAT('h2-commission:', LEFT(SHA2(DATABASE(),256),40))";
  try {
    const [rows] = await conn.query("SELECT GET_LOCK(" + key + ", 5) AS acquired");
    const lockResult = rows?.[0]?.acquired;
    acquired = Number(lockResult) === 1;
    reusable = acquired || lockResult === 0 || lockResult === "0";
    if (!acquired) throw new Error("Outra alteração de comissões está em andamento. Tente novamente.");
    return await operation();
  } finally {
    if (acquired) {
      try {
        const [rows] = await conn.query("SELECT RELEASE_LOCK(" + key + ") AS released");
        reusable = Number(rows?.[0]?.released) === 1;
      } catch { reusable = false; }
    }
    if (reusable) conn.release();
    else conn.destroy();
  }
}

export async function assertCommissionNotInBatch(db: Db, registrationId: number) {
  await ensureCommissionBatchSchema(db);
  const rows: any = await db.execute(sql`SELECT batchId FROM referralCommissionBatchItems
    WHERE registrationId=${registrationId} LIMIT 1`);
  if (rows[0]?.length) throw new Error("Indicação vinculada a um lote. Utilize o registro consolidado.");
}

async function lockRegistrations(tx: any, ids: number[]) {
  const ordered = [...new Set(ids)].sort((a,b) => a-b);
  if (!ordered.length || ordered.some(id => !Number.isSafeInteger(id) || id <= 0))
    throw new Error("Indicações inválidas.");
  const values = sql.join(ordered.map(id => sql`${id}`), sql`,`);
  const locked: any = await tx.execute(sql`SELECT id FROM accessCodePhones
    WHERE id IN (${values}) ORDER BY id FOR UPDATE`);
  if (locked[0]?.length !== ordered.length) throw new Error("Indicação não encontrada.");
  await tx.execute(sql`SELECT id FROM orderStatusHistory WHERE registrationId IN (${values}) ORDER BY id FOR UPDATE`);
  await tx.execute(sql`SELECT id FROM referralCommissionAttributions WHERE registrationId IN (${values}) ORDER BY id FOR UPDATE`);
}

function actorName(actor: string) { return String(actor || "admin").slice(0,100); }

type Transaction = Parameters<Parameters<Db["transaction"]>[0]>[0];
type CommissionPlan = ReturnType<typeof planCommissionConsolidation>;

async function insertCommissionBatch(tx: Transaction, plan: CommissionPlan, actor: string) {
    const changedBy = actorName(actor);
    const result: any = await tx.execute(sql`INSERT INTO referralCommissionBatches
      (referrerPhone,totalCents,itemCount,status,releasedBy)
      VALUES (${plan.referrerKey},${plan.total},${plan.items.length},'liberado',${changedBy})`);
    const batchId = Number(result[0]?.insertId);
    if (!Number.isSafeInteger(batchId) || batchId <= 0) throw new Error("Falha ao criar lote.");
    for (const item of plan.items) {
      const { registrationId, commissionValue } = item;
      const prior: any = await tx.execute(sql`SELECT commissionValue,releaseStatus
        FROM referralCommissionManualOverrides WHERE registrationId=${registrationId} FOR UPDATE`);
      const prev = prior[0]?.[0];
      // The primary key on registrationId prevents allocating an indication twice,
      // including requests retried after a successful commit.
      await tx.execute(sql`INSERT INTO referralCommissionBatchItems
        (registrationId,batchId,commissionValue) VALUES (${registrationId},${batchId},${commissionValue})`);
      await tx.execute(sql`INSERT INTO referralCommissionManualOverrides
        (registrationId,commissionValue,releaseStatus,updatedBy)
        VALUES (${registrationId},${commissionValue},'liberado',${changedBy})
        ON DUPLICATE KEY UPDATE commissionValue=VALUES(commissionValue),
        releaseStatus=VALUES(releaseStatus),updatedBy=VALUES(updatedBy),updatedAt=NOW()`);
      await tx.execute(sql`INSERT INTO referralCommissionManualAudit
        (registrationId,oldValue,oldStatus,newValue,newStatus,changedBy)
        VALUES (${registrationId},${prev?.commissionValue ?? null},${prev?.releaseStatus ?? null},
          ${commissionValue},'liberado',${changedBy})`);
    }
    return { batchId, total: plan.total, count: plan.items.length };
}

/** Creates a payable ledger entry only. No Pix, gateway, or payment side effects. */
export async function releaseCommissionBatch(db: Db, loadRows: LoadRows, input: {
  referrerPhone: string; registrationIds: number[]; total: number;
}, actor: string) {
  await ensureCommissionBatchSchema(db);
  return withCommissionWriteLock(db, () => db.transaction(async tx => {
    await lockRegistrations(tx, input.registrationIds);
    const plan = planCommissionConsolidation(await loadRows(tx as unknown as Db), input.referrerPhone);
    validateCommissionConsolidation(plan, input);
    return insertCommissionBatch(tx, plan, actor);
  }));
}

/** Records the administrator's attestation of an already completed external
 * payment. It does not initiate or validate a transfer with a provider.
 */
export async function confirmCommissionBatchPayment(db: Db, loadRows: LoadRows, input: {
  batchId: number; paymentReference: string; confirmed: true;
}, actor: string) {
  await ensureCommissionBatchSchema(db);
  const reference = input.paymentReference.trim();
  if (!input.confirmed || reference.length < 8 || reference.length > 128)
    throw new Error("Informe a referência do comprovante e confirme que o pagamento já ocorreu.");
  return withCommissionWriteLock(db, () => db.transaction(async tx => {
    return confirmBatchInTransaction(tx, loadRows, input.batchId, reference, actor);
  }));
}


async function confirmBatchInTransaction(tx: Transaction, loadRows: LoadRows, batchId: number, reference: string, actor: string) {
    const result: any = await tx.execute(sql`SELECT id,referrerPhone,totalCents,itemCount,status
      FROM referralCommissionBatches WHERE id=${batchId} FOR UPDATE`);
    const batch = result[0]?.[0];
    if (!batch || batch.status !== "liberado") throw new Error("Lote inexistente, desfeito ou já confirmado.");
    const itemsResult: any = await tx.execute(sql`SELECT registrationId,commissionValue
      FROM referralCommissionBatchItems WHERE batchId=${batchId} ORDER BY registrationId FOR UPDATE`);
    const items = (itemsResult[0] || []) as Array<{registrationId: number; commissionValue: number}>;
    if (!items.length || items.length !== Number(batch.itemCount) ||
        items.reduce((sum,item) => sum + Number(item.commissionValue),0) !== Number(batch.totalCents))
      throw new Error("Composição do lote inconsistente. Nenhum pagamento registrado.");
    await lockRegistrations(tx, items.map(item => Number(item.registrationId)));
    await assertNoRecordedPayment(tx, items.map(item => Number(item.registrationId)));
    const rows = await loadRows(tx as unknown as Db);
    const priorReference: any = await tx.execute(sql`SELECT id FROM referralCommissionAttributions WHERE paymentReference=${reference} LIMIT 1 FOR UPDATE`);
    if (priorReference[0]?.length) throw new Error("Comprovante já utilizado.");
    const changedBy = actorName(actor);
    for (const item of items) {
      const id = Number(item.registrationId);
      const candidates = rows.filter(row => Number(row.registrationId) === id);
      const row = candidates[0];
      if (candidates.length !== 1 || !row || Number(row.batchId) !== batchId ||
          row.batchStatus !== "liberado" || classifyAdminCommission(row) !== "liberado" ||
          Number(row.commissionValue) !== Number(item.commissionValue) ||
          commissionReferrerKey(row.referredByPhone) !== batch.referrerPhone ||
          (row.frozenReferrerPhone && commissionReferrerKey(row.frozenReferrerPhone) !== batch.referrerPhone) ||
          row.consolidationBlocked || String(row.cartCouponCode ?? "").trim())
        throw new Error("Indicação alterada ou inválida. Nenhum pagamento registrado.");
      await tx.execute(sql`UPDATE orderStatusHistory SET commissionPaid=1 WHERE registrationId=${id}`);
      await tx.execute(sql`UPDATE referralCommissionAttributions
        SET commissionValue=${Number(item.commissionValue)}, status='paga',
          eligibleAt=COALESCE(eligibleAt,NOW()), paidAt=NOW(),paidBy=${changedBy},
          paymentReference=${reference},updatedAt=NOW()
        WHERE registrationId=${id}`);
    }
    await tx.execute(sql`UPDATE referralCommissionBatches SET status='paga',paidAt=NOW(),
      paidBy=${changedBy},paymentReference=${reference} WHERE id=${batchId}`);
    return { batchId: batchId, total: Number(batch.totalCents), count: items.length };
}

/** Checks raw historical flags even if a display projection masks an old payment.
 * Does not consult a bank; admin must attest that no external payment took place.
 */
async function assertNoRecordedPayment(tx: Transaction, ids: number[]) {
  const values = sql.join(ids.map(id => sql`${id}`), sql`,`);
  const history: any = await tx.execute(sql`SELECT id FROM orderStatusHistory
    WHERE registrationId IN (${values}) AND commissionPaid=1 LIMIT 1 FOR UPDATE`);
  const attributions: any = await tx.execute(sql`SELECT id FROM referralCommissionAttributions
    WHERE registrationId IN (${values}) AND
    (status='paga' OR paidAt IS NOT NULL OR NULLIF(TRIM(paymentReference),'') IS NOT NULL)
    LIMIT 1 FOR UPDATE`);
  if (history[0]?.length || attributions[0]?.length)
    throw new Error("Existe registro de pagamento. Operação bloqueada.");
}

async function returnCommissionToPending(tx: Transaction, registrationId: number, commissionValue: number, actor: string) {
  const result: any = await tx.execute(sql`SELECT commissionValue,releaseStatus
    FROM referralCommissionManualOverrides WHERE registrationId=${registrationId} FOR UPDATE`);
  const prior = result[0]?.[0];
  const changedBy = actorName(actor);
  await tx.execute(sql`INSERT INTO referralCommissionManualOverrides
    (registrationId,commissionValue,releaseStatus,updatedBy)
    VALUES (${registrationId},${commissionValue},'a_liberar',${changedBy})
    ON DUPLICATE KEY UPDATE commissionValue=VALUES(commissionValue),
      releaseStatus=VALUES(releaseStatus),updatedBy=VALUES(updatedBy),updatedAt=NOW()`);
  await tx.execute(sql`INSERT INTO referralCommissionManualAudit
    (registrationId,oldValue,oldStatus,newValue,newStatus,changedBy)
    VALUES (${registrationId},${prior?.commissionValue ?? commissionValue},
      ${prior?.releaseStatus ?? 'liberado'},${commissionValue},'a_liberar',${changedBy})`);
}

/** Reverses administrative release only, not an external payment. Archive
 * membership permanently before freeing the unique active-link slot. */
export async function undoCommissionBatchRelease(db: Db, loadRows: LoadRows, input: {
  batchId: number; total: number; count: number; confirmedUnpaid: true;
}, actor: string) {
  if (input.confirmedUnpaid !== true) throw new Error("Confirme que nenhum pagamento foi realizado.");
  await ensureCommissionBatchSchema(db);
  return withCommissionWriteLock(db, () => db.transaction(async tx => {
    const result: any = await tx.execute(sql`SELECT id,referrerPhone,totalCents,itemCount,status,paidAt,paymentReference
      FROM referralCommissionBatches WHERE id=${input.batchId} FOR UPDATE`);
    const batch = result[0]?.[0];
    if (!batch || batch.status !== "liberado" || batch.paidAt || batch.paymentReference ||
        Number(batch.totalCents) !== input.total || Number(batch.itemCount) !== input.count)
      throw new Error("Lote alterado, já desfeito ou pago.");
    const itemsResult: any = await tx.execute(sql`SELECT registrationId,commissionValue
      FROM referralCommissionBatchItems WHERE batchId=${input.batchId} ORDER BY registrationId FOR UPDATE`);
    const items = (itemsResult[0] || []) as Array<{ registrationId: number; commissionValue: number }>;
    if (!items.length || items.length !== input.count ||
        items.reduce((sum,item) => sum + Number(item.commissionValue),0) !== input.total)
      throw new Error("Composição do lote inconsistente.");
    const ids = items.map(item => Number(item.registrationId));
    await lockRegistrations(tx, ids);
    await assertNoRecordedPayment(tx, ids);
    const rows = await loadRows(tx as unknown as Db);
    for (const item of items) {
      const id = Number(item.registrationId);
      const candidates = rows.filter(row => Number(row.registrationId) === id);
      const row = candidates[0];
      if (candidates.length !== 1 || !row || Number(row.batchId) !== input.batchId ||
          row.batchStatus !== "liberado" || classifyAdminCommission(row) !== "liberado" ||
          Number(row.commissionValue) !== Number(item.commissionValue) || row.consolidationBlocked ||
          commissionReferrerKey(row.referredByPhone) !== batch.referrerPhone ||
          (row.frozenReferrerPhone && commissionReferrerKey(row.frozenReferrerPhone) !== batch.referrerPhone))
        throw new Error("Indicação alterada ou inválida. Nenhuma liberação desfeita.");
      await tx.execute(sql`INSERT INTO referralCommissionBatchReversedItems
        (batchId,registrationId,commissionValue,reversedBy)
        VALUES (${input.batchId},${id},${Number(item.commissionValue)},${actorName(actor)})`);
      await returnCommissionToPending(tx,id,Number(item.commissionValue),actor);
    }
    await tx.execute(sql`DELETE FROM referralCommissionBatchItems WHERE batchId=${input.batchId}`);
    await tx.execute(sql`UPDATE referralCommissionBatches SET status='desfeita' WHERE id=${input.batchId}`);
    return {batchId:input.batchId,total:input.total,count:input.count};
  }));
}

type LegacySelection = { referrerPhone: string; registrationIds: number[]; total: number };

/** Old individual releases are not silently migrated by a read. Only an explicit
 * administrator confirmation creates their consolidated ledger and records payment
 * atomically. A single old release works exactly like multiple old releases. */
export async function confirmLegacyCommissionPayment(db: Db, loadRows: LoadRows,
  input: LegacySelection & {paymentReference:string;confirmed:true}, actor: string) {
  const reference = input.paymentReference.trim();
  if (input.confirmed !== true || reference.length < 8 || reference.length > 128)
    throw new Error("Informe o comprovante e confirme o pagamento já realizado.");
  await ensureCommissionBatchSchema(db);
  return withCommissionWriteLock(db, () => db.transaction(async tx => {
    await lockRegistrations(tx,input.registrationIds);
    await assertNoRecordedPayment(tx,input.registrationIds);
    const plan = planCommissionConsolidation(await loadRows(tx as unknown as Db),input.referrerPhone,"liberado");
    validateCommissionConsolidation(plan,input);
    const batch = await insertCommissionBatch(tx,plan,actor);
    return confirmBatchInTransaction(tx,loadRows,batch.batchId,reference,actor);
  }));
}

export async function undoLegacyCommissionRelease(db: Db, loadRows: LoadRows,
  input: LegacySelection & {confirmedUnpaid:true}, actor: string) {
  if (input.confirmedUnpaid !== true) throw new Error("Confirme que nenhum pagamento foi realizado.");
  await ensureCommissionBatchSchema(db);
  return withCommissionWriteLock(db, () => db.transaction(async tx => {
    await lockRegistrations(tx,input.registrationIds);
    await assertNoRecordedPayment(tx,input.registrationIds);
    const plan = planCommissionConsolidation(await loadRows(tx as unknown as Db),input.referrerPhone,"liberado");
    validateCommissionConsolidation(plan,input);
    for (const item of plan.items) await returnCommissionToPending(tx,item.registrationId,item.commissionValue,actor);
    return {total:plan.total,count:plan.items.length};
  }));
}
