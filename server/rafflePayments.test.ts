import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("node:crypto", async (importOriginal) => ({
  ...await importOriginal<typeof import("node:crypto")>(),
  randomUUID: () => "01234567-89ab-4cde-8fab-0123456789ab",
}));

const {
  getDbMock,
  requireCustomerSessionMock,
  checkReadinessMock,
  validraApiConfiguredMock,
  createChargeMock,
  getChargeMock,
  getChargeByExternalIdMock,
  validraChargeIsPaidMock,
} = vi.hoisted(() => ({
  getDbMock: vi.fn(),
  requireCustomerSessionMock: vi.fn(),
  checkReadinessMock: vi.fn(),
  validraApiConfiguredMock: vi.fn(),
  createChargeMock: vi.fn(),
  getChargeMock: vi.fn(),
  getChargeByExternalIdMock: vi.fn(),
  validraChargeIsPaidMock: vi.fn(),
}));

vi.mock("./db", () => ({ getDb: getDbMock }));
vi.mock("./customerSession", () => ({ requireCustomerSession: requireCustomerSessionMock }));
vi.mock("./raffleAutomation", () => ({ ensureRaffleAutomationInfrastructure: vi.fn(async () => undefined) }));
vi.mock("./validraPay", () => ({
  validraApiConfigured: validraApiConfiguredMock,
  ValidraPayClient: class {
    checkReadiness = checkReadinessMock;
    createCharge = createChargeMock;
    getCharge = getChargeMock;
    getChargeByExternalId = getChargeByExternalIdMock;
  },
  validraChargeIsPaid: validraChargeIsPaidMock,
  validraAmount: (cents: number) => (cents / 100).toFixed(2),
}));

