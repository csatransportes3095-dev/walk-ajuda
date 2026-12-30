import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/mysql2";
import { sql } from "drizzle-orm";
import { buildLoanPixReservation, ensureLoanPixAttemptStorage, reserveLoanPixAttempt, readLoanPixAttempt, readActiveLoanPixAttempt, fetchOrCreateLoanPixCharge } from "./validraPayments";
import { reconcileLoanPixPayment, type LoanPixSettlementHooks } from "./validraSettlement";
import type { ValidraCharge } from "../validraPay";
import { runLoanPixRecovery, ensureLoanPixRecoveryStorage, enqueueVerifiedLoanPixEvent } from "./validraRecovery";
import { LOAN_PAYMENT_MODE_KEY, readLoanPaymentMode, writeLoanPaymentMode } from "./paymentMode";

const enabled = process.env.LOAN_SETTLEMENT_TEST === "1";
const db = enabled ? drizzle("mysql://loan_ci:loan_ci_only@127.0.0.1:3306/loan_ci") : null;
const d = () => db!;
const run = (query: ReturnType<typeof sql>) => d().execute(query);
const drop = async () => {
  // This literal localhost-only CI database is disposable; never use DATABASE_URL.
  await run(sql`DROP TABLE IF EXISTS installmentProofs, financialSales, loanInstallments, loans, loanClients, siteSettings`);
};
describe.runIf(enabled)("ValidraPay loan bank settlement (disposable database)", () => {
  beforeAll(async () => {
    await drop();
    await ensureLoanPixAttemptStorage(d());
    await ensureLoanPixRecoveryStorage(d());
    await run(sql`CREATE TABLE siteSettings(settingKey VARCHAR(128) PRIMARY KEY,settingValue VARCHAR(64),updatedAt DATETIME DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB`);
    await run(sql`CREATE TABLE loans (id INT PRIMARY KEY,clientId INT,status VARCHAR(32),amount DECIMAL(10,2),installments INT,interestRate DECIMAL(5,2),paymentType VARCHAR(16),pixSentAt DATETIME,dueDate VARCHAR(10),interestOnlyEnabled INT,interestOnlyCount INT DEFAULT 0,paidAt DATETIME,paidBy VARCHAR(100)) ENGINE=InnoDB`);
    await run(sql`CREATE TABLE loanInstallments (id INT AUTO_INCREMENT PRIMARY KEY,loanId INT,installmentNumber INT,dueDate VARCHAR(10),amount DECIMAL(10,2),originalAmount DECIMAL(10,2),feeApplied DECIMAL(10,2) DEFAULT 0,paidAmount DECIMAL(10,2),status VARCHAR(32),paidAt DATETIME,paidBy VARCHAR(100),notes TEXT,proofSentAt DATETIME,INDEX(loanId)) ENGINE=InnoDB`);
    await run(sql`CREATE TABLE installmentProofs (id INT AUTO_INCREMENT PRIMARY KEY,installmentId INT,loanId INT,clientId INT,installmentNumber INT,amountPaid DECIMAL(10,2),paidAt DATETIME,paidBy VARCHAR(100),observation TEXT,hasProof INT) ENGINE=InnoDB`);
    await run(sql`CREATE TABLE financialSales (id INT AUTO_INCREMENT PRIMARY KEY,customerName VARCHAR(256),customerPhone VARCHAR(32),productName VARCHAR(256),productOption VARCHAR(256),saleValue INT,costValue INT,paymentMethod VARCHAR(32),status VARCHAR(32),saleDate BIGINT,receivedDate BIGINT,notes TEXT) ENGINE=InnoDB`);
    await run(sql`CREATE TABLE IF NOT EXISTS loanClients (id INT PRIMARY KEY,name VARCHAR(100),phone VARCHAR(32)) ENGINE=InnoDB`);
  });
  beforeEach(async () => {
    await run(sql`DELETE FROM loan_pix_attempts`);
    await run(sql`DELETE FROM loan_pix_recovery_jobs`);
    await run(sql`DELETE FROM loan_pix_notices`);
    await run(sql`DELETE FROM loan_pix_webhook_inbox`);
    await run(sql`DELETE FROM siteSettings`);
    await run(sql`DELETE FROM installmentProofs`);
    await run(sql`DELETE FROM financialSales`);
    await run(sql`DELETE FROM loanInstallments`);
    await run(sql`DELETE FROM loans`);
    await run(sql`DELETE FROM loanClients`);
    await run(sql`INSERT INTO loanClients VALUES (7,'Cliente teste','11999999999')`);
    await run(sql`INSERT INTO loans (id,clientId,status,amount,installments,interestRate,paymentType,pixSentAt,dueDate,interestOnlyEnabled)
      VALUES (1,7,'aprovado',1000,1,20,'mensal','2026-12-01 10:00:00','2099-12-04',1)`);
    await run(sql`INSERT INTO loanInstallments (id,loanId,installmentNumber,dueDate,amount,status)
      VALUES (1,1,1,'2099-12-04',1200,'pendente'),(2,1,2,'2099-11-04',100,'pago_juros')`);
  });
  afterAll(async () => {
    if (db) { try { await drop(); } finally { await db.$client.end(); } }
  });
  async function fixture(purpose:"full"|"interest"="full") {
    const now = new Date();
    const [ls] = await run(sql`SELECT * FROM loans WHERE id=1`);
    const [is] = await run(sql`SELECT * FROM loanInstallments WHERE id=1`);
    const reservation = buildLoanPixReservation({customerId:42,loan:(ls as any[])[0],installment:(is as any[])[0],purpose,clientLateFeeDisabled:false},now);
    const attempt=await reserveLoanPixAttempt(d(),reservation,now);
    const charge:ValidraCharge={id:"chg_"+"a".repeat(32),external_id:attempt.externalId,status:"paid",amount:purpose==="full"?"1200.00":"200.00",
      pix_copy_paste:null,qr_code_png_base64:null,expires_at:new Date(now.getTime()+300000).toISOString(),updated_at:now.toISOString(),
      payment:{end_to_end_id:"E_TEST_"+attempt.externalId,amount:purpose==="full"?"1200.00":"200.00",paid_at:now.toISOString()},amount_refunded:"0.00"};
    await run(sql`UPDATE loan_pix_attempts SET state='awaiting_settlement',charge_id=${charge.id} WHERE external_id=${attempt.externalId}`);
    const provider={getCharge:vi.fn().mockResolvedValue(charge),getChargeByExternalId:vi.fn().mockResolvedValue(charge)};
    const hooks:LoanPixSettlementHooks={loadQuote:async (_tx,a,loan,installment)=>({customerId:a.quote.customerId,loan,installment,purpose:a.quote.purpose,clientLateFeeDisabled:false}),scoreFull:vi.fn().mockResolvedValue(undefined)};
    const settle=()=>reconcileLoanPixPayment(d(),attempt.externalId,provider,hooks,now);
    return {attempt,charge,provider,hooks,settle};
  }
  async function snapshot() {
    const [inst]=await run(sql`SELECT * FROM loanInstallments ORDER BY id`);
    const [loans]=await run(sql`SELECT * FROM loans WHERE id=1`);
    const [proofs]=await run(sql`SELECT * FROM installmentProofs`);
    const [sales]=await run(sql`SELECT * FROM financialSales`);
    return {inst:inst as any[],loan:(loans as any[])[0],proofs:proofs as any[],sales:sales as any[]};
  }
  it("settles the integral payment exactly once and closes after historical interest payments",async()=>{
    const f=await fixture();
    const results=await Promise.all([f.settle(),f.settle()]);
    expect(results.every(r=>r.status==="settled")).toBe(true);
    const s=await snapshot();
    expect(s.loan.status).toBe("pago");
    expect(s.inst.map(x=>x.status)).toEqual(["pago","pago_juros"]);
    expect(s.inst[0].paidBy).toBe("ValidraPay");
    expect(s.proofs).toHaveLength(1);expect(s.proofs[0].hasProof).toBe(0);
    expect(f.hooks.scoreFull).toHaveBeenCalledTimes(1);
    expect((await readLoanPixAttempt(d(),f.attempt.externalId)).state).toBe("settled");
  });
  it("renews only interest once, preserving principal, prior installment and the original history",async()=>{
    const f=await fixture("interest");
    await Promise.all([f.settle(),f.settle()]);
    const s=await snapshot();
    expect(s.inst.map(x=>x.status)).toEqual(["pago_juros","pago_juros","pendente"]);
    expect(Number(s.inst[0].paidAmount)).toBe(200);
    expect(Number(s.inst[2].amount)).toBe(1200);
    expect(s.inst[2].dueDate).toBe("2100-01-03");
    expect(s.loan.interestOnlyCount).toBe(1);
    expect(s.proofs).toHaveLength(1);expect(s.sales).toHaveLength(1);
    expect(s.sales[0].saleValue).toBe(20000);
    expect(f.hooks.scoreFull).not.toHaveBeenCalled();
  });
  it("preserves an earlier manual settlement and records the bank conflict for review",async()=>{
    const f=await fixture();
    await run(sql`UPDATE loanInstallments SET status='pago',paidBy='ADM',paidAmount=1200 WHERE id=1`);
    expect((await f.settle()).status).toBe("review");
    const s=await snapshot();expect(s.inst[0].paidBy).toBe("ADM");expect(s.proofs).toHaveLength(0);
    const [a]=await run(sql`SELECT paid_end_to_end_id,review_reason FROM loan_pix_attempts WHERE external_id=${f.attempt.externalId}`);
    expect((a as any[])[0].paid_end_to_end_id).toBe(f.charge.payment!.end_to_end_id);
  });
  it("does not settle a changed quote or divergent bank amount",async()=>{
    const f=await fixture();
    await run(sql`UPDATE loanInstallments SET amount=1250 WHERE id=1`);
    expect((await f.settle()).status).toBe("review");
    expect((await snapshot()).inst[0].status).toBe("pendente");
  });
  it("recovers an already-issued integral payment after manual switch and a fresh worker run",async()=>{
    const f=await fixture();
    await run(sql`INSERT INTO siteSettings(settingKey,settingValue) VALUES(${LOAN_PAYMENT_MODE_KEY},'automatic')`);
    await writeLoanPaymentMode(d(),"manual");
    expect(await readLoanPaymentMode(d())).toBe("manual");
    const deliverNotice=vi.fn().mockResolvedValue("accepted" as const);
    const restartedHooks={...f.hooks,deliverNotice};
    await runLoanPixRecovery(d(),f.provider,restartedHooks);
    await runLoanPixRecovery(d(),f.provider,restartedHooks);
    const s=await snapshot();
    expect(s.inst[0].status).toBe("pago");
    expect(s.inst[1].status).toBe("pago_juros");
    expect(s.proofs).toHaveLength(1);
    expect(f.hooks.scoreFull).toHaveBeenCalledTimes(1);
    expect(deliverNotice).toHaveBeenCalledTimes(2);
    expect(await readLoanPaymentMode(d())).toBe("manual");
    expect((await readLoanPixAttempt(d(),f.attempt.externalId)).state).toBe("settled");
  });
  it("recovers authorized interest renewal after manual switch without duplicate revenue or renewal",async()=>{
    const f=await fixture("interest");
    await writeLoanPaymentMode(d(),"manual");
    const hooks={...f.hooks,deliverNotice:vi.fn().mockResolvedValue("accepted" as const)};
    await runLoanPixRecovery(d(),f.provider,hooks);
    await runLoanPixRecovery(d(),f.provider,hooks);
    const s=await snapshot();
    expect(s.inst.map(i=>i.status)).toEqual(["pago_juros","pago_juros","pendente"]);
    expect(s.sales).toHaveLength(1);
    expect(s.proofs).toHaveLength(1);
    expect(s.loan.interestOnlyCount).toBe(1);
    expect(await readLoanPaymentMode(d())).toBe("manual");
  });
  it("reconciles a resumed expired PIX and frees only its reservation without a financial write",async()=>{
    const f=await fixture(),expiredAt=new Date(Date.parse(f.charge.expires_at!)+1000);
    await run(sql`UPDATE loan_pix_attempts SET state='pending' WHERE external_id=${f.attempt.externalId}`);
    const expired={...f.charge,status:"expired",payment:null,pix_copy_paste:null};
    const provider={...f.provider,createCharge:vi.fn()};
    provider.getCharge.mockResolvedValue(expired);
    const before=await snapshot();
    const recovered=await fetchOrCreateLoanPixCharge(d(),f.attempt.externalId,provider,expiredAt,false);
    expect(recovered).toMatchObject({terminalUnpaid:true,charge:null,attempt:{state:"pending"}});
    expect(await readActiveLoanPixAttempt(d(),1)).not.toBeNull();
    const outcomes=await Promise.all([reconcileLoanPixPayment(d(),f.attempt.externalId,provider,f.hooks,expiredAt),reconcileLoanPixPayment(d(),f.attempt.externalId,provider,f.hooks,expiredAt)]);
    expect(outcomes.every(o=>o.status==="released")).toBe(true);
    expect(await readActiveLoanPixAttempt(d(),1)).toBeNull();
    expect(await snapshot()).toEqual(before);
    expect(provider.createCharge).not.toHaveBeenCalled();
    expect(f.hooks.scoreFull).not.toHaveBeenCalled();
    // A new reference is permitted only by a later explicit reservation.
    const replacement=await reserveLoanPixAttempt(d(),{quote:f.attempt.quote,validUntil:new Date(expiredAt.getTime()+330000).toISOString()},expiredAt);
    expect(replacement.externalId).not.toBe(f.attempt.externalId);
    // A late bank receipt on the old ID must be flagged, never settle the new attempt.
    provider.getCharge.mockResolvedValue({...expired,payment:f.charge.payment,paid_after_expiration:true});
    await enqueueVerifiedLoanPixEvent(d(),{eventId:"evt_"+"c".repeat(26),externalId:f.attempt.externalId,chargeId:f.charge.id,eventType:"charge.paid"});
    await runLoanPixRecovery(d(),provider,{...f.hooks,deliverNotice:vi.fn().mockResolvedValue("accepted")},expiredAt);
    const [history]=await run(sql`SELECT state,review_reason FROM loan_pix_attempts WHERE external_id=${f.attempt.externalId}`);
    expect((history as any[])[0]).toMatchObject({state:"released",review_reason:"bank_activity_after_release"});
    expect((await readActiveLoanPixAttempt(d(),1))?.externalId).toBe(replacement.externalId);
    expect(await snapshot()).toEqual(before);
    expect(f.hooks.scoreFull).not.toHaveBeenCalled();
  });
  it("reopens a closed recovery job for an active expired attempt, even without a webhook",async()=>{
    const f=await fixture(),expiredAt=new Date(Date.parse(f.charge.expires_at!)+1000);
    await run(sql`UPDATE loan_pix_attempts SET state='pending' WHERE external_id=${f.attempt.externalId}`);
    await run(sql`INSERT INTO loan_pix_recovery_jobs(external_id,next_check_at) VALUES(${f.attempt.externalId},NULL)`);
    f.provider.getCharge.mockResolvedValue({...f.charge,status:"expired",payment:null});
    const before=await snapshot();
    await runLoanPixRecovery(d(),f.provider,{...f.hooks,deliverNotice:vi.fn().mockResolvedValue("accepted")},expiredAt);
    expect(await readActiveLoanPixAttempt(d(),1)).toBeNull();
    expect((await readLoanPixAttempt(d(),f.attempt.externalId)).state).toBe("released");
    expect(await snapshot()).toEqual(before);
    expect(f.hooks.scoreFull).not.toHaveBeenCalled();
  });
  it("never releases a pending attempt on a late receipt or an unconfirmed terminal status",async()=>{
    const f=await fixture(),expiredAt=new Date(Date.parse(f.charge.expires_at!)+1000);
    await run(sql`UPDATE loan_pix_attempts SET state='pending' WHERE external_id=${f.attempt.externalId}`);
    const before=await snapshot();
    f.provider.getCharge.mockResolvedValue({...f.charge,status:"active",payment:null});
    expect((await reconcileLoanPixPayment(d(),f.attempt.externalId,f.provider,f.hooks,expiredAt)).status).toBe("pending");
    expect(await readActiveLoanPixAttempt(d(),1)).not.toBeNull();
    f.provider.getCharge.mockResolvedValue({...f.charge,status:"expired",paid_after_expiration:true});
    expect((await reconcileLoanPixPayment(d(),f.attempt.externalId,f.provider,f.hooks,expiredAt)).status).toBe("review");
    expect(await readActiveLoanPixAttempt(d(),1)).not.toBeNull();
    expect(await snapshot()).toEqual(before);
  });
  it("rolls back every write if score recording fails and retries the same bank receipt",async()=>{
    const f=await fixture();
    vi.mocked(f.hooks.scoreFull).mockRejectedValueOnce(new Error("score failed"));
    await expect(f.settle()).rejects.toThrow("score failed");
    expect((await snapshot()).inst[0].status).toBe("pendente");
    expect((await snapshot()).proofs).toHaveLength(0);
    expect((await f.settle()).status).toBe("settled");
  });
});
