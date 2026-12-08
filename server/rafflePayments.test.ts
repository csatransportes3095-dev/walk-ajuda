import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  getDbMock,
  requireCustomerSessionMock,
  checkReadinessMock,
  validraApiConfiguredMock,
  createChargeMock,
  validraChargeIsPaidMock,
} = vi.hoisted(() => ({
  getDbMock: vi.fn(),
  requireCustomerSessionMock: vi.fn(),
  checkReadinessMock: vi.fn(),
  validraApiConfiguredMock: vi.fn(),
  createChargeMock: vi.fn(),
  validraChargeIsPaidMock: vi.fn(),
}));

vi.mock("./db", () => ({ getDb: getDbMock }));
vi.mock("./customerSession", () => ({ requireCustomerSession: requireCustomerSessionMock }));
vi.mock("./validraPay", () => ({
  validraApiConfigured: validraApiConfiguredMock,
  ValidraPayClient: class {
    checkReadiness = checkReadinessMock;
    createCharge = createChargeMock;
  },
  validraChargeIsPaid: validraChargeIsPaidMock,
}));

import { VALIDRA_CHECKOUT_READY } from "./checkoutPaymentProvider";
import { createRaffleAutomaticCharge, getRaffleAutomaticPaymentReadiness, submitRafflePaymentProof } from "./rafflePayments";

