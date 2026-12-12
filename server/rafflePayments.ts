import { randomUUID } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { sql } from "drizzle-orm";
import { buildR2PublicUrl } from "./r2Storage";
import { requireCustomerSession } from "./customerSession";
import { getDb } from "./db";
import { ensureRaffleAutomationInfrastructure } from "./raffleAutomation";
import { getRaffleEntryReleaseBlockReason } from "./rafflePaymentPolicy";
import { validateManualProofReview, type RaffleProofReviewInput, type RaffleProofReviewRow } from "../shared/raffleProofReviewPolicy";
import { validraApiConfigured, ValidraPayClient, validraChargeIsPaid, validraAmount } from "./validraPay";
import type { ValidraCharge } from "./validraPay";

type RafflePaymentRow = {
  id: number | string;
  raffleId: number | string;
  number: number | string;
  customerPhone: string;
  paymentStatus: "pending" | "paid";
  paymentAmountCents: number | string | null;
  manualPaymentGroupId?: string | null;
  paymentExternalId: string | null;
  paymentChargeId: string | null;
  paymentProofUrl: string | null;
  rafflePaymentMethod: "manual" | "automatic";
  raffleStatus: "open" | "closed" | "drawn";
  raffleAutomaticPaymentAuthorized: number | string | null;
};

function phoneKey(value: string) {
  return value.replace(/\D/g, "").slice(-11);
}

function requireRafflePaymentAmount(row: RafflePaymentRow) {
  const amountCents = Number(row.paymentAmountCents);
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "O valor deste número não está configurado corretamente." });
  }
  return amountCents;
}

async function loadOwnedEntry(entryId: number, cpToken: string, phone?: string) {
  const identity = await requireCustomerSession(cpToken);
  if (phone && phoneKey(phone) !== phoneKey(identity.phone)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "A sessão não autoriza este cliente." });
  }

  const db = await getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Banco indisponível." });
  const [rows] = await db.execute(sql`
    SELECT e.id, e.raffleId, e.number, e.customerPhone, e.paymentStatus,
      e.paymentAmountCents, e.manualPaymentGroupId, e.paymentExternalId, e.paymentChargeId,
      e.paymentProofUrl, r.paymentMethod AS rafflePaymentMethod, r.status AS raffleStatus,
      r.automaticPaymentAuthorized AS raffleAutomaticPaymentAuthorized
    FROM raffleEntries e
    JOIN raffles r ON r.id = e.raffleId
    WHERE e.id = ${entryId}
    LIMIT 1
  `);
  const row = (rows as unknown as RafflePaymentRow[])[0];
  if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Número reservado não encontrado." });
  if (phoneKey(row.customerPhone) !== phoneKey(identity.phone)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Esta reserva pertence a outro cliente." });
  }
  return { db, identity, row };
}

type RaffleEntryReleaseResult =
  | { status: "released"; number: number; numbers?: number[] }
  | { status: "raffle_not_found" | "entry_not_found" | "raffle_not_open" | "paid" | "payment_in_progress" | "payment_proof_pending" | "not_owned" | "release_failed" };

async function releaseRaffleEntryTransaction(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  raffleId: number,
  entryId: number,
  ownerPhone?: string,
  requireAutomaticPayment = false,
  expectedManualGroupId?: string,
): Promise<RaffleEntryReleaseResult> {
  return db.transaction(async (tx) => {
    const [raffleRows] = await tx.execute(sql`
      SELECT status, paymentMethod FROM raffles WHERE id = ${raffleId} LIMIT 1 FOR UPDATE
    `);
    const raffle = (raffleRows as unknown as Array<{
      status: "open" | "closed" | "drawn";
      paymentMethod: "manual" | "automatic";
    }>)[0];

    const [entryRows] = await tx.execute(sql`
      SELECT number, customerPhone, paymentStatus, paymentExternalId, paymentChargeId,
        manualPaymentGroupId, paymentProofUrl, paymentProofMimeType
      FROM raffleEntries
      WHERE id = ${entryId} AND raffleId = ${raffleId}
      LIMIT 1 FOR UPDATE
    `);
    const entry = (entryRows as unknown as Array<{
      number: number | string;
      customerPhone: string;
      manualPaymentGroupId?: string | null;
      paymentStatus: "pending" | "paid";
      paymentExternalId: string | null;
      paymentChargeId: string | null;
      paymentProofUrl: string | null;
      paymentProofMimeType: string | null;
    }>)[0];

    if (!entry) return { status: "entry_not_found" };
    if (ownerPhone !== undefined && phoneKey(entry.customerPhone) !== ownerPhone) return { status: "not_owned" };
    if (!raffle) return { status: "raffle_not_found" };
    if (raffle.status !== "open") return { status: "raffle_not_open" };
    if (requireAutomaticPayment && raffle.paymentMethod !== "automatic") {
      throw new TRPCError({ code: "BAD_REQUEST", message: "A liberação pelo cliente só está disponível no PIX automático antes do início da cobrança." });
    }

    if ((entry.manualPaymentGroupId || undefined) !== expectedManualGroupId) return { status: "release_failed" };
    if (entry.manualPaymentGroupId) {
      if (raffle.paymentMethod !== "manual" || requireAutomaticPayment) return { status: "release_failed" };
      const group = await lockManualPaymentGroup(tx, raffleId, entry.manualPaymentGroupId);
      if (group.length < 2 || group.length > 10 || !group.some(item => Number(item.id) === entryId) ||
          group.some(item => phoneKey(item.customerPhone) !== phoneKey(entry.customerPhone))) return { status: "release_failed" };
      if (group.some(item => item.paymentStatus === "paid")) return { status: "paid" };
      if (group.some(item => item.paymentExternalId || item.paymentChargeId)) return { status: "payment_in_progress" };
      if (group.some(item => item.paymentProofUrl || item.paymentProofMimeType)) return { status: "payment_proof_pending" };
      const [deleted] = await tx.execute(sql`
        DELETE FROM raffleEntries WHERE raffleId = ${raffleId} AND manualPaymentGroupId = ${entry.manualPaymentGroupId}
          AND paymentStatus = 'pending' AND paymentExternalId IS NULL AND paymentChargeId IS NULL
          AND paymentProofUrl IS NULL AND paymentProofMimeType IS NULL
      `);
      if (Number((deleted as unknown as { affectedRows?: number }).affectedRows) !== group.length) throw new Error("manual_group_partial_release");
      return { status: "released", number: Number(entry.number), numbers: group.map(item => Number(item.number)) };
    }

    const blockReason = getRaffleEntryReleaseBlockReason(entry);
    if (blockReason) return { status: blockReason };
    if (entry.paymentChargeId) return { status: "payment_in_progress" };
    if (entry.paymentProofUrl || entry.paymentProofMimeType) return { status: "payment_proof_pending" };

    const [deleteResult] = await tx.execute(sql`
      DELETE FROM raffleEntries
      WHERE id = ${entryId} AND raffleId = ${raffleId} AND paymentStatus = 'pending'
        AND paymentExternalId IS NULL AND paymentChargeId IS NULL
        AND paymentProofUrl IS NULL AND paymentProofMimeType IS NULL AND manualPaymentGroupId IS NULL
    `);
    if (Number((deleteResult as unknown as { affectedRows?: number }).affectedRows) !== 1) {
      return { status: "release_failed" };
    }

    return { status: "released", number: Number(entry.number) };
  }, { isolationLevel: "read committed" });
}

export async function releaseRaffleEntrySafely(raffleId: number, entryId: number, manualGroupId?: string): Promise<RaffleEntryReleaseResult> {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Banco indisponível." });
  return releaseRaffleEntryTransaction(db, raffleId, entryId, undefined, false, manualGroupId);
}

export async function releaseCustomerRaffleEntry(input: { entryId: number; cpToken: string }) {
  const identity = await requireCustomerSession(input.cpToken);
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Banco indisponível." });

  const [entryRows] = await db.execute(sql`
    SELECT raffleId FROM raffleEntries WHERE id = ${input.entryId} LIMIT 1
  `);
  const entry = (entryRows as unknown as Array<{ raffleId: number | string }>)[0];
  if (!entry) throw new TRPCError({ code: "NOT_FOUND", message: "Número reservado não encontrado." });

  const result = await releaseRaffleEntryTransaction(
    db,
    Number(entry.raffleId),
    input.entryId,
    phoneKey(identity.phone),
    true,
  );
  if (result.status === "not_owned") {
    throw new TRPCError({ code: "FORBIDDEN", message: "Esta reserva pertence a outro cliente." });
  }
  if (result.status === "raffle_not_found") {
    throw new TRPCError({ code: "NOT_FOUND", message: "Sorteio não encontrado." });
  }
  if (result.status === "entry_not_found") {
    throw new TRPCError({ code: "NOT_FOUND", message: "Número reservado não encontrado." });
  }
  if (result.status === "raffle_not_open") {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Só é possível liberar números enquanto o sorteio estiver aberto." });
  }
  if (result.status === "paid") {
    throw new TRPCError({ code: "CONFLICT", message: "Este número já foi pago e não pode ser liberado." });
  }
  if (result.status === "payment_in_progress") {
    throw new TRPCError({ code: "CONFLICT", message: "O PIX já foi iniciado. Aguarde a conciliação antes de liberar este número." });
  }
  if (result.status === "payment_proof_pending") {
    throw new TRPCError({ code: "CONFLICT", message: "Comprovante enviado. Aguarde a conciliação do pagamento antes de liberar este número." });
  }
  if (result.status === "release_failed") {
    throw new TRPCError({ code: "CONFLICT", message: "A reserva mudou durante a liberação. Atualize os dados e tente novamente." });
  }
  return { success: true, number: result.number };
}

