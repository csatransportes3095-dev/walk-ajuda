import { runValidraWorkerStage } from "./validraWorkerDiagnostics";
import { couponOwnerAllows } from "../shared/automaticCouponPolicy";
import { sql, eq } from "drizzle-orm";
import { coupons } from "../drizzle/schema";
import type { ValidraSingleCoupon } from "./validraCheckoutPricing";
import { randomUUID } from "node:crypto";
import { ensureValidraAttemptStorage,reserveValidraAttempt,fetchBoundValidraCharge } from "./validraAttemptStorage";
import { validraPurchaseDigest } from "./validraCheckout";
import { ValidraPayClient,ValidraApiError,validraAmount,validraChargeIsPaid,type ValidraCharge } from "./validraPay";
import type { QuestionAudioDraft } from "../drizzle/schema";
import { VALIDRA_CHECKOUT_READY } from "./checkoutPaymentProvider";
import { claimValidraPilot, ensureValidraPilotStorage, validraPilotEnabled } from "./validraPilot";
import { validraApiConfigured } from "./validraPay";
export type ValidraPricing={customerId:number;phone:string;amountCents:number;service:string;nameOption:string;price:string;coupon?:ValidraSingleCoupon};
export type ValidraRecoverySnapshot={version:1;input:Record<string,unknown>;pricing:ValidraPricing;audioDrafts:QuestionAudioDraft[];promotionalOrderAtCheckout:boolean;couponAppliedAtCheckout:boolean};
export type ValidraRecoveryContext={snapshot:ValidraRecoverySnapshot;charge:ValidraCharge};
type Resume=(context:ValidraRecoveryContext)=>Promise<unknown>;
let resumeExistingPayment:Resume|undefined;
type Row={external_id:string;customer_id:number;amount_cents:number|string;purchase_digest:string;registration_id:number|null;attempt_state:string;state:string;snapshot_json:string|null;lease_token:string|null};

export async function ensureValidraRecoveryStorage(){
  const db=await ensureValidraAttemptStorage();
  await db.execute(sql`CREATE TABLE IF NOT EXISTS validra_payment_recovery(
    external_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    snapshot_json MEDIUMTEXT,
    state VARCHAR(24) NOT NULL DEFAULT 'pending',
    next_check_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    lease_token VARCHAR(36),lease_until DATETIME(3),result_code VARCHAR(64),
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    KEY recovery_due(state,next_check_at)
  ) ENGINE=InnoDB`);
  return db;
}

function validatedSnapshot(row:Row):ValidraRecoverySnapshot {
  if(!row.snapshot_json)throw new Error("validra_recovery_missing");
  const snap=JSON.parse(row.snapshot_json) as ValidraRecoverySnapshot;
  if(snap.version!==1||snap.input.validraAttemptId!==row.external_id||
      snap.pricing.customerId!==Number(row.customer_id)||snap.pricing.amountCents!==Number(row.amount_cents)||
      snap.input.phone!==snap.pricing.phone||validraPurchaseDigest(snap)!==row.purchase_digest)
    throw new Error("validra_attempt_conflict");
  return snap;
}

/** Called only after the existing order preflight, and before the provider
 * request. No credentials or file bytes are retained. */
