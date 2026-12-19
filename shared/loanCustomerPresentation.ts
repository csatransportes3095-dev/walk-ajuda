/** Read-only customer presentation. Never reconstruct payments from contract averages. */
export const LOAN_WALLPAPER_SETTING = "loan_wallpaper_image_url";
export const LOAN_WALLPAPER_OPACITY = 0.20;

export type CustomerInstallmentRow = {
  id: number | string;
  status: string;
  amount?: number | string | null;
  paidAmount?: number | string | null;
};
const openStatuses = new Set(["pendente", "atrasado", "em_analise", "aguardando_confirmacao", "recusado"]);
function cents(raw: unknown): number | null {
  if (raw == null || (typeof raw !== "number" && typeof raw !== "string") || String(raw).trim() === "") return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0 || !Number.isSafeInteger(Math.round(n * 100))) return null;
  return Math.round(n * 100);
}
/** A missing paidAmount is not evidence of a zero payment. A rolled interest-only cycle is historical. */
export function summarizeCustomerInstallments(rows: readonly CustomerInstallmentRow[]) {
  let outstanding = 0, paid = 0, paidCount = 0, openCount = 0, interestCycles = 0, pendingReview = 0;
  let completeOutstanding = rows.length > 0, completePaid = rows.length > 0;
  const ids = new Set<string>();
  for (const row of rows) {
    const key = String(row.id);
    if (!key || row.id == null || ids.has(key)) {
      completeOutstanding = false; completePaid = false; continue;
    }
    ids.add(key);
    if (row.status === "pago" || row.status === "pago_juros") {
      if (row.status === "pago") paidCount++;
      else interestCycles++;
      const value = cents(row.paidAmount);
      if (value === null) completePaid = false;
      else paid += value;
    } else if (openStatuses.has(row.status)) {
      openCount++;
      if (row.status === "em_analise" || row.status === "aguardando_confirmacao") pendingReview++;
      const value = cents(row.amount);
      if (value === null) completeOutstanding = false;
      else outstanding += value;
    } else if (!["cancelado", "reprovado"].includes(row.status)) {
      completeOutstanding = false; completePaid = false;
    }
  }
  return {
    outstanding: completeOutstanding && Number.isSafeInteger(outstanding) ? outstanding / 100 : null,
    paid: completePaid && Number.isSafeInteger(paid) ? paid / 100 : null,
    paidCount, openCount, interestCycles, pendingReview,
    progress: paidCount + openCount > 0 ? Math.round(paidCount * 100 / (paidCount + openCount)) : null,
  };
}
/** Approval binds to the current quote, not a result from the previous input. */
export function loanReviewKey(amount: number, mode: string, days: string, quote: { installments: number; perInstallment: number; totalAmount: number; dueDate: unknown } | null) {
  if (!quote || cents(amount) === null || amount <= 0 || !Number.isInteger(quote.installments) || quote.installments <= 0 || cents(quote.perInstallment) === null || cents(quote.totalAmount) === null) return null;
  return JSON.stringify([cents(amount), mode, days, quote.installments, cents(quote.perInstallment), cents(quote.totalAmount), quote.dueDate]);
}
