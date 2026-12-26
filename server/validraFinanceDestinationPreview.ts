import { createHash, createHmac } from "node:crypto";
import { z } from "zod";
import { parseFinanceCredential } from "./validraFinanceRead";
import type { FinanceDestinationPreviewResult } from "../shared/validraFinanceDestinationPreview";

// Only this exact URL can receive a request. There is no payout-order method.
export const PREVIEW_PATH="/v1/payouts/preview";
const URL="https://app.validrapay.com"+PREVIEW_PATH;
export const PREVIEW_AMOUNT="5.00";
export const isPreviewAmount=(cents:number)=>Number.isSafeInteger(cents)&&cents>=500&&cents<=100000;
const previewDecimal=(cents:number)=>Math.floor(cents/100)+"."+String(cents%100).padStart(2,"0");
const money=z.string().regex(/^\d{1,12}\.\d{2}$/).transform(v=>Number(v.replace(".","")));
const text=z.string().min(1).max(200).refine(v=>v.trim().length>0&&!/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(v));
const schema=z.object({
  id:z.string().regex(/^pvw_[0-9a-f]{32}$/),status:z.literal("ready"),
  recipient:z.object({name:text,document_masked:z.string().min(5).max(32).regex(/^[0-9.*\/-]+$/).refine(v=>(v.match(/\*/g)||[]).length>=4),institution_name:text,ispb:z.string().regex(/^\d{8}$/)}),
  ownership:z.enum(["own","third_party"]),new_destination:z.boolean(),
  amount:money,fee:money,total:money,
  checks:z.object({within_limits:z.boolean(),balance_covers_fee:z.boolean().nullable(),max_sendable:money.nullable()}),
  expires_at:z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/),
});
const codes=new Set(["cooldown_active","destination_unavailable","forbidden","account_not_ready","account_limited","send_on_hold","payouts_not_enabled","paused","validation_error","insufficient_balance_for_fee","representative_allowance_exceeded","below_minimum","above_maximum","daily_cap_exceeded","new_destination_cap_exceeded","signature_invalid","signature_required","signature_expired","unauthorized","rate_limited","request_in_progress","preview_pending","temporarily_unavailable","internal_error","idempotency_key_reused"]);
export const unavailable=(code:string,retryAt:string|null=null):FinanceDestinationPreviewResult=>({status:"unavailable",code,retryAt,payoutEnabled:false});
export function previewCredentials(env:NodeJS.ProcessEnv=process.env){
  const credential=parseFinanceCredential(env.VALIDRA_FINANCE_API_KEY);
  const secret=env.VALIDRA_FINANCE_SIGNING_SECRET||"";
  if(!credential.key||!/^vps_[A-Za-z0-9]{52}$/.test(secret))return null;
  const at=credential.key.lastIndexOf("_");
  const authorization=credential.format==="basic_header"?"Basic "+Buffer.from(credential.key.slice(0,at)+":"+credential.key.slice(at+1),"utf8").toString("base64"):"Bearer "+credential.key;
  const tag=createHash("sha256").update(authorization+"\n"+secret).digest("hex");
  return {authorization,secret,tag};
}
export function signPreview(body:string,idem:string,secret:string,unix:number){
  const hash=createHash("sha256").update(body,"utf8").digest("hex");
  const message=[unix,"POST",PREVIEW_PATH,idem,hash].join(".");
  return "t="+unix+",v1="+createHmac("sha256",secret).update(message,"utf8").digest("hex");
}
type Credentials=NonNullable<ReturnType<typeof previewCredentials>>;
export type PreviewAttempt={result:FinanceDestinationPreviewResult;retrySame:boolean;notBeforeMs:number};
function retryTime(raw:unknown,header:string|null,now:number){
  const value=z.object({retry_after:z.number().int().nonnegative().optional(),until:z.string().optional()}).safeParse(raw);
  const bodyMs=value.success?(value.data.retry_after??0)*1000:0;
  const until=value.success&&value.data.until?Date.parse(value.data.until):0;
  const headerMs=header&&/^\d{1,10}$/.test(header)?Number(header)*1000:0;
  const times=[now+bodyMs,now+headerMs,until].filter(t=>Number.isFinite(t)&&t>=now&&t<=8.64e15);
  return Math.max(now+300000,...times);
}
async function readJson(response:Response):Promise<unknown>{
  const reader=response.body?.getReader();if(!reader)throw Error("invalid_response");
  let total=0;const chunks:Uint8Array[]=[];
  try{for(;;){const {done,value}=await reader.read();if(done)break;total+=value.length;if(total>32768)throw Error("invalid_response");chunks.push(value);}
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  }finally{await reader.cancel().catch(()=>undefined);reader.releaseLock();}
}
// Internal-only capture for an explicitly prepared order. The ordinary preview
// route never receives or serializes this identifier.
export type OfficialOrderPreview={providerPreviewId:string;ispb:string;maxSendableCents:number|null;newDestination:boolean};
export async function requestDestinationPreview(input:{revision:string;key:string;idem:string;credentials:Credentials;amountCents?:number},transport:typeof fetch=fetch,now:()=>number=Date.now,capture?:(data:OfficialOrderPreview)=>void):Promise<PreviewAttempt>{
  const fallback=(code:string,retrySame:boolean,time=now()+300000):PreviewAttempt=>({result:unavailable(code,new Date(time).toISOString()),retrySame,notBeforeMs:time});
  const amountCents=input.amountCents??500;
  if(!isPreviewAmount(amountCents))return fallback("invalid_request",false);
  const body=JSON.stringify({pix_key:input.key,amount:previewDecimal(amountCents)});
  let response:Response;
  try{
    response=await transport(URL,{method:"POST",headers:{Authorization:input.credentials.authorization,"Content-Type":"application/json",Accept:"application/json","Idempotency-Key":input.idem,"Validra-Request-Signature":signPreview(body,input.idem,input.credentials.secret,Math.floor(now()/1000))},body,redirect:"error",cache:"no-store",signal:AbortSignal.timeout(15000)});
  }catch{return fallback("unavailable",true);}
  let raw:unknown;
  try{raw=await readJson(response);}catch{return fallback("invalid_response",response.status===201||response.status===429||response.status>=500,retryTime(null,response.headers.get("Retry-After"),now()));}
  const time=now();
  if(response.status!==201){
    const problem=z.object({code:z.string(),reason:z.string().optional()}).safeParse(raw);
    let code=problem.success&&codes.has(problem.data.code)?problem.data.code:"unavailable";
    if(code==="destination_unavailable"&&problem.success&&problem.data.reason==="THIRD_PARTY_NOT_ENABLED")code="third_party_not_enabled";
    const retrySame=[429,500,502,503,504].includes(response.status)||(response.status===409&&code==="request_in_progress");
    return fallback(code,retrySame,retryTime(raw,response.headers.get("Retry-After"),time));
  }
  const parsed=schema.safeParse(raw);
  if(!parsed.success)return fallback("invalid_response",false);
  const p=parsed.data,expiry=Date.parse(p.expires_at);
  if(p.amount!==amountCents||p.amount+p.fee!==p.total||!Number.isFinite(expiry)||expiry<=time||expiry>time+605000)return fallback("invalid_response",false);
  // Never return the provider preview ID in the public result.
  capture?.({providerPreviewId:p.id,ispb:p.recipient.ispb,maxSendableCents:p.checks.max_sendable,newDestination:p.new_destination});
  return {result:{status:"ready",preview:{revision:input.revision,recipient:{name:p.recipient.name,documentMasked:p.recipient.document_masked,institutionName:p.recipient.institution_name},ownership:p.ownership,amountCents:p.amount,feeCents:p.fee,totalCents:p.total,withinLimits:p.checks.within_limits,balanceCoversFee:p.checks.balance_covers_fee,expiresAt:p.expires_at,payoutEnabled:false}},retrySame:false,notBeforeMs:time+300000};
}
