import {createHash} from "node:crypto";
import {financeLocalDay,type FinanceMonitorEvent} from "../shared/validraFinanceMonitor";
import type {FinanceSnapshot} from "../shared/validraFinanceView";
import type {MonthlyRevenue} from "../shared/validraFinanceMonthly";
export type MonitorState={
  threshold:boolean|null; issue:string|null; historyAt:number|null;
  history:Array<{id:string;status:string}>; monthKey:string|null; count:number|null;
  lastCheckAt:number|null; lastSuccessfulAt:number|null;
  executionPausedAboveMinimum?:boolean;
};
export const emptyMonitorState=():MonitorState=>({threshold:null,issue:null,historyAt:null,history:[],monthKey:null,count:null,lastCheckAt:null,lastSuccessfulAt:null});
export type NewEvent=Omit<FinanceMonitorEvent,"emailState"> & {email:boolean};
// Read-only observation, never authority to initiate a payout.
export type MonitorExecutionStatus={paused:boolean;minimumCents:number};
const brl=(v:number)=>new Intl.NumberFormat("pt-BR",{style:"currency",currency:"BRL"}).format(v/100);
const id=(value:string)=>createHash("sha256").update(value).digest("hex");
const labels:Record<string,string>={processing:"Em processamento",pending_approval:"Aguardando aprovação",settled:"Liquidado",rejected:"Recusado",failed:"Falhou",cancelled:"Cancelado",refunded_by_recipient:"Devolvido",partially_refunded_by_recipient:"Devolução parcial",unknown:"Em revisão"};
export function planFinanceMonitor(previous:MonitorState,snapshot:FinanceSnapshot,monthly:MonthlyRevenue|null,now:number,execution:MonitorExecutionStatus|null=null){
  const state={...previous,lastCheckAt:now};
  const events:NewEvent[]=[];
  const emit=(kind:NewEvent["kind"],key:string,message:string,email=true)=>events.push({id:id(key),kind,message,email,occurredAt:new Date(now).toISOString()});
  const age=now-Date.parse(snapshot.balance?.reportedAt??"");
  const available=snapshot.balance&&Number.isFinite(age)&&age>=-5000&&age<=120000?snapshot.balance.availableCents:null;
  const monthFresh=monthly?.grossCents!=null&&monthly.paymentCount!=null&&monthly.issue===null&&
    Math.abs(now-Date.parse(monthly.checkedAt))<=360000&&monthly.monthKey===financeLocalDay(now).slice(0,7);
  const issue=[available===null?(snapshot.balanceIssue??"balance_stale"):null,snapshot.history===null?(snapshot.historyIssue??"history_unavailable"):null,monthFresh?null:(monthly?.issue??"monthly_unavailable")].filter(Boolean).join(",");
  if(issue){
    if(previous.issue!==issue)emit("failure","failure:"+issue+":"+now,"Consulta financeira incompleta. Confira o painel e as permissões; não há envio automático.");
    state.issue=issue;
  }else{
    if(previous.issue)emit("recovered","recovered:"+now,"As consultas financeiras voltaram a funcionar.");
    state.issue=null;state.lastSuccessfulAt=now;
  }
  if(available!==null){
    const reached=available>=snapshot.thresholdCents;
    if(reached&&previous.threshold!==true)emit("threshold","threshold:"+now,"Disponibilidade para solicitar Pix atingiu "+brl(snapshot.thresholdCents)+". Leitura: "+brl(available)+". Nenhum Pix iniciado.");
    state.threshold=reached;
  }
  // Old persisted monitor states may lack this field. Keep the episode across
  // restarts and uncertain reads, and rearm only on a confirmed recovery.
  if(execution&&Number.isSafeInteger(execution.minimumCents)&&execution.minimumCents>=550&&execution.minimumCents<=300000){
    if(!execution.paused)state.executionPausedAboveMinimum=false;
    else if(available!==null&&Number.isSafeInteger(available)&&available>=0){
      const reached=available>=execution.minimumCents;
      if(reached&&previous.executionPausedAboveMinimum!==true)emit("execution_paused","execution-paused:"+now,"A rotina de saque Pix está pausada ou desativada, com disponibilidade de "+brl(available)+" e mínimo configurado de "+brl(execution.minimumCents)+". Confira Execução Pix no H2 Finance. Este aviso não inicia nenhum Pix.");
      state.executionPausedAboveMinimum=reached;
    }
  }
  if(snapshot.history!==null){
    const historyAt=Date.parse(snapshot.checkedAt);
    if(Number.isFinite(historyAt)&&historyAt>=0&&historyAt<=now+5000&&(previous.historyAt===null||historyAt>previous.historyAt)){
      const old=new Map(previous.history.map(p=>[p.id,p.status]));
      // First healthy page is a baseline, not a notification replay.
      if(previous.historyAt!==null){
        if(snapshot.moreHistory&&old.size>0&&!snapshot.history.some(p=>old.has(p.id)))
          emit("history_gap","history-gap:"+historyAt,"Histórico recente mudou sem sobreposição. Alguns eventos podem não ter sido vistos; confira o extrato oficial.");
        for(const p of snapshot.history){
          const changed=Date.parse(p.updatedAt);
          if(!Number.isFinite(changed)||changed>now+5000||old.get(p.id)===p.status)continue;
          if(!old.has(p.id)&&changed<=previous.historyAt-120000)continue;
          emit("payout","payout:"+p.id+":"+p.status,"Pix "+labels[p.status].toLowerCase()+": "+brl(p.amountCents)+"; tarifa de envio informada: "+brl(p.feeCents)+".");
        }
      }
      state.historyAt=historyAt;state.history=snapshot.history.map(p=>({id:p.id,status:p.status}));
    }
  }
  if(monthFresh&&monthly){
    if(previous.monthKey===monthly.monthKey&&previous.count!==null&&monthly.paymentCount!>previous.count)
      emit("receipts","receipts:"+monthly.monthKey+":"+monthly.paymentCount,"Apuração mensal atualizada: "+(monthly.paymentCount!-previous.count)+" cobrança(s) confirmada(s) a mais. Faturamento bruto no mês: "+brl(monthly.grossCents!)+".",false);
    state.monthKey=monthly.monthKey;state.count=monthly.paymentCount;
  }
  const local=new Date(now-3*3600_000),day=financeLocalDay(now);
  // Partial daily report, idempotent by Brasília date.
  if(local.getUTCHours()>=20&&monthFresh&&monthly&&monthly.daily?.date===day&&available!==null&&snapshot.history!==null){
    emit("daily","daily:"+day,"Resumo diário parcial ("+day.split("-").reverse().join("/")+", horário de Brasília): "+monthly.daily.paymentCount+" cobranças, "+brl(monthly.daily.grossCents)+" bruto hoje; "+brl(monthly.grossCents!)+" bruto no mês; disponibilidade para solicitar Pix "+brl(available)+".");
  }
  return {state,events};
}
