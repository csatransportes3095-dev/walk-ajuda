import { randomUUID } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { sql } from "drizzle-orm";
import { validraAmount, validraChargeIsPaid, type ValidraCharge, type ValidraPayClient } from "../validraPay";
import { calculateFullInstallmentQuote, calculateInterestOnlyQuote, type InstallmentQuoteRow } from "./paymentQuote";
import type { LateFeeConfigLike } from "./lateFee";
import { readLoanPaymentMode } from "./paymentMode";

export type LoanPixPurpose = "full" | "interest";
type LoanTerms = {
  id: number; clientId: number; status: string; pixSentAt: unknown; paymentType: string;
  amount: unknown; installments: unknown; interestRate: unknown; interestOnlyEnabled?: unknown;
};
export type LoanPixQuoteInput = {
  customerId: number; loan: LoanTerms; installment: InstallmentQuoteRow & { id: number; loanId: number; proofSentAt?: unknown };
  purpose: LoanPixPurpose; clientLateFeeDisabled: boolean; config?: LateFeeConfigLike | null;
};
export type LoanPixQuote = {
  customerId: number; loanId: number; installmentId: number; purpose: LoanPixPurpose;
  amountCents: number; baseCents: number; feeCents: number; dueDate: string;
  paymentType: string; contractPrincipal: number; originalInstallments: number; interestRate: number;
  renewDays: number | null; renewalCents: number | null;
};
export const LOAN_PIX_EXPIRY_SECONDS = 300;
const QUOTE_WINDOW_MS = 330_000;

export function saoPauloLoanClock(now: Date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(now);
  const p = (type: Intl.DateTimeFormatPartTypes) => parts.find(part => part.type === type)?.value || "";
  return { today: p("year") + "-" + p("month") + "-" + p("day"), hour: Number(p("hour")), minute: Number(p("minute")) };
}

function cents(value: number) {
  const result = Math.round(value * 100);
  if (!Number.isSafeInteger(result) || result < 0) throw new Error("loan_pix_invalid_amount");
  return result;
}

function dateOnly(value: unknown) {
  const date = typeof value === "string" ? value.slice(0, 10) : new Date(value as Date).toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("loan_pix_invalid_due_date");
  return date;
}

export function quoteLoanPix(input: LoanPixQuoteInput, now: Date): LoanPixQuote {
  const { loan, installment, purpose, customerId } = input;
  for (const id of [customerId, Number(loan.id), Number(installment.id)]) {
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error("loan_pix_invalid_identity");
  }
  if (Number(installment.loanId) !== Number(loan.id) || !loan.pixSentAt ||
      !["aprovado", "aguardando_pagamento", "em_analise"].includes(loan.status) ||
      !["pendente", "atrasado"].includes(String(installment.status)) || installment.proofSentAt) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Parcela indisponível para uma nova cobrança." });
  }
  const dueDate = dateOnly(installment.dueDate);
  const clock = saoPauloLoanClock(now);
  const contractPrincipal = Number(loan.amount);
  const originalInstallments = Number(loan.installments);
  const interestRate = Number(loan.interestRate);
  if (!Number.isFinite(contractPrincipal) || contractPrincipal <= 0 ||
      !Number.isSafeInteger(originalInstallments) || originalInstallments < 1 ||
      !Number.isFinite(interestRate) || interestRate < 0) throw new Error("loan_pix_invalid_contract");
  let amountCents: number, baseCents: number, feeCents: number;
  let renewDays: number | null = null, renewalCents: number | null = null;
  if (purpose === "interest") {
    if (Number(loan.interestOnlyEnabled) !== 1 || installment.status !== "pendente" ||
        !["mensal", "semanal", "quinzenal"].includes(loan.paymentType)) {
      throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Pagamento somente dos juros não autorizado para esta parcela." });
    }
    const q = calculateInterestOnlyQuote({ loanPrincipal: contractPrincipal, totalInstallments: originalInstallments,
      interestRate, storedFee: Number(installment.feeApplied || 0), dueDate, today: clock.today, paymentType: loan.paymentType });
    amountCents = cents(q.totalJuros); baseCents = cents(q.interestOnPrincipal); feeCents = cents(q.feeApplied);
    renewDays = q.renewDays; renewalCents = cents(q.newInstAmount);
  } else {
    const q = calculateFullInstallmentQuote({ installment, paymentType: loan.paymentType,
      clientLateFeeDisabled: input.clientLateFeeDisabled, config: input.config, clock });
    amountCents = cents(q.amountWithFee); baseCents = cents(q.baseAmount); feeCents = cents(q.effectiveFee);
  }
  if (amountCents !== baseCents + feeCents) throw new Error("loan_pix_inconsistent_saved_amount");
  validraAmount(amountCents);
  return { customerId, loanId: Number(loan.id), installmentId: Number(installment.id), purpose,
    amountCents, baseCents, feeCents, dueDate, paymentType: loan.paymentType,
    contractPrincipal, originalInstallments, interestRate, renewDays, renewalCents };
}

