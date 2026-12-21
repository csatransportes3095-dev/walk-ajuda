import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import type { GroupMonitorSnapshot, summarizeGroupMonitor } from "./h2-auto-group-monitor-policy";
import { LEASE_MS } from "./h2-auto-group-monitor-policy";
import { aliases, boundList, groupMonitorOrderPresence, photoUrl, rows, storedBrazilPhone,
  type EnrichedParticipant, type LookupStatus } from "./h2-auto-group-monitor-customer";

type Summary = NonNullable<ReturnType<typeof summarizeGroupMonitor>>;
type NamesSnapshot = Extract<GroupMonitorSnapshot, {version:2}>;
type Scope = { deviceId: string; binding: string };
type Candidate = { id: number; customerNumber: number; name: string };
type CardRow = Candidate & { phone: string; profilePhotoUrl: string | null };
type Verified = { member_id: string; customer_id: number; label_hash: string };
export const CODE_LINK_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const digest = (label: string) => createHash("sha256").update(label,"utf8").digest("hex");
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
  memberId:string, expectedLabel:string, action:"confirm"|"revoke", now:number):Promise<LookupStatus|"revoked"|"stale"> {
  const member = snapshot.members.find(m=>m.id===memberId && m.days.length>0);
  if (!member || member.label!==expectedLabel) return "stale";
  const groupId=snapshot.group.id;
  if(action==="revoke"){
    await tx.execute(sql`DELETE FROM h2_auto_group_monitor_code_links
      WHERE device_id=${scope.deviceId} AND binding_hash=${scope.binding}
        AND group_id=${groupId} AND member_id=${member.id}`);
    return "revoked";
  }
  const parsed=parseCustomerCodeLabel(member.label);
  if(!parsed) return "code_missing";
  if(codeCounts(snapshot).get(parsed.code)!==1) return "ambiguous";
  const candidates=rows<Candidate>(await tx.execute(sql`SELECT id,customerNumber,name FROM customers
    WHERE deletedAt IS NULL AND customerNumber=${parsed.code} LIMIT 2`));
  const match=exactCodeMatch(member.label,candidates);
  if(!match.customer) return match.status;
  await tx.execute(sql`INSERT INTO h2_auto_group_monitor_code_links
    (device_id,binding_hash,group_id,member_id,customer_id,label_hash,verified_at,expires_at)
    VALUES (${scope.deviceId},${scope.binding},${groupId},${member.id},${match.customer.id},${digest(member.label)},${now},${now+CODE_LINK_TTL_MS})
    ON DUPLICATE KEY UPDATE customer_id=VALUES(customer_id),label_hash=VALUES(label_hash),
      verified_at=VALUES(verified_at),expires_at=VALUES(expires_at)`);
  return "matched";
}

/** Only a current independently verified ADM link permits enrichment.
 * No card data is written into the snapshot or returned to APK.
 */
export async function attachGroupMonitorCodeCards(db:any, summary:Summary, snapshot:NamesSnapshot, scope:Scope, now:number) {
  const counts=codeCounts(snapshot);
  const participants:EnrichedParticipant[]=summary.participants.map(row=>{
    const parsed=parseCustomerCodeLabel(row.label);
    return {...row,customer:null,customerStatus:!parsed?"code_missing":
      counts.get(parsed.code)!==1?"ambiguous":"confirmation_required"};
  });
  const eligible=participants.filter(p=>p.customerStatus==="confirmation_required");
  if(!eligible.length) return {...summary,participants};
  let links:Verified[];
  try {
    await ensureGroupMonitorCodeLinks(db);
    links=rows<Verified>(await db.execute(sql`SELECT member_id,customer_id,label_hash FROM h2_auto_group_monitor_code_links
      WHERE device_id=${scope.deviceId} AND binding_hash=${scope.binding} AND group_id=${snapshot.group.id}
        AND expires_at>${now} AND verified_at<=${now}`));
  } catch {return {...summary,participants:participants.map(p=>p.customerStatus==="confirmation_required"?{...p,customerStatus:"unavailable" as const}:p)};}
  const byMember=new Map(links.map(l=>[l.member_id,l]));
  const verified=eligible.filter(p=>byMember.get(p.id)?.label_hash===digest(p.label));
  if(!verified.length) return {...summary,participants};
  const codes=[...new Set(verified.map(p=>parseCustomerCodeLabel(p.label)!.code))];
  let candidates:CardRow[];
  try {
    candidates=rows<CardRow>(await db.execute(sql`SELECT id,customerNumber,name,phone,profilePhotoUrl FROM customers
      WHERE deletedAt IS NULL AND customerNumber IN (${sql.join(codes.map(c=>sql`${c}`),sql`, `)})`));
  } catch {return {...summary,participants:participants.map(p=>verified.some(v=>v.id===p.id)?{...p,customerStatus:"unavailable" as const}:p)};}
  const matched=new Map<string,CardRow>();
  const statuses=new Map<string,LookupStatus>();
  for(const p of verified){
    const match=exactCodeMatch(p.label,candidates);
    if(!match.customer){statuses.set(p.id,match.status);continue;}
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
    if(!c) return statuses.has(p.id)?{...p,customerStatus:statuses.get(p.id)!}:p;
    const phone=storedBrazilPhone(c.phone);
    return {...p,customerStatus:"matched",customer:{customerNumber:Number(c.customerNumber),
      name:String(c.name).trim().slice(0,128),photoUrl:photoUrl(c.profilePhotoUrl),
      hasOrder:orders&&unambiguous.has(phone)?orders.has(phone):null}};
  })};
}
