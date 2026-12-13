import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/mysql2";
import { sql } from "drizzle-orm";
import { buildLoanPixReservation, ensureLoanPixAttemptStorage, reserveLoanPixAttempt, fetchOrCreateLoanPixCharge, readLoanPixAttempt } from "./validraPayments";
import type { ValidraCharge } from "../validraPay";
import { LOAN_PAYMENT_MODE_KEY, writeLoanPaymentMode } from "./paymentMode";

const enabled = process.env.LOAN_SETTLEMENT_TEST === "1";
const db = enabled ? drizzle("mysql://loan_ci:loan_ci_only@127.0.0.1:3306/loan_ci") : null;
describe.runIf(enabled)("isolated loan PIX durable attempts", () => {
  // Isolated localhost fixture, never uses production credentials or DATABASE_URL.
  beforeAll(async () => {
    await ensureLoanPixAttemptStorage(db);
    await db!.execute(sql`DROP TABLE IF EXISTS siteSettings`);
    await db!.execute(sql`CREATE TABLE siteSettings(settingKey VARCHAR(128) PRIMARY KEY,settingValue VARCHAR(64),updatedAt DATETIME DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB`);
  });
  beforeEach(async () => {
    await db!.execute(sql`DELETE FROM loan_pix_attempts`);
    await db!.execute(sql`DELETE FROM siteSettings`);
    // Seed the simulated activated state. Production release gate remains false.
    await db!.execute(sql`INSERT INTO siteSettings(settingKey,settingValue) VALUES(${LOAN_PAYMENT_MODE_KEY},'automatic')`);
  });
  afterAll(async () => { if (db) {try{await db.execute(sql`DROP TABLE IF EXISTS siteSettings`);}finally{await db.$client.end();}} });
  function fixture() {
    const now = new Date();
    const input = { customerId:42, loan:{id:1,clientId:7,status:"aprovado",pixSentAt:now,paymentType:"mensal",amount:1000,installments:1,interestRate:20,interestOnlyEnabled:1},
      installment:{id:1,loanId:1,amount:1200,dueDate:"2099-12-04",status:"pendente"},purpose:"full" as const,clientLateFeeDisabled:false };
    return { now, reservation:buildLoanPixReservation(input,now) };
  }
  function mockCharge(externalId:string,now:Date):ValidraCharge {
    return {id:"chg_"+"a".repeat(32),external_id:externalId,status:"pending",amount:"1200.00",pix_copy_paste:"mock-pix",qr_code_png_base64:null,
      expires_at:new Date(now.getTime()+300000).toISOString(),updated_at:now.toISOString(),payment:null,amount_refunded:"0.00"};
  }
  it("maintains only one active external ID for simultaneous reservations",async()=>{
    const {now,reservation}=fixture();
    const attempts=await Promise.all([reserveLoanPixAttempt(db,reservation,now),reserveLoanPixAttempt(db,reservation,now)]);
    expect(attempts[0].externalId).toBe(attempts[1].externalId);
    await expect(reserveLoanPixAttempt(db,{...reservation,quote:{...reservation.quote,purpose:"interest",amountCents:20000}},now)).rejects.toThrow();
  });
  it("does not issue a reserved charge after switching back to manual",async()=>{
    const {now,reservation}=fixture();
    const attempt=await reserveLoanPixAttempt(db,reservation,now);
    await writeLoanPaymentMode(db,"manual");
    const provider={createCharge:vi.fn(),getCharge:vi.fn(),getChargeByExternalId:vi.fn()};
    const result=await fetchOrCreateLoanPixCharge(db,attempt.externalId,provider,now);
    expect(result.attempt.state).toBe("released");
    expect(result.charge).toBeNull();
    expect(provider.createCharge).not.toHaveBeenCalled();
    expect(provider.getChargeByExternalId).not.toHaveBeenCalled();
  });
  it("retains a previously authorized ambiguous charge after manual switch without posting again",async()=>{
    const {now,reservation}=fixture();
    const attempt=await reserveLoanPixAttempt(db,reservation,now);
    const charge=mockCharge(attempt.externalId,now);
    const provider={createCharge:vi.fn().mockRejectedValue(new Error("transport timeout")),getCharge:vi.fn(),getChargeByExternalId:vi.fn().mockResolvedValue(charge)};
    await expect(fetchOrCreateLoanPixCharge(db,attempt.externalId,provider,now)).rejects.toThrow("transport timeout");
    await writeLoanPaymentMode(db,"manual");
    const result=await fetchOrCreateLoanPixCharge(db,attempt.externalId,provider,now);
    expect(result.attempt.state).toBe("pending");
    expect(provider.createCharge).toHaveBeenCalledTimes(1);
    expect(provider.getChargeByExternalId).toHaveBeenCalledTimes(1);
  });
  it("returns the code on a production-shaped active charge of R$3.25 before the installment due date",async()=>{
    const now=new Date();
    const input={customerId:42,loan:{id:1,clientId:7,status:"aprovado",pixSentAt:now,paymentType:"diario",amount:65,installments:20,interestRate:0,interestOnlyEnabled:0},
      installment:{id:1,loanId:1,amount:3.25,dueDate:"2099-12-07",status:"pendente"},purpose:"full" as const,clientLateFeeDisabled:false};
    const attempt=await reserveLoanPixAttempt(db,buildLoanPixReservation(input,now),now);
    const charge={...mockCharge(attempt.externalId,now),status:"active",amount:"3.25"};
    const provider={createCharge:vi.fn().mockResolvedValue(charge),getCharge:vi.fn().mockResolvedValue(charge),getChargeByExternalId:vi.fn()};
    const result=await fetchOrCreateLoanPixCharge(db,attempt.externalId,provider,now);
    expect(result.attempt.state).toBe("pending");
    expect(result.charge?.pix_copy_paste).toBe("mock-pix");
    expect(result.attempt.quote.amountCents).toBe(325);
    expect(result.attempt.quote.feeCents).toBe(0);
    expect(result.attempt.chargeId).toBe(charge.id);
    expect(provider.createCharge).toHaveBeenCalledTimes(1);
    expect(provider.getCharge).not.toHaveBeenCalled();
    await db!.execute(sql`UPDATE loan_pix_attempts SET state='posting',review_reason='provider_pix_not_ready' WHERE external_id=${attempt.externalId}`);
    const resumed=await fetchOrCreateLoanPixCharge(db,attempt.externalId,provider,now);
    expect(resumed.attempt.state).toBe("pending");
    expect(resumed.charge?.pix_copy_paste).toBe("mock-pix");
    expect(resumed.attempt.externalId).toBe(attempt.externalId);
    expect(provider.createCharge).toHaveBeenCalledTimes(1);
    expect(provider.getCharge).toHaveBeenCalledTimes(1);
  });
  it("automatic recovery cannot claim a reserved attempt or POST a new charge",async()=>{
    const {now,reservation}=fixture();
    const attempt=await reserveLoanPixAttempt(db,reservation,now);
    const charge=mockCharge(attempt.externalId,now);
    const provider={createCharge:vi.fn().mockResolvedValue(charge),getCharge:vi.fn().mockResolvedValue(charge),getChargeByExternalId:vi.fn().mockResolvedValue(charge)};
    const before=await fetchOrCreateLoanPixCharge(db,attempt.externalId,provider,now,false);
    expect(before.attempt.state).toBe("reserved");
    expect(before.charge).toBeNull();
    expect(provider.createCharge).not.toHaveBeenCalled();
    expect(provider.getChargeByExternalId).not.toHaveBeenCalled();
    await fetchOrCreateLoanPixCharge(db,attempt.externalId,provider,now);
    const recovered=await fetchOrCreateLoanPixCharge(db,attempt.externalId,provider,now,false);
    expect(recovered.charge?.pix_copy_paste).toBe("mock-pix");
    expect(provider.createCharge).toHaveBeenCalledTimes(1);
    expect(provider.getCharge).toHaveBeenCalledTimes(1);
  });
  it("recovers a delayed QR from the same bank reference using GET, without repeating POST",async()=>{
    const {now,reservation}=fixture();
    const attempt=await reserveLoanPixAttempt(db,reservation,now);
    const charge=mockCharge(attempt.externalId,now);
    const provider={createCharge:vi.fn().mockResolvedValue({...charge,pix_copy_paste:null}),getCharge:vi.fn().mockResolvedValue(charge),getChargeByExternalId:vi.fn()};
    const result=await fetchOrCreateLoanPixCharge(db,attempt.externalId,provider,now);
    expect(result.attempt.state).toBe("pending");
    expect(result.charge?.pix_copy_paste).toBe("mock-pix");
    expect(provider.createCharge).toHaveBeenCalledTimes(1);
    expect(provider.getCharge).toHaveBeenCalledTimes(1);
  });
  it("keeps an unpaid charge without QR recoverable if the bank lookup fails",async()=>{
    const {now,reservation}=fixture();
    const attempt=await reserveLoanPixAttempt(db,reservation,now);
    const charge=mockCharge(attempt.externalId,now);
    const provider={createCharge:vi.fn().mockResolvedValue({...charge,pix_copy_paste:null}),getCharge:vi.fn().mockRejectedValueOnce(new Error("timeout")).mockResolvedValue(charge),getChargeByExternalId:vi.fn()};
    const first=await fetchOrCreateLoanPixCharge(db,attempt.externalId,provider,now);
    expect(first.attempt.state).toBe("posting");expect(first.attempt.chargeId).toBe(charge.id);expect(first.charge).toBeNull();
    const resumed=await fetchOrCreateLoanPixCharge(db,attempt.externalId,provider,now);
    expect(resumed.attempt.state).toBe("pending");expect(resumed.charge?.pix_copy_paste).toBe("mock-pix");
    expect(provider.createCharge).toHaveBeenCalledTimes(1);
  });
  it("recovers the same charge by external ID after an ambiguous POST failure",async()=>{
    const {now,reservation}=fixture();
    const attempt=await reserveLoanPixAttempt(db,reservation,now);
    const charge=mockCharge(attempt.externalId,now);
    const provider={createCharge:vi.fn().mockRejectedValue(new Error("transport timeout")),getCharge:vi.fn().mockResolvedValue(charge),getChargeByExternalId:vi.fn().mockResolvedValue(charge)};
    await expect(fetchOrCreateLoanPixCharge(db,attempt.externalId,provider,now)).rejects.toThrow("transport timeout");
    expect((await readLoanPixAttempt(db,attempt.externalId)).state).toBe("posting");
    const recovered=await fetchOrCreateLoanPixCharge(db,attempt.externalId,provider,now);
    expect(recovered.attempt.chargeId).toBe(charge.id);
    expect(provider.createCharge).toHaveBeenCalledTimes(1);
    expect(provider.getChargeByExternalId).toHaveBeenCalledTimes(1);
    await fetchOrCreateLoanPixCharge(db,attempt.externalId,provider,now);
    expect(provider.getCharge).toHaveBeenCalledTimes(1);
  });
});
