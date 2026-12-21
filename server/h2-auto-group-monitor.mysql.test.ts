import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createHash, randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express from "express";
import { createPool, type Pool } from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
vi.mock("./db", () => ({ getDb: vi.fn() }));
import { getDb } from "./db";
import { getGroupMonitor, putGroupMonitor } from "./h2-auto-group-monitor";
import { monitorDay, LEASE_MS } from "./h2-auto-group-monitor-policy";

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
});
