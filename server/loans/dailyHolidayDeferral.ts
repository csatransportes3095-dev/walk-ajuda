import {createHash} from "node:crypto";
import {TRPCError} from "@trpc/server";
import {sql} from "drizzle-orm";
import {ensureLoanPixAttemptStorage,saoPauloLoanClock} from "./validraPayments";

type LoanRow={id:number;clientId:number;clientName:string;paymentType:string;status:string;pixSentAt:unknown;workDays:string;dueDate:string};
type InstallmentRow={id:number;loanId:number;installmentNumber:number;dueDate:string;status:string;amount:unknown;originalAmount?:unknown;feeApplied?:unknown;paidAmount?:unknown;paidAt?:unknown;paidBy?:unknown;proofUrl?:unknown;proofSentAt?:unknown;lateFeeAdminOverrideActive?:unknown;lateFeeAdminOverride?:unknown;hasProofHistory?:unknown;hasPixHistory?:unknown};
type DeferralRow={loanId:number;clientName:string;installmentId:number;installmentNumber:number;amount:string;oldDate:string;newDate:string;oldFinalDate:string;newFinalDate:string};
type BlockedRow={loanId:number;clientName:string;installmentId:number;installmentNumber:number;reason:string};
export type DailyHolidayPreview={date:string;eligible:DeferralRow[];blocked:BlockedRow[];totalCents:number;signature:string};
const rows=async(db:any,q:ReturnType<typeof sql>):Promise<any[]>=>{const [result]=await db.execute(q);return result;};
const conflict=(message:string)=>new TRPCError({code:"CONFLICT",message});
const bad=(message:string)=>new TRPCError({code:"BAD_REQUEST",message});

