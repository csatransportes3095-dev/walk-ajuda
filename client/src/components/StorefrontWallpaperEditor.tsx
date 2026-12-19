import { useEffect, useId, useRef, useState } from "react";
import { ImagePlus, Loader2, RotateCcw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { getCatalogCategory } from "@/lib/storefrontCategories";
import { StorefrontProductCard, type StorefrontOption, type StorefrontPriceModel, type StorefrontProduct } from "./StorefrontProductCard";
import {
  DEFAULT_STOREFRONT_BACKGROUND_OPACITY,
  isAllowedStorefrontBackgroundImageUrl,
  resolveStorefrontCardBackground,
} from "@shared/storefrontCardBackground";

export type StorefrontWallpaperDraft = {
  cardBackgroundImageUrl: string | null;
  cardBackgroundOpacity: number | null;
};

type WallpaperProduct = StorefrontProduct & Partial<StorefrontWallpaperDraft>;
type WallpaperOption = StorefrontOption & Partial<StorefrontWallpaperDraft>;

type Props = {
  scope: "product" | "option";
  value: StorefrontWallpaperDraft;
  onChange: (value: StorefrontWallpaperDraft) => void;
  product: WallpaperProduct;
  option?: WallpaperOption;
  onUploadingChange?: (uploading: boolean) => void;
  disabled?: boolean;
};

// The existing ADM image uploader accepts 15 MB, with server-side transport margin.
const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const noop = () => {};

function opacityPercent(value: number | null | undefined, fallback = DEFAULT_STOREFRONT_BACKGROUND_OPACITY) {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 100 ? value : fallback;
}

export default function StorefrontWallpaperEditor({ scope, value, onChange, product, option, onUploadingChange, disabled = false }: Props) {
  const id = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const requestRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const [uploading, setUploading] = useState(false);
  const [imageInfo, setImageInfo] = useState<{ url: string; width: number; height: number; name?: string; originalWidth?: number; originalHeight?: number } | null>(null);
  const [error, setError] = useState("");
  const previewProduct = scope === "product" ? { ...product, ...value } : product;
  const previewOption: WallpaperOption = {
    ...(option || { id: 0, label: "Opção do produto", price: "", originalPrice: null, questions: [], documents: [] }),
    // A product preview demonstrates its default. An option's own wallpaper remains independent.
    ...(scope === "option" ? value : { cardBackgroundImageUrl: null, cardBackgroundOpacity: null }),
  };
  const background = resolveStorefrontCardBackground(previewProduct, previewOption);
  const inheritedOpacity = scope === "option" ? opacityPercent(product.cardBackgroundOpacity) : DEFAULT_STOREFRONT_BACKGROUND_OPACITY;
  const transparency = 100 - opacityPercent(value.cardBackgroundOpacity, inheritedOpacity);
  const models = trpc.optionPriceModels.list.useQuery({ optionId: option?.id || 0 }, { enabled: Boolean(option?.id && option.id > 0), staleTime: 30_000 });
  const promotion = trpc.globalPromotion.get.useQuery(undefined, { staleTime: 30_000 });
  const needsModels = Boolean(option?.id && option.id > 0);
  const previewModels = needsModels ? (models.data || []) as StorefrontPriceModel[] : (option?.priceModels || []);
  const previewItem = {
    product: { ...previewProduct, name: previewProduct.name.trim() || "Nome do produto" },
    option: {
      ...previewOption,
      label: previewOption.label.trim() || "Opção do produto",
      priceModels: previewModels.filter(model => model.isActive === 1),
      warrantyTiers: previewOption.warrantyTiers?.filter(tier => (tier as typeof tier & { isActive?: number }).isActive !== 0),
    },
    category: getCatalogCategory(previewProduct),
  };

  useEffect(() => () => {
    requestRef.current += 1;
    abortRef.current?.abort();
    onUploadingChange?.(false);
  }, [onUploadingChange]);

  useEffect(() => {
    if (!background.imageUrl) { setImageInfo(null); return; }
    let active = true;
    const url = background.imageUrl;
    const image = new Image();
    image.onload = () => {
      if (active && image.naturalWidth && image.naturalHeight) {
        setImageInfo(previous => ({ ...(previous?.url === url ? previous : {}), url, width: image.naturalWidth, height: image.naturalHeight }));
      }
    };
    image.onerror = () => { if (active) setImageInfo(null); };
    image.src = url;
    return () => { active = false; image.onload = null; image.onerror = null; };
  }, [background.imageUrl]);

  async function upload(file?: File) {
    if (!file || disabled || uploading) return;
    setError("");
    if (!IMAGE_TYPES.has(file.type) || file.size === 0 || file.size > MAX_IMAGE_BYTES) {
      setError("Escolha uma foto JPG, PNG ou WebP de até 15 MB.");
      return;
    }
    const request = ++requestRef.current;
    const controller = new AbortController();
    abortRef.current = controller;
    setUploading(true);
    onUploadingChange?.(true);
    const localUrl = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = localUrl;
      try { await image.decode(); }
      catch { throw new Error("Não foi possível abrir essa imagem. Escolha outro arquivo JPG, PNG ou WebP."); }
      if (!image.naturalWidth || !image.naturalHeight) throw new Error("A imagem não possui dimensões válidas.");
      if (controller.signal.aborted || requestRef.current !== request) return;
      let uploadFile = file;
      let width = image.naturalWidth;
      let height = image.naturalHeight;
      // Keep alpha and avoid sending a phone-sized photo to every storefront card.
      // If conversion is unsupported or would increase bytes, retain the original.
      const scale = Math.min(1, 1920 / Math.max(width, height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      const context = canvas.getContext("2d");
      if (context) {
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        const optimized = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/webp", 0.85));
        if (optimized?.type === "image/webp" && optimized.size > 0 && optimized.size < file.size) {
          uploadFile = new File([optimized], file.name.replace(/\.[^.]+$/, "") + ".webp", { type: "image/webp" });
          width = canvas.width;
          height = canvas.height;
        }
      }
      if (controller.signal.aborted || requestRef.current !== request) return;
      const body = new FormData();
      body.append("file", uploadFile);
      const response = await fetch("/api/upload/admin-image", { method: "POST", credentials: "include", body, signal: controller.signal });
      const data = await response.json().catch(() => ({}));
      if (controller.signal.aborted || requestRef.current !== request) return;
      if (!response.ok || data.success !== true || typeof data.url !== "string" || !data.url.trim() || !isAllowedStorefrontBackgroundImageUrl(data.url)) {
        throw new Error(typeof data.error === "string" ? data.error : "Não foi possível enviar a foto. A imagem anterior foi mantida.");
      }
      onChange({ ...value, cardBackgroundImageUrl: data.url });
      setImageInfo({ url: data.url, width, height, name: file.name, ...(uploadFile !== file ? { originalWidth: image.naturalWidth, originalHeight: image.naturalHeight } : {}) });
      toast.success("Foto enviada. Salve o card para aplicar o fundo.");
    } catch (cause) {
      if (!controller.signal.aborted && requestRef.current === request) {
        setError(cause instanceof Error ? cause.message : "Não foi possível enviar a foto. Tente novamente.");
      }
    } finally {
      URL.revokeObjectURL(localUrl);
      if (requestRef.current === request) {
        abortRef.current = null;
        setUploading(false);
        onUploadingChange?.(false);
      }
    }
  }

  const busy = disabled || uploading;
  const sourceLabel = scope === "option" && value.cardBackgroundImageUrl == null
    ? background.imageUrl ? "Usando a imagem do produto" : "Herdando o produto, que está sem imagem"
    : background.imageUrl ? "Imagem própria" : "Sem imagem de fundo";
  return <section data-testid="storefront-wallpaper-editor" data-scope={scope} className="space-y-3 rounded-xl border border-violet-400/30 bg-black/25 p-3 sm:p-4">
    <div>
      <h4 className="flex items-center gap-2 text-sm font-bold text-violet-200"><ImagePlus className="h-4 w-4" /> Foto de fundo do card</h4>
      <p className="mt-1 text-xs leading-relaxed text-slate-300">Use uma foto como papel de parede. A transparência altera só a foto, sem apagar textos, preços e botões. Comece em 80% e confira a prévia.</p>
    </div>
    <div className="grid min-w-0 grid-cols-1 gap-4 xl:grid-cols-2">
      <div className="min-w-0 space-y-3">
        <p className="text-xs leading-relaxed text-slate-300"><strong>Recomendado: 1080 × 1920 px, em pé (9:16).</strong> JPG, PNG ou WebP, até 15 MB. A foto preenche o fundo com corte central; a altura do card varia conforme as categorias. Mantenha o assunto no centro e evite textos na foto. O envio otimiza a imagem quando reduz o tamanho do arquivo.</p>
        <input ref={fileRef} id={`${id}-file`} type="file" accept="image/jpeg,image/png,image/webp" aria-label="Enviar foto de fundo do card" className="sr-only" disabled={busy}
          onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; void upload(file); }} />
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={() => fileRef.current?.click()} className="flex min-h-10 items-center gap-2 rounded-lg bg-violet-600 px-3 py-2 text-xs font-bold text-white disabled:cursor-wait disabled:opacity-50">
            {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImagePlus className="h-4 w-4" />}{uploading ? "Enviando foto..." : value.cardBackgroundImageUrl ? "Trocar foto" : "Enviar foto"}
          </button>
          <button type="button" disabled={busy || (scope === "product" && !value.cardBackgroundImageUrl)} onClick={() => { setError(""); onChange({ cardBackgroundImageUrl: scope === "option" ? "" : null, cardBackgroundOpacity: null }); }} className="flex min-h-10 items-center gap-2 rounded-lg border border-slate-500 px-3 py-2 text-xs text-slate-200 disabled:opacity-50">
            <Trash2 className="h-4 w-4" />{scope === "option" ? "Sem imagem nesta opção" : "Remover foto"}
          </button>
          {scope === "option" && <button type="button" disabled={busy || (value.cardBackgroundImageUrl == null && value.cardBackgroundOpacity == null)} onClick={() => { setError(""); onChange({ cardBackgroundImageUrl: null, cardBackgroundOpacity: null }); }} className="flex min-h-10 items-center gap-2 rounded-lg border border-violet-400/50 px-3 py-2 text-xs text-violet-200 disabled:opacity-50"><RotateCcw className="h-4 w-4" />Restaurar herança do produto</button>}
        </div>
        <p className="text-xs text-slate-300" data-testid="storefront-wallpaper-source">{sourceLabel}</p>
        {imageInfo && imageInfo.url === background.imageUrl && <p className="break-words text-xs text-slate-400" data-testid="storefront-wallpaper-dimensions">{imageInfo.name ? `${imageInfo.name} · ` : "Imagem atual: "}{imageInfo.originalWidth ? `Original: ${imageInfo.originalWidth} × ${imageInfo.originalHeight} px · Enviada: ` : ""}{imageInfo.width} × {imageInfo.height} px{imageInfo.originalWidth ? " · Otimizada para carregar mais rápido" : ""}</p>}
        <div className="rounded-lg border border-white/10 bg-white/5 p-3">
          <label htmlFor={`${id}-transparency`} className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-white">Transparência da foto <span className="text-violet-200">{transparency}%</span></label>
          <input id={`${id}-transparency`} data-testid="storefront-wallpaper-transparency" aria-label="Transparência da foto" aria-valuetext={`${transparency}% de transparência`} type="range" min="0" max="100" step="1" value={transparency} disabled={busy || !background.imageUrl}
            onChange={event => onChange({ ...value, cardBackgroundOpacity: 100 - Number(event.target.value) })} className="mt-3 w-full accent-violet-400 disabled:opacity-50" />
          <div className="mt-1 flex justify-between gap-3 text-[11px] text-slate-300"><span>0%: foto totalmente visível</span><span className="text-right">100%: foto invisível</span></div>
          {scope === "option" && value.cardBackgroundOpacity == null && <p className="mt-2 text-[11px] text-slate-400">Transparência herdada do produto.</p>}
        </div>
        {error && <p role="alert" className="text-xs text-red-300">{error}</p>}
        <p className="text-[11px] text-slate-400">{uploading ? "Aguarde o envio antes de salvar." : "A foto e a transparência serão aplicadas ao clicar em Criar ou Salvar."}</p>
      </div>
      <div className="min-w-0">
        <p className="mb-2 text-xs font-semibold text-violet-200">{scope === "product" ? "Prévia do padrão do produto" : "Prévia desta opção na vitrine"}</p>
        {scope === "product" && <p className="mb-2 text-[11px] text-slate-400">Opções com foto própria mantêm sua escolha.</p>}
        <div className="max-h-[560px] overflow-y-auto rounded-xl border border-white/10 bg-[#080d1b] p-2" aria-label="Prévia do card na vitrine">
          {needsModels && models.isLoading ? <p className="flex items-center gap-2 p-4 text-xs text-slate-300"><Loader2 className="h-4 w-4 animate-spin" />Carregando categorias do produto...</p>
            : needsModels && models.isError ? <p className="p-4 text-xs text-amber-200">Não foi possível carregar as categorias para a prévia. Reabra o formulário para tentar novamente.</p>
            : <div inert className="mx-auto w-full max-w-[390px]"><StorefrontProductCard item={previewItem} globalPromotion={promotion.data} onBuy={noop} onAddToCart={noop} /></div>}
        </div>
        <p className="mt-2 text-[11px] text-slate-400">Prévia sem compras. Mostra os valores cadastrados e a primeira categoria disponível.</p>
      </div>
    </div>
  </section>;
}
