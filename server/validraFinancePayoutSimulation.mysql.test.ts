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
      await reopened.recordOutcome(a.orderId, "review");
      await expect(second.reserve(makeInput(6))).rejects.toThrow("unresolved_order");
      await expect(second.recordOutcome(a.orderId, "simulated_settled")).rejects.toThrow("immutable_outcome");
    } finally { await reopened.close(); }
  });
  it("rejects changed intent and never reuses a preview across different cycles", async () => {
    const a = await first.reserve(makeInput(7));
    await expect(second.reserve(makeInput(7, 7, "OUTRO TITULAR FICTICIO"))).rejects.toThrow("cycle_conflict");
    await first.recordOutcome(a.orderId, "simulated_settled");
    expect(await second.recordOutcome(a.orderId, "simulated_settled")).toBe("simulated_settled");
    expect((await second.reserve(makeInput(7))).created).toBe(false);
    await expect(second.reserve(makeInput(8, 7))).rejects.toThrow("preview_already_used");
    expect((await second.reserve(makeInput(8))).created).toBe(true);
  });
  it("persists the conservative daily debit cap across connections", async () => {
    for (let i = 10; i < 20; i++) {
      const order = await first.reserve(makeInput(i));
      await second.recordOutcome(order.orderId, "simulated_settled");
    }
    await expect(second.reserve(makeInput(20))).rejects.toThrow("local_day_limit");
  });
});