export async function reserveValidraRecovery(snapshot:ValidraRecoverySnapshot,allowNew:boolean,pilot=false){
  const externalId=String(snapshot.input.validraAttemptId||"");
  if(snapshot.input.cpToken||snapshot.input.accessCode||snapshot.input.paymentProof||
    snapshot.input.profilePhoto||snapshot.input.carDocument||snapshot.input.alvara||snapshot.input.condutaxi||
    (Array.isArray(snapshot.input.documents)&&snapshot.input.documents.some(doc=>doc?.data)))
    throw new Error("validra_recovery_unsupported_payload");
  // Hash the JSON representation, including dates normalized by serialization.
  const json=JSON.stringify(snapshot);
  if(Buffer.byteLength(json,"utf8")>256*1024)throw new Error("validra_recovery_unsupported_payload");
  const digest=validraPurchaseDigest(JSON.parse(json));
  const db=await ensureValidraRecoveryStorage();
  if(snapshot.pricing.coupon){
    await reserveIndividualCoupon(db, snapshot, externalId, digest, json);
    return digest;
  }
  const [rows]=await db.execute(sql`SELECT external_id FROM validra_checkout_attempts WHERE external_id=${externalId} AND customer_id=${snapshot.pricing.customerId}`);
  if(pilot){
    await (await import("./validraCommercial")).assertCommercialSelection(externalId,snapshot.input,snapshot.pricing.customerId,snapshot.pricing.amountCents);
    await claimValidraPilot({externalId,customerId:snapshot.pricing.customerId,productId:Number(snapshot.input.productId),amountCents:snapshot.pricing.amountCents,purchaseDigest:digest});
  }else if(!allowNew&&!(rows as unknown[]).length)throw new Error("validra_new_attempts_disabled");
  await reserveValidraAttempt({externalId,customerId:snapshot.pricing.customerId,amountCents:snapshot.pricing.amountCents,purchaseDigest:digest});
  await db.execute(sql`INSERT INTO validra_payment_recovery(external_id,snapshot_json,next_check_at)
    VALUES(${externalId},${json},CURRENT_TIMESTAMP(3)+INTERVAL 15 SECOND)
    ON DUPLICATE KEY UPDATE external_id=external_id`);
  return digest;
}


/** Coupon-only path: reuse the existing recovery snapshot as the reservation.
 * Claim the commercial authorization, reserve one coupon use and persist the
 * immutable attempt together, BEFORE the provider POST. No new table. */