import { VALIDRA_CHECKOUT_READY } from "./checkoutPaymentProvider";
import {
  createRaffleAutomaticCharge,
  setRafflePaymentMethod,
  updateManualRaffleEntryPayment,
  getRaffleAutomaticPaymentReadiness,
  releaseCustomerRaffleEntry,
  releaseRaffleEntrySafely,
  submitRafflePaymentProof,
  processExpiredUnchargedRaffleReservations,
  verifiedUnpaidRaffleTerminal,
  processPendingRafflePaymentChecks,
  normalizedRaffleBatchIds,
  raffleBatchTotal,
} from "./rafflePayments";
import type { ValidraCharge } from "./validraPay";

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
        .mockResolvedValueOnce([[{ paymentChargeId: null, paymentExternalId: "raffle_8_0123456789ab4cde8fab0123456789ab" }]])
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
      { externalId: "raffle_8_0123456789ab4cde8fab0123456789ab", amountCents: 500 },
      300,
      "Sorteio #3 - número #12",
    );
    expect(db.transaction).toHaveBeenCalledTimes(2);
  });

  it("recovers a previously bound active PIX without creating another charge", async () => {
    const row = { id: 8, raffleId: 3, number: 12, customerPhone: "5511999999999",
      paymentStatus: "pending", paymentAmountCents: 500, paymentExternalId: "raffle_8",
      paymentChargeId: "chg_0123456789abcdef0123456789abcdef", paymentProofUrl: null,
      rafflePaymentMethod: "automatic", raffleStatus: "open", raffleAutomaticPaymentAuthorized: 1 };
    const db = { execute: vi.fn().mockResolvedValue([[row]]), transaction: vi.fn() };
    getDbMock.mockResolvedValue(db);
    requireCustomerSessionMock.mockResolvedValue({ phone: row.customerPhone });
    getChargeMock.mockResolvedValue({ id: row.paymentChargeId, external_id: row.paymentExternalId,
      amount: "5.00", status: "active", pix_copy_paste: "pix", qr_code_png_base64: null,
      expires_at: "2099-01-01T00:00:00Z", payment: null, amount_refunded: "0.00" });
    validraChargeIsPaidMock.mockReturnValue(false);
    await expect(createRaffleAutomaticCharge({ entryId: 8, cpToken: "c".repeat(32), phone: "11999999999" }))
      .resolves.toMatchObject({ status: "active", pixCopyPaste: "pix", reservationReleased: false });
    expect(createChargeMock).not.toHaveBeenCalled();
    expect(db.transaction).not.toHaveBeenCalled();
  });

  it("archives a cancelled unpaid first PIX and releases only its verified reservation", async () => {
    const externalId = "raffle_8_0123456789ab4cde8fab0123456789ab";
    const chargeId = "chg_0123456789abcdef0123456789abcdef";
    const row = { id: 8, raffleId: 3, number: 12, customerPhone: "5511999999999",
      paymentStatus: "pending", paymentAmountCents: 500, paymentExternalId: null,
      paymentChargeId: null, paymentProofUrl: null, paymentProofMimeType: null,
      rafflePaymentMethod: "automatic", raffleStatus: "open", raffleAutomaticPaymentAuthorized: 1 };
    const tx = { execute: vi.fn()
      .mockResolvedValueOnce([[{ paymentMethod: "automatic", status: "open", autoDrawState: "idle", automaticPaymentAuthorized: 1 }]])
      .mockResolvedValueOnce([[{ paymentStatus: "pending", paymentExternalId: null, paymentChargeId: null, reservationExpired: 0 }]])
      .mockResolvedValueOnce([{ affectedRows: 1 }])
      .mockResolvedValueOnce([[{ paymentChargeId: null, paymentExternalId: externalId }]])
      .mockResolvedValueOnce([{ affectedRows: 1 }])
      .mockResolvedValueOnce([[{ status: "open", autoDrawState: "idle", paymentMethod: "automatic" }]])
      .mockResolvedValueOnce([[{ ...row, paymentExternalId: externalId, paymentChargeId: chargeId }]])
      .mockResolvedValueOnce([{ affectedRows: 1 }])
      .mockResolvedValueOnce([{ affectedRows: 1 }]) };
    const db = { execute: vi.fn().mockResolvedValueOnce([[row]]),
      transaction: vi.fn(async callback => callback(tx)) };
    getDbMock.mockResolvedValue(db);
    requireCustomerSessionMock.mockResolvedValue({ phone: row.customerPhone });
    createChargeMock.mockResolvedValue({ id: chargeId, external_id: externalId, amount: "5.00",
      status: "cancelled", pix_copy_paste: null, qr_code_png_base64: null,
      expires_at: null, updated_at: "2026-12-10T00:00:00Z",
      payment: null, amount_refunded: "0.00" });
    validraChargeIsPaidMock.mockReturnValue(false);
    await expect(createRaffleAutomaticCharge({ entryId: 8, cpToken: "c".repeat(32), phone: "11999999999" }))
      .resolves.toMatchObject({ status: "cancelled", reservationReleased: true, qrCodePngBase64: null });
    expect(createChargeMock).toHaveBeenCalledOnce();
    expect(db.transaction).toHaveBeenCalledTimes(3);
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
        .mockResolvedValueOnce([[{ paymentMethod: "manual", status: "open", autoDrawState: "idle" }]])
        .mockResolvedValueOnce([[
          { paymentStatus: "pending", customerPhone: row.customerPhone, paymentExternalId: null, paymentChargeId: null,
            paymentProofUrl: null, paymentProofMimeType: null, manualPaymentGroupId: null },
        ]])
        .mockResolvedValueOnce([[]]) // no previously rejected receipt
        .mockResolvedValueOnce([{ affectedRows: 1 }]),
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

  it("releases only the authenticated customer's unpaid reservation", async () => {
    const tx = {
      execute: vi.fn()
        .mockResolvedValueOnce([[{ status: "open", paymentMethod: "automatic" }]])
        .mockResolvedValueOnce([[
          {
            number: 12,
            customerPhone: "5511999999999",
            paymentStatus: "pending",
            paymentExternalId: null,
            paymentChargeId: null,
            paymentProofUrl: null,
            paymentProofMimeType: null,
          },
        ]])
        .mockResolvedValueOnce([{ affectedRows: 1 }]),
    };
    const db = {
      execute: vi.fn().mockResolvedValueOnce([[{ raffleId: 3 }]]),
      transaction: vi.fn(async (callback: (transaction: typeof tx) => unknown) => callback(tx)),
    };
    getDbMock.mockResolvedValue(db);
    requireCustomerSessionMock.mockResolvedValue({ phone: "5511999999999" });

    await expect(releaseCustomerRaffleEntry({
      entryId: 7,
      cpToken: "c".repeat(32),
    })).resolves.toEqual({ success: true, number: 12 });
    expect(db.transaction).toHaveBeenCalledOnce();
    expect(tx.execute).toHaveBeenCalledTimes(3);
  });

  it("blocks release of paid, charge-started, proof-pending, closed, foreign, and manual-mode reservations", async () => {
    const cases = [
      { entry: { paymentStatus: "paid", paymentExternalId: null, paymentChargeId: null, paymentProofUrl: null, paymentProofMimeType: null }, status: "open", paymentMethod: "automatic", phone: "5511999999999", code: "CONFLICT" },
      { entry: { paymentStatus: "pending", paymentExternalId: "raffle_7", paymentChargeId: null, paymentProofUrl: null, paymentProofMimeType: null }, status: "open", paymentMethod: "automatic", phone: "5511999999999", code: "CONFLICT" },
      { entry: { paymentStatus: "pending", paymentExternalId: null, paymentChargeId: "charge_7", paymentProofUrl: null, paymentProofMimeType: null }, status: "open", paymentMethod: "automatic", phone: "5511999999999", code: "CONFLICT" },
      { entry: { paymentStatus: "pending", paymentExternalId: null, paymentChargeId: null, paymentProofUrl: "https://proof.test/file", paymentProofMimeType: "image/png" }, status: "open", paymentMethod: "automatic", phone: "5511999999999", code: "CONFLICT" },
      { entry: { paymentStatus: "pending", paymentExternalId: null, paymentChargeId: null, paymentProofUrl: null, paymentProofMimeType: null }, status: "closed", paymentMethod: "automatic", phone: "5511999999999", code: "BAD_REQUEST" },
      { entry: { paymentStatus: "pending", paymentExternalId: null, paymentChargeId: null, paymentProofUrl: null, paymentProofMimeType: null }, status: "open", paymentMethod: "automatic", phone: "5511888888888", code: "FORBIDDEN" },
      { entry: { paymentStatus: "pending", paymentExternalId: null, paymentChargeId: null, paymentProofUrl: null, paymentProofMimeType: null }, status: "open", paymentMethod: "manual", phone: "5511999999999", code: "BAD_REQUEST" },
    ] as const;

    for (const testCase of cases) {
      const tx = {
        execute: vi.fn()
          .mockResolvedValueOnce([[{ status: testCase.status, paymentMethod: testCase.paymentMethod }]])
          .mockResolvedValueOnce([[
            {
              number: 12,
              customerPhone: testCase.phone,
              paymentStatus: testCase.entry.paymentStatus,
              paymentExternalId: testCase.entry.paymentExternalId,
              paymentChargeId: testCase.entry.paymentChargeId,
              paymentProofUrl: testCase.entry.paymentProofUrl,
              paymentProofMimeType: testCase.entry.paymentProofMimeType,
            },
          ]])
          .mockResolvedValueOnce([{ affectedRows: 1 }]),
      };
      const db = {
        execute: vi.fn().mockResolvedValueOnce([[{ raffleId: 3 }]]),
        transaction: vi.fn(async (callback: (transaction: typeof tx) => unknown) => callback(tx)),
      };
      getDbMock.mockResolvedValue(db);
      requireCustomerSessionMock.mockResolvedValue({ phone: "5511999999999" });

      await expect(releaseCustomerRaffleEntry({
        entryId: 7,
        cpToken: "c".repeat(32),
      })).rejects.toMatchObject({ code: testCase.code });
      expect(db.transaction).toHaveBeenCalledOnce();
      expect(tx.execute).toHaveBeenCalledTimes(2);
    }
  });
});

