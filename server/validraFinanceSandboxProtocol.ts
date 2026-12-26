import {createHash,createHmac} from "node:crypto";
import {decimalAmount,planSimulation,parseOfficialPreview,classifyPayoutFixture,type SimulationPlan} from "./validraFinancePayoutSimulation";

/**
 * Isolated sandbox-contract rehearsal. No network client, base URL,
 * Authorization header, production secrets, scheduler or runtime route.
 * The real sandbox address and credentials must come from the provider.
 */
const FIXTURE_SECRET="vps_ABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRST";
const PATH="/v1/payouts";
type Input=Parameters<typeof planSimulation>[0];
type FixtureRequest={path:typeof PATH;method:"POST";body:string;headers:Record<string,string>};
type FixtureResponse={status:number;location:string|null;body:unknown};
type Ledger={
  reserve(input:Input):Promise<{created:boolean;orderId:string;orderKey:string;state:string}>;
  acknowledgeFixture(orderId:string,providerId:string):Promise<string>;
  recordObservation(orderId:string,raw:unknown,nowMs:number):Promise<string>;
  markReview(orderId:string):Promise<string>;
};
export type FixtureSubmissionResult={state:"already_reserved"|"pending_approval"|"processing"|"review";orderId:string};
function request(plan:SimulationPlan,nowMs:number):FixtureRequest{
  const body=JSON.stringify({preview_id:plan.previewId,amount:decimalAmount(plan.amountCents)});
  const t=Math.floor(nowMs/1000);
  const digest=createHash("sha256").update(body,"utf8").digest("hex");
  const signature=createHmac("sha256",FIXTURE_SECRET).update([t,"POST",PATH,plan.orderKey,digest].join("."),"utf8").digest("hex");
  return {path:PATH,method:"POST",body,headers:{"Content-Type":"application/json","Idempotency-Key":plan.orderKey,"Validra-Request-Signature":"t="+t+",v1="+signature}};
}
export async function exerciseSandboxSubmission(input:Input,ledger:Ledger,fixtureTransport:(request:FixtureRequest)=>Promise<FixtureResponse>):Promise<FixtureSubmissionResult>{
  if(process.env.NODE_ENV!=="test")throw Error("fixture_only");
  const plan=planSimulation(input);
  const preview=parseOfficialPreview(input.rawPreview,input.expectedAmountCents,input.nowMs);
  // Reservation is durable in the existing disposable MySQL ledger; a restart
  // or concurrent caller must not issue a second submission for the same cycle.
  const reserved=await ledger.reserve(input);
  if(reserved.orderId!==plan.orderId||reserved.orderKey!==plan.orderKey)throw Error("reservation_mismatch");
  if(!reserved.created)return {state:"already_reserved",orderId:plan.orderId};
  const review=async():Promise<FixtureSubmissionResult>=>{
    await ledger.markReview(plan.orderId);
    return {state:"review",orderId:plan.orderId};
  };
  if(reserved.state!=="reserved")return review();
  let reply:FixtureResponse;
  try{reply=await fixtureTransport(request(plan,input.nowMs));}catch{return review();}
  if(reply?.status!==202||!reply.body||typeof reply.body!=="object")return review();
  const body=reply.body as {id?:unknown;status?:unknown};
  if(typeof body.id!=="string"||!/^pay_[0-9a-f]{32}$/.test(body.id)||reply.location!==PATH+"/"+body.id||(body.status!=="pending_approval"&&body.status!=="processing"))return review();
  if(classifyPayoutFixture(reply.body,{providerId:body.id,amountCents:plan.amountCents,feeCents:plan.feeCents,recipient:preview.recipient,ownership:preview.ownership,lastObservedMs:plan.createdMs,nowMs:input.nowMs})!=="pending")return review();
  try{
    if(await ledger.acknowledgeFixture(plan.orderId,body.id)!=="reserved")return review();
    if(await ledger.recordObservation(plan.orderId,reply.body,input.nowMs)!=="reserved")return review();
  }catch{return review();}
  return {state:body.status,orderId:plan.orderId};
}
