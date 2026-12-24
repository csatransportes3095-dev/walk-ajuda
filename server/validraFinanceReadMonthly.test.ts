import { describe,it,expect,vi } from "vitest";
import { readFileSync } from "node:fs";
import { validraFinanceMonth } from "../shared/validraFinanceMonthly";
import { createMonthlyRevenueReader } from "./validraFinanceReadMonthly";
const key="vpk_live_"+"A".repeat(26)+"_"+"B".repeat(52);
const now=Date.parse("2026-12-24T06:08:00Z");
const env={VALIDRA_API_KEY:key,VALIDRA_FINANCE_API_KEY:"never-use-finance-key"};
const json=(x:unknown,status=200,headers?:HeadersInit)=>new Response(JSON.stringify(x),{status,headers});
const charge=(n:number,paid:string,created:string,amount="100.00",status="paid")=>({id:"chg_"+n.toString(16).padStart(32,"0"),status,amount,created_at:created,paid_at:paid,payment:{end_to_end_id:"E-test-"+n,amount,paid_at:paid}});
describe("ValidraPay monthly gross revenue",()=>{
  it("uses the Brasília calendar boundary, including leap year and year rollover",()=>{
    expect(validraFinanceMonth(Date.parse("2027-01-01T02:59:59Z"))).toMatchObject({monthKey:"2026-12",fromDate:"2026-12-01",toDate:"2026-12-31"});
    expect(validraFinanceMonth(Date.parse("2027-01-01T03:00:00Z"))).toMatchObject({monthKey:"2027-01",fromDate:"2027-01-01",toDate:"2027-01-31"});
    expect(validraFinanceMonth(Date.parse("2028-02-29T14:00:00Z"))).toMatchObject({fromDate:"2028-02-01",toDate:"2028-02-29"});
  });
  it("sums only confirmations in the month, including earlier charges, all pages and no duplicate charge",async()=>{
    const prior=charge(1,"2026-12-01T02:59:59Z","2026-11-29T08:00:00Z");
    const crossing=charge(2,"2026-12-01T03:00:00Z","2026-11-30T08:00:00Z","20.00");
    const current=charge(3,"2026-12-04T12:00:00Z","2026-12-04T10:00:00Z","55.00","partially_refunded");
    const future=charge(4,"2027-01-01T03:00:00Z","2026-12-24T01:00:00Z","200.00");
    const mock=vi.fn<typeof fetch>().mockImplementation(async url=>{
      const p=new URL(String(url)).searchParams;
      if(p.has("cursor"))return json({items:[crossing,current,future],next_cursor:null});
      if(p.get("created_from")==="2026-10-21T03:00:00Z")return json({items:[prior,crossing],next_cursor:"page2"});
      return json({items:[crossing,current],next_cursor:null});
    });
    const read=createMonthlyRevenueReader(env,mock,()=>now);
    expect(await read("2026-10-21")).toMatchObject({grossCents:7500,estimatedReceiptFeesCents:225,estimatedReceiptNetCents:7275,paymentCount:2,coverageFrom:"2026-10-21",fromDate:"2026-12-01",toDate:"2026-12-31",issue:null});
    expect(mock.mock.calls.length).toBeGreaterThan(2);
    for(const [url,init] of mock.mock.calls){
      const u=new URL(String(url)),p=u.searchParams;
      expect(u.origin+u.pathname).toBe("https://app.validrapay.com/v1/charges");
      expect(Date.parse(p.get("created_to")!)-Date.parse(p.get("created_from")!)).toBeLessThanOrEqual(31*86400_000);
      expect(init).toMatchObject({method:"GET",redirect:"error",headers:{Authorization:"Bearer "+key}});
      expect(init?.body).toBeUndefined();
    }
    expect(JSON.stringify(await read("2026-10-21"))).not.toContain("chg_");
  });
  it("returns zero only after a successful complete empty listing",async()=>{
    const mock=vi.fn<typeof fetch>().mockImplementation(async()=>json({items:[],next_cursor:null}));
    expect(await createMonthlyRevenueReader(env,mock,()=>now)()).toMatchObject({grossCents:0,estimatedReceiptFeesCents:0,estimatedReceiptNetCents:0,paymentCount:0,issue:null});
    expect(mock.mock.calls.length).toBeGreaterThan(0);
  });
  it("fails closed on malformed or incomplete pages, repeated cursors and rate limit",async()=>{
    for(const [reply,issue] of [[()=>json({items:[],next_cursor:"repeat"}),"incomplete"],[()=>json({items:[{id:"invalid"}],next_cursor:null}),"incomplete"],[()=>json({},429,{"Retry-After":"600"}),"rate_limited"],[()=>json({},401),"unauthorized"]] as const){
      const mock=vi.fn<typeof fetch>().mockImplementation(async()=>reply());
      expect(await createMonthlyRevenueReader(env,mock,()=>now)()).toMatchObject({grossCents:null,paymentCount:null,issue});
    }
  });
  it("does not use the money-out key if the receiving credential is missing",async()=>{
    const mock=vi.fn<typeof fetch>();
    expect(await createMonthlyRevenueReader({VALIDRA_FINANCE_API_KEY:key},mock,()=>now)()).toMatchObject({grossCents:null,issue:"not_configured"});
    expect(mock).not.toHaveBeenCalled();
  });
  it("coalesces reads, respects retry and resets cache on the Brasília month rollover",async()=>{
    let clock=Date.parse("2027-01-01T02:59:50Z");
    const mock=vi.fn<typeof fetch>().mockImplementation(async()=>json({items:[],next_cursor:null}));
    const read=createMonthlyRevenueReader(env,mock,()=>clock);
    const [a,b]=await Promise.all([read(),read()]);expect(a).toEqual(b);
    const calls=mock.mock.calls.length;await read();expect(mock).toHaveBeenCalledTimes(calls);
    clock+=15_000;expect(await read()).toMatchObject({monthKey:"2027-01",grossCents:0});
    expect(mock.mock.calls.length).toBeGreaterThan(calls);
  });
  it("honors provider Retry-After and never shows a partial sum",async()=>{
    let clock=now;
    const mock=vi.fn<typeof fetch>().mockImplementation(async()=>json({},429,{"Retry-After":"600"}));
    const read=createMonthlyRevenueReader(env,mock,()=>clock);
    expect(await read()).toMatchObject({grossCents:null,issue:"rate_limited"});
    clock+=300_001;await read();expect(mock).toHaveBeenCalledTimes(1);
    clock+=300_000;await read();expect(mock).toHaveBeenCalledTimes(2);
  });
  it("replaces only lifetime cards, preserving balance, threshold, history and read-only lock",()=>{
    const ui=readFileSync("client/src/components/ValidraFinanceReadPanel.tsx","utf8");
    expect(ui).toContain("Faturamento bruto do mês");
    expect(ui).not.toMatch(/balance\.salesCents|balance\.sentCents|balance\.returnedCents|Totais do representante desde/);
    expect(ui).toContain("Disponível para solicitar Pix");
    expect(ui).toContain("Gatilho proposto:");
    expect(ui).toContain("Últimos Pix enviados");
    expect(ui).toContain("Tarifa de envio informada pela API:");
    expect(ui).toContain("Tarifas de recebimento estimadas neste mês");
    expect(ui).toContain("Envios automáticos bloqueados");
  });
});

