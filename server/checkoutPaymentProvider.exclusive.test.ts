import { describe, expect, it } from "vitest";
import { parseCommercialCheckoutMode, allowsManualCheckout, parseCheckoutProvider, VALIDRA_CHECKOUT_READY, canActivateValidraExclusive, validraCartOperationalReady } from "./checkoutPaymentProvider";
describe("automatic-only checkout",()=>{
  it("keeps old modes and explicitly disables every manual account only in exclusive mode",()=>{
    expect(parseCommercialCheckoutMode(null)).toBe("manual");
    expect(allowsManualCheckout("manual")).toBe(true);
    expect(allowsManualCheckout("validrapay")).toBe(true);
    expect(allowsManualCheckout(parseCommercialCheckoutMode("validrapay_only"))).toBe(false);
  });
  it("requires private isolated storage and payment configuration, supports emergency disable",()=>{
    const env={VALIDRA_API_KEY:"test",VALIDRA_WEBHOOK_SECRET:"test",R2_BUCKET_NAME:"legacy-public",R2_ENDPOINT:"https://fixture.invalid",VALIDRA_PRIVATE_R2_BUCKET_NAME:"private",VALIDRA_PRIVATE_R2_ACCESS_KEY_ID:"test",VALIDRA_PRIVATE_R2_SECRET_ACCESS_KEY:"test",VALIDRA_PRIVATE_R2_CONFIRMED:"true"};
    expect(validraCartOperationalReady({})).toBe(false);
    expect(validraCartOperationalReady(env)).toBe(true);
    expect(validraCartOperationalReady({...env,VALIDRA_PRIVATE_R2_CONFIRMED:"false"})).toBe(false);
    expect(validraCartOperationalReady({...env,VALIDRA_PRIVATE_R2_BUCKET_NAME:"legacy-public"})).toBe(false);
    expect(validraCartOperationalReady({...env,VALIDRA_CART_ENABLED:"false"})).toBe(false);
    const db={VALIDRA_API_KEY:"test",VALIDRA_WEBHOOK_SECRET:"test",DATABASE_URL:"mysql://fixture.invalid/test"};
    expect(validraCartOperationalReady(db)).toBe(true);
    expect(validraCartOperationalReady({...db,VALIDRA_CART_ENABLED:"false"})).toBe(false);
    expect(validraCartOperationalReady({...db,VALIDRA_WEBHOOK_SECRET:""})).toBe(false);
  });
  it("requires both release gates before enabling automatic-only checkout",()=>{
    expect(canActivateValidraExclusive(false)).toBe(false);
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
