import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createHash, randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express from "express";
import { createPool, type Pool } from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
vi.mock("./db", () => ({ getDb: vi.fn() }));
vi.mock("./customerSession", () => ({ requireCustomerSession: vi.fn() }));
import { requireCustomerSession } from "./customerSession";
import { getDb } from "./db";
import { getGroupMonitor, putGroupMonitor, changeGroupMonitorCodeLink, reviewGroupMonitorLink, confirmGroupMonitorCorrection, resetGroupMonitorMemberHistory } from "./h2-auto-group-monitor";
import { monitorDay, LEASE_MS } from "./h2-auto-group-monitor-policy";
import { prepareMonitorContactName } from "./h2-auto-group-monitor-contact-name";

const url = process.env.H2_GROUP_MONITOR_TEST_DATABASE_URL;
const device = () => randomBytes(12).toString("hex");
const token = () => randomBytes(32).toString("hex");
const opaque = () => randomBytes(16).toString("hex");
const hash = (value: string) => createHash("sha256").update(value).digest("hex");

describe.skipIf(!url)("H2 AUTO MONITOR HTTP + isolated MySQL", () => {
  let pool: Pool;
  let http: Server;
  let origin: string;
  const a = device(), b = device();
  const aToken = token(), bToken = token(), nextToken = token();
  const group = opaque(), member = opaque(), second = opaque();
  beforeAll(async () => {
    if (!url || process.env.DATABASE_URL || new URL(url).hostname !== "127.0.0.1" ||
      new URL(url).pathname !== "/h2_monitor_ci") throw Error("Disposable local database only");
    pool = createPool(url);
    vi.mocked(getDb).mockResolvedValue(drizzle(pool) as never);
    await pool.execute("CREATE TABLE IF NOT EXISTS h2_auto_devices (id VARCHAR(32) PRIMARY KEY, token_hash CHAR(64) NULL)");
    await pool.execute("INSERT INTO h2_auto_devices (id,token_hash) VALUES (?,?),(?,?)",
      [a,hash(aToken),b,hash(bToken)]);
    await pool.execute("CREATE TABLE customers (id INT PRIMARY KEY AUTO_INCREMENT, phone VARCHAR(32), customerNumber INT NULL, name VARCHAR(128), profilePhotoUrl TEXT NULL, deletedAt DATETIME NULL, blocked INT NOT NULL DEFAULT 0)");
    await pool.execute("CREATE TABLE accessCodes (id INT PRIMARY KEY, type VARCHAR(32))");
    await pool.execute("CREATE TABLE accessCodePhones (id INT PRIMARY KEY, codeId INT, phone VARCHAR(32), archived INT DEFAULT 0, deletedAt DATETIME NULL)");
    await pool.execute("CREATE TABLE orderStatusHistory (id INT PRIMARY KEY, registrationId INT)");
    const app = express();
    app.use(express.json({ limit: "2mb" }));
    app.post("/api/h2-auto/group-monitor", putGroupMonitor);
    http = await new Promise<Server>(resolve => {
      const server = app.listen(0, "127.0.0.1", () => resolve(server));
    });
    origin = "http://127.0.0.1:" + (http.address() as AddressInfo).port;
  });
  afterAll(async () => {
    if (http) {
      http.closeAllConnections();
      await new Promise<void>((resolve,reject) => http.close(err => err ? reject(err) : resolve()));
    }
    if (pool) await pool.end();
  });
  async function post(id:string, credential:string, body:unknown) {
    const response = await fetch(origin + "/api/h2-auto/group-monitor", {
      method:"POST",headers:{"Content-Type":"application/json","x-h2-device-id":id,"x-h2-device-token":credential},
      body:JSON.stringify(body),
    });
    return {status:response.status, body:await response.json()};
  }
  it("authenticates, persists, deduplicates retries, isolates devices, replaces revoked data and rejects old bindings", async () => {
    const now = Date.now();
    const state = {version:1, active:true, snapshotAt:now,
      group:{id:group,title:"Grupo autorizado de teste",enabledAt:now-60000},
      members:[
        {id:member,label:"Participante A",consentAt:now-30000,
          days:[{day:monitorDay(now),first:now-1000,last:now-500,count:2}]},
        {id:second,label:"Participante B",consentAt:now-30000,
          days:[{day:monitorDay(now),first:now-300,last:now-300,count:1}]}
      ]};
    // The CI may start at the Brasilia midnight boundary: choose a day
    // from each observation rather than assuming Date.now() is the same day.
    state.members[0].days[0].day=monitorDay(now-1000);
    if(monitorDay(now-1000)!==monitorDay(now-500)) {
      state.members[0].days[0].last=now-1000;
      state.members[0].days[0].count=1;
    }
    state.members[1].days[0].day=monitorDay(now-300);
    const total=state.members.reduce((sum,m)=>sum+m.days[0].count,0);
    expect(await post(a,bToken,state)).toMatchObject({status:401});
    expect(await getGroupMonitor(a,30)).toMatchObject({status:"unavailable",summary:null});
    expect(await post(a,aToken,{...state,members:[{...state.members[0],text:"must not be stored"}]})).toMatchObject({status:400});
    expect(await post(a,aToken,state)).toMatchObject({status:200,body:{success:true}});
    expect(await getGroupMonitor(a,30)).toMatchObject({status:"active",summary:{activeMembers:2,observedMessages:total}});
    expect(await getGroupMonitor(b,30)).toMatchObject({status:"unavailable",summary:null});
    expect(await post(a,aToken,state)).toMatchObject({status:409});
    expect(await getGroupMonitor(a,30)).toMatchObject({summary:{observedMessages:total}});
    const withdrawn={...state,snapshotAt:now+1,members:[state.members[1]]};
    expect(await post(a,aToken,withdrawn)).toMatchObject({status:200});
    expect(await getGroupMonitor(a,30)).toMatchObject({summary:{activeMembers:1,observedMessages:1,participants:[{id:second}]}});
    expect(await post(a,aToken,state)).toMatchObject({status:409});
    const [stored]=await pool.execute<any[]>("SELECT snapshot_json FROM h2_auto_group_monitor WHERE device_id=?",[a]);
    expect(JSON.stringify(stored[0].snapshot_json)).not.toContain(member);
    const disabled={version:1,active:false,snapshotAt:now+2};
    expect(await post(a,aToken,disabled)).toMatchObject({status:200});
    expect(await getGroupMonitor(a,30)).toMatchObject({status:"disabled",summary:null});
    expect(await post(a,aToken,withdrawn)).toMatchObject({status:409});
    // Pairing rotation must hide the prior binding and reject the old token.
    await pool.execute("UPDATE h2_auto_devices SET token_hash=? WHERE id=?",[hash(nextToken),a]);
    expect(await getGroupMonitor(a,30)).toMatchObject({status:"unavailable",summary:null});
    expect(await post(a,aToken,{...state,snapshotAt:now+3})).toMatchObject({status:401});
    expect(await post(a,nextToken,{...state,snapshotAt:now+4,members:[]})).toMatchObject({status:200});
    expect(await getGroupMonitor(a,30)).toMatchObject({status:"active",summary:{activeMembers:0,observedMessages:0}});
    // Lease expiry hides activity even if the physical cleanup job has not run.
    await pool.execute("UPDATE h2_auto_group_monitor SET received_at=? WHERE device_id=?",[Date.now()-LEASE_MS-1000,a]);
    expect(await getGroupMonitor(a,30)).toMatchObject({status:"unavailable",summary:null});
  }, 30000);

  it("links only consented exact active registrations, shows the saved photo and real order presence, and revokes the link", async () => {
    const now = Date.now();
    const p1 = "+5511000000001", p2 = "+5511000000002", p3 = "+5511000000003", p4 = "+5511000000004", p5 = "+5511000000005";
    const pic = "https://midia.h2colombiano.com/profile-photos/fixture.jpg";
    await pool.execute("INSERT INTO customers (phone,customerNumber,name,profilePhotoUrl,deletedAt) VALUES (?,?,?,?,NULL),(?,?,?,?,NULL),(?,?,?,?,NULL),(?,?,?,?,NULL),(?,?,?,?,NOW()),(?,?,?,?,NULL)",
      ["(11) 00000-0001",101,"Cliente A",pic,"5511000000002",102,"Cliente B",null,
       "11000000003",103,"Cliente C1",null,"5511000000003",104,"Cliente C2",null,
       "11000000004",105,"Cliente excluído",pic,"11000000005",106,"Cliente D",pic]);
    await pool.execute("INSERT INTO accessCodes VALUES (1,'general'),(2,'raffle')");
    await pool.execute("INSERT INTO accessCodePhones (id,codeId,phone,archived,deletedAt) VALUES (1,1,?,1,NULL),(2,1,?,0,NULL),(3,2,?,0,NULL),(4,1,?,0,NOW())",
      ["5511000000001","11000000002","11000000002","11000000002"]);
    await pool.execute("INSERT INTO orderStatusHistory VALUES (1,1),(2,3),(3,4)");
    const days = [{day:monitorDay(now-1000),first:now-1000,last:now-1000,count:1}];
    const row = (phone?:string) => ({ id:opaque(), label:"Participante", consentAt:now-30000, days,
      ...(phone ? {customerLink:{phone,consentAt:now-20000,source:"android_tel_uri"}} : {}) });
    const members = [row(p1),row(p2),row(p3),row(p4),row(),row(p5),row(p5)];
    const state = {version:1,active:true,snapshotAt:now,group:{id:opaque(),title:"Grupo autorizado",enabledAt:now-60000},members};
    expect(await post(b,bToken,state)).toMatchObject({status:200});
    const report = await getGroupMonitor(b,30);
    const get = (id:string) => report.summary?.participants.find(r=>r.id===id);
    expect(get(members[0].id)).toMatchObject({phone:p1,customerStatus:"matched",customer:{customerNumber:101,name:"Cliente A",photoUrl:pic,hasOrder:true}});
    expect(get(members[1].id)).toMatchObject({customerStatus:"matched",customer:{customerNumber:102,hasOrder:false}});
    expect(get(members[2].id)).toMatchObject({customerStatus:"ambiguous",customer:null});
    expect(get(members[3].id)).toMatchObject({customerStatus:"not_found",customer:null});
    expect(get(members[4].id)).toMatchObject({phone:null,customerStatus:"not_authorized",customer:null});
    expect(get(members[5].id)).toMatchObject({customerStatus:"ambiguous",customer:null});
    // New snapshot removes only the extra permission and retains activity.
    const {customerLink:removed,...revoked}=members[0];
    expect(await post(b,bToken,{...state,snapshotAt:now+1,members:[revoked]})).toMatchObject({status:200});
    expect((await getGroupMonitor(b,30)).summary?.participants[0]).toMatchObject({phone:null,customer:null,customerStatus:"not_authorized",count:1});
    const [stored]=await pool.execute<any[]>("SELECT snapshot_json FROM h2_auto_group_monitor WHERE device_id=?",[b]);
    expect(JSON.stringify(stored[0].snapshot_json)).not.toContain(p1);
  }, 30000);
  it("accepts a names-only snapshot and replaces prior sensitive fields without customer lookup", async () => {
    const now=Date.now();
    const n=device(), t=token();
    await pool.execute("INSERT INTO h2_auto_devices (id,token_hash) VALUES (?,?)",[n,hash(t)]);
    const day=monitorDay(now-1000);
    const entry={id:opaque(),label:"Nome observado",observedSince:now-1000,
      days:[{day,first:now-1000,last:now-1000,count:1}]};
    const state={version:2,active:true,mode:"names_only",snapshotAt:now,
      group:{id:opaque(),title:"Grupo informado",enabledAt:now-60000,noticeAt:now-50000},members:[entry]};
    const legacy={version:1,active:true,snapshotAt:now-2,
      group:{id:state.group.id,title:state.group.title,enabledAt:state.group.enabledAt},
      members:[{id:entry.id,label:entry.label,consentAt:now-2000,days:entry.days,
        customerLink:{phone:"+5511000000001",consentAt:now-1500,source:"android_tel_uri"}}]};
    expect(await post(n,t,legacy)).toMatchObject({status:200});
    expect(await post(n,t,state)).toMatchObject({status:200});
    const [stored]=await pool.execute<any[]>("SELECT snapshot_json FROM h2_auto_group_monitor WHERE device_id=?",[n]);
    expect(JSON.stringify(stored[0].snapshot_json)).not.toContain("+5511000000001");
    expect(JSON.stringify(stored[0].snapshot_json)).not.toContain("customerLink");
    expect(await getGroupMonitor(n,30)).toMatchObject({status:"active",summary:{mode:"names_only",activeMembers:1,observedMessages:1,participants:[{label:"Nome observado",phone:null,customer:null}]}});
    expect(await post(n,t,{...state,snapshotAt:now+1,members:[{...entry,phone:"+5511000000001"}]})).toMatchObject({status:400});
    expect(await post(n,t,{...state,snapshotAt:now+2,members:[]})).toMatchObject({status:200});
    expect(await getGroupMonitor(n,30)).toMatchObject({summary:{activeMembers:0,observedMessages:0}});
  }, 30000);

  it("requires a confirmed independent link for code cards; keeps names-only transport, scopes and revocation",async()=>{
    const now=Date.now(), n=device(), t=token(), g=opaque();
    const pic="https://midia.h2colombiano.com/profile-photos/fixture-code.jpg";
    await pool.execute("INSERT INTO h2_auto_devices (id,token_hash) VALUES (?,?)",[n,hash(t)]);
    await pool.execute("INSERT INTO customers (phone,customerNumber,name,profilePhotoUrl,deletedAt) VALUES (?,?,?,?,NULL),(?,?,?,?,NULL),(?,?,?,?,NULL),(?,?,?,?,NULL),(?,?,?,?,NULL),(?,?,?,?,NOW())",
      ["11000000901",550,"Felipe Teste",pic,"11000000902",487,"Willian Teste",null,
       "11000000903",408,"Fábio Teste",null,"11000000904",408,"Fábio Outro",null,
       "11000000905",155,"Wellington Teste",null,"11000000906",777,"Excluído Teste",null]);
    await pool.execute("INSERT INTO accessCodes VALUES (21,'general'),(22,'raffle')");
    await pool.execute("INSERT INTO accessCodePhones (id,codeId,phone,archived,deletedAt) VALUES (21,21,?,1,NULL),(22,22,?,0,NULL)",["5511000000901","11000000902"]);
    await pool.execute("INSERT INTO orderStatusHistory VALUES (21,21),(22,22)");
    const entry=(label:string)=>({id:opaque(),label,observedSince:now-1000,days:[{day:monitorDay(now-1000),first:now-1000,last:now-1000,count:1}]});
    const members=["*550 FELIPE TESTE","487 Willian","408 Fabio","155 William","777 Excluído","999 Nome","Sem Código"].map(entry);
    const state={version:2,active:true,mode:"names_only",snapshotAt:now,
      group:{id:g,title:"Grupo de teste informado",enabledAt:now-60000,noticeAt:now-50000},members};
    const action=(i:number,a:"confirm"|"revoke"="confirm")=>({id:n,groupId:g,memberId:members[i].id,label:members[i].label,action:a});
    const read=async(i:number)=>(await getGroupMonitor(n,30)).summary?.participants.find(p=>p.id===members[i].id);
    expect(await post(n,t,state)).toMatchObject({status:200});
    expect(await read(0)).toMatchObject({customer:null,phone:null,customerStatus:"confirmation_required"});
    expect(await changeGroupMonitorCodeLink({...action(0),groupId:opaque()})).toEqual({status:"stale"});
    expect(await changeGroupMonitorCodeLink({...action(0),label:"487 Willian"})).toEqual({status:"stale"});
    expect(await changeGroupMonitorCodeLink(action(2))).toEqual({status:"ambiguous"});
    expect(await changeGroupMonitorCodeLink(action(3))).toEqual({status:"name_mismatch"});
    expect(await changeGroupMonitorCodeLink(action(4))).toEqual({status:"not_found"});
    expect(await changeGroupMonitorCodeLink(action(5))).toEqual({status:"not_found"});
    expect(await changeGroupMonitorCodeLink(action(6))).toEqual({status:"code_missing"});
    expect(await changeGroupMonitorCodeLink(action(0))).toEqual({status:"matched"});
    expect(await changeGroupMonitorCodeLink(action(1))).toEqual({status:"matched"});
    expect(await read(0)).toMatchObject({phone:null,customerStatus:"matched",customer:{customerNumber:550,name:"Felipe Teste",photoUrl:pic,hasOrder:true}});
    expect(await read(1)).toMatchObject({phone:null,customerStatus:"matched",customer:{customerNumber:487,hasOrder:false}});
    const [stored]=await pool.execute<any[]>("SELECT snapshot_json FROM h2_auto_group_monitor WHERE device_id=?",[n]);
    expect(JSON.stringify(stored[0].snapshot_json)).not.toContain("profilePhotoUrl");
    expect(JSON.stringify(stored[0].snapshot_json)).not.toContain("11000000901");
    expect(await post(n,t,{...state,snapshotAt:now+1,members:[...members,entry("*550 Felipe Outro")]})).toMatchObject({status:200});
    expect(await read(0)).toMatchObject({customer:null,customerStatus:"ambiguous"});
    expect(await post(n,t,{...state,snapshotAt:now+2})).toMatchObject({status:200});
    await pool.execute("UPDATE h2_auto_group_monitor_code_links SET expires_at=? WHERE device_id=? AND member_id=?",[now-1,n,members[1].id]);
    expect(await read(1)).toMatchObject({customer:null,customerStatus:"confirmation_required"});
    expect(await changeGroupMonitorCodeLink(action(0,"revoke"))).toEqual({status:"revoked"});
    expect(await read(0)).toMatchObject({customer:null,customerStatus:"confirmation_required",count:1});
    expect(await changeGroupMonitorCodeLink(action(0))).toEqual({status:"matched"});
    await pool.execute("UPDATE customers SET customerNumber=551 WHERE customerNumber=550");
    await pool.execute("INSERT INTO customers (phone,customerNumber,name) VALUES (?,?,?)",["11000000907",550,"Felipe Outro"]);
    expect(await read(0)).toMatchObject({customer:null,customerStatus:"confirmation_required"});
    expect(await post(n,t,{...state,snapshotAt:now+3,group:{...state.group,id:opaque()}})).toMatchObject({status:200});
    expect(await read(0)).toMatchObject({customer:null,customerStatus:"confirmation_required"});
  },30000);

  it("diagnoses duplicate codes and repairs a name only with the authenticated customer's voluntary authorization",async()=>{
    const now=Date.now(),n=device(),t=token(),g=opaque();
    const target="11000001901",other="11000001902";
    await pool.execute("INSERT INTO h2_auto_devices (id,token_hash) VALUES (?,?)",[n,hash(t)]);
    await pool.execute("INSERT INTO customers (phone,customerNumber,name) VALUES (?,?,?),(?,?,?),(?,?,?),(?,?,?)",
      [target,1901,"Mateus Exemplo",other,1902,"Outro Exemplo","11000001903",1903,"Duplicado Um","11000001904",1903,"Duplicado Dois"]);
    const member=(label:string)=>({id:opaque(),label,observedSince:now-2000,days:[{day:monitorDay(now-1000),first:now-1000,last:now-1000,count:1}]});
    const members=[member("*1901 Matheus"),member("1903 Duplicado"),member("1902 Outro"),member("1902 Outra")];
    const state={version:2,active:true,mode:"names_only",snapshotAt:now,
      group:{id:g,title:"Grupo fictício com aviso",enabledAt:now-60000,noticeAt:now-50000},members};
    const input=(i:number)=>({id:n,groupId:g,memberId:members[i].id,label:members[i].label});
    const review=(i:number)=>reviewGroupMonitorLink({...input(i),action:"inspect"});
    const request=()=>reviewGroupMonitorLink({...input(0),action:"request",correctedFirstName:"Mateus",attested:true});
    const read=async()=>(await getGroupMonitor(n,30)).summary?.participants.find(p=>p.id===members[0].id);
    expect(await post(n,t,state)).toMatchObject({status:200});
    expect(await review(0)).toEqual({status:"name_mismatch"});
    expect(await review(1)).toEqual({status:"duplicate_registry"});
    expect(await review(2)).toMatchObject({status:"duplicate_group",conflict:{
      code:1902,total:2,outsideReport:0,observations:expect.arrayContaining([
        {label:members[2].label,selected:true,count:1,first:now-1000,last:now-1000},
        {label:members[3].label,selected:false,count:1,first:now-1000,last:now-1000},
      ]),
    }});
    expect(await changeGroupMonitorCodeLink({...input(2),action:"confirm"})).toEqual({status:"ambiguous"});
    expect(await reviewGroupMonitorLink({...input(0),label:"1902 Outro",action:"inspect"})).toEqual({status:"stale"});
    expect(await reviewGroupMonitorLink({...input(0),action:"request",correctedFirstName:"Outro",attested:true})).toEqual({status:"name_invalid"});
    expect(await reviewGroupMonitorLink({...input(0),action:"request",correctedFirstName:"Mateus"})).toEqual({status:"name_invalid"});
    const first=await request();
    expect(first.status).toBe("requested");
    if(first.status!=="requested")throw Error("missing request");
    expect(await read()).toMatchObject({customer:null,customerStatus:"confirmation_required"});
    const decide=(invite:string,action:"inspect"|"approve"|"revoke",accepted=true)=>confirmGroupMonitorCorrection({token:invite,cpToken:"fixture-session-not-real",action,accepted});
    vi.mocked(requireCustomerSession).mockRejectedValueOnce(new Error("unauthenticated"));
    await expect(decide(first.token,"inspect")).rejects.toThrow("unauthenticated");
    vi.mocked(requireCustomerSession).mockResolvedValue({phone:other});
    expect(await decide(first.token,"inspect")).toEqual({status:"unavailable"});
    expect(await decide(first.token,"approve")).toEqual({status:"unavailable"});
    vi.mocked(requireCustomerSession).mockResolvedValue({phone:target});
    expect(await decide(first.token,"inspect")).toEqual({status:"ready",group:state.group.title,label:members[0].label});
    expect(await decide(first.token,"approve",false)).toEqual({status:"unavailable"});
    expect(await read()).toMatchObject({customer:null});
    const second=await request();
    if(second.status!=="requested")throw Error("missing replacement request");
    expect(await decide(first.token,"approve")).toEqual({status:"unavailable"});
    expect(await decide(second.token,"approve")).toMatchObject({status:"approved"});
    expect(await read()).toMatchObject({label:members[0].label,phone:null,customerStatus:"matched",customer:{customerNumber:1901,name:"Mateus Exemplo"}});
    const next={...state,snapshotAt:now+1,members:members.map((m,i)=>i===0?{...m,days:[{...m.days[0],count:2,last:now}]}:m)};
    expect(await post(n,t,next)).toMatchObject({status:200});
    expect(await read()).toMatchObject({label:members[0].label,count:2,customerStatus:"matched"});
    const [saved]=await pool.execute<any[]>("SELECT snapshot_json FROM h2_auto_group_monitor WHERE device_id=?",[n]);
    expect(JSON.stringify(saved[0].snapshot_json)).not.toContain("Mateus Exemplo");
    expect(JSON.stringify(saved[0].snapshot_json)).not.toContain(target);
    await pool.execute("UPDATE customers SET blocked=1 WHERE customerNumber=1901");
    expect(await read()).toMatchObject({customer:null});
    await pool.execute("UPDATE customers SET blocked=0 WHERE customerNumber=1901");
    await pool.execute("UPDATE customers SET phone=? WHERE customerNumber=1901",["11000001909"]);
    expect(await read()).toMatchObject({customer:null});
    await pool.execute("UPDATE customers SET phone=? WHERE customerNumber=1901",[target]);
    await pool.execute("INSERT INTO customers (phone,customerNumber,name) VALUES (?,?,?)",[target,1909,"Duplicidade de sessão"]);
    expect(await read()).toMatchObject({customer:null});
    await pool.execute("DELETE FROM customers WHERE customerNumber=1909");
    expect(await decide(second.token,"revoke")).toEqual({status:"revoked"});
    expect(await read()).toMatchObject({customer:null,count:2});
    expect(await decide(second.token,"approve")).toEqual({status:"unavailable"});
    const third=await request();
    if(third.status!=="requested")throw Error("missing third request");
    await pool.execute("UPDATE h2_auto_group_monitor_code_corrections SET expires_at=? WHERE device_id=?",[now-1,n]);
    expect(await decide(third.token,"approve")).toEqual({status:"unavailable"});
    const fourth=await request();
    if(fourth.status!=="requested")throw Error("missing fourth request");
    expect(await changeGroupMonitorCodeLink({...input(0),action:"revoke"})).toEqual({status:"revoked"});
    expect(await decide(fourth.token,"approve")).toEqual({status:"unavailable"});
    const fifth=await request();
    if(fifth.status!=="requested")throw Error("missing fifth request");
    expect(await post(n,t,{...next,snapshotAt:now+2,group:{...state.group,id:opaque()}})).toMatchObject({status:200});
    expect(await decide(fifth.token,"approve")).toEqual({status:"unavailable"});
    expect(await read()).toMatchObject({customer:null});
  },30000);

  it("records and reverses older observation reviews without ever resolving identity ambiguity",async()=>{
    const now=Date.now(),n=device(),t=token(),g=opaque();
    await pool.execute("INSERT INTO h2_auto_devices (id,token_hash) VALUES (?,?)",[n,hash(t)]);
    await pool.execute("INSERT INTO customers (phone,customerNumber,name) VALUES (?,?,?)",
      ["11000002901",2901,"Nome Ficticio"]);
    const entry=(label:string,at:number)=>({id:opaque(),label,observedSince:at,
      days:[{day:monitorDay(at),first:at,last:at,count:1}]});
    const older=entry("*2901 Nome Antigo",now-5000);
    const newer=entry("*2901 Nome Ficticio",now-1000);
    const state={version:2,active:true,mode:"names_only",snapshotAt:now,
      group:{id:g,title:"Grupo ficticio com aviso",enabledAt:now-60000,noticeAt:now-50000},
      members:[older,newer]};
    const input={id:n,groupId:g,memberId:newer.id,label:newer.label};
    const inspect=()=>reviewGroupMonitorLink({...input,action:"inspect"});
    const action=(action:"mark_previous"|"undo_previous",referenceKey:string)=>
      reviewGroupMonitorLink({...input,action,referenceKey});
    function review(result:Awaited<ReturnType<typeof inspect>>){
      if(result.status!=="duplicate_group"||!result.conflict.review)throw Error("expected conflict review");
      return result.conflict;
    }
    const index=(result:ReturnType<typeof review>,label:string)=>result.observations.findIndex(r=>r.label===label);
    const mark=(result:ReturnType<typeof review>,label:string)=>result.review!.states[index(result,label)];
    expect(await post(n,t,state)).toMatchObject({status:200});
    const initial=review(await inspect());
    expect(initial.total).toBe(2);
    expect(mark(initial,older.label)).toMatchObject({canMark:true,reviewedAt:null});
    expect(mark(initial,newer.label)).toMatchObject({canMark:false,reviewedAt:null});
    const oldKey=mark(initial,older.label).referenceKey;
    const newKey=mark(initial,newer.label).referenceKey;
    expect(JSON.stringify(initial)).not.toContain(older.id);
    expect(JSON.stringify(initial)).not.toContain(newer.id);
    expect(review(await action("mark_previous",newKey)).review?.outcome).toBe("stale");
    expect(review(await action("mark_previous","f".repeat(64))).review?.outcome).toBe("stale");
    const marked=review(await action("mark_previous",oldKey));
    expect(marked.review?.outcome).toBe("marked");
    expect(mark(marked,older.label).reviewedAt).toEqual(expect.any(Number));
    expect(marked.observations).toEqual(initial.observations);
    expect(await changeGroupMonitorCodeLink({...input,action:"confirm"})).toEqual({status:"ambiguous"});
    const report=await getGroupMonitor(n,30);
    expect(report.summary).toMatchObject({activeMembers:2,observedMessages:2});
    expect(report.summary?.participants.every(row=>row.customer===null&&row.customerStatus==="ambiguous")).toBe(true);
    const [saved]=await pool.execute<any[]>("SELECT snapshot_json FROM h2_auto_group_monitor WHERE device_id=?",[n]);
    expect(saved[0].snapshot_json).toEqual(state);
    const next={...state,snapshotAt:now+1};
    expect(await post(n,t,next)).toMatchObject({status:200});
    expect(mark(review(await inspect()),older.label).reviewedAt).toEqual(expect.any(Number));
    expect(review(await action("undo_previous",oldKey)).review?.outcome).toBe("undone");
    expect(mark(review(await inspect()),older.label).reviewedAt).toBeNull();
    expect(review(await action("mark_previous",oldKey)).review?.outcome).toBe("marked");
    await pool.execute("UPDATE h2_auto_group_monitor_reference_reviews SET expires_at=? WHERE device_id=?",[now-1,n]);
    expect(mark(review(await inspect()),older.label).reviewedAt).toBeNull();
    expect(review(await action("mark_previous",oldKey)).review?.outcome).toBe("marked");
    const changed={...older,days:[{...older.days[0],count:2,last:now-4000}]};
    expect(await post(n,t,{...next,snapshotAt:now+2,members:[changed,newer]})).toMatchObject({status:200});
    const refreshed=review(await inspect());
    expect(mark(refreshed,older.label).referenceKey).not.toBe(oldKey);
    expect(mark(refreshed,older.label).reviewedAt).toBeNull();
    expect(review(await action("mark_previous",oldKey)).review?.outcome).toBe("stale");
    expect(await changeGroupMonitorCodeLink({...input,action:"confirm"})).toEqual({status:"ambiguous"});
    expect((await getGroupMonitor(n,30)).summary).toMatchObject({activeMembers:2,observedMessages:3});
    expect(await post(n,t,{...next,snapshotAt:now+3,group:{...state.group,id:opaque()}})).toMatchObject({status:200});
    expect(await action("mark_previous",oldKey)).toEqual({status:"stale"});
  },30000);

  it("archives old observations, resolves the exact independently authorized reference and reblocks changed conflicts",async()=>{
    const now=Date.now(),n=device(),t=token(),g=opaque();
    const owner="11000003901",other="11000003902";
    await pool.execute("INSERT INTO h2_auto_devices (id,token_hash) VALUES (?,?)",[n,hash(t)]);
    await pool.execute("INSERT INTO customers (phone,customerNumber,name) VALUES (?,?,?),(?,?,?)",
      [owner,3901,"Nome Ficticio",other,3902,"Outro Ficticio"]);
    const entry=(label:string,at:number)=>({id:opaque(),label,observedSince:at,days:[{day:monitorDay(at),first:at,last:at,count:1}]});
    const older=entry("*3901 Nome Antigo",now-6000);
    const newer=entry("*3901 Nome Ficticio",now-1000);
    const state={version:2,active:true,mode:"names_only",snapshotAt:now,
      group:{id:g,title:"Grupo ficticio autorizado",enabledAt:now-60000,noticeAt:now-50000},members:[older,newer]};
    const input={id:n,groupId:g,memberId:newer.id,label:newer.label};
    const inspect=()=>reviewGroupMonitorLink({...input,action:"inspect"});
    const request=()=>reviewGroupMonitorLink({...input,action:"request",correctedFirstName:"Nome",attested:true});
    function conflict(result:Awaited<ReturnType<typeof inspect>>){
      if(result.status!=="duplicate_group"||!result.conflict.review)throw Error("expected conflict");
      return result.conflict;
    }
    const mark=(c:ReturnType<typeof conflict>)=>c.review!.states[c.observations.findIndex(r=>r.label===older.label)].referenceKey;
    const archive=async()=>reviewGroupMonitorLink({...input,action:"mark_previous",referenceKey:mark(conflict(await inspect()))});
    const report=()=>getGroupMonitor(n,30);
    const read=async(id:string)=>(await report()).summary?.participants.find(r=>r.id===id);
    expect(await post(n,t,state)).toMatchObject({status:200});
    expect((await request()).status).toBe("duplicate_group");
    expect(conflict(await archive()).canResolve).toBe(true);
    expect(await read(older.id)).toMatchObject({referenceArchived:true,customer:null,customerStatus:"ambiguous"});
    expect(await read(newer.id)).toMatchObject({referenceArchived:false,customer:null,customerStatus:"ambiguous"});
    expect(await changeGroupMonitorCodeLink({...input,action:"confirm"})).toEqual({status:"ambiguous"});
    const invite=await request();
    if(invite.status!=="requested")throw Error("expected independent consent request");
    const decide=(action:"inspect"|"approve"|"revoke",accepted=true)=>confirmGroupMonitorCorrection({token:invite.token,cpToken:"fixture-session-not-real",action,accepted});
    vi.mocked(requireCustomerSession).mockResolvedValue({phone:other});
    expect(await decide("approve")).toEqual({status:"unavailable"});
    vi.mocked(requireCustomerSession).mockResolvedValue({phone:owner});
    expect(await decide("approve",false)).toEqual({status:"unavailable"});
    expect(await read(newer.id)).toMatchObject({customer:null});
    expect(await decide("inspect")).toMatchObject({status:"ready",label:newer.label});
    expect(await decide("approve")).toMatchObject({status:"approved"});
    expect(await read(newer.id)).toMatchObject({customerStatus:"matched",customer:{customerNumber:3901},phone:null});
    expect(await read(older.id)).toMatchObject({referenceArchived:true,customer:null});
    expect((await report()).summary).toMatchObject({activeMembers:2,observedMessages:2});
    // Existing, exact authorization is reused, never copied to the older reference.
    expect(await post(n,t,{...state,snapshotAt:now+1})).toMatchObject({status:200});
    expect(await read(newer.id)).toMatchObject({customerStatus:"matched"});
    const key=mark(conflict(await inspect()));
    await reviewGroupMonitorLink({...input,action:"undo_previous",referenceKey:key});
    expect(await read(newer.id)).toMatchObject({customer:null,customerStatus:"ambiguous"});
    expect(await read(older.id)).toMatchObject({referenceArchived:false,customer:null});
    expect(conflict(await archive()).canResolve).toBe(true);
    expect(await read(newer.id)).toMatchObject({customerStatus:"matched"});
    const changed={...older,days:[{...older.days[0],count:2,last:now-5000}]};
    expect(await post(n,t,{...state,snapshotAt:now+2,members:[changed,newer]})).toMatchObject({status:200});
    expect(await read(older.id)).toMatchObject({referenceArchived:false,customer:null});
    expect(await read(newer.id)).toMatchObject({customer:null,customerStatus:"ambiguous"});
    expect(conflict(await archive()).canResolve).toBe(true);
    expect(await read(newer.id)).toMatchObject({customerStatus:"matched"});
    // Duplicate customers, changed identity and explicit revocation remain fail closed.
    await pool.execute("INSERT INTO customers (phone,customerNumber,name) VALUES (?,?,?)",["11000003903",3901,"Nome Outro"]);
    expect(await read(newer.id)).toMatchObject({customer:null});
    await pool.execute("DELETE FROM customers WHERE phone=?",["11000003903"]);
    await pool.execute("UPDATE customers SET blocked=1 WHERE customerNumber=3901");
    expect(await read(newer.id)).toMatchObject({customer:null});
    await pool.execute("UPDATE customers SET blocked=0 WHERE customerNumber=3901");
    expect(await decide("revoke")).toEqual({status:"revoked"});
    expect(await read(newer.id)).toMatchObject({customer:null,customerStatus:"ambiguous"});
    expect((await report()).summary).toMatchObject({activeMembers:2,observedMessages:3});
  },30000);

  it("reuses a prior customer-approved reference but never treats a prior ADM-only link as independent consent",async()=>{
    const now=Date.now(),n=device(),t=token(),g=opaque(),phone="11000004901";
    await pool.execute("INSERT INTO h2_auto_devices (id,token_hash) VALUES (?,?)",[n,hash(t)]);
    await pool.execute("INSERT INTO customers (phone,customerNumber,name) VALUES (?,?,?),(?,?,?)",
      [phone,4901,"Nome Ficticio","11000004902",4902,"Pessoa Ficticia"]);
    const entry=(label:string,at:number)=>({id:opaque(),label,observedSince:at,days:[{day:monitorDay(at),first:at,last:at,count:1}]});
    const current=entry("*4901 Nomme Ficticio",now-1000),admOnly=entry("*4902 Pessoa Ficticia",now-1000);
    const earlier=entry("*4901 Nome Antigo",now-7000),earlierAdm=entry("*4902 Pessoa Antiga",now-7000);
    const state={version:2,active:true,mode:"names_only",snapshotAt:now,
      group:{id:g,title:"Grupo ficticio autorizado",enabledAt:now-60000,noticeAt:now-50000},members:[current,admOnly]};
    const input=(m:typeof current)=>({id:n,groupId:g,memberId:m.id,label:m.label});
    const read=async(id:string)=>(await getGroupMonitor(n,30)).summary?.participants.find(r=>r.id===id);
    const archive=async(m:typeof current,old:typeof current)=>{
      const r=await reviewGroupMonitorLink({...input(m),action:"inspect"});
      if(r.status!=="duplicate_group"||!r.conflict.review)throw Error("expected conflict");
      const index=r.conflict.observations.findIndex(v=>v.label===old.label);
      const ref=r.conflict.review.states[index];
      return reviewGroupMonitorLink({...input(m),action:"mark_previous",referenceKey:ref.referenceKey});
    };
    expect(await post(n,t,state)).toMatchObject({status:200});
    const prior=await reviewGroupMonitorLink({...input(current),action:"request",correctedFirstName:"Nome",attested:true});
    if(prior.status!=="requested")throw Error("expected prior consent request");
    vi.mocked(requireCustomerSession).mockResolvedValue({phone});
    expect(await confirmGroupMonitorCorrection({token:prior.token,cpToken:"fixture-session-not-real",action:"approve",accepted:true})).toMatchObject({status:"approved"});
    expect(await changeGroupMonitorCodeLink({...input(admOnly),action:"confirm"})).toEqual({status:"matched"});
    expect(await read(current.id)).toMatchObject({customerStatus:"matched"});
    expect(await read(admOnly.id)).toMatchObject({customerStatus:"matched"});
    expect(await post(n,t,{...state,snapshotAt:now+1,members:[current,admOnly,earlier,earlierAdm]})).toMatchObject({status:200});
    expect(await read(current.id)).toMatchObject({customer:null,customerStatus:"ambiguous"});
    expect(await read(admOnly.id)).toMatchObject({customer:null,customerStatus:"ambiguous"});
    expect(await archive(current,earlier)).toMatchObject({status:"duplicate_group",conflict:{canResolve:true}});
    expect(await archive(admOnly,earlierAdm)).toMatchObject({status:"duplicate_group",conflict:{canResolve:true}});
    expect(await read(current.id)).toMatchObject({customerStatus:"matched",customer:{customerNumber:4901}});
    expect(await read(admOnly.id)).toMatchObject({customer:null,customerStatus:"ambiguous"});
    expect(await read(earlier.id)).toMatchObject({customer:null,referenceArchived:true});
    expect(await read(earlierAdm.id)).toMatchObject({customer:null,referenceArchived:true});
    // An unseen empty observation still counts as a conflict and prevents resolution.
    const unseen={...entry("*4901 Nome Oculto",now-10000),days:[]};
    expect(await post(n,t,{...state,snapshotAt:now+2,members:[current,admOnly,earlier,earlierAdm,unseen]})).toMatchObject({status:200});
    expect(await reviewGroupMonitorLink({...input(current),action:"inspect"})).toMatchObject({status:"duplicate_group",conflict:{total:3,outsideReport:1,canResolve:false}});
    expect(await read(current.id)).toMatchObject({customer:null,customerStatus:"ambiguous"});
  },30000);

  it("completes ADM history review and repeats exact registry comparison without customer login or a new link",async()=>{
    const now=Date.now(),n=device(),t=token(),g=opaque();
    await pool.execute("INSERT INTO h2_auto_devices (id,token_hash) VALUES (?,?)",[n,hash(t)]);
    await pool.execute("INSERT INTO customers (phone,customerNumber,name) VALUES (?,?,?)",["11000005901",5901,"Nome Antigo"]);
    const entry=(label:string,at:number)=>({id:opaque(),label,observedSince:at,days:[{day:monitorDay(at),first:at,last:at,count:1}]});
    const older=entry("*5901 Nome Antigo",now-7000),newer=entry("*5901 Nomme Atual",now-1000);
    const state={version:2,active:true,mode:"names_only",snapshotAt:now,
      group:{id:g,title:"Grupo ficticio autorizado",enabledAt:now-60000,noticeAt:now-50000},members:[older,newer]};
    const input={id:n,groupId:g,memberId:newer.id,label:newer.label};
    const inspect=()=>reviewGroupMonitorLink({...input,action:"inspect"});
    const read=async(id:string)=>(await getGroupMonitor(n,30)).summary?.participants.find(r=>r.id===id);
    vi.mocked(requireCustomerSession).mockClear();
    expect(await post(n,t,state)).toMatchObject({status:200});
    const first=await inspect();
    if(first.status!=="duplicate_group"||!first.conflict.review)throw Error("expected conflict");
    expect(first.conflict.canResolve).toBe(false);
    const index=first.conflict.observations.findIndex(r=>r.label===older.label);
    const referenceKey=first.conflict.review.states[index].referenceKey;
    expect(await reviewGroupMonitorLink({...input,action:"mark_previous",referenceKey})).toMatchObject({
      status:"duplicate_group",conflict:{canResolve:true,registryCheck:"name_mismatch"},
    });
    expect(await read(newer.id)).toMatchObject({referenceReviewed:true,referenceArchived:false,referenceRegistryCheck:"name_mismatch",customer:null});
    expect(await read(older.id)).toMatchObject({referenceReviewed:false,referenceArchived:true,customer:null});
    await pool.execute("UPDATE customers SET name=? WHERE customerNumber=5901",["Nomme Atual"]);
    expect(await inspect()).toMatchObject({status:"duplicate_group",conflict:{canResolve:true,registryCheck:"matched"}});
    expect(await post(n,t,{...state,snapshotAt:now+1})).toMatchObject({status:200});
    expect(await read(newer.id)).toMatchObject({referenceReviewed:true,referenceRegistryCheck:"matched",customer:null,count:1});
    const [links]=await pool.execute<any[]>("SELECT member_id FROM h2_auto_group_monitor_code_links WHERE device_id=?",[n]);
    const [corrections]=await pool.execute<any[]>("SELECT member_id FROM h2_auto_group_monitor_code_corrections WHERE device_id=?",[n]);
    expect(links).toHaveLength(0);
    expect(corrections).toHaveLength(0);
    expect(requireCustomerSession).not.toHaveBeenCalled();
    await pool.execute("INSERT INTO customers (phone,customerNumber,name) VALUES (?,?,?)",["11000005902",5901,"Nomme Outro"]);
    expect(await inspect()).toMatchObject({status:"duplicate_group",conflict:{canResolve:true,registryCheck:"duplicate_registry"}});
    expect(await read(newer.id)).toMatchObject({referenceReviewed:true,referenceRegistryCheck:"duplicate_registry",customer:null});
    await reviewGroupMonitorLink({...input,action:"undo_previous",referenceKey});
    expect(await read(newer.id)).toMatchObject({referenceReviewed:false,customer:null});
    expect(await read(older.id)).toMatchObject({referenceArchived:false,customer:null});
    expect((await getGroupMonitor(n,30)).summary).toMatchObject({activeMembers:2,observedMessages:2});
  },30000);

  it("restores the complete card after a reviewed spelling conflict and separately attested ADM confirmation",async()=>{
    const now=Date.now(),n=device(),t=token(),g=opaque(),phone="11000006901";
    const pic="https://midia.h2colombiano.com/profile-photos/fixture-reviewed.jpg";
    await pool.execute("INSERT INTO h2_auto_devices (id,token_hash) VALUES (?,?)",[n,hash(t)]);
    await pool.execute("INSERT INTO customers (phone,customerNumber,name,profilePhotoUrl) VALUES (?,?,?,?)",[phone,6901,"Nome Antigo",pic]);
    await pool.execute("INSERT INTO accessCodes VALUES (61,'general')");
    await pool.execute("INSERT INTO accessCodePhones (id,codeId,phone,archived,deletedAt) VALUES (61,61,?,0,NULL)",[phone]);
    await pool.execute("INSERT INTO orderStatusHistory VALUES (61,61)");
    const entry=(label:string,at:number)=>{
      // Keep both the first and second event in the same Brasilia day,
      // including CI runs crossing midnight.
      const first=monitorDay(at+1)===monitorDay(at)?at:at-1;
      return {id:opaque(),label,observedSince:first,days:[{day:monitorDay(first),first,last:first,count:1}]};
    };
    const old=entry("*6901 Nome Antigo",now-7000),current=entry("*6901 Nomme Atual",now-1000);
    const state={version:2,active:true,mode:"names_only",snapshotAt:now,
      group:{id:g,title:"Grupo ficticio autorizado",enabledAt:now-60000,noticeAt:now-50000},members:[old,current]};
    const input={id:n,groupId:g,memberId:current.id,label:current.label};
    const inspect=()=>reviewGroupMonitorLink({...input,action:"inspect"});
    const confirm=()=>changeGroupMonitorCodeLink({...input,action:"confirm",attested:true});
    const read=async(id:string)=>(await getGroupMonitor(n,30)).summary?.participants.find(r=>r.id===id);
    const archive=async(label:string)=>{
      const result=await inspect();
      if(result.status!=="duplicate_group"||!result.conflict.review)throw Error("expected conflict");
      const index=result.conflict.observations.findIndex(r=>r.label===label);
      const referenceKey=result.conflict.review.states[index].referenceKey;
      await reviewGroupMonitorLink({...input,action:"mark_previous",referenceKey});
      return referenceKey;
    };
    vi.mocked(requireCustomerSession).mockClear();
    expect(await post(n,t,state)).toMatchObject({status:200});
    expect(await confirm()).toEqual({status:"ambiguous"});
    const key=await archive(old.label);
    expect(await confirm()).toEqual({status:"name_mismatch"});
    await pool.execute("UPDATE customers SET name=? WHERE customerNumber=6901",["Nomme Atual"]);
    expect(await read(current.id)).toMatchObject({referenceReviewed:true,referenceLinkEligible:true,referenceRegistryCheck:"matched",customer:null});
    expect(await changeGroupMonitorCodeLink({...input,action:"confirm"})).toEqual({status:"ambiguous"});
    expect(await confirm()).toEqual({status:"matched"});
    expect(await read(current.id)).toMatchObject({customerStatus:"matched",phone:null,
      customer:{customerNumber:6901,name:"Nomme Atual",photoUrl:pic,hasOrder:true}});
    expect(await read(old.id)).toMatchObject({referenceArchived:true,customer:null});
    const updated={...current,days:[{...current.days[0],last:current.days[0].first+1,count:2}]};
    const next={...state,snapshotAt:now+1,members:[old,updated]};
    expect(await post(n,t,next)).toMatchObject({status:200});
    expect(await read(current.id)).toMatchObject({customerStatus:"matched",count:2});
    expect((await getGroupMonitor(n,30)).summary).toMatchObject({activeMembers:2,observedMessages:3});
    await pool.execute("UPDATE customers SET blocked=1 WHERE customerNumber=6901");
    expect(await read(current.id)).toMatchObject({customer:null});
    expect(await confirm()).toEqual({status:"not_authorized"});
    await pool.execute("UPDATE customers SET blocked=0 WHERE customerNumber=6901");
    await pool.execute("INSERT INTO customers (phone,customerNumber,name) VALUES (?,?,?)",["11000006902",6901,"Nomme Outro"]);
    expect(await read(current.id)).toMatchObject({customer:null});
    expect(await confirm()).toEqual({status:"ambiguous"});
    await pool.execute("DELETE FROM customers WHERE phone=?",["11000006902"]);
    await reviewGroupMonitorLink({...input,action:"undo_previous",referenceKey:key});
    expect(await read(current.id)).toMatchObject({referenceReviewed:false,customer:null});
    await archive(old.label);
    expect(await read(current.id)).toMatchObject({referenceReviewed:true,customer:null});
    expect(await confirm()).toEqual({status:"matched"});
    const changed={...old,days:[{...old.days[0],last:old.days[0].first+1,count:2}]};
    expect(await post(n,t,{...next,snapshotAt:now+2,members:[changed,updated]})).toMatchObject({status:200});
    expect(await read(current.id)).toMatchObject({referenceReviewed:false,customer:null});
    await archive(old.label);
    expect(await read(current.id)).toMatchObject({referenceReviewed:true,customer:null});
    expect(await confirm()).toEqual({status:"matched"});
    expect(await changeGroupMonitorCodeLink({...input,action:"revoke"})).toEqual({status:"revoked"});
    expect(await read(current.id)).toMatchObject({customer:null});
    const sameFirst=entry("*6901 Nomme Outro",now-5000);
    expect(await post(n,t,{...next,snapshotAt:now+3,members:[old,updated,sameFirst]})).toMatchObject({status:200});
    await archive(old.label);
    await archive(sameFirst.label);
    expect(await read(current.id)).toMatchObject({referenceReviewed:true,referenceLinkEligible:false,customer:null});
    expect(await confirm()).toEqual({status:"ambiguous"});
    expect(requireCustomerSession).not.toHaveBeenCalled();
  },30000);

  it("prepares the official saved-contact name by exact confirmed phone without changing monitor identity or the registry",async()=>{
    const phone="11000007901";
    await pool.execute("INSERT INTO customers (phone,customerNumber,name) VALUES (?,?,?)",["+55 (11) 00000-7901",7901,"Fernando Exemplo"]);
    const [before]=await pool.execute("SELECT * FROM customers WHERE customerNumber=7901");
    const [monitorBefore]=await pool.execute("SELECT device_id,snapshot_json FROM h2_auto_group_monitor ORDER BY device_id");
    const db=(await getDb())!;
    expect(await prepareMonitorContactName(db,"+55 (11) 00000-7901")).toEqual({
      status:"matched",phone,customerNumber:7901,name:"Fernando Exemplo",contactName:"7901 Fernando Exemplo",
    });
    expect(await prepareMonitorContactName(db,"Fernando Exemplo")).toEqual({status:"invalid_phone"});
    expect(await prepareMonitorContactName(db,"11000007999")).toEqual({status:"not_found"});
    const [after]=await pool.execute("SELECT * FROM customers WHERE customerNumber=7901");
    const [monitorAfter]=await pool.execute("SELECT device_id,snapshot_json FROM h2_auto_group_monitor ORDER BY device_id");
    expect(after).toEqual(before);expect(monitorAfter).toEqual(monitorBefore);
    await pool.execute("INSERT INTO customers (phone,customerNumber,name) VALUES (?,?,?)",[phone,7902,"Outro Nome"]);
    expect(await prepareMonitorContactName(db,phone)).toEqual({status:"ambiguous_phone"});
    await pool.execute("DELETE FROM customers WHERE customerNumber=7902");
    await pool.execute("INSERT INTO customers (phone,customerNumber,name) VALUES (?,?,?)",["11000007903",7901,"Outro Cadastro"]);
    expect(await prepareMonitorContactName(db,phone)).toEqual({status:"duplicate_code"});
    await pool.execute("DELETE FROM customers WHERE phone='11000007903'");
    await pool.execute("UPDATE customers SET blocked=1 WHERE customerNumber=7901");
    expect(await prepareMonitorContactName(db,phone)).toEqual({status:"blocked"});
    await pool.execute("UPDATE customers SET blocked=0,name=? WHERE customerNumber=7901",["Fernando "+"Exemplo ".repeat(10)]);
    expect(await prepareMonitorContactName(db,phone)).toEqual({status:"invalid_name"});
    await pool.execute("UPDATE customers SET customerNumber=NULL WHERE customerNumber=7901");
    expect(await prepareMonitorContactName(db,phone)).toEqual({status:"missing_code"});
    await pool.execute("UPDATE customers SET deletedAt=NOW() WHERE phone='+55 (11) 00000-7901'");
    expect(await prepareMonitorContactName(db,phone)).toEqual({status:"not_found"});
  });

  it("clears only the selected reference and prevents cumulative uploads from restoring erased activity",async()=>{
    const n=device(),t=token(),g=opaque(),otherDevice=device(),otherToken=token();
    // Place the original observations in the past and calculate subsequent
    // events relative to the actual deletion time (also safe near midnight).
    const now=Date.now(),oldAt=now-10000;
    const old={id:opaque(),label:"Apelido antigo",observedSince:oldAt,days:[{day:monitorDay(oldAt),first:oldAt,last:oldAt,count:1}]};
    const other={id:opaque(),label:"Outro participante",observedSince:oldAt,days:[{day:monitorDay(oldAt),first:oldAt,last:oldAt,count:1}]};
    await pool.execute("INSERT INTO h2_auto_devices (id,token_hash) VALUES (?,?),(?,?)",[n,hash(t),otherDevice,hash(otherToken)]);
    const state={version:2,active:true,mode:"names_only",snapshotAt:now,group:{id:g,title:"Grupo teste",enabledAt:now-60000,noticeAt:now-50000},members:[old,other]};
    expect(await post(n,t,state)).toMatchObject({status:200});
    expect(await post(otherDevice,otherToken,state)).toMatchObject({status:200});
    const input={id:n,groupId:g,memberId:old.id,label:old.label,expectedLast:oldAt,confirmed:true};
    expect(await resetGroupMonitorMemberHistory({...input,confirmed:false})).toEqual({status:"stale"});
    expect(await resetGroupMonitorMemberHistory({...input,groupId:opaque()})).toEqual({status:"stale"});
    expect(await resetGroupMonitorMemberHistory({...input,expectedLast:oldAt+1})).toEqual({status:"stale"});
    expect(await resetGroupMonitorMemberHistory({...input,label:"Outro nome"})).toEqual({status:"stale"});
    const reset=await resetGroupMonitorMemberHistory(input);
    expect(reset.status).toBe("cleared");
    if(reset.status!=="cleared")throw Error("reset failed");
    const cutoff=reset.resetAt;
    expect(await getGroupMonitor(n,30)).toMatchObject({status:"active",summary:{activeMembers:1,observedMessages:1,participants:[{id:other.id}]}});
    expect(await getGroupMonitor(otherDevice,30)).toMatchObject({summary:{activeMembers:2,observedMessages:2}});
    const stored=async()=>{const [data]=await pool.execute<any[]>("SELECT snapshot_json FROM h2_auto_group_monitor WHERE device_id=?",[n]);return JSON.stringify(data[0].snapshot_json);};
    expect(await stored()).not.toContain(old.label);
    expect(await resetGroupMonitorMemberHistory(input)).toEqual({status:"stale"});
    expect(await post(n,t,{...state,snapshotAt:cutoff+1})).toMatchObject({status:200});
    expect(await stored()).not.toContain(old.label);
    const first=cutoff+100,last=cutoff+200;
    // Let the real clock reach the fixture events, including at midnight.
    await new Promise(resolve=>setTimeout(resolve,Math.max(0,last+5-Date.now())));
    const fresh=(at:number,count:number)=>{
      const sameDay=monitorDay(oldAt)===monitorDay(at);
      return {...old,label:"640 Nome corrigido",days:sameDay?[{day:monitorDay(oldAt),first:oldAt,last:at,count:1+count}]:
        [...old.days,{day:monitorDay(at),first,last:at,count}]};
    };
    expect(await post(n,t,{...state,snapshotAt:first+1,members:[fresh(first,1),other]})).toMatchObject({status:200});
    expect((await getGroupMonitor(n,30)).summary?.participants.find(p=>p.id===old.id)).toMatchObject({label:"640 Nome corrigido",count:1,first,last:first,customer:null});
    // Same aggregate replayed with a new upload timestamp does not inflate.
    expect(await post(n,t,{...state,snapshotAt:first+2,members:[fresh(first,1),other]})).toMatchObject({status:200});
    expect((await getGroupMonitor(n,30)).summary?.participants.find(p=>p.id===old.id)?.count).toBe(1);
    const nextDay=monitorDay(first)!==monitorDay(last);
    const newer=nextDay?{...fresh(first,1),days:[...fresh(first,1).days,{day:monitorDay(last),first:last,last,count:1}]}:fresh(last,2);
    expect(await post(n,t,{...state,snapshotAt:last+1,members:[newer,other]})).toMatchObject({status:200});
    expect((await getGroupMonitor(n,30)).summary?.participants.find(p=>p.id===old.id)?.count).toBe(2);
    // A second reset removes newly recorded activity as well. Future device
    // snapshots containing those previously counted events stay filtered.
    const second=await resetGroupMonitorMemberHistory({...input,label:newer.label,expectedLast:last});
    expect(second.status).toBe("cleared");
    if(second.status!=="cleared")throw Error("second reset failed");
    expect(await post(n,t,{...state,snapshotAt:second.resetAt+1,members:[newer,other]})).toMatchObject({status:200});
    expect((await getGroupMonitor(n,30)).summary).toMatchObject({activeMembers:1,observedMessages:1});
    expect(await stored()).not.toContain(newer.label);
    expect((await getGroupMonitor(otherDevice,30)).summary?.observedMessages).toBe(2);
  },30000);

  it("removes only the selected display authorization and preserves the other customer, links and registry",async()=>{
    const n=device(),t=token(),g=opaque(),now=Date.now(),at=now-1000;
    await pool.execute("INSERT INTO h2_auto_devices (id,token_hash) VALUES (?,?)",[n,hash(t)]);
    await pool.execute("INSERT INTO customers (phone,customerNumber,name) VALUES (?,?,?),(?,?,?)",
      ["11000008911",8911,"Cliente Um Ficticio","11000008912",8912,"Cliente Dois Ficticio"]);
    const make=(label:string)=>({id:opaque(),label,observedSince:at,days:[{day:monitorDay(at),first:at,last:at,count:1}]});
    const one=make("8911 Cliente Um"),two=make("8912 Cliente Dois");
    const state={version:2,active:true,mode:"names_only",snapshotAt:now,group:{id:g,title:"Grupo autorizado",enabledAt:now-60000,noticeAt:now-50000},members:[one,two]};
    expect(await post(n,t,state)).toMatchObject({status:200});
    for(const row of [one,two])expect(await changeGroupMonitorCodeLink({id:n,groupId:g,memberId:row.id,label:row.label,action:"confirm",attested:true})).toEqual({status:"matched"});
    const [before]=await pool.execute("SELECT * FROM customers WHERE customerNumber IN (8911,8912) ORDER BY id");
    const result=await resetGroupMonitorMemberHistory({id:n,groupId:g,memberId:one.id,label:one.label,expectedLast:at,confirmed:true});
    expect(result.status).toBe("cleared");
    expect((await getGroupMonitor(n,30)).summary?.participants).toMatchObject([{id:two.id,customer:{customerNumber:8912},count:1}]);
    const [links]=await pool.execute<any[]>("SELECT member_id FROM h2_auto_group_monitor_code_links WHERE device_id=?",[n]);
    expect(links).toEqual([{member_id:two.id}]);
    const [after]=await pool.execute("SELECT * FROM customers WHERE customerNumber IN (8911,8912) ORDER BY id");
    expect(after).toEqual(before);
    // Reset cannot transfer old consent to future activity on the same id.
    if(result.status!=="cleared")throw Error("reset failed");
    const freshAt=result.resetAt+5;
    await new Promise(resolve=>setTimeout(resolve,Math.max(0,freshAt+5-Date.now())));
    const fresh={...one,days:[...one.days.filter(d=>d.day!==monitorDay(freshAt)),{day:monitorDay(freshAt),first:freshAt,last:freshAt,count:1}]};
    expect(await post(n,t,{...state,snapshotAt:freshAt+1,members:[fresh,two]})).toMatchObject({status:200});
    expect((await getGroupMonitor(n,30)).summary?.participants.find(p=>p.id===one.id)).toMatchObject({customer:null,count:1});
  },30000);

});
