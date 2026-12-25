import { sql } from "drizzle-orm";
import { createHash } from "node:crypto";
import { ensureCommissionManualSchema } from "./referralCommissionManual";
import { classifyAdminCommission } from "../shared/adminCommissionFilters";
import { commissionReferrerKey, planCommissionConsolidation, validateCommissionConsolidation, canAuthorizeCommissionException, parseCommissionOrderPriceCents, COMMISSION_EXCEPTION_MIN_ORDER_CENTS, type CommissionExceptionRow } from "../shared/commissionConsolidation";

type Db = NonNullable<Awaited<ReturnType<typeof import("./db").getDb>>>;
type BatchRow = CommissionExceptionRow & { batchStatus?: string | null; batchTotal?: number | null; batchCount?: number | null; batchReferrerPhone?: string | null; manualAuditRevision?: string | null };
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
    await db.execute(sql`CREATE TABLE IF NOT EXISTS referralCommissionPixRequests (
      requestKey CHAR(64) NOT NULL PRIMARY KEY,
      batchId BIGINT NULL,
      totalCents BIGINT NOT NULL,
      itemCount INT NOT NULL,
      selectionJson TEXT NOT NULL,
      requestedBy VARCHAR(100) NOT NULL,
      requestedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      KEY idx_commission_pix_request_batch (batchId)
    ) ENGINE=InnoDB`);

  })().catch(error => { schemaReady = null; throw error; });
  await schemaReady;
}

// Exception metadata must never take down the existing commission ledger.
let exceptionSchemaReady: Promise<void> | null = null;
export async function ensureCommissionExceptionSchema(db: Db) {
  if (!exceptionSchemaReady) exceptionSchemaReady = (async () => {
    await db.execute(sql`CREATE TABLE IF NOT EXISTS referralCommissionExceptionAudit (
      id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
      registrationId BIGINT NOT NULL,
      referrerPhone VARCHAR(11) NOT NULL,
      commissionValue BIGINT NOT NULL,
      releaseStatus VARCHAR(20) NOT NULL,
      reason VARCHAR(512) NOT NULL,
      originalSnapshot LONGTEXT NOT NULL,
      batchId BIGINT NULL,
      authorizedBy VARCHAR(100) NOT NULL,
      authorizedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      KEY idx_commission_exception_registration (registrationId,id)
    ) ENGINE=InnoDB`);
  })().catch(error=>{exceptionSchemaReady=null;throw error;});
  await exceptionSchemaReady;
}

// Log diagnostic identifiers only: query bodies and parameters may contain PII.
export function logCommissionReadFailure(stage: string,error:unknown) {
  const e=error as {code?:unknown;errno?:unknown;cause?:{code?:unknown;errno?:unknown}} | null;
  const code=String(e?.cause?.code??e?.code??"unknown").replace(/[^a-zA-Z0-9_-]/g,"").slice(0,80);
  const errno=Number(e?.cause?.errno??e?.errno??0);
  console.error("[commission-read]",stage,"code="+code,"errno="+(Number.isSafeInteger(errno)?errno:0));
}

/** Read optional metadata separately from the known-working main SELECT.
 * No DDL here: this function is also called inside financial transactions.
 * A missing table/column or unsupported query disables exception authorization,
 * never turns an otherwise valid ledger into an empty one.
 */