describe("expiration of uncharged reservations", () => {
  const raffle = { status: "open", autoDrawState: "idle", paymentMethod: "automatic", pricePerNumberCents: 500 };
  const entry = { id: 8, expired: 1, paymentStatus: "pending", paymentExternalId: null, paymentChargeId: null, paymentProofUrl: null, paymentProofMimeType: null };
  function setup(overrides: Record<string, unknown> = {}, raffleOverrides: Record<string, unknown> = {}) {
    const tx = { execute: vi.fn().mockResolvedValueOnce([[{ ...raffle, ...raffleOverrides }]])
      .mockResolvedValueOnce([[{ ...entry, ...overrides }]]).mockResolvedValueOnce([{ affectedRows: 1 }])
      .mockResolvedValueOnce([{ affectedRows: 1 }]) };
    getDbMock.mockResolvedValue({
      execute: vi.fn().mockResolvedValue([[{ id: 8, raffleId: 3 }]]),
      transaction: vi.fn(async (callback: (transaction: typeof tx) => unknown) => callback(tx)),
    });
    return tx;
  }
  it("archives and releases only an expired reservation without a payment attempt", async () => {
    const tx = setup();
    await expect(processExpiredUnchargedRaffleReservations()).resolves.toBe(1);
    expect(tx.execute).toHaveBeenCalledTimes(4);
  });
  it.each([
    { expired: 0 }, { paymentStatus: "paid" }, { paymentExternalId: "raffle_8" },
    { paymentChargeId: "charge" }, { paymentProofUrl: "proof" }, { paymentProofMimeType: "image/png" },
  ])("does not release protected reservation %j", async (override) => {
    const tx = setup(override);
    await expect(processExpiredUnchargedRaffleReservations()).resolves.toBe(0);
    expect(tx.execute).toHaveBeenCalledTimes(2);
  });
  it.each([{ paymentMethod: "manual" }, { status: "closed" }, { autoDrawState: "processing" }])(
    "does not release protected raffle %j", async (override) => {
      const tx = setup({}, override);
      await expect(processExpiredUnchargedRaffleReservations()).resolves.toBe(0);
      expect(tx.execute).toHaveBeenCalledTimes(1);
    }
  );
});

