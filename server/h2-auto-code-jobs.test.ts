import { describe, expect, it } from "vitest";
import { h2CodeClaimToken, h2CodeResultTransition, H2_CODE_MAX_ATTEMPTS } from "./h2-auto-code-jobs";

describe("H2 AUTO code job lease and dispatch policy", () => {
  it("validates a positive safe numeric claim token", () => {
    expect(h2CodeClaimToken(12345)).toBe(12345);
    for (const v of [null, undefined, 0, -1, 1.1, "12345", Infinity]) expect(h2CodeClaimToken(v)).toBeNull();
  });
  it("only retries pre-dispatch WAITING_TARGET with attempts remaining", () => {
    expect(h2CodeResultTransition("leased", "failed", "WAITING_TARGET", 1)).toBe("pending");
    expect(h2CodeResultTransition("leased", "failed", "WAITING_TARGET", H2_CODE_MAX_ATTEMPTS)).toBe("failed");
    expect(h2CodeResultTransition("dispatching", "failed", "WAITING_TARGET", 1)).toBeNull();
    expect(h2CodeResultTransition("dispatching", "failed", "DISPATCH_UNCERTAIN", 1)).toBe("failed");
  });
  it("requires dispatch authorization before accepting sent", () => {
    expect(h2CodeResultTransition("dispatching", "sent", "SENT", 1)).toBe("sent");
    for (const state of ["leased","pending","claimed","expired","failed","sent"]) expect(h2CodeResultTransition(state, "sent", "SENT", 1)).toBeNull();
  });
  it("does not reopen terminal or legacy states", () => {
    for (const state of ["sent","failed","expired","claimed"]) expect(h2CodeResultTransition(state, "failed", "WAITING_TARGET", 1)).toBeNull();
  });
});
