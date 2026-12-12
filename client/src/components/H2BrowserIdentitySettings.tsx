import { useId, useState } from "react";
import { Globe, Smartphone, Upload, RotateCcw, Save } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { h2BrowserIconUrl, H2_DEFAULT_IDENTITY, type H2BrowserIconKind } from "@shared/h2BrowserIdentity";

type Draft={url:string;base64:string};
const MAX_BYTES=5*1024*1024;
function fileDataUrl(file:File):Promise<string>{
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(String(reader.result||""));
    reader.onerror=()=>reject(Error("Não foi possível ler a imagem."));
    reader.onabort=()=>reject(Error("Leitura cancelada."));
    reader.readAsDataURL(file);
  });
}
async function inspectFile(file:File):Promise<Draft>{
  if(!["image/png","image/jpeg","image/webp"].includes(file.type)||!file.size||file.size>MAX_BYTES)
    throw Error("Envie JPG, PNG ou WEBP de até 5 MB.");
  const image=await createImageBitmap(file);
  try{
    if(image.width!==512||image.height!==512)throw Error("A imagem deve ter exatamente 512 × 512 pixels.");
  }finally{image.close()}
  const url=await fileDataUrl(file);
  const base64=url.split(",",2)[1];
  if(!base64)throw Error("Imagem inválida.");
  return {url,base64};
}
const buttonStyle="inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold disabled:opacity-40";
function IdentityCard({kind,version}:{kind:H2BrowserIconKind;version:string}){
  const utils=trpc.useUtils();
  const fileId=useId();
  const [draft,setDraft]=useState<Draft|null>(null);
  const [reading,setReading]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const isFavicon=kind==="favicon";
  const title=isFavicon?"Favicon do navegador":"Ícone do aplicativo (PWA)";
  const saved=h2BrowserIconUrl(kind,version,isFavicon?"32.png":"512.png");
  const preview=draft?.url||saved;
  const savedResult=async(data:typeof H2_DEFAULT_IDENTITY)=>{
    utils.browserIdentity.get.setData(undefined,data);
    setDraft(null);setError("");setNotice("Identidade publicada com sucesso.");
    await utils.browserIdentity.get.invalidate();
    toast.success(title+" atualizado.");
  };
  const upload=trpc.browserIdentity.upload.useMutation({onSuccess:savedResult,onError:e=>{setError(e.message);setNotice("");}});
  const restore=trpc.browserIdentity.restore.useMutation({onSuccess:savedResult,onError:e=>{setError(e.message);setNotice("");}});
  const busy=reading||upload.isPending||restore.isPending;
  const select=async(file?:File)=>{
    if(!file||busy)return;
    setReading(true);setDraft(null);setError("");setNotice("");
    try{setDraft(await inspectFile(file))}catch(e){setError(e instanceof Error?e.message:"Não foi possível abrir a imagem.")}
    finally{setReading(false)}
  };
  return <section aria-label={title} className="min-w-0 space-y-3 rounded-xl border border-purple-500/20 bg-[#0a0a1a] p-4">
    <div className="flex items-start justify-between gap-2">
      <h4 className="flex items-center gap-2 text-sm font-bold text-white">{isFavicon?<Globe className="h-4 w-4 text-cyan-300"/>:<Smartphone className="h-4 w-4 text-cyan-300"/>}{title}</h4>
      <span className="shrink-0 rounded-md border border-white/10 px-2 py-1 text-[10px] text-gray-300">{version==="default"?"Escudo original":"Personalizado"}</span>
    </div>
    <p className="text-xs text-gray-400">{isFavicon?"Aparece na aba e nos favoritos do navegador.":"Aparece na tela inicial do aparelho quando o site é instalado."}</p>
    <div className="flex flex-wrap items-center gap-4 rounded-lg border border-white/10 bg-[#111128] p-3">
      <div className="space-y-1"><p className="text-[10px] text-gray-400">Publicado</p><img src={saved} alt={title+" publicado"} className="h-12 w-12 rounded-lg bg-black/25 object-contain"/></div>
      <div className="min-w-0 flex-1 space-y-2"><p className="text-[10px] text-gray-400">{draft?"Prévia — não publicada":"Prévia atual"}</p>
      {isFavicon?<div className="space-y-2">
        <div className="flex min-w-0 items-center gap-2 rounded-t-lg border border-white/15 bg-[#202035] px-2 py-2"><img src={preview} alt="Favicon de 16 pixels" width={16} height={16} className="shrink-0 object-contain"/><span className="truncate text-xs text-white">H2 COLOMBIANO</span></div>
        <div className="flex items-end gap-3">{[16,32,48].map(size=><div key={size} className="space-y-1 text-center"><img src={draft?preview:h2BrowserIconUrl(kind,version,size+".png")} width={size} height={size} alt={size+" × "+size+" pixels"} className="mx-auto object-contain"/><p className="text-[10px] text-gray-400">{size}px</p></div>)}</div>
      </div>:<div className="flex items-center gap-2"><div className="rounded-2xl bg-black/20 p-2 text-center"><img src={preview} width={64} height={64} alt="Prévia do PWA na tela inicial" className="rounded-2xl object-contain"/><p className="mt-1 text-[10px] text-white">H2 COLOMBIANO</p></div><span className="text-[11px] text-gray-400">192, 512, Apple Touch e ícones adaptáveis</span></div>}
      </div>
    </div>
    <div className="space-y-1 rounded-lg border border-cyan-500/20 bg-black/20 p-3 text-[11px] text-gray-300">
      <p><strong className="text-cyan-200">Medida de envio: 512 × 512 px (1:1).</strong> PNG, JPG ou WEBP, até 5 MB.</p>
      <p>{isFavicon?"Medidas geradas: 16 × 16, 32 × 32 e 48 × 48 px. O navegador escolhe o tamanho.":"Medidas geradas: 150 × 150, 180 × 180 (Apple Touch), 192 × 192 e 512 × 512 px; mais 192 e 512 px adaptáveis."}</p>
      <p>{isFavicon?"Use um logo simples com margem; os detalhes muito pequenos podem não ficar legíveis.":"Use um logo centralizado com margem. Os ícones adaptáveis recebem fundo e espaço de segurança para não cortar o logo."}</p>
    </div>
    <input id={fileId} type="file" aria-label={"Escolher imagem — "+title} accept="image/png,image/jpeg,image/webp" className="sr-only" disabled={busy} onChange={event=>{const file=event.target.files?.[0];event.currentTarget.value="";void select(file);}}/>
    <div className="flex flex-wrap gap-2">
      <label htmlFor={fileId} className={buttonStyle+" bg-purple-600 text-white "+(busy?"pointer-events-none opacity-40":"cursor-pointer")}><Upload className="h-4 w-4"/>{reading?"Conferindo...":"Escolher imagem"}</label>
      <button type="button" className={buttonStyle+" bg-emerald-600 text-white"} disabled={busy||!draft} onClick={()=>{if(draft){setError("");setNotice("");upload.mutate({kind,imageBase64:draft.base64})}}}><Save className="h-4 w-4"/>{upload.isPending?"Publicando...":"Publicar "+(isFavicon?"favicon":"PWA")}</button>
      <button type="button" disabled={busy||!draft} className={buttonStyle+" border border-white/15 text-gray-200"} onClick={()=>{setDraft(null);setError("");}}>Descartar prévia</button>
      <button type="button" disabled={busy||version==="default"} className={buttonStyle+" border border-amber-500/40 text-amber-200"} onClick={()=>{if(window.confirm("Restaurar o escudo original somente para "+title+"?")){setError("");setNotice("");restore.mutate({kind});}}}><RotateCcw className="h-4 w-4"/>Restaurar escudo H2</button>
    </div>
    {error&&<p role="alert" className="text-xs text-red-300">{error}</p>}
    {notice&&<p role="status" className="text-xs text-emerald-300">{notice}</p>}
  </section>;
}
export function H2BrowserIdentitySettings(){
  const query=trpc.browserIdentity.get.useQuery(undefined,{staleTime:0,refetchOnWindowFocus:true,retry:1});
  return <div className="mt-5 space-y-4 rounded-xl border border-cyan-500/25 bg-[#111128] p-5">
    <div><h3 className="text-base font-bold text-white">Identidade do navegador</h3><p className="mt-1 text-xs text-gray-400">H2 COLOMBIANO — site público. Favicon e PWA independentes das miniaturas do WhatsApp.</p></div>
    {query.isLoading?<p className="text-xs text-gray-400">Carregando identidade...</p>:query.isError||!query.data?<div className="space-y-2 text-xs text-amber-200">Não foi possível carregar a identidade.<button type="button" className={buttonStyle+" border border-white/20"} onClick={()=>void query.refetch()}>Tentar novamente</button></div>:<div className="grid gap-3 xl:grid-cols-2"><IdentityCard kind="favicon" version={query.data.favicon}/><IdentityCard kind="pwa" version={query.data.pwa}/></div>}
    <p className="text-xs text-amber-200">O navegador pode manter o favicon antigo em cache. Os aplicativos já instalados podem levar mais tempo para atualizar o ícone; o sistema operacional decide quando atualizar. Não é necessário publicar novamente o site para trocar a imagem.</p>
  </div>;
}