export async function getRaffleAutomaticPaymentReadiness() {
  if (!validraApiConfigured()) return { ready: false, reason: "provider_not_configured" as const };
  try {
    const readiness = await new ValidraPayClient().checkReadiness();
    return readiness.ready
      ? { ready: true, reason: "ready" as const }
      : { ready: false, reason: "provider_not_ready" as const };
  } catch {
    console.warn("[RafflePayment] ValidraPay readiness check failed.");
    return { ready: false, reason: "provider_unavailable" as const };
  }
}

function assertAutomaticPaymentCanBeAuthorized(raffle: {
  paymentMethod: "manual" | "automatic";
  status: "open" | "closed" | "drawn";
  pricePerNumberCents: number | string | null;
}) {
  if (raffle.paymentMethod !== "automatic") {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Configure esta rifa para PIX automático antes de autorizar cobranças." });
  }
  if (raffle.status !== "open") {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "A rifa precisa estar aberta para autorizar novas cobranças." });
  }
  const amountCents = Number(raffle.pricePerNumberCents);
  if (!Number.isSafeInteger(amountCents) || amountCents < 51) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "O PIX automático exige valor mínimo de R$ 0,51 por número." });
  }
}

export async function setRaffleAutomaticPaymentAuthorization(raffleId: number, authorized: boolean): Promise<void> {
  await ensureRaffleAutomationInfrastructure();
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Banco indisponível." });

  const [rows] = await db.execute(sql`
    SELECT paymentMethod, status, pricePerNumberCents
    FROM raffles
    WHERE id = ${raffleId}
    LIMIT 1
  `);
  const raffle = (rows as unknown as Array<{
    paymentMethod: "manual" | "automatic";
    status: "open" | "closed" | "drawn";
    pricePerNumberCents: number | string | null;
  }>)[0];
  if (!raffle) throw new TRPCError({ code: "NOT_FOUND", message: "Sorteio não encontrado." });

  if (authorized) {
    assertAutomaticPaymentCanBeAuthorized(raffle);
    const readiness = await getRaffleAutomaticPaymentReadiness();
    if (!readiness.ready) {
      throw new TRPCError({ code: "PRECONDITION_FAILED", message: "ValidraPay ainda não está pronta para receber cobranças reais." });
    }
  }

  await db.transaction(async (tx) => {
    const [lockedRows] = await tx.execute(sql`
      SELECT paymentMethod, status, pricePerNumberCents
      FROM raffles
      WHERE id = ${raffleId}
      LIMIT 1
      FOR UPDATE
    `);
    const current = (lockedRows as unknown as Array<{
      paymentMethod: "manual" | "automatic";
      status: "open" | "closed" | "drawn";
      pricePerNumberCents: number | string | null;
    }>)[0];
    if (!current) throw new TRPCError({ code: "NOT_FOUND", message: "Sorteio não encontrado." });
    if (authorized) assertAutomaticPaymentCanBeAuthorized(current);

    await tx.execute(sql`
      UPDATE raffles
      SET automaticPaymentAuthorized = ${authorized ? 1 : 0}
      WHERE id = ${raffleId}
    `);
  }, { isolationLevel: "read committed" });
}

/** Change only the raffle's payment mode, never the draw or previous receipts.
 * The raffle lock serializes this action with new bank attempts and proof uploads.
 */
export async function setRafflePaymentMethod(raffleId: number, method: "manual" | "automatic") {
  await ensureRaffleAutomationInfrastructure();
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Banco indisponível." });
  if (method === "automatic") {
    const readiness = await getRaffleAutomaticPaymentReadiness();
    if (!readiness.ready) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "ValidraPay indisponível. Mantenha o PIX manual." });
  }
  return db.transaction(async tx => {
    const [rows] = await tx.execute(sql`
      SELECT paymentMethod, status, autoDrawState, pricePerNumberCents
      FROM raffles WHERE id = ${raffleId} LIMIT 1 FOR UPDATE
    `);
    const current = (rows as unknown as Array<{
      paymentMethod: "manual" | "automatic"; status: "open" | "closed" | "drawn";
      autoDrawState: string; pricePerNumberCents: number | string | null;
    }>)[0];
    if (!current) throw new TRPCError({ code: "NOT_FOUND", message: "Sorteio não encontrado." });
    if (current.status === "drawn" || current.autoDrawState === "processing") {
      throw new TRPCError({ code: "CONFLICT", message: "Não é possível alterar o pagamento de um sorteio em realização ou concluído." });
    }
    if (current.paymentMethod === method) return { success: true, paymentMethod: method };
    if (!Number.isSafeInteger(Number(current.pricePerNumberCents)) || Number(current.pricePerNumberCents) <= 0) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "Configure um sorteio pago antes de alterar a forma de pagamento." });
    }
    if (method === "automatic") {
      assertAutomaticPaymentCanBeAuthorized({ ...current, paymentMethod: "automatic" });
      // A manual transfer can have arrived before proof upload. Do not convert
      // unresolved manual reservations into new bank charges or expiry targets.
      const [pending] = await tx.execute(sql`
        SELECT id FROM raffleEntries WHERE raffleId = ${raffleId}
          AND paymentStatus = 'pending'
          AND paymentExternalId IS NULL AND paymentChargeId IS NULL
        LIMIT 1 FOR UPDATE
      `);
      if ((pending as unknown as unknown[]).length) {
        throw new TRPCError({ code: "CONFLICT", message: "Confirme ou libere as reservas manuais pendentes antes de voltar ao PIX automático. Pagamentos já iniciados continuam em conciliação." });
      }
    }
    await tx.execute(sql`
      UPDATE raffles SET paymentMethod = ${method}, automaticPaymentAuthorized = ${method === "automatic" ? 1 : 0}
      WHERE id = ${raffleId}
    `);
    return { success: true, paymentMethod: method };
  }, { isolationLevel: "read committed" });
}

type ManualPaymentGroupEntry = {
  id: number; number: number; customerPhone: string; paymentStatus: "pending" | "paid";
  paymentAmountCents: number | string | null; paymentExternalId: string | null; paymentChargeId: string | null;
  paymentProofUrl: string | null; paymentProofMimeType: string | null;
};
async function lockManualPaymentGroup(tx: Pick<NonNullable<Awaited<ReturnType<typeof getDb>>>, "execute">, raffleId: number, groupId: string) {
  const [rows] = await tx.execute(sql`
    SELECT id, number, customerPhone, paymentStatus, paymentAmountCents, paymentExternalId, paymentChargeId,
      paymentProofUrl, paymentProofMimeType
    FROM raffleEntries WHERE raffleId = ${raffleId} AND manualPaymentGroupId = ${groupId}
    ORDER BY number FOR UPDATE
  `);
  return rows as unknown as ManualPaymentGroupEntry[];
}
function requireCompleteManualGroup(group: ManualPaymentGroupEntry[], entryId: number, expectedPhone?: string) {
  const owner = expectedPhone ?? phoneKey(group[0]?.customerPhone || "");
  if (group.length < 2 || group.length > 10 || !owner || !group.some(item => Number(item.id) === entryId) ||
      group.some(item => phoneKey(item.customerPhone) !== owner || item.paymentExternalId || item.paymentChargeId ||
        !Number.isSafeInteger(Number(item.paymentAmountCents)) || Number(item.paymentAmountCents) <= 0)) {
    throw new TRPCError({ code: "CONFLICT", message: "O conjunto de pagamento manual está inconsistente. Atualize e confira as reservas." });
  }
}

/** Manual confirmation must never alter a provider-bound reservation, even
 * after the raffle has switched to manual payment. Lock in raffle-first order.
 */
export async function updateManualRaffleEntryPayment(entryId: number, paymentStatus: "pending" | "paid", expectedManualGroupId?: string) {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Banco indisponível." });
  const [entryRows] = await db.execute(sql`SELECT raffleId FROM raffleEntries WHERE id = ${entryId} LIMIT 1`);
  const found = (entryRows as unknown as Array<{ raffleId: number | string }>)[0];
  if (!found) throw new TRPCError({ code: "NOT_FOUND", message: "Número não encontrado." });
  const raffleId = Number(found.raffleId);
  await db.transaction(async tx => {
    const [raffleRows] = await tx.execute(sql`
      SELECT paymentMethod FROM raffles WHERE id = ${raffleId} LIMIT 1 FOR UPDATE
    `);
    const raffle = (raffleRows as unknown as Array<{ paymentMethod: string }>)[0];
    const [rows] = await tx.execute(sql`
      SELECT paymentStatus, paymentExternalId, paymentChargeId, manualPaymentGroupId FROM raffleEntries
      WHERE id = ${entryId} AND raffleId = ${raffleId} LIMIT 1 FOR UPDATE
    `);
    const entry = (rows as unknown as Array<{
      paymentStatus: string; paymentExternalId: string | null; paymentChargeId: string | null; manualPaymentGroupId?: string | null;
    }>)[0];
    if (!raffle || !entry) throw new TRPCError({ code: "NOT_FOUND", message: "Reserva não encontrada." });
    if (raffle.paymentMethod !== "manual" || entry.paymentExternalId !== null || entry.paymentChargeId !== null) {
      throw new TRPCError({ code: "CONFLICT", message: "Pagamentos iniciados no ValidraPay só podem ser confirmados pelo banco." });
    }
    if ((entry.manualPaymentGroupId || undefined) !== expectedManualGroupId) throw new TRPCError({ code: "CONFLICT", message: "Confirme o pagamento do conjunto completo, não de um número isolado." });
    if (entry.manualPaymentGroupId) {
      const group = await lockManualPaymentGroup(tx, raffleId, entry.manualPaymentGroupId);
      requireCompleteManualGroup(group, entryId);
      if (group.every(item => item.paymentStatus === paymentStatus)) return;
      if (!group.every(item => item.paymentStatus === entry.paymentStatus)) throw new TRPCError({ code: "CONFLICT", message: "O conjunto apresenta pagamentos divergentes." });
      if (paymentStatus === "paid" && (!group[0].paymentProofUrl ||
          group.some(item => item.paymentProofUrl !== group[0].paymentProofUrl || item.paymentProofMimeType !== group[0].paymentProofMimeType))) {
        throw new TRPCError({ code: "CONFLICT", message: "Confira o comprovante único do conjunto antes de confirmar todos os números." });
      }
      const [updated] = await tx.execute(sql`
        UPDATE raffleEntries SET paymentStatus = ${paymentStatus}
        WHERE raffleId = ${raffleId} AND manualPaymentGroupId = ${entry.manualPaymentGroupId}
          AND paymentStatus = ${entry.paymentStatus} AND paymentExternalId IS NULL AND paymentChargeId IS NULL
      `);
      if (Number((updated as unknown as { affectedRows?: number }).affectedRows) !== group.length) throw new Error("manual_group_partial_confirmation");
      return;
    }
    if (entry.paymentStatus === paymentStatus) return;
    const [result] = await tx.execute(sql`
      UPDATE raffleEntries SET paymentStatus = ${paymentStatus}
      WHERE id = ${entryId} AND raffleId = ${raffleId}
        AND paymentExternalId IS NULL AND paymentChargeId IS NULL AND manualPaymentGroupId IS NULL
    `);
    if (Number((result as unknown as { affectedRows?: number }).affectedRows) !== 1) {
      throw new TRPCError({ code: "CONFLICT", message: "A reserva mudou. Atualize antes de confirmar." });
    }
  }, { isolationLevel: "read committed" });
}

