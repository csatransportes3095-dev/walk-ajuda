import React,{useEffect,useState,type ComponentType,type FormEvent} from "react";
import { call } from "./ChassiCoreAccounts";
import { formatServicePrice,parseServicePrice,serviceAvailabilityLabels,type ServiceVehicle,type ServiceProduct,type ServiceAvailability,type ServiceProductHistory } from "@shared/chassiCoreProducts";

export type VehiclePickerProps={value:ServiceVehicle;onChange:(v:ServiceVehicle)=>void;disabled?:boolean};
const panel="space-y-4 rounded-2xl border border-white/10 bg-[#111111] p-5";
const field="mt-2 w-full rounded-xl border border-white/15 bg-[#191919] px-3 py-3 text-white disabled:opacity-50";
const button="rounded-xl bg-[#8B0000] px-4 py-3 font-bold text-white disabled:opacity-50";
const secondary="rounded-lg border border-white/20 px-3 py-2 text-sm disabled:opacity-50";
const freshVehicle=():ServiceVehicle=>({brand:"",model:"",year:new Date().getFullYear(),manufacture:new Date().getFullYear()});
const errorText=(e:unknown)=>e instanceof Error?e.message:"Não foi possível concluir.";
export function ChassiCoreProducts({Picker}:{Picker:ComponentType<VehiclePickerProps>}){
  const [vehicle,setVehicle]=useState<ServiceVehicle>(freshVehicle);
  const [description,setDescription]=useState("");
  const [price,setPrice]=useState("");
  const [availability,setAvailability]=useState<ServiceAvailability>("inactive");
  const [editing,setEditing]=useState<ServiceProduct|null>(null);
  const [products,setProducts]=useState<ServiceProduct[]>([]);
  const [next,setNext]=useState<number|null>(null);
  const [history,setHistory]=useState<{id:number;entries:ServiceProductHistory[]}|null>(null);
  const [settings,setSettings]=useState<boolean|null>(null);
  const [busy,setBusy]=useState(false);
  const [loaded,setLoaded]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  async function load(after=0){
    const data=await call<{products:ServiceProduct[];next:number|null}>("/admin/products?after="+after);
    setProducts(prev=>after?[...prev,...data.products]:data.products);setNext(data.next);setLoaded(true);
  }
  async function refresh(){setBusy(true);setError("");try{await load();const data=await call<{interestEnabled:boolean}>("/admin/products/settings");setSettings(data.interestEnabled);}catch(e){setError(errorText(e));}finally{setBusy(false);}}
  useEffect(()=>{void refresh();},[]);
  function clear(){setEditing(null);setVehicle(freshVehicle());setDescription("");setPrice("");setAvailability("inactive");}
  function edit(product:ServiceProduct){
    setEditing(product);setVehicle({brand:product.brand,model:product.model,year:product.year,manufacture:product.manufacture});
    setDescription(product.description);setPrice((product.priceCents/100).toFixed(2).replace(".",","));setAvailability(product.availability);setError("");setNotice("");setHistory(null);
    window.scrollTo({top:0,behavior:"auto"});
  }
  async function save(event:FormEvent){
    event.preventDefault();setError("");setNotice("");
    const cents=parseServicePrice(price);
    if(!vehicle.brand||!vehicle.model||vehicle.manufacture>vehicle.year||description.trim().length<3||cents===null){setError("Informe o veículo, a descrição e um preço válido.");return;}
    const details={description:description.trim(),priceCents:cents,availability};
    setBusy(true);
    try{
      const data=await call<{product:ServiceProduct}>(editing?"/admin/products/"+editing.id:"/admin/products",editing?{details,expectedRevision:editing.revision}:{vehicle,details});
      const updated=Boolean(editing);clear();setHistory(null);
      setProducts(prev=>[...prev.filter(p=>p.id!==data.product.id),data.product].sort((a,b)=>a.id-b.id));
      setNotice(updated?"Produto atualizado.":"Produto cadastrado.");
      await load();
    }catch(e){setError(errorText(e));}finally{setBusy(false);}
  }
  async function openHistory(id:number){
    if(history?.id===id){setHistory(null);return;}
    setBusy(true);setError("");setHistory(null);
    try{const result=await call<{entries:ServiceProductHistory[]}>("/admin/products/"+id+"/history");setHistory({id,entries:result.entries});}catch(e){setError(errorText(e));}finally{setBusy(false);}
  }
  async function updateSettings(){
    if(settings===null)return;setBusy(true);setError("");setNotice("");
    try{const data=await call<{interestEnabled:boolean}>("/admin/products/settings",{interestEnabled:!settings});setSettings(data.interestEnabled);setNotice("Recebimento de interesse atualizado.");}catch(e){setError(errorText(e));}finally{setBusy(false);}
  }
  return <>
    <section className={panel}>
      <h2 className="text-xl font-bold">{editing?"Editar produto":"Cadastrar produto"}</h2>
      <p className="text-sm text-white/65">Cadastre o serviço de atendimento autorizado diretamente no ChassiCore. Não depende da vitrine H2.</p>
      <form className="space-y-4" onSubmit={save}>
        {editing?<div className="rounded-xl border border-white/10 p-3"><p className="font-bold">{editing.brandName} · {editing.modelName}</p><p className="text-sm text-white/65">{editing.manufacture}/{editing.year} · Para outro veículo, crie um novo cadastro.</p></div>:<Picker value={vehicle} onChange={setVehicle} disabled={busy}/>}
        <label className="block text-sm">Descrição do atendimento<textarea className={field} required minLength={3} maxLength={500} rows={3} value={description} disabled={busy} placeholder="Descreva o atendimento autorizado, sem dados ou códigos de segurança." onChange={e=>setDescription(e.target.value)}/></label>
        <label className="block text-sm">Preço do atendimento (R$)<input className={field} required inputMode="decimal" maxLength={10} value={price} disabled={busy} placeholder="0,00" onChange={e=>setPrice(e.target.value)}/></label>
        <div><label htmlFor="chassicore-product-availability" className="block text-sm">Disponibilidade</label><select id="chassicore-product-availability" name="availability" className={field} value={availability} disabled={busy} onChange={e=>setAvailability(e.target.value as ServiceAvailability)}>{Object.entries(serviceAvailabilityLabels).map(([v,label])=><option key={v} value={v}>{label}</option>)}</select></div>
        <p className="text-xs text-white/60">Disponível: aparece no catálogo do cliente. Indisponível: informa que não há atendimento. Inativo: não aparece. Nenhuma cobrança é iniciada.</p>
        <div className="flex flex-wrap gap-2"><button className={button+" flex-1"} disabled={busy||!loaded} type="submit">{editing?"Salvar alterações":"Cadastrar produto"}</button>{editing&&<button className={secondary} type="button" disabled={busy} onClick={()=>{clear();setError("");setNotice("");}}>Cancelar edição</button>}</div>
      </form>
      {error&&<p role="alert" className="text-sm text-red-300">{error}</p>}
      {notice&&<p role="status" className="text-sm text-green-300">{notice}</p>}
    </section>
    <section className={panel}>
      <div className="flex items-center justify-between gap-3"><h2 className="text-lg font-bold">Gerenciar produtos</h2><button className={secondary} disabled={busy} onClick={()=>void refresh()}>Atualizar</button></div>
      {loaded&&!products.length&&<p className="text-sm text-white/65">Nenhum produto cadastrado. Use o formulário acima.</p>}
      {products.map(product=><article key={product.id} className="space-y-2 rounded-xl border border-white/15 p-3">
        <p className="font-bold">{product.brandName} · {product.modelName}</p>
        <p className="text-sm text-white/70">{product.manufacture}/{product.year} · {serviceAvailabilityLabels[product.availability]}</p>
        <p className="text-sm break-words">{product.description}</p><p className="font-bold">{formatServicePrice(product.priceCents)}</p>
        <div className="flex gap-2"><button className={secondary} disabled={busy} onClick={()=>edit(product)}>Editar produto</button><button className={secondary} disabled={busy} onClick={()=>void openHistory(product.id)}>{history?.id===product.id?"Ocultar histórico":"Ver histórico"}</button></div>
        {history?.id===product.id&&<div className="space-y-2 rounded-lg border border-white/10 p-3 text-sm"><h3 className="font-bold">Histórico do produto</h3>{history.entries.map(entry=><div key={entry.revision} className="border-b border-white/10 pb-2"><p>Revisão {entry.revision} · {formatServicePrice(entry.priceCents)} · {serviceAvailabilityLabels[entry.availability]}</p><p className="break-words text-white/70">{entry.description}</p><p className="text-xs text-white/55">{new Date(entry.changedAt).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo"})}</p></div>)}</div>}
      </article>)}
      {next!==null&&<button className={secondary} disabled={busy} onClick={async()=>{setBusy(true);try{await load(next);}catch(e){setError(errorText(e));}finally{setBusy(false);}}}>Carregar mais</button>}
    </section>
    <section className={panel}><h2 className="text-lg font-bold">Recebimento de solicitações</h2><p className="text-sm text-white/65">Permite registrar interesse em atendimento, sujeito à confirmação de autorização.</p><button className={secondary} disabled={busy||settings===null} onClick={()=>void updateSettings()}>{settings===null?"Configuração indisponível":settings?"Desativar solicitações":"Ativar solicitações"}</button></section>
  </>;
}
export function ChassiCoreProductAvailability({vehicle}:{vehicle:ServiceVehicle}){
  const [busy,setBusy]=useState(false),[notice,setNotice]=useState(""),[requestError,setRequestError]=useState("");
  const [state,setState]=useState<{key:string;product:Pick<ServiceProduct,"description"|"priceCents"|"availability">|null;appointment:{productId:number}|null;error:boolean}|null>(null);
  const key=new URLSearchParams({brand:vehicle.brand,model:vehicle.model,year:String(vehicle.year),manufacture:String(vehicle.manufacture)}).toString();
  useEffect(()=>{
    let active=true;
    setNotice("");setRequestError("");
    if(vehicle.brand&&vehicle.model&&vehicle.model!=="__missing__"){
      call<{product:Pick<ServiceProduct,"description"|"priceCents"|"availability">|null;appointment?:{productId:number}|null}>("/catalog/product?"+key).then(data=>{if(active)setState({key,product:data.product,appointment:data.appointment||null,error:false});}).catch(()=>{if(active)setState({key,product:null,appointment:null,error:true});});
    }
    return()=>{active=false;};
  },[key]);
  if(!vehicle.brand||!vehicle.model)return null;
  if(vehicle.model==="__missing__")return <p className="rounded-xl border border-white/10 p-3 text-sm">Atendimento em abastecimento.</p>;
  if(!state||state.key!==key)return <p className="text-sm text-white/65">Consultando disponibilidade...</p>;
  if(state.error)return <p role="alert" className="text-sm text-red-300">Não foi possível consultar a disponibilidade.</p>;
  if(!state.product||state.product.availability!=="available")return <p className="rounded-xl border border-white/10 p-3 text-sm">Atendimento em abastecimento.</p>;
  async function request(){const id=state?.appointment?.productId;if(!id)return;setBusy(true);setRequestError("");setNotice("");try{await call("/appointments",{productId:id,inPersonService:true});setNotice("Pedido presencial solicitado. Aguarde contato do ADM.");window.dispatchEvent(new Event("chassicore-appointments"));}catch(e){setRequestError(errorText(e));}finally{setBusy(false);}}
  return <section className="space-y-2 rounded-xl border border-white/15 p-4"><h3 className="font-bold">{state.appointment?"Atendimento disponível":"Agenda em abastecimento"}</h3><p className="break-words text-sm">{state.product.description}</p><p className="text-xl font-bold">{formatServicePrice(state.product.priceCents)}</p><p className="text-xs text-white/65">Atendimento presencial após conferência do titular. Sem pagamento online ou entrega automática.</p>{state.appointment&&<button className={button} disabled={busy||Boolean(notice)} onClick={()=>void request()}>Solicitar atendimento presencial</button>}{notice&&<p role="status" className="text-sm text-green-300">{notice}</p>}{requestError&&<p role="alert" className="text-sm text-red-300">{requestError}</p>}</section>;
}
