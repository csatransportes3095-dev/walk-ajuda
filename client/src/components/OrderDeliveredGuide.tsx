import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { BookOpenCheck, CheckCircle2, ClipboardCopy, ExternalLink, ImagePlus, MessageCircle, PlayCircle, Plus, Save, Trash2, X } from "lucide-react";
import { resolveDeliveredGuideVideo } from "@/lib/deliveredGuideVideo";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { publicSiteUrl } from "@shared/publicLinks";
import { buildWhatsappMessageUrl } from "@shared/whatsappUrl";
import { DEFAULT_DELIVERED_ORDER_WHATSAPP_TEMPLATE, renderDeliveredOrderWhatsappMessage } from "@shared/deliveredOrderWhatsapp";

type Block = { id: string; title: string; text: string; imageUrl: string; mediaType: "image" | "video"; videoUrl: string; required: boolean };
const newBlock = (): Block => ({ id: crypto.randomUUID(), title: "", text: "", imageUrl: "", mediaType: "image", videoUrl: "", required: false });
const normalizeBlock = (block: Partial<Block> & Pick<Block, "id" | "title" | "text" | "imageUrl">): Block => ({ ...newBlock(), ...block, mediaType: block.mediaType === "video" ? "video" : "image", videoUrl: block.videoUrl || "", required: block.required === true });