async function markPaymentPaid(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  entry: RafflePaymentRow,
  charge: ValidraCharge,
) {
  const externalId = entry.paymentExternalId;
  const amountCents = requireRafflePaymentAmount(entry);
  if (!externalId || !entry.paymentChargeId || charge.id !== entry.paymentChargeId ||
      !validraChargeIsPaid(charge, { externalId, amountCents })) return false;
  await db.execute(sql`
    UPDATE raffleEntries
    SET paymentStatus = 'paid', paymentCheckedAt = CURRENT_TIMESTAMP(3)
    WHERE id = ${Number(entry.id)}
      AND paymentStatus = 'pending'
      AND paymentExternalId = ${externalId}
      AND paymentChargeId = ${charge.id}
      AND paymentAmountCents = ${amountCents}
  `);
  return true;
}

// Persist a fresh bank reference once per new reservation. Reuse that exact
// reference on retries, including legacy reservations, for bank idempotency.
function newRafflePaymentReference(entryId: number, grouped = false) {
  return `${grouped ? "raffle_batch" : "raffle"}_${entryId}_${randomUUID().replace(/-/g, "")}`;
}

export async function createRaffleAutomaticCharge(input: {
  entryId: number;
  cpToken: string;
  phone: string;
}) {
  const { db, row } = await loadOwnedEntry(input.entryId, input.cpToken, input.phone);
  if (row.paymentExternalId?.startsWith("raffle_batch_")) {
    throw new TRPCError({ code: "CONFLICT", message: "Este número pertence a um pagamento conjunto." });
  }
  if (row.rafflePaymentMethod !== "automatic" && !row.paymentExternalId) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Este sorteio não utiliza pagamento automático para novas reservas." });
  }
  if (row.paymentStatus === "paid") {
    return { entryId: Number(row.id), paymentStatus: "paid" as const, amountCents: Number(row.paymentAmountCents), status: "paid", pixCopyPaste: null, qrCodePngBase64: null, expiresAt: null, reservationReleased: false };
  }
  if (row.raffleStatus !== "open") {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "O sorteio não está aberto para novos pagamentos." });
  }
  const amountCents = requireRafflePaymentAmount(row);
  if (amountCents < 51) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "O pagamento automático exige valor mínimo de R$ 0,51 por número." });
  }

  let externalId = row.paymentExternalId;
  let chargeId = row.paymentChargeId;
  // In manual mode, pre-existing provider references are read-only.
  // A previously authorized in-flight POST may still complete and be reconciled.
  let recoverOnly = row.rafflePaymentMethod !== "automatic";
  if (!chargeId && !recoverOnly) {
    if (Number(row.raffleAutomaticPaymentAuthorized) !== 1) {
      throw new TRPCError({ code: "PRECONDITION_FAILED", message: "As cobranças PIX automáticas ainda não foram autorizadas para este sorteio." });
    }
    const readiness = await getRaffleAutomaticPaymentReadiness();
    if (!readiness.ready) {
      throw new TRPCError({ code: "PRECONDITION_FAILED", message: "ValidraPay ainda não está pronta para receber cobranças reais." });
    }

    const lockedAttempt = await db.transaction(async (tx) => {
      const [raffleRows] = await tx.execute(sql`
        SELECT paymentMethod, status, automaticPaymentAuthorized, autoDrawState FROM raffles
        WHERE id = ${Number(row.raffleId)}
        LIMIT 1
        FOR UPDATE
      `);
      const raffle = (raffleRows as unknown as Array<{
        paymentMethod: "manual" | "automatic";
        status: "open" | "closed" | "drawn";
        automaticPaymentAuthorized: number | string;
        autoDrawState: string;
      }>)[0];
      if (!raffle || raffle.paymentMethod !== "automatic" || raffle.status !== "open" || raffle.autoDrawState === "processing" ||
          Number(raffle.automaticPaymentAuthorized) !== 1) {
        throw new TRPCError({ code: "CONFLICT", message: "O sorteio não está disponível para pagamento automático." });
      }

      const [lockedRows] = await tx.execute(sql`
        SELECT paymentStatus, paymentExternalId, paymentChargeId, manualPaymentGroupId, paymentProofUrl, paymentProofMimeType,
          (createdAt <= CURRENT_TIMESTAMP - INTERVAL 5 MINUTE) AS reservationExpired
        FROM raffleEntries
        WHERE id = ${Number(row.id)} AND raffleId = ${Number(row.raffleId)}
        LIMIT 1
        FOR UPDATE
      `);
      const locked = (lockedRows as unknown as Array<{
        paymentStatus: "pending" | "paid";
        paymentExternalId: string | null;
        paymentChargeId: string | null;
        paymentProofUrl: string | null;
        paymentProofMimeType: string | null;
        manualPaymentGroupId?: string | null;
        reservationExpired: number | string;
      }>)[0];
      if (!locked || locked.paymentStatus !== "pending") {
        throw new TRPCError({ code: "CONFLICT", message: "A reserva não está disponível para pagamento." });
      }
      const expired = Number(locked.reservationExpired) === 1;
      if (locked.paymentExternalId) {
        if (!/^raffle_[0-9]+(?:_[0-9a-f]{32})?$/.test(locked.paymentExternalId)) {
          throw new TRPCError({ code: "CONFLICT", message: "A reserva possui uma tentativa de pagamento diferente." });
        }
        return { externalId: locked.paymentExternalId, chargeId: locked.paymentChargeId ?? null, recoverOnly: expired };
      }
      if (expired || locked.paymentChargeId || locked.manualPaymentGroupId || locked.paymentProofUrl || locked.paymentProofMimeType) {
        throw new TRPCError({ code: "CONFLICT", message: "O prazo da reserva terminou ou já existe uma cobrança. Aguarde a conciliação." });
      }
      const attemptId = newRafflePaymentReference(Number(row.id));
      await tx.execute(sql`
        UPDATE raffleEntries
        SET paymentExternalId = ${attemptId}
        WHERE id = ${Number(row.id)} AND paymentStatus = 'pending' AND paymentExternalId IS NULL AND manualPaymentGroupId IS NULL
      `);
      return { externalId: attemptId, chargeId: null, recoverOnly: false };
    }, { isolationLevel: "read committed" });
    externalId = lockedAttempt.externalId;
    chargeId = lockedAttempt.chargeId;
    recoverOnly = lockedAttempt.recoverOnly;
  }

  if (!externalId) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Tentativa de pagamento não foi registrada." });
  const client = new ValidraPayClient();
  const attempt = { externalId, amountCents };
  const charge = chargeId
    ? await client.getCharge({ ...attempt, chargeId })
    : recoverOnly ? await client.getChargeByExternalId(attempt)
    : await client.createCharge(attempt, 300, `Sorteio #${Number(row.raffleId)} - número #${Number(row.number)}`);

  if (!chargeId) {
    await db.transaction(async (tx) => {
      const [lockedRows] = await tx.execute(sql`
        SELECT paymentChargeId, paymentExternalId
        FROM raffleEntries
        WHERE id = ${Number(row.id)}
        LIMIT 1
        FOR UPDATE
      `);
      const locked = (lockedRows as unknown as Array<{ paymentChargeId: string | null; paymentExternalId: string | null }>)[0];
      if (!locked || locked.paymentExternalId !== externalId || (locked.paymentChargeId && locked.paymentChargeId !== charge.id)) {
        throw new TRPCError({ code: "CONFLICT", message: "A cobrança retornada não corresponde à reserva." });
      }
      await tx.execute(sql`
        UPDATE raffleEntries
        SET paymentChargeId = ${charge.id}
        WHERE id = ${Number(row.id)} AND paymentExternalId = ${externalId}
          AND (paymentChargeId IS NULL OR paymentChargeId = ${charge.id})
      `);
    }, { isolationLevel: "read committed" });
    chargeId = charge.id;
  }

  const currentEntry = { ...row, paymentExternalId: externalId, paymentChargeId: chargeId };
  const paid = await markPaymentPaid(db, currentEntry, charge);
  const reference = { id: row.id, raffleId: row.raffleId, paymentExternalId: externalId,
    paymentChargeId: chargeId, paymentAmountCents: amountCents };
  const reservationReleased = !paid && await reconcileRaffleTerminalReservation(db, reference, charge);
  return {
    reservationReleased,
    entryId: Number(row.id),
    paymentStatus: paid ? "paid" as const : "pending" as const,
    amountCents,
    status: charge.status,
    pixCopyPaste: charge.status === "active" ? charge.pix_copy_paste : null,
    qrCodePngBase64: charge.status === "active" ? charge.qr_code_png_base64 : null,
    expiresAt: charge.expires_at,
  };
}

