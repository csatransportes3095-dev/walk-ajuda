import {afterAll,beforeAll,beforeEach,describe,it,expect,vi} from "vitest";
import {drizzle} from "drizzle-orm/mysql2";
import {sql} from "drizzle-orm";
import {buildLoanPixReservation,reserveLoanPixAttempt,readLoanPixAttempt,verifiedUnpaidLoanPixTerminal} from "./validraPayments";
import {enqueueVerifiedLoanPixEvent,ensureLoanPixRecoveryStorage,runLoanPixRecovery,seedLoanPixNotices,drainLoanPixNotices,isLoanPixExternalId,type LoanPixRecoveryHooks} from "./validraRecovery";
import type {ValidraCharge} from "../validraPay";

const enabled=process.env.LOAN_SETTLEMENT_TEST==="1";
const db=enabled?drizzle("mysql://loan_ci:loan_ci_only@127.0.0.1:3306/loan_ci"):null;
const run=(query:ReturnType<typeof sql>)=>db!.execute(query);
describe.runIf(enabled)("loan recovery and durable notices on disposable CI database",()=>{
  beforeAll(async()=>{await ensureLoanPixRecoveryStorage(db);});
  beforeEach(async()=>{
    await run(sql`DELETE FROM loan_pix_notices`);
    await run(sql`DELETE FROM loan_pix_recovery_jobs`);
    await run(sql`DELETE FROM loan_pix_webhook_inbox`);
    await run(sql`DELETE FROM loan_pix_attempts`);
  });
  afterAll(async()=>{if(db)await db.$client.end();});
  async function fixture(offset=0){
    const now=new Date(Date.now()+offset);
    const input={customerId:42,loan:{id:1,clientId:7,status:"aprovado",pixSentAt:now,paymentType:"mensal",amount:1000,installments:1,interestRate:20,interestOnlyEnabled:1},
      installment:{id:9,loanId:1,amount:1200,dueDate:"2099-12-04",status:"pendente"},purpose:"full" as const,clientLateFeeDisabled:false};
    const attempt=await reserveLoanPixAttempt(db,buildLoanPixReservation(input,now),now);
    const charge:ValidraCharge={id:"chg_"+"a".repeat(32),external_id:attempt.externalId,status:"expired",amount:"1200.00",pix_copy_paste:null,qr_code_png_base64:null,
      expires_at:new Date(now.getTime()+300000).toISOString(),updated_at:now.toISOString(),payment:null,amount_refunded:"0.00"};
    const provider={getCharge:vi.fn().mockResolvedValue(charge),getChargeByExternalId:vi.fn().mockResolvedValue(charge)};
    const hooks:LoanPixRecoveryHooks={loadQuote:vi.fn().mockResolvedValue(null),scoreFull:vi.fn().mockResolvedValue(undefined),deliverNotice:vi.fn().mockResolvedValue("accepted")};
    return {attempt,charge,provider,hooks};
  }
  it("deduplicates signed webhook events and never creates a bank charge",async()=>{
    const {attempt}=await fixture();
    expect(isLoanPixExternalId(attempt.externalId)).toBe(true);
    const event={eventId:"evt_"+"a".repeat(26),externalId:attempt.externalId,chargeId:null,eventType:"charge.paid"};
    await Promise.all([enqueueVerifiedLoanPixEvent(db,event),enqueueVerifiedLoanPixEvent(db,event)]);
    const [inbox]=await run(sql`SELECT * FROM loan_pix_webhook_inbox`);
    const [jobs]=await run(sql`SELECT * FROM loan_pix_recovery_jobs`);
    expect(inbox).toHaveLength(1);expect(jobs).toHaveLength(1);expect(Number((jobs as any[])[0].generation)).toBe(1);
  });
  it("releases only never-posted expired reservations without needing a webhook",async()=>{
    const f=await fixture(-360000);
    await runLoanPixRecovery(db,f.provider,f.hooks);
    expect((await readLoanPixAttempt(db,f.attempt.externalId)).state).toBe("released");
    expect(f.provider.getChargeByExternalId).not.toHaveBeenCalled();
    expect(f.hooks.deliverNotice).not.toHaveBeenCalled();
  });
  it("requires exact bank binding and a genuinely unpaid terminal status",async()=>{
    const f=await fixture(-360000);
    expect(verifiedUnpaidLoanPixTerminal(f.attempt,f.charge,new Date())).toBe(true);
    for(const c of [{...f.charge,amount:"1199.00"},{...f.charge,paid_after_expiration:true},{...f.charge,amount_refunded:"1.00"},{...f.charge,payment:{end_to_end_id:"E123",paid_at:new Date().toISOString(),amount:"1200.00"}}]){
      expect(verifiedUnpaidLoanPixTerminal(f.attempt,c,new Date())).toBe(false);
    }
  });
  it("releases the legacy issuance review only after exact unpaid expiry, retaining the bank record",async()=>{
    const f=await fixture(-360000);
    await run(sql`UPDATE loan_pix_attempts SET state='review',charge_id=${f.charge.id},review_reason='provider_status_requires_review' WHERE external_id=${f.attempt.externalId}`);
    await run(sql`INSERT INTO loan_pix_recovery_jobs(external_id,next_check_at) VALUES(${f.attempt.externalId},NULL)`);
    await runLoanPixRecovery(db,f.provider,f.hooks);
    const a=await readLoanPixAttempt(db,f.attempt.externalId);
    expect(a.state).toBe("released");expect(a.chargeId).toBe(f.charge.id);
    const [result]=await run(sql`SELECT active_installment_id,review_reason FROM loan_pix_attempts WHERE external_id=${f.attempt.externalId}`);
    expect((result as any[])[0]).toMatchObject({active_installment_id:null,review_reason:"verified_unpaid_after_review"});
    expect(f.hooks.scoreFull).not.toHaveBeenCalled();
  });
  it("releases an earlier expiry mismatch only after the bank's own expiry has elapsed",async()=>{
    const f=await fixture(-900000);
    const expiry=new Date(Date.parse(f.attempt.validUntil)+60000).toISOString();
    await run(sql`UPDATE loan_pix_attempts SET state='review',charge_id=${f.charge.id},review_reason='provider_expiry_mismatch' WHERE external_id=${f.attempt.externalId}`);
    const bankCharge={...f.charge,expires_at:expiry,status:"active"};
    f.provider.getCharge.mockResolvedValue(bankCharge);
    await runLoanPixRecovery(db,f.provider,f.hooks);
    expect((await readLoanPixAttempt(db,f.attempt.externalId)).state).toBe("review");
    await run(sql`UPDATE loan_pix_recovery_jobs SET next_check_at=NULL`);
    f.provider.getCharge.mockResolvedValue({...bankCharge,status:"expired"});
    await runLoanPixRecovery(db,f.provider,f.hooks);
    const [r]=await run(sql`SELECT state,active_installment_id,review_reason FROM loan_pix_attempts WHERE external_id=${f.attempt.externalId}`);
    expect((r as any[])[0]).toMatchObject({state:"released",active_installment_id:null,review_reason:"verified_unpaid_after_review"});
    expect(f.hooks.scoreFull).not.toHaveBeenCalled();
  });
  it("preserves a reviewed charge with evidence of payment or a financial divergence",async()=>{
    const f=await fixture(-360000);
    await run(sql`UPDATE loan_pix_attempts SET state='review',charge_id=${f.charge.id},review_reason='provider_status_requires_review',paid_end_to_end_id='E_RECORDED' WHERE external_id=${f.attempt.externalId}`);
    await runLoanPixRecovery(db,f.provider,f.hooks);
    expect((await readLoanPixAttempt(db,f.attempt.externalId)).state).toBe("review");
    await run(sql`UPDATE loan_pix_attempts SET paid_end_to_end_id=NULL,review_reason='financial_quote_changed' WHERE external_id=${f.attempt.externalId}`);
    await enqueueVerifiedLoanPixEvent(db,{eventId:"evt_"+"b".repeat(26),externalId:f.attempt.externalId,chargeId:f.charge.id,eventType:"charge.expired"});
    await runLoanPixRecovery(db,f.provider,f.hooks);
    expect((await readLoanPixAttempt(db,f.attempt.externalId)).state).toBe("review");
  });
  it("retries ambiguous bank lookups without releasing the installment",async()=>{
    const f=await fixture(-360000);
    await run(sql`UPDATE loan_pix_attempts SET state='posting' WHERE external_id=${f.attempt.externalId}`);
    f.provider.getChargeByExternalId.mockRejectedValueOnce(new Error("timeout"));
    await runLoanPixRecovery(db,f.provider,f.hooks);
    expect((await readLoanPixAttempt(db,f.attempt.externalId)).state).toBe("posting");
    const [jobs]=await run(sql`SELECT failures FROM loan_pix_recovery_jobs`);
    expect(Number((jobs as any[])[0].failures)).toBe(1);
  });
  it("reconstructs missed notifications after restart and does not enqueue duplicates",async()=>{
    const f=await fixture();
    await run(sql`UPDATE loan_pix_attempts SET state='settled',active_installment_id=NULL WHERE external_id=${f.attempt.externalId}`);
    await seedLoanPixNotices(db);await seedLoanPixNotices(db);
    await Promise.all([drainLoanPixNotices(db,f.hooks),drainLoanPixNotices(db,f.hooks)]);
    expect(f.hooks.deliverNotice).toHaveBeenCalledTimes(2);
    await drainLoanPixNotices(db,f.hooks);expect(f.hooks.deliverNotice).toHaveBeenCalledTimes(2);
  });
  it("retains a failed notification and retries it without changing payment state",async()=>{
    const f=await fixture();
    await run(sql`UPDATE loan_pix_attempts SET state='review',review_reason='financial_quote_changed' WHERE external_id=${f.attempt.externalId}`);
    await seedLoanPixNotices(db);
    vi.mocked(f.hooks.deliverNotice).mockRejectedValueOnce(new Error("email down"));
    await drainLoanPixNotices(db,f.hooks);
    const [first]=await run(sql`SELECT state FROM loan_pix_notices`);expect((first as any[])[0].state).toBe("retry");
    await run(sql`UPDATE loan_pix_notices SET next_attempt_at=NOW(3)`);
    await drainLoanPixNotices(db,f.hooks);
    const [last]=await run(sql`SELECT state FROM loan_pix_notices`);expect((last as any[])[0].state).toBe("accepted");
    expect((await readLoanPixAttempt(db,f.attempt.externalId)).state).toBe("review");
  });
});