async function reserveIndividualCoupon(db: Awaited<ReturnType<typeof ensureValidraRecoveryStorage>>, snapshot:ValidraRecoverySnapshot, externalId:string, digest:string, json:string) {
  const {pricing}=snapshot;
  const expected=pricing.coupon!;
  const commercial=await import("./validraCommercial");
  await commercial.ensureCommercialStorage();
  const active=await commercial.commercialActive();
  const selectionDigest=commercial.commercialSelectionDigest(snapshot.input);
  if (!/^[0-9a-f-]{36}$/i.test(externalId) || expected.baseCents-expected.discountCents!==pricing.amountCents)
    throw new Error("validra_attempt_conflict");
  await db.transaction(async tx=>{
    // Same lock order as selectValidraCheckout; one authorization per customer.
    const [owners]=await tx.execute(sql`SELECT id FROM customers WHERE id=${pricing.customerId} AND phone=${pricing.phone} AND blocked=0 AND deletedAt IS NULL FOR UPDATE`);
    if(!(owners as unknown[]).length)throw new Error("validra_customer_mismatch");
    const [grants]=await tx.execute(sql`SELECT c.selection_digest,c.active_customer_id,g.product_id,g.max_cents,g.claimed_external_id,g.claimed_digest,g.claimed_amount_cents,g.post_started_at,g.revoked_at,(g.expires_at>CURRENT_TIMESTAMP(3)) AS unexpired
      FROM validra_commercial_grants c JOIN validra_pilot_grants g ON g.id=c.grant_id WHERE c.grant_id=${externalId} AND c.customer_id=${pricing.customerId} FOR UPDATE`);
    const grant=(grants as unknown as Array<{selection_digest:string;active_customer_id:number|null;product_id:number;max_cents:number|string;claimed_external_id:string|null;claimed_digest:string|null;claimed_amount_cents:number|string|null;post_started_at:Date|null;revoked_at:Date|null;unexpired:number}>)[0];
    if(!grant||grant.selection_digest!==selectionDigest||Number(grant.max_cents)!==pricing.amountCents||Number(grant.product_id)!==Number(snapshot.input.productId))
      throw new Error("validra_commercial_selection_changed");
    const [attempts]=await tx.execute(sql`SELECT customer_id,purchase_digest,amount_cents,state FROM validra_checkout_attempts WHERE external_id=${externalId} FOR UPDATE`);
    const attempt=(attempts as unknown as Array<{customer_id:number;purchase_digest:string;amount_cents:number|string;state:string}>)[0];
    if(attempt){
      const [prior]=await tx.execute(sql`SELECT state FROM validra_payment_recovery WHERE external_id=${externalId}`);
      if(Number(attempt.customer_id)!==pricing.customerId||attempt.purchase_digest!==digest||Number(attempt.amount_cents)!==pricing.amountCents||grant.claimed_digest!==digest||!(prior as unknown[]).length)
        throw new Error("validra_attempt_conflict");
      return; // retries never reserve the same coupon twice
    }
    if(!active||Number(grant.active_customer_id)!==pricing.customerId||!Number(grant.unexpired)||grant.revoked_at||grant.post_started_at||grant.claimed_external_id)
      throw new Error("validra_pilot_not_authorized");
    const [locked]=await tx.execute(sql`SELECT id,code,discountType,discountValue,productId,optionId,assignedCustomerId,status,maxUses,currentUses,startsAt,expiresAt FROM coupons WHERE id=${expected.id} FOR UPDATE`);
    const c=(locked as unknown as Array<{id:number;code:string;discountType:string;discountValue:number;productId:number|null;optionId:number|null;assignedCustomerId:number|null;status:string;maxUses:number|null;currentUses:number|null;startsAt:Date|null;expiresAt:Date|null}>)[0];
    const now=Date.now();
    if(!c||!couponOwnerAllows(c.assignedCustomerId,pricing.customerId)||c.code!==expected.code||c.status!=="active"||c.discountType!==expected.type||Number(c.discountValue)!==expected.value||c.productId!==expected.productId||c.optionId!==expected.optionId||(c.startsAt&&+new Date(c.startsAt)>now)||(c.expiresAt&&+new Date(c.expiresAt)<=now)||(c.maxUses&&Number(c.currentUses||0)>=c.maxUses))
      throw new Error("validra_coupon_unavailable");
    const uses=Number(c.currentUses||0)+1;
    await tx.update(coupons).set({currentUses:uses,status:c.maxUses&&uses>=c.maxUses?"used":"active"}).where(eq(coupons.id,c.id));
    await tx.execute(sql`UPDATE validra_pilot_grants SET slot=NULL,claimed_external_id=${externalId},claimed_digest=${digest},claimed_amount_cents=${pricing.amountCents} WHERE id=${externalId} AND claimed_external_id IS NULL`);
    await tx.execute(sql`INSERT INTO validra_checkout_attempts(external_id,customer_id,purchase_digest,amount_cents) VALUES(${externalId},${pricing.customerId},${digest},${pricing.amountCents})`);
    await tx.execute(sql`INSERT INTO validra_payment_recovery(external_id,snapshot_json,next_check_at) VALUES(${externalId},${json},CURRENT_TIMESTAMP(3)+INTERVAL 15 SECOND)`);
  },{isolationLevel:"read committed"});
}

/** Only a provider-confirmed expired/cancelled charge may release a coupon.
 * Lock the attempt and recovery row so a second notification cannot release it twice. */
