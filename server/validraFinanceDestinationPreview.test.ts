import {inspectAutoTransferReadiness,type FinanceDestinationPreview} from "../shared/validraFinanceDestinationPreview";
import type {FinanceSnapshot} from "../shared/validraFinanceView";
import {afterEach,describe,expect,it,vi} from "vitest";
import express from "express";
import jwt from "jsonwebtoken";
import type {Server} from "node:http";
import type {AddressInfo} from "node:net";
import {previewCredentials,requestDestinationPreview,signPreview,unavailable} from "./validraFinanceDestinationPreview";
import {registerValidraFinanceDestinationPreviewRoute} from "./validraFinanceDestinationPreviewRoute";
const now=Date.parse("2026-12-24T12:00:00Z"),revision="12345678-1234-4234-9234-123456789abc";
const key="vpk_live_"+"A".repeat(26)+"_"+"B".repeat(52);
const secret="vps_"+"C".repeat(52);
const credentials=previewCredentials({VALIDRA_FINANCE_API_KEY:key,VALIDRA_FINANCE_SIGNING_SECRET:secret})!;
const input={revision,key:"+5511999990000",idem:"pvw-fixture-123",credentials};
const preview={
  id:"pvw_"+"1".repeat(32),status:"ready",recipient:{name:"RECEBEDOR FICTICIO",document_masked:"***.123.456-**",institution_name:"BANCO FICTICIO",ispb:"12345678"},
  ownership:"third_party",new_destination:true,amount:"5.00",fee:"0.50",total:"5.50",
  checks:{within_limits:false,balance_covers_fee:null,max_sendable:null},expires_at:"2026-12-24T12:10:00Z",
};
const json=(value:unknown,status=201,headers:Record<string,string>={})=>new Response(JSON.stringify(value),{status,headers});
describe("Official recipient preview only",()=>{
  it("matches the official public HMAC vector",()=>{
    expect(signPreview('{"pix_key":"+5511999990000","amount":"10.00"}',"idem-0001-vetor","vps_ABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRST",1792670400)).toBe("t=1792670400,v1=c24a5ff9a8081456ce1e2d1f7fb2911e231bfba47ff4bef5b8326ba10231d4a3");
  });
  it("requires the dedicated finance credentials and preserves Basic authentication",()=>{
    expect(previewCredentials({VALIDRA_API_KEY:key,VALIDRA_FINANCE_SIGNING_SECRET:secret})).toBeNull();
    expect(previewCredentials({VALIDRA_FINANCE_API_KEY:key})).toBeNull();
    const basic="Basic "+Buffer.from("vpk_live_"+"A".repeat(26)+":"+"B".repeat(52)).toString("base64");
    expect(previewCredentials({VALIDRA_FINANCE_API_KEY:basic,VALIDRA_FINANCE_SIGNING_SECRET:secret})?.authorization).toBe(basic);
  });
  it("calls only preview, with fixed amount and signature, never returns provider ID or full key",async()=>{
    const transport=vi.fn<typeof fetch>().mockResolvedValue(json(preview));
    const r=await requestDestinationPreview(input,transport,()=>now);
    expect(transport).toHaveBeenCalledTimes(1);
    const [url,options]=transport.mock.calls[0];
    expect(url).toBe("https://app.validrapay.com/v1/payouts/preview");
    expect(options).toMatchObject({method:"POST",redirect:"error",cache:"no-store",body:'{"pix_key":"+5511999990000","amount":"5.00"}'});
    expect(options?.headers).toMatchObject({Authorization:"Bearer "+key,"Idempotency-Key":input.idem,"Validra-Request-Signature":signPreview(String(options?.body),input.idem,secret,Math.floor(now/1000))});
    expect(r.result).toMatchObject({status:"ready",preview:{revision,recipient:{name:"RECEBEDOR FICTICIO",documentMasked:"***.123.456-**",institutionName:"BANCO FICTICIO"},ownership:"third_party",withinLimits:false,balanceCoversFee:null,payoutEnabled:false}});
    expect(JSON.stringify(r.result)).not.toContain(preview.id);
    expect(JSON.stringify(r.result)).not.toContain(input.key);
    expect(JSON.stringify(r.result)).not.toContain(secret);
  });
  it("previews the selected amount without creating an order or returning a provider ID",async()=>{
    const transport=vi.fn<typeof fetch>().mockResolvedValue(json({...preview,amount:"19.55",fee:"0.59",total:"20.14"}));
    const r=await requestDestinationPreview({...input,amountCents:1955},transport,()=>now);
    expect(transport).toHaveBeenCalledTimes(1);
    expect(transport.mock.calls[0][0]).toBe("https://app.validrapay.com/v1/payouts/preview");
    expect(transport.mock.calls[0][1]?.body).toBe('{"pix_key":"+5511999990000","amount":"19.55"}');
    expect(r.result).toMatchObject({status:"ready",preview:{amountCents:1955,feeCents:59,totalCents:2014,payoutEnabled:false}});
    expect(JSON.stringify(r.result)).not.toContain(preview.id);
    const mismatch=await requestDestinationPreview({...input,amountCents:1955},vi.fn<typeof fetch>().mockResolvedValue(json(preview)),()=>now);
    expect(mismatch.result).toMatchObject({status:"unavailable",code:"invalid_response"});
    const denied=vi.fn<typeof fetch>();
    for(const amountCents of [499,100001,500.1,NaN,Infinity]){
      expect((await requestDestinationPreview({...input,amountCents},denied,()=>now)).result).toMatchObject({status:"unavailable",code:"invalid_request"});
    }
    expect(denied).not.toHaveBeenCalled();
  });
  it("rejects invalid amounts, unmasked documents, expired preview and unknown statuses",async()=>{
    for(const changed of [{amount:"5.01"},{total:"5.49"},{recipient:{...preview.recipient,document_masked:"12345678901"}},{expires_at:"2026-12-24T12:00:00Z"},{status:"processing"},{ownership:"unknown"}]){
      const r=await requestDestinationPreview(input,vi.fn<typeof fetch>().mockResolvedValue(json({...preview,...changed})),()=>now);
      expect(r.result).toMatchObject({status:"unavailable",code:"invalid_response",payoutEnabled:false});
    }
  });
  it("preserves provider cooldown, rate limit and refuses third party when not enabled",async()=>{
    const wait=await requestDestinationPreview(input,vi.fn<typeof fetch>().mockResolvedValue(json({code:"cooldown_active",until:"2026-12-25T05:38:00Z",message:"private raw message"},422)),()=>now);
    expect(wait.result).toMatchObject({status:"unavailable",code:"cooldown_active",retryAt:"2026-12-25T05:38:00.000Z"});
    expect(JSON.stringify(wait.result)).not.toContain("private raw message");
    const rate=await requestDestinationPreview(input,vi.fn<typeof fetch>().mockResolvedValue(json({code:"rate_limited"},429,{"Retry-After":"600"})),()=>now);
    expect(rate.retrySame).toBe(true);expect(rate.notBeforeMs).toBe(now+600000);
    const denied=await requestDestinationPreview(input,vi.fn<typeof fetch>().mockResolvedValue(json({code:"destination_unavailable",reason:"THIRD_PARTY_NOT_ENABLED"},422)),()=>now);
    expect(denied.result).toMatchObject({status:"unavailable",code:"third_party_not_enabled"});
    expect(denied.retrySame).toBe(false);
  });
  it("never automatically retries uncertain transport or malformed response",async()=>{
    const transport=vi.fn<typeof fetch>().mockRejectedValue(Error("private secret"));
    const r=await requestDestinationPreview(input,transport,()=>now);
    expect(transport).toHaveBeenCalledTimes(1);expect(r.retrySame).toBe(true);
    expect(JSON.stringify(r.result)).not.toContain("private secret");
    const malformed=await requestDestinationPreview(input,vi.fn<typeof fetch>().mockResolvedValue(new Response("not-json",{status:429,headers:{"Retry-After":"700"}})),()=>now);
    expect(malformed.notBeforeMs).toBe(now+700000);
  });
});
let server:Server|undefined;
afterEach(async()=>{if(server)await new Promise<void>(r=>server!.close(()=>r()));server=undefined;vi.unstubAllEnvs();});
it("requires admin and same-origin POST and accepts only a saved revision",async()=>{
  const jwtSecret="preview-test-only-admin-secret-not-production";
  vi.stubEnv("JWT_SECRET",jwtSecret);
  const validate=vi.fn(async()=>unavailable("wait"));
  const app=express();registerValidraFinanceDestinationPreviewRoute(app,validate);
  server=app.listen(0,"127.0.0.1");await new Promise<void>(r=>server!.once("listening",r));
  const url="http://127.0.0.1:"+(server.address() as AddressInfo).port+"/api/admin/validra-finance/destination-preview";
  const cookie="admin_token="+jwt.sign({role:"admin",sub:"test"},jwtSecret);
  const headers={cookie,Origin:"https://h2colombiano.com","Content-Type":"application/json","X-H2-Finance-Control":"1"};
  const body=JSON.stringify({revision});
  expect((await fetch(url)).status).toBe(404);
  expect((await fetch(url,{method:"POST",headers:{...headers,cookie:""},body})).status).toBe(403);
  expect((await fetch(url,{method:"POST",headers:{...headers,Origin:"https://other.test"},body})).status).toBe(403);
  expect((await fetch(url,{method:"POST",headers,body:JSON.stringify({revision,key:input.key,amount:100,payoutEnabled:true})})).status).toBe(400);
  expect(validate).not.toHaveBeenCalled();
  const response=await fetch(url,{method:"POST",headers,body});
  expect(response.status).toBe(200);expect(response.headers.get("cache-control")).toContain("no-store");
  expect(validate).toHaveBeenCalledWith(revision);
  for(const amountCents of [499,100001,500.5,"500"]){
    const r=await fetch(url,{method:"POST",headers,body:JSON.stringify({revision,amountCents})});
    expect(r.status).toBe(400);
  }
  expect(validate).toHaveBeenCalledTimes(1);
  const custom=await fetch(url,{method:"POST",headers,body:JSON.stringify({revision,amountCents:1955})});
  expect(custom.status).toBe(200);
  expect(validate).toHaveBeenLastCalledWith(revision,1955);
});


