import { describe, expect, it } from "vitest";
import {
  canManuallyUpdateRafflePayment,
  getRaffleEntryReleaseBlockReason,
  hasStartedRaffleAutomaticPayment,
} from "./rafflePaymentPolicy";

describe("raffle payment mutation policy", () => {
  it("blocks release while an automatic payment attempt is recorded", () => {
    expect(hasStartedRaffleAutomaticPayment("raffle_7")).toBe(true);
    expect(getRaffleEntryReleaseBlockReason({
      paymentStatus: "pending",
      paymentExternalId: "raffle_7",
    })).toBe("payment_in_progress");
  });

  it("allows releasing an unpaid reservation when no attempt was started", () => {
    expect(hasStartedRaffleAutomaticPayment(null)).toBe(false);
    expect(getRaffleEntryReleaseBlockReason({
      paymentStatus: "pending",
      paymentExternalId: null,
    })).toBeNull();
  });

  it("keeps paid entries protected and allows manual status changes only for manual raffles", () => {
    expect(getRaffleEntryReleaseBlockReason({
      paymentStatus: "paid",
      paymentExternalId: null,
    })).toBe("paid");
    expect(canManuallyUpdateRafflePayment("manual")).toBe(true);
    expect(canManuallyUpdateRafflePayment("automatic")).toBe(false);
  });
});
