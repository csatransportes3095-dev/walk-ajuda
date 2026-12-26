import { createHash, randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import type { GroupMonitorSnapshot } from "./h2-auto-group-monitor-policy";
import { LEASE_MS, summarizeGroupMonitor } from "./h2-auto-group-monitor-policy";
import { annotateConflictReferences, readReferenceReviewMarks, referenceReviewStates, type ReferenceReviewAction } from "./h2-auto-group-monitor-reference-review";
import { aliases, boundList, groupMonitorOrderPresence, photoUrl, rows, storedBrazilPhone,
  type EnrichedParticipant, type LookupStatus, type RegistryCheck } from "./h2-auto-group-monitor-customer";

type Summary = NonNullable<ReturnType<typeof summarizeGroupMonitor>>;
type NamesSnapshot = Extract<GroupMonitorSnapshot, {version:2}>;
type Scope = { deviceId: string; binding: string };
type Candidate = { id: number; customerNumber: number; name: string };
type CardRow = Candidate & { phone: string; profilePhotoUrl: string | null; blocked: number };
type Verified = { member_id: string; customer_id: number; label_hash: string };
export const CODE_LINK_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const correctionTokenHash = (token: string) => createHash("sha256").update("h2-monitor-consent:"+token,"utf8").digest("hex");
const digest = (label: string) => createHash("sha256").update(label,"utf8").digest("hex");
const ownerDigest = (phone:string) => digest("h2-monitor-owner:"+phone);
const firstName = (name: string) => name.trim().split(/\s+/u)[0]?.normalize("NFD")
  .replace(/\p{M}/gu, "").toLocaleLowerCase("pt-BR") ?? "";

/** Strict prefix; a display label is a candidate, never proof of identity. */
export function parseCustomerCodeLabel(label: string): {code:number; first:string} | null {
  const m = /^\s*\*?\s*([0-9]{1,10})\s+(\p{L}[\p{L}\p{M}'’\-]*)(?=\s|$)/u.exec(label);
  if (!m) return null;
  const code = Number(m[1]);
  if (!Number.isSafeInteger(code) || code <= 0 || code > 2147483647) return null;
  return {code,first:firstName(m[2])};
}
export function exactCodeMatch(label: string, candidates: readonly Candidate[]): {status:LookupStatus; customer:Candidate | null} {
  const parsed = parseCustomerCodeLabel(label);
  if (!parsed) return {status:"code_missing",customer:null};
  const matches = candidates.filter(c => Number(c.customerNumber) === parsed.code);
  if (matches.length !== 1) return {status:matches.length ? "ambiguous" : "not_found",customer:null};
  const c = matches[0];
  if (firstName(c.name) !== parsed.first) return {status:"name_mismatch",customer:null};
  return {status:"matched",customer:c};
}
function codeCounts(snapshot: NamesSnapshot) {
  const counts = new Map<number,number>();
  for (const m of snapshot.members) {
    const parsed = parseCustomerCodeLabel(m.label);
    if (parsed) counts.set(parsed.code,(counts.get(parsed.code) ?? 0)+1);
  }
  return counts;
}

/** Explain the exact ambiguity check without querying customers or expanding
 * the report's existing 30-day visibility. Entries outside that report are
 * counted, never identified. Identical labels remain separate observations.
 */
function conflictRows(snapshot:NamesSnapshot,code:number,now:number){
  const matching=snapshot.members.filter(m=>parseCustomerCodeLabel(m.label)?.code===code);
  const matchingIds=new Set(matching.map(m=>m.id));
  return {total:matching.length,visible:(summarizeGroupMonitor(snapshot,30,now)?.participants??[])
    .filter(row=>matchingIds.has(row.id))};
}
export function describeCodeConflict(snapshot: NamesSnapshot, memberId:string, code:number, now:number) {
  const {total,visible}=conflictRows(snapshot,code,now);
  return {code,total,outsideReport:total-visible.length,observations:visible
    .map(row=>({label:row.label,selected:row.id===memberId,count:row.count,first:row.first,last:row.last}))};
}

/** Exactly one unarchived reference, and no unseen conflicting observations. */
function reviewedTarget(total:number,visible:readonly {id:string}[],states:readonly {reviewedAt:number|null}[]){
  if(total<2||visible.length!==total||states.length!==visible.length)return null;
  const remaining=visible.filter((_,i)=>states[i].reviewedAt===null);
  return remaining.length===1?remaining[0].id:null;
}

/** Keep the full duplicate count. A scoped review can permit a fresh ADM
 * confirmation only for a unique current reference with a different first name
 * from every archived observation. Review marks are never authorization.
 * The link hash binds that separate confirmation to the exact review version.
 * Missing rows, changed observations, ties and failed reads fail closed.
 */
async function reviewedConflictState(db:any,snapshot:NamesSnapshot,scope:Scope,now:number){
  const archived=new Set<string>(),targets=new Set<string>(),linkHashes=new Map<string,string>();
  const counts=codeCounts(snapshot);
  if(![...counts.values()].some(n=>n>1))return {archived,targets,linkHashes};
  try{
    const marks=await readReferenceReviewMarks(db,snapshot,scope,now);
    if(!marks.size)return {archived,targets,linkHashes};
    for(const [code,total] of counts){
      if(total<2)continue;
      const {visible}=conflictRows(snapshot,code,now);
      const states=referenceReviewStates(snapshot,scope,visible,marks);
      visible.forEach((row,i)=>{if(states[i].reviewedAt!==null)archived.add(row.id);});
      const target=reviewedTarget(total,visible,states);
      if(target){
        targets.add(target);
        const current=snapshot.members.find(m=>m.id===target);
        const parsed=current&&parseCustomerCodeLabel(current.label);
        const others=visible.filter(r=>r.id!==target);
        // If a second reference has the same first name, the original
        // name/code check cannot distinguish them. Keep the independent path.
        if(current&&parsed&&others.every(r=>{
          const prior=parseCustomerCodeLabel(r.label);
          return !!prior&&prior.first!==parsed.first;
        })){
          const version=states.filter(v=>v.reviewedAt!==null)
            .map(v=>[v.referenceKey,v.reviewedAt] as const).sort((a,b)=>a[0].localeCompare(b[0]));
          linkHashes.set(target,digest(JSON.stringify(["h2-reviewed-adm-link-v1",scope.deviceId,scope.binding,
            snapshot.group.id,current.id,current.label,current.observedSince,version])));
        }
      }
    }
  }catch{return {archived:new Set<string>(),targets:new Set<string>(),linkHashes:new Map<string,string>()};}
  return {archived,targets,linkHashes};
}

let ready: Promise<void> | undefined;
export async function ensureGroupMonitorCodeLinks(db: any) {
  if (!ready) ready = Promise.resolve(db.execute(sql`CREATE TABLE IF NOT EXISTS h2_auto_group_monitor_code_links (
    device_id VARCHAR(32) NOT NULL, binding_hash CHAR(64) NOT NULL, group_id CHAR(32) NOT NULL,
    member_id CHAR(32) NOT NULL, customer_id INT NOT NULL, label_hash CHAR(64) NOT NULL,
    verified_at BIGINT NOT NULL, expires_at BIGINT NOT NULL,
    PRIMARY KEY (device_id,binding_hash,group_id,member_id), INDEX code_link_expiry (expires_at)
  )`)).then(()=>{}).catch(error=>{ready=undefined;throw error;});
  return ready;
}

export const CORRECTION_REQUEST_TTL_MS = 15 * 60 * 1000;
type CorrectionCandidate = Candidate & { blocked: number };
export type CodeCorrection = Verified & {
  device_id: string; binding_hash: string; group_id: string; customer_code: number;
  observed_since: number; first_hash: string; token_hash: string; owner_hash: string | null; approved_at: number | null; expires_at: number;
};
export type ReviewResult = {status: "stale"|"code_missing"|"duplicate_registry"|"not_found"|"blocked"|"name_mismatch"|"matched"|"name_invalid"|"already_linked"|"pending"} |
  {status:"duplicate_group";conflict:ReturnType<typeof describeCodeConflict> & {review?:Awaited<ReturnType<typeof annotateConflictReferences>>;canResolve?:boolean;registryCheck?:RegistryCheck}} |
  {status:"requested";token:string;expiresAt:number};
let correctionReady: Promise<void> | undefined;
export async function ensureGroupMonitorCorrections(db: any) {
  if (!correctionReady) correctionReady = Promise.resolve(db.execute(sql`CREATE TABLE IF NOT EXISTS h2_auto_group_monitor_code_corrections (
    device_id VARCHAR(32) NOT NULL, binding_hash CHAR(64) NOT NULL, group_id CHAR(32) NOT NULL,
    member_id CHAR(32) NOT NULL, customer_id INT NOT NULL, customer_code INT NOT NULL,
    label_hash CHAR(64) NOT NULL, observed_since BIGINT NOT NULL, first_hash CHAR(64) NOT NULL,
    token_hash CHAR(64) NOT NULL, owner_hash CHAR(64) NULL, approved_at BIGINT NULL, expires_at BIGINT NOT NULL,
    PRIMARY KEY(device_id,binding_hash,group_id,member_id), UNIQUE KEY correction_token(token_hash),
    INDEX correction_expiry(expires_at)
  )`)).then(()=>{}).catch(error=>{correctionReady=undefined;throw error;});
  return correctionReady;
}
export async function cleanupGroupMonitorCorrections(db: any, now: number) {
  await ensureGroupMonitorCorrections(db);
  await db.execute(sql`DELETE c FROM h2_auto_group_monitor_code_corrections c
    LEFT JOIN h2_auto_group_monitor m ON m.device_id=c.device_id AND m.binding_hash=c.binding_hash
    LEFT JOIN h2_auto_devices d ON d.id=c.device_id AND d.token_hash=c.binding_hash
    WHERE c.expires_at<=${now} OR m.device_id IS NULL OR d.id IS NULL OR m.received_at<${now-LEASE_MS}
      OR COALESCE(JSON_UNQUOTE(JSON_EXTRACT(m.snapshot_json,'$.version')),'')<>'2'
      OR COALESCE(JSON_UNQUOTE(JSON_EXTRACT(m.snapshot_json,'$.group.id')),'')<>c.group_id
      OR COALESCE(JSON_CONTAINS(m.snapshot_json,JSON_OBJECT('id',c.member_id),'$.members'),0)=0`);
}
async function deleteCorrection(tx:any, scope:Scope, groupId:string, memberId:string) {
  await tx.execute(sql`DELETE FROM h2_auto_group_monitor_code_corrections
    WHERE device_id=${scope.deviceId} AND binding_hash=${scope.binding} AND group_id=${groupId} AND member_id=${memberId}`);
}
/** An uncoded alias is not proof of identity. Do not use this path to bypass
 * an existing (even malformed) numeric prefix or a duplicate alias. */
function uncodedContactLabel(label:string) {
  return !parseCustomerCodeLabel(label) && !/^\s*\*?\s*\d/u.test(label);
}
function aliasKey(label:string) {
  return label.normalize("NFC").trim().replace(/\s+/gu," ").toLocaleLowerCase("pt-BR");
}
function uniqueUncodedAlias(snapshot:NamesSnapshot,label:string) {
  return uncodedContactLabel(label)&&snapshot.members.filter(m=>aliasKey(m.label)===aliasKey(label)).length===1;
}
function correctionMemberMatches(c:CodeCorrection, snapshot:NamesSnapshot, reviewedTargets:ReadonlySet<string>=new Set()) {
  const m=snapshot.members.find(row=>row.id===c.member_id && row.days.length>0);
  if(!m||snapshot.group.id!==c.group_id||digest(m.label)!==c.label_hash||
    Number(m.observedSince)!==Number(c.observed_since))return false;
  const parsed=parseCustomerCodeLabel(m.label);
  if(!parsed)return !!c.owner_hash&&uniqueUncodedAlias(snapshot,m.label);
  return parsed.code===Number(c.customer_code)&&
    (codeCounts(snapshot).get(Number(c.customer_code))===1||reviewedTargets.has(c.member_id));
}
function correctedCandidate(c:CodeCorrection,candidates:readonly CorrectionCandidate[]) {
  const matches=candidates.filter(row=>Number(row.customerNumber)===Number(c.customer_code));
  if(matches.length!==1)return null;
  const row=matches[0];
  return Number(row.id)===Number(c.customer_id) && Number(row.blocked)===0 &&
    digest(firstName(row.name))===c.first_hash ? row : null;
}
/** An explicit ADM check of the observed code/name, not an identity link.
 * Return only the comparison result; do not expose customer fields or write authorization.
 */
function registryComparison(label:string,candidates:readonly CorrectionCandidate[]):RegistryCheck{
  const parsed=parseCustomerCodeLabel(label);
  if(!parsed)return "name_mismatch";
  const matches=candidates.filter(c=>Number(c.customerNumber)===parsed.code);
  if(matches.length>1)return "duplicate_registry";
  if(!matches.length)return "not_found";
  if(Number(matches[0].blocked)!==0)return "blocked";
  return exactCodeMatch(label,matches).customer?"matched":"name_mismatch";
}
async function compareReviewedReference(tx:any,label:string,code:number):Promise<RegistryCheck>{
  try {
    const candidates=rows<CorrectionCandidate>(await tx.execute(sql`SELECT id,customerNumber,name,blocked FROM customers
      WHERE deletedAt IS NULL AND customerNumber=${code} LIMIT 2`));
    return registryComparison(label,candidates);
  }catch{return "unavailable";}
}

/** Recompute only already reviewed reference codes on refresh, in one bounded
 * lookup. The output is a comparison result, not a customer profile or link.
 */
async function reviewedRegistryChecks(db:any,participants:readonly EnrichedParticipant[]){
  const targets=participants.filter(p=>p.referenceReviewed);
  const codes=[...new Set(targets.map(p=>parseCustomerCodeLabel(p.label)?.code).filter((c):c is number=>c!==undefined))];
  if(!codes.length)return;
  try{
    const candidates=rows<CorrectionCandidate>(await db.execute(sql`SELECT id,customerNumber,name,blocked FROM customers
      WHERE deletedAt IS NULL AND customerNumber IN (${sql.join(codes.map(c=>sql`${c}`),sql`, `)})`));
    for(const p of targets)p.referenceRegistryCheck=registryComparison(p.label,candidates);
  }catch{for(const p of targets)p.referenceRegistryCheck="unavailable";}
}

/** Review only the original observed code. No free customer search or data disclosure.
 * A name correction is a pending request, not authorization to read a profile.
 */
export async function reviewGroupMonitorCodeLink(tx:any,snapshot:NamesSnapshot,scope:Scope,
  input:{memberId:string;label:string;action:"inspect"|"request"|"request_contact"|ReferenceReviewAction;correctedFirstName?:string;attested?:boolean;referenceKey?:string;confirmedPhone?:string;expectedCustomerNumber?:number},
  now:number,referenceReviewsReady=false):Promise<ReviewResult>{
  const member=snapshot.members.find(row=>row.id===input.memberId && row.days.length>0);
  if(!member || member.label!==input.label)return {status:"stale"};
  if(input.action==="request_contact"){
    if(!uniqueUncodedAlias(snapshot,member.label))return {status:"stale"};
    const phone=storedBrazilPhone(input.confirmedPhone);
    if(!phone||input.attested!==true||!Number.isSafeInteger(input.expectedCustomerNumber)||
      Number(input.expectedCustomerNumber)<=0)return {status:"name_invalid"};
    const matches=rows<CorrectionCandidate & {phone:string}>(await tx.execute(sql`SELECT id,customerNumber,name,blocked,phone FROM customers
      WHERE deletedAt IS NULL AND REGEXP_REPLACE(phone,'[^0-9]','') IN (${boundList(aliases([phone]))}) LIMIT 2 FOR UPDATE`));
    if(matches.length!==1||storedBrazilPhone(matches[0]?.phone)!==phone)return {status:matches.length>1?"duplicate_registry":"not_found"};
    const candidate=matches[0];
    if(Number(candidate.blocked)!==0)return {status:"blocked"};
    if(Number(candidate.customerNumber)!==input.expectedCustomerNumber)return {status:"stale"};
    const code=Number(candidate.customerNumber);
    const byCode=rows<{id:number}>(await tx.execute(sql`SELECT id FROM customers
      WHERE deletedAt IS NULL AND customerNumber=${code} LIMIT 2 FOR UPDATE`));
    if(byCode.length!==1||Number(byCode[0].id)!==Number(candidate.id))return {status:"duplicate_registry"};
    if(!firstName(candidate.name))return {status:"name_invalid"};
    return createCorrectionRequest(tx,snapshot,scope,member,candidate,now,ownerDigest(phone));
  }
  const parsed=parseCustomerCodeLabel(member.label);
  if(!parsed)return {status:"code_missing"};
  const isReviewChange=input.action==="mark_previous"||input.action==="undo_previous";
  const ambiguous=codeCounts(snapshot).get(parsed.code)!==1;
  if(ambiguous){
    const conflict=describeCodeConflict(snapshot,member.id,parsed.code,now);
    if(isReviewChange&&(!referenceReviewsReady||!input.referenceKey))throw Error("reference_review_unavailable");
    if(!referenceReviewsReady)return {status:"duplicate_group",conflict};
    const {visible}=conflictRows(snapshot,parsed.code,now);
    try {
      const review=await annotateConflictReferences(tx,snapshot,scope,visible,now,
        input.action==="mark_previous"||input.action==="undo_previous"
          ?{action:input.action,referenceKey:input.referenceKey!}:undefined);
      const canResolve=reviewedTarget(conflict.total,visible,review.states)===member.id;
      if(input.action!=="request"||!canResolve){
        const registryCheck=canResolve?await compareReviewedReference(tx,member.label,parsed.code):undefined;
        return {status:"duplicate_group",conflict:{...conflict,review,canResolve,registryCheck}};
      }
    }catch(error){
      if(isReviewChange)throw error;
      return {status:"duplicate_group",conflict};
    }
  }
  if(isReviewChange)return {status:"stale"};
  const candidates=rows<CorrectionCandidate>(await tx.execute(sql`SELECT id,customerNumber,name,blocked FROM customers
    WHERE deletedAt IS NULL AND customerNumber=${parsed.code} LIMIT 2`));
  if(candidates.length>1)return {status:"duplicate_registry"};
  if(!candidates.length)return {status:"not_found"};
  const candidate=candidates[0];
  if(Number(candidate.blocked)!==0)return {status:"blocked"};
  if(!ambiguous&&firstName(candidate.name)===parsed.first)return {status:"matched"};
  if(input.action==="inspect")return {status:"name_mismatch"};
  const corrected=String(input.correctedFirstName??"").trim();
  if(input.attested!==true || !/^\p{L}[\p{L}\p{M}'’\-]*$/u.test(corrected) ||
    firstName(corrected)!==firstName(candidate.name))return {status:"name_invalid"};
  return createCorrectionRequest(tx,snapshot,scope,member,candidate,now);
}

/** Existing consent token lifecycle; no raw phone stored. For an uncoded
 * contact, bind the pending invitation to the phone verified by the ADM.
 * The customer must still authenticate and approve the exact observed alias. */
async function createCorrectionRequest(tx:any,snapshot:NamesSnapshot,scope:Scope,
  member:NamesSnapshot["members"][number],candidate:CorrectionCandidate,now:number,pendingOwnerHash:string|null=null):Promise<ReviewResult>{
  const previous=rows<CodeCorrection>(await tx.execute(sql`SELECT * FROM h2_auto_group_monitor_code_corrections
    WHERE device_id=${scope.deviceId} AND binding_hash=${scope.binding} AND group_id=${snapshot.group.id} AND member_id=${member.id} FOR UPDATE`))[0];
  if(previous && previous.approved_at!==null && Number(previous.expires_at)>now)return {status:"already_linked"};
  const existing=rows<Verified>(await tx.execute(sql`SELECT member_id,customer_id,label_hash FROM h2_auto_group_monitor_code_links
    WHERE device_id=${scope.deviceId} AND binding_hash=${scope.binding} AND group_id=${snapshot.group.id} AND member_id=${member.id}
    AND expires_at>${now} FOR UPDATE`))[0];
  if(existing && Number(existing.customer_id)!==Number(candidate.id))return {status:"already_linked"};
  const token=randomBytes(32).toString("hex");
  const expiresAt=now+CORRECTION_REQUEST_TTL_MS;
  await tx.execute(sql`INSERT INTO h2_auto_group_monitor_code_corrections
    (device_id,binding_hash,group_id,member_id,customer_id,customer_code,label_hash,observed_since,first_hash,token_hash,owner_hash,approved_at,expires_at)
    VALUES (${scope.deviceId},${scope.binding},${snapshot.group.id},${member.id},${candidate.id},${Number(candidate.customerNumber)},
      ${digest(member.label)},${member.observedSince},${digest(firstName(candidate.name))},${correctionTokenHash(token)},${pendingOwnerHash},NULL,${expiresAt})
    ON DUPLICATE KEY UPDATE customer_id=VALUES(customer_id),customer_code=VALUES(customer_code),label_hash=VALUES(label_hash),
      observed_since=VALUES(observed_since),first_hash=VALUES(first_hash),token_hash=VALUES(token_hash),
      owner_hash=VALUES(owner_hash),approved_at=NULL,expires_at=VALUES(expires_at)`);
  return {status:"requested",token,expiresAt};
}
export async function findCodeCorrection(db:any,token:string,lock=false):Promise<CodeCorrection|undefined> {
  if(!/^[a-f0-9]{64}$/.test(token))return undefined;
  return rows<CodeCorrection>(await db.execute(sql`SELECT * FROM h2_auto_group_monitor_code_corrections
    WHERE token_hash=${correctionTokenHash(token)} LIMIT 1 ${lock?sql`FOR UPDATE`:sql``}`))[0];
}
/** Called under the existing device/snapshot locks, then a locked correction row.
 * The independently authenticated customer must be the exact unique target.
 * Approval never changes the observed label, device, registry or snapshot.
 */
export async function decideCodeCorrection(tx:any,c:CodeCorrection,snapshot:NamesSnapshot|null,
  identityPhone:string,action:"inspect"|"approve"|"revoke",now:number) {
  const phone=storedBrazilPhone(identityPhone);
  if(!phone || Number(c.expires_at)<=now)return "unavailable" as const;
  const owners=rows<{id:number;phone:string;blocked:number}>(await tx.execute(sql`SELECT id,phone,blocked FROM customers
    WHERE deletedAt IS NULL AND REGEXP_REPLACE(phone,'[^0-9]','') IN (${boundList(aliases([phone]))}) LIMIT 2 FOR UPDATE`));
  if(owners.length!==1 || storedBrazilPhone(owners[0].phone)!==phone ||
    Number(owners[0].blocked)!==0 || Number(owners[0].id)!==Number(c.customer_id))return "unavailable" as const;
  const scope={deviceId:c.device_id,binding:c.binding_hash};
  if(action==="revoke"){
    await tx.execute(sql`DELETE FROM h2_auto_group_monitor_code_links
      WHERE device_id=${c.device_id} AND binding_hash=${c.binding_hash} AND group_id=${c.group_id} AND member_id=${c.member_id}
      AND customer_id=${c.customer_id}`);
    await deleteCorrection(tx,scope,c.group_id,c.member_id);
    return "revoked" as const;
  }
  if(!snapshot)return "unavailable" as const;
  const reviewed=await reviewedConflictState(tx,snapshot,scope,now);
  if(!correctionMemberMatches(c,snapshot,reviewed.targets))return "unavailable" as const;
  const candidates=rows<CorrectionCandidate>(await tx.execute(sql`SELECT id,customerNumber,name,blocked FROM customers
    WHERE deletedAt IS NULL AND customerNumber=${Number(c.customer_code)} LIMIT 2 FOR UPDATE`));
  if(!correctedCandidate(c,candidates))return "unavailable" as const;
  if((c.approved_at!==null||c.owner_hash!==null) && c.owner_hash!==ownerDigest(phone))return "unavailable" as const;
  if(action==="inspect")return c.approved_at===null?"ready" as const:"approved" as const;
  if(c.approved_at!==null)return "approved" as const;
  // The consented correction replaces only this participant's previous linkage.
  await tx.execute(sql`DELETE FROM h2_auto_group_monitor_code_links
    WHERE device_id=${c.device_id} AND binding_hash=${c.binding_hash} AND group_id=${c.group_id} AND member_id=${c.member_id}`);
  await tx.execute(sql`UPDATE h2_auto_group_monitor_code_corrections SET approved_at=${now},owner_hash=${ownerDigest(phone)},expires_at=${now+CODE_LINK_TTL_MS}
    WHERE token_hash=${c.token_hash} AND approved_at IS NULL`);
  return "approved" as const;
}

export async function cleanupGroupMonitorCodeLinks(db: any, now: number) {
  await ensureGroupMonitorCodeLinks(db);
  await db.execute(sql`DELETE l FROM h2_auto_group_monitor_code_links l
    LEFT JOIN h2_auto_group_monitor m ON m.device_id=l.device_id AND m.binding_hash=l.binding_hash
    LEFT JOIN h2_auto_devices d ON d.id=l.device_id AND d.token_hash=l.binding_hash
    WHERE l.expires_at<=${now} OR m.device_id IS NULL OR d.id IS NULL
      OR m.received_at<${now-LEASE_MS}
      OR COALESCE(JSON_UNQUOTE(JSON_EXTRACT(m.snapshot_json,'$.version')),'')<>'2'
      OR COALESCE(JSON_UNQUOTE(JSON_EXTRACT(m.snapshot_json,'$.group.id')),'')<>l.group_id
      OR COALESCE(JSON_CONTAINS(m.snapshot_json,JSON_OBJECT('id',l.member_id),'$.members'),0)=0
  `);
}

/** Caller must be authenticated admin; the current snapshot is locked by the caller.
 * No arbitrary lookup inputs: only the selected snapshot member's actual label.
 * Independent identity verification and informed authorization are attested in ADM.
 */
export async function setGroupMonitorCodeLink(tx: any, snapshot: NamesSnapshot, scope:Scope,
  memberId:string, expectedLabel:string, action:"confirm"|"revoke", now:number,attestedReviewed=false):Promise<LookupStatus|"revoked"|"stale"> {
  const member = snapshot.members.find(m=>m.id===memberId && m.days.length>0);
  if (!member || member.label!==expectedLabel) return "stale";
  const groupId=snapshot.group.id;
  if(action==="revoke"){
    await tx.execute(sql`DELETE FROM h2_auto_group_monitor_code_links
      WHERE device_id=${scope.deviceId} AND binding_hash=${scope.binding}
        AND group_id=${groupId} AND member_id=${member.id}`);
    await deleteCorrection(tx,scope,groupId,member.id);
    return "revoked";
  }
  const parsed=parseCustomerCodeLabel(member.label);
  if(!parsed) return "code_missing";
  let linkHash=digest(member.label);
  const conflict=codeCounts(snapshot).get(parsed.code)!==1;
  if(conflict){
    if(!attestedReviewed)return "ambiguous";
    const reviewed=await reviewedConflictState(tx,snapshot,scope,now);
    const scopedHash=reviewed.linkHashes.get(member.id);
    if(!scopedHash)return "ambiguous";
    linkHash=scopedHash;
  }
  const candidates=rows<CorrectionCandidate>(await tx.execute(sql`SELECT id,customerNumber,name,blocked FROM customers
    WHERE deletedAt IS NULL AND customerNumber=${parsed.code} LIMIT 2`));
  const match=exactCodeMatch(member.label,candidates);
  if(!match.customer) return match.status;
  if(conflict&&Number(candidates[0].blocked)!==0)return "not_authorized";
  await tx.execute(sql`INSERT INTO h2_auto_group_monitor_code_links
    (device_id,binding_hash,group_id,member_id,customer_id,label_hash,verified_at,expires_at)
    VALUES (${scope.deviceId},${scope.binding},${groupId},${member.id},${match.customer.id},${linkHash},${now},${now+CODE_LINK_TTL_MS})
    ON DUPLICATE KEY UPDATE customer_id=VALUES(customer_id),label_hash=VALUES(label_hash),
      verified_at=VALUES(verified_at),expires_at=VALUES(expires_at)`);
  await deleteCorrection(tx,scope,groupId,member.id);
  return "matched";
}

/** Only a current independently verified ADM link permits enrichment.
 * No card data is written into the snapshot or returned to APK.
 */
export async function attachGroupMonitorCodeCards(db:any, summary:Summary, snapshot:NamesSnapshot, scope:Scope, now:number) {
  const counts=codeCounts(snapshot);
  const reviewed=await reviewedConflictState(db,snapshot,scope,now);
  const participants:EnrichedParticipant[]=summary.participants.map(row=>{
    const parsed=parseCustomerCodeLabel(row.label);
    return {...row,customer:null,referenceArchived:reviewed.archived.has(row.id),referenceReviewed:reviewed.targets.has(row.id),referenceLinkEligible:reviewed.linkHashes.has(row.id),customerStatus:!parsed?"code_missing":
      counts.get(parsed.code)!==1?"ambiguous":"confirmation_required"};
  });
  await reviewedRegistryChecks(db,participants);
  const eligible=participants.filter(p=>p.customerStatus==="confirmation_required"||reviewed.targets.has(p.id)||
    (p.customerStatus==="code_missing"&&uncodedContactLabel(p.label)));
  if(!eligible.length) return {...summary,participants};
  let links:Verified[];
  try {
    await ensureGroupMonitorCodeLinks(db);
    links=rows<Verified>(await db.execute(sql`SELECT member_id,customer_id,label_hash FROM h2_auto_group_monitor_code_links
      WHERE device_id=${scope.deviceId} AND binding_hash=${scope.binding} AND group_id=${snapshot.group.id}
        AND expires_at>${now} AND verified_at<=${now}`));
  } catch {return {...summary,participants:participants.map(p=>p.customerStatus==="confirmation_required"?{...p,customerStatus:"unavailable" as const}:p)};}
  const byMember=new Map(links.map(l=>[l.member_id,l]));
  // Corrections are independently consented; the names-only snapshot is unchanged.
  let corrections:CodeCorrection[]=[];
  try {
    await ensureGroupMonitorCorrections(db);
    corrections=rows<CodeCorrection>(await db.execute(sql`SELECT * FROM h2_auto_group_monitor_code_corrections
      WHERE device_id=${scope.deviceId} AND binding_hash=${scope.binding} AND group_id=${snapshot.group.id}
      AND expires_at>${now} AND ((approved_at IS NOT NULL AND approved_at<=${now}) OR
        (approved_at IS NULL AND owner_hash IS NOT NULL))`));
  }catch{/* The original exact-label links remain independent. */}
  const validCorrections=corrections.filter(c=>correctionMemberMatches(c,snapshot,reviewed.targets));
  const correctedByMember=new Map(validCorrections.filter(c=>c.approved_at!==null).map(c=>[c.member_id,c]));
  const pendingContacts=new Set(validCorrections.filter(c=>c.approved_at===null&&c.owner_hash!==null).map(c=>c.member_id));
  const approvedContacts=new Set(corrections.filter(c=>c.approved_at!==null&&c.owner_hash!==null).map(c=>c.member_id));
  for(const participant of participants)if(participant.customerStatus==="code_missing"){
    if(pendingContacts.has(participant.id))participant.contactLinkPending=true;
    if(approvedContacts.has(participant.id))participant.contactLinkNeedsReview=true;
  }
  // A pre-conflict ADM link cannot be reused. Only a fresh, separately
  // attested confirmation of this exact review version or the existing
  // independently authenticated correction can qualify the reference.
  const verified=eligible.filter(p=>{
    if(correctedByMember.has(p.id))return true;
    const expected=p.customerStatus==="confirmation_required"?digest(p.label):reviewed.linkHashes.get(p.id);
    return !!expected&&byMember.get(p.id)?.label_hash===expected;
  });
  if(!verified.length) return {...summary,participants};
  const codes=[...new Set(verified.map(p=>Number(correctedByMember.get(p.id)?.customer_code??parseCustomerCodeLabel(p.label)!.code)))];
  let candidates:CardRow[];
  try {
    candidates=rows<CardRow>(await db.execute(sql`SELECT id,customerNumber,name,phone,profilePhotoUrl,blocked FROM customers
      WHERE deletedAt IS NULL AND customerNumber IN (${sql.join(codes.map(c=>sql`${c}`),sql`, `)})`));
  } catch {return {...summary,participants:participants.map(p=>verified.some(v=>v.id===p.id)?{...p,customerStatus:"unavailable" as const}:p)};}
  const matched=new Map<string,CardRow>();
  const statuses=new Map<string,LookupStatus>();
  for(const p of verified){
    const correction=correctedByMember.get(p.id);
    if(correction){
      const matches=candidates.filter(c=>Number(c.customerNumber)===Number(correction.customer_code));
      const candidate=correctedCandidate(correction,matches);
      const phone=storedBrazilPhone((candidate as CardRow|null)?.phone);
      if(!candidate||!phone||correction.owner_hash!==ownerDigest(phone)){statuses.set(p.id,matches.length>1?"ambiguous":"confirmation_required");continue;}
      matched.set(p.id,candidate as CardRow);continue;
    }
    const match=exactCodeMatch(p.label,candidates);
    if(!match.customer){statuses.set(p.id,match.status);continue;}
    if(reviewed.linkHashes.has(p.id)&&Number((match.customer as CardRow).blocked)!==0){statuses.set(p.id,"not_authorized");continue;}
    if(Number(match.customer.id)!==Number(byMember.get(p.id)!.customer_id)){
      statuses.set(p.id,"confirmation_required");continue;
    }
    matched.set(p.id,match.customer as CardRow);
  }
  const phones=[...new Set([...matched.values()].map(c=>storedBrazilPhone(c.phone)).filter(Boolean))];
  let unambiguous=new Set<string>();
  let orders:Set<string>|null=null;
  if(phones.length){
    try{
      const phoneRows=rows<{id:number;phone:string}>(await db.execute(sql`SELECT id,phone FROM customers
        WHERE deletedAt IS NULL AND REGEXP_REPLACE(phone,'[^0-9]','') IN (${boundList(aliases(phones))})`));
      const ids=new Map<string,Set<number>>();
      for(const row of phoneRows){
        const phone=storedBrazilPhone(row.phone);
        if(!phone)continue;
        const set=ids.get(phone)??new Set<number>();set.add(Number(row.id));ids.set(phone,set);
      }
      unambiguous=new Set([...matched.values()].filter(c=>{
        const phone=storedBrazilPhone(c.phone);const set=ids.get(phone);
        return set?.size===1&&set.has(Number(c.id));
      }).map(c=>storedBrazilPhone(c.phone)));
      orders=await groupMonitorOrderPresence(db,[...unambiguous]);
    }catch{/* Failure or ambiguity is unknown, never "no order". */}
  }
  return {...summary,participants:participants.map((p):EnrichedParticipant=>{
    const c=matched.get(p.id);
    if(!c) return p.contactLinkNeedsReview?p:statuses.has(p.id)?{...p,customerStatus:statuses.get(p.id)!}:p;
    const phone=storedBrazilPhone(c.phone);
    if(correctedByMember.has(p.id)&&!unambiguous.has(phone))return {...p,customerStatus:p.contactLinkNeedsReview?"code_missing":"confirmation_required",customer:null};
    return {...p,contactLinkNeedsReview:false,customerStatus:"matched",customer:{customerNumber:Number(c.customerNumber),
      name:String(c.name).trim().slice(0,128),photoUrl:photoUrl(c.profilePhotoUrl),
      hasOrder:orders&&unambiguous.has(phone)?orders.has(phone):null}};
  })};
}
