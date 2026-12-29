import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { StorefrontProductCard, type StorefrontCatalogItem, type StorefrontPriceModel, type StorefrontWarrantyTier } from "@/components/StorefrontProductCard";
import type { ProductManifestRequest } from "@/lib/productManifest";
import { globalPromotionWindow, type GlobalPromotionConfig } from "@shared/globalPromotion";
import type { StorefrontCardBackgroundFields } from "@shared/storefrontCardBackground";
import { AdminWallpaperHarness } from "./adminHarness";
import realCatalog from "./real-catalog.json";
import publicProductIcon from "./assets/uber-card-public.png";
import "./assets/poppins-local.css";
import "@storefront/production.css";

type TestAction = { action: "buy" | "cart"; tierId: number | null; modelId: number | null };
declare global {
  interface Window {
    storefrontTest: {
      actions: TestAction[];
      manifests: Omit<ProductManifestRequest, "resolve">[];
      updateWarranty: (label: string) => void;
      updateBackground: (scope: "product" | "option", fields: StorefrontCardBackgroundFields) => void;
    };
  }
}

const params = new URLSearchParams(window.location.search);
const scenario = params.get("scenario") || "dual";
const now = Date.now();
const model = (id: number, label: string, price: string, extras: Partial<StorefrontPriceModel> = {}): StorefrontPriceModel => ({
  id, optionId: 201, label, price, originalPrice: null, sortOrder: id, isActive: 1, vipAccessMode: "all", ...extras,
});
const product: StorefrontCatalogItem["product"] = {
  id: 101, name: "PRODUTO DE TESTE", description: "Descrição fictícia para validar legibilidade e funcionamento do card. Nenhuma compra é realizada neste ambiente.",
  iconUrl: null, cardColor: null, cardBgColor: null, cardTextColor: null, cardBtnColor: null, deliveryDays: "Prazo demonstrativo",
};
const item: StorefrontCatalogItem = {
  product,
  category: "Teste isolado",
  option: {
    id: 201, label: "Produto com cobertura", price: "200,00", originalPrice: null, warranty: null, questions: [], documents: [],
    priceModels: [
      model(301, "20 corridas ou 15 dias", "200,00", { originalPrice: "250,00", vipAccessMode: "benefit", vipDiscountType: "percentage", vipDiscountValue: 10, vipHighlight: 1 }),
      model(302, "30 corridas ou 30 dias", "260,00", { originalPrice: "300,00" }),
      model(303, "60 corridas ou 60 dias", "400,00", { vipAccessMode: "vip_only", vipDiscountType: "fixed", vipDiscountValue: 40 }),
    ],
  },
};
// Synthetic catalog fixtures: exercise every price row without touching real prices.
if (scenario === "de-por") {
  item.option.priceModels = [
    model(301, "Plano A", "299,00", { originalPrice: "700,00" }),
    model(302, "Plano B", "500,00", { originalPrice: "800,00" }),
    model(303, "Plano C", "950,00", { originalPrice: "1.200,00" }),
  ];
}
if (scenario === "de-por-tiers") {
  item.option.priceModels = [];
  item.option.warrantyTiers = [
    { id: 401, warrantyLabel: "20 corridas ou 15 dias", warrantyType: "dias", warrantyValue: 15, price: "299,00", originalPrice: "700,00" },
    { id: 402, warrantyLabel: "30 corridas ou 30 dias", warrantyType: "dias", warrantyValue: 30, price: "500,00", originalPrice: "800,00" },
  ];
}
if (scenario === "de-por-single") {
  item.option.priceModels = [];
  item.option.price = "299,00";
  item.option.originalPrice = "700,00";
}
if (scenario === "generic") {
  item.option.warranty = "20 corridas ou 15 dias";
  item.option.priceModels = [model(301, "Categoria completa", "200,00")];
}
if (scenario === "without") {
  item.option.warranty = "20 corridas ou 15 dias";
  item.option.priceModels = [model(301, "Sem garantia", "200,00")];
}
if (scenario === "single") {
  item.option.warranty = "15 dias";
  item.option.priceModels = [model(301, "15 dias", "200,00")];
}
if (scenario === "plain") {
  item.option.priceModels = [model(301, "Categoria padrão", "200,00")];
}
if (scenario === "tiers") {
  item.option.priceModels = [];
  item.option.warrantyTiers = [
    { id: 401, warrantyLabel: "20 corridas ou 15 dias", warrantyType: "dias", warrantyValue: 15, price: "200,00", originalPrice: null },
    { id: 402, warrantyLabel: "30 corridas ou 30 dias", warrantyType: "dias", warrantyValue: 30, price: "260,00", originalPrice: null },
  ];
}
if (scenario === "expired-promotion") {
  item.option.priceModels = [
    model(301, "Categoria expirada", "20,00", { originalPrice: "100,00", promoEndsAt: now - 60_000 }),
    model(302, "Categoria ativa", "90,00", { originalPrice: "100,00", promoEndsAt: now + 86_400_000 }),
  ];
}
if (scenario === "long") {
  item.product = { ...product, name: "PRODUTO COM TÍTULO EXTENSO PARA CONFERÊNCIA VISUAL", deliveryDays: "Prazo cadastrado no ADM, informado integralmente" };
  item.option.label = "Categoria detalhada com informações extensas";
  item.option.priceModels = [model(301, "Categoria-com-nome-extremamente-extenso-sem-espaços-para-teste", "1.234.567,89")];
}
if (scenario === "real") {
  Object.assign(item, realCatalog.item as StorefrontCatalogItem);
  // The same public product icon is stored locally to avoid external network in tests.
  item.product = { ...item.product, iconUrl: publicProductIcon };
}
if (scenario === "wallpaper" || scenario === "wallpaper-broken") {
  item.product = { ...item.product, cardBackgroundImageUrl: `https://assets.fixture.invalid/${scenario === "wallpaper-broken" ? "missing" : "wallpaper-a"}.png`, cardBackgroundOpacity: 20 };
  item.option = { ...item.option, cardBackgroundImageUrl: null, cardBackgroundOpacity: null };
}

