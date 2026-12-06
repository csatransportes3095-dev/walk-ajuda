import React, { useEffect, useState, useId } from "react";
import {
  ArrowLeft, ArrowRight, Boxes, Car, FileSpreadsheet, History, KeyRound, LayoutDashboard,
  Package, PackagePlus, Search, SearchCheck, Settings, ShieldCheck, ShoppingCart, UserCheck, Users, Wallet,
} from "lucide-react";
import { filterChassiCoreCatalog } from "@shared/chassiCoreSearch";
import { ChassiCoreAccount, call } from "./ChassiCoreAccounts";
import {
  ChassiCoreCommercialAvailability,
  ChassiCoreMyOrders,
  ChassiCoreMyPurchases,
  ChassiCoreWallet,
  ChassiCoreAdminCommerce,
} from "./ChassiCoreCommerce";
import type { VehiclePickerProps } from "./ChassiCoreProducts";

type CatalogItem = { code: string; name: string };

async function getCatalog(path: string, signal: AbortSignal): Promise<CatalogItem[]> {
  const response = await fetch("/api/fipe/catalog" + path, { credentials: "same-origin", signal });
  if (!response.ok) throw new Error("Não foi possível consultar a FIPE.");
  const data: unknown = await response.json();
  if (!Array.isArray(data) || !data.every(item => item && typeof item.code === "string" && typeof item.name === "string")) {
    throw new Error("Resposta FIPE indisponível.");
  }
  return data;
}

function useCatalog(path: string | null, retry: number) {
  const [items, setItems] = useState<CatalogItem[]>([]);
  const [loadedPath, setLoadedPath] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    setItems([]);
    setLoadedPath(null);
    setError("");
    setLoading(Boolean(path));
    if (path) {
      getCatalog(path, controller.signal).then(data => {
        if (!controller.signal.aborted) { setItems(data); setLoadedPath(path); }
      }).catch(() => {
        if (!controller.signal.aborted) setError("Catálogo FIPE temporariamente indisponível.");
      }).finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    }
    return () => controller.abort();
  }, [path, retry]);
  return { items: loadedPath === path ? items : [], loading: Boolean(path) && (loading || (loadedPath !== path && !error)), error };
}

const field = "mt-2 w-full rounded-xl border border-white/15 bg-[#191919] px-3 py-3 text-white disabled:opacity-50";

