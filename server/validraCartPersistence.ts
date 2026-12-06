import { couponOwnerAllows } from "../shared/automaticCouponPolicy";
import { eq, sql } from "drizzle-orm";
import { accessCodePhones, coupons, financialSales, orderFiles, orderQuestionAudioAnswers } from "../drizzle/schema";
import { ensureValidraAttemptStorage } from "./validraAttemptStorage";
import { persistValidraOrderInTransaction, type TrustedPaidOrderInput } from "./validraOrderPersistence";
import { validraPurchaseDigest } from "./validraCheckout";
import { validraAmount, validraChargeIsPaid, type ValidraCharge } from "./validraPay";
import type { ValidraCartQuote } from "./validraCartQuote";
import { privateValidraFileUrl } from "./validraPrivateStorage";
import { validateValidraReferral,persistValidraReferral,type ValidraReferralSnapshot } from "./validraCartReferral";
import { ensureValidraNoticeStorage,enqueueValidraPaidNotices } from "./validraNoticeWorker";

import { validraAudioKey,validraAudioScopeLabel,validraWavDuration } from "./validraAudioFormat";
import { ensureValidraDocumentStorage, preflightValidraDocuments, bindValidraDocuments, type ValidraCartDocument,type ValidraCartAudio } from "./validraDocumentStorage";
export type { ValidraCartDocument } from "./validraDocumentStorage";

// Only metadata registered by the authenticated upload is accepted. Raw
// bytes and credentials never enter the immutable purchase snapshot.
type ValidraCartOrder = TrustedPaidOrderInput["order"] & { documents?: ValidraCartDocument[];audioAnswers?:ValidraCartAudio[] };

export type ValidraCartSnapshot = {
  quote: ValidraCartQuote;
  orders: ValidraCartOrder[];
  referral?:ValidraReferralSnapshot;
};

function validDocuments(documents: ValidraCartDocument[] | undefined): boolean {
  if (documents === undefined) return true;
  if (!Array.isArray(documents) || documents.length > 30) return false;
  const keys = new Set<string>();
  for (const doc of documents) {
    if (!doc || typeof doc.label !== "string" || !doc.label.trim() || doc.label.length > 256 ||
        typeof doc.fileKey !== "string" || doc.fileKey.length > 512 ||
        !/^order-docs\/[A-Za-z0-9_.-]+$/.test(doc.fileKey) ||
        doc.fileKey.endsWith("/.") || doc.fileKey.endsWith("/..") ||
        typeof doc.fileUrl !== "string" || doc.fileUrl.length > 2048 ||
        typeof doc.mimeType !== "string" || doc.mimeType.length > 128 ||
        !/^(image\/(jpeg|png|gif|webp|heic|heif)|application\/pdf|video\/(mp4|webm|quicktime|x-msvideo|mpeg|ogg))$/.test(doc.mimeType) ||
        keys.has(doc.fileKey)) return false;
    try {
      const url = new URL(doc.fileUrl);
      if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash ||
          !url.pathname.endsWith("/" + doc.fileKey)||doc.fileUrl!==privateValidraFileUrl(doc.fileKey)) return false;
    } catch { return false; }
    keys.add(doc.fileKey);
  }
  return true;
}
function validAudio(order:ValidraCartOrder,productId:number,optionId:number,index:number){
  try{
    const audios=order.audioAnswers??[];
    if(!Array.isArray(audios)||audios.length>60)return false;
    const ids=new Set<number>(),keys=new Set<string>();
    const answers=JSON.parse(order.answers||"[]") as Array<{questionId:number;answerType?:string;audioUrl?:string;durationSeconds?:number}>;
    if(!Array.isArray(answers)||answers.filter(a=>a?.answerType==="audio").length!==audios.length)return false;
    for(const a of audios){
      if(!a||a.itemIndex!==index||a.productId!==productId||a.optionId!==optionId||a.mimeType!=="audio/wav"||
          !validraAudioKey(a.fileKey)||a.fileUrl!==privateValidraFileUrl(a.fileKey)||a.label!==validraAudioScopeLabel(a)||
          Math.round(validraWavDuration(a.fileSize))!==a.durationSeconds||ids.has(a.questionId)||keys.has(a.fileKey))return false;
      if(!answers.some(answer=>answer.questionId===a.questionId&&answer.answerType==="audio"&&answer.audioUrl===a.fileUrl&&answer.durationSeconds===a.durationSeconds))return false;
      ids.add(a.questionId);keys.add(a.fileKey);
    }
    return true;
  }catch{return false;}
}
const cartUploads=(orders:ValidraCartOrder[])=>orders.flatMap(o=>[...(o.documents??[]),...(o.audioAnswers??[])]);
type Attempt = { customer_id: number; purchase_digest: string; amount_cents: number|string; charge_id: string|null; registration_id: number|null; state: string };

