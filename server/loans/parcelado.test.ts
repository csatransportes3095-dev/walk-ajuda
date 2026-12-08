import { describe, expect, it } from "vitest";
import { buildAdminParceladoContract, calculateParceladoFromAdminPlan } from "./parcelado";

describe("parcelado mensal pelo percentual do ADM", () => {
  it("1x usa 30%", () => {
    expect(calculateParceladoFromAdminPlan({ amount: 200, installments: 1, percentage: 30 })).toEqual({
      amount: 200,
      installments: 1,
      percentage: 30,
      interestAmount: 60,
      totalAmount: 260,
      perInstallment: 260,
    });
  });

  it("2x usa 50%", () => {
    expect(calculateParceladoFromAdminPlan({ amount: 200, installments: 2, percentage: 50 })).toEqual({
      amount: 200,
      installments: 2,
      percentage: 50,
      interestAmount: 100,
      totalAmount: 300,
      perInstallment: 150,
    });
  });

  it("4x usa 100%", () => {
    expect(calculateParceladoFromAdminPlan({ amount: 200, installments: 4, percentage: 100 })).toEqual({
      amount: 200,
      installments: 4,
      percentage: 100,
      interestAmount: 200,
      totalAmount: 400,
      perInstallment: 100,
    });
  });

  it("9x usa 225%", () => {
    expect(calculateParceladoFromAdminPlan({ amount: 200, installments: 9, percentage: 225 })).toEqual({
      amount: 200,
      installments: 9,
      percentage: 225,
      interestAmount: 450,
      totalAmount: 650,
      perInstallment: 72.22,
    });
  });
});

describe("criação parcelada ADM", () => {
  it("usa a taxa do plano, datas a cada 30 dias e conserva os centavos", () => {
    const quote = buildAdminParceladoContract({ amount: 200, installments: 3, percentage: 75, releaseDate: "2026-12-08" });
    expect(quote.days).toBe(90);
    expect(quote.totalAmount).toBe(350);
    expect(quote.schedule).toEqual([
      { installmentNumber: 1, dueDate: "2027-01-07", amount: 116.67 },
      { installmentNumber: 2, dueDate: "2027-02-06", amount: 116.67 },
      { installmentNumber: 3, dueDate: "2027-03-08", amount: 116.66 },
    ]);
  });
  it("rejeita entradas inválidas", () => {
    const valid = { amount: 100, installments: 2, percentage: 50, releaseDate: "2026-12-08" };
    expect(() => buildAdminParceladoContract({ ...valid, releaseDate: "2026-02-30" })).toThrow();
    expect(() => buildAdminParceladoContract({ ...valid, installments: 2.5 })).toThrow();
    expect(() => buildAdminParceladoContract({ ...valid, installments: 121 })).toThrow();
    expect(() => buildAdminParceladoContract({ ...valid, amount: 0.001 })).toThrow();
    expect(() => buildAdminParceladoContract({ ...valid, amount: 0.01, installments: 9 })).toThrow();
  });
});
