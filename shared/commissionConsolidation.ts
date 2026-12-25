import { classifyAdminCommission, type AdminCommissionRow } from "./adminCommissionFilters";

/** Use the same identity for the screen and the server. Never group by name. */
export function commissionReferrerKey(phone: unknown): string {
  const digits = String(phone ?? "").replace(/\D/g, "");
  return /^(?:55)?\d{10,11}$/.test(digits) ? digits.replace(/^55(?=\d{10,11}$)/, "") : "";
}

export type ConsolidationRow = AdminCommissionRow & {
  registrationId: number;
  referredByPhone: string | null;
  frozenReferrerPhone?: string | null;
  cartCouponCode?: string | null;
  batchId?: number | null;
  consolidationBlocked?: boolean;
};

function isEligibleConsolidation(row: ConsolidationRow, status: "a_liberar" | "liberado"): boolean {
  const key = commissionReferrerKey(row.referredByPhone);
  return Boolean(key) && !row.batchId && !row.consolidationBlocked && !String(row.cartCouponCode ?? "").trim() &&
    (!row.frozenReferrerPhone || commissionReferrerKey(row.frozenReferrerPhone) === key) &&
    classifyAdminCommission(row) === status &&
    Number.isSafeInteger(row.commissionValue) && Number(row.commissionValue) > 0 &&
    Number(row.commissionValue) <= 100_000_000 &&
    Number.isSafeInteger(Number(row.registrationId)) && Number(row.registrationId) > 0;
}

export function isPendingConsolidation(row: ConsolidationRow): boolean {
  return isEligibleConsolidation(row, "a_liberar");
}

export function planCommissionConsolidation(rows: readonly ConsolidationRow[], phone: string, status: "a_liberar" | "liberado" = "a_liberar") {
  const key = commissionReferrerKey(phone);
  if (!key) throw new Error("Telefone do indicador inválido.");
  const eligible = rows.filter(row => commissionReferrerKey(row.referredByPhone) === key && isEligibleConsolidation(row, status));
  const items = eligible.map(row => ({ registrationId: Number(row.registrationId), commissionValue: Number(row.commissionValue) }))
    .sort((a,b) => a.registrationId - b.registrationId);
  if (new Set(items.map(item => item.registrationId)).size !== items.length)
    throw new Error("Indicações duplicadas na origem. Revise o cadastro.");
  const total = items.reduce((sum,item) => sum + item.commissionValue, 0);
  if (!Number.isSafeInteger(total) || items.length > 500) throw new Error("Lote excede o limite permitido.");
  return { referrerKey: key, items, total };
}

export function validateCommissionConsolidation(plan: ReturnType<typeof planCommissionConsolidation>,
  expected: { registrationIds: number[]; total: number }) {
  const ids = [...expected.registrationIds].sort((a,b) => a-b);
  if (!plan.items.length || plan.total !== expected.total ||
      ids.length !== plan.items.length || ids.some((id,i) => id !== plan.items[i].registrationId))
    throw new Error("Comissões alteradas ou já liberadas. Atualize o painel e confirme novamente.");
}

export type CommissionExceptionRow = ConsolidationRow & {
  hasRecordedPayment?: boolean;
  exceptionMetadataReady?: boolean;
  referralInvalidReason?: string | null;
  productPurchasePrice?: string | null;
};

export const COMMISSION_EXCEPTION_MIN_ORDER_CENTS = 45_000;

/** Parse the recorded purchase price without rounding or guessing separators.
 * Accept plain reais, decimal comma/dot and grouped values with an explicit
 * decimal part. Reject missing, negative, ambiguous or malformed prices.
 */
export function parseCommissionOrderPriceCents(value: unknown): number | null {
  if(typeof value!=="string")return null;
  const raw=value.trim().replace(/^R\$\s*/i,"");
  let whole:string, fraction:string;
  if(/^\d+(?:[.,]\d{1,2})?$/.test(raw)) {
    [whole,fraction=""]=raw.split(/[.,]/);
  } else if(/^\d{1,3}(?:\.\d{3})+,\d{2}$/.test(raw)) {
    [whole,fraction]=raw.split(",");whole=whole.replace(/\./g,"");
  } else if(/^\d{1,3}(?:,\d{3})+\.\d{2}$/.test(raw)) {
    [whole,fraction]=raw.split(".");whole=whole.replace(/,/g,"");
  } else return null;
  const cents=Number(whole)*100+Number(fraction.padEnd(2,"0"));
  return Number.isSafeInteger(cents) && cents>=0 ? cents:null;
}

/** Explicit administrative exception, never a blanket relaxation of eligibility. */
export function canAuthorizeCommissionException(row: CommissionExceptionRow): boolean {
  const owner=commissionReferrerKey(row.referredByPhone);
  const orderCents=parseCommissionOrderPriceCents(row.productPurchasePrice);
  return row.exceptionMetadataReady===true && orderCents!==null && orderCents>COMMISSION_EXCEPTION_MIN_ORDER_CENTS && Boolean(owner) && Number.isSafeInteger(row.registrationId) && row.registrationId>0 &&
    !row.batchId && !row.hasRecordedPayment && !row.commissionPaid &&
    !["paga","cancelada"].includes(String(row.commissionStatus||"")) &&
    !String(row.cartCouponCode||"").trim() &&
    !/cupom/i.test(String(row.referralInvalidReason||"")) &&
    (!row.frozenReferrerPhone || commissionReferrerKey(row.frozenReferrerPhone)===owner) &&
    classifyAdminCommission(row)==="invalid";
}