describe("automatic reconciliation of unpaid terminal PIX", () => {
  const reference = { id: 8, raffleId: 3, paymentExternalId: "raffle_8",
    paymentChargeId: "chg_0123456789abcdef0123456789abcdef", paymentAmountCents: 500 };
  const charge: ValidraCharge = { id: reference.paymentChargeId, external_id: reference.paymentExternalId,
    status: "expired", amount: "5.00", pix_copy_paste: null, qr_code_png_base64: null,
    expires_at: "2026-12-07T00:05:00Z", updated_at: "2026-12-07T00:05:01Z",
    payment: null, amount_refunded: "0.00" };
  it("requires a matching provider terminal status without any money evidence", () => {
    expect(verifiedUnpaidRaffleTerminal(reference, charge, Date.parse("2026-12-08T00:00:00Z"))).toBe(true);
    for (const override of [
      { status: "active" }, { status: "processing" }, { status: "paid" }, { status: "unknown" },
      { amount: "6.00" }, { external_id: "different" }, { id: "chg_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" },
      { amount_refunded: "5.00" }, { paid_after_expiration: true }, { paid_after_cancellation: true },
      { payment: { end_to_end_id: "example", amount: "5.00", paid_at: "2026-12-07T00:05:02Z" } },
      { expires_at: "2099-12-08T00:00:00Z" }, { expires_at: null },
    ]) expect(verifiedUnpaidRaffleTerminal(reference, { ...charge, ...override }, Date.parse("2026-12-08T00:00:00Z"))).toBe(false);
  });
  it("accepts authenticated cancellation without expiry but never with mismatched identity or money evidence", () => {
    const cancelled = { ...charge, status: "cancelled", expires_at: null };
    expect(verifiedUnpaidRaffleTerminal(reference, cancelled)).toBe(true);
    for (const override of [
      { status: "active" }, { status: "expired" }, { status: "paid" },
      { external_id: "wrong" }, { id: "chg_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" }, { amount: "12.00" },
      { amount_refunded: "5.00" }, { paid_after_expiration: true }, { paid_after_cancellation: true },
      { payment: { end_to_end_id: "example", amount: "5.00", paid_at: "2026-12-10T00:00:00Z" } },
    ]) expect(verifiedUnpaidRaffleTerminal(reference, { ...cancelled, ...override })).toBe(false);
  });
  it("releases a legacy bound cancelled PIX without expiry without creating another charge", async () => {
    const row = { ...reference, number: 76, customerPhone: "5511999999999", paymentStatus: "pending",
      paymentProofUrl: null, paymentProofMimeType: null, rafflePaymentMethod: "automatic",
      raffleStatus: "open", raffleAutomaticPaymentAuthorized: 1 };
    const tx = { execute: vi.fn()
      .mockResolvedValueOnce([[{ status: "open", autoDrawState: "idle", paymentMethod: "automatic" }]])
      .mockResolvedValueOnce([[row]])
      .mockResolvedValueOnce([{ affectedRows: 1 }])
      .mockResolvedValueOnce([{ affectedRows: 1 }]) };
    const db = { execute: vi.fn().mockResolvedValueOnce([[row]]),
      transaction: vi.fn(async (callback: (transaction: typeof tx) => unknown) => callback(tx)) };
    getDbMock.mockResolvedValue(db);
    requireCustomerSessionMock.mockResolvedValue({ phone: row.customerPhone });
    getChargeMock.mockResolvedValue({ ...charge, status: "cancelled", expires_at: null });
    validraChargeIsPaidMock.mockReturnValue(false);
    createChargeMock.mockClear();
    await expect(createRaffleAutomaticCharge({ entryId: 8, cpToken: "c".repeat(32), phone: "11999999999" }))
      .resolves.toMatchObject({ status: "cancelled", reservationReleased: true, qrCodePngBase64: null });
    expect(createChargeMock).not.toHaveBeenCalled();
    expect(tx.execute).toHaveBeenCalledTimes(4);
  });
  it("archives and releases a verified unpaid reservation in one transaction", async () => {
    const tx = { execute: vi.fn()
      .mockResolvedValueOnce([[{ status: "open", autoDrawState: "idle", paymentMethod: "automatic" }]])
      .mockResolvedValueOnce([[{ ...reference, paymentStatus: "pending", paymentProofUrl: null, paymentProofMimeType: null }]])
      .mockResolvedValueOnce([{ affectedRows: 1 }]).mockResolvedValueOnce([{ affectedRows: 1 }]) };
    const db = { execute: vi.fn().mockResolvedValueOnce([[reference]]),
      transaction: vi.fn(async (callback: (transaction: typeof tx) => unknown) => callback(tx)) };
    getDbMock.mockResolvedValue(db);
    const provider = { getCharge: vi.fn().mockResolvedValue(charge) };
    await expect(processPendingRafflePaymentChecks(provider as unknown as Parameters<typeof processPendingRafflePaymentChecks>[0])).resolves.toBe(1);
    expect(tx.execute).toHaveBeenCalledTimes(4);
    expect(db.execute).toHaveBeenCalledOnce();
  });
});

