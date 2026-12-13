import {afterAll,beforeAll,beforeEach,describe,it,expect,vi} from "vitest";
import {drizzle} from "drizzle-orm/mysql2";
import {sql} from "drizzle-orm";
import {ensureLoanPixRecoveryStorage} from "./validraRecovery";
import {listAdminLoanPix,getAdminLoanPixDetail,requestAdminLoanPixRecheck,inspectAdminLoanPixBank} from "./validraAdmin";
import {buildLoanPixReservation,reserveLoanPixAttempt} from "./validraPayments";
const enabled=process.env.LOAN_SETTLEMENT_TEST==="1";
const db=enabled?drizzle("mysql://loan_ci:loan_ci_only@127.0.0.1:3306/loan_ci"):null;
const run=(q:ReturnType<typeof sql>)=>db!.execute(q);
// Fixture DDL is confined to the disposable localhost CI database.
// Own the schema for this suite and clean it regardless of test order.
const dropFixtures=async()=>{
  await run(sql`DROP TABLE IF EXISTS loanInstallments, loans, loanClients, loan_pix_admin_checks`);
};
describe.runIf(enabled)("admin PIX reconciliation, disposable database",()=>{
  beforeAll(async()=>{
    await dropFixtures();
    await ensureLoanPixRecoveryStorage(db);
    await run(sql`CREATE TABLE IF NOT EXISTS loans (id INT PRIMARY KEY,clientId INT) ENGINE=InnoDB`);
    await run(sql`CREATE TABLE IF NOT EXISTS loanClients (id INT PRIMARY KEY,name VARCHAR(100)) ENGINE=InnoDB`);
    await run(sql`CREATE TABLE IF NOT EXISTS loanInstallments (id INT PRIMARY KEY,loanId INT,installmentNumber INT,status VARCHAR(32)) ENGINE=InnoDB`);
  });
  beforeEach(async()=>{
    await run(sql`DELETE FROM loan_pix_attempts`);
    await run(sql`DELETE FROM loan_pix_recovery_jobs`);
    await run(sql`DELETE FROM loan_pix_webhook_inbox`);
    await run(sql`DELETE FROM loan_pix_notices`);
  });
  afterAll(async()=>{if(db){try{await dropFixtures();}finally{await db.$client.end();}}});
  async function fixture(id:number){
    const now=new Date();
    const q=buildLoanPixReservation({customerId:42,loan:{id:1,clientId:7,status:"aprovado",pixSentAt:now,paymentType:"mensal",amount:1000,installments:1,interestRate:20,interestOnlyEnabled:1},installment:{id,loanId:1,amount:1200,dueDate:"2099-12-04",status:"pendente"},purpose:"full",clientLateFeeDisabled:false},now);
    return reserveLoanPixAttempt(db,q,now);
  }
  const input={filter:"all" as const,purpose:"all" as const,search:"",page:1,pageSize:20};
  it("separates settled receipts from pending quotes, released and anomalous payments",async()=>{
    const a=await fixture(101),b=await fixture(102),c=await fixture(103),d=await fixture(104);
    await run(sql`UPDATE loan_pix_attempts SET state='settled',active_installment_id=NULL,paid_end_to_end_id='E_ADMIN_TEST',provider_paid_at=${new Date().toISOString()} WHERE external_id=${a.externalId}`);
    await run(sql`UPDATE loan_pix_attempts SET state='review' WHERE external_id=${b.externalId}`);
    await run(sql`UPDATE loan_pix_attempts SET state='released',active_installment_id=NULL WHERE external_id=${c.externalId}`);
    const result=await listAdminLoanPix(db,input);
    expect(result.summary.settled).toEqual({count:1,amountCents:120000});
    expect(result.summary.pending.count).toBe(1);
    expect(result.summary.review.count).toBe(1);
    expect(result.summary.released.count).toBe(1);
    expect((await listAdminLoanPix(db,{...input,filter:"review"})).items.map(x=>x.externalId)).toEqual([b.externalId]);
    expect((await listAdminLoanPix(db,{...input,search:d.externalId})).total).toBe(1);
    expect((await listAdminLoanPix(db,{...input,pageSize:2})).items).toHaveLength(2);
    await run(sql`UPDATE loan_pix_attempts SET review_reason='bank_activity_after_settlement' WHERE external_id=${a.externalId}`);
    expect((await listAdminLoanPix(db,input)).summary.settled.count).toBe(0);
  });
  it("returns history even if a current contract is missing",async()=>{
    const a=await fixture(105);const result=await getAdminLoanPixDetail(db,a.externalId);
    expect(result.attempt.externalId).toBe(a.externalId);expect(result.events).toEqual([]);
  });
  it("queues one audited recheck under concurrent requests, without paying the installment",async()=>{
    const a=await fixture(106);
    await run(sql`UPDATE loan_pix_attempts SET state='posting' WHERE external_id=${a.externalId}`);
    const results=await Promise.all([requestAdminLoanPixRecheck(db,a.externalId,"admin:1"),requestAdminLoanPixRecheck(db,a.externalId,"admin:1")]);
    expect(results.filter(r=>r.queued)).toHaveLength(1);
    expect((await getAdminLoanPixDetail(db,a.externalId)).attempt.state).toBe("posting");
  });
  it("bank inspection is read-only and omits payment instructions",async()=>{
    const a=await fixture(107);
    await run(sql`UPDATE loan_pix_attempts SET state='posting' WHERE external_id=${a.externalId}`);
    const provider={getCharge:vi.fn(),getChargeByExternalId:vi.fn().mockResolvedValue({id:"chg_"+"a".repeat(32),external_id:a.externalId,status:"pending",amount:"1200.00",payment:null,amount_refunded:"0.00",expires_at:new Date(Date.parse(a.reservedAt)+300000).toISOString(),pix_copy_paste:"mock",qr_code_png_base64:null,updated_at:a.reservedAt})};
    const result=await inspectAdminLoanPixBank(db,a.externalId,provider);
    expect(result.status).toBe("pending");expect(result).not.toHaveProperty("pix_copy_paste");
    expect((await getAdminLoanPixDetail(db,a.externalId)).attempt.state).toBe("posting");
  });
});
