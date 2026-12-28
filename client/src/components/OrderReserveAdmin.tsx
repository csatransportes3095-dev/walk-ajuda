import React,{useState,useRef} from "react";
import {ShieldCheck,LockKeyhole,Archive,MessageCircle,Search,ChevronLeft,ChevronRight,History,PenLine,CheckCircle2,RefreshCw} from "lucide-react";
import {trpc} from "@/lib/trpc";
import {reserveLabels,reserveStateSchema,type ReserveState,type ReserveChange} from "@shared/orderReserve";
import {toast} from "sonner";

type RecordRef={id:number;registrationId:number;revision:number;state:string|null;displayOrder:number;label?:string|null};
export function ReserveClassification({record,released,disabled=false}:{record:RecordRef;released:number;disabled?:boolean}){
  const utils=trpc.useUtils();
  const mutation=trpc.loginData.reserveChange.useMutation({onSuccess:async()=>{
    await Promise.all([utils.loginData.listAdditional.invalidate({registrationId:record.registrationId}),utils.loginData.reserveList.invalidate(),utils.loginData.getDeliverySelection.invalidate({registrationId:record.registrationId})]);
    toast.success("Reserva vinculada ao pedido.");
  },onError:e=>toast.error(e.message)});
  const lock=useRef(false);
  const state=reserveStateSchema.safeParse(record.state);
  if(state.success)return <div className="flex items-center gap-2 rounded-lg border border-violet-400/30 bg-violet-500/10 p-2 text-xs text-violet-200"><ShieldCheck className="h-4 w-4 shrink-0"/><span><strong>{record.label||"Login reserva"}</strong> · {reserveLabels[state.data]} · Gerencie na pasta Reservas H2.</span></div>;
  if(record.state!==null)return <p role="alert" className="text-xs text-amber-300">Classificação desconhecida. Atualize o pedido.</p>;
  if(released!==0||record.displayOrder<2)return null;
  return <button type="button" disabled={disabled||mutation.isPending} onClick={async()=>{
    if(lock.current||!window.confirm("Confirma que esta reserva de garantia está disponível e vinculada legitimamente ao titular? O registro ficará fora da entrega automática e protegido."))return;
    lock.current=true;try{await mutation.mutateAsync({id:record.id,registrationId:record.registrationId,expectedRevision:record.revision,action:"classify"});}catch{}finally{lock.current=false;}
  }} className="flex w-full items-center gap-2 rounded-lg border border-violet-400/30 bg-violet-500/10 px-3 py-3 text-left text-xs font-semibold text-violet-200 disabled:opacity-50"><LockKeyhole className="h-4 w-4 shrink-0"/><span>Definir como login reserva</span></button>;
}
const tabs=[["available","Disponíveis"],["authorized","Autorizadas"],["used","Utilizadas"],["archived","Arquivadas"],["candidates","Adicionar reserva"]] as const;
type Filter=typeof tabs[number][0];
const actions:Record<ReserveState,Array<{action:ReserveChange["action"];label:string;Icon:typeof ShieldCheck}>>={
  available:[{action:"authorize",label:"Autorizar garantia",Icon:ShieldCheck},{action:"rename",label:"Editar nome",Icon:PenLine},{action:"archive",label:"Arquivar",Icon:Archive}],
  authorized:[{action:"use",label:"Marcar utilizada",Icon:CheckCircle2},{action:"withdraw",label:"Recolher autorização",Icon:LockKeyhole},{action:"rename",label:"Editar nome",Icon:PenLine}],
  used:[{action:"archive",label:"Arquivar",Icon:Archive},{action:"rename",label:"Editar nome",Icon:PenLine}],
  archived:[{action:"rename",label:"Editar nome",Icon:PenLine}],
};
const eventLabels:Record<string,string>={classify:"Reserva registrada",authorize:"Garantia autorizada",withdraw:"Autorização recolhida",use:"Utilização registrada",archive:"Arquivada",rename:"Nome atualizado"};
function ReserveHistory({id,registrationId}:{id:number;registrationId:number}){
  const q=trpc.loginData.reserveHistory.useQuery({id,registrationId},{staleTime:0});
  return <div className="space-y-2 border-t border-slate-700 pt-3 text-xs text-slate-300">
    {q.isLoading?<p>Carregando histórico…</p>:q.isError?<p role="alert">Não foi possível consultar o histórico.</p>:!q.data?.length?<p>Nenhum evento registrado.</p>:q.data.map(e=><div key={e.revision} className="flex flex-wrap justify-between gap-2"><span>{eventLabels[e.action]||e.action} · {e.actor}</span><span>{new Date(e.createdAt).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo"})}</span></div>)}
  </div>;
}
export function OrderReserveAdmin(){
  const [state,setState]=useState<Filter>("available"),[draft,setDraft]=useState(""),[search,setSearch]=useState(""),[cursors,setCursors]=useState<Array<number|undefined>>([undefined]),[expanded,setExpanded]=useState<number|null>(null);
  const utils=trpc.useUtils(),lock=useRef(false);
  const q=trpc.loginData.reserveList.useQuery({state,search,beforeId:cursors[cursors.length-1]},{staleTime:0,refetchOnWindowFocus:true,refetchInterval:30000});
  const change=trpc.loginData.reserveChange.useMutation({onSuccess:async(_res,vars)=>{
    await Promise.all([utils.loginData.reserveList.invalidate(),utils.loginData.listAdditional.invalidate({registrationId:vars.registrationId}),utils.loginData.getDeliverySelection.invalidate({registrationId:vars.registrationId}),utils.loginData.reserveHistory.invalidate({registrationId:vars.registrationId,id:vars.id})]);
    toast.success("Garantia atualizada.");
  },onError:e=>toast.error(e.message)});
  const confirmed=q.isSuccess&&!q.isPlaceholderData&&!q.isFetching;
  async function apply(row:RecordRef,action:ReserveChange["action"]){
    if(lock.current||change.isPending||!confirmed)return;
    // Preserve a visible historical name only on explicit classification.
    let label:string|undefined=action==="classify"&&row.label?.trim()?row.label.trim().slice(0,80):undefined;
    if(action==="rename"){const value=window.prompt("Nome da reserva (não informe senhas ou códigos)",row.label||"Login reserva "+row.displayOrder);if(!value?.trim())return;label=value.trim();}
    else if(!window.confirm(action==="authorize"?"Autorizar atendimento da garantia? Nenhuma senha ou autenticador será compartilhado.":action==="archive"?"Arquivar este registro, preservando seu histórico?":action==="use"?"Marcar garantia como utilizada? Ela sairá da lista de disponíveis.":"Confirmar esta alteração da reserva?"))return;
    lock.current=true;try{await change.mutateAsync({registrationId:row.registrationId,id:row.id,expectedRevision:row.revision,action,label});}catch{}finally{lock.current=false;}
  }
  async function notify(row:RecordRef){
    if(lock.current||!confirmed)return;
    const popup=window.open("about:blank","_blank");
    if(!popup){toast.error("Permita a abertura de uma nova janela para avisar pelo WhatsApp.");return;}
    popup.opener=null;lock.current=true;
    try{
      const result=await utils.loginData.reserveNotice.fetch({registrationId:row.registrationId,id:row.id,expectedRevision:row.revision},{staleTime:0});
      if(!result.url)throw Error("Aviso indisponível.");
      popup.location.replace(result.url);
    }catch(e){popup.close();toast.error(e instanceof Error?e.message:"Não foi possível confirmar o destinatário.");}
    finally{lock.current=false;}
  }
  function select(next:Filter){setState(next);setCursors([undefined]);setExpanded(null);}
  return <section aria-label="Reservas H2" className="space-y-4 rounded-2xl border border-slate-700 bg-[#121823] p-3 text-slate-100 sm:p-5">
    <header className="flex items-start gap-3"><div className="rounded-xl bg-violet-400/15 p-3 text-violet-200"><ShieldCheck className="h-6 w-6"/></div><div className="min-w-0 flex-1"><h2 className="text-lg font-bold tracking-tight">H2 Reserva Pro</h2><p className="text-xs text-slate-400">Central de garantias · independente da entrega do pedido</p></div><button aria-label="Atualizar reservas" type="button" onClick={()=>void q.refetch()} disabled={q.isFetching} className="rounded-lg border border-slate-600 p-3 disabled:opacity-50"><RefreshCw className="h-4 w-4"/></button></header>
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{tabs.slice(0,4).map(([key,title])=><button type="button" key={key} aria-pressed={state===key} onClick={()=>select(key)} className={"rounded-xl border p-3 text-left "+(state===key?"border-violet-300/70 bg-violet-400/10":"border-slate-700 bg-[#1b2331]")}><span className="block text-2xl font-bold tabular-nums">{q.isSuccess&&!q.isPlaceholderData?q.data?.counts[key]??0:"—"}</span><span className="text-xs text-slate-300">{title}</span></button>)}</div>
    <form className="flex flex-wrap gap-2" onSubmit={e=>{e.preventDefault();setSearch(draft.trim());setCursors([undefined]);setExpanded(null);}}>
      <label className="flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-slate-600 bg-[#1b2331] px-3"><Search className="h-4 w-4 shrink-0"/><input aria-label="Buscar cliente, telefone ou pedido" value={draft} maxLength={120} onChange={e=>setDraft(e.target.value)} className="min-h-11 w-full min-w-0 bg-transparent text-sm outline-none" placeholder="Cliente, telefone ou pedido"/></label><button type="submit" className="rounded-lg bg-slate-700 px-4 text-sm font-semibold">Buscar</button>
    </form>
    <button type="button" aria-pressed={state==="candidates"} onClick={()=>select("candidates")} className="min-h-11 rounded-lg border border-violet-300/40 px-4 text-sm font-semibold text-violet-200">+ Adicionar reserva existente</button>
    {state==="candidates"?<p className="text-xs text-slate-400">Aqui aparecem os logins adicionais já cadastrados e ainda não liberados, incluindo os nomes antigos. Confira o titular e defina apenas os logins que realmente são reservas. Nenhum registro é classificado automaticamente.</p>:<p className="text-xs text-slate-400">Já tinha logins de reserva antes deste módulo? Use “Adicionar reserva existente” para localizar os registros antigos pelo nome, cliente, telefone ou pedido. Eles continuam separados das reservas classificadas.</p>}
    {q.isFetching&&<p role="status" className="text-xs text-slate-400">Atualizando reservas…</p>}
    {q.isError&&<div role="alert" className="rounded-lg border border-amber-400/30 p-3 text-sm text-amber-200">Não foi possível confirmar a lista. Nenhuma ação foi realizada. <button onClick={()=>void q.refetch()} className="underline">Tentar novamente</button></div>}
    {q.isSuccess&&!q.isPlaceholderData&&q.data.rows.length===0&&<p className="rounded-xl border border-dashed border-slate-600 p-5 text-center text-sm text-slate-400">{q.data.nextCursor?"Nenhum registro nesta página. Use Próxima para continuar a busca.":"Nenhum registro neste filtro."}</p>}
    {q.isSuccess&&!q.isPlaceholderData&&q.data.rows.map(row=>{
      const whats=confirmed&&row.canNotify&&["entregue","pedido_entregue"].includes(row.orderStatus||"")&&(row.state==="available"||row.state==="authorized");
      const allowed=confirmed&&!change.isPending;
      return <article key={row.id} className="space-y-3 rounded-xl border border-slate-700 bg-[#1b2331] p-3">
        <div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0"><p className="text-xs text-slate-400">Pedido {row.orderNumber?"#"+row.orderNumber:"· registro "+row.registrationId} · {row.orderStatus||"Situação indisponível"}</p><h3 className="break-words font-semibold">{row.customerName||"Cadastro a conferir"}</h3><p className="break-words text-sm text-violet-200">{row.label||"Login "+row.displayOrder}</p></div><span className="rounded-full bg-slate-800 px-2 py-1 text-xs text-slate-300">{row.state?reserveLabels[row.state]:"Não classificado"}</span></div>
        {!row.canNotify&&<p className="text-xs text-amber-200">Titularidade/contato indisponível. Aviso e autorização bloqueados até revisão.</p>}
        <div className="flex flex-wrap gap-2">
          {!row.state?<button type="button" disabled={!allowed||!row.canNotify} onClick={()=>void apply(row,"classify")} className="min-h-11 rounded-lg bg-violet-400/20 px-3 text-xs font-semibold text-violet-100 disabled:opacity-50">Definir como reserva</button>:actions[row.state].map(({action,label,Icon})=><button key={action} type="button" disabled={!allowed||(action==="authorize"&&(!row.canNotify||!["entregue","pedido_entregue"].includes(row.orderStatus||"")))} onClick={()=>void apply(row,action)} className="flex min-h-11 items-center gap-2 rounded-lg border border-slate-600 px-3 text-xs font-medium disabled:opacity-50"><Icon className="h-4 w-4"/>{label}</button>)}
          {whats&&<button type="button" disabled={!allowed} onClick={()=>void notify(row)} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-emerald-500/40 px-3 text-xs font-semibold text-emerald-300 disabled:opacity-50"><MessageCircle className="h-4 w-4"/>Avisar pelo WhatsApp</button>}
          {row.state&&<button type="button" onClick={()=>setExpanded(prev=>prev===row.id?null:row.id)} aria-expanded={expanded===row.id} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-slate-600 px-3 text-xs"><History className="h-4 w-4"/>Histórico</button>}
        </div>
        {expanded===row.id&&<ReserveHistory id={row.id} registrationId={row.registrationId}/>}
      </article>;
    })}
    <div className="flex justify-between gap-2"><button type="button" disabled={cursors.length<=1||q.isFetching} onClick={()=>{setCursors(old=>old.slice(0,-1));setExpanded(null);}} className="flex items-center gap-1 rounded-lg border border-slate-700 p-2 text-xs disabled:opacity-40"><ChevronLeft className="h-4 w-4"/>Anterior</button><button type="button" disabled={!q.data?.nextCursor||!confirmed} onClick={()=>{if(q.data?.nextCursor)setCursors(old=>[...old,q.data.nextCursor!]);setExpanded(null);}} className="flex items-center gap-1 rounded-lg border border-slate-700 p-2 text-xs disabled:opacity-40">Próxima<ChevronRight className="h-4 w-4"/></button></div>
  </section>;
}
