import {describe,expect,it} from "vitest";
import {calendar,duplicateCharges,normalizeCard,overdue,parseMoney,planPurchase,projectMonths,splitCents,summarize,todaySP,isoDay,type CardInput} from "../shared/cardPlanning";
const today="2026-12-27";
const current={id:11,competencia:"2026-12",closingDate:"2026-12-28",dueDate:"2027-01-05",remainingAmount:"400.00",status:"ABERTA"};
const old={id:10,competencia:"2026-11",closingDate:"2026-11-28",dueDate:"2026-12-05",remainingAmount:"400.00",status:"VENCIDA",paidAmount:600};
const next={id:12,competencia:"2027-01",closingDate:"2027-01-28",dueDate:"2027-02-05",remainingAmount:200,status:"ABERTA"};
const raw:CardInput={id:1,nome:"Cartão A",limiteTotal:5000,limiteDisponivel:3000,fechamentoDia:28,vencimentoDia:5,invoices:[current,next],faturaAtualInvoice:current,proximaFaturaInvoice:next,faturasVencidas:[]};
const card=()=>normalizeCard(raw)!;
describe("H2 Cartões PRO: planejamento somente leitura",()=>{
 it("never hides a remaining overdue balance after a partial payment",()=>{
  const c=normalizeCard({...raw,invoices:[old,current,next],faturasVencidas:[old]})!;
  expect(overdue(c).map(i=>i.remaining)).toEqual([40000]);
  expect(summarize([c])).toMatchObject({due:40000,current:40000,committed:100000});
 });
 it("deduplicates invoices by persisted identity",()=>expect(summarize([card()]).committed).toBe(60000));
 it("flags contradictory snapshots and preserves the larger balance",()=>{
  const c=normalizeCard({...raw,invoices:[old,current,next],faturasVencidas:[{...old,remainingAmount:0,status:"PAGA"}]})!;
  expect(c.review).toBe(true);expect(overdue(c)[0].remaining).toBe(40000);
 });
 it("does not treat missing data as zero or a recommended card",()=>{
  const c=normalizeCard({...raw,limiteDisponivel:null})!;
  expect(c.available).toBeNull();expect(planPurchase([c],10000,1,today,today)[0].fit).toBe("review");
 });
 it("requires review for legacy settlements without silently reversing them",()=>{
  const c=normalizeCard({...raw,invoices:[{...current,legacyPaidAmount:200},next],faturaAtualInvoice:{...current,legacyPaidAmount:200}})!;
  expect(c.review).toBe(true);expect(c.current?.remaining).toBe(40000);
 });
 it("keeps legacy amounts visible separately even when the registered balance is zero",()=>{
  const legacy={...current,remainingAmount:0,legacyPaidAmount:400,status:"PAGA"};
  const c=normalizeCard({...raw,invoices:[legacy,next],faturaAtualInvoice:legacy})!;
  expect(c.current?.legacy).toBe(40000);
  expect(summarize([c])).toMatchObject({current:0,committed:20000,legacy:40000,review:1});
  expect(planPurchase([c],10000,1,today,today)[0].fit).toBe("review");
 });
 it("includes the best-buy date immediately after the previous month ends",()=>{
  const c=normalizeCard({...raw,fechamentoDia:31,vencimentoDia:5,invoices:[],faturaAtualInvoice:null,proximaFaturaInvoice:null})!;
  expect(calendar([c],"2027-01-01")).toContainEqual(expect.objectContaining({date:"2027-01-01",kind:"buy",estimated:true}));
 });
 it("does not highlight a plan with repeated installment cycles in short months",()=>{
  const c=normalizeCard({...raw,fechamentoDia:30,vencimentoDia:5,invoices:[],faturaAtualInvoice:{...next,competencia:"2027-02",closingDate:"2027-02-28",dueDate:"2027-03-05"},proximaFaturaInvoice:null})!;
  const p=planPurchase([c],10000,2,"2027-01-31","2027-01-01")[0];
  expect(p.parts.map(x=>x.competence)).toEqual(["2027-02","2027-02"]);
  expect(p.fit).toBe("review");
 });
 it("splits cents exactly including residual cents",()=>{
  expect(splitCents(10000,3)).toEqual([3334,3333,3333]);
  for(let n=1;n<=48;n++)expect(splitCents(123456,n).reduce((a,b)=>a+b,0)).toBe(123456);
  expect(splitCents(2,3)).toEqual([]);expect(splitCents(10000,49)).toEqual([]);
 });
 it("strictly validates input and actual dates",()=>{
  expect(parseMoney("1500,25")).toBe(150025);expect(parseMoney("1.500,25")).toBeNull();
  expect(parseMoney("12abc")).toBeNull();expect(parseMoney("1.234")).toBeNull();
  expect(isoDay("2027-02-29")).toBeNull();expect(isoDay("2028-02-29")).toBe("2028-02-29");
  expect(todaySP(new Date("2026-12-28T02:59:59Z"))).toBe(today);
 });
 it("uses frozen dates when available and ranks by eligible longest payment horizon",()=>{
  const a=card(),b=normalizeCard({...raw,id:2,nome:"Cartão B",fechamentoDia:25,vencimentoDia:10,invoices:[{...current,id:21,competencia:"2027-01",closingDate:"2027-01-25",dueDate:"2027-02-10"}],faturaAtualInvoice:{...current,id:21,competencia:"2027-01",closingDate:"2027-01-25",dueDate:"2027-02-10"},proximaFaturaInvoice:null})!;
  const plan=planPurchase([a,b],150000,6,today,today);
  expect(plan[0].card.id).toBe(2);expect(plan[0].firstDue).toBe("2027-02-10");
  expect(plan[1].firstDue).toBe("2027-01-05");expect(plan[0].remaining).toBe(150000);
 });
 it("does not recommend a card in arrears or over its available limit",()=>{
  const a=normalizeCard({...raw,invoices:[old,current,next],faturasVencidas:[old]})!;
  const b=normalizeCard({...raw,id:2,limiteDisponivel:50})!;
  expect(planPurchase([a,b],10000,1,today,today).map(x=>x.fit)).toEqual(["review","insufficient"]);
 });
 it("projects the full simulated amount and groups by actual due month",()=>{
  const c=card(),p=planPurchase([c],10000,3,today,today)[0],result=projectMonths([c],today,p.parts);
  expect(result.months).toHaveLength(12);
  expect(result.months[1]).toMatchObject({month:"2027-01",existing:40000,simulated:3334});
  expect(result.months.reduce((a,b)=>a+b.simulated,0)).toBe(10000);
 });
 it("does not predict past purchases or dates outside one year",()=>{
  expect(planPurchase([card()],100,1,"2026-12-26",today)).toEqual([]);
  expect(planPurchase([card()],100,1,"2028-01-01",today)).toEqual([]);
 });
 it("adds two distinct invoices with the same due date without overwriting their balances",()=>{
  const c=normalizeCard({...raw,invoices:[current,next,{...current,id:30,remainingAmount:50}]})!;
  expect(calendar([c],today).find(e=>e.kind==="due"&&e.date==="2027-01-05")?.amount).toBe(45000);
 });
 it("separates balances from months before the projection and later installments",()=>{
  const c=normalizeCard({...raw,invoices:[current,next,{...old,dueDate:"2026-11-05"},{...next,id:40,dueDate:"2028-02-05",remainingAmount:77}]})!;
  const p=projectMonths([c],today);
  expect(p.prior).toBe(40000);expect(p.outside).toBe(7700);
 });
 it("finds only plausible duplicate charges, not duplicate API rows or installments",()=>{
  const purchase={descricao:"Mercado",valor:"20.00",data:"2026-12-26",paga:0};
  const list=[{...purchase,id:1},{...purchase,id:1},{...purchase,id:2,descricao:" mercado "},{...purchase,id:3,parcelamentoId:5},{...purchase,id:4,paga:1},{...purchase,id:5,data:"2026-12-25"},{...purchase,id:6,valor:"21.00"}];
  expect(duplicateCharges(list)).toEqual([{ids:[1,2],description:"Mercado",date:"2026-12-26",amount:2000}]);
 });
 it("produces a dated agenda and labels estimated dates",()=>{
  const a=calendar([card()],today);
  expect(a).toContainEqual(expect.objectContaining({date:"2026-12-28",kind:"closing",estimated:false}));
  expect(a).toContainEqual(expect.objectContaining({date:"2026-12-29",kind:"buy",estimated:true}));
  expect(a).toContainEqual(expect.objectContaining({date:"2027-01-05",kind:"due",amount:40000,estimated:false}));
  expect(a.every(e=>e.date>=today&&e.date<="2027-02-25")).toBe(true);
 });
});
