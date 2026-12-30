import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { validraAmount, validraChargeIsPaid, type ValidraPayClient } from "../validraPay";
import { ensureLoanPixAttemptStorage, readLoanPixAttempt, type LoanPixAttempt, LOAN_PIX_EXPIRY_SECONDS, assessLoanPixCharge, verifiedUnpaidLoanPixTerminal } from "./validraPayments";
import { reconcileLoanPixPayment, type LoanPixSettlementHooks } from "./validraSettlement";

export function isLoanPixExternalId(value: unknown): value is string {
  return typeof value === "string" && /^loan_[a-f0-9]{32}$/.test(value);
}
type Reader = Pick<ValidraPayClient,"getCharge"|"getChargeByExternalId">;
export type LoanPixNoticeKind = "admin_settled"|"client_settled"|"admin_review";
export type LoanPixNotice = { externalId:string; kind:LoanPixNoticeKind; attempt:LoanPixAttempt;
  providerPaidAt:string|null; reviewReason:string|null };
export type LoanPixRecoveryHooks = LoanPixSettlementHooks & {
  deliverNotice: (notice:LoanPixNotice) => Promise<"accepted"|"skipped">;
  shouldPause?: () => boolean;
};
async function rows(db:any,q:ReturnType<typeof sql>):Promise<any[]> { return (await db.execute(q))[0]; }
function affected(result:any) { return Number(result?.[0]?.affectedRows || 0); }
const ready = new WeakMap<object,Promise<void>>();
export function ensureLoanPixRecoveryStorage(db:any):Promise<void> {
  if (!db) return Promise.reject(new Error("loan_pix_database_unavailable"));
  let promise=ready.get(db);
  if (!promise) {
    promise=(async()=>{
      await ensureLoanPixAttemptStorage(db);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS loan_pix_webhook_inbox (
        event_id VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
        external_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        charge_id VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin,
        event_type VARCHAR(100) NOT NULL,
        received_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
      ) ENGINE=InnoDB`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS loan_pix_recovery_jobs (
        external_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
        generation BIGINT NOT NULL DEFAULT 1,
        next_check_at DATETIME(3) NULL DEFAULT CURRENT_TIMESTAMP(3),
        lease_token CHAR(36) CHARACTER SET ascii COLLATE ascii_bin,
        lease_until DATETIME(3),
        failures INT NOT NULL DEFAULT 0,
        INDEX idx_loan_pix_due (next_check_at,lease_until)
      ) ENGINE=InnoDB`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS loan_pix_notices (
        external_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        kind VARCHAR(24) NOT NULL,
        state VARCHAR(16) NOT NULL DEFAULT 'pending',
        attempts INT NOT NULL DEFAULT 0,
        next_attempt_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        lease_token CHAR(36) CHARACTER SET ascii COLLATE ascii_bin,
        lease_until DATETIME(3),
        accepted_at DATETIME(3),
        PRIMARY KEY(external_id,kind),
        INDEX idx_loan_pix_notice_due (state,next_attempt_at)
      ) ENGINE=InnoDB`);
    })().catch(error=>{ready.delete(db);throw error;});
    ready.set(db,promise);
  }
  return promise;
}

/** Called exclusively after signature and event schema verification. No financial write here. */
export async function enqueueVerifiedLoanPixEvent(db:any,event:{eventId:string;externalId:string;chargeId:string|null;eventType:string}) {
  if (!isLoanPixExternalId(event.externalId) || !/^evt_[A-Za-z0-9]{26}$/.test(event.eventId) ||
      !event.eventType.startsWith("charge.")) throw new Error("loan_pix_invalid_event");
  await ensureLoanPixRecoveryStorage(db);
  await db.transaction(async(tx:any)=>{
    const inserted=await tx.execute(sql`INSERT IGNORE INTO loan_pix_webhook_inbox
      (event_id,external_id,charge_id,event_type) VALUES
      (${event.eventId},${event.externalId},${event.chargeId},${event.eventType})`);
    if (affected(inserted) !== 1) return;
    await tx.execute(sql`INSERT INTO loan_pix_recovery_jobs (external_id) VALUES (${event.externalId})
      ON DUPLICATE KEY UPDATE generation=generation+1,next_check_at=NOW(3)`);
  });
}

async function recoverOne(db:any,externalId:string,provider:Reader,hooks:LoanPixRecoveryHooks,now:Date):Promise<number|null> {
  const data=await rows(db,sql`SELECT state,review_reason FROM loan_pix_attempts WHERE external_id=${externalId}`);
  if (!data.length) return null; // unknown reference never creates a charge or a contract.
  const attempt=await readLoanPixAttempt(db,externalId);
  if (attempt.state==="reserved") {
    if (now.getTime()+LOAN_PIX_EXPIRY_SECONDS*1000 <= Date.parse(attempt.validUntil)) return 15;
    // Atomic revoke: a reservation that never acquired the right to POST is safe to release.
    const result=await db.execute(sql`UPDATE loan_pix_attempts SET state='released',active_installment_id=NULL,
      review_reason='quote_expired_before_post' WHERE external_id=${externalId} AND state='reserved' AND charge_id IS NULL`);
    return affected(result)===1 ? null : 15;
  }
  if (["review","settled","released"].includes(attempt.state)) {
    // A new signed event may report a late payment or refund after a terminal state.
    // Never reverse a settlement or pay a released installment automatically.
    if (!attempt.chargeId && attempt.state==="released") return null;
    const binding={externalId,amountCents:attempt.quote.amountCents};
    const charge=attempt.chargeId
      ? await provider.getCharge({...binding,chargeId:attempt.chargeId})
      : await provider.getChargeByExternalId(binding);
    if (charge.external_id!==externalId || charge.amount!==validraAmount(attempt.quote.amountCents) ||
        (attempt.chargeId && charge.id!==attempt.chargeId)) throw new Error("loan_pix_bank_binding_mismatch");
    const issuanceReviewReason=data[0].review_reason;
    if (attempt.state==="review" && ["provider_status_requires_review","provider_expiry_mismatch"].includes(issuanceReviewReason) && attempt.chargeId) {
      // Repair only these issuance classifications, never a financial divergence.
      // Preserve the attempt, events and notices; no changes to the installment.
      const checkedAt=new Date(Math.max(now.getTime(),Date.now()));
      const assessment=assessLoanPixCharge(attempt,charge,checkedAt);
      const eligible=sql`external_id=${externalId} AND charge_id=${attempt.chargeId} AND state='review'
        AND review_reason=${issuanceReviewReason} AND paid_end_to_end_id IS NULL
        AND provider_paid_at IS NULL AND active_installment_id=installment_id`;
      if (verifiedUnpaidLoanPixTerminal(attempt,charge,checkedAt)) {
        await db.execute(sql`UPDATE loan_pix_attempts SET state='released',active_installment_id=NULL,
          review_reason='verified_unpaid_after_review' WHERE ${eligible}`);
        return null;
      }
      if (issuanceReviewReason==="provider_status_requires_review" && (assessment.state==="pending" || assessment.state==="posting")) {
        const result=await db.execute(sql`UPDATE loan_pix_attempts SET state=${assessment.state},review_reason=${assessment.reason} WHERE ${eligible}`);
        return affected(result)===1?15:null;
      }
      if (assessment.state==="awaiting_settlement" || charge.payment!==null || charge.amount_refunded!=="0.00" ||
          charge.paid_after_expiration || charge.paid_after_cancellation) {
        // A prior review with money evidence must not auto-settle or be released.
        await db.execute(sql`UPDATE loan_pix_attempts SET review_reason='provider_payment_requires_review' WHERE ${eligible}`);
        return null;
      }
      // A prior expiry mismatch must not become a payable QR again.
      // Continue reading the same reference until terminal proof or money evidence.
      if (issuanceReviewReason==="provider_expiry_mismatch") return 60;
      if (assessment.reason && assessment.reason!=="provider_status_requires_review") {
        await db.execute(sql`UPDATE loan_pix_attempts SET review_reason=${assessment.reason} WHERE ${eligible}`);
        return null;
      }
      return 60; // terminal status is not yet proven, keep the reservation
    }
    const anomaly=attempt.state==="released" && (charge.payment!==null || charge.amount_refunded!=="0.00")
      ? "bank_activity_after_release"
      : attempt.state==="settled" && !validraChargeIsPaid(charge,binding) ? "bank_activity_after_settlement" : null;
    if (anomaly) await db.execute(sql`UPDATE loan_pix_attempts SET review_reason=${anomaly}
      WHERE external_id=${externalId} AND state=${attempt.state}`);
    return null;
  }
  // Recovery never posts a new charge. It only reads the immutable bank reference.
  const result=await reconcileLoanPixPayment(db,externalId,provider,hooks,now);
  return result.status==="pending" || result.status==="reserved" ? 30 : null;
}

/** Repair notification jobs from committed bank receipts, including after a crash. */
export async function seedLoanPixNotices(db:any) {
  await db.execute(sql`INSERT IGNORE INTO loan_pix_notices (external_id,kind)
    SELECT external_id,'admin_settled' FROM loan_pix_attempts WHERE state='settled'`);
  await db.execute(sql`INSERT IGNORE INTO loan_pix_notices (external_id,kind)
    SELECT external_id,'client_settled' FROM loan_pix_attempts WHERE state='settled'`);
  await db.execute(sql`INSERT IGNORE INTO loan_pix_notices (external_id,kind)
    SELECT external_id,'admin_review' FROM loan_pix_attempts WHERE state='review'
      OR review_reason IN ('bank_activity_after_release','bank_activity_after_settlement')`);
}

export async function drainLoanPixNotices(db:any,hooks:LoanPixRecoveryHooks) {
  const due=await rows(db,sql`SELECT external_id,kind,attempts FROM loan_pix_notices
    WHERE (state IN ('pending','retry') AND next_attempt_at<=NOW(3))
       OR (state='sending' AND lease_until<NOW(3))
    ORDER BY next_attempt_at LIMIT 20`);
  for (const job of due) {
    if (hooks.shouldPause?.()) return;
    const token=randomUUID();
    const claimed=await db.execute(sql`UPDATE loan_pix_notices SET state='sending',attempts=attempts+1,
      lease_token=${token},lease_until=DATE_ADD(NOW(3),INTERVAL 5 MINUTE)
      WHERE external_id=${job.external_id} AND kind=${job.kind}
      AND ((state IN ('pending','retry') AND next_attempt_at<=NOW(3)) OR (state='sending' AND lease_until<NOW(3)))`);
    if (affected(claimed)!==1) continue;
    try {
      const attempt=await readLoanPixAttempt(db,job.external_id);
      const [details]=await rows(db,sql`SELECT provider_paid_at,review_reason FROM loan_pix_attempts WHERE external_id=${job.external_id}`);
      const result=await hooks.deliverNotice({externalId:job.external_id,kind:job.kind,attempt,
        providerPaidAt:details.provider_paid_at,reviewReason:details.review_reason});
      await db.execute(sql`UPDATE loan_pix_notices SET state=${result},accepted_at=NOW(3),lease_token=NULL,lease_until=NULL
        WHERE external_id=${job.external_id} AND kind=${job.kind} AND lease_token=${token}`);
    } catch {
      const delay=Math.min(3600,30*Math.pow(2,Math.min(7,Number(job.attempts))));
      await db.execute(sql`UPDATE loan_pix_notices SET state='retry',next_attempt_at=DATE_ADD(NOW(3),INTERVAL ${delay} SECOND),
        lease_token=NULL,lease_until=NULL WHERE external_id=${job.external_id} AND kind=${job.kind} AND lease_token=${token}`);
    }
  }
}

export async function runLoanPixRecovery(db:any,provider:Reader,hooks:LoanPixRecoveryHooks,now=new Date()) {
  if (hooks.shouldPause?.()) return;
  await ensureLoanPixRecoveryStorage(db);
  // Discover attempts even if the server crashed before receiving a webhook.
  await db.execute(sql`INSERT IGNORE INTO loan_pix_recovery_jobs (external_id)
    SELECT external_id FROM loan_pix_attempts WHERE state IN ('reserved','posting','pending','awaiting_settlement')`);
  // Reopen a closed queue entry if its durable attempt is still active.
  // Never generate a charge here. The normal recovery lease and bank binding
  // still protect all releases and settlements.
  await db.execute(sql`UPDATE loan_pix_recovery_jobs j JOIN loan_pix_attempts a ON a.external_id=j.external_id
    SET j.next_check_at=NOW(3)
    WHERE j.next_check_at IS NULL AND (j.lease_until IS NULL OR j.lease_until<NOW(3))
      AND a.state IN ('reserved','posting','pending','awaiting_settlement')
      AND a.active_installment_id=a.installment_id`);
  // Restore the queue for issuance reviews that older versions left closed.
  await db.execute(sql`INSERT IGNORE INTO loan_pix_recovery_jobs (external_id)
    SELECT external_id FROM loan_pix_attempts WHERE state='review' AND review_reason IN ('provider_status_requires_review','provider_expiry_mismatch')
      AND charge_id IS NOT NULL AND paid_end_to_end_id IS NULL AND provider_paid_at IS NULL AND active_installment_id=installment_id`);
  await db.execute(sql`UPDATE loan_pix_recovery_jobs j JOIN loan_pix_attempts a ON a.external_id=j.external_id
    SET j.next_check_at=NOW(3)
    WHERE j.next_check_at IS NULL AND j.lease_token IS NULL
      AND a.state='review' AND a.review_reason IN ('provider_status_requires_review','provider_expiry_mismatch')
      AND a.charge_id IS NOT NULL AND a.paid_end_to_end_id IS NULL AND a.provider_paid_at IS NULL
      AND a.active_installment_id=a.installment_id`);
  const due=await rows(db,sql`SELECT external_id,generation,failures FROM loan_pix_recovery_jobs
    WHERE next_check_at<=NOW(3) AND (lease_until IS NULL OR lease_until<NOW(3))
    ORDER BY next_check_at LIMIT 20`);
  for (const job of due) {
    if (hooks.shouldPause?.()) break;
    const token=randomUUID();
    const claim=await db.execute(sql`UPDATE loan_pix_recovery_jobs SET lease_token=${token},
      lease_until=DATE_ADD(NOW(3),INTERVAL 2 MINUTE)
      WHERE external_id=${job.external_id} AND generation=${job.generation}
      AND next_check_at<=NOW(3) AND (lease_until IS NULL OR lease_until<NOW(3))`);
    if (affected(claim)!==1) continue;
    let delay:number|null;
    let failures=0;
    try { delay=await recoverOne(db,job.external_id,provider,hooks,now); }
    catch { failures=Number(job.failures)+1; delay=Math.min(900,15*Math.pow(2,Math.min(6,failures))); }
    // A newly arrived signed event wins over the old worker's next-check decision.
    await db.execute(sql`UPDATE loan_pix_recovery_jobs SET
      next_check_at=IF(generation<>${job.generation},NOW(3),IF(${delay} IS NULL,NULL,DATE_ADD(NOW(3),INTERVAL ${delay ?? 0} SECOND))),
      failures=${failures},lease_token=NULL,lease_until=NULL
      WHERE external_id=${job.external_id} AND lease_token=${token}`);
  }
  if (hooks.shouldPause?.()) return;
  await seedLoanPixNotices(db);
  await drainLoanPixNotices(db,hooks);
}
