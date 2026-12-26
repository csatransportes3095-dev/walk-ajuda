import { describe, expect, it } from "vitest";
import { AUTO_PAYOUT_ENABLED, decimalAmount, parseOfficialPreview, planSimulation,
  preparePreviewRequest, simulationKeys, classifyPreviewFixture, classifyPayoutFixture, type SimulationEvidence } from "./validraFinancePayoutSimulation";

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
  it("rejects insufficient masking, malformed documents and bidi controls in recipient text", () => {
    for (const recipient of [
      { ...raw.recipient, document_masked: "123.456.789-0*" },
      { ...raw.recipient, document_masked: "****not-a-document" },
      { ...raw.recipient, name: "TITULAR\u202eFICTICIO" },
      { ...raw.recipient, institution_name: "BANCO\u2066FICTICIO" },
    ]) expect(() => parseOfficialPreview({ ...raw, recipient }, 9950, now)).toThrow("invalid_preview");
  });
  it("does not treat an informational third-party preview as permission to send", () => {
    const rawPreview = { ...raw, ownership: "third_party", amount: "5.00", fee: "0.50", total: "5.50",
      checks: { within_limits: true, balance_covers_fee: null, max_sendable: null } };
    const confirmedPreviewHash = parseOfficialPreview(rawPreview, 500, now).confirmationHash;
    const candidate = { cycleId, rawPreview, expectedAmountCents: 500, confirmedPreviewHash, evidence, nowMs: now };
    expect(() => planSimulation(candidate)).toThrow("third_party_blocked");
    const own = { ...rawPreview, ownership: "own", checks: { ...rawPreview.checks, max_sendable: "5.00" } };
    expect(() => planSimulation({ ...candidate, rawPreview: own,
      confirmedPreviewHash: parseOfficialPreview(own, 500, now).confirmationHash })).toThrow("balance_not_verified");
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


describe("Phase 2B preview recovery and reconciliation fixtures", () => {
  const classify = (response: Parameters<typeof classifyPreviewFixture>[0]["response"], attempt = 1, nowMs = now) =>
    classifyPreviewFixture({ response, attempt, nowMs, startedMs: now, expectedAmountCents: 9950 });
  it("recognizes only a valid successful preview", () => {
    expect(classify({ status: 201, body: raw }).action).toBe("ready");
    expect(classify({ status: 201, body: { ...raw, total: "0.00" } })).toEqual({ action: "review", reason: "invalid_response" });
    expect(classify({ status: 200, body: raw }).action).toBe("review");
  });
  it("respects Retry-After, using only the same preview operation", () => {
    expect(classify({ status: 503, body: { code: "preview_pending" }, retryAfter: "17" })).toEqual({ action: "retry_same_preview", notBeforeMs: now + 17_000 });
    expect(classify({ status: 429, body: { code: "rate_limited" }, retryAfter: "1" }, 2)).toEqual({ action: "retry_same_preview", notBeforeMs: now + 4000 });
    expect(classify(null).action).toBe("retry_same_preview");
    expect(classify({ status: 409, body: { code: "request_in_progress" } }).action).toBe("retry_same_preview");
  });
  it("halts on excessive, malformed or exhausted retry budgets", () => {
    expect(classify(null, 3)).toEqual({ action: "review", reason: "retry_budget" });
    expect(classify({ status: 429, body: { code: "rate_limited" }, retryAfter: "301" })).toEqual({ action: "review", reason: "retry_budget" });
    expect(classify({ status: 503, body: { code: "preview_pending" }, retryAfter: "-1" })).toEqual({ action: "review", reason: "invalid_response" });
    expect(classify(null, 2, now + 299000)).toEqual({ action: "review", reason: "retry_budget" });
  });
  it("never retries idempotency conflicts, forbidden, cooldown or unknown responses", () => {
    expect(classify({ status: 409, body: { code: "idempotency_key_reused" } })).toEqual({ action: "review", reason: "idempotency_conflict" });
    for (const [status, code] of [[401, "signature_expired"], [403, "forbidden"], [422, "cooldown_active"], [422, "destination_unavailable"], [503, "unknown"] ] as const)
      expect(classify({ status, body: { code } }).action).toBe("review");
  });
  const payout = {
    id: "pay_" + "2".repeat(32), status: "settled", amount: "99.50", fee: "0.50",
    recipient: { name: raw.recipient.name, document_masked: raw.recipient.document_masked, institution_name: raw.recipient.institution_name },
    ownership: "own", end_to_end_id: "E" + "1".repeat(31),
    created_at: "2026-12-24T11:59:00Z", updated_at: "2026-12-24T12:00:00Z",
  };
  const expected = { providerId: payout.id, amountCents: 9950, feeCents: 50, recipient: payout.recipient,
    ownership: "own" as const, lastObservedMs: now - 30000, nowMs: now };
  it("requires a matching provider identifier, amount, fee, recipient and settlement reference", () => {
    expect(classifyPayoutFixture(payout, expected)).toBe("simulated_settled");
    for (const changed of [
      { id: "pay_" + "3".repeat(32) }, { amount: "99.51" }, { fee: "0.51" },
      { recipient: { ...payout.recipient, name: "OUTRO TITULAR" } }, { end_to_end_id: null },
      { end_to_end_id: "fake" }, { ownership: "third_party" },
      { updated_at: "2026-12-24T11:59:10Z" }, { updated_at: "2026-12-24T12:01:00Z" },
    ]) expect(classifyPayoutFixture({ ...payout, ...changed }, expected)).toBe("review");
  });
  it("keeps nonfinal, refunded, failed and unknown outcomes from releasing a new order", () => {
    for (const status of ["processing", "pending_approval"]) {
      expect(classifyPayoutFixture({ ...payout, status, end_to_end_id: null }, expected)).toBe("pending");
      expect(classifyPayoutFixture({ ...payout, status }, expected)).toBe("review");
    }
    for (const status of ["rejected", "failed", "cancelled", "refunded_by_recipient", "partially_refunded_by_recipient", "unknown"])
      expect(classifyPayoutFixture({ ...payout, status }, expected)).toBe("review");
  });
});


describe("Phase 2C readiness after cooldown and fee-inclusive allowance", () => {
  function fixture(amountCents: number, feeCents: number, changes: Partial<SimulationEvidence> = {}) {
    const rawPreview = { ...raw, amount: decimalAmount(amountCents), fee: decimalAmount(feeCents),
      total: decimalAmount(amountCents + feeCents),
      checks: { ...raw.checks, max_sendable: decimalAmount(amountCents) } };
    return { cycleId, rawPreview, expectedAmountCents: amountCents, nowMs: now,
      confirmedPreviewHash: parseOfficialPreview(rawPreview, amountCents, now).confirmationHash,
      evidence: { ...evidence, ...changes } };
  }
  it("rejects a cached check made before the security hold expired", () => {
    expect(() => planSimulation(fixture(9708, 292, {
      cooldownUntilMs: now - 1000, checkedAtMs: now - 1001,
    }))).toThrow("stale_balance");
  });
  it("does not proceed during the cooldown even when synthetic funds cover the fee", () => {
    expect(() => planSimulation(fixture(9708, 292, { cooldownUntilMs: now + 1 }))).toThrow("cooldown");
    expect(planSimulation(fixture(9708, 292, { cooldownUntilMs: now })).totalCents).toBe(10000);
  });
  it("treats the R$100 threshold as total availability, not net transfer", () => {
    const result = planSimulation(fixture(9708, 292));
    expect(result.amountCents).toBe(9708);
    expect(result.feeCents).toBe(292);
    expect(result.totalCents).toBe(10000);
    expect(() => planSimulation(fixture(10000, 300))).toThrow("insufficient_or_local_limit");
    expect(planSimulation(fixture(10000, 300, {
      availableCents: 10300, institutionAvailableCents: 10300,
    })).totalCents).toBe(10300);
  });
  it("blocks low representative allowance even when the simulated institution balance is high", () => {
    const data = fixture(9708, 292, { role: "representative", mandateConfirmed: true,
      availableCents: 64, institutionAvailableCents: 300000 });
    const rawPreview = { ...data.rawPreview, checks: { ...data.rawPreview.checks, balance_covers_fee: null } };
    expect(() => planSimulation({ ...data, rawPreview,
      confirmedPreviewHash: parseOfficialPreview(rawPreview, 9708, now).confirmationHash,
    })).toThrow("insufficient_or_local_limit");
  });
  it("enforces the documented R$5 to R$1000 transfer range even when a fixture claims larger limits", () => {
    const ample = { availableCents: 200000, institutionAvailableCents: 200000, maxOrderCents: 200000 };
    expect(() => planSimulation(fixture(499, 50, ample))).toThrow("limit_blocked");
    expect(() => planSimulation(fixture(100001, 3001, ample))).toThrow("limit_blocked");
    expect(planSimulation(fixture(500, 50, ample)).amountCents).toBe(500);
    expect(planSimulation(fixture(100000, 3000, ample)).amountCents).toBe(100000);
  });
  it("requires separate valid mandate and institution evidence after expiry for representatives", () => {
    const data = fixture(9708, 292, { role: "representative", cooldownUntilMs: now,
      mandateConfirmed: false });
    const rawPreview = { ...data.rawPreview, checks: { ...data.rawPreview.checks, balance_covers_fee: null } };
    const confirmed = { ...data, rawPreview, confirmedPreviewHash: parseOfficialPreview(rawPreview, 9708, now).confirmationHash };
    expect(() => planSimulation(confirmed)).toThrow("authorization_missing");
    expect(() => planSimulation({ ...confirmed, evidence: { ...confirmed.evidence,
      mandateConfirmed: true, institutionAvailableCents: null } })).toThrow("balance_not_verified");
  });
});