export async function releaseTerminalIndividualCoupon(externalId:string, charge:ValidraCharge) {
  if(!["expired","cancelled"].includes(charge.status)||charge.external_id!==externalId||charge.payment!==null||charge.amount_refunded!=="0.00"||charge.paid_after_expiration||charge.paid_after_cancellation)return false;
  const db=await ensureValidraRecoveryStorage();
  return db.transaction(async tx=>{
    const [attempts]=await tx.execute(sql`SELECT a.external_id,a.customer_id,a.amount_cents,a.purchase_digest,a.registration_id,a.state AS attempt_state,a.charge_id,r.state,r.snapshot_json,r.lease_token,r.result_code
      FROM validra_checkout_attempts a JOIN validra_payment_recovery r ON r.external_id=a.external_id WHERE a.external_id=${externalId} FOR UPDATE`);
    const row=(attempts as unknown as Array<Row&{charge_id:string|null;result_code:string|null}>)[0];
    if(!row||row.charge_id!==charge.id||validraAmount(Number(row.amount_cents))!==charge.amount||row.registration_id!==null)return false;
    if(["expired","cancelled"].includes(row.attempt_state)&&row.state==="review"&&["provider_expired","provider_cancelled"].includes(row.result_code??""))return true;
    if(row.attempt_state!=="pending"||row.state!=="pending")return false;
    const snapshot=validatedSnapshot(row);
    const coupon=snapshot.pricing.coupon;
    if(coupon){
    const [locked]=await tx.execute(sql`SELECT id,status,maxUses,currentUses FROM coupons WHERE id=${coupon.id} FOR UPDATE`);
    const c=(locked as unknown as Array<{id:number;status:"active"|"used"|"disabled";maxUses:number|null;currentUses:number|null}>)[0];
    if(!c||Number(c.currentUses||0)<1)throw new Error("validra_coupon_reservation_conflict");
    {
      const uses=Number(c.currentUses)-1;
      await tx.update(coupons).set({currentUses:uses,status:c.status==="disabled"?"disabled":c.maxUses&&uses>=c.maxUses?"used":"active"}).where(eq(coupons.id,c.id));
    }
    }
    await tx.execute(sql`UPDATE validra_payment_recovery SET state='review',snapshot_json=NULL,result_code=${"provider_"+charge.status},lease_token=NULL,lease_until=NULL WHERE external_id=${externalId} AND state='pending'`);
    await tx.execute(sql`UPDATE validra_checkout_attempts SET state=${charge.status} WHERE external_id=${externalId} AND state='pending' AND registration_id IS NULL`);
    return true;
  },{isolationLevel:"read committed"});
}

/** Revoke only an owned commercial authorization which has NEVER obtained
 * the atomic right to POST a Pix. A claimed-but-unposted reservation may be
 * abandoned; an issued, uncertain or paid charge may not. The grant lock
 * serializes this with claimValidraPilotPost. */
export async function releaseUnpostedGiftAttempt(externalId:string,customerId:number):Promise<boolean>{
  const db=await ensureValidraRecoveryStorage();
  await (await import("./validraCommercial")).ensureCommercialStorage();
  return db.transaction(async tx=>{
    const [owners]=await tx.execute(sql`SELECT id FROM customers WHERE id=${customerId} AND blocked=0 AND deletedAt IS NULL FOR UPDATE`);
    if(!(owners as unknown[]).length)return false;
    const [grants]=await tx.execute(sql`SELECT g.claimed_external_id,g.claimed_digest,g.claimed_amount_cents,g.post_started_at
      FROM validra_pilot_grants g JOIN validra_commercial_grants c ON c.grant_id=g.id
      WHERE g.id=${externalId} AND g.customer_id=${customerId} AND c.customer_id=${customerId} FOR UPDATE`);
    const grant=(grants as unknown as Array<{claimed_external_id:string|null;claimed_digest:string|null;claimed_amount_cents:number|string|null;post_started_at:Date|null}>)[0];
    if(!grant||grant.post_started_at||(grant.claimed_external_id!==null&&grant.claimed_external_id!==externalId))return false;
    const [attempts]=await tx.execute(sql`SELECT a.external_id,a.customer_id,a.amount_cents,a.purchase_digest,a.registration_id,a.state AS attempt_state,a.charge_id,
      r.state,r.snapshot_json,r.lease_token FROM validra_checkout_attempts a
      LEFT JOIN validra_payment_recovery r ON r.external_id=a.external_id
      WHERE a.external_id=${externalId} AND a.customer_id=${customerId} FOR UPDATE`);
    const row=(attempts as unknown as Array<Row&{charge_id:string|null}>)[0];
    if(row){
      if(row.charge_id!==null||row.registration_id!==null||row.attempt_state!=="pending"||row.state!=="pending"||
        grant.claimed_external_id!==externalId||grant.claimed_digest!==row.purchase_digest||
        Number(grant.claimed_amount_cents)!==Number(row.amount_cents))return false;
      const coupon=validatedSnapshot(row).pricing.coupon;
      if(coupon){
        const [locked]=await tx.execute(sql`SELECT id,status,maxUses,currentUses FROM coupons WHERE id=${coupon.id} FOR UPDATE`);
        const c=(locked as unknown as Array<{id:number;status:"active"|"used"|"disabled";maxUses:number|null;currentUses:number|null}>)[0];
        if(!c||Number(c.currentUses||0)<1)throw new Error("validra_coupon_reservation_conflict");
        const uses=Number(c.currentUses)-1;
        await tx.update(coupons).set({currentUses:uses,status:c.status==="disabled"?"disabled":c.maxUses&&uses>=c.maxUses?"used":"active"}).where(eq(coupons.id,c.id));
      }
      await tx.execute(sql`UPDATE validra_payment_recovery SET state='review',snapshot_json=NULL,result_code='not_posted_revoked',lease_token=NULL,lease_until=NULL WHERE external_id=${externalId} AND state='pending'`);
      await tx.execute(sql`UPDATE validra_checkout_attempts SET state='cancelled' WHERE external_id=${externalId} AND customer_id=${customerId} AND state='pending' AND charge_id IS NULL AND registration_id IS NULL`);
    }
    await tx.execute(sql`UPDATE validra_pilot_grants SET revoked_at=CURRENT_TIMESTAMP(3),slot=NULL WHERE id=${externalId} AND customer_id=${customerId} AND post_started_at IS NULL`);
    await tx.execute(sql`UPDATE validra_commercial_grants SET active_customer_id=NULL WHERE grant_id=${externalId} AND customer_id=${customerId}`);
    return true;
  },{isolationLevel:"read committed"});
}

