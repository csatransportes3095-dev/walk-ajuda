import { describe, expect, it, vi } from "vitest";
import { buildLoanPixReservation, quoteLoanPix, assessLoanPixCharge, type LoanPixAttempt } from "./validraPayments";
import type { ValidraCharge } from "../validraPay";

const at = (time: string) => new Date("2026-12-04T"+time+"-03:00");
const input = {
  customerId: 42,
  loan: { id: 1, clientId: 7, status: "aprovado", pixSentAt: at("08:00:00"), paymentType: "diario",
    amount: 1000, installments: 20, interestRate: 20, interestOnlyEnabled: 0 },
  installment: { id: 9, loanId: 1, amount: 50, dueDate: "2026-12-04", status: "pendente" },
  purpose: "full" as const, clientLateFeeDisabled: false,
  config: { enabled: true, fee_after_18h: 10, fee_after_20h: 10, fee_after_midnight_pct: 100 },
};
function fixture() {
  const now = at("17:00:00");
  const reservation = buildLoanPixReservation(input, now);
  const attempt: LoanPixAttempt = { externalId: "loan_test", quote: reservation.quote, validUntil: reservation.validUntil,
    reservedAt: now.toISOString(), chargeId: null, state: "posting" };
  const charge: ValidraCharge = { id: "chg_"+"a".repeat(32), external_id: attempt.externalId, status: "pending",
    amount: "50.00", pix_copy_paste: "mock-pix", qr_code_png_base64: null,
    expires_at: new Date(now.getTime()+300000).toISOString(), updated_at: now.toISOString(), payment: null, amount_refunded: "0.00" };
  return { now, attempt, charge };
}
describe("loan-only PIX quote and bank verification", () => {
  it("prices each daily band using the existing formula", () => {
    expect(quoteLoanPix(input, at("18:00:00")).amountCents).toBe(5000);
    expect(quoteLoanPix(input, at("18:01:00")).amountCents).toBe(6000);
    expect(quoteLoanPix(input, at("20:01:00")).amountCents).toBe(7000);
    expect(quoteLoanPix(input, at("23:59:00")).amountCents).toBe(10000);
  });
  it("rejects a QR crossing any price change", () => {
    for (const time of ["17:58:00","19:58:00","23:56:00"]) expect(() => buildLoanPixReservation(input, at(time))).toThrow();
    expect(buildLoanPixReservation(input, at("18:01:00")).quote.amountCents).toBe(6000);
  });
  it("honors individual manual fee overrides and fee exemptions", () => {
    expect(quoteLoanPix({...input, clientLateFeeDisabled: true}, at("20:01:00")).amountCents).toBe(5000);
    expect(quoteLoanPix({...input, installment: {...input.installment, lateFeeAdminOverrideActive: 1, lateFeeAdminOverride: 7}}, at("23:59:00")).amountCents).toBe(5700);
  });
  it("rejects paid, historical, under-review and unreleased installments", () => {
    for (const status of ["pago","pago_juros","em_analise","recusado"]) expect(() => quoteLoanPix({...input, installment: {...input.installment,status}}, at("17:00:00"))).toThrow();
    expect(() => quoteLoanPix({...input, loan: {...input.loan,pixSentAt:null}}, at("17:00:00"))).toThrow();
    expect(() => quoteLoanPix({...input, installment: {...input.installment,loanId:2}}, at("17:00:00"))).toThrow();
  });
  it("quotes only authorized interest and preserves principal for the next cycle", () => {
    const monthly = {...input, purpose:"interest" as const, loan:{...input.loan,paymentType:"mensal",installments:1,interestOnlyEnabled:1}, installment:{...input.installment,amount:1200}};
    expect(quoteLoanPix(monthly, at("17:00:00"))).toMatchObject({amountCents:20000,renewalCents:120000,renewDays:30});
    expect(() => quoteLoanPix({...monthly,loan:{...monthly.loan,interestOnlyEnabled:0}}, at("17:00:00"))).toThrow();
    expect(() => buildLoanPixReservation({...monthly,installment:{...monthly.installment,feeApplied:25}}, at("23:58:00"))).toThrow();
  });
  it("accepts only the correct unexpired pending QR", () => {
    const { now, attempt, charge } = fixture();
    expect(assessLoanPixCharge(attempt,charge,now).state).toBe("pending");
    for (const wrong of [{external_id:"other"},{amount:"49.99"},{expires_at:new Date(now.getTime()+360000).toISOString()},{amount_refunded:"1.00"},{status:"expired"}]) {
      expect(assessLoanPixCharge(attempt,{...charge,...wrong},now).state).toBe("review");
    }
  });
  it("recognizes the production active status as an unpaid payable PIX", () => {
    const f=fixture();
    const active={...f.charge,status:"active"};
    expect(assessLoanPixCharge(f.attempt,active,f.now)).toEqual({state:"pending",reason:null});
    expect(assessLoanPixCharge(f.attempt,{...active,pix_copy_paste:null},f.now).state).toBe("posting");
    expect(assessLoanPixCharge(f.attempt,active,new Date(f.now.getTime()+310000))).toEqual({state:"posting",reason:"provider_terminal_not_confirmed"});
    expect(assessLoanPixCharge(f.attempt,{...active,status:"expired"},new Date(f.now.getTime()+310000)).state).toBe("released");
    expect(assessLoanPixCharge(f.attempt,{...active,amount:"49.99"},f.now).state).toBe("review");
    expect(assessLoanPixCharge(f.attempt,{...active,external_id:"other"},f.now).state).toBe("review");
    expect(assessLoanPixCharge(f.attempt,{...active,amount_refunded:"1.00"},f.now).state).toBe("review");
    expect(assessLoanPixCharge(f.attempt,{...active,paid_after_expiration:true},f.now).state).toBe("review");
    expect(assessLoanPixCharge(f.attempt,{...active,payment:{end_to_end_id:"E_TEST",amount:"50.00",paid_at:f.now.toISOString()}},f.now).state).toBe("review");
    expect(assessLoanPixCharge(f.attempt,{...active,expires_at:new Date(f.now.getTime()+360000).toISOString()},f.now).state).toBe("review");
  });
  it("separates the local quote window from proof of terminal unpaid bank expiry",()=>{
    const f=fixture();
    const lateExpiry=new Date(Date.parse(f.attempt.validUntil)+60_000).toISOString();
    const terminal={...f.charge,status:"expired",expires_at:lateExpiry,pix_copy_paste:null};
    const after=new Date(Date.parse(lateExpiry)+1000);
    expect(assessLoanPixCharge(f.attempt,terminal,after).state).toBe("released");
    expect(assessLoanPixCharge(f.attempt,terminal,f.now).state).toBe("review");
    expect(assessLoanPixCharge(f.attempt,{...terminal,status:"active",pix_copy_paste:"mock"},after).state).toBe("review");
    expect(assessLoanPixCharge(f.attempt,{...terminal,status:"cancelled"},after).state).toBe("review");
    for(const wrong of [{amount:"49.99"},{external_id:"other"},{expires_at:null},{expires_at:f.attempt.reservedAt},
      {amount_refunded:"1.00"},{paid_after_expiration:true},{paid_after_cancellation:true},
      {payment:{end_to_end_id:"E_TEST",amount:"50.00",paid_at:lateExpiry}}]){
      expect(assessLoanPixCharge(f.attempt,{...terminal,...wrong},after).state).toBe("review");
    }
    expect(assessLoanPixCharge({...f.attempt,chargeId:"different"},terminal,after).state).toBe("review");
    expect(assessLoanPixCharge({...f.attempt,validUntil:"invalid"},terminal,after).state).toBe("review");
  });
  it("allows early payment at the original price and waits for delayed PIX data", () => {
    const now=at("17:00:00");
    const q=quoteLoanPix({...input,installment:{...input.installment,amount:3.25,dueDate:"2026-12-07"}},now);
    expect(q.amountCents).toBe(325);expect(q.feeCents).toBe(0);
    const f=fixture();
    expect(assessLoanPixCharge(f.attempt,{...f.charge,pix_copy_paste:null},f.now)).toEqual({state:"posting",reason:"provider_pix_not_ready"});
    expect(assessLoanPixCharge(f.attempt,{...f.charge,status:"processing"},f.now).state).toBe("posting");
    expect(assessLoanPixCharge(f.attempt,{...f.charge,status:"processing",amount_refunded:"1.00"},f.now).state).toBe("review");
    expect(assessLoanPixCharge(f.attempt,{...f.charge,status:"paid",pix_copy_paste:null},f.now).state).toBe("review");
    expect(assessLoanPixCharge(f.attempt,f.charge,new Date(f.now.getTime()+310000))).toEqual({state:"posting",reason:"provider_terminal_not_confirmed"});
    expect(assessLoanPixCharge(f.attempt,f.charge,f.now).state).toBe("pending");
  });
  it("identifies bank-confirmed full value without marking the installment paid", () => {
    const { now, attempt, charge } = fixture();
    const payment = {end_to_end_id:"E_TEST",amount:"50.00",paid_at:now.toISOString()};
    const paid = {...charge,status:"paid",payment};
    expect(assessLoanPixCharge(attempt,paid,now).state).toBe("awaiting_settlement");
    expect(assessLoanPixCharge(attempt,{...paid,payment:{...payment,amount:"49.00"}},now).state).toBe("review");
    expect(assessLoanPixCharge(attempt,{...paid,paid_after_expiration:true},now).state).toBe("review");
  });
});