export default function OrderDeliveredGuide({ registrationId, subOrderIndex, customerPhone, customerName, orderNumber }: {
  registrationId: number;
  subOrderIndex: number;
  customerPhone: string;
  customerName?: string | null;
  orderNumber?: number | null;
}) {
  const utils = trpc.useUtils();
  const query = trpc.deliveredOrderGuide.getGlobal.useQuery(undefined, { staleTime: 0, refetchOnWindowFocus: true });
  const orderKey = { registrationId, subOrderIndex };
  const waMessageQuery = trpc.deliveredOrderGuide.getWhatsappMessage.useQuery(undefined, { staleTime: 0, refetchOnWindowFocus: true });
  const [waMessage, setWaMessage] = useState(DEFAULT_DELIVERED_ORDER_WHATSAPP_TEMPLATE);
  const [waMessageDirty, setWaMessageDirty] = useState(false);
  const orderQuery = trpc.deliveredOrderGuide.getForOrder.useQuery(orderKey, { staleTime: 0, refetchOnWindowFocus: true });
  const [open, setOpen] = useState(false);
  const learningQuery = trpc.deliveredOrderGuide.learningForOrder.useQuery(orderKey,{enabled:open,staleTime:0,refetchOnWindowFocus:true,refetchInterval:15000});
  const [title, setTitle] = useState("ATENÇÃO — PEDIDO ENTREGUE");
  const [intro, setIntro] = useState("Confira com atenção as orientações, imagens e prints enviados pela equipe.");
  const [blocks, setBlocks] = useState<Block[]>([newBlock()]);
  const [dirty, setDirty] = useState(false);
  const [uploading, setUploading] = useState<string | null>(null);
  const record = query.data;
  const published = record?.status === "published";
  const orderRecord = orderQuery.data;
  const link = published && orderRecord?.status === "published" && orderRecord?.token
    ? publicSiteUrl("/pedido-entregue/" + orderRecord.token) : "";

  useEffect(() => {
    if (!record || dirty) return;
    setTitle(record.title);
    setIntro(record.intro);
    setBlocks(record.blocks?.length ? record.blocks.map(block => normalizeBlock(block)) : [newBlock()]);
  }, [record?.updatedAt, dirty]);
  useEffect(() => {
    if (waMessageQuery.data !== undefined && !waMessageDirty) setWaMessage(waMessageQuery.data);
  }, [waMessageQuery.data, waMessageDirty]);
  const saveWaMessage = trpc.deliveredOrderGuide.saveWhatsappMessage.useMutation({
    onSuccess: async () => {
      setWaMessageDirty(false);
      toast.success("Mensagem de WhatsApp salva para todos os pedidos.");
      await utils.deliveredOrderGuide.getWhatsappMessage.invalidate();
    },
    onError: e => toast.error(e.message),
  });
  const refresh = async () => {
    await utils.deliveredOrderGuide.getGlobal.invalidate();
    await query.refetch();
    await utils.deliveredOrderGuide.getForOrder.invalidate(orderKey);
    await utils.deliveredOrderGuide.learningForOrder.invalidate(orderKey);
  };
  const save = trpc.deliveredOrderGuide.saveGlobal.useMutation({
    onSuccess: async () => { setDirty(false); toast.success("Orientações salvas."); await refresh(); },
    onError: e => toast.error(e.message),
  });
  const publish = trpc.deliveredOrderGuide.publishGlobal.useMutation({
    onSuccess: async () => { toast.success("Link publicado."); await refresh(); },
    onError: e => toast.error(e.message),
  });
  const createLink = trpc.deliveredOrderGuide.createLinkForOrder.useMutation({
    onSuccess: async () => { toast.success("Link individual sincronizado com o cadastro atual do pedido."); await refresh(); },
    onError: e => toast.error(e.message),
  });
  const unpublish = trpc.deliveredOrderGuide.unpublishGlobal.useMutation({
    onSuccess: async () => { toast.success("Link desativado."); await refresh(); },
    onError: e => toast.error(e.message),
  });
  function editBlock(id: string, patch: Partial<Block>) {
    setDirty(true);
    setBlocks(current => current.map(block => block.id === id ? { ...block, ...patch } : block));
  }
  function saveContent() {
    const clean = blocks.map(b => ({ ...b, title: b.title.trim(), text: b.text.trim(), imageUrl: b.mediaType === "video" ? "" : b.imageUrl.trim(), videoUrl: b.mediaType === "video" ? b.videoUrl.trim() : "" }))
      .filter(b => b.title || b.text || (b.mediaType === "video" ? b.videoUrl : b.imageUrl));
    if (!clean.length) { toast.error("Adicione ao menos uma orientação, foto ou vídeo."); return; }
    const invalidVideo = clean.find(b => b.mediaType === "video" && !resolveDeliveredGuideVideo(b.videoUrl));
    if (invalidVideo) { toast.error("Informe uma URL válida do H2 Colombiano, YouTube, Vimeo, Google Drive ou MP4/WebM HTTPS."); return; }
    if (clean.some(b => b.required && b.mediaType === "video" && resolveDeliveredGuideVideo(b.videoUrl)?.kind !== "file")) {
      toast.error("Para vídeo obrigatório, use um vídeo nativo do H2 ou arquivo MP4/WebM direto. Incorporações externas não comprovam a reprodução completa."); return;
    }
    save.mutate({
      title: title.trim(), intro: intro.trim(), blocks: clean,
    });
  }
  async function uploadImage(id: string, file?: File) {
    if (!file) return;
    if (!file.type.startsWith("image/") || file.size > 15 * 1024 * 1024) {
      toast.error("Selecione uma imagem de até 15 MB."); return;
    }
    setUploading(id);
    try {
      const body = new FormData();
      body.append("file", file);
      const response = await fetch("/api/upload/admin-image", { method: "POST", credentials: "include", body });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.url) throw new Error(data.error || "Não foi possível enviar a imagem.");
      editBlock(id, { imageUrl: String(data.url) });
      toast.success("Imagem enviada. Salve as orientações.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Falha ao enviar imagem.");
    } finally { setUploading(null); }
  }
  async function copyLink() {
    if (!link || dirty) return;
    try { await navigator.clipboard.writeText(link); toast.success("Link copiado."); }
    catch { toast.error("Não foi possível copiar."); }
  }
  function openWhatsapp() {
    if (!link || dirty || waMessageDirty || waMessageQuery.isLoading) {
      if (waMessageDirty) toast.error("Salve a mensagem do WhatsApp antes de compartilhar.");
      return;
    }
    const digits = (customerPhone || "").replace(/\D/g, "");
    const local = digits.startsWith("55") && (digits.length === 12 || digits.length === 13) ? digits.slice(2) : digits;
    if (local.length !== 10 && local.length !== 11) { toast.error("Telefone do cliente inválido."); return; }
    const message = renderDeliveredOrderWhatsappMessage(waMessage, customerName, link);
    window.open(buildWhatsappMessageUrl("55" + local, message), "_blank", "noopener,noreferrer");
  }

  const modal = open ? createPortal(
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/80 p-2 sm:p-4" onClick={() => setOpen(false)}>
      <div className="max-h-[94vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-emerald-400/40 bg-[#08130e] p-4 text-white shadow-2xl" onClick={e => e.stopPropagation()}>
        <header className="mb-4 flex items-start justify-between gap-3 border-b border-emerald-400/20 pb-3">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-black text-emerald-200"><BookOpenCheck className="h-5 w-5"/> PEDIDO ENTREGUE</h2>
            <p className="text-xs text-slate-400">Cadastro GLOBAL · Link exclusivo do pedido {orderNumber || registrationId}.</p>
            <p className="mt-2 text-xs text-amber-200">Edite uma vez para todos os clientes. Escolha os blocos obrigatórios para o acompanhamento de orientações. O status e o acesso do pedido não são alterados.</p>
          </div>
          <button type="button" aria-label="Fechar" onClick={() => setOpen(false)} className="rounded-lg border border-white/10 p-2"><X className="h-4 w-4"/></button>
        </header>
        <div className="space-y-4">
          <label className="block text-xs font-bold text-slate-300">TÍTULO
            <input value={title} maxLength={140} onChange={e => { setTitle(e.target.value); setDirty(true); }} className="mt-1 w-full rounded-lg border border-white/15 bg-black/30 p-3 text-sm text-white"/>
          </label>
          <label className="block text-xs font-bold text-slate-300">EXPLICAÇÃO INICIAL
            <textarea value={intro} rows={3} maxLength={4000} onChange={e => { setIntro(e.target.value); setDirty(true); }} className="mt-1 w-full rounded-lg border border-white/15 bg-black/30 p-3 text-sm text-white"/>
          </label>
          <section className="space-y-2 rounded-xl border border-violet-400/30 bg-violet-950/30 p-3">
            <h3 className="text-sm font-black text-violet-200">PROGRESSO DESTE PEDIDO</h3>
            {learningQuery.isLoading ? <p className="text-xs text-slate-300">Consultando confirmações...</p> : learningQuery.isError ? <p className="text-xs text-amber-200">Não foi possível consultar o progresso.</p> : learningQuery.data && <>
              <div className="flex items-center justify-between text-sm"><span>{learningQuery.data.completed} de {learningQuery.data.total} obrigatórias confirmadas</span><strong className="text-emerald-300">{learningQuery.data.percent}%</strong></div>
              <progress className="h-2 w-full accent-emerald-400" max={100} value={learningQuery.data.percent}/>
              {learningQuery.data.items.map(item => <div key={item.version} className="flex flex-wrap justify-between gap-2 border-t border-white/10 pt-2 text-xs"><span>{record?.blocks.find(b => b.id === item.blockId)?.title || "Orientação"}</span><span className={item.confirmedAt ? "text-emerald-300" : "text-amber-200"}>{item.confirmedAt ? "Confirmada em " + new Date(item.confirmedAt).toLocaleString("pt-BR") : "Pendente"}</span></div>)}
            </>}
            <p className="text-[11px] text-slate-400">Confirmações registradas por pedido e versão do conteúdo. Não certificam compreensão nem modificam acesso.</p>
          </section>
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-sm font-black text-emerald-200">FOTOS, PRINTS E ORIENTAÇÕES GLOBAIS</h3>
            <button type="button" onClick={() => { setDirty(true); setBlocks(b => [...b, newBlock()]); }} className="rounded-lg bg-emerald-500/20 px-3 py-2 text-xs font-bold text-emerald-200"><Plus className="inline h-4 w-4"/> ADICIONAR BLOCO</button>
          </div>
          {blocks.map((block, index) => (
            <section key={block.id} className="space-y-2 rounded-xl border border-emerald-500/25 bg-black/25 p-3">
              <div className="flex items-center justify-between"><span className="text-xs font-black text-emerald-300">BLOCO {index + 1}</span>
                <button type="button" aria-label="Remover bloco" onClick={() => { setDirty(true); setBlocks(b => b.filter(x => x.id !== block.id)); }} className="rounded-md p-1 text-rose-300"><Trash2 className="h-4 w-4"/></button>
              </div>
              <label className="flex items-start gap-3 rounded-lg border border-violet-400/30 bg-violet-500/10 p-3 text-sm text-violet-100">
                <input type="checkbox" checked={block.required} onChange={event => editBlock(block.id,{required:event.target.checked})} className="mt-1 h-5 w-5 accent-violet-400"/>
                <span><strong>Orientação obrigatória</strong><br/><span className="text-xs text-slate-300">Registra leitura, reprodução completa quando compatível e confirmação individual.</span></span>
              </label>
              <input value={block.title} maxLength={160} placeholder="Título da orientação" onChange={e => editBlock(block.id, { title: e.target.value })} className="w-full rounded-lg border border-white/15 bg-slate-950 p-3 text-sm"/>
              <textarea value={block.text} rows={4} maxLength={4000} placeholder="Texto explicativo para o cliente" onChange={e => editBlock(block.id, { text: e.target.value })} className="w-full rounded-lg border border-white/15 bg-slate-950 p-3 text-sm"/>
              <div className="grid grid-cols-2 gap-2" role="group" aria-label={"Mídia do bloco " + (index + 1)}>
                <button type="button" aria-pressed={block.mediaType !== "video"} onClick={() => editBlock(block.id, { mediaType: "image" })} className={`flex min-h-11 items-center justify-center gap-2 rounded-lg border px-3 text-xs font-black ${block.mediaType !== "video" ? "border-cyan-300 bg-cyan-500/20 text-cyan-100" : "border-white/15 bg-black/20 text-slate-300"}`}><ImagePlus className="h-4 w-4"/> FOTO / PRINT</button>
                <button type="button" aria-pressed={block.mediaType === "video"} onClick={() => editBlock(block.id, { mediaType: "video" })} className={`flex min-h-11 items-center justify-center gap-2 rounded-lg border px-3 text-xs font-black ${block.mediaType === "video" ? "border-amber-300 bg-amber-500/20 text-amber-100" : "border-white/15 bg-black/20 text-slate-300"}`}><PlayCircle className="h-4 w-4"/> VÍDEO POR URL</button>
              </div>
              {block.mediaType !== "video" ? <>
              {block.imageUrl && <img src={block.imageUrl} alt={"Exemplo visual " + (index + 1)} className="max-h-72 w-full rounded-lg object-contain"/>}
              <label className="flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-cyan-400/45 bg-cyan-500/10 px-3 text-xs font-bold text-cyan-200">
                <ImagePlus className="h-4 w-4"/> {uploading === block.id ? "ENVIANDO..." : "ADICIONAR FOTO OU PRINT"}
                <input type="file" accept="image/*" className="hidden" disabled={uploading !== null} onChange={e => { const file = e.target.files?.[0]; e.target.value = ""; void uploadImage(block.id, file); }}/>
              </label>
              <input value={block.imageUrl} placeholder="Ou cole a URL da imagem H2" onChange={e => editBlock(block.id, { imageUrl: e.target.value })} className="w-full rounded-lg border border-white/10 bg-slate-950 p-2 text-xs text-slate-300"/>
              </> : <>
                <label className="block text-xs font-bold text-amber-200">LINK DO VÍDEO
                  <input type="url" value={block.videoUrl} placeholder="https://www.youtube.com/watch?v=..." onChange={e => editBlock(block.id, { videoUrl: e.target.value })} className="mt-1 w-full rounded-lg border border-amber-400/30 bg-slate-950 p-3 text-sm text-white" />
                </label>
                <p className="text-xs leading-relaxed text-slate-300">Aceita também vídeos do próprio H2 Colombiano (/video/nome-do-video), YouTube, Vimeo, Google Drive público ou MP4/WebM HTTPS. O cliente assiste nesta página.</p>
                {block.videoUrl && (() => {
                  const video = resolveDeliveredGuideVideo(block.videoUrl);
                  if (!video) return <p role="alert" className="text-xs font-bold text-rose-300">URL de vídeo inválida ou não incorporável.</p>;
                  return video.kind === "file"
                    ? <video src={video.url} controls playsInline preload="metadata" className="max-h-72 w-full rounded-lg bg-black" />
                    : <iframe title={"Prévia do vídeo " + (index + 1)} src={video.url} loading="lazy" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" className="aspect-video w-full rounded-lg bg-black" />;
                })()}
              </>}
            </section>
          ))}
          <section className="space-y-3 rounded-xl border border-emerald-400/30 bg-emerald-500/5 p-3">
            <h3 className="text-sm font-black text-emerald-200">MENSAGEM DO WHATSAPP — PEDIDO ENTREGUE</h3>
            <p className="text-xs leading-relaxed text-slate-300">Edite o texto enviado ao clicar em WHATSAPP. Use Enter para separar linhas. Mantenha <strong>{'{nome}'}</strong> e <strong>{'{link}'}</strong> para preencher automaticamente o cliente e o link exclusivo. Esta mensagem é global e independente das orientações da página.</p>
            <textarea aria-label="Mensagem do WhatsApp de pedido entregue" value={waMessage} onChange={e => { setWaMessage(e.target.value); setWaMessageDirty(true); }} rows={13} maxLength={3500} spellCheck className="w-full resize-y rounded-lg border border-white/20 bg-slate-950 p-3 text-sm leading-relaxed text-white" />
            <p className="text-xs font-bold text-emerald-300">PRÉ-VISUALIZAÇÃO NO CELULAR</p>
            <div className="rounded-lg border border-emerald-600/30 bg-[#143b2a] p-3 text-sm leading-relaxed whitespace-pre-wrap break-words text-white">{renderDeliveredOrderWhatsappMessage(waMessage, customerName, link || "https://h2colombiano.com/pedido-entregue/SEU-LINK")}</div>
            {waMessageDirty && <p role="status" className="text-xs font-bold text-amber-200">Mensagem alterada. Salve antes de enviar.</p>}
            <button type="button" disabled={!waMessageDirty || saveWaMessage.isPending || !waMessage.includes("{nome}") || !waMessage.includes("{link}") || waMessage.length < 10} onClick={() => saveWaMessage.mutate({ message: waMessage })} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-emerald-400 px-3 text-sm font-black text-slate-950 disabled:opacity-40"><Save className="h-4 w-4"/>{saveWaMessage.isPending ? "SALVANDO..." : "SALVAR MENSAGEM DO WHATSAPP"}</button>
          </section>
          {dirty && <p role="status" className="text-sm font-bold text-amber-200">Alterações globais não salvas. Salve antes de compartilhar.</p>}
          <button type="button" onClick={saveContent} disabled={save.isPending || uploading !== null} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-cyan-400 px-4 font-black text-slate-950 disabled:opacity-40">
            <Save className="h-5 w-5"/>{save.isPending ? "SALVANDO..." : "SALVAR ORIENTAÇÕES"}
          </button>
          {record && (
            <section className="space-y-3 rounded-xl border border-white/15 bg-black/20 p-3">
              <p className="text-xs font-black">{published ? "🟢 FORMULÁRIO GLOBAL PUBLICADO" : "🟡 RASCUNHO GLOBAL — CLIENTE NÃO VISUALIZA"}{orderRecord?.openedAt ? " · Link deste pedido já aberto" : ""}</p>
              {link && <p className="break-all text-xs text-cyan-200">{link}</p>}
              <button type="button" disabled={dirty || publish.isPending || unpublish.isPending} onClick={() => published ? unpublish.mutate() : publish.mutate()} className="min-h-10 w-full rounded-lg border border-emerald-400/40 bg-emerald-400/15 px-3 text-sm font-bold text-emerald-200 disabled:opacity-40">
                {published ? "DESATIVAR LINK" : "PUBLICAR ORIENTAÇÕES"}
              </button>
              {published && <button type="button" disabled={dirty || createLink.isPending} onClick={() => createLink.mutate({ ...orderKey, customerPhone: customerPhone || "", customerName: customerName || null, orderNumber: orderNumber || null })} className="min-h-10 w-full rounded-lg border border-cyan-400/40 bg-cyan-400/15 px-3 text-sm font-bold text-cyan-200 disabled:opacity-40">{createLink.isPending ? "SINCRONIZANDO..." : link ? "SINCRONIZAR LINK COM TELEFONE ATUAL" : "GERAR LINK INDIVIDUAL DESTE PEDIDO"}</button>}
              {link && <div className="grid grid-cols-3 gap-2">
                <button type="button" disabled={dirty} onClick={() => void copyLink()} className="rounded-lg border border-cyan-400/30 p-2 text-xs font-bold text-cyan-200 disabled:opacity-40"><ClipboardCopy className="mx-auto mb-1 h-4 w-4"/>COPIAR</button>
                <button type="button" disabled={dirty || waMessageDirty || waMessageQuery.isLoading || !customerPhone} onClick={openWhatsapp} className="rounded-lg border border-emerald-400/30 p-2 text-xs font-bold text-emerald-200 disabled:opacity-40"><MessageCircle className="mx-auto mb-1 h-4 w-4"/>WHATSAPP</button>
                <button type="button" disabled={dirty} onClick={() => window.open(link,"_blank","noopener,noreferrer")} className="rounded-lg border border-violet-400/30 p-2 text-xs font-bold text-violet-200 disabled:opacity-40"><ExternalLink className="mx-auto mb-1 h-4 w-4"/>ABRIR</button>
              </div>}
            </section>
          )}
        </div>
      </div>
    </div>, document.body
  ) : null;
  return <>
    <button type="button" onClick={e => { e.stopPropagation(); setOpen(true); }} className={"inline-flex min-h-8 items-center gap-1 rounded-lg border px-2.5 py-1 text-[10px] font-black sm:min-h-9 sm:text-[11px] " + (published ? "border-emerald-500/50 bg-emerald-500/20 text-emerald-200" : "border-cyan-500/40 bg-cyan-500/15 text-cyan-200")}>
      {link ? <CheckCircle2 className="h-4 w-4"/> : <BookOpenCheck className="h-4 w-4"/>} PEDIDO ENTREGUE
    </button>
    {modal}
  </>;
}
