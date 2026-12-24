import {useEffect,useState,type ReactNode} from "react";
import {createPortal} from "react-dom";
import {trpc} from "@/lib/trpc";
import {formatDemoBRL} from "@shared/h2DemoMoney";
import {Check,Clock3,LoaderCircle,UserRound,Users,WifiOff} from "lucide-react";

// Presentation-only clock: based on the latest server snapshot and elapsed
// monotonic browser time. It never expires a room or submits a game action.
export function DecisionClock({deadline,serverNow,waiting=false}:{deadline:number;serverNow:number;waiting?:boolean}){
 const [clock,setClock]=useState(()=>({deadline,serverNow,received:performance.now(),now:performance.now()}));
 useEffect(()=>{
   const received=performance.now();
   const tick=()=>setClock({deadline,serverNow,received,now:performance.now()});
   tick();const interval=window.setInterval(tick,250);
   document.addEventListener("visibilitychange",tick);
   return()=>{clearInterval(interval);document.removeEventListener("visibilitychange",tick);};
 },[deadline,serverNow]);
 const remaining=Math.max(0,deadline-serverNow-(clock.deadline===deadline&&clock.serverNow===serverNow?clock.now-clock.received:0));
 const seconds=Math.ceil(remaining/1000),total=waiting?600:90;
 return <div className="h2p-decision-clock" data-remaining={seconds} data-urgent={seconds<=15} data-waiting={waiting}>
   <div><Clock3 size={14} aria-hidden="true"/><span>{waiting?"Prazo da sala":"Prazo da decisão"}</span><b>{Math.floor(seconds/60)}:{String(seconds%60).padStart(2,"0")}</b></div>
   <div className="h2p-clock-track" aria-hidden="true"><i style={{width:Math.min(100,Math.max(0,remaining/(total*1000)*100))+"%"}}/></div>
   {seconds===0&&<small>Aguardando confirmação do servidor</small>}
 </div>;
}
export function ConnectionNotice({busy,error,onRetry}:{busy:boolean;error:string;onRetry:()=>void}){
 if(error)return <div className="h2p-save-alert h2p-connection-error" role="alert"><WifiOff size={18} aria-hidden="true"/><div><strong>Mesa sem confirmação</strong><p>{error}</p><small>As jogadas ficam bloqueadas até sincronizar.</small></div><button type="button" disabled={busy} onClick={onRetry}>Consultar mesa</button></div>;
 if(busy)return <div className="h2p-connection-pending" role="status"><LoaderCircle size={15} aria-hidden="true"/>Confirmando com o servidor…</div>;
 return null;
}
export function RoomLobby({players,self,disabled,deadline,serverNow,onStart,onLeave}:{players:{label:string}[];self:number;disabled:boolean;deadline:number|null;serverNow:number;onStart:()=>void;onLeave:()=>void}){
 const full=players.length>=2;
 return <section className="h2p-result h2p-room-lobby" data-ready={full}>
  <div className="h2p-room-icon"><Users size={27} aria-hidden="true"/></div>
  <strong>Aguardando jogadores reais</strong>
  <span className="h2p-room-count" data-testid="h2-multi-player-count">{players.length}/2 jogadores</span>
  <div className="h2p-room-seats" aria-label="Ocupação da mesa">{[0,1].map(i=><div key={i} className="h2p-room-seat" data-occupied={!!players[i]} data-self={self===i}><UserRound size={22} aria-hidden="true"/><b>{players[i]?.label??"Vaga livre"}</b><small>{players[i]?<><Check size={12} aria-hidden="true"/>Na mesa</>:"Aguardando"}</small></div>)}</div>
  <span role="status">{full?"Mesa completa. Qualquer participante pode iniciar.":"A partida começa quando outro cliente entrar."}</span>
  {deadline!==null&&<DecisionClock deadline={deadline} serverNow={serverNow} waiting/>}
  <div className="h2p-actions"><button type="button" disabled={disabled||!full} onClick={onStart}>Iniciar partida</button><button type="button" className="h2p-secondary" disabled={disabled} onClick={onLeave}>Sair da mesa</button></div>
 </section>;
}