function CatalogSearch({label,placeholder,items,value,onChange,disabled=false,missingOption=false}:{
  label:string;placeholder:string;items:CatalogItem[];value:string;onChange:(code:string)=>void;disabled?:boolean;missingOption?:boolean;
}){
  const id=useId();
  const [query,setQuery]=useState("");
  const [open,setOpen]=useState(false);
  const [active,setActive]=useState(-1);
  const selected=value==="__missing__"?"Não encontrei o modelo":items.find(item=>item.code===value)?.name||"";
  const filtered=filterChassiCoreCatalog(items,query).slice(0,80);
  const options=missingOption?[...filtered,{code:"__missing__",name:"Não encontrei o modelo"}]:filtered;
  useEffect(()=>{if(value){setQuery(selected);setOpen(false);setActive(-1);}},[value,selected]);
  useEffect(()=>{if(disabled){setOpen(false);setActive(-1);}},[disabled]);
  function choose(code:string){onChange(code);setQuery(options.find(item=>item.code===code)?.name||"");setOpen(false);setActive(-1);}
  return <div className="relative" onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node|null)){setOpen(false);setActive(-1);setQuery(selected);}}}>
    <label htmlFor={id} className="block text-sm font-medium">{label}</label>
    <div className="relative mt-2">
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-white/50" aria-hidden="true"/>
      <input id={id} className={field+" !mt-0 !pl-10"} type="search" autoComplete="off" placeholder={placeholder}
        role="combobox" aria-autocomplete="list" aria-expanded={open&&!disabled} aria-controls={id+"-options"}
        aria-activedescendant={open&&active>=0?id+"-option-"+active:undefined}
        value={query} disabled={disabled}
        onFocus={()=>{setQuery("");setOpen(true);setActive(-1);}}
        onChange={event=>{if(value)onChange("");setQuery(event.target.value);setOpen(true);setActive(-1);}}
        onKeyDown={event=>{
          if(event.key==="Escape"){setOpen(false);setActive(-1);setQuery(selected);}
          else if(event.key==="ArrowDown"){event.preventDefault();setOpen(true);setActive(index=>Math.min(index+1,options.length-1));}
          else if(event.key==="ArrowUp"){event.preventDefault();setActive(index=>Math.max(index-1,0));}
          else if(event.key==="Enter"&&open&&options[active]){event.preventDefault();choose(options[active].code);}
        }}/>
    </div>
    {open&&!disabled&&<div id={id+"-options"} role="listbox" aria-label={label} className="mt-2 max-h-56 overflow-y-auto rounded-xl border border-white/15 bg-[#191919]">
      {options.length===0?<p className="p-3 text-sm text-white/60">Nenhum resultado encontrado.</p>:options.map((item,index)=><button key={item.code} id={id+"-option-"+index} role="option" aria-selected={active===index||value===item.code} type="button" className={"block w-full border-b border-white/5 px-3 py-3 text-left text-sm last:border-0 "+(active===index?"bg-[#5e1313]":"hover:bg-white/10")} onMouseDown={event=>event.preventDefault()} onClick={()=>choose(item.code)}>{item.name}</button>)}
    </div>}
    {selected&&!open&&<p className="mt-1 text-xs text-white/55">Selecionado: {selected}</p>}
  </div>;
}