/** Read-only provider lookup for an owned previous Pix. No POST, no manual
 * cancellation, and no assumption that the browser clock proves expiry.
 * Share the durable query throttle and existing exact-amount binding. */
export async function reviewPostedGiftAttempt(externalId:string,customerId:number):Promise<{status:"pending"|"paid"|"review"|"retry"|"released";expiresAt?:string}>{
  const db=await ensureValidraRecoveryStorage();
  const [rows]=await db.execute(sql`SELECT a.state AS attempt_state,a.registration_id,r.state,r.result_code
    FROM validra_checkout_attempts a JOIN validra_payment_recovery r ON r.external_id=a.external_id
    JOIN validra_pilot_grants g ON g.claimed_external_id=a.external_id
    WHERE a.external_id=${externalId} AND a.customer_id=${customerId} AND g.customer_id=a.customer_id
    AND g.claimed_digest=a.purchase_digest AND g.claimed_amount_cents=a.amount_cents AND g.post_started_at IS NOT NULL`);
  const row=(rows as unknown as Array<{attempt_state:string;registration_id:number|null;state:string;result_code:string|null}>)[0];
  if(!row)return {status:"review"};
  if(row.attempt_state==="consumed")return {status:"paid"};
  if(row.attempt_state==="expired"&&row.state==="review"&&row.result_code==="provider_expired"||
    row.attempt_state==="cancelled"&&row.state==="review"&&row.result_code==="provider_cancelled")return {status:"released"};
  if(row.attempt_state!=="pending"||row.registration_id!==null||row.state!=="pending")return {status:"review"};
  const [claim]=await db.execute(sql`UPDATE validra_checkout_attempts SET last_query_at=CURRENT_TIMESTAMP(3)
    WHERE external_id=${externalId} AND customer_id=${customerId} AND state='pending'
    AND registration_id IS NULL AND (last_query_at IS NULL OR last_query_at<=CURRENT_TIMESTAMP(3)-INTERVAL 5 SECOND)`);
  if(Number((claim as unknown as {affectedRows:number}).affectedRows)!==1)return {status:"retry"};
  try{
    const charge=await fetchBoundValidraCharge(externalId,customerId);
    if(await releaseTerminalIndividualCoupon(externalId,charge))return {status:"released"};
    if(charge.status==="paid"||charge.payment!==null)return {status:"paid"};
    if(charge.status==="active"||charge.status==="processing")return {status:"pending",...(charge.expires_at?{expiresAt:charge.expires_at}:{})};
    return {status:"review"};
  }catch(error){
    const reason=error instanceof ValidraApiError?"provider_http_"+error.status:"lookup_or_storage";
    console.warn("[ValidraPay] Private gift previous Pix review: "+reason);
    return {status:"retry"};
  }
}

