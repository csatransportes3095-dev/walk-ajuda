import {sql} from "drizzle-orm";
import {TRPCError} from "@trpc/server";
import type {ValidraPayClient} from "../validraPay";
import {validraAmount} from "../validraPay";
import {readLoanPixAttempt,assessLoanPixCharge} from "./validraPayments";
import {ensureLoanPixRecoveryStorage,isLoanPixExternalId} from "./validraRecovery";

export const LOAN_PIX_ADMIN_FILTERS=["all","pending","settled","review","released"] as const;
export type LoanPixAdminFilter=typeof LOAN_PIX_ADMIN_FILTERS[number];
export type LoanPixAdminListInput={filter:LoanPixAdminFilter;purpose:"all"|"full"|"interest";search:string;page:number;pageSize:number};
type Category=Exclude<LoanPixAdminFilter,"all">;
const reviewCondition=sql`a.state='review' OR a.review_reason IN ('bank_activity_after_release','bank_activity_after_settlement')`;
const category=sql`CASE WHEN ${reviewCondition} THEN 'review'
  WHEN a.state='settled' AND a.paid_end_to_end_id IS NOT NULL AND a.provider_paid_at IS NOT NULL THEN 'settled'
  WHEN a.state='released' THEN 'released'
  WHEN a.state IN ('reserved','posting','pending','awaiting_settlement') THEN 'pending'
  ELSE 'review' END`;
const joins=sql`FROM loan_pix_attempts a
  LEFT JOIN loans l ON l.id=a.loan_id
  LEFT JOIN loanClients c ON c.id=l.clientId
  LEFT JOIN loanInstallments i ON i.id=a.installment_id AND i.loanId=a.loan_id
  LEFT JOIN loan_pix_recovery_jobs j ON j.external_id=a.external_id`;
async function rows(db:any,q:ReturnType<typeof sql>):Promise<any[]>{return (await db.execute(q))[0];}
function integer(value:unknown){const n=Number(value);if(!Number.isSafeInteger(n)||n<0)throw new Error("loan_pix_admin_invalid_integer");return n;}
const nullable=(v:unknown)=>v==null?null:String(v);
function date(v:unknown){return v instanceof Date?v.toISOString():nullable(v);}
function project(r:any){
  return {externalId:String(r.external_id),loanId:integer(r.loan_id),installmentId:integer(r.installment_id),
    installmentNumber:r.installment_number==null?null:integer(r.installment_number),customerId:integer(r.customer_id),
    currentClientName:nullable(r.current_client_name),installmentStatus:nullable(r.installment_status),
    purpose:r.purpose as "full"|"interest",amountCents:integer(r.amount_cents),state:String(r.state),
    category:r.category as Category,active:r.active_installment_id!=null,chargeId:nullable(r.charge_id),
    endToEndId:nullable(r.paid_end_to_end_id),providerPaidAt:nullable(r.provider_paid_at),reviewReason:nullable(r.review_reason),
    reservedAt:String(r.reserved_at),validUntil:String(r.valid_until),updatedAt:date(r.updated_at),
    recoveryFailures:r.failures==null?0:integer(r.failures),nextCheckAt:date(r.next_check_at)};
}
const columns=sql`a.external_id,a.loan_id,a.installment_id,a.customer_id,a.purpose,a.amount_cents,a.state,
  a.active_installment_id,a.charge_id,a.paid_end_to_end_id,a.provider_paid_at,a.review_reason,a.reserved_at,a.valid_until,a.updated_at,
  i.installmentNumber AS installment_number,i.status AS installment_status,c.name AS current_client_name,j.failures,j.next_check_at,
  ${category} AS category`;