let globalPromotion: GlobalPromotionConfig | undefined = scenario === "real" ? realCatalog.globalPromotion as GlobalPromotionConfig : undefined;
if (scenario === "global-active" || scenario === "global-scheduled") {
  const active = scenario === "global-active";
  const brazilMinute = (timestamp: number) => new Date(timestamp - 3 * 60 * 60 * 1000).toISOString().slice(0, 16) + ":00-03:00";
  globalPromotion = {
    active: true, type: "percentage", value: 10, revision: "isolated-fixture", updatedAt: null,
    schedule: {
      mode: "period",
      startAt: brazilMinute(now + (active ? -86_400_000 : 86_400_000)),
      endAt: brazilMinute(now + 172_800_000),
    },
  };
  if (globalPromotionWindow(globalPromotion, now).status !== (active ? "active" : "scheduled")) {
    throw new Error(`Invalid promotion test fixture: ${scenario}`);
  }
}

window.storefrontTest = { actions: [], manifests: [], updateWarranty: () => {}, updateBackground: () => {} };

function Harness() {
  const [current, setCurrent] = useState(item);
  const [manifest, setManifest] = useState<ProductManifestRequest | null>(null);
  const [actionCount, setActionCount] = useState(0);
  useEffect(() => {
    window.storefrontTest.updateWarranty = (label) => setCurrent((prev) => ({ ...prev, option: {
      ...prev.option, priceModels: prev.option.priceModels?.map((entry, index) => index === 0 ? { ...entry, label } : entry),
    } }));
    window.storefrontTest.updateBackground = (scope, fields) => setCurrent((prev) => ({ ...prev, [scope]: { ...prev[scope], ...fields } }));
    const listener = (event: Event) => {
      const detail = (event as CustomEvent<ProductManifestRequest>).detail;
      const { resolve: _resolve, ...record } = detail;
      window.storefrontTest.manifests.push(record);
      setManifest(detail);
    };
    window.addEventListener("h2:product-manifest-request", listener);
    return () => window.removeEventListener("h2:product-manifest-request", listener);
  }, []);
  const record = (action: "buy" | "cart", tier: StorefrontWarrantyTier | null, priceModel: StorefrontPriceModel | null) => {
    window.storefrontTest.actions.push({ action, tierId: tier?.id ?? null, modelId: priceModel?.id ?? null });
    setActionCount(window.storefrontTest.actions.length);
  };
  const items = scenario === "grid" ? [current, current, current, current].map((entry, index) => ({
    ...entry, product: { ...entry.product, id: 101 + index }, option: { ...entry.option, id: 201 + index },
  })) : [current];
  return <main className="container py-4">
    <p className="mb-3 text-xs leading-relaxed text-slate-200">{scenario === "real"
      ? "PRÉVIA DO CÓDIGO · Catálogo público consultado em 19/12/2026. Nenhuma compra real."
      : "VALIDAÇÃO ISOLADA · Dados e preços fictícios. Nenhuma compra ou cobrança real."}</p>
    <div data-testid="fixture-grid" className={scenario === "grid" ? "grid grid-cols-1 gap-4 sm:grid-cols-2 lg:!grid-cols-3 xl:!grid-cols-3 2xl:!grid-cols-3" : "mx-auto"}
      style={scenario === "grid" ? undefined : { maxWidth: 430 }}>
      {items.map((entry) => <StorefrontProductCard key={entry.option.id} item={entry} globalPromotion={globalPromotion}
        onBuy={(tier, priceModel) => record("buy", tier, priceModel)} onAddToCart={(tier, priceModel) => record("cart", tier, priceModel)} />)}
    </div>
    <p className="mt-3 text-xs text-slate-300" data-testid="action-count">Ações simuladas: {actionCount}</p>
    {manifest && <div role="dialog" aria-label="Manifesto de teste" aria-modal="true" className="fixed inset-0 z-50 grid place-items-center bg-black/80 p-4">
      <div className="w-full max-w-sm rounded-xl border border-violet-300 bg-slate-950 p-4 text-white">
        <h2 className="text-lg font-bold">Manifesto de teste</h2>
        <p className="my-3 text-sm">Aceite simulado da categoria: {manifest.actionLabel}</p>
        <div className="flex flex-wrap gap-3">
          <button className="rounded bg-violet-600 px-3 py-2" onClick={() => { manifest.resolve(true); setManifest(null); }}>Aceitar manifesto</button>
          <button className="rounded border px-3 py-2" onClick={() => { manifest.resolve(false); setManifest(null); }}>Recusar manifesto</button>
        </div>
      </div>
    </div>}
  </main>;
}

createRoot(document.getElementById("root")!).render(scenario === "admin-wallpaper" ? <AdminWallpaperHarness /> : <Harness />);
