import { randomUUID } from "node:crypto";
import type { Request, Response, RequestHandler, Router } from "express";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { getDb } from "./db";
import { validraAmount, validraChargeIsPaid, type ValidraCharge } from "./validraPay";
import type { ChassiCoreValidraClient, ChassiCorePaymentRuntime } from "./chassiCorePayments";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type Transaction = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Account = { id: number; phone: string };
type Status = "pending" | "approved" | "refused" | "expired" | "cancelled";
type WalletSyncStatus = Status | "review";

type WalletDeps = {
  storage: () => Promise<Db>;
  accountForSession: (db: Db, req: Request) => Promise<Account | undefined>;
  adminOnly: RequestHandler;
  handle: (fn: (req: Request, res: Response) => Promise<void>) => RequestHandler;
  paymentRuntime: ChassiCorePaymentRuntime;
};

const id = z.number().int().min(1).max(2147483647);
const uuid = z.string().uuid();
export const WALLET_MIN_TOPUP_CENTS = 2000;
const cents = z.number().int().min(WALLET_MIN_TOPUP_CENTS).max(100000000);

export function isValidWalletTopupAmount(amountCents: unknown): amountCents is number {
  return cents.safeParse(amountCents).success;
}

export function isConfirmedWalletCharge(charge: ValidraCharge, externalId: string, amountCents: number): boolean {
  return validraChargeIsPaid(charge, { externalId, amountCents });
}

function rows<T>(result: unknown): T[] { return (result as [T[]])[0]; }
function first<T>(result: unknown): T | undefined { return rows<T>(result)[0]; }
function affected(result: unknown) {
  const header = Array.isArray(result) ? result[0] : result;
  return Number((header as { affectedRows?: number } | undefined)?.affectedRows || 0);
}
function reject(res: Response, status: number, error: string) { res.status(status).json({ error }); }
function duplicate(error: unknown) {
  const value = error as { code?: string; cause?: { code?: string } };
  return value?.code === "ER_DUP_ENTRY" || value?.cause?.code === "ER_DUP_ENTRY";
}

