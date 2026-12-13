import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { getSystemConfig } from "./db";
import { parseCommercialCheckoutMode, allowsManualCheckout, VALIDRA_CART_READY } from "./checkoutPaymentProvider";
import { requireCustomerSession } from "./customerSession";
import { resolveValidraSingleCheckout } from "./validraCheckoutPricing";
import { ensureValidraPilotStorage,validraPilotEligible } from "./validraPilot";
import { ensureValidraRecoveryStorage,recoverOwnedBoundValidraPayment,releaseUnpostedGiftAttempt,reviewPostedGiftAttempt } from "./validraPaymentRecovery";
import { validraPurchaseDigest } from "./validraCheckout";

// The ADM switch remains the source of truth; deployment alone does not activate.
export const VALIDRA_COMMERCIAL_READY=true;
export const COMMERCIAL_PROVIDER_KEY="checkout_payment_provider_commercial_v1";
export async function commercialCheckoutMode(){
  if(!await (await import("./db")).getDb()) throw new Error("validra_database_unavailable");
  return parseCommercialCheckoutMode(await getSystemConfig(COMMERCIAL_PROVIDER_KEY));
}
export async function commercialActive(){
  return VALIDRA_COMMERCIAL_READY&&(await commercialCheckoutMode())!=="manual";
}
export async function manualCheckoutAllowed(){
  return allowsManualCheckout(await commercialCheckoutMode());
}
type Selection=Parameters<typeof resolveValidraSingleCheckout>[0]&{expectedAmountCents?:number};
export function commercialSelectionDigest(input:Selection){return validraPurchaseDigest({productId:input.productId,optionId:input.optionId,priceModelId:input.priceModelId??null,warrantyTierId:input.warrantyTierId??null,...(input.couponCode?.trim()?{couponCode:input.couponCode.trim().toUpperCase()}: {})});}
export async function ensureCommercialStorage(){
  const db=await ensureValidraPilotStorage();
  await db.execute(sql`CREATE TABLE IF NOT EXISTS validra_commercial_grants(
    grant_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    customer_id INT NOT NULL,
    active_customer_id INT UNIQUE,
    selection_digest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
  ) ENGINE=InnoDB`);
  return db;
}
export async function commercialGrantExists(id:string){
  const db=await ensureCommercialStorage();
  const [rows]=await db.execute(sql`SELECT grant_id FROM validra_commercial_grants WHERE grant_id=${id}`);
  return (rows as unknown[]).length>0;
}
export async function assertCommercialSelection(id:string,input:Selection,customerId:number,amountCents:number){
  const db=await ensureCommercialStorage();
  const [rows]=await db.execute(sql`SELECT c.customer_id,c.selection_digest,g.max_cents,g.claimed_external_id FROM validra_commercial_grants c JOIN validra_pilot_grants g ON g.id=c.grant_id WHERE c.grant_id=${id}`);
  const row=(rows as unknown as Array<{customer_id:number;selection_digest:string;max_cents:number|string;claimed_external_id:string|null}>)[0];
  if(!row)return false;
  if(Number(row.customer_id)!==customerId||row.selection_digest!==commercialSelectionDigest(input)||Number(row.max_cents)!==amountCents)throw new Error("validra_commercial_selection_changed");
  return true;
}
// Read-only provider reconciliation for the customer's own previous Pix.
// Release only verified terminal or atomically revoked never-posted attempts.
export async function reviewPrivateGiftAttempt(input:{cpToken:string;phone:string;attemptId:string}):Promise<{canReprice:boolean;previousAmountCents?:number;status:"released"|"pending"|"paid"|"review"|"retry";expiresAt?:string}>{
  const identity=await requireCustomerSession(input.cpToken,input.phone);
  const db=await ensureCommercialStorage();
  await ensureValidraRecoveryStorage();
  const [owners]=await db.execute(sql`SELECT id FROM customers WHERE phone=${identity.phone} AND blocked=0 AND deletedAt IS NULL LIMIT 1`);
  const customer=(owners as unknown as Array<{id:number}>)[0];
  if(!customer)throw new Error("validra_customer_not_eligible");
  const customerId=Number(customer.id);
  const [grants]=await db.execute(sql`SELECT id,claimed_external_id,post_started_at,max_cents FROM validra_pilot_grants WHERE id=${input.attemptId} AND customer_id=${customerId}`);
  const grant=(grants as unknown as Array<{id:string;claimed_external_id:string|null;post_started_at:Date|null;max_cents:number|string}>)[0];
  const [attempts]=await db.execute(sql`SELECT a.state,a.registration_id,a.amount_cents,r.state AS recovery_state,r.result_code
    FROM validra_checkout_attempts a LEFT JOIN validra_payment_recovery r ON r.external_id=a.external_id
    WHERE a.external_id=${input.attemptId} AND a.customer_id=${customerId}`);
  const attempt=(attempts as unknown as Array<{state:string;registration_id:number|null;amount_cents:number|string;recovery_state:string|null;result_code:string|null}>)[0];
  const released={canReprice:true,status:"released" as const};
  if(!grant&&!attempt)return released; // stale pointer; customer-wide lock still applies at selection
  const previousAmountCents=attempt?Number(attempt.amount_cents):grant?Number(grant.max_cents):undefined;
  if(attempt?.registration_id!=null||attempt?.state==="consumed")return {canReprice:false,status:"paid",previousAmountCents};
  if(attempt?.recovery_state==="review"&&((attempt.state==="expired"&&attempt.result_code==="provider_expired")||
    (attempt.state==="cancelled"&&["provider_cancelled","not_posted_revoked"].includes(attempt.result_code??""))))return released;
  if(grant&&!grant.post_started_at){
    if(await releaseUnpostedGiftAttempt(input.attemptId,customerId))return released;
    // The right to POST may have been claimed concurrently. Recheck safely below.
  }
  const result=await reviewPostedGiftAttempt(input.attemptId,customerId);
  return {canReprice:result.status==="released",status:result.status,previousAmountCents,expiresAt:result.expiresAt};
}

