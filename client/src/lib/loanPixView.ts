export type LoanPixPurpose = "full" | "interest";
export type LoanPixState = "reserved" | "posting" | "pending" | "awaiting_settlement" | "review" | "settled" | "released";
export type LoanPixViewAttempt = { externalId:string; purpose:LoanPixPurpose; amountCents:number; state:LoanPixState; active:boolean };
export type LoanPixViewStatus = { mode:"manual"|"automatic"; serverNow:string; installmentStatus:string; settled:boolean;
  quotes:{full:number|null;interest:number|null};quoteWindowBlocked?:{full:boolean;interest:boolean};canResume:boolean;attempt:LoanPixViewAttempt|null };
export type LoanPixViewCharge = { externalId:string; purpose:LoanPixPurpose; status:LoanPixState;
  amountCents:number; pixCopyPaste:string|null; expiresAt:string|null; serverNow:string };
export function loanPixRemainingSeconds(expiresAt:string|null, serverNow:string, elapsedMs:number) {
  const expiry=expiresAt?Date.parse(expiresAt):NaN;
  const base=Date.parse(serverNow);
  if (!Number.isFinite(expiry)||!Number.isFinite(base)||!Number.isFinite(elapsedMs)||elapsedMs<0) return 0;
  return Math.max(0,Math.floor((expiry-base-elapsedMs)/1000));
}
export function canCopyLoanPix(charge:LoanPixViewCharge|null,status:LoanPixViewStatus|undefined,seconds:number,queryFailed:boolean) {
  return !!charge && !!status && !queryFailed && seconds>0 && Number.isFinite(seconds) && !status.settled &&
    status.mode==="automatic" && status.canResume && charge.status==="pending" && !!charge.pixCopyPaste &&
    status.attempt?.active===true && status.attempt.state==="pending" &&
    status.attempt.externalId===charge.externalId && status.attempt.purpose===charge.purpose &&
    status.attempt.amountCents===charge.amountCents;
}
export function loanPixCanStart(status:LoanPixViewStatus|undefined,purpose:LoanPixPurpose) {
  return !!status && !status.settled && status.mode==="automatic" && !status.attempt?.active &&
    !status.quoteWindowBlocked?.[purpose] && typeof status.quotes[purpose]==="number" && status.quotes[purpose]!>0;
}
export function loanPixCanResume(status:LoanPixViewStatus|undefined) {
  return !!status && !status.settled && status.mode==="automatic" && status.canResume && status.attempt?.active===true &&
    ["reserved","posting","pending"].includes(status.attempt.state);
}
/** An effect may only recover an already-posted charge, never start a reserved one. */
export function loanPixCanAutoRecover(status:LoanPixViewStatus|undefined) {
  return loanPixCanResume(status) && ["posting","pending"].includes(status!.attempt!.state);
}
export function loanPixStatusText(status:LoanPixViewStatus|undefined) {
  if (!status) return "Consultando situação do pagamento";
  if (status.attempt?.state==="review") return "Recebimento em análise financeira";
  if (status.settled) return status.attempt?.state==="settled" ? "Pagamento confirmado pelo banco" : "Pagamento registrado";
  switch (status.attempt?.state) {
    case "reserved":case "posting": return "Preparando código PIX no banco";
    case "pending": return "Aguardando confirmação bancária";
    case "awaiting_settlement":return "Recebido pelo banco — concluindo a baixa";
    case "settled":return "Histórico bancário registrado — consulte o ADM";
    case "released":return "Cobrança anterior encerrada sem pagamento";
    default:return status.mode==="manual" ? "Modo manual ativo" : "Escolha a forma de pagamento";
  }
}

export type LoanPixResumeTarget={id:number;number:number;loanId:number;amountCents:number;purpose:LoanPixPurpose;state:"posting"|"pending"};
export function loanPixResumeTarget(targets:LoanPixResumeTarget[]){
  if(targets.length!==1)return null;
  const target=targets[0];
  return Number.isSafeInteger(target.id)&&target.id>0&&Number.isSafeInteger(target.number)&&target.number>0&&
    ["posting","pending"].includes(target.state)?target:null;
}