describe("grouped reservation validation", () => {
  it("calculates one server-side total for distinct reserved numbers", () => {
    expect(normalizedRaffleBatchIds([38, 12, 25])).toEqual([12, 25, 38]);
    expect(raffleBatchTotal([{ paymentAmountCents: 500 }, { paymentAmountCents: "500" }, { paymentAmountCents: 500 }])).toBe(1500);
  });
  it("rejects duplicate, invalid and excessive group ids", () => {
    for (const ids of [[1, 1], [1, 0], [1], Array.from({length: 11}, (_, i) => i + 1)]) {
      expect(() => normalizedRaffleBatchIds(ids)).toThrow();
    }
    expect(() => raffleBatchTotal([{ paymentAmountCents: 500 }, { paymentAmountCents: null }])).toThrow();
  });
});

describe("payment mode change for an existing raffle", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    validraApiConfiguredMock.mockReturnValue(true);
    checkReadinessMock.mockResolvedValue({ ready: true });
  });
  it("switches an open automatic raffle to manual even when the provider is unavailable", async () => {
    const tx = { execute: vi.fn()
      .mockResolvedValueOnce([[{ paymentMethod: "automatic", status: "open", autoDrawState: "idle", pricePerNumberCents: 1200 }]])
      .mockResolvedValueOnce([{ affectedRows: 1 }]) };
    getDbMock.mockResolvedValue({ transaction: vi.fn(async callback => callback(tx)) });
    validraApiConfiguredMock.mockReturnValue(false);
    await expect(setRafflePaymentMethod(3, "manual")).resolves.toEqual({ success: true, paymentMethod: "manual" });
    expect(tx.execute).toHaveBeenCalledTimes(2);
    expect(checkReadinessMock).not.toHaveBeenCalled();
    expect(createChargeMock).not.toHaveBeenCalled();
  });
  it("blocks return to automatic if a manual reservation is not reconciled", async () => {
    const tx = { execute: vi.fn()
      .mockResolvedValueOnce([[{ paymentMethod: "manual", status: "open", autoDrawState: "idle", pricePerNumberCents: 1200 }]])
      .mockResolvedValueOnce([[{ id: 8 }]]) };
    getDbMock.mockResolvedValue({ transaction: vi.fn(async callback => callback(tx)) });
    await expect(setRafflePaymentMethod(3, "automatic")).rejects.toMatchObject({ code: "CONFLICT" });
    expect(tx.execute).toHaveBeenCalledTimes(2);
    expect(createChargeMock).not.toHaveBeenCalled();
  });
  it("allows return to automatic after manual reservations are resolved", async () => {
    const tx = { execute: vi.fn()
      .mockResolvedValueOnce([[{ paymentMethod: "manual", status: "open", autoDrawState: "idle", pricePerNumberCents: 1200 }]])
      .mockResolvedValueOnce([[]]).mockResolvedValueOnce([{ affectedRows: 1 }]) };
    getDbMock.mockResolvedValue({ transaction: vi.fn(async callback => callback(tx)) });
    await expect(setRafflePaymentMethod(3, "automatic")).resolves.toEqual({ success: true, paymentMethod: "automatic" });
    expect(tx.execute).toHaveBeenCalledTimes(3);
  });
  it("does not permit changing the payment mode of a drawn raffle", async () => {
    const tx = { execute: vi.fn().mockResolvedValueOnce([[{ paymentMethod: "automatic", status: "drawn", autoDrawState: "completed", pricePerNumberCents: 1200 }]]) };
    getDbMock.mockResolvedValue({ transaction: vi.fn(async callback => callback(tx)) });
    await expect(setRafflePaymentMethod(3, "manual")).rejects.toMatchObject({ code: "CONFLICT" });
    expect(tx.execute).toHaveBeenCalledTimes(1);
  });
  it("forbids manual confirmation or reversal of a bank-linked entry even after switching", async () => {
    const tx = { execute: vi.fn()
      .mockResolvedValueOnce([[{ paymentMethod: "manual" }]])
      .mockResolvedValueOnce([[{ paymentStatus: "paid", paymentExternalId: "raffle_8", paymentChargeId: "chg_0123456789abcdef0123456789abcdef" }]]) };
    getDbMock.mockResolvedValue({ execute: vi.fn().mockResolvedValueOnce([[{ raffleId: 3 }]]),
      transaction: vi.fn(async callback => callback(tx)) });
    await expect(updateManualRaffleEntryPayment(8, "pending")).rejects.toMatchObject({ code: "CONFLICT" });
    expect(tx.execute).toHaveBeenCalledTimes(2);
  });
  it("allows normal manual confirmation for an unbound entry", async () => {
    const tx = { execute: vi.fn()
      .mockResolvedValueOnce([[{ paymentMethod: "manual" }]])
      .mockResolvedValueOnce([[{ paymentStatus: "pending", paymentExternalId: null, paymentChargeId: null }]])
      .mockResolvedValueOnce([{ affectedRows: 1 }]) };
    getDbMock.mockResolvedValue({ execute: vi.fn().mockResolvedValueOnce([[{ raffleId: 3 }]]),
      transaction: vi.fn(async callback => callback(tx)) });
    await expect(updateManualRaffleEntryPayment(8, "paid")).resolves.toBeUndefined();
    expect(tx.execute).toHaveBeenCalledTimes(3);
  });
  it("rejects new automatic PIX and proof uploads for bank-linked reservations in manual mode", async () => {
    const row = { id: 8, raffleId: 3, number: 76, customerPhone: "5511999999999",
      paymentStatus: "pending", paymentAmountCents: 1200, paymentExternalId: null, paymentChargeId: null,
      paymentProofUrl: null, rafflePaymentMethod: "manual", raffleStatus: "open", raffleAutomaticPaymentAuthorized: 0 };
    const execute = vi.fn().mockResolvedValueOnce([[row]]).mockResolvedValueOnce([[{...row, paymentExternalId: "raffle_8"}]]);
    const db = { execute, transaction: vi.fn() };
    getDbMock.mockResolvedValue(db);
    requireCustomerSessionMock.mockResolvedValue({ phone: row.customerPhone });
    await expect(createRaffleAutomaticCharge({ entryId: 8, cpToken: "c".repeat(32), phone: "11999999999" }))
      .rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(submitRafflePaymentProof({ entryId: 8, cpToken: "c".repeat(32), phone: "11999999999",
      fileKey: "order-docs/5511999999999-raffle-proof-abcd1234.jpg", mimeType: "image/jpeg" }))
      .rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(db.transaction).not.toHaveBeenCalled();
    expect(createChargeMock).not.toHaveBeenCalled();
  });
  it("reconciles a cancelled legacy PIX after the raffle has switched to manual", async () => {
    const reference = { id: 8, raffleId: 3, paymentExternalId: "raffle_8",
      paymentChargeId: "chg_0123456789abcdef0123456789abcdef", paymentAmountCents: 1200 };
    const row = {...reference, number: 76, customerPhone: "5511999999999", paymentStatus: "pending",
      paymentProofUrl: null, paymentProofMimeType: null, rafflePaymentMethod: "manual", raffleStatus: "open",
      raffleAutomaticPaymentAuthorized: 0 };
    const tx = { execute: vi.fn()
      .mockResolvedValueOnce([[{ status: "open", autoDrawState: "idle", paymentMethod: "manual" }]])
      .mockResolvedValueOnce([[row]]).mockResolvedValueOnce([{ affectedRows: 1 }]).mockResolvedValueOnce([{ affectedRows: 1 }]) };
    getDbMock.mockResolvedValue({ execute: vi.fn().mockResolvedValueOnce([[row]]),
      transaction: vi.fn(async callback => callback(tx)) });
    requireCustomerSessionMock.mockResolvedValue({ phone: row.customerPhone });
    getChargeMock.mockResolvedValue({ id: reference.paymentChargeId, external_id: reference.paymentExternalId,
      amount: "12.00", status: "cancelled", pix_copy_paste: null, qr_code_png_base64: null, expires_at: null,
      payment: null, amount_refunded: "0.00" });
    validraChargeIsPaidMock.mockReturnValue(false);
    await expect(createRaffleAutomaticCharge({entryId: 8, cpToken: "c".repeat(32), phone: "11999999999"}))
      .resolves.toMatchObject({ status: "cancelled", reservationReleased: true });
    expect(createChargeMock).not.toHaveBeenCalled();
    expect(getChargeMock).toHaveBeenCalledOnce();
    expect(tx.execute).toHaveBeenCalledTimes(4);
  });
});

