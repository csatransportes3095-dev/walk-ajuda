import {describe,it,expect,vi,afterEach} from "vitest";
import {planFinanceMonitor,emptyMonitorState} from "./validraFinanceReadMonitorPlan";
import {validFinanceDestinationFormat} from "./validraFinanceReadMonitor";
import {registerValidraFinanceMonitorRoute} from "./validraFinanceReadMonitorRoute";
import type {FinanceSnapshot} from "../shared/validraFinanceView";
import type {MonthlyRevenue} from "../shared/validraFinanceMonthly";
import type {FinanceMonitorView} from "../shared/validraFinanceMonitor";
import express from "express";
import jwt from "jsonwebtoken";
import type {Server} from "node:http";
import type {AddressInfo} from "node:net";
import {readFileSync} from "node:fs";
const now=Date.parse("2026-12-24T23:00:00Z"),iso=new Date(now).toISOString();
const snapshot=(overrides:Partial<FinanceSnapshot>={}):FinanceSnapshot=>({mode:"read_only",autoEnabled:false,autoRequested:false,signingSecretConfigured:true,keyFormat:"basic_header",diagnostics:[],thresholdCents:10000,checkedAt:iso,role:"representative",permissions:{balance:true,payoutRead:true,payoutWrite:true},balance:{kind:"representative_allowance",availableCents:12000,salesCents:12000,sentCents:0,returnedCents:0,since:"2026-10-21",reportedAt:iso},balanceIssue:null,history:[],historyIssue:null,moreHistory:false,thresholdReached:true,...overrides});
const month:MonthlyRevenue={monthKey:"2026-12",fromDate:"2026-12-01",toDate:"2026-12-31",coverageFrom:"2026-10-21",checkedAt:iso,grossCents:12000,estimatedReceiptFeesCents:360,estimatedReceiptNetCents:11640,paymentCount:2,issue:null,daily:{date:"2026-12-24",grossCents:10000,paymentCount:1}};
const payout={id:"pay_"+"a".repeat(32),status:"settled" as const,amountCents:10000,feeCents:50,updatedAt:iso};
describe("Finance monitoring only",()=>{
  it("does not notify historical payouts, reports threshold and a stable daily id",()=>{
    const first=planFinanceMonitor(emptyMonitorState(),snapshot({history:[payout]}),month,now);
    expect(first.events.map(e=>e.kind)).toEqual(["threshold","daily"]);
    const next=planFinanceMonitor(first.state,snapshot({history:[payout]}),month,now+1000);
    expect(next.events.map(e=>e.kind)).toEqual(["daily"]);
    expect(next.events[0].id).toBe(first.events[1].id);
  });
  it("records a newly observed payout and receipt count without duplicate email",()=>{
    const earlier=now-60000;
    const first=planFinanceMonitor(emptyMonitorState(),snapshot({checkedAt:new Date(earlier).toISOString(),history:[]}),{...month,paymentCount:1},earlier);
    const next=planFinanceMonitor(first.state,snapshot({history:[payout]}),month,now);
    expect(next.events).toEqual(expect.arrayContaining([expect.objectContaining({kind:"payout",message:expect.stringContaining("R$")}),expect.objectContaining({kind:"receipts",email:false})]));
    expect(planFinanceMonitor(next.state,snapshot({history:[payout]}),month,now+1000).events.some(e=>e.kind==="payout")).toBe(false);
  });
  it("does not report a threshold from unavailable or stale balance; one failure per episode",()=>{
    const bad=snapshot({balance:null,balanceIssue:"unauthorized",history:null,historyIssue:"unauthorized"});
    const first=planFinanceMonitor(emptyMonitorState(),bad,null,now);
    expect(first.events.map(e=>e.kind)).toEqual(["failure"]);
    expect(planFinanceMonitor(first.state,bad,null,now+60000).events).toEqual([]);
    const recovered=planFinanceMonitor(first.state,snapshot(),month,now+1000);
    expect(recovered.events.map(e=>e.kind)).toContain("recovered");
    expect(planFinanceMonitor(emptyMonitorState(),snapshot(),month,now+121000).events.some(e=>e.kind==="threshold")).toBe(false);
  });
  it("alerts once per confirmed paused episode above the actual configured minimum",()=>{
    const paused={paused:true,minimumCents:11000},active={...paused,paused:false};
    const first=planFinanceMonitor(emptyMonitorState(),snapshot(),month,now,paused);
    expect(first.events.filter(e=>e.kind==="execution_paused")).toHaveLength(1);
    expect(first.events.find(e=>e.kind==="execution_paused")?.message).toContain("Este aviso não inicia nenhum Pix");
    const persisted=JSON.parse(JSON.stringify(first.state));
    const again=planFinanceMonitor(persisted,snapshot(),month,now+1000,paused);
    expect(again.events.some(e=>e.kind==="execution_paused")).toBe(false);
    const unknown=planFinanceMonitor(again.state,snapshot({balance:null}),null,now+2000,null);
    expect(unknown.state.executionPausedAboveMinimum).toBe(true);
    const resumed=planFinanceMonitor(unknown.state,snapshot(),month,now+3000,active);
    expect(resumed.state.executionPausedAboveMinimum).toBe(false);
    expect(planFinanceMonitor(resumed.state,snapshot(),month,now+4000,paused).events.filter(e=>e.kind==="execution_paused")).toHaveLength(1);
    expect(planFinanceMonitor(emptyMonitorState(),snapshot(),month,now,{paused:true,minimumCents:13000}).events.some(e=>e.kind==="execution_paused")).toBe(false);
    expect(planFinanceMonitor(emptyMonitorState(),snapshot(),month,now+121000,paused).events.some(e=>e.kind==="execution_paused")).toBe(false);
  });
  it("does not emit a daily report from missing, old day or incomplete data",()=>{
    for(const m of [null,{...month,daily:undefined},{...month,issue:"incomplete" as const},{...month,daily:{...month.daily!,date:"2026-12-23"}}])
      expect(planFinanceMonitor(emptyMonitorState(),snapshot(),m,now).events.some(e=>e.kind==="daily")).toBe(false);
  });
  it("checks only destination syntax and has no payout submission code",()=>{
    expect(validFinanceDestinationFormat("11111111111")).toBe(true);
    expect(validFinanceDestinationFormat("fake@example.test")).toBe(true);
    expect(validFinanceDestinationFormat("invalid")).toBe(false);
    expect(validFinanceDestinationFormat("")).toBe(false);
    const code=readFileSync("server/validraFinanceReadMonitor.ts","utf8");
    expect(code).not.toContain("/v1/payouts");
    expect(code).not.toContain("VALIDRA_FINANCE_SIGNING_SECRET");
    expect(code).toContain("INSERT IGNORE INTO validra_finance_monitor_events");
    expect(code).toContain("FOR UPDATE");
    expect(code).toContain("email_state='review'");
  });
});
let server:Server|undefined;
afterEach(async()=>{if(server)await new Promise<void>(r=>server!.close(()=>r()));server=undefined;vi.unstubAllEnvs();});
it("requires admin and same-origin custom JSON for changing monitoring only",async()=>{
  // Synthetic fixture must satisfy the real admin JWT minimum length (32 characters).
  const secret="monitor-test-only-secret-not-production";
  vi.stubEnv("JWT_SECRET",secret);vi.stubEnv("ADMIN_JWT_SECRET",secret);
  const view:FinanceMonitorView={enabled:true,emailEnabled:false,emailReady:true,lastCheckAt:null,lastSuccessfulAt:null,payoutEnabled:false,destinationConfigured:false,destinationFormatValid:false,events:[]};
  const read=vi.fn(async()=>view),configure=vi.fn(async()=>view);
  const app=express();registerValidraFinanceMonitorRoute(app,{read,configure});
  server=app.listen(0,"127.0.0.1");await new Promise<void>(r=>server!.once("listening",r));
  const url="http://127.0.0.1:"+(server.address() as AddressInfo).port+"/api/admin/validra-finance/monitor";
  const cookie="admin_token="+jwt.sign({role:"admin",sub:"test"},secret);
  expect((await fetch(url)).status).toBe(403);expect(read).not.toHaveBeenCalled();
  expect((await fetch(url,{headers:{cookie}})).status).toBe(200);
  const body=JSON.stringify({enabled:false,emailEnabled:false});
  const headers={cookie,"Content-Type":"application/json","X-H2-Finance-Control":"1",Origin:"https://h2colombiano.com"};
  expect((await fetch(url,{method:"POST",headers:{...headers,Origin:"https://example.invalid"},body})).status).toBe(403);
  expect((await fetch(url,{method:"POST",headers:{...headers,"X-H2-Finance-Control":""},body})).status).toBe(403);
  expect((await fetch(url,{method:"POST",headers,body:JSON.stringify({enabled:true,emailEnabled:true,payoutEnabled:true})})).status).toBe(400);
  expect(configure).not.toHaveBeenCalled();
  expect((await fetch(url,{method:"POST",headers,body})).status).toBe(200);
  expect(configure).toHaveBeenCalledTimes(1);
  expect(configure).toHaveBeenCalledWith({enabled:false,emailEnabled:false});
});
