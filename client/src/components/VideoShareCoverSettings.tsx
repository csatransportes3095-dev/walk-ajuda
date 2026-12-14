import { useRef, useState } from "react";
import { useSearch } from "wouter";
import { toast } from "sonner";
import { ImageIcon, Copy, ExternalLink, Upload } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { ImageCropModal } from "@/components/ImageCropModal";
import { publicSiteUrl } from "@shared/publicLinks";

export function VideoShareCoverSettings() {
  const requested = Number(new URLSearchParams(useSearch()).get("videoId"));
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState(Number.isSafeInteger(requested) && requested > 0 ? requested : 0);
  const [crop, setCrop] = useState<{src:string;mime:string;id:number;name:string}|null>(null);
  const [reading, setReading] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const utils = trpc.useUtils();
  const list = trpc.videoSharePreview.list.useQuery({page});
  const detail = trpc.videoSharePreview.get.useQuery({id:selected||1},{enabled:selected>0});
  const {data:defaults} = trpc.sharePreview.get.useQuery({profileId:"video"});
  const refresh = async (id:number) => {
    await Promise.all([utils.videoSharePreview.list.invalidate(),utils.videoSharePreview.get.invalidate({id})]);
  };
  const upload = trpc.videoSharePreview.upload.useMutation({onSuccess:async (_,v)=>{await refresh(v.id);toast.success("Miniatura personalizada salva.");},onError:e=>toast.error(e.message)});
  const reset = trpc.videoSharePreview.reset.useMutation({onSuccess:async (_,v)=>{await refresh(v.id);toast.success("Miniatura padrão restaurada.");},onError:e=>toast.error(e.message)});
  const busy = reading || !!crop || upload.isPending || reset.isPending;
  const media = detail.data?.id===selected ? detail.data : undefined;
  const url = media ? publicSiteUrl("/video/"+encodeURIComponent(media.videoSlug)) : "";
  const defaultCover = defaults?.imageUrl ? (defaults.imageUrl.startsWith("/") ? publicSiteUrl(defaults.imageUrl) : publicSiteUrl("/share-preview/video?v="+encodeURIComponent(defaults.imageVersion))) : null;
  const cover = media?.coverUrl || defaultCover;
  const options = [...(list.data?.items||[])];
  if(media&&!options.some(item=>item.id===media.id))options.unshift({...media,mimeType:"video/mp4"});
  function choose(file:File|undefined){
    if(!file||!media||busy)return;
    if(!["image/jpeg","image/png","image/webp"].includes(file.type)||file.size>5*1024*1024){toast.error("Escolha JPG, PNG ou WEBP de até 5 MB.");return;}
    const target={id:media.id,name:media.name,mime:file.type};
    setReading(true);
    const reader=new FileReader();
    reader.onload=()=>{setReading(false);setCrop({...target,src:String(reader.result)});};
    reader.onerror=reader.onabort=()=>{setReading(false);toast.error("Não foi possível abrir a imagem.");};
    reader.readAsDataURL(file);
  }
  async function copy(){try{await navigator.clipboard.writeText(url);toast.success("URL copiada.");}catch{toast.error("Não foi possível copiar; selecione a URL abaixo.");}}
  return <section id="video-share-covers" className="space-y-4 rounded-xl border border-purple-500/25 bg-[#111128] p-5">
    {crop&&<ImageCropModal profileName={crop.name} imageSrc={crop.src} mimeType={crop.mime} onCancel={()=>setCrop(null)} onConfirm={(imageBase64,mimeType)=>{
      if(mimeType!=="image/jpeg"&&mimeType!=="image/png"&&mimeType!=="image/webp"){toast.error("Formato inválido.");return;}
      upload.mutate({id:crop.id,imageBase64,mimeType});setCrop(null);
    }}/>}
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div><h3 className="font-bold text-white">Miniaturas individuais dos vídeos</h3><p className="text-xs text-gray-400">Escolha uma capa para cada URL criada na Mídia do ADM.</p></div>
      <a href="/admin/media" className="text-sm text-purple-300 underline">Abrir Mídia</a>
    </div>
    {list.isError&&<p className="text-sm text-red-300">Não foi possível carregar os vídeos. <button type="button" onClick={()=>void list.refetch()}>Tentar novamente</button></p>}
    <label className="block text-sm text-gray-300">Vídeo publicado
      <select value={selected} disabled={busy} onChange={e=>setSelected(Number(e.target.value))} className="mt-1 block w-full rounded-lg border border-purple-500/30 bg-[#0a0a1a] p-3 text-white">
        <option value={0}>Selecione um vídeo</option>
        {options.map(item=><option key={item.id} value={item.id}>{item.name} — {item.videoSlug}</option>)}
      </select>
    </label>
    <div className="flex items-center gap-3 text-xs text-gray-300">
      <button type="button" disabled={busy||page===0} onClick={()=>setPage(p=>p-1)} className="rounded border border-white/20 p-2 disabled:opacity-40">Anterior</button>
      Página {page+1}
      <button type="button" disabled={busy||!list.data?.hasNext} onClick={()=>setPage(p=>p+1)} className="rounded border border-white/20 p-2 disabled:opacity-40">Próxima</button>
    </div>
    {detail.isError&&selected>0&&<p className="text-sm text-red-300">Vídeo não encontrado ou indisponível.</p>}
    {selected>0&&detail.isLoading&&<p className="text-sm text-gray-400">Carregando miniatura...</p>}
    {media&&<div className="space-y-3">
      <div className="max-w-sm overflow-hidden rounded-lg border border-white/10 bg-[#0a0a1a]">
        <div className="flex aspect-[1200/630] items-center justify-center bg-black">{cover?<img src={cover} alt="Miniatura do vídeo" className="h-full w-full object-contain"/>:<ImageIcon className="h-10 w-10 text-gray-500"/>}</div>
        <div className="p-3"><p className="text-xs text-gray-400">h2colombiano.com</p><p className="font-bold text-white">{media.name.replace(/\.[a-z0-9]{2,5}$/i,"")}</p><p className="text-xs text-gray-400">{media.coverUrl?"Capa personalizada":"Miniatura padrão do perfil Vídeos"}</p></div>
      </div>
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={e=>{choose(e.target.files?.[0]);e.target.value="";}}/>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={()=>input.current?.click()} className="flex items-center gap-1 rounded-lg bg-purple-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-40"><Upload className="h-4 w-4"/> Escolher miniatura</button>
        <button type="button" disabled={busy||!media.coverUrl} onClick={()=>reset.mutate({id:media.id})} className="rounded-lg border border-white/20 px-3 py-2 text-xs text-white disabled:opacity-40">Usar miniatura padrão</button>
        <button type="button" onClick={()=>void copy()} className="flex items-center gap-1 rounded-lg border border-white/20 px-3 py-2 text-xs text-white"><Copy className="h-4 w-4"/> Copiar URL</button>
        <a href={url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 rounded-lg border border-white/20 px-3 py-2 text-xs text-white"><ExternalLink className="h-4 w-4"/> Abrir vídeo</a>
      </div>
      <p className="break-all font-mono text-xs text-purple-200">{url}</p>
      <p className="text-xs text-gray-400">Prévia ilustrativa. O WhatsApp pode manter uma miniatura antiga em cache. A troca não altera o arquivo de vídeo.</p>
    </div>}
  </section>;
}
