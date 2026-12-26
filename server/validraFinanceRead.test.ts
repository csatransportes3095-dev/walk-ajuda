import { describe, expect, it, vi } from "vitest";
import { createValidraFinanceReader, parseFinanceCredential } from "./validraFinanceRead";
import { estimateValidraReceipt } from "../shared/validraFinanceView";
import { readFileSync } from "node:fs";

const key="vpk_live_"+"A".repeat(26)+"_"+"B".repeat(52);
const now=Date.parse("2026-12-24T03:00:00Z");
const iso=new Date(now).toISOString();
const env={VALIDRA_FINANCE_API_KEY:key,VALIDRA_FINANCE_SIGNING_SECRET:"vps_"+"C".repeat(52),VALIDRA_FINANCE_AUTO_ENABLED:"false"};
const me={environment:"production",api_key:{scopes:["balance:read","withdrawals:read","withdrawals:write"],prefix:"never-expose"},principal:{role:"representative"}};
const allowance={kind:"representative_allowance",available_to_send:"104.50",sales_total:"1250.00",sent_total:"1145.50",recipient_returned_total:"0.00",since:"2026-10-01",computed_at:iso,available:"9999.00"};
const payout={id:"pay_"+"a".repeat(32),status:"settled",amount:"100.00",fee:"0.50",updated_at:iso,end_to_end_id:"E-test",recipient:{name:"private recipient"}};
const json=(data:unknown,status=200,headers?:HeadersInit)=>new Response(JSON.stringify(data),{status,headers});
function fixture(overrides:Record<string,unknown>={}) {
  const mock=vi.fn<typeof fetch>().mockImplementation(async url=>{
    const path=new URL(String(url)).pathname;
    const data=overrides[path]??(path==="/v1/me"?me:path==="/v1/balance"?allowance:{items:[payout],next_cursor:"next"});
    return data instanceof Response?data:json(data);
  });
  return {mock,read:createValidraFinanceReader({...env},mock,()=>now)};
}

