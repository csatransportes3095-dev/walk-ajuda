import { describe, expect, it, vi } from "vitest";
import { applyCouponDiscountToCents } from "../shared/vipCheckoutPricing";
vi.mock("./db",()=>({getDb:vi.fn(),getSetting:vi.fn(),listWarrantyTiers:vi.fn(),validateCoupon:vi.fn(),getSystemConfig:vi.fn()}));
vi.mock("./customerSession",()=>({requireCustomerSession:vi.fn()}));
vi.mock("./routers/optionPriceModels",()=>({getActiveOptionPriceModelsForPromotion:vi.fn(),checkOptionPriceModelCheckoutAccess:vi.fn()}));
vi.mock("./validraPilot",()=>({ensureValidraPilotStorage:vi.fn(),validraPilotEligible:vi.fn()}));
vi.mock("./validraPaymentRecovery",()=>({ensureValidraRecoveryStorage:vi.fn()}));
import { assertSupportedValidraSelection } from "./validraCheckoutPricing";
import { commercialSelectionDigest } from "./validraCommercial";
import { validraPurchaseDigest } from "./validraCheckout";
const selection={productId:1,optionId:2};
describe("cupom individual no Pix automático",()=>{
  it("permite cupom sem abrir outras modalidades",()=>{
    expect(()=>assertSupportedValidraSelection({...selection,couponCode:"PROMO"})).not.toThrow();
    expect(()=>assertSupportedValidraSelection({...selection,couponCode:"PROMO",cartGroupId:"cart"})).toThrow();
    expect(()=>assertSupportedValidraSelection({...selection,couponCode:"PROMO",resellerDiscountApplied:10})).toThrow();
  });
  it("calcula desconto fixo e percentual em centavos",()=>{
    expect(applyCouponDiscountToCents(10000,{type:"fixed",value:10}).totalCents).toBe(9000);
    expect(applyCouponDiscountToCents(10000,{type:"percentage",value:15}).totalCents).toBe(8500);
  });
  it("vincula a autorização ao cupom e preserva autorizações antigas sem cupom",()=>{
    expect(commercialSelectionDigest(selection)).toBe(validraPurchaseDigest({...selection,priceModelId:null,warrantyTierId:null}));
    expect(commercialSelectionDigest({...selection,couponCode:" promo "})).toBe(commercialSelectionDigest({...selection,couponCode:"PROMO"}));
    expect(commercialSelectionDigest({...selection,couponCode:"PROMO"})).not.toBe(commercialSelectionDigest(selection));
  });
});
