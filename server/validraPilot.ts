import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { customers, products } from "../drizzle/schema";
import { getDb } from "./db";
import { normalizeSessionPhone, requireCustomerSession } from "./customerSession";
import { resolveValidraSingleCheckout } from "./validraCheckoutPricing";
import { ValidraPayClient, validraAmount } from "./validraPay";

// Separate operational gate; never unlocks the global checkout selector.
export function validraPilotEnabled() {
  return process.env.VALIDRA_PILOT_ENABLED === "true";
}
type Grant = {
  id: string; customer_id: number; product_id: number; max_cents: number | string;
  slot: number | null; claimed_external_id: string | null; claimed_digest: string | null;
  claimed_amount_cents: number | string | null; post_started_at: Date | null;
  expires_at: Date; revoked_at: Date | null; phone?: string; product_name?: string;
};
type Purchase = { externalId: string; customerId: number; productId: number; amountCents: number; purchaseDigest: string };
export async function ensureValidraPilotStorage() {
  const db = await getDb();
  if (!db) throw new Error("validra_database_unavailable");
  await db.execute(sql`CREATE TABLE IF NOT EXISTS validra_pilot_grants (
    id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    slot TINYINT UNSIGNED UNIQUE,
    customer_id INT NOT NULL,
    product_id INT NOT NULL,
    max_cents BIGINT UNSIGNED NOT NULL,
    claimed_external_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin UNIQUE,
    claimed_digest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin,
    claimed_amount_cents BIGINT UNSIGNED,
    post_started_at DATETIME(3),
    expires_at DATETIME(3) NOT NULL,
    revoked_at DATETIME(3),
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    KEY pilot_created(created_at)
  ) ENGINE=InnoDB`);
  return db;
}
function validatePurchase(p: Purchase) {
  validraAmount(p.amountCents);
  if (!/^[0-9a-f-]{36}$/i.test(p.externalId) || !/^[a-f0-9]{64}$/.test(p.purchaseDigest) ||
    !Number.isSafeInteger(p.customerId) || p.customerId <= 0 ||
    !Number.isSafeInteger(p.productId) || p.productId <= 0) throw new Error("validra_invalid_pilot_purchase");
}
export function pilotGrantMatches(g: Grant, p: Purchase): boolean {
  return Number(g.customer_id) === p.customerId && Number(g.product_id) === p.productId &&
    Number.isSafeInteger(p.amountCents) && p.amountCents > 0 && p.amountCents <= Number(g.max_cents) &&
    (g.claimed_external_id === null || (g.claimed_external_id === p.externalId &&
      g.claimed_digest === p.purchaseDigest && Number(g.claimed_amount_cents) === p.amountCents));
}
export async function listValidraPilotProducts() {
  const db = await getDb();
  if (!db) throw new Error("validra_database_unavailable");
  return db.select({ id: products.id, name: products.name }).from(products).where(eq(products.isActive, 1));
}
export async function getValidraPilotStatus() {
  const db = await (await import("./validraCommercial")).ensureCommercialStorage();
  const [rows] = await db.execute(sql`SELECT g.*,c.phone,p.name AS product_name,
    (g.expires_at > CURRENT_TIMESTAMP(3)) AS unexpired
    FROM validra_pilot_grants g JOIN customers c ON c.id=g.customer_id
    JOIN products p ON p.id=g.product_id WHERE NOT EXISTS(SELECT 1 FROM validra_commercial_grants c WHERE c.grant_id=g.id) ORDER BY (g.slot=1) DESC,g.created_at DESC,g.id DESC LIMIT 1`);
  const g=(rows as unknown as Array<Grant & {unexpired:number}>)[0];
  if(!g) return null;
  return {id:g.id,phone:g.phone,productId:Number(g.product_id),productName:g.product_name,
    maxCents:Number(g.max_cents),expiresAt:g.expires_at,attemptId:g.claimed_external_id,
    state:g.claimed_external_id?"consumed":g.revoked_at?"revoked":g.slot===1&&Number(g.unexpired)===1?"armed":"expired"};
}
export async function armValidraPilot(input:{phone:string;productId:number;maxCents:number}) {
  if(!validraPilotEnabled()||await (await import("./validraCommercial")).commercialActive()) throw new Error("validra_pilot_disabled");
  validraAmount(input.maxCents);
  if(input.maxCents>2147483647) throw new Error("validra_invalid_pilot_limit");
  const phone=normalizeSessionPhone(input.phone);
  if(!/^\d{10,13}$/.test(phone)) throw new Error("validra_invalid_pilot_phone");
  const db=await ensureValidraPilotStorage();
  const [customer]=await db.select().from(customers).where(eq(customers.phone,phone)).limit(1);
  if(!customer||customer.blocked||customer.deletedAt||customer.isReseller) throw new Error("validra_customer_not_eligible");
  const [product]=await db.select().from(products).where(and(eq(products.id,input.productId),eq(products.isActive,1))).limit(1);
  if(!product) throw new Error("validra_selection_unavailable");
  // GET only; never creates a charge when the ADM authorizes.
  if(!(await new ValidraPayClient().checkReadiness()).ready) throw new Error("validra_provider_not_ready");
  await db.transaction(async tx=>{
    await tx.execute(sql`UPDATE validra_pilot_grants SET slot=NULL WHERE slot=1 AND expires_at<=CURRENT_TIMESTAMP(3)`);
    // A unique slot prevents two concurrent arms. The ADM must revoke an existing arm first.
    await tx.execute(sql`INSERT INTO validra_pilot_grants(id,slot,customer_id,product_id,max_cents,expires_at)
      VALUES(${randomUUID()},1,${customer.id},${product.id},${input.maxCents},CURRENT_TIMESTAMP(3)+INTERVAL 30 MINUTE)`);
  });
  return getValidraPilotStatus();
}
export async function revokeValidraPilot(id:string) {
  const db=await ensureValidraPilotStorage();
  await db.execute(sql`UPDATE validra_pilot_grants SET slot=NULL,revoked_at=CURRENT_TIMESTAMP(3)
    WHERE id=${id} AND slot=1 AND claimed_external_id IS NULL`);
  return getValidraPilotStatus();
}
export async function hasOwnedValidraPilotAttempt(externalId:string,phone:string) {
  const db=await ensureValidraPilotStorage();
  const [rows]=await db.execute(sql`SELECT g.id FROM validra_pilot_grants g JOIN customers c ON c.id=g.customer_id
    WHERE g.claimed_external_id=${externalId} AND c.phone=${phone} LIMIT 1`);
  return (rows as unknown[]).length===1;
}
export async function validraPilotEligible(input:Parameters<typeof resolveValidraSingleCheckout>[0]):Promise<string|null> {
  if(!validraPilotEnabled()) return null;
  try {
    const identity=await requireCustomerSession(input.cpToken,input.phone);
    const db=await ensureValidraPilotStorage();
    const [rows]=await db.execute(sql`SELECT g.id FROM validra_pilot_grants g JOIN customers c ON c.id=g.customer_id
      WHERE g.slot=1 AND g.expires_at>CURRENT_TIMESTAMP(3) AND g.product_id=${input.productId??0}
      AND c.phone=${identity.phone} LIMIT 1`);
    if(!(rows as unknown[]).length)return null;
    const vip=await (await import("./routers/vipMemberships")).isVipMemberByPhone(identity.phone);
    const p=await resolveValidraSingleCheckout(input,vip);
    const [eligible]=await db.execute(sql`SELECT id FROM validra_pilot_grants WHERE slot=1
      AND expires_at>CURRENT_TIMESTAMP(3) AND customer_id=${p.customerId} AND product_id=${input.productId!}
      AND max_cents>=${p.amountCents} LIMIT 1`);
    return (eligible as unknown as Array<{id:string}>)[0]?.id??null;
  } catch { return null; }
}
/** Reserve a single immutable purchase before the first possible provider POST. */
export async function claimValidraPilot(p:Purchase) {
  validatePurchase(p);
  const db=await ensureValidraPilotStorage();
  const [prior]=await db.execute(sql`SELECT * FROM validra_pilot_grants WHERE claimed_external_id=${p.externalId}`);
  const existing=(prior as unknown as Grant[])[0];
  if(existing){
    if(!pilotGrantMatches(existing,p))throw new Error("validra_pilot_attempt_conflict");
    return;
  }
  const commercial=await import("./validraCommercial");
  const isCommercial=await commercial.commercialGrantExists(p.externalId);
  if(isCommercial?!(await commercial.commercialActive()):!validraPilotEnabled()||await commercial.commercialActive())throw new Error("validra_pilot_disabled");
  await db.execute(sql`UPDATE validra_pilot_grants SET slot=NULL,claimed_external_id=${p.externalId},
    claimed_digest=${p.purchaseDigest},claimed_amount_cents=${p.amountCents}
    WHERE id=${p.externalId} AND (slot=1 OR EXISTS(SELECT 1 FROM validra_commercial_grants c WHERE c.grant_id=validra_pilot_grants.id AND c.active_customer_id=${p.customerId})) AND expires_at>CURRENT_TIMESTAMP(3) AND revoked_at IS NULL AND claimed_external_id IS NULL
    AND customer_id=${p.customerId} AND product_id=${p.productId} AND max_cents>=${p.amountCents}`);
  const [bound]=await db.execute(sql`SELECT * FROM validra_pilot_grants WHERE claimed_external_id=${p.externalId}`);
  const grant=(bound as unknown as Grant[])[0];
  if(!grant||!pilotGrantMatches(grant,p))throw new Error("validra_pilot_not_authorized");
}
/** Consume the right to send POST atomically. After a timeout or crash, GET only. */
export async function claimValidraPilotPost(input:{externalId:string;customerId:number;amountCents:number;purchaseDigest:string}) {
  const db=await ensureValidraPilotStorage();
  const [rows]=await db.execute(sql`SELECT id,post_started_at FROM validra_pilot_grants
    WHERE claimed_external_id=${input.externalId} AND customer_id=${input.customerId}
    AND claimed_amount_cents=${input.amountCents} AND claimed_digest=${input.purchaseDigest}`);
  const grant=(rows as unknown as Array<{id:string;post_started_at:Date|null}>)[0];
  if(!grant)throw new Error("validra_pilot_not_authorized");
  if(grant.post_started_at)return false;
  const commercial=await import("./validraCommercial");
  const isCommercial=await commercial.commercialGrantExists(input.externalId);
  if(isCommercial?!(await commercial.commercialActive()):!validraPilotEnabled()||await commercial.commercialActive())throw new Error("validra_pilot_disabled");
  const [result]=await db.execute(sql`UPDATE validra_pilot_grants SET post_started_at=CURRENT_TIMESTAMP(3)
    WHERE id=${grant.id} AND post_started_at IS NULL AND revoked_at IS NULL AND expires_at>CURRENT_TIMESTAMP(3)`);
  if(Number((result as unknown as {affectedRows:number}).affectedRows)===1)return true;
  const [current]=await db.execute(sql`SELECT post_started_at FROM validra_pilot_grants WHERE id=${grant.id}`);
  if((current as unknown as Array<{post_started_at:Date|null}>)[0]?.post_started_at)return false;
  throw new Error("validra_pilot_expired");
}
