import {createHash,createHmac} from "node:crypto";
import {z} from "zod";
import type {FinanceSnapshot} from "../shared/validraFinanceView";
import {EXECUTION_MAX_DAILY_CENTS,EXECUTION_MAX_PIX_CENTS,type ExecutionRecipient} from "../shared/validraFinanceExecution";
import type {FinanceDestinationPreview} from "../shared/validraFinanceDestinationPreview";
import type {previewCredentials} from "./validraFinanceDestinationPreview";
const origin="https://app.validrapay.com";
const path="/v1/payouts";
const hash=(s:string)=>createHash("sha256").update(s,"utf8").digest("hex");
export const executionEnabled=(env:NodeJS.ProcessEnv=process.env)=>env.VALIDRA_FINANCE_EXECUTION_ENABLED==="true";
export const dailyHardCap=EXECUTION_MAX_DAILY_CENTS;
export const perPixHardCap=EXECUTION_MAX_PIX_CENTS;
export const threshold=10000;
const validCents=(v:number)=>Number.isSafeInteger(v)&&v>=0;
// Estimate conservatively in integer cents. The official preview must confirm
// the exact fee, total, beneficiary, available funds and institutional limits.
export const estimatedSweepFee=(amountCents:number)=>Math.max(50,Math.ceil(amountCents*3/100));
export function maximumSweepAmount(availableCents:number,remainingDailyCents:number){
  if(!validCents(availableCents)||!validCents(remainingDailyCents))return 0;
  const budget=Math.min(availableCents,remainingDailyCents,dailyHardCap);
  let low=0,high=Math.min(perPixHardCap,budget);
  while(low<high){
    const mid=Math.floor((low+high+1)/2);
    if(mid+estimatedSweepFee(mid)<=budget)low=mid;else high=mid-1;
  }
  return low>=500?low:0;
}
const fresh=(iso:string,now:number)=>{const age=now-Date.parse(iso);return Number.isFinite(age)&&age>=-5000&&age<=120000;};
export function recipientDigest(recipient:ExecutionRecipient,ownership:"own"|"third_party"){
  return hash(JSON.stringify([recipient.name,recipient.documentMasked,recipient.institutionName,ownership]));
}
export function approvalDigest(revision:string,tag:string,providerPreviewId:string,ispb:string,p:FinanceDestinationPreview,maxSendableCents:number|null,newDestination:boolean){
  return hash(JSON.stringify([revision,tag,providerPreviewId,ispb,recipientDigest(p.recipient,p.ownership),p.amountCents,p.feeCents,p.totalCents,p.withinLimits,p.balanceCoversFee,maxSendableCents,newDestination,Date.parse(p.expiresAt)]));
}
export function currentAvailability(s:FinanceSnapshot,now:number){
  if(!s.balance||s.balanceIssue!==null||!fresh(s.checkedAt,now)||!fresh(s.balance.reportedAt,now)||!validCents(s.balance.availableCents))return null;
  if(s.role==="holder"&&s.balance.kind!=="account_balance"||s.role==="representative"&&s.balance.kind!=="representative_allowance"||!s.role)return null;
  return s.balance.availableCents;
}
export function authorizeExecutionSnapshot(s:FinanceSnapshot,now:number){
  const available=currentAvailability(s,now);
  if(available===null||!s.permissions?.balance||!s.permissions.payoutRead||!s.permissions.payoutWrite||!s.signingSecretConfigured)throw Error("permissions_or_balance");
  if(s.historyIssue!==null||!Array.isArray(s.history)||s.history.some(h=>["processing","pending_approval","unknown"].includes(h.status)))throw Error("history_pending");
  return available;
}
export function authorizeOrder(s:FinanceSnapshot,p:FinanceDestinationPreview,maxSendableCents:number|null,now:number,automatic:boolean,newDestination=true,minimum=threshold){
  const available=authorizeExecutionSnapshot(s,now),expiry=Date.parse(p.expiresAt);
  if(!Number.isFinite(expiry)||expiry<=now||expiry>now+605000||p.payoutEnabled!==false||!validCents(p.amountCents)||p.amountCents<500||p.amountCents>perPixHardCap||!validCents(p.feeCents)||p.totalCents!==p.amountCents+p.feeCents||p.withinLimits!==true)throw Error("invalid_preview");
  if(available<p.totalCents||p.balanceCoversFee===false||maxSendableCents!==null&&(!validCents(maxSendableCents)||maxSendableCents<p.amountCents))throw Error("insufficient_or_limit");
  if(s.role==="holder"&&(p.balanceCoversFee!==true||maxSendableCents===null))throw Error("institution_balance");
  if(s.role==="representative"&&p.balanceCoversFee!==null)throw Error("role_mismatch");
  // The institution authorizes requests and independently checks actual balance,
  // mandate and any individual approval. Never infer mandate from API scope.
  // Recurring requests require the previously displayed, already-used beneficiary.
  if(automatic&&(newDestination!==false||!validCents(minimum)||minimum<550||available<minimum))throw Error("automatic_authority");
}
type Credentials=NonNullable<ReturnType<typeof previewCredentials>>;
type Expected={recipientHash:string;amountCents:number;feeCents:number;ownership:"own"|"third_party";submittedMs:number;lastObservedMs:number|null;providerId:string|null};
const text=z.string().min(1).max(200).refine(v=>v.trim().length>0&&!/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(v));
const money=z.string().regex(/^\d{1,12}\.\d{2}$/).transform(v=>Number(v.replace(".","")));
const obs=z.object({id:z.string().regex(/^pay_[0-9a-f]{32}$/),status:z.string().max(80),amount:money,fee:money,ownership:z.enum(["own","third_party"]),recipient:z.object({name:text,document_masked:z.string().min(5).max(32).regex(/^[0-9.*\/-]+$/).refine(v=>(v.match(/\*/g)||[]).length>=4),institution_name:text}),end_to_end_id:z.string().nullable(),created_at:z.string(),updated_at:z.string()});
export type Observation={state:"processing"|"pending_approval"|"settled"|"refused"|"review";providerId:string|null;endToEndId:string|null;observedMs:number|null;createdMs:number|null;reason:string|null;retryAfterMs:number};
const review=(reason:string):Observation=>({state:"review",providerId:null,endToEndId:null,observedMs:null,createdMs:null,reason,retryAfterMs:60000});
export function classifyExecution(raw:unknown,expected:Expected,now:number,accepted:boolean,location:string|null):Observation{
  const parsed=obs.safeParse(raw);if(!parsed.success)return review("invalid_response");
  const p=parsed.data,created=Date.parse(p.created_at),updated=Date.parse(p.updated_at);
  if(!Number.isFinite(created)||!Number.isFinite(updated)||created<expected.submittedMs-5000||updated<created||updated>now+5000||expected.lastObservedMs!==null&&updated<expected.lastObservedMs||expected.providerId!==null&&p.id!==expected.providerId||accepted&&location!==path+"/"+p.id||p.amount!==expected.amountCents||p.fee!==expected.feeCents||p.ownership!==expected.ownership||recipientDigest({name:p.recipient.name,documentMasked:p.recipient.document_masked,institutionName:p.recipient.institution_name},p.ownership)!==expected.recipientHash)return review("inconsistent_observation");
  const base={providerId:p.id,observedMs:updated,createdMs:created,endToEndId:null,reason:null,retryAfterMs:60000};
  if((p.status==="processing"||p.status==="pending_approval")&&p.end_to_end_id===null)return {...base,state:p.status};
  if(!accepted&&p.status==="settled"&&p.end_to_end_id&&/^E[A-Za-z0-9]{31}$/.test(p.end_to_end_id))return {...base,state:"settled",endToEndId:p.end_to_end_id};
  if(!accepted&&(p.status==="rejected"||p.status==="cancelled")&&p.end_to_end_id===null)return {...base,state:"refused",reason:p.status};
  return {...base,state:"review",reason:["rejected","failed","cancelled","refunded_by_recipient","partially_refunded_by_recipient"].includes(p.status)?p.status:"unknown_status"};
}
const decimal=(c:number)=>Math.floor(c/100)+"."+String(c%100).padStart(2,"0");
async function readJson(r:Response){
  const reader=r.body?.getReader();if(!reader)throw Error("invalid_response");
  let size=0;const chunks:Uint8Array[]=[];
  try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>32768)throw Error("invalid_response");chunks.push(value);}return JSON.parse(Buffer.concat(chunks).toString("utf8"));}
  finally{await reader.cancel().catch(()=>undefined);reader.releaseLock();}
}
export async function submitExecution(input:{providerPreviewId:string;id:string;expected:Expected;credentials:Credentials},transport:typeof fetch=fetch,now:()=>number=Date.now):Promise<Observation>{
  if(!executionEnabled()||!/^pvw_[a-f0-9]{32}$/.test(input.providerPreviewId)||!/^[a-zA-Z0-9_-]{8,100}$/.test(input.id)||!validCents(input.expected.amountCents)||input.expected.amountCents<500||input.expected.amountCents>perPixHardCap)throw Error("execution_disabled_or_invalid");
  const body=JSON.stringify({preview_id:input.providerPreviewId,amount:decimal(input.expected.amountCents)}),idem="h2-pay-"+input.id,t=Math.floor(now()/1000);
  const signature="t="+t+",v1="+createHmac("sha256",input.credentials.secret).update([t,"POST",path,idem,hash(body)].join(".")).digest("hex");
  // One submission only. Uncertain outcome is never interpreted as a refusal.
  try{
    const r=await transport(origin+path,{method:"POST",body,headers:{Authorization:input.credentials.authorization,"Content-Type":"application/json",Accept:"application/json","Idempotency-Key":idem,"Validra-Request-Signature":signature},cache:"no-store",redirect:"error",signal:AbortSignal.timeout(30000)});
    if(r.status!==202){
      // Documented refusal codes indicate that no order was created. All
      // unrecognized or ambiguous responses remain fenced, never retried.
      const refusal=z.object({code:z.string(),retry_after:z.number().int().nonnegative().optional(),until:z.string().optional()}).safeParse(await readJson(r).catch(()=>null));
      const codes=new Set(["preview_not_found","preview_expired","preview_consumed","preview_not_ready","amount_mismatch","forbidden","unauthorized","signature_invalid","signature_required","signature_expired","cooldown_active","account_not_ready","account_unavailable","account_limited","send_on_hold","payouts_not_enabled","paused","destination_unavailable","insufficient_balance_for_fee","representative_allowance_exceeded","below_minimum","above_maximum","daily_cap_exceeded","new_destination_cap_exceeded","rate_limited"]);
      // A consumed preview is potentially a previously accepted order, so fence it.
      if([401,403,404,409,422,429].includes(r.status)&&refusal.success&&codes.has(refusal.data.code)&&refusal.data.code!=="preview_consumed"){
        const header=r.headers.get("Retry-After"),until=Date.parse(refusal.data.until??"");
        const retry=Math.max(60000,(refusal.data.retry_after??0)*1000,header&&/^\d{1,10}$/.test(header)?Number(header)*1000:0,Number.isFinite(until)?until-now():0);
        return {...review(refusal.data.code),state:"refused",retryAfterMs:Math.min(retry,31536000000)};
      }
      return review("submission_http_"+r.status);
    }
    return classifyExecution(await readJson(r),input.expected,now(),true,r.headers.get("Location"));
  }catch{return review("submission_uncertain");}
}
export async function observeExecution(expected:Expected,credentials:Credentials,transport:typeof fetch=fetch,now:()=>number=Date.now):Promise<Observation|null>{
  if(!expected.providerId||!/^pay_[a-f0-9]{32}$/.test(expected.providerId))return review("missing_provider_id");
  try{
    const r=await transport(origin+path+"/"+expected.providerId,{method:"GET",headers:{Authorization:credentials.authorization,Accept:"application/json"},cache:"no-store",redirect:"error",signal:AbortSignal.timeout(15000)});
    if(r.status===429||r.status===503){const delay=r.headers.get("Retry-After");const retry=delay&&/^\d{1,10}$/.test(delay)?Number(delay)*1000:60000;return {...review("read_wait"),retryAfterMs:Math.max(60000,retry)};}
    if(r.status!==200)return r.status>=500?null:review("observation_http_"+r.status);
    return classifyExecution(await readJson(r),expected,now(),false,null);
  }catch{return null;}
}


