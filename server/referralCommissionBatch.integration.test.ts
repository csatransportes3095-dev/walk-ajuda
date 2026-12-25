import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createPool } from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { sql } from "drizzle-orm";
import { assertCommissionNotInBatch, confirmCommissionBatchPayment, ensureCommissionBatchSchema, releaseCommissionBatch, withCommissionWriteLock, undoCommissionBatchRelease, confirmLegacyCommissionPayment, undoLegacyCommissionRelease, attachCommissionPixRequestMarks, markCommissionPixRequested, buildCommissionPixRequestScopes, authorizeCommissionException, ensureCommissionExceptionSchema, attachCommissionExceptionMetadata } from "./referralCommissionBatch";

const fixtureUrl = process.env.COMMISSION_BATCH_TEST_DB;
const phone = "11987654321";
type Db = Parameters<typeof releaseCommissionBatch>[0];
let closeDb: (() => Promise<void>) | undefined;
let db: Db;

// Do not permit these fixtures to run against any production or remote DB.
if (fixtureUrl) {
  const uri = new URL(fixtureUrl);
  if (uri.protocol !== "mysql:" || uri.hostname !== "127.0.0.1" || uri.pathname !== "/commission_batch_test")
    throw new Error("Commission batch fixture requires a disposable localhost database.");
}

async function seed(id: number, amount = 5000, owner = phone) {
  await db.execute(sql`INSERT INTO accessCodePhones(id,ownerPhone,amount) VALUES (${id},${owner},${amount})`);
  await db.execute(sql`INSERT INTO orderStatusHistory(id,registrationId,commissionPaid,referralInvalid) VALUES (${id},${id},0,0)`);
  await db.execute(sql`INSERT INTO referralCommissionAttributions(id,registrationId,commissionValue,status,referrerPhone,commissionRule) VALUES (${id},${id},${amount},'em_analise',${owner},'fixed_option')`);
}
async function loadRows(connection: Db) {
  const result: any = await connection.execute(sql`SELECT a.id AS registrationId,a.ownerPhone AS referredByPhone,
    COALESCE(o.commissionValue,a.amount) AS commissionValue,o.releaseStatus AS manualStatus,
    h.commissionPaid,h.referralInvalid,r.status AS commissionStatus,
    i.batchId,b.status AS batchStatus,b.totalCents AS batchTotal,b.itemCount AS batchCount,b.referrerPhone AS batchReferrerPhone,
    h.pricePaid AS productPurchasePrice,r.commissionRule AS frozenCommissionRule,r.referrerPhone AS frozenReferrerPhone,
    COALESCE(r.invalidReason,h.referralInvalidReason) AS referralInvalidReason,a.cartCouponCode,
    (h.commissionPaid=1 OR r.status='paga') AS recordedPayment,
    (SELECT CAST(MAX(audit.id) AS CHAR) FROM referralCommissionManualAudit audit WHERE audit.registrationId=a.id) AS manualAuditRevision
    FROM accessCodePhones a
    JOIN orderStatusHistory h ON h.registrationId=a.id
    JOIN referralCommissionAttributions r ON r.registrationId=a.id
    LEFT JOIN referralCommissionManualOverrides o ON o.registrationId=a.id
    LEFT JOIN referralCommissionBatchItems i ON i.registrationId=a.id
    LEFT JOIN referralCommissionBatches b ON b.id=i.batchId`);
  const rows=(result[0] as any[]).map(row => ({...row, registrationId:Number(row.registrationId),
    commissionValue:Number(row.commissionValue), batchId:row.batchId ? Number(row.batchId) : null,
    promotionNoCommission:row.frozenCommissionRule==='promotion_no_commission',hasRecordedPayment:Boolean(row.recordedPayment),
    consolidationBlocked:Number(row.commissionPaid) === 1 || Number(row.referralInvalid) === 1}));
  return attachCommissionExceptionMetadata(connection,rows);
}
async function count(table: "referralCommissionExceptionAudit" | "referralCommissionPixRequests" | "referralCommissionBatches" | "referralCommissionBatchReversedItems" | "referralCommissionBatchItems" | "referralCommissionManualAudit" | "referralCommissionManualOverrides") {
  const result: any = await db.execute(sql`SELECT COUNT(*) AS n FROM ${sql.identifier(table)}`);
  return Number(result[0][0].n);
}
const release = (ids: number[], total = ids.length * 5000, owner = phone) =>
  releaseCommissionBatch(db,loadRows,{referrerPhone:owner,registrationIds:ids,total},"fixture-admin");