describe("manual grouped raffle payment", () => {
  const gid = "01234567-89ab-4cde-8fab-0123456789ab";
  const phone = "5511999999999";
  const group = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(id => ({
    id, number: id, customerPhone: phone, paymentStatus: "pending",
    paymentAmountCents: 1200, paymentExternalId: null, paymentChargeId: null,
    manualPaymentGroupId: gid, paymentProofUrl: null, paymentProofMimeType: null,
  }));
  const ownerRow = {...group[0], raffleId: 3, rafflePaymentMethod: "manual", raffleStatus: "open"};
  const proof = { entryId: 1, cpToken: "c".repeat(32), phone: "11999999999",
    fileKey: "order-docs/5511999999999-raffle-proof-abcd1234.jpg", mimeType: "image/jpeg", manualGroupId: gid };
  beforeEach(() => { vi.clearAllMocks(); requireCustomerSessionMock.mockResolvedValue({ phone }); });
  function fixture(rows: unknown[], lookup: unknown = {raffleId: 3}) {
    const tx = { execute: vi.fn() };
    for (const row of rows) tx.execute.mockResolvedValueOnce(row);
    const db = { execute: vi.fn().mockResolvedValueOnce([[lookup]]), transaction: vi.fn(async (cb: (transaction: typeof tx) => unknown) => cb(tx)) };
    getDbMock.mockResolvedValue(db);
    return tx;
  }
  it("accepts exactly one proof for ten numbers in one transaction", async () => {
    const tx = fixture([[[{paymentMethod: "manual", status: "open", autoDrawState: "idle"}]], [[ownerRow]], [[]], [group], [{affectedRows: 10}]], ownerRow);
    await expect(submitRafflePaymentProof(proof)).resolves.toEqual({success: true});
    expect(tx.execute).toHaveBeenCalledTimes(5);
    expect(createChargeMock).not.toHaveBeenCalled();
  });
  it("rejects proof for a group containing another customer or a bank charge", async () => {
    for (const changed of [{customerPhone: "5500000000000"}, {paymentExternalId: "raffle_7"}]) {
      const tx = fixture([[[{paymentMethod: "manual", status: "open", autoDrawState: "idle"}]], [[ownerRow]], [[]], [[...group.slice(0,9), {...group[9], ...changed}]]], ownerRow);
      await expect(submitRafflePaymentProof(proof)).rejects.toMatchObject({code: "CONFLICT"});
      expect(tx.execute).toHaveBeenCalledTimes(4);
    }
  });
  it("rejects previously refused proof before any group mutation", async () => {
    const tx = fixture([[[{paymentMethod: "manual", status: "open", autoDrawState: "idle"}]], [[ownerRow]], [[{id: 99}]]], ownerRow);
    await expect(submitRafflePaymentProof(proof)).rejects.toMatchObject({code: "CONFLICT"});
    expect(tx.execute).toHaveBeenCalledTimes(3);
  });
  it("does not submit proof after a raffle is closed or drawing", async () => {
    for (const state of [{status: "closed", autoDrawState: "idle"}, {status: "open", autoDrawState: "processing"}]) {
      const tx = fixture([[[{paymentMethod: "manual", ...state}]]], ownerRow);
      await expect(submitRafflePaymentProof(proof)).rejects.toMatchObject({code: "CONFLICT"});
      expect(tx.execute).toHaveBeenCalledTimes(1);
    }
  });
  it("does not allow partial confirmation from an old admin tab", async () => {
    const tx = fixture([[[{paymentMethod: "manual"}]], [[ownerRow]]]);
    await expect(updateManualRaffleEntryPayment(1, "paid")).rejects.toMatchObject({code: "CONFLICT"});
    expect(tx.execute).toHaveBeenCalledTimes(2);
  });
  it("confirms all ten entries only after the shared proof is present", async () => {
    const tx = fixture([[[{paymentMethod: "manual"}]], [[ownerRow]], [group.map(item => ({...item, paymentProofUrl: "https://example.invalid/proof", paymentProofMimeType: "image/jpeg"}))], [{affectedRows: 10}]]);
    await expect(updateManualRaffleEntryPayment(1, "paid", gid)).resolves.toBeUndefined();
    expect(tx.execute).toHaveBeenCalledTimes(4);
  });
  it("refuses to confirm the lot without a common receipt", async () => {
    const tx = fixture([[[{paymentMethod: "manual"}]], [[ownerRow]], [group]]);
    await expect(updateManualRaffleEntryPayment(1, "paid", gid)).rejects.toMatchObject({code: "CONFLICT"});
    expect(tx.execute).toHaveBeenCalledTimes(3);
  });
  it("rejects a partial group update so the real transaction rolls back", async () => {
    fixture([[[{paymentMethod: "manual", status: "open", autoDrawState: "idle"}]], [[ownerRow]], [[]], [group], [{affectedRows: 9}]], ownerRow);
    await expect(submitRafflePaymentProof(proof)).rejects.toThrow("manual_group_partial_proof");
  });
  it("protects grouped entries from old single release calls", async () => {
    const tx = fixture([[[{paymentMethod: "manual", status: "open"}]], [[ownerRow]]]);
    await expect(releaseRaffleEntrySafely(3, 1)).resolves.toEqual({status: "release_failed"});
    expect(tx.execute).toHaveBeenCalledTimes(2);
  });
  it("releases the whole unpaid group only on explicit request", async () => {
    const tx = fixture([[[{paymentMethod: "manual", status: "open"}]], [[ownerRow]], [group], [{affectedRows: 10}]]);
    await expect(releaseRaffleEntrySafely(3, 1, gid)).resolves.toEqual({status:"released",number:1,numbers:[1,2,3,4,5,6,7,8,9,10]});
    expect(tx.execute).toHaveBeenCalledTimes(4);
  });
  it("protects the complete group if any proof was sent", async () => {
    const tx = fixture([[[{paymentMethod: "manual", status: "open"}]], [[ownerRow]], [[...group.slice(0,9), {...group[9],paymentProofUrl:"https://example.invalid/proof"}]]]);
    await expect(releaseRaffleEntrySafely(3, 1, gid)).resolves.toEqual({status: "payment_proof_pending"});
    expect(tx.execute).toHaveBeenCalledTimes(3);
  });
});
