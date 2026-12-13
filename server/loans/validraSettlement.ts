import { sql } from "drizzle-orm";
import type { ValidraCharge, ValidraPayClient } from "../validraPay";
import { validraAmount } from "../validraPay";
import { withLoanPaymentTransaction } from "./paymentSettlement";
import { claimLoanPaymentReference, ensureExternalLoanReceiptStorage } from "./adminLoanOperations";
import { isSettledLoanInstallment } from "./paymentQuote";
import {
  assessLoanPixCharge, quoteLoanPix, readLoanPixAttempt, sameLoanPixQuote,
  saoPauloLoanClock, type LoanPixAttempt, type LoanPixQuoteInput,
} from "./validraPayments";

export const LOAN_BANK_PAID_BY = "ValidraPay";
type BankReader = Pick<ValidraPayClient, "getCharge" | "getChargeByExternalId">;
export type LoanPixSettlementHooks = {
  // Must resolve the canonical customer from the CURRENT loan owner, not the browser.
  loadQuote: (tx: any, attempt: LoanPixAttempt, loan: any, installment: any) => Promise<LoanPixQuoteInput | null>;
  // Same transaction, no DDL, network or asynchronous side effects.
  scoreFull: (tx: any, input: { installmentId: number; loanId: number; clientId: number; dueDate: string; paidAt: Date; customerId: number }) => Promise<void>;
};
type Outcome = { status: "settled" | "pending" | "review" | "reserved" | "released"; alreadySettled?: boolean; reason?: string; newDueDate?: string };

async function rows(db: any, query: ReturnType<typeof sql>): Promise<any[]> {
  return (await db.execute(query))[0] as any[];
}

function addDays(value: unknown, days: number) {
  const day = typeof value === "string" ? value.slice(0, 10) : new Date(value as Date).toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isInteger(days) || days <= 0) throw new Error("loan_pix_invalid_renewal");
  const date = new Date(day + "T12:00:00Z");
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

async function review(tx: any, externalId: string, reason: string): Promise<Outcome> {
  await tx.execute(sql`UPDATE loan_pix_attempts SET state='review', review_reason=${reason}
    WHERE external_id=${externalId} AND state NOT IN ('settled','review')`);
  return { status: "review", reason };
}

/**
 * The provider is queried before any financial transaction. A webhook, client
 * response, or status alone can never pay an installment. Every financial write
 * (including score, receipt history and interest revenue) commits atomically.
 * A conflicting manual payment is left intact and the bank receipt is reviewed.
 */
