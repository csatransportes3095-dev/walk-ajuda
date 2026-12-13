import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Globe, ImageIcon, Save, Share2, ShieldCheck, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { ImageCropModal } from "@/components/ImageCropModal";

import { SHARE_PREVIEW_CATALOG_IDS as PROFILE_IDS, SHARE_PREVIEW_CATALOG, type SharePreviewCatalogId as ProfileId } from "@shared/sharePreviewCatalog";
import { PUBLIC_SITE_ORIGIN } from "@shared/publicLinks";
import { PublishedSharePreviewCheck } from "@/components/PublishedSharePreviewCheck";

type PreviewProfile = {
  id: ProfileId;
  label: string;
  description: string;
  title: string;
  summary: string;
  imageUrl: string | null;
  imageVersion: string;
  imageWidth?: number;
  imageHeight?: number;
};


function normalizeImageMime(mime: string) {
  if (mime === "image/jpg") return "image/jpeg";
  return mime as "image/jpeg" | "image/png" | "image/webp";
}

export function SharePreviewSettings() {
  const utils = trpc.useUtils();
  const { data, isLoading, isError, refetch } = trpc.sharePreview.list.useQuery();
  const [activeProfileId, setActiveProfileId] = useState<ProfileId>("institutional");
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [preview, setPreview] = useState<string | null>(null);
  const [imageUrlInput, setImageUrlInput] = useState("");
  const [cropSrc, setCropSrc] = useState<string | null>(null);
  const [readingImage, setReadingImage] = useState(false);
  const [cropMime, setCropMime] = useState<"image/jpeg" | "image/png" | "image/webp">("image/jpeg");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const profiles = (data || {}) as Partial<Record<ProfileId, PreviewProfile>>;
  const activeProfile = profiles[activeProfileId];
  const selectProfile = (id: ProfileId) => {
    const next = profiles[id];
    if (!next || id === activeProfileId) return;
    // Switch the draft and selected profile together, not in a later effect.
    setTitle(next.title);
    setSummary(next.summary);
    setPreview(next.imageUrl || null);
    setImageUrlInput(next.imageUrl?.startsWith("http") ? next.imageUrl : "");
    setActiveProfileId(id);
  };

  const refreshProfiles = () => utils.sharePreview.list.invalidate();

  const updateMut = trpc.sharePreview.update.useMutation({
    onSuccess: (updated) => {
      setPreview(updated.imageUrl || null);
      setImageUrlInput(updated.imageUrl?.startsWith("http") ? updated.imageUrl : "");
      toast.success("Configuração de miniatura salva.");
      return refreshProfiles();
    },
    onError: (error) => toast.error(error.message || "Não foi possível salvar a miniatura."),
  });
  const shieldMut = trpc.sharePreview.useH2Shield.useMutation({
    onSuccess: (updated) => {
      setPreview(updated.imageUrl || null);
      setImageUrlInput("");
      toast.success("Escudo H2 Colômbia aplicado a este tipo de link.");
      return refreshProfiles();
    },
    onError: (error) => toast.error(error.message || "Não foi possível aplicar o escudo H2."),
  });
  const removeMut = trpc.sharePreview.removeImage.useMutation({
    onSuccess: () => {
      setPreview(null);
      setImageUrlInput("");
      toast.success("Miniatura removida deste tipo de link.");
      return refreshProfiles();
    },
    onError: (error) => toast.error(error.message || "Não foi possível remover a miniatura."),
  });
  const uploadMut = trpc.sharePreview.uploadImage.useMutation({
    onSuccess: (updated) => {
      setPreview(updated.imageUrl || null);
      setImageUrlInput(updated.imageUrl?.startsWith("http") ? updated.imageUrl : "");
      toast.success("Imagem enviada e aplicada a este tipo de link.");
      return refreshProfiles();
    },
    onError: (error) => toast.error(error.message || "Não foi possível enviar a imagem."),
  });

  useEffect(() => {
    if (!activeProfile) return;
    setTitle(activeProfile.title);
    setSummary(activeProfile.summary);
    setPreview(activeProfile.imageUrl || null);
    setImageUrlInput(activeProfile.imageUrl?.startsWith("http") ? activeProfile.imageUrl : "");
  }, [activeProfileId, activeProfile?.title, activeProfile?.summary, activeProfile?.imageUrl, activeProfile?.imageVersion]);

  const handleImageSelect = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(file.type)) {
      toast.error("Envie uma imagem JPG, PNG ou WEBP.");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error("A miniatura deve ter no máximo 5 MB.");
      return;
    }
    const reader = new FileReader();
    setReadingImage(true);
    reader.onload = () => {
      setReadingImage(false);
      setCropMime(normalizeImageMime(file.type));
      setCropSrc(String(reader.result || ""));
    };
    reader.onerror = () => { setReadingImage(false); toast.error("Não foi possível abrir a imagem."); };
    reader.onabort = () => setReadingImage(false);
    reader.readAsDataURL(file);
  };

  const handleCropConfirm = (imageBase64: string, mimeType: string) => {
    const safeMime = normalizeImageMime(mimeType);
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(safeMime)) {
      toast.error("Formato de imagem não suportado.");
      return;
    }
    setCropSrc(null);
    uploadMut.mutate({ profileId: activeProfileId, imageBase64, mimeType: safeMime });
  };

  const isSaving = updateMut.isPending || shieldMut.isPending || removeMut.isPending || uploadMut.isPending;
  const profileLocked = isSaving || readingImage || Boolean(cropSrc);

  if (isLoading) {
    return <div className="flex justify-center py-16"><div className="animate-spin w-8 h-8 border-4 border-purple-500 border-t-transparent rounded-full" /></div>;
  }

  if (isError || !activeProfile) return <div className="space-y-3 rounded-xl border border-amber-500/30 p-5"><p className="text-sm text-amber-200">Não foi possível carregar os perfis de miniatura. Nenhuma configuração foi alterada.</p><button type="button" onClick={() => void refetch()} className="rounded-lg bg-purple-600 px-3 py-2 text-xs font-bold text-white">Tentar novamente</button></div>;

  return (
    <div className="space-y-5">
      {cropSrc && (
        <ImageCropModal
          imageSrc={cropSrc}
          profileName={SHARE_PREVIEW_CATALOG[activeProfileId].label}
          mimeType={cropMime}
          onConfirm={handleCropConfirm}
          onCancel={() => setCropSrc(null)}
        />
      )}

      <div className="bg-[#111128] border border-purple-500/25 rounded-xl p-5">
        <div className="flex items-start gap-3 mb-4">
          <div className="p-2 rounded-lg bg-purple-500/15 text-purple-300"><Share2 className="w-5 h-5" /></div>
          <div>
            <h3 className="text-base font-bold text-white">Miniaturas dos links enviados</h3>
            <p className="text-xs text-gray-400 mt-1">Escolha uma miniatura própria para cada tipo de link. Uma troca não altera os outros links.</p>
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
          {PROFILE_IDS.map((profileId) => {
            const profile = profiles[profileId];
            const active = activeProfileId === profileId;
            return (
              <button
                key={profileId}
                type="button"
                disabled={profileLocked || !profile}
                onClick={() => selectProfile(profileId)}
                className={`text-left rounded-xl border p-3 transition-colors ${active ? "border-purple-400 bg-purple-500/15" : "border-white/10 bg-[#0a0a1a] hover:border-purple-400/50"}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold text-white">{SHARE_PREVIEW_CATALOG[profileId].label}</span>
                  {profile?.imageUrl ? <CheckCircle2 className="w-4 h-4 text-emerald-400" /> : <ImageIcon className="w-4 h-4 text-amber-400" />}
                </div>
                <p className="text-[11px] text-gray-400 leading-snug mt-1">{SHARE_PREVIEW_CATALOG[profileId].description}</p>
                <p className="mt-1 text-[10px] text-purple-200">Logo: 1080 × 1080 px · Banner: 1200 × 630 px</p>
              </button>
            );
          })}
        </div>
        <div className="mt-4 rounded-lg border border-purple-500/20 bg-black/20 p-3">
          <p className="text-xs font-bold text-purple-200">Endereços deste perfil — {SHARE_PREVIEW_CATALOG[activeProfileId].label}</p>
          <div className="mt-2 space-y-1">
            {SHARE_PREVIEW_CATALOG[activeProfileId].paths.map(path => <p key={path} className="break-all font-mono text-[11px] text-gray-300">{PUBLIC_SITE_ORIGIN + path}</p>)}
          </div>
          {SHARE_PREVIEW_CATALOG[activeProfileId].paths.some(path => path.includes(":")) && <p className="mt-2 text-[11px] text-gray-400">:token ou :slug representa o identificador do link real enviado ao cliente.</p>}
          {activeProfileId === "institutional" && <p className="mt-2 text-[11px] text-gray-400">Acompanhamento possui um perfil independente. A alteração Institucional não muda a imagem de acompanhamento.</p>}
        </div>
      </div>

      <div className="grid lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] gap-5">
        <div className="bg-[#111128] border border-purple-500/20 rounded-xl p-5">
          <h3 className="text-sm font-bold text-purple-300 mb-3 flex items-center gap-2"><Share2 className="w-4 h-4" /> Preview — {activeProfile?.label || "Compartilhamento"}</h3>
          <div className="bg-[#0a0a1a] border border-white/10 rounded-xl overflow-hidden max-w-sm">
            <div className="relative aspect-[1200/630] bg-black flex items-center justify-center overflow-hidden">
              {preview ? <img src={preview} alt="Miniatura do WhatsApp" className="w-full h-full object-contain" /> : <div className="text-center text-gray-500"><ImageIcon className="w-10 h-10 mx-auto mb-2" /><span className="text-xs">Sem miniatura</span></div>}
              {isSaving && <div className="absolute inset-0 bg-black/65 flex items-center justify-center"><div className="animate-spin w-7 h-7 border-4 border-white border-t-transparent rounded-full" /></div>}
            </div>
            <div className="p-3 border-t border-white/10">
              <p className="text-[11px] text-white/40 uppercase tracking-wider">h2colombiano.com</p>
              <p className="text-sm font-bold text-white line-clamp-2 mt-1">{title || "H2 COLOMBIANO"}</p>
              <p className="text-xs text-white/60 mt-1 line-clamp-2">{summary || "Descrição do link"}</p>
            </div>
          </div>
          {preview && <div className="mt-3 space-y-2">
            <p className="text-xs font-bold text-gray-300">Simulação da prévia compacta do WhatsApp</p>
            <div className="flex max-w-sm items-center gap-3 rounded-lg border border-white/10 bg-[#0a0a1a] p-2"><img src={preview} alt="Miniatura compacta do WhatsApp" className="h-20 w-20 shrink-0 object-cover object-center rounded-md bg-black"/><div className="min-w-0"><p className="truncate text-sm font-bold text-white">{title || "H2 COLOMBIANO"}</p><p className="line-clamp-2 text-xs text-gray-300">{summary}</p><p className="text-[11px] text-gray-400">h2colombiano.com</p></div></div>
            <p className="text-[11px] text-gray-400">Medida publicada: {activeProfile.imageWidth && activeProfile.imageHeight ? activeProfile.imageWidth+" × "+activeProfile.imageHeight+" px" : "Confira no teste da miniatura publicada."} A imagem antiga não é reconstruída automaticamente.</p>
          </div>}
          <p className="mt-3 text-[11px] text-gray-400">Prévia ilustrativa da edição local. Salve o texto para publicar. O WhatsApp decide o formato exibido.</p>
          <PublishedSharePreviewCheck key={JSON.stringify([activeProfileId,activeProfile.imageVersion,activeProfile.title,activeProfile.summary,activeProfile.imageUrl])} profile={activeProfile} disabled={profileLocked} />
          <div className="mt-4 rounded-lg border border-amber-500/25 bg-amber-500/5 p-3 text-xs text-amber-200">
            <p className="font-bold">Cache do WhatsApp</p>
            <p className="mt-1">Mesmo com a miniatura atualizada no servidor, o WhatsApp pode manter a anterior em cache. Teste enviando o link novamente em uma conversa de teste. A imagem recebe uma nova versão quando é trocada; mensagens anteriores não são atualizadas automaticamente.</p>
          </div>
          <div className="mt-4 text-xs text-blue-200/75 bg-blue-500/10 border border-blue-500/20 rounded-lg p-3 flex gap-2">
            <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
            <span>Links de documentos, comprovantes, autenticação e TOTP não recebem miniatura pública para proteger informações privadas.</span>
          </div>
        </div>

        <div className="space-y-5">
          <div className="bg-[#111128] border border-purple-500/20 rounded-xl p-5">
            <h3 className="text-sm font-bold text-purple-300 mb-2 flex items-center gap-2"><ImageIcon className="w-4 h-4" /> Imagem de {activeProfile?.label || "miniatura"}</h3>
            <p className="text-xs text-gray-400 mb-4">Envie JPG/PNG/WEBP de até 5 MB. O editor gera a medida final automaticamente, sem cortar o logo por padrão.</p>
            <div className="mb-4 space-y-2 rounded-lg border border-purple-500/20 bg-black/20 p-3 text-xs text-gray-300">
              <p><strong className="text-purple-200">Logo inteiro (recomendado):</strong> 1080 × 1080 pixels (1:1), ideal para prévia compacta.</p>
              <p><strong className="text-purple-200">Banner horizontal:</strong> 1200 × 630 pixels (1,91:1). O modo inteiro preserva o conteúdo na área quadrada central.</p>
              <p className="text-[11px] text-gray-400">Use preferencialmente imagem de origem quadrada de 512 × 512 px ou maior para logos. Imagens já cortadas precisam ser reenviadas a partir do original.</p>
            </div>
            <input ref={fileInputRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={handleImageSelect} />
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => shieldMut.mutate({ profileId: activeProfileId })} disabled={profileLocked} className="px-3 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-black text-xs font-bold transition-colors">Usar escudo H2</button>
              <button type="button" onClick={() => fileInputRef.current?.click()} disabled={profileLocked} className="px-3 py-2 rounded-lg bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 transition-colors"><Upload className="w-3.5 h-3.5" /> Enviar imagem</button>
              <button type="button" onClick={() => removeMut.mutate({ profileId: activeProfileId })} disabled={profileLocked || !preview} className="px-3 py-2 rounded-lg border border-red-500/40 text-red-300 hover:bg-red-500/10 disabled:opacity-50 text-xs font-bold flex items-center gap-1.5 transition-colors"><Trash2 className="w-3.5 h-3.5" /> Remover</button>
            </div>
            <div className="mt-4">
              <label className="text-xs text-gray-400 block mb-1.5">Ou cole a URL HTTPS da imagem (já preparada na medida correta)</label>
              <div className="flex gap-2">
                <input value={imageUrlInput} onChange={(event) => setImageUrlInput(event.target.value)} placeholder="https://exemplo.com/miniatura.jpg" className="min-w-0 flex-1 bg-[#0a0a1a] border border-purple-500/30 rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-purple-400" />
                <button type="button" onClick={() => updateMut.mutate({ profileId: activeProfileId, title, summary, imageUrl: imageUrlInput.trim() })} disabled={profileLocked || !imageUrlInput.trim()} className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold">Salvar URL</button>
              </div>
            </div>
          </div>

          <div className="bg-[#111128] border border-purple-500/20 rounded-xl p-5 space-y-4">
            <h3 className="text-sm font-bold text-purple-300 flex items-center gap-2"><Globe className="w-4 h-4" /> Texto do link</h3>
            <div>
              <label className="text-xs text-gray-400 block mb-1.5">Título</label>
              <input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={200} className="w-full bg-[#0a0a1a] border border-purple-500/30 rounded-lg px-3 py-2 text-sm text-white outline-none focus:border-purple-400" />
            </div>
            <div>
              <label className="text-xs text-gray-400 block mb-1.5">Descrição</label>
              <textarea value={summary} onChange={(event) => setSummary(event.target.value)} maxLength={500} rows={3} className="w-full bg-[#0a0a1a] border border-purple-500/30 rounded-lg px-3 py-2 text-sm text-white outline-none focus:border-purple-400 resize-y" />
            </div>
            <button type="button" onClick={() => updateMut.mutate({ profileId: activeProfileId, title, summary })} disabled={profileLocked || !title.trim()} className="w-full px-4 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-sm font-bold flex justify-center items-center gap-2"><Save className="w-4 h-4" /> Salvar {activeProfile?.label || "configuração"}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