export async function confirmRaffleAutomaticPayment(input: {
  entryId: number;
  cpToken: string;
  phone: string;
}) {
  const { db, row } = await loadOwnedEntry(input.entryId, input.cpToken, input.phone);
  if (row.rafflePaymentMethod !== "automatic" && !row.paymentExternalId) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Este sorteio não utiliza pagamento automático para novas reservas." });
  }
  if (row.paymentExternalId?.startsWith("raffle_batch_")) {
    throw new TRPCError({ code: "CONFLICT", message: "Consulte o pagamento conjunto." });
  }
  if (row.paymentStatus === "paid") return { paid: true, status: "paid", reservationReleased: false };
  if (!row.paymentExternalId || !row.paymentChargeId) return { paid: false, status: "not_started", reservationReleased: false };

  const amountCents = requireRafflePaymentAmount(row);
  const charge = await new ValidraPayClient().getCharge({
    externalId: row.paymentExternalId,
    amountCents,
    chargeId: row.paymentChargeId,
  });
  const paid = await markPaymentPaid(db, row, charge);
  const reference = { id: row.id, raffleId: row.raffleId, paymentExternalId: row.paymentExternalId,
    paymentChargeId: row.paymentChargeId, paymentAmountCents: amountCents };
  const reservationReleased = !paid && await reconcileRaffleTerminalReservation(db, reference, charge);
  if (!paid && !reservationReleased) {
    await db.execute(sql`
      UPDATE raffleEntries
      SET paymentCheckedAt = CURRENT_TIMESTAMP(3)
      WHERE id = ${Number(row.id)} AND paymentExternalId = ${row.paymentExternalId}
        AND paymentChargeId = ${row.paymentChargeId} AND paymentStatus = 'pending'
    `);
  }
  return { paid, status: charge.status, reservationReleased };
}

/** Admin review archives evidence and changes the complete reservation atomically. */
export async function reviewManualRaffleProof(input: RaffleProofReviewInput, reviewedBy: string) {
  if (!reviewedBy || reviewedBy.length > 256) throw new TRPCError({ code: "FORBIDDEN" });
  await ensureRaffleAutomationInfrastructure();
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Banco indisponível." });
  return db.transaction(async tx => {
    const [raffleRows] = await tx.execute(sql`
      SELECT status, autoDrawState, paymentMethod, winnerNumber, prizeWinnersJson
      FROM raffles WHERE id = ${input.raffleId} LIMIT 1 FOR UPDATE
    `);
    const raffle = (raffleRows as unknown as Array<{ status: string; autoDrawState: string; paymentMethod: string; winnerNumber: number | null; prizeWinnersJson: string | null }>)[0];
    const [entryRows] = await tx.execute(sql`
      SELECT id, number, customerPhone, customerName, paymentStatus, paymentAmountCents,
        paymentExternalId, paymentChargeId, manualPaymentGroupId, paymentProofUrl, paymentProofMimeType
      FROM raffleEntries WHERE raffleId = ${input.raffleId}
        AND ${input.manualGroupId ? sql`manualPaymentGroupId = ${input.manualGroupId}` : sql`id = ${input.entryId} AND manualPaymentGroupId IS NULL`}
      ORDER BY id FOR UPDATE
    `);
    const rows = entryRows as unknown as Array<RaffleProofReviewRow & { customerName: string }>;
    const blocked = validateManualProofReview(raffle, rows, input);
    if (blocked || (raffle && (raffle.winnerNumber != null || raffle.prizeWinnersJson != null))) {
      throw new TRPCError({ code: "CONFLICT", message: blocked === "bank_check_required"
        ? "Confirme a consulta ao extrato e informe o motivo."
        : "A reserva, o comprovante ou o sorteio mudou. Atualize o painel antes de revisar." });
    }
    const eventId = randomUUID();
    for (const row of rows) {
      await tx.execute(sql`
        INSERT INTO raffleManualProofReviewHistory
          (eventId, raffleId, entryId, number, customerName, paymentAmountCents, manualGroupId, proofUrl, proofMimeType, action, reason, reviewedBy)
        VALUES (${eventId}, ${input.raffleId}, ${Number(row.id)}, ${Number(row.number)}, ${row.customerName},
          ${Number(row.paymentAmountCents)}, ${input.manualGroupId || null}, ${row.paymentProofUrl!},
          ${row.paymentProofMimeType || null}, ${input.action}, ${input.reason.trim()}, ${reviewedBy})
      `);
    }
    const ids = sql.join(rows.map(row => sql`${Number(row.id)}`), sql`, `);
    const where = sql`raffleId = ${input.raffleId} AND id IN (${ids}) AND paymentStatus = 'pending'
      AND paymentExternalId IS NULL AND paymentChargeId IS NULL AND paymentProofUrl = ${input.expectedProofUrl}`;
    const [changed] = input.action === "release"
      ? await tx.execute(sql`DELETE FROM raffleEntries WHERE ${where}`)
      : await tx.execute(sql`UPDATE raffleEntries SET paymentProofUrl = NULL, paymentProofMimeType = NULL WHERE ${where}`);
    if (Number((changed as unknown as { affectedRows?: number }).affectedRows) !== rows.length) {
      throw new TRPCError({ code: "CONFLICT", message: "Revisão não concluída. Nenhuma alteração parcial foi mantida." });
    }
    return { success: true, action: input.action, numbers: rows.map(row => Number(row.number)) };
  }, { isolationLevel: "read committed" });
}

export async function listManualRaffleProofReviews(raffleId: number) {
  await ensureRaffleAutomationInfrastructure();
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE" });
  const [rows] = await db.execute(sql`
    SELECT id, eventId, entryId, number, customerName, paymentAmountCents, proofUrl, action, reason, reviewedBy, reviewedAt
    FROM raffleManualProofReviewHistory WHERE raffleId = ${raffleId} ORDER BY id DESC LIMIT 300
  `);
  return rows as unknown as Array<{ id: number; eventId: string; entryId: number; number: number; customerName: string;
    paymentAmountCents: number; proofUrl: string; action: "request_new" | "release"; reason: string; reviewedBy: string; reviewedAt: Date }>;
}

export async function listRaffleProofReplacementIds(raffleId: number, entryIds: number[]): Promise<number[]> {
  if (!entryIds.length) return [];
  await ensureRaffleAutomationInfrastructure();
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE" });
  const ids = sql.join(entryIds.map(id => sql`${id}`), sql`, `);
  const [rows] = await db.execute(sql`
    SELECT DISTINCT entryId FROM raffleManualProofReviewHistory
    WHERE raffleId = ${raffleId} AND action = 'request_new' AND entryId IN (${ids})
  `);
  return (rows as unknown as Array<{ entryId: number | string }>).map(row => Number(row.entryId));
}

