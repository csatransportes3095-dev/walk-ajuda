import {useLayoutEffect,useRef} from "react";

type Snapshot={positions:Map<string,DOMRect>;source?:DOMRect;origins:Map<string,DOMRect>};
const faceRect=(source?:HTMLElement|null)=>(source?.querySelector<HTMLElement>(".h2p-stack,.h2p-card-back,.h2p-card")??source)?.getBoundingClientRect();
export function prefersReducedMotion(){return typeof window!=="undefined"&&window.matchMedia("(prefers-reduced-motion: reduce)").matches;}

// Real piece transfers, using stable card/tile identities and measured table
// geometry. No fake cards, game outcomes, or animation-dependent rules.
export function useH2TableMotion(){
 const tableRef=useRef<HTMLElement>(null);
 const pending=useRef<Snapshot|null>(null);
 const running=useRef<Animation[]>([]);
 const initialized=useRef(false);
 function stop(){const active=running.current;running.current=[];active.forEach(a=>a.cancel());}
 function capture(source?:HTMLElement|null,from?:Record<string,HTMLElement|null|undefined>){
   const root=tableRef.current;
   if(!root||prefersReducedMotion())return;
   const positions=new Map<string,DOMRect>();
   root.querySelectorAll<HTMLElement>("[data-piece-id]").forEach(el=>{
     if(el.dataset.pieceId)positions.set(el.dataset.pieceId,el.getBoundingClientRect());
   });
   const origins=new Map<string,DOMRect>();
   for(const [id,el] of Object.entries(from??{})){const rect=faceRect(el);if(rect)origins.set(id,rect);}
   pending.current={positions,source:faceRect(source),origins};
   stop();
 }
 useLayoutEffect(()=>{
   const root=tableRef.current;let snapshot=pending.current;pending.current=null;
   if(!root||prefersReducedMotion())return;
   let selector="[data-piece-id]";
   if(!initialized.current){
     initialized.current=true;
     const source=faceRect(root.querySelector<HTMLElement>("[data-deal-source]"));
     if(source){snapshot={positions:new Map(),source,origins:new Map()};selector=".h2p-player [data-piece-id]";}
   }
   if(!snapshot)return;
   const current=snapshot;
   root.querySelectorAll<HTMLElement>(selector).forEach((el,index)=>{
     const id=el.dataset.pieceId!;
     const prev=current.origins.get(id)??current.positions.get(id)??current.source;
     const next=el.getBoundingClientRect();
     if(!prev||!next.width||!next.height||typeof el.animate!=="function")return;
     const dx=prev.x+prev.width/2-next.x-next.width/2,dy=prev.y+prev.height/2-next.y-next.height/2;
     const scale=Math.max(.55,Math.min(1.35,prev.width/next.width));
     if(Math.abs(dx)<1&&Math.abs(dy)<1&&Math.abs(scale-1)<.03)return;
     const delay=current.positions.has(id)?0:Math.min(index*16,80);
     const animation=el.animate([{transform:`translate(${dx}px,${dy}px) scale(${scale})`},{transform:"translate(0,0) scale(1)"}],{
       duration:280,delay,easing:"cubic-bezier(.22,.8,.28,1)",fill:"backwards"
     });
     animation.id="h2-piece-transfer";el.dataset.moving="true";
     running.current.push(animation);
     void animation.finished.catch(()=>{}).finally(()=>{
       running.current=running.current.filter(a=>a!==animation);
       if(!el.getAnimations().some(a=>a.id==="h2-piece-transfer"&&a.playState==="running"))delete el.dataset.moving;
     });
   });
 });
 useLayoutEffect(()=>()=>{
  stop();pending.current=null;initialized.current=false;
 },[]);
 function deal(source?:HTMLElement|null){
  capture(source);if(pending.current)pending.current.positions.clear();
 }
 return {tableRef,capture,deal};
}
