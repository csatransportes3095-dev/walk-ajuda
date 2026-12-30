import { TRPCError } from "@trpc/server";
import { createHash } from "node:crypto";
import { assertNoUnresolvedLoanBankPayment } from "./paymentHistoryGuard";
import { sql } from "drizzle-orm";
import { validraAmount, type ValidraPayClient, type ValidraCharge } from "../validraPay";
import { ensureLoanPixAttemptStorage, readLoanPixAttempt, sameLoanPixQuote, verifiedUnpaidLoanPixTerminal, type LoanPixAttempt } from "./validraPayments";

type BankReader = Pick<ValidraPayClient, "getCharge" | "getChargeByExternalId">;
type Evidence = { attempt: LoanPixAttempt; charge: ValidraCharge };
export type ManualBankObservation = { externalId: string; status: string; money: boolean | null; localState: string; chargeId: string | null; reviewReason: string | null };
export type VerifiedExternalReceipt = { reference: string; confirmed: true };
type ArchiveKind = "loan" | "client";
async function rows(db: any, query: ReturnType<typeof sql>): Promise<any[]> {
  return (await db.execute(query))[0];
}


/** Read-only ADM filter. Interest-only settlements are received payments too;
 * their renewed installments are not payments until independently settled. */
export async function readLoanIdsPaidOnBrazilDate(db:any,today:string):Promise<Set<number>> {
  const paidRows=await rows(db,sql`
    SELECT DISTINCT loanId FROM loanInstallments
    WHERE status IN ('pago','pago_juros')
      AND DATE(CONVERT_TZ(paidAt, '+00:00', '-03:00'))=${today}
  `);
  return new Set(paidRows.map(row=>Number(row.loanId)));
}

const noBankEvidence = sql`p.paid_end_to_end_id IS NULL AND p.provider_paid_at IS NULL`;
const reconcilable = sql`(p.state IN ('posting','pending') OR
  (p.state='review' AND p.review_reason IN ('provider_status_requires_review','provider_expiry_mismatch')))`;
const unresolved = sql`(p.active_installment_id IS NOT NULL OR
  p.state IN ('reserved','posting','pending','awaiting_settlement','review') OR
  p.review_reason IN ('bank_activity_after_release','bank_activity_after_settlement'))`;

/** Read-only bank preflight. A missing response, active charge, money evidence,
 * or unknown state is never permission to release a charge. No POST or refund. */
export async function collectManualLoanPixEvidence(db: any, installmentId: number, provider: BankReader, observations?: ManualBankObservation[]): Promise<Evidence[]> {
  const filter = observations ? unresolved : sql`p.active_installment_id=p.installment_id AND ${noBankEvidence} AND ${reconcilable}`;
  const candidates = await rows(db, sql`SELECT p.external_id,p.state,p.charge_id,p.review_reason FROM loan_pix_attempts p
    WHERE p.installment_id=${installmentId} AND ${filter} AND p.state<>'reserved'`);
  const evidence: Evidence[] = [];
  for (const candidate of candidates) {
    const local = {localState:String(candidate.state),chargeId:candidate.charge_id==null?null:String(candidate.charge_id),reviewReason:candidate.review_reason==null?null:String(candidate.review_reason)};
    try {
      const attempt = await readLoanPixAttempt(db, String(candidate.external_id));
      if (!observations && !["posting","pending","review"].includes(attempt.state)) continue;
      const binding = { externalId: attempt.externalId, amountCents: attempt.quote.amountCents };
      const charge = attempt.chargeId
        ? await provider.getCharge({ ...binding, chargeId: attempt.chargeId })
        : await provider.getChargeByExternalId(binding);
      const mismatch = charge.external_id !== attempt.externalId || charge.amount !== validraAmount(attempt.quote.amountCents) || Boolean(attempt.chargeId && charge.id !== attempt.chargeId);
      if (mismatch) { observations?.push({ ...local, externalId:attempt.externalId,status:"divergencia",money:null }); continue; }
      const money = charge.payment !== null || charge.amount_refunded !== "0.00" || Boolean(charge.paid_after_expiration || charge.paid_after_cancellation) || ["paid","refunded","partially_refunded","disputed","chargeback"].includes(charge.status);
      observations?.push({ ...local, externalId: attempt.externalId, status: /^[a-zA-Z_]{1,40}$/.test(charge.status) ? charge.status : "unknown", money });
      if (verifiedUnpaidLoanPixTerminal(attempt, charge, new Date())) evidence.push({ attempt, charge });
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      const status = /validra_charge_mismatch|loan_pix_snapshot_mismatch|invalid_charge_response/.test(message) ? "divergencia" : "indisponivel";
      observations?.push({ ...local, externalId: String(candidate.external_id), status, money: null });
      // The ordinary guard stays closed if a bank observation cannot be verified.
    }
  }
  return evidence;
}

