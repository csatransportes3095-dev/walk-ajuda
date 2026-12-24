import {useCallback,useEffect,useRef,useState,type CSSProperties,type ReactNode} from "react";
import {trpc} from "@/lib/trpc";
import {WHEEL,rouletteColor} from "@shared/h2PracticeGames";
import {ANIMALS,type Animal} from "@shared/jacareDaily";
import "./H2PracticeArena.css";
import {ConnectionNotice,DecisionClock,RoomLobby,StakePanel,RoundNotice} from "./H2MultiplayerUX";

const choicesLabel={red:"Vermelho",black:"Preto",green:"Zero",fish:"Peixe",duck:"Pato",turtle:"Tartaruga",croc:"Jacaré",bonus:"Bônus"} as const;
type Choice=keyof typeof choicesLabel;
const wheelSectors="conic-gradient(from -4.864864deg,"+WHEEL.map((n,i)=>{const color=rouletteColor(n)==="red"?"#a72c41":rouletteColor(n)==="green"?"#217b53":"#151b25";return color+" "+(i*360/37)+"deg "+((i+1)*360/37)+"deg";}).join(",")+")";
function SharedWheel({number,score}:{number:number|null;score?:ReactNode}){
 const angle=number===null?0:360-WHEEL.indexOf(number as typeof WHEEL[number])*360/37;
 return <section className="h2p-table h2p-roulette">
  {score}
  <div className="h2p-wheel" role="img" aria-label={number===null?"Roleta europeia de 37 casas":"Roleta europeia · "+number+" · "+choicesLabel[rouletteColor(number)]}>
   <div className="h2p-wheel-viewport"><div className="h2p-wheel-ring" style={{transform:"rotate("+angle+"deg)","--wheel-sectors":wheelSectors} as CSSProperties}>{WHEEL.map((n,i)=><span key={n} className={"h2p-wheel-pocket h2p-pocket-"+rouletteColor(n)} style={{"--i":i} as CSSProperties} data-current={number===n}>{n}</span>)}</div></div><span className="h2p-wheel-marker" aria-hidden="true"/>
   <div className="h2p-wheel-center"><small>RESULTADO</small><b>{number??"—"}</b><span>{number===null?"0–36":choicesLabel[rouletteColor(number)]}</span></div>
  </div>
 </section>;
}
// Server-authoritative shared draw. A click only submits the selected prediction.
// No balance, cost, payout or local random outcome is created.
export default function H2SharedDraw({game,cpToken,renderJacare,solo=false}:{game:"roulette"|"jacare";cpToken:string;solo?:boolean;renderJacare?:(board:Animal[][]|null)=>ReactNode}){
 const mutation=trpc.jacareDemo.sharedDraw.useMutation(),mutate=mutation.mutateAsync;
 type Response=Awaited<ReturnType<typeof mutate>>;
 type Command=Parameters<typeof mutate>[0]["command"];
 const [view,setView]=useState<Response|null>(null),[error,setError]=useState(""),[busy,setBusy]=useState(false),[selected,setSelected]=useState<Choice|null>(null);
 const alive=useRef(false),polling=useRef(false),commandBusy=useRef(false),generation=useRef(0),pendingJoin=useRef<{id:string;stake:number}|null>(null);
 const [stake,setStake]=useState(solo?1:0);
 const poll=useCallback(async()=>{
   if(polling.current||commandBusy.current)return;
   const epoch=generation.current;polling.current=true;
   try{
     const next=await mutate({cpToken,game,mode:solo?"solo":"multiplayer",command:{kind:"status"}});
     if(alive.current&&generation.current===epoch){setView(next);setError("");}
   }catch{if(alive.current&&generation.current===epoch)setError("Conexão interrompida. Aguardando nova consulta à mesa.");}
   finally{polling.current=false;}
 },[mutate,cpToken,game,solo]);
 useEffect(()=>{
   alive.current=true;void poll();
   const timer=window.setInterval(()=>{if(document.visibilityState==="visible")void poll();},2500);
   const focus=()=>void poll();window.addEventListener("focus",focus);document.addEventListener("visibilitychange",focus);
   return()=>{alive.current=false;generation.current++;clearInterval(timer);window.removeEventListener("focus",focus);document.removeEventListener("visibilitychange",focus);};
 },[poll]);
 async function send(command:Command){
   if(commandBusy.current)return;
   commandBusy.current=true;generation.current++;setBusy(true);
   try{
     const next=await mutate({cpToken,game,mode:solo?"solo":"multiplayer",command});
     if(alive.current){
       setView(next);setError("");
       if(command.kind==="join"){pendingJoin.current=null;setSelected(null);}
     }
   }catch(e){if(alive.current)setError(e instanceof Error?e.message:"Não foi possível confirmar a previsão.");}
   finally{commandBusy.current=false;if(alive.current)setBusy(false);}
 }
 const room=view?.room,state=room?.state,disabled=busy||!view||!!error;
 const canPlay=!disabled&&room?.phase==="playing"&&!!state&&state.turn===room.self&&state.ownChoice===null;
 const finished=room?.phase==="finished",result=state?.result;
 const options:readonly Choice[]=game==="roulette"?["red","black","green"]:ANIMALS;
 const join=()=>{if(disabled)return;pendingJoin.current??={id:crypto.randomUUID(),stake};void send({kind:"join",requestId:pendingJoin.current.id,stake:pendingJoin.current.stake});};
 function action(kind:"start"|"leave"){if(room&&!disabled)void send({kind,roomId:room.id,revision:room.revision});}
 function act(value:Extract<Command,{kind:"act"}>["action"]){if(room&&!disabled)void send({kind:"act",roomId:room.id,revision:room.revision,action:value});}
 const outcome=state?.winner===null||state?.winner===undefined?"Aguardando resultado":state.winner==="tie"?"Empate":state.winner===room?.self?"Você venceu":solo?"Previsão incorreta":"Adversário venceu";
 return <div className="h2p-shared-draw" data-active={room?.phase==="playing"}>
  <StakePanel cpToken={cpToken} room={room} selected={stake} onSelect={setStake} disabled={disabled||pendingJoin.current!==null} solo={solo} roulette={game==="roulette"}/>
 {game!=="roulette"&&<p className="h2p-demo-note">{solo?"Solo · servidor · créditos fictícios":"Multiplayer · clientes reais · créditos fictícios"}</p>}
  <ConnectionNotice busy={busy} error={error} onRetry={()=>void poll()}/>
  {!view?<p className="h2p-loading" role="status">Consultando sua mesa…</p>:!room||room.phase==="cancelled"?<section className="h2p-result"><strong>{solo?"Roleta individual":"Mesa para dois jogadores"}</strong><span>{solo?"Escolha o valor e inicie a rodada.":"Os dois clientes recebem o mesmo resultado."}</span><div className="h2p-actions"><button type="button" disabled={disabled} onClick={join}>{solo?"Iniciar rodada solo":"Entrar na mesa multiplayer"}</button></div></section>:
  room.phase==="waiting"?<RoomLobby players={room.players} self={room.self} disabled={disabled} deadline={view.deadline} serverNow={view.serverNow} onStart={()=>action("start")} onLeave={()=>action("leave")}/>:
  state&&<section className={"h2p-human-"+game+" h2p-shared-round"} data-turn={finished?"finished":state.turn===room.self?"self":"other"} data-revision={room.revision}>
   {game==="roulette"?<SharedWheel number={result?.game==="roulette"?result.number:null} score={!solo&&<div className="h2p-score"><div><small>VOCÊ</small><b>{state.ownChoice?"✓":"—"}</b></div><span>PREVISÕES</span><div><small>ADVERSÁRIO</small><b>{state.opponentReady?"✓":"—"}</b></div></div>}/>:<><div className="h2p-score"><div><small>VOCÊ</small><b>{state.ownChoice?"✓":"—"}</b></div><span>PREVISÕES</span><div><small>ADVERSÁRIO</small><b>{state.opponentReady?"✓":"—"}</b></div></div>{renderJacare?.(result?.game==="jacare"?result.board:null)}</>}
   <section className={game==="roulette"?"h2p-draw-status":"h2p-result"} role="status" aria-live="polite">
    <strong data-testid="h2-shared-result">{result?.game==="roulette"?result.number+" · "+choicesLabel[result.color]:result?.game==="jacare"?choicesLabel[result.symbol]:state.forfeited?"Partida encerrada":"Aguardando resultado"}</strong>
    <span>{finished?outcome:state.ownChoice!==null?"Previsão confirmada · aguardando adversário":state.turn===room.self?"Sua vez de escolher":"Aguardando adversário"}</span>
    <span>Sua previsão: {state.ownChoice?choicesLabel[state.ownChoice]:"—"}{!solo&&(" · Adversário: "+(state.opponentChoice?choicesLabel[state.opponentChoice]:state.opponentReady?"Confirmada":"—"))}</span>
    {state.forfeited&&<span>Encerrada por desistência ou prazo; nenhum sorteio realizado.</span>}
   </section>
   {finished&&<RoundNotice title={result?.game==="roulette"?result.number+" · "+choicesLabel[result.color]+" · "+outcome:outcome} tone={state.winner==="tie"?"tie":state.winner===room.self?"player":"cpu"} eventKey={room.id} inline={false}/>}
   {!finished&&<><div className="h2p-actions h2p-predictions" aria-label="Escolha sua previsão">{options.map(choice=><button type="button" key={choice} disabled={!canPlay} className="h2p-secondary" aria-pressed={(state.ownChoice??selected)===choice} onClick={()=>setSelected(choice)}>{choicesLabel[choice]}</button>)}</div>
   <div className="h2p-actions h2p-draw-actions"><button type="button" disabled={!canPlay||selected===null} onClick={()=>{if(selected!==null)act({type:"predict",choice:selected});}}>Confirmar previsão</button><button type="button" className="h2p-secondary" disabled={disabled} onClick={()=>{if(window.confirm(solo?"Desistir desta rodada? O valor fictício utilizado não será devolvido.":"Desistir desta partida multiplayer?"))act({type:"forfeit"});}}>Desistir da partida</button></div>
   {view.deadline!==null&&<DecisionClock deadline={view.deadline} serverNow={view.serverNow}/>}</>}
   {finished&&<div className="h2p-actions"><button type="button" disabled={disabled} onClick={join}>{solo?"Nova rodada solo":"Nova mesa multiplayer"}</button></div>}
  </section>}
  <details className="h2p-help"><summary>{solo?"Regras da roleta individual":"Regras da sala compartilhada"}</summary>{solo?<p>Roleta europeia de 37 números igualmente prováveis. Vermelho e preto retornam 2× o valor; zero retorna 36×. O resultado é determinado no servidor. Sem tempo limite para a decisão; desistir após iniciar consome o valor fictício da rodada.</p>:<p>{game==="roulette"?"Preveja vermelho, preto ou zero. Cada um dos 37 números tem a mesma chance (1/37).":"Preveja a figura da célula marcada na segunda coluna, segunda linha. Cada uma das cinco figuras tem chance de 1/5 nessa célula. Esta é uma variante de previsão independente da tabela de prêmios do modo solo."} O servidor revela um único resultado depois das duas previsões. Se ambos acertarem ou ambos errarem, há empate. Se apenas um acertar, vence a rodada. Prazo de 90 segundos por decisão. A sala pode ser gratuita ou usar uma contribuição em créditos fictícios por jogador. Vencedor recebe o total, empate devolve o valor.</p>}</details>
 </div>;
}
