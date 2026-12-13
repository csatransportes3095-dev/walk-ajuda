import { describe, expect, it } from "vitest";
import { recordH2AdsDiagnosticBatch, getH2AdsRuntimeDiagnostic } from "./h2adsRuntimeDiagnostics";
const now = Date.parse("2026-12-05T12:00:00Z");
const at = (offset: number) => new Date(now + offset).toISOString();
describe("H2 Ads read-only runtime diagnostics", () => {
  it("isolates workers and only accepts assigned open instance ids", () => {
    recordH2AdsDiagnosticBatch(11, [{ instanceId: 1, networkState: "online" }, { instanceId: 2 }], new Set([1]), now);
    expect(getH2AdsRuntimeDiagnostic(11, 1, now)?.networkState).toBe("online");
    expect(getH2AdsRuntimeDiagnostic(11, 2, now)).toBeNull();
    expect(getH2AdsRuntimeDiagnostic(12, 1, now)).toBeNull();
  });
  it("drops secrets, arbitrary error strings and stale checks from earlier sessions", () => {
    recordH2AdsDiagnosticBatch(21, [{ instanceId: 1, startedAt: at(-2000), recordAt: at(-500), lastVerifiedAt: at(-4000), killSwitchReason: "secret", proxy: "secret", url: "secret", browserConfirmed: "true", firewallRulesReported: true }], new Set([1]), now);
    const result = getH2AdsRuntimeDiagnostic(21, 1, now);
    expect(result?.recordFresh).toBe(true);
    expect(result?.lastVerifiedAt).toBeNull();
    expect(result?.failure).toBeNull();
    expect(result?.browserConfirmed).toBe(false);
    expect(JSON.stringify(result)).not.toContain("secret");
    expect(getH2AdsRuntimeDiagnostic(21, 1, now + 91_000)).toBeNull();
  });
  it("reports a stale local record as stale even when the Worker is online", () => {
    recordH2AdsDiagnosticBatch(31, [{ instanceId: 1, startedAt: at(-180000), recordAt: at(-100000), networkState: "suspended", networkFailureCategory: "local_relay_down" }], new Set([1]), now);
    expect(getH2AdsRuntimeDiagnostic(31, 1, now)).toMatchObject({ recordFresh: false, networkState: "suspended", failure: "local_relay_down" });
  });
  it("preserves process ownership booleans when the JSON record is stale", () => {
    recordH2AdsDiagnosticBatch(32, [{
      instanceId: 1,
      startedAt: at(-180000),
      recordAt: at(-100000),
      browserConfirmed: true,
      runnerConfirmed: true,
    }], new Set([1]), now);
    expect(getH2AdsRuntimeDiagnostic(32, 1, now)).toMatchObject({
      recordFresh: false,
      browserConfirmed: true,
      runnerConfirmed: true,
    });
  });
  it("does not make future record timestamps fresh", () => {
    recordH2AdsDiagnosticBatch(33, [{
      instanceId: 1,
      startedAt: at(-1_000),
      recordAt: at(1_000),
      lastVerifiedAt: at(1_000),
      browserConfirmed: true,
      runnerConfirmed: true,
    }], new Set([1]), now);
    expect(getH2AdsRuntimeDiagnostic(33, 1, now)).toMatchObject({
      recordFresh: false,
      lastVerifiedAt: null,
      browserConfirmed: true,
      runnerConfirmed: true,
    });
  });
  it("keeps verifier unavailability as an allowed diagnostic failure", () => {
    recordH2AdsDiagnosticBatch(34, [{ instanceId: 1, networkFailureCategory: "verifier_unavailable" }], new Set([1]), now);
    expect(getH2AdsRuntimeDiagnostic(34, 1, now)?.failure).toBe("verifier_unavailable");
  });
  it("preserves explicit fixed and rotating proxy policies", () => {
    recordH2AdsDiagnosticBatch(41, [
      { instanceId: 1, rotationPolicy: "fixed_ip" },
      { instanceId: 2, rotationPolicy: "provider_managed_rotating" },
    ], new Set([1, 2]), now);
    expect(getH2AdsRuntimeDiagnostic(41, 1, now)?.rotationPolicy).toBe("fixed_ip");
    expect(getH2AdsRuntimeDiagnostic(41, 2, now)?.rotationPolicy).toBe("provider_managed_rotating");
  });
});
