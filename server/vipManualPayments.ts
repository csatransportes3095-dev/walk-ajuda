import { createHash } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { sql } from "drizzle-orm";
import { z } from "zod";
import sharp from "sharp";
import { adminProcedure, publicProcedure, router } from "./_core/trpc";
import { requireCustomerSession } from "./customerSession";
import { getDb, getAllSettings, getActivePixAccount } from "./db";
import { ensureVipMembershipInfrastructure } from "./routers/vipMemberships";
import { parseBrazilMoney, formatBrazilMoney } from "../shared/vipPricing";
import { VIP_RECEIPT_MAX_BYTES, VIP_RECEIPT_MAX_BASE64, VIP_RECEIPT_CHUNK_BYTES, manualVipExpiry, vipRenewalWindow, vipSubscriptionSnapshot } from "../shared/vipManualPayment";

const sha256 = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");
const fail = (code: "BAD_REQUEST" | "CONFLICT" | "FORBIDDEN" | "NOT_FOUND" | "SERVICE_UNAVAILABLE", message: string) => new TRPCError({ code, message });
function rows<T>(result: unknown): T[] {
  return Array.isArray(result) && Array.isArray(result[0]) ? result[0] as T[] : [];
}
type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;
let ready: Promise<void> | null = null;
async function storage(): Promise<Db> {
  const db = await getDb();
  if (!db) throw fail("SERVICE_UNAVAILABLE", "Banco indisponível.");
  if (!ready) ready = (async () => {
    await ensureVipMembershipInfrastructure();
    await db.execute(sql`CREATE TABLE IF NOT EXISTS vipManualReceipts (
      id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
      customerId INT NOT NULL, phone VARCHAR(32) NOT NULL,
      amountCents INT UNSIGNED NOT NULL, days INT UNSIGNED NOT NULL,
      pixAccountId INT NOT NULL, pixFingerprint CHAR(64) CHARACTER SET ascii NOT NULL,
      status ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending',
      pendingCustomerId INT NULL, proofHash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
      mime VARCHAR(40) NOT NULL, byteLength INT UNSIGNED NOT NULL,
      reviewNote VARCHAR(255) NULL, expiresAtMs BIGINT NULL,
      createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, reviewedAt TIMESTAMP NULL,
      UNIQUE KEY uq_vip_receipt_hash (proofHash),
      UNIQUE KEY uq_vip_pending_customer (pendingCustomerId),
      KEY idx_vip_receipt_customer (customerId,id),
      KEY idx_vip_receipt_status (status,id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS vipManualReceiptChunks (
      receiptId INT NOT NULL, chunkIndex INT UNSIGNED NOT NULL, payload MEDIUMBLOB NOT NULL,
      PRIMARY KEY(receiptId,chunkIndex),
      CONSTRAINT fk_vip_manual_receipt_chunks FOREIGN KEY(receiptId) REFERENCES vipManualReceipts(id) ON DELETE CASCADE
    ) ENGINE=InnoDB`);
  })().catch(error => { ready = null; throw error; });
  await ready;
  return db;
}
type ReceiptRow = {
  id: number; customerId: number; phone: string; amountCents: number; days: number;
  status: "pending" | "approved" | "rejected"; mime: string; byteLength: number;
  proofHash: string; reviewNote: string | null; expiresAtMs: number | null;
  createdAt: Date | string; reviewedAt: Date | string | null; name?: string | null; customerNumber?: number | null;
};
const summarize = (row: ReceiptRow) => ({
  id: Number(row.id), amountCents: Number(row.amountCents), days: Number(row.days),
  status: row.status, reviewNote: row.reviewNote, expiresAtMs: row.expiresAtMs == null ? null : Number(row.expiresAtMs),
  createdAt: new Date(row.createdAt).getTime(), reviewedAt: row.reviewedAt ? new Date(row.reviewedAt).getTime() : null,
});

