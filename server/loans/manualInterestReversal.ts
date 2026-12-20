import {createHash} from "node:crypto";
import {TRPCError} from "@trpc/server";
import {sql} from "drizzle-orm";
const fail=()=>new TRPCError({code:"PRECONDITION_FAILED",message:"Renovação sem vínculo financeiro inequívoco ou com alterações posteriores. Preserve o histórico e solicite conciliação ao ADM."});
async function rows(db:any,q:ReturnType<typeof sql>):Promise<any[]>{return (await db.execute(q))[0];}
function id(value:unknown){const n=Number(value);if(!Number.isSafeInteger(n)||n<=0)throw fail();return n;}
export async function ensureManualInterestJournal(db:any){
  await db.execute(sql`CREATE TABLE IF NOT EXISTS loan_manual_interest_journal (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,loan_id INT NOT NULL,source_id INT NOT NULL,renewal_id INT NOT NULL UNIQUE,
    sale_id INT NOT NULL UNIQUE,amount_cents BIGINT NOT NULL,before_json TEXT NOT NULL,after_hash CHAR(64) NOT NULL,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),reversed_at DATETIME(3),reversed_by VARCHAR(100),
    INDEX idx_manual_interest_source(loan_id,source_id,reversed_at)
  ) ENGINE=InnoDB`);
}
async function contractHash(tx:any,loanId:number){
  const loan=await rows(tx,sql`SELECT id,clientId,status,dueDate,interestOnlyCount,amount,interestRate,installments,paymentType,interestOnlyEnabled FROM loans WHERE id=${loanId}`);
  const installments=await rows(tx,sql`SELECT id,installmentNumber,dueDate,amount,originalAmount,feeApplied,status,paidAt,paidBy,paidAmount,proofUrl,proofSentAt,notes FROM loanInstallments WHERE loanId=${loanId} ORDER BY id`);
  return createHash("sha256").update(JSON.stringify([loan,installments])).digest("hex");
}
/** All operations below use the already locked contract transaction. */
export async function recordManualInterestRenewal(tx:any,input:{loan:any;source:any;renewalId:number;saleId:number;amountCents:number}){
  const loanId=id(input.loan.id),sourceId=id(input.source.id),renewalId=id(input.renewalId),saleId=id(input.saleId);
  if(!Number.isSafeInteger(input.amountCents)||input.amountCents<0)throw fail();
  const before={loanStatus:input.loan.status,dueDate:input.loan.dueDate,interestOnlyCount:input.loan.interestOnlyCount,
    paidAt:input.source.paidAt??null,paidBy:input.source.paidBy??null,paidAmount:input.source.paidAmount??null,sourceStatus:input.source.status==="em_analise"?"em_analise":"pendente"};
  await tx.execute(sql`INSERT INTO loan_manual_interest_journal(loan_id,source_id,renewal_id,sale_id,amount_cents,before_json,after_hash)
    VALUES(${loanId},${sourceId},${renewalId},${saleId},${input.amountCents},${JSON.stringify(before)},${await contractHash(tx,loanId)})`);
}
export async function reverseLinkedManualInterest(tx:any,loanId:number,sourceId:number,actor:string){
  const history=await rows(tx,sql`SELECT * FROM loan_manual_interest_journal WHERE loan_id=${loanId} AND source_id=${sourceId} AND reversed_at IS NULL FOR UPDATE`);
  if(history.length!==1)throw fail(); // Legacy renewals are never guessed or backfilled.
  const j=history[0];
  if(await contractHash(tx,loanId)!==j.after_hash)throw fail();
  const source=(await rows(tx,sql`SELECT * FROM loanInstallments WHERE id=${sourceId} AND loanId=${loanId} FOR UPDATE`))[0];
  const renewal=(await rows(tx,sql`SELECT * FROM loanInstallments WHERE id=${j.renewal_id} AND loanId=${loanId} FOR UPDATE`))[0];
  const sale=(await rows(tx,sql`SELECT * FROM financialSales WHERE id=${j.sale_id} FOR UPDATE`))[0];
  if(!source||source.status!=="pago_juros"||source.paidBy==="ValidraPay"||!renewal||renewal.status!=="pendente"||
    renewal.paidAt||renewal.paidBy||Number(renewal.paidAmount||0)!==0||renewal.proofUrl||renewal.proofSentAt||
    !sale||sale.status!=="pago"||Number(sale.saleValue)!==Number(j.amount_cents)||
    Math.round(Number(source.paidAmount)*100)!==Number(j.amount_cents))throw fail();
  const proofs=await rows(tx,sql`SELECT id FROM installmentProofs WHERE installmentId IN (${sourceId},${j.renewal_id}) LIMIT 1`);
  if(proofs.length)throw fail();
  const before=JSON.parse(String(j.before_json));
  if(!["pendente","aprovado","aguardando_pagamento","em_analise"].includes(before.loanStatus))throw fail();
  const note=" | Reversão administrativa vinculada #"+j.id+" por "+actor.slice(0,100);
  await tx.execute(sql`UPDATE financialSales SET status='cancelado',notes=CONCAT(COALESCE(notes,''),${note}) WHERE id=${j.sale_id}`);
  await tx.execute(sql`UPDATE loanInstallments SET status=${before.sourceStatus==="em_analise"?"em_analise":"pendente"},paidAt=${before.paidAt?new Date(before.paidAt):null},
    paidBy=${before.paidBy},paidAmount=${before.paidAmount},notes=CONCAT(COALESCE(notes,''),${note}) WHERE id=${sourceId}`);
  // Only the exact unused successor created by this recorded operation is removed.
  const [deleted]=await tx.execute(sql`DELETE FROM loanInstallments WHERE id=${j.renewal_id} AND loanId=${loanId} AND status='pendente'`);
  if(Number(deleted.affectedRows)!==1)throw fail();
  const due=typeof before.dueDate==="string"?before.dueDate.slice(0,10):before.dueDate;
  await tx.execute(sql`UPDATE loans SET status=${before.loanStatus},dueDate=${due},interestOnlyCount=${before.interestOnlyCount} WHERE id=${loanId}`);
  await tx.execute(sql`UPDATE loan_manual_interest_journal SET reversed_at=NOW(3),reversed_by=${actor.slice(0,100)} WHERE id=${j.id}`);
  return {ok:true};
}
