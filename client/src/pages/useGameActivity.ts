import {useEffect} from "react";
import {trpc} from "@/lib/trpc";

type Game="hub"|"jacare"|"blackjack";
// Presence is best-effort, independent of game requests and completely stopped in background tabs.
export function useGameActivity(cpToken:string,game:Game){
  const presence=trpc.jacareDemo.gamePresence.useMutation({retry:false});
  const send=presence.mutateAsync;
  useEffect(()=>{
    if(game==="hub"||!cpToken)return;
    let lastSent=0,engaged=true,inFlight=false,live=true;
    const mark=()=>{if(!document.hidden)engaged=true;};
    const pulse=()=>{
      if(!live||document.hidden||inFlight||Date.now()-lastSent<45_000)return;
      lastSent=Date.now();inFlight=true;
      const active=engaged;engaged=false;
      void send({cpToken,game,engaged:active}).catch(()=>{}).finally(()=>{inFlight=false;});
    };
    const visibility=()=>{if(!document.hidden)pulse();else engaged=false;};
    document.addEventListener("pointerdown",mark,{passive:true});
    document.addEventListener("keydown",mark);
    document.addEventListener("visibilitychange",visibility);
    pulse();
    const interval=window.setInterval(pulse,60_000);
    return()=>{live=false;clearInterval(interval);document.removeEventListener("pointerdown",mark);document.removeEventListener("keydown",mark);document.removeEventListener("visibilitychange",visibility);};
  },[cpToken,game,send]);
}
