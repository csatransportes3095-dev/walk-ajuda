import { describe, expect, it } from "vitest";
import { isConfirmedWalletCharge, isValidWalletTopupAmount } from "./chassiCoreWallet";
import type { ValidraCharge } from "./validraPay";

const charge = (overrides: Partial<ValidraCharge> = {}): ValidraCharge => ({
  id: "chg_0123456789abcdef0123456789abcdef",
  external_id: "cc_0123456789abcdef0123456789abcdef",
  status: "paid",
  amount: "20.00",
  pix_copy_paste: null,
  qr_code_png_base64: null,
  expires_at: null,
  updated_at: "2026-12-03T00:00:00.000Z",
  payment: { end_to_end_id: "e2e-test", amount: "20.00", paid_at: "2026-12-03T00:00:00.000Z" },
  amount_refunded: "0.00",
  ...overrides,
});

describe("ChassiCore wallet rules", () => {
  it("rejects amounts below R$ 20,00 and accepts the minimum", () => {
    expect(isValidWalletTopupAmount(1999)).toBe(false);
    expect(isValidWalletTopupAmount(2000)).toBe(true);
    expect(isValidWalletTopupAmount(2001)).toBe(true);
    expect(isValidWalletTopupAmount(100000001)).toBe(false);
    expect(isValidWalletTopupAmount("2000")).toBe(false);
  });

  it("confirms only a paid, matching, non-refunded ValidraPay charge", () => {
    const externalId = "cc_0123456789abcdef0123456789abcdef";
    expect(isConfirmedWalletCharge(charge(), externalId, 2000)).toBe(true);
    expect(isConfirmedWalletCharge(charge({ status: "pending" }), externalId, 2000)).toBe(false);
    expect(isConfirmedWalletCharge(charge({ external_id: "other" }), externalId, 2000)).toBe(false);
    expect(isConfirmedWalletCharge(charge({ amount: "20.01" }), externalId, 2000)).toBe(false);
    expect(isConfirmedWalletCharge(charge({ amount_refunded: "1.00" }), externalId, 2000)).toBe(false);
    expect(isConfirmedWalletCharge(charge({ payment: null }), externalId, 2000)).toBe(false);
    expect(isConfirmedWalletCharge(charge({ paid_after_expiration: true }), externalId, 2000)).toBe(false);
  });
});
