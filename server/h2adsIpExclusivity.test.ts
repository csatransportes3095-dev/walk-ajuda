import {beforeEach,describe,expect,it,vi} from "vitest";
import {MySqlDialect} from "drizzle-orm/mysql-core";
import {readFileSync} from "node:fs";
import {canonicalH2AdsIp,publicH2AdsIp,h2AdsIpOwnershipDenied,matchesH2AdsWorkerOrigin} from "./h2adsIpExclusivityPolicy";
const mocks=vi.hoisted(()=>({execute:vi.fn(),transaction:vi.fn()}));
vi.mock("./db",()=>({getDb:async()=>({execute:mocks.execute,transaction:mocks.transaction})}));
import {authorizeH2AdsExitIp,deleteH2AdsIpHistory} from "./h2adsIpHistory";
const dialect=new MySqlDialect();
const registry=new Map<string,{ownerInstanceId:number;conflicted:number}>();
const events:Array<{ip:string;instance:number;reason:string}>=[];
let validBinding=true;
let failDb=false;
let queue=Promise.resolve();
beforeEach(()=>{
  mocks.execute.mockReset();
  mocks.transaction.mockReset();
  validBinding=true;failDb=false;
  mocks.execute.mockImplementation(async(query:any)=>{
    const compiled=dialect.sqlToQuery(query);
    const sql=compiled.sql.replace(/\s+/g," ").trim();
    const p=compiled.params;
    if(failDb)throw Error("database unavailable");
    if(sql.startsWith("SELECT id,instanceId,observedIp FROM h2ads_instance_ip_history"))
      return [Number(p[0])===0?[{id:1,instanceId:1,observedIp:"8.8.8.8"},{id:2,instanceId:2,observedIp:"8.8.8.8"},{id:3,instanceId:9,observedIp:"9.9.9.9"}]:[]];
    if(sql.startsWith("SELECT c.id AS commandId"))return [validBinding?[{commandId:Number(p[0])+100,commandStatus:"claimed",runState:"proxy_verified"}]:[]];
    if(sql.startsWith("SELECT id FROM h2ads_worker_browser_commands"))return [[{id:p[0]}]];
    if(sql.startsWith("INSERT INTO h2ads_ip_exclusivity")){
      for(let i=0;i<p.length;i+=2){
        const ip=String(p[i]),instance=Number(p[i+1]);
        const existing=registry.get(ip);
        if(!existing)registry.set(ip,{ownerInstanceId:instance,conflicted:0});
        else if(sql.includes("conflicted=IF")&&existing.ownerInstanceId!==instance)existing.conflicted=1;
      }
    }
    if(sql.startsWith("SELECT ownerInstanceId,conflicted"))return [registry.has(String(p[0]))?[registry.get(String(p[0]))]:[]];
    if(sql.startsWith("INSERT INTO h2ads_ip_security_events"))events.push({ip:String(p[0]),instance:Number(p[1]),reason:String(p[2])});
    if(sql.startsWith("DELETE FROM h2ads_ip_exclusivity"))throw Error("ledger must not be deleted");
    return [{affectedRows:1}];
  });
  mocks.transaction.mockImplementation((fn:any)=>{
    const result=queue.then(()=>fn({execute:mocks.execute}));
    queue=result.then(()=>undefined,()=>undefined);
    return result;
  });
});
const request=(instanceId:number,observedIp:string,workerOrigins:string[]=[])=>authorizeH2AdsExitIp({workerId:1,instanceId,commandId:instanceId+100,observedIp,workerOrigins});
describe("H2 ADS permanent IP exclusivity",()=>{
  it("normalizes equivalent IPv6 spellings and legacy mapped IPv4",()=>{
    expect(canonicalH2AdsIp("2001:4860:0000:0000:0000:0000:0000:8888")).toBe("2001:4860::8888");
    expect(canonicalH2AdsIp("::ffff:8.8.8.8")).toBe("8.8.8.8");
    for(const ip of ["10.0.0.1","127.0.0.1","100.64.0.1","fe80::1","::1","invalid"])expect(publicH2AdsIp(ip)).toBeNull();
    expect(matchesH2AdsWorkerOrigin("8.8.8.8",["::ffff:8.8.8.8"])).toBe(true);
    expect(h2AdsIpOwnershipDenied(1,{ownerInstanceId:1,conflicted:1})).toBe(true);
    expect(h2AdsIpOwnershipDenied(2,{ownerInstanceId:1,conflicted:0})).toBe(true);
    expect(h2AdsIpOwnershipDenied(1,{ownerInstanceId:1,conflicted:0})).toBe(false);
  });
  it("quarantines every historical collision, including original owner",async()=>{
    expect(await request(1,"8.8.8.8")).toEqual({allowed:false,reason:"ip_exclusivity_conflict"});
    expect(await request(2,"8.8.8.8")).toEqual({allowed:false,reason:"ip_exclusivity_conflict"});
    expect(registry.get("8.8.8.8")?.conflicted).toBe(1);
    expect(events.filter(e=>e.ip==="8.8.8.8")).toHaveLength(2);
  });
  it("existing owner may re-use its own IP but another instance cannot",async()=>{
    expect(await request(9,"9.9.9.9")).toEqual({allowed:true});
    expect(await request(10,"9.9.9.9")).toEqual({allowed:false,reason:"ip_exclusivity_conflict"});
    expect(await request(9,"9.9.9.9")).toEqual({allowed:true});
  });
  it("new candidate reserves one owner even for concurrent authorizations",async()=>{
    const answers=await Promise.all([request(30,"1.1.1.1"),request(31,"1.1.1.1")]);
    expect(answers.filter(a=>a.allowed)).toHaveLength(1);
    expect(answers.filter(a=>!a.allowed)).toHaveLength(1);
    expect(await request(30,"1.1.1.1")).toEqual({allowed:true});
  });
  it("retains ownership after detailed history is deleted",async()=>{
    await deleteH2AdsIpHistory(9);
    expect(await request(11,"9.9.9.9")).toEqual({allowed:false,reason:"ip_exclusivity_conflict"});
  });
  it("local origin, invalid IP, wrong session and database failure never grant",async()=>{
    expect(await request(5,"4.4.4.4",["4.4.4.4"])).toEqual({allowed:false,reason:"ip_origin_conflict"});
    expect(await request(5,"192.168.1.1")).toEqual({allowed:false,reason:"invalid_exit_ip"});
    validBinding=false;
    expect(await request(5,"4.4.4.4")).toEqual({allowed:false,reason:"route_unavailable"});
    validBinding=true;failDb=true;
    await expect(request(5,"4.4.4.4")).rejects.toThrow("database unavailable");
  });
  it("SQL has a permanent unique key and records denied attempts",()=>{
    const source=readFileSync("server/h2adsIpHistory.ts","utf8");
    expect(source).toContain("PRIMARY KEY (ipKey)");
    expect(source).toContain("ON DUPLICATE KEY UPDATE ipKey=ipKey");
    expect(source).toContain("ownerInstanceId<>VALUES(ownerInstanceId)");
    expect(source).toContain("FOR UPDATE");
    expect(source).toContain("INSERT INTO h2ads_ip_security_events");
    expect(source).not.toContain("DELETE FROM h2ads_ip_exclusivity");
  });
});