// Continuity laboratory (#1002). Pure validation only: not connected to
// execution, persistence, routes, restore, feature flags or provider transport.
// A digest is an identity check, NOT a signature or authorization. The external
// authority and checkpoint must come from a separate authenticated, atomic,
// non-restorable store before any production integration.
const continuityInteger=z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const continuityDigest=z.string().regex(/^[a-f0-9]{64}$/);
const continuityPolicy=z.object({
  version:z.literal(1),generation:z.string().uuid(),revision:z.string().uuid(),
  credentialTag:continuityDigest,recipientHash:continuityDigest,ispb:z.string().regex(/^\d{8}$/),
  mode:z.enum(["auto","prepare"]),amountMode:z.enum(["fixed","max"]),
  thresholdCents:continuityInteger.min(550).max(perPixHardCap),
  dailyCapCents:continuityInteger.min(550).max(dailyHardCap),
  amountCents:continuityInteger.max(perPixHardCap),
  feeCapCents:continuityInteger.max(dailyHardCap),
  configuredMs:continuityInteger,expiresMs:continuityInteger.nullable(),
}).strict().refine(p=>p.expiresMs===null||p.expiresMs>p.configuredMs)
  .refine(p=>p.amountMode==="max"?p.amountCents===0&&p.feeCapCents===0:
    p.amountCents>=500&&p.amountCents+p.feeCapCents<=p.dailyCapCents);
