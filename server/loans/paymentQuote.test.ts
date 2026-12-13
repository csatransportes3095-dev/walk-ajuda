import { describe, expect, it } from "vitest";
import { calculateFullInstallmentQuote, calculateInterestOnlyQuote, isSettledLoanInstallment } from "./paymentQuote";

const config = { enabled: true, fee_after_18h: 10, fee_after_20h: 10, fee_after_midnight_pct: 100 };
const installment = { status: "pendente", dueDate: "2026-12-04", amount: 50 };
const full = (hour: number, minute: number, today = "2026-12-04", overrides = {}, paymentType = "diario", disabled = false) =>
  calculateFullInstallmentQuote({ installment: { ...installment, ...overrides }, paymentType, clientLateFeeDisabled: disabled, config, clock: { today, hour, minute } });

describe("loan payment foundation", () => {
  it("preserves all daily boundaries and completed civil days", () => {
    expect([full(18, 0), full(18, 1), full(20, 0), full(20, 1), full(23, 58), full(23, 59)].map(q => q.amountWithFee)).toEqual([50, 60, 60, 70, 70, 100]);
    expect(full(18, 0, "2026-12-05").amountWithFee).toBe(100);
    expect(full(20, 1, "2026-12-06").amountWithFee).toBe(170);
  });
  it("preserves manual fee, waiver baseline and stored fee", () => {
    expect(full(23, 59, undefined, { lateFeeAdminOverrideActive: 1, lateFeeAdminOverride: 7 }).amountWithFee).toBe(57);
    const waived = { lateFeeAdminOverrideActive: 1, lateFeeAdminOverride: 0, lateFeeAdminOverrideBaseline: 20 };
    expect(full(20, 1, undefined, waived).amountWithFee).toBe(50);
    expect(full(23, 59, undefined, waived).amountWithFee).toBe(100);
    expect(full(18, 0, undefined, { amount: 80, originalAmount: 50, feeApplied: 30 }).amountWithFee).toBe(80);
  });
  it("does not create new daily fees for other loan periods or exemptions", () => {
    for (const type of ["mensal", "semanal", "quinzenal", "parcelado"]) expect(full(23, 59, undefined, {}, type).amountWithFee).toBe(50);
    expect(full(23, 59, undefined, {}, "diario", true).amountWithFee).toBe(50);
  });
  it("recognizes both settled statuses and preserves their original amount", () => {
    for (const status of ["pago", "pago_juros"]) {
      expect(isSettledLoanInstallment(status)).toBe(true);
      expect(full(23, 59, undefined, { status, amount: 50, originalAmount: 40, feeApplied: 10 }).amountWithFee).toBe(50);
    }
    expect(isSettledLoanInstallment("pendente")).toBe(false);
  });
  const interest = { loanPrincipal: 1000, totalInstallments: 1, interestRate: 20, storedFee: 25, dueDate: "2026-12-04", today: "2026-12-04", paymentType: "mensal" };
  it("does not include stored fee before or on the due date; renews without capitalizing old fees", () => {
    expect(calculateInterestOnlyQuote(interest)).toEqual({ principalPerInstallment: 1000, feeApplied: 0, interestOnPrincipal: 200, totalJuros: 200, newInstAmount: 1200, renewDays: 30 });
    expect(calculateInterestOnlyQuote({ ...interest, today: "2026-12-03" }).totalJuros).toBe(200);
    const overdue = calculateInterestOnlyQuote({ ...interest, today: "2026-12-05" });
    expect(overdue.totalJuros).toBe(225);
    expect(overdue.newInstAmount).toBe(1200);
  });
  it("preserves the original division, rounding and renewal period", () => {
    const q = calculateInterestOnlyQuote({ ...interest, totalInstallments: 3, interestRate: 5, paymentType: "semanal" });
    expect(q.principalPerInstallment).toBe(333.33);
    expect(q.interestOnPrincipal).toBe(16.67);
    expect(q.newInstAmount).toBe(350);
    expect(q.renewDays).toBe(7);
    expect(calculateInterestOnlyQuote({ ...interest, paymentType: "quinzenal" }).renewDays).toBe(15);
  });
  it("rejects invalid amounts or installment counts instead of generating a financial operation", () => {
    expect(() => calculateInterestOnlyQuote({ ...interest, totalInstallments: 0 })).toThrow();
    expect(() => calculateInterestOnlyQuote({ ...interest, interestRate: NaN })).toThrow();
  });
});
