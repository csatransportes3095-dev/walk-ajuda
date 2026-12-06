import {TRPCError} from "@trpc/server";
import {sql} from "drizzle-orm";
import {ensureLoanPixAttemptStorage,readActiveLoanPixAttempt} from "./validraPayments";
import {withLoanPaymentTransaction} from "./paymentSettlement";

const conflict=()=>new TRPCError({code:"CONFLICT",message:"Existe histórico de PIX bancário vinculado. Preserve os registros e consulte a conciliação antes de alterar este contrato."});
export async function withLoanProtectedContractMutation<T>(db:any,loanId:number,work:(tx:any)=>Promise<T>,scope:"history"|"active"="history"):Promise<T>{
  if(!db||!Number.isSafeInteger(loanId)||loanId<=0)throw new TRPCError({code:"BAD_REQUEST"});
  // Additive DDL outside the transaction. Do not depend on the activation flag:
  // existing bank references remain protected after a switch back to manual.
  await ensureLoanPixAttemptStorage(db);
  return db.transaction(async(tx:any)=>{
    const [loans]=await tx.execute(sql`SELECT id FROM loans WHERE id=${loanId} FOR UPDATE`);
    if(!loans.length)throw new TRPCError({code:"NOT_FOUND"});
    const [history]=await tx.execute(sql`SELECT external_id FROM loan_pix_attempts
      WHERE loan_id=${loanId} AND (${scope}='history' OR active_installment_id IS NOT NULL) LIMIT 1`);
    if(history.length)throw conflict();
    return work(tx);
  },{isolationLevel:"read committed"});
}
export async function withLoanProtectedInstallmentMutation<T>(db:any,installmentId:number,work:(tx:any)=>Promise<T>):Promise<T>{
  await ensureLoanPixAttemptStorage(db);
  return withLoanPaymentTransaction(db,installmentId,async(tx)=>{
    const [history]=await tx.execute(sql`SELECT external_id FROM loan_pix_attempts WHERE installment_id=${installmentId}
      AND (active_installment_id IS NOT NULL OR state IN ('settled','review') OR paid_end_to_end_id IS NOT NULL
        OR review_reason IN ('bank_activity_after_release','bank_activity_after_settlement')) LIMIT 1`);
    if(history.length)throw conflict();
    return work(tx);
  });
}
/** During an unresolved charge do not advance the stored fee past the bank's payment timestamp. */
export async function runLoanFeeUpdateUnlessPixActive<T>(db:any,installmentId:number,update:(tx:any)=>Promise<T>):Promise<T|null>{
  return withLoanPaymentTransaction(db,installmentId,async(tx)=>{
    if(await readActiveLoanPixAttempt(tx,installmentId))return null;
    return update(tx);
  });
}

/** Called while holding the same contract/installment locks used by PIX reservation.
 * Manual settlement remains available in either mode, but a bank payment that can
 * still settle must be reconciled before a competing payment is recorded.
 */
export async function assertNoUnresolvedLoanBankPayment(tx:any,installmentId:number):Promise<void>{
  const [pending]=await tx.execute(sql`SELECT external_id FROM loan_pix_attempts WHERE installment_id=${installmentId}
    AND (active_installment_id IS NOT NULL OR state IN ('reserved','posting','pending','awaiting_settlement','review')
      OR review_reason IN ('bank_activity_after_release','bank_activity_after_settlement')) LIMIT 1`);
  if(pending.length)throw new TRPCError({code:"CONFLICT",message:"Esta parcela possui PIX bancário em conciliação. Confira a cobrança no ADM antes de registrar outro pagamento."});
}
