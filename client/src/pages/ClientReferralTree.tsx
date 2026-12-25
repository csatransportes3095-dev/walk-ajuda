import { useEffect, useState } from "react";
import { useLocation, useSearch } from "wouter";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { ArrowLeft, Search, History, ShoppingBag, Network, UserRound, List, RefreshCw, ExternalLink, AlertCircle } from "lucide-react";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";
import { referralDirectoryPhone } from "@shared/adminReferralDirectory";
import { classifyAdminCommission, ADMIN_COMMISSION_FILTER_LABELS } from "@shared/adminCommissionFilters";

type Outputs=inferRouterOutputs<AppRouter>;
type Snapshot=NonNullable<Outputs["referrals"]["adminTreeDetail"]>;
type Node=Snapshot["root"];
type Commission=Outputs["orderStatus"]["listCommissions"][number];
type Order=Node["orders"][number];
type Filter="all"|"orders"|"delivered"|"none"|"paid"|"waiting";
const money=(cents:number)=>new Intl.NumberFormat("pt-BR",{style:"currency",currency:"BRL"}).format(cents/100);
const date=(value:number|null)=>value!=null&&Number.isFinite(value)?new Date(value).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo",dateStyle:"short",timeStyle:"short"}):"Não informado";
const orderTitle=(order:Order)=>order.orderNumber?"Pedido #"+order.orderNumber:"Pedido sem número • cadastro "+order.registrationId;
const activeOrders=(node:Node)=>node.orders.filter(order=>!order.deleted);

function Photo({node}:{node:Node}){
  const [failed,setFailed]=useState(false);
  useEffect(()=>setFailed(false),[node.profilePhotoUrl]);
  return node.profilePhotoUrl&&!failed?<img src={node.profilePhotoUrl} onError={()=>setFailed(true)} loading="lazy" decoding="async" alt="" className="h-12 w-12 shrink-0 rounded-full border border-purple-400/50 object-cover"/>:
    <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-purple-500/20 text-purple-300"><UserRound className="h-6 w-6"/></span>;
}

function OrderSummary({order}:{order:Order}){
  return <div className="space-y-1 rounded-lg border border-white/10 bg-slate-950/60 p-2.5">
    <div className="flex flex-wrap items-center justify-between gap-1"><span className="text-xs font-bold text-cyan-300">{orderTitle(order)}</span>
      <span className={`rounded-full px-2 py-1 text-[10px] font-bold ${order.status==="pedido_entregue"?"bg-emerald-500/15 text-emerald-300":order.status==="cancelado"?"bg-red-500/15 text-red-300":"bg-blue-500/15 text-blue-200"}`}>{order.statusLabel}</span></div>
    <p className="break-words text-sm font-semibold text-white">{order.serviceName||"Produto não informado"}</p>
    {order.serviceOption&&<p className="break-words text-xs text-slate-300">{order.serviceOption}</p>}
    <p className="text-xs text-slate-300">Valor registrado: <strong className="text-white">{order.pricePaid||"Não informado"}</strong></p>
    <p className="text-[11px] text-slate-400">Compra/registro: {date(order.submittedAt)}</p>
    {(order.deleted||order.archived)&&<p className="text-xs text-amber-300">{order.deleted?"Na lixeira":"Arquivado"}</p>}
  </div>;
}