describe("raffle payments", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    validraApiConfiguredMock.mockReturnValue(true);
    checkReadinessMock.mockResolvedValue({ ready: true });
  });

  it("keeps Sorteios readiness independent from the shared checkout release gate", async () => {
    expect(VALIDRA_CHECKOUT_READY).toBe(false);
    await expect(getRaffleAutomaticPaymentReadiness()).resolves.toEqual({
      ready: true,
      reason: "ready",
    });
    expect(checkReadinessMock).toHaveBeenCalledOnce();
  });

  it("does not create an automatic charge without explicit per-raffle authorization", async () => {
    const row = {
      id: 8,
      raffleId: 3,
      number: 12,
      customerPhone: "5511999999999",
      paymentStatus: "pending",
      paymentAmountCents: 500,
      paymentExternalId: null,
      paymentChargeId: null,
      paymentProofUrl: null,
      rafflePaymentMethod: "automatic",
      raffleStatus: "open",
      raffleAutomaticPaymentAuthorized: 0,
    };
    const db = {
      execute: vi.fn().mockResolvedValue([[row]]),
      transaction: vi.fn(),
    };
    getDbMock.mockResolvedValue(db);
    requireCustomerSessionMock.mockResolvedValue({ phone: row.customerPhone });
    await expect(createRaffleAutomaticCharge({
      entryId: 8,
      cpToken: "c".repeat(32),
      phone: "11999999999",
    })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(db.transaction).not.toHaveBeenCalled();
    expect(checkReadinessMock).not.toHaveBeenCalled();
    expect(createChargeMock).not.toHaveBeenCalled();
  });

  it("creates an authorized raffle charge while the shared checkout gate remains closed", async () => {
    const row = {
      id: 8,
      raffleId: 3,
      number: 12,
      customerPhone: "5511999999999",
      paymentStatus: "pending",
      paymentAmountCents: 500,
      paymentExternalId: null,
      paymentChargeId: null,
      paymentProofUrl: null,
      rafflePaymentMethod: "automatic",
      raffleStatus: "open",
      raffleAutomaticPaymentAuthorized: 1,
    };
    const tx = {
      execute: vi.fn()
        .mockResolvedValueOnce([[{ paymentMethod: "automatic", status: "open", automaticPaymentAuthorized: 1 }]])
        .mockResolvedValueOnce([[{ paymentStatus: "pending", paymentExternalId: null }]])
        .mockResolvedValueOnce([[]])
        .mockResolvedValueOnce([[{ paymentChargeId: null, paymentExternalId: "raffle_8" }]])
        .mockResolvedValueOnce([[]]),
    };
    const db = {
      execute: vi.fn().mockResolvedValueOnce([[row]]).mockResolvedValue([[]]),
      transaction: vi.fn(async (callback) => callback(tx)),
    };
    getDbMock.mockResolvedValue(db);
    requireCustomerSessionMock.mockResolvedValue({ phone: row.customerPhone });
    createChargeMock.mockResolvedValue({
      id: "chg_0123456789abcdef0123456789abcdef",
      status: "active",
      pix_copy_paste: "pix-copy-paste",
      qr_code_png_base64: "cXJjb2Rl",
      expires_at: "2026-12-07T22:00:00.000Z",
    });
    validraChargeIsPaidMock.mockReturnValue(false);

    await expect(createRaffleAutomaticCharge({
      entryId: 8,
      cpToken: "c".repeat(32),
      phone: "11999999999",
    })).resolves.toMatchObject({
      entryId: 8,
      paymentStatus: "pending",
      pixCopyPaste: "pix-copy-paste",
      qrCodePngBase64: "cXJjb2Rl",
    });
    expect(checkReadinessMock).toHaveBeenCalledOnce();
    expect(createChargeMock).toHaveBeenCalledWith(
      { externalId: "raffle_8", amountCents: 500 },
      1800,
      "Sorteio #3 - número #12",
    );
    expect(db.transaction).toHaveBeenCalledTimes(2);
  });

  it("rejects a proof upload associated with another customer's storage key", async () => {
    const row = {
      id: 7,
      raffleId: 3,
      number: 12,
      customerPhone: "5511999999999",
      paymentStatus: "pending",
      paymentAmountCents: 500,
      paymentExternalId: null,
      paymentChargeId: null,
      paymentProofUrl: null,
      rafflePaymentMethod: "manual",
      raffleStatus: "open",
    };
    const db = {
      execute: vi.fn().mockResolvedValue([[row]]),
      transaction: vi.fn(),
    };
    getDbMock.mockResolvedValue(db);
    requireCustomerSessionMock.mockResolvedValue({ phone: row.customerPhone });

    await expect(submitRafflePaymentProof({
      entryId: 7,
      cpToken: "c".repeat(32),
      phone: "11999999999",
      fileKey: "order-docs/11888888888-raffle-proof-abcd1234.jpg",
      mimeType: "image/jpeg",
    })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(db.transaction).not.toHaveBeenCalled();
  });

  it("does not let a valid customer session submit proof for a different phone", async () => {
    const databaseLookup = vi.fn();
    getDbMock.mockResolvedValue({ execute: databaseLookup });
    requireCustomerSessionMock.mockResolvedValue({ phone: "5511999999999" });

    await expect(submitRafflePaymentProof({
      entryId: 7,
      cpToken: "c".repeat(32),
      phone: "11988888888",
      fileKey: "order-docs/11999999999-raffle-proof-abcd1234.jpg",
      mimeType: "image/jpeg",
    })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(databaseLookup).not.toHaveBeenCalled();
  });

  it("accepts a proof key containing the full country-prefixed session phone", async () => {
    const row = {
      id: 7,
      raffleId: 3,
      number: 12,
      customerPhone: "5511999999999",
      paymentStatus: "pending",
      paymentAmountCents: 500,
      paymentExternalId: null,
      paymentChargeId: null,
      paymentProofUrl: null,
      rafflePaymentMethod: "manual",
      raffleStatus: "open",
    };
    const tx = {
      execute: vi.fn()
        .mockResolvedValueOnce([[
          { paymentStatus: "pending", customerPhone: row.customerPhone, paymentMethod: "manual" },
        ]])
        .mockResolvedValueOnce([[]]),
    };
    const db = {
      execute: vi.fn().mockResolvedValue([[row]]),
      transaction: vi.fn(async (callback) => callback(tx)),
    };
    getDbMock.mockResolvedValue(db);
    requireCustomerSessionMock.mockResolvedValue({ phone: row.customerPhone });

    await expect(submitRafflePaymentProof({
      entryId: 7,
      cpToken: "c".repeat(32),
      phone: "11999999999",
      fileKey: "order-docs/5511999999999-raffle-proof-abcd1234.jpg",
      mimeType: "image/jpeg",
    })).resolves.toEqual({ success: true });
    expect(db.transaction).toHaveBeenCalledOnce();
  });
});