/** Call inside the existing contract/installment transaction, immediately before
 * the unresolved-payment guard. CAS against the current immutable reference and
 * state; never overwrite a concurrent settlement or a newly obtained POST right. */
export async function releaseVerifiedLoanPixForManualSettlement(tx: any, installmentId: number, evidence: Evidence[]): Promise<void> {
  await tx.execute(sql`UPDATE loan_pix_attempts p
    SET state='released',active_installment_id=NULL,review_reason='manual_settlement_before_post'
    WHERE p.installment_id=${installmentId} AND p.active_installment_id=p.installment_id
      AND p.state='reserved' AND p.charge_id IS NULL AND ${noBankEvidence}`);
  for (const { attempt: before, charge } of evidence) {
    const [locked] = await rows(tx, sql`SELECT p.external_id FROM loan_pix_attempts p
      WHERE p.external_id=${before.externalId} AND p.installment_id=${installmentId}
        AND p.active_installment_id=p.installment_id AND ${noBankEvidence} AND ${reconcilable} FOR UPDATE`);
    if (!locked) continue;
    const current = await readLoanPixAttempt(tx, before.externalId);
    if (current.chargeId !== before.chargeId || current.state !== before.state ||
        current.reservedAt !== before.reservedAt || current.validUntil !== before.validUntil ||
        !sameLoanPixQuote(current.quote, before.quote) ||
        !verifiedUnpaidLoanPixTerminal(current, charge, new Date())) continue;
    await tx.execute(sql`UPDATE loan_pix_attempts p
      SET charge_id=${charge.id},state='released',active_installment_id=NULL,review_reason='verified_unpaid_before_manual'
      WHERE p.external_id=${before.externalId} AND p.installment_id=${installmentId}
        AND p.state=${before.state} AND p.active_installment_id=p.installment_id
        AND ${noBankEvidence} AND ${reconcilable}`);
  }
}

export function loanPaymentReferenceHash(reference:string):string {
  return createHash("sha256").update(reference.normalize("NFKC").trim().toUpperCase().replace(/\s+/g,"")).digest("hex");
}

// A unique shared claim serializes the same receipt reference across contracts and
// across the external/manual and automatic bank settlement paths.
export async function claimLoanPaymentReference(tx:any, reference:string, kind:"external"|"bank", owner:string):Promise<boolean> {
  const hash=loanPaymentReferenceHash(reference);
  await tx.execute(sql`INSERT INTO loan_payment_reference_claims(reference_hash,source_kind,source_id) VALUES(${hash},${kind},${owner}) ON DUPLICATE KEY UPDATE reference_hash=reference_hash`);
  const [row]=await rows(tx,sql`SELECT source_kind,source_id FROM loan_payment_reference_claims WHERE reference_hash=${hash} FOR UPDATE`);
  return row?.source_kind===kind && row?.source_id===owner;
}

