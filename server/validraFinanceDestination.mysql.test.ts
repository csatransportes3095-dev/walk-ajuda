import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createPool, type Pool } from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
vi.mock("./db",()=>({getDb:vi.fn()}));
vi.mock("./backupRestoreService",()=>({isSystemRestoreLocked:vi.fn(()=>false)}));
import { getDb } from "./db";
import { isSystemRestoreLocked } from "./backupRestoreService";
import { ensureDestinationStorage,readFinanceDestination,changeFinanceDestination } from "./validraFinanceDestinationStore";
const url="mysql://root:destination_fixture_only@127.0.0.1:3306/h2_validra_destination_test";
const secret="destination-mysql-test-secret-not-production";
const key="fixture-candidate@example.test";
describe.skipIf(!process.env.VALIDRA_DESTINATION_TEST_DATABASE_URL)("Finance destination isolated MySQL",()=>{
  let pool:Pool;
  beforeAll(async()=>{
    if(process.env.NODE_ENV!=="test"||process.env.VALIDRA_DESTINATION_TEST_DATABASE_URL!==url)throw Error("Isolated fixture required");
    pool=createPool(url);const db=drizzle(pool);vi.mocked(getDb).mockResolvedValue(db);vi.stubEnv("JWT_SECRET",secret);
    await ensureDestinationStorage(db);
  });
  beforeEach(async()=>{
    vi.stubEnv("JWT_SECRET",secret);vi.mocked(isSystemRestoreLocked).mockReturnValue(false);
    await pool.execute("UPDATE validra_finance_destination_candidate SET revision=NULL,sealed_candidate=NULL,saved_at=NULL WHERE id=1");
  });
  afterAll(async()=>{vi.unstubAllEnvs();if(pool)await pool.end();});
  it("persists encrypted candidate, returns only mask and never authorizes payment",async()=>{
    const first=await readFinanceDestination();expect(first.candidate).toBeNull();
    const saved=await changeFinanceDestination({action:"save",expectedRevision:first.revision,kind:"email",key});
    expect(saved).toMatchObject({candidate:{kind:"email",maskedKey:"f***@***"},bankVerified:false,payoutEnabled:false});
    expect(JSON.stringify(saved)).not.toContain(key);
    const [rows]=await pool.query("SELECT sealed_candidate FROM validra_finance_destination_candidate WHERE id=1");
    expect(JSON.stringify(rows)).not.toContain(key);
    expect(JSON.stringify(rows)).toContain("v1.");
    expect(await readFinanceDestination()).toEqual(saved);
    const reopened=createPool(url);
    try{vi.mocked(getDb).mockResolvedValue(drizzle(reopened));expect(await readFinanceDestination()).toEqual(saved);}
    finally{vi.mocked(getDb).mockResolvedValue(drizzle(pool));await reopened.end();}
  });
  it("serializes concurrent edits and rejects stale revisions including after removal",async()=>{
    const data={action:"save" as const,expectedRevision:null,kind:"email" as const,key};
    const attempts=await Promise.allSettled([changeFinanceDestination(data),changeFinanceDestination({...data,key:"other@example.test"})]);
    expect(attempts.filter(a=>a.status==="fulfilled")).toHaveLength(1);
    const rejected=attempts.find(a=>a.status==="rejected");
    expect(rejected?.status==="rejected"&&rejected.reason.message).toBe("destination_conflict");
    const saved=await readFinanceDestination();
    const removed=await changeFinanceDestination({action:"remove",expectedRevision:saved.revision});
    expect(removed.candidate).toBeNull();expect(removed.revision).not.toBe(saved.revision);
    await expect(changeFinanceDestination(data)).rejects.toThrow("destination_conflict");
    await expect(changeFinanceDestination({...data,expectedRevision:saved.revision})).rejects.toThrow("destination_conflict");
    const [rows]=await pool.query("SELECT sealed_candidate FROM validra_finance_destination_candidate WHERE id=1");
    expect(rows).toEqual([{sealed_candidate:null}]);
  });
  it("fails closed after key rotation and during protected restore",async()=>{
    const saved=await changeFinanceDestination({action:"save",expectedRevision:null,kind:"email",key});
    vi.stubEnv("JWT_SECRET",secret+"rotated");
    expect(await readFinanceDestination()).toMatchObject({candidate:null,storageIssue:"candidate_unreadable",bankVerified:false,payoutEnabled:false});
    vi.mocked(isSystemRestoreLocked).mockReturnValue(true);
    await expect(readFinanceDestination()).rejects.toThrow("destination_storage_unavailable");
    await expect(changeFinanceDestination({action:"remove",expectedRevision:saved.revision})).rejects.toThrow("destination_storage_unavailable");
  });
});