describe("Validra finance read-only",()=>{
  it("uses representative allowance only, never account balance or secret data",async()=>{
    const {mock,read}=fixture();const s=await read();
    expect(s).toMatchObject({role:"representative",mode:"read_only",autoEnabled:false,thresholdReached:true,thresholdCents:10000,balance:{kind:"representative_allowance",availableCents:10450},history:[{status:"settled",amountCents:10000,feeCents:50}],moreHistory:true});
    expect(s.balance).not.toHaveProperty("blockedCents");
    expect(JSON.stringify(s)).not.toContain("private recipient");
    expect(JSON.stringify(s)).not.toContain("never-expose");
    expect(JSON.stringify(s)).not.toContain(key);
    for(const [url,init] of mock.mock.calls){expect(String(url)).toMatch(/^https:\/\/app\.validrapay\.com\/v1\/(me|balance|payouts\?limit=20)$/);expect(init).toMatchObject({method:"GET",cache:"no-store",redirect:"error",headers:{Authorization:"Bearer "+key}});expect(init?.body).toBeUndefined();}
  });
  it("distinguishes holder balance and rejects role mismatch",async()=>{
    const account={kind:"account_balance",status:"ready",available:"99.99",blocked:"25.00",read_at:iso,source:"institution"};
    expect(await fixture({"/v1/me":{...me,principal:{role:"holder"}},"/v1/balance":account}).read()).toMatchObject({thresholdReached:false,balance:{kind:"account_balance",availableCents:9999,blockedCents:2500}});
    expect(await fixture({"/v1/balance":account}).read()).toMatchObject({balance:null,balanceIssue:"role_mismatch",thresholdReached:false});
  });
  it("does not invent a value during pending, forbidden, stale or malformed responses",async()=>{
    for(const [raw,issue] of [[json({status:"pending"},202),"pending"],[json({},403),"unauthorized"],[json({},429),"rate_limited"],[{...allowance,computed_at:"2026-01-01T00:00:00Z"},"unavailable"],[{...allowance,available_to_send:999},"invalid_response"]] as const){
      expect(await fixture({"/v1/balance":raw}).read()).toMatchObject({balance:null,balanceIssue:issue,thresholdReached:false});
    }
  });
  it("does not query absent scopes or fall back to the checkout key",async()=>{
    const transport=vi.fn<typeof fetch>();
    const missing=createValidraFinanceReader({VALIDRA_API_KEY:key},transport,()=>now);
    expect(await missing()).toMatchObject({balanceIssue:"not_configured"});
    const short=createValidraFinanceReader({VALIDRA_FINANCE_API_KEY:key.slice(0,35)},transport,()=>now);
    expect(await short()).toMatchObject({balanceIssue:"invalid_key"});
    expect(transport).not.toHaveBeenCalled();
    const {mock,read}=fixture({"/v1/me":{...me,api_key:{scopes:[]}}});
    expect(await read()).toMatchObject({balanceIssue:"missing_scope",historyIssue:"missing_scope"});
    expect(mock).toHaveBeenCalledTimes(1);
  });
  it("coalesces concurrent admins and respects rate-limit retry time",async()=>{
    let ms=now;const mock=vi.fn<typeof fetch>().mockImplementation(async url=>String(url).endsWith("/me")?json(me):String(url).endsWith("/balance")?json({},429,{"Retry-After":"180"}):json({items:[],next_cursor:null}));
    const read=createValidraFinanceReader({...env},mock,()=>ms);
    const [a,b]=await Promise.all([read(),read()]);expect(a).toEqual(b);expect(mock).toHaveBeenCalledTimes(3);
    ms+=60_001;await read();expect(mock).toHaveBeenCalledTimes(3);
    ms+=120_000;await read();expect(mock).toHaveBeenCalledTimes(6);
  });
  it("never submits money even if activation is requested",async()=>{
    const {mock}=fixture();const read=createValidraFinanceReader({...env,VALIDRA_FINANCE_AUTO_ENABLED:"true"},mock,()=>now);
    expect(await read()).toMatchObject({autoRequested:true,autoEnabled:false});
    expect(mock.mock.calls.every(([,options])=>options?.method==="GET")).toBe(true);
  });
  it("does not display a payout as settled without the settlement identifier",async()=>{
    expect(await fixture({"/v1/payouts":{items:[{...payout,end_to_end_id:null}],next_cursor:null}}).read()).toMatchObject({history:[{status:"unknown"}]});
  });
  it("uses maximum of three percent and fifty cents, never their sum",()=>{
    expect(estimateValidraReceipt(1000)).toEqual({grossCents:1000,feeCents:50,netCents:950});
    expect(estimateValidraReceipt(2000)).toEqual({grossCents:2000,feeCents:60,netCents:1940});
    expect(estimateValidraReceipt(10000)).toEqual({grossCents:10000,feeCents:300,netCents:9700});
    expect(estimateValidraReceipt(0)).toBeNull();
    expect(estimateValidraReceipt(51.5)).toBeNull();
  });
  it("keeps the admin-only GET route wired without touching checkout or exposing secrets",()=>{
    const route=readFileSync("server/validraFinanceReadRoute.ts","utf8"),index=readFileSync("server/_core/index.ts","utf8"),page=readFileSync("client/src/pages/AdminFinanceiro.tsx","utf8"),panel=readFileSync("client/src/components/ValidraFinanceReadPanel.tsx","utf8");
    expect(route).toContain('app.get("/api/admin/validra-finance/snapshot"');
    expect(route.indexOf("if (!isAdminJwtValid(req))")).toBeLessThan(route.indexOf("res.json(await getSnapshot())"));
    expect(route).toContain("private, no-store");
    expect(index).toContain("registerValidraFinanceReadRoute(app);");
    expect(page).toContain('tab === "validra" && <ValidraFinanceReadPanel');
    expect(panel).not.toMatch(/VALIDRA_FINANCE_API_KEY|VALIDRA_FINANCE_SIGNING_SECRET|Authorization:|localStorage/);
    expect(panel).toContain("Limite do representante, não é o saldo bancário real");
  });
});

it("does not keep an old balance eligible while a history rate limit is active",async()=>{
  let ms=now;
  const transport=vi.fn<typeof fetch>().mockImplementation(async url=>String(url).endsWith("/me")?json(me):String(url).endsWith("/balance")?json(allowance):json({},429,{"Retry-After":"300"}));
  const read=createValidraFinanceReader({...env},transport,()=>ms);
  expect(await read()).toMatchObject({thresholdReached:true,historyIssue:"rate_limited"});
  ms+=121_000;
  expect(await read()).toMatchObject({thresholdReached:false,balance:null,balanceIssue:"unavailable"});
  expect(transport).toHaveBeenCalledTimes(3);
});

