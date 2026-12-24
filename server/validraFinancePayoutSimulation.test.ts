import { describe, expect, it } from "vitest";
import { AUTO_PAYOUT_ENABLED, decimalAmount, parseOfficialPreview, planSimulation,
  preparePreviewRequest, simulationKeys, type SimulationEvidence } from "./validraFinancePayoutSimulation";

const now = Date.parse("2026-12-24T12:00:00Z");
const cycleId = "a".repeat(64);
const raw = {
  id: "pvw_" + "1".repeat(32), status: "ready",
  recipient: { name: "TITULAR FICTICIO", document_masked: "***.123.456-**", institution_name: "BANCO FICTICIO", ispb: "12345678" },
  ownership: "own", new_destination: false, amount: "99.50", fee: "0.50", total: "100.00",
  checks: { within_limits: true, balance_covers_fee: true, max_sendable: "99.50" },
  expires_at: "2026-12-24T12:10:00Z",
};
const evidence: SimulationEvidence = {
  mode: "simulation", role: "holder", writeScope: true, readScope: true, mandateConfirmed: false,
  cooldownUntilMs: now - 1, checkedAtMs: now, availableCents: 10000,
  institutionAvailableCents: 10000, reserveCents: 0, maxOrderCents: 10000,
};
function input(rawPreview = raw, e = evidence) {
  return { cycleId, rawPreview, evidence: e, expectedAmountCents: 9950, nowMs: now,
    confirmedPreviewHash: parseOfficialPreview(rawPreview, 9950, now).confirmationHash };
}
describe("ValidraPay Phase 2B isolated protocol", () => {
  it("keeps real payout structurally disabled", () => {
    expect(AUTO_PAYOUT_ENABLED).toBe(false);
  });
  it("reproduces the official preview HMAC test vector", () => {
    const req = preparePreviewRequest("+5511999990000", 1000, "idem-0001-vetor",
      "vps_ABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRST", 1792670400);
    expect(req.body).toBe('{"pix_key":"+5511999990000","amount":"10.00"}');
    expect(req.path).toBe("/v1/payouts/preview");
    expect(req.headers["Validra-Request-Signature"]).toBe("t=1792670400,v1=c24a5ff9a8081456ce1e2d1f7fb2911e231bfba47ff4bef5b8326ba10231d4a3");
    expect(req.headers).not.toHaveProperty("Authorization");
  });
  it("keeps cents exact and rejects nonpositive or fractional cents", () => {
    expect(decimalAmount(9950)).toBe("99.50");
    for (const value of [0, -1, 1.1, Infinity, NaN]) expect(() => decimalAmount(value)).toThrow("invalid_amount");
  });
  it("uses stable distinct preview and order idempotency keys", () => {
    expect(simulationKeys(cycleId)).toEqual(simulationKeys(cycleId));
    expect(simulationKeys(cycleId).previewKey).not.toBe(simulationKeys(cycleId).orderKey);
    expect(simulationKeys(cycleId).orderKey).not.toBe(simulationKeys("b".repeat(64)).orderKey);
    expect(() => simulationKeys("random-poll")).toThrow("invalid_cycle");
  });
  it("validates amount, fee, expiry and the masked recipient", () => {
    for (const changed of [
      { amount: "99.51" }, { fee: "0.51" }, { total: "99.99" },
      { expires_at: "2026-12-24T12:00:00Z" }, { expires_at: "2026-12-24T12:10:01Z" },
      { recipient: { ...raw.recipient, document_masked: "12345678901" } },
    ]) expect(() => parseOfficialPreview({ ...raw, ...changed }, 9950, now)).toThrow("invalid_preview");
  });
  it("binds confirmation to the exact recipient and preview", () => {
    const original = input();
    expect(() => planSimulation({ ...original, confirmedPreviewHash: null })).toThrow("recipient_not_confirmed");
    expect(() => planSimulation({ ...original, rawPreview: { ...raw, recipient: { ...raw.recipient, name: "OUTRO TITULAR" } } })).toThrow("recipient_not_confirmed");
  });
  it("blocks third-party destinations and invalid limits", () => {
    expect(() => planSimulation(input({ ...raw, ownership: "third_party" }))).toThrow("third_party_blocked");
    expect(() => planSimulation(input({ ...raw, checks: { ...raw.checks, within_limits: false } }))).toThrow("limit_blocked");
  });
  it("requires scopes, cooldown and current evidence", () => {
    expect(() => planSimulation(input(raw, { ...evidence, writeScope: false }))).toThrow("authorization_missing");
    expect(() => planSimulation(input(raw, { ...evidence, cooldownUntilMs: now + 1 }))).toThrow("cooldown");
    expect(() => planSimulation(input(raw, { ...evidence, checkedAtMs: now - 60001 }))).toThrow("stale_balance");
  });
  it("requires independent simulated institution balance and explicit mandate for representative", () => {
    const repPreview = { ...raw, checks: { ...raw.checks, balance_covers_fee: null as unknown as boolean } };
    const rep = { ...evidence, role: "representative" as const };
    expect(() => planSimulation(input(repPreview, rep))).toThrow("authorization_missing");
    expect(() => planSimulation(input(repPreview, { ...rep, mandateConfirmed: true, institutionAvailableCents: null }))).toThrow("balance_not_verified");
    expect(planSimulation(input(repPreview, { ...rep, mandateConfirmed: true })).mode).toBe("simulation");
  });
  it("includes the fee, threshold, local reserve and order cap", () => {
    expect(planSimulation(input()).totalCents).toBe(10000);
    for (const changed of [
      { availableCents: 9999 }, { institutionAvailableCents: 9999 },
      { reserveCents: 1 }, { maxOrderCents: 9949 },
    ]) expect(() => planSimulation(input(raw, { ...evidence, ...changed }))).toThrow("insufficient_or_local_limit");
  });
});
