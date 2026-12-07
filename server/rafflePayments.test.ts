import { beforeEach, describe, expect, it, vi } from "vitest";

const { getDbMock, requireCustomerSessionMock } = vi.hoisted(() => ({
  getDbMock: vi.fn(),
  requireCustomerSessionMock: vi.fn(),
}));

vi.mock("./db", () => ({ getDb: getDbMock }));
vi.mock("./customerSession", () => ({ requireCustomerSession: requireCustomerSessionMock }));

import { createRaffleAutomaticCharge, getRaffleAutomaticPaymentReadiness, submitRafflePaymentProof } from "./rafflePayments";

describe("raffle payments", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("does not probe ValidraPay while the automatic checkout release gate is closed", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    try {
      await expect(getRaffleAutomaticPaymentReadiness()).resolves.toEqual({
        ready: false,
        reason: "checkout_not_released",
      });
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("does not create an automatic charge for a pending entry while ValidraPay is locked", async () => {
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
    };
    const db = {
      execute: vi.fn().mockResolvedValue([[row]]),
      transaction: vi.fn(),
    };
    getDbMock.mockResolvedValue(db);
    requireCustomerSessionMock.mockResolvedValue({ phone: row.customerPhone });
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    try {
      await expect(createRaffleAutomaticCharge({
        entryId: 8,
        cpToken: "c".repeat(32),
        phone: "11999999999",
      })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      expect(db.transaction).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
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
