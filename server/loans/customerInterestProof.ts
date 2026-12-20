import {createHash,randomUUID} from "node:crypto";
import {TRPCError} from "@trpc/server";
import {sql} from "drizzle-orm";
import {quoteLoanPix,saoPauloLoanClock,buildLoanPixReservation,type LoanPixQuote} from "./validraPayments";
import {claimLoanPaymentReference,loanPaymentReferenceHash} from "./adminLoanOperations";
import {isCustomerInterestProof,readCustomerInterestProof} from "../../shared/loanInterestProof";

const invalid=()=>new TRPCError({code:"CONFLICT",message:"A cotação ou o comprovante de juros mudou. Confira o recebimento no ADM."});
const hash=(value:string)=>createHash("sha256").update(value).digest("hex");
const fingerprint=(q:LoanPixQuote)=>hash(JSON.stringify(q));
function quoteInput(loan:any,installment:any){
  return {customerId:Number(loan.clientId),loan,installment,purpose:"interest" as const,clientLateFeeDisabled:false};
}
export function customerInterestOffer(loan:any,installment:any,now:Date,automatic:boolean):number|null {
  if(installment.proofUrl||installment.proofSentAt)return null;
  try {
    const input=quoteInput(loan,installment);
    const q=automatic?buildLoanPixReservation(input,now).quote:quoteLoanPix(input,now);
    return q.amountCents>0?q.amountCents:null;
  }catch{return null;}
}
export function customerInterestProofQuote(loan:any,installment:any,now:Date,expectedCents:number|undefined) {
  if(installment.proofUrl||installment.proofSentAt)throw invalid();
  const q=quoteLoanPix(quoteInput(loan,installment),now);
  if(q.amountCents!==expectedCents||q.amountCents<=0)throw invalid();
  return q;
}
export function customerInterestProofKey(q:LoanPixQuote,now:Date,extension:string) {
  if(!/^(jpg|png|webp|pdf)$/.test(extension))throw invalid();
  return "loan-interest-proofs/v1/"+q.customerId+"/"+q.loanId+"/"+q.installmentId+"/"+
    q.amountCents+"-"+saoPauloLoanClock(now).today+"-"+randomUUID()+"."+extension;
}
export function verifyCustomerInterestProof(loan:any,installment:any,expectedUrl:string|undefined,expectedCents:number|undefined) {
  const marker=readCustomerInterestProof(installment.proofUrl);
  if(!marker||installment.status!=="em_analise"||!installment.proofSentAt||
    expectedUrl!==installment.proofUrl||expectedCents!==marker.amountCents||
    marker.clientId!==Number(loan.clientId)||marker.loanId!==Number(loan.id)||marker.installmentId!==Number(installment.id))throw invalid();
  // Already submitted proofs stay reviewable if new offers are disabled.
  const q=quoteLoanPix(quoteInput({...loan,interestOnlyEnabled:1},{...installment,status:"pendente",proofSentAt:null}),
    new Date(marker.quoteDate+"T15:00:00Z"));
  if(q.amountCents!==marker.amountCents)throw invalid();
  return {q,marker};
}
export async function ensureCustomerInterestProofStorage(db:any) {
  await db.execute(sql`CREATE TABLE IF NOT EXISTS loan_customer_interest_proofs (
    proof_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    installment_id INT NOT NULL, loan_id INT NOT NULL, amount_cents BIGINT NOT NULL,
    quote_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    bank_reference_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    KEY ix_customer_interest_installment(installment_id)
  ) ENGINE=InnoDB`);
}
/** Called only inside the existing contract/installment transaction. */
export async function recordCustomerInterestProof(tx:any,url:string,q:LoanPixQuote) {
  await tx.execute(sql`INSERT INTO loan_customer_interest_proofs(proof_hash,installment_id,loan_id,amount_cents,quote_hash)
    VALUES(${hash(url)},${q.installmentId},${q.loanId},${q.amountCents},${fingerprint(q)})`);
}
export async function assertRecordedCustomerInterestProof(tx:any,url:string,q:LoanPixQuote) {
  const [rows]=await tx.execute(sql`SELECT amount_cents,quote_hash,bank_reference_hash FROM loan_customer_interest_proofs
    WHERE proof_hash=${hash(url)} AND installment_id=${q.installmentId} AND loan_id=${q.loanId} FOR UPDATE`);
  if(rows.length!==1||Number(rows[0].amount_cents)!==q.amountCents||rows[0].quote_hash!==fingerprint(q))throw invalid();
  return rows[0];
}
/** The ADM verifies the bank receipt, not just the image. Same shared uniqueness as bank settlement. */
export async function claimCustomerInterestReceipt(tx:any,url:string,q:LoanPixQuote,reference:string) {
  const row=await assertRecordedCustomerInterestProof(tx,url,q);
  const normalized=reference.normalize("NFKC").trim().toUpperCase().replace(/\s+/g,"");
  if(normalized.length<6||normalized.length>128)throw invalid();
  const digest=loanPaymentReferenceHash(normalized);
  if(row.bank_reference_hash&&row.bank_reference_hash!==digest)throw invalid();
  const [bank]=await tx.execute(sql`SELECT external_id FROM loan_pix_attempts WHERE UPPER(paid_end_to_end_id)=${normalized} LIMIT 1`);
  if(bank.length||!await claimLoanPaymentReference(tx,normalized,"external","interest-proof:"+q.installmentId))throw invalid();
  await tx.execute(sql`UPDATE loan_customer_interest_proofs SET bank_reference_hash=${digest} WHERE proof_hash=${hash(url)}`);
}
export function assertNotCustomerInterestProof(installment:any) {
  if(isCustomerInterestProof(installment.proofUrl))throw new TRPCError({code:"CONFLICT",message:"Este comprovante é de juros. Use a aprovação de juros; não quite o valor integral."});
}
export function interestProofFileExtension(content:Buffer,mime:string):string {
  if(content.length===0||content.length>16*1024*1024)throw new TRPCError({code:"BAD_REQUEST",message:"Comprovante inválido ou maior que 16 MB."});
  if(mime==="image/jpeg"&&content.subarray(0,3).equals(Buffer.from([255,216,255])))return "jpg";
  if(mime==="image/png"&&content.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return "png";
  if(mime==="image/webp"&&content.subarray(0,4).toString()==="RIFF"&&content.subarray(8,12).toString()==="WEBP")return "webp";
  if(mime==="application/pdf"&&content.subarray(0,5).toString()==="%PDF-")return "pdf";
  throw new TRPCError({code:"BAD_REQUEST",message:"Envie um comprovante JPG, PNG, WEBP ou PDF válido."});
}
