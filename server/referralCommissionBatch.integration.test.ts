import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createPool } from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { sql } from "drizzle-orm";
import { assertCommissionNotInBatch, confirmCommissionBatchPayment, ensureCommissionBatchSchema, releaseCommissionBatch, withCommissionWriteLock } from "./referralCommissionBatch";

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
  await db.execute(sql`INSERT INTO referralCommissionAttributions(id,registrationId,commissionValue,status) VALUES (${id},${id},${amount},'em_analise')`);
}
async function loadRows(connection: Db) {
  const result: any = await connection.execute(sql`SELECT a.id AS registrationId,a.ownerPhone AS referredByPhone,
    COALESCE(o.commissionValue,a.amount) AS commissionValue,o.releaseStatus AS manualStatus,
    h.commissionPaid,h.referralInvalid,r.status AS commissionStatus,
    i.batchId,b.status AS batchStatus FROM accessCodePhones a
    JOIN orderStatusHistory h ON h.registrationId=a.id
    JOIN referralCommissionAttributions r ON r.registrationId=a.id
    LEFT JOIN referralCommissionManualOverrides o ON o.registrationId=a.id
    LEFT JOIN referralCommissionBatchItems i ON i.registrationId=a.id
    LEFT JOIN referralCommissionBatches b ON b.id=i.batchId`);
  return (result[0] as any[]).map(row => ({...row, registrationId:Number(row.registrationId),
    commissionValue:Number(row.commissionValue), batchId:row.batchId ? Number(row.batchId) : null,
    consolidationBlocked:Number(row.commissionPaid) === 1 || Number(row.referralInvalid) === 1}));
}
async function count(table: "referralCommissionBatches" | "referralCommissionBatchItems" | "referralCommissionManualAudit" | "referralCommissionManualOverrides") {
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
    await db.execute(sql`CREATE TABLE IF NOT EXISTS accessCodePhones (id BIGINT PRIMARY KEY,ownerPhone VARCHAR(32),amount BIGINT)`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS orderStatusHistory (id BIGINT PRIMARY KEY,registrationId BIGINT,commissionPaid INT,referralInvalid INT,INDEX(registrationId))`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS referralCommissionAttributions (
      id BIGINT PRIMARY KEY,registrationId BIGINT,commissionValue BIGINT,status VARCHAR(20),eligibleAt TIMESTAMP NULL,
      paidAt TIMESTAMP NULL,paidBy VARCHAR(100),paymentReference VARCHAR(128),updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX(registrationId))`);
    await ensureCommissionBatchSchema(db);
  }, 30000);
  beforeEach(async () => {
    await db.execute(sql`DROP TRIGGER IF EXISTS fail_commission_fixture_audit`);
    for (const table of ["referralCommissionBatchItems","referralCommissionBatches","referralCommissionManualAudit",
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
});