type CheckoutSelectionResult={eligible:boolean;grantId:string|null;blocked:boolean};
export async function selectValidraCheckout(input:Selection,allowRecovery=true):Promise<CheckoutSelectionResult>{
  const identity=await requireCustomerSession(input.cpToken,input.phone);
  const enabled=await commercialActive();
  if(input.expectedAmountCents!==undefined&&(!enabled||!input.couponCode?.trim()))throw new Error("validra_coupon_unavailable");
  const db=await ensureCommercialStorage();
  await ensureValidraRecoveryStorage();
  if(VALIDRA_CART_READY)await (await import("./validraCartPersistence")).ensureValidraCartStorage();
  const key=commercialSelectionDigest(input);
  const vip=await (await import("./routers/vipMemberships")).isVipMemberByPhone(identity.phone);
  let price:Awaited<ReturnType<typeof resolveValidraSingleCheckout>>|null=null;
  if(enabled){
    try{price=await resolveValidraSingleCheckout(input,vip);}
    catch(e){
      // A coupon selected for the automatic flow must never silently fall back to manual.
      if(input.couponCode?.trim())throw e;
      // Known unsupported selections remain manual; infrastructure errors do not.
      if(!["validra_checkout_type_not_ready","validra_selection_required","validra_selection_unavailable","validra_customer_not_eligible","validra_invalid_amount"].includes(String((e as Error)?.message)))throw e;
    }
  }
  // The client's preview is only a consistency assertion; the server determines the amount.
  if(input.expectedAmountCents!==undefined&&(!price?.coupon||price.amountCents!==input.expectedAmountCents))
    throw new Error("validra_coupon_price_changed");
  const result=await db.transaction(async tx=>{
    // Serialize authorization across browsers, devices and concurrent requests.
    const [customers]=await tx.execute(sql`SELECT id FROM customers WHERE phone=${identity.phone} AND blocked=0 AND deletedAt IS NULL LIMIT 1 FOR UPDATE`);
    const customer=(customers as unknown as Array<{id:number}>)[0];
    if(!customer)throw new Error("validra_customer_not_eligible");
    if(VALIDRA_CART_READY){
      const [carts]=await tx.execute(sql`SELECT a.external_id FROM validra_checkout_attempts a JOIN validra_cart_snapshots s ON s.external_id=a.external_id WHERE a.customer_id=${customer.id} AND a.state='pending' LIMIT 1`);
      if((carts as unknown[]).length)return {eligible:false,grantId:null,blocked:true,recoveryTarget:null};
    }
    const [rows]=await tx.execute(sql`SELECT c.grant_id,c.selection_digest,g.claimed_external_id,g.post_started_at,g.revoked_at,g.max_cents,
      (g.expires_at>CURRENT_TIMESTAMP(3)) AS unexpired,a.state AS attempt_state,r.state AS recovery_state,r.result_code
      FROM validra_commercial_grants c JOIN validra_pilot_grants g ON g.id=c.grant_id
      LEFT JOIN validra_checkout_attempts a ON a.external_id=g.id
      LEFT JOIN validra_payment_recovery r ON r.external_id=g.id
      WHERE c.active_customer_id=${customer.id} FOR UPDATE`);
    const row=(rows as unknown as Array<{grant_id:string;selection_digest:string;claimed_external_id:string|null;post_started_at:Date|null;revoked_at:Date|null;max_cents:number|string;unexpired:number;attempt_state:string|null;recovery_state:string|null;result_code:string|null}>)[0];
    if(row){
      const done=row.attempt_state==="consumed"&&row.recovery_state==="complete";
      const terminal=row.recovery_state==="review"&&["provider_expired","provider_cancelled"].includes(row.result_code??"");
      const unused=!row.post_started_at&&(!Number(row.unexpired)||Boolean(row.revoked_at)||!enabled||(!row.claimed_external_id&&(row.selection_digest!==key||!price||Number(row.max_cents)!==price.amountCents)));
      if(done||terminal||unused){
        if(unused)await tx.execute(sql`UPDATE validra_pilot_grants SET revoked_at=CURRENT_TIMESTAMP(3) WHERE id=${row.grant_id} AND post_started_at IS NULL`);
        await tx.execute(sql`UPDATE validra_commercial_grants SET active_customer_id=NULL WHERE grant_id=${row.grant_id}`);
      }else if(row.selection_digest===key&&(input.expectedAmountCents===undefined||Number(row.max_cents)===input.expectedAmountCents)){
        return {eligible:true,grantId:row.grant_id,blocked:false};
      }else{
        return {eligible:false,grantId:null,blocked:true,recoveryTarget:row.post_started_at&&row.claimed_external_id?{externalId:row.claimed_external_id,customerId:Number(customer.id)}:null};
      }
    }
    if(!enabled||!price)return null;
    // An unresolved controlled pilot for this customer must not overlap a commercial charge.
    const [pilotRows]=await tx.execute(sql`SELECT g.id,g.claimed_external_id,g.post_started_at FROM validra_pilot_grants g LEFT JOIN validra_commercial_grants c ON c.grant_id=g.id
      LEFT JOIN validra_checkout_attempts a ON a.external_id=g.id LEFT JOIN validra_payment_recovery r ON r.external_id=g.id
      WHERE g.customer_id=${customer.id} AND c.grant_id IS NULL AND g.revoked_at IS NULL
      AND ((g.slot=1 AND g.expires_at>CURRENT_TIMESTAMP(3)) OR (g.post_started_at IS NOT NULL AND NOT (COALESCE(a.state,'')='consumed' AND COALESCE(r.state,'')='complete') AND NOT (COALESCE(r.state,'')='review' AND COALESCE(r.result_code,'') IN ('provider_expired','provider_cancelled')))) LIMIT 1 FOR UPDATE`);
    const priorPilot=(pilotRows as unknown as Array<{id:string;claimed_external_id:string|null;post_started_at:Date|null}>)[0];
    if(priorPilot){
      if(!priorPilot.post_started_at&&!priorPilot.claimed_external_id){
        const [revoked]=await tx.execute(sql`UPDATE validra_pilot_grants SET slot=NULL,revoked_at=CURRENT_TIMESTAMP(3) WHERE id=${priorPilot.id} AND claimed_external_id IS NULL AND post_started_at IS NULL`);
        if(Number((revoked as unknown as {affectedRows:number}).affectedRows)!==1)return {eligible:false,grantId:null,blocked:true,recoveryTarget:null};
      }else return {eligible:false,grantId:null,blocked:true,recoveryTarget:priorPilot.post_started_at&&priorPilot.claimed_external_id?{externalId:priorPilot.claimed_external_id,customerId:Number(customer.id)}:null};
    }
    if(Number(customer.id)!==price.customerId)throw new Error("validra_customer_not_eligible");
    const id=randomUUID();
    await tx.execute(sql`INSERT INTO validra_pilot_grants(id,slot,customer_id,product_id,max_cents,expires_at)
      VALUES(${id},NULL,${price.customerId},${input.productId!},${price.amountCents},CURRENT_TIMESTAMP(3)+INTERVAL 30 MINUTE)`);
    await tx.execute(sql`INSERT INTO validra_commercial_grants(grant_id,customer_id,active_customer_id,selection_digest)
      VALUES(${id},${price.customerId},${price.customerId},${key})`);
    return {eligible:true,grantId:id,blocked:false};
  },{isolationLevel:"read committed"});
  if(result){
    // Recover the specific old payment outside the authorization transaction.
    // Only a verified and fully completed original order can unlock a retry.
    if(allowRecovery&&result.blocked&&"recoveryTarget" in result&&result.recoveryTarget){
      try{
        const target=result.recoveryTarget;
        if(await recoverOwnedBoundValidraPayment(target.externalId,target.customerId))return selectValidraCheckout(input,false);
      }catch{console.warn("[ValidraPay] Existing payment recovery needs retry");}
    }
    return {eligible:result.eligible,grantId:result.grantId,blocked:result.blocked};
  }
  const grantId=enabled||input.couponCode?.trim()?null:await validraPilotEligible(input);
  return {eligible:Boolean(grantId),grantId,blocked:false};
}
