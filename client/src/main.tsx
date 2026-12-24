import { isAdditionalAuthenticatorCodeRequest } from "@shared/orderAdditionalAuthenticatorClock";
import "./lib/vehicleModelCheckoutHotfix";
import { installWhatsappDesktopCompat } from "@/lib/whatsappDesktopCompat";
import { trpc } from "@/lib/trpc";
import { UNAUTHED_ERR_MSG } from '@shared/const';
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { httpBatchLink, splitLink, TRPCClientError } from "@trpc/client";
import { createRoot } from "react-dom/client";
import { useEffect } from "react";
import superjson from "superjson";
import App from "./App";
import SiteAccess from "./pages/SiteAccess";
import SiteAccessSessionBoundary from "./components/SiteAccessSessionBoundary";
import H2WelcomePremium from "./components/H2WelcomePremium";
import HomeTopRuntimeEnhancer from "./components/HomeTopRuntimeEnhancer";
import AdminHomeTopSettingsEnhancer from "./components/AdminHomeTopSettingsEnhancer";
import SpreadsheetModulesEnhancer from "./components/SpreadsheetModulesEnhancer";
import SpreadsheetLegacyModulesCleanup from "./components/SpreadsheetLegacyModulesCleanup";
import AdminOrderLoginQuickEnhancer from "./components/AdminOrderLoginQuickEnhancer";
import AdminOrderAuthenticatorSyncEnhancer from "./components/AdminOrderAuthenticatorSyncEnhancer";
import AdminOrderTrackingPinRetirement from "./components/AdminOrderTrackingPinRetirement";
import AdminProductsQuestionUXEnhancer from "./components/AdminProductsQuestionUXEnhancer";
import AdminQuestionEditOptionsEnhancer from "./components/AdminQuestionEditOptionsEnhancer";
import AdminQuestionTreeOrderEnhancer from "./components/AdminQuestionTreeOrderEnhancer";
import OrderWhatsappQuestionTreeEnhancer from "./components/OrderWhatsappQuestionTreeEnhancer";
import PublicQuestionFlowEnhancer from "./components/PublicQuestionFlowEnhancer";
import QuestionBlockingRulesManager from "./components/QuestionBlockingRulesManager";
import QuestionBlockingManifestGuard from "./components/QuestionBlockingManifestGuard";
import ProductManifestGuard from "./components/ProductManifestGuard";
import RegistrationReferralFirstGate from "./components/RegistrationReferralFirstGate";
import UnifiedCustomerAccessGate from "./components/UnifiedCustomerAccessGate";
import UnifiedCustomerModuleBootstrap from "./components/UnifiedCustomerModuleBootstrap";
import GlobalDevToolsProtection from "./components/GlobalDevToolsProtection";
import AdminDevToolsTargetSelector from "./components/AdminDevToolsTargetSelector";
import RafflePhotoIntegrityEnhancer from "./components/RafflePhotoIntegrityEnhancer";
import H2AdsScheduleFlatView from "./components/H2AdsScheduleFlatView";
import { MaintenanceManifestGate } from "./components/MaintenanceManifestGate";
import { isMaintenanceManifestActiveForPath } from "@shared/maintenanceManifest";
import { isH2AdsPath } from "@shared/h2adsRoute";
import { isChassisAdminPath } from "@shared/chassisRoute";
import "./index.css";
import "./welcome-neon-refresh.css";
import "./admin-loans-mobile-fix.css";
import "./h2-welcome-reference-top.css";
import "./h2-welcome-mobile-car-fix.css";
import "./h2-footer-mobile-fix.css";

installWhatsappDesktopCompat();

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false }, mutations: { retry: 0 } } });
const redirectToLoginIfUnauthorized = (error: unknown) => { if (!(error instanceof TRPCClientError) || typeof window === "undefined" || error.message !== UNAUTHED_ERR_MSG) return; window.location.href = "/admin/login"; };
queryClient.getQueryCache().subscribe(event => { if (event.type === "updated" && event.action.type === "error") { const error = event.query.state.error; redirectToLoginIfUnauthorized(error); console.error("[API Query Error]", error); } });

const isOptionPriceModelKey = (key: unknown) => {
  try { return JSON.stringify(key ?? []).includes("optionPriceModels"); } catch { return false; }
};
const refreshOptionPriceModels = () => {
  void queryClient.invalidateQueries({
    predicate: query => isOptionPriceModelKey(query.queryKey),
    refetchType: "active",
  });
};
let optionPriceModelSyncChannel: BroadcastChannel | null = null;
if (typeof window !== "undefined") {
  if (typeof BroadcastChannel !== "undefined") {
    optionPriceModelSyncChannel = new BroadcastChannel("h2-option-price-model-sync");
    optionPriceModelSyncChannel.addEventListener("message", refreshOptionPriceModels);
  }
  window.addEventListener("focus", refreshOptionPriceModels);
  window.setInterval(refreshOptionPriceModels, 10_000);
}

queryClient.getMutationCache().subscribe(event => {
  if (event.type !== "updated") return;
  if (event.action.type === "error") {
    const error = event.mutation.state.error;
    redirectToLoginIfUnauthorized(error);
    console.error("[API Mutation Error]", error);
    return;
  }
  if (event.action.type === "success" && isOptionPriceModelKey(event.mutation.options.mutationKey)) {
    refreshOptionPriceModels();
    optionPriceModelSyncChannel?.postMessage({ type: "option-price-model-updated", at: Date.now() });
  }
});