function civil(value:unknown):string|null{
 const raw=value instanceof Date?value.toISOString().slice(0,10):String(value??"");
 if(!/^\d{4}-\d{2}-\d{2}$/.test(raw))return null;
 const date=new Date(raw+"T12:00:00Z");
 return Number.isFinite(date.getTime())&&date.toISOString().slice(0,10)===raw?raw:null;
}
function checkDate(date:string,now:Date){
 const clock=saoPauloLoanClock(now);
 if(!civil(date)||date<clock.today)throw bad("Escolha uma data válida de hoje em diante, no horário de Brasília.");
 if(date===clock.today&&clock.hour>=18)throw bad("Para pular o vencimento de hoje, faça a operação antes das 18h. Datas futuras continuam disponíveis.");
}
export function nextDailyHolidayWorkday(date:string,workDays:string):string{
 if(!civil(date)||!["seg_sab","seg_dom","custom"].includes(workDays))throw bad("Calendário diário inválido.");
 const d=new Date(date+"T12:00:00Z");
 do{d.setUTCDate(d.getUTCDate()+1);}while(workDays==="seg_sab"&&d.getUTCDay()===0);
 const next=d.toISOString().slice(0,10);
 if(!civil(next))throw bad("Vencimento final fora do intervalo válido.");
 return next;
}
function activeDaily(loan:LoanRow){
 return loan.paymentType==="diario"&&["aprovado","aguardando_pagamento","em_analise","atrasado"].includes(loan.status)&&!(loan.status==="aprovado"&&!loan.pixSentAt);
}
function moneyCents(value:unknown):number|null{
 if(value===null||value===undefined||String(value).trim()==="")return null;
 const num=Number(value),cents=Math.round(num*100);
 return Number.isFinite(num)&&Number.isSafeInteger(cents)&&cents>=0?cents:null;
}
function reason(row:InstallmentRow):string|null{
 if(row.status!=="pendente")return "Parcela não está pendente (pagamento, análise ou atraso).";
 if(row.proofUrl||row.proofSentAt||row.paidAt||row.paidBy||Number(row.paidAmount||0)!==0||Number(row.hasProofHistory||0)!==0)return "Possui comprovante ou histórico de pagamento.";
 if(Number(row.hasPixHistory||0)!==0)return "Possui PIX bancário vinculado; preserve a conciliação.";
 const amount=moneyCents(row.amount),original=row.originalAmount==null?amount:moneyCents(row.originalAmount);
 if(amount===null||amount<=0||original!==amount||Number(row.feeApplied||0)!==0||Number(row.lateFeeAdminOverrideActive||0)!==0||Number(row.lateFeeAdminOverride||0)!==0)return "Possui taxa, isenção manual ou valor que exige conferência.";
 return null;
}
export function planDailyHolidayDeferral(date:string,loans:LoanRow[],installments:InstallmentRow[]):DailyHolidayPreview{
 if(!civil(date))throw bad("Data inválida.");
 const eligible:DeferralRow[]=[],blocked:BlockedRow[]=[];
 const grouped=new Map<number,InstallmentRow[]>();
 for(const inst of installments){const id=Number(inst.loanId);const group=grouped.get(id)||[];group.push(inst);grouped.set(id,group);}
 for(const loan of [...loans].sort((a,b)=>Number(a.id)-Number(b.id))){
  const id=Number(loan.id),schedule=grouped.get(id)||[];
  const targets=schedule.filter(i=>civil(i.dueDate)===date).sort((a,b)=>Number(a.installmentNumber)-Number(b.installmentNumber)||Number(a.id)-Number(b.id));
  if(!targets.length)continue;
  const dates=schedule.map(i=>civil(i.dueDate)),final=civil(loan.dueDate);
  const valid=activeDaily(loan)&&["seg_sab","seg_dom","custom"].includes(loan.workDays)&&final!==null&&dates.every(d=>d!==null);
  let cursor=valid?[final!,...(dates as string[])].sort().at(-1)!:date;
  const changes:Omit<DeferralRow,"newFinalDate">[]=[];
  for(const inst of targets){
   const identity={loanId:id,clientName:String(loan.clientName||"Cliente #"+loan.clientId),installmentId:Number(inst.id),installmentNumber:Number(inst.installmentNumber)};
   const why=valid?reason(inst):"Contrato ou calendário diário não está disponível para alteração.";
   if(why){blocked.push({...identity,reason:why});continue;}
   cursor=nextDailyHolidayWorkday(cursor,loan.workDays);
   changes.push({...identity,amount:(moneyCents(inst.amount)!/100).toFixed(2),oldDate:date,newDate:cursor,oldFinalDate:final!});
  }
  eligible.push(...changes.map(row=>({...row,newFinalDate:cursor})));
 }
 const totalCents=eligible.reduce((sum,r)=>sum+moneyCents(r.amount)!,0);
 const signature=createHash("sha256").update(JSON.stringify({date,eligible,blocked,totalCents})).digest("hex");
 return {date,eligible,blocked,totalCents,signature};
}
async function readPlan(db:any,date:string,lock:boolean){
 const candidates=await rows(db,sql`SELECT DISTINCT l.id FROM loans l JOIN loanInstallments i ON i.loanId=l.id
   WHERE l.paymentType='diario' AND l.status IN ('aprovado','aguardando_pagamento','em_analise','atrasado')
   AND NOT (l.status='aprovado' AND l.pixSentAt IS NULL) AND i.dueDate=${date} ORDER BY l.id`);
 const ids=candidates.map(r=>Number(r.id));
 if(!ids.length)return planDailyHolidayDeferral(date,[],[]);
 const inIds=sql.join(ids.map(id=>sql`${id}`),sql`,`);
 const locking=lock?sql` FOR UPDATE`:sql``;
 const loanRows=await rows(db,sql`SELECT id,clientId,paymentType,status,pixSentAt,workDays,DATE_FORMAT(dueDate,'%Y-%m-%d') AS dueDate
   FROM loans WHERE id IN (${inIds}) ORDER BY id${locking}`);
 const clientIds=[...new Set(loanRows.map(l=>Number(l.clientId)))];
 const clients=clientIds.length?await rows(db,sql`SELECT id,name FROM loanClients WHERE id IN (${sql.join(clientIds.map(id=>sql`${id}`),sql`,`)})`):[];
 const names=new Map(clients.map(c=>[Number(c.id),String(c.name||"")]));
 const inst=await rows(db,sql`SELECT i.id,i.loanId,i.installmentNumber,i.dueDate,i.status,i.amount,i.originalAmount,i.feeApplied,
    i.paidAmount,i.paidAt,i.paidBy,i.proofUrl,i.proofSentAt,i.lateFeeAdminOverrideActive,i.lateFeeAdminOverride,
    EXISTS(SELECT 1 FROM installmentProofs p WHERE p.installmentId=i.id) AS hasProofHistory,
    EXISTS(SELECT 1 FROM loan_pix_attempts p WHERE p.installment_id=i.id) AS hasPixHistory
   FROM loanInstallments i WHERE i.loanId IN (${inIds}) ORDER BY i.loanId,i.id${locking}`);
 return planDailyHolidayDeferral(date,loanRows.map(l=>({...l,clientName:names.get(Number(l.clientId))||""})),inst);
}
export async function previewDailyHolidayDeferral(db:any,date:string,now=new Date()):Promise<DailyHolidayPreview>{
 if(!db)throw new TRPCError({code:"PRECONDITION_FAILED",message:"Banco indisponível."});
 checkDate(date,now);
 await ensureLoanPixAttemptStorage(db);
 return readPlan(db,date,false);
}
export async function applyDailyHolidayDeferral(db:any,date:string,signature:string,actor:string,clock=()=>new Date()):Promise<{ok:true;count:number;totalCents:number;date:string}>{
 if(!db)throw new TRPCError({code:"PRECONDITION_FAILED",message:"Banco indisponível."});
 checkDate(date,clock());
 if(!/^[a-f0-9]{64}$/.test(signature))throw bad("Faça uma prévia antes de confirmar.");
 await ensureLoanPixAttemptStorage(db);
 await db.execute(sql`CREATE TABLE IF NOT EXISTS loan_daily_holiday_deferrals (
   id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,loan_id INT NOT NULL,installment_id INT NOT NULL,
   old_due_date VARCHAR(10) NOT NULL,new_due_date VARCHAR(10) NOT NULL,
   old_contract_due_date VARCHAR(10) NOT NULL,new_contract_due_date VARCHAR(10) NOT NULL,
   amount DECIMAL(10,2) NOT NULL,actor VARCHAR(100) NOT NULL,
   created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
   INDEX idx_daily_holiday_loan (loan_id,installment_id)
 ) ENGINE=InnoDB`);
 return db.transaction(async(tx:any)=>{
  checkDate(date,clock());
  const plan=await readPlan(tx,date,true);
  if(plan.signature!==signature)throw conflict("A lista de parcelas mudou. Atualize a prévia antes de confirmar.");
  if(!plan.eligible.length)throw bad("Não há parcelas elegíveis para pular nesta data.");
  checkDate(date,clock());
  const finalDates=new Map<number,string>();
  for(const row of plan.eligible){
   const [result]=await tx.execute(sql`UPDATE loanInstallments SET dueDate=${row.newDate}
      WHERE id=${row.installmentId} AND loanId=${row.loanId} AND dueDate=${row.oldDate} AND status='pendente'`);
   if(Number(result?.affectedRows||0)!==1)throw conflict("Uma parcela foi alterada. Nenhum vencimento desta operação foi salvo.");
   await tx.execute(sql`INSERT INTO loan_daily_holiday_deferrals
      (loan_id,installment_id,old_due_date,new_due_date,old_contract_due_date,new_contract_due_date,amount,actor)
      VALUES(${row.loanId},${row.installmentId},${row.oldDate},${row.newDate},${row.oldFinalDate},${row.newFinalDate},${row.amount},${actor.slice(0,100)})`);
   finalDates.set(row.loanId,row.newFinalDate);
  }
  for(const [loanId,last] of finalDates)await tx.execute(sql`UPDATE loans SET dueDate=${last} WHERE id=${loanId}`);
  return {ok:true as const,count:plan.eligible.length,totalCents:plan.totalCents,date};
 },{isolationLevel:"read committed"});
}