it("calculates the receipt minimum separately for each paid charge, not on the month's sum",async()=>{
  const paid="2026-12-10T12:00:00Z",created="2026-12-10T11:00:00Z";
  const items=[charge(11,paid,created,"10.00"),charge(12,paid,created,"20.00"),charge(13,paid,created,"100.00"),charge(14,paid,created,"5.00")];
  const mock=vi.fn<typeof fetch>().mockImplementation(async()=>json({items,next_cursor:null}));
  const result=await createMonthlyRevenueReader(env,mock,()=>now)();
  expect(result).toMatchObject({grossCents:13500,estimatedReceiptFeesCents:460,estimatedReceiptNetCents:13040,paymentCount:4,issue:null});
  expect(result.estimatedReceiptFeesCents).not.toBe(405);
});
it("never reports any partial fee/net total when a payment identifier conflicts",async()=>{
  const paid="2026-12-10T12:00:00Z",created="2026-12-10T11:00:00Z";
  const a=charge(1,paid,created,"10.00");
  const b={...charge(2,paid,created,"10.00"),payment:a.payment};
  const mock=vi.fn<typeof fetch>().mockImplementation(async()=>json({items:[a,b],next_cursor:null}));
  expect(await createMonthlyRevenueReader(env,mock,()=>now)()).toMatchObject({grossCents:null,estimatedReceiptFeesCents:null,estimatedReceiptNetCents:null,issue:"incomplete"});
});
