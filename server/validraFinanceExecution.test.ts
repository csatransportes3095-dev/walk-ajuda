import {afterEach,describe,expect,it,vi} from "vitest";
import {authorizeExecutionSnapshot,authorizeOrder,classifyExecution,executionEnabled,estimatedSweepFee,maximumSweepAmount,dailyHardCap,perPixHardCap,recipientDigest,submitExecution,observeExecution,continuityPolicyFingerprint,evaluateContinuityFixture,type ContinuityPolicyFixture} from "./validraFinanceExecution";
import {previewCredentials} from "./validraFinanceDestinationPreview";
import type {FinanceSnapshot} from "../shared/validraFinanceView";
import type {FinanceDestinationPreview} from "../shared/validraFinanceDestinationPreview";
const now=Date.parse("2026-12-26T12:00:00Z"),stamp=new Date(now).toISOString();
const p:FinanceDestinationPreview={revision:"12345678-1234-4234-9234-123456789abc",recipient:{name:"FIXTURE",documentMasked:"***.123.456-**",institutionName:"BANCO FIXTURE"},ownership:"own",amountCents:9700,feeCents:300,totalCents:10000,withinLimits:true,balanceCoversFee:true,expiresAt:new Date(now+300000).toISOString(),payoutEnabled:false};
const s:FinanceSnapshot={mode:"read_only",autoEnabled:false,autoRequested:false,signingSecretConfigured:true,keyFormat:"bearer_key",diagnostics:[],thresholdCents:10000,checkedAt:stamp,role:"holder",permissions:{balance:true,payoutRead:true,payoutWrite:true},balance:{kind:"account_balance",availableCents:12000,blockedCents:0,reportedAt:stamp},balanceIssue:null,history:[],historyIssue:null,moreHistory:false,thresholdReached:true};
const id="pay_"+"b".repeat(32),providerPreviewId="pvw_"+"a".repeat(32);
const e={recipientHash:recipientDigest(p.recipient,p.ownership),amountCents:9700,feeCents:300,ownership:"own" as const,submittedMs:now,lastObservedMs:null,providerId:null};
const raw={id,status:"processing",amount:"97.00",fee:"3.00",ownership:"own",recipient:{name:"FIXTURE",document_masked:"***.123.456-**",institution_name:"BANCO FIXTURE"},end_to_end_id:null,created_at:stamp,updated_at:stamp};
const json=(value:unknown,status:number,headers:Record<string,string>={})=>new Response(JSON.stringify(value),{status,headers});
const credentials=previewCredentials({VALIDRA_FINANCE_API_KEY:"vpk_live_"+"A".repeat(26)+"_"+"B".repeat(52),VALIDRA_FINANCE_SIGNING_SECRET:"vps_"+"C".repeat(52)})!;
afterEach(()=>vi.unstubAllEnvs());
describe("H2 real execution contract with fixture transport only",()=>{
 it("calculates the maximum Pix in cents without exceeding availability, fee or daily cap",()=>{
  for(const [available,cap,expected] of [[80000,100000,77669],[2014,100000,1955],[1500,100000,1450],[550,100000,500],[549,100000,0],[100000,10000,9708],[100000,550,500],[100000,549,0],[300000,300000,100000],[102999,300000,99999],[300000,197000,100000],[300000,94000,91262]]){
    const amount=maximumSweepAmount(available,cap);
    expect(amount).toBe(expected);
    if(amount){
      expect(amount).toBeLessThanOrEqual(perPixHardCap);
      expect(amount+estimatedSweepFee(amount)).toBeLessThanOrEqual(Math.min(available,cap,dailyHardCap));
      if(amount<perPixHardCap)expect(amount+1+estimatedSweepFee(amount+1)).toBeGreaterThan(Math.min(available,cap,dailyHardCap));
    }
  }
  expect(maximumSweepAmount(NaN,100000)).toBe(0);
  expect(maximumSweepAmount(100000,-1)).toBe(0);
 });
 it("accepts a full R$1000 Pix plus its fee, but never a larger Pix",()=>{
  const funded={...s,balance:{kind:"account_balance" as const,availableCents:400000,blockedCents:0,reportedAt:stamp}};
  const full={...p,amountCents:100000,feeCents:3000,totalCents:103000};
  expect(()=>authorizeOrder(funded,full,100000,now,true,false,5000)).not.toThrow();
  expect(()=>authorizeOrder(funded,{...full,amountCents:100001,totalCents:103001},100001,now,true,false,5000)).toThrow("invalid_preview");
  expect(dailyHardCap).toBe(300000);expect(perPixHardCap).toBe(100000);
 });
 it("honors the authorized editable threshold without removing the known-destination check",()=>{
  const low={...s,balance:{kind:"account_balance" as const,availableCents:2014,blockedCents:0,reportedAt:stamp}};
  const small={...p,amountCents:1955,feeCents:59,totalCents:2014};
  expect(()=>authorizeOrder(low,small,1955,now,true,false,1500)).not.toThrow();
  expect(()=>authorizeOrder(low,small,1955,now,true,false,2100)).toThrow("automatic_authority");
  expect(()=>authorizeOrder(low,small,1955,now,true,true,1500)).toThrow("automatic_authority");
 });
 it("defaults off; no POST without a separate feature gate",async()=>{
  vi.stubEnv("VALIDRA_FINANCE_EXECUTION_ENABLED","false");
  const mock=vi.fn<typeof fetch>();expect(executionEnabled()).toBe(false);
  await expect(submitExecution({id:"fixture-order",providerPreviewId,expected:e,credentials},mock,()=>now)).rejects.toThrow();expect(mock).not.toHaveBeenCalled();
 });
 it("uses fresh official total, current scopes and restrict recurring requests to known destinations",()=>{
  expect(()=>authorizeOrder(s,p,9700,now,true,false)).not.toThrow();
  const r:FinanceSnapshot={...s,role:"representative",balance:{kind:"representative_allowance",availableCents:12000,salesCents:12000,sentCents:0,returnedCents:0,since:"2026-01-01",reportedAt:stamp}};
  const third={...p,ownership:"third_party" as const,balanceCoversFee:null};
  expect(()=>authorizeOrder(r,third,null,now,false)).not.toThrow();
  expect(()=>authorizeOrder(r,third,null,now,true,false)).not.toThrow();
  expect(()=>authorizeOrder(r,third,null,now,true,true)).toThrow("automatic_authority");
  expect(()=>authorizeOrder(s,{...p,ownership:"third_party"},9700,now,true,false)).not.toThrow();
  expect(()=>authorizeOrder(s,{...p,ownership:"third_party"},9700,now,true,true)).toThrow("automatic_authority");
  expect(()=>authorizeOrder(s,{...p,balanceCoversFee:null},9700,now,false)).toThrow("institution_balance");
  expect(()=>authorizeOrder({...s,history:[{id,status:"pending_approval",amountCents:500,feeCents:50,updatedAt:stamp}]},p,9700,now,false)).toThrow("history_pending");
  expect(()=>authorizeOrder(s,p,9700,now+121000,false)).toThrow("permissions_or_balance");
 });
 it("checks the existing balance, permissions and history requirements before using a preview",()=>{
  expect(authorizeExecutionSnapshot(s,now)).toBe(12000);
  expect(()=>authorizeExecutionSnapshot({...s,history:null,historyIssue:"unavailable"},now)).toThrow("history_pending");
  expect(()=>authorizeExecutionSnapshot({...s,permissions:{balance:true,payoutRead:true,payoutWrite:false}},now)).toThrow("permissions_or_balance");
  expect(()=>authorizeExecutionSnapshot(s,now+121000)).toThrow("permissions_or_balance");
 });
 it("sends only the exact official preview body once and never treats 202 as paid",async()=>{
  vi.stubEnv("VALIDRA_FINANCE_EXECUTION_ENABLED","true");
  const mock=vi.fn<typeof fetch>().mockResolvedValue(json(raw,202,{Location:"/v1/payouts/"+id}));
  const r=await submitExecution({id:"fixture-order",providerPreviewId,expected:e,credentials},mock,()=>now);
  expect(r).toMatchObject({state:"processing",providerId:id,endToEndId:null});
  expect(mock).toHaveBeenCalledTimes(1);const [url,init]=mock.mock.calls[0];
  expect(url).toBe("https://app.validrapay.com/v1/payouts");
  expect(init).toMatchObject({method:"POST",body:JSON.stringify({preview_id:providerPreviewId,amount:"97.00"}),redirect:"error"});
  expect(new Headers(init?.headers).get("Idempotency-Key")).toBe("h2-pay-fixture-order");
  expect(new Headers(init?.headers).get("Validra-Request-Signature")).toMatch(/^t=\d+,v1=[a-f0-9]{64}$/);
 });
 it("fences timeout, HTTP refusal and a mismatched acknowledgment without retry",async()=>{
  vi.stubEnv("VALIDRA_FINANCE_EXECUTION_ENABLED","true");
  for(const response of [json(raw,503),json({...raw,fee:"3.01"},202,{Location:"/v1/payouts/"+id}),json(raw,202,{Location:"/wrong"})]){
    const mock=vi.fn<typeof fetch>().mockResolvedValue(response);expect((await submitExecution({id:"fixture-order",providerPreviewId,expected:e,credentials},mock,()=>now)).state).toBe("review");expect(mock).toHaveBeenCalledTimes(1);
  }
  const mock=vi.fn<typeof fetch>().mockRejectedValue(Error("timeout"));expect((await submitExecution({id:"fixture-order",providerPreviewId,expected:e,credentials},mock,()=>now)).state).toBe("review");expect(mock).toHaveBeenCalledTimes(1);
 });
 it("recognizes pending approval and only authenticated matching E2E settlement",async()=>{
  expect(classifyExecution({...raw,status:"pending_approval"},e,now,true,"/v1/payouts/"+id).state).toBe("pending_approval");
  const settled={...raw,status:"settled",end_to_end_id:"E"+"1".repeat(31)};
  expect(classifyExecution(settled,e,now,true,"/v1/payouts/"+id).state).toBe("review");
  const mock=vi.fn<typeof fetch>().mockResolvedValue(json(settled,200));
  expect(await observeExecution({...e,providerId:id},credentials,mock,()=>now)).toMatchObject({state:"settled",endToEndId:settled.end_to_end_id});
  expect(mock.mock.calls[0][1]?.method).toBe("GET");
  expect(classifyExecution({...settled,recipient:{...raw.recipient,name:"OTHER"}},{...e,providerId:id},now,false,null).state).toBe("review");
  expect(classifyExecution({...settled,end_to_end_id:null},{...e,providerId:id},now,false,null).state).toBe("review");
 });
});

