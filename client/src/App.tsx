import RecuperarSenha from "./pages/RecuperarSenha";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";

// ============================================================
// 🔧 MODO MANUTENÇÃO — mude para false para reabrir o site
// ============================================================
const MAINTENANCE_MODE = false;
function MaintenancePage() {
  return (
    <div className="min-h-screen bg-gray-950 flex flex-col items-center justify-center px-4 text-center">
      <div className="mb-6">
        <img
          src="/icons/icon-192x192.png"
          alt="Walk Ajuda"
          className="w-24 h-24 mx-auto rounded-2xl mb-4"
          onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
        />
        <h1 className="text-3xl font-bold text-yellow-400 mb-2">WALK AJUDA</h1>
      </div>
      <div className="bg-gray-900 border border-yellow-500/30 rounded-2xl p-8 max-w-sm w-full">
        <div className="text-5xl mb-4">🔧</div>
        <h2 className="text-xl font-bold text-white mb-3">Site em Manutenção</h2>
        <p className="text-gray-400 text-sm mb-6">
          Estamos realizando melhorias no sistema.<br />
          Voltamos em breve!
        </p>

      </div>
      <p className="text-gray-600 text-xs mt-6">walkajuda.com</p>
    </div>
  );
}
import NotFound from "@/pages/NotFound";
import { Route, Switch, useLocation, Redirect } from "wouter";
import { useEffect } from "react";
import ErrorBoundary from "./components/ErrorBoundary";
import { ThemeProvider } from "./contexts/ThemeContext";
import Home from "./pages/Home";
import HomeRouteCards from "./pages/HomeRouteCards";
import AdminCodes from "./pages/AdminCodes";
import AdminSiteSecurity from "./pages/AdminSiteSecurity";
import SiteAccess from "./pages/SiteAccess";
import AdminGastosPage from "./pages/AdminGastosPage";
import AdminUserAccessFilters from "./pages/AdminUserAccessFilters";
import AdminCustomerPasswordPage from "./pages/AdminCustomerPasswordPage";
import AdminAdCampaigns from "./pages/AdminAdCampaigns";

