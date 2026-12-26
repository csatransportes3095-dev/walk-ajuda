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
import { decodeResetProgress, filterResetMember, HISTORY_RESET_TTL_MS } from "./h2-auto-group-monitor-history-policy";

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
    // Opaque reset markers must survive subsequent cumulative APK uploads.
    await db.execute(sql`CREATE TABLE IF NOT EXISTS h2_auto_group_monitor_history_resets (
      device_id VARCHAR(32) NOT NULL, binding_hash CHAR(64) NOT NULL, group_id CHAR(32) NOT NULL,
      member_id CHAR(32) NOT NULL, reset_at BIGINT NOT NULL, expires_at BIGINT NOT NULL,
      progress_json JSON NULL,
      PRIMARY KEY(device_id,binding_hash,group_id,member_id), INDEX history_reset_expiry(expires_at)
    ) ENGINE=InnoDB`);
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
  await db.execute(sql`DELETE FROM h2_auto_group_monitor_history_resets WHERE expires_at<=${Date.now()}`).catch(()=>{});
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
      const filtered=await applyIndividualHistoryResets(tx,id,binding,snapshot,now);
      await tx.execute(sql`INSERT INTO h2_auto_group_monitor (device_id,binding_hash,snapshot_at,received_at,snapshot_json)
        VALUES (${id},${binding},${snapshot.snapshotAt},${now},${JSON.stringify(filtered)})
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

/** Run under the device lock, before persisting any cumulative upload. */
async function applyIndividualHistoryResets(tx:any,id:string,binding:string,snapshot:GroupMonitorSnapshot,now:number):Promise<GroupMonitorSnapshot>{
  if(!snapshot.active)return snapshot;
  const result:any=await tx.execute(sql`SELECT member_id,reset_at,progress_json FROM h2_auto_group_monitor_history_resets
    WHERE device_id=${id} AND binding_hash=${binding} AND group_id=${snapshot.group.id}
      AND expires_at>${now} FOR UPDATE`);
  const markers=new Map<string,{member_id:string;reset_at:number|string;progress_json:unknown}>(
    (result[0] as Array<{member_id:string;reset_at:number|string;progress_json:unknown}>).map(row=>[row.member_id,row]));
  if(!markers.size)return snapshot;
  // A legacy snapshot for the same group must not reintroduce deleted data.
  // Do not manufacture consent timestamps or customer permissions.
  if(snapshot.version!==2)return {...snapshot,members:snapshot.members.filter(m=>!markers.has(m.id))};
  const members:typeof snapshot.members=[];
  for(const member of snapshot.members){
    const marker=markers.get(member.id);
    if(!marker){members.push(member);continue;}
    const cutoff=Number(marker.reset_at);
    if(!Number.isSafeInteger(cutoff)||cutoff<=0)throw new Error("monitor_reset_cutoff_invalid");
    const previous=decodeResetProgress(marker.progress_json);
    const filtered=filterResetMember(member,cutoff,previous);
    if(filtered.member)members.push(filtered.member);
    if(JSON.stringify(filtered.progress)!==JSON.stringify(previous)){
      await tx.execute(sql`UPDATE h2_auto_group_monitor_history_resets SET progress_json=${JSON.stringify(filtered.progress)}
        WHERE device_id=${id} AND binding_hash=${binding} AND group_id=${snapshot.group.id} AND member_id=${member.id}`);
    }
  }
  return {...snapshot,members};
}

export async function resetGroupMonitorMemberHistory(input:{
  id:string;groupId:string;memberId:string;label:string;expectedLast:number;confirmed:boolean;
}){
  if(input.confirmed!==true)return {status:"stale" as const};
  const db=await database();
  await ensureGroupMonitorCodeLinks(db);
  await ensureGroupMonitorCorrections(db);
  await ensureReferenceReviews(db);
  return db.transaction(async tx=>{
    const now=Date.now();
    const devices:any=await tx.execute(sql`SELECT token_hash FROM h2_auto_devices WHERE id=${input.id} FOR UPDATE`);
    const binding=devices[0]?.[0]?.token_hash;
    if(typeof binding!=="string"||!/^[a-f0-9]{64}$/.test(binding))return {status:"stale" as const};
    const result:any=await tx.execute(sql`SELECT snapshot_json FROM h2_auto_group_monitor
      WHERE device_id=${input.id} AND binding_hash=${binding} AND received_at>=${now-LEASE_MS} FOR UPDATE`);
    const row=result[0]?.[0];
    if(!row)return {status:"stale" as const};
    const parsed=groupMonitorSnapshot.safeParse(typeof row.snapshot_json==="string"?JSON.parse(row.snapshot_json):row.snapshot_json);
    if(!parsed.success||parsed.data.version!==2||parsed.data.group.id!==input.groupId)return {status:"stale" as const};
    const member=parsed.data.members.find(m=>m.id===input.memberId);
    if(!member||member.label!==input.label||!member.days.length||
      Math.max(...member.days.map(d=>d.last))!==input.expectedLast)return {status:"stale" as const};
    // Account for bounded device clock skew; never recover an observation that
    // was already in the authenticated snapshot at deletion.
    const resetAt=Math.max(now,parsed.data.snapshotAt);
    await tx.execute(sql`INSERT INTO h2_auto_group_monitor_history_resets
      (device_id,binding_hash,group_id,member_id,reset_at,expires_at,progress_json)
      VALUES (${input.id},${binding},${input.groupId},${input.memberId},${resetAt},${resetAt+HISTORY_RESET_TTL_MS},NULL)
      ON DUPLICATE KEY UPDATE reset_at=VALUES(reset_at),expires_at=VALUES(expires_at),progress_json=NULL`);
    const next={...parsed.data,members:parsed.data.members.filter(m=>m.id!==input.memberId)};
    await tx.execute(sql`UPDATE h2_auto_group_monitor SET snapshot_json=${JSON.stringify(next)}
      WHERE device_id=${input.id} AND binding_hash=${binding}`);
    // Delete only display/link metadata of the exact reference. A future
    // observation does not inherit its old authorization. No customer writes.
    await tx.execute(sql`DELETE FROM h2_auto_group_monitor_code_links WHERE device_id=${input.id}
      AND binding_hash=${binding} AND group_id=${input.groupId} AND member_id=${input.memberId}`);
    await tx.execute(sql`DELETE FROM h2_auto_group_monitor_code_corrections WHERE device_id=${input.id}
      AND binding_hash=${binding} AND group_id=${input.groupId} AND member_id=${input.memberId}`);
    await tx.execute(sql`DELETE FROM h2_auto_group_monitor_reference_reviews WHERE device_id=${input.id}
      AND binding_hash=${binding} AND group_id=${input.groupId} AND member_id=${input.memberId}`);
    return {status:"cleared" as const,resetAt};
  });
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
  action:"inspect"|"request"|ReferenceReviewAction;correctedFirstName?:string;attested?:boolean;referenceKey?:string}):Promise<ReviewResult>{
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
