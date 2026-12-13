import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { isIP } from "node:net";
const source=readFileSync(new URL("./browser-session.mjs",import.meta.url),"utf8");
const helper=source.slice(source.indexOf("function normalizeIp("),source.indexOf("function explicitNetworkErrorCategory("));
function harness({ips=["8.8.8.8","8.8.8.8"],chromeIp="8.8.8.8",status=204,reason,offline=false}={}){
  const requests=[];
  const events=[];
  const sandbox={isIP,URL,AbortSignal,Error,Number,JSON,instanceId:42,commandId:123,panelUrl:"https://panel.invalid",
    headers:()=>({Authorization:"test-only"}),checkIpThroughPort:async()=>{events.push("proxy");return ips.shift();},
    verifyChromeProxyPath:async()=>{events.push("chrome");return chromeIp;},
    fetch:async(url,options)=>{events.push("registry");requests.push({url,body:JSON.parse(options.body)});
      if(offline)throw new Error("offline");
      return {status,json:async()=>({error:reason})};
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(helper+"\nthis.verify=verifyCandidateExit;",sandbox);
  return {sandbox,events,requests};
}
test("opening candidate authorization is bound to command and instance",async()=>{
  const {sandbox,events,requests}=harness();
  assert.equal(await sandbox.verify("chrome.exe",9001),"8.8.8.8");
  assert.deepEqual(events,["proxy","chrome","proxy","registry"]);
  assert.equal(requests[0].url,"https://panel.invalid/api/h2ads/worker/runs/42/ip-authorization");
  assert.deepEqual(requests[0].body,{commandId:123,observedIp:"8.8.8.8"});
});
test("no authorization on private, inconsistent, or changing candidate",async()=>{
  for(const opts of [{ips:["10.0.0.1","10.0.0.1"],chromeIp:"10.0.0.1"},{chromeIp:"9.9.9.9"},{ips:["8.8.8.8","9.9.9.9"]}]){
    const {sandbox,requests}=harness(opts);
    await assert.rejects(sandbox.verify("chrome.exe",9001));
    assert.equal(requests.length,0);
  }
});
test("historical IP, origin IP, registry outage and unexpected status fail closed",async()=>{
  for(const opts of [{status:409,reason:"ip_exclusivity_conflict"},{status:409,reason:"ip_origin_conflict"},{offline:true},{status:200},{status:503}]){
    const {sandbox}=harness(opts);
    await assert.rejects(sandbox.verify("chrome.exe",9001),/ip_exclusivity|ip_origin_conflict/);
  }
});
test("real profile cannot spawn before the final IP authorization",()=>{
  const run=source.slice(source.indexOf("async function run()"));
  const a=run.indexOf("await privacyGuardPreflight(executable)");
  const b=run.indexOf("activeBackendPort = backendRelay.port");
  const c=run.indexOf("await authorizeVerifiedExit(await checkIpThroughPort(backendRelay.port),initial.observedIp)");
  const d=run.indexOf("browser = spawn(executable");
  assert.ok(a>=0&&b>a&&c>b&&d>c);
  const rotation=source.slice(source.indexOf("async function rotateRelay()"),source.indexOf("function isProcessRunning("));
  assert.ok(rotation.indexOf("await verifyCandidateExit(")<rotation.indexOf("activeBackendPort = candidateBackend.port"));
});
