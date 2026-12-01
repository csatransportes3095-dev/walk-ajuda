import { describe, expect, it } from "vitest";
import { parseCommercialCheckoutMode, allowsManualCheckout, parseCheckoutProvider, VALIDRA_CHECKOUT_READY, canActivateValidraExclusive } from "./checkoutPaymentProvider";
describe("automatic-only checkout",()=>{
  it("keeps old modes and explicitly disables every manual account only in exclusive mode",()=>{
    expect(parseCommercialCheckoutMode(null)).toBe("manual");
    expect(allowsManualCheckout("manual")).toBe(true);
    expect(allowsManualCheckout("validrapay")).toBe(true);
    expect(allowsManualCheckout(parseCommercialCheckoutMode("validrapay_only"))).toBe(false);
  });
  it("requires both release gates before enabling automatic-only checkout",()=>{
    expect(canActivateValidraExclusive()).toBe(false);
    expect(canActivateValidraExclusive(true,false)).toBe(false);
    expect(canActivateValidraExclusive(false,true)).toBe(false);
    expect(canActivateValidraExclusive(true,true)).toBe(true);
  });
  it("fails closed on unknown settings and does not unlock the legacy provider",()=>{
    expect(()=>parseCommercialCheckoutMode("unknown")).toThrow();
    expect(()=>parseCheckoutProvider("validrapay_only")).toThrow();
    expect(VALIDRA_CHECKOUT_READY).toBe(false);
  });
});