export function sameLoanPixQuote(a: LoanPixQuote, b: LoanPixQuote) {
  return JSON.stringify(a) === JSON.stringify(b);
}

// A five-minute provider charge must not straddle a price change. An extra
// 30 seconds covers request latency; no rounding or rate rule is changed.
export function buildLoanPixReservation(input: LoanPixQuoteInput, now: Date) {
  const quote = quoteLoanPix(input, now);
  const validUntil = new Date(now.getTime() + QUOTE_WINDOW_MS);
  if (!sameLoanPixQuote(quote, quoteLoanPix(input, validUntil))) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "O valor da parcela está prestes a mudar. Gere o PIX após a próxima faixa de horário." });
  }
  return { quote, validUntil: validUntil.toISOString() };
}

export type LoanPixState = "reserved" | "posting" | "pending" | "awaiting_settlement" | "review" | "settled" | "released";
export type LoanPixAttempt = {
  externalId: string; quote: LoanPixQuote; validUntil: string;
  chargeId: string | null; state: LoanPixState;
  reservedAt: string;
};
type Provider = Pick<ValidraPayClient, "createCharge" | "getCharge" | "getChargeByExternalId">;

export async function ensureLoanPixAttemptStorage(db: any) {
  await db.execute(sql`CREATE TABLE IF NOT EXISTS loan_pix_attempts (
    external_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    customer_id INT NOT NULL,
    loan_id INT NOT NULL,
    installment_id INT NOT NULL,
    active_installment_id INT UNIQUE,
    purpose VARCHAR(16) NOT NULL,
    amount_cents BIGINT UNSIGNED NOT NULL,
    snapshot_json TEXT NOT NULL,
    reserved_at VARCHAR(30) NOT NULL,
    valid_until VARCHAR(30) NOT NULL,
    charge_id VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin UNIQUE,
    state VARCHAR(24) NOT NULL DEFAULT 'reserved',
    paid_end_to_end_id VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin UNIQUE,
    provider_paid_at VARCHAR(40),
    review_reason VARCHAR(80),
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    INDEX idx_loan_pix_recovery (state, updated_at),
    INDEX idx_loan_pix_history (loan_id, installment_id)
  ) ENGINE=InnoDB`);
}

function toAttempt(row: any): LoanPixAttempt {
  const quote = JSON.parse(String(row.snapshot_json)) as LoanPixQuote;
  if (quote.customerId !== Number(row.customer_id) || quote.loanId !== Number(row.loan_id) ||
      quote.installmentId !== Number(row.installment_id) || quote.purpose !== row.purpose ||
      quote.amountCents !== Number(row.amount_cents)) throw new Error("loan_pix_snapshot_mismatch");
  return { externalId: String(row.external_id), quote, validUntil: String(row.valid_until),
    chargeId: row.charge_id == null ? null : String(row.charge_id), state: row.state, reservedAt: String(row.reserved_at) };
}

export async function readLoanPixAttempt(db: any, externalId: string): Promise<LoanPixAttempt> {
  const [rows] = await db.execute(sql`SELECT * FROM loan_pix_attempts WHERE external_id=${externalId}`);
  if (!rows.length) throw new Error("loan_pix_attempt_missing");
  return toAttempt(rows[0]);
}

export async function readActiveLoanPixAttempt(db: any, installmentId: number): Promise<LoanPixAttempt | null> {
  const [rows] = await db.execute(sql`SELECT * FROM loan_pix_attempts WHERE active_installment_id=${installmentId}`);
  return rows.length ? toAttempt(rows[0]) : null;
}

/** Called under the existing contract/installment transaction; no provider I/O here. */
export async function reserveLoanPixAttempt(tx: any, input: { quote: LoanPixQuote; validUntil: string }, now: Date) {
  const q = input.quote;
  validraAmount(q.amountCents);
  const externalId = "loan_" + randomUUID().replace(/-/g, "");
  await tx.execute(sql`INSERT INTO loan_pix_attempts
    (external_id, customer_id, loan_id, installment_id, active_installment_id, purpose, amount_cents, snapshot_json, reserved_at, valid_until)
    VALUES (${externalId}, ${q.customerId}, ${q.loanId}, ${q.installmentId}, ${q.installmentId}, ${q.purpose},
      ${q.amountCents}, ${JSON.stringify(q)}, ${now.toISOString()}, ${input.validUntil})
    ON DUPLICATE KEY UPDATE external_id=external_id`);
  const attempt = await readActiveLoanPixAttempt(tx, q.installmentId);
  if (!attempt || !sameLoanPixQuote(attempt.quote, q)) {
    throw new TRPCError({ code: "CONFLICT", message: "Existe uma cobrança anterior nesta parcela. Aguarde a conciliação." });
  }
  return attempt;
}

