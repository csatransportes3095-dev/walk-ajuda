import {useEffect,useRef,useState} from "react";
import {BookOpenCheck,CheckCircle2,Circle,ExternalLink} from "lucide-react";
import {trpc} from "@/lib/trpc";

type TrackingResult={found:false}|{found:true;token:string;total:number;completed:number;percent:number;accessReady:boolean;items:{blockId:string;title:string;confirmedAt:string|null}[]};

export function useDeliveredGuideTracking({registrationId,orderNumber,customerSessionToken,enabled}:{registrationId:number;orderNumber:number;customerSessionToken:string;enabled:boolean}){
  const mutation=trpc.deliveredOrderGuide.learningForTracking.useMutation();
  const run=useRef(mutation.mutateAsync); run.current=mutation.mutateAsync;
  const key=JSON.stringify([registrationId,orderNumber,customerSessionToken]);
  const [snapshot,setSnapshot]=useState<{key:string;result:TrackingResult|null;failed:boolean}|null>(null);
  const [attempt,setAttempt]=useState(0);
  useEffect(()=>{
    if(!enabled){setSnapshot(null);return;}
    let disposed=false,busy=false;
    async function refresh(){
      if(disposed||busy||document.visibilityState!=="visible")return;
      busy=true;
      try{
        const next=await run.current({registrationId,orderNumber,customerSessionToken});
        if(!disposed)setSnapshot({key,result:next,failed:false});
      }catch{if(!disposed)setSnapshot({key,result:null,failed:true});}
      finally{busy=false;}
    }
    setSnapshot(null);void refresh();
    const timer=window.setInterval(()=>void refresh(),15000);
    const onFocus=()=>void refresh();
    window.addEventListener("focus",onFocus);
    document.addEventListener("visibilitychange",onFocus);
    return()=>{disposed=true;window.clearInterval(timer);window.removeEventListener("focus",onFocus);document.removeEventListener("visibilitychange",onFocus);};
  },[registrationId,orderNumber,customerSessionToken,attempt,enabled,key]);
  const current=enabled&&snapshot?.key===key?snapshot:null;
  return {result:current?.result??null,failed:current?.failed??false,retry:()=>setAttempt(n=>n+1)};
}

export default function DeliveredGuideTrackingPanel({result,failed,retry}:ReturnType<typeof useDeliveredGuideTracking>){
  if(failed)return <section className="rounded-xl border border-violet-400/25 bg-violet-950/20 p-4 text-xs text-slate-300"><p>Não foi possível consultar o progresso das orientações.</p><button type="button" onClick={retry} className="mt-2 font-bold text-violet-200 underline">Tentar novamente</button></section>;
  if(!result?.found)return null;
  const complete=result.total>0&&result.completed===result.total;
  return <section className="space-y-3 rounded-2xl border border-violet-400/40 bg-gradient-to-br from-[#23143d] to-[#111426] p-4 sm:p-5">
    <h2 className="flex items-center gap-2 text-sm font-black text-violet-200"><BookOpenCheck className="h-5 w-5"/> ORIENTAÇÕES DO PEDIDO</h2>
    <p className="text-xs leading-relaxed text-slate-300">Leia as explicações, assista aos vídeos e confirme as etapas indicadas pela equipe H2.</p>
    {result.total>0&&<>
      <div className="flex items-center justify-between"><span className="text-sm font-bold">Seu progresso</span><strong className="text-2xl text-emerald-300">{result.percent}%</strong></div>
      <progress aria-label="Progresso das orientações" max={100} value={result.percent} className="h-3 w-full accent-emerald-400"/>
      <p className="text-xs text-slate-300">{result.completed} de {result.total} orientações obrigatórias confirmadas</p>
      <div className="space-y-2">{result.items.map(item=><div key={item.blockId} className="flex items-center gap-2 rounded-lg border border-white/10 bg-black/20 p-2.5 text-xs">
        {item.confirmedAt?<CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-300"/>:<Circle className="h-4 w-4 shrink-0 text-violet-300"/>}
        <span className="min-w-0 flex-1 break-words">{item.title}</span><span className={item.confirmedAt?"text-emerald-300":"text-amber-200"}>{item.confirmedAt?"Confirmada":"Pendente"}</span>
      </div>)}</div>
    </>}
    {complete&&<p className="rounded-lg border border-emerald-400/30 bg-emerald-950/30 p-3 text-sm font-bold text-emerald-200">Todas as orientações obrigatórias foram confirmadas.</p>}
    <a href={"/pedido-entregue/"+result.token} className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-violet-600 px-3 text-center text-sm font-black text-white hover:bg-violet-500"><ExternalLink className="h-4 w-4"/>{complete?"REVER ORIENTAÇÕES":result.completed?"CONTINUAR ORIENTAÇÕES":result.total?"INICIAR ORIENTAÇÕES":"VER ORIENTAÇÕES"}</a>
  </section>;
}