export async function ensureExternalLoanReceiptStorage(db: any): Promise<void> {
  await db.execute(sql`CREATE TABLE IF NOT EXISTS loan_payment_reference_claims (
    reference_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    source_kind VARCHAR(10) NOT NULL, source_id VARCHAR(64) NOT NULL,
    claimed_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
  ) ENGINE=InnoDB`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS loan_admin_external_receipts (
    installment_id INT PRIMARY KEY, loan_id INT NOT NULL, reference_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
    receipt_reference VARCHAR(128) NOT NULL, amount DECIMAL(14,2) NOT NULL, actor VARCHAR(100) NOT NULL,
    bank_observations TEXT NOT NULL, recorded_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
  ) ENGINE=InnoDB`);
}

/** Explicit ADM attestation of an independent receipt, never a bank settlement.
 * Preserve unresolved bank references: subsequent bank receipts require review. */
export async function assertOrRecordExternalLoanReceipt(tx: any, installmentId: number, loanId: number, amount: number, actor: string, receipt: VerifiedExternalReceipt | undefined, observations: ManualBankObservation[]): Promise<void> {
  if (!receipt) {
    try { await assertNoUnresolvedLoanBankPayment(tx, installmentId); }
    catch (error) {
      if (!(error instanceof TRPCError) || error.code !== "CONFLICT") throw error;
      const detail = observations.map(o => o.status).slice(0,3).join(", ") || "pendência local sem confirmação bancária";
      throw new TRPCError({code:"CONFLICT",message:"PIX anterior em conciliação ("+detail+"). Confira o banco. Se recebeu por fora e conferiu o extrato, use Recebimento externo confirmado."});
    }
    return;
  }
  const reference = receipt.reference.normalize("NFKC").trim();
  if (receipt.confirmed !== true || reference.length < 6 || reference.length > 128 || !Number.isFinite(amount) || amount <= 0)
    throw new TRPCError({code:"BAD_REQUEST",message:"Informe a referência real do recebimento externo e confirme a conferência."});
  const locked = await rows(tx, sql`SELECT p.external_id,p.state,p.charge_id,p.review_reason,p.paid_end_to_end_id,p.provider_paid_at,COALESCE((${unresolved}),0) AS unresolved
    FROM loan_pix_attempts p WHERE p.installment_id=${installmentId} FOR UPDATE`);
  const safeReviewReasons = new Set(["provider_status_requires_review","provider_pix_not_ready","provider_terminal_not_confirmed"]);
  const unsafe = locked.some(p => p.paid_end_to_end_id != null || p.provider_paid_at != null ||
    ["settled","awaiting_settlement"].includes(p.state) ||
    ["bank_activity_after_release","bank_activity_after_settlement"].includes(p.review_reason) ||
    (p.state === "review" && !safeReviewReasons.has(p.review_reason)));
  if (unsafe || observations.some(o => o.money || o.status === "divergencia"))
    throw new TRPCError({code:"CONFLICT",message:"Existe evidência de movimentação bancária ou divergência financeira. Confira a cobrança na conciliação antes de registrar outro recebimento."});
  const seen = new Map(observations.map(o => [o.externalId,o]));
  if (locked.some(p => {
    if (Number(p.unresolved) !== 1) return false;
    const observation = seen.get(String(p.external_id));
    return !observation || observation.localState !== p.state || observation.chargeId !== (p.charge_id ?? null) || observation.reviewReason !== (p.review_reason ?? null);
  }))
    throw new TRPCError({code:"CONFLICT",message:"Uma cobrança mudou durante a conferência. Tente novamente; nenhum pagamento foi registrado."});
  const normalized = reference.toUpperCase().replace(/\s+/g,"");
  if (normalized.length < 6) throw new TRPCError({code:"BAD_REQUEST",message:"Referência de recebimento inválida."});
  const hash = loanPaymentReferenceHash(reference);
  const [existing] = await rows(tx, sql`SELECT installment_id FROM loan_admin_external_receipts WHERE installment_id=${installmentId} OR reference_hash=${hash} LIMIT 1 FOR UPDATE`);
  if (existing) throw new TRPCError({code:"CONFLICT",message:"Já existe um recebimento externo com esta referência ou nesta parcela. Confira o histórico."});
  const [bankDuplicate] = await rows(tx, sql`SELECT external_id FROM loan_pix_attempts WHERE UPPER(paid_end_to_end_id)=${normalized} LIMIT 1`);
  if (bankDuplicate) throw new TRPCError({code:"CONFLICT",message:"Referência já utilizada em pagamento bancário."});
  if (!await claimLoanPaymentReference(tx, reference, "external", String(installmentId))) throw new TRPCError({code:"CONFLICT",message:"Referência já utilizada em outro recebimento."});
  await tx.execute(sql`INSERT INTO loan_admin_external_receipts(installment_id,loan_id,reference_hash,receipt_reference,amount,actor,bank_observations)
    VALUES(${installmentId},${loanId},${hash},${reference},${amount.toFixed(2)},${actor.slice(0,100)},${JSON.stringify(observations)})
    ON DUPLICATE KEY UPDATE installment_id=installment_id`);
  const [saved] = await rows(tx, sql`SELECT installment_id,reference_hash FROM loan_admin_external_receipts WHERE installment_id=${installmentId} FOR UPDATE`);
  if (!saved || saved.reference_hash !== hash)
    throw new TRPCError({code:"CONFLICT",message:"Esta referência de pagamento já está registrada ou a parcela possui outro recebimento externo."});
}

export async function ensureLoanAdminArchiveStorage(db: any): Promise<void> {
  await ensureLoanPixAttemptStorage(db);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS loan_admin_archives (
    entity_kind VARCHAR(10) NOT NULL, entity_id INT NOT NULL,
    archived_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    archived_by VARCHAR(100) NOT NULL, restored_at DATETIME(3) NULL, restored_by VARCHAR(100) NULL,
    PRIMARY KEY (entity_kind,entity_id)
  ) ENGINE=InnoDB`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS loan_admin_closures (
    loan_id INT PRIMARY KEY, previous_status VARCHAR(32) NOT NULL, closed_status VARCHAR(32) NOT NULL,
    reason VARCHAR(500) NOT NULL, closed_by VARCHAR(100) NOT NULL, closed_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
  ) ENGINE=InnoDB`);
}

// Archived contracts must remain terminal. If a later action reopens a contract,
// its operational visibility is restored, even before an administrator unarchives it.
const terminal = sql`(l.status IN ('cancelado','reprovado') OR
  (l.status='pago' AND EXISTS (SELECT 1 FROM loanInstallments li WHERE li.loanId=l.id)
   AND NOT EXISTS (SELECT 1 FROM loanInstallments li WHERE li.loanId=l.id AND
    (li.status IS NULL OR li.status NOT IN ('pago','pago_juros')))))`;
const safeLoan = sql`${terminal} AND (NOT EXISTS
  (SELECT 1 FROM loan_pix_attempts p WHERE p.loan_id=l.id AND ${unresolved}) OR EXISTS
  (SELECT 1 FROM loan_admin_closures c WHERE c.loan_id=l.id AND c.closed_status=l.status))`;
const safeClient = sql`NOT EXISTS (SELECT 1 FROM loans l WHERE l.clientId=lc.id AND NOT (${safeLoan}))
  AND NOT EXISTS (SELECT 1 FROM loan_pix_attempts p JOIN loans l ON l.id=p.loan_id WHERE l.clientId=lc.id AND ${unresolved})`;

/** Stop collection without inventing a payment or deleting a bank reference. */
export async function closeLoanAdminEntity(db: any, id: number, actor: string, reason: string, archive: boolean) {
  if (!Number.isSafeInteger(id) || id <= 0 || reason.trim().length < 6 || reason.trim().length > 500)
    throw new TRPCError({code:"BAD_REQUEST",message:"Informe o motivo do encerramento administrativo."});
  await ensureLoanAdminArchiveStorage(db);
  return db.transaction(async (tx: any) => {
    const [loan] = await rows(tx, sql`SELECT id,status FROM loans WHERE id=${id} FOR UPDATE`);
    if (!loan) throw new TRPCError({code:"NOT_FOUND",message:"Empréstimo não encontrado."});
    await rows(tx, sql`SELECT id FROM loanInstallments WHERE loanId=${id} ORDER BY id FOR UPDATE`);
    const [alreadyTerminal] = await rows(tx, sql`SELECT l.id FROM loans l WHERE l.id=${id} AND ${terminal}`);
    const status = alreadyTerminal ? String(loan.status) : "cancelado";
    // Revoke only reservations that never obtained permission to issue a PIX.
    await tx.execute(sql`UPDATE loan_pix_attempts p SET state='released',active_installment_id=NULL,review_reason='admin_closed_before_post'
      WHERE p.loan_id=${id} AND p.state='reserved' AND p.charge_id IS NULL AND ${noBankEvidence}`);
    if (status !== loan.status) await tx.execute(sql`UPDATE loans SET status=${status},updatedAt=NOW() WHERE id=${id}`);
    await tx.execute(sql`INSERT INTO loan_admin_closures(loan_id,previous_status,closed_status,reason,closed_by)
      VALUES(${id},${String(loan.status)},${status},${reason.trim()},${actor.slice(0,100)})
      ON DUPLICATE KEY UPDATE closed_status=VALUES(closed_status),reason=VALUES(reason),closed_by=VALUES(closed_by),closed_at=NOW(3)`);
    if (archive) await tx.execute(sql`INSERT INTO loan_admin_archives(entity_kind,entity_id,archived_by) VALUES('loan',${id},${actor.slice(0,100)})
      ON DUPLICATE KEY UPDATE archived_at=IF(restored_at IS NULL,archived_at,NOW(3)),archived_by=IF(restored_at IS NULL,archived_by,VALUES(archived_by)),restored_by=NULL,restored_at=NULL`);
    const [pending] = await rows(tx, sql`SELECT COUNT(*) AS cnt FROM loan_pix_attempts p WHERE p.loan_id=${id} AND ${unresolved}`);
    return {ok:true,archived:archive,status,bankPending:Number(pending?.cnt||0)};
  },{isolationLevel:"read committed"});
}

export async function readLoanAdminArchiveIds(db: any, kind: ArchiveKind, entityIds?: readonly number[]): Promise<Set<number>> {
  if (entityIds?.length === 0) return new Set<number>();
  await ensureLoanAdminArchiveStorage(db);
  const scope = entityIds ? sql` AND a.entity_id IN (${sql.join(entityIds.map(id => sql`${id}`), sql`, `)})` : sql``;
  const found = kind === "loan"
    ? await rows(db, sql`SELECT a.entity_id FROM loan_admin_archives a JOIN loans l ON l.id=a.entity_id
        WHERE a.entity_kind='loan' AND a.restored_at IS NULL AND ${safeLoan}${scope}`)
    : await rows(db, sql`SELECT a.entity_id FROM loan_admin_archives a JOIN loanClients lc ON lc.id=a.entity_id
        WHERE a.entity_kind='client' AND a.restored_at IS NULL AND ${safeClient}${scope}`);
  return new Set(found.map(row => Number(row.entity_id)));
}

/** Customer visibility uses the existing ADM archive policy. Only already-owned
 * contract rows are passed here. Ordinary cancellations and paid records remain. */
export async function filterCustomerVisibleLoans<T extends { id: number | string }>(db: any, ownedLoans: readonly T[]): Promise<T[]> {
  if (!ownedLoans.length) return [];
  const ids = Array.from(new Set(ownedLoans.map(row => Number(row.id))));
  if (ids.some(id => !Number.isSafeInteger(id) || id <= 0)) throw new Error("invalid_owned_loan_id");
  const archived = await readLoanAdminArchiveIds(db, "loan", ids);
  return ownedLoans.filter(row => !archived.has(Number(row.id)));
}

export async function archiveLoanAdminEntity(db: any, kind: ArchiveKind, id: number, actor: string) {
  if (!Number.isSafeInteger(id) || id <= 0) throw new TRPCError({ code:"BAD_REQUEST" });
  await ensureLoanAdminArchiveStorage(db);
  return db.transaction(async (tx: any) => {
    if (kind === "loan") {
      if (!(await rows(tx, sql`SELECT id FROM loans WHERE id=${id} FOR UPDATE`)).length)
        throw new TRPCError({ code:"NOT_FOUND", message:"Empréstimo não encontrado." });
      if (!(await rows(tx, sql`SELECT l.id FROM loans l WHERE l.id=${id} AND ${safeLoan}`)).length)
        throw new TRPCError({ code:"CONFLICT", message:"Quite ou encerre o empréstimo e resolva as cobranças bancárias pendentes antes de arquivar." });
    } else {
      if (!(await rows(tx, sql`SELECT id FROM loanClients WHERE id=${id} FOR UPDATE`)).length)
        throw new TRPCError({ code:"NOT_FOUND", message:"Cliente não encontrado." });
      await rows(tx, sql`SELECT id FROM loans WHERE clientId=${id} ORDER BY id FOR UPDATE`);
      if (!(await rows(tx, sql`SELECT lc.id FROM loanClients lc WHERE lc.id=${id} AND ${safeClient}`)).length)
        throw new TRPCError({ code:"CONFLICT", message:"Cliente possui empréstimos ou conciliações pendentes. Resolva antes de arquivar." });
    }
    await tx.execute(sql`INSERT INTO loan_admin_archives(entity_kind,entity_id,archived_by)
      VALUES(${kind},${id},${actor.slice(0,100)})
      ON DUPLICATE KEY UPDATE archived_at=IF(restored_at IS NULL,archived_at,NOW(3)),
        archived_by=IF(restored_at IS NULL,archived_by,VALUES(archived_by)),restored_by=NULL,restored_at=NULL`);
    return { ok:true, archived:true };
  }, { isolationLevel:"read committed" });
}

export async function restoreLoanAdminEntity(db: any, kind: ArchiveKind, id: number, actor: string) {
  if (!Number.isSafeInteger(id) || id <= 0) throw new TRPCError({ code:"BAD_REQUEST" });
  await ensureLoanAdminArchiveStorage(db);
  await db.execute(sql`UPDATE loan_admin_archives SET restored_at=NOW(3),restored_by=${actor.slice(0,100)}
    WHERE entity_kind=${kind} AND entity_id=${id} AND restored_at IS NULL`);
  return { ok:true };
}