describe("Automatic transfer readiness — informational only",()=>{
  const clock=Date.parse("2026-12-26T12:00:00Z");
  const stamp=new Date(clock).toISOString();
  const rev="12345678-1234-4234-9234-123456789abc";
  const snapshot:FinanceSnapshot={mode:"read_only",autoEnabled:false,autoRequested:false,signingSecretConfigured:true,keyFormat:"bearer_key",diagnostics:[],thresholdCents:10000,checkedAt:stamp,role:"representative",permissions:{balance:true,payoutRead:true,payoutWrite:true},balance:{kind:"representative_allowance",availableCents:2014,salesCents:2014,sentCents:0,returnedCents:0,since:"2026-10-21",reportedAt:stamp},balanceIssue:null,history:[],historyIssue:null,moreHistory:false,thresholdReached:false};
  const preview:FinanceDestinationPreview={revision:rev,recipient:{name:"FIXTURE",documentMasked:"***.123.456-**",institutionName:"BANCO FIXTURE"},ownership:"third_party",amountCents:500,feeCents:50,totalCents:550,withinLimits:true,balanceCoversFee:null,expiresAt:new Date(clock+300000).toISOString(),payoutEnabled:false};
  const inspect=(s:FinanceSnapshot|undefined=snapshot,p:FinanceDestinationPreview|null=preview,revision:string|null=rev,nowMs=clock)=>inspectAutoTransferReadiness({snapshot:s,preview:p,revision,nowMs});
  const state=(result:ReturnType<typeof inspect>,code:string)=>result.checks.find(c=>c.code===code)?.state;
  it("does not turn representative availability or a third-party preview into authority",()=>{
    const r=inspect();expect(r.payoutEnabled).toBe(false);expect(r.remainingCents).toBe(7986);
    expect(state(r,"threshold")).toBe("waiting");expect(state(r,"permissions")).toBe("ok");expect(state(r,"funding")).toBe("ok");expect(state(r,"institution")).toBe("blocked");expect(state(r,"authority")).toBe("blocked");expect(state(r,"executor")).toBe("blocked");
  });
  it("keeps authorization and execution blocked even with current holder balance and own destination",()=>{
    const s:FinanceSnapshot={...snapshot,role:"holder",balance:{kind:"account_balance",availableCents:10000,blockedCents:0,reportedAt:stamp},thresholdReached:true,autoRequested:true};
    const r=inspect(s,{...preview,ownership:"own",amountCents:9708,feeCents:292,totalCents:10000,balanceCoversFee:true});expect(r.payoutEnabled).toBe(false);expect(r.remainingCents).toBe(0);expect(state(r,"threshold")).toBe("ok");expect(state(r,"institution")).toBe("ok");expect(state(r,"authority")).toBe("blocked");expect(state(r,"executor")).toBe("blocked");
  });
  it("blocks stale balance, stale preview, changed revision, or inconsistent total",()=>{
    const stale=inspect(snapshot,preview,rev,clock+301000);expect(stale.remainingCents).toBeNull();expect(state(stale,"preview")).toBe("waiting");expect(state(stale,"permissions")).toBe("blocked");
    expect(state(inspect(snapshot,preview,"other"),"preview")).toBe("waiting");
    expect(state(inspect(snapshot,{...preview,totalCents:549}),"preview")).toBe("waiting");
  });
  it("uses actual preview fee in funding check and respects a negative limits or balance result",()=>{
    const r=inspect(snapshot,{...preview,amountCents:2014,feeCents:50,totalCents:2064,withinLimits:false,balanceCoversFee:false});
    expect(state(r,"funding")).toBe("blocked");expect(state(r,"limits")).toBe("blocked");expect(state(r,"institution")).toBe("blocked");
  });
  it("does not mark pending or unknown transfers as reconciled",()=>{
    for(const status of ["processing","pending_approval","unknown"] as const){
      const r=inspect({...snapshot,history:[{id:"fixture",status,amountCents:500,feeCents:50,updatedAt:stamp}]});expect(state(r,"history")).toBe("blocked");
    }
    expect(state(inspect({...snapshot,history:null,historyIssue:"unavailable"}),"history")).toBe("blocked");
  });
  it("fails closed for a mismatched balance role and missing scope",()=>{
    const r=inspect({...snapshot,role:"holder",permissions:{balance:true,payoutRead:true,payoutWrite:false}});
    expect(r.remainingCents).toBeNull();expect(state(r,"permissions")).toBe("blocked");expect(state(r,"institution")).toBe("blocked");expect(r.payoutEnabled).toBe(false);
  });
});