function VehicleCatalog({ admin = false }: { admin?: boolean }) {
  const [brand, setBrand] = useState("");
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const [manufacture, setManufacture] = useState(year);
  const [model, setModel] = useState("");
  const [retry, setRetry] = useState(0);
  const brands = useCatalog("/brands", retry);
  const years = Array.from({ length: new Date().getFullYear() + 2 - 1980 }, (_, index) => String(new Date().getFullYear() + 1 - index));
  const models = useCatalog(brand ? "/brands/" + encodeURIComponent(brand) + "/models?year=" + encodeURIComponent(year) : null, retry);
  const error = brands.error || models.error;
  const [enabled,setEnabled]=useState(false);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState("");
  const [configError,setConfigError]=useState("");
  const [commercialAvailability,setCommercialAvailability]=useState<{key:string;hasAvailableStock:boolean}|null>(null);
  useEffect(()=>{
    if(admin)return;
    let cancelled=false;
    setEnabled(false);
    call<{interestEnabled:boolean}>("/catalog/config").then(data=>{if(!cancelled){setEnabled(data.interestEnabled);setConfigError("");}}).catch(()=>{if(!cancelled)setConfigError("Configuração de interesse indisponível.");});
    return ()=>{cancelled=true;};
  },[admin,retry]);
  useEffect(()=>{setNotice("");},[brand,model,year,manufacture]);
  const missing=model==="__missing__";
  const selectedBrandName=brands.items.find(item=>item.code===brand)?.name;
  const selectedModelName=models.items.find(item=>item.code===model)?.name;
  const selectedCommercialKey=[brand,model,year,manufacture].join(":");
  const canRegisterInterest=enabled&&Boolean(brand&&model)&&(
    missing||(commercialAvailability?.key===selectedCommercialKey&&!commercialAvailability.hasAvailableStock)
  );
  async function interest(){
    if(!enabled||!brand||!model||models.loading||error)return;
    setBusy(true);setNotice("");
    try{await call("/catalog/interest",{brand,model:missing?null:model,year:Number(year),manufacture:Number(manufacture)});setNotice("Interesse registrado. Nenhuma compra ou cobrança foi realizada.");}
    catch(e){setNotice(e instanceof Error?e.message:"Não foi possível registrar.");}finally{setBusy(false);}
  }
  return (
    <section className="space-y-4 rounded-2xl border border-white/10 bg-[#111111] p-5 sm:p-6" aria-label="Catálogo FIPE">
      <h2 className="flex items-center gap-2 text-lg font-bold"><Car className="h-5 w-5 text-red-400" /> Catálogo FIPE</h2>
      <CatalogSearch label="Marca" placeholder={brands.loading?"Carregando marcas...":"Digite ou selecione a marca"} items={brands.items} value={brand} disabled={busy||brands.loading||Boolean(brands.error)} onChange={code=>{setBrand(code);setModel("");}}/>
      <div className="grid grid-cols-2 gap-3">
        <label className="block text-sm font-medium">Ano fabricação
          <select className={field} value={manufacture} disabled={busy} onChange={event => setManufacture(event.target.value)}>
            {years.filter(value => Number(value) <= Number(year)).map(value => <option key={value}>{value}</option>)}
          </select>
        </label>
        <label className="block text-sm font-medium">Ano modelo
          <select className={field} value={year} disabled={busy} onChange={event => { const next = event.target.value; setYear(next); if (Number(manufacture) > Number(next)) setManufacture(next); setModel(""); }}>
            {years.map(value => <option key={value}>{value}</option>)}
          </select>
        </label>
      </div>
      <CatalogSearch key={brand+":"+year} label="Modelo / versão" placeholder={!brand?"Selecione a marca primeiro":models.loading?"Carregando modelos...":"Digite ou selecione o modelo"} items={models.items} value={model} disabled={busy||!brand||models.loading||Boolean(models.error)} missingOption={!admin} onChange={setModel}/>
      {error && <div role="alert" className="rounded-xl border border-red-900 bg-red-950/30 p-3 text-sm">{error} <button type="button" className="underline" onClick={() => setRetry(value => value + 1)}>Tentar novamente</button></div>}
      {brand && !models.loading && !models.error && models.items.length === 0 && <p className="text-sm text-white/65">Nenhum modelo retornado para o ano selecionado.</p>}
      {model && (missing
        ? <p role="status" className="rounded-xl border border-white/10 bg-black/30 p-3 text-sm">Veículo selecionado: {selectedBrandName} · Modelo não localizado · {manufacture}/{year}</p>
        : <section role="status" aria-label="Especificações FIPE do modelo selecionado" className="rounded-xl border border-white/10 bg-black/30 p-3 text-sm">
          <h3 className="font-semibold">Especificações FIPE do modelo selecionado</h3>
          <dl className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div><dt className="text-xs text-white/55">Marca</dt><dd>{selectedBrandName}</dd></div>
            <div><dt className="text-xs text-white/55">Modelo / versão</dt><dd>{selectedModelName}</dd></div>
            <div><dt className="text-xs text-white/55">Ano fabricação</dt><dd>{manufacture}</dd></div>
            <div><dt className="text-xs text-white/55">Ano modelo</dt><dd>{year}</dd></div>
          </dl>
          <p className="mt-2 text-xs text-white/55">Disponibilidade e compra correspondem somente a este modelo.</p>
        </section>)}
      {!admin && <>
        {model&&missing&&<p className="rounded-xl border border-white/10 p-3 text-sm">PRODUTO EM ABASTECIMENTO. Registre seu interesse para acompanharmos este modelo.</p>}
        {model&&!missing&&<ChassiCoreCommercialAvailability
          vehicle={{brand,model,year:Number(year),manufacture:Number(manufacture)}}
          onAvailabilityChange={hasAvailableStock=>setCommercialAvailability(
            hasAvailableStock===null?null:{key:selectedCommercialKey,hasAvailableStock},
          )}
        />}
        {configError && <p role="alert" className="text-sm text-red-300">{configError} <button className="underline" onClick={()=>setRetry(value=>value+1)}>Tentar novamente</button></p>}
        {canRegisterInterest && <button className="w-full rounded-xl bg-[#8B0000] px-4 py-3 font-bold text-white disabled:opacity-50" disabled={busy||models.loading||Boolean(error)} onClick={()=>void interest()}>Registrar interesse neste modelo</button>}
        {notice && <p role="status" className="text-sm text-white/80">{notice}</p>}
      </>}
    </section>
  );
}