export async function submitRafflePaymentProof(input: {
  entryId: number;
  cpToken: string;
  phone: string;
  fileKey: string;
  mimeType: string;
  manualGroupId?: string;
}) {
  await ensureRaffleAutomationInfrastructure();
  const { db, identity, row } = await loadOwnedEntry(input.entryId, input.cpToken, input.phone);
  if (row.rafflePaymentMethod !== "manual" || row.paymentExternalId || row.paymentChargeId) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Esta reserva não pode receber pagamento manual enquanto existir PIX automático." });
  }
  if (row.paymentStatus === "paid") {
    throw new TRPCError({ code: "CONFLICT", message: "Este número já foi marcado como pago." });
  }

  const ownerPhone = phoneKey(identity.phone);
  const storagePhone = identity.phone.replace(/\D/g, "");
  const fileMatch = input.fileKey.match(new RegExp(`^order-docs/${storagePhone}-raffle-proof-[a-z0-9]{1,8}\\.(jpg|png|webp|pdf)$`, "i"));
  const expectedMime = fileMatch?.[1].toLowerCase() === "pdf" ? "application/pdf"
    : fileMatch?.[1].toLowerCase() === "png" ? "image/png"
    : fileMatch?.[1].toLowerCase() === "webp" ? "image/webp"
    : fileMatch ? "image/jpeg" : null;
  if (!fileMatch || input.mimeType !== expectedMime) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Arquivo de comprovante inválido. Envie novamente pela página do sorteio." });
  }

  const paymentProofUrl = buildR2PublicUrl(input.fileKey);
  await db.transaction(async (tx) => {
    const [raffleRows] = await tx.execute(sql`
      SELECT paymentMethod, status, autoDrawState FROM raffles
      WHERE id = ${Number(row.raffleId)}
      LIMIT 1
      FOR UPDATE
    `);
    const raffle = (raffleRows as unknown as Array<{ paymentMethod: "manual" | "automatic"; status: string; autoDrawState: string }>)[0];
    if (!raffle || raffle.paymentMethod !== "manual" || raffle.status !== "open" || raffle.autoDrawState === "processing") {
      throw new TRPCError({ code: "CONFLICT", message: "A reserva não está disponível para receber este comprovante." });
    }

    const [lockedRows] = await tx.execute(sql`
      SELECT paymentStatus, customerPhone, paymentExternalId, paymentChargeId, manualPaymentGroupId, paymentProofUrl, paymentProofMimeType
      FROM raffleEntries
      WHERE id = ${Number(row.id)} AND raffleId = ${Number(row.raffleId)}
      LIMIT 1
      FOR UPDATE
    `);
    const locked = (lockedRows as unknown as Array<{
      paymentStatus: "pending" | "paid";
      customerPhone: string;
      paymentExternalId: string | null;
      paymentChargeId: string | null;
      manualPaymentGroupId?: string | null;
      paymentProofUrl: string | null;
      paymentProofMimeType: string | null;
    }>)[0];
    if (!locked || phoneKey(locked.customerPhone) !== ownerPhone || locked.paymentStatus !== "pending" ||
        locked.paymentExternalId || locked.paymentChargeId) {
      throw new TRPCError({ code: "CONFLICT", message: "A reserva não está disponível para receber este comprovante." });
    }
    if ((locked.manualPaymentGroupId || undefined) !== input.manualGroupId) throw new TRPCError({ code: "CONFLICT", message: "Envie o comprovante pela tela do pagamento conjunto." });
    const [rejectedRows] = await tx.execute(sql`
      SELECT id FROM raffleManualProofReviewHistory WHERE raffleId = ${Number(row.raffleId)} AND entryId = ${Number(row.id)}
        AND proofUrl = ${paymentProofUrl} LIMIT 1
    `);
    if ((rejectedRows as unknown[]).length) throw new TRPCError({ code: "CONFLICT", message: "Este comprovante já foi recusado. Envie um novo arquivo válido." });
    if (locked.manualPaymentGroupId) {
      const group = await lockManualPaymentGroup(tx, Number(row.raffleId), locked.manualPaymentGroupId);
      requireCompleteManualGroup(group, Number(row.id), ownerPhone);
      if (group.some(item => item.paymentStatus !== "pending")) throw new TRPCError({ code: "CONFLICT", message: "O conjunto já possui pagamento confirmado." });
      if (group.every(item => item.paymentProofUrl === paymentProofUrl && item.paymentProofMimeType === input.mimeType)) return;
      if (group.some(item => item.paymentProofUrl || item.paymentProofMimeType)) throw new TRPCError({ code: "CONFLICT", message: "Já existe comprovante para este conjunto. Aguarde a conferência." });
      const [updated] = await tx.execute(sql`
        UPDATE raffleEntries SET paymentProofUrl = ${paymentProofUrl}, paymentProofMimeType = ${input.mimeType}
        WHERE raffleId = ${Number(row.raffleId)} AND manualPaymentGroupId = ${locked.manualPaymentGroupId}
          AND paymentStatus = 'pending' AND paymentExternalId IS NULL AND paymentChargeId IS NULL
          AND paymentProofUrl IS NULL AND paymentProofMimeType IS NULL
      `);
      if (Number((updated as unknown as { affectedRows?: number }).affectedRows) !== group.length) throw new Error("manual_group_partial_proof");
      return;
    }
    if (locked.paymentProofUrl === paymentProofUrl && locked.paymentProofMimeType === input.mimeType) return;
    if (locked.paymentProofUrl || locked.paymentProofMimeType) throw new TRPCError({ code: "CONFLICT", message: "Já existe comprovante para esta reserva. Aguarde a conferência." });
    const [updated] = await tx.execute(sql`
      UPDATE raffleEntries SET paymentProofUrl = ${paymentProofUrl}, paymentProofMimeType = ${input.mimeType}
      WHERE id = ${Number(row.id)} AND raffleId = ${Number(row.raffleId)} AND paymentStatus = 'pending'
        AND paymentExternalId IS NULL AND paymentChargeId IS NULL AND manualPaymentGroupId IS NULL
        AND paymentProofUrl IS NULL AND paymentProofMimeType IS NULL
    `);
    if (Number((updated as unknown as { affectedRows?: number }).affectedRows) !== 1) throw new TRPCError({ code: "CONFLICT", message: "A reserva mudou. Consulte o estado antes de reenviar." });
  }, { isolationLevel: "read committed" });
  return { success: true };
}

/**
 * A deadline is not evidence of an unpaid bank charge.
 * Only expire reservations without a payment attempt. Keep every uncertain
 * charge and every proof protected for reconciliation.
 */
export async function processExpiredUnchargedRaffleReservations() {
  await ensureRaffleAutomationInfrastructure();
  const db = await getDb();
  if (!db) throw new Error("Raffle database unavailable");
  const [rows] = await db.execute(sql`
    SELECT e.id, e.raffleId
    FROM raffleEntries e JOIN raffles r ON r.id = e.raffleId
    WHERE r.status = 'open' AND r.autoDrawState <> 'processing'
      AND r.paymentMethod = 'automatic' AND r.pricePerNumberCents IS NOT NULL
      AND e.paymentStatus = 'pending'
      AND e.paymentExternalId IS NULL AND e.paymentChargeId IS NULL AND e.manualPaymentGroupId IS NULL
      AND e.paymentProofUrl IS NULL AND e.paymentProofMimeType IS NULL
      AND e.createdAt <= CURRENT_TIMESTAMP - INTERVAL 5 MINUTE
    ORDER BY e.createdAt ASC, e.id ASC LIMIT 100
  `);
  const entries = rows as unknown as Array<{ id: number | string; raffleId: number | string }>;
  let released = 0;
  for (const candidate of entries) {
    const didRelease = await db.transaction(async (tx) => {
      const [raffleRows] = await tx.execute(sql`
        SELECT status, autoDrawState, paymentMethod, pricePerNumberCents
        FROM raffles WHERE id = ${Number(candidate.raffleId)} LIMIT 1 FOR UPDATE
      `);
      const raffle = (raffleRows as unknown as Array<{
        status: string; autoDrawState: string; paymentMethod: string; pricePerNumberCents: number | null;
      }>)[0];
      if (!raffle || raffle.status !== "open" || raffle.autoDrawState === "processing" ||
          raffle.paymentMethod !== "automatic" || raffle.pricePerNumberCents == null) return false;
      const [entryRows] = await tx.execute(sql`
        SELECT id, paymentStatus, paymentExternalId, paymentChargeId, manualPaymentGroupId,
          paymentProofUrl, paymentProofMimeType,
          (createdAt <= CURRENT_TIMESTAMP - INTERVAL 5 MINUTE) AS expired
        FROM raffleEntries WHERE id = ${Number(candidate.id)} AND raffleId = ${Number(candidate.raffleId)}
        LIMIT 1 FOR UPDATE
      `);
      const entry = (entryRows as unknown as Array<{
        id: number; paymentStatus: string; paymentExternalId: string | null; paymentChargeId: string | null;
        manualPaymentGroupId?: string | null; paymentProofUrl: string | null; paymentProofMimeType: string | null; expired: number | string;
      }>)[0];
      if (!entry || Number(entry.expired) !== 1 || entry.paymentStatus !== "pending" ||
          entry.paymentExternalId !== null || entry.paymentChargeId !== null || entry.manualPaymentGroupId ||
          entry.paymentProofUrl !== null || entry.paymentProofMimeType !== null) return false;
      await tx.execute(sql`
        INSERT INTO raffleReservationExpiryHistory
          (entryId, raffleId, number, paymentAmountCents, reservedAt, reason)
        SELECT id, raffleId, number, paymentAmountCents, createdAt, 'expired_without_payment_attempt'
        FROM raffleEntries WHERE id = ${Number(candidate.id)} AND raffleId = ${Number(candidate.raffleId)}
      `);
      const [deleted] = await tx.execute(sql`
        DELETE FROM raffleEntries
        WHERE id = ${Number(candidate.id)} AND raffleId = ${Number(candidate.raffleId)}
          AND paymentStatus = 'pending' AND paymentExternalId IS NULL AND paymentChargeId IS NULL
          AND paymentProofUrl IS NULL AND paymentProofMimeType IS NULL AND manualPaymentGroupId IS NULL
          AND createdAt <= CURRENT_TIMESTAMP - INTERVAL 5 MINUTE
      `);
      if (Number((deleted as unknown as { affectedRows?: number }).affectedRows) !== 1) {
        throw new Error("Reservation changed while expiring; audit and deletion rolled back");
      }
      return true;
    }, { isolationLevel: "read committed" });
    if (didRelease) released += 1;
  }
  return released;
}

type RaffleBankReference = {
  id: number | string;
  raffleId: number | string;
  paymentExternalId: string;
  paymentChargeId: string | null;
  paymentAmountCents: number | string;
};

function bankMatchesRaffleReference(entry: RaffleBankReference, charge: ValidraCharge): boolean {
  try {
    return charge.external_id === entry.paymentExternalId &&
      (!entry.paymentChargeId || charge.id === entry.paymentChargeId) &&
      /^chg_[0-9a-f]{32}$/.test(charge.id) &&
      charge.amount === validraAmount(Number(entry.paymentAmountCents));
  } catch {
    return false;
  }
}

/** Provider terminal status and absence of money evidence, not merely elapsed time. */
export function verifiedUnpaidRaffleTerminal(entry: RaffleBankReference, charge: ValidraCharge, now = Date.now()): boolean {
  if (!bankMatchesRaffleReference(entry, charge) ||
      !["expired", "cancelled"].includes(charge.status) ||
      charge.payment !== null || charge.amount_refunded !== "0.00" ||
      charge.paid_after_expiration || charge.paid_after_cancellation) return false;
  // The authenticated bank response explicitly confirms cancellation.
  // A cancelled charge may never have received an expiration timestamp.
  // Still require the matching charge, amount and absence of money evidence above.
  if (charge.status === "cancelled") return true;
  if (!charge.expires_at || !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(charge.expires_at)) return false;
  const expiresAt = Date.parse(charge.expires_at);
  return Number.isFinite(expiresAt) && expiresAt <= now;
}

