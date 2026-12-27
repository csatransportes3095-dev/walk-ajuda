import {randomUUID} from "node:crypto";
import {sql} from "drizzle-orm";
import {getDb} from "./db";
import {isBackupRestoreEnabled,isSystemRestoreLocked} from "./backupRestoreService";
import {ensureDestinationStorage} from "./validraFinanceDestinationStore";
import {ensurePreviewGate,validateFinanceDestination} from "./validraFinanceDestinationPreviewStore";
import {previewCredentials,type OfficialOrderPreview} from "./validraFinanceDestinationPreview";
import {readValidraFinanceSnapshot} from "./validraFinanceReadRoute";
import {approvalDigest,authorizeExecutionSnapshot,authorizeOrder,currentAvailability,dailyHardCap,perPixHardCap,estimatedSweepFee,maximumSweepAmount,executionEnabled,observeExecution,recipientDigest,submitExecution,threshold,type Observation} from "./validraFinanceExecution";
import type {FinanceDestinationPreview} from "../shared/validraFinanceDestinationPreview";
import type {EditableExecutionLimits,ExecutionAction,ExecutionAmountMode,ExecutionMode,ExecutionOrder,ExecutionRecipient,ExecutionState,ExecutionView} from "../shared/validraFinanceExecution";
type DB=NonNullable<Awaited<ReturnType<typeof getDb>>>;
type Policy={amount_mode:ExecutionAmountMode;threshold_cents:number;configured_ms:number;mode:ExecutionMode;boot:string|null;revision:string|null;credential_tag:string|null;recipient_hash:string|null;ispb:string|null;amount_cents:number;fee_cap:number;daily_cap:number;armed:number;message:string|null;generation:string|null};
type Row={id:string;state:ExecutionState;revision:string;credential_tag:string;preview_id:string;ispb:string;recipient_json:string;recipient_hash:string;confirmation_hash:string;ownership:"own"|"third_party";new_destination:number;amount_cents:number;fee_cents:number;total_cents:number;within_limits:number;bank_balance:number|null;max_sendable:number|null;expires_ms:number;created_ms:number;submitted_ms:number|null;source:"manual"|"auto";provider_id:string|null;end_to_end_id:string|null;observed_ms:number|null;provider_created_ms:number|null;reason:string|null;next_ms:number;claim:string|null};
const boot=randomUUID();
const safe=()=>executionEnabled()&&!isSystemRestoreLocked()&&!isBackupRestoreEnabled();
const defaultDeps={snapshot:readValidraFinanceSnapshot,preview:validateFinanceDestination,submit:submitExecution,observe:observeExecution,now:Date.now};
type Deps=typeof defaultDeps;
const num=(v:unknown)=>Number(v);
const cents=(v:unknown)=>Number.isSafeInteger(v)&&Number(v)>=0;
const iso=(n:number)=>new Date(Number(n)).toISOString();
const rows=<T>(raw:unknown)=>raw as T[];
const empty=(message:string|null=null):ExecutionView=>({available:false,mode:"off",restartRequired:false,amountCents:null,amountMode:"fixed",thresholdCents:threshold,dailyCapCents:null,armed:false,editableLimits:null,nextPrepareAt:null,order:null,orders:[],message});
async function database(){const db=await getDb();if(!db)throw Error("unavailable");await ensureFinanceExecutionStorage(db);return db;}
export async function ensureFinanceExecutionStorage(db:DB){
  await ensureDestinationStorage(db);
  await ensurePreviewGate(db);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS validra_finance_execution_policy (
    id INT PRIMARY KEY, mode VARCHAR(12) NOT NULL DEFAULT 'off', boot CHAR(36),revision CHAR(36),credential_tag CHAR(64),recipient_hash CHAR(64),ispb CHAR(8),
    amount_cents BIGINT NOT NULL DEFAULT 0,fee_cap BIGINT NOT NULL DEFAULT 0,daily_cap BIGINT NOT NULL DEFAULT 0,
    armed TINYINT NOT NULL DEFAULT 0,message VARCHAR(80),generation CHAR(36)
  ) ENGINE=InnoDB`);
  await db.execute(sql`INSERT IGNORE INTO validra_finance_execution_policy(id) VALUES(1)`);
  // Additive, generation-bound settings. Existing authorizations are not
  // silently converted to a different amount or trigger.
  await db.execute(sql`CREATE TABLE IF NOT EXISTS validra_finance_execution_preferences (
    id INT PRIMARY KEY,generation CHAR(36) NOT NULL,
    amount_mode VARCHAR(8) NOT NULL,threshold_cents BIGINT NOT NULL,configured_ms BIGINT NOT NULL
  ) ENGINE=InnoDB`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS validra_finance_execution_orders (
    id CHAR(36) PRIMARY KEY,state VARCHAR(24) NOT NULL,revision CHAR(36) NOT NULL,credential_tag CHAR(64) NOT NULL,
    preview_id VARCHAR(36) NOT NULL UNIQUE,ispb CHAR(8) NOT NULL,recipient_json TEXT NOT NULL,recipient_hash CHAR(64) NOT NULL,confirmation_hash CHAR(64) NOT NULL,
    ownership VARCHAR(16) NOT NULL,new_destination TINYINT NOT NULL,amount_cents BIGINT NOT NULL,fee_cents BIGINT NOT NULL,total_cents BIGINT NOT NULL,within_limits TINYINT NOT NULL,bank_balance TINYINT NULL,max_sendable BIGINT NULL,
    expires_ms BIGINT NOT NULL,created_ms BIGINT NOT NULL,submitted_ms BIGINT NULL,source VARCHAR(8) NOT NULL,
    provider_id VARCHAR(36) UNIQUE,end_to_end_id VARCHAR(32) UNIQUE,observed_ms BIGINT NULL,provider_created_ms BIGINT NULL,
    reason VARCHAR(80),next_ms BIGINT NOT NULL DEFAULT 0,claim CHAR(36),KEY state_created(state,created_ms),KEY submitted(submitted_ms)
  ) ENGINE=InnoDB`);
}
type Tx=Parameters<Parameters<DB["transaction"]>[0]>[0];
async function lock(tx:Tx){
  const [d]=await tx.execute(sql`SELECT revision,sealed_candidate FROM validra_finance_destination_candidate WHERE id=1 FOR UPDATE`);
  const [p]=await tx.execute(sql`SELECT * FROM validra_finance_execution_policy WHERE id=1 FOR UPDATE`);
  const candidate=rows<{revision:string|null;sealed_candidate:string|null}>(d)[0],stored=rows<Omit<Policy,"amount_mode"|"threshold_cents"|"configured_ms">>(p)[0];
  if(!candidate||!stored)throw Error("unavailable");
  const [opts]=await tx.execute(sql`SELECT generation,amount_mode,threshold_cents,configured_ms FROM validra_finance_execution_preferences WHERE id=1 FOR UPDATE`);
  const option=rows<{generation:string;amount_mode:ExecutionAmountMode;threshold_cents:number;configured_ms:number}>(opts)[0];
  const active=option&&option.generation===stored.generation?option:null;
  // A current-process policy without its matching authorization is invalid.
  if(stored.mode!=="off"&&stored.boot===boot&&!active)throw Error("unavailable");
  if(active&&(!["fixed","max"].includes(active.amount_mode)||!cents(num(active.threshold_cents))||num(active.threshold_cents)<550||num(active.threshold_cents)>100000||!cents(num(active.configured_ms))))throw Error("unavailable");
  const policy:Policy={...stored,amount_mode:active?.amount_mode??"fixed",threshold_cents:active?num(active.threshold_cents):threshold,configured_ms:active?num(active.configured_ms):0};
  return {candidate,policy};
}
async function expire(tx:Tx,now:number){
  await tx.execute(sql`UPDATE validra_finance_execution_orders SET state='expired' WHERE state='prepared' AND expires_ms<=${now}`);
  await tx.execute(sql`UPDATE validra_finance_execution_orders SET state='review',reason='submission_uncertain',claim=NULL WHERE state='submitting' AND submitted_ms<${now-120000}`);
  const [blocked]=await tx.execute(sql`SELECT id FROM validra_finance_execution_orders WHERE state='review' LIMIT 1`);
  if(rows<{id:string}>(blocked).length)await tx.execute(sql`UPDATE validra_finance_execution_policy SET mode='off',armed=0,message='review_required' WHERE id=1`);
}
async function unresolved(tx:Tx){
  const [r]=await tx.execute(sql`SELECT * FROM validra_finance_execution_orders WHERE state IN ('prepared','submitting','processing','pending_approval','review') ORDER BY created_ms LIMIT 1 FOR UPDATE`);return rows<Row>(r)[0];
}
async function enforceRefusalWait(tx:Tx,now:number){
  const [r]=await tx.execute(sql`SELECT id FROM validra_finance_execution_orders WHERE state='refused' AND next_ms>${now} LIMIT 1`);
  if(rows<{id:string}>(r).length)throw Error("preview_wait");
}
const dayStart=(now:number)=>Math.floor((now-3*3600000)/86400000)*86400000+3*3600000;
function minimumForPolicy(p:Policy){return Math.max(p.threshold_cents,p.amount_mode==="fixed"?num(p.amount_cents)+num(p.fee_cap):550);}
function feeLimit(p:Policy,amount:number){return p.amount_mode==="max"?estimatedSweepFee(amount):num(p.fee_cap);}
function amountMatches(p:Policy,amount:number){return p.amount_mode==="max"?cents(amount)&&amount>=500&&amount<=perPixHardCap:num(p.amount_cents)===amount;}
async function dayUsed(tx:Tx,now:number){
  const day=dayStart(now);
  const [r]=await tx.execute(sql`SELECT COALESCE(SUM(total_cents),0) AS used FROM validra_finance_execution_orders WHERE submitted_ms>=${day} AND submitted_ms<${day+86400000}`);
  const used=num(rows<{used:unknown}>(r)[0]?.used);if(!cents(used))throw Error("unavailable");return used;
}
function toPreview(r:Row):FinanceDestinationPreview{
  return {revision:r.revision,recipient:JSON.parse(r.recipient_json) as ExecutionRecipient,ownership:r.ownership,amountCents:num(r.amount_cents),feeCents:num(r.fee_cents),totalCents:num(r.total_cents),withinLimits:Boolean(r.within_limits),balanceCoversFee:r.bank_balance===null?null:Boolean(r.bank_balance),expiresAt:iso(r.expires_ms),payoutEnabled:false};
}
function view(r:Row):ExecutionOrder{
  const p=toPreview(r);return {id:r.id,state:r.state,recipient:p.recipient,ownership:r.ownership,newDestination:Boolean(r.new_destination),amountCents:p.amountCents,feeCents:p.feeCents,totalCents:p.totalCents,expiresAt:p.expiresAt,createdAt:iso(r.created_ms),confirmationHash:r.confirmation_hash,bankBalanceConfirmed:p.balanceCoversFee===true,source:r.source,reason:r.reason,endToEndId:r.end_to_end_id};
}
function expected(r:Row){return {recipientHash:r.recipient_hash,amountCents:num(r.amount_cents),feeCents:num(r.fee_cents),ownership:r.ownership,submittedMs:num(r.submitted_ms),lastObservedMs:r.observed_ms===null?null:num(r.observed_ms),providerId:r.provider_id};}
function policyMatches(p:Policy,r:Row){return p.boot===boot&&p.generation!==null&&p.revision===r.revision&&p.credential_tag===r.credential_tag&&p.recipient_hash===r.recipient_hash&&p.ispb===r.ispb&&amountMatches(p,num(r.amount_cents))&&num(r.fee_cents)<=feeLimit(p,num(r.amount_cents));}
// This path edits an existing, explicitly authorized maximum-sweep policy.
// It never obtains a payment preview or sends a payment. Require a locally
// reconciled receipt for the same policy and beneficiary, and no pending order.
async function editableLimits(tx:Tx,p:Policy,candidate:{revision:string|null;sealed_candidate:string|null}):Promise<EditableExecutionLimits|null>{
  if(!safe()||p.mode!=="auto"||p.amount_mode!=="max"||!p.generation||!p.revision||!p.recipient_hash||!p.ispb||!p.credential_tag||!candidate.sealed_candidate||candidate.revision!==p.revision||previewCredentials()?.tag!==p.credential_tag||p.message!==null&&p.message!=="reauthorize_required"||!cents(num(p.daily_cap))||num(p.daily_cap)<550||num(p.daily_cap)>dailyHardCap)return null;
  const [result]=await tx.execute(sql`SELECT * FROM validra_finance_execution_orders WHERE state='settled' AND source='auto' AND new_destination=0 AND created_ms>=${p.configured_ms} AND revision=${p.revision} AND credential_tag=${p.credential_tag} AND recipient_hash=${p.recipient_hash} AND ispb=${p.ispb} AND provider_id IS NOT NULL AND end_to_end_id IS NOT NULL ORDER BY submitted_ms DESC LIMIT 1`);
  const r=rows<Row>(result)[0];
  if(!r||!r.end_to_end_id||!/^E[A-Za-z0-9]{31}$/.test(r.end_to_end_id)||!r.provider_id||!/^pay_[a-f0-9]{32}$/.test(r.provider_id)||r.observed_ms===null)return null;
  const receipt=toPreview(r);
  if(recipientDigest(receipt.recipient,receipt.ownership)!==p.recipient_hash||!amountMatches(p,receipt.amountCents)||receipt.feeCents>feeLimit(p,receipt.amountCents))return null;
  return {generation:p.generation,settledOrderId:r.id,recipient:receipt.recipient,thresholdCents:p.threshold_cents,dailyCapCents:num(p.daily_cap),needsReauthorization:p.boot!==boot};
}
async function adjustLimits(action:Extract<ExecutionAction,{action:"adjust_limits"}>,deps:Deps){
  if(!safe())throw Error("disabled");
  if(action.confirmed!==true||!cents(action.thresholdCents)||action.thresholdCents<550||action.thresholdCents>100000||!cents(action.dailyCapCents)||action.dailyCapCents<550||action.dailyCapCents>dailyHardCap)throw Error("invalid_preview");
  const db=await database();
  await db.transaction(async tx=>{
    const {candidate,policy}=await lock(tx);await expire(tx,deps.now());
    if(await unresolved(tx))throw Error("busy");
    const current=await editableLimits(tx,policy,candidate);
    if(!current||current.generation!==action.generation||current.settledOrderId!==action.settledOrderId)throw Error("policy_changed");
    const generation=randomUUID();
    // Preserve the original cycle timestamp and arming state: editing must
    // never manufacture a new threshold crossing or reset daily consumption.
    // A restart requires this explicit reauthorization and a fresh read before
    // the existing worker can rearm or create another order.
    await tx.execute(sql`UPDATE validra_finance_execution_preferences SET generation=${generation},threshold_cents=${action.thresholdCents} WHERE id=1 AND generation=${current.generation}`);
    await tx.execute(sql`UPDATE validra_finance_execution_policy SET generation=${generation},boot=${boot},daily_cap=${action.dailyCapCents},armed=${current.needsReauthorization?0:Number(Boolean(policy.armed))},message=NULL WHERE id=1`);
  });
}
function safeError(e:unknown){const s=e instanceof Error?e.message:"";return ["disabled","unavailable","busy","destination_changed","not_configured","invalid_preview","permissions_or_balance","history_pending","insufficient_or_limit","institution_balance","role_mismatch","automatic_authority","confirmation_mismatch","daily_cap","preview_expired","preview_wait","policy_changed","cancel_forbidden"].includes(s)?s:"unavailable";}
export async function getFinanceExecutionView(deps:Deps=defaultDeps):Promise<ExecutionView>{
  if(!executionEnabled())return empty("disabled");
  if(!safe())return empty("unavailable");
  const db=await database();return db.transaction(async tx=>{
    const {candidate,policy}=await lock(tx);const now=deps.now();await expire(tx,now);
    const active=await unresolved(tx);
    const limits=active?null:await editableLimits(tx,policy,candidate);
    const [gates]=await tx.execute(sql`SELECT next_ms FROM validra_finance_destination_preview_gate WHERE id=1`);
    const [refusals]=await tx.execute(sql`SELECT COALESCE(MAX(next_ms),0) AS next_ms FROM validra_finance_execution_orders WHERE state='refused'`);
    const gateMs=num(rows<{next_ms:unknown}>(gates)[0]?.next_ms),refusalMs=num(rows<{next_ms:unknown}>(refusals)[0]?.next_ms);
    if(!cents(gateMs)||!cents(refusalMs))throw Error("unavailable");
    const next=Math.max(gateMs,refusalMs);
    const [r]=await tx.execute(sql`SELECT * FROM validra_finance_execution_orders ORDER BY created_ms DESC,id DESC LIMIT 15`);
    return {available:true,mode:policy.boot===boot?policy.mode:"off",restartRequired:policy.mode!=="off"&&policy.boot!==boot,amountCents:policy.amount_mode==="max"?null:num(policy.amount_cents)||null,amountMode:policy.amount_mode,thresholdCents:minimumForPolicy(policy),dailyCapCents:num(policy.daily_cap)||null,armed:policy.boot===boot&&Boolean(policy.armed),editableLimits:limits,nextPrepareAt:next>now?iso(next):null,order:active?view(active):null,orders:rows<Row>(r).map(view),message:policy.message};
  });
}
async function prepare(revision:string,amountCents:number,deps:Deps,automaticPolicy:Policy|null=null){
  if(!safe())throw Error("disabled");
  const credentials=previewCredentials();if(!credentials)throw Error("not_configured");
  const db=await database();
  await db.transaction(async tx=>{const {candidate,policy}=await lock(tx);await expire(tx,deps.now());if(!safe())throw Error("disabled");
    if(candidate.revision!==revision||!candidate.sealed_candidate)throw Error("destination_changed");
    if(await unresolved(tx))throw Error("busy");await enforceRefusalWait(tx,deps.now());
    if(automaticPolicy&&(policy.generation!==automaticPolicy.generation||policy.boot!==boot||!policy.armed||policy.mode==="off"))throw Error("policy_changed");
  });
  const snapshot=await deps.snapshot();
  // Check existing prerequisites before consuming the shared preview cooldown.
  const available=authorizeExecutionSnapshot(snapshot,deps.now());
  if(available<amountCents||automaticPolicy&&(available<minimumForPolicy(automaticPolicy)||available<amountCents+feeLimit(automaticPolicy,amountCents)))throw Error("insufficient_or_limit");
  const capture:{value?:OfficialOrderPreview&{credentialTag:string}}={};
  const result=await deps.preview(revision,undefined,amountCents,value=>{capture.value=value;});
  if(result.status!=="ready"||!capture.value)throw Error(result.status==="unavailable"&&(result.code==="wait"||result.code==="preview_pending"||result.code==="rate_limited")?"preview_wait":"invalid_preview");
  const p=result.preview,official=capture.value;
  if(official.credentialTag!==credentials.tag||p.revision!==revision||p.amountCents!==amountCents)throw Error("destination_changed");
  authorizeOrder(snapshot,p,official.maxSendableCents,deps.now(),false);
  const id=randomUUID(),fingerprint=recipientDigest(p.recipient,p.ownership),confirmation=approvalDigest(revision,credentials.tag,official.providerPreviewId,official.ispb,p,official.maxSendableCents,official.newDestination);
  return db.transaction(async tx=>{
    const {candidate,policy}=await lock(tx);const now=deps.now();await expire(tx,now);
    if(!safe()||previewCredentials()?.tag!==credentials.tag||candidate.revision!==revision||!candidate.sealed_candidate)throw Error("destination_changed");
    if(await unresolved(tx))throw Error("busy");await enforceRefusalWait(tx,now);
    if(Date.parse(p.expiresAt)<=now)throw Error("preview_expired");
    if(automaticPolicy){
      if(policy.generation!==automaticPolicy.generation||policy.boot!==boot||!policy.armed||policy.mode==="off")throw Error("policy_changed");
      if(policy.recipient_hash!==fingerprint||policy.ispb!==official.ispb||policy.credential_tag!==credentials.tag||policy.revision!==revision||!amountMatches(policy,p.amountCents)||p.feeCents>feeLimit(policy,p.amountCents)){
        await tx.execute(sql`UPDATE validra_finance_execution_policy SET mode='off',armed=0,message='recipient_or_fee_changed' WHERE id=1`);
        return null;
      }
      if(await dayUsed(tx,now)+p.totalCents>Math.min(dailyHardCap,num(policy.daily_cap)))throw Error("daily_cap");
      await tx.execute(sql`UPDATE validra_finance_execution_policy SET armed=0,message=NULL WHERE id=1`);
    }
    await tx.execute(sql`INSERT INTO validra_finance_execution_orders(id,state,revision,credential_tag,preview_id,ispb,recipient_json,recipient_hash,confirmation_hash,ownership,new_destination,amount_cents,fee_cents,total_cents,within_limits,bank_balance,max_sendable,expires_ms,created_ms,source)
    VALUES(${id},'prepared',${revision},${credentials.tag},${official.providerPreviewId},${official.ispb},${JSON.stringify(p.recipient)},${fingerprint},${confirmation},${p.ownership},${Number(official.newDestination)},${p.amountCents},${p.feeCents},${p.totalCents},1,${p.balanceCoversFee===null?null:Number(p.balanceCoversFee)},${official.maxSendableCents},${Date.parse(p.expiresAt)},${now},${automaticPolicy?"auto":"manual"})`);
    return {id,confirmationHash:confirmation,totalCents:p.totalCents};
  });
}
async function record(db:DB,id:string,claim:string,o:Observation|null,deps:Deps,initial:boolean){
  return db.transaction(async tx=>{
    const {policy}=await lock(tx);void policy;
    const [r]=await tx.execute(sql`SELECT * FROM validra_finance_execution_orders WHERE id=${id} FOR UPDATE`);const row=rows<Row>(r)[0];
    if(!row||row.claim!==claim||initial&&row.state!=="submitting"||!initial&&!["processing","pending_approval"].includes(row.state))return;
    if(!o||!initial&&o.reason==="read_wait"){
      const next=deps.now()+Math.max(60000,o?.retryAfterMs??60000);
      await tx.execute(sql`UPDATE validra_finance_execution_orders SET claim=NULL,next_ms=${next} WHERE id=${id}`);return;
    }
    const inconsistent=row.provider_id!==null&&o.providerId!==row.provider_id||row.provider_created_ms!==null&&o.createdMs!==num(row.provider_created_ms)||row.observed_ms!==null&&o.observedMs!==null&&o.observedMs===num(row.observed_ms)&&o.state!==row.state;
    const state=inconsistent?"review":o.state,reason=inconsistent?"contradictory_observation":o.reason;
    const [duplicates]=await tx.execute(sql`SELECT id FROM validra_finance_execution_orders WHERE id<>${id} AND ((provider_id IS NOT NULL AND provider_id=${o.providerId}) OR (end_to_end_id IS NOT NULL AND end_to_end_id=${o.endToEndId})) LIMIT 1`);
    if(rows<{id:string}>(duplicates).length){
      await tx.execute(sql`UPDATE validra_finance_execution_orders SET state='review',reason='duplicate_observation',claim=NULL WHERE id=${id}`);
      await tx.execute(sql`UPDATE validra_finance_execution_policy SET mode='off',armed=0,message='review_required' WHERE id=1`);return;
    }
    await tx.execute(sql`UPDATE validra_finance_execution_orders SET state=${state},reason=${reason},provider_id=COALESCE(provider_id,${o.providerId}),end_to_end_id=${state==="settled"?o.endToEndId:null},observed_ms=COALESCE(${o.observedMs},observed_ms),provider_created_ms=COALESCE(provider_created_ms,${o.createdMs}),claim=NULL,next_ms=${deps.now()+Math.max(60000,o.retryAfterMs)} WHERE id=${id}`);
    if(state==="review"||state==="refused")await tx.execute(sql`UPDATE validra_finance_execution_policy SET mode='off',armed=0,message=${state==="review"?"review_required":"provider_refused"} WHERE id=1`);
  });
}
async function confirm(action:{id:string;confirmationHash:string;totalCents:number},deps:Deps,generation:string|null=null){
  if(!safe())throw Error("disabled");const credentials=previewCredentials();if(!credentials)throw Error("not_configured");
  const snapshot=await deps.snapshot(),db=await database(),claim=randomUUID();
  const reserved=await db.transaction(async tx=>{
    const {candidate,policy}=await lock(tx);const now=deps.now();await expire(tx,now);
    const r=await unresolved(tx);
    if(!r||r.state!=="prepared"||r.id!==action.id||r.confirmation_hash!==action.confirmationHash||num(r.total_cents)!==action.totalCents)throw Error("confirmation_mismatch");
    if(!safe()||candidate.revision!==r.revision||!candidate.sealed_candidate||r.credential_tag!==credentials.tag||previewCredentials()?.tag!==credentials.tag)throw Error("destination_changed");
    const p=toPreview(r);
    const max=r.max_sendable===null?null:num(r.max_sendable);
    if(approvalDigest(r.revision,r.credential_tag,r.preview_id,r.ispb,p,max,Boolean(r.new_destination))!==r.confirmation_hash)throw Error("confirmation_mismatch");
    if(generation!==null&&(policy.generation!==generation||policy.mode!=="auto"||!policyMatches(policy,r)||Boolean(policy.armed)||r.source!=="auto"))throw Error("policy_changed");
    await enforceRefusalWait(tx,now);
    authorizeOrder(snapshot,p,max,now,generation!==null,Boolean(r.new_destination),minimumForPolicy(policy));
    const limit=generation!==null||r.source==="auto"&&policyMatches(policy,r)&&policy.mode!=="off"?Math.min(dailyHardCap,num(policy.daily_cap)):dailyHardCap;
    if(!cents(limit)||await dayUsed(tx,now)+p.totalCents>limit)throw Error("daily_cap");
    await tx.execute(sql`UPDATE validra_finance_execution_orders SET state='submitting',submitted_ms=${now},claim=${claim} WHERE id=${r.id}`);
    return {...r,state:"submitting" as const,submitted_ms:now,claim};
  });
  let observation:Observation|null=null;
  try{
    // The durable reservation precedes the only money-moving HTTP request.
    // A pause can stop future reservations, not retract an in-flight order.
    if(!safe()||previewCredentials()?.tag!==credentials.tag)throw Error("disabled");
    observation=await deps.submit({providerPreviewId:reserved.preview_id,id:reserved.id,expected:expected(reserved),credentials});
  }catch{observation={state:"review",reason:"submission_uncertain",providerId:null,endToEndId:null,createdMs:null,observedMs:null,retryAfterMs:60000};}
  await record(db,reserved.id,claim,observation,deps,true);
}
async function reconcile(db:DB,deps:Deps){
  const credentials=previewCredentials();if(!credentials)return;
  const claim=randomUUID(),now=deps.now();
  const order=await db.transaction(async tx=>{
    await lock(tx);await expire(tx,now);
    const r=await unresolved(tx);
    if(!r||!["processing","pending_approval"].includes(r.state)||num(r.next_ms)>now||!r.provider_id)return null;
    if(r.credential_tag!==credentials.tag){
      await tx.execute(sql`UPDATE validra_finance_execution_orders SET state='review',reason='credential_changed',claim=NULL WHERE id=${r.id}`);
      await tx.execute(sql`UPDATE validra_finance_execution_policy SET mode='off',armed=0,message='review_required' WHERE id=1`);return null;
    }
    await tx.execute(sql`UPDATE validra_finance_execution_orders SET claim=${claim},next_ms=${now+120000} WHERE id=${r.id}`);return r;
  });
  if(!order)return;
  let o:Observation|null=null;try{o=await deps.observe(expected(order),credentials);}catch{}
  await record(db,order.id,claim,o,deps,false);
}
async function configure(action:Extract<ExecutionAction,{action:"configure"}>,deps:Deps){
  if(!safe())throw Error("disabled");
  const snapshot=await deps.snapshot(),db=await database();
  await db.transaction(async tx=>{
    const {candidate}=await lock(tx);const now=deps.now();await expire(tx,now);
    const r=await unresolved(tx);
    if(!r||r.state!=="prepared"||r.id!==action.id||r.confirmation_hash!==action.confirmationHash||num(r.total_cents)!==action.totalCents)throw Error("confirmation_mismatch");
    if(!safe()||candidate.revision!==r.revision||!candidate.sealed_candidate||previewCredentials()?.tag!==r.credential_tag)throw Error("destination_changed");
    const p=toPreview(r),max=r.max_sendable===null?null:num(r.max_sendable);
    if(approvalDigest(r.revision,r.credential_tag,r.preview_id,r.ispb,p,max,Boolean(r.new_destination))!==r.confirmation_hash)throw Error("confirmation_mismatch");
    authorizeOrder(snapshot,p,max,now,false);
    if(action.mode==="auto"&&Boolean(r.new_destination))throw Error("automatic_authority");
    if(!cents(action.dailyCapCents)||action.dailyCapCents<p.totalCents||action.dailyCapCents>dailyHardCap)throw Error("daily_cap");
    const amountMode=action.amountMode??"fixed",requestedMinimum=action.thresholdCents??threshold;
    if(!["fixed","max"].includes(amountMode)||!cents(requestedMinimum)||requestedMinimum<550||requestedMinimum>100000)throw Error("invalid_preview");
    if(amountMode==="max"&&p.feeCents>estimatedSweepFee(p.amountCents))throw Error("invalid_preview");
    const generation=randomUUID();
    await tx.execute(sql`INSERT INTO validra_finance_execution_preferences(id,generation,amount_mode,threshold_cents,configured_ms) VALUES(1,${generation},${amountMode},${requestedMinimum},${now}) ON DUPLICATE KEY UPDATE generation=VALUES(generation),amount_mode=VALUES(amount_mode),threshold_cents=VALUES(threshold_cents),configured_ms=VALUES(configured_ms)`);
    await tx.execute(sql`UPDATE validra_finance_execution_policy SET mode=${action.mode},boot=${boot},revision=${r.revision},credential_tag=${r.credential_tag},recipient_hash=${r.recipient_hash},ispb=${r.ispb},amount_cents=${amountMode==="max"?0:p.amountCents},fee_cap=${amountMode==="max"?0:p.feeCents},daily_cap=${action.dailyCapCents},armed=1,message=NULL,generation=${generation} WHERE id=1`);
    await tx.execute(sql`UPDATE validra_finance_execution_orders SET state='cancelled',reason='configured_policy' WHERE id=${r.id}`);
  });
}
export async function changeFinanceExecution(action:ExecutionAction,deps:Deps=defaultDeps){
  if(!safe())throw Error("disabled");
  if(action.action==="prepare")await prepare(action.revision,action.amountCents,deps);
  else if(action.action==="confirm")await confirm(action,deps);
  else if(action.action==="configure")await configure(action,deps);
  else if(action.action==="adjust_limits")await adjustLimits(action,deps);
  else{
    const db=await database();
    await db.transaction(async tx=>{
      await lock(tx);await expire(tx,deps.now());
      if(action.action==="pause")await tx.execute(sql`UPDATE validra_finance_execution_policy SET mode='off',armed=0,message=NULL,generation=${randomUUID()} WHERE id=1`);
      else{
        const r=await unresolved(tx);
        if(!r||r.id!==action.id||r.state!=="prepared")throw Error("cancel_forbidden");
        await tx.execute(sql`UPDATE validra_finance_execution_orders SET state='cancelled' WHERE id=${r.id}`);
      }
    });
  }
  return getFinanceExecutionView(deps);
}
export async function tickFinanceExecution(deps:Deps=defaultDeps){
  if(!safe())return;
  const db=await database();await reconcile(db,deps);
  const snapshot=await deps.snapshot(),available=currentAvailability(snapshot,deps.now());
  if(available===null)return;
  const policy=await db.transaction(async tx=>{
    const {candidate,policy:p}=await lock(tx);await expire(tx,deps.now());
    if(p.mode==="off")return null;
    if(p.revision!==candidate.revision||!candidate.sealed_candidate||p.credential_tag!==previewCredentials()?.tag){
      await tx.execute(sql`UPDATE validra_finance_execution_policy SET mode='off',armed=0,message='reauthorize_required' WHERE id=1`);return null;
    }
    if(p.boot!==boot){
      // Effective mode remains off (boot mismatch). Keep the prior mode only
      // as authorization metadata; an eligible settled policy can be explicitly
      // reauthorized without funding a new verification payment preview.
      await tx.execute(sql`UPDATE validra_finance_execution_policy SET armed=0,message='reauthorize_required' WHERE id=1`);return null;
    }
    if(await unresolved(tx))return null;
    let previous:{state:ExecutionState;submitted_ms:number;observed_ms:number|null;next_ms:number;amount_cents:number;end_to_end_id:string|null}|undefined;
    if(p.amount_mode==="max"){
      const [last]=await tx.execute(sql`SELECT state,submitted_ms,observed_ms,next_ms,amount_cents,end_to_end_id FROM validra_finance_execution_orders WHERE source='auto' AND submitted_ms IS NOT NULL AND created_ms>=${p.configured_ms} AND revision=${p.revision} AND credential_tag=${p.credential_tag} AND recipient_hash=${p.recipient_hash} AND ispb=${p.ispb} ORDER BY submitted_ms DESC LIMIT 1`);
      previous=rows<{state:ExecutionState;submitted_ms:number;observed_ms:number|null;next_ms:number;amount_cents:number;end_to_end_id:string|null}>(last)[0];
      // Require a new balance read after settlement even after rearming.
      if(previous&&(previous.state!=="settled"||!previous.end_to_end_id||!/^E[A-Za-z0-9]{31}$/.test(previous.end_to_end_id)||previous.observed_ms===null||Date.parse(snapshot.balance!.reportedAt)<=num(previous.observed_ms)||Date.parse(snapshot.checkedAt)<=num(previous.next_ms)-60000))return null;
    }
    if(available<minimumForPolicy(p)){
      if(!p.armed)await tx.execute(sql`UPDATE validra_finance_execution_policy SET armed=1,message=NULL WHERE id=1`);
      return null;
    }
    // Same-day continuation requires a preceding Pix at the per-send ceiling.
    // Preserve the original threshold/day cycle otherwise.
    if(!p.armed&&(p.amount_mode!=="max"||!previous||num(previous.submitted_ms)>=dayStart(deps.now())&&num(previous.amount_cents)!==perPixHardCap))return null;
    const remaining=Math.max(0,Math.min(dailyHardCap,num(p.daily_cap))-await dayUsed(tx,deps.now()));
    const amount=p.amount_mode==="max"?maximumSweepAmount(available,remaining):num(p.amount_cents);
    if(amount<500||amount+feeLimit(p,amount)>remaining||amount+feeLimit(p,amount)>available)return null;
    if(!p.armed){
      await tx.execute(sql`UPDATE validra_finance_execution_policy SET armed=1,message=NULL WHERE id=1`);
      p.armed=1;
    }
    return {...p,plannedAmount:amount};
  });
  if(!policy||!policy.revision)return;
  try{
    const prepared=await prepare(policy.revision,policy.plannedAmount,deps,policy);
    if(prepared&&policy.mode==="auto"&&policy.generation)await confirm(prepared,deps,policy.generation);
  }catch(e){
    const code=safeError(e);
    if(code==="preview_wait"||code==="busy"||code==="policy_changed")return;
    await db.transaction(async tx=>{
      const {policy:p}=await lock(tx);
      if(p.generation===policy.generation)await tx.execute(sql`UPDATE validra_finance_execution_policy SET mode='off',armed=0,message=${code} WHERE id=1`);
    });
  }
}
export function startFinanceExecutionWorker(){
  let running=false;
  const tick=async()=>{if(running||!safe())return;running=true;try{await tickFinanceExecution();}catch{console.warn("[H2 Finance] Execução indisponível; nenhuma nova ordem será repetida automaticamente.");}finally{running=false;}};
  const timer=setInterval(()=>void tick(),60000);timer.unref();void tick();
}
export {safeError as financeExecutionError};
