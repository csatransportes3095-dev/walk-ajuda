import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { LEASE_MS, type GroupMonitorSnapshot } from "./h2-auto-group-monitor-policy";
import { rows } from "./h2-auto-group-monitor-customer";

type Snapshot = Extract<GroupMonitorSnapshot,{version:2}>;
type Scope = {deviceId:string;binding:string};
type VisibleRow = {id:string;label:string;count:number;first:number;last:number};
export type ReferenceReviewAction = "mark_previous"|"undo_previous";
export type ReferenceReviewInput = {action:ReferenceReviewAction;referenceKey:string};
export type ReferenceReviewState = {
  referenceKey:string;
  canMark:boolean;
  reviewedAt:number|null;
};
const TTL_MS=30*24*60*60*1000;
let ready:Promise<void>|undefined;

export async function ensureReferenceReviews(db:any){
  if(!ready)ready=Promise.resolve(db.execute(sql`CREATE TABLE IF NOT EXISTS h2_auto_group_monitor_reference_reviews (
    device_id VARCHAR(32) NOT NULL, binding_hash CHAR(64) NOT NULL, group_id CHAR(32) NOT NULL,
    member_id CHAR(32) NOT NULL, reference_key CHAR(64) NOT NULL, reviewed_at BIGINT NOT NULL, expires_at BIGINT NOT NULL,
    PRIMARY KEY(device_id,binding_hash,group_id,member_id), INDEX review_expiry(expires_at)
  )`)).then(()=>{}).catch(error=>{ready=undefined;throw error;});
  return ready;
}

export async function cleanupReferenceReviews(db:any,now:number){
  await ensureReferenceReviews(db);
  await db.execute(sql`DELETE r FROM h2_auto_group_monitor_reference_reviews r
    LEFT JOIN h2_auto_group_monitor m ON m.device_id=r.device_id AND m.binding_hash=r.binding_hash
    LEFT JOIN h2_auto_devices d ON d.id=r.device_id AND d.token_hash=r.binding_hash
    WHERE r.expires_at<=${now} OR m.device_id IS NULL OR d.id IS NULL OR m.received_at<${now-LEASE_MS}
      OR COALESCE(JSON_UNQUOTE(JSON_EXTRACT(m.snapshot_json,'$.version')),'')<>'2'
      OR COALESCE(JSON_UNQUOTE(JSON_EXTRACT(m.snapshot_json,'$.group.id')),'')<>r.group_id
      OR COALESCE(JSON_CONTAINS(m.snapshot_json,JSON_OBJECT('id',r.member_id),'$.members'),0)=0`);
}

/** An annotation is bound to one unchanged observation, not a customer or alias.
 * A new event, new label, or changed pairing invalidates the annotation.
 * The key is an opaque locator within a currently authenticated ADM transaction.
 */
function referenceKey(snapshot:Snapshot,scope:Scope,row:VisibleRow):string{
  const member=snapshot.members.find(m=>m.id===row.id)!;
  const activity=[...member.days].sort((a,b)=>a.day.localeCompare(b.day))
    .map(d=>[d.day,d.count,d.first,d.last]);
  return createHash("sha256").update(JSON.stringify([
    "h2-reference-review-v1",scope.deviceId,scope.binding,snapshot.group.id,
    row.id,member.label,member.observedSince,activity,
  ])).digest("hex");
}

/** Read only the existing scoped, unexpired ADM annotations. They are not consent. */
export async function readReferenceReviewMarks(db:any,snapshot:Snapshot,scope:Scope,now:number){
  const marks=rows<{reference_key:string;reviewed_at:number}>(await db.execute(sql`SELECT reference_key,reviewed_at
    FROM h2_auto_group_monitor_reference_reviews
    WHERE device_id=${scope.deviceId} AND binding_hash=${scope.binding} AND group_id=${snapshot.group.id}
      AND expires_at>${now} AND reviewed_at<=${now}`));
  return new Map(marks.map(m=>[m.reference_key,Number(m.reviewed_at)]));
}

/** Derive current presentation marks from exact observations, not just the label or code. */
export function referenceReviewStates(snapshot:Snapshot,scope:Scope,visible:VisibleRow[],marked:ReadonlyMap<string,number>):ReferenceReviewState[]{
  const newest=Math.max(0,...visible.map(row=>row.last));
  return visible.map(row=>{
    const key=referenceKey(snapshot,scope,row);
    const canMark=row.last<newest;
    return {referenceKey:key,canMark,reviewedAt:canMark?marked.get(key)??null:null};
  });
}

/** Presentation metadata only. No customer or authorization is read or written.
 * Marking alone never establishes identity or permits a card.
 */
export async function annotateConflictReferences(
  tx:any,snapshot:Snapshot,scope:Scope,visible:VisibleRow[],now:number,
  change?:ReferenceReviewInput,
):Promise<{states:ReferenceReviewState[];outcome:"none"|"marked"|"undone"|"stale"}>{
  const newest=Math.max(0,...visible.map(row=>row.last));
  const references=visible.map(row=>({
    row,key:referenceKey(snapshot,scope,row),canMark:row.last<newest,
  }));
  let outcome:"none"|"marked"|"undone"|"stale"="none";
  if(change){
    const ref=references.find(r=>r.key===change.referenceKey);
    if(!ref || (change.action==="mark_previous"&&!ref.canMark)){
      outcome="stale";
    }else if(change.action==="mark_previous"){
      await tx.execute(sql`INSERT INTO h2_auto_group_monitor_reference_reviews
        (device_id,binding_hash,group_id,member_id,reference_key,reviewed_at,expires_at)
        VALUES (${scope.deviceId},${scope.binding},${snapshot.group.id},${ref.row.id},${ref.key},${now},${now+TTL_MS})
        ON DUPLICATE KEY UPDATE reference_key=VALUES(reference_key),reviewed_at=VALUES(reviewed_at),expires_at=VALUES(expires_at)`);
      outcome="marked";
    }else{
      await tx.execute(sql`DELETE FROM h2_auto_group_monitor_reference_reviews
        WHERE device_id=${scope.deviceId} AND binding_hash=${scope.binding}
          AND group_id=${snapshot.group.id} AND member_id=${ref.row.id} AND reference_key=${ref.key}`);
      outcome="undone";
    }
  }
  const marked=await readReferenceReviewMarks(tx,snapshot,scope,now);
  return {states:referenceReviewStates(snapshot,scope,visible,marked),outcome};
}
