import {useState} from "react";
import {BrainCircuit,CalendarDays,ChartColumnIncreasing,ChevronRight,Info,ShieldAlert} from "lucide-react";
import {calendar,parseMoney,planPurchase,projectMonths,todaySP,type Card,type PlannedPart} from "@shared/cardPlanning";
const brl=(n:number)=>new Intl.NumberFormat("pt-BR",{style:"currency",currency:"BRL"}).format(n/100);
const date=(d:string)=>d.split("-").reverse().join("/");
const month=(m:string)=>m.slice(5)+"/"+m.slice(0,4);
const panel="rounded-2xl border border-slate-700/80 bg-slate-900/80 p-4 min-w-0";
const input="mt-1 min-h-11 w-full min-w-0 rounded-xl border border-slate-600 bg-slate-950 px-3 py-2 text-base text-white focus-visible:outline-2 focus-visible:outline-emerald-400";
export type SmartTab="smart"|"agenda"|"forecast";
function Projection({cards,today,parts=[]}:{cards:readonly Card[];today:string;parts?:readonly PlannedPart[]}){
 const result=projectMonths(cards,today,parts);
 const max=Math.max(1,...result.months.map(m=>m.existing+m.simulated));
 return <div className="space-y-3">
  <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-300"><span>■ Faturas cadastradas</span>{parts.length>0&&<span className="text-emerald-300">■ Nova compra simulada</span>}</div>
  {result.months.map(m=><div key={m.month} className="space-y-1">
    <div className="flex flex-wrap items-center justify-between gap-1 text-sm"><span>{month(m.month)}</span><span className="font-semibold tabular-nums">{brl(m.existing+m.simulated)}</span></div>
    <div className="flex h-2 overflow-hidden rounded-full bg-slate-800" aria-hidden="true"><div className="bg-sky-500" style={{width:m.existing/max*100+"%"}}/><div className="bg-emerald-400" style={{width:m.simulated/max*100+"%"}}/></div>
    {m.simulated>0&&<p className="text-xs text-emerald-300">+ {brl(m.simulated)} da compra simulada</p>}
  </div>)}
  {result.outside>0&&<p className="text-xs text-amber-200">Compromissos após os 12 meses exibidos: {brl(result.outside)}.</p>}
  {result.prior>0&&<p className="text-xs text-amber-200">Saldo pendente de meses anteriores: {brl(result.prior)} (fora das barras).</p>}
  {result.undated>0&&<p className="text-xs text-amber-200">Faturas sem vencimento válido: {brl(result.undated)}. Confira os dados.</p>}
  <p className="text-xs leading-relaxed text-slate-300">Projeção das faturas cadastradas pelo mês de vencimento; não inclui compras futuras desconhecidas, juros, renda ou despesas de outros módulos. Não é um extrato bancário.</p>
 </div>;
}
export default function CardsSmartPanel({cards,onOpenCard,tab,onTabChange}:{cards:readonly Card[];onOpenCard:(id:number)=>void;tab:SmartTab;onTabChange:(tab:SmartTab)=>void}){
 const [value,setValue]=useState(""),[count,setCount]=useState("1"),[cash,setCash]=useState(""),[purchase,setPurchase]=useState(todaySP),[selected,setSelected]=useState<number|null>(null);
 const today=todaySP(),total=parseMoney(value),cashValue=parseMoney(cash);
 const options=total!==null?planPurchase(cards,total,Number(count),purchase,today):[];
 const chosen=options.find(o=>o.card.id===selected)??options.find(o=>o.fit==="fit")??options[0];
 const recommended=options.find(o=>o.fit==="fit");
 const events=calendar(cards,today);
 const tabs=[{id:"smart" as const,icon:BrainCircuit,label:"Smart Card"},{id:"agenda" as const,icon:CalendarDays,label:"Agenda"},{id:"forecast" as const,icon:ChartColumnIncreasing,label:"12 meses"}];
 return <section id="h2-smart-tools" className={panel+" space-y-4 scroll-mt-4"} aria-label="Inteligência de cartões">
  <div><p className="text-xs font-semibold tracking-widest text-emerald-300">H2 INTELIGÊNCIA</p><h2 className="text-xl font-bold text-white">Planeje antes de comprar</h2><p className="mt-1 text-sm text-slate-300">Simule compras, compare prazos e antecipe as próximas faturas.</p></div>
  <div className="grid grid-cols-3 gap-1 rounded-xl bg-slate-950 p-1">{tabs.map(({id,icon:Icon,label})=><button key={id} type="button" aria-pressed={tab===id} onClick={()=>onTabChange(id)} className={"flex min-h-12 min-w-0 flex-col items-center justify-center gap-1 rounded-lg px-1 py-2 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-emerald-300 "+(tab===id?"bg-slate-700 text-emerald-200":"text-slate-300")}><Icon size={19}/>{label}</button>)}</div>
  {tab==="smart"&&<div className="space-y-4">
   <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
    <label className="text-sm font-medium text-slate-200">Valor total da compra (R$)<input className={input} inputMode="decimal" placeholder="1500,00" value={value} onChange={e=>{setValue(e.target.value);setSelected(null)}} aria-invalid={!!value&&(total===null||total<=0)}/></label>
    <label className="text-sm font-medium text-slate-200">Parcelamento<select aria-label="Parcelamento" className={input} value={count} onChange={e=>{setCount(e.target.value);setSelected(null)}}>{Array.from({length:48},(_,i)=><option key={i} value={i+1}>{i===0?"À vista no cartão":(i+1)+"x"}</option>)}</select></label>
    <label className="text-sm font-medium text-slate-200">Data prevista da compra<input className={input} type="date" min={today} value={purchase} onChange={e=>{setPurchase(e.target.value);setSelected(null)}}/></label>
    <label className="text-sm font-medium text-slate-200">Preço à vista (opcional)<input className={input} inputMode="decimal" placeholder="Comparar desconto" value={cash} onChange={e=>setCash(e.target.value)} aria-invalid={!!cash&&(cashValue===null||cashValue<=0)}/></label>
   </div>
   <p className="text-xs text-slate-300">Informe o preço final no cartão, já com eventuais juros. Use os valores sem separador de milhar. Nenhuma compra é registrada pela simulação.</p>
   {total!==null&&total>0&&cashValue!==null&&cashValue>0&&<div className="rounded-xl bg-slate-800 p-3 text-sm">Diferença entre cartão e à vista: <strong>{brl(total-cashValue)}</strong>{total>cashValue?" a mais no cartão":total<cashValue?" a menos no cartão":""}.</div>}
   {value&&!options.length&&<p role="status" className="text-sm text-amber-200">Informe um valor positivo, parcelas de pelo menos R$ 0,01 e data de hoje até um ano à frente.</p>}
   {options.length>0&&<div className="space-y-2">
    <h3 className="font-semibold text-white">Compare seus cartões</h3>
    {!recommended&&<p className="rounded-xl border border-amber-600/50 p-3 text-sm text-amber-200">Nenhum cartão pode ser destacado com segurança pelos dados atuais. Confira os limites e as faturas.</p>}
    {options.map(o=><div key={o.card.id} className={"rounded-xl border p-3 "+(chosen?.card.id===o.card.id?"border-emerald-500 bg-slate-800/80":"border-slate-700")}>
      <button type="button" onClick={()=>setSelected(o.card.id)} aria-pressed={chosen?.card.id===o.card.id} className="w-full min-w-0 text-left focus-visible:outline-2 focus-visible:outline-emerald-300">
       <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-bold break-all text-white">{o.card.name}</span><span className={"text-xs font-semibold "+(o.fit==="fit"?"text-emerald-300":"text-amber-200")}>{o.card.id===recommended?.card.id?"Maior prazo entre opções elegíveis":o.fit==="insufficient"?"Limite insuficiente":o.fit==="review"?"Requer conferência":"Limite suficiente"}</span></div>
       <div className="mt-2 grid grid-cols-1 gap-2 text-sm sm:grid-cols-2"><span className="text-slate-300">1ª fatura: <strong className="text-white">{o.firstDue?date(o.firstDue):"Não confirmada"}</strong>{o.days!==null?" · "+o.days+" dias":""}</span><span className="text-slate-300">Limite após compra: <strong className="text-white tabular-nums">{o.remaining===null?"Não informado":brl(o.remaining)}</strong></span></div>
      </button>
      <button type="button" className="mt-2 inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-emerald-300" onClick={()=>onOpenCard(o.card.id)}>Abrir cartão <ChevronRight size={16}/></button>
    </div>)}
   </div>}
   {chosen&&chosen.parts.length>0&&<div className="space-y-3 border-t border-slate-700 pt-4">{new Set(chosen.parts.map(p=>p.competence)).size!==chosen.parts.length&&<p className="text-sm text-amber-200">Pela regra atual de fechamento, mais de uma parcela pode cair na mesma fatura. Confira as datas com o emissor antes de comprar.</p>}<h3 className="font-semibold">Impacto simulado · {chosen.card.name}</h3><p className="text-sm text-slate-300">{chosen.parts.length} parcela(s) de {brl(Math.min(...chosen.parts.map(p=>p.amount)))}{new Set(chosen.parts.map(p=>p.amount)).size>1?" a "+brl(Math.max(...chosen.parts.map(p=>p.amount))):""} · Total {brl(chosen.parts.reduce((n,p)=>n+p.amount,0))}</p><Projection cards={cards} today={today} parts={chosen.parts}/></div>}
   <p className="flex items-start gap-2 text-xs leading-relaxed text-slate-300"><Info size={16} className="shrink-0"/>Comparação por prazo, limite cadastrado e alertas, não por aprovação de crédito ou benefícios bancários. Para compras futuras, assume o limite atual. Confirme as datas e os valores com o emissor.</p>
  </div>}
  {tab==="agenda"&&<div className="space-y-3"><h3 className="font-semibold">Próximos 60 dias</h3>{events.length===0&&<p className="text-sm text-slate-300">Nenhuma data disponível. Confira fechamento e vencimento dos cartões.</p>}{events.map(e=><button type="button" key={e.cardId+e.date+e.kind} onClick={()=>onOpenCard(e.cardId)} className="flex min-h-14 w-full items-center gap-3 rounded-xl border border-slate-700 p-3 text-left focus-visible:outline-2 focus-visible:outline-emerald-300"><span className="shrink-0 text-sm font-semibold tabular-nums text-emerald-200">{date(e.date).slice(0,5)}</span><span className="min-w-0 flex-1"><span className="block break-words text-sm font-semibold">{e.name}</span><span className="block text-xs text-slate-300">{e.kind==="buy"?"Melhor dia estimado de compra":e.kind==="closing"?"Fechamento":"Vencimento"}{e.estimated&&e.kind!=="buy"?" · estimado":""}</span></span>{e.amount!==null&&<span className="min-w-0 text-right text-sm tabular-nums [overflow-wrap:anywhere]">{brl(e.amount)}</span>}<ChevronRight size={16} className="shrink-0"/></button>)}<p className="text-xs text-slate-300">O melhor dia estimado é o dia seguinte ao fechamento cadastrado. Datas futuras podem mudar conforme o emissor.</p></div>}
  {tab==="forecast"&&<div className="space-y-3"><h3 className="font-semibold">Compromissos por vencimento</h3><Projection cards={cards} today={today}/></div>}
  {cards.some(c=>c.review)&&<div className="flex items-start gap-2 rounded-xl border border-amber-600/50 p-3 text-xs text-amber-200"><ShieldAlert size={18} className="shrink-0"/>Alguns cartões têm datas, limites ou baixas históricas a conferir. A inteligência não presume quitação nem recomenda esses cartões.</div>}
 </section>;
}
