import type { Request, Response } from "express";
import { createHash, timingSafeEqual } from "node:crypto";
import { sql } from "drizzle-orm";
import { getDb } from "./db";
import { groupMonitorSnapshot, validateGroupMonitorSnapshot, summarizeGroupMonitor, LEASE_MS, type GroupMonitorPeriod, type GroupMonitorSnapshot } from "./h2-auto-group-monitor-policy";
export { groupMonitorPeriod } from "./h2-auto-group-monitor-policy";
import { attachGroupMonitorCustomerCards } from "./h2-auto-group-monitor-customer";
import { attachGroupMonitorCodeCards, cleanupGroupMonitorCodeLinks, ensureGroupMonitorCodeLinks, setGroupMonitorCodeLink, ensureGroupMonitorCorrections, cleanupGroupMonitorCorrections, reviewGroupMonitorCodeLink, findCodeCorrection, decideCodeCorrection, type ReviewResult } from "./h2-auto-group-monitor-code";
import { requireCustomerSession } from "./customerSession";
import { ensureReferenceReviews, cleanupReferenceReviews, type ReferenceReviewAction } from "./h2-auto-group-monitor-reference-review";

let ready: Promise<void> | undefined;
async function database() {
  const db = await getDb();
  if (!db) throw new Error("monitor_database_unavailable");
  if (!ready) ready = (async () => {
    await db.execute(sql`CREATE TABLE IF NOT EXISTS h2_auto_group_monitor (
      device_id VARCHAR(32) PRIMARY KEY, binding_hash CHAR(64) NOT NULL,
      snapshot_at BIGINT NOT NULL, received_at BIGINT NOT NULL,
      snapshot_json JSON NOT NULL, INDEX monitor_received (received_at)
    )`);
  })().catch(error => { ready = undefined; throw error; });
  await ready;
  return db;
}
async function cleanup() {
  const db = await database();
  const cutoff = Date.now() - LEASE_MS;
  await db.execute(sql`DELETE m FROM h2_auto_group_monitor m
    LEFT JOIN h2_auto_devices d ON d.id=m.device_id
    WHERE m.received_at < ${cutoff} OR d.id IS NULL OR d.token_hash IS NULL OR d.token_hash<>m.binding_hash`);
  // Optional metadata has its own cleanup; failures cannot interrupt activity ingestion.
  await cleanupGroupMonitorCodeLinks(db, Date.now()).catch(()=>{});
  await cleanupGroupMonitorCorrections(db, Date.now()).catch(()=>{});
  await cleanupReferenceReviews(db, Date.now()).catch(()=>{});
}
let cleanupStarted = false;
export function startGroupMonitorCleanup() {
  if (cleanupStarted) return;
  cleanupStarted = true;
  // Independently scheduled; never block normal device routes or startup.
  const run = () => { void cleanup().catch(() => {}); };
  setTimeout(run, 60_000).unref();
  setInterval(run, 15 * 60_000).unref();
}
const reply = (res: Response, status: number, body: unknown) =>
  res.status(status).set("Cache-Control", "no-store").json(body);
const hash = (token: string) => createHash("sha256").update(token).digest("hex");
const equal = (a: unknown, b: string) => typeof a === "string" && /^[a-f0-9]{64}$/.test(a) &&
  timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));

