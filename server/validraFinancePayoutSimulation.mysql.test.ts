import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createPool, type Pool } from "mysql2/promise";
import { parseOfficialPreview, type SimulationEvidence } from "./validraFinancePayoutSimulation";
import { openPayoutSimulationLedger } from "./validraFinancePayoutSimulationLedger";

const url = "mysql://root:payout_fixture_only@127.0.0.1:3306/h2_validra_payout_test";
const now = Date.parse("2026-12-24T12:00:00Z");
const evidence: SimulationEvidence = {
  mode: "simulation", role: "holder", writeScope: true, readScope: true, mandateConfirmed: false,
  cooldownUntilMs: now - 1, checkedAtMs: now, availableCents: 10000,
  institutionAvailableCents: 10000, reserveCents: 0, maxOrderCents: 10000,
};
const makeInput = (cycle: number, preview: number = cycle, name = "TITULAR FICTICIO") => {
  const rawPreview = {
    id: "pvw_" + preview.toString(16).padStart(32, "0"), status: "ready",
    recipient: { name, document_masked: "***.123.456-**", institution_name: "BANCO FICTICIO", ispb: "12345678" },
    ownership: "own", new_destination: false, amount: "99.50", fee: "0.50", total: "100.00",
    checks: { within_limits: true, balance_covers_fee: true, max_sendable: "99.50" },
    expires_at: "2026-12-24T12:10:00Z",
  };
  return { cycleId: cycle.toString(16).padStart(64, "0"), rawPreview, evidence, expectedAmountCents: 9950, nowMs: now,
    confirmedPreviewHash: parseOfficialPreview(rawPreview, 9950, now).confirmationHash };
};
type Ledger = Awaited<ReturnType<typeof openPayoutSimulationLedger>>;
const providerId = (n: number) => "pay_" + n.toString(16).padStart(32, "0");
const e2e = (n: number) => "E" + n.toString().padStart(31, "0");
const observation = (n: number, status = "settled", offset = 1000) => ({
  id: providerId(n), status, amount: "99.50", fee: "0.50",
  recipient: { name: "TITULAR FICTICIO", document_masked: "***.123.456-**", institution_name: "BANCO FICTICIO" },
  ownership: "own", end_to_end_id: status === "settled" ? e2e(n) : null,
  created_at: new Date(now).toISOString(), updated_at: new Date(now + offset).toISOString(),
});
async function settle(ledger: Ledger, orderId: string, n: number) {
  expect(await ledger.acknowledgeFixture(orderId, providerId(n))).toBe("reserved");
  expect(await ledger.recordObservation(orderId, observation(n), now + 2000)).toBe("simulated_settled");
}

