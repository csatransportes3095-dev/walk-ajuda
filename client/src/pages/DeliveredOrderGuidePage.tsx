import { useRoute } from "wouter";
import { useEffect, useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import { splitDeliveredGuideLinks } from "@/lib/deliveredGuideLinks";
import { resolveDeliveredGuideVideo } from "@/lib/deliveredGuideVideo";
import { BookOpenCheck, CheckCircle2, Image as ImageIcon, ShieldCheck, ChevronDown, Clock, PlayCircle, ArrowLeft } from "lucide-react";
import { guidePlayedRanges, guideReady, guideSummary, guideWatchedMs, MAX_GUIDE_VIDEO_MS, type GuideLearningProgress, type GuideRange } from "@shared/deliveredGuideLearning";

function LinkedGuideText({ text }: { text: string }) {
  return <>
    {splitDeliveredGuideLinks(text).map((part, index) =>
      part.href
        ? <a key={index} href={part.href} target="_blank" rel="noopener noreferrer"
            className="break-all font-semibold text-cyan-300 underline underline-offset-4 hover:text-cyan-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-200"
          >{part.text}</a>
        : <span key={index}>{part.text}</span>
    )}
  </>;
}


type Block = { id:string; title:string; text:string; imageUrl:string; mediaType:"image"|"video"; videoUrl:string; required:boolean };
function visiblePart(element: HTMLElement | null, minimum: number): boolean {
  if (!element || document.visibilityState !== "visible") return false;
  const rect = element.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 &&
    Math.min(rect.bottom,window.innerHeight)-Math.max(rect.top,0) >= Math.min(minimum,rect.height,window.innerHeight*.35);
}
function readingLabel(ms:number) { const seconds=Math.ceil(ms/1000); return Math.floor(seconds/60)+":"+String(seconds%60).padStart(2,"0"); }

function GuideBlock({block,index,progress,expanded,onToggle,onUpdate,token,customerSessionToken}:{
  block:Block; index:number; progress?:GuideLearningProgress; expanded:boolean;
  onToggle:()=>void; onUpdate:(progress:GuideLearningProgress)=>void; token:string; customerSessionToken:string;
}) {
  const content=useRef<HTMLDivElement>(null);
  const end=useRef<HTMLDivElement>(null);
  const player=useRef<HTMLVideoElement>(null);
  const pending=useRef(0);
  const seen=useRef(false);
  const inFlight=useRef(false);
  const lastSend=useRef(0);
  const latest=useRef(progress); latest.current=progress;
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState("");
  const request=trpc.deliveredOrderGuide.recordLearning.useMutation();
  async function send(confirm:boolean) {
    const item=latest.current;
    if (!item || item.confirmedAt || inFlight.current) return;
    if (confirm && !guideReady(item)) return;
    const media=player.current;
    const raw=media && item.videoTracked ? Math.round(media.duration*1000) : 0;
    const durationMs=Number.isFinite(raw)&&raw>0&&raw<=MAX_GUIDE_VIDEO_MS ? raw : null;
    const ranges:GuideRange[]=durationMs&&media ? guidePlayedRanges(media.played,durationMs) : [];
    const readMs=Math.min(8000,Math.floor(pending.current));
    const seenEnd=seen.current;
    inFlight.current=true; lastSend.current=performance.now(); pending.current=0;
    if (confirm) setSaving(true);
    try {
      const result=await request.mutateAsync({token,customerSessionToken,sample:{version:item.version,readMs,seenEnd,durationMs,ranges,confirm}});
      latest.current=result; onUpdate(result); setError("");
      if (confirm&&!result.confirmedAt) setError("Ainda há conteúdo pendente. Confira os indicadores.");
    } catch {
      pending.current=Math.min(8000,pending.current+readMs);
      setError("Não foi possível salvar o progresso. Tente novamente ou reabra a página.");
    } finally { inFlight.current=false; if (confirm) setSaving(false); }
  }
  const sendRef=useRef(send); sendRef.current=send;
  useEffect(()=>{
    if (!expanded) { if (progress?.videoTracked) player.current?.pause(); return; }
    if (!progress || progress.confirmedAt) return;
    let lastTick=performance.now(), lastActivity=lastTick;
    function activity(){lastActivity=performance.now();}
    function pauseWhenHidden(){
      lastTick=performance.now();
      if (document.visibilityState!=="visible" && latest.current?.videoTracked) player.current?.pause();
    }
    const events=["scroll","pointerdown","keydown","touchstart"] as const;
    for (const event of events) window.addEventListener(event,activity,{passive:true});
    document.addEventListener("visibilitychange",pauseWhenHidden);
    const tick=()=>{
      const item=latest.current;
      if (!item || item.confirmedAt || guideReady(item)) return;
      const now=performance.now(), elapsed=Math.max(0,Math.min(1500,now-lastTick)); lastTick=now;
      const media=player.current;
      const reading=visiblePart(content.current,140);
      const playing=Boolean(item.videoTracked && media && !media.paused && !media.ended && visiblePart(media,100));
      const image=content.current?.querySelector("img");
      const loaded=!image || (image.complete && image.naturalWidth>0);
      const active=reading && loaded && (now-lastActivity<90000 || playing);
      if (active) {
        pending.current=Math.min(8000,pending.current+elapsed);
        if (visiblePart(end.current,1)) seen.current=true;
      }
      if (now-lastSend.current>=5000 && (active || pending.current>0 || (playing && document.visibilityState==="visible"))) void sendRef.current(false);
    };
    // Start with an empty sample to establish the server-side clock when visible.
    if (visiblePart(content.current,100)) void sendRef.current(false);
    const timer=window.setInterval(tick,1000);
    return ()=>{
      window.clearInterval(timer);
      for (const event of events) window.removeEventListener(event,activity);
      document.removeEventListener("visibilitychange",pauseWhenHidden);
      if (latest.current?.videoTracked) player.current?.pause();
    };
  },[expanded,progress?.version,Boolean(progress?.confirmedAt),token,customerSessionToken]);
  const ready=Boolean(progress&&guideReady(progress));
  const watched=progress?.durationMs ? Math.min(100,Math.floor(100*guideWatchedMs(progress.ranges,progress.durationMs)/progress.durationMs)):0;
  const readPercent=progress ? Math.min(100,Math.floor(100*progress.readMs/progress.minReadMs)):0;
  return <section className={"overflow-hidden rounded-2xl border shadow-lg "+(progress?.confirmedAt?"border-emerald-400/50 bg-[#061913]":block.required?"border-violet-400/40 bg-[#0d1425]":"border-cyan-400/30 bg-[#061913]")}>
    {block.required&&<button type="button" aria-expanded={expanded} onClick={onToggle} className="flex min-h-16 w-full items-center gap-3 p-4 text-left">
      {progress?.confirmedAt?<CheckCircle2 className="h-6 w-6 shrink-0 text-emerald-300"/>:<BookOpenCheck className="h-6 w-6 shrink-0 text-violet-300"/>}
      <span className="min-w-0 flex-1"><span className="block text-[11px] font-black uppercase tracking-widest text-violet-200">Bloco {index+1} · Obrigatório</span><span className="block break-words text-base font-bold text-white">{block.title||"Orientação"}</span><span className="text-xs text-slate-300">{progress?.confirmedAt?"Confirmado":expanded?"Em leitura":"Pendente"}</span></span>
      <ChevronDown className={"h-5 w-5 shrink-0 text-violet-300 transition-transform "+(expanded?"rotate-180":"")}/>
    </button>}
    <div hidden={block.required&&!expanded}>
      <div ref={content}>
        {block.mediaType === "video" ? (() => {
          const video = resolveDeliveredGuideVideo(block.videoUrl);
          if (!video) return null;
          return video.kind === "file" ? (
            <video src={video.url} controls playsInline ref={player} preload="metadata" className="aspect-video w-full bg-black object-contain" aria-label={block.title || "Vídeo de orientação " + (index + 1)} />
          ) : (
            <iframe title={block.title || "Vídeo de orientação " + (index + 1)} src={video.url} loading="lazy" className="aspect-video w-full border-0 bg-black" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />
          );
        })() : block.imageUrl && <img src={block.imageUrl} alt={block.title || "Exemplo visual " + (index + 1)} loading={index === 0 ? "eager" : "lazy"} className="max-h-[700px] w-full bg-black/50 object-contain"/>}
        <div className="space-y-2 p-4 sm:p-5">
          {block.title && <h2 className="flex items-start gap-2 text-lg font-black text-emerald-200"><ImageIcon className="mt-1 h-5 w-5 shrink-0"/>{block.title}</h2>}
          {block.text && <p className="whitespace-pre-wrap break-words text-sm leading-7 text-slate-100 sm:text-base"><LinkedGuideText text={block.text}/></p>}
          <div ref={end} aria-hidden="true" className="h-2"/>
        </div>
      </div>
      {progress&&<div className="space-y-3 border-t border-white/10 p-4">
        {progress.confirmedAt?<p className="flex items-center gap-2 text-sm font-bold text-emerald-300"><CheckCircle2 className="h-5 w-5"/> Confirmada em {new Date(progress.confirmedAt).toLocaleString("pt-BR")}</p>:<>
          <div className="flex items-center justify-between gap-2 text-sm"><span className="flex items-center gap-2 text-violet-200"><Clock className="h-4 w-4"/> Tempo de leitura registrado</span><strong>{readingLabel(progress.readMs)} / {readingLabel(progress.minReadMs)}</strong></div>
          <progress aria-label="Tempo de leitura registrado" className="h-2 w-full accent-violet-400" max={100} value={readPercent}/>
          <p className="text-xs text-slate-400">{progress.seenEnd?"Final do bloco visualizado.":"Role até o final deste bloco."} O tempo é contado enquanto o conteúdo estiver visível.</p>
          {progress.videoTracked&&<><div className="flex items-center justify-between gap-2 text-sm"><span className="flex items-center gap-2 text-cyan-200"><PlayCircle className="h-4 w-4"/> Trechos reproduzidos</span><strong>{watched}%</strong></div><progress aria-label="Trechos reproduzidos" className="h-2 w-full accent-cyan-400" max={100} value={watched}/><p className="text-xs text-slate-400">Trechos pulados permanecem pendentes. O progresso é salvo periodicamente.</p></>}
          <label className={"flex items-start gap-3 rounded-xl border p-3 text-sm "+(ready?"border-emerald-400/40 bg-emerald-950/40 text-emerald-100":"border-white/10 bg-white/5 text-slate-400")}>
            <input type="checkbox" checked={false} disabled={!ready||saving} onChange={event=>{if(event.target.checked)void send(true)}} className="mt-0.5 h-5 w-5 shrink-0 accent-emerald-400"/>
            <span>{saving?"Registrando confirmação...":"Confirmo que li e concluí esta orientação."}{!ready&&<span className="mt-1 block text-xs">Conclua a leitura e o vídeo, quando houver, para habilitar a confirmação.</span>}</span>
          </label>
        </>}
        {error&&<p role="status" className="text-xs text-amber-200">{error}</p>}
      </div>}
      {block.required&&!progress&&<p role="status" className="p-4 text-xs text-amber-200">Registro de progresso temporariamente indisponível. Você pode consultar o conteúdo normalmente.</p>}
    </div>
  </section>;
}

export default function DeliveredOrderGuidePage() {
  const [, params] = useRoute("/pedido-entregue/:token");
  const token = params?.token || "";
  const customerSessionToken = typeof window !== "undefined" ? localStorage.getItem("cp_token") || "" : "";
  return <DeliveredGuideView key={token+":"+customerSessionToken} token={token} customerSessionToken={customerSessionToken}/>;
}
function DeliveredGuideView({token,customerSessionToken}:{token:string;customerSessionToken:string}) {
  const validToken = /^[a-f0-9]{48}$/.test(token);
  const guideRequest = trpc.deliveredOrderGuide.getPublic.useMutation();
  useEffect(() => {
    if (!validToken || customerSessionToken.length < 32) return;
    guideRequest.mutate({ token, customerSessionToken });
  }, [token, customerSessionToken, validToken]);
  const guide = guideRequest.data?.found ? guideRequest.data : null;
  const isLoading = validToken && customerSessionToken.length >= 32 && !guideRequest.isSuccess && !guideRequest.isError;
  const [updates,setUpdates]=useState<Record<string,GuideLearningProgress>>({});
  const [chosen,setChosen]=useState<string|null|undefined>(undefined);
  const items=(guide?.learning||[]).map(item=>updates[item.version]||item);
  const summary=guideSummary(items);
  const active=chosen===undefined ? items.find(item=>!item.confirmedAt)?.blockId || guide?.blocks.find(block=>block.required)?.id || null : chosen;
  return (
    <main className="min-h-screen bg-[#030b11] px-3 py-6 text-white sm:px-5">
      <div className="mx-auto max-w-2xl space-y-4">
        <header className="overflow-hidden rounded-2xl border border-cyan-400/35 bg-gradient-to-br from-[#05172a] to-[#08251b] p-5 shadow-2xl">
          <div className="mb-3 flex items-center gap-2 text-lg font-black text-cyan-300">
            <BookOpenCheck className="h-6 w-6"/> H2 COLOMBIANO
          </div>
          <div className="mb-2 h-1 rounded-full bg-gradient-to-r from-cyan-400 via-blue-500 to-emerald-500"/>
          <p className="text-xs font-bold uppercase tracking-widest text-emerald-300">Orientações do cliente</p>
          <h1 className="mt-2 text-2xl font-black text-white sm:text-3xl">{guide?.title || "PEDIDO ENTREGUE"}</h1>
          {guide?.customerName && <p className="mt-2 text-sm text-slate-300">{guide.customerName}</p>}
          {guide?.orderNumber && <p className="text-xs text-cyan-200">Pedido #{guide.orderNumber}</p>}
        </header>
        {isLoading && <div role="status" className="rounded-xl border border-cyan-500/20 bg-slate-900/80 p-5 text-center text-sm">Carregando orientações...</div>}
        {!isLoading && !guide && (
          <section role="status" className="rounded-xl border border-amber-400/25 bg-slate-900 p-6 text-center text-sm text-amber-200">
            {guideRequest.isError ? guideRequest.error.message : "Este link não está disponível. Solicite à equipe H2 Colombiano o link atualizado."}
          </section>
        )}
        {guide && <>
          {!guide.learningAvailable&&<p role="status" className="rounded-xl border border-amber-400/30 bg-amber-950/30 p-4 text-sm text-amber-200">Progresso temporariamente indisponível. As orientações continuam disponíveis.</p>}
          {summary.total>0&&<section className="sticky top-2 z-10 space-y-2 rounded-2xl border border-violet-400/40 bg-[#101127]/95 p-4 shadow-xl backdrop-blur">
            <div className="flex items-center justify-between gap-2"><span className="text-sm font-black text-violet-200">SEU PROGRESSO</span><strong className="text-2xl text-emerald-300">{summary.percent}%</strong></div>
            <progress aria-label="Progresso das orientações" className="h-3 w-full accent-emerald-400" max={100} value={summary.percent}/>
            <p className="text-xs text-slate-300">{summary.completed} de {summary.total} orientações obrigatórias confirmadas</p>
          </section>}
          {guide.intro && <section className="rounded-xl border border-emerald-400/25 bg-emerald-950/50 p-5 text-sm leading-relaxed whitespace-pre-wrap"><LinkedGuideText text={guide.intro}/></section>}
          {guide.blocks.map((block,index)=>{
            const progress=items.find(item=>item.blockId===block.id);
            return <GuideBlock key={progress?.version||block.id} block={block} index={index} progress={progress}
              expanded={!block.required||active===block.id} onToggle={()=>setChosen(active===block.id?null:block.id)}
              onUpdate={item=>setUpdates(old=>({...old,[item.version]:item}))} token={token} customerSessionToken={customerSessionToken}/>;
          })}
          {summary.total>0&&summary.completed===summary.total&&<section className="rounded-2xl border border-emerald-400/50 bg-emerald-950/40 p-5 text-center"><CheckCircle2 className="mx-auto mb-2 h-9 w-9 text-emerald-300"/><h2 className="text-lg font-black text-emerald-200">ORIENTAÇÕES CONCLUÍDAS</h2><p className="mt-1 text-sm text-slate-200">Todas as confirmações obrigatórias foram registradas.</p></section>}
          <a href="/acompanhar" className="flex min-h-12 items-center justify-center gap-2 rounded-xl border border-violet-400/40 bg-violet-950/40 p-3 text-sm font-bold text-violet-100"><ArrowLeft className="h-4 w-4"/> Voltar para Acompanhar Pedido</a>
          <footer className="rounded-xl border border-emerald-400/25 bg-black/20 p-4 text-center text-xs text-emerald-200">
            <CheckCircle2 className="mr-2 inline h-4 w-4"/> Orientações disponibilizadas pela equipe H2 Colombiano.
            <p className="mt-2 text-slate-400"><ShieldCheck className="mr-1 inline h-3 w-3"/>As confirmações registram sua interação. Esta página não altera dados nem acesso do seu pedido.</p>
          </footer>
        </>}
      </div>
    </main>
  );
}
