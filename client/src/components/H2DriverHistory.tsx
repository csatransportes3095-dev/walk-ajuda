import { useRef, useState } from "react";
import { ChevronDown, Pencil, Trash2 } from "lucide-react";
import { driverDate,driverNumber } from "@shared/h2DriverCockpit";

type Entry={id:string|number;date:string;createdAt?:string|Date};
type Props<T extends Entry>={kind:"earning"|"expense";rows:T[];labels:Record<string,string>;month:string;loading:boolean;failed:boolean;busy:boolean;onEdit:(entry:T)=>void;onDelete:(id:string)=>Promise<void>};
const money=(n:number|null)=>n===null?"—":n.toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
const dateLabel=(date:string)=>driverDate(date)===date?date.split("-").reverse().join("/"):"Data inválida";
function parts<T extends Entry>(row:T,labels:Record<string,string>){
  const record=row as unknown as Record<string,unknown>;
  return Object.entries(labels).map(([key,label])=>({label,value:driverNumber(record[key],true)})).filter(p=>p.value!==0);
}
function total(values:(number|null)[]):number|null{
  if(values.some(v=>v===null))return null;
  let sum=0;for(const v of values){sum+=Math.round((v??0)*100);if(!Number.isSafeInteger(sum))return null;}return sum/100;
}
export function H2DriverHistory<T extends Entry>({kind,rows,labels,month,loading,failed,busy,onEdit,onDelete}:Props<T>){
  const [error,setError]=useState(""),[pending,setPending]=useState<string|null>(null),lock=useRef(false);
  const groups=new Map<string,T[]>();
  for(const row of rows){const key=driverDate(row.date)??"invalid";const day=groups.get(key)||[];day.push(row);groups.set(key,day);}
  const dates=[...groups.keys()].sort((a,b)=>b.localeCompare(a));
  const disabled=busy||pending!==null||loading||failed;
  async function remove(row:T){
    if(disabled||lock.current)return;
    const items=parts(row,labels),detail=items.map(p=>p.label+": "+money(p.value)).join("; ");
    if(!window.confirm("Excluir este lançamento inteiro de "+dateLabel(driverDate(row.date)||"invalid")+"? Todas as categorias deste lançamento serão excluídas. "+(detail||"Lançamento sem valor.")))return;
    lock.current=true;setPending(String(row.id));setError("");
    try{await onDelete(String(row.id));}
    catch(e){setError(e instanceof Error?e.message:"Não foi possível excluir. Confira o histórico antes de tentar novamente.");}
    finally{lock.current=false;setPending(null);}
  }
  return <section aria-label={kind==="earning"?"Histórico de ganhos":"Histórico de gastos"} className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold text-white">Histórico de lançamentos</h3><span className="text-xs text-slate-400">{month.split("-").reverse().join("/")}</span></div>
    {loading?<p role="status" className="text-sm text-slate-400">Carregando histórico…</p>:failed?<p role="alert" className="text-sm text-amber-200">Não foi possível confirmar os lançamentos. Atualize os dados antes de editar.</p>:dates.length===0?<p className="rounded-xl border border-slate-700 p-4 text-sm text-slate-400">Nenhum lançamento neste mês.</p>:null}
    {error&&<p role="alert" className="text-sm text-amber-200">{error}</p>}
    {!loading&&!failed&&dates.map((date,index)=>{
      const entries=groups.get(date)!;
      return <details key={date} open={index===0?true:undefined} className="rounded-xl border border-slate-700 bg-[#101b29]">
        <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-3 py-3 text-sm"><span className="min-w-0"><span className="block font-semibold text-white">{dateLabel(date)}</span><span className="text-xs text-slate-400">{entries.length} lançamento(s)</span></span><span className="flex shrink-0 items-center gap-2 font-semibold tabular-nums text-white">{money(total(entries.map(row=>total(parts(row,labels).map(p=>p.value))))) }<ChevronDown aria-hidden="true" className="size-4 text-slate-400"/></span></summary>
        <div className="divide-y divide-slate-700 border-t border-slate-700">
          {entries.map(row=>{const items=parts(row,labels);return <article data-testid="driver-history-entry" key={row.id} className="p-3">
            <div className="flex items-start justify-between gap-3"><p className="text-xs text-slate-400">Lançamento #{row.id}</p><span className="shrink-0 text-sm font-semibold tabular-nums text-white">{money(total(items.map(p=>p.value)))}</span></div>
            <div className="mt-2 space-y-1">{items.length?items.map(item=><div key={item.label} className="flex items-center justify-between gap-2 text-sm"><span className="min-w-0 break-words text-slate-300">{item.label}</span><span className="shrink-0 tabular-nums text-slate-200">{money(item.value)}</span></div>):<p className="text-xs text-slate-400">Sem valores registrados.</p>}</div>
            <div className="mt-3 flex flex-wrap justify-end gap-2">
              <button type="button" disabled={disabled} aria-label={"Editar lançamento "+row.id} onClick={()=>onEdit(row)} className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-600 px-3 text-xs font-medium text-slate-200 disabled:opacity-50"><Pencil aria-hidden="true" className="size-4"/>Editar</button>
              <button type="button" disabled={disabled} aria-label={"Excluir lançamento inteiro "+row.id} onClick={()=>void remove(row)} className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-600 px-3 text-xs font-medium text-red-300 disabled:opacity-50"><Trash2 aria-hidden="true" className="size-4"/>{pending===String(row.id)?"Excluindo…":"Excluir"}</button>
            </div>
          </article>;})}
        </div>
      </details>;
    })}
  </section>;
}