export async function listAdminLoanPix(db:any,input:LoanPixAdminListInput){
  await ensureLoanPixRecoveryStorage(db);
  const {filter,purpose,page,pageSize}=input;
  if(!LOAN_PIX_ADMIN_FILTERS.includes(filter)||!["all","full","interest"].includes(purpose)||!Number.isSafeInteger(page)||
    page<1||page>10000||!Number.isSafeInteger(pageSize)||pageSize<1||pageSize>100||input.search.length>128)throw new Error("loan_pix_admin_invalid_filters");
  const search=input.search.trim();
  const conditions=[sql`1=1`];
  if(filter!=="all")conditions.push(sql`(${category})=${filter}`);
  if(purpose!=="all")conditions.push(sql`a.purpose=${purpose}`);
  if(search){
    // Exact reference or numeric ID; LOCATE treats wildcard characters literally.
    conditions.push(sql`(a.external_id=${search} OR a.charge_id=${search} OR a.paid_end_to_end_id=${search}
      OR CAST(a.loan_id AS CHAR)=${search} OR CAST(a.installment_id AS CHAR)=${search}
      OR LOCATE(${search},COALESCE(c.name,''))>0)`);
  }
  const where=sql.join(conditions,sql` AND `);
  const summary={pending:{count:0,amountCents:0},settled:{count:0,amountCents:0},review:{count:0,amountCents:0},released:{count:0,amountCents:0}};
  // Totals describe ALL attempts, not the current page or its filters.
  // Review and released amounts are original quotes, never receipts.
  for(const row of await rows(db,sql`SELECT ${category} AS category,COUNT(*) AS n,COALESCE(SUM(a.amount_cents),0) AS cents
    FROM loan_pix_attempts a GROUP BY category`)){
    const key=row.category as Category;
    if(!Object.hasOwn(summary,key))throw new Error("loan_pix_admin_unknown_category");
    summary[key]={count:integer(row.n),amountCents:integer(row.cents)};
  }
  const count=await rows(db,sql`SELECT COUNT(*) AS n ${joins} WHERE ${where}`);
  const pageRows=await rows(db,sql`SELECT ${columns} ${joins} WHERE ${where}
    ORDER BY a.created_at DESC,a.external_id DESC LIMIT ${pageSize} OFFSET ${(page-1)*pageSize}`);
  return {summary,total:integer(count[0].n),items:pageRows.map(project),page,pageSize};
}
export async function getAdminLoanPixDetail(db:any,externalId:string){
  if(!isLoanPixExternalId(externalId))throw new TRPCError({code:"BAD_REQUEST"});
  await ensureLoanPixRecoveryStorage(db);
  const [row]=await rows(db,sql`SELECT ${columns} ${joins} WHERE a.external_id=${externalId} LIMIT 1`);
  if(!row)throw new TRPCError({code:"NOT_FOUND"});
  const events=await rows(db,sql`SELECT event_id,event_type,received_at FROM loan_pix_webhook_inbox
    WHERE external_id=${externalId} ORDER BY received_at DESC,event_id DESC LIMIT 50`);
  const notices=await rows(db,sql`SELECT kind,state,attempts,next_attempt_at,accepted_at FROM loan_pix_notices
    WHERE external_id=${externalId} ORDER BY kind`);
  return {attempt:project(row),events:events.map(e=>({id:String(e.event_id),type:String(e.event_type),receivedAt:date(e.received_at)})),
    notices:notices.map(n=>({kind:String(n.kind),state:String(n.state),attempts:integer(n.attempts),nextAttemptAt:date(n.next_attempt_at),acceptedAt:date(n.accepted_at)}))};
}
export async function requestAdminLoanPixRecheck(db:any,externalId:string,actor:string){
  if(!isLoanPixExternalId(externalId))throw new TRPCError({code:"BAD_REQUEST"});
  await ensureLoanPixRecoveryStorage(db);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS loan_pix_admin_checks (
    id BIGINT AUTO_INCREMENT PRIMARY KEY, external_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    actor VARCHAR(100) NOT NULL, requested_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX idx_loan_pix_admin_checks(external_id,requested_at)
  ) ENGINE=InnoDB`);
  return db.transaction(async(tx:any)=>{
    const [row]=await rows(tx,sql`SELECT state,charge_id FROM loan_pix_attempts WHERE external_id=${externalId} FOR UPDATE`);
    if(!row)throw new TRPCError({code:"NOT_FOUND"});
    if(row.state==="reserved"||(row.state==="released"&&!row.charge_id))throw new TRPCError({code:"PRECONDITION_FAILED",message:"Não existe cobrança bancária para consultar."});
    const previous=await rows(tx,sql`SELECT id FROM loan_pix_admin_checks WHERE external_id=${externalId}
      AND requested_at>DATE_SUB(NOW(3),INTERVAL 30 SECOND) LIMIT 1`);
    if(previous.length)return {queued:false,reason:"recent" as const};
    await tx.execute(sql`INSERT INTO loan_pix_admin_checks (external_id,actor) VALUES (${externalId},${actor.slice(0,100)})`);
    await tx.execute(sql`INSERT INTO loan_pix_recovery_jobs(external_id) VALUES(${externalId})
      ON DUPLICATE KEY UPDATE generation=generation+1,next_check_at=NOW(3)`);
    return {queued:true,reason:"queued" as const};
  });
}
type Reader=Pick<ValidraPayClient,"getCharge"|"getChargeByExternalId">;
/** Read-only bank observation; no financial or attempt-state writes. */
export async function inspectAdminLoanPixBank(db:any,externalId:string,provider:Reader){
  if(!isLoanPixExternalId(externalId))throw new TRPCError({code:"BAD_REQUEST"});
  const a=await readLoanPixAttempt(db,externalId);
  if(a.state==="reserved"||(a.state==="released"&&!a.chargeId))throw new TRPCError({code:"PRECONDITION_FAILED",message:"Não existe cobrança bancária para consultar."});
  const binding={externalId,amountCents:a.quote.amountCents};
  const charge=a.chargeId?await provider.getCharge({...binding,chargeId:a.chargeId}):await provider.getChargeByExternalId(binding);
  if(charge.external_id!==externalId||charge.amount!==validraAmount(a.quote.amountCents)||(a.chargeId&&charge.id!==a.chargeId)){
    throw new TRPCError({code:"CONFLICT",message:"A referência ou o valor bancário diverge do registro. Não foi realizada nenhuma baixa."});
  }
  const checkedAt=new Date();
  const assessment=assessLoanPixCharge(a,charge,checkedAt);
  return {checkedAt:checkedAt.toISOString(),status:charge.status,chargeId:charge.id,amount:charge.amount,
    paymentAmount:charge.payment?.amount??null,paidAt:charge.payment?.paid_at??null,endToEndId:charge.payment?.end_to_end_id??null,
    refundedAmount:charge.amount_refunded,expiresAt:charge.expires_at,assessment:assessment.state,reason:assessment.reason};
}