/** Archive the original bank reference atomically with releasing its number. */
async function archiveVerifiedUnpaidReservation(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  candidate: RaffleBankReference,
  charge: ValidraCharge,
): Promise<boolean> {
  if (!verifiedUnpaidRaffleTerminal(candidate, charge)) return false;
  return db.transaction(async tx => {
    const [raffleRows] = await tx.execute(sql`
      SELECT status, autoDrawState, paymentMethod FROM raffles
      WHERE id = ${Number(candidate.raffleId)} LIMIT 1 FOR UPDATE
    `);
    const raffle = (raffleRows as unknown as Array<{ status: string; autoDrawState: string; paymentMethod: string }>)[0];
    if (!raffle || raffle.status !== "open" || raffle.autoDrawState === "processing") return false;
    const [entryRows] = await tx.execute(sql`
      SELECT id, raffleId, paymentExternalId, paymentChargeId, paymentAmountCents,
        paymentStatus, paymentProofUrl, paymentProofMimeType
      FROM raffleEntries WHERE id = ${Number(candidate.id)} AND raffleId = ${Number(candidate.raffleId)}
      LIMIT 1 FOR UPDATE
    `);
    const entry = (entryRows as unknown as Array<RaffleBankReference & {
      paymentStatus: string; paymentProofUrl: string | null; paymentProofMimeType: string | null;
    }>)[0];
    if (!entry || entry.paymentStatus !== "pending" || entry.paymentProofUrl !== null ||
        entry.paymentProofMimeType !== null || entry.paymentExternalId !== candidate.paymentExternalId ||
        (entry.paymentChargeId !== null && entry.paymentChargeId !== charge.id) ||
        Number(entry.paymentAmountCents) !== Number(candidate.paymentAmountCents) ||
        !verifiedUnpaidRaffleTerminal(entry, charge)) return false;
    await tx.execute(sql`
      INSERT INTO raffleUnpaidChargeHistory
        (entryId, raffleId, number, customerName, customerPhone, paymentExternalId,
         paymentChargeId, paymentAmountCents, reservedAt, providerStatus)
      SELECT id, raffleId, number, customerName, customerPhone, paymentExternalId,
        ${charge.id}, paymentAmountCents, createdAt, ${charge.status}
      FROM raffleEntries WHERE id = ${Number(candidate.id)} AND raffleId = ${Number(candidate.raffleId)}
    `);
    const [removed] = await tx.execute(sql`
      DELETE FROM raffleEntries
      WHERE id = ${Number(candidate.id)} AND raffleId = ${Number(candidate.raffleId)}
        AND paymentStatus = 'pending' AND paymentExternalId = ${entry.paymentExternalId}
        AND paymentChargeId <=> ${entry.paymentChargeId}
        AND paymentAmountCents = ${Number(entry.paymentAmountCents)}
        AND paymentProofUrl IS NULL AND paymentProofMimeType IS NULL
    `);
    if (Number((removed as unknown as { affectedRows?: number }).affectedRows) !== 1) {
      throw new Error("Reservation changed; archive and release rolled back");
    }
    return true;
  }, { isolationLevel: "read committed" });
}

// Diagnostics deliberately omit charge IDs, QR payloads, phone numbers and tokens.
async function reconcileRaffleTerminalReservation(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  reference: RaffleBankReference,
  charge: ValidraCharge,
): Promise<boolean> {
  if (charge.status !== "cancelled" && charge.status !== "expired") return false;
  if (!verifiedUnpaidRaffleTerminal(reference, charge)) {
    console.warn("[RafflePayment] Terminal PIX retained:", {
      status: charge.status,
      bindingMatches: bankMatchesRaffleReference(reference, charge),
      hasPayment: charge.payment !== null,
      hasRefund: charge.amount_refunded !== "0.00",
      hasLatePayment: Boolean(charge.paid_after_expiration || charge.paid_after_cancellation),
      hasExpiry: Boolean(charge.expires_at),
    });
    return false;
  }
  const released = await archiveVerifiedUnpaidReservation(db, reference, charge);
  if (!released) console.warn("[RafflePayment] Verified unpaid PIX retained by reservation state guard.");
  else console.info("[RafflePayment] Verified unpaid PIX archived and reservation released.");
  return released;
}

export async function listRaffleUnpaidChargeHistory(raffleId: number) {
  await ensureRaffleAutomationInfrastructure();
  const db = await getDb();
  if (!db) throw new Error("Raffle database unavailable");
  const [rows] = await db.execute(sql`
    SELECT entryId, number, customerName, paymentAmountCents, releasedAt, providerStatus, reviewRequired
    FROM raffleUnpaidChargeHistory WHERE raffleId = ${raffleId}
    ORDER BY reviewRequired DESC, releasedAt DESC, entryId DESC LIMIT 100
  `);
  return (rows as unknown as Array<{
    entryId: number; number: number; customerName: string; paymentAmountCents: number;
    releasedAt: Date; providerStatus: string; reviewRequired: number | string;
  }>).map(row => ({ ...row, reviewRequired: Number(row.reviewRequired) === 1 }));
}

export async function processPendingRafflePaymentChecks(client = new ValidraPayClient()) {
  await ensureRaffleAutomationInfrastructure();
  const db = await getDb();
  if (!db) throw new Error("Raffle payment database unavailable");
  const [rows] = await db.execute(sql`
    SELECT e.id, e.raffleId, e.paymentExternalId, e.paymentChargeId, e.paymentAmountCents
    FROM raffleEntries e JOIN raffles r ON r.id = e.raffleId
    WHERE e.paymentStatus = 'pending'
      AND e.paymentExternalId IS NOT NULL AND LEFT(e.paymentExternalId, 13) <> 'raffle_batch_'
      AND (e.paymentCheckedAt IS NULL OR e.paymentCheckedAt < CURRENT_TIMESTAMP(3) - INTERVAL 60 SECOND)
    ORDER BY COALESCE(e.paymentCheckedAt, e.createdAt) ASC LIMIT 5
  `);
  const entries = rows as unknown as RaffleBankReference[];
  await Promise.all(entries.map(async entry => {
    try {
      const attempt = { externalId: entry.paymentExternalId, amountCents: Number(entry.paymentAmountCents) };
      const charge = entry.paymentChargeId
        ? await client.getCharge({ ...attempt, chargeId: entry.paymentChargeId })
        : await client.getChargeByExternalId(attempt);
      if (!bankMatchesRaffleReference(entry, charge)) throw new Error("validra_charge_mismatch");
      if (await reconcileRaffleTerminalReservation(db, entry, charge)) return;
      const paid = validraChargeIsPaid(charge, attempt);
      await db.execute(sql`
        UPDATE raffleEntries
        SET paymentStatus = ${paid ? "paid" : "pending"},
            paymentChargeId = ${charge.id}, paymentCheckedAt = CURRENT_TIMESTAMP(3)
        WHERE id = ${Number(entry.id)} AND paymentStatus = 'pending'
          AND paymentExternalId = ${entry.paymentExternalId}
          AND (paymentChargeId IS NULL OR paymentChargeId = ${charge.id})
          AND paymentAmountCents = ${Number(entry.paymentAmountCents)}
      `);
    } catch (error) {
      await db.execute(sql`
        UPDATE raffleEntries SET paymentCheckedAt = CURRENT_TIMESTAMP(3)
        WHERE id = ${Number(entry.id)} AND paymentStatus = 'pending'
          AND paymentExternalId = ${entry.paymentExternalId}
          AND paymentChargeId <=> ${entry.paymentChargeId}
      `);
      const code = error instanceof Error && "code" in error ? String((error as Error & { code?: string }).code) : "provider_error";
      console.warn(`[RafflePayment] Reconciliation failed for entry ${Number(entry.id)}: ${code}`);
    }
  }));
  return entries.length;
}

/** A later receipt on an archived charge is a review item, never a payment of a new reservation. */
export async function checkReleasedRaffleCharges(client = new ValidraPayClient()) {
  await ensureRaffleAutomationInfrastructure();
  const db = await getDb();
  if (!db) throw new Error("Raffle payment database unavailable");
  const [rows] = await db.execute(sql`
    SELECT entryId AS id, raffleId, paymentExternalId, paymentChargeId, paymentAmountCents
    FROM raffleUnpaidChargeHistory
    WHERE reviewRequired = 0 AND LEFT(paymentExternalId, 13) <> 'raffle_batch_'
      AND lastCheckedAt < CURRENT_TIMESTAMP - INTERVAL 10 MINUTE
    ORDER BY lastCheckedAt ASC, entryId ASC LIMIT 5
  `);
  for (const entry of rows as unknown as RaffleBankReference[]) {
    try {
      if (!entry.paymentChargeId) continue;
      const charge = await client.getCharge({
        externalId: entry.paymentExternalId, chargeId: entry.paymentChargeId,
        amountCents: Number(entry.paymentAmountCents),
      });
      const safe = verifiedUnpaidRaffleTerminal(entry, charge);
      await db.execute(sql`
        UPDATE raffleUnpaidChargeHistory
        SET lastCheckedAt = CURRENT_TIMESTAMP,
            providerStatus = ${charge.status.slice(0, 32)},
            reviewRequired = ${safe ? 0 : 1},
            reviewReason = ${safe ? null : "bank_activity_after_release"}
        WHERE entryId = ${Number(entry.id)} AND paymentExternalId = ${entry.paymentExternalId}
          AND paymentChargeId = ${entry.paymentChargeId} AND reviewRequired = 0
      `);
      if (!safe) console.warn(`[RafflePayment] Archived reservation ${Number(entry.id)} requires bank review.`);
    } catch {
      // An unavailable or ambiguous provider does not authorize any write to a live reservation.
      await db.execute(sql`
        UPDATE raffleUnpaidChargeHistory SET lastCheckedAt = CURRENT_TIMESTAMP
        WHERE entryId = ${Number(entry.id)} AND reviewRequired = 0
      `);
    }
  }
}