export function StakePanel({cpToken,room,selected,onSelect,disabled,solo=false,roulette=false}:{cpToken:string;solo?:boolean;roulette?:boolean;room?:{id:string;phase:string;stake:number;payout:number|null;refunded:boolean}|null;selected:number;onSelect:(n:number)=>void;disabled:boolean}){
 const [balance,setBalance]=useState<number|null>(null),[failed,setFailed]=useState(false);
 const status=trpc.jacareDemo.status.useMutation(),read=status.mutateAsync;
 const phase=room?.phase,id=room?.id;
 useEffect(()=>{
   let live=true;setBalance(null);setFailed(false);
   const refresh=()=>{void read({cpToken}).then(v=>{if(live){setBalance(v.balance);setFailed(false);}}).catch(()=>{if(live){setBalance(null);setFailed(true);}});};
   refresh();window.addEventListener("focus",refresh);
   return()=>{live=false;window.removeEventListener("focus",refresh);};
 },[cpToken,read,id,phase]);
 const choosing=!room||phase==="finished"||phase==="cancelled",amount=choosing?selected:room.stake;
 return <section className="h2p-stakes" data-compact={roulette&&!choosing} aria-label="Carteira e valor fictício">
  <div className="h2p-stake-top"><div><small>SALDO FICTÍCIO</small><b>{balance===null?(failed?"Indisponível":"—"):formatDemoBRL(balance)}</b></div><div><small>{choosing?"PRÓXIMA RODADA":solo?"VALOR DA RODADA":"VALOR POR JOGADOR"}</small><b>{amount?formatDemoBRL(amount):"Gratuita"}</b></div></div>
  {room?.phase==="finished"&&room.stake>0&&room.payout!==null&&<div className="h2p-stake-result" role="status">{room.refunded?"Mesa expirada · devolução":room.payout===room.stake?"Empate · devolução":"Resultado fictício"}: <b>{formatDemoBRL(room.payout-room.stake)}</b> líquido · retorno {formatDemoBRL(room.payout)}</div>}
  {choosing?<><label className="h2p-stake-select"><span>Valor fictício da mesa</span><select aria-label="Valor fictício da mesa" value={selected} disabled={disabled} onChange={e=>onSelect(Number(e.target.value))}>{[0,1,5,10,15,20,50].map(n=><option key={n} value={n}>{n===0?"Gratuita":formatDemoBRL(n)}</option>)}</select></label><small>{selected?(solo?(roulette?"A cor correta retorna 2× (vermelho/preto) ou 36× (zero).":"Vitória retorna "+formatDemoBRL(selected*2)+", empate devolve o valor."):"Cada jogador usa "+formatDemoBRL(selected)+" ao iniciar. Vencedor recebe "+formatDemoBRL(selected*2)+", empate devolve o valor."):"Modo gratuito, sem movimentar créditos."}</small>{balance!==null&&balance<selected&&<small role="alert">Saldo fictício insuficiente para iniciar.</small>}</>:<small>{room.stake>0?(solo?(roulette?"Valor debitado · rodada salva. Desistir perde as fichas.":"Valor debitado ao iniciar. A partida é salva no servidor; desistir perde o valor da rodada."):phase==="waiting"?"O valor só é debitado ao iniciar. Sair da espera não consome créditos.":"Total da mesa "+formatDemoBRL(room.stake*2)+" · empate devolve as contribuições."):"Mesa gratuita · sem movimentação de créditos."}</small>}
  <small>Créditos exclusivamente fictícios · sem saque ou conversão.</small>
 </section>;
}

/** One transient, non-blocking announcement per settled result/hand.
 *  The small inline receipt stays available after the animation.
 *  It never changes room state or wallet and never intercepts input. */
export function RoundNotice({title,tone="neutral",eventKey=title,children,inline=true,motion=true}:{title:string;tone?:"player"|"cpu"|"tie"|"neutral";eventKey?:string;children?:ReactNode;inline?:boolean;motion?:boolean}){
 const [visible,setVisible]=useState(true);
 useEffect(()=>{
   setVisible(true);
   const timer=window.setTimeout(()=>setVisible(false),2400);
   return()=>clearTimeout(timer);
 },[eventKey,title,tone]);
 return <>
  {inline&&<div className="h2p-round-summary" data-outcome={tone} role="status" aria-live="polite"><strong>{title}</strong>{children}</div>}
  {visible&&typeof document!=="undefined"&&createPortal(<div key={eventKey+"-"+title} className="h2p-round-banner" data-outcome={tone} data-static={!motion} aria-hidden="true"><div><span>H2 GAMES</span><b>{title}</b></div></div>,document.body)}
 </>;
}
