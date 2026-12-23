import {useLayoutEffect,useRef} from "react";

// Animate the actual rendered card/tile, never a separate image or invented outcome.
// Each piece has a stable identity. Snapshot before a legal action, then FLIP
// from its old rectangle (or the physical stock) to the actual destination.
export function useH2TableMotion(){
 const tableRef=useRef<HTMLElement>(null);
 const pending=useRef<{positions:Map<string,DOMRect>;source?:DOMRect;origins:Map<string,DOMRect>}|null>(null);
 const running=useRef<Animation[]>([]);
 function capture(source?:HTMLElement|null,from?:Record<string,HTMLElement|null|undefined>){
   const root=tableRef.current;
   if(!root||window.matchMedia("(prefers-reduced-motion: reduce)").matches)return;
   const positions=new Map<string,DOMRect>();
   root.querySelectorAll<HTMLElement>("[data-piece-id]").forEach(el=>{
     if(el.dataset.pieceId)positions.set(el.dataset.pieceId,el.getBoundingClientRect());
   });
   const origins=new Map<string,DOMRect>();
   for(const [id,el] of Object.entries(from??{}))if(el)origins.set(id,el.getBoundingClientRect());
   pending.current={positions,source:source?.getBoundingClientRect(),origins};
   running.current.forEach(a=>a.cancel());running.current=[];
 }
 useLayoutEffect(()=>{
   const root=tableRef.current,snapshot=pending.current;pending.current=null;
   if(!root||!snapshot)return;
   if(window.matchMedia("(prefers-reduced-motion: reduce)").matches)return;
   root.querySelectorAll<HTMLElement>("[data-piece-id]").forEach((el,index)=>{
     const id=el.dataset.pieceId!;
     const prev=snapshot.origins.get(id)??snapshot.positions.get(id)??snapshot.source;
     const next=el.getBoundingClientRect();
     if(!prev||!next.width||!next.height)return;
     const dx=prev.x+prev.width/2-next.x-next.width/2,dy=prev.y+prev.height/2-next.y-next.height/2;
     const scale=Math.max(.55,Math.min(1.35,prev.width/next.width));
     if(Math.abs(dx)<1&&Math.abs(dy)<1&&Math.abs(scale-1)<.03)return;
     const delay=snapshot.positions.has(id)?0:Math.min(index*18,100);
     const animation=el.animate([{transform:`translate(${dx}px,${dy}px) scale(${scale})`},{transform:"translate(0,0) scale(1)"}],{
       duration:280,delay,easing:"cubic-bezier(.22,.8,.28,1)",fill:"backwards"
     });
     animation.id="h2-piece-transfer";
     running.current.push(animation);
     void animation.finished.catch(()=>{}).finally(()=>{running.current=running.current.filter(a=>a!==animation);});
   });
 });
 useLayoutEffect(()=>()=>{running.current.forEach(a=>a.cancel());running.current=[];pending.current=null;},[]);
 return {tableRef,capture};
}
export function prefersReducedMotion(){return typeof window!=="undefined"&&window.matchMedia("(prefers-reduced-motion: reduce)").matches;}
