import { CalendarDays, CarFront, Check, ChevronDown, ChevronUp, CircleAlert, Crown, Flame, Info, Lock, ShieldCheck, ShoppingCart, Tag, Timer, Zap } from "lucide-react";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import "./StorefrontTextFit.css";
import { resolveStorefrontWarrantyLabel, splitStorefrontWarrantyLabel, storefrontWarrantyAcceptanceKey } from "@shared/storefrontWarrantyLabel";
import { resolveStorefrontCardBackground, type StorefrontCardBackground } from "@shared/storefrontCardBackground";
import { resolveProductBadgeAppearance } from "@/lib/productBadgeAppearance";
import { requestProductManifest } from "@/lib/productManifest";
import { useVipMembership } from "@/hooks/useVipMembership";
import { type GlobalPromotionConfig, globalPromotionIsActive, globalPromotionOverridesIndividual, globalPromotionWindow, globalPromotionPrice, calculateGlobalPromotionPrice } from "@shared/globalPromotion";
import { applyVipBenefitToPrice, formatBrazilMoney, hasVipBenefit, isVipHighlighted, isVipOnlyLocked, normalizeVipAccessMode, parseBrazilMoney } from "@shared/vipPricing";

export type StorefrontQuestion = {
  id: number;
  question: string;
  fieldType: string;
  isRequired: number;
};

export type StorefrontDocument = {
  id: number;
  label: string;
};

export type StorefrontWarrantyTier = {
  id: number;
  warrantyLabel: string | null;
  warrantyType: string;
  warrantyValue: number;
  price: string;
  originalPrice: string | null;
};

export type StorefrontPriceModel = {
  id: number;
  optionId: number;
  label: string;
  price: string;
  originalPrice: string | null;
  promoStartsAt?: number | null;
  promoEndsAt?: number | null;
  sortOrder: number;
  isActive: number;
  vipAccessMode?: 'all' | 'benefit' | 'vip_only';
  vipDiscountType?: 'percentage' | 'fixed';
  vipDiscountValue?: number;
  vipHighlight?: number;
  vipHighlightText?: string | null;
  selectorLabel?: string | null;
};

export type StorefrontOption = {
  id: number;
  label: string;
  price: string;
  originalPrice: string | null;
  description?: string | null;
  warranty?: string | null;
  promoEndsAt?: number | null;
  priceModels?: StorefrontPriceModel[];
  questions: StorefrontQuestion[];
  documents: StorefrontDocument[];
  warrantyTiers?: StorefrontWarrantyTier[];
  cardBorderColor?: string | null;
  cardBgColor?: string | null;
  cardTextColor?: string | null;
  cardButtonColor?: string | null;
  cardAccentColor?: string | null;
  cardBackgroundImageUrl?: string | null;
  cardBackgroundOpacity?: number | null;
};

export type StorefrontProduct = {
  id: number;
  name: string;
  description: string | null;
  iconUrl: string | null;
  cardColor: string | null;
  cardBgColor: string | null;
  cardTextColor: string | null;
  cardBtnColor: string | null;
  badgeBgColor?: string | null; badgeTextColor?: string | null; badgeBorderColor?: string | null;
  badgeSize?: string | null; badgeAlign?: string | null;
  deliveryDays?: string | null;
  cardBackgroundImageUrl?: string | null;
  cardBackgroundOpacity?: number | null;
};

export type StorefrontCatalogItem = {
  product: StorefrontProduct;
  option: StorefrontOption;
  category: string;
};

function StorefrontCardWallpaper({ background }: { background: StorefrontCardBackground }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  if (!background.imageUrl || failedUrl === background.imageUrl) return null;
  return <img src={background.imageUrl} alt="" aria-hidden="true"
    data-testid="storefront-card-wallpaper" data-wallpaper-source={background.source}
    loading="lazy" decoding="async" draggable={false}
    onError={() => setFailedUrl(background.imageUrl)}
    className="pointer-events-none absolute inset-0 -z-10 h-full w-full select-none rounded-[inherit] object-cover object-center"
    style={{ opacity: background.opacity }} />;
}