type RaffleBatch = {
  externalId: string; raffleId: number | string; customerPhone: string; entryIdsJson: string;
  amountCents: number | string; chargeId: string | null; state: "pending" | "paid" | "released" | "review";
};
type BatchEntry = {
  id: number | string; customerPhone: string; paymentAmountCents: number | string | null;
  paymentStatus: string; paymentExternalId: string | null; paymentChargeId: string | null;
  paymentProofUrl: string | null; paymentProofMimeType: string | null; expired?: number | string; manualPaymentGroupId?: string | null;
};
type RaffleDb = NonNullable<Awaited<ReturnType<typeof getDb>>>;
const batchColumns = sql.raw("externalId, raffleId, customerPhone, entryIdsJson, amountCents, chargeId, state");

export function normalizedRaffleBatchIds(ids: number[]): number[] {
  const sorted = [...new Set(ids)].sort((a, b) => a - b);
  if (sorted.length !== ids.length || sorted.length < 2 || sorted.length > 10 ||
      sorted.some(id => !Number.isSafeInteger(id) || id <= 0)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Grupo de reservas inválido." });
  }
  return sorted;
}

function batchIds(batch: RaffleBatch) {
  return normalizedRaffleBatchIds(JSON.parse(batch.entryIdsJson) as number[]);
}

function sameBatchIds(a: number[], b: number[]) {
  return JSON.stringify(normalizedRaffleBatchIds(a)) === JSON.stringify(normalizedRaffleBatchIds(b));
}

export function raffleBatchTotal(entries: Array<{ paymentAmountCents: number | string | null }>) {
  const amounts = entries.map(entry => Number(entry.paymentAmountCents));
  const total = amounts.reduce((sum, cents) => sum + cents, 0);
  if (amounts.length < 2 || amounts.length > 10 || amounts.some(cents => !Number.isSafeInteger(cents) || cents <= 0) ||
      !Number.isSafeInteger(total) || total < 51) throw new TRPCError({ code: "BAD_REQUEST", message: "Valor do grupo inválido." });
  return total;
}

function batchReference(batch: RaffleBatch): RaffleBankReference {
  return { id: batchIds(batch)[0], raffleId: batch.raffleId, paymentExternalId: batch.externalId,
    paymentChargeId: batch.chargeId, paymentAmountCents: batch.amountCents };
}

async function loadRaffleBatch(db: RaffleDb, externalId: string) {
  const [rows] = await db.execute(sql`SELECT ${batchColumns} FROM rafflePaymentBatches WHERE externalId = ${externalId} LIMIT 1`);
  const batch = (rows as unknown as RaffleBatch[])[0];
  if (!batch) throw new TRPCError({ code: "CONFLICT", message: "Pagamento conjunto não encontrado." });
  return batch;
}

function assertOwnedBatch(batch: RaffleBatch, raffleId: number, phone: string, ids?: number[]) {
  if (Number(batch.raffleId) !== raffleId || phoneKey(batch.customerPhone) !== phoneKey(phone) ||
      (ids && !sameBatchIds(batchIds(batch), ids))) {
    throw new TRPCError({ code: "FORBIDDEN", message: "O grupo não corresponde às suas reservas." });
  }
}

async function readRaffleBatchCharge(batch: RaffleBatch, client: ValidraPayClient) {
  const attempt = { externalId: batch.externalId, amountCents: Number(batch.amountCents) };
  return batch.chargeId ? client.getCharge({ ...attempt, chargeId: batch.chargeId }) : client.getChargeByExternalId(attempt);
}

/** Apply a verified bank response to the complete immutable group, never a subset. */
async function applyRaffleBatchCharge(db: RaffleDb, expected: RaffleBatch, charge: ValidraCharge) {
  if (!bankMatchesRaffleReference(batchReference(expected), charge)) throw new Error("validra_batch_binding_mismatch");
  return db.transaction(async tx => {
    const [raffleRows] = await tx.execute(sql`
      SELECT status, autoDrawState, paymentMethod FROM raffles WHERE id = ${Number(expected.raffleId)} LIMIT 1 FOR UPDATE
    `);
    const raffle = (raffleRows as unknown as Array<{ status: string; autoDrawState: string; paymentMethod: string }>)[0];
    const [batchRows] = await tx.execute(sql`
      SELECT ${batchColumns} FROM rafflePaymentBatches WHERE externalId = ${expected.externalId} LIMIT 1 FOR UPDATE
    `);
    const batch = (batchRows as unknown as RaffleBatch[])[0];
    if (!batch || batch.entryIdsJson !== expected.entryIdsJson || Number(batch.amountCents) !== Number(expected.amountCents) ||
        !bankMatchesRaffleReference(batchReference(batch), charge)) throw new Error("validra_batch_changed");
    if (batch.state === "paid") return "paid" as const;
    const terminal = verifiedUnpaidRaffleTerminal(batchReference(batch), charge);
    if (batch.state === "released") {
      await tx.execute(sql`
        UPDATE rafflePaymentBatches SET checkedAt = CURRENT_TIMESTAMP, providerStatus = ${charge.status.slice(0, 32)},
          state = ${terminal ? "released" : "review"} WHERE externalId = ${batch.externalId}
      `);
      if (!terminal) await tx.execute(sql`
        UPDATE raffleUnpaidChargeHistory SET reviewRequired = 1, reviewReason = 'bank_activity_after_release',
          providerStatus = ${charge.status.slice(0, 32)}, lastCheckedAt = CURRENT_TIMESTAMP
        WHERE paymentExternalId = ${batch.externalId} AND paymentChargeId = ${charge.id}
      `);
      return terminal ? "released" as const : "review" as const;
    }
    if (batch.state !== "pending") return "review" as const;
    const ids = batchIds(batch);
    const inIds = sql.join(ids.map(id => sql`${id}`), sql`, `);
    const [entryRows] = await tx.execute(sql`
      SELECT id, customerPhone, paymentAmountCents, paymentStatus, paymentExternalId, paymentChargeId,
        paymentProofUrl, paymentProofMimeType
      FROM raffleEntries WHERE raffleId = ${Number(batch.raffleId)} AND id IN (${inIds}) ORDER BY id FOR UPDATE
    `);
    const entries = entryRows as unknown as BatchEntry[];
    if (entries.length !== ids.length || entries.some(entry => entry.paymentStatus !== "pending" ||
        entry.paymentExternalId !== batch.externalId || phoneKey(entry.customerPhone) !== phoneKey(batch.customerPhone) ||
        (entry.paymentChargeId !== null && entry.paymentChargeId !== charge.id) || entry.paymentProofUrl !== null ||
        entry.paymentProofMimeType !== null) || raffleBatchTotal(entries) !== Number(batch.amountCents)) {
      await tx.execute(sql`UPDATE rafflePaymentBatches SET state = 'review', checkedAt = CURRENT_TIMESTAMP
        WHERE externalId = ${batch.externalId}`);
      return "review" as const;
    }
    const paid = validraChargeIsPaid(charge, { externalId: batch.externalId, amountCents: Number(batch.amountCents) });
    if (paid) {
      const [result] = await tx.execute(sql`
        UPDATE raffleEntries SET paymentStatus = 'paid', paymentChargeId = ${charge.id}, paymentCheckedAt = CURRENT_TIMESTAMP
        WHERE raffleId = ${Number(batch.raffleId)} AND id IN (${inIds})
          AND paymentExternalId = ${batch.externalId} AND paymentStatus = 'pending'
      `);
      if (Number((result as unknown as { affectedRows?: number }).affectedRows) !== ids.length) throw new Error("validra_batch_partial_payment");
    } else if (terminal && raffle?.status === "open" && raffle.autoDrawState !== "processing") {
      await tx.execute(sql`
        INSERT INTO raffleUnpaidChargeHistory
          (entryId, raffleId, number, customerName, customerPhone, paymentExternalId,
            paymentChargeId, paymentAmountCents, reservedAt, providerStatus)
        SELECT id, raffleId, number, customerName, customerPhone, paymentExternalId,
          ${charge.id}, paymentAmountCents, createdAt, ${charge.status}
        FROM raffleEntries WHERE raffleId = ${Number(batch.raffleId)} AND id IN (${inIds})
          AND paymentExternalId = ${batch.externalId}
      `);
      const [result] = await tx.execute(sql`
        DELETE FROM raffleEntries WHERE raffleId = ${Number(batch.raffleId)} AND id IN (${inIds})
          AND paymentExternalId = ${batch.externalId} AND paymentStatus = 'pending'
          AND paymentProofUrl IS NULL AND paymentProofMimeType IS NULL
      `);
      if (Number((result as unknown as { affectedRows?: number }).affectedRows) !== ids.length) throw new Error("validra_batch_partial_release");
      await tx.execute(sql`
        UPDATE rafflePaymentBatches SET chargeId = ${charge.id}, state = 'released',
          providerStatus = ${charge.status}, checkedAt = CURRENT_TIMESTAMP WHERE externalId = ${batch.externalId}
      `);
      return "released" as const;
    } else {
      await tx.execute(sql`
        UPDATE raffleEntries SET paymentChargeId = ${charge.id}, paymentCheckedAt = CURRENT_TIMESTAMP
        WHERE raffleId = ${Number(batch.raffleId)} AND id IN (${inIds})
          AND paymentExternalId = ${batch.externalId} AND paymentStatus = 'pending'
      `);
    }
    await tx.execute(sql`
      UPDATE rafflePaymentBatches SET chargeId = ${charge.id}, state = ${paid ? "paid" : "pending"},
        providerStatus = ${charge.status.slice(0, 32)}, checkedAt = CURRENT_TIMESTAMP WHERE externalId = ${batch.externalId}
    `);
    return paid ? "paid" as const : "pending" as const;
  }, { isolationLevel: "read committed" });
}