function strictProviderDate(value: string | null | undefined) {
  if (!value || !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return NaN;
  return Date.parse(value);
}

export function verifiedUnpaidLoanPixTerminal(attempt: LoanPixAttempt, charge: ValidraCharge, now: Date): boolean {
  if (charge.external_id !== attempt.externalId || charge.amount !== validraAmount(attempt.quote.amountCents) ||
      (attempt.chargeId && attempt.chargeId !== charge.id) || !["expired","cancelled"].includes(charge.status) ||
      charge.payment !== null || charge.amount_refunded !== "0.00" ||
      charge.paid_after_expiration || charge.paid_after_cancellation) return false;
  const expiry = strictProviderDate(charge.expires_at);
  const start = strictProviderDate(attempt.reservedAt), limit = strictProviderDate(attempt.validUntil);
  if (!Number.isFinite(expiry) || !Number.isFinite(start) || !Number.isFinite(limit) ||
      !Number.isFinite(now.getTime()) || limit <= start || expiry <= start) return false;
  // The quote window limits presentation and settlement, not release of a
  // proven terminal unpaid charge. The provider may allocate a later expiry.
  // Never reuse its QR: wait until the bank's own expiry has passed.
  if (charge.status === "expired") return expiry <= now.getTime();
  // Keep the existing cancellation policy unchanged.
  return expiry <= limit;
}

export function assessLoanPixCharge(attempt: LoanPixAttempt, charge: ValidraCharge, now: Date) {
  if (charge.external_id !== attempt.externalId || charge.amount !== validraAmount(attempt.quote.amountCents) ||
      (attempt.chargeId && attempt.chargeId !== charge.id)) return { state: "review" as const, reason: "provider_binding_mismatch" };
  if (verifiedUnpaidLoanPixTerminal(attempt, charge, now)) return { state: "released" as const, reason: null };
  const expiry = strictProviderDate(charge.expires_at);
  const limit = Date.parse(attempt.validUntil);
  const start = Date.parse(attempt.reservedAt);
  if (!Number.isFinite(expiry) || !Number.isFinite(limit) || !Number.isFinite(start) || expiry > limit || expiry <= start) {
    return { state: "review" as const, reason: "provider_expiry_mismatch" };
  }
  if (validraChargeIsPaid(charge, { externalId: attempt.externalId, amountCents: attempt.quote.amountCents })) {
    const paid = strictProviderDate(charge.payment?.paid_at);
    if (!Number.isFinite(paid) || paid < start || paid > expiry || paid > now.getTime() + 30_000) {
      return { state: "review" as const, reason: "provider_paid_time_mismatch" };
    }
    return { state: "awaiting_settlement" as const, reason: null };
  }
  const noPayment = charge.payment === null && charge.amount_refunded === "0.00" &&
    !charge.paid_after_expiration && !charge.paid_after_cancellation;
  // ValidraPay production returns "active" for an issued, unpaid PIX.
  // Normalize only these known payable statuses to the internal pending state.
  if (noPayment && ["active", "pending"].includes(charge.status)) {
    if (expiry > now.getTime() && charge.pix_copy_paste?.trim()) {
      return { state: "pending" as const, reason: null };
    }
    // A provider can allocate a charge before returning its PIX payload,
    // or still report pending after the local countdown has ended.
    // Retain the reference; never POST again or display an expired QR.
    return { state: "posting" as const, reason: expiry > now.getTime()
      ? "provider_pix_not_ready" : "provider_terminal_not_confirmed" };
  }
  if (noPayment && expiry > now.getTime() &&
      !["expired","cancelled","canceled","paid","refunded","partially_refunded","failed","disputed","chargeback"].includes(charge.status)) {
    // An unfamiliar unpaid status is only permission to read the same
    // reference, not permission to present a QR or settle the loan.
    return { state: "posting" as const, reason: "provider_pix_not_ready" };
  }
  return { state: "review" as const, reason: noPayment ? "provider_status_requires_review" : "provider_payment_requires_review" };
}

/** A network failure never authorizes a second POST. Later calls use the same external ID. */
export async function fetchOrCreateLoanPixCharge(db: any, externalId: string, provider: Provider, now = new Date(), allowCreate = true) {
  let attempt = await readLoanPixAttempt(db, externalId);
  // Automatic recovery is strictly read-only at the bank: never claim POST permission.
  if (!allowCreate && attempt.state === "reserved") return { attempt, charge: null };
  if (["settled", "review", "awaiting_settlement", "released"].includes(attempt.state)) return { attempt, charge: null };
  if (attempt.state === "reserved" && now.getTime() + LOAN_PIX_EXPIRY_SECONDS * 1000 > Date.parse(attempt.validUntil)) {
    await db.execute(sql`UPDATE loan_pix_attempts SET state='released',active_installment_id=NULL,review_reason='quote_expired_before_post' WHERE external_id=${externalId} AND state='reserved'`);
    return { attempt: await readLoanPixAttempt(db, externalId), charge: null };
  }
  // Serialize permission to POST against the same setting row updated by the ADM.
  // Never hold the transaction open while contacting the bank. A POST already
  // authorized before the switch is in flight, and must still be reconciled.
  const claimed = allowCreate ? await db.transaction(async (tx:any) => {
    const mode = await readLoanPaymentMode(tx,true);
    if (mode !== "automatic") {
      // Only reservations that have never obtained POST permission may be released.
      await tx.execute(sql`UPDATE loan_pix_attempts SET state='released',active_installment_id=NULL,
        review_reason='manual_mode_before_post' WHERE external_id=${externalId} AND state='reserved' AND charge_id IS NULL`);
      return false;
    }
    const [claim] = await tx.execute(sql`UPDATE loan_pix_attempts SET state='posting'
      WHERE external_id=${externalId} AND state='reserved'`);
    return Number(claim.affectedRows) === 1;
  },{isolationLevel:"read committed"}) : false;
  if (!claimed) {
    attempt = await readLoanPixAttempt(db, externalId);
    if (["settled","review","awaiting_settlement","released","reserved"].includes(attempt.state)) return { attempt, charge:null };
  }
  const binding = { externalId, amountCents: attempt.quote.amountCents };
  let charge = claimed
    ? await provider.createCharge(binding, LOAN_PIX_EXPIRY_SECONDS)
    : attempt.chargeId
      ? await provider.getCharge({ ...binding, chargeId: attempt.chargeId })
      : await provider.getChargeByExternalId(binding);
  attempt = await readLoanPixAttempt(db, externalId);
  let assessment = assessLoanPixCharge(attempt, charge, new Date(Math.max(now.getTime(), Date.now())));
  // Log only bounded status/booleans, never the code, credentials or payer.
  if (assessment.state !== "pending" && assessment.state !== "awaiting_settlement" && assessment.state !== "released") {
    console.warn("[LoanPix] bank response", {
      status:/^[a-z_]{1,40}$/i.test(charge.status)?charge.status:"unknown",
      hasPix:Boolean(charge.pix_copy_paste?.trim()),hasPayment:charge.payment!==null,reason:assessment.reason,
    });
  }
  if (assessment.state === "posting") {
    // Persist the bank ID before another network call. Only GET is retried.
    await db.execute(sql`UPDATE loan_pix_attempts SET charge_id=${charge.id},state='posting',review_reason=${assessment.reason}
      WHERE external_id=${externalId} AND (charge_id IS NULL OR charge_id=${charge.id}) AND state IN ('posting','pending')`);
    for (const delay of [300, 700]) {
      if (assessment.state !== "posting" || assessment.reason !== "provider_pix_not_ready") break;
      await new Promise(resolve=>setTimeout(resolve,delay));
      attempt=await readLoanPixAttempt(db,externalId);
      if (!["posting","pending"].includes(attempt.state)) return {attempt,charge:null};
      if (attempt.chargeId!==charge.id) return {attempt,charge:null};
      try {
        charge=await provider.getCharge({...binding,chargeId:charge.id});
      } catch { break; } // worker or customer resume reads the same ID
      assessment=assessLoanPixCharge(attempt,charge,new Date(Math.max(now.getTime(),Date.now())));
    }
  }
  // A mismatch never binds an unrelated charge to this attempt.
  if (assessment.reason === "provider_binding_mismatch") {
    await db.execute(sql`UPDATE loan_pix_attempts SET state='review',review_reason=${assessment.reason}
      WHERE external_id=${externalId} AND state IN ('posting','pending')`);
    return { attempt: await readLoanPixAttempt(db, externalId), charge: null };
  }
  // Release posted charges only through reconciliation, under the installment lock.
  const nextState = assessment.state === "released" ? "pending" : assessment.state;
  await db.execute(sql`UPDATE loan_pix_attempts SET charge_id=${charge.id},state=${nextState},review_reason=${assessment.reason}
    WHERE external_id=${externalId} AND (charge_id IS NULL OR charge_id=${charge.id}) AND state IN ('posting','pending')`);
  const current = await readLoanPixAttempt(db, externalId);
  return { attempt: current, charge: current.state === "pending" && assessment.state === "pending" ? charge : null,
    terminalUnpaid: current.state === "pending" && assessment.state === "released" };
}
