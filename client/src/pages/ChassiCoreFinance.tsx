import React, { useEffect,useState } from "react";
import { call } from "./ChassiCoreAccounts";
type FinanceEvent={revision:number;previous_estimate_cents:number|null;new_estimate_cents:number|null;changed_at:string};
type Provider="manual"|"validrapay"|"validrapay_only"|"unavailable";
type Settings={consultationEstimateCents:number|null;revision:number;provider:Provider;providerConfigurationReady:boolean;chargesEnabled:false;paymentIntegration:"not_connected"};
const names:Record<Provider,string>={manual:"Manual",validrapay:"ValidraPay",validrapay_only:"ValidraPay exclusivo",unavailable:"Indisponível"};
const button="rounded-xl bg-[#8B0000] px-4 py-3 font-bold text-white disabled:opacity-50";
function format(cents:number|null){return cents===null?"":(cents/100).toFixed(2).replace(".",",");}
export function ChassiCoreFinancePanel({view="value"}:{view?:"value"|"history"}){
  const [config,setConfig]=useState<Settings|null>(null);
  const [history,setHistory]=useState<FinanceEvent[]>([]);
  const [value,setValue]=useState("");
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState("");
  const [error,setError]=useState("");
  async function load(){
    const [data,report]=await Promise.all([call<Settings>("/admin/finance/config"),call<{entries:FinanceEvent[]}>("/admin/finance/history")]);
    setConfig(data);setValue(format(data.consultationEstimateCents));setHistory(report.entries);
  }
  async function refresh(){
    setBusy(true);setError("");setNotice("");
    try{await load();}catch(e){setError(e instanceof Error?e.message:"Configuração indisponível.");}finally{setBusy(false);}
  }
  useEffect(()=>{void refresh();},[]);
  async function save(){
    if(!config)return;
    const input=value.trim();
    if(input&&!/^\d{1,7}([,.]\d{1,2})?$/.test(input)){setError("Informe o valor em reais, com até duas casas decimais.");return;}
    const parts=input.replace(",",".").split(".");
    const cents=input?Number(parts[0])*100+Number((parts[1]||"").padEnd(2,"0")):null;
    if(cents!==null&&cents>100000000){setError("Valor fora do limite permitido.");return;}
    setBusy(true);setError("");setNotice("");
    try{
      await call("/admin/finance/config",{consultationEstimateCents:cents,expectedRevision:config.revision});
      await load();setNotice("Valor salvo. Nenhuma cobrança gerada.");
    }catch(e){setError(e instanceof Error?e.message:"Não foi possível salvar.");}finally{setBusy(false);}
  }
  return <section className="space-y-4 rounded-2xl border border-white/10 bg-[#111111] p-5">
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="!text-lg font-bold">{view==="value"?"Valor do atendimento":"Financeiro"}</h2><button className="rounded-lg border border-white/20 px-3 py-2 text-sm" disabled={busy} onClick={()=>void refresh()}>Atualizar</button></div>
    {error&&<p role="alert" className="text-sm text-red-300">{error}</p>}
    {config&&<>
      {view==="history"&&<div className="space-y-1 rounded-xl border border-white/10 p-3"><p className="text-sm">Meio de pagamento configurado no H2: <strong>{names[config.provider]}</strong></p><p className="text-xs text-white/65">Configuração existente: {config.providerConfigurationReady?"requisitos de configuração detectados":"não confirmada"}. Consulta somente leitura; não verifica transações reais.</p></div>}
      {view==="value"&&<>
      <label className="block text-sm">Valor de referência do atendimento (R$)<input className="mt-2 w-full rounded-xl border border-white/15 bg-[#191919] px-3 py-3 text-white" value={value} inputMode="decimal" maxLength={10} disabled={busy} placeholder="Sem valor definido" onChange={e=>setValue(e.target.value)}/></label>
      <p className="text-xs text-white/65">Valor interno, visível apenas no ADM. Não é preço de venda e não gera cobrança.</p>
      <button className={button} disabled={busy} onClick={()=>void save()}>Salvar valor</button></>}
    </>}
    {notice&&<p role="status" className="text-sm text-green-300">{notice}</p>}
    <p className="text-sm font-semibold text-amber-300">Checkout ChassiCore não conectado. Cobrança e entrega desabilitadas.</p>
    {view==="history"&&<div className="space-y-2 border-t border-white/10 pt-4">
      <h3 className="font-bold">Histórico de valores internos</h3>
      <p className="text-xs text-white/60">Alterações registradas a partir desta versão. Não representam receitas nem pagamentos.</p>
      {config&&!history.length&&<p className="text-sm text-white/60">Nenhuma alteração registrada.</p>}
      {history.map(item=><div key={item.revision} className="rounded-lg border border-white/10 p-3 text-sm"><p>{item.previous_estimate_cents===null?"Sem valor":"R$ "+format(item.previous_estimate_cents)} → {item.new_estimate_cents===null?"Sem valor":"R$ "+format(item.new_estimate_cents)}</p><p className="text-xs text-white/60">Revisão {item.revision} · {new Date(item.changed_at).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo"})}</p></div>)}
    </div>}
  </section>;
}