describe("financial credential copy/paste",()=>{
  const id=key.slice(0,35),secret=key.slice(36);
  const basic=Buffer.from(id+":"+secret,"utf8").toString("base64");
  it("accepts the complete documented Bearer or Basic forms, without sending the header label as a token",async()=>{
    for(const [raw,format] of [[key,"bearer_key"],[" \n"+key+"\n ","bearer_key"],["Authorization: Bearer "+key,"bearer_header"],["Bearer "+id+"_\n"+secret,"bearer_header"],["Authorization: Basic "+basic,"basic_header"],["Basic "+basic,"basic_header"]] as const){
      const {mock}=fixture();
      const read=createValidraFinanceReader({...env,VALIDRA_FINANCE_API_KEY:raw},mock,()=>now);
      const result=await read();
      expect(result).toMatchObject({keyFormat:format,thresholdReached:true,autoEnabled:false});
      const expectedAuth=format==="basic_header"?"Basic "+basic:"Bearer "+key;
      expect(mock.mock.calls.every(([,init])=>init?.method==="GET"&&(init.headers as Record<string,string>).Authorization===expectedAuth)).toBe(true);
      expect(JSON.stringify(result)).not.toContain(secret);
      expect(JSON.stringify(result)).not.toContain(basic);
    }
  });
  it("reports incomplete/misplaced credentials by category only, with zero API calls",async()=>{
    for(const [raw,format] of [[id,"client_id_only"],["Authorization: Bearer "+id,"client_id_only"],[secret,"client_secret_only"],[env.VALIDRA_FINANCE_SIGNING_SECRET,"signing_secret"],["Basic "+Buffer.from(id+":short").toString("base64"),"invalid_format"],['"'+key+'"',"invalid_format"],[key+"x","invalid_format"],[key+"\u0000","invalid_format"]] as const){
      const mock=vi.fn<typeof fetch>();
      const result=await createValidraFinanceReader({...env,VALIDRA_FINANCE_API_KEY:raw},mock,()=>now)();
      expect(result).toMatchObject({keyFormat:format,balanceIssue:"invalid_key",thresholdReached:false,balance:null,autoEnabled:false});
      expect(mock).not.toHaveBeenCalled();
      expect(JSON.stringify(result)).not.toContain(raw);
      expect(parseFinanceCredential(raw).key).toBeNull();
    }
  });
  it("does not accept an empty or unlabelled Basic blob",()=>{
    expect(parseFinanceCredential("  ")).toEqual({key:null,format:"missing"});
    expect(parseFinanceCredential(basic)).toEqual({key:null,format:"invalid_format"});
  });
});

