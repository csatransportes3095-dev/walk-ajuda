import {useEffect,useState} from "react";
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