function ServiceVehiclePicker({value,onChange,disabled=false}:VehiclePickerProps){
  const [retry,setRetry]=useState(0);
  const brands=useCatalog("/brands",retry);
  const models=useCatalog(value.brand?"/brands/"+encodeURIComponent(value.brand)+"/models?year="+value.year:null,retry);
  const years=Array.from({length:new Date().getFullYear()+2-1980},(_,i)=>new Date().getFullYear()+1-i);
  const error=brands.error||models.error;
  return <div className="space-y-3">
    <CatalogSearch label="Marca" placeholder={brands.loading?"Carregando marcas...":"Digite ou selecione a marca"} items={brands.items} value={value.brand} disabled={disabled||brands.loading||Boolean(brands.error)} onChange={brand=>onChange({...value,brand,model:""})}/>
    <div className="grid grid-cols-2 gap-3">
      <label className="block text-sm">Ano fabricação<select className={field} value={value.manufacture} disabled={disabled} onChange={e=>onChange({...value,manufacture:Number(e.target.value)})}>{years.filter(y=>y<=value.year).map(y=><option key={y}>{y}</option>)}</select></label>
      <label className="block text-sm">Ano modelo<select className={field} value={value.year} disabled={disabled} onChange={e=>{const year=Number(e.target.value);onChange({...value,year,manufacture:Math.min(year,value.manufacture),model:""});}}>{years.map(y=><option key={y}>{y}</option>)}</select></label>
    </div>
    <CatalogSearch key={value.brand+":"+value.year} label="Modelo / versão" placeholder={!value.brand?"Selecione a marca primeiro":models.loading?"Carregando modelos...":"Digite ou selecione o modelo"} items={models.items} value={value.model} disabled={disabled||!value.brand||models.loading||Boolean(models.error)} onChange={model=>onChange({...value,model})}/>
    {error&&<p role="alert" className="text-sm text-red-300">{error} <button type="button" className="underline" onClick={()=>setRetry(i=>i+1)}>Tentar novamente</button></p>}
  </div>;
}