export async function readManualVipPlan() {
  const [settings, account] = await Promise.all([getAllSettings(), getActivePixAccount()]);
  // Intentionally independent of the product checkout provider. VIP is always manual.
  const enabled = settings.vip_membership_enabled !== "0";
  const price = parseBrazilMoney(settings.vip_membership_price);
  const amountCents = Number.isFinite(price) && price > 0 && price <= 20_000_000 ? Math.round(price * 100) : 0;
  const configuredDays = Number(settings.vip_membership_days || 30);
  const days = Number.isFinite(configuredDays) ? Math.min(3650, Math.max(1, Math.floor(configuredDays))) : 30;
  const pix = account?.pixKey.trim() ? { id: account.id, pixKey: account.pixKey.trim(), pixName: account.pixName, pixBank: account.pixBank } : null;
  const available = enabled && amountCents > 0 && pix !== null;
  const quote = available && pix ? sha256(JSON.stringify([amountCents, days, pix.id, pix.pixKey, pix.pixName, pix.pixBank])) : null;
  return { enabled, available, amountCents, days, priceLabel: amountCents ? formatBrazilMoney(amountCents / 100) : null, pix: enabled ? pix : null, quote };
}

export async function decodeManualVipProof(encoded: string) {
  if (!encoded || encoded.length > VIP_RECEIPT_MAX_BASE64 || encoded.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded))
    throw fail("BAD_REQUEST", "Comprovante inválido. Use JPG, PNG, WEBP ou PDF de até 5 MB.");
  const buffer = Buffer.from(encoded, "base64");
  if (!buffer.length || buffer.length > VIP_RECEIPT_MAX_BYTES || buffer.toString("base64") !== encoded)
    throw fail("BAD_REQUEST", "Comprovante inválido ou acima de 5 MB.");
  let mime: string;
  if (buffer.subarray(0, 5).toString("ascii") === "%PDF-") {
    if (!/%%EOF\s*$/.test(buffer.subarray(Math.max(0, buffer.length - 2048)).toString("latin1")))
      throw fail("BAD_REQUEST", "PDF incompleto ou inválido.");
    mime = "application/pdf";
  } else {
    try {
      const img = sharp(buffer, { failOn: "error", limitInputPixels: 24_000_000 });
      const meta = await img.metadata();
      if (!meta.width || !meta.height || (meta.pages || 1) !== 1 || meta.width * meta.height > 24_000_000 ||
          !["jpeg", "png", "webp"].includes(meta.format || "")) throw new Error("invalid image");
      // Decode actual pixels to reject truncated images; keep original bytes.
      await img.resize({ width: 128, height: 128, fit: "inside", withoutEnlargement: true }).toBuffer();
      mime = "image/" + meta.format;
    } catch {
      throw fail("BAD_REQUEST", "Imagem inválida. Use JPG, PNG ou WEBP.");
    }
  }
  return { buffer, mime, hash: sha256(buffer) };
}

const sessionInput = z.object({ cpToken: z.string().min(32).max(255) });
const receiptInput = sessionInput.extend({ quote: z.string().regex(/^[a-f0-9]{64}$/), proof: z.string().min(4).max(VIP_RECEIPT_MAX_BASE64) });

