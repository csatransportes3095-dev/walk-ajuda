import { describe, expect, it } from "vitest";
import { commissionReferrerKey, planCommissionConsolidation, validateCommissionConsolidation, canAuthorizeCommissionException, parseCommissionOrderPriceCents, type ConsolidationRow, type CommissionExceptionRow } from "../shared/commissionConsolidation";

const phone = "11987654321";
const pending = (id: number, value = 5000, other: Partial<ConsolidationRow> = {}): ConsolidationRow => ({
  registrationId: id, referredByPhone: phone, commissionValue: value,
  commissionPaid: 0, commissionStatus: "em_analise", paymentState: "aguardando_agendamento", ...other,
});

describe("commission consolidation", () => {
  it("normalizes only valid Brazilian telephone identities", () => {
    expect(commissionReferrerKey("+55 (11) 98765-4321")).toBe(phone);
    expect(commissionReferrerKey("11987654321")).toBe(phone);
    expect(commissionReferrerKey("123")).toBe("");
  });
  it.each([0,1,2,10])("creates one plan for %i eligible indications", (count) => {
    const rows = Array.from({length: count}, (_,i) => pending(i+1));
    const plan = planCommissionConsolidation(rows, phone);
    expect(plan.items).toHaveLength(count);
    expect(plan.total).toBe(5000 * count);
    if (count) expect(() => validateCommissionConsolidation(plan,{ registrationIds: rows.map(row => row.registrationId), total: 5000 * count })).not.toThrow();
    else expect(() => validateCommissionConsolidation(plan,{registrationIds:[],total:0})).toThrow();
  });
  it("totals integer cents and excludes paid, released, invalid, promotional, coupon, linked or other beneficiaries", () => {
    const rows = [
      pending(1, 5000), pending(2, 7534, {referredByPhone:"+55 (11) 98765-4321"}),
      pending(3, 0), pending(4, 5000, {commissionPaid: 1}),
      pending(5, 5000, {manualStatus:"liberado"}), pending(6, 5000, {referralInvalid:true}),
      pending(7, 5000, {promotionNoCommission:true}), pending(8, 5000, {cartCouponCode:"present"}),
      pending(9, 5000, {batchId:12}), pending(10, 5000, {referredByPhone:"11911112222"}),
      pending(11, 5000, {frozenReferrerPhone:"11911112222"}), pending(12, 5000, {consolidationBlocked:true}),
      pending(13, 50.5),
    ];
    const plan = planCommissionConsolidation(rows,phone);
    expect(plan.items).toEqual([{registrationId:1,commissionValue:5000},{registrationId:2,commissionValue:7534}]);
    expect(plan.total).toBe(12534);
  });
  it("rejects stale totals, missing IDs, extra IDs, duplicate IDs and changed grouping", () => {
    const plan = planCommissionConsolidation([pending(1),pending(2)],phone);
    for (const expected of [
      {registrationIds:[1,2],total:9999}, {registrationIds:[1],total:10000},
      {registrationIds:[1,2,3],total:10000}, {registrationIds:[1,1],total:10000},
      {registrationIds:[1,3],total:10000},
    ]) expect(() => validateCommissionConsolidation(plan,expected)).toThrow();
    expect(() => planCommissionConsolidation([pending(1),pending(1)],phone)).toThrow();
  });
});

describe("administrative exception purchase threshold",()=>{
  it.each([
    ["450",45000],["450,00",45000],["R$ 450.00",45000],["450,01",45001],
    ["650,00",65000],["R$ 1.500,50",150050],["1,500.50",150050],
    ["449,99",44999],["450,001",null],["1.000",null],["",null],[null,null],["-650",null],["650 reais",null],
  ] as const)("parses recorded amount %s exactly", (value,expected)=>{
    expect(parseCommissionOrderPriceCents(value)).toBe(expected);
  });
  const invalid:CommissionExceptionRow={...pending(1,0,{referralInvalid:true,commissionStatus:"nao_elegivel",promotionNoCommission:true}),productPurchasePrice:"650,00",exceptionMetadataReady:true};
  it("allows only strictly greater than R$ 450 for invalid/promotional referrals",()=>{
    expect(canAuthorizeCommissionException(invalid)).toBe(true);
    expect(canAuthorizeCommissionException({...invalid,productPurchasePrice:"450,01"})).toBe(true);
    for(const price of ["449,99","450,00",null,"inválido"])expect(canAuthorizeCommissionException({...invalid,productPurchasePrice:price})).toBe(false);
    expect(canAuthorizeCommissionException({...pending(1),productPurchasePrice:"900,00"})).toBe(false);
  });
  it("does not bypass payment, cancelled, coupon, identity or existing batch protections",()=>{
    for(const patch of [
      {exceptionMetadataReady:false},{hasRecordedPayment:true},{commissionPaid:1},{commissionStatus:"paga"},{commissionStatus:"cancelada"},
      {cartCouponCode:"PRESENT"},{referralInvalidReason:"Cupom de desconto utilizado"},{batchId:1},
      {frozenReferrerPhone:"11911112222"},{referredByPhone:""}
    ])expect(canAuthorizeCommissionException({...invalid,...patch})).toBe(false);
  });
  it("does not change ordinary already-valid commission eligibility below the exception threshold",()=>{
    expect(planCommissionConsolidation([{...pending(1),productPurchasePrice:"300,00"} as CommissionExceptionRow],phone).total).toBe(5000);
  });
});