describe("Durable authorization continuity laboratory — no provider or persistence",()=>{
 const policy:ContinuityPolicyFixture={version:1,generation:"11111111-1111-4111-8111-111111111111",revision:"22222222-2222-4222-8222-222222222222",credentialTag:"a".repeat(64),recipientHash:"b".repeat(64),ispb:"12345678",mode:"auto",amountMode:"max",thresholdCents:10000,dailyCapCents:300000,amountCents:0,feeCapCents:0,configuredMs:now-60000,expiresMs:null};
 const cp={epoch:"33333333-3333-4333-8333-333333333333",sequence:7,digest:"c".repeat(64),unresolved:false,uncertain:false};
 const authority={state:"active",policyDigest:continuityPolicyFingerprint(policy)!,checkpoint:cp,readMs:now};
 const fixture={policy,localCheckpoint:cp,externalAuthority:authority,now,executionPermitted:true};
 it("identifies an unchanged explicitly versioned policy across normal process restarts without changing cycle or amounts",()=>{
   const before=JSON.stringify(fixture);
   expect(evaluateContinuityFixture(fixture)).toBe("candidate_only");
   expect(evaluateContinuityFixture(JSON.parse(before))).toBe("candidate_only");
   expect(JSON.stringify(fixture)).toBe(before);
   expect(continuityPolicyFingerprint(policy)).toMatch(/^[a-f0-9]{64}$/);
 });
 it("blocks legacy policy, absent evidence, revoked authorization, restore and stale external reads",()=>{
   for(const value of [null,{...authority,state:"revoked"},{...authority,state:"restore_blocked"},{...authority,state:"review"},{...authority,readMs:now-60001},{...authority,readMs:now+1}])
     expect(evaluateContinuityFixture({...fixture,externalAuthority:value})).toBe("blocked");
   expect(evaluateContinuityFixture({...fixture,policy:{...policy,version:undefined}})).toBe("blocked");
   expect(evaluateContinuityFixture({...fixture,executionPermitted:false})).toBe("blocked");
 });
 it("rejects changed payee, credential, revision, generation, amount, fee or authorized limits",()=>{
   for(const patch of [{recipientHash:"d".repeat(64)},{credentialTag:"d".repeat(64)},{revision:"44444444-4444-4444-8444-444444444444"},{generation:"44444444-4444-4444-8444-444444444444"},{thresholdCents:20000},{dailyCapCents:200000},{ispb:"87654321"},{mode:"prepare"},{amountMode:"fixed",amountCents:5000,feeCapCents:150},{feeCapCents:1}])
     expect(evaluateContinuityFixture({...fixture,policy:{...policy,...patch}})).toBe("blocked");
 });
 it("rejects a restored journal even when the old consent is still present",()=>{
   for(const patch of [{epoch:"44444444-4444-4444-8444-444444444444"},{sequence:6},{sequence:8},{digest:"d".repeat(64)}])
     expect(evaluateContinuityFixture({...fixture,localCheckpoint:{...cp,...patch}})).toBe("blocked");
 });
 it("allows reconciliation only for a matching unresolved checkpoint and blocks uncertain outcomes",()=>{
   const pending={...cp,unresolved:true};
   expect(evaluateContinuityFixture({...fixture,localCheckpoint:pending,externalAuthority:{...authority,checkpoint:pending}})).toBe("reconcile_only");
   expect(evaluateContinuityFixture({...fixture,externalAuthority:{...authority,checkpoint:{...cp,uncertain:true}}})).toBe("blocked");
 });
 it("blocks expired consent and impossible or inflated policy parameters",()=>{
   const expired={...policy,expiresMs:now};
   expect(evaluateContinuityFixture({...fixture,policy:expired,externalAuthority:{...authority,policyDigest:continuityPolicyFingerprint(expired)}})).toBe("blocked");
   for(const patch of [{dailyCapCents:300001},{thresholdCents:549},{amountMode:"fixed",amountCents:100001},{amountMode:"fixed",amountCents:100000,feeCapCents:200001}])
     expect(continuityPolicyFingerprint({...policy,...patch})).toBeNull();
 });
});