export async function ensureValidraCartStorage() {
  const db=await ensureValidraAttemptStorage();
  await ensureValidraDocumentStorage(db);
  await ensureValidraNoticeStorage(db);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS validra_cart_snapshots (
    external_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    snapshot_json MEDIUMTEXT NOT NULL, coupon_id INT NULL,
    coupon_state VARCHAR(16) NOT NULL DEFAULT 'none',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS validra_cart_post_claims (
    external_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    next_check_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    KEY validra_cart_due(next_check_at)
  ) ENGINE=InnoDB`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS validra_cart_orders (
    external_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    item_index INT NOT NULL, registration_id INT NOT NULL UNIQUE,
    order_status_id INT NOT NULL UNIQUE, order_number INT NOT NULL UNIQUE,
    PRIMARY KEY(external_id,item_index)
  ) ENGINE=InnoDB`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS validra_order_followup (
    external_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    item_index INT NOT NULL, registration_id INT NOT NULL UNIQUE,
    state VARCHAR(24) NOT NULL DEFAULT 'pending',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY(external_id,item_index)
  ) ENGINE=InnoDB`);
  return db;
}

function validateSnapshot(snapshot: ValidraCartSnapshot) {
  const {quote,orders}=snapshot;
  validraAmount(quote.amountCents);
  if(!Number.isSafeInteger(quote.subtotalCents)||!Number.isSafeInteger(quote.couponCents)||!Number.isSafeInteger(quote.resellerCents)||
      quote.couponCents<0||quote.resellerCents<0||quote.subtotalCents-quote.couponCents-quote.resellerCents!==quote.amountCents||
      (!quote.coupon&&quote.couponCents!==0)||quote.items.reduce((sum,i)=>sum+i.baseCents,0)!==quote.subtotalCents||
      quote.items.reduce((sum,i)=>sum+i.couponCents,0)!==quote.couponCents||quote.items.reduce((sum,i)=>sum+i.resellerCents,0)!==quote.resellerCents||
      quote.items.some(i=>![i.baseCents,i.couponCents,i.resellerCents].every(Number.isSafeInteger)||i.baseCents<=0||i.couponCents<0||i.resellerCents<0||i.baseCents-i.couponCents-i.resellerCents!==i.amountCents))
    throw new Error("validra_invalid_cart_snapshot");
  if (!orders.length||orders.length!==quote.items.length||orders.length>30||!validateValidraReferral(snapshot.referral,quote)||
      quote.items.some(i=>!Number.isSafeInteger(i.amountCents)||i.amountCents<0||i.amountCents>2147483647)||
      quote.items.reduce((sum,i)=>sum+i.amountCents,0)!==quote.amountCents||
      orders.some((o,i)=>o.effectivePhone!==quote.phone||o.productId!==quote.items[i].productId||o.serviceName!==quote.items[i].serviceName||o.serviceOption!==quote.items[i].serviceOption||!validDocuments(o.documents)||!validAudio(o,quote.items[i].productId,quote.items[i].optionId,i)||(o.clientName?.length??0)>256||!Number.isSafeInteger(quote.items[i].optionId)||quote.items[i].optionId<=0)) throw new Error("validra_invalid_cart_snapshot");
  const keys=cartUploads(orders).map(doc=>doc.fileKey);
  if(keys.length>60||new Set(keys).size!==keys.length)throw new Error("validra_invalid_cart_snapshot");
  return validraPurchaseDigest(snapshot);
}

/** Reserve the coupon and freeze the complete server-validated cart before
 * creating a Pix. No network I/O inside the transaction. Internal only. */
export async function reserveValidraCart(externalId: string, snapshot: ValidraCartSnapshot, allowNew = true, exclusiveCustomer = false) {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(externalId)) throw new Error("validra_invalid_attempt");
  const purchaseDigest=validateSnapshot(snapshot);
  const {quote,orders}=snapshot;
  const documents=cartUploads(orders);
  const db=await ensureValidraCartStorage();
  if(exclusiveCustomer)await (await import("./validraCommercial")).ensureCommercialStorage();
  if(exclusiveCustomer)await (await import("./validraPaymentRecovery")).ensureValidraRecoveryStorage();
  await preflightValidraDocuments(db,documents,quote,externalId);
  return db.transaction(async tx=>{
    if (!allowNew) {
      const [existing]=await tx.execute(sql`SELECT external_id FROM validra_cart_snapshots WHERE external_id=${externalId}`);
      if (!(existing as unknown[]).length) throw new Error("validra_new_attempts_disabled");
    }
    await tx.execute(sql`INSERT INTO validra_checkout_attempts(external_id,customer_id,purchase_digest,amount_cents)
      VALUES(${externalId},${quote.customerId},${purchaseDigest},${quote.amountCents})
      ON DUPLICATE KEY UPDATE external_id=external_id`);
    const [rows]=await tx.execute(sql`SELECT * FROM validra_checkout_attempts WHERE external_id=${externalId} FOR UPDATE`);
    const attempt=(rows as unknown as Attempt[])[0];
    if (!attempt||Number(attempt.customer_id)!==quote.customerId||attempt.purchase_digest!==purchaseDigest||Number(attempt.amount_cents)!==quote.amountCents) throw new Error("validra_attempt_conflict");
    const [prior]=await tx.execute(sql`SELECT external_id FROM validra_cart_snapshots WHERE external_id=${externalId}`);
    const hasSnapshot=(prior as unknown[]).length>0;
    const [ownerRows]=await tx.execute(sql`SELECT phone,blocked,deletedAt FROM customers WHERE id=${quote.customerId} FOR UPDATE`);
    const owner=(ownerRows as unknown as Array<{phone:string;blocked:number;deletedAt:Date|null}>)[0];
    if(!owner||owner.deletedAt||Number(owner.blocked)!==0||owner.phone.replace(/\D/g,"")!==quote.phone)throw new Error("validra_customer_mismatch");
    await bindValidraDocuments(tx,documents,quote,externalId,!hasSnapshot);
    if (!hasSnapshot) {
      if (attempt.state!=="pending"||attempt.charge_id||attempt.registration_id) throw new Error("validra_attempt_conflict");
      // Public cart starts serialize on the customer row above. READ COMMITTED
      // ensures the next transaction sees the previously committed attempt.
      if(exclusiveCustomer){
        const [grants]=await tx.execute(sql`SELECT g.id FROM validra_pilot_grants g
          LEFT JOIN validra_checkout_attempts a ON a.external_id=g.id
          LEFT JOIN validra_payment_recovery r ON r.external_id=g.id
          WHERE g.customer_id=${quote.customerId} AND g.revoked_at IS NULL AND
          ((g.expires_at>CURRENT_TIMESTAMP(3) AND g.post_started_at IS NULL) OR
           (g.post_started_at IS NOT NULL AND NOT (COALESCE(a.state,'')='consumed' AND COALESCE(r.state,'')='complete')
            AND NOT (COALESCE(r.state,'')='review' AND COALESCE(r.result_code,'') IN ('provider_expired','provider_cancelled')))) LIMIT 1`);
        if((grants as unknown[]).length)throw new Error("validra_other_attempt_pending");
        const [other]=await tx.execute(sql`SELECT a.external_id FROM validra_checkout_attempts a LEFT JOIN validra_payment_recovery r ON r.external_id=a.external_id
          WHERE a.customer_id=${quote.customerId} AND a.state NOT IN ('consumed','expired','cancelled') AND a.external_id<>${externalId}
          AND NOT (COALESCE(r.state,'')='review' AND COALESCE(r.result_code,'') IN ('provider_expired','provider_cancelled')) LIMIT 1`);
        if((other as unknown[]).length)throw new Error("validra_other_attempt_pending");
      }
      if (quote.coupon) {
        const expected=quote.coupon;
        const [locked]=await tx.execute(sql`SELECT id,code,discountType,discountValue,productId,optionId,assignedCustomerId,status,maxUses,currentUses,startsAt,expiresAt
          FROM coupons WHERE id=${expected.id} FOR UPDATE`);
        const c=(locked as unknown as Array<{id:number;code:string;discountType:string;discountValue:number;productId:number|null;optionId:number|null;assignedCustomerId:number|null;status:string;maxUses:number|null;currentUses:number|null;startsAt:Date|null;expiresAt:Date|null}>)[0];
        const now=Date.now();
        if (!c||!couponOwnerAllows(c.assignedCustomerId,quote.customerId)||c.code!==expected.code||c.status!=="active"||c.discountType!==expected.type||Number(c.discountValue)!==expected.value||c.productId!==expected.productId||c.optionId!==expected.optionId||(c.startsAt&&+new Date(c.startsAt)>now)||(c.expiresAt&&+new Date(c.expiresAt)<=now)||(c.maxUses&&Number(c.currentUses||0)>=c.maxUses)) throw new Error("validra_coupon_unavailable");
        const uses=Number(c.currentUses||0)+1;
        await tx.update(coupons).set({currentUses:uses,status:c.maxUses&&uses>=c.maxUses?"used":"active"}).where(eq(coupons.id,c.id));
      }
      await tx.execute(sql`INSERT INTO validra_cart_snapshots(external_id,snapshot_json,coupon_id,coupon_state)
        VALUES(${externalId},${JSON.stringify(snapshot)},${quote.coupon?.id??null},${quote.coupon?"reserved":"none"})`);
    }
    return {externalId,customerId:quote.customerId,purchaseDigest,amountCents:quote.amountCents};
  },{isolationLevel:"read committed"});
}

/** Resume only the server's immutable snapshot, scoped to the verified owner.
 * Never reprice a pending payment or accept edited data from the browser. */
export async function loadOwnedValidraCart(externalId:string,owner:{customerId:number;phone:string}){
  const db=await ensureValidraCartStorage();
  const [rows]=await db.execute(sql`SELECT a.customer_id,a.purchase_digest,a.amount_cents,a.state,s.snapshot_json
    FROM validra_checkout_attempts a LEFT JOIN validra_cart_snapshots s ON s.external_id=a.external_id
    WHERE a.external_id=${externalId}`);
  const row=(rows as unknown as Array<Attempt&{snapshot_json:string|null}>)[0];
  if(!row)return null;
  if(Number(row.customer_id)!==owner.customerId||!row.snapshot_json)throw new Error("validra_attempt_conflict");
  if(["expired","cancelled"].includes(row.state)&&row.snapshot_json==="{}")return {snapshot:null,state:row.state};
  const snapshot=JSON.parse(row.snapshot_json) as ValidraCartSnapshot;
  if(validateSnapshot(snapshot)!==row.purchase_digest||snapshot.quote.customerId!==owner.customerId||
      snapshot.quote.phone!==owner.phone||snapshot.quote.amountCents!==Number(row.amount_cents))
    throw new Error("validra_attempt_conflict");
  return {snapshot,state:row.state};
}

export async function listOwnedValidraCartOrders(externalId:string,owner:{customerId:number;phone:string}){
  const owned=await loadOwnedValidraCart(externalId,owner);
  if(!owned||owned.state!=="consumed"||!owned.snapshot)throw new Error("validra_attempt_conflict");
  const db=await ensureValidraCartStorage();
  const [rows]=await db.execute(sql`SELECT registration_id,order_status_id,order_number FROM validra_cart_orders
    WHERE external_id=${externalId} ORDER BY item_index`);
  const orders=rows as unknown as Array<{registration_id:number;order_status_id:number;order_number:number}>;
  if(orders.length!==owned.snapshot.orders.length)throw new Error("validra_attempt_conflict");
  return orders;
}

/** One confirmed charge -> all orders, or none. Never call with webhook
 * data alone: charge must come from a fresh authenticated provider GET. */
export async function persistPaidValidraCart(externalId: string, charge: ValidraCharge) {
  const db=await ensureValidraCartStorage();
  return db.transaction(async tx=>{
    const [rows]=await tx.execute(sql`SELECT * FROM validra_checkout_attempts WHERE external_id=${externalId} FOR UPDATE`);
    const attempt=(rows as unknown as Attempt[])[0];
    if (!attempt||attempt.charge_id!==charge.id||!validraChargeIsPaid(charge,{externalId,amountCents:Number(attempt.amount_cents)})) throw new Error("validra_payment_not_confirmed");
    if (attempt.state==="consumed") {
      const [existing]=await tx.execute(sql`SELECT registration_id,order_status_id,order_number FROM validra_cart_orders WHERE external_id=${externalId} ORDER BY item_index`);
      if (!(existing as unknown[]).length) throw new Error("validra_attempt_conflict");
      return {duplicate:true as const,orders:existing as unknown as Array<{registration_id:number;order_status_id:number;order_number:number}>};
    }
    if (attempt.state!=="pending"||attempt.registration_id) throw new Error("validra_attempt_needs_review");
    const [snapRows]=await tx.execute(sql`SELECT snapshot_json,coupon_state FROM validra_cart_snapshots WHERE external_id=${externalId} FOR UPDATE`);
    const stored=(snapRows as unknown as Array<{snapshot_json:string;coupon_state:string}>)[0];
    if (!stored) throw new Error("validra_cart_snapshot_missing");
    const snapshot=JSON.parse(stored.snapshot_json) as ValidraCartSnapshot;
    const {quote,orders}=snapshot;
    if (validateSnapshot(snapshot)!==attempt.purchase_digest||quote.customerId!==Number(attempt.customer_id)||quote.amountCents!==Number(attempt.amount_cents)||(quote.coupon&&stored.coupon_state!=="reserved")) throw new Error("validra_attempt_conflict");
    const [customerRows]=await tx.execute(sql`SELECT phone,blocked,deletedAt FROM customers WHERE id=${quote.customerId} FOR UPDATE`);
    const customer=(customerRows as unknown as Array<{phone:string;blocked:number;deletedAt:Date|null}>)[0];
    if (!customer||customer.deletedAt||Number(customer.blocked)!==0||customer.phone.replace(/\D/g,"")!==quote.phone) throw new Error("validra_customer_mismatch");
    // A legacy pending snapshot without a registered reservation must be
    // reviewed, not fulfilled with an unproven document reference.
    await bindValidraDocuments(tx,cartUploads(orders),quote,externalId,false);
    const paidAt=Date.parse(charge.payment?.paid_at??"");
    if (!Number.isSafeInteger(paidAt)||paidAt<=0) throw new Error("validra_invalid_paid_at");
    const results=[];
    for (let i=0;i<orders.length;i++) {
      const item=quote.items[i];
      const {documents,audioAnswers,...order}=orders[i];
      const persisted=await persistValidraOrderInTransaction(tx,order,item.amountCents);
      if (!persisted.orderNumber) throw new Error("validra_order_persistence_failed");
      if(i===0&&snapshot.referral)await persistValidraReferral(tx,snapshot.referral,quote,persisted,order.clientName??null);
      // Same transaction and registration as the initial status. Any document
      // or financial failure rolls back every item and charge consumption.
      if (documents?.length) await tx.insert(orderFiles).values(documents.map(doc=>({
        registrationId:persisted.registrationId,customerPhone:quote.phone,
        label:doc.label,fileKey:doc.fileKey,fileUrl:doc.fileUrl,mimeType:doc.mimeType,
      })));
      if(audioAnswers?.length)await tx.insert(orderQuestionAudioAnswers).values(audioAnswers.map(audio=>({
        registrationId:persisted.registrationId,orderStatusId:persisted.orderStatusId,customerPhone:quote.phone,
        productId:audio.productId,optionId:audio.optionId,questionId:audio.questionId,storageKey:audio.fileKey,
        audioUrl:audio.fileUrl,mimeType:audio.mimeType,fileSize:audio.fileSize,durationSeconds:audio.durationSeconds,
      })));
      await tx.insert(financialSales).values({
        registrationId:persisted.registrationId,customerName:order.clientName??"",
        customerPhone:quote.phone,productName:item.serviceName,productOption:item.serviceOption,
        saleValue:item.amountCents,costValue:0,paymentMethod:"pix",status:"pago",
        saleDate:paidAt,receivedDate:paidAt,notes:null,
      });
      await tx.update(accessCodePhones).set({cartGroupId:externalId,cartTotal:(quote.subtotalCents/100).toFixed(2),cartCouponCode:quote.coupon?.code??null,cartCouponDiscount:(quote.couponCents/100).toFixed(2),cartItemIndex:i,resellerDiscountApplied:(item.resellerCents/100).toFixed(2)}).where(eq(accessCodePhones.id,persisted.registrationId));
      await tx.execute(sql`INSERT INTO validra_cart_orders(external_id,item_index,registration_id,order_status_id,order_number)
        VALUES(${externalId},${i},${persisted.registrationId},${persisted.orderStatusId},${persisted.orderNumber})`);
      await tx.execute(sql`INSERT INTO validra_order_followup(external_id,item_index,registration_id)
        VALUES(${externalId},${i},${persisted.registrationId})`);
      results.push({registration_id:persisted.registrationId,order_status_id:persisted.orderStatusId,order_number:persisted.orderNumber});
    }
    await tx.execute(sql`UPDATE validra_checkout_attempts SET state='consumed',registration_id=${results[0].registration_id} WHERE external_id=${externalId}`);
    await enqueueValidraPaidNotices(tx,externalId);
    if (quote.coupon) {
      await tx.execute(sql`UPDATE validra_cart_snapshots SET coupon_state='consumed' WHERE external_id=${externalId}`);
      await tx.update(coupons).set({usedAt:new Date(),usedBy:orders[0].clientName||null}).where(eq(coupons.id,quote.coupon.id));
    }
    return {duplicate:false as const,orders:results};
  });
}

/** Claim the right to POST once; an ambiguous response is recovered by GET only. */
export async function claimValidraCartPost(input:{externalId:string;customerId:number;purchaseDigest:string;amountCents:number}){
  const db=await ensureValidraCartStorage();
  const [claim]=await db.execute(sql`INSERT IGNORE INTO validra_cart_post_claims(external_id,next_check_at)
    SELECT a.external_id,CURRENT_TIMESTAMP(3)+INTERVAL 30 SECOND FROM validra_checkout_attempts a
    JOIN validra_cart_snapshots s ON s.external_id=a.external_id
    WHERE a.external_id=${input.externalId} AND a.customer_id=${input.customerId}
    AND a.purchase_digest=${input.purchaseDigest} AND a.amount_cents=${input.amountCents}
    AND a.state='pending' AND a.charge_id IS NULL`);
  return Number((claim as unknown as {affectedRows:number}).affectedRows)===1;
}

/** Release exactly once, only on a bound, provider-confirmed unpaid terminal charge. */
export async function releaseTerminalValidraCart(externalId:string,charge:ValidraCharge){
  if(!["expired","cancelled"].includes(charge.status)||charge.external_id!==externalId||charge.payment!==null||
     charge.amount_refunded!=="0.00"||charge.paid_after_expiration||charge.paid_after_cancellation)return false;
  const db=await ensureValidraCartStorage();
  return db.transaction(async tx=>{
    const [rows]=await tx.execute(sql`SELECT a.*,s.snapshot_json,s.coupon_state FROM validra_checkout_attempts a
      JOIN validra_cart_snapshots s ON s.external_id=a.external_id WHERE a.external_id=${externalId} FOR UPDATE`);
    const row=(rows as unknown as Array<Attempt&{snapshot_json:string;coupon_state:string}>)[0];
    if(!row||row.charge_id!==charge.id||validraAmount(Number(row.amount_cents))!==charge.amount)return false;
    if(["expired","cancelled"].includes(row.state))return true;
    if(row.state!=="pending"||row.registration_id!==null)return false;
    const snapshot=JSON.parse(row.snapshot_json) as ValidraCartSnapshot;
    if(validateSnapshot(snapshot)!==row.purchase_digest||snapshot.quote.customerId!==Number(row.customer_id)||snapshot.quote.amountCents!==Number(row.amount_cents))throw new Error("validra_attempt_conflict");
    if(snapshot.quote.coupon){
      if(row.coupon_state!=="reserved")throw new Error("validra_coupon_reservation_conflict");
      const [locked]=await tx.execute(sql`SELECT id,status,maxUses,currentUses FROM coupons WHERE id=${snapshot.quote.coupon.id} FOR UPDATE`);
      const coupon=(locked as unknown as Array<{id:number;status:"active"|"used"|"disabled";maxUses:number|null;currentUses:number|null}>)[0];
      if(!coupon||Number(coupon.currentUses||0)<1)throw new Error("validra_coupon_reservation_conflict");
      const uses=Number(coupon.currentUses)-1;
      await tx.update(coupons).set({currentUses:uses,status:coupon.status==="disabled"?"disabled":coupon.maxUses&&uses>=coupon.maxUses?"used":"active"}).where(eq(coupons.id,coupon.id));
      await tx.execute(sql`UPDATE validra_cart_snapshots SET coupon_state='released' WHERE external_id=${externalId}`);
    }
    await tx.execute(sql`UPDATE validra_cart_snapshots SET snapshot_json='{}' WHERE external_id=${externalId}`);
    await tx.execute(sql`UPDATE validra_checkout_attempts SET state=${charge.status} WHERE external_id=${externalId} AND state='pending'`);
    return true;
  },{isolationLevel:"read committed"});
}