function CustomerCard({node,role,selected,onExplore,onHistory,commissions}:{node:Node;role:string;selected?:boolean;onExplore:()=>void;onHistory:()=>void;commissions:Commission[]|null}){
  const latest=activeOrders(node)[0];
  return <Card className={`w-full max-w-sm space-y-3 border p-3 text-left ${selected?"border-purple-400 bg-purple-950/70 shadow-lg shadow-purple-900/40":"border-slate-600/70 bg-slate-900/85"}`}>
    <div className="flex items-center gap-3"><Photo node={node}/><div className="min-w-0 flex-1">
      <p className="text-[10px] font-bold uppercase tracking-wide text-purple-300">{role}</p>
      <p className="break-words text-sm font-bold leading-tight text-white">{node.name}</p>
      <p className="text-xs text-slate-300">{node.phone} {node.customerNumber!=null&&" • #"+node.customerNumber}</p>
      <p className={`text-xs ${node.blocked?"text-red-300":"text-emerald-300"}`}>{node.blocked?"Cadastro bloqueado":"Cadastro não bloqueado"}</p>
    </div></div>
    <div className="flex flex-wrap gap-2 text-[11px]"><span className="rounded-full bg-purple-500/15 px-2 py-1 text-purple-200">{node.totalReferred} indicações</span>
      <span className="rounded-full bg-cyan-500/15 px-2 py-1 text-cyan-200">{node.identityReady?node.orderCount+" pedidos":"Pedidos indisponíveis"}</span></div>
    {node.referralSource==="legacy-name"&&<p className="text-[10px] text-amber-300">Vínculo antigo por nome único</p>}
    {latest?<OrderSummary order={latest}/>:<p className="rounded-lg border border-slate-700 p-2 text-xs text-slate-300">{node.identityReady?"Nenhum pedido fora da lixeira":"Identidade telefônica ambígua ou inválida; pedidos não associados."}</p>}
    {commissions!==null&&commissions.length>0&&<div className="space-y-1 rounded-lg bg-emerald-950/40 p-2 text-xs">
      {commissions.map(c=><div key={c.registrationId} className="text-emerald-200">Comissão da indicação: {money(c.commissionValue||0)} • {ADMIN_COMMISSION_FILTER_LABELS[classifyAdminCommission(c)]}{c.pixRequestedAt&&classifyAdminCommission(c)==="liberado"?" • PIX solicitado":""}</div>)}
    </div>}
    <Button type="button" onClick={onHistory} className="w-full bg-purple-600 text-white hover:bg-purple-700"><History className="mr-2 h-4 w-4"/> Histórico completo</Button>
    {latest&&!latest.archived&&!latest.deleted&&<a className="flex items-center justify-center gap-1 rounded-md border border-cyan-500/30 px-2 py-2 text-xs font-bold text-cyan-200 hover:bg-cyan-500/10" href={"/admin/orders?search="+encodeURIComponent(latest.orderNumber?"#"+latest.orderNumber:node.phone)}><ShoppingBag className="h-4 w-4"/> {latest.orderNumber?"Ver pedido":"Ver pedidos do cliente"} <ExternalLink className="h-3 w-3"/></a>}
    {!selected&&<Button type="button" variant="outline" disabled={!node.identityReady} className="w-full border-purple-400/30 bg-transparent text-purple-200 hover:bg-purple-900/50" onClick={onExplore}><Network className="mr-2 h-4 w-4"/> Ver indicações</Button>}
  </Card>;
}