export async function reconcileLoanPixPayment(db: any, externalId: string, provider: BankReader, hooks: LoanPixSettlementHooks, now = new Date()): Promise<Outcome> {
  const before = await readLoanPixAttempt(db, externalId);
  if (before.state === "settled") return { status: "settled", alreadySettled: true };
  if (before.state === "review") return { status: "review" };
  if (before.state === "reserved") return { status: "reserved" };
  if (before.state === "released") return { status: "released" };
  const binding = { externalId, amountCents: before.quote.amountCents };
  const charge: ValidraCharge = before.chargeId
    ? await provider.getCharge({ ...binding, chargeId: before.chargeId })
    : await provider.getChargeByExternalId(binding);
  const checkedAt = new Date(Math.max(now.getTime(), Date.now()));
  await ensureExternalLoanReceiptStorage(db);
  const assessment = assessLoanPixCharge(before, charge, checkedAt);
  return withLoanPaymentTransaction(db, before.quote.installmentId, async (tx, { loan, installment }) => {
    // Keep the lock order identical to all existing manual settlements.
    await rows(tx, sql`SELECT external_id FROM loan_pix_attempts WHERE external_id=${externalId} FOR UPDATE`);
    const attempt = await readLoanPixAttempt(tx, externalId);
    if (attempt.state === "settled") return { status: "settled", alreadySettled: true };
    if (attempt.state === "review") return { status: "review" };
    if (attempt.state === "reserved") return { status: "reserved" };
    if (attempt.state === "released") return { status: "released" };
    if (!sameLoanPixQuote(attempt.quote, before.quote)) return review(tx, externalId, "snapshot_changed");
    const currentAssessment = assessLoanPixCharge(attempt, charge, checkedAt);
    if (assessment.state === "review" || currentAssessment.state === "review") {
      return review(tx, externalId, currentAssessment.reason || assessment.reason || "provider_review");
    }
    if (currentAssessment.state === "released") {
      if (attempt.state === "awaiting_settlement") return review(tx, externalId, "terminal_after_paid_observation");
      await tx.execute(sql`UPDATE loan_pix_attempts SET charge_id=${charge.id},state='released',active_installment_id=NULL,
        review_reason=NULL WHERE external_id=${externalId} AND state IN ('posting','pending')`);
      return { status: "released" };
    }
    if (currentAssessment.state === "pending" || currentAssessment.state === "posting") {
      if (attempt.state === "awaiting_settlement") return review(tx, externalId, "unpaid_after_paid_observation");
      await tx.execute(sql`UPDATE loan_pix_attempts SET charge_id=${charge.id},state=${currentAssessment.state},review_reason=${currentAssessment.reason}
        WHERE external_id=${externalId} AND (charge_id IS NULL OR charge_id=${charge.id}) AND state IN ('posting','pending')`);
      return { status: "pending" };
    }
    const payment = charge.payment;
    if (!payment || !/^[A-Za-z0-9_-]{1,128}$/.test(payment.end_to_end_id)) {
      return review(tx, externalId, "invalid_bank_identifier");
    }
    const q = attempt.quote;
    // Unique E2E is the durable replay protection, even across different attempts.
    const duplicate = await rows(tx, sql`SELECT external_id FROM loan_pix_attempts
      WHERE paid_end_to_end_id=${payment.end_to_end_id} AND external_id<>${externalId} LIMIT 1`);
    if (duplicate.length) return review(tx, externalId, "bank_identifier_already_used");
    await tx.execute(sql`UPDATE loan_pix_attempts SET charge_id=${charge.id},
      paid_end_to_end_id=${payment.end_to_end_id}, provider_paid_at=${payment.paid_at},
      state='awaiting_settlement' WHERE external_id=${externalId}`);
    if (!await claimLoanPaymentReference(tx, payment.end_to_end_id, "bank", externalId)) return review(tx, externalId, "bank_identifier_already_used");
    if (["cancelado","reprovado"].includes(String(loan.status))) return review(tx, externalId, "contract_closed_before_bank_settlement");
    if (Number(loan.id) !== q.loanId || Number(installment.id) !== q.installmentId ||
        Number(installment.loanId) !== q.loanId || isSettledLoanInstallment(installment.status)) {
      return review(tx, externalId, "installment_already_settled_or_changed");
    }
    const paidAt = new Date(payment.paid_at);
    const current = await hooks.loadQuote(tx, attempt, loan, installment);
    if (!current || current.customerId !== q.customerId) return review(tx, externalId, "owner_changed");
    let priceMatches = false;
    try { priceMatches = sameLoanPixQuote(q, quoteLoanPix(current, paidAt)); }
    catch { /* An ineligible or changed contract requires manual reconciliation. */ }
    if (!priceMatches) return review(tx, externalId, "financial_quote_changed");

    const amount = validraAmount(q.amountCents);
    const clientId = Number(loan.clientId);
    const today = saoPauloLoanClock(paidAt).today;
    let newDueDate: string | undefined;
    if (q.purpose === "full") {
      await tx.execute(sql`UPDATE loanInstallments SET status='pago', amount=${amount},
        originalAmount=${(q.baseCents/100).toFixed(2)}, feeApplied=${(q.feeCents/100).toFixed(2)},
        paidAmount=${amount}, paidAt=${paidAt}, paidBy=${LOAN_BANK_PAID_BY}
        WHERE id=${q.installmentId}`);
      await hooks.scoreFull(tx, { installmentId:q.installmentId,loanId:q.loanId,clientId,dueDate:q.dueDate,paidAt,customerId:q.customerId });
      const pending = await rows(tx, sql`SELECT COUNT(*) AS cnt FROM loanInstallments
        WHERE loanId=${q.loanId} AND status NOT IN ('pago','pago_juros')`);
      if (Number(pending[0].cnt) === 0) {
        await tx.execute(sql`UPDATE loans SET status='pago', paidAt=${paidAt}, paidBy=${LOAN_BANK_PAID_BY} WHERE id=${q.loanId}`);
      } else {
        const proofs = await rows(tx, sql`SELECT COUNT(*) AS cnt FROM loanInstallments WHERE loanId=${q.loanId}
          AND status IN ('aguardando_confirmacao','em_analise')`);
        if (Number(proofs[0].cnt)>0) await tx.execute(sql`UPDATE loans SET status='aguardando_pagamento' WHERE id=${q.loanId}`);
        else await tx.execute(sql`UPDATE loans SET status='aprovado' WHERE id=${q.loanId} AND status='aguardando_pagamento'`);
      }
    } else {
      if (!q.renewDays || q.renewalCents === null || q.renewalCents <= 0) throw new Error("loan_pix_invalid_renewal");
      const due = await rows(tx, sql`SELECT MAX(dueDate) AS lastDue FROM loanInstallments
        WHERE loanId=${q.loanId} AND status='pendente' AND id<>${q.installmentId}`);
      newDueDate = addDays(due[0]?.lastDue || installment.dueDate, q.renewDays);
      const numbers = await rows(tx, sql`SELECT MAX(installmentNumber) AS maxNum FROM loanInstallments WHERE loanId=${q.loanId}`);
      const nextNumber = Number(numbers[0]?.maxNum || 0) + 1;
      await tx.execute(sql`UPDATE loanInstallments SET status='pago_juros',paidAmount=${amount},
        paidAt=${paidAt},paidBy=${LOAN_BANK_PAID_BY},
        notes=CONCAT(COALESCE(notes,''),' | juros_cobrados:',${amount},' em ',${today})
        WHERE id=${q.installmentId}`);
      const renewalNote = "rolled_from_interest_only | origin_installment_id="+q.installmentId+" | validra_external_id="+externalId;
      await tx.execute(sql`INSERT INTO loanInstallments (loanId,installmentNumber,dueDate,amount,status,notes)
        VALUES (${q.loanId},${nextNumber},${newDueDate},${(q.renewalCents/100).toFixed(2)},'pendente',${renewalNote})`);
      await tx.execute(sql`UPDATE loans SET dueDate=${newDueDate},interestOnlyCount=COALESCE(interestOnlyCount,0)+1,
        status='aguardando_pagamento' WHERE id=${q.loanId}`);
      const customer = (await rows(tx, sql`SELECT name,phone FROM loanClients WHERE id=${clientId}`))[0];
      if (!customer) throw new Error("loan_pix_missing_client");
      const productName = "Juros Empréstimo #EMP-"+String(q.loanId).padStart(4,"0");
      const productOption = "Parcela #"+installment.installmentNumber+" - Dívida rolada";
      await tx.execute(sql`INSERT INTO financialSales
        (customerName,customerPhone,productName,productOption,saleValue,costValue,paymentMethod,status,saleDate,receivedDate,notes)
        VALUES (${customer.name || "Cliente"},${String(customer.phone || "").replace(/\D/g,"")},${productName},${productOption},
          ${q.amountCents},0,'pix','pago',${paidAt.getTime()},${paidAt.getTime()},${renewalNote})`);
    }
    // Bank confirmation is NOT a file attachment. Never invent a proof URL.
    const observation = "PIX automático ValidraPay | "+q.purpose+" | "+externalId+" | E2E: "+payment.end_to_end_id;
    await tx.execute(sql`INSERT INTO installmentProofs
      (installmentId,loanId,clientId,installmentNumber,amountPaid,paidAt,paidBy,observation,hasProof)
      VALUES (${q.installmentId},${q.loanId},${clientId},${installment.installmentNumber},${amount},
        ${paidAt},${LOAN_BANK_PAID_BY},${observation},0)`);
    await tx.execute(sql`UPDATE loan_pix_attempts SET state='settled',active_installment_id=NULL,review_reason=NULL
      WHERE external_id=${externalId}`);
    return { status: "settled", newDueDate };
  });
}