let ready: Promise<void> | undefined;
export async function ensureChassiCoreWallet(db: Db) {
  if (!ready) ready = (async () => {
    await db.execute(sql`CREATE TABLE IF NOT EXISTS chassicore_wallet_accounts(
      account_id INT UNSIGNED PRIMARY KEY,balance_cents BIGINT UNSIGNED NOT NULL DEFAULT 0,
      revision BIGINT UNSIGNED NOT NULL DEFAULT 0,created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      FOREIGN KEY(account_id) REFERENCES chassicore_accounts(id) ON DELETE RESTRICT
    ) ENGINE=InnoDB`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS chassicore_wallet_ledger(
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,account_id INT UNSIGNED NOT NULL,
      entry_type ENUM('topup','debit','refund','adjustment') NOT NULL,amount_cents BIGINT NOT NULL,
      reference_type VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
      reference_id VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
      idempotency_key VARCHAR(160) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
      balance_after_cents BIGINT UNSIGNED NOT NULL,created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_chassicore_wallet_ledger_account(account_id,id),
      FOREIGN KEY(account_id) REFERENCES chassicore_accounts(id) ON DELETE RESTRICT
    ) ENGINE=InnoDB`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS chassicore_wallet_topups(
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,account_id INT UNSIGNED NOT NULL,
      idempotency_key CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
      external_id CHAR(35) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
      provider_charge_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL UNIQUE,
      amount_cents INT UNSIGNED NOT NULL,status ENUM('pending','approved','refused','expired','cancelled') NOT NULL DEFAULT 'pending',
      paid_at DATETIME(3) NULL,created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_chassicore_wallet_topups_status(status,created_at),
      FOREIGN KEY(account_id) REFERENCES chassicore_accounts(id) ON DELETE RESTRICT
    ) ENGINE=InnoDB`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS chassicore_consultations(
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,account_id INT UNSIGNED NOT NULL,product_id INT UNSIGNED NOT NULL,
      vehicle_authorization_id INT UNSIGNED NULL,idempotency_key CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
      amount_cents INT UNSIGNED NOT NULL,result_json LONGTEXT NOT NULL,created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_chassicore_consultations_account(account_id,id),
      FOREIGN KEY(account_id) REFERENCES chassicore_accounts(id) ON DELETE RESTRICT
    ) ENGINE=InnoDB`);
  })().catch(error => { ready = undefined; throw error; });
  await ready;
}

async function ensureAccount(tx: Transaction, accountId: number) {
  await tx.execute(sql`INSERT IGNORE INTO chassicore_wallet_accounts(account_id) VALUES(${accountId})`);
}

async function bindWalletCharge(db: Db, topupId: number, chargeId: string) {
  const [updated] = await db.execute(sql`UPDATE chassicore_wallet_topups SET provider_charge_id=${chargeId}
    WHERE id=${topupId} AND (provider_charge_id IS NULL OR provider_charge_id=${chargeId})`);
  if (affected(updated) === 1) return;
  const current = first<{ provider_charge_id: string | null }>(
    await db.execute(sql`SELECT provider_charge_id FROM chassicore_wallet_topups WHERE id=${topupId}`),
  );
  if (current?.provider_charge_id !== chargeId) throw new Error("wallet_provider_charge_conflict");
}

async function creditTopup(db: Db, topupId: number, charge: ValidraCharge): Promise<WalletSyncStatus> {
  return db.transaction(async tx => {
    const topup = first<{ id: number|string; account_id: number|string; external_id: string; amount_cents: number|string; status: Status }>(
      await tx.execute(sql`SELECT id,account_id,external_id,amount_cents,status FROM chassicore_wallet_topups WHERE id=${topupId} FOR UPDATE`),
    );
    if (!topup) throw new Error("wallet_topup_not_found");
    const amountCents = Number(topup.amount_cents);
    if (charge.external_id !== topup.external_id || charge.amount !== validraAmount(amountCents)) return "review" as const;
    const confirmed = validraChargeIsPaid(charge, { externalId: topup.external_id, amountCents });
    if (topup.status === "approved") return confirmed ? "approved" as const : "review" as const;
    if (topup.status !== "pending") return charge.status === "paid" ? "review" as const : topup.status;
    if (!confirmed) {
      if (charge.status === "paid" || charge.amount_refunded !== "0.00") return "review" as const;
      const next: Status = ["expired", "cancelled", "refused"].includes(charge.status) ? charge.status as Status : "pending";
      await tx.execute(sql`UPDATE chassicore_wallet_topups SET status=${next} WHERE id=${topup.id} AND status='pending'`);
      return next;
    }
    await ensureAccount(tx, Number(topup.account_id));
    const wallet = first<{ balance_cents: number|string }>(await tx.execute(sql`SELECT balance_cents FROM chassicore_wallet_accounts WHERE account_id=${topup.account_id} FOR UPDATE`));
    if (!wallet) throw new Error("wallet_account_not_found");
    const balance = Number(wallet.balance_cents) + amountCents;
    const ledgerKey = `topup:${topup.id}`;
    const ledgerInsert = await tx.execute(sql`INSERT INTO chassicore_wallet_ledger(account_id,entry_type,amount_cents,reference_type,reference_id,idempotency_key,balance_after_cents)
      VALUES(${topup.account_id},'topup',${amountCents},'wallet_topup',${String(topup.id)},${ledgerKey},${balance})
      ON DUPLICATE KEY UPDATE id=id`);
    if (affected(ledgerInsert) > 0) {
      await tx.execute(sql`UPDATE chassicore_wallet_accounts SET balance_cents=${balance},revision=revision+1 WHERE account_id=${topup.account_id}`);
    }
    const paidAt = charge.payment ? new Date(charge.payment.paid_at) : null;
    await tx.execute(sql`UPDATE chassicore_wallet_topups SET status='approved',paid_at=${paidAt},provider_charge_id=${charge.id} WHERE id=${topup.id}`);
    return "approved" as const;
  }, { isolationLevel: "read committed" });
}

export async function syncChassiCoreWalletTopup(db: Db, externalId: string, client: ChassiCoreValidraClient) {
  await ensureChassiCoreWallet(db);
  const topup = first<{ id: number|string; external_id: string; provider_charge_id: string|null; amount_cents: number|string }>(
    await db.execute(sql`SELECT id,external_id,provider_charge_id,amount_cents FROM chassicore_wallet_topups WHERE external_id=${externalId}`),
  );
  if (!topup) throw new Error("wallet_topup_not_found");
  const attempt = { externalId: topup.external_id, amountCents: Number(topup.amount_cents) };
  const charge = topup.provider_charge_id ? await client.getCharge({ ...attempt, chargeId: topup.provider_charge_id }) : await client.getChargeByExternalId(attempt);
  await bindWalletCharge(db, Number(topup.id), charge.id);
  return { status: await creditTopup(db, Number(topup.id), charge), charge };
}

export function registerChassiCoreWallet(routes: Router, deps: WalletDeps) {
  const { storage, accountForSession, handle, paymentRuntime } = deps;
  async function dbReady() { const db = await storage(); await ensureChassiCoreWallet(db); return db; }
  routes.get("/wallet", handle(async (req, res) => {
    const db = await dbReady(); const account = await accountForSession(db, req);
    if (!account) return reject(res, 401, "Entre novamente na sua conta.");
    await db.execute(sql`INSERT IGNORE INTO chassicore_wallet_accounts(account_id) VALUES(${account.id})`);
    const wallet = first<{ balance_cents: number|string }>(await db.execute(sql`SELECT balance_cents FROM chassicore_wallet_accounts WHERE account_id=${account.id}`));
    const ledger = rows<Record<string, unknown>>(await db.execute(sql`SELECT id,entry_type AS entryType,amount_cents AS amountCents,reference_type AS referenceType,reference_id AS referenceId,balance_after_cents AS balanceAfterCents,created_at AS createdAt FROM chassicore_wallet_ledger WHERE account_id=${account.id} ORDER BY id DESC LIMIT 100`));
    res.json({ balanceCents: Number(wallet?.balance_cents || 0), ledger: ledger.map(item => ({ ...item, id: Number(item.id), amountCents: Number(item.amountCents), balanceAfterCents: Number(item.balanceAfterCents) })), chargesEnabled: Boolean(paymentRuntime.chargesEnabled?.()) });
  }));
  routes.post("/wallet/topups", handle(async (req, res) => {
    const parsed = z.object({ amountCents: cents, idempotencyKey: uuid }).strict().safeParse(req.body);
    if (!parsed.success) { reject(res, 400, "A recarga mínima é de R$ 20,00."); return; }
    const db = await dbReady(); const account = await accountForSession(db, req);
    if (!account) { reject(res, 401, "Entre novamente na sua conta."); return; }
    const { amountCents, idempotencyKey } = parsed.data;
    const previous = first<{ id: number|string; external_id: string; amount_cents: number|string; status: Status; provider_charge_id: string|null }>(await db.execute(sql`SELECT id,external_id,amount_cents,status,provider_charge_id FROM chassicore_wallet_topups WHERE idempotency_key=${idempotencyKey} AND account_id=${account.id}`));
    let topup = previous;
    if (topup && Number(topup.amount_cents) !== amountCents) { reject(res, 409, "Chave de recarga já utilizada com outro valor."); return; }
    if (!topup) {
      const externalId = "cc_" + randomUUID().replace(/-/g, "");
      try {
        const result = await db.execute(sql`INSERT INTO chassicore_wallet_topups(account_id,idempotency_key,external_id,amount_cents) VALUES(${account.id},${idempotencyKey},${externalId},${amountCents})`);
        topup = { id: Number((result[0] as { insertId?: number }).insertId), external_id: externalId, amount_cents: amountCents, status: "pending", provider_charge_id: null };
      } catch (error) {
        if (!duplicate(error)) throw error;
        topup = first<typeof topup>(await db.execute(sql`SELECT id,external_id,amount_cents,status,provider_charge_id
          FROM chassicore_wallet_topups WHERE idempotency_key=${idempotencyKey} AND account_id=${account.id}`));
        if (!topup) { reject(res, 409, "Chave de recarga já utilizada."); return; }
      }
    }
    if (!topup) throw new Error("wallet_topup_not_confirmed");
    if (topup.status !== "pending") { res.json({ topupId: Number(topup.id), status: topup.status, payment: null }); return; }
    const candidate = paymentRuntime.chargesEnabled?.() ? paymentRuntime.createClient?.() : undefined;
    if (!candidate) { reject(res, 503, "Recargas temporariamente indisponíveis; nenhum pagamento foi confirmado."); return; }
    const readiness = await candidate.checkReadiness();
    const client: ChassiCoreValidraClient | null = readiness.ready ? candidate : null;
    if (!client) { reject(res, 503, "Recargas temporariamente indisponíveis; nenhum pagamento foi confirmado."); return; }
    const charge = topup.provider_charge_id ? await client.getCharge({ externalId: topup.external_id, amountCents, chargeId: topup.provider_charge_id }) : await client.createCharge({ externalId: topup.external_id, amountCents });
    await bindWalletCharge(db, Number(topup.id), charge.id);
    const status = await creditTopup(db, Number(topup.id), charge);
    res.status(previous ? 200 : 201).json({ topupId: Number(topup.id), status, payment: status === "pending" ? { amount: charge.amount, expiresAt: charge.expires_at, pixCopyPaste: charge.pix_copy_paste, qrCodePngBase64: charge.qr_code_png_base64 } : null });
  }));
  const purchaseHistory = (legacy: boolean) => handle(async (req, res) => {
    const db = await dbReady(); const account = await accountForSession(db, req);
    if (!account) return reject(res, 401, "Entre novamente na sua conta.");
    const items = rows<Record<string, unknown>>(await db.execute(sql`SELECT c.id,c.product_id AS productId,c.amount_cents AS amountCents,c.result_json AS resultJson,c.created_at AS createdAt,p.brand_name AS brandName,p.model_name AS modelName,p.commercial_version AS version FROM chassicore_consultations c JOIN chassicore_commercial_products p ON p.id=c.product_id WHERE c.account_id=${account.id} ORDER BY c.id DESC LIMIT 100`));
    const purchases = items.map(item => ({ ...item, id: Number(item.id), productId: Number(item.productId), amountCents: Number(item.amountCents), result: JSON.parse(String(item.resultJson)) }));
    res.json(legacy ? { consultations: purchases } : { purchases });
  });
  routes.get("/purchases", purchaseHistory(false));
  routes.get("/consultations", purchaseHistory(true));

  const createPurchase = (legacy: boolean) => handle(async (req, res) => {
    const parsed = z.object({ productId: id, idempotencyKey: uuid, vehicleAuthorizationId: id.optional(), vinUnitId: id.optional() }).strict().safeParse(req.body);
    if (!parsed.success) { reject(res, 400, "Dados da compra inválidos."); return; }
    const db = await dbReady(); const account = await accountForSession(db, req);
    if (!account) { reject(res, 401, "Entre novamente na sua conta."); return; }
    const { productId, idempotencyKey, vinUnitId } = parsed.data; const vehicleAuthorizationId = parsed.data.vehicleAuthorizationId ?? null;
    const mapPurchase = (item: Record<string, unknown>) => ({
      ...item,
      id: Number(item.id),
      productId: Number(item.productId),
      amountCents: Number(item.amountCents),
      result: JSON.parse(String(item.resultJson)),
    });
    const matchesPurchase = (item: Record<string, unknown>) =>
      Number(item.productId) === productId &&
      (item.vehicleAuthorizationId === null ? null : Number(item.vehicleAuthorizationId)) === vehicleAuthorizationId;
    try {
      const result = await db.transaction(async tx => {
        const existing = first<Record<string, unknown>>(await tx.execute(sql`SELECT id,product_id AS productId,vehicle_authorization_id AS vehicleAuthorizationId,amount_cents AS amountCents,result_json AS resultJson FROM chassicore_consultations WHERE idempotency_key=${idempotencyKey} AND account_id=${account.id} FOR UPDATE`));
        if (existing) return matchesPurchase(existing)
          ? { kind: "existing" as const, purchase: mapPurchase(existing) }
          : { kind: "idempotency_conflict" as const };
        const product = first<{ id: number|string; brand_name: string; model_name: string; commercial_version: string; description: string; price_cents: number|string; protected_supply: number|string; stock_quantity: number|string; reserved_quantity: number|string; vin_inventory: number|string }>(await tx.execute(sql`SELECT p.id,p.brand_name,p.model_name,p.commercial_version,p.description,p.price_cents,p.protected_supply,p.stock_quantity,p.reserved_quantity,EXISTS(SELECT 1 FROM chassicore_commercial_vin_products v WHERE v.product_id=p.id) AS vin_inventory FROM chassicore_commercial_products p WHERE p.id=${productId} AND p.status='active' FOR UPDATE`));
        if (!product) return { kind: "unavailable" as const };
        const concurrentProduct = first<Record<string, unknown>>(await tx.execute(sql`SELECT id,product_id AS productId,vehicle_authorization_id AS vehicleAuthorizationId,amount_cents AS amountCents,result_json AS resultJson FROM chassicore_consultations WHERE idempotency_key=${idempotencyKey} AND account_id=${account.id} FOR UPDATE`));
        if (concurrentProduct) return matchesPurchase(concurrentProduct)
          ? { kind: "existing" as const, purchase: mapPurchase(concurrentProduct) }
          : { kind: "idempotency_conflict" as const };
        let authorizedVehicleId: number | null = null;
        if (Number(product.protected_supply)) {
          if (vehicleAuthorizationId === null) return { kind: "origin_required" as const };
          const auth = first<{ id: number|string; status: string; evidence_reference: string }>(await tx.execute(sql`SELECT id,status,evidence_reference FROM chassicore_vehicle_access_authorizations WHERE id=${vehicleAuthorizationId} AND account_id=${account.id} AND product_id=${productId} FOR UPDATE`));
          const prof = first<{ status: string }>(await tx.execute(sql`SELECT status FROM chassicore_professional_authorizations WHERE account_id=${account.id} FOR UPDATE`));
          if (!auth || auth.status !== "approved" || !auth.evidence_reference || prof?.status !== "approved") return { kind: "authorization_required" as const };
          authorizedVehicleId = vehicleAuthorizationId;
        }
        if (!Number(product.vin_inventory)) return { kind: "vin_inventory_required" as const };
        const unitQuery = vinUnitId === undefined
          ? sql`SELECT id,vin FROM chassicore_commercial_vin_units WHERE product_id=${productId} AND status='available' ORDER BY id LIMIT 1 FOR UPDATE`
          : sql`SELECT id,vin FROM chassicore_commercial_vin_units WHERE product_id=${productId} AND id=${vinUnitId} AND status='available' ORDER BY id LIMIT 1 FOR UPDATE`;
        const unit = first<{ id: number|string; vin: string }>(await tx.execute(unitQuery));
        if (!unit) return { kind: "unavailable" as const };
        const amount = Number(product.price_cents);
        await ensureAccount(tx, account.id);
        const wallet = first<{ balance_cents: number|string }>(await tx.execute(sql`SELECT balance_cents FROM chassicore_wallet_accounts WHERE account_id=${account.id} FOR UPDATE`));
        if (!wallet) throw new Error("wallet_account_not_found");
        const concurrent = first<Record<string, unknown>>(await tx.execute(sql`SELECT id,product_id AS productId,vehicle_authorization_id AS vehicleAuthorizationId,amount_cents AS amountCents,result_json AS resultJson FROM chassicore_consultations WHERE idempotency_key=${idempotencyKey} AND account_id=${account.id} FOR UPDATE`));
        if (concurrent) return matchesPurchase(concurrent)
          ? { kind: "existing" as const, purchase: mapPurchase(concurrent) }
          : { kind: "idempotency_conflict" as const };
        const balance = Number(wallet.balance_cents);
        if (balance < amount) return { kind: "insufficient" as const };
        const nextBalance = balance - amount;
        const resultData = { type: "chassi_code_purchase", brand: product.brand_name, model: product.model_name, version: product.commercial_version, description: product.description, vin: unit.vin };
        const inserted = await tx.execute(sql`INSERT INTO chassicore_consultations(account_id,product_id,vehicle_authorization_id,idempotency_key,amount_cents,result_json) VALUES(${account.id},${productId},${authorizedVehicleId},${idempotencyKey},${amount},${JSON.stringify(resultData)})`);
        const dbId = Number((inserted[0] as { insertId?: number }).insertId); if (!dbId) throw new Error("purchase_insert_failed");
        await tx.execute(sql`INSERT INTO chassicore_wallet_ledger(account_id,entry_type,amount_cents,reference_type,reference_id,idempotency_key,balance_after_cents) VALUES(${account.id},'debit',${-amount},'purchase',${String(dbId)},${`purchase:${idempotencyKey}`},${nextBalance})`);
        await tx.execute(sql`UPDATE chassicore_wallet_accounts SET balance_cents=${nextBalance},revision=revision+1 WHERE account_id=${account.id}`);
        await tx.execute(sql`UPDATE chassicore_commercial_vin_units SET status='sold' WHERE id=${unit.id} AND status='available'`);
        await tx.execute(sql`INSERT INTO chassicore_commercial_vin_events(unit_id,action,actor_role) VALUES(${unit.id},'sold','system')`);
        const nextStock = Number(product.stock_quantity) - 1;
        await tx.execute(sql`UPDATE chassicore_commercial_products SET stock_quantity=${nextStock},stock_revision=stock_revision+1 WHERE id=${productId}`);
        await tx.execute(sql`INSERT INTO chassicore_stock_movements(product_id,quantity_delta,stock_quantity_after,reserved_quantity_after,reason,order_id) VALUES(${productId},-1,${nextStock},${Number(product.reserved_quantity)},'sale',NULL)`);
        return { kind: "created" as const, purchase: { id: dbId, productId, amountCents: amount, result: resultData } };
      }, { isolationLevel: "read committed" });
      if (result.kind === "existing") {
        res.json(legacy ? { consultation: result.purchase, charged: false } : { purchase: result.purchase, charged: false });
        return;
      }
      if (result.kind === "idempotency_conflict") { reject(res, 409, "Chave de idempotência já utilizada em outra compra."); return; }
      if (result.kind === "unavailable") { reject(res, 409, "Código indisponível ou sem estoque."); return; }
      if (result.kind === "vin_inventory_required") { reject(res, 409, "Este produto ainda não possui códigos individuais cadastrados no estoque por chassi."); return; }
      if (result.kind === "origin_required") { reject(res, 409, "A liberação do chassi exige veículo de origem comprovada."); return; }
      if (result.kind === "authorization_required") { reject(res, 409, "A autorização profissional e a comprovação de acesso ao veículo são obrigatórias."); return; }
      if (result.kind === "insufficient") { reject(res, 402, "Saldo insuficiente. Recarregue a carteira com no mínimo R$ 20,00."); return; }
      res.status(201).json(legacy ? { consultation: result.purchase, charged: true } : { purchase: result.purchase, charged: true });
    } catch (error) {
      if (duplicate(error)) {
        const existing = first<Record<string, unknown>>(await db.execute(sql`SELECT id,product_id AS productId,vehicle_authorization_id AS vehicleAuthorizationId,amount_cents AS amountCents,result_json AS resultJson FROM chassicore_consultations WHERE idempotency_key=${idempotencyKey} AND account_id=${account.id}`));
        if (existing) {
          if (!matchesPurchase(existing)) { reject(res, 409, "Chave de idempotência já utilizada em outra compra."); return; }
          const purchase = mapPurchase(existing);
          res.json(legacy ? { consultation: purchase, charged: false } : { purchase, charged: false });
          return;
        }
        reject(res, 409, "Compra já processada ou chave de idempotência duplicada.");
        return;
      }
      throw error;
    }
  });
  routes.post("/purchases", createPurchase(false));
  routes.post("/consultations", createPurchase(true));
}