export async function loadOwnedValidraRecovery(externalId:string,phone:string){
  const db=await ensureValidraRecoveryStorage();
  const [rows]=await db.execute(sql`SELECT a.external_id,a.customer_id,a.amount_cents,a.purchase_digest,a.registration_id,a.state AS attempt_state,
    r.state,r.snapshot_json,r.lease_token
    FROM validra_checkout_attempts a JOIN customers c ON c.id=a.customer_id
    LEFT JOIN validra_payment_recovery r ON r.external_id=a.external_id
    WHERE a.external_id=${externalId} AND c.phone=${phone} AND c.blocked=0 AND c.deletedAt IS NULL`);
  const row=(rows as unknown as Row[])[0];
  if(!row)return null;
  if(["expired","cancelled"].includes(row.attempt_state))return {kind:"terminal" as const};
  if(row.attempt_state==="consumed")return {kind:"consumed" as const,registrationId:Number(row.registration_id),complete:row.state==="complete"};
  if(row.state!=="pending")throw new Error("validra_payment_needs_review");
  return {kind:"pending" as const,snapshot:validatedSnapshot(row)};
}

export async function completeValidraRecovery(externalId:string){
  const db=await ensureValidraRecoveryStorage();
  // Remove the sensitive snapshot once the original order routine returns.
  await db.execute(sql`UPDATE validra_payment_recovery r JOIN validra_checkout_attempts a ON a.external_id=r.external_id
    SET r.state='complete',r.snapshot_json=NULL,r.lease_token=NULL,r.lease_until=NULL,r.result_code='original_flow_returned'
    WHERE r.external_id=${externalId} AND a.state='consumed'`);
}

/** GET only: never creates a new charge or replays a consumed order. A crash
 * during existing post-order effects is marked for review, not repeated. */