export default function ClientReferralTree(){
  const [,navigate]=useLocation();
  const search=useSearch();
  const selectedPhone=referralDirectoryPhone(new URLSearchParams(search).get("phone"));
  const [draft,setDraft]=useState(selectedPhone);
  const [filter,setFilter]=useState<Filter>("all");
  const [view,setView]=useState<"tree"|"list">("tree");
  const [historyId,setHistoryId]=useState<number|null>(null);
  const [searchError,setSearchError]=useState("");
  const [limit,setLimit]=useState(24);
  useEffect(()=>{setDraft(selectedPhone);setHistoryId(null);setFilter("all");setLimit(24);setSearchError("");},[selectedPhone]);
  const query=trpc.referrals.adminTreeDetail.useQuery({phone:selectedPhone},{enabled:!!selectedPhone,staleTime:0,refetchOnWindowFocus:false});
  const commissions=trpc.orderStatus.listCommissions.useQuery(undefined,{enabled:!!selectedPhone&&!!query.data,refetchOnWindowFocus:false,staleTime:0});
  const data=query.isError||!query.data||referralDirectoryPhone(query.data.root.phone)!==selectedPhone?null:query.data;
  const commissionRows=commissions.isError?null:commissions.data??null;
  function explore(phone:string){
    const key=referralDirectoryPhone(phone);
    if(!key){setSearchError("Informe um telefone brasileiro com DDD.");return;}
    setSearchError("");if(key===selectedPhone){void query.refetch();return;}
    navigate("/admin/referral-tree?phone="+encodeURIComponent(key));
  }
  function commissionFor(node:Node,owner:Node|undefined):Commission[]|null{
    if(!commissionRows||!node.identityReady)return null;
    if(!owner)return [];
    const referrer=referralDirectoryPhone(owner.phone),phone=referralDirectoryPhone(node.phone);
    const registrations=new Set(node.orders.map(order=>order.registrationId));
    return commissionRows.filter(c=>registrations.has(c.registrationId)&&referralDirectoryPhone(c.phone)===phone&&
      referralDirectoryPhone(c.referredByPhone)===referrer&&(!c.frozenReferrerPhone||referralDirectoryPhone(c.frozenReferrerPhone)===referrer));
  }
  const children=data?.children??[];
  const paid=commissionRows&&data?children.filter(node=>commissionFor(node,data.root)?.some(c=>classifyAdminCommission(c)==="paid")).length:null;
  const waiting=commissionRows&&data?children.filter(node=>commissionFor(node,data.root)?.some(c=>classifyAdminCommission(c)==="liberado")).length:null;
  const effectiveFilter=(!commissionRows&&(filter==="paid"||filter==="waiting"))?"all":filter;
  const visible=children.filter(node=>{
    if(effectiveFilter==="orders")return node.orderCount>0;
    if(effectiveFilter==="delivered")return node.deliveredCount>0;
    if(effectiveFilter==="none")return node.identityReady&&node.orderCount===0;
    if(effectiveFilter==="paid")return commissionFor(node,data?.root)?.some(c=>classifyAdminCommission(c)==="paid");
    if(effectiveFilter==="waiting")return commissionFor(node,data?.root)?.some(c=>classifyAdminCommission(c)==="liberado");
    return true;
  });
  const person=data&&[data.root,...(data.parent?[data.parent]:[]),...children].find(node=>node.id===historyId);
  const personOwner=person&&data?(person.id===data.root.id?data.parent??undefined:data.children.some(n=>n.id===person.id)?data.root:undefined):undefined;
  const historyCommissions=person?commissionFor(person,personOwner):null;
  const filters:Array<{key:Filter;label:string;count:number|null}>=[
    {key:"all",label:"Indicados diretos",count:data?.stats.total??null},
    {key:"orders",label:"Com pedidos",count:data?.stats.withOrders??null},
    {key:"delivered",label:"Com entrega",count:data?.stats.delivered??null},
    {key:"none",label:"Sem pedido",count:data?.stats.withoutOrders??null},
    {key:"paid",label:"Comissão paga",count:paid},
    {key:"waiting",label:"Aguardando pagamento",count:waiting}
  ];
  const card=(node:Node,role:string,selected=false,owner?:Node)=><CustomerCard key={node.id} node={node} role={role} selected={selected}
    onExplore={()=>explore(node.phone)} onHistory={()=>setHistoryId(node.id)} commissions={commissionFor(node,owner)}/>;
  return <div className="min-h-screen bg-gradient-to-br from-slate-950 via-purple-950 to-slate-950 p-3 text-white sm:p-5">
    <div className="mx-auto max-w-7xl space-y-5">
      <header className="flex items-center gap-3">
        <Button variant="ghost" size="icon" onClick={()=>navigate("/admin/customers")} aria-label="Voltar aos clientes"><ArrowLeft className="h-5 w-5 text-purple-300"/></Button>
        <div><h1 className="text-xl font-black sm:text-3xl">Central de Indicações</h1><p className="text-xs text-purple-200">Árvore, pedidos e histórico comercial • consulta ADM</p></div>
      </header>
      <form onSubmit={e=>{e.preventDefault();explore(draft);}} className="flex flex-wrap gap-2 rounded-xl border border-purple-500/30 bg-slate-900/60 p-3">
        <input type="tel" aria-label="Telefone do cliente" value={draft} onChange={e=>setDraft(e.target.value)} placeholder="Telefone com DDD" className="min-w-0 flex-1 rounded-lg border border-purple-500/30 bg-slate-800 px-3 py-2 text-sm"/>
        <Button type="submit" className="bg-purple-600 hover:bg-purple-700"><Search className="mr-1 h-4 w-4"/> Buscar</Button>
        {searchError&&<p role="alert" className="w-full text-xs text-amber-300">{searchError}</p>}
      </form>
      {!selectedPhone?<Card className="bg-slate-900/70 p-8 text-center text-slate-200">Informe o telefone de um cliente para consultar sua rede.</Card>:
       query.isError?<Card role="alert" className="space-y-3 border-red-500/40 bg-slate-900 p-5 text-slate-100"><p className="font-bold text-red-300"><AlertCircle className="mr-2 inline h-4 w-4"/> Não foi possível carregar a árvore</p><p className="text-sm">{query.error.message}</p><Button onClick={()=>void query.refetch()} disabled={query.isFetching}>Tentar novamente</Button></Card>:
       query.isLoading||query.data===undefined||(query.data!==null&&data===null)?<p role="status" className="py-12 text-center text-purple-200">Consultando vínculos e pedidos...</p>:
       !data?<Card className="bg-slate-900 p-6 text-center text-slate-200">Cadastro ativo não encontrado.</Card>:<>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
          {filters.map(item=><button key={item.key} type="button" disabled={item.count===null} aria-pressed={effectiveFilter===item.key} onClick={()=>{setFilter(item.key);setLimit(24);}}
            className={`rounded-xl border p-3 text-left disabled:opacity-60 ${effectiveFilter===item.key?"border-purple-400 bg-purple-800/40":"border-slate-700 bg-slate-900/70"}`}>
            <p className="text-2xl font-black text-purple-200">{item.count??"—"}</p><p className="text-xs text-slate-300">{item.label}</p>
          </button>)}
        </div>
        {(!commissionRows||!data.scheduleAvailable||data.stats.identityUnavailable>0)&&<div role="status" className="rounded-lg border border-amber-400/30 bg-amber-950/40 p-3 text-xs text-amber-200">
          {!commissionRows&&<p>Comissões {commissions.isFetching?"em consulta":"indisponíveis"}; a árvore e os pedidos continuam disponíveis. {commissions.isError&&<button className="underline" onClick={()=>void commissions.refetch()}>Tentar novamente</button>}</p>}
          {!data.scheduleAvailable&&<p>Agendamentos temporariamente indisponíveis.</p>}
          {data.stats.identityUnavailable>0&&<p>{data.stats.identityUnavailable} indicado(s) com telefone ambíguo ou inválido; pedidos não associados.</p>}
        </div>}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-2"><Button variant="outline" aria-pressed={view==="tree"} className={view==="tree"?"bg-purple-700 text-white":"bg-slate-900 text-slate-200"} onClick={()=>setView("tree")}><Network className="mr-1 h-4 w-4"/> Árvore</Button>
          <Button variant="outline" aria-pressed={view==="list"} className={view==="list"?"bg-purple-700 text-white":"bg-slate-900 text-slate-200"} onClick={()=>setView("list")}><List className="mr-1 h-4 w-4"/> Lista detalhada</Button></div>
          <Button variant="ghost" disabled={query.isFetching} onClick={()=>{void query.refetch();void commissions.refetch();}}><RefreshCw className="mr-1 h-4 w-4"/> Atualizar</Button>
        </div>
        <section className="space-y-4 rounded-2xl border border-purple-500/30 bg-slate-950/45 p-3 sm:p-5">
          {data.parent&&<div className="flex flex-col items-center gap-1"><p className="text-xs text-purple-300">Quem indicou o cliente pesquisado</p>{card(data.parent,"Indicador anterior")}<div className="h-6 w-px bg-purple-400"/></div>}
          {!data.parent&&data.root.referredBy&&<p className="text-center text-xs text-amber-200">Indicador informado: {data.root.referredBy} (sem vínculo inequívoco com outro cadastro ativo)</p>}
          <div className="flex justify-center">{card(data.root,"Cliente pesquisado",true,data.parent??undefined)}</div>
          <div className="flex flex-col items-center">{view==="tree"&&<div className="h-7 w-px bg-purple-400"/>}<p className="text-center text-sm font-bold text-purple-200">Indicados diretos • {visible.length} de {children.length}</p></div>
          {visible.length===0?<p className="py-6 text-center text-sm text-slate-300">Nenhum indicado neste filtro.</p>:
          <div className={view==="tree"?"grid grid-cols-1 justify-items-center gap-3 border-t border-purple-400/30 pt-4 sm:grid-cols-2 lg:grid-cols-3":"space-y-3"}>
            {visible.slice(0,limit).map(node=>view==="tree"?card(node,"Cliente indicado",false,data.root):
              <div key={node.id} className="grid gap-3 rounded-xl border border-slate-700 bg-slate-900/60 p-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                <div className="flex justify-center md:justify-start">{card(node,"Cliente indicado",false,data.root)}</div>
                <div className="space-y-2"><p className="text-xs font-bold uppercase text-cyan-200">Pedidos fora da lixeira ({activeOrders(node).length})</p>
                  {activeOrders(node).map(order=><OrderSummary key={order.registrationId+"_"+order.subOrderIndex} order={order}/>)}
                  {!activeOrders(node).length&&<p className="text-xs text-slate-300">Nenhum pedido fora da lixeira disponível.</p>}
                </div>
              </div>)}
          </div>}
          {limit<visible.length&&<Button variant="outline" className="w-full bg-slate-900 text-white" onClick={()=>setLimit(n=>n+24)}>Mostrar mais {Math.min(24,visible.length-limit)}</Button>}
        </section>
        <p className="text-xs text-slate-400">Contagem baseada nos vínculos atuais do cadastro, não no contador histórico. Clientes sem pedidos também aparecem. As comissões são apenas consultadas.</p>
       </>}
      <Dialog open={!!person} onOpenChange={open=>{if(!open)setHistoryId(null);}}>
        {person&&<DialogContent className="max-h-[88vh] max-w-[calc(100%-1.5rem)] overflow-y-auto border-purple-500/40 bg-slate-950 text-white sm:max-w-3xl">
          <DialogHeader><DialogTitle>Histórico • {person.name}</DialogTitle><DialogDescription className="text-slate-300">Cadastro {person.customerNumber!=null?"#"+person.customerNumber:"sem número"} • {person.phone} • criado em {date(person.createdAt)}</DialogDescription></DialogHeader>
          <div className="space-y-4">
            <div className="rounded-lg border border-purple-500/30 p-3 text-sm"><p>Indicador informado: {person.referredBy||"Não informado"}</p><p>Indicados diretos: {person.totalReferred}</p><p>Cadastro: {person.blocked?"Bloqueado":"Não bloqueado"}</p></div>
            <div className="space-y-2"><h3 className="font-bold text-cyan-200">Pedidos e histórico de status</h3>
              {!person.identityReady?<p className="text-sm text-amber-300">Identidade não inequívoca; consulta dos pedidos bloqueada.</p>:!person.orders.length?<p className="text-sm text-slate-300">Nenhum pedido registrado.</p>:
              person.orders.map(order=><details key={order.registrationId+"_"+order.subOrderIndex} className="rounded-xl border border-slate-700 p-3" open={person.orders.length===1||undefined}>
                <summary className="cursor-pointer text-sm font-bold text-white">{orderTitle(order)} • {order.statusLabel}</summary>
                <div className="mt-3 space-y-3"><OrderSummary order={order}/>
                  <p className="text-xs text-slate-300">Entrega: {order.deliveredAt?date(order.deliveredAt):"Não registrada"} • Última atualização: {date(order.latestAt)}</p>
                  <p className="text-xs text-slate-300">Agendamento: {!data?.scheduleAvailable?"Indisponível":order.appointment?[order.appointment.status==="confirmed"?"Confirmado":order.appointment.status==="completed"?"Concluído":order.appointment.status==="cancelled"?"Cancelado":"Pendente",order.appointment.date,order.appointment.time].filter(Boolean).join(" • "):"Não registrado"}</p>
                  <ol className="ml-2 space-y-2 border-l border-purple-500/40 pl-4">{order.events.map(event=><li key={event.id} className="text-sm"><p className="font-semibold text-slate-100">{event.statusLabel}</p><p className="text-xs text-slate-400">{date(event.at)}</p></li>)}</ol>
                  {!order.archived&&!order.deleted&&<a className="inline-flex items-center gap-1 text-sm font-semibold text-cyan-300 underline" href={"/admin/orders?search="+encodeURIComponent(order.orderNumber?"#"+order.orderNumber:person.phone)}>Abrir no painel de pedidos <ExternalLink className="h-3 w-3"/></a>}
                </div>
              </details>)}
            </div>
            <div className="space-y-2 rounded-xl border border-emerald-500/30 p-3"><h3 className="font-bold text-emerald-200">Comissão desta indicação</h3>
              {!historyCommissions?<p className="text-xs text-slate-300">Consulta indisponível.</p>:!personOwner?<p className="text-xs text-slate-300">Sem indicador identificado nesta consulta.</p>:!historyCommissions.length?<p className="text-xs text-slate-300">Sem registro de comissão associado ao vínculo atual.</p>:
              historyCommissions.map(c=><div key={c.registrationId} className="rounded-lg bg-emerald-950/50 p-2 text-sm text-emerald-100">
                <p>{money(c.commissionValue||0)} • {ADMIN_COMMISSION_FILTER_LABELS[classifyAdminCommission(c)]}</p>
                {c.batchId&&<p className="text-xs">Lote #{c.batchId}</p>}
                {c.pixRequestedAt&&<p className="text-xs">PIX solicitado • {date(c.pixRequestedAt)}</p>}
                {c.referralInvalidReason&&<p className="text-xs text-amber-200">{c.referralInvalidReason}</p>}
              </div>)}
              <a href="/admin/commissions" className="text-xs font-semibold text-cyan-300 underline">Abrir Central de Comissões</a>
            </div>
          </div>
        </DialogContent>}
      </Dialog>
    </div>
  </div>;
}