describe.skipIf(!process.env.VALIDRA_PAYOUT_SIMULATION_DATABASE_URL)("Phase 2B persistent MySQL simulation", () => {
  let first: Ledger;
  let second: Ledger;
  let resetPool: Pool;
  beforeAll(async () => {
    if (process.env.VALIDRA_PAYOUT_SIMULATION_DATABASE_URL !== url) throw Error("Disposable fixture is required");
    first = await openPayoutSimulationLedger(url);
    second = await openPayoutSimulationLedger(url);
    resetPool = createPool(url);
  });
  beforeEach(async () => {
    await resetPool.execute("DELETE FROM validra_payout_simulation_orders");
  });
  afterAll(async () => {
    await Promise.all([first?.close(), second?.close(), resetPool?.end()]);
  });
  it("refuses non-fixture databases before connection", async () => {
    for (const invalid of [
      url.replace("127.0.0.1", "db.example.test"), url.replace("h2_validra_payout_test", "production"),
      url + "?ssl=true", url.replace("payout_fixture_only", "not-the-fixture"),
    ]) await expect(openPayoutSimulationLedger(invalid)).rejects.toThrow("isolated_fixture_required");
  });
  it("serializes concurrent reservations of the same cycle across connections", async () => {
    const data = makeInput(1);
    const [a, b] = await Promise.all([first.reserve(data), second.reserve(data)]);
    expect([a.created, b.created].filter(Boolean)).toHaveLength(1);
    expect(a.orderId).toBe(b.orderId);
    expect(a.orderKey).toBe(b.orderKey);
    expect((await first.get(a.orderId))?.state).toBe("reserved");
  });
  it("fences concurrent different cycles, not just duplicate request IDs", async () => {
    const results = await Promise.allSettled([first.reserve(makeInput(2)), second.reserve(makeInput(3))]);
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    const denied = results.find(r => r.status === "rejected");
    expect(denied?.status === "rejected" && denied.reason.message).toBe("unresolved_order");
  });
  it("persists unresolved state on reconnect and never releases it on timeout", async () => {
    const worker = await openPayoutSimulationLedger(url);
    const a = await worker.reserve(makeInput(4));
    await worker.close();
    const reopened = await openPayoutSimulationLedger(url);
    try {
      expect((await reopened.get(a.orderId))?.state).toBe("reserved");
      expect((await reopened.reserve(makeInput(4))).created).toBe(false);
      await expect(reopened.reserve(makeInput(5))).rejects.toThrow("unresolved_order");
      await reopened.markReview(a.orderId);
      await expect(second.reserve(makeInput(6))).rejects.toThrow("unresolved_order");
      expect(await second.acknowledgeFixture(a.orderId, providerId(4))).toBe("review");
      expect(await second.recordObservation(a.orderId, observation(4), now + 2000)).toBe("review");
    } finally { await reopened.close(); }
  });
  it("rejects changed intent and never reuses a preview across different cycles", async () => {
    const a = await first.reserve(makeInput(7));
    await expect(second.reserve(makeInput(7, 7, "OUTRO TITULAR FICTICIO"))).rejects.toThrow("cycle_conflict");
    await settle(first, a.orderId, 7);
    expect(await second.recordObservation(a.orderId, observation(7), now + 2000)).toBe("simulated_settled");
    expect((await second.reserve(makeInput(7))).created).toBe(false);
    await expect(second.reserve(makeInput(8, 7))).rejects.toThrow("preview_already_used");
    expect((await second.reserve(makeInput(8))).created).toBe(true);
  });
  it("persists the conservative daily debit cap across connections", async () => {
    for (let i = 10; i < 20; i++) {
      const order = await first.reserve(makeInput(i));
      await settle(second, order.orderId, i);
    }
    await expect(second.reserve(makeInput(20))).rejects.toThrow("local_day_limit");
  });
  it("does not accept settlement without a previously bound synthetic acknowledgment", async () => {
    const a = await first.reserve(makeInput(21));
    expect(await first.recordObservation(a.orderId, observation(21), now + 2000)).toBe("review");
    expect(await second.acknowledgeFixture(a.orderId, providerId(21))).toBe("review");
    await expect(second.reserve(makeInput(22))).rejects.toThrow("unresolved_order");
  });
  it("persists expected recipient and provider ID across connections, rejects substitution", async () => {
    const a = await first.reserve(makeInput(23));
    await first.acknowledgeFixture(a.orderId, providerId(23));
    const reopened = await openPayoutSimulationLedger(url);
    try {
      const o = observation(23);
      expect(await reopened.recordObservation(a.orderId, {
        ...o, recipient: { ...o.recipient, name: "OUTRO TITULAR FICTICIO" },
      }, now + 2000)).toBe("review");
      expect(await first.recordObservation(a.orderId, o, now + 2000)).toBe("review");
      await expect(second.reserve(makeInput(24))).rejects.toThrow("unresolved_order");
    } finally { await reopened.close(); }
  });
  it("accepts pending then matching settlement across connections; exact replay is idempotent", async () => {
    const a = await first.reserve(makeInput(25));
    expect(await first.acknowledgeFixture(a.orderId, providerId(25))).toBe("reserved");
    expect(await second.acknowledgeFixture(a.orderId, providerId(25))).toBe("reserved");
    expect(await second.recordObservation(a.orderId, observation(25, "processing"), now + 2000)).toBe("reserved");
    await expect(first.reserve(makeInput(26))).rejects.toThrow("unresolved_order");
    const settled = observation(25, "settled", 2000);
    expect(await first.recordObservation(a.orderId, settled, now + 3000)).toBe("simulated_settled");
    expect(await second.recordObservation(a.orderId, settled, now + 3000)).toBe("simulated_settled");
    expect((await second.reserve(makeInput(26))).created).toBe(true);
  });
  it("fences a conflicting provider acknowledgment or observation", async () => {
    const a = await first.reserve(makeInput(27));
    await first.acknowledgeFixture(a.orderId, providerId(27));
    expect(await second.recordObservation(a.orderId, observation(28), now + 2000)).toBe("review");
    expect(await first.acknowledgeFixture(a.orderId, providerId(27))).toBe("review");
  });
  it("never binds a provider ID already belonging to another order", async () => {
    const a = await first.reserve(makeInput(29));
    await settle(first, a.orderId, 29);
    const b = await second.reserve(makeInput(30));
    expect(await second.acknowledgeFixture(b.orderId, providerId(29))).toBe("review");
    await expect(first.reserve(makeInput(31))).rejects.toThrow("unresolved_order");
  });
  it("does not accept the same end-to-end ID for two orders", async () => {
    const a = await first.reserve(makeInput(32));
    await settle(first, a.orderId, 32);
    const b = await second.reserve(makeInput(33));
    await second.acknowledgeFixture(b.orderId, providerId(33));
    expect(await first.recordObservation(b.orderId, {
      ...observation(33), end_to_end_id: e2e(32),
    }, now + 2000)).toBe("review");
    await expect(first.reserve(makeInput(34))).rejects.toThrow("unresolved_order");
  });
  it("fences a stale observation or a conflicting status at the same timestamp", async () => {
    const a = await first.reserve(makeInput(35));
    await first.acknowledgeFixture(a.orderId, providerId(35));
    await first.recordObservation(a.orderId, observation(35, "processing", 2000), now + 3000);
    expect(await second.recordObservation(a.orderId, observation(35, "settled", 1000), now + 3000)).toBe("review");
    await expect(first.reserve(makeInput(36))).rejects.toThrow("unresolved_order");
  });
  it("fences contradictory evidence after settlement without releasing the original E2E", async () => {
    const a = await first.reserve(makeInput(37));
    await settle(first, a.orderId, 37);
    expect(await second.recordObservation(a.orderId, observation(37, "processing", 2000), now + 3000)).toBe("review");
    expect(await first.recordObservation(a.orderId, observation(37), now + 3000)).toBe("review");
    await expect(second.reserve(makeInput(38))).rejects.toThrow("unresolved_order");
    const [rows] = await resetPool.query("SELECT settlement_id FROM validra_payout_simulation_orders WHERE order_id=?", [a.orderId]);
    expect(rows).toEqual([{ settlement_id: e2e(37) }]);
  });
  it("fences same-time contradictory observations and changed fee", async () => {
    const a = await first.reserve(makeInput(39));
    await first.acknowledgeFixture(a.orderId, providerId(39));
    await first.recordObservation(a.orderId, observation(39, "processing"), now + 2000);
    expect(await second.recordObservation(a.orderId, observation(39), now + 2000)).toBe("review");
  });
  it("fences a fee mismatch even when provider ID and recipient match", async () => {
    const a = await first.reserve(makeInput(40));
    await first.acknowledgeFixture(a.orderId, providerId(40));
    expect(await second.recordObservation(a.orderId, { ...observation(40), fee: "0.51" }, now + 2000)).toBe("review");
  });
});
