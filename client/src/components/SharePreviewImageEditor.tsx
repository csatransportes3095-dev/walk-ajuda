import { useEffect, useRef, useState } from "react";
import ReactCrop, { centerCrop, makeAspectCrop, type PercentCrop } from "react-image-crop";
import "react-image-crop/dist/ReactCrop.css";
import { Check, Crop as CropIcon, X } from "lucide-react";
import { SHARE_IMAGE_SIZES, SHARE_IMAGE_FORMATS, SHARE_IMAGE_DEFAULT_FORMAT, SHARE_IMAGE_BACKGROUND, SHARE_IMAGE_MAX_BYTES, shareImageContainRect, type ShareImageFormat, type ShareImageMode } from "@shared/shareImageComposition";

type Props={imageSrc:string;mimeType:string;profileName:string;onConfirm:(base64:string,mimeType:string)=>void;onCancel:()=>void};

function initialCrop(image:HTMLImageElement,format:ShareImageFormat):PercentCrop {
  const {width,height}=SHARE_IMAGE_SIZES[format];
  return centerCrop(makeAspectCrop({unit:"%",width:90},width/height,image.naturalWidth,image.naturalHeight),image.naturalWidth,image.naturalHeight);
}

export function drawShareImage(canvas:HTMLCanvasElement,image:HTMLImageElement,format:ShareImageFormat,mode:ShareImageMode,crop:PercentCrop|undefined){
  const {width,height}=SHARE_IMAGE_SIZES[format];
  canvas.width=width;canvas.height=height;
  const ctx=canvas.getContext("2d");
  if(!ctx)throw Error("Não foi possível preparar a imagem.");
  ctx.fillStyle=SHARE_IMAGE_BACKGROUND;
  ctx.fillRect(0,0,width,height);
  ctx.imageSmoothingQuality="high";
  if(mode==="contain"){
    const rect=shareImageContainRect(image.naturalWidth,image.naturalHeight,format);
    ctx.drawImage(image,rect.x,rect.y,rect.width,rect.height);
  }else{
    if(!crop||crop.width<=0||crop.height<=0)throw Error("Selecione uma área válida.");
    const sx=crop.x*image.naturalWidth/100,sy=crop.y*image.naturalHeight/100;
    const sw=crop.width*image.naturalWidth/100,sh=crop.height*image.naturalHeight/100;
    ctx.drawImage(image,sx,sy,sw,sh,0,0,width,height);
  }
}

export function drawCompactSharePreview(canvas:HTMLCanvasElement,output:HTMLCanvasElement){
  canvas.width=240;canvas.height=240;
  const ctx=canvas.getContext("2d");
  if(!ctx)return;
  const side=Math.min(output.width,output.height);
  ctx.drawImage(output,(output.width-side)/2,(output.height-side)/2,side,side,0,0,240,240);
}