function asMoney(value: string | null | undefined) {
  const normalized = String(value || "").trim();
  if (!normalized) return "";
  return normalized.toLowerCase().startsWith("r$") ? normalized : `R$ ${normalized}`;
}

function asNumber(value: string | null | undefined) {
  return Number(String(value || "0").replace(/[^0-9,.-]/g, "").replace(/\./g, "").replace(",", ".")) || 0;
}

function normalizeEpochMs(value: number | null | undefined) {
  const numeric = Number(value || 0);
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  return numeric < 10_000_000_000 ? numeric * 1000 : numeric;
}

function discountPercent(price: string | null | undefined, originalPrice: string | null | undefined) {
  const original = asNumber(originalPrice);
  const current = asNumber(price);
  return original > current && current > 0 ? Math.round(((original - current) / original) * 100) : 0;
}

function formatCountdown(endAt: number | null, nowMs: number) {
  if (!endAt) return null;
  const remaining = Math.max(0, endAt - nowMs);
  const totalSeconds = Math.floor(remaining / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const hh = String(hours).padStart(2, "0");
  const mm = String(minutes).padStart(2, "0");
  const ss = String(seconds).padStart(2, "0");
  return days > 0 ? `${days}d ${hh}:${mm}:${ss}` : `${hh}:${mm}:${ss}`;
}

function shortText(value: string | null | undefined, limit = 260) {
  const text = String(value || "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/[\t ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .trim();
  if (!text) return "Informações do produto disponíveis durante a compra.";
  return text.length > limit ? `${text.slice(0, limit).trimEnd()}…` : text;
}

function GlobalPromotionTimer({ endsAt }: { endsAt: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const countdown = formatCountdown(endsAt, now);
  if (!countdown || now >= endsAt) return null;
  return <div role="timer" aria-label="Tempo restante da promoção geral" className="mx-3 mt-3 rounded-xl border border-amber-400/70 bg-amber-500/10 px-3 py-2 text-center text-xs font-black tracking-wide text-amber-200 sm:text-sm"><Timer className="mr-1 inline h-4 w-4 align-[-3px]" /> OFERTA TERMINA EM <span className="ml-1 text-amber-300 tabular-nums">{countdown}</span></div>;
}

import type {AutomaticCoupon} from "@shared/automaticCouponPolicy";
import {giftDiscount} from "./AssignedCouponsPanel";

function HorizontalPriceChoice({ label, price, originalPrice, selected, locked = false, vipLabel, normalPrice = false, onSelect }: {
  label: string; price: string; originalPrice?: string | null; selected: boolean; locked?: boolean; vipLabel?: string; normalPrice?: boolean; onSelect: () => void;
}) {
  const parts = splitStorefrontWarrantyLabel(label);
  const savings = Math.max(0, parseBrazilMoney(originalPrice) - parseBrazilMoney(price));
  const hasDiscount = discountPercent(price, originalPrice) > 0;
  return (
    <button type="button" aria-pressed={selected} disabled={locked} onClick={onSelect} data-testid="storefront-horizontal-option"
      className={`w-full min-w-0 rounded-xl border p-3 text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-300 ${selected ? "border-violet-400 bg-[#2c2050] ring-1 ring-violet-400" : "border-[#344057] bg-[#121b2d] hover:border-violet-400/70"} ${locked ? "cursor-not-allowed opacity-75" : ""}`}>
      {(selected || vipLabel) && <div className="mb-2 flex flex-wrap items-center justify-between gap-1">
        {selected && <span className="flex items-center gap-1 text-xs font-bold text-violet-200">SUA ESCOLHA <Check className="h-4 w-4" /></span>}
        {vipLabel && <span className="ml-auto flex min-w-0 items-center gap-1 break-words text-xs font-bold text-amber-200">{locked ? <Lock className="h-3.5 w-3.5 shrink-0" /> : <Crown className="h-3.5 w-3.5 shrink-0" />}{vipLabel}</span>}
      </div>}
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)] items-center gap-2">
        <div className="min-w-0">
          <span className="flex min-w-0 items-center gap-1.5 break-words text-base font-bold leading-tight text-white">
            {parts.dual ? <CarFront aria-hidden="true" className="h-4 w-4 shrink-0 text-cyan-300" /> : <ShieldCheck aria-hidden="true" className="h-4 w-4 shrink-0 text-violet-300" />}
            <span className="min-w-0 break-words">{parts.title}</span>
          </span>
          {parts.dual && <span className="mt-1 flex min-w-0 items-center gap-1.5 text-sm font-medium text-violet-200"><CalendarDays aria-hidden="true" className="h-4 w-4 shrink-0" /><span className="min-w-0 break-words">ou {parts.subtitle}</span></span>}
        </div>
        <div className="min-w-0 text-right">
          {hasDiscount && originalPrice && <span data-testid="storefront-original-price" className="block break-words text-xs text-slate-300">De {asMoney(originalPrice)}</span>}
          {normalPrice && <span className="block text-xs text-slate-300">Valor normal</span>}
          <strong data-testid="storefront-current-price" className="block break-words text-lg font-black leading-tight text-emerald-300 tabular-nums">{hasDiscount ? "Por " : ""}{asMoney(price)}</strong>
          {selected && hasDiscount && savings > 0 && <span className="mt-1 block break-words text-xs font-medium text-emerald-200">Economize {formatBrazilMoney(savings)}</span>}
        </div>
      </div>
    </button>
  );
}

function StorefrontProductCardComponent({
  item,
  onBuy,
  onAddToCart,
  globalPromotion,
  automaticGift,
  vipProtectionOffer,
}: {
  item: StorefrontCatalogItem;
  vipProtectionOffer?: import("react").ReactNode;
  automaticGift?:AutomaticCoupon;
  onBuy: (tier: StorefrontWarrantyTier | null, priceModel: StorefrontPriceModel | null) => void;
  onAddToCart: (tier: StorefrontWarrantyTier | null, priceModel: StorefrontPriceModel | null) => void;
  globalPromotion?: GlobalPromotionConfig;
}) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const sitePromoActive = globalPromotionIsActive(globalPromotion, nowMs);
  const promoOverrides = globalPromotionOverridesIndividual(globalPromotion, nowMs);
  const scheduleWindow = globalPromotionWindow(globalPromotion, nowMs);
  const scheduleCountdownEnd = sitePromoActive && globalPromotion?.schedule ? scheduleWindow.endsAt : null;
  const [detailsOpen, setDetailsOpen] = useState(false);
  const tiers = item.option.warrantyTiers || [];
  const [tierId, setTierId] = useState<number | null>(tiers[0]?.id ?? null);
  const selectedTier = tiers.find((tier) => tier.id === tierId) || null;
  const priceModels = item.option.priceModels || [];
  const hasWarrantyNotice = tiers.length > 0
    || Boolean(item.option.warranty?.trim() && !/^\s*sem garantia\b/i.test(item.option.warranty))
    || priceModels.some(model => !/\bsem garantia\b/i.test(model.label)
      && (/\bgarantia\b/i.test(model.label) || (/\bcorridas?\b/i.test(model.label) && /\bdias?\b/i.test(model.label))));
  const { isVipCustomer } = useVipMembership();
  const selectablePriceModels = priceModels.filter(model => !isVipOnlyLocked(model, isVipCustomer));
  // A seleção automática sempre começa pela opção de menor valor, exibida no início da lista.
  // Se ela for exclusiva VIP para o cliente atual, usa a primeira opção liberada.
  const preferredModel = selectablePriceModels[0] || null;
  const [priceModelId, setPriceModelId] = useState<number | null>(preferredModel?.id ?? null);
  const [manifestAcceptedKey, setManifestAcceptedKey] = useState<string | null>(null);
  const [warrantyAcceptedKey, setWarrantyAcceptedKey] = useState<string | null>(null);

  const hasTimedPromotion = Boolean(globalPromotion?.active && globalPromotion?.schedule) || priceModels.some((model) => normalizeEpochMs(model.promoStartsAt) || normalizeEpochMs(model.promoEndsAt)) || Boolean(normalizeEpochMs(item.option.promoEndsAt));

  useEffect(() => {
    if (!hasTimedPromotion) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, [hasTimedPromotion]);

  useEffect(() => {
    if (priceModels.length === 0) {
      if (priceModelId !== null) setPriceModelId(null);
      return;
    }
    if (!selectablePriceModels.some((model) => model.id === priceModelId)) {
      const nextDefault = selectablePriceModels[0] || null;
      setPriceModelId(nextDefault?.id ?? null);
    }
  }, [priceModels, priceModelId, isVipCustomer]);

  const selectedPriceModel = priceModels.find((model) => model.id === priceModelId) || null;
  const requiresPriceModelSelection = priceModels.length > 0;
  const vipAdjustedModelPrice = selectedPriceModel ? applyVipBenefitToPrice(selectedPriceModel.price, selectedPriceModel, isVipCustomer) : null;
  const modelHasVipPrice = !promoOverrides && Boolean(selectedPriceModel && vipAdjustedModelPrice && vipAdjustedModelPrice !== selectedPriceModel.price);
  // Regra visual: o seletor e o valor principal de "Sua escolha" sempre exibem o valor normal.
  // O benefício VIP aparece separado, sem substituir a referência de preço do produto.
  const standardSelection = requiresPriceModelSelection ? selectedPriceModel : (selectedTier || item.option);
  const effectivePrice = promoOverrides && standardSelection ? globalPromotionPrice(standardSelection, globalPromotion, nowMs) : requiresPriceModelSelection ? selectedPriceModel?.price : (selectedTier?.price || item.option.price);
  const effectiveOriginalPrice = promoOverrides && standardSelection ? calculateGlobalPromotionPrice(standardSelection, globalPromotion, nowMs).base : requiresPriceModelSelection ? selectedPriceModel?.originalPrice : (selectedTier?.originalPrice || item.option.originalPrice);
  const discount = useMemo(() => discountPercent(effectivePrice, effectiveOriginalPrice), [effectiveOriginalPrice, effectivePrice]);

  const promotionByModel = new Map(
    priceModels.map((model) => {
      const startsAt = normalizeEpochMs(model.promoStartsAt);
      const endsAt = normalizeEpochMs(model.promoEndsAt);
      const modelDiscount = discountPercent(model.price, model.originalPrice);
      const active = modelDiscount > 0 && (!startsAt || nowMs >= startsAt) && (!endsAt || nowMs < endsAt);
      return [model.id, { active, discount: modelDiscount, endsAt }] as const;
    }),
  );
  const activeModelPromotions = Array.from(promotionByModel.values()).filter((promo) => promo.active);
  const activeTierDiscounts = priceModels.length === 0
    ? tiers.map((tier) => discountPercent(tier.price, tier.originalPrice)).filter((value) => value > 0)
    : [];
  const optionPromoEnd = normalizeEpochMs(item.option.promoEndsAt);
  const optionDiscount = priceModels.length === 0 && tiers.length === 0 ? discountPercent(item.option.price, item.option.originalPrice) : 0;
  const optionPromotionActive = optionDiscount > 0 && (!optionPromoEnd || nowMs < optionPromoEnd);
  const hasActivePromotion = !promoOverrides && (activeModelPromotions.length > 0 || activeTierDiscounts.length > 0 || optionPromotionActive);
  const maxPromotionDiscount = Math.max(0, ...activeModelPromotions.map((promo) => promo.discount), ...activeTierDiscounts, optionPromotionActive ? optionDiscount : 0);
  const promotionEndCandidates = activeModelPromotions.map((promo) => promo.endsAt).filter((value): value is number => Boolean(value));
  if (optionPromotionActive && optionPromoEnd) promotionEndCandidates.push(optionPromoEnd);
  const activePromotionEndsAt = promotionEndCandidates.length > 0 ? Math.min(...promotionEndCandidates) : null;
  const promotionCountdown = formatCountdown(activePromotionEndsAt, nowMs);

  const warrantyLabel = selectedTier?.warrantyLabel || (selectedTier ? `${selectedTier.warrantyValue} ${selectedTier.warrantyType}` : item.option.warranty);
  const selectedWarrantyLabel = requiresPriceModelSelection
    ? resolveStorefrontWarrantyLabel(selectedPriceModel?.label, item.option.warranty)
    : warrantyLabel;
  const warrantyParts = splitStorefrontWarrantyLabel(selectedWarrantyLabel);
  const warrantyAcceptanceKey = storefrontWarrantyAcceptanceKey(item.option.id, selectedPriceModel?.id ?? null, selectedTier?.id ?? null, selectedWarrantyLabel);
  const warrantyAccepted = warrantyAcceptanceKey === null || warrantyAcceptedKey === warrantyAcceptanceKey;
  const actionDisabled = !warrantyAccepted || (requiresPriceModelSelection && !selectedPriceModel) || Boolean(selectedPriceModel && isVipOnlyLocked(selectedPriceModel, isVipCustomer));
  useEffect(() => { setWarrantyAcceptedKey(null); setManifestAcceptedKey(null); }, [warrantyAcceptanceKey]);
  const actionContext = JSON.stringify([item.option.id, selectedTier?.id, selectedPriceModel?.id, selectedWarrantyLabel, effectivePrice, effectiveOriginalPrice, vipAdjustedModelPrice, isVipCustomer]);
  const currentAction = useRef({ revision: 0, disabled: actionDisabled });
  const pendingAction = useRef(false);
  useLayoutEffect(() => {
    currentAction.current = { revision: currentAction.current.revision + 1, disabled: actionDisabled };
    return () => {
      currentAction.current = { revision: currentAction.current.revision + 1, disabled: true };
    };
  }, [actionContext, actionDisabled]);
  const selectedPromotionActive = selectedPriceModel
    ? Boolean(promotionByModel.get(selectedPriceModel.id)?.active)
    : selectedTier ? discount > 0 : optionPromotionActive;
  const bannerDiscount = sitePromoActive || selectedPromotionActive ? discount : 0;
  const detailsId = `product-details-${item.product.id}-${item.option.id}`;
  const productPill = item.product.name.toUpperCase();
  const badge = resolveProductBadgeAppearance(item.product);
  const background = resolveStorefrontCardBackground(item.product, item.option);
  // Primeiro mostra a página VIP; quando o plano estiver indisponível, o contato com o ADM aparece lá.
  const vipHref = typeof window !== "undefined"
    ? `/vip?${new URLSearchParams({
        returnTo: window.location.pathname + window.location.search,
        product: item.product.name,
        option: selectedPriceModel?.label || item.option.label,
      }).toString()}`
    : "/vip";

  const handlePriceModelSelect = (nextId: number) => {
    if (nextId === priceModelId) return;
    setPriceModelId(nextId);
    setManifestAcceptedKey(null);
    setWarrantyAcceptedKey(null);
  };

  const runProtectedAction = async (action: "buy" | "cart") => {
    if (actionDisabled) return;
    if (pendingAction.current) return;
    if (selectedPriceModel && isVipOnlyLocked(selectedPriceModel, isVipCustomer)) return;
    const revision = currentAction.current.revision;
    pendingAction.current = true;
    try {
      const key = selectedPriceModel ? `price:${selectedPriceModel.id}` : `base:${item.option.id}:${selectedTier?.id ?? ""}`;
      if (manifestAcceptedKey !== key) {
        const manifestKeys = selectedPriceModel
          ? [`price_model_manifest_${selectedPriceModel.id}`, `option_manifest_${item.option.id}`]
          : [`option_manifest_${item.option.id}`];
        const accepted = await requestProductManifest(manifestKeys, key, selectedPriceModel?.label || item.option.label);
        if (!accepted || currentAction.current.disabled || currentAction.current.revision !== revision) return;
        setManifestAcceptedKey(key);
      }
      if (action === "buy") onBuy(selectedTier, selectedPriceModel);
      else onAddToCart(selectedTier, selectedPriceModel);
    } finally {
      pendingAction.current = false;
    }
  };

  return (
    <article data-testid="storefront-horizontal-card" data-storefront-layout="horizontal" data-promo-active={hasActivePromotion || sitePromoActive ? "true" : "false"}
      className="h2-text-fit storefront-mobile-performance relative isolate min-w-0 flex flex-col rounded-2xl border border-[#7855bb] bg-[#080d1b] text-white">
      <StorefrontCardWallpaper key={background.imageUrl || "none"} background={background} />
      {(hasActivePromotion || sitePromoActive) && <div className="flex flex-wrap items-center justify-center gap-2 rounded-t-[15px] bg-[#f4bd46] px-3 py-2 text-center text-sm font-bold text-[#392000]">
        <Flame aria-hidden="true" className="h-4 w-4 shrink-0" />
        <span>OFERTA ESPECIAL{bannerDiscount > 0 ? ` · ${bannerDiscount}% OFF` : maxPromotionDiscount > 0 ? ` · ATÉ ${maxPromotionDiscount}% OFF` : ""}</span>
        {promotionCountdown && <span className="inline-flex items-center gap-1 text-xs"><Timer className="h-3.5 w-3.5" />{promotionCountdown}</span>}
      </div>}
      {scheduleCountdownEnd && <GlobalPromotionTimer endsAt={scheduleCountdownEnd} />}
      {automaticGift && !promoOverrides && <div className="bg-emerald-950 border-b border-emerald-400/60 p-2 text-center text-xs font-bold text-emerald-200" data-testid="private-gift-badge">🎁 SEU PRESENTE · {giftDiscount(automaticGift)} no Pix automático</div>}
      <div className="storefront-horizontal-body flex flex-1 flex-col gap-3 p-3 sm:p-4">
        <header className="flex min-w-0 items-center gap-3 border-b border-[#30384f] pb-3">
          <div className="grid h-[72px] w-[72px] shrink-0 place-items-center overflow-hidden rounded-xl border border-[#62508a] bg-black">
            {item.product.iconUrl ? <img src={item.product.iconUrl} alt="" loading="lazy" className="h-full w-full object-contain p-1" /> : <Tag className="h-8 w-8 text-violet-300" />}
          </div>
          <div className="min-w-0 flex-1">
            <div className={`flex min-w-0 ${badge.alignClass}`}>
              <span className={badge.highlighted ? `inline-flex max-w-full break-words rounded-lg border-2 font-bold uppercase ${badge.sizeClass}` : "block break-words text-xs font-semibold text-violet-300"} style={badge.highlighted ? { backgroundColor: badge.background, color: badge.text, borderColor: badge.border } : undefined}>{productPill}</span>
            </div>
            <h3 className="mt-1 break-words text-xl font-black leading-tight text-white sm:text-2xl">{item.option.label.trim()}</h3>
            {hasWarrantyNotice && !/\bsem garantia\b/i.test(selectedWarrantyLabel || "") && <p className="mt-1 flex items-center gap-1.5 text-sm text-emerald-300"><ShieldCheck className="h-4 w-4 shrink-0" />Produto com garantia</p>}
          </div>
        </header>

        {priceModels.length > 0 && <section aria-label="Categorias de preço" className="space-y-2">
          <h4 className="text-center text-base font-bold uppercase">{hasWarrantyNotice ? "Escolha sua garantia" : (selectedPriceModel?.selectorLabel || priceModels[0]?.selectorLabel || "Escolha sua categoria")}</h4>
          <div data-testid="storefront-horizontal-options" className="h2-text-fit__options grid min-w-0 grid-cols-1 gap-2">
            {priceModels.map((model) => {
              const isSelected = model.id === priceModelId;
              const modelLocked = isVipOnlyLocked(model, isVipCustomer);
              const modelVipMode = normalizeVipAccessMode(model.vipAccessMode);
              const shownPrice = promoOverrides ? globalPromotionPrice(model, globalPromotion, nowMs) : model.price;
              const shownOriginal = promoOverrides ? (sitePromoActive ? calculateGlobalPromotionPrice(model, globalPromotion, nowMs).base : null) : (modelVipMode === 'all' ? model.originalPrice : null);
              return <HorizontalPriceChoice key={model.id} label={model.label} price={shownPrice} originalPrice={shownOriginal}
                selected={isSelected} locked={modelLocked} vipLabel={modelLocked ? "SOMENTE VIP" : !promoOverrides && (modelVipMode !== 'all' || isVipHighlighted(model)) ? model.vipHighlightText || "VIP" : undefined}
                normalPrice={!promoOverrides && modelVipMode !== 'all'} onSelect={() => handlePriceModelSelect(model.id)} />;
            })}
          </div>
        </section>}

        {tiers.length > 0 && priceModels.length === 0 && <section aria-label="Categorias de garantia" className="space-y-2">
          <h4 className="text-center text-base font-bold uppercase">Escolha sua garantia</h4>
          <div data-testid="storefront-horizontal-options" className="h2-text-fit__options grid min-w-0 grid-cols-1 gap-2">
            {tiers.map((tier) => <HorizontalPriceChoice key={tier.id} label={tier.warrantyLabel || `${tier.warrantyValue} ${tier.warrantyType}`}
              price={promoOverrides ? globalPromotionPrice(tier, globalPromotion, nowMs) : tier.price}
              originalPrice={promoOverrides ? (sitePromoActive ? calculateGlobalPromotionPrice(tier, globalPromotion, nowMs).base : null) : tier.originalPrice}
              selected={tier.id === tierId} onSelect={() => { if (tier.id !== tierId) { setTierId(tier.id); setWarrantyAcceptedKey(null); setManifestAcceptedKey(null); } }} />)}
          </div>
        </section>}

        {warrantyAcceptanceKey !== null && <div data-testid="storefront-warranty-acceptance" className="rounded-lg border border-[#9d7732] bg-[#302515] p-3">
          <p className="mb-2 flex items-center gap-2 text-sm font-bold text-amber-300"><CircleAlert className="h-4 w-4 shrink-0" />O QUE VENCER PRIMEIRO</p>
          <label className="flex cursor-pointer items-start gap-2 text-sm leading-snug text-amber-100">
            <input type="checkbox" checked={warrantyAccepted} onChange={(event) => setWarrantyAcceptedKey(event.target.checked ? warrantyAcceptanceKey : null)} className="mt-0.5 h-5 w-5 shrink-0 accent-violet-500" />
            <span>Estou ciente de que a garantia termina em <strong>{warrantyParts.title} ou {warrantyParts.subtitle}</strong>, assim que um desses limites for atingido.</span>
          </label>
        </div>}

        <div data-testid="storefront-final-price" className="h2-text-fit__prices flex min-w-0 flex-wrap items-center justify-between gap-2 px-1 py-2">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-300">{modelHasVipPrice ? "Valor normal" : "Valor final"}</p>
            {effectiveOriginalPrice && discount > 0 && <p data-testid="storefront-original-price" className="mt-1 break-words text-xs text-slate-400">De {asMoney(effectiveOriginalPrice)}</p>}
            <p data-testid="storefront-current-price" className="h2-text-fit__main-price mt-1 break-words text-[clamp(24px,6vw,32px)] font-black leading-tight text-emerald-300 tabular-nums">{effectivePrice ? `${effectiveOriginalPrice && discount > 0 ? "Por " : ""}${asMoney(effectivePrice)}` : "Valor após a escolha"}</p>
          </div>
          {discount > 0 && !(selectedPriceModel && modelHasVipPrice) && <span className="text-sm font-bold text-emerald-300">{discount}% OFF</span>}
        </div>

        {!promoOverrides && selectedPriceModel && hasVipBenefit(selectedPriceModel) && (() => {
          const normalPrice = selectedPriceModel.price;
          const vipPrice = applyVipBenefitToPrice(normalPrice, selectedPriceModel, true);
          const saving = Math.max(0, parseBrazilMoney(normalPrice) - parseBrazilMoney(vipPrice));
          return <section data-testid="storefront-vip-benefit" className="rounded-xl border border-[#a1833f] bg-[#292117] p-3">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Crown className="h-7 w-7 shrink-0 text-yellow-300" />
              <div className="min-w-0 flex-1"><p className="font-bold text-yellow-300">H2 VIP</p><p className="text-xs text-slate-200">{isVipCustomer ? "Seu preço exclusivo" : "Preço exclusivo para membros"}</p></div>
              <strong className="h2-text-fit__vip-price min-w-0 break-words text-xl font-black text-yellow-300 tabular-nums">{asMoney(vipPrice)}</strong>
            </div>
            {saving > 0 && <p className="mt-2 text-xs font-bold text-emerald-300">{isVipCustomer ? "Você economizou" : "Você economiza"} {formatBrazilMoney(saving)}</p>}
            {!isVipCustomer && <a href={vipHref} aria-label="Quero ser VIP" className="mt-3 flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-yellow-400 px-3 py-2 text-center text-sm font-bold text-[#342000] hover:bg-yellow-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-yellow-300">QUERO SER VIP <span aria-hidden="true">→</span></a>}
          </section>;
        })()}

        {vipProtectionOffer}
        <div className="mt-auto">
          <div className="h2-text-fit__actions grid grid-cols-[minmax(0,3fr)_minmax(0,1fr)] gap-2">
            <button type="button" disabled={actionDisabled} onClick={() => void runProtectedAction("buy")} className="h2-text-fit__action flex min-h-[52px] min-w-0 items-center justify-center gap-2 rounded-lg bg-white px-2 py-3 text-center text-sm font-black text-[#171127] hover:bg-slate-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-300 disabled:cursor-not-allowed disabled:bg-[#333c50] disabled:text-slate-300">{actionDisabled ? <Lock className="h-5 w-5 shrink-0" /> : <Zap className="h-5 w-5 shrink-0" />}<span>COMPRAR AGORA</span></button>
            <button type="button" aria-label="Adicionar ao carrinho" disabled={actionDisabled} onClick={() => void runProtectedAction("cart")} className="h2-text-fit__action flex min-h-[52px] min-w-0 items-center justify-center rounded-lg border border-[#7652bf] bg-[#251b45] px-2 text-violet-200 hover:bg-violet-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-300 disabled:cursor-not-allowed disabled:opacity-50"><ShoppingCart className="h-6 w-6" /></button>
          </div>
          {hasWarrantyNotice && !/\bsem garantia\b/i.test(selectedWarrantyLabel || "") && <div data-testid="storefront-warranty-clarification" className="mt-3 flex items-start gap-2 text-xs leading-relaxed text-slate-200">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
            <p>O fim da garantia não significa o fim da conta. Você poderá continuar utilizando-a enquanto estiver funcionando.</p>
          </div>}
          <button type="button" aria-expanded={detailsOpen} aria-controls={detailsId} aria-label={detailsOpen ? "Ocultar detalhes do produto" : "Ver detalhes do produto"} onClick={() => setDetailsOpen((open) => !open)} className="mt-3 flex min-h-[44px] w-full items-center justify-between gap-2 border-t border-[#30384f] pt-2 text-left text-sm font-semibold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-300">
            <span className="flex min-w-0 items-center gap-2"><Info className="h-5 w-5 shrink-0 text-violet-300" />{detailsOpen ? "Ocultar detalhes do produto" : "Ver detalhes do produto"}</span>
            {detailsOpen ? <ChevronUp className="h-5 w-5 shrink-0 text-violet-300" /> : <ChevronDown className="h-5 w-5 shrink-0 text-violet-300" />}
          </button>
          {detailsOpen && <div id={detailsId} className="mt-2 space-y-2 rounded-lg border border-white/10 bg-white/5 p-3 text-sm leading-relaxed text-slate-200">
            <p><strong>Produto:</strong> {item.product.name}</p><p><strong>Opção:</strong> {item.option.label}</p><p><strong>Categoria:</strong> {item.category}</p>
            {item.product.deliveryDays && <p><strong>Prazo:</strong> {item.product.deliveryDays}</p>}
            {selectedPriceModel && <p><strong>Categoria selecionada:</strong> {selectedPriceModel.label}</p>}
            {selectedWarrantyLabel && <p><strong>Garantia:</strong> {selectedWarrantyLabel}</p>}
            <p className="whitespace-pre-wrap break-words">{item.option.description || item.product.description || shortText(null)}</p>
          </div>}
        </div>
      </div>
    </article>
  );
}

export const StorefrontProductCard = memo(StorefrontProductCardComponent);
