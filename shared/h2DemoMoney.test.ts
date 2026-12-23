import {describe,it,expect} from "vitest";
import {formatDemoBRL,formatDemoWholeBRL} from "./h2DemoMoney";
describe("fictitious BRL display",()=>{
 it("formats whole credits without changing their underlying value",()=>{
   expect(formatDemoBRL(1000)).toBe("R$ 1.000,00");
   expect(formatDemoBRL(12345678)).toBe("R$ 12.345.678,00");
   expect(formatDemoBRL(1)).toBe("R$ 1,00");
 });
 it("preserves half credits, zero and negative outcomes",()=>{
   expect(formatDemoBRL(2.5)).toBe("R$ 2,50");
   expect(formatDemoBRL(-1.5)).toBe("-R$ 1,50");
   expect(formatDemoBRL(-0)).toBe("R$ 0,00");
 });
 it("compacts only whole-credit shortcuts and never drops a half credit",()=>{
   expect(formatDemoWholeBRL(50)).toBe("R$ 50");
   expect(formatDemoWholeBRL(1000)).toBe("R$ 1.000");
   expect(formatDemoWholeBRL(2.5)).toBe("R$ 2,50");
 });
});
