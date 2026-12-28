import { ArrowDownLeft, ArrowUpRight, ChevronDown, Gauge, Target, CalendarDays, Wallet } from "lucide-react";
import type { driverMetrics, driverGoal, DriverPeriod, DriverRange } from "@shared/h2DriverCockpit";
type Props = {
  period: DriverPeriod; month: string; range: DriverRange;
  metrics: ReturnType<typeof driverMetrics>; goal: ReturnType<typeof driverGoal>;
  loading: boolean; failed: boolean;
  operationalFailed:boolean;operationalLoading:boolean;onRetryOperational:()=>void;
  onPeriod: (p:DriverPeriod)=>void; onMonth:(m:string)=>void;
  onRetry:()=>void;
};
const labels: Record<DriverPeriod,string>={day:"Hoje",week:"Semana",month:"Mês",year:"Ano"};
const money=(n:number|null)=>n===null?"—":n.toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
const date=(d:string)=>d.split("-").reverse().join("/");
export function H2DriverOverview({period,month,range,metrics,goal,loading,failed,operationalFailed,operationalLoading,onRetryOperational,onPeriod,onMonth,onRetry}:Props){
  const {revenue,costs,profit}=metrics;
  const ready=!loading&&!failed;
  const amount=(n:number|null)=>ready?money(n):"—";
  const detail=[["Líquido/km",metrics.profitPerKm],["Líquido/hora",metrics.profitPerHour],["Receita/km",metrics.revenuePerKm],["Ticket por corrida",metrics.ticket],["Custo por corrida",metrics.costPerRide]] as const;
  return <section aria-label="Visão financeira H2 Driver" data-testid="h2-driver-overview" className="rounded-2xl border border-slate-700/70 bg-[#101b29] p-4 sm:p-6">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><p className="text-xs font-semibold tracking-wide text-cyan-300">H2 Driver</p><h2 className="mt-1 text-xl font-bold text-white">Seu dinheiro, sob controle</h2></div>
      <label className="flex min-w-0 items-center gap-2 rounded-xl border border-slate-600 px-3 py-2 text-xs text-slate-300"><CalendarDays aria-hidden="true" className="size-4 shrink-0"/><span className="sr-only">Competência</span><input aria-label="Competência" type="month" value={month} onChange={e=>onMonth(e.target.value)} className="min-w-0 bg-transparent text-sm text-white"/></label>
    </div>
    <div className="mt-4 grid grid-cols-4 gap-1 rounded-xl bg-[#0a1320] p-1" aria-label="Período financeiro">
      {(Object.keys(labels) as DriverPeriod[]).map(key=><button key={key} type="button" aria-pressed={period===key} onClick={()=>onPeriod(key)} className={`min-h-11 rounded-lg px-1 text-sm font-semibold ${period===key?"bg-cyan-300 text-slate-950":"text-slate-300 hover:bg-white/5"}`}>{labels[key]}</button>)}
    </div>
    <p className="mt-2 text-xs text-slate-400">{range.start===range.end?date(range.start):date(range.start)+" a "+date(range.end)}</p>
    <div className="mt-4 rounded-xl border border-slate-700 bg-[#0a1320] p-4" aria-live="polite">
      <p className="flex items-center gap-2 text-xs font-medium text-slate-300"><Wallet aria-hidden="true" className="size-4"/> Saldo dos lançamentos</p>
      <p data-testid="driver-balance" className={`mt-2 break-words text-3xl font-bold tracking-tight sm:text-4xl ${ready&&profit!==null&&profit<0?"text-red-300":ready&&profit!==null&&profit>0?"text-emerald-300":"text-white"}`}>{amount(profit)}</p>
      <p className="mt-1 text-xs text-slate-400">Ganhos menos gastos registrados. Não é saldo bancário.</p>
      <div className="mt-4 grid grid-cols-2 gap-3 border-t border-slate-700 pt-4">
        <div className="min-w-0"><p className="flex items-center gap-1 text-xs text-slate-300"><ArrowDownLeft aria-hidden="true" className="size-4 text-emerald-300"/> Ganhos</p><p className="mt-1 break-words text-lg font-bold text-white">{amount(revenue)}</p></div>
        <div className="min-w-0 border-l border-slate-700 pl-3"><p className="flex items-center gap-1 text-xs text-slate-300"><ArrowUpRight aria-hidden="true" className="size-4 text-red-300"/> Gastos</p><p className="mt-1 break-words text-lg font-bold text-white">{amount(costs)}</p></div>
      </div>
    </div>
    {loading?<p role="status" className="mt-3 text-xs text-slate-300">Carregando registros do período…</p>:failed?<div role="alert" className="mt-3 flex flex-wrap items-center gap-2 text-xs text-amber-200">Não foi possível confirmar os dados.<button type="button" onClick={onRetry} className="rounded-md border border-amber-300/40 px-3 py-2 font-semibold">Tentar novamente</button></div>:profit===null?<p role="status" className="mt-3 text-xs text-amber-200">Há dados incompletos ou inválidos. Revise os lançamentos antes de avaliar o resultado.</p>:<p className="mt-3 text-sm text-slate-300">{profit<0?"Os gastos registrados superam os ganhos. Revise os maiores custos.":revenue===0&&costs===0?"Nenhum valor registrado neste período. Comece por Ganhos ou Gastos.":profit===0?"Os ganhos e gastos registrados estão equilibrados.":"Seus ganhos superam os gastos registrados. Acompanhe sua meta para manter o ritmo."}</p>}
    <details className="mt-4 border-t border-slate-700 pt-3">
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-lg py-2 text-sm font-semibold text-slate-200"><Gauge aria-hidden="true" className="size-4 text-cyan-300"/> Rentabilidade e desempenho <ChevronDown aria-hidden="true" className="ml-auto size-4"/></summary>
      {operationalFailed?<div role="alert" className="mt-2 flex flex-wrap items-center gap-2 text-xs text-amber-200">Não foi possível carregar o Operacional. Os totais de ganhos e gastos continuam disponíveis quando confirmados.<button type="button" onClick={onRetryOperational} className="min-h-10 rounded-md border border-amber-300/40 px-3 py-2 font-semibold">Tentar novamente — Operacional</button></div>:operationalLoading?<p role="status" className="mt-2 text-xs text-slate-300">Carregando indicadores operacionais…</p>:null}
      {metrics.operationalConflicts.length>0&&<p role="alert" className="mt-2 text-xs text-amber-200">Há registros operacionais repetidos em {metrics.operationalConflicts.map(date).join(", ")}. Revise o módulo Operacional para liberar os indicadores de distância, tempo e corridas. Os totais financeiros não foram alterados.</p>}
      <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-3">
        {detail.map(([label,value])=><div key={label} className="min-w-0 rounded-lg bg-[#0a1320] p-3"><p className="text-xs text-slate-400">{label}</p><p className="mt-1 break-words font-semibold text-white">{operationalFailed||operationalLoading?"—":amount(value)}</p></div>)}
      </div>
      <p className="mt-3 text-xs leading-relaxed text-slate-400">{period==="year"?"Os indicadores operacionais anuais ainda não estão disponíveis; nenhum total mensal é usado para estimá-los.":"Indicadores exigem quilometragem, horas ou corridas válidas nos dias com ganhos. Um traço indica informação insuficiente, não zero."}</p>
    </details>
    {ready&&goal&&<div className="mt-4 border-t border-slate-700 pt-4"><div className="flex items-center justify-between gap-3"><p className="flex items-center gap-2 text-sm font-semibold text-slate-100"><Target aria-hidden="true" className="size-4 text-cyan-300"/> Meta de ganhos do mês</p><span className="text-sm font-semibold text-cyan-300">{Math.round(goal.percent)}%</span></div><div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-700" role="progressbar" aria-label="Progresso da meta" aria-valuemin={0} aria-valuemax={100} aria-valuenow={goal.percent}><div className="h-full rounded-full bg-cyan-300" style={{width:goal.percent+"%"}}/></div><p className="mt-2 text-xs text-slate-300">{money(goal.revenue)} de {money(goal.goal)} · {goal.remaining===0?"Meta atingida":goal.neededPerDay===null?"Meta não atingida":money(goal.neededPerDay)+" por dia até o fim do mês"}</p></div>}
  </section>;
}