import {customerInterestOffer,customerInterestProofQuote,customerInterestProofKey,verifyCustomerInterestProof,assertNotCustomerInterestProof,interestProofFileExtension,recordCustomerInterestProof,assertRecordedCustomerInterestProof,claimCustomerInterestReceipt} from "./customerInterestProof";
import {readCustomerInterestProof} from "../../shared/loanInterestProof";
describe("juros visíveis nos dois modos e comprovante manual vinculado",()=>{
  const loan={...input.loan,amount:750,installments:1,interestRate:35,paymentType:"mensal",interestOnlyEnabled:1};
  const installment={...input.installment,amount:1012.5,dueDate:"2026-12-20"};
  const now=at("17:00:00");
  it("offers 262.50 before and on due date, only when eligible",()=>{
    for(const date of ["2026-12-04","2026-12-20"])for(const automatic of [true,false])
      expect(customerInterestOffer(loan,{...installment,dueDate:date},now,automatic)).toBe(26250);
    for(const automatic of [true,false]){
      expect(customerInterestOffer({...loan,interestOnlyEnabled:0},installment,now,automatic)).toBeNull();
      expect(customerInterestOffer({...loan,paymentType:"diario"},installment,now,automatic)).toBeNull();
      expect(customerInterestOffer(loan,{...installment,status:"em_analise"},now,automatic)).toBeNull();
      expect(customerInterestOffer(loan,{...installment,proofSentAt:now},now,automatic)).toBeNull();
    }
  });
  it("binds amount, ownership and installment and blocks full settlement",()=>{
    const q=customerInterestProofQuote(loan,installment,now,26250);
    const url="https://example.com/"+customerInterestProofKey(q,now,"pdf");
    const review={...installment,status:"em_analise",proofSentAt:now,proofUrl:url};
    expect(readCustomerInterestProof(url)?.amountCents).toBe(26250);
    expect(verifyCustomerInterestProof(loan,review,url,26250).q.renewalCents).toBe(101250);
    expect(()=>assertNotCustomerInterestProof(review)).toThrow();
    expect(()=>assertNotCustomerInterestProof({...review,proofUrl:"https://example.com/loan-proofs/x.pdf"})).not.toThrow();
    for(const changed of [{...loan,interestRate:40},{...loan,id:2},{...loan,clientId:8}])
      expect(()=>verifyCustomerInterestProof(changed,review,url,26250)).toThrow();
    expect(()=>verifyCustomerInterestProof(loan,review,url,101250)).toThrow();
    expect(()=>verifyCustomerInterestProof(loan,{...review,status:"pago_juros"},url,26250)).toThrow();
    expect(()=>customerInterestProofQuote(loan,installment,now,1)).toThrow();
    expect(verifyCustomerInterestProof({...loan,interestOnlyEnabled:0},review,url,26250).q.amountCents).toBe(26250);
  });
  it("requires the persisted exact quote and rejects reused bank receipts",async()=>{
    const q=customerInterestProofQuote(loan,installment,now,26250);
    const url="https://example.com/"+customerInterestProofKey(q,now,"pdf");
    const {createHash}=await import("node:crypto");
    const digest=createHash("sha256").update(JSON.stringify(q)).digest("hex");
    const row={amount_cents:26250,quote_hash:digest,bank_reference_hash:null};
    const execute=vi.fn().mockResolvedValueOnce([{}]).mockResolvedValueOnce([[row]]).mockResolvedValueOnce([[]]).mockResolvedValueOnce([[{...row,quote_hash:"wrong"}]]);
    const tx={execute};
    await recordCustomerInterestProof(tx,url,q);
    await expect(assertRecordedCustomerInterestProof(tx,url,q)).resolves.toEqual(row);
    await expect(assertRecordedCustomerInterestProof(tx,url,q)).rejects.toThrow();
    await expect(assertRecordedCustomerInterestProof(tx,url,q)).rejects.toThrow();
    const duplicate={execute:vi.fn().mockResolvedValueOnce([[row]]).mockResolvedValueOnce([[{external_id:"bank"}]])};
    await expect(claimCustomerInterestReceipt(duplicate,url,q,"E12345678")).rejects.toThrow();
    expect(duplicate.execute).toHaveBeenCalledTimes(2);
  });
  it("rejects malformed proof markers and invalid uploads",()=>{
    expect(readCustomerInterestProof("https://example.com/loan-interest-proofs/v1/bad.pdf")).toBeNull();
    expect(()=>assertNotCustomerInterestProof({proofUrl:"https://example.com/loan-interest-proofs/v1/bad.pdf"})).toThrow();
    expect(interestProofFileExtension(Buffer.from("%PDF-1.7"),"application/pdf")).toBe("pdf");
    expect(()=>interestProofFileExtension(Buffer.from("bad"),"application/pdf")).toThrow();
  });
});