export async function startRaffleBatchPayment(input: { entryIds: number[]; cpToken: string; phone: string }) {
  const ids = normalizedRaffleBatchIds(input.entryIds);
  const { db, row, identity } = await loadOwnedEntry(ids[0], input.cpToken, input.phone);
  if (row.rafflePaymentMethod !== "automatic" && !row.paymentExternalId?.startsWith("raffle_batch_")) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Novos pagamentos conjuntos somente no PIX automático." });
  }
  const phone = phoneKey(identity.phone);
  const raffleId = Number(row.raffleId);
  let batch: RaffleBatch;
  let created = false;
  if (row.paymentExternalId?.startsWith("raffle_batch_")) {
    batch = await loadRaffleBatch(db, row.paymentExternalId);
    assertOwnedBatch(batch, raffleId, phone, ids);
  } else {
    if (row.paymentExternalId || row.paymentStatus !== "pending" || row.raffleStatus !== "open" ||
        Number(row.raffleAutomaticPaymentAuthorized) !== 1) {
      throw new TRPCError({ code: "CONFLICT", message: "A reserva não está disponível para um novo pagamento conjunto." });
    }
    const readiness = await getRaffleAutomaticPaymentReadiness();
    if (!readiness.ready) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "ValidraPay indisponível para novas cobranças." });
    const result = await db.transaction(async tx => {
      const [raffleRows] = await tx.execute(sql`
        SELECT status, autoDrawState, paymentMethod, automaticPaymentAuthorized FROM raffles WHERE id = ${raffleId} LIMIT 1 FOR UPDATE
      `);
      const raffle = (raffleRows as unknown as Array<{
        status: string; autoDrawState: string; paymentMethod: string; automaticPaymentAuthorized: number | string;
      }>)[0];
      if (!raffle || raffle.status !== "open" || raffle.autoDrawState === "processing" || raffle.paymentMethod !== "automatic" ||
          Number(raffle.automaticPaymentAuthorized) !== 1) throw new TRPCError({ code: "CONFLICT", message: "Sorteio indisponível." });
      const inIds = sql.join(ids.map(id => sql`${id}`), sql`, `);
      const [entryRows] = await tx.execute(sql`
        SELECT id, customerPhone, paymentAmountCents, paymentStatus, paymentExternalId, paymentChargeId,
          manualPaymentGroupId, paymentProofUrl, paymentProofMimeType, (createdAt <= CURRENT_TIMESTAMP - INTERVAL 5 MINUTE) AS expired
        FROM raffleEntries WHERE raffleId = ${raffleId} AND id IN (${inIds}) ORDER BY id FOR UPDATE
      `);
      const entries = entryRows as unknown as BatchEntry[];
      const existingRef = entries[0]?.paymentExternalId;
      if (entries.length === ids.length && existingRef?.startsWith("raffle_batch_") &&
          entries.every(entry => entry.paymentExternalId === existingRef && phoneKey(entry.customerPhone) === phone)) {
        const [existingRows] = await tx.execute(sql`
          SELECT ${batchColumns} FROM rafflePaymentBatches WHERE externalId = ${existingRef} LIMIT 1 FOR UPDATE
        `);
        const existing = (existingRows as unknown as RaffleBatch[])[0];
        if (!existing) throw new TRPCError({ code: "CONFLICT", message: "Pagamento conjunto não encontrado." });
        assertOwnedBatch(existing, raffleId, phone, ids);
        return { batch: existing, created: false };
      }
      if (entries.length !== ids.length || entries.some(entry => phoneKey(entry.customerPhone) !== phone ||
          entry.paymentStatus !== "pending" || entry.paymentExternalId !== null || entry.paymentChargeId !== null ||
          entry.manualPaymentGroupId || entry.paymentProofUrl !== null || entry.paymentProofMimeType !== null || Number(entry.expired) !== 0)) {
        throw new TRPCError({ code: "CONFLICT", message: "Algum número não está disponível para o pagamento conjunto." });
      }
      const externalId = newRafflePaymentReference(ids[0], true);
      const amountCents = raffleBatchTotal(entries);
      const entryIdsJson = JSON.stringify(ids);
      await tx.execute(sql`
        INSERT INTO rafflePaymentBatches (externalId, raffleId, customerPhone, entryIdsJson, amountCents)
        VALUES (${externalId}, ${raffleId}, ${phone}, ${entryIdsJson}, ${amountCents})
      `);
      const [locked] = await tx.execute(sql`
        UPDATE raffleEntries SET paymentExternalId = ${externalId}
        WHERE raffleId = ${raffleId} AND id IN (${inIds}) AND paymentStatus = 'pending' AND paymentExternalId IS NULL AND manualPaymentGroupId IS NULL
      `);
      if (Number((locked as unknown as { affectedRows?: number }).affectedRows) !== ids.length) throw new Error("validra_batch_partial_reservation");
      return { batch: { externalId, raffleId, customerPhone: phone, entryIdsJson, amountCents, chargeId: null, state: "pending" as const }, created: true };
    }, { isolationLevel: "read committed" });
    batch = result.batch;
    created = result.created;
  }
  if (batch.state === "paid") return { entryId: ids[0], paymentStatus: "paid" as const, amountCents: Number(batch.amountCents),
    status: "paid", pixCopyPaste: null, qrCodePngBase64: null, expiresAt: null, reservationReleased: false };
  if (batch.state !== "pending") throw new TRPCError({ code: "CONFLICT", message: "Pagamento conjunto encerrado ou em revisão." });
  const client = new ValidraPayClient();
  // Only the request that durably created the group may initiate its charge.
  // Retries and recovery are read-only; uncertain issuance remains protected.
  const charge = created ? await client.createCharge({ externalId: batch.externalId, amountCents: Number(batch.amountCents) },
    300, `Sorteio #${raffleId} - ${ids.length} números`) : await readRaffleBatchCharge(batch, client);
  const state = await applyRaffleBatchCharge(db, batch, charge);
  return { entryId: ids[0], paymentStatus: state === "paid" ? "paid" as const : "pending" as const,
    amountCents: Number(batch.amountCents), status: charge.status, reservationReleased: state === "released",
    pixCopyPaste: state === "pending" && charge.status === "active" ? charge.pix_copy_paste : null,
    qrCodePngBase64: state === "pending" && charge.status === "active" ? charge.qr_code_png_base64 : null, expiresAt: charge.expires_at };
}

export async function confirmRaffleBatchPayment(input: { entryId: number; cpToken: string; phone: string }) {
  const { db, row, identity } = await loadOwnedEntry(input.entryId, input.cpToken, input.phone);
  if (!row.paymentExternalId?.startsWith("raffle_batch_")) throw new TRPCError({ code: "BAD_REQUEST", message: "Pagamento conjunto não iniciado." });
  const batch = await loadRaffleBatch(db, row.paymentExternalId);
  assertOwnedBatch(batch, Number(row.raffleId), identity.phone);
  if (!batchIds(batch).includes(input.entryId)) throw new TRPCError({ code: "FORBIDDEN" });
  if (batch.state === "paid") return { paid: true, status: "paid", reservationReleased: false };
  const charge = await readRaffleBatchCharge(batch, new ValidraPayClient());
  const state = await applyRaffleBatchCharge(db, batch, charge);
  return { paid: state === "paid", status: charge.status, reservationReleased: state === "released" };
}

export async function processRaffleBatchPaymentChecks(client = new ValidraPayClient()) {
  const db = await getDb();
  if (!db) throw new Error("Raffle database unavailable");
  const [rows] = await db.execute(sql`
    SELECT ${batchColumns} FROM rafflePaymentBatches
    WHERE (state = 'pending' AND (checkedAt IS NULL OR checkedAt < CURRENT_TIMESTAMP - INTERVAL 60 SECOND))
      OR (state = 'released' AND checkedAt < CURRENT_TIMESTAMP - INTERVAL 10 MINUTE)
    ORDER BY COALESCE(checkedAt, createdAt), externalId LIMIT 5
  `);
  for (const batch of rows as unknown as RaffleBatch[]) {
    try {
      const charge = await readRaffleBatchCharge(batch, client);
      await applyRaffleBatchCharge(db, batch, charge);
    } catch {
      await db.execute(sql`UPDATE rafflePaymentBatches SET checkedAt = CURRENT_TIMESTAMP
        WHERE externalId = ${batch.externalId} AND state IN ('pending','released')`);
      console.warn("[RafflePayment] Grouped payment requires reconciliation.");
    }
  }
}

export function startRafflePaymentReconciliationWorker() {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await processExpiredUnchargedRaffleReservations();
      if (validraApiConfigured()) {
        await processPendingRafflePaymentChecks();
        await checkReleasedRaffleCharges();
        await processRaffleBatchPaymentChecks();
      }
    } catch {
      console.error("[RafflePayment] Reconciliation worker temporarily unavailable.");
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void tick(), 30_000);
  timer.unref();
  void tick();
}