export async function putGroupMonitor(req: Request, res: Response) {
  try {
    const id = req.header("x-h2-device-id") ?? "";
    const token = req.header("x-h2-device-token") ?? "";
    if (!/^[a-f0-9]{24}$/.test(id) || !/^[a-f0-9]{64}$/.test(token))
      return reply(res, 401, { error: "unauthorized" });
    const now = Date.now();
    const snapshot = validateGroupMonitorSnapshot(req.body, now);
    if (!snapshot) return reply(res, 400, { error: "invalid_snapshot" });
    const db = await database();
    const binding = hash(token);
    const accepted = await db.transaction(async tx => {
      const result: any = await tx.execute(sql`SELECT token_hash FROM h2_auto_devices WHERE id=${id} FOR UPDATE`);
      if (!equal(result[0]?.[0]?.token_hash, binding)) return "unauthorized";
      const stored: any = await tx.execute(sql`SELECT binding_hash,snapshot_at FROM h2_auto_group_monitor WHERE device_id=${id} FOR UPDATE`);
      const previous = stored[0]?.[0];
      if (previous?.binding_hash === binding && Number(previous.snapshot_at) >= snapshot.snapshotAt)
        return "stale";
      await tx.execute(sql`INSERT INTO h2_auto_group_monitor (device_id,binding_hash,snapshot_at,received_at,snapshot_json)
        VALUES (${id},${binding},${snapshot.snapshotAt},${now},${JSON.stringify(snapshot)})
        ON DUPLICATE KEY UPDATE binding_hash=VALUES(binding_hash),snapshot_at=VALUES(snapshot_at),
          received_at=VALUES(received_at),snapshot_json=VALUES(snapshot_json)`);
      return "saved";
    });
    if (accepted === "unauthorized") return reply(res, 401, { error: "unauthorized" });
    if (accepted === "stale") return reply(res, 409, { error: "stale_snapshot" });
    return reply(res, 200, { success: true });
  } catch {
    return reply(res, 503, { error: "monitor_unavailable" });
  }
}

export async function getGroupMonitor(id: string, period: GroupMonitorPeriod) {
  const db = await database();
  const now = Date.now();
  const result: any = await db.execute(sql`SELECT m.snapshot_json,m.received_at,m.binding_hash
    FROM h2_auto_group_monitor m INNER JOIN h2_auto_devices d ON d.id=m.device_id AND d.token_hash=m.binding_hash
    WHERE m.device_id=${id} AND m.received_at>=${now - LEASE_MS} LIMIT 1`);
  const row = result[0]?.[0];
  if (!row) return { status: "unavailable" as const, receivedAt: null, summary: null };
  const parsed = groupMonitorSnapshot.safeParse(typeof row.snapshot_json === "string" ? JSON.parse(row.snapshot_json) : row.snapshot_json);
  if (!parsed.success) return { status: "unavailable" as const, receivedAt: null, summary: null };
  const summary = summarizeGroupMonitor(parsed.data, period, now);
  return { status: parsed.data.active ? "active" as const : "disabled" as const,
    receivedAt: Number(row.received_at), summary: parsed.data.version===2 && summary
      ? await attachGroupMonitorCodeCards(db,summary,parsed.data,{deviceId:id,binding:row.binding_hash},now)
      : await attachGroupMonitorCustomerCards(db,summary) };
}

/** Admin-only call site, with current pairing, group and label checked transactionally. */
export async function changeGroupMonitorCodeLink(input:{id:string;groupId:string;memberId:string;label:string;action:"confirm"|"revoke";attested?:boolean}) {
  const db=await database();
  await ensureGroupMonitorCodeLinks(db);
  await ensureGroupMonitorCorrections(db);
  return db.transaction(async tx=>{
    const now=Date.now();
    // Lock in the same order as the APK write path.
    const devices:any=await tx.execute(sql`SELECT token_hash FROM h2_auto_devices WHERE id=${input.id} FOR UPDATE`);
    const binding=devices[0]?.[0]?.token_hash;
    if(typeof binding!=="string"||! /^[a-f0-9]{64}$/.test(binding))return {status:"stale" as const};
    const result:any=await tx.execute(sql`SELECT snapshot_json FROM h2_auto_group_monitor
      WHERE device_id=${input.id} AND binding_hash=${binding} AND received_at>=${now-LEASE_MS} FOR UPDATE`);
    const row=result[0]?.[0];
    if(!row)return {status:"stale" as const};
    const parsed=groupMonitorSnapshot.safeParse(typeof row.snapshot_json==="string"?JSON.parse(row.snapshot_json):row.snapshot_json);
    if(!parsed.success||parsed.data.version!==2||parsed.data.group.id!==input.groupId)return {status:"stale" as const};
    return {status:await setGroupMonitorCodeLink(tx,parsed.data,{deviceId:input.id,binding},input.memberId,input.label,input.action,now,input.attested===true)};
  });
}

