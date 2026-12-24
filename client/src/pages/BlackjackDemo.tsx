import { useCallback,useEffect,useRef,useState } from "react";
import { ArrowLeft, Wallet, ShieldCheck, Info, Volume2, VolumeX } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { type Mode,type PublicRoom } from "@shared/blackjackDemo";
import {formatDemoBRL} from "@shared/h2DemoMoney";
import BlackjackTable from "./BlackjackTable";
import {tableMotion,type TableMotion} from "@shared/blackjackPresentation";
import {useBlackjackAudio} from "./useBlackjackAudio";
import {usePracticeSave} from "./usePracticeSave";
import {DecisionClock,RoundNotice} from "./H2MultiplayerUX";
import "./H2PracticeArena.css";
import "./GameRoom.css";
import "./BlackjackDemo.css";
import "./H2GamesVisual.css";
import "./H2GamesReference.css";
type View={balance:number;nextGrantAt:number;serverNow:number;room:PublicRoom|null};

const outcomes={win:"Vitória",blackjack:"Blackjack natural",push:"Empate",loss:"Derrota"} as const;
export default function BlackjackDemo({cpToken,onBack}:{cpToken:string;onBack:()=>void}){
  const [data,setData]=useState<View|null>(null);
  const [mode,setMode]=usePracticeSave<Mode>("blackjack-mode",()=>"solo",(v):v is Mode=>v==="solo"||v==="multiplayer");
  const [cost,setCost]=usePracticeSave("blackjack-cost",()=>10,(v):v is number=>typeof v==="number"&&Number.isInteger(v)&&v>=1&&v<=50);
  const [busy,setBusy]=useState(false),[error,setError]=useState("");
  const rulesDialog=useRef<HTMLDialogElement>(null);
  const previousRoom=useRef<PublicRoom|null|undefined>(undefined);
  const [motion,setMotion]=useState<TableMotion|null>(null);
  const {enabled:sound,ambientEnabled,toggle:toggleSound,toggleAmbient,resume:resumeSound,cue:playCue,volume,setVolume}=useBlackjackAudio();
  const running=useRef<Promise<View|undefined>|null>(null),interactivePending=useRef(false),live=useRef(false),pendingJoin=useRef<{requestId:string;mode:Mode;cost:number}|null>(null);
  const status=trpc.jacareDemo.blackjackStatus.useMutation(),join=trpc.jacareDemo.blackjackJoin.useMutation(),action=trpc.jacareDemo.blackjackAction.useMutation();
  const statusAsync=status.mutateAsync,joinAsync=join.mutateAsync,actionAsync=action.mutateAsync;
  const run=useCallback(async(fn:()=>Promise<View>,interactive=false)=>{
    // Polls never consume a button press. An explicit action waits for the in-flight status.
    if(interactive){
      if(interactivePending.current)return;
      interactivePending.current=true;setBusy(true);resumeSound();
      if(running.current)await running.current;
      if(!live.current){interactivePending.current=false;return;}
    }else if(running.current||interactivePending.current)return;
    const task=(async():Promise<View|undefined>=>{
      try{
        const next=await fn();
        if(live.current){
          if(next.room?.phase==="waiting"||next.room?.phase==="playing")pendingJoin.current=null;
          const previous=previousRoom.current,cue=tableMotion(previous,next.room);
          if(cue){setMotion(cue);playCue(cue);}
          else if(!next.room||previous?.id!==next.room.id)setMotion(null);
          previousRoom.current=next.room;setData(next);setError("");
        }
        return next;
      }catch(e){if(live.current)setError(e instanceof Error?e.message:"Não foi possível confirmar a rodada.");}
    })();
    running.current=task;
    try{return await task;}
    finally{
      if(running.current===task)running.current=null;
      if(interactive){interactivePending.current=false;if(live.current)setBusy(false);}
    }
  },[resumeSound,playCue]);
  const onPresentationComplete=useCallback((roomId:string,revision:number)=>{
    setMotion(current=>current?.roomId===roomId&&current.revision===revision?null:current);
  },[]);
  const reload=useCallback(()=>run(()=>statusAsync({cpToken})),[run,statusAsync,cpToken]);
  const room=data?.room,self=room?.seats[room.self],active=room?.phase==="waiting"||room?.phase==="playing";
  useEffect(()=>{
    live.current=true;void reload();
    const focus=()=>void reload();
    window.addEventListener("focus",focus);document.addEventListener("visibilitychange",focus);
    return()=>{live.current=false;window.removeEventListener("focus",focus);document.removeEventListener("visibilitychange",focus);};
  },[reload]);
  useEffect(()=>{
    if(!active)return;
    if(room?.mode==="solo")return;
    // Poll during every multiplayer turn, including our own, but not in a
    // hidden tab. The server is the sole authority for turn expiry.
    const poll=window.setInterval(()=>{if(document.visibilityState==="visible")void reload();},2500);
    return()=>clearInterval(poll);
  },[active,room?.phase,room?.turn,room?.self,room?.deadline,data?.serverNow,reload]);
  async function enter(){
    if(!data||active||busy||error||interactivePending.current||cost>data.balance&&!pendingJoin.current)return;
    const req=pendingJoin.current??{requestId:crypto.randomUUID(),mode,cost};
    pendingJoin.current=req;
    const next=await run(()=>joinAsync({cpToken,...req}),true);
    if(next){pendingJoin.current=null;}
  }
  async function command(value:"start"|"hit"|"stand"|"leave"){
    if(!room||busy||error)return;
    await run(()=>{
      const latest=previousRoom.current;
      if(!latest||latest.id!==room.id||latest.revision!==room.revision)throw Error("Mesa atualizada. Confira a vez e confirme sua ação novamente.");
      return actionAsync({cpToken,roomId:room.id,revision:room.revision,action:value});
    },true);
  }
  const yours=room?.phase==="playing"&&room.turn===room.self;
  const playing=room?.phase==="playing",waiting=room?.phase==="waiting";
  const finished=room?.phase==="finished"&&!!self?.outcome;
  const revealPending=!!room&&motion?.roomId===room.id&&motion.revision===room.revision;
  const outcomesVisible=finished&&!revealPending;
  const displayMode=active?room.mode:mode;
  const multiplayer=room?.mode==="multiplayer"&&(active||finished)||!active&&mode==="multiplayer";
  const net=self?self.payoutHalf/2-self.cost:0;
  const validCost=Number.isInteger(cost)&&cost>=1&&cost<=50&&cost<=(data?.balance??0);
  return <main className="bj-page bj-compact bj-readable bj-table-screen gr-page h2g-skin h2g-blackjack h2g-stage-v2 h2g-premium h2g-bj-workspace h2g-reference"><div className="bj-shell">
    <header className="bj-head">
      <button className="bj-back" type="button" onClick={onBack} disabled={busy} aria-label="Voltar aos jogos"><ArrowLeft size={20}/><span>Jogos</span></button>
      <h1>BLACKJACK <em>21</em></h1>
      <div className="gr-head-actions"><button type="button" className="gr-audio" onClick={()=>void toggleSound()} aria-label={sound?"Desativar efeitos sonoros":"Ativar efeitos sonoros"} aria-pressed={sound}>{sound?<Volume2 size={19}/>:<VolumeX size={19}/>}</button><button type="button" className="bj-rules-trigger" onClick={()=>rulesDialog.current?.showModal()} aria-label="Regras e pagamentos"><Info size={19}/><span>Regras</span></button></div>
    </header>
    <section className="bj-wallet">
      <Wallet size={22}/><div><small>SALDO FICTÍCIO</small><strong>{data?formatDemoBRL(data.balance):"—"}</strong></div>
      <div className="bj-cost"><small>{active?"RODADA FICTÍCIA":"MODO"}</small><b>{active&&self?formatDemoBRL(self.cost):displayMode==="solo"?"Solo":"Multiplayer"}</b></div>
    </section>
    <BlackjackTable room={room} multiplayer={multiplayer} motion={motion} outcomesVisible={outcomesVisible} onPresentationComplete={onPresentationComplete} mediaMode="static" onDrawCard={()=>void command("hit")} canDrawCard={!!yours&&!busy&&!error&&!revealPending}/>
    <div className="bj-round-status" data-outcome={outcomesVisible?(net>0?"profit":net===0?"refund":"loss"):"pending"} role="status" aria-live="polite" aria-busy={busy}>
      {finished&&!outcomesVisible?<div><strong>Dealer revelando sua mão</strong><span>O resultado aparece após a revelação completa.</span></div>:
      finished&&self?.outcome?<><div className="h2g-bj-receipt-title"><strong>{outcomes[self.outcome]}</strong><span>RESULTADO DA RODADA</span></div><b className="bj-net-value">{net>0?"+":""}{formatDemoBRL(net)} <small>líquido fictício</small></b><div className="h2g-bj-receipt-details"><span>Usado: <b>{formatDemoBRL(self.cost)}</b></span><span>Devolvido: <b>{formatDemoBRL(self.payoutHalf/2)}</b></span></div></>:
      waiting?<><div><strong>{room.seats.length===5?"Mesa completa":room.seats.length>=2?"Mesa pronta para iniciar":"Aguardando jogadores reais"}</strong><span>{room.seats.length>=2?"Qualquer participante pode iniciar a rodada.":"Mínimo de 2 para iniciar"}</span></div><b className="bj-seat-count" aria-label={room.seats.length+" de 5 jogadores"}>{room.seats.length}/5</b></>:
      playing?<><div><strong>{yours?"Sua vez":(room.turn!==null?room.seats[room.turn].label:"Dealer")+" está jogando"}</strong><span>{room.mode==="solo"?"Sua mão fica salva ao sair.":"Mesa compartilhada · 90 s por turno."}</span></div></>:
      <div><strong>{busy?"Confirmando com o servidor":"Escolha o valor da rodada"}</strong><span>R$ simulados, sem valor monetário.</span></div>}
    </div>
    {outcomesVisible&&room&&self?.outcome&&<RoundNotice title={self.outcome==="win"?"Você venceu":self.outcome==="blackjack"?"Blackjack!":self.outcome==="push"?"Empate":"Dealer venceu"} tone={net>0?"player":net===0?"tie":"cpu"} eventKey={room.id+"-"+room.revision} inline={false}/>}
    {playing&&room.mode==="multiplayer"&&room.deadline!==null&&data&&<DecisionClock deadline={room.deadline} serverNow={data.serverNow}/>}
    {error&&<div className="bj-error" role="alert"><span>Mesa sem confirmação. {error}</span><button disabled={busy} onClick={()=>void reload()}>Consultar novamente</button>{pendingJoin.current&&!active&&<button disabled={busy} onClick={()=>{pendingJoin.current=null;void reload();}}>Voltar à seleção</button>}</div>}
    <div className="bj-controls-dock">
      {waiting&&<div className="bj-actions"><button disabled={busy||!!error||room.seats.length<2} onClick={()=>void command("start")}>Iniciar rodada</button><button disabled={busy||!!error} onClick={()=>void command("leave")}>Sair e devolver</button></div>}
      {playing&&<div className="bj-actions"><button disabled={!yours||busy||!!error||revealPending} onClick={()=>void command("hit")}>Pedir carta</button><button disabled={!yours||busy||!!error||revealPending} onClick={()=>void command("stand")}>Parar</button></div>}
      {!active&&<>
        <div className="bj-setup"><div className="bj-mode-tabs" aria-label="Escolher mesa"><button type="button" aria-pressed={mode==="solo"} disabled={busy||!!pendingJoin.current} onClick={()=>setMode("solo")}>Solo · Dealer</button><button type="button" aria-pressed={mode==="multiplayer"} disabled={busy||!!pendingJoin.current} onClick={()=>setMode("multiplayer")}>Multiplayer</button></div>
        <label className="bj-stake bj-stake-menu"><span>Valor</span><select aria-label="Valor da rodada" value={cost} disabled={busy||!!pendingJoin.current} onChange={e=>setCost(Number(e.target.value))}>{[1,5,10,15,20,50,...([1,5,10,15,20,50].includes(cost)?[]:[cost])].sort((a,b)=>a-b).map(n=><option key={n} value={n}>{formatDemoBRL(n)}</option>)}</select></label></div>
        {data&&cost>data.balance&&!pendingJoin.current&&<p className="bj-balance-note" role="status">Saldo fictício insuficiente para {formatDemoBRL(cost)}.</p>}
        <button className="bj-primary" disabled={busy||!!error||!data||(!pendingJoin.current&&!validCost)} onClick={()=>void enter()}>{pendingJoin.current?"Confirmar solicitação anterior":mode==="solo"?"Iniciar mão":"Entrar na mesa"}{!pendingJoin.current&&validCost?" · "+formatDemoBRL(cost)+" fictícios":""}</button>
      </>}
      <footer className="bj-footer"><ShieldCheck size={13}/> Demo gratuita · 18+ · R$ fictícios, sem valor monetário</footer>
    </div>
    <dialog className="bj-rules-dialog" ref={rulesDialog}><div className="bj-dialog-head"><h2>Regras e pagamentos</h2><button type="button" onClick={()=>rulesDialog.current?.close()} aria-label="Fechar regras">×</button></div><label className="bj-volume-control">Volume <input type="range" aria-label="Volume do Blackjack" min={0} max={1} step={.05} value={volume} onChange={e=>setVolume(Number(e.target.value))}/></label><div className="bj-preferences"><span>Som ambiente</span><button type="button" className="bt-ambient-toggle" onClick={()=>void toggleAmbient()} aria-label={ambientEnabled?"Desativar ambiente":"Ativar ambiente"} aria-pressed={ambientEnabled}>{ambientEnabled?"Ligado":"Desligado"}</button></div><p>Objetivo: aproximar-se de 21 sem ultrapassar e superar o dealer. Ás vale 1 ou 11; figuras valem 10. Um baralho de 52 cartas é embaralhado no servidor a cada rodada. O dealer compra até atingir 17 e para também em 17 suave. Não há divisão de mão, dobra ou seguro. Empate devolve 1×, vitória comum devolve 2× e Blackjack natural devolve 2,5× o valor utilizado; derrota não devolve créditos. Cada cliente usa de 1 a 50 créditos fictícios. Os valores em R$ são apenas uma representação visual (1 crédito = R$ 1,00 fictício), sem conversão monetária. Em mesas multiplayer, cada mão disputa contra o mesmo dealer. No solo, a mão fica salva sem limite de tempo. No multiplayer, após 90 segundos sem ação, o sistema para a mão quando a mesa é consultada. Uma mesa em espera pode ser cancelada pelo cliente com devolução integral. Sem bots, depósitos, saques, compras ou conversão em dinheiro.</p><button className="bj-primary" type="button" onClick={()=>rulesDialog.current?.close()}>Fechar</button></dialog>
  </div></main>;
}