import AdminCoupons from "./pages/AdminCoupons";
import AdminGlobalPromotion from "./pages/AdminGlobalPromotion";
import AdminProducts from "./pages/AdminProducts";
import AdminSettings from "./pages/AdminSettings";
import JacareDemo from "./pages/JacareDemo";
import AdminVip from "./pages/AdminVip";
import AdminBackup from "./pages/AdminBackup";
import AdminCustomers from "./pages/AdminCustomers";
import AdminRaffles from "./pages/AdminRaffles";
import AdminLogin from "./pages/AdminLogin";
import AdminOrders from "./pages/AdminOrders";
import { OrderReservePage } from "./components/OrderReservePage";
import AdminCommissions from "./pages/AdminCommissions";
import AdminNewOrder from "./pages/AdminNewOrder";
import AdminStatusTypes from "./pages/AdminStatusTypes";
import AdminStatusFlows from "./pages/AdminStatusFlows";
import AdminBanners from "./pages/AdminBanners";
import AdminIpBlock from "./pages/AdminIpBlock";
import AdminVpn from "./pages/AdminVpn";
import AdminBroadcast from "./pages/AdminBroadcast";
import AdminResellers from "./pages/AdminResellers";
import AdminFinanceiro from "./pages/AdminFinanceiro";
import AdminLoans from "./pages/AdminLoans";
import AdminReferrerBypass from "./pages/AdminReferrerBypass";
import AdminProtectedPhoto from "./pages/AdminProtectedPhoto";
import AdminTrash from "./pages/AdminTrash";
import AdminFaq from "./pages/AdminFaq";
import AdminSchedule from "./pages/AdminSchedule";
import AdminFlowConfig from "./pages/AdminFlowConfig";
import AdminCep from "./pages/AdminCep";
import AdminTelefone from "./pages/AdminTelefone";
import AdminEmail from "./pages/AdminEmail";
import AdminEmailGeneratorPage from "./pages/AdminEmailGeneratorPage";
import AdminZohoConfig from "./pages/AdminZohoConfig";
import AdminMedia from "./pages/AdminMedia";
import AdminFeatureCards from "./pages/AdminFeatureCards";
import AdminHubCentral from "./pages/AdminHubCentral";
import AdminTransportes from "./pages/AdminTransportes";
import AdminLocadora from "./pages/AdminLocadora";
import LocadoraPortal from "./pages/LocadoraPortal";
import AdminConsultas from "./pages/AdminConsultas";
import AdminVehicleUsage from "./pages/AdminVehicleUsage";
import AdminCpfVault from "./pages/AdminCpfVault";
import AdminWhatsappTemplates from "./pages/AdminWhatsappTemplates";
import AdminH2Auto from "./pages/AdminH2Auto";
import AdminCartoesUsers from "./pages/AdminCartoesUsers";
import AdminOnlineSupport from "./pages/AdminOnlineSupport";
import AdminChatFlow from "./pages/AdminChatFlow";
import AdminAuthenticator from "./pages/AdminAuthenticator";
import AdminSimilarity from "./pages/AdminSimilarity";
import AdminH2Bico from "./pages/AdminH2Bico";
import H2Ads from "./pages/H2Ads";
import AdminH2Android from "./pages/AdminH2Android";
import AdminReferrals from "./pages/AdminReferrals";
import AdminPreRegistrations from "./pages/AdminPreRegistrations";
import AdminPreCadastroQuestions from "./pages/AdminPreCadastroQuestions";
import PreCadastro from "./pages/PreCadastro";
import ConsultarCadastro from "./pages/ConsultarCadastro";
import AtualizarCadastro from "./pages/AtualizarCadastro";
import ClientReferralTree from "./pages/ClientReferralTree";
import SchedulePage from "./pages/SchedulePage";
import PhotoConfirmationPage from "./pages/PhotoConfirmationPage";
import OrderConfirmationPage from "./pages/OrderConfirmationPage";
import OrderConfirmationGuidePage from "./pages/OrderConfirmationGuidePage";
import DeliveredOrderGuidePage from "./pages/DeliveredOrderGuidePage";
import PublicQuotePage from "./pages/PublicQuotePage";
import PublicReceiptPage from "./pages/PublicReceiptPage";
import { SpreadsheetPage } from "./pages/SpreadsheetPage";
import { GastosPage } from "./pages/GastosPage";
import { EmprestimoPage } from "./pages/EmprestimoPage";
import CartaoPage from "./pages/CartaoPage";
import CartaoMercadoPage from "./pages/CartaoMercadoPage";
import CartaoHistoricoPage from "./pages/CartaoHistoricoPage";
import AppDownloadPage from "./pages/AppDownloadPage";
import AppProDownloadPage from "./pages/AppProDownloadPage";
import VipPage from "./pages/VipPage";
import VipInstallmentPayments from "./pages/VipInstallmentPayments";
import Ajuda from "./pages/Ajuda";
import GeradorChassiPublico from "./pages/GeradorChassiPublico";
import ProtectedPhotoPage from "./pages/ProtectedPhotoPage";
import ResellerLogin from "./pages/ResellerLogin";
import ResellerDashboard from "./pages/ResellerDashboard";
import Raffle from "./pages/Raffle";
import OrderTracking from "./pages/OrderTracking";
import OrderStatusReceiptPage from "./pages/OrderStatusReceipt";
import H2MonitorConsent from "./pages/H2MonitorConsent";
import VideoTutorial from "./pages/VideoTutorial";
import Tutorial from "./pages/Tutorial";
import ClientReferrals from "./pages/ClientReferrals";
import PasswordGate from "./components/PasswordGate";
import { CustomerOtpSiteGate } from "./components/CustomerOtpSiteGate";
import AdminPWABanner from "./components/AdminPWABanner";
import InstallWall from "./components/InstallWall";
import CustomerRouteSecurityMonitor from "./components/CustomerRouteSecurityMonitor";
import { useCustomerRegistrationWait } from "./components/CustomerRegistrationWait";
import { usePWA } from "./hooks/usePWA";
import WhatsAppFloat from "./components/WhatsAppFloat";
import { useAdminAuth } from "./hooks/useAdminAuth";
import { useAdminIdleLogout } from "./hooks/useAdminIdleLogout";
import { useAntiPrint } from "./hooks/useAntiPrint";
import { trpc } from "@/lib/trpc";
import { MaintenanceManifestGate } from "@/components/MaintenanceManifestGate";
import { isMaintenanceManifestActiveForPath } from "@shared/maintenanceManifest";
import { isH2AdsPath } from "@shared/h2adsRoute";
import { h2BrowserIconUrl, isH2BrowserIdentityPath } from "@shared/h2BrowserIdentity";
import { CHASSIS_ADMIN_PATH, isChassisAdminPath } from "@shared/chassisRoute";

// The server decides which login is active. Never fall back to the old
// password UI if this check is unavailable during the cutover.
function UnifiedCustomerGate({ children }: { children: React.ReactNode }) {
  const mode=trpc.customerPassword.authMode.useQuery(undefined,{retry:1,staleTime:0});
  if (mode.isPending) return <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center">Verificando autenticação...</div>;
  if (mode.isError) return <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center">Acesso temporariamente indisponível. Tente novamente.</div>;
  return mode.data?.passwordless
    ? <CustomerOtpSiteGate>{children}</CustomerOtpSiteGate>
    : <PasswordGate>{children}</PasswordGate>;
}

function RecoveryRoute() {
  const mode=trpc.customerPassword.authMode.useQuery(undefined,{retry:1,staleTime:0});
  if (mode.isPending) return <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center">Verificando autenticação...</div>;
  if (mode.isError) return <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center">Serviço temporariamente indisponível.</div>;
  return mode.data?.passwordless ? <Redirect to="/login" /> : <RecuperarSenha />;
}

