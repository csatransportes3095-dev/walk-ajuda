import React, { useEffect, useState } from "react";
import { call } from "./ChassiCoreAccounts";
type Config = { productId:number|null; interestEnabled:boolean; drafts:Array<{id:number;name:string}>; options:Array<{id:number;label:string;price:string}>; invalidReference:boolean };
type Demand = { brand_code:string; model_code:string; brand_name:string; model_name:string; model_year:number; manufacture_year:number; requests:number; customers:number };
const panel="space-y-4 rounded-2xl border border-white/10 bg-[#111111] p-5";
const button="rounded-xl bg-[#8B0000] px-4 py-3 font-bold text-white disabled:opacity-50";
const field="mt-2 w-full rounded-xl border border-white/15 bg-[#191919] px-3 py-3 text-white";
export function ChassiCoreAdminCatalog({view="config"}:{view?:"config"|"demand"}) {
  const [config,setConfig]=useState<Config|null>(null);
  const [productId,setProductId]=useState("");
  const [enabled,setEnabled]=useState(false);
  const [demand,setDemand]=useState<Demand[]>([]);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  async function load(){
    if(view==="demand"){const report=await call<{demand:Demand[]}>("/admin/catalog/demand");setDemand(report.demand);return;}
    const next=await call<Config>("/admin/catalog/config");
    setConfig(next);setProductId(next.productId===null||next.invalidReference?"":String(next.productId));
    setEnabled(next.interestEnabled);
  }
  async function refresh(){
    setBusy(true);setError("");setNotice("");
    try{await load();}catch(e){setError(e instanceof Error?e.message:"Operação indisponível.");}finally{setBusy(false);}
  }
  useEffect(()=>{void refresh();},[view]);
  async function save(){
    setBusy(true);setError("");setNotice("");
    try{await call("/admin/catalog/config",{productId:productId?Number(productId):null,interestEnabled:enabled});await load();setNotice("Configuração salva.");}
    catch(e){setError(e instanceof Error?e.message:"Operação indisponível.");}finally{setBusy(false);}
  }
  return <>
    {view==="config"&&<section className={panel}>
      <h2 className="!text-lg font-bold">Produto da vitrine</h2>
      <p className="text-sm text-white/65">Selecione um produto ChassiCore já cadastrado e inativo na vitrine. Este vínculo não cria nem publica produtos.</p>
      {error&&<p role="alert" className="text-sm text-red-300">{error}</p>}
      {!config?<button className={button} disabled={busy} onClick={()=>void refresh()}>Carregar configuração</button>:<>
        {config.invalidReference&&<p role="alert" className="text-sm text-amber-300">Referência anterior inválida ou ativa na vitrine.</p>}
        <label className="block text-sm">Produto de referência<select className={field} value={productId} disabled={busy} onChange={e=>setProductId(e.target.value)}>
          <option value="">Sem vínculo</option>{config.drafts.map(item=><option key={item.id} value={item.id}>{item.name} (#{item.id})</option>)}
        </select></label>
        {!config.drafts.length&&<p className="text-xs text-white/60">Nenhum produto ChassiCore inativo encontrado. A criação de produto ou estoque não está disponível nesta versão.</p>}
        {productId===String(config.productId)&&config.options.length>0&&<div className="rounded-xl border border-white/10 p-3"><p className="text-sm font-bold">Opções inativas · somente leitura</p>{config.options.map(item=><p className="mt-1 text-sm text-white/70" key={item.id}>{item.label}: {item.price}</p>)}</div>}
        <label className="flex items-center gap-3 text-sm"><input type="checkbox" checked={enabled} disabled={busy} onChange={e=>setEnabled(e.target.checked)}/>Receber interesse em atendimento autorizado</label>
        <button className={button} disabled={busy} onClick={()=>void save()}>Salvar configuração</button>
      </>}
      {notice&&<p role="status" className="text-sm text-green-300">{notice}</p>}
      <p className="text-xs text-white/60">Vendas, pagamentos e entrega desabilitados.</p>
    </section>}
    {view==="demand"&&<section className={panel}>
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-bold">Demanda por veículo · 30 dias</h2><button className="rounded-xl border border-white/20 px-3 py-2 text-sm" disabled={busy} onClick={()=>void refresh()}>Atualizar</button></div>
      <p className="text-sm text-white/65">Uma manifestação por conta, seleção e dia. Até 100 combinações com maior procura.</p>
      {error&&<p role="alert" className="text-sm text-red-300">{error}</p>}
      {!demand.length&&!busy&&!error&&<p className="text-sm text-white/60">Nenhuma demanda registrada.</p>}
      {demand.map(item=><div key={[item.brand_code,item.model_code,item.manufacture_year,item.model_year].join(":")} className="rounded-xl border border-white/10 p-3">
        <p className="font-semibold">{item.brand_name} · {item.model_name}</p><p className="text-sm text-white/65">{item.manufacture_year}/{item.model_year} · {item.requests} registros · {item.customers} contas distintas</p>
      </div>)}
    </section>}
  </>;
}
