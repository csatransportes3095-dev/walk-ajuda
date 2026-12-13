import {createHash} from "node:crypto";
import {describe,it,expect,vi} from "vitest";
import {ValidraPayClient} from "../validraPay";

const secret="mock-only-secret";
const fakeKey="vpk_live_"+"a".repeat(26)+"_"+"A".repeat(52);
const fingerprint=createHash("sha256").update(secret).digest("hex").slice(0,8);
function fixture(overrides:Record<string,unknown>={}){
 const payload={environment:"production",api_key:{scopes:["charges:read","charges:write"]},charges:{enabled:true},webhook_endpoint:{configured:true,status:"active",host:"h2colombiano.com",secret_fingerprint:fingerprint},...overrides};
 const transport=vi.fn(async()=>new Response(JSON.stringify(payload),{status:200,headers:{"content-type":"application/json"}}));
 return {transport,client:new ValidraPayClient(fakeKey,transport as typeof fetch)};
}
describe("loan bank readiness with mocked transport only",()=>{
 it("checks /me without creating charges or exposing credentials in the result",async()=>{
  const {client,transport}=fixture();expect(await client.checkReadiness(secret)).toEqual({ready:true,chargesEnabled:true,webhookConfigured:true,validScopes:true});
  expect(transport).toHaveBeenCalledTimes(1);
  const [url,init]=(transport.mock.calls as unknown as [string,RequestInit][])[0];expect(url).toMatch(/\/me$/);expect(init.method??"GET").toBe("GET");expect(init.body).toBeUndefined();
 });
 it("rejects unsafe permissions, unavailable charges and a nonproduction environment",async()=>{
  for(const overrides of [{api_key:{scopes:["charges:read","charges:write","transfers:write"]}},{charges:{enabled:false}},{environment:"sandbox"}]){
   expect((await fixture(overrides).client.checkReadiness(secret)).ready).toBe(false);
  }
 });
 it("rejects the wrong webhook secret or endpoint",async()=>{
  expect((await fixture().client.checkReadiness("wrong-secret")).ready).toBe(false);
  expect((await fixture({webhook_endpoint:{configured:true,status:"active",host:"wrong.example",secret_fingerprint:fingerprint}}).client.checkReadiness(secret)).ready).toBe(false);
 });
});
