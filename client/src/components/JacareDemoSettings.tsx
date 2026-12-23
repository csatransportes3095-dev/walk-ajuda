import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import AdminActionPasswordDialog from "@/components/AdminActionPasswordDialog";
import JacareDemoExtraCredits from "@/components/JacareDemoExtraCredits";
import JacareRoundAudit from "@/components/JacareRoundAudit";
import GameActivityMonitor from "@/components/GameActivityMonitor";
type GameVisibility="both"|"jacare"|"blackjack"|"none";
function GamesVisibilityControl(){
  const utils=trpc.useUtils();
  const config=trpc.jacareDemo.lobbyVisibility.useQuery(undefined,{retry:false});
  const [draft,setDraft]=useState<GameVisibility|null>(null);
  const value=draft??config.data?.visibility;
  const jacare=value==="both"||value==="jacare";
  const blackjack=value==="both"||value==="blackjack";
  const save=trpc.jacareDemo.setLobbyVisibility.useMutation({onSuccess:data=>{
    utils.jacareDemo.lobbyVisibility.setData(undefined,data);setDraft(null);
    void utils.jacareDemo.lobbyVisibility.invalidate();
    toast.success("Jogos disponíveis no lobby atualizados.");
  },onError:e=>toast.error(e.message)});
  function setGame(game:"jacare"|"blackjack",enabled:boolean){
    const j=game==="jacare"?enabled:jacare,b=game==="blackjack"?enabled:blackjack;
    setDraft(j?(b?"both":"jacare"):(b?"blackjack":"none"));
  }
  const locked=!config.data||config.isError||save.isPending;
  return <section aria-label="Jogos disponíveis na rota" className="rounded-xl border border-amber-600/60 bg-black/30 p-4 space-y-3">
    <h3 className="text-xl font-bold text-amber-200">Ativador de jogos · H2 Games</h3>
    <p className="text-sm text-white/70">Escolha os jogos exibidos em /jacare. Ocultar um jogo remove seu acesso pelo lobby; não apaga créditos, históricos ou encerra rodadas abertas.</p>
    {config.isPending&&<p role="status">Consultando configuração…</p>}
    {config.isError&&<p role="alert" className="text-red-300">Configuração indisponível. <button type="button" className="underline" onClick={()=>void config.refetch()}>Tentar novamente</button></p>}
    {config.data&&<div className="grid gap-2 sm:grid-cols-2">
      {([{game:"jacare",label:"Jacaré Dourado",enabled:jacare},{game:"blackjack",label:"Blackjack 21",enabled:blackjack}] as const).map(item=><button key={item.game} type="button" role="switch" aria-label={item.label} aria-checked={item.enabled} disabled={locked} onClick={()=>setGame(item.game,!item.enabled)} className={"min-h-14 rounded-xl border px-4 py-3 flex items-center justify-between gap-3 text-left disabled:opacity-50 "+(item.enabled?"bg-emerald-950 border-emerald-500":"bg-black/40 border-white/20")}>
        <span className="font-bold">{item.label}</span><span className={item.enabled?"text-emerald-300":"text-white/60"}>{item.enabled?"VISÍVEL":"OCULTO"}</span>
      </button>)}
    </div>}
    {value==="none"&&<p className="text-sm text-amber-200">Nenhum jogo será oferecido na tela inicial. A rota permanece disponível com um aviso.</p>}
    <button type="button" disabled={locked||!draft||draft===config.data?.visibility} onClick={()=>draft&&save.mutate({visibility:draft})} className="rounded-lg bg-emerald-600 px-5 py-3 font-bold disabled:opacity-50">{save.isPending?"Salvando…":"Salvar jogos visíveis"}</button>
    {config.data&&<p role="status" className="text-xs text-white/60">Configuração salva: {config.data.visibility==="both"?"Ambos os jogos":config.data.visibility==="jacare"?"Apenas Jacaré":config.data.visibility==="blackjack"?"Apenas Blackjack":"Nenhum jogo"}</p>}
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