const continuityCheckpoint=z.object({
  epoch:z.string().uuid(),sequence:continuityInteger,digest:continuityDigest,
  unresolved:z.boolean(),uncertain:z.boolean(),
}).strict();
const continuityAuthority=z.object({
  state:z.enum(["active","revoked","restore_blocked","review"]),
  policyDigest:continuityDigest,checkpoint:continuityCheckpoint,
  readMs:continuityInteger,
}).strict();
export type ContinuityPolicyFixture=z.input<typeof continuityPolicy>;
export function continuityPolicyFingerprint(raw:unknown):string|null{
  const parsed=continuityPolicy.safeParse(raw);if(!parsed.success)return null;
  const p=parsed.data;
  return hash(JSON.stringify(["h2-finance-continuity-v1",p.generation,p.revision,p.credentialTag,p.recipientHash,p.ispb,p.mode,p.amountMode,p.thresholdCents,p.dailyCapCents,p.amountCents,p.feeCapCents,p.configuredMs,p.expiresMs]));
}
export function evaluateContinuityFixture(input:{policy:unknown;localCheckpoint:unknown;externalAuthority:unknown;now:number;executionPermitted:boolean}):"candidate_only"|"blocked"|"reconcile_only"{
  // This result can never replace the existing authorization and provider checks.
  // No IO, no mutation of armed/cycle/day or historical records, no POST.
  if(input.executionPermitted!==true||!validCents(input.now))return "blocked";
  const p=continuityPolicy.safeParse(input.policy),l=continuityCheckpoint.safeParse(input.localCheckpoint),a=continuityAuthority.safeParse(input.externalAuthority);
  if(!p.success||!l.success||!a.success||a.data.state!=="active")return "blocked";
  if(p.data.configuredMs>input.now||p.data.expiresMs!==null&&p.data.expiresMs<=input.now)return "blocked";
  if(a.data.readMs>input.now||input.now-a.data.readMs>60000||a.data.policyDigest!==continuityPolicyFingerprint(p.data))return "blocked";
  const x=a.data.checkpoint,y=l.data;
  if(x.epoch!==y.epoch||x.sequence!==y.sequence||x.digest!==y.digest||x.uncertain||y.uncertain)return "blocked";
  if(x.unresolved||y.unresolved)return "reconcile_only";
  return "candidate_only";
}
