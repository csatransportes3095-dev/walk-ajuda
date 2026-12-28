import { useRef, useState } from "react";
import { ArrowDownLeft, ArrowUpRight, Plus, Trash2, ChevronDown } from "lucide-react";
import { driverDate, driverEntryAmounts } from "@shared/h2DriverCockpit";

export type DriverEntryCategory = {key:string;label:string;value:string;total:number|null};
type Props = {
  kind:"expense"|"earning";date:string;categories:DriverEntryCategory[];
  onDate:(date:string)=>void;onValue:(key:string,value:string)=>void;
  onSubmit:(amounts:Record<string,string>)=>Promise<void>;busy:boolean;
};
const money=(n:number|null)=>n!==null&&Number.isFinite(n)?n.toLocaleString("pt-BR",{style:"currency",currency:"BRL"}):"—";
export function H2DriverEntryForm({kind,date,categories,onDate,onValue,onSubmit,busy}:Props){
  const [chosen,setChosen]=useState<string[]>(()=>{const draft=categories.filter(c=>c.value.trim()!=="").map(c=>c.key);return draft.length?draft:categories.length?[categories[0].key]:[];});
  const [message,setMessage]=useState<{ok:boolean;text:string}|null>(null);
  const [submitting,setSubmitting]=useState(false),lock=useRef(false);
  const disabled=busy||submitting;
  // Nonempty drafts are never hidden when changing tabs or restoring a form.
  const keys=[...new Set([...chosen,...categories.filter(c=>c.value.trim()!=="").map(c=>c.key)])].filter(k=>categories.some(c=>c.key===k));
  const selected=keys.length?keys:[categories[0]?.key].filter(Boolean);
  const earning=kind==="earning",Icon=earning?ArrowDownLeft:ArrowUpRight;
  function replace(oldKey:string,nextKey:string){
    if(disabled||selected.includes(nextKey)||!categories.some(c=>c.key===nextKey))return;
    onValue(oldKey,"");setChosen(selected.map(k=>k===oldKey?nextKey:k));setMessage(null);
  }
  function remove(key:string){
    if(disabled||selected.length<2)return;
    onValue(key,"");setChosen(selected.filter(k=>k!==key));setMessage(null);
  }
  async function submit(){
    if(disabled||lock.current)return;
    setMessage(null);
    if(driverDate(date)!==date){setMessage({ok:false,text:"Informe uma data válida."});return;}
    const amounts=driverEntryAmounts(categories.map(c=>({key:c.key,value:c.value})));
    if(!amounts){setMessage({ok:false,text:"Informe pelo menos um valor diferente de zero, com até duas casas decimais. Use vírgula ou ponto."});return;}
    lock.current=true;setSubmitting(true);
    try{await onSubmit(amounts);setChosen(categories.length?[categories[0].key]:[]);setMessage({ok:true,text:earning?"Ganho registrado.":"Gasto registrado."});}
    catch(error){setMessage({ok:false,text:error instanceof Error?error.message:"Não foi possível registrar. Confira antes de tentar novamente."});}
    finally{lock.current=false;setSubmitting(false);}
  }
  return <section aria-label={earning?"Registrar ganho":"Registrar gasto"} className="rounded-xl border border-slate-700/70 bg-[#101b29] p-4">
    <div className="flex items-center gap-3"><span className={"rounded-xl bg-[#0a1320] p-2.5 "+(earning?"text-emerald-300":"text-red-300")}><Icon aria-hidden="true" className="size-5"/></span><div><h3 className="font-semibold text-white">{earning?"Novo ganho":"Novo gasto"}</h3><p className="text-xs text-slate-400">Escolha a categoria, informe o valor e registre.</p></div></div>
    <form className="mt-4 space-y-3" onSubmit={e=>{e.preventDefault();void submit();}}>
      <label className="block text-xs font-medium text-slate-300">Data<input aria-label="Data do lançamento" type="date" value={date} disabled={disabled} onChange={e=>{onDate(e.target.value);setMessage(null);}} className="mt-1 block min-h-11 w-full rounded-lg border border-slate-600 bg-[#0a1320] px-3 text-base text-white sm:max-w-xs"/></label>
      {selected.map((key,index)=>{const category=categories.find(c=>c.key===key)!;return <div key={key} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-2 rounded-lg border border-slate-700 p-2.5">
        <label className="min-w-0 text-xs font-medium text-slate-300">Categoria<select aria-label={"Categoria "+(index+1)} value={key} disabled={disabled} onChange={e=>replace(key,e.target.value)} className="mt-1 min-h-11 w-full rounded-lg border border-slate-600 bg-[#0a1320] px-2 text-sm text-white">{categories.filter(c=>c.key===key||!selected.includes(c.key)).map(c=><option key={c.key} value={c.key}>{c.label}</option>)}</select></label>
        <label className="min-w-0 text-xs font-medium text-slate-300">Valor (R$)<input aria-label={"Valor "+category.label} inputMode="decimal" maxLength={16} value={category.value} disabled={disabled} placeholder="0,00" onChange={e=>{onValue(key,e.target.value);setMessage(null);}} className="mt-1 min-h-11 w-full rounded-lg border border-slate-600 bg-[#0a1320] px-2 text-base tabular-nums text-white"/></label>
        {selected.length>1?<button type="button" disabled={disabled} aria-label={"Remover "+category.label+" do lançamento"} onClick={()=>remove(key)} className="flex size-11 items-center justify-center rounded-lg border border-slate-600 text-slate-300 hover:text-red-300"><Trash2 aria-hidden="true" className="size-4"/></button>:<span aria-hidden="true"/>}
      </div>;})}
      {selected.length<categories.length&&<button type="button" disabled={disabled} onClick={()=>{const next=categories.find(c=>!selected.includes(c.key));if(next)setChosen([...selected,next.key]);}} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-600 px-3 text-sm font-medium text-slate-200"><Plus aria-hidden="true" className="size-4"/> Outra categoria</button>}
      <button type="submit" disabled={disabled} className="flex min-h-12 w-full items-center justify-center rounded-xl bg-cyan-300 px-4 text-sm font-bold text-slate-950 disabled:opacity-50">{disabled?"Registrando…":earning?"Registrar ganho":"Registrar gasto"}</button>
      <p className="text-xs text-slate-400">Valores negativos servem apenas para estornos registrados na planilha.</p>
      {message&&<p role={message.ok?"status":"alert"} className={"text-sm "+(message.ok?"text-emerald-300":"text-amber-300")}>{message.text}</p>}
    </form>
    <details className="mt-4 border-t border-slate-700 pt-3"><summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-medium text-slate-200">Totais por categoria no mês selecionado <ChevronDown aria-hidden="true" className="size-4 shrink-0"/></summary><div className="mt-2 divide-y divide-slate-700">{categories.map(c=><div key={c.key} className="flex items-center justify-between gap-3 py-2 text-sm"><span className="min-w-0 text-slate-300">{c.label}</span><span className="shrink-0 font-semibold tabular-nums text-white">{money(c.total)}</span></div>)}</div></details>
  </section>;
}