export async function processNextValidraRecovery(resume:Resume,client=new ValidraPayClient()){
  const db=await runValidraWorkerStage("recovery.storage",()=>ensureValidraRecoveryStorage());
  await runValidraWorkerStage("recovery.post_order_review",()=>db.execute(sql`UPDATE validra_payment_recovery r JOIN validra_checkout_attempts a ON a.external_id=r.external_id
    SET r.state='review',r.result_code='post_order_incomplete',r.lease_token=NULL,r.lease_until=NULL
    WHERE r.state='pending' AND a.state='consumed' AND a.updated_at<CURRENT_TIMESTAMP-INTERVAL 5 MINUTE`));
  if(!VALIDRA_CHECKOUT_READY)await runValidraWorkerStage("recovery.pilot_storage",()=>ensureValidraPilotStorage());
  // Read candidates without locking the joined tables or requiring SKIP LOCKED.
  // Pilot grants have a unique claimed_external_id; the join retains every
  // predicate of the former EXISTS guard. Only an atomic per-row lease wins.
  const pilotJoin=VALIDRA_CHECKOUT_READY?sql``:sql`JOIN validra_pilot_grants g ON g.claimed_external_id=a.external_id
    AND g.customer_id=a.customer_id AND g.claimed_digest=a.purchase_digest
    AND g.claimed_amount_cents=a.amount_cents AND g.post_started_at IS NOT NULL`;
  const job=await runValidraWorkerStage("recovery.claim",async()=>{
    const [candidates]=await runValidraWorkerStage("recovery.claim_read",()=>db.execute(sql`SELECT r.external_id
      FROM validra_payment_recovery r JOIN validra_checkout_attempts a ON a.external_id=r.external_id
      ${pilotJoin}
      WHERE r.state='pending' AND a.state='pending' AND a.registration_id IS NULL
        AND r.next_check_at<=CURRENT_TIMESTAMP(3)
        AND (r.lease_until IS NULL OR r.lease_until<CURRENT_TIMESTAMP(3))
      ORDER BY r.next_check_at,r.external_id LIMIT 8`));
    for(const candidate of candidates as unknown as Array<{external_id:string}>){
      const token=randomUUID();
      const [claim]=await runValidraWorkerStage("recovery.claim_cas",()=>db.execute(sql`UPDATE validra_payment_recovery
        SET lease_token=${token},lease_until=CURRENT_TIMESTAMP(3)+INTERVAL 180 SECOND
        WHERE external_id=${candidate.external_id} AND state='pending' AND next_check_at<=CURRENT_TIMESTAMP(3)
          AND (lease_until IS NULL OR lease_until<CURRENT_TIMESTAMP(3))`));
      if(Number((claim as unknown as {affectedRows:number}).affectedRows)!==1)continue;
      // Re-read all immutable purchase bindings and pilot authorization after
      // winning the lease, including its token and a still-pending attempt.
      // A concurrent browser completion must never be replayed by this worker.
      try{
        const [rows]=await runValidraWorkerStage("recovery.claim_confirm",()=>db.execute(sql`SELECT a.external_id,a.customer_id,a.amount_cents,a.purchase_digest,a.registration_id,a.state AS attempt_state,
          r.state,r.snapshot_json,r.lease_token FROM validra_payment_recovery r JOIN validra_checkout_attempts a ON a.external_id=r.external_id
          ${pilotJoin}
          WHERE r.external_id=${candidate.external_id} AND r.lease_token=${token}
            AND r.lease_until>CURRENT_TIMESTAMP(3) AND r.state='pending' AND a.state='pending' AND a.registration_id IS NULL`));
        const row=(rows as unknown as Row[])[0];
        if(row)return row;
      }catch(error){
        // If confirmation fails, allow the original bounded lease to expire.
        // Do not proceed to the provider or order persistence.
        throw error;
      }
      await runValidraWorkerStage("recovery.claim_cas",()=>db.execute(sql`UPDATE validra_payment_recovery
        SET lease_token=NULL,lease_until=NULL,next_check_at=CURRENT_TIMESTAMP(3)+INTERVAL 15 SECOND
        WHERE external_id=${candidate.external_id} AND state='pending' AND lease_token=${token}`));
    }
    return null;
  });
  if(!job)return false;
  const finish=async(state:"pending"|"review",code:string)=>{
    await runValidraWorkerStage("recovery.finish",()=>db.execute(sql`UPDATE validra_payment_recovery SET state=${state},result_code=${code},
      next_check_at=CURRENT_TIMESTAMP(3)+INTERVAL 15 SECOND,lease_token=NULL,lease_until=NULL
      WHERE external_id=${job.external_id} AND state='pending' AND lease_token=${job.lease_token}`));
  };
  try{
    const snapshot=await runValidraWorkerStage("recovery.snapshot",()=>validatedSnapshot(job));
    const charge=await runValidraWorkerStage("recovery.provider_get",()=>fetchBoundValidraCharge(job.external_id,Number(job.customer_id),client));
    if(!validraChargeIsPaid(charge,{externalId:job.external_id,amountCents:Number(job.amount_cents)})){
      if(await runValidraWorkerStage("recovery.terminal",()=>releaseTerminalIndividualCoupon(job.external_id,charge)))return true;
      await finish(["active","processing"].includes(charge.status)?"pending":"review","provider_"+(["active","processing","paid","refunded"].includes(charge.status)?charge.status:"unverified_terminal"));
      return true;
    }
    await runValidraWorkerStage("recovery.fulfill",()=>resume({snapshot,charge}));
    // The existing route marks complete itself. If it refused fulfillment,
    // keep the verified payment queued/reviewable rather than charging again.
    await finish("pending","awaiting_original_flow");
  }catch{await finish("pending","reconciliation_retry");}
  return true;
}

