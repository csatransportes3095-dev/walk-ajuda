import { describe,it,expect } from "vitest";
import { buildReferralDirectory,referralDirectoryPhone,groupReferralOrders,summarizeReferralOrders,type ReferralOrderEvent } from "../shared/adminReferralDirectory";

const person=(id:number,name:string,phone:string,referredByPhone:string|null=null,referredBy:string|null=null)=>({id,name,phone,referredByPhone,referredBy});
describe("ADM referral directory",()=>{
  it("counts current registrations, including a unique legacy name, without relying on historical counters",()=>{
    const root=person(1,"André Teste","(21) 98040-1098");
    const child=person(2,"Cliente 1","+55 21 98779-4230","+55 21 98040-1098","Nome antigo");
    const legacy=person(3,"Cliente 2","21970220583",null,"ANDRE  TESTE");
    const noReferral=person(4,"Cliente 3","21911112222",root.phone,"Não informou");
    const self=person(5,"Cliente 4","21933334444","21933334444");
    const unresolved=person(6,"Cliente 5","21955556666","21999998888",root.name);
    const directory=buildReferralDirectory([root,child,legacy,noReferral,self,unresolved]);
    expect(directory.children.get(root.id)?.map(c=>c.id)).toEqual([2,3]);
    expect(directory.resolve(child)?.source).toBe("phone");
    expect(directory.resolve(legacy)?.source).toBe("legacy-name");
    expect(directory.resolve(noReferral)).toBeNull();
    expect(directory.resolve(self)).toBeNull();
    expect(directory.resolve(unresolved)).toBeNull();
  });
  it("rejects ambiguous names and telephone duplicates instead of guessing",()=>{
    const a=person(1,"Mesmo Nome","11911112222");
    const b=person(2,"Mesmo Nome","11933334444");
    const c=person(3,"Outro","+55 11 91111-2222");
    const legacy=person(4,"Indicado","11955556666",null,"Mesmo Nome");
    const phone=person(5,"Indicado 2","11977778888","11911112222");
    const directory=buildReferralDirectory([a,b,c,legacy,phone]);
    expect(directory.byPhone.get("11911112222")).toBeNull();
    expect(directory.resolve(legacy)).toBeNull();
    expect(directory.resolve(phone)).toBeNull();
    expect(referralDirectoryPhone("202")).toBe("");
    expect(referralDirectoryPhone("+55 (21) 98040-1098")).toBe("21980401098");
  });
});
const event=(id:number,registrationId:number,status:string,other:Partial<ReferralOrderEvent>={}):ReferralOrderEvent=>({
  id,registrationId,phone:"11987654321",status,statusLabel:status,orderNumber:null,
  serviceName:null,serviceOption:null,pricePaid:null,at:id*1000,archived:false,deleted:false,...other,
});
describe("ADM order history grouping",()=>{
  it("preserves multiple purchases and does not inherit missing values from earlier purchases",()=>{
    const orders=groupReferralOrders([
      event(4,1,"pedido_entregue",{orderNumber:20}),
      event(1,1,"recebido",{orderNumber:10,pricePaid:"R$ 650,00",serviceName:"Uber"}),
      event(2,1,"pedido_entregue"),
      event(3,1,"recebido",{orderNumber:20}),
      event(5,2,"recebido",{orderNumber:30,serviceName:"Outro"}),
    ],"recebido");
    expect(orders.map(o=>o.orderNumber)).toEqual([30,20,10]);
    expect(orders.find(o=>o.orderNumber===20)).toMatchObject({subOrderIndex:0,pricePaid:null,serviceName:null,deliveredAt:4000});
    expect(orders.find(o=>o.orderNumber===10)).toMatchObject({subOrderIndex:1,pricePaid:"R$ 650,00",serviceName:"Uber",deliveredAt:2000});
    expect(summarizeReferralOrders(orders)).toMatchObject({count:3,delivered:2});
  });
  it("uses real custom initial status and excludes deleted orders from current counts",()=>{
    const orders=groupReferralOrders([event(1,1,"novo"),event(2,1,"pedido_entregue"),event(3,1,"novo",{deleted:true})],"novo");
    expect(orders).toHaveLength(2);
    expect(summarizeReferralOrders(orders)).toMatchObject({count:1,delivered:1});
  });
});