// Do not reuse a private, short-lived TOTP HTTP response, even within a tRPC batch.
function fetchWithTimeout(timeoutMs: number) {
  return (input: RequestInfo | URL, init?: RequestInit) => {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    const requestUrl = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const privateCode = isAdditionalAuthenticatorCodeRequest(requestUrl);
    return globalThis.fetch(input, { ...(init ?? {}), ...(privateCode ? { cache: "no-store" as const } : {}), credentials: "include", signal: controller.signal }).finally(() => clearTimeout(timeoutId));
  };
}
const trpcClient = trpc.createClient({ links: [splitLink({ condition(op) { return op.type === "mutation"; }, true: httpBatchLink({ url: "/api/trpc", transformer: superjson, fetch: fetchWithTimeout(150000) }), false: httpBatchLink({ url: "/api/trpc", transformer: superjson, fetch: fetchWithTimeout(30000) }) })] });

function RuntimeTree() {
  return (
    <>
      <GlobalDevToolsProtection /><AdminDevToolsTargetSelector /><AdminHomeTopSettingsEnhancer />
      <SpreadsheetModulesEnhancer /><SpreadsheetLegacyModulesCleanup />
      <AdminOrderLoginQuickEnhancer /><AdminOrderAuthenticatorSyncEnhancer /><AdminOrderTrackingPinRetirement />
      <RafflePhotoIntegrityEnhancer /><AdminProductsQuestionUXEnhancer /><AdminQuestionEditOptionsEnhancer /><AdminQuestionTreeOrderEnhancer />
      <QuestionBlockingRulesManager /><QuestionBlockingManifestGuard /><ProductManifestGuard /><OrderWhatsappQuestionTreeEnhancer /><PublicQuestionFlowEnhancer /><RegistrationReferralFirstGate />
      <H2WelcomePremium /><HomeTopRuntimeEnhancer /><H2AdsScheduleFlatView />
      <UnifiedCustomerAccessGate><UnifiedCustomerModuleBootstrap><App /></UnifiedCustomerModuleBootstrap></UnifiedCustomerAccessGate>
    </>
  );
}

function RootMaintenanceBoundary() {
  const pathname = typeof window !== "undefined" ? window.location.pathname.toLowerCase() : "/";
  const isSiteAccessEntry = pathname === "/site-access";
  // A página informativa do Pedido Entregue é pública somente com token individual válido.
  const isDeliveredOrderGuideLink = /^\/pedido-entregue\/[a-f0-9]{48}\/?$/.test(pathname);
  const isConfirmationGuideLink = /^\/confirmacao-orientacoes\/[a-f0-9]{48}\/?$/.test(pathname);
  const bypassManifest = isConfirmationGuideLink || isDeliveredOrderGuideLink || isSiteAccessEntry || pathname === "/adimin/android" || (pathname === "/adm" || pathname.startsWith("/adm/") || pathname.startsWith("/admin")) || isChassisAdminPath(pathname) || isH2AdsPath(pathname) || pathname === "/similaridade";

  const manifestQuery = trpc.maintenanceManifest.get.useQuery(undefined, {
    enabled: !bypassManifest,
    staleTime: 0,
    refetchInterval: !bypassManifest ? 30_000 : false,
    refetchOnWindowFocus: true,
    retry: 1,
  });

  const config = manifestQuery.data;

  useEffect(() => {
    if (bypassManifest || !config?.enabled || !config.autoDisableAtExpectedReturn || !config.expectedReturnAt) return;
    const cutoff = new Date(config.expectedReturnAt).getTime();
    if (!Number.isFinite(cutoff)) return;
    const remaining = cutoff - Date.now();
    if (remaining <= 0) {
      void manifestQuery.refetch();
      return;
    }
    const timer = window.setTimeout(() => {
      void manifestQuery.refetch();
    }, Math.min(remaining + 100, 2_147_000_000));
    return () => window.clearTimeout(timer);
  }, [
    bypassManifest,
    config?.enabled,
    config?.autoDisableAtExpectedReturn,
    config?.expectedReturnAt,
    manifestQuery.refetch,
  ]);

  // A identificação do visitante é independente do manifesto de manutenção, que
  // o gateway bloqueia para visitantes ainda não autenticados no modo Restrito.
  // Renderizar só a tela de login também evita os gates globais de clientes.
  if (isSiteAccessEntry) return <SiteAccess />;

  // ADM e H2 Ads ficam fora do bloqueio para permitir controle operacional.
  if (bypassManifest) return <RuntimeTree />;

  // Nenhuma interface pública é montada enquanto o estado do manifesto não foi confirmado.
  if (manifestQuery.isLoading || !config) {
    return <div className="fixed inset-0 min-h-screen bg-[#040714]" aria-hidden="true" />;
  }

  if (isMaintenanceManifestActiveForPath(config, pathname)) {
    return <MaintenanceManifestGate config={config} />;
  }

  return <RuntimeTree />;
}

createRoot(document.getElementById("root")!).render(
  <trpc.Provider client={trpcClient} queryClient={queryClient}>
    <QueryClientProvider client={queryClient}>
      <SiteAccessSessionBoundary onClear={()=>queryClient.clear()}>
        <RootMaintenanceBoundary />
      </SiteAccessSessionBoundary>
    </QueryClientProvider>
  </trpc.Provider>
);

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).then((reg) => {
      console.log("[SW] Registrado:", reg.scope); void reg.update().catch(() => undefined);
      reg.addEventListener("updatefound", () => { const newWorker = reg.installing; if (!newWorker) return; newWorker.addEventListener("statechange", () => { if (newWorker.state === "activated") window.location.reload(); }); });
    }).catch((err) => console.warn("[SW] Falha ao registrar:", err));
    navigator.serviceWorker.addEventListener("message", (event) => { if (event.data?.type === "SW_KILL" || event.data?.type === "SW_UPDATED") window.location.reload(); });
    let refreshing = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => { if (!refreshing) { refreshing = true; window.location.reload(); } });
  });
}
