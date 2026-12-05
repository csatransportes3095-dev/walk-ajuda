import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/mysql2";
import { sql } from "drizzle-orm";
import { buildLoanPixReservation, ensureLoanPixAttemptStorage, reserveLoanPixAttempt, fetchOrCreateLoanPixCharge, readLoanPixAttempt } from "./validraPayments";
import type { ValidraCharge } from "../validraPay";

const enabled = process.env.LOAN_SETTLEMENT_TEST === "1";
const db = enabled ? drizzle("mysql://loan_ci:loan_ci_only@127.0.0.1:3306/loan_ci") : null;
describe.runIf(enabled)("isolated loan PIX durable attempts", () => {
  beforeAll(async () => { await ensureLoanPixAttemptStorage(db); });
  beforeEach(async () => { await db!.execute(sql`DELETE FROM loan_pix_attempts`); });
  afterAll(async () => { if (db) await db.$client.end(); });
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
