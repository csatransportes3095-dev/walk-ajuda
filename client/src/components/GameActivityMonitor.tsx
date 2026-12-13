import {useState} from "react";
import {trpc} from "@/lib/trpc";
type Game="jacare"|"blackjack";
type Filter={game?:Game;status:"all"|"online"|"offline";days:1|7|30;customer?:string};
const initial:Filter={status:"online",days:7};
const labels:Record<Game,string>={jacare:"Jacaré Dourado",blackjack:"Blackjack 21"};
const when=(n:number)=>new Date(n).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo"});
const duration=(ms:number)=>{const s=Math.floor(ms/1000);return [Math.floor(s/3600)+"h",String(Math.floor(s%3600/60)).padStart(2,"0")+"min",String(s%60).padStart(2,"0")+"s"].join(" ");};
const inputClass="mt-1 block w-full rounded-lg bg-[#102821] border border-white/20 p-2";
function Rounds({id}:{id:string}){
  const [open,setOpen]=useState(false);
  const q=trpc.jacareDemo.gameActivityRounds.useQuery({id},{enabled:open,retry:false,refetchOnWindowFocus:false,staleTime:60_000});
  return <div className="text-sm">
    <button type="button" className="underline text-emerald-300" onClick={()=>setOpen(v=>!v)}>{open?"Ocultar rodadas":"Consultar rodadas concluídas"}</button>
    {open&&<div className="mt-1">{q.isError?"Falha na consulta.":q.data?<span><strong>{q.data.rounds.toLocaleString("pt-BR")}</strong> rodadas confirmadas no intervalo estimado. <button type="button" className="underline ml-2" onClick={()=>void q.refetch()}>Atualizar</button></span>:"Consultando..."}</div>}
  </div>;
}
function Panel(){
  const [draft,setDraft]=useState<Filter>(initial),[filter,setFilter]=useState<Filter>(initial),[page,setPage]=useState(0);
  const q=trpc.jacareDemo.gameActivity.useQuery({...filter,page},{retry:false,staleTime:45_000,refetchInterval:page===0?60_000:false,refetchIntervalInBackground:false,refetchOnWindowFocus:false});
  const d=q.data;
  const customer=draft.customer?.trim()??"",valid=!customer||/^\d+$/.test(customer)&&Number(customer)<=2147483647||customer.length>=3&&!/^\d+$/.test(customer);
  const stats=d?[["Online (clientes únicos)",d.totals.online],["Jacaré online",d.totals.jacare],["Blackjack online",d.totals.blackjack],["Sessões em 24h",d.totals.day],["Sessões em 7 dias",d.totals.week],["Sessões em 30 dias",d.totals.month]] as const:[];
  return <>
    <p className="text-sm text-white/75">Presença recente com a página visível. O tempo é estimado; o tempo de interação considera apenas janelas com toque/clique ou tecla, sem registrar seu conteúdo. Abas do mesmo jogo e cliente são agrupadas. A saída é inferida pela última presença, não pelo fechamento exato da página.</p>
    {d&&<><div className="grid grid-cols-2 lg:grid-cols-3 gap-2">{stats.map(([label,value])=><div key={label} className="rounded-lg bg-black/30 p-3"><p className="text-xs text-white/70">{label}</p><strong className="text-xl">{value.toLocaleString("pt-BR")}</strong></div>)}</div>
      <p className="text-xs text-white/60">Totais globais · última consulta {when(d.now)} · offline após {d.timeoutMs/1000}s sem presença · retenção {d.retentionDays} dias. Atualiza a cada minuto na primeira página, somente com painel visível.</p></>}
    <form className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4 items-end" onSubmit={e=>{e.preventDefault();if(valid){setFilter({...draft,customer:customer||undefined});setPage(0);}}}>
      <label className="text-sm">Cliente (nome ou ID)<input value={draft.customer??""} maxLength={80} onChange={e=>setDraft(v=>({...v,customer:e.target.value}))} className={inputClass}/></label>
      <label className="text-sm">Jogo<select value={draft.game??""} onChange={e=>setDraft(v=>({...v,game:e.target.value?(e.target.value as Game):undefined}))} className={inputClass}><option value="">Todos</option><option value="jacare">Jacaré Dourado</option><option value="blackjack">Blackjack 21</option></select></label>
      <label className="text-sm">Situação<select value={draft.status} onChange={e=>setDraft(v=>({...v,status:e.target.value as Filter["status"]}))} className={inputClass}><option value="online">Online</option><option value="offline">Offline</option><option value="all">Todos</option></select></label>
      <label className="text-sm">Período<select value={draft.days} onChange={e=>setDraft(v=>({...v,days:Number(e.target.value) as Filter["days"]}))} className={inputClass}><option value={1}>24 horas</option><option value={7}>7 dias</option><option value={30}>30 dias</option></select></label>
      <button type="submit" disabled={!valid} className="rounded-lg bg-emerald-700 px-4 py-2 font-bold disabled:opacity-50">Filtrar</button>
      <button type="button" onClick={()=>{setDraft(initial);setFilter(initial);setPage(0);}} className="rounded-lg border border-white/20 px-3 py-2">Limpar</button>
      <button type="button" onClick={()=>void q.refetch()} disabled={q.isFetching} className="rounded-lg border border-white/20 px-3 py-2 disabled:opacity-50">Atualizar</button>
    </form>
    {q.isError&&<p role="alert" className="text-red-300">Não foi possível consultar o monitoramento. Tente atualizar.</p>}
    {q.isLoading&&<p>Consultando...</p>}
    {d&&<div className="space-y-2">
      {!d.rows.length&&<p className="text-sm text-white/70">Nenhuma sessão registrada neste filtro. O histórico começa a partir da implantação do monitoramento.</p>}
      {d.rows.map(r=><article key={r.id} className="rounded-lg border border-white/10 bg-black/25 p-3 space-y-2">
        <div className="flex flex-wrap justify-between gap-2 items-center"><div><strong>{r.name??"Cliente "+r.customerId}</strong><p className="text-xs text-white/65">ID {r.customerId}{r.customerNumber!=null?" · Cadastro "+r.customerNumber:""} · {labels[r.game]??r.game}</p></div><span className={"rounded-full px-3 py-1 text-sm font-bold "+(r.online?"bg-emerald-800 text-emerald-100":"bg-white/10 text-white/70")}>{r.online?(r.engaged?"Online · interação recente":"Online · sem interação recente"):"Offline"}</span></div>
        <div className="grid grid-cols-2 gap-2 text-sm"><div>Entrada<br/><strong>{when(r.startedAt)}</strong></div><div>{r.online?"Última presença":"Saída estimada"}<br/><strong>{when(r.lastSeen)}</strong></div><div>Tempo observado<br/><strong>{duration(r.durationMs)}</strong></div><div>Interação estimada<br/><strong>{duration(r.activeMs)}</strong></div></div>
        <p className="text-xs text-white/65">Última interação: {r.lastActivity===null?"—":when(r.lastActivity)}</p>
        <Rounds id={r.id}/>
      </article>)}
      <div className="flex flex-wrap items-center gap-3 text-sm"><button type="button" className="underline disabled:opacity-40" disabled={!page||q.isFetching} onClick={()=>setPage(p=>p-1)}>Anterior</button><span>Página {page+1}</span><button type="button" className="underline disabled:opacity-40" disabled={!d.hasMore||q.isFetching} onClick={()=>setPage(p=>p+1)}>Próxima</button></div>
    </div>}
  </>;
}
export default function GameActivityMonitor(){
  const [open,setOpen]=useState(false);
  return <section className="rounded-xl border border-emerald-700/50 p-4 space-y-4">
    <div className="flex flex-wrap justify-between items-center gap-2"><h2 className="text-xl font-bold">Monitoramento de jogos</h2><button type="button" aria-expanded={open} className="rounded-lg bg-emerald-700 px-4 py-2 font-bold" onClick={()=>setOpen(v=>!v)}>{open?"Fechar monitoramento":"Abrir monitoramento"}</button></div>
    {open?<Panel/>:<p className="text-sm text-white/70">Consulte jogadores online, sessões, tempo de uso e rodadas confirmadas. Atualização automática somente quando aberto.</p>}
  </section>;
}
