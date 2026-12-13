import {describe,it,expect} from "vitest";
import {couponOwnerAllows,automaticCouponMatches,pickAutomaticCoupon,type AutomaticCoupon} from "../shared/automaticCouponPolicy";
const gift=(overrides:Partial<AutomaticCoupon>={}):AutomaticCoupon=>({id:1,code:"GIFT",discountType:"fixed",discountValue:10,productId:5,productName:"Produto",optionId:9,optionName:"Opção",expiresAt:null,...overrides});
describe("private automatic coupons",()=>{
  it("denies anonymous and other customer even with a known code",()=>{
    expect(couponOwnerAllows(21)).toBe(false);
    expect(couponOwnerAllows(21,22)).toBe(false);
    expect(couponOwnerAllows(21,21)).toBe(true);
    expect(couponOwnerAllows(null)).toBe(true);
    expect(couponOwnerAllows(null,22)).toBe(true);
  });
  it("honors both product and option and rejects empty/mixed selections",()=>{
    expect(automaticCouponMatches(gift(),[{productId:5,optionId:9}])).toBe(true);
    expect(automaticCouponMatches(gift(),[{productId:5,optionId:10}])).toBe(false);
    expect(automaticCouponMatches(gift(),[{productId:5,optionId:9},{productId:6,optionId:9}])).toBe(false);
    expect(automaticCouponMatches(gift(),[])).toBe(false);
    expect(automaticCouponMatches(gift({productId:null,optionId:null}),[{productId:5,optionId:9},{productId:6,optionId:10}])).toBe(true);
  });
  it("picks an eligible unexpired coupon deterministically without stacking",()=>{
    const now=Date.parse("2026-12-01T12:00:00Z");
    expect(pickAutomaticCoupon([gift({id:1,expiresAt:"2026-12-01T11:59:59Z"}),gift({id:2,expiresAt:"2026-12-03T00:00:00Z"}),gift({id:3,expiresAt:"2026-12-02T00:00:00Z"}),gift({id:4})],[{productId:5,optionId:9}],now)?.id).toBe(3);
    expect(pickAutomaticCoupon([gift()],[{productId:5,optionId:8}],now)).toBeUndefined();
  });
});