const confirm = (batchId: number, reference = "fixture-reference-001") =>
  confirmCommissionBatchPayment(db,loadRows,{batchId,paymentReference:reference,confirmed:true},"fixture-admin");

describe.skipIf(!fixtureUrl)("isolated MySQL commission batch transactions using production URL constructor", () => {
  beforeAll(async () => {
    // Match getDb() in production, which constructs drizzle from a URL.
    db = drizzle(fixtureUrl!) as Db;
    const client = (db as any).$client;
    closeDb = () => (typeof client.promise === "function" ? client.promise() : client).end();
    expect(typeof client.promise).toBe("function");
    await db.execute(sql`CREATE TABLE IF NOT EXISTS accessCodePhones (id BIGINT PRIMARY KEY,ownerPhone VARCHAR(32),amount BIGINT,cartCouponCode VARCHAR(100) NULL)`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS orderStatusHistory (id BIGINT PRIMARY KEY,registrationId BIGINT,commissionPaid INT,referralInvalid INT,referralInvalidReason VARCHAR(512) NULL,referralInvalidAt TIMESTAMP NULL,
      pricePaid VARCHAR(100) NULL,createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,INDEX(registrationId))`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS referralCommissionAttributions (
      id BIGINT PRIMARY KEY,registrationId BIGINT,commissionValue BIGINT,status VARCHAR(20),eligibleAt TIMESTAMP NULL,
      referrerPhone VARCHAR(32) NULL,commissionRule VARCHAR(32) NULL,invalidReason VARCHAR(512) NULL,invalidatedAt TIMESTAMP NULL,
      paidAt TIMESTAMP NULL,paidBy VARCHAR(100),paymentReference VARCHAR(128),updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX(registrationId))`);
    await ensureCommissionBatchSchema(db);
    await ensureCommissionExceptionSchema(db);
  }, 30000);
  beforeEach(async () => {
    await db.execute(sql`DROP TRIGGER IF EXISTS fail_commission_fixture_audit`);
    await db.execute(sql`DROP TRIGGER IF EXISTS fail_commission_exception_fixture`);
    for (const table of ["referralCommissionExceptionAudit","referralCommissionPixRequests","referralCommissionBatchReversedItems","referralCommissionBatchItems","referralCommissionBatches","referralCommissionManualAudit",
      "referralCommissionManualOverrides","referralCommissionAttributions","orderStatusHistory","accessCodePhones"])
      await db.execute(sql`DELETE FROM ${sql.identifier(table)}`);
  });
  afterAll(async () => { if (closeDb) await closeDb(); });
  it("also supports a PromisePool supplied explicitly to drizzle", async () => {
    const pool = createPool(fixtureUrl!);
    try {
      const promisedDb = drizzle(pool) as Db;
      await expect(withCommissionWriteLock(promisedDb,async () => "acquired")).resolves.toBe("acquired");
    } finally { await pool.end(); }
  });
  it.each([1,2,10])("creates exactly one record for %i indications, no paid flags", async n => {
    for (let i=1;i<=n;i++) await seed(i);
    const result = await release(Array.from({length:n},(_,i)=>i+1));
    expect(result.total).toBe(5000*n);
    expect(result.count).toBe(n);
    expect(await count("referralCommissionBatches")).toBe(1);
    expect(await count("referralCommissionBatchItems")).toBe(n);
    expect(await count("referralCommissionManualAudit")).toBe(n);
    expect((await loadRows(db)).every(row=>row.commissionPaid===0 && row.manualStatus==="liberado")).toBe(true);
  });
  it("rejects zero, stale values, partial group, and a mismatched beneficiary", async () => {
    await expect(release([],0)).rejects.toThrow();
    await seed(1); await seed(2);
    await expect(release([1,2],9999)).rejects.toThrow();
    await expect(release([1],5000)).rejects.toThrow();
    await expect(release([1,2],10000,"11911112222")).rejects.toThrow();
    expect(await count("referralCommissionBatches")).toBe(0);
  });
  it("serializes concurrent requests and blocks legacy mutation on grouped items", async () => {
    await seed(1); await seed(2);
    const outcomes = await Promise.allSettled([release([1,2]),release([1,2])]);
    expect(outcomes.filter(x=>x.status==="fulfilled")).toHaveLength(1);
    expect(await count("referralCommissionBatches")).toBe(1);
    await expect(withCommissionWriteLock(db,()=>assertCommissionNotInBatch(db,1))).rejects.toThrow();
    await expect(release([1,2])).rejects.toThrow();
  }, 20000);
  it("rolls back the batch, links and manual overrides if any audit write fails", async () => {
    await seed(1); await seed(2);
    await db.execute(sql.raw("CREATE TRIGGER fail_commission_fixture_audit BEFORE INSERT ON referralCommissionManualAudit FOR EACH ROW BEGIN IF NEW.registrationId = 2 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'fixture rollback'; END IF; END"));
    await expect(release([1,2])).rejects.toThrow();
    expect(await count("referralCommissionBatches")).toBe(0);
    expect(await count("referralCommissionBatchItems")).toBe(0);
    expect(await count("referralCommissionManualOverrides")).toBe(0);
    expect(await count("referralCommissionManualAudit")).toBe(0);
    expect((await loadRows(db)).every(row=>row.commissionPaid===0)).toBe(true);
  });
  it("requires a reference and marks the whole batch paid only on explicit external confirmation", async () => {
    await seed(1); await seed(2);
    const batch = await release([1,2]);
    await expect(confirm(batch.batchId,"x")).rejects.toThrow();
    expect((await loadRows(db)).every(row=>row.commissionPaid===0)).toBe(true);
    expect(await confirm(batch.batchId)).toMatchObject({total:10000,count:2});
    expect((await loadRows(db)).every(row=>row.commissionPaid===1 && row.batchStatus==="paga")).toBe(true);
    await expect(confirm(batch.batchId)).rejects.toThrow();
  });
  it("rejects a reused receipt and a batch whose eligibility changed", async () => {
    await seed(1); await seed(2);
    const first = await release([1,2]);
    await confirm(first.batchId);
    await seed(3);
    const second = await release([3]);
    await expect(confirm(second.batchId)).rejects.toThrow();
    await db.execute(sql`UPDATE orderStatusHistory SET referralInvalid=1 WHERE registrationId=3`);
    await expect(confirm(second.batchId,"fixture-reference-002")).rejects.toThrow();
    expect((await loadRows(db)).find(row=>row.registrationId===3)?.commissionPaid).toBe(0);
  });
  const undo = (batchId:number, count:number, total=count*5000) =>
    undoCommissionBatchRelease(db,loadRows,{batchId,count,total,confirmedUnpaid:true},"fixture-admin");

  async function seedLegacy(id:number) {
    await seed(id);
    await db.execute(sql`INSERT INTO referralCommissionManualOverrides
      (registrationId,commissionValue,releaseStatus,updatedBy) VALUES (${id},5000,'liberado','fixture-admin')`);
  }

  it.each([1,2])("undoes %i indications, archives original batch and permits one new release",async n=>{
    const ids=Array.from({length:n},(_,i)=>i+1);
    for(const id of ids)await seed(id);
    const batch=await release(ids);
    await expect(undo(batch.batchId,n,n*5000-1)).rejects.toThrow();
    expect(await count("referralCommissionBatchItems")).toBe(n);
    expect(await undo(batch.batchId,n)).toMatchObject({total:n*5000,count:n});
    expect(await count("referralCommissionBatches")).toBe(1);
    expect(await count("referralCommissionBatchItems")).toBe(0);
    expect(await count("referralCommissionBatchReversedItems")).toBe(n);
    expect(await count("referralCommissionManualAudit")).toBe(n*2);
    expect((await loadRows(db)).every(row=>row.commissionPaid===0 && row.manualStatus==="a_liberar")).toBe(true);
    const archive:any=await db.execute(sql`SELECT b.status,a.commissionValue,a.reversedBy FROM referralCommissionBatches b
      JOIN referralCommissionBatchReversedItems a ON a.batchId=b.id WHERE b.id=${batch.batchId}`);
    expect(archive[0]).toHaveLength(n);
    expect(archive[0].every((row:any)=>row.status==="desfeita" && Number(row.commissionValue)===5000 && row.reversedBy==="fixture-admin")).toBe(true);
    await expect(undo(batch.batchId,n)).rejects.toThrow();
    await expect(confirm(batch.batchId)).rejects.toThrow();
    const second=await release(ids);
    expect(second.batchId).not.toBe(batch.batchId);
    expect(await count("referralCommissionBatchItems")).toBe(n);
    expect(await count("referralCommissionBatchReversedItems")).toBe(n);
  });
  it("blocks undo if paid flags or receipt evidence exist, including paid batches",async()=>{
    await seed(1);
    const batch=await release([1]);
    await db.execute(sql`UPDATE referralCommissionAttributions SET paymentReference='external-evidence' WHERE registrationId=1`);
    await expect(undo(batch.batchId,1)).rejects.toThrow();
    await db.execute(sql`UPDATE referralCommissionAttributions SET paymentReference=NULL WHERE registrationId=1`);
    await confirm(batch.batchId);
    await expect(undo(batch.batchId,1)).rejects.toThrow();
    expect(await count("referralCommissionBatchReversedItems")).toBe(0);
    expect(await count("referralCommissionBatchItems")).toBe(1);
  });
  it("rolls back every undo change if an audit write fails",async()=>{
    await seed(1);await seed(2);
    const batch=await release([1,2]);
    await db.execute(sql.raw("CREATE TRIGGER fail_commission_fixture_audit BEFORE INSERT ON referralCommissionManualAudit FOR EACH ROW BEGIN IF NEW.registrationId = 2 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'fixture rollback'; END IF; END"));
    await expect(undo(batch.batchId,2)).rejects.toThrow();
    expect(await count("referralCommissionBatchReversedItems")).toBe(0);
    expect(await count("referralCommissionBatchItems")).toBe(2);
    expect((await loadRows(db)).every(row=>row.manualStatus==="liberado")).toBe(true);
  });
  it("serializes undo versus confirmation so only one can succeed",async()=>{
    await seed(1);await seed(2);
    const batch=await release([1,2]);
    const outcomes=await Promise.allSettled([undo(batch.batchId,2),confirm(batch.batchId)]);
    expect(outcomes.filter(x=>x.status==="fulfilled")).toHaveLength(1);
    const rows=await loadRows(db);
    expect(rows.every(row=>row.commissionPaid===1 && row.batchStatus==="paga") ||
      rows.every(row=>row.commissionPaid===0 && row.manualStatus==="a_liberar" && !row.batchId)).toBe(true);
  },20000);
  it.each([1,2])("confirms %i previously released indications atomically with one receipt and batch",async n=>{
    const ids=Array.from({length:n},(_,i)=>i+1);
    for(const id of ids)await seedLegacy(id);
    expect(await count("referralCommissionBatches")).toBe(0);
    const input={referrerPhone:phone,registrationIds:ids,total:5000*n,paymentReference:"fixture-legacy-001",confirmed:true as const};
    await expect(confirmLegacyCommissionPayment(db,loadRows,{...input,total:input.total-1},"fixture-admin")).rejects.toThrow();
    expect(await count("referralCommissionBatches")).toBe(0);
    const result=await confirmLegacyCommissionPayment(db,loadRows,input,"fixture-admin");
    expect(result).toMatchObject({total:5000*n,count:n});
    expect(await count("referralCommissionBatches")).toBe(1);
    expect((await loadRows(db)).every(row=>row.commissionPaid===1 && row.batchStatus==="paga")).toBe(true);
    await expect(confirmLegacyCommissionPayment(db,loadRows,input,"fixture-admin")).rejects.toThrow();
  });
  it("undoes an old single release without creating a batch or payment",async()=>{
    await seedLegacy(1);
    const input={referrerPhone:phone,registrationIds:[1],total:5000,confirmedUnpaid:true as const};
    await expect(undoLegacyCommissionRelease(db,loadRows,input,"fixture-admin")).resolves.toMatchObject({total:5000,count:1});
    expect(await count("referralCommissionBatches")).toBe(0);
    expect(await count("referralCommissionManualAudit")).toBe(1);
    expect((await loadRows(db))[0]).toMatchObject({commissionPaid:0,manualStatus:"a_liberar"});
    await expect(undoLegacyCommissionRelease(db,loadRows,input,"fixture-admin")).rejects.toThrow();
    await expect(release([1])).resolves.toMatchObject({total:5000,count:1});
  });
  const markPix=async (ids:number[],key:string,actor="fixture-admin")=>
    markCommissionPixRequested(db,loadRows,{requestKey:key,registrationIds:ids,confirmedSent:true},actor);

  it.each([1,2])("persists Pix requested for %i released indications without recording payment",async n=>{
    const ids=Array.from({length:n},(_,i)=>i+1);
    for(const id of ids)await seed(id);
    const batch=await release(ids);
    const before=await attachCommissionPixRequestMarks(db,await loadRows(db));
    expect(before.every(row=>row.pixRequestedAt===null)).toBe(true);
    const key=before[0].pixRequestKey!;
    expect(key).toMatch(/^[a-f0-9]{64}$/);
    expect(before.every(row=>row.pixRequestKey===key)).toBe(true);
    await expect(markPix([999],key)).rejects.toThrow();
    const mark=await markPix(ids,key);
    expect(mark.pixRequestedAt).toBeGreaterThan(0);
    expect(await markPix(ids,key,"other-admin")).toEqual(mark);
    expect(await count("referralCommissionPixRequests")).toBe(1);
    const refreshed=await attachCommissionPixRequestMarks(db,await loadRows(db));
    expect(refreshed.every(row=>row.pixRequestedAt===mark.pixRequestedAt && row.pixRequestedBy==="fixture-admin" &&
      row.batchStatus==="liberado" && row.commissionPaid===0)).toBe(true);
    expect(await count("referralCommissionBatches")).toBe(1);
    await undo(batch.batchId,n);
    expect((await attachCommissionPixRequestMarks(db,await loadRows(db))).every(row=>row.pixRequestKey===null)).toBe(true);
    await expect(markPix(ids,key)).rejects.toThrow();
    await release(ids);
    const after=await attachCommissionPixRequestMarks(db,await loadRows(db));
    expect(after.every(row=>row.pixRequestedAt===null && row.pixRequestKey!==key)).toBe(true);
    expect(await count("referralCommissionPixRequests")).toBe(1);
  });

  it("marks a previously released single commission without migrating it or inventing a payment",async()=>{
    await seedLegacy(1);
    let rows=await attachCommissionPixRequestMarks(db,await loadRows(db));
    const originalKey=rows[0].pixRequestKey!;
    expect(originalKey).toMatch(/^[a-f0-9]{64}$/);
    await markPix([1],originalKey);
    rows=await attachCommissionPixRequestMarks(db,await loadRows(db));
    expect(rows[0]).toMatchObject({pixRequestedBy:"fixture-admin",commissionPaid:0,manualStatus:"liberado",batchId:null});
    expect(await count("referralCommissionBatches")).toBe(0);
    await seedLegacy(2);
    rows=await attachCommissionPixRequestMarks(db,await loadRows(db));
    expect(rows.every(row=>row.pixRequestedAt===null && row.pixRequestKey!==originalKey)).toBe(true);
    await expect(markPix([1],originalKey)).rejects.toThrow();
    const key=rows[0].pixRequestKey!;
    await markPix([1,2],key);
    const selection={referrerPhone:phone,registrationIds:[1,2],total:10000,confirmedUnpaid:true as const};
    await undoLegacyCommissionRelease(db,loadRows,selection,"fixture-admin");
    expect((await attachCommissionPixRequestMarks(db,await loadRows(db))).every(row=>row.pixRequestKey===null)).toBe(true);
    await expect(markPix([1,2],key)).rejects.toThrow();
  });

  it("refuses Pix-request marks for a paid or inconsistent release",async()=>{
    await seed(1);
    const batch=await release([1]);
    const scope=buildCommissionPixRequestScopes(await loadRows(db))[0];
    await confirm(batch.batchId);
    await expect(markPix([1],scope.requestKey)).rejects.toThrow();
    expect(await count("referralCommissionPixRequests")).toBe(0);
    expect((await attachCommissionPixRequestMarks(db,await loadRows(db)))[0].pixRequestKey).toBeNull();
  });
  async function seedInvalidException(id:number,price:string|null,owner=phone) {
    await seed(id,0,owner);
    await db.execute(sql`UPDATE orderStatusHistory SET pricePaid=${price},referralInvalid=1,
      referralInvalidReason='Produto em promoção: sem comissão de indicação.',referralInvalidAt=NOW() WHERE registrationId=${id}`);
    await db.execute(sql`UPDATE referralCommissionAttributions SET commissionRule='promotion_no_commission',
      status='nao_elegivel',invalidReason='Produto em promoção: sem comissão de indicação.',invalidatedAt=NOW()
      WHERE registrationId=${id}`);
  }
  const exception=(id:number,releaseStatus:"a_liberar"|"liberado"="liberado",overrides:Partial<Parameters<typeof authorizeCommissionException>[2]>={})=>
    authorizeCommissionException(db,loadRows,{registrationId:id,referrerPhone:phone,commissionValue:5000,
      releaseStatus,reason:"Exceção comercial autorizada",confirmed:true,...overrides},"fixture-admin");

  it.each(["449,99","450,00","R$ 450.00",null,"inválido","450,001"])("blocks exception at/below minimum or invalid purchase price %s",async price=>{
    await seedInvalidException(1,price);
    await expect(exception(1)).rejects.toThrow();
    expect(await count("referralCommissionExceptionAudit")).toBe(0);
    expect(await count("referralCommissionBatches")).toBe(0);
    expect((await loadRows(db))[0]).toMatchObject({commissionPaid:0,referralInvalid:1,commissionStatus:"nao_elegivel"});
  });

  it.each(["450,01","R$ 650,00","900.00"])("releases only the chosen eligible invalid referral for purchase %s",async price=>{
    await seedInvalidException(1,price);
    await seedInvalidException(2,"R$ 700,00");
    await seed(3);
    const result=await exception(1);
    expect(result).toMatchObject({registrationId:1,total:5000,releaseStatus:"liberado"});
    expect(result.batchId).toBeGreaterThan(0);
    expect(await count("referralCommissionBatches")).toBe(1);
    expect(await count("referralCommissionBatchItems")).toBe(1);
    const rows=await loadRows(db);
    expect(rows.find(row=>row.registrationId===1)).toMatchObject({commissionValue:5000,commissionPaid:0,
      referralInvalid:0,commissionStatus:"elegivel",manualStatus:"liberado",batchId:result.batchId});
    expect(rows.find(row=>row.registrationId===2)).toMatchObject({referralInvalid:1,commissionStatus:"nao_elegivel",batchId:null});
    expect(rows.find(row=>row.registrationId===3)).toMatchObject({commissionPaid:0,batchId:null});
    const audit:any=await db.execute(sql`SELECT * FROM referralCommissionExceptionAudit WHERE registrationId=1`);
    expect(audit[0]).toHaveLength(1);
    expect(audit[0][0]).toMatchObject({reason:"Exceção comercial autorizada",authorizedBy:"fixture-admin"});
    expect(JSON.parse(audit[0][0].originalSnapshot)).toMatchObject({originalRule:"promotion_no_commission",originalStatus:"nao_elegivel",minimumExclusiveCents:45000,productPurchasePrice:price});
    await expect(exception(1)).rejects.toThrow();
    expect(await count("referralCommissionExceptionAudit")).toBe(1);
    await confirm(result.batchId!);
    expect((await loadRows(db)).find(row=>row.registrationId===1)).toMatchObject({commissionPaid:1,batchStatus:"paga"});
  });
  it("activates without releasing, then uses the existing consolidated release flow",async()=>{
    await seedInvalidException(1,"650,00");
    const result=await exception(1,"a_liberar");
    expect(result).toMatchObject({batchId:null,total:5000,releaseStatus:"a_liberar"});
    expect(await count("referralCommissionBatches")).toBe(0);
    expect((await loadRows(db))[0]).toMatchObject({commissionPaid:0,manualStatus:"a_liberar",referralInvalid:0});
    const batch=await release([1]);
    expect(batch.total).toBe(5000);
  });
  it("blocks coupon, cancellation, existing payment, wrong beneficiary and missing reason",async()=>{
    await seedInvalidException(1,"650,00");
    await expect(exception(1,"liberado",{reason:""})).rejects.toThrow();
    await expect(exception(1,"liberado",{referrerPhone:"11911112222"})).rejects.toThrow();
    await db.execute(sql`UPDATE accessCodePhones SET cartCouponCode='FIXTURE' WHERE id=1`);
    await expect(exception(1)).rejects.toThrow();
    await db.execute(sql`UPDATE accessCodePhones SET cartCouponCode=NULL WHERE id=1`);
    await db.execute(sql`UPDATE referralCommissionAttributions SET status='cancelada' WHERE registrationId=1`);
    await expect(exception(1)).rejects.toThrow();
    await db.execute(sql`UPDATE referralCommissionAttributions SET status='nao_elegivel',paymentReference='existing-payment' WHERE registrationId=1`);
    await expect(exception(1)).rejects.toThrow();
    expect(await count("referralCommissionExceptionAudit")).toBe(0);
    expect(await count("referralCommissionBatches")).toBe(0);
  });
  it("rolls back the entire exception if the audit write fails",async()=>{
    await seedInvalidException(1,"650,00");
    await db.execute(sql.raw("CREATE TRIGGER fail_commission_exception_fixture BEFORE INSERT ON referralCommissionExceptionAudit FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'fixture rollback'"));
    await expect(exception(1)).rejects.toThrow();
    expect(await count("referralCommissionExceptionAudit")).toBe(0);
    expect(await count("referralCommissionBatches")).toBe(0);
    expect(await count("referralCommissionManualOverrides")).toBe(0);
    expect((await loadRows(db))[0]).toMatchObject({commissionPaid:0,referralInvalid:1,commissionStatus:"nao_elegivel",frozenCommissionRule:"promotion_no_commission"});
  });
  it("keeps existing financial records and releases available when exception audit table is unavailable",async()=>{
    await seed(1);
    await seedInvalidException(2,"650,00");
    await db.execute(sql`RENAME TABLE referralCommissionExceptionAudit TO referralCommissionExceptionAudit_fixture_unavailable`);
    try {
      const rows=await loadRows(db);
      expect(rows).toHaveLength(2);
      expect(rows.every(row=>row.exceptionMetadataReady===false)).toBe(true);
      await expect(exception(2)).rejects.toThrow();
      const batch=await release([1]);
      expect(batch.total).toBe(5000);
      expect((await loadRows(db)).find(row=>row.registrationId===1)).toMatchObject({batchId:batch.batchId,commissionPaid:0});
      expect((await loadRows(db)).find(row=>row.registrationId===2)).toMatchObject({referralInvalid:1,commissionStatus:"nao_elegivel"});
    } finally {
      await db.execute(sql`RENAME TABLE referralCommissionExceptionAudit_fixture_unavailable TO referralCommissionExceptionAudit`);
    }
    expect((await loadRows(db)).every(row=>row.exceptionMetadataReady===true)).toBe(true);
    expect(await count("referralCommissionExceptionAudit")).toBe(0);
  });
  it("reads latest exception history and independently detects existing payment evidence",async()=>{
    await seedInvalidException(1,"650,00");
    await exception(1,"a_liberar");
    let row=(await loadRows(db))[0];
    expect(row).toMatchObject({exceptionMetadataReady:true,lastExceptionReason:"Exceção comercial autorizada",hasRecordedPayment:false});
    expect(row.lastExceptionAt).toBeGreaterThan(0);
    await db.execute(sql`UPDATE referralCommissionAttributions SET paymentReference='fixture-existing' WHERE registrationId=1`);
    row=(await loadRows(db))[0];
    expect(row.hasRecordedPayment).toBe(true);
  });
});
