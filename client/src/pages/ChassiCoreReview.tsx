import React, { useEffect, useState } from "react";
import { call } from "./ChassiCoreAccounts";
type Status="pending"|"contact"|"closed";
type Item={account_id:number;brand_code:string;model_code:string;brand_name:string;model_name:string;model_year:number;manufacture_year:number;interest_day:string;status:Status;revision:number;phone?:string;blocked?:number};
const labels:Record<Status,string>={pending:"Pendente",contact:"Em atendimento",closed:"Encerrado"};
const panel="space-y-4 rounded-2xl border border-white/10 bg-[#111111] p-5";
const button="rounded-lg border border-white/20 px-3 py-2 text-sm disabled:opacity-50";
const key=(i:Item)=>[i.account_id,i.brand_code,i.model_code,i.model_year,i.manufacture_year,i.interest_day].join(":");
const msg=(e:unknown)=>e instanceof Error?e.message:"Operação indisponível.";
function Summary({item}:{item:Item}){
  return <><p className="font-semibold">{item.brand_name} · {item.model_name}</p><p className="text-sm text-white/65">{item.manufacture_year}/{item.model_year} · {item.interest_day}</p><p className="text-sm">Situação: {labels[item.status]}</p></>;
}
type Event={status:Status;revision:number;created_at:string};
function dateLabel(value:string){const date=new Date(value);return Number.isNaN(date.getTime())?"Data indisponível":date.toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo"});}
function History({item,admin=false}:{item:Item;admin?:boolean}){
  const [open,setOpen]=useState(false);
  const [entries,setEntries]=useState<Event[]>([]);
  const [created,setCreated]=useState("");
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  async function load(){
    setBusy(true);setError("");setCreated("");setEntries([]);
    try{
      const query=new URLSearchParams({brand:item.brand_code,model:item.model_code,year:String(item.model_year),manufacture:String(item.manufacture_year),day:item.interest_day});
      if(admin)query.set("accountId",String(item.account_id));
      const data=await call<{createdAt:string;entries:Event[]}>((admin?"/admin/service/history":"/service/history")+"?"+query.toString());
      setCreated(data.createdAt);setEntries(data.entries);
    }catch(e){setError(msg(e));}finally{setBusy(false);}
  }
  return <div className="space-y-2">
    <button type="button" className={button} aria-expanded={open} onClick={()=>{if(open)setOpen(false);else{setOpen(true);void load();}}}>{open?"Ocultar histórico":"Ver histórico"}</button>
    {open&&<div className="space-y-2 rounded-lg border border-white/10 bg-black/20 p-3 text-sm">
      {busy&&<p>Carregando...</p>}{error&&<p role="alert" className="text-red-300">{error}</p>}
      {entries.map(e=><p key={e.revision}>{labels[e.status]} · {dateLabel(e.created_at)}</p>)}
      {created&&<p>Interesse registrado · {dateLabel(created)}</p>}
      <button type="button" className={button} disabled={busy} onClick={()=>void load()}>Atualizar histórico</button>
      <p className="text-xs text-white/50">Até 100 alterações recentes. Sem dados de pagamento ou entrega.</p>
    </div>}
  </div>;
}
export function ChassiCoreReviewPanel(){
  const [filter,setFilter]=useState<Status|"all">("pending");
  const [items,setItems]=useState<Item[]>([]);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [loaded,setLoaded]=useState(false);
  async function load(status:typeof filter){
    setBusy(true);setError("");setLoaded(false);
    try{const result=await call<{requests:Item[]}>("/admin/service/requests?status="+status);setItems(result.requests);setLoaded(true);}
    catch(e){setError(msg(e));}finally{setBusy(false);}
  }
  useEffect(()=>{void load(filter);},[filter]);
  async function update(item:Item,status:Status){
    setBusy(true);setError("");
    try{await call("/admin/service/review",{key:{accountId:item.account_id,brand:item.brand_code,model:item.model_code,year:item.model_year,manufacture:item.manufacture_year,day:item.interest_day},status,expectedRevision:item.revision});await load(filter);}
    catch(e){setError(msg(e));setBusy(false);}
  }
  return <section className={panel}>
    <h2 className="text-lg font-bold">Atendimentos ChassiCore</h2>
    <p className="text-sm text-white/65">Acompanhe manifestações de interesse. Os estados não comprovam autorização do proprietário nem liberam códigos.</p>
    <div className="flex flex-wrap items-center gap-2"><label className="text-sm">Filtrar <select className="rounded-lg border border-white/20 bg-[#191919] p-2" value={filter} disabled={busy} onChange={e=>setFilter(e.target.value as typeof filter)}><option value="all">Todos</option>{Object.entries(labels).map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label><button className={button} disabled={busy} onClick={()=>void load(filter)}>Atualizar</button></div>
    {error&&<p role="alert" className="text-sm text-red-300">{error}</p>}
    {loaded&&!items.length&&<p className="text-sm text-white/60">Nenhuma solicitação.</p>}
    {loaded&&items.map(item=><article key={key(item)} className="space-y-2 rounded-xl border border-white/10 p-3">
      <Summary item={item}/><p className="text-sm">Telefone cadastrado: {item.phone}{item.blocked?" · Conta bloqueada":""}</p>
      <div className="flex flex-wrap gap-2">{(Object.keys(labels) as Status[]).filter(status=>status!==item.status).map(status=><button key={status} className={button} disabled={busy} onClick={()=>void update(item,status)}>{labels[status]}</button>)}</div>
      <History item={item} admin key={item.revision}/>
    </article>)}
    <p className="text-xs text-white/50">Até 100 solicitações mais recentes por filtro.</p>
  </section>;
}
export function ChassiCoreMyRequests(){
  const [items,setItems]=useState<Item[]>([]);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [loaded,setLoaded]=useState(false);
  async function load(){
    setBusy(true);setError("");
    try{const result=await call<{requests:Item[]}>("/service/requests");setItems(result.requests);setLoaded(true);}
    catch(e){setItems([]);setLoaded(false);setError(msg(e));}finally{setBusy(false);}
  }
  useEffect(()=>{void load();},[]);
  return <section className={panel}>
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-bold">Meus atendimentos</h2><button className={button} disabled={busy} onClick={()=>void load()}>Atualizar</button></div>
    <p className="text-sm text-white/65">Solicitações de atendimento, sem compra ou cobrança.</p>
    {error&&<p role="alert" className="text-sm text-red-300">{error}</p>}
    {loaded&&!items.length&&<p className="text-sm text-white/60">Nenhuma solicitação registrada.</p>}
    {loaded&&items.map(item=><article key={key(item)} className="space-y-1 rounded-xl border border-white/10 p-3"><Summary item={item}/><History item={item} key={item.revision}/></article>)}
  </section>;
}
