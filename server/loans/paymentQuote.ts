import { calculateLateFeeForInstallment, type LateFeeClock, type LateFeeConfigLike } from "./lateFee";

// Only the saved installment and the official loan rules determine the amount.
// No provider-specific pricing and no changes to historical records.
export type InstallmentQuoteRow = {
  status?: unknown;
  dueDate: unknown;
  amount?: unknown;
  originalAmount?: unknown;
  feeApplied?: unknown;
  lateFeeAdminOverrideActive?: unknown;
  lateFeeAdminOverride?: unknown;
  lateFeeAdminOverrideBaseline?: unknown;
};

export function isSettledLoanInstallment(status: unknown): boolean {
  return status === "pago" || status === "pago_juros";
}

export function resolveEffectiveLateFee(row: InstallmentQuoteRow, automaticFee: number) {
  const rawOverrideActive = Number(row?.lateFeeAdminOverrideActive || 0) === 1;
  const overrideFee = Math.max(0, Number(row?.lateFeeAdminOverride || 0));
  const storedFee = Math.max(0, Number(row?.feeApplied || 0));
  const baselineRaw = row?.lateFeeAdminOverrideBaseline;
  const baseline = baselineRaw == null ? null : Math.max(0, Number(baselineRaw || 0));

  const positiveOverrideActive = rawOverrideActive && overrideFee > 0;
  const zeroOverrideActive = rawOverrideActive
    && overrideFee <= 0
    && baseline != null
    && automaticFee <= baseline;
  const overrideActive = positiveOverrideActive || zeroOverrideActive;

  return {
    overrideActive,
    overrideFee,
    baseline,
    fee: positiveOverrideActive
      ? overrideFee
      : zeroOverrideActive
        ? 0
        : Math.max(storedFee, automaticFee),
  };
}

export function calculateFullInstallmentQuote(input: {
  installment: InstallmentQuoteRow;
  paymentType: unknown;
  clientLateFeeDisabled: boolean;
  config?: LateFeeConfigLike | null;
  clock: LateFeeClock;
}) {
  const row = input.installment;
  const baseAmount = row.originalAmount != null ? Number(row.originalAmount || 0) : Number(row.amount || 0);
  const storedFee = Number(row.feeApplied || 0);
  const eligible = input.paymentType === "diario"
    && !input.clientLateFeeDisabled
    && ["pendente", "atrasado", "em_analise"].includes(String(row.status));
  const automaticFee = eligible
    ? calculateLateFeeForInstallment({ dueDate: row.dueDate, amount: baseAmount, config: input.config, clock: input.clock })
    : 0;
  const resolvedFee = resolveEffectiveLateFee(row, automaticFee);
  const effectiveFee = resolvedFee.fee;
  const amountWithFee = isSettledLoanInstallment(row.status)
    ? Number(row.amount || 0)
    : effectiveFee > 0 || resolvedFee.overrideActive
      ? Math.round((baseAmount + effectiveFee) * 100) / 100
      : Number(row.amount || 0);
  return { baseAmount, storedFee, automaticFee, resolvedFee, effectiveFee, amountWithFee };
}

// Preserve the legacy contractual formula, including its rounding order,
// and the original number of installments after a renewal.
export function calculateInterestOnlyQuote(input: {
  loanPrincipal: number;
  totalInstallments: number;
  interestRate: number;
  storedFee: number;
  dueDate: string;
  today: string;
  paymentType: string;
}) {
  const { loanPrincipal, totalInstallments, interestRate, storedFee, dueDate, today } = input;
  if (!Number.isFinite(loanPrincipal) || loanPrincipal <= 0
    || !Number.isInteger(totalInstallments) || totalInstallments < 1
    || !Number.isFinite(interestRate) || interestRate < 0
    || !Number.isFinite(storedFee) || storedFee < 0
    || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate) || !/^\d{4}-\d{2}-\d{2}$/.test(today)) {
    throw new Error("Dados financeiros inválidos para cálculo de juros.");
  }
  const principalPerInstallment = Math.round((loanPrincipal / totalInstallments) * 100) / 100;
  const feeApplied = dueDate < today ? storedFee : 0;
  const interestOnPrincipal = Math.round(principalPerInstallment * (interestRate / 100) * 100) / 100;
  const totalJuros = Math.round((interestOnPrincipal + feeApplied) * 100) / 100;
  const newInstAmount = Math.round((principalPerInstallment + interestOnPrincipal) * 100) / 100;
  const renewDays = input.paymentType === "quinzenal" ? 15 : input.paymentType === "semanal" ? 7 : 30;
  return { principalPerInstallment, feeApplied, interestOnPrincipal, totalJuros, newInstAmount, renewDays };
}