export const vipManualPaymentsRouter = router({
  plan: publicProcedure.query(readManualVipPlan),
  // POST, not GET: do not put the customer token in an access-log URL.
  mine: publicProcedure.input(sessionInput).mutation(async ({ input }) => {
    const session = await requireCustomerSession(input.cpToken);
    const db = await storage();
    const result = rows<ReceiptRow>(await db.execute(sql`SELECT r.id,r.amountCents,r.days,r.status,r.reviewNote,r.expiresAtMs,r.createdAt,r.reviewedAt
      FROM vipManualReceipts r INNER JOIN customers c ON c.id=r.customerId
      WHERE c.phone=${session.phone} AND c.blocked=0 AND c.deletedAt IS NULL ORDER BY r.id DESC LIMIT 1`));
    return result[0] ? summarize(result[0]) : null;
  }),
  // Keep mine for older clients. This authenticated snapshot includes current
  // membership and the receipt history without deriving access from a receipt.
  state: publicProcedure.input(sessionInput).mutation(async ({ input }) => {
    const session = await requireCustomerSession(input.cpToken);
    const db = await storage();
    try {
      return await db.transaction(async tx => {
        const customer = rows<{ id: number }>(await tx.execute(sql`SELECT id FROM customers WHERE phone=${session.phone} AND blocked=0 AND deletedAt IS NULL LIMIT 1`))[0];
        if (!customer) throw fail("FORBIDDEN", "Cliente não autorizado.");
        const current = rows<{ status: string; expiresAtMs: number }>(await tx.execute(sql`SELECT status,expiresAtMs FROM vipMemberships WHERE customerId=${customer.id} LIMIT 1`))[0];
        const receipt = rows<ReceiptRow>(await tx.execute(sql`SELECT id,amountCents,days,status,reviewNote,expiresAtMs,createdAt,reviewedAt FROM vipManualReceipts WHERE customerId=${customer.id} ORDER BY id DESC LIMIT 1`))[0];
        const membership = current ? { status: current.status, expiresAtMs: Number(current.expiresAtMs) } : null;
        const now = Date.now();
        return { receipt: receipt ? summarize(receipt) : null, membership: vipSubscriptionSnapshot(membership, now), renewal: vipRenewalWindow(membership, now) };
      }, { isolationLevel: "repeatable read" });
    } catch (error) {
      if (error instanceof TRPCError) throw error;
      const e = error as { code?: string; cause?: { code?: string } };
      console.warn("[VIP] Consulta de situação indisponível:", e.cause?.code || e.code || "UNKNOWN");
      throw fail("SERVICE_UNAVAILABLE", "Não foi possível consultar sua assinatura. Tente novamente.");
    }
  }),
  submit: publicProcedure.input(receiptInput).mutation(async ({ input }) => {
    const session = await requireCustomerSession(input.cpToken);
    const proof = await decodeManualVipProof(input.proof);
    const plan = await readManualVipPlan();
    const db = await storage();
    try {
      return await db.transaction(async tx => {
        const customer = rows<{ id: number; phone: string }>(await tx.execute(sql`SELECT id,phone FROM customers
          WHERE phone=${session.phone} AND blocked=0 AND deletedAt IS NULL LIMIT 1 FOR UPDATE`))[0];
        if (!customer) throw fail("FORBIDDEN", "Cliente não autorizado.");
        const same = rows<ReceiptRow>(await tx.execute(sql`SELECT id,customerId,amountCents,days,status,reviewNote,expiresAtMs,createdAt,reviewedAt FROM vipManualReceipts WHERE proofHash=${proof.hash} LIMIT 1`))[0];
        if (same) {
          if (Number(same.customerId) === Number(customer.id) && same.status !== "rejected") return summarize(same);
          throw fail("CONFLICT", "Comprovante já utilizado. Envie outro ou fale com o ADM.");
        }
        const pending = rows<ReceiptRow>(await tx.execute(sql`SELECT id FROM vipManualReceipts WHERE pendingCustomerId=${customer.id} LIMIT 1`))[0];
        if (pending) throw fail("CONFLICT", "Já existe um comprovante em análise. Aguarde o ADM.");
        const current = rows<{ status: string; expiresAtMs: number }>(await tx.execute(sql`SELECT status,expiresAtMs FROM vipMemberships WHERE customerId=${customer.id} FOR UPDATE`))[0];
        const renewal = vipRenewalWindow(current ? { status: current.status, expiresAtMs: Number(current.expiresAtMs) } : null, Date.now());
        if (!renewal.allowed) {
          if (renewal.reason === "unlimited") throw fail("CONFLICT", "Seu VIP não tem vencimento.");
          if (renewal.reason === "early") throw fail("CONFLICT", "A renovação VIP só é liberada nos 3 dias anteriores ao vencimento. Não pague antecipadamente.");
          throw fail("CONFLICT", "Não foi possível confirmar a validade do VIP. Fale com o ADM.");
        }
        if (!plan.available || !plan.pix || !plan.quote || plan.quote !== input.quote)
          throw fail("CONFLICT", "O valor, prazo ou PIX mudou. Se já pagou, fale com o ADM antes de pagar novamente.");
        await tx.execute(sql`INSERT INTO vipManualReceipts (customerId,phone,amountCents,days,pixAccountId,pixFingerprint,status,pendingCustomerId,proofHash,mime,byteLength)
          VALUES (${customer.id},${customer.phone},${plan.amountCents},${plan.days},${plan.pix.id},${plan.quote},'pending',${customer.id},${proof.hash},${proof.mime},${proof.buffer.length})`);
        const saved = rows<ReceiptRow>(await tx.execute(sql`SELECT id,amountCents,days,status,reviewNote,expiresAtMs,createdAt,reviewedAt FROM vipManualReceipts WHERE proofHash=${proof.hash}`))[0];
        if (!saved) throw new Error("receipt insert failed");
        for (let offset = 0, index = 0; offset < proof.buffer.length; offset += VIP_RECEIPT_CHUNK_BYTES, index++) {
          await tx.execute(sql`INSERT INTO vipManualReceiptChunks (receiptId,chunkIndex,payload) VALUES
            (${saved.id},${index},${proof.buffer.subarray(offset, offset + VIP_RECEIPT_CHUNK_BYTES)})`);
        }
        // Submission writes the private receipt only. It NEVER grants VIP.
        return summarize(saved);
      }, { isolationLevel: "read committed" });
    } catch (error) {
      if (error instanceof TRPCError) throw error;
      const e = error as { code?: string; cause?: { code?: string } };
      if (e.code === "ER_DUP_ENTRY" || e.cause?.code === "ER_DUP_ENTRY")
        throw fail("CONFLICT", "Comprovante já enviado. Atualize a situação.");
      throw fail("SERVICE_UNAVAILABLE", "Não foi possível salvar o comprovante. Tente novamente.");
    }
  }),
  adminList: adminProcedure.query(async () => {
    const db = await storage();
    const data = rows<ReceiptRow>(await db.execute(sql`SELECT r.id,r.customerId,r.phone,r.amountCents,r.days,r.status,r.reviewNote,r.expiresAtMs,r.createdAt,r.reviewedAt,r.mime,r.byteLength,c.name,c.customerNumber
      FROM vipManualReceipts r LEFT JOIN customers c ON c.id=r.customerId
      ORDER BY (r.status='pending') DESC,r.id DESC LIMIT 200`));
    return data.map(row => ({ ...summarize(row), customerId: Number(row.customerId), name: row.name || "Cadastro indisponível", customerNumber: row.customerNumber, phone: row.phone, mime: row.mime, byteLength: Number(row.byteLength) }));
  }),
  adminProof: adminProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ input }) => {
    const db = await storage();
    const row = rows<ReceiptRow>(await db.execute(sql`SELECT id,mime,byteLength,proofHash FROM vipManualReceipts WHERE id=${input.id}`))[0];
    if (!row) throw fail("NOT_FOUND", "Comprovante não encontrado.");
    const length = Number(row.byteLength);
    if (!Number.isSafeInteger(length) || length < 1 || length > VIP_RECEIPT_MAX_BYTES || !["image/jpeg","image/png","image/webp","application/pdf"].includes(row.mime))
      throw fail("SERVICE_UNAVAILABLE", "Comprovante indisponível.");
    const parts = rows<{ chunkIndex: number; payload: Buffer }>(await db.execute(sql`SELECT chunkIndex,payload FROM vipManualReceiptChunks WHERE receiptId=${row.id} ORDER BY chunkIndex`));
    if (parts.length !== Math.ceil(length / VIP_RECEIPT_CHUNK_BYTES) || parts.some((p,i) => Number(p.chunkIndex) !== i || !Buffer.isBuffer(p.payload) || p.payload.length !== Math.min(VIP_RECEIPT_CHUNK_BYTES, length-i*VIP_RECEIPT_CHUNK_BYTES)))
      throw fail("SERVICE_UNAVAILABLE", "Comprovante incompleto.");
    const proof = Buffer.concat(parts.map(p=>p.payload));
    if (proof.length !== length || sha256(proof) !== row.proofHash) throw fail("SERVICE_UNAVAILABLE", "Comprovante corrompido.");
    return { mime: row.mime, base64: proof.toString("base64") };
  }),
  review: adminProcedure.input(z.object({ id: z.number().int().positive(), decision: z.enum(["approve","reject"]), confirmed: z.boolean(), note: z.string().trim().max(255).optional() })).mutation(async ({ input }) => {
    if (input.decision === "approve" && !input.confirmed) throw fail("BAD_REQUEST", "Confirme que verificou o pagamento.");
    if (input.decision === "reject" && !input.note) throw fail("BAD_REQUEST", "Informe o motivo da recusa.");
    const db = await storage();
    const target = rows<{ customerId: number }>(await db.execute(sql`SELECT customerId FROM vipManualReceipts WHERE id=${input.id}`))[0];
    if (!target) throw fail("NOT_FOUND", "Comprovante não encontrado.");
    return db.transaction(async tx => {
      // Always lock customer first, then receipt and membership.
      const customer = rows<{ id: number; phone: string; blocked: number; deletedAt: Date | null }>(await tx.execute(sql`SELECT id,phone,blocked,deletedAt FROM customers WHERE id=${target.customerId} FOR UPDATE`))[0];
      const row = rows<ReceiptRow>(await tx.execute(sql`SELECT * FROM vipManualReceipts WHERE id=${input.id} FOR UPDATE`))[0];
      if (!row || row.status !== "pending") throw fail("CONFLICT", "Este comprovante já foi analisado.");
      if (input.decision === "reject") {
        await tx.execute(sql`UPDATE vipManualReceipts SET status='rejected',pendingCustomerId=NULL,reviewNote=${input.note},reviewedAt=CURRENT_TIMESTAMP WHERE id=${row.id}`);
        return { success: true, status: "rejected" as const };
      }
      if (!customer || customer.deletedAt || Number(customer.blocked) !== 0 || customer.phone !== row.phone)
        throw fail("CONFLICT", "Cadastro alterado ou bloqueado. Verifique antes de aprovar.");
      const existing = rows<{ id: number; status: string; startsAtMs: number; expiresAtMs: number }>(await tx.execute(sql`SELECT id,status,startsAtMs,expiresAtMs FROM vipMemberships WHERE customerId=${row.customerId} FOR UPDATE`))[0];
      let validity: ReturnType<typeof manualVipExpiry>;
      try { validity = manualVipExpiry(existing ? { status: existing.status, startsAtMs: Number(existing.startsAtMs), expiresAtMs: Number(existing.expiresAtMs) } : null, Number(row.days), Date.now()); }
      catch (error) { throw fail("CONFLICT", (error as Error).message); }
      const amount = (Number(row.amountCents)/100).toFixed(2);
      const note = ("Comprovante VIP #" + row.id + (input.note ? " — " + input.note : "")).slice(0,255);
      if (existing) {
        await tx.execute(sql`UPDATE vipMemberships SET phone=${row.phone},status='active',startsAtMs=${validity.startsAtMs},expiresAtMs=${validity.expiresAtMs},lastPaymentAmount=${amount},notes=${note} WHERE customerId=${row.customerId}`);
      } else {
        await tx.execute(sql`INSERT INTO vipMemberships(customerId,phone,status,startsAtMs,expiresAtMs,lastPaymentAmount,notes) VALUES
          (${row.customerId},${row.phone},'active',${validity.startsAtMs},${validity.expiresAtMs},${amount},${note})`);
      }
      const membership = rows<{ id: number }>(await tx.execute(sql`SELECT id FROM vipMemberships WHERE customerId=${row.customerId}`))[0];
      if (!membership) throw new Error("VIP membership not saved");
      await tx.execute(sql`INSERT INTO vipMembershipHistory(membershipId,customerId,phone,action,days,previousExpiresAtMs,newExpiresAtMs,amount,notes)
        VALUES(${membership.id},${row.customerId},${row.phone},${validity.action},${row.days},${existing ? Number(existing.expiresAtMs) : null},${validity.expiresAtMs},${amount},${note})`);
      await tx.execute(sql`UPDATE vipManualReceipts SET status='approved',pendingCustomerId=NULL,reviewNote=${input.note || null},expiresAtMs=${validity.expiresAtMs},reviewedAt=CURRENT_TIMESTAMP WHERE id=${row.id}`);
      return { success: true, status: "approved" as const, expiresAtMs: validity.expiresAtMs };
    }, { isolationLevel: "read committed" });
  }),
});