// Guard para rotas admin — redireciona para /admin/login se não autenticado
function AdminGuard({ children }: { children: React.ReactNode }) {
  const { isAdmin, isLoading } = useAdminAuth();
  // Logout automático após 30 minutos de inatividade
  useAdminIdleLogout(isAdmin);

  if (isLoading) {
    return (
      <div className="min-h-screen bg-gray-950 flex items-center justify-center">
        <div className="w-8 h-8 border-2 border-yellow-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (!isAdmin) {
    return <Redirect to="/admin/login" />;
  }

  return <>{children}</>;
}

// Guard próprio para o módulo H2 Ads, separado dos gates públicos de cliente.
function H2AdsGuard({ children }: { children: React.ReactNode }) {
  const { isAdmin, isLoading } = useAdminAuth();
  useAdminIdleLogout(isAdmin);

  if (isLoading) {
    return (
      <div className="min-h-screen bg-[#06070A] flex items-center justify-center">
        <div className="w-8 h-8 border-2 border-[#F5B800] border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (!isAdmin) return <Redirect to="/admin/login" />;
  return <>{children}</>;
}

function Router() {
  const [location, navigate] = useLocation();
  // Normalizar URL para minúscula se for /sorteio, /foto ou /acompanhar
  const normalizedPath = location.toLowerCase();

  useEffect(() => {
    const shouldNormalize = normalizedPath !== location && (normalizedPath === "/sorteio" || normalizedPath === "/foto" || normalizedPath === "/acompanhar");
    if (shouldNormalize) {
      navigate(normalizedPath);
    }
  }, [location, normalizedPath, navigate]);

  
  return (
    <Switch>
      <Route path={"/site-access"} component={SiteAccess} />
      <Route path={"/admin/login"} component={AdminLogin} />
      <Route path={"/adm/transportes"}><AdminGuard><AdminTransportes /></AdminGuard></Route>
      <Route path={"/transpostes"}><Redirect to="/adm/transportes" /></Route>
      <Route path={"/admin/transportes"}><Redirect to="/adm/transportes" /></Route>
      <Route path={"/recuperarsenha"} component={RecoveryRoute} />
      <Route path={"/ADIMIN/ANDROID"}><AdminGuard><AdminH2Android /></AdminGuard></Route>
      <Route path={"/android"}><Redirect to="/ADIMIN/ANDROID" /></Route>
      <Route path={"/admin/android"}><Redirect to="/ADIMIN/ANDROID" /></Route>
      <Route path={"/adm/android"}><Redirect to="/ADIMIN/ANDROID" /></Route>
      <Route path={"/h2ads"}>
        <H2AdsGuard><H2Ads /></H2AdsGuard>
      </Route>
      <Route path={"/admin/authenticator"}>
        <AdminGuard><AdminAuthenticator /></AdminGuard>
      </Route>
      <Route path={"/admin/gastos"}>
        <AdminGuard><AdminGastosPage /></AdminGuard>
      </Route>
      <Route path={"/similaridade"}>
        <AdminGuard><AdminSimilarity /></AdminGuard>
      </Route>
      <Route path={"/admin/h2bico"}>
        <AdminGuard><AdminH2Bico /></AdminGuard>
      </Route>
      <Route path={"/admin/access-filters"}>
        <AdminGuard><AdminUserAccessFilters /></AdminGuard>
      </Route>
      <Route path={"/admin/site-security"}>
        <AdminGuard><AdminSiteSecurity /></AdminGuard>
      </Route>
      <Route path={"/admin/codes"}>
        <AdminGuard><div className="mx-auto max-w-4xl px-4 pt-4"><a href="/adm/chassicore" className="block rounded-xl border border-red-800 bg-[#240909] p-4 text-white"><strong>CHASSICORE</strong><span className="block text-xs text-white/70">Administração exclusiva</span></a></div><AdminCodes /></AdminGuard>
      </Route>
      <Route path={"/admin/promocao-geral"}>
        <AdminGuard><AdminGlobalPromotion /></AdminGuard>
      </Route>
      <Route path={"/admin/coupons"}>
        <AdminGuard><AdminCoupons /></AdminGuard>
      </Route>
      <Route path={"/admin/products"}>
        <AdminGuard><AdminProducts /></AdminGuard>
      </Route>
      <Route path={"/admin/settings"}>
        <AdminGuard><AdminSettings /></AdminGuard>
      </Route>
      <Route path={"/admin/vip"}>
        <AdminGuard><AdminVip /></AdminGuard>
      </Route>
      <Route path={"/admin/backup"}>
        <AdminGuard><AdminBackup /></AdminGuard>
      </Route>
      <Route path={"/admin/customers"}>
        <AdminGuard><AdminCustomers /></AdminGuard>
      </Route>
      <Route path={"/admin/customer-password"}>
        <AdminGuard><AdminCustomerPasswordPage /></AdminGuard>
      </Route>
      <Route path={"/admin/raffles"}>
        <AdminGuard><AdminRaffles /></AdminGuard>
      </Route>
      <Route path={"/admin/orders/new"}>
        <AdminGuard><AdminNewOrder /></AdminGuard>
      </Route>
      <Route path={"/admin/orders"}>
        <AdminGuard><AdminOrders /></AdminGuard>
      </Route>
      <Route path={"/admin/reservas"}>
        <AdminGuard><OrderReservePage /></AdminGuard>
      </Route>
      <Route path={"/admin/commissions"}>
        <AdminGuard><AdminCommissions /></AdminGuard>
      </Route>
      <Route path={"/admin/status-types"}>
        <AdminGuard><AdminStatusTypes /></AdminGuard>
      </Route>
      <Route path={"/admin/status-flows"}>
        <AdminGuard><AdminStatusFlows /></AdminGuard>
      </Route>
      <Route path={"/admin/banners"}>
        <AdminGuard><AdminBanners /></AdminGuard>
      </Route>
      <Route path={"/admin/ip-block"}>
        <AdminGuard><AdminIpBlock /></AdminGuard>
      </Route>
      <Route path={"/admin/vpn"}>
        <AdminGuard><AdminVpn /></AdminGuard>
      </Route>
      <Route path={"/admin/broadcast"}>
        <AdminGuard><AdminBroadcast /></AdminGuard>
      </Route>
      <Route path={"/foto"} component={ProtectedPhotoPage} />
      <Route path={"/sorteio"} component={Raffle} />
      <Route path={"/acompanhar"} component={OrderTracking} />
      <Route path={"/pedido-status/:orderNumber"} component={OrderStatusReceiptPage} />
      <Route path={"/pedido-status"} component={OrderStatusReceiptPage} />
      <Route path={"/confirmar-vinculo-monitor"} component={H2MonitorConsent} />
      <Route path={"/indicacoes"} component={ClientReferrals} />
      <Route path={"/parcelas-vip"} component={VipInstallmentPayments} />
      <Route path={"/login"} component={Home} />
      <Route path={"/revendedor"} component={ResellerLogin} />
      <Route path={"/revendedor/dashboard"} component={ResellerDashboard} />
      <Route path={"/admin/resellers"}>
        <AdminGuard><AdminResellers /></AdminGuard>
      </Route>
      <Route path={"/admin/financeiro"}>
        <AdminGuard><AdminFinanceiro /></AdminGuard>
      </Route>
      <Route path={"/admin/loans"}>
        <AdminGuard><AdminLoans /></AdminGuard>
      </Route>
      <Route path={"/admin/pre-cadastros"}>
        <AdminGuard><AdminPreRegistrations /></AdminGuard>
      </Route>
      <Route path={"/admin/pre-cadastros/perguntas"}>
        <AdminGuard><AdminPreCadastroQuestions /></AdminGuard>
      </Route>
      <Route path={"/pre-cadastro"} component={PreCadastro} />
      <Route path={"/cadastro"}><PasswordGate registrationOnly><></></PasswordGate></Route>
      <Route path={"/consultar-cadastro"} component={ConsultarCadastro} />
      <Route path={"/atualizarcadastro"} component={AtualizarCadastro} />
      <Route path={"/admin/referrer-bypass"}>
        <AdminGuard><AdminReferrerBypass /></AdminGuard>
      </Route>
      <Route path={"/admin/referrals"}>
        <AdminGuard><AdminReferrals /></AdminGuard>
      </Route>
      <Route path={"/admin/referral-tree"}>
        <AdminGuard><ClientReferralTree /></AdminGuard>
      </Route>
      <Route path={"/admin/protected-photo"}>
        <AdminGuard><AdminProtectedPhoto /></AdminGuard>
      </Route>
      <Route path={"/admin/trash"}>
        <AdminGuard><AdminTrash /></AdminGuard>
      </Route>
      <Route path={"/admin/faq"}>
        <AdminGuard><AdminFaq /></AdminGuard>
      </Route>
      <Route path={"/admin/schedule"}>
        <AdminGuard><AdminSchedule /></AdminGuard>
      </Route>
      <Route path={"/admin/flow-config"}>
        <AdminGuard><AdminFlowConfig /></AdminGuard>
      </Route>
      <Route path={"/admin/cep"}>
        <AdminGuard><AdminCep /></AdminGuard>
      </Route>
      <Route path={"/admin/telefone"}>
        <AdminGuard><AdminTelefone /></AdminGuard>
      </Route>
      <Route path={"/admin/email"}>
        <AdminGuard><AdminEmail /></AdminGuard>
      </Route>
      <Route path={"/admin/gerador-emails"}>
        <AdminGuard><AdminEmailGeneratorPage /></AdminGuard>
      </Route>
      <Route path={"/admin/zoho-config"}>
        <AdminGuard><AdminZohoConfig /></AdminGuard>
      </Route>
      <Route path={"/admin/media"}>
        <AdminGuard><AdminMedia /></AdminGuard>
      </Route>
      <Route path={"/admin/feature-cards"}>
        <AdminGuard><AdminFeatureCards /></AdminGuard>
      </Route>
      <Route path={"/admin/propagandas"}>
        <AdminGuard><AdminAdCampaigns /></AdminGuard>
      </Route>
      <Route path={"/admin/hub-central"}>
        <AdminGuard><AdminHubCentral /></AdminGuard>
      </Route>
      <Route path={"/admin/locadora"}>
        <AdminGuard><AdminLocadora /></AdminGuard>
      </Route>
      <Route path={"/admin/consultas"}>
        <AdminGuard><AdminConsultas /></AdminGuard>
      </Route>
      <Route path={"/adm/placa"}>
        <AdminGuard><AdminVehicleUsage /></AdminGuard>
      </Route>
      <Route path={"/adm/cpf"}>
        <AdminGuard><AdminCpfVault /></AdminGuard>
      </Route>
      <Route path={"/admin/h2-auto"}><AdminGuard><AdminH2Auto /></AdminGuard></Route>
      <Route path={"/admin/whatsapp-templates"}>
        <AdminGuard><AdminWhatsappTemplates /></AdminGuard>
      </Route>
      <Route path={"/admin/cartoes-users"}>
        <AdminGuard><AdminCartoesUsers /></AdminGuard>
      </Route>
      <Route path={"/admin/online-support"}>
        <AdminGuard><AdminOnlineSupport /></AdminGuard>
      </Route>
      <Route path={"/admin/chat-flow"}>
        <AdminGuard><AdminChatFlow /></AdminGuard>
      </Route>
      <Route path={"/agendar/:token"} component={SchedulePage} />
      <Route path={"/confirmacao-foto/:token"} component={PhotoConfirmationPage} />
      <Route path={"/confirmacao-pedido/:token"} component={OrderConfirmationPage} />
       <Route path={"/confirmacao-orientacoes/:token"} component={OrderConfirmationGuidePage} />
      <Route path={"/pedido-entregue/:token"} component={DeliveredOrderGuidePage} />
      <Route path={"/orcamento/:publicToken"} component={PublicQuotePage} />
      <Route path={"/recibo/:publicToken"} component={PublicReceiptPage} />
      <Route path={"/locadora"} component={LocadoraPortal} />
      <Route path={"/locadora/"} component={LocadoraPortal} />
      <Route path={"/gastos"} component={GastosPage} />
      <Route path={"/emprestimo"} component={EmprestimoPage} />
      <Route path={"/cartoes"} component={CartaoPage} />
      <Route path={"/cartoes/cartao/:id"} component={CartaoPage} />
      <Route path={"/cartoes/despesas"} component={CartaoPage} />
      <Route path={"/cartoes/historico/:id"} component={CartaoHistoricoPage} />
      <Route path={"/cartoes/mercado"} component={CartaoMercadoPage} />
      <Route path={CHASSIS_ADMIN_PATH}>
        <AdminGuard><GeradorChassiPublico /></AdminGuard>
      </Route>
      <Route path={"/ajuda"} component={Ajuda} />
      <Route path={"/video/tutorial"} component={VideoTutorial} />
      <Route path={"/tutorial"} component={Tutorial} />
      <Route path={"/r/:slug"} component={Home} />
      <Route path={"/bot"} component={Home} />
      <Route path={"/app"} component={AppDownloadPage} />
      <Route path={"/app-pro"} component={AppProDownloadPage} />
      <Route path={"/vip"} component={VipPage} />
      <Route path={"/"} component={HomeRouteCards} />
      <Route path={"/404"} component={NotFound} />
      <Route component={NotFound} />
    </Switch>
  );
}

function ClientInstallGate({ children }: { children: React.ReactNode }) {
  const { isInstalled, isChecking } = usePWA();
  if (isChecking) return null;
  if (!isInstalled) return <InstallWall />;
  return <>{children}</>;
}

function AppContent() {
  const [location] = useLocation();
  const isGeradorChassiRoute = isChassisAdminPath(location);
  const isVehicleUsageAdminRoute = location.toLowerCase() === "/adm/placa";
  const isAdminRoute = (location.toUpperCase() === "/ADIMIN/ANDROID" || location === "/android" || location === "/android/") || location.startsWith("/admin") || location.toLowerCase() === "/adm" || location.toLowerCase().startsWith("/adm/") || isGeradorChassiRoute || isVehicleUsageAdminRoute || location.toLowerCase() === "/transpostes";
  const isH2AdsRoute = isH2AdsPath(location);
  const isSimilarityRoute = location.toLowerCase() === "/similaridade";
  const isTrackingRoute = location === "/acompanhar" || location === "/pedido-status" || location.startsWith("/pedido-status/") || location === "/confirmar-vinculo-monitor";
  const isReferralsRoute = location === "/indicacoes";
  const isLoginRoute = location === "/login";
  const isRaffleRoute = location === "/sorteio";
  const isAppDownloadRoute = location === "/app" || location === "/app-pro";
  const isVipRoute = location.toLowerCase() === "/vip";
  const isFotoRoute = location === "/foto";
  const isResellerRoute = location.startsWith("/revendedor");
  const isAjudaRoute = location === "/ajuda";
  const isAgendarRoute = location.startsWith("/agendar");
  const isPhotoConfirmationRoute = location === "/confirmacao-foto" || location.startsWith("/confirmacao-foto/");
  const isOrderConfirmationRoute = location === "/confirmacao-pedido" || location.startsWith("/confirmacao-pedido/");
  const isDeliveredGuideRoute = location === "/pedido-entregue" || location.startsWith("/pedido-entregue/");
  const isConfirmationGuideRoute = location.startsWith("/confirmacao-orientacoes/");
  const isDirectPublicTokenRoute = isAgendarRoute || isPhotoConfirmationRoute || isOrderConfirmationRoute || isDeliveredGuideRoute || isConfirmationGuideRoute;
  const isVideoRoute = location.startsWith("/video") || location === "/tutorial";
  const isGastosRoute = location.toLowerCase() === "/gastos";
  const isEmprestimoRoute = location.toLowerCase() === "/emprestimo";
  const isCartoesRoute = location === "/cartoes" || location.startsWith("/cartoes/") || location.startsWith("/cartoes");
  const isPreCadastroRoute = location === "/pre-cadastro";
  const isCustomerRegistrationRoute = location === "/cadastro";
  const isConsultarCadastroRoute = location === "/consultar-cadastro";
  const isAtualizarCadastroRoute = location === "/atualizarcadastro";
  const isLocadoraRoute = location === "/locadora" || location === "/locadora/";
  const isJacareRoute = (() => { try { return /^\/jacar[ée]\/?$/i.test(decodeURIComponent(location)); } catch { return false; } })();
  const isLocadoraBrandRoute = location === "/locadora" || location.startsWith("/locadora/") || location.startsWith("/admin/locadora");
  // The general customer waiting screen covers every shared customer route;
  // independently authenticated administrative and signed public routes stay independent.
  const registrationWait=useCustomerRegistrationWait(!isAdminRoute && !isH2AdsRoute && !isSimilarityRoute && !isDirectPublicTokenRoute && !isResellerRoute && !isLocadoraRoute);
  const useCustomH2Identity = isH2BrowserIdentityPath(location) && !isAdminRoute && !isH2AdsRoute && !isSimilarityRoute;
  const identityQuery = trpc.browserIdentity.get.useQuery(undefined,{enabled:useCustomH2Identity,staleTime:30_000,refetchOnWindowFocus:true,retry:1});
  const maintenanceManifestQuery = trpc.maintenanceManifest.get.useQuery(undefined, {
    enabled: !isAdminRoute && !isH2AdsRoute && !isSimilarityRoute && !isDirectPublicTokenRoute,
    staleTime: 15_000,
    refetchInterval: !isAdminRoute && !isH2AdsRoute && !isSimilarityRoute && !isDirectPublicTokenRoute ? 30_000 : false,
    refetchOnWindowFocus: true,
  });
  const maintenanceManifest = maintenanceManifestQuery.data;
  const maintenancePublicScope = !isAdminRoute && !isH2AdsRoute && !isSimilarityRoute;
  const showMaintenanceManifest = maintenanceManifest
    ? isMaintenanceManifestActiveForPath(maintenanceManifest, location)
    : false;

  // Se houver retirada automática programada, refaz a leitura do manifesto exatamente
  // no horário escolhido pelo ADM. Nenhuma outra rota/regra é alterada.
  useEffect(() => {
    if (!maintenanceManifest?.enabled || !maintenanceManifest.autoDisableAtExpectedReturn || !maintenanceManifest.expectedReturnAt) return;
    const cutoff = new Date(maintenanceManifest.expectedReturnAt).getTime();
    if (!Number.isFinite(cutoff)) return;
    const remaining = cutoff - Date.now();
    if (remaining <= 0) {
      maintenanceManifestQuery.refetch();
      return;
    }
    const timer = window.setTimeout(() => {
      maintenanceManifestQuery.refetch();
    }, Math.min(remaining + 100, 2_147_000_000));
    return () => window.clearTimeout(timer);
  }, [
    maintenanceManifest?.enabled,
    maintenanceManifest?.autoDisableAtExpectedReturn,
    maintenanceManifest?.expectedReturnAt,
    maintenanceManifestQuery.refetch,
  ]);

  // Proteção anti-print para rotas de cliente
  const clientPhone = typeof window !== 'undefined' ? localStorage.getItem('walk_client_phone') || undefined : undefined;
  const { WarningOverlay } = useAntiPrint(!isAdminRoute && !isH2AdsRoute && !isSimilarityRoute ? clientPhone : undefined);

  // Mantém identidades instaláveis isoladas por módulo e usa o emblema H2 nas rotas gerais.
  useEffect(() => {
    const manifest = document.querySelector<HTMLLinkElement>("link[rel='manifest']");
    const theme = document.querySelector<HTMLMetaElement>("meta[name='theme-color']");
    const appleIcons = document.querySelectorAll<HTMLLinkElement>("link[rel='apple-touch-icon']");
    const favicons = document.querySelectorAll<HTMLLinkElement>("link[rel='icon'], link[rel='shortcut icon']");
    const locadoraAppleIcon = "/locadora/assets/locacar-apple-touch-icon-v1.png";
    const locadoraFavicon = "/locadora/assets/locacar-favicon-32-v1.png";
    const h2AppleIcon = "/h2-brand-180.png";
    const h2Favicon16 = "/h2-brand-16.png";
    const h2Favicon32 = "/h2-brand-32.png";
    const tile = document.querySelector<HTMLMetaElement>("meta[name='msapplication-TileImage']");
    if (!useCustomH2Identity && tile?.content.includes("/h2-browser-identity/")) tile.content="/h2-brand-150.png";
    if (isH2AdsRoute) {
      // A navigation from the public site must not carry customized icons into H2ADS.
      appleIcons.forEach(link=>{if(link.href.includes("/h2-browser-identity/"))link.href=h2AppleIcon;});
      favicons.forEach(link=>{if(link.href.includes("/h2-browser-identity/"))link.href=link.sizes.value==="16x16"?h2Favicon16:h2Favicon32;});
      if (manifest) manifest.href = "/manifest-admin.json";
      if (theme) theme.content = "#06070A";
      document.title = "H2 ADS — H2 Colombia";
      return;
    }
    if (isLocadoraBrandRoute) {
      if (manifest) manifest.href = "/locadora/manifest-v1.webmanifest";
      if (theme) theme.content = "#b98a2d";
      appleIcons.forEach((link) => { link.href = locadoraAppleIcon; });
      favicons.forEach((link) => { link.href = locadoraFavicon; });
      document.title = "LocaCar — Sistema de Locação";
      return;
    }
    if (isCartoesRoute) {
      if (manifest) manifest.href = "/manifest.webmanifest";
      if (theme) theme.content = "#1a0a2e";
      appleIcons.forEach((link) => { link.href = "/apple-touch-icon.png"; });
      favicons.forEach((link) => { link.href = link.sizes.value === "16x16" ? "/favicon-16x16.png" : "/favicon-32x32.png"; });
      document.title = "Meus Cartões";
      return;
    }
    if (manifest) manifest.href = isAdminRoute || isSimilarityRoute ? "/manifest-admin.json" : "/manifest.json";
    if (theme) theme.content = "#1a0a2e";
    const identity = useCustomH2Identity ? identityQuery.data : undefined;
    if(identity){
      appleIcons.forEach(link=>{link.href=h2BrowserIconUrl("pwa",identity.pwa,"180.png");});
      favicons.forEach(link=>{link.href=h2BrowserIconUrl("favicon",identity.favicon,link.sizes.value==="16x16"?"16.png":"32.png");});
      if(tile)tile.content=h2BrowserIconUrl("pwa",identity.pwa,"150.png");
    }else{
      appleIcons.forEach(link=>{if(!useCustomH2Identity||!link.href.includes("/h2-browser-identity/"))link.href=h2AppleIcon;});
      favicons.forEach(link=>{if(!useCustomH2Identity||!link.href.includes("/h2-browser-identity/"))link.href=link.sizes.value==="16x16"?h2Favicon16:h2Favicon32;});
    }
    document.title = "H2 COLOMBIANO";
  }, [isAdminRoute, isCartoesRoute, isH2AdsRoute, isLocadoraBrandRoute, isSimilarityRoute,useCustomH2Identity,identityQuery.data?.favicon,identityQuery.data?.pwa]);

  // Endereço administrativo canônico; links antigos preservam query e hash.
  if (isGeradorChassiRoute && location !== CHASSIS_ADMIN_PATH) {
    const suffix = typeof window !== "undefined" ? `${window.location.search}${window.location.hash}` : "";
    return <Redirect to={`${CHASSIS_ADMIN_PATH}${suffix}`} />;
  }

  // Redirect de rotas com maiúsculas para minúsculas (DEVE ficar após todos os hooks)
  if (location !== location.toLowerCase() && !isAdminRoute && !isJacareRoute) {
    return <Redirect to={location.toLowerCase()} />;
  }

  if (isAdminRoute || isH2AdsRoute || isSimilarityRoute) {
    return (
      <>
        <div className="min-h-screen pb-24 sm:pb-0">
          <Router />
        </div>
        {(isAdminRoute || isSimilarityRoute) && location.split(/[?#]/, 1)[0] !== "/admin/login" && <AdminPWABanner />}
      </>
    );
  }

  // Links individuais por token são públicos e não passam por login, senha,
  // liberação de rota do cliente ou manutenção do acesso geral ao site.
  if (isDirectPublicTokenRoute) {
    return <Router />;
  }

  // 🔧 MODO MANUTENÇÃO — bloqueia as demais rotas públicas
  if (MAINTENANCE_MODE) {
    return <MaintenancePage />;
  }

  // Em qualquer página pública, nunca renderize o conteúdo real antes de saber
  // o estado do manifesto. Assim não existe flash da vitrine, login ou outra rota.
  if (maintenancePublicScope && maintenanceManifestQuery.isLoading) {
    return <div className="min-h-screen bg-[#040714]" aria-hidden="true" />;
  }

  // Manifesto ativo = bloqueio global de todas as páginas públicas.
  // Admin e H2 Ads continuam fora deste gate para permitir controle operacional.
  if (showMaintenanceManifest && maintenanceManifest) {
    return <MaintenanceManifestGate config={maintenanceManifest} />;
  }

  if (registrationWait) return registrationWait;

  // Recreational demo, subject to the existing site gateway and maintenance gate.
  if (isJacareRoute) return <JacareDemo />;

  // Public landing page: keep the service entry routes visible at the root.
  if (location === "/") {
    return <Router />;
  }

  // Rota /vip é pública — vitrine e contratação do plano H2 VIP
  if (isVipRoute) {
    return <Router />;
  }

  // Rota /gastos é pública — sem senha
  if (isGastosRoute) {
    return <Router />;
  }

  // Rota /emprestimo é pública — login inline na própria página
  if (isEmprestimoRoute) {
    return <Router />;
  }

  // Rota /cartoes é pública — sistema de cartões com login próprio
  if (isCartoesRoute) {
    return <Router />;
  }

  // Rota /login é atalho direto para o PasswordGate — mostra a tela bonita com logo, telefone/CPF e CONTINUAR
  if (location === "/recuperarsenha") return <Router />;

  if (isLoginRoute) {
    return (
      <>
        <UnifiedCustomerGate>
          <Router />
        </UnifiedCustomerGate>
        <WarningOverlay />
      </>
    );
  }

  // Acompanhamento continua público; a tela inicial legada foi aposentada.
  // Extrato de indicações: página própria com consulta por sessão de cliente.
  // A tela faz a checagem do cp_token no servidor; o conteúdo não é público.
  if (isReferralsRoute) return <Router />;

  if (isTrackingRoute) {
    return (
      <>
        <Router />
        <WarningOverlay />
      </>
    );
  }

  if (isResellerRoute) {
    return <Router />;
  }

  // Rota /ajuda é pública — página de FAQ para compartilhar pelo WhatsApp
  if (isAjudaRoute) {
    return <Router />;
  }
  // Rotas /app e /app-pro são públicas — páginas de download dos APKs Android
  if (isAppDownloadRoute) {
    return <Router />;
  }
  // Rota /pre-cadastro é pública — formulário de pré-cadastro sem senha
  if (isPreCadastroRoute || isCustomerRegistrationRoute) {
    return <Router />;
  }
  // Rota /consultar-cadastro é pública — consulta de status por CPF
  if (isConsultarCadastroRoute) {
    return <Router />;
  }
  // Rota /atualizarcadastro é pública e possui autenticação própria por telefone e senha.
  if (isAtualizarCadastroRoute) {
    return <Router />;
  }
  // Rota /locadora é o portal isolado do módulo; o próprio portal exige ADM para dados operacionais.
  if (isLocadoraRoute) {
    return <Router />;
  }

  // Rota /video é pública — vídeos tutoriais para clientes
  if (isVideoRoute) {
    return <Router />;
  }

  // Rota /sorteio é pública — não passa pelo PasswordGate do site
  // O próprio Raffle.tsx controla o acesso (livre ou com senha própria do sorteio)
  if (isRaffleRoute || isFotoRoute) {
    return (
      <>
        <Router />
        <WarningOverlay />
      </>
    );
  }

  // Nenhuma rota pública volta a montar a vitrine antiga de quatro cards.
  // Os serviços continuam sob seus próprios gates e o login permanece ativo.
  return (
    <>
      <UnifiedCustomerGate>
        <Router />
      </UnifiedCustomerGate>
      <WarningOverlay />
    </>
  );
}

function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider defaultTheme="dark">
        <TooltipProvider>
          <Toaster />
          <CustomerRouteSecurityMonitor />
          <AppContent />
        </TooltipProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}



export default App;
