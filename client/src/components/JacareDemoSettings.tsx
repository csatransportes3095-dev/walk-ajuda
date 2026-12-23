import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import AdminActionPasswordDialog from "@/components/AdminActionPasswordDialog";
import JacareDemoExtraCredits from "@/components/JacareDemoExtraCredits";
import JacareRoundAudit from "@/components/JacareRoundAudit";
import GameActivityMonitor from "@/components/GameActivityMonitor";
import {H2_GAMES,H2_GAME_IDS,type H2GameId} from "@shared/h2GameCatalog";
export function GamesVisibilityControl(){
 const utils=trpc.useUtils();
 const config=trpc.jacareDemo.lobbyVisibility.useQuery(undefined,{retry:false});
 const [draft,setDraft]=useState<H2GameId[]|null>(null);
 const games=draft??config.data?.games??[];
 const save=trpc.jacareDemo.setLobbyVisibility.useMutation({onSuccess:data=>{
   utils.jacareDemo.lobbyVisibility.setData(undefined,data);setDraft(null);
   void utils.jacareDemo.lobbyVisibility.invalidate();
   toast.success("Jogos disponíveis no lobby atualizados.");
 },onError:e=>toast.error(e.message)});
 function toggle(id:H2GameId){setDraft(H2_GAME_IDS.filter(game=>game===id?!games.includes(game):games.includes(game)));}
 const locked=!config.data||config.isError||save.isPending;
 return <section aria-label="Jogos disponíveis na rota" className="rounded-xl border border-amber-600/60 bg-black/30 p-4 space-y-3">
   <h3 className="text-xl font-bold text-amber-200">Ativador de jogos · H2 Games</h3>
   <p className="text-sm text-white/70">Controle individual dos oito jogos da rota /jacare. Ocultar um jogo não encerra partidas abertas. As novas modalidades de treino não movimentam a carteira.</p>
   {config.isPending&&<p role="status">Consultando configuração…</p>}
   {config.isError&&<p role="alert" className="text-red-300">Configuração indisponível. <button type="button" className="underline" onClick={()=>void config.refetch()}>Tentar novamente</button></p>}
   {config.data&&<><div className="flex flex-wrap gap-2"><button type="button" disabled={locked} onClick={()=>setDraft([...H2_GAME_IDS])} className="rounded-lg border border-white/20 px-3 py-2">Mostrar todos</button><button type="button" disabled={locked} onClick={()=>setDraft([])} className="rounded-lg border border-white/20 px-3 py-2">Ocultar todos</button></div>
   <div className="grid gap-2 sm:grid-cols-2">{H2_GAMES.map(item=><button key={item.id} type="button" role="switch" aria-label={item.label} aria-checked={games.includes(item.id)} disabled={locked} onClick={()=>toggle(item.id)} className={"min-h-14 rounded-xl border px-4 py-3 flex items-center justify-between gap-3 text-left disabled:opacity-50 "+(games.includes(item.id)?"bg-emerald-950 border-emerald-500":"bg-black/40 border-white/20")}>
   <span><b className="block">{item.label}</b><small className="text-white/60">{item.description}</small></span><span className={games.includes(item.id)?"text-emerald-300":"text-white/60"}>{games.includes(item.id)?"VISÍVEL":"OCULTO"}</span>
   </button>)}</div></>}
   {config.data&&!games.length&&<p className="text-sm text-amber-200">Nenhum jogo será oferecido na tela inicial.</p>}
   <button type="button" disabled={locked||!draft||JSON.stringify(draft)===JSON.stringify(config.data?.games)} onClick={()=>draft&&save.mutate({games:draft})} className="rounded-lg bg-emerald-600 px-5 py-3 font-bold disabled:opacity-50">{save.isPending?"Salvando…":"Salvar jogos visíveis"}</button>
   {config.data&&<p role="status" className="text-xs text-white/60">{config.data.games.length} de {H2_GAMES.length} jogos visíveis na configuração salva.</p>}
 </section>;
}
export default function JacareDemoSettings(){
  const query=trpc.jacareDemo.adminConfig.useQuery(undefined,{retry:false});
  const blackjack=trpc.jacareDemo.blackjackAdmin.useQuery(undefined,{retry:false});
  const fmt=(n:number)=>n.toLocaleString("pt-BR",{maximumFractionDigits:2});
  const [draft,setDraft]=useState<string|null>(null);
  const [open,setOpen]=useState(false);
  const value=draft??String(query.data?.housePercent??"");
  const valid=/^\d{1,3}$/.test(value)&&Number(value)<=100;
  const house=valid?Number(value)*10:0;
  const utils=trpc.useUtils();
  const save=trpc.jacareDemo.update.useMutation({onSuccess:data=>{utils.jacareDemo.adminConfig.setData(undefined,data);setOpen(false);setDraft(null);toast.success("Percentual do jogo atualizado.");},onError:e=>toast.error(e.message)});
  return <section className="rounded-2xl border border-emerald-700/50 bg-[#0b1f1b] p-5 space-y-4 text-white">
    <div className="text-xs font-bold uppercase tracking-widest text-emerald-300">Exclusivo ADM • demonstração</div>
    <h2 className="text-2xl font-bold">H2 Games</h2>
    <GamesVisibilityControl/>
    <h3 className="text-xl font-bold">Jacaré Dourado · Configuração da demonstração</h3>
    <p className="text-sm text-white/70">Fundo compartilhado entre todas as contas: o percentual de cada rodada alimenta o orçamento global. Prêmios seguem multiplicadores fixos, com chances divulgadas e limite de saldo disponível. Alterações valem para rodadas futuras, sem reclassificar o saldo já acumulado. Cada conta recebe 1.000 créditos fictícios a cada 24 horas, mantendo o saldo acumulado. Sem depósitos, saques ou conversão em reais.</p>
    {query.isError&&<p role="alert" className="text-red-300">Não foi possível consultar a configuração. <button type="button" className="underline" onClick={()=>void query.refetch()}>Tentar novamente</button></p>}
    <GameActivityMonitor/>
    <label className="block text-sm">Reserva da casa virtual (%)
      <input type="number" min={0} max={100} step={1} value={value} onChange={e=>setDraft(e.target.value)} disabled={!query.data||save.isPending||open} className="mt-2 block w-full max-w-xs rounded-lg bg-black/40 border border-white/20 p-3"/>
    </label>
    {valid&&<div className="grid grid-cols-2 gap-3">
      <div className="rounded-xl bg-black/30 p-4"><p className="text-xs text-white/60">Reserva virtual</p><p className="text-2xl font-bold">{house.toLocaleString("pt-BR")}</p></div>
      <div className="rounded-xl bg-black/30 p-4"><p className="text-xs text-white/60">Para o fundo por 1.000</p><p className="text-2xl font-bold text-emerald-300">{(1000-house).toLocaleString("pt-BR")}</p></div>
    </div>}
    {query.data&&<div className="grid grid-cols-2 gap-3 text-sm"><div>Total utilizado<br/><strong>{query.data.totals.spent.toLocaleString("pt-BR")}</strong></div><div>Total premiado<br/><strong>{query.data.totals.paid.toLocaleString("pt-BR")}</strong></div><div>Fundo disponível<br/><strong>{(query.data.fund/100).toLocaleString("pt-BR")}</strong></div><div>Reserva acumulada<br/><strong>{((query.data.totals.spent*100-query.data.totals.allocated)/100).toLocaleString("pt-BR")}</strong></div><button type="button" onClick={()=>void query.refetch()}>Atualizar totais</button></div>}
    <button type="button" className="rounded-lg bg-emerald-600 px-5 py-3 font-bold disabled:opacity-50" disabled={!query.data||!valid||Number(value)===query.data.housePercent||save.isPending} onClick={()=>setOpen(true)}>Salvar percentual</button>
    <div className="rounded-xl border border-emerald-700/50 p-4 space-y-3">
      <h2 className="text-xl font-bold">Blackjack 21 · Resultado virtual</h2>
      <p className="text-sm text-white/70">Contabilidade das mãos concluídas, separada do fundo do Jacaré. Resultados positivos ou negativos não alteram a distribuição das cartas.</p>
      {blackjack.isError&&<p role="alert" className="text-red-300">Falha ao consultar resultados.</p>}
      {blackjack.data&&<div className="grid grid-cols-2 gap-3 text-sm">
        <div>Mãos concluídas<br/><strong>{fmt(blackjack.data.hands)}</strong></div>
        <div>Total utilizado<br/><strong>{fmt(blackjack.data.spent)}</strong></div>
        <div>Total devolvido<br/><strong>{fmt(blackjack.data.paid)}</strong></div>
        <div>Resultado da casa<br/><strong className={blackjack.data.net<0?"text-red-300":"text-emerald-300"}>{fmt(blackjack.data.net)}</strong></div>
        <div>Margem efetiva<br/><strong>{fmt(blackjack.data.margin)}%</strong></div>
      </div>}
      <button type="button" onClick={()=>void blackjack.refetch()} className="underline">Atualizar Blackjack</button>
    </div>
    <JacareRoundAudit/>
    <JacareDemoExtraCredits/>
    <a href="/jacar%C3%A9" target="_blank" rel="noreferrer" className="block text-sm underline text-emerald-300">Abrir demonstração</a>
    <AdminActionPasswordDialog title="Autorizar configuração do Jacaré" open={open} description="Confirme a senha interna para alterar a distribuição fictícia." onCancel={()=>setOpen(false)} isPending={save.isPending} onConfirm={password=>{if(valid)save.mutate({housePercent:Number(value),editPassword:password})}}/>
  </section>;
}
