import { describe,expect,it,vi } from "vitest";
import { authorizeValidraCart,assertValidraConfirmedAmount,validraCartSubmitInput,validraCartPrepareInput } from "./validraCartApi";
import type { CommercialCheckoutMode } from "./checkoutPaymentProvider";

const identity={cpToken:"x".repeat(40),phone:"11999999999"};
const externalId="f5313197-166c-4b91-85c6-702505b18a51";
const item={productId:1,optionId:2};
function deps(mode:CommercialCheckoutMode="validrapay",cartReady=true,exclusiveReady=false){
  return {cartReady,exclusiveReady,requireSession:vi.fn(async()=>({phone:"11999999999"})),
    assertAccess:vi.fn(async()=>{}),getMode:vi.fn(async()=>mode)};
}
describe("authenticated ValidraPay cart API (no provider or database)",()=>{
  it("rejects access before touching session or storage when the release gate is closed",async()=>{
    const d=deps("validrapay",false);
    await expect(authorizeValidraCart(identity,"start",d)).rejects.toMatchObject({code:"PRECONDITION_FAILED"});
    expect(d.requireSession).not.toHaveBeenCalled();
    expect(d.getMode).not.toHaveBeenCalled();
  });
  it("authenticates resume as well as new payments, using the verified phone",async()=>{
    const d=deps();
    await expect(authorizeValidraCart(identity,"resume",d)).resolves.toEqual({phone:identity.phone,allowNew:true});
    expect(d.requireSession).toHaveBeenCalledWith(identity.cpToken,identity.phone);
    expect(d.assertAccess).toHaveBeenCalledWith(identity.phone);
    d.requireSession.mockRejectedValueOnce(new Error("unauthorized"));
    await expect(authorizeValidraCart(identity,"resume",d)).rejects.toThrow("unauthorized");
    expect(d.getMode).toHaveBeenCalledTimes(1);
  });
  it("blocks a new charge in manual or unreleased exclusive mode and permits only consultation",async()=>{
    for(const mode of ["manual","validrapay_only"] as const){
      const d=deps(mode);
      await expect(authorizeValidraCart(identity,"start",d)).rejects.toMatchObject({code:"PRECONDITION_FAILED"});
      await expect(authorizeValidraCart(identity,"resume",d)).resolves.toMatchObject({allowNew:false});
    }
    await expect(authorizeValidraCart(identity,"start",deps("validrapay_only",true,true))).resolves.toMatchObject({allowNew:true});
  });
  it("rejects untrusted prices, identifiers and edits on resume",()=>{
    const start={...identity,action:"start",externalId,items:[item],forms:[{answers:[],documents:[]}],expectedAmountCents:1500};
    expect(validraCartSubmitInput.safeParse(start).success).toBe(true);
    expect(validraCartSubmitInput.safeParse({...start,items:[{...item,price:1}]}).success).toBe(false);
    expect(validraCartSubmitInput.safeParse({...start,expectedAmountCents:0}).success).toBe(false);
    expect(validraCartSubmitInput.safeParse({...identity,action:"resume",externalId,items:[item]}).success).toBe(false);
    expect(validraCartPrepareInput.safeParse({...identity,items:Array(31).fill(item)}).success).toBe(false);
  });
  it("requires a confirmed positive integer amount equal to the server price",()=>{
    expect(()=>assertValidraConfirmedAmount(1500,1500)).not.toThrow();
    expect(()=>assertValidraConfirmedAmount(1500,1501)).toThrow("validra_cart_price_changed");
    expect(()=>assertValidraConfirmedAmount(undefined,1500)).toThrow();
    expect(()=>assertValidraConfirmedAmount(0,0)).toThrow();
  });
});
