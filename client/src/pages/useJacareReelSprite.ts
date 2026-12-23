import {useEffect,useState} from "react";

// Build a compact, pre-rendered strip from H2's existing artwork once.
// Only decorative motion uses the strip; the confirmed symbols come from the server.
let cachedStrip:Promise<string|null>|undefined;
function createStrip():Promise<string|null>{
  return new Promise(resolve=>{
    const image=new Image();
    image.onload=()=>{
      try{
        const w=128,h=112;
        const canvas=document.createElement("canvas");
        canvas.width=w;canvas.height=h*12;
        const ctx=canvas.getContext("2d");
        if(!ctx||image.naturalWidth<2||image.naturalHeight<2){resolve(null);return;}
        const sw=image.naturalWidth/5,sh=image.naturalHeight;
        // Two identical six-cell cycles create a seamless belt.
        const cycle=[[3,0],[0,0],[1,0],[2,0],[0,0],[1,0]];
        for(let i=0;i<12;i++){
          const [x,y]=cycle[i%cycle.length],top=i*h;
          ctx.save();
          ctx.beginPath();ctx.rect(0,top,w,h);ctx.clip();
          ctx.drawImage(image,x*sw,y*sh,sw,sh,0,top,w,h);
          // Precompute a subtle directional smear rather than applying a live CSS filter.
          ctx.globalAlpha=.17;
          ctx.drawImage(image,x*sw,y*sh,sw,sh,0,top-5,w,h+5);
          ctx.drawImage(image,x*sw,y*sh,sw,sh,0,top+3,w,h+3);
          ctx.globalAlpha=1;
          ctx.fillStyle="rgba(6,20,13,.14)";ctx.fillRect(0,top+h-2,w,2);
          ctx.restore();
        }
        resolve(canvas.toDataURL("image/webp",.86));
      }catch{resolve(null);}
    };
    image.onerror=()=>resolve(null);
    image.src="/jacare-media/h2-approved-atlas.svg";
  });
}
export function useJacareReelSprite(){
  const [strip,setStrip]=useState<string|null>(null);
  useEffect(()=>{
    let live=true;
    cachedStrip??=createStrip();
    void cachedStrip.then(value=>{if(live)setStrip(value);});
    return()=>{live=false;};
  },[]);
  return strip;
}