export async function attachCommissionExceptionMetadata<T extends CommissionExceptionRow>(db:Db, rows:T[]) {
  const metadata=new Map<number,{reason:string|null;at:number|null;paid:boolean}>();
  try {
    const ids=[...new Set(rows.map(row=>row.registrationId))];
    for(let i=0;i<ids.length;i+=500) {
      const values=sql.join(ids.slice(i,i+500).map(id=>sql`${id}`),sql`,`);
      const audits:any=await db.execute(sql`SELECT registrationId,reason,UNIX_TIMESTAMP(authorizedAt)*1000 AS authorizedAt
        FROM referralCommissionExceptionAudit WHERE registrationId IN (${values}) ORDER BY id DESC`);
      for(const item of audits[0]||[]) {
        const id=Number(item.registrationId);
        if(!metadata.has(id))metadata.set(id,{reason:String(item.reason),at:Number(item.authorizedAt),paid:false});
      }
      const payments:any=await db.execute(sql`SELECT registrationId,status,paidAt,paidBy,paymentReference
        FROM referralCommissionAttributions WHERE registrationId IN (${values})`);
      for(const item of payments[0]||[]) {
        const id=Number(item.registrationId);
        const prior=metadata.get(id)||{reason:null,at:null,paid:false};
        prior.paid=prior.paid||item.status==="paga"||item.paidAt!=null||
          Boolean(String(item.paidBy||"").trim())||Boolean(String(item.paymentReference||"").trim());
        metadata.set(id,prior);
      }
    }
    return rows.map(row=>{
      const item=metadata.get(row.registrationId);
      return {...row,exceptionMetadataReady:true,hasRecordedPayment:Boolean(row.hasRecordedPayment||item?.paid),
        lastExceptionReason:item?.reason??null,lastExceptionAt:item?.at??null};
    });
  } catch(error) {
    logCommissionReadFailure("exception-metadata",error);
    return rows.map(row=>({...row,exceptionMetadataReady:false,hasRecordedPayment:Boolean(row.hasRecordedPayment),
      lastExceptionReason:null,lastExceptionAt:null}));
  }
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


type PixRequestScope = {
  requestKey: string; batchId: number | null; registrationIds: number[];
  total: number; selectionJson: string;
};

function pixScope(batchId: number | null, owner: string, items: readonly {registrationId:number;commissionValue:number;revision:string}[]): PixRequestScope {
  const ordered=[...items].sort((a,b)=>a.registrationId-b.registrationId);
  const selectionJson=JSON.stringify({batchId,owner,items:ordered});
  return {requestKey:createHash("sha256").update(selectionJson).digest("hex"),batchId,
    registrationIds:ordered.map(item=>item.registrationId),total:ordered.reduce((sum,item)=>sum+item.commissionValue,0),selectionJson};
}

/** The marker is scoped to the exact active release, not the customer's phone
 * alone. A different composition, amount, or manual re-release gets a new key.
 * There is no implicit financial migration of older individual releases.
 */
export function buildCommissionPixRequestScopes(rows: readonly BatchRow[]): PixRequestScope[] {
  const batches=new Map<number,BatchRow[]>();
  const legacy=new Map<string,BatchRow[]>();
  for(const row of rows) {
    const id=Number(row.batchId||0);
    if(id>0) {
      const group=batches.get(id)||[]; group.push(row); batches.set(id,group);
    } else {
      const key=commissionReferrerKey(row.referredByPhone);
      if(key){const group=legacy.get(key)||[];group.push(row);legacy.set(key,group);}
    }
  }
  const scopes:PixRequestScope[]=[];
  for(const [id,group] of batches) {
    const first=group[0];
    const owner=commissionReferrerKey(first.batchReferrerPhone);
    if(!owner || !Number.isSafeInteger(id) || !group.length || group.length>500 ||
       group.length!==Number(first.batchCount)) continue;
    if(group.some(row=>row.batchStatus!=="liberado" || classifyAdminCommission(row)!=="liberado" ||
      row.consolidationBlocked || String(row.cartCouponCode||"").trim() ||
      commissionReferrerKey(row.batchReferrerPhone)!==owner || commissionReferrerKey(row.referredByPhone)!==owner ||
      (row.frozenReferrerPhone && commissionReferrerKey(row.frozenReferrerPhone)!==owner) ||
      Number(row.batchCount)!==group.length || Number(row.batchTotal)!==Number(first.batchTotal) ||
      !Number.isSafeInteger(row.registrationId) || row.registrationId<=0 ||
      !Number.isSafeInteger(row.commissionValue) || Number(row.commissionValue)<=0)) continue;
    if(new Set(group.map(row=>row.registrationId)).size!==group.length) continue;
    const scope=pixScope(id,owner,group.map(row=>({registrationId:row.registrationId,commissionValue:Number(row.commissionValue),revision:"batch"})));
    if(Number.isSafeInteger(scope.total) && scope.total===Number(first.batchTotal))scopes.push(scope);
  }
  for(const [owner,group] of legacy) {
    try {
      const plan=planCommissionConsolidation(group,owner,"liberado");
      if(!plan.items.length)continue;
      const byId=new Map(group.map(row=>[row.registrationId,row]));
      scopes.push(pixScope(null,owner,plan.items.map(item=>({...item,revision:String(byId.get(item.registrationId)?.manualAuditRevision||"0")}))));
    } catch { /* ambiguous/invalid data cannot be marked */ }
  }
  return scopes;
}

/** Read-only enrichment; no WhatsApp message or payment is sent from this code. */
export async function attachCommissionPixRequestMarks<T extends BatchRow>(db:Db, rows:T[]) {
  const scopes=buildCommissionPixRequestScopes(rows);
  const byId=new Map<number,PixRequestScope>();
  const marks=new Map<string,{pixRequestedAt:number;pixRequestedBy:string}>();
  for(const scope of scopes) for(const id of scope.registrationIds) byId.set(id,scope);
  for(let start=0;start<scopes.length;start+=500) {
    const keys=scopes.slice(start,start+500).map(scope=>sql`${scope.requestKey}`);
    const result:any=await db.execute(sql`SELECT requestKey, UNIX_TIMESTAMP(requestedAt)*1000 AS requestedAt, requestedBy
      FROM referralCommissionPixRequests WHERE requestKey IN (${sql.join(keys,sql`,`)})`);
    for(const mark of result[0]||[]) marks.set(String(mark.requestKey),{pixRequestedAt:Number(mark.requestedAt),pixRequestedBy:String(mark.requestedBy)});
  }
  return rows.map(row=>{
    const scope=byId.get(row.registrationId);
    const mark=scope?marks.get(scope.requestKey):undefined;
    return {...row,pixRequestKey:scope?.requestKey??null,pixRequestedAt:mark?.pixRequestedAt??null,pixRequestedBy:mark?.pixRequestedBy??null};
  });
}

/** Stores an administrator's confirmation that they sent the request in
 * WhatsApp. It never changes the release, paid flags, balance or Pix gateway. */
export async function markCommissionPixRequested(db:Db,loadRows:LoadRows,input:{
  requestKey:string;registrationIds:number[];confirmedSent:true;
},actor:string) {
  if(input.confirmedSent!==true || !/^[0-9a-f]{64}$/.test(input.requestKey) ||
      !input.registrationIds.length || input.registrationIds.length>500)
    throw new Error("Confirme o envio da solicitação Pix.");
  await ensureCommissionBatchSchema(db);
  return withCommissionWriteLock(db,()=>db.transaction(async tx=>{
    await lockRegistrations(tx,input.registrationIds);
    await assertNoRecordedPayment(tx,input.registrationIds);
    const scopes=buildCommissionPixRequestScopes(await loadRows(tx as unknown as Db));
    const scope=scopes.find(item=>item.requestKey===input.requestKey);
    const ids=[...input.registrationIds].sort((a,b)=>a-b);
    if(!scope || ids.length!==scope.registrationIds.length || ids.some((id,i)=>id!==scope.registrationIds[i]))
      throw new Error("A liberação mudou. Atualize o painel antes de registrar a solicitação.");
    await tx.execute(sql`INSERT INTO referralCommissionPixRequests
      (requestKey,batchId,totalCents,itemCount,selectionJson,requestedBy)
      VALUES (${scope.requestKey},${scope.batchId},${scope.total},${ids.length},${scope.selectionJson},${actorName(actor)})
      ON DUPLICATE KEY UPDATE requestKey=VALUES(requestKey)`);
    const result:any=await tx.execute(sql`SELECT UNIX_TIMESTAMP(requestedAt)*1000 AS requestedAt,requestedBy
      FROM referralCommissionPixRequests WHERE requestKey=${scope.requestKey}`);
    const mark=result[0]?.[0];
    if(!mark)throw new Error("Falha ao registrar solicitação.");
    return {requestKey:scope.requestKey,pixRequestedAt:Number(mark.requestedAt),pixRequestedBy:String(mark.requestedBy)};
  }));
}


/** ADM authorization of a selected invalid/promotional referral only.
 * The original classification and value are preserved in an immutable audit
 * snapshot. This never initiates a payment or changes a product's policy.
 * Coupon exclusions, cancelled attributions and previous payments stay blocked.
 */
export async function authorizeCommissionException(db:Db,loadRows:LoadRows,input:{
  registrationId:number;referrerPhone:string;commissionValue:number;
  releaseStatus:"a_liberar"|"liberado";reason:string;confirmed:true;
},actor:string) {
  const reason=String(input.reason||"").trim();
  const owner=commissionReferrerKey(input.referrerPhone);
  const id=input.registrationId;
  if(input.confirmed!==true || !owner || !Number.isSafeInteger(id) || id<=0 ||
      !Number.isSafeInteger(input.commissionValue) || input.commissionValue<=0 || input.commissionValue>100_000_000 ||
      !["a_liberar","liberado"].includes(input.releaseStatus) || reason.length<5 || reason.length>512 ||
      !String(actor||"").trim())
    throw new Error("Informe o valor, motivo e confirme a exceção administrativa.");
  await ensureCommissionBatchSchema(db);
  await ensureCommissionExceptionSchema(db);
  return withCommissionWriteLock(db,()=>db.transaction(async tx=>{
    await lockRegistrations(tx,[id]);
    await assertNoRecordedPayment(tx,[id]);
    const rows=await loadRows(tx as unknown as Db);
    const matches=rows.filter(row=>row.registrationId===id);
    const row=matches[0];
    if(matches.length!==1 || !row || commissionReferrerKey(row.referredByPhone)!==owner ||
      !canAuthorizeCommissionException(row))
      throw new Error("Indicação não elegível para exceção. Confira o valor do pedido (acima de R$ 450), titular, cupom, cancelamento e pagamento.");
    const links:any=await tx.execute(sql`SELECT batchId FROM referralCommissionBatchItems WHERE registrationId=${id} FOR UPDATE`);
    if(links[0]?.length)throw new Error("Indicação já vinculada a um lote.");
    const order:any=await tx.execute(sql`SELECT cartCouponCode FROM accessCodePhones WHERE id=${id} FOR UPDATE`);
    if(String(order[0]?.[0]?.cartCouponCode||"").trim())throw new Error("Pedido com cupom não permite esta exceção.");
    // Read the recorded purchase price from the locked history, never from input.
    const priceResult:any=await tx.execute(sql`SELECT pricePaid FROM orderStatusHistory
      WHERE registrationId=${id} AND pricePaid IS NOT NULL AND TRIM(pricePaid)!=''
      ORDER BY createdAt ASC,id ASC LIMIT 1 FOR UPDATE`);
    const purchasePrice=priceResult[0]?.[0]?.pricePaid;
    const purchaseCents=parseCommissionOrderPriceCents(purchasePrice);
    if(purchaseCents===null || purchaseCents<=COMMISSION_EXCEPTION_MIN_ORDER_CENTS ||
      purchaseCents!==parseCommissionOrderPriceCents(row.productPurchasePrice))
      throw new Error("O valor registrado do pedido precisa ser superior a R$ 450,00.");
    const attributionResult:any=await tx.execute(sql`SELECT id,referrerPhone,commissionRule,commissionValue,status,
      invalidReason,invalidatedAt,eligibleAt,paidBy FROM referralCommissionAttributions WHERE registrationId=${id} FOR UPDATE`);
    const attributions=attributionResult[0]||[];
    if(attributions.length>1)throw new Error("Indicação com atribuições duplicadas.");
    const attribution=attributions[0];
    if(attribution && (["paga","cancelada"].includes(String(attribution.status)) || String(attribution.paidBy||"").trim() ||
      commissionReferrerKey(attribution.referrerPhone)!==owner ||
      /cupom/i.test(String(attribution.invalidReason||""))))
      throw new Error("Atribuição original bloqueada.");
    const historyResult:any=await tx.execute(sql`SELECT id,referralInvalid,referralInvalidReason,referralInvalidAt
      FROM orderStatusHistory WHERE registrationId=${id} ORDER BY id FOR UPDATE`);
    const history=historyResult[0]||[];
    if(!history.length || history.some((h:any)=>/cupom/i.test(String(h.referralInvalidReason||""))))
      throw new Error("Histórico original indisponível ou bloqueado por cupom.");
    const priorResult:any=await tx.execute(sql`SELECT commissionValue,releaseStatus,updatedBy,updatedAt
      FROM referralCommissionManualOverrides WHERE registrationId=${id} FOR UPDATE`);
    const prior=priorResult[0]?.[0]??null;
    const snapshot=JSON.stringify({attribution:attribution??null,history,manualOverride:prior,
      productPurchasePrice:purchasePrice,productPurchaseCents:purchaseCents,minimumExclusiveCents:COMMISSION_EXCEPTION_MIN_ORDER_CENTS,
      originalCommissionValue:Number(row.commissionValue??0),originalReason:row.referralInvalidReason??null,
      originalStatus:row.commissionStatus??null,originalRule:row.frozenCommissionRule??null});
    const changedBy=actorName(actor);
    if(attribution) {
      // Change only this frozen attribution, retaining the original in the audit.
      await tx.execute(sql`UPDATE referralCommissionAttributions SET
        commissionRule='manual_admin',commissionValue=${input.commissionValue},status='elegivel',
        invalidReason=NULL,invalidatedAt=NULL,eligibleAt=NOW(),updatedAt=NOW()
        WHERE id=${Number(attribution.id)} AND registrationId=${id}`);
    }
    await tx.execute(sql`UPDATE orderStatusHistory SET referralInvalid=0,
      referralInvalidReason=NULL,referralInvalidAt=NULL WHERE registrationId=${id} AND referralInvalid=1`);
    await tx.execute(sql`INSERT INTO referralCommissionManualOverrides
      (registrationId,commissionValue,releaseStatus,updatedBy)
      VALUES (${id},${input.commissionValue},'a_liberar',${changedBy})
      ON DUPLICATE KEY UPDATE commissionValue=VALUES(commissionValue),
      releaseStatus=VALUES(releaseStatus),updatedBy=VALUES(updatedBy),updatedAt=NOW()`);
    await tx.execute(sql`INSERT INTO referralCommissionManualAudit
      (registrationId,oldValue,oldStatus,newValue,newStatus,changedBy)
      VALUES (${id},${prior?.commissionValue??Number(row.commissionValue??0)},
        ${prior?.releaseStatus??"nao_elegivel"},${input.commissionValue},'a_liberar',${changedBy})`);
    const refreshed=(await loadRows(tx as unknown as Db)).filter(candidate=>candidate.registrationId===id);
    const plan=planCommissionConsolidation(refreshed,owner);
    validateCommissionConsolidation(plan,{registrationIds:[id],total:input.commissionValue});
    // An explicit release covers only the authorized indication, not all other
    // pending commissions of this beneficiary.
    const batch=input.releaseStatus==="liberado"?await insertCommissionBatch(tx,plan,actor):null;
    await tx.execute(sql`INSERT INTO referralCommissionExceptionAudit
      (registrationId,referrerPhone,commissionValue,releaseStatus,reason,originalSnapshot,batchId,authorizedBy)
      VALUES (${id},${owner},${input.commissionValue},${input.releaseStatus},${reason},${snapshot},${batch?.batchId??null},${changedBy})`);
    return {registrationId:id,total:input.commissionValue,releaseStatus:input.releaseStatus,batchId:batch?.batchId??null};
  }));
}