/** Review is bound to the same live participant and lock order as existing confirmations. */
export async function reviewGroupMonitorLink(input:{id:string;groupId:string;memberId:string;label:string;
  action:"inspect"|"request"|"request_contact"|ReferenceReviewAction;correctedFirstName?:string;attested?:boolean;referenceKey?:string;confirmedPhone?:string;expectedCustomerNumber?:number}):Promise<ReviewResult>{
  const db=await database();
  await ensureGroupMonitorCodeLinks(db);
  await ensureGroupMonitorCorrections(db);
  const referenceReviewsReady=await ensureReferenceReviews(db).then(()=>true,()=>false);
  return db.transaction(async tx=>{
    const now=Date.now();
    const devices:any=await tx.execute(sql`SELECT token_hash FROM h2_auto_devices WHERE id=${input.id} FOR UPDATE`);
    const binding=devices[0]?.[0]?.token_hash;
    if(typeof binding!=="string"||! /^[a-f0-9]{64}$/.test(binding))return {status:"stale"};
    const result:any=await tx.execute(sql`SELECT snapshot_json FROM h2_auto_group_monitor
      WHERE device_id=${input.id} AND binding_hash=${binding} AND received_at>=${now-LEASE_MS} FOR UPDATE`);
    const row=result[0]?.[0];
    if(!row)return {status:"stale"};
    const parsed=groupMonitorSnapshot.safeParse(typeof row.snapshot_json==="string"?JSON.parse(row.snapshot_json):row.snapshot_json);
    if(!parsed.success||parsed.data.version!==2||parsed.data.group.id!==input.groupId)return {status:"stale"};
    return reviewGroupMonitorCodeLink(tx,parsed.data,{deviceId:input.id,binding},input,now,referenceReviewsReady);
  });
}

/** Customer explicitly authorizes this one scoped correction from an authenticated H2 account.
 * The invitation itself is never an authentication credential.
 */
export async function confirmGroupMonitorCorrection(input:{token:string;cpToken:string;action:"inspect"|"approve"|"revoke";accepted?:boolean}){
  if(input.action==="approve" && input.accepted!==true)return {status:"unavailable" as const};
  const identity=await requireCustomerSession(input.cpToken);
  const db=await database();
  await ensureGroupMonitorCodeLinks(db);
  await ensureGroupMonitorCorrections(db);
  const initial=await findCodeCorrection(db,input.token);
  if(!initial)return {status:"unavailable" as const};
  return db.transaction(async tx=>{
    const now=Date.now();
    // Same lock order as APK ingestion and ADM revocation.
    const devices:any=await tx.execute(sql`SELECT token_hash FROM h2_auto_devices WHERE id=${initial.device_id} FOR UPDATE`);
    const binding=devices[0]?.[0]?.token_hash;
    const result:any=await tx.execute(sql`SELECT snapshot_json FROM h2_auto_group_monitor
      WHERE device_id=${initial.device_id} AND binding_hash=${initial.binding_hash} AND received_at>=${now-LEASE_MS} FOR UPDATE`);
    const c=await findCodeCorrection(tx,input.token,true);
    if(!c || c.device_id!==initial.device_id || c.binding_hash!==initial.binding_hash)return {status:"unavailable" as const};
    let snapshot:Extract<GroupMonitorSnapshot,{version:2}>|null=null;
    const row=result[0]?.[0];
    if(row && binding===c.binding_hash){
      const parsed=groupMonitorSnapshot.safeParse(typeof row.snapshot_json==="string"?JSON.parse(row.snapshot_json):row.snapshot_json);
      if(parsed.success && parsed.data.version===2 && parsed.data.group.id===c.group_id)snapshot=parsed.data;
    }
    const status=await decideCodeCorrection(tx,c,snapshot,identity.phone,input.action,now);
    if((status==="ready"||status==="approved") && snapshot){
      return {status,group:snapshot.group.title,label:snapshot.members.find(m=>m.id===c.member_id)?.label??""};
    }
    return {status};
  });
}
