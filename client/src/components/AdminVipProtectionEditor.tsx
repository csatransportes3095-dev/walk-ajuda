import React, { useState } from "react";
import { Crown, Eye, Megaphone, Plus, Save, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { VIP_STOREFRONT_THEMES, type VipStorefrontMembership } from "@shared/vipStorefront";
import { VIP_PROTECTION_FIELDS, VIP_PROTECTION_KEY, VIP_PROTECTION_MAX_CAMPAIGNS, readVipProtectionConfig, serializeVipProtectionConfig, vipProtectionKey, selectVipProtectionOffer, type VipProtectionConfig, type VipProtectionCopy } from "@shared/vipProtectionOffer";
import { VipProtectionOfferView } from "./VipStorefrontBanner";

type Catalog=readonly {id:number;name:string;options:readonly {id:number;label:string}[]}[];
const inputClass="mt-1 w-full min-w-0 rounded-xl border border-white/15 bg-slate-950/80 px-3 py-2.5 text-sm text-white outline-none focus:border-amber-300";
const inactive:VipStorefrontMembership={isVipCustomer:false,membershipActive:false,unlimited:false,daysLeft:0,status:"none"};
const active:VipStorefrontMembership={...inactive,isVipCustomer:true,membershipActive:true,daysLeft:24,status:"active"};
const expiring:VipStorefrontMembership={...active,daysLeft:3};
const statuses={none:inactive,active,expiring,expired:{...inactive,status:"expired"}};
type EditorProps={config:VipProtectionConfig;onChange:(next:VipProtectionConfig)=>void;catalog:Catalog;catalogLoading?:boolean;catalogError?:boolean;settings:Record<string,string>;onSave:()=>void;onReset:()=>void;saving?:boolean;dirty?:boolean};

export function VipProtectionEditor({config,onChange,catalog,catalogLoading,catalogError,settings,onSave,onReset,saving,dirty}:EditorProps){
  const [scope,setScope]=useState("global"),[target,setTarget]=useState(""),[device,setDevice]=useState<"mobile"|"desktop">("mobile"),[status,setStatus]=useState<keyof typeof statuses>("none"),[location,setLocation]=useState<"entry"|"product">("entry");
  const current=config.campaigns.find(c=>vipProtectionKey(c)===scope),copy=current||config.global;
  const availableTargets=catalog.flatMap(p=>[{key:p.id+":0",productId:p.id,optionId:null as number|null,label:p.name+" · Todas as opções"},...p.options.map(o=>({key:p.id+":"+o.id,productId:p.id,optionId:o.id as number|null,label:p.name+" / "+o.label}))]);
  const names=new Map(availableTargets.map(t=>[t.key,t.label]));
  const patch=(update:Partial<VipProtectionCopy>)=>onChange(current?{...config,campaigns:config.campaigns.map(c=>vipProtectionKey(c)===scope?{...c,...update}:c)}:{...config,global:{...config.global,...update}});
  const add=()=>{
    const t=availableTargets.find(t=>t.key===target);
    if(!t||config.campaigns.length>=VIP_PROTECTION_MAX_CAMPAIGNS||config.campaigns.some(c=>vipProtectionKey(c)===target))return;
    onChange({...config,campaigns:[...config.campaigns,{...config.global,enabled:false,placement:"product",productId:t.productId,optionId:t.optionId}]});setScope(t.key);setTarget("");setLocation("product");
  };
  const remove=()=>{
    if(!current||!window.confirm("Excluir esta divulgação? Nenhuma garantia ou produto será alterado."))return;
    onChange({...config,campaigns:config.campaigns.filter(c=>vipProtectionKey(c)!==scope),featured:config.featured===scope?null:config.featured});setScope("global");
  };
  const membership=statuses[status];
  const previewConfig=current?{...config,featured:scope}:config;
  const previewCatalog=current?[{productId:current.productId,optionId:current.optionId}]:[];
  const selected=selectVipProtectionOffer(previewConfig,{placement:location,membership,catalog:previewCatalog,target:current??undefined});
  const hidden=settings.vip_membership_enabled==="0"||settings.vip_storefront_visible==="0";
  return <div className="mt-4 grid min-w-0 gap-5" data-testid="vip-protection-editor">
    <p className="text-sm leading-relaxed text-slate-300">Personalize a divulgação de garantias de produtos e serviços legítimos. Os textos são comerciais: não alteram a cobertura, os preços, a elegibilidade ou o pagamento contratado. Use <code>{"{{dias}}"}</code> para inserir a duração real do VIP.</p>
    <div className="grid min-w-0 gap-4 sm:grid-cols-2">
      <label className="min-w-0 text-xs font-bold text-slate-300">Divulgação em edição<select aria-label="Divulgação em edição" className={inputClass} value={current?scope:"global"} onChange={e=>{setScope(e.target.value);setLocation(e.target.value==="global"?"entry":"product")}}><option value="global">Banner padrão global</option>{config.campaigns.map(c=><option key={vipProtectionKey(c)} value={vipProtectionKey(c)}>{names.get(vipProtectionKey(c))||"Produto / opção "+vipProtectionKey(c)}</option>)}</select></label>
      <label className="min-w-0 text-xs font-bold text-slate-300">Nova campanha<select aria-label="Produto ou categoria da campanha" className={inputClass} value={target} onChange={e=>setTarget(e.target.value)} disabled={catalogLoading||catalogError}><option value="">{catalogLoading?"Carregando catálogo...":catalogError?"Catálogo indisponível":"Selecionar produto / categoria"}</option>{availableTargets.filter(t=>!config.campaigns.some(c=>vipProtectionKey(c)===t.key)).map(t=><option key={t.key} value={t.key}>{t.label}</option>)}</select></label>
      <button type="button" className="flex min-h-11 items-center justify-center gap-2 rounded-xl border border-amber-300/40 px-3 text-sm font-bold text-amber-200 disabled:opacity-40" onClick={add} disabled={!target||config.campaigns.length>=VIP_PROTECTION_MAX_CAMPAIGNS||saving}><Plus className="h-4 w-4"/>Adicionar campanha</button>
      {current&&<button type="button" className="flex min-h-11 items-center justify-center gap-2 rounded-xl border border-rose-300/35 px-3 text-sm text-rose-200" onClick={remove} disabled={saving}><Trash2 className="h-4 w-4"/>Excluir campanha</button>}
    </div>
    <label className="flex items-center gap-3 text-sm"><input type="checkbox" checked={copy.enabled} onChange={e=>patch({enabled:e.target.checked})} className="h-5 w-5 accent-amber-300"/> Ativar esta divulgação</label>
    {current&&<label className="flex items-center gap-3 text-sm"><input type="checkbox" checked={config.featured===scope} onChange={e=>onChange({...config,featured:e.target.checked?scope:null})} className="h-5 w-5 accent-amber-300"/> Usar esta campanha como destaque da entrada (quando elegível)</label>}
    <div className="grid min-w-0 gap-4 sm:grid-cols-2">
      {VIP_PROTECTION_FIELDS.map(field=><label key={field.key} className={"min-w-0 text-xs font-bold text-slate-300 "+(["description","terms"].includes(field.key)?"sm:col-span-2":"")}>{field.label}{["description","terms"].includes(field.key)?
        <textarea aria-label={field.label} rows={3} maxLength={field.max} className={inputClass} value={copy[field.key]} onChange={e=>patch({[field.key]:e.target.value})}/>:
        <input aria-label={field.label} maxLength={field.max} className={inputClass} value={copy[field.key]} onChange={e=>patch({[field.key]:e.target.value})}/>}</label>)}
      <label className="text-xs font-bold text-slate-300">Local de exibição<select aria-label="Local de exibição" className={inputClass} value={copy.placement} onChange={e=>patch({placement:e.target.value as VipProtectionCopy["placement"]})}><option value="entry">Entrada do sistema</option><option value="product">Card do produto</option><option value="both">Ambos</option></select></label>
      <label className="text-xs font-bold text-slate-300">Público<select aria-label="Público" className={inputClass} value={copy.audience} onChange={e=>patch({audience:e.target.value as VipProtectionCopy["audience"]})}><option value="all">Todos</option><option value="nonactive">Sem assinatura VIP ativa</option></select></label>
      <label className="text-xs font-bold text-slate-300">Tema visual<select aria-label="Tema visual" className={inputClass} value={config.theme} onChange={e=>onChange({...config,theme:e.target.value as VipProtectionConfig["theme"]})}><option value="inherit">Usar cor configurada no VIP</option>{VIP_STOREFRONT_THEMES.map(t=><option key={t.id} value={t.id}>{t.label}</option>)}</select></label>
    </div>
    <div className="flex flex-wrap items-center gap-2"><Eye className="h-5 w-5 text-amber-300"/><h3 className="font-bold">Prévia ao vivo</h3>
      <button type="button" aria-pressed={device==="mobile"} className="rounded-lg border border-white/15 px-3 py-2 text-sm" onClick={()=>setDevice("mobile")}>Celular</button>
      <button type="button" aria-pressed={device==="desktop"} className="rounded-lg border border-white/15 px-3 py-2 text-sm" onClick={()=>setDevice("desktop")}>Computador</button>
    </div>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="text-xs font-bold text-slate-300">Simular cliente<select aria-label="Simular cliente" className={inputClass} value={status} onChange={e=>setStatus(e.target.value as keyof typeof statuses)}><option value="none">Sem VIP</option><option value="active">VIP ativo</option><option value="expiring">Próximo do vencimento</option><option value="expired">VIP expirado</option></select></label>
      <label className="text-xs font-bold text-slate-300">Simular local<select aria-label="Simular local" className={inputClass} value={location} onChange={e=>setLocation(e.target.value as "entry"|"product")}><option value="entry">Entrada</option><option value="product">Card do produto</option></select></label>
    </div>
    <div className="mx-auto w-full min-w-0" style={{maxWidth:device==="mobile"?360:undefined}} data-testid="vip-protection-preview">
      {hidden||!selected?<p className="rounded-xl border border-white/15 p-4 text-sm text-slate-300">Destaque oculto para este cenário. Confira a configuração de exibição.</p>:<VipProtectionOfferView settings={settings} membership={membership} config={config} returnTo="/" selection={selected} compact={location==="product"} preview/>}
    </div>
    <p className="text-xs text-slate-400">O escudo usa SVG e texto real; preço e prazo são lidos da configuração salva. A prévia não realiza pagamentos.</p>
    <div className="flex flex-wrap gap-3">
      <button type="button" data-testid="vip-protection-save" disabled={saving||!dirty} onClick={onSave} className="flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-amber-300 px-4 font-black text-[#251600] disabled:opacity-50"><Save className="h-5 w-5"/>{saving?"Salvando...":"Salvar divulgação VIP"}</button>
      <button type="button" disabled={saving||!dirty} onClick={()=>{onReset();setScope("global")}} className="rounded-xl border border-white/15 px-4 text-sm disabled:opacity-50">Restaurar</button>
    </div>
  </div>;
}

export default function AdminVipProtectionEditor({settings}:{settings:Record<string,string>}){
  const [open,setOpen]=useState(false),[draft,setDraft]=useState<VipProtectionConfig>(()=>readVipProtectionConfig(settings)),[loadedRaw,setLoadedRaw]=useState(settings[VIP_PROTECTION_KEY]??""),[dirty,setDirty]=useState(false),[saving,setSaving]=useState(false);
  // Reuse the existing compact active catalog, not the full form/question payload.
  const catalog=trpc.coupons.products.useQuery(undefined,{enabled:open,staleTime:60_000});
  const utils=trpc.useUtils(),mutation=trpc.settings.update.useMutation();
  const reset=()=>{setDraft(readVipProtectionConfig(settings));setLoadedRaw(settings[VIP_PROTECTION_KEY]??"");setDirty(false)};
  const save=async()=>{
    if(saving||!dirty)return;
    setSaving(true);
    try{
      const latest=await utils.settings.getAll.fetch(undefined,{staleTime:0});
      if((latest[VIP_PROTECTION_KEY]??"")!==loadedRaw)throw new Error("A divulgação foi alterada em outra sessão. Restaure e confira antes de salvar.");
      const value=serializeVipProtectionConfig(draft);
      const result=await mutation.mutateAsync({settings:{[VIP_PROTECTION_KEY]:value}});
      if(!result.success)throw new Error("Gravação não confirmada.");
      setLoadedRaw(value);setDirty(false);
      await utils.settings.getAll.invalidate();
      toast.success("Divulgação VIP salva!");
    }catch(error){toast.error(error instanceof Error?error.message:"Não foi possível salvar a divulgação.");}
    finally{setSaving(false);}
  };
  return <section className="rounded-2xl border border-amber-300/35 bg-[#14121b] p-4 sm:p-5">
    <button type="button" aria-expanded={open} className="flex min-h-11 w-full items-center gap-3 text-left" onClick={()=>{if(!open&&!dirty)reset();setOpen(!open)}}>
      <Megaphone className="h-6 w-6 shrink-0 text-amber-300"/><div className="min-w-0 flex-1"><h2 className="font-black text-amber-200">H2 VIP — Editor de proteção e divulgação</h2><p className="mt-1 text-xs text-slate-400">Textos, campanhas por produto, aparência e prévia.</p></div><Crown className="h-5 w-5 shrink-0 text-amber-300"/>
    </button>
    {open&&<VipProtectionEditor config={draft} onChange={next=>{setDraft(next);setDirty(true)}} catalog={catalog.data??[]} catalogLoading={catalog.isLoading} catalogError={catalog.isError} settings={settings} saving={saving} dirty={dirty} onSave={()=>void save()} onReset={reset}/>}
  </section>;
}
