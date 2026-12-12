import { describe, it, expect, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { assertLoanPaymentModeAvailable, assertManualLoanPayment, LOAN_AUTOMATIC_READY, manualLoanPaymentVisible, parseLoanPaymentMode, readLoanPaymentMode, writeLoanPaymentMode } from "./paymentMode";

describe("loan receipt mode, isolated release gate", () => {
  it("defaults legacy contracts to manual and rejects invalid stored modes", () => {
    expect(parseLoanPaymentMode(undefined)).toBe("manual");
    expect(parseLoanPaymentMode(null)).toBe("manual");
    expect(parseLoanPaymentMode("manual")).toBe("manual");
    expect(parseLoanPaymentMode("automatic")).toBe("automatic");
    expect(() => parseLoanPaymentMode("invalid")).toThrow();
  });
  it("never exposes a fixed key in automatic mode", () => {
    expect(manualLoanPaymentVisible("manual")).toBe(true);
    expect(manualLoanPaymentVisible("automatic")).toBe(false);
  });
  it("allows an explicit automatic selection without changing the manual default", async () => {
    expect(LOAN_AUTOMATIC_READY).toBe(true);
    expect(parseLoanPaymentMode(undefined)).toBe("manual");
    expect(() => assertLoanPaymentModeAvailable("automatic")).not.toThrow();
    const db = { execute: vi.fn().mockResolvedValue([{}]) };
    await expect(writeLoanPaymentMode(db, "automatic")).resolves.toEqual({mode:"automatic",automaticReady:true});
    expect(db.execute).toHaveBeenCalledTimes(1);
  });
  it("reads the mode without silently falling back on database failure", async () => {
    await expect(readLoanPaymentMode({ execute: vi.fn().mockResolvedValue([[]]) })).resolves.toBe("manual");
    await expect(readLoanPaymentMode({ execute: vi.fn().mockRejectedValue(new Error("db down")) })).rejects.toThrow("db down");
  });
  it("keeps the recovery worker independent of the selected payment mode", () => {
    const source=fs.readFileSync(path.resolve(import.meta.dirname,"../routers/loans.ts"),"utf8");
    const start=source.indexOf("export function startLoanPixRecoveryWorker");
    const end=source.indexOf("\n// ",start);
    const worker=source.slice(start,end);
    expect(worker).toContain("runLoanPixRecovery");
    expect(worker).not.toContain("readLoanPaymentMode");
    // Keep the activation build running while draining existing attempts in manual mode.
    expect(worker).toContain("LOAN_AUTOMATIC_READY");
  });
  it("blocks new public manual proofs in automatic mode", async () => {
    await expect(assertManualLoanPayment({ execute: vi.fn().mockResolvedValue([[{ settingValue: "automatic" }]]) })).rejects.toThrow();
    await expect(assertManualLoanPayment({ execute: vi.fn().mockResolvedValue([[{ settingValue: "manual" }]]) })).resolves.toBeUndefined();
  });
  it("writes only the isolated setting, without touching contracts or keys", async () => {
    const db = { execute: vi.fn().mockResolvedValue([{}]) };
    await expect(writeLoanPaymentMode(db, "manual")).resolves.toEqual({ mode: "manual", automaticReady: true });
    expect(db.execute).toHaveBeenCalledTimes(1);
  });
  it("keeps both administrative payment procedures independent of the mode and protects mode writes with the internal password", () => {
    const source = fs.readFileSync(path.resolve(import.meta.dirname, "../routers/loans.ts"), "utf8");
    const setter = source.slice(source.indexOf("  setPaymentMode:"), source.indexOf("  getPixConfig:"));
    expect(setter).toContain("adminProcedure");
    expect(setter.indexOf("isLoanEditPasswordValid")).toBeLessThan(setter.indexOf("return writeLoanPaymentMode"));
    expect(setter.indexOf(".checkReadiness()")).toBeLessThan(setter.indexOf("return writeLoanPaymentMode"));
    expect(setter.indexOf("await ensureLoanPixRecoveryStorage(db)")).toBeLessThan(setter.indexOf("return writeLoanPaymentMode"));
    expect(setter).toContain("isSystemRestoreLocked()");
    for (const [start, end] of [["confirmInstallmentPayment","refuseInstallmentPayment"], ["confirmInstallmentPaymentWithProof","getProofsByLoan"], ["payInterestOnly","getInterestOnlyHistory"]]) {
      const block = source.slice(source.indexOf("  "+start+":"), source.indexOf("  "+end+":"));
      expect(block).toContain("adminProcedure");
      expect(block).not.toContain("assertManualLoanPayment");
      if (start === "payInterestOnly") {
        expect(block).toContain("await assertNoUnresolvedLoanBankPayment(db, input.installmentId)");
      } else {
        expect(block).toContain("await assertOrRecordExternalLoanReceipt(db, input.installmentId");
        expect(block.indexOf("await assertOrRecordExternalLoanReceipt")).toBeLessThan(block.indexOf("UPDATE loanInstallments SET status='pago'"));
        if (start === "confirmInstallmentPaymentWithProof") {
          expect(block).toContain("isLoanEditPasswordValid(input.externalReceipt.editPassword)");
          expect(block).toContain("paidBy, input.externalReceipt, bankObservations");
        } else {
          expect(block).toContain("paidBy, undefined, bankObservations");
        }
      }
    }
    const helper = fs.readFileSync(path.resolve(import.meta.dirname, "adminLoanOperations.ts"), "utf8");
    expect(helper).toContain("if (!receipt)");
    expect(helper).toContain("await assertNoUnresolvedLoanBankPayment(tx, installmentId)");
    expect(helper).toContain('claimLoanPaymentReference(tx, reference, "external"');
    expect(source).toContain("const pixRows = manualLoanPaymentVisible(receiptPaymentMode)");
    const publicProof = source.slice(source.indexOf("  submitInstallmentProof:"), source.indexOf("  simulateLoan:"));
    expect(publicProof.match(/await assertManualLoanPayment\(db\)/g)).toHaveLength(2);
  });
});