describe("financial authentication diagnostics",()=>{
  const basic="Basic "+Buffer.from(key.slice(0,35)+":"+key.slice(36),"utf8").toString("base64");
  it("preserves Basic and sends a single authenticated GET without trying alternate credentials after denial",async()=>{
    for (const status of [401,403]) {
      const code=status===401?"unauthorized":"forbidden";
      const reference="req_"+"a".repeat(32);
      const {mock}=fixture({"/v1/me":json({code,detail:"private "+key,client_secret:key.slice(36)},status,{"X-Request-Id":reference})});
      const result=await createValidraFinanceReader({...env,VALIDRA_FINANCE_API_KEY:"Authorization: "+basic},mock,()=>now)();
      expect(result).toMatchObject({role:null,balance:null,history:null,thresholdReached:false,autoEnabled:false,balanceIssue:"unauthorized",diagnostics:[{stage:"identity",httpStatus:status,code,requestId:reference}]});
      expect(mock).toHaveBeenCalledTimes(1);
      expect(mock.mock.calls[0][0]).toBe("https://app.validrapay.com/v1/me");
      expect(mock.mock.calls[0][1]).toMatchObject({method:"GET",headers:{Authorization:basic}});
      expect(JSON.stringify(result)).not.toContain(key.slice(36));
      expect(JSON.stringify(result)).not.toContain("private");
      expect(JSON.stringify(result)).not.toContain(basic);
    }
  });
  it("keeps independent endpoint errors and only returns allowlisted diagnostics",async()=>{
    const {mock,read}=fixture({"/v1/balance":json({code:"account_not_ready"},403),"/v1/payouts":json({code:key,detail:basic},403,{"X-Request-Id":key})});
    const result=await read();
    expect(result.role).toBe("representative");
    expect(result.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({stage:"balance",httpStatus:403,code:"account_not_ready",requestId:expect.stringMatching(/^h2finance-[0-9a-f]{32}$/)}),
      expect.objectContaining({stage:"history",httpStatus:403,code:"unknown",requestId:expect.stringMatching(/^h2finance-[0-9a-f]{32}$/)}),
    ]));
    expect(JSON.stringify(result)).not.toContain(key);
    expect(JSON.stringify(result)).not.toContain(basic);
    const request=mock.mock.calls.find(([url])=>String(url).includes("/payouts?"));
    expect(result.diagnostics.find(d=>d.stage==="history")?.requestId).toBe((request?.[1]?.headers as Record<string,string>)["X-Request-Id"]);
  });
  it("retains the original HTTP status even if the provider returns HTML rather than JSON",async()=>{
    const {read}=fixture({"/v1/me":new Response("<html>private content</html>",{status:401})});
    const result=await read();
    expect(result.diagnostics).toMatchObject([{stage:"identity",httpStatus:401,code:"unknown"}]);
    expect(JSON.stringify(result)).not.toContain("private content");
  });
});

describe("Official principal permission diagnostics",()=>{
  it("reports only valid permission identifiers, separately from API scopes",async()=>{
    const {read,mock}=fixture({"/v1/me":{...me,principal:{role:"representative",permissions:["view_own_sales","create_charges","view_own_sales"],private_note:"do-not-expose"}}});
    const s=await read();expect(s.principalPermissions).toEqual({kind:"reported",names:["create_charges","view_own_sales"],observedAt:iso});expect(s.autoEnabled).toBe(false);
    expect(JSON.stringify(s)).not.toContain("do-not-expose");expect(mock).toHaveBeenCalledTimes(3);
    expect(mock.mock.calls.every(([,init])=>init?.method==="GET")).toBe(true);
  });
  it("reports missing or invalid permission lists without inventing mandate or exposing values",async()=>{
    for(const permissions of [undefined,null,["view_own_sales","vpk_live_secret"],["private@example.test"],["x".repeat(52)],["view_own_sales",42],Array(33).fill("view_own_sales")]){
      const s=await fixture({"/v1/me":{...me,principal:{role:"representative",permissions}}}).read();
      expect(s.principalPermissions).toEqual({kind:"unavailable",observedAt:iso});expect(s.balance?.kind).toBe("representative_allowance");expect(s.autoEnabled).toBe(false);
      expect(JSON.stringify(s)).not.toContain("private@example.test");expect(JSON.stringify(s)).not.toContain("vpk_live_secret");
    }
    const s=await fixture({"/v1/me":{...me,principal:{role:"representative",permissions:[]}}}).read();expect(s.principalPermissions).toMatchObject({kind:"reported",names:[]});
  });
  it("distinguishes the documented holder shape",async()=>{
    const s=await fixture({"/v1/me":{...me,principal:{role:"holder",permissions:null}},"/v1/balance":{kind:"account_balance",status:"ready",available:"100.00",blocked:"0.00",read_at:iso,source:"institution"}}).read();
    expect(s.principalPermissions).toEqual({kind:"holder",observedAt:iso});expect(s.autoEnabled).toBe(false);
  });
  it("does not keep principal permissions current during an extended provider wait",async()=>{
    let ms=now;
    const transport=vi.fn<typeof fetch>().mockImplementation(async url=>String(url).endsWith("/me")?json({...me,principal:{role:"representative",permissions:["view_own_sales"]}}):String(url).endsWith("/balance")?json(allowance):json({},429,{"Retry-After":"300"}));
    const read=createValidraFinanceReader({...env},transport,()=>ms);
    expect((await read()).principalPermissions).toMatchObject({kind:"reported"});
    ms+=121000;expect((await read()).principalPermissions).toBeNull();expect(transport).toHaveBeenCalledTimes(3);
  });
});