const adminMenus=[
  {id:"dashboard",title:"Dashboard",description:"Indicadores reais do catálogo e dos pedidos",Icon:LayoutDashboard},
  {id:"createProduct",title:"Cadastrar produtos",description:"FIPE e dados comerciais",Icon:PackagePlus},
  {id:"manageProducts",title:"Gerenciar produtos",description:"Pesquisar, editar e consultar histórico",Icon:Package},
  {id:"protectedSupply",title:"Fornecimento protegido",description:"Referências não sensíveis e acesso autorizado",Icon:ShieldCheck},
  {id:"bulkReferences",title:"Importação em lote",description:"Importar referências comerciais com validação",Icon:FileSpreadsheet},
  {id:"vinInventory",title:"Estoque por chassi",description:"Uma unidade VIN única por venda",Icon:Car},
  {id:"availability",title:"Disponibilidade",description:"Estoque, abastecimento e movimentações",Icon:Boxes},
  {id:"orders",title:"Pedidos e vendas",description:"Pedidos, pagamentos e fornecimento",Icon:ShoppingCart},
  {id:"customers",title:"Gerenciar clientes",description:"Buscar, bloquear e redefinir senha",Icon:Users},
  {id:"authorizations",title:"Autorizações profissionais",description:"Revisar profissionais e acesso a veículos",Icon:UserCheck},
  {id:"finance",title:"Financeiro",description:"Indicadores calculados dos registros comerciais",Icon:Wallet},
  {id:"demand",title:"Modelos procurados",description:"Demanda registrada no catálogo FIPE",Icon:SearchCheck},
  {id:"movements",title:"Histórico de movimentações",description:"Auditoria de estoque, pedidos e autorizações",Icon:History},
  {id:"settings",title:"Configurações gerais",description:"Canal do fornecedor e disponibilidade das recargas",Icon:Settings},
] as const;
type AdminMenu=typeof adminMenus[number]["id"];
function Shell({ admin = false }: { admin?: boolean }) {
  const [menu,setMenu]=useState<AdminMenu|null>(null);
  function navigate(next:AdminMenu|null){setMenu(next);window.scrollTo({top:0,behavior:"auto"});}
  const current=adminMenus.find(item=>item.id===menu);
  return (
    <main data-chassicore-root className="min-h-screen bg-[#090909] px-4 py-5 text-white">
      <div className="mx-auto max-w-2xl space-y-4">
        <header className="flex items-center gap-3 rounded-2xl bg-[#8B0000] px-4 py-4">
          <KeyRound className="h-7 w-7 shrink-0" aria-hidden="true"/>
          <div><h1 className="!text-2xl !leading-tight font-black tracking-tight">CHASSICORE</h1><p className="text-xs text-white/80">{admin?"Painel administrativo":"Catálogo automotivo"}</p></div>
        </header>
        {admin ? <>
          {menu===null?<><a href="/admin/codes" className="inline-flex items-center gap-2 text-sm text-white/75"><ArrowLeft className="h-4 w-4"/>Voltar ao painel ADM</a>
          <div className="grid grid-cols-2 gap-3">{adminMenus.map(({id,title,description,Icon})=><button type="button" key={id} onClick={()=>navigate(id)} className="flex min-h-32 flex-col items-start gap-2 rounded-xl border border-white/10 bg-[#151515] p-4 text-left hover:border-red-700 focus-visible:ring-2 focus-visible:ring-red-500">
            <Icon className="h-6 w-6 text-red-400" aria-hidden="true"/><span className="text-sm font-bold leading-tight">{title}</span><span className="text-xs leading-relaxed text-white/60">{description}</span>
          </button>)}</div><p className="rounded-xl border border-white/10 px-3 py-2 text-xs text-white/60">Carteira pré-paga e venda de códigos com autorização confirmada no servidor.</p></>:<>
            <button type="button" onClick={()=>navigate(null)} className="flex items-center gap-2 text-sm text-white/75"><ArrowLeft className="h-4 w-4"/>Voltar aos menus</button>
            <p className="text-sm font-semibold text-white/70">{current?.title}</p>
            <ChassiCoreAdminCommerce menu={menu} Picker={ServiceVehiclePicker}/>
          </>}
        </>:<ChassiCoreAccount><ChassiCoreWallet/><VehicleCatalog/><ChassiCoreMyPurchases/><ChassiCoreMyOrders/></ChassiCoreAccount>}
      </div>
    </main>
  );
}

export function ChassiCorePage() { return <Shell />; }
export function AdminChassiCorePage() { return <Shell admin />; }

export function ChassiCoreAdminCard() {
  return (
    <div className="mx-auto max-w-4xl px-4 pt-4">
      <a href="/adm/chassicore" className="flex items-center gap-3 rounded-2xl border border-red-800/70 bg-[#240909] p-4 text-white hover:bg-[#340d0d]">
        <KeyRound className="h-6 w-6 shrink-0 text-red-300" aria-hidden="true" />
        <span className="min-w-0 flex-1"><strong className="block">CHASSICORE</strong><span className="text-xs text-white/70">Administração exclusiva</span></span>
        <ArrowRight className="h-5 w-5 shrink-0" aria-hidden="true" />
      </a>
    </div>
  );
}