/** Called only after authenticated checkout encounters a specific earlier
 * grant. Use its existing bound charge; never POST or create another Pix.
 * The original order routine remains the source of truth for completion. */
export async function recoverOwnedBoundValidraPayment(externalId:string,customerId:number,resume=resumeExistingPayment):Promise<boolean>{
  if(!resume||!Number.isSafeInteger(customerId)||customerId<=0)return false;
  const db=await ensureValidraRecoveryStorage();
  const [rows]=await db.execute(sql`SELECT a.external_id,a.customer_id,a.amount_cents,a.purchase_digest,a.registration_id,a.state AS attempt_state,
    r.state,r.snapshot_json,r.lease_token
    FROM validra_checkout_attempts a JOIN validra_payment_recovery r ON r.external_id=a.external_id
    JOIN validra_pilot_grants g ON g.claimed_external_id=a.external_id
    WHERE a.external_id=${externalId} AND a.customer_id=${customerId}
      AND g.customer_id=a.customer_id
      AND g.claimed_digest=a.purchase_digest AND g.claimed_amount_cents=a.amount_cents AND g.post_started_at IS NOT NULL`);
  const row=(rows as unknown as Row[])[0];
  if(!row)return false;
  if(row.attempt_state==="consumed")return row.state==="complete";
  if(row.attempt_state!=="pending"||row.state!=="pending")return false;
  const snapshot=validatedSnapshot(row);
  const token=randomUUID();
  // Atomic per-attempt lease avoids the worker's global locking query;
  // a live worker or another browser must not recover this job concurrently.
  const [claim]=await db.execute(sql`UPDATE validra_payment_recovery SET lease_token=${token},lease_until=CURRENT_TIMESTAMP(3)+INTERVAL 180 SECOND
    WHERE external_id=${externalId} AND state='pending' AND next_check_at<=CURRENT_TIMESTAMP(3)
      AND (lease_until IS NULL OR lease_until<CURRENT_TIMESTAMP(3))`);
  if(Number((claim as unknown as {affectedRows:number}).affectedRows)!==1)return false;
  try{
    const charge=await fetchBoundValidraCharge(externalId,customerId);
    if(!validraChargeIsPaid(charge,{externalId,amountCents:Number(row.amount_cents)}))return releaseTerminalIndividualCoupon(externalId,charge);
    await resume({snapshot,charge});
    const [finished]=await db.execute(sql`SELECT a.state AS attempt_state,r.state FROM validra_checkout_attempts a
      JOIN validra_payment_recovery r ON r.external_id=a.external_id
      WHERE a.external_id=${externalId} AND a.customer_id=${customerId}`);
    const result=(finished as unknown as Array<{attempt_state:string;state:string}>)[0];
    return result?.attempt_state==="consumed"&&result.state==="complete";
  }finally{
    // Completion clears the lease itself; otherwise preserve the pending
    // attempt and throttle retries. Never mark a charge paid ourselves.
    await db.execute(sql`UPDATE validra_payment_recovery SET lease_token=NULL,lease_until=NULL,
      next_check_at=CURRENT_TIMESTAMP(3)+INTERVAL 15 SECOND
      WHERE external_id=${externalId} AND state='pending' AND lease_token=${token}`);
  }
}

export function startValidraRecoveryWorker(resume:Resume){
  resumeExistingPayment=resume;
  // Continue GET-only recovery even after the ADM disables new pilot charges.
  if(!VALIDRA_CHECKOUT_READY&&!validraPilotEnabled()&&!validraApiConfigured())return;
  let running=false;
  const tick=async()=>{
    if(running)return;running=true;
    try{for(let i=0;i<5;i++)if(!await processNextValidraRecovery(resume))break;}
    catch{console.error("[ValidraPay] Recovery temporarily unavailable");}
    finally{running=false;}
  };
  const timer=setInterval(()=>void tick(),15000);timer.unref();
  void tick();
}