export function SharePreviewImageEditor({imageSrc,mimeType,profileName,onConfirm,onCancel}:Props){
  const [format,setFormat]=useState<ShareImageFormat>(SHARE_IMAGE_DEFAULT_FORMAT);
  const [mode,setMode]=useState<ShareImageMode>("contain");
  const [image,setImage]=useState<HTMLImageElement|null>(null);
  const [crop,setCrop]=useState<PercentCrop>();
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const [ready,setReady]=useState(false);
  const output=useRef<HTMLCanvasElement>(null),compact=useRef<HTMLCanvasElement>(null);
  const {width,height}=SHARE_IMAGE_SIZES[format];
  useEffect(()=>{
    let active=true;
    const loaded=new Image();
    loaded.onload=()=>{if(active){setImage(loaded);setCrop(initialCrop(loaded,SHARE_IMAGE_DEFAULT_FORMAT));}};
    loaded.onerror=()=>{if(active)setError("Não foi possível abrir a imagem.");};
    loaded.src=imageSrc;
    return ()=>{active=false;loaded.onload=null;loaded.onerror=null;};
  },[imageSrc]);
  useEffect(()=>{
    if(!image||!output.current||!compact.current){setReady(false);return;}
    try{
      drawShareImage(output.current,image,format,mode,crop);
      drawCompactSharePreview(compact.current,output.current);
      setReady(true);setError("");
    }catch(e){setReady(false);setError(e instanceof Error?e.message:"Imagem inválida.");}
  },[image,format,mode,crop]);
  useEffect(()=>{
    const handler=(event:KeyboardEvent)=>{if(event.key==="Escape"&&!busy)onCancel();};
    window.addEventListener("keydown",handler);
    return ()=>window.removeEventListener("keydown",handler);
  },[onCancel,busy]);
  const chooseFormat=(next:ShareImageFormat)=>{
    setFormat(next);
    if(image)setCrop(initialCrop(image,next));
  };
  const confirm=()=>{
    if(!ready||busy||!image)return;
    setBusy(true);
    try{
      // Generate the upload from exactly the same composition as both previews.
      const canvas=document.createElement("canvas");
      drawShareImage(canvas,image,format,mode,crop);
      const type=mimeType==="image/png"?"image/png":"image/jpeg";
      const data=canvas.toDataURL(type,0.92).split(",",2)[1];
      if(!data||Math.ceil(data.length*3/4)>SHARE_IMAGE_MAX_BYTES)throw Error("A miniatura final excedeu 5 MB. Escolha uma imagem menor.");
      onConfirm(data,type);
    }catch(e){setError(e instanceof Error?e.message:"Não foi possível gerar a miniatura.");}
    finally{setBusy(false);}
  };
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-2 sm:p-4 backdrop-blur-sm">
    <div role="dialog" aria-modal="true" aria-label="Preparar miniatura" className="flex max-h-[95dvh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-purple-500/30 bg-[#111128] shadow-2xl">
      <header className="flex shrink-0 items-start justify-between gap-3 border-b border-white/10 p-4">
        <div><h3 className="flex items-center gap-2 text-sm font-bold text-white"><CropIcon className="h-4 w-4 text-purple-400"/>Preparar miniatura — {profileName}</h3><p className="mt-1 text-xs text-gray-400">Escolha o formato e confira como o logo aparece antes de publicar.</p></div>
        <button type="button" aria-label="Fechar" disabled={busy} onClick={onCancel} className="p-1.5 text-gray-400 hover:text-white"><X className="h-4 w-4"/></button>
      </header>
      <div className="min-h-0 space-y-4 overflow-y-auto p-4">
        <fieldset className="space-y-2"><legend className="text-xs font-bold text-purple-200">1. Medida da miniatura</legend>
          <div className="grid gap-2 sm:grid-cols-2">{SHARE_IMAGE_FORMATS.map(value=><label key={value} className={"flex cursor-pointer gap-2 rounded-lg border p-3 "+(format===value?"border-purple-400 bg-purple-500/15":"border-white/10")}>
            <input type="radio" name="share-format" value={value} checked={format===value} onChange={()=>chooseFormat(value)} disabled={busy}/>
            <span><span className="block text-xs font-bold text-white">{SHARE_IMAGE_SIZES[value].label}</span><span className="mt-1 block text-[11px] text-gray-300">{SHARE_IMAGE_SIZES[value].description}</span></span>
          </label>)}</div>
        </fieldset>
        <fieldset className="space-y-2"><legend className="text-xs font-bold text-purple-200">2. Enquadramento</legend>
          <div className="flex flex-wrap gap-2">{([["contain","Mostrar imagem inteira"],["crop","Recorte manual"]] as const).map(([value,label])=><label key={value} className={"flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-xs "+(mode===value?"border-cyan-400 text-cyan-200":"border-white/10 text-gray-300")}><input type="radio" name="share-mode" value={value} checked={mode===value} onChange={()=>setMode(value)} disabled={busy}/>{label}</label>)}</div>
          <p className="text-xs text-gray-400">{mode==="contain"?"Preserva todo o logo, com fundo escuro e margem de segurança na área quadrada central.":"Atenção: o recorte pode remover partes do logo. Ajuste as alças e confira as duas prévias."}</p>
        </fieldset>
        {mode==="crop"&&image&&<div className="flex justify-center rounded-xl bg-black/30 p-2">
          <ReactCrop crop={crop} onChange={(_pixel,percent)=>setCrop(percent)} aspect={width/height} disabled={busy}>
            <img src={imageSrc} alt="Imagem original para recorte" style={{maxHeight:"35vh",maxWidth:"100%",objectFit:"contain"}}/>
          </ReactCrop>
        </div>}
        <div className="space-y-2">
          <h4 className="text-xs font-bold text-purple-200">3. Prévia do arquivo final — {width} × {height} px</h4>
          <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,0.65fr)] items-start gap-3">
            <div className="min-w-0 space-y-1"><p className="text-[11px] text-gray-400">Imagem publicada</p><canvas ref={output} aria-label="Imagem final" className="h-auto max-h-[32vh] w-full rounded-lg border border-white/10 object-contain bg-black"/></div>
            <div className="min-w-0 space-y-1"><p className="text-[11px] text-gray-400">Simulação compacta do WhatsApp</p><canvas ref={compact} aria-label="Prévia quadrada compacta" className="h-auto w-full max-w-[160px] rounded-lg border border-white/10"/></div>
          </div>
          <p className="text-[11px] text-gray-400">A simulação compacta usa o recorte quadrado central. O WhatsApp pode escolher outro enquadramento ou manter a miniatura anterior em cache.</p>
        </div>
        {error&&<p role="alert" className="text-xs text-red-300">{error}</p>}
      </div>
      <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-white/10 p-4">
        <p className="text-xs text-gray-400">{width} × {height} px · {mode==="contain"?"Logo inteiro":"Recorte manual"}</p>
        <div className="flex flex-wrap gap-2"><button type="button" disabled={busy} onClick={onCancel} className="rounded-lg border border-white/10 px-3 py-2 text-xs text-gray-300">Cancelar</button>
        <button type="button" onClick={confirm} disabled={!ready||busy} className="flex items-center gap-1.5 rounded-lg bg-purple-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-40"><Check className="h-4 w-4"/> {busy?"Preparando...":"Publicar esta miniatura"}</button></div>
      </footer>
    </div>
  </div>;
}
