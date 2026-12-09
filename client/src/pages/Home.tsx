import { extractFlowRules, applyQuestionFlow } from "@/lib/conditionalQuestionFlow";
import { useAssignedCoupons } from "@/hooks/useAssignedCoupons";
import { AssignedCouponsPanel,giftDiscount } from "@/components/AssignedCouponsPanel";
import { pickAutomaticCoupon } from "@shared/automaticCouponPolicy";
import { applyCouponDiscountToCents, parseBrazilMoneyToCents } from "@shared/vipCheckoutPricing";
import { encodeWhatsappMessage } from "@shared/whatsappMessageText";
import { useAuth } from "@/_core/hooks/useAuth";
import { useRoute } from "wouter";
import { ServicosExtras } from "@/components/ServicosExtras";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MessageCircle, Zap, Phone, Clock, Users, Upload, FileUp, Ticket, Copy, Check, ImageIcon, AlertTriangle, Camera, Car, Loader2, UserCircle, X, KeyRound, ShoppingCart, Trash2, LogOut, HelpCircle, ChevronDown, CalendarDays, CreditCard, Package, Wallet, BarChart3 } from "lucide-react";
import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useVipMembership } from "@/hooks/useVipMembership";
import PaymentTutorial from "@/components/PaymentTutorial";
import VipInstallmentCheckoutBox, { type VipInstallmentCheckoutSelection } from "@/components/VipInstallmentCheckoutBox";
import { ColombiaBot } from "@/components/ColombiaBot";
import { StorefrontProductCard, type StorefrontCatalogItem, type StorefrontWarrantyTier } from "@/components/StorefrontProductCard";
import { StorefrontFilters } from "@/components/StorefrontFilters";
import { getCatalogCategory, catalogCategoryAvailability } from "@/lib/storefrontCategories";
import { QuestionAudioRecorder, type AudioDraft } from "@/components/QuestionAudioRecorder";
import { uploadOrderFileReliably } from "@/lib/reliableOrderUpload";
import { isPersistedOrderResult } from "@shared/orderSubmission";
import { getVehicleModels, getVehicleQuestionKind, VEHICLE_BRANDS, VEHICLE_COLORS, VEHICLE_YEARS } from "@shared/vehicleCatalog";
import { applyVipBenefitToPrice, formatBrazilMoney, parseBrazilMoney } from "@shared/vipPricing";
import { calculateGlobalPromotionPrice, globalPromotionIsActive, globalPromotionOverridesIndividual, globalPromotionPrice } from "@shared/globalPromotion";
import { publicSiteUrl } from "@shared/publicLinks";
import ValidraCartCheckout,{readPendingValidraCart} from "@/components/ValidraCartCheckout";
import type { ValidraCartSelection } from "@shared/validraCartCheckoutFlow";

type Step = "home" | "registration" | "name-select" | "upload" | "pdf-upload" | "questions" | "cadastro" | "success";
type FlowOrigin = "storefront" | "cart" | "legacy";

const BOT_PROGRESS_KEY = 'walk_bot_order_progress';
const BOT_UPLOADED_FILES_KEY = 'walk_bot_uploaded_files';
const POST_ORDER_FLOW_KEY = 'h2_post_order_schedule_flow_v1';
const POST_ORDER_CONFIRMATION_KEY = 'h2_post_order_whatsapp_confirmation_v1';

type PostOrderScheduleDecision = 'choose' | 'now' | 'later' | 'completed';

function scheduleTokenFromUrl(url: string): string {
  try {
    const parsed = new URL(url, window.location.origin);
    const match = parsed.pathname.match(/^\/agendar\/([a-f0-9]{32,64})$/i);
    return match?.[1] || '';
  } catch {
    return '';
  }
}

type CartItem = {
  id: string; // unique key
  product: Product;
  option: ProductOption | null;
  priceModel: OptionPriceModel | null;
  tier: WarrantyTier | null;
};

type ProductQuestion = { id: number; question: string; fieldType: string; options: string | null; isRequired: number; sortOrder: number; helpText?: string | null; audioMinDurationSeconds?: number; audioMaxDurationSeconds?: number; allowAudioRerecord?: number; allowAudioFileUpload?: number; questionPresentation?: 'text' | 'audio'; questionAudioUrl?: string | null; showQuestionTextWithAudio?: number; parentQuestionId: number | null; triggerOption: string | null };
type OptionDocument = { id: number; optionId: number; label: string; exampleImageUrl: string | null; inputSource?: string; sortOrder: number; instruction?: string | null; exampleText?: string | null };
type WarrantyTier = { id: number; optionId: number; warrantyType: string; warrantyValue: number; warrantyLabel: string | null; price: string; originalPrice: string | null; sortOrder: number; isActive: number; };
type OptionPriceModel = { id: number; optionId: number; label: string; price: string; originalPrice: string | null; promoEndsAt?: number | null; sortOrder: number; isActive: number; selectorLabel?: string | null; vipAccessMode?: 'all' | 'benefit' | 'vip_only'; vipDiscountType?: 'percentage' | 'fixed'; vipDiscountValue?: number; vipHighlight?: number; vipHighlightText?: string | null; };

type ProductOption = {
  id: number; label: string; price: string; originalPrice: string | null; type: string | null; sortOrder: number; isActive: number;
  requireProfilePhoto: number; requireCarDocument: number; requireAlvara: number;
  requireCondutaxi: number; requireVehicle2016: number; isPdfOnly: number;
  showYearField: number; docNameMode: string; docCustomName: string | null;
  questions: ProductQuestion[];
  documents: OptionDocument[];
  warrantyTiers?: WarrantyTier[];
  promoEndsAt?: number | null;
  priceModels?: OptionPriceModel[];
  cardBorderColor?: string | null; cardBgColor?: string | null; cardTextColor?: string | null;
  cardButtonColor?: string | null; cardAccentColor?: string | null;
};
type Product = {
  id: number; name: string; description: string | null; iconUrl: string | null;
  buttonText: string; isActive: number; sortOrder: number;
  requireProfilePhoto: number; requireCarDocument: number; requireAlvara: number;
  requireCondutaxi: number; requireVehicle2016: number; isPdfOnly: number; showYearField: number;
  cardColor: string | null; cardBgColor: string | null; cardTextColor: string | null; cardBtnColor: string | null;
  resellerDiscount?: string | null; // % de desconto para revendedores por produto
  deliveryDays?: string | null;
  options: ProductOption[];
};

// ── Componente PromoCard com cronômetro decrescente ────────────────────────
function useCountdown(endsAt: number | null | undefined) {
  const [remaining, setRemaining] = useState<number>(() =>
    endsAt ? Math.max(0, endsAt - Date.now()) : -1
  );
  useEffect(() => {
    if (!endsAt) return;
    const tick = () => setRemaining(Math.max(0, endsAt - Date.now()));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [endsAt]);
  return remaining;
}

function PromoCard({
  product, option, onSelect, onExpire
}: {
  product: Product;
  option: ProductOption;
  onSelect: () => void;
  onExpire?: () => void;
}) {
  const remaining = useCountdown(option.promoEndsAt);
  const hasTimer = !!option.promoEndsAt;
  const expired = hasTimer && remaining === 0;
  const urgent = hasTimer && remaining > 0 && remaining < 3600_000; // < 1h

  const hh = Math.floor(remaining / 3600_000);
  const mm = Math.floor((remaining % 3600_000) / 60_000);
  const ss = Math.floor((remaining % 60_000) / 1000);
  const pad = (n: number) => String(n).padStart(2, '0');

  useEffect(() => {
    if (expired && onExpire) onExpire();
  }, [expired, onExpire]);

  if (expired) return null;

  return (
    <button
      onClick={onSelect}
      className="group relative flex flex-col overflow-hidden rounded-2xl border transition-all duration-200 active:scale-[0.97] text-left w-full"
      style={{
        background: 'linear-gradient(135deg, rgba(15,15,30,0.95) 0%, rgba(25,10,10,0.95) 100%)',
        borderColor: urgent ? 'rgba(239,68,68,0.7)' : 'rgba(249,115,22,0.5)',
        boxShadow: urgent
          ? '0 0 20px rgba(239,68,68,0.3), inset 0 1px 0 rgba(239,68,68,0.1)'
          : '0 0 16px rgba(249,115,22,0.2), inset 0 1px 0 rgba(249,115,22,0.08)',
      }}
    >
      {/* Faixa de desconto */}
      {option.originalPrice && option.originalPrice.trim() !== '' && (() => {
        const orig = parseFloat(option.originalPrice!.replace(/[^0-9,]/g, '').replace(',', '.'));
        const curr = parseFloat(option.price.replace(/[^0-9,]/g, '').replace(',', '.'));
        const pct = orig > 0 && curr > 0 ? Math.round((1 - curr / orig) * 100) : 0;
        return pct > 0 ? (
          <div className="absolute top-3 right-3 z-10">
            <span className="bg-gradient-to-r from-red-500 to-orange-500 text-white text-xs font-black px-2.5 py-1 rounded-full shadow-lg">
              -{pct}% OFF
            </span>
          </div>
        ) : null;
      })()}

      {/* Cabeçalho do card */}
      <div className="flex items-center gap-3 px-4 pt-4 pb-3">
        {product.iconUrl
          ? <img src={product.iconUrl} alt={product.name} className="w-10 h-10 rounded-xl flex-shrink-0 object-cover" />
          : <div className="w-10 h-10 rounded-xl bg-orange-500/20 flex items-center justify-center flex-shrink-0">
              <span className="text-orange-400 text-lg">🔥</span>
            </div>
        }
        <div className="flex-1 min-w-0">
          <p className="text-orange-400 font-black text-[11px] uppercase tracking-widest truncate">{product.name}</p>
          <p className="text-white font-bold text-sm leading-tight truncate group-hover:text-orange-200 transition-colors">{option.label}</p>
        </div>
      </div>

      {/* Preços */}
      <div className="px-4 pb-3 flex items-baseline gap-2">
        <span
          className="text-white/50 text-sm font-medium"
          style={{ textDecoration: 'line-through', textDecorationColor: '#ef4444', textDecorationThickness: '2px' }}
        >
          {option.originalPrice}
        </span>
        <span className="text-green-400 font-black text-xl">{option.price}</span>
      </div>

      {/* Cronômetro */}
      {hasTimer && (
        <div
          className="mx-4 mb-4 rounded-xl px-3 py-2.5 flex items-center gap-2"
          style={{
            background: urgent
              ? 'linear-gradient(135deg, rgba(239,68,68,0.2), rgba(239,68,68,0.1))'
              : 'linear-gradient(135deg, rgba(249,115,22,0.15), rgba(249,115,22,0.08))',
            border: `1px solid ${urgent ? 'rgba(239,68,68,0.4)' : 'rgba(249,115,22,0.3)'}`,
          }}
        >
          <span className={`text-lg ${urgent ? 'animate-pulse' : ''}`}>⏰</span>
          <div className="flex-1">
            <p className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: urgent ? '#fca5a5' : '#fdba74' }}>
              {urgent ? '⚠️ Últimas horas!' : 'Promoção encerra em'}
            </p>
            <div className="flex items-center gap-1 mt-0.5">
              {[{ v: hh, l: 'h' }, { v: mm, l: 'm' }, { v: ss, l: 's' }].map(({ v, l }, i) => (
                <span key={l} className="flex items-center gap-0.5">
                  <span
                    className="font-black text-base tabular-nums"
                    style={{ color: urgent ? '#ef4444' : '#f97316' }}
                  >
                    {pad(v)}
                  </span>
                  <span className="text-[10px] font-bold" style={{ color: urgent ? '#fca5a5' : '#fdba74' }}>{l}</span>
                  {i < 2 && <span className="text-white/30 mx-0.5">:</span>}
                </span>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Botão CTA */}
      <div className="px-4 pb-4">
        <div
          className="w-full py-2.5 rounded-xl text-center text-sm font-black tracking-wide transition-all duration-200 group-hover:brightness-110"
          style={{
            background: urgent
              ? 'linear-gradient(135deg, #ef4444, #dc2626)'
              : 'linear-gradient(135deg, #f97316, #ea580c)',
            color: '#fff',
            boxShadow: urgent ? '0 4px 14px rgba(239,68,68,0.4)' : '0 4px 14px rgba(249,115,22,0.4)',
          }}
        >
          APROVEITAR OFERTA →
        </div>
      </div>
    </button>
  );
}

// Compartilhado entre a validacao antes de finalizar e a arvore de perguntas.
// Deve existir fora do bloco JSX para nao gerar ReferenceError no envio.
const normalizeConditionalValue = (value: string | null | undefined) =>
  String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLocaleUpperCase('pt-BR');

export default function Home() {
  let { user, loading, error, isAuthenticated, logout } = useAuth();

  // Detectar slug do revendedor na URL (/r/:slug)
  const [matchReseller, resellerParams] = useRoute("/r/:slug");
  const [matchBot] = useRoute("/bot");
  const resellerSlug = matchReseller ? (resellerParams as { slug: string }).slug : null;

  // Salvar slug do revendedor no localStorage para persistir durante o fluxo
  useEffect(() => {
    if (resellerSlug) {
      localStorage.setItem('walk_reseller_slug', resellerSlug);
    }
  }, [resellerSlug]);

  const activeResellerSlug = resellerSlug ||
    (typeof window !== 'undefined' ? localStorage.getItem('walk_reseller_slug') || null : null);

  // Buscar dados do revendedor e seus preços
  const { data: resellerData } = trpc.resellers.getBySlug.useQuery(
    { slug: activeResellerSlug! },
    { enabled: !!activeResellerSlug }
  );
  const { data: resellerPrices = [] } = trpc.resellers.getPricesBySlug.useQuery(
    { slug: activeResellerSlug! },
    { enabled: !!activeResellerSlug }
  );

  // Mapa optionId -> salePrice do revendedor
  const resellerPriceMap = useMemo(() => {
    const map: Record<number, string> = {};
    resellerPrices.forEach((p: { optionId: number; salePrice: string }) => {
      if (p.salePrice) map[p.optionId] = p.salePrice;
    });
    return map;
  }, [resellerPrices]);

  // Buscar dados dinâmicos.
  // Mantém o contrato completo já usado por cards, carrinho e checkout, mas evita
  // recarregar a árvore inteira de produtos enquanto a aba não está em uso.
  const { data: rawProducts, isError: productsLoadFailed } = trpc.products.listActive.useQuery(undefined, {
    staleTime: 30_000,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });
  const baseProducts = rawProducts as unknown as Product[] | undefined;
  const optionIds = useMemo(() => (baseProducts || []).flatMap(product => product.options.map(option => option.id)), [baseProducts]);
  const { data: activeOptionPriceModels = [], isSuccess: optionPriceModelsReady, isError: optionPriceModelsFailed } = trpc.optionPriceModels.listActive.useQuery(
    { optionIds },
    {
      enabled: optionIds.length > 0,
      staleTime: 0,
      refetchInterval: 10_000,
      refetchIntervalInBackground: false,
      refetchOnWindowFocus: true,
      refetchOnReconnect: true,
    }
  );
  const products = useMemo(() => {
    if (!baseProducts) return undefined;
    const byOption = new Map<number, OptionPriceModel[]>();
    (activeOptionPriceModels as OptionPriceModel[]).forEach(model => {
      const list = byOption.get(model.optionId) || [];
      list.push(model);
      byOption.set(model.optionId, list);
    });
    return baseProducts.map(product => ({
      ...product,
      options: product.options.map(option => ({ ...option, priceModels: byOption.get(option.id) || [] })),
    }));
  }, [baseProducts, activeOptionPriceModels]);
  // O ColombiaBot só começa após produtos E modelos de preço chegarem.
  // Isso não altera a vitrine normal: evita montar o robô com priceModels: [] provisório.
  const botCatalogReady = Boolean(baseProducts && (optionIds.length === 0 || optionPriceModelsReady));
  const botCatalogError = productsLoadFailed || (optionIds.length > 0 && optionPriceModelsFailed);
  const { data: settings } = trpc.settings.getAll.useQuery();
  const { data: globalPromotion } = trpc.globalPromotion.get.useQuery(undefined, { refetchOnWindowFocus: true, refetchInterval: 15000 });
  const [promotionNowMs, setPromotionNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!globalPromotion?.active || !globalPromotion?.schedule) return;
    const timer = window.setInterval(() => setPromotionNowMs(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, [globalPromotion?.active, globalPromotion?.schedule]);
  const sitePromoActive = globalPromotionIsActive(globalPromotion, promotionNowMs);
  const sitePromoOverrides = globalPromotionOverridesIndividual(globalPromotion, promotionNowMs);
  const botEnabled = Boolean(settings && settings.bot_assistant_enabled !== '0');
  const { data: activePix } = trpc.pix.getActive.useQuery();
  const checkoutProvider = trpc.pix.checkoutProvider.useQuery(undefined,{refetchOnWindowFocus:true,refetchInterval:15000,retry:false});
  const [validraPayment, setValidraPayment] = useState<{ externalId: string; status: string; amount: string; pixCopyPaste: string | null; qrCodePngBase64: string | null; expiresAt: string | null } | null>(null);
  const { data: faqData } = trpc.faq.getPublic.useQuery();

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitProgress, setSubmitProgress] = useState('');
  const [submitFailure, setSubmitFailure] = useState('');
  const [showFaqModal, setShowFaqModal] = useState(false);
  const [faqOpenIndex, setFaqOpenIndex] = useState<number | null>(null);
  const [whatsappClicked, setWhatsappClicked] = useState(false);
  const [step, setStep] = useState<Step>("home");
  // Se acessou via /bot, abrir o bot diretamente (sem tela de escolha)
  // Não inicializar como true aqui — products ainda não carregou
  // Será aberto via useEffect quando products estiver pronto
  const [showColombiaBot, setShowColombiaBot] = useState(false);
  // Tela de escolha manifesto: mostrar quando bot está ativo e cliente está logado
  // Não mostrar tela de escolha se já veio direto pelo /bot
  // Não mostrar tela de escolha se há progresso salvo válido (cliente voltou no meio de um pedido)
  const [showBotChoice, setShowBotChoice] = useState(() => {
    if (matchBot) return false; // /bot já abre o bot diretamente
    if (!localStorage.getItem('cp_token')) return false;
    // Verificar se há progresso salvo válido (menos de 24h)
    try {
      const botRaw = localStorage.getItem(BOT_PROGRESS_KEY);
      if (botRaw) return false; // Rascunho do Bot é retomado somente dentro do Bot.
      const raw = localStorage.getItem('walk_order_progress');
      if (raw) {
        const saved = JSON.parse(raw);
        if (saved?.fromBot) return false; // Compatibilidade: o efeito abaixo migra o rascunho antigo para o Bot.
        if (saved?.savedAt && Date.now() - saved.savedAt < 24 * 60 * 60 * 1000 && saved.productId) {
          return false; // Tem progresso manual salvo — não mostrar a escolha inicial.
        }
      }
    } catch {}
    return true;
  });
  const [selectedOption, setSelectedOption] = useState<ProductOption | null>(null);
  const [selectedPriceModel, setSelectedPriceModel] = useState<OptionPriceModel | null>(null);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [selectedTier, setSelectedTier] = useState<WarrantyTier | null>(null);
  const [vipInstallmentSelection, setVipInstallmentSelection] = useState<VipInstallmentCheckoutSelection>({ mode: "cash", installmentCount: 2, frequency: "monthly", quote: null });
  const vipCheckoutTokenRef = useRef("");
  const vipPendingRegistrationIdRef = useRef<number | null>(null);

  const [catalogSearch, setCatalogSearch] = useState("");
  const [catalogCategory, setCatalogCategory] = useState<string>("Todos");
  const [flowOrigin, setFlowOrigin] = useState<FlowOrigin>("legacy");
  const storefrontScrollRef = useRef(0);

  const [profilePhoto, setProfilePhoto] = useState<File | null>(null);
  const [profilePhotoPreview, setProfilePhotoPreview] = useState<string | null>(null);
  const [carDocument, setCarDocument] = useState<File | null>(null);
  const [carDocumentYear, setCarDocumentYear] = useState("");
  const [alvaraFile, setAlvaraFile] = useState<File | null>(null);
  const [condutaxiFile, setCondutaxiFile] = useState<File | null>(null);
  // Documentos dinâmicos: mapa de docId -> File
  const [docFiles, setDocFiles] = useState<Record<number, File>>({});
  // Previews de documentos dinâmicos (objectURL para imagens)
  const [docFilePreviews, setDocFilePreviews] = useState<Record<number, string>>({});
  const [showDocPhotoPreview, setShowDocPhotoPreview] = useState<number | null>(null);
  const [clientName, setClientName] = useState("");
  const [clientPhone, setClientPhone] = useState("");
  const [clientCity, setClientCity] = useState("");
  const [clientEmail, setClientEmail] = useState("");
  const [cadastroSubStep, setCadastroSubStep] = useState<"dados" | "resumo" | "pagamento">("dados");
  const [successMessage, setSuccessMessage] = useState("");
  const [referrerName, setReferrerName] = useState("");
  const [referrerPhone, setReferrerPhone] = useState("");
  const [bypassCode, setBypassCode] = useState("");
  const [referrerValidationStatus, setReferrerValidationStatus] = useState<{ valid: boolean; name?: string } | null>(null);
  const [couponCode, setCouponCode] = useState("");
  const automaticCouponRef=useRef<string|null>(null);
  const [couponValid, setCouponValid] = useState<boolean | null>(null);
  const [couponDiscount, setCouponDiscount] = useState<{ type: string; value: number; productId?: number | null; optionId?: number | null } | null>(null);
  const [thirdPartyName, setThirdPartyName] = useState(""); // nome do cliente final (revendedor)
  const [thirdPartyPhone, setThirdPartyPhone] = useState(""); // telefone do cliente final (revendedor)
  const [isValidatingCoupon, setIsValidatingCoupon] = useState(false);
  const [couponMessage, setCouponMessage] = useState("");
  const [paymentProof, setPaymentProof] = useState<File | null>(null);
  const [paymentProofPreview, setPaymentProofPreview] = useState<string | null>(null);
  const [paymentProofUploadState, setPaymentProofUploadState] = useState<'idle' | 'preparing' | 'uploading' | 'uploaded' | 'failed'>('idle');
  const [paymentProofUploadError, setPaymentProofUploadError] = useState('');
  const paymentProofUploadRequestRef = useRef(0);
  const paymentProofUploadBusyRef = useRef(false);
  const [pixCopied, setPixCopied] = useState(false);
  const [showExamplePhoto, setShowExamplePhoto] = useState(false);
  const [questionAnswers, setQuestionAnswers] = useState<Record<number, string>>({});
  const [questionAudioAnswers, setQuestionAudioAnswers] = useState<Record<number, AudioDraft>>({});
  const [questionAudioFlowId, setQuestionAudioFlowId] = useState(() => {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
    const hex = () => Math.floor(Math.random() * 16).toString(16);
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, char => char === 'x' ? hex() : ((Math.floor(Math.random() * 4) + 8).toString(16)));
  });
  const [blockedByQuestion, setBlockedByQuestion] = useState<{ question: string; answer: string } | null>(null);
  const submitLockRef = useRef(false);
  const questionRefs = useRef<Record<number, HTMLDivElement | null>>({});

  // URLs de arquivos já salvos no servidor (restaurados ao retomar progresso)
  // Permite pular re-upload e validação quando o arquivo já existe no banco
  const [restoredFileUrls, setRestoredFileUrls] = useState<{
    profilePhoto?: string;
    carDocument?: string;
    paymentProof?: string;
    alvara?: string;
    condutaxi?: string;
    dynamicDocs: Record<number, string>; // docId -> url
  }>({ dynamicDocs: {} });

  // ===== DADOS DO PEDIDO FINALIZADO (para mensagem WhatsApp) =====
  const [automaticScheduleLinks, setAutomaticScheduleLinks] = useState<string[]>([]);
  const [postOrderScheduleDecision, setPostOrderScheduleDecision] = useState<PostOrderScheduleDecision>('completed');
  const [submittedOrderData, setSubmittedOrderData] = useState<{
    cartItems: Array<{ service: string; nameOption: string; price: string; answers?: Array<{ question: string; answer: string }> }>;
    answers: Array<{ question: string; answer: string }>;
    docs: Array<{ label: string; url: string }>;
    totalValue: string;
    referrerName: string;
    referrerPhone: string;
    clientName: string;
    clientPhone: string;
    clientCity: string;
    profilePhotoUrl?: string;
  } | null>(null);

  // A tela pós-pedido existe apenas na navegação atual.
  // Atualizar a página ou voltar ao site nunca deve prender o cliente novamente nela.
  useEffect(() => {
    try { sessionStorage.removeItem(POST_ORDER_CONFIRMATION_KEY); } catch {}
    try {
      const raw = sessionStorage.getItem(POST_ORDER_FLOW_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (saved?.completed === true) sessionStorage.removeItem(POST_ORDER_FLOW_KEY);
    } catch {
      try { sessionStorage.removeItem(POST_ORDER_FLOW_KEY); } catch {}
    }
  }, []);

  // ===== PROPAGANDA OBRIGATÓRIA =====
  const [adVisible, setAdVisible] = useState(false);
  const [adProgress, setAdProgress] = useState(0);
  const [adCanClose, setAdCanClose] = useState(false);
  const [adCampaign, setAdCampaign] = useState<any>(null);
  const adSessionKey = useMemo(() => {
    const k = sessionStorage.getItem('walk_ad_session_key') || Math.random().toString(36).slice(2);
    sessionStorage.setItem('walk_ad_session_key', k);
    return k;
  }, []);
  const { data: adData } = trpc.adCampaigns.checkForPage.useQuery(
    { page: 'pedidos', sessionKey: adSessionKey },
    { staleTime: Infinity }
  );
  // Abrir bot automaticamente quando rota é /bot e products já carregou
  const [botAutoOpened, setBotAutoOpened] = useState(false);
  useEffect(() => {
    if (matchBot && botEnabled && products && products.length > 0 && !botAutoOpened) {
      setBotAutoOpened(true);
      setShowColombiaBot(true);
    }
  }, [matchBot, botEnabled, products, botAutoOpened]);

  useEffect(() => {
    if (adData?.campaign) {
      setAdCampaign(adData.campaign);
      setAdProgress(0);
      setAdCanClose(false);
      setAdVisible(true);
    }
  }, [adData?.campaign?.id]);
  useEffect(() => {
    if (!adVisible || !adCampaign || adCampaign.type !== 'image') return;
    const total = (adCampaign.requiredSeconds || 20) * 1000;
    const interval = 100;
    let elapsed = 0;
    const timer = setInterval(() => {
      elapsed += interval;
      const pct = Math.min(100, Math.round((elapsed / total) * 100));
      setAdProgress(pct);
      if (pct >= 100) { setAdCanClose(true); clearInterval(timer); }
    }, interval);
    return () => clearInterval(timer);
  }, [adVisible, adCampaign?.id]);

  // ===== INDICAÇÃO PÓS-PEDIDO =====
  // Só mostra o formulário de indicação se o cliente era NOVO no momento do pedido
  const [isNewCustomerOrder, setIsNewCustomerOrder] = useState(false);
  const [postOrderReferralStep, setPostOrderReferralStep] = useState<'question' | 'form' | 'done'>('question');
  const [postOrderReferralPhone, setPostOrderReferralPhone] = useState('');
  const [postOrderReferralName, setPostOrderReferralName] = useState('');
  const [postOrderReferralError, setPostOrderReferralError] = useState('');
  const [postOrderReferralSaving, setPostOrderReferralSaving] = useState(false);
  const [highlightedAnswer, setHighlightedAnswer] = useState<{ qId: number; label: string } | null>(null);
  const [currentQuestionIndex, setCurrentQuestionIndex] = useState(0);
  const [questionFlowEndMessage, setQuestionFlowEndMessage] = useState<string | null>(null);


  // Mantém produto/opção selecionados sincronizados com o catálogo mais recente.
  // Evita usar regras antigas após o ADM alterar perguntas/fluxos em outra aba.
  useEffect(() => {
    if (!products || !selectedProduct) return;
    const freshProduct = products.find(product => product.id === selectedProduct.id);
    if (!freshProduct) return;

    if (freshProduct !== selectedProduct) {
      setSelectedProduct(freshProduct);
    }

    if (selectedOption) {
      const freshOption = freshProduct.options.find(option => option.id === selectedOption.id) || null;
      if (freshOption && freshOption !== selectedOption) {
        setSelectedOption(freshOption);
      }
    }
  }, [products, selectedProduct?.id, selectedOption?.id]);

  // ===== RETOMADA DE PROGRESSO =====
  const PROGRESS_KEY = 'walk_order_progress';
  const UPLOADED_FILES_KEY = 'walk_uploaded_files';
  const [showResumeModal, setShowResumeModal] = useState(false);
  const [savedProgressLabel, setSavedProgressLabel] = useState('');

  // Helper: salvar URL de arquivo uploaded no localStorage
  const saveUploadedFileUrl = (key: string, url: string, mimeType?: string) => {
    try {
      const raw = localStorage.getItem(UPLOADED_FILES_KEY);
      const data = raw ? JSON.parse(raw) : {};
      data[key] = { url, mimeType: mimeType || 'image/jpeg', savedAt: Date.now() };
      localStorage.setItem(UPLOADED_FILES_KEY, JSON.stringify(data));
    } catch {}
  };
  const removeUploadedFileUrl = (key: string) => {
    try {
      const raw = localStorage.getItem(UPLOADED_FILES_KEY);
      if (!raw) return;
      const data = JSON.parse(raw);
      delete data[key];
      localStorage.setItem(UPLOADED_FILES_KEY, JSON.stringify(data));
    } catch {}
  };
  const getUploadedFiles = (): Record<string, { url: string; mimeType: string }> => {
    try {
      const raw = localStorage.getItem(UPLOADED_FILES_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch { return {}; }
  };

  const persistVipInstallmentRecovery = (registrationId: number | null, checkoutToken?: string) => {
    if (checkoutToken) vipCheckoutTokenRef.current = checkoutToken;
    vipPendingRegistrationIdRef.current = registrationId;
    try {
      const raw = localStorage.getItem(PROGRESS_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      saved.vipInstallment = {
        mode: 'vip_installment',
        installmentCount: vipInstallmentSelection.installmentCount,
        frequency: vipInstallmentSelection.frequency,
        checkoutToken: vipCheckoutTokenRef.current || null,
        pendingRegistrationId: registrationId,
      };
      saved.savedAt = Date.now();
      localStorage.setItem(PROGRESS_KEY, JSON.stringify(saved));
    } catch {}
  };

  // Quando o step vai para 'success' e o cliente NÃO é novo, pular o formulário de indicação
  useEffect(() => {
    // A indicação válida pertence ao cadastro, antes do primeiro pedido. Depois de
    // enviar o pedido ela não pode ser criada nem alterada, para proteger a comissão.
    if (step === 'success') setPostOrderReferralStep('done');
  }, [step]);

  // Salvar progresso automaticamente quando step muda (exceto home e success)
  useEffect(() => {
    if (step === 'home' || step === 'success') {
      // Limpar progresso ao voltar para home ou concluir pedido
      if (step === 'success') { localStorage.removeItem(PROGRESS_KEY); localStorage.removeItem(UPLOADED_FILES_KEY); }
      return;
    }
    if (!selectedProduct) return;
    const progress = {
      step,
      productId: selectedProduct.id,
      optionId: selectedOption?.id ?? null,
      priceModelId: selectedPriceModel?.id ?? null,
      questionAnswers,
      questionAudioAnswers,
      questionAudioFlowId,
      clientName,
      clientPhone,
      clientCity,
      clientEmail,
      couponCode,
      carDocumentYear,
      cadastroSubStep,
      flowOrigin,
      vipInstallment: vipInstallmentSelection.mode === 'vip_installment' ? {
        mode: 'vip_installment',
        installmentCount: vipInstallmentSelection.installmentCount,
        frequency: vipInstallmentSelection.frequency,
        checkoutToken: vipCheckoutTokenRef.current || null,
        pendingRegistrationId: vipPendingRegistrationIdRef.current,
      } : null,
      storefrontScrollY: storefrontScrollRef.current,
      savedAt: Date.now(),
    };
    // Evitar stringify e escrita síncrona a cada tecla; manter flush ao desmontar/trocar etapa.
    const timer = window.setTimeout(() => {
      try { localStorage.setItem(PROGRESS_KEY, JSON.stringify(progress)); } catch {}
    }, 250);
    return () => window.clearTimeout(timer);
  }, [step, selectedProduct, selectedOption, selectedPriceModel, questionAnswers, questionAudioAnswers, questionAudioFlowId, clientName, clientPhone, clientCity, clientEmail, couponCode, carDocumentYear, cadastroSubStep, flowOrigin, vipInstallmentSelection.mode, vipInstallmentSelection.installmentCount, vipInstallmentSelection.frequency]);

  // Cada rascunho é retomado somente no canal onde foi iniciado.
  useEffect(() => {
    if (!products || products.length === 0 || step !== 'home') return;
    try {
      const isFresh = (saved: any) => saved?.savedAt && Date.now() - saved.savedAt <= 24 * 60 * 60 * 1000 && saved.productId;
      const botRaw = localStorage.getItem(BOT_PROGRESS_KEY);
      if (botRaw) {
        const botSaved = JSON.parse(botRaw);
        if (isFresh(botSaved)) {
          if (botEnabled) setShowColombiaBot(true);
          return;
        }
        localStorage.removeItem(BOT_PROGRESS_KEY);
        localStorage.removeItem(BOT_UPLOADED_FILES_KEY);
      }

      const raw = localStorage.getItem(PROGRESS_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      // Compatibilidade com rascunhos do Bot criados antes da separação das chaves.
      if (saved?.fromBot) {
        if (isFresh(saved)) {
          localStorage.setItem(BOT_PROGRESS_KEY, raw);
          const legacyFiles = localStorage.getItem(UPLOADED_FILES_KEY);
          if (legacyFiles) localStorage.setItem(BOT_UPLOADED_FILES_KEY, legacyFiles);
          if (botEnabled) setShowColombiaBot(true);
        }
        localStorage.removeItem(PROGRESS_KEY);
        localStorage.removeItem(UPLOADED_FILES_KEY);
        return;
      }
      if (!isFresh(saved)) {
        localStorage.removeItem(PROGRESS_KEY);
        localStorage.removeItem(UPLOADED_FILES_KEY);
        return;
      }
      const prod = products.find((p: Product) => p.id === saved.productId);
      if (!prod) { localStorage.removeItem(PROGRESS_KEY); return; }
      setSavedProgressLabel(prod.name + (saved.optionId ? ` — ${prod.options.find((o: ProductOption) => o.id === saved.optionId)?.label || ''}` : ''));
      setShowResumeModal(true);
    } catch {}
  }, [products, step, botEnabled]);

  // Scroll automático para a próxima pergunta após selecionar uma opção
  const scrollToNextQuestion = (currentQuestionId: number, questions: ProductQuestion[], selectedLabel: string) => {
    // Efeito de destaque visual por 400ms antes de rolar
    setHighlightedAnswer({ qId: currentQuestionId, label: selectedLabel });
    setTimeout(() => setHighlightedAnswer(null), 400);
    const currentIndex = questions.findIndex(q => q.id === currentQuestionId);
    if (currentIndex >= 0 && currentIndex < questions.length - 1) {
      const nextQ = questions[currentIndex + 1];
      setTimeout(() => {
        const el = questionRefs.current[nextQ.id];
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 350);
    }
  };

  // Restaurar progresso salvo
  const trpcUtils = trpc.useUtils();
  const restoreProgress = async () => {
    try {
      const raw = localStorage.getItem(PROGRESS_KEY);
      if (!raw || !products) return;
      const saved = JSON.parse(raw);
      const prod = products.find((p: Product) => p.id === saved.productId);
      if (!prod) return;
      setSelectedProduct(prod);
      if (saved.optionId) {
        const opt = prod.options.find((o: ProductOption) => o.id === saved.optionId);
        if (opt) {
          setSelectedOption(opt);
          if (saved.priceModelId) setSelectedPriceModel(opt.priceModels?.find(model => model.id === saved.priceModelId) || null);
        }
      }
      if (saved.questionAnswers) setQuestionAnswers(saved.questionAnswers);
      if (saved.questionAudioAnswers) setQuestionAudioAnswers(saved.questionAudioAnswers);
      if (saved.questionAudioFlowId) setQuestionAudioFlowId(saved.questionAudioFlowId);
      if (saved.clientName) setClientName(saved.clientName);
      if (saved.clientPhone) setClientPhone(saved.clientPhone);
      if (saved.clientCity) setClientCity(saved.clientCity);
      if (saved.clientEmail) setClientEmail(saved.clientEmail);
      if (saved.couponCode) setCouponCode(saved.couponCode);
      if (saved.carDocumentYear) setCarDocumentYear(saved.carDocumentYear);
      if (saved.cadastroSubStep) setCadastroSubStep(saved.cadastroSubStep);
      const savedVip = saved.vipInstallment;
      if (savedVip?.mode === 'vip_installment') {
        const savedCount = Number(savedVip.installmentCount);
        const savedFrequency = savedVip.frequency === 'daily' || savedVip.frequency === 'weekly' || savedVip.frequency === 'monthly' ? savedVip.frequency : 'monthly';
        const pendingRegistrationId = Number(savedVip.pendingRegistrationId || 0);
        const savedToken = typeof savedVip.checkoutToken === 'string' ? savedVip.checkoutToken : '';
        setVipInstallmentSelection(prev => ({
          ...prev,
          mode: 'vip_installment',
          installmentCount: Number.isInteger(savedCount) && savedCount >= 2 && savedCount <= 120 ? savedCount : 2,
          frequency: savedFrequency,
          quote: null,
        }));
        if (savedToken.length >= 16 && savedToken.length <= 80) {
          vipCheckoutTokenRef.current = savedToken;
          if (pendingRegistrationId > 0) {
            vipPendingRegistrationIdRef.current = pendingRegistrationId;
          } else {
            try {
              const cpToken = localStorage.getItem('cp_token') || '';
              const recovered = cpToken.length >= 32
                ? await recoverVipInstallmentCheckoutMutation.mutateAsync({ cpToken, phone: saved.clientPhone || undefined, checkoutToken: savedToken })
                : null;
              const recoveredId = Number(recovered?.registrationId || 0);
              if (recoveredId > 0) {
                vipPendingRegistrationIdRef.current = recoveredId;
                saved.vipInstallment.pendingRegistrationId = recoveredId;
                localStorage.setItem(PROGRESS_KEY, JSON.stringify(saved));
              } else {
                vipPendingRegistrationIdRef.current = null;
                vipCheckoutTokenRef.current = '';
                if (saved.cadastroSubStep === 'pagamento') setCadastroSubStep('resumo');
              }
            } catch {
              vipPendingRegistrationIdRef.current = null;
              vipCheckoutTokenRef.current = '';
              if (saved.cadastroSubStep === 'pagamento') setCadastroSubStep('resumo');
            }
          }
        } else {
          vipPendingRegistrationIdRef.current = null;
          vipCheckoutTokenRef.current = '';
          if (saved.cadastroSubStep === 'pagamento') setCadastroSubStep('resumo');
        }
      }
      if (saved.flowOrigin === 'storefront' || saved.flowOrigin === 'cart' || saved.flowOrigin === 'legacy') setFlowOrigin(saved.flowOrigin);
      if (typeof saved.storefrontScrollY === 'number') storefrontScrollRef.current = saved.storefrontScrollY;
      setStep(saved.step || 'home');

      // Restaurar URLs de arquivos já uploaded ao S3 (fonte primária: localStorage)
      const uploadedFiles = getUploadedFiles();
      const newRestoredUrls: typeof restoredFileUrls = { dynamicDocs: {} };
      let hasAnyFile = false;

      // Restaurar do localStorage (upload imediato salvo anteriormente)
      if (uploadedFiles.profilePhoto) {
        setProfilePhotoPreview(uploadedFiles.profilePhoto.url);
        newRestoredUrls.profilePhoto = uploadedFiles.profilePhoto.url;
        hasAnyFile = true;
      }
      if (uploadedFiles.paymentProof) {
        const mime = uploadedFiles.paymentProof.mimeType || '';
        setPaymentProofPreview(mime === 'application/pdf' ? 'pdf' : uploadedFiles.paymentProof.url);
        newRestoredUrls.paymentProof = uploadedFiles.paymentProof.url;
        hasAnyFile = true;
      }
      if (uploadedFiles.carDocument) {
        setDocFilePreviews(prev => ({ ...prev, [-1]: uploadedFiles.carDocument.url }));
        newRestoredUrls.carDocument = uploadedFiles.carDocument.url;
        hasAnyFile = true;
      }
      if (uploadedFiles.alvara) {
        newRestoredUrls.alvara = uploadedFiles.alvara.url;
        hasAnyFile = true;
      }
      if (uploadedFiles.condutaxi) {
        newRestoredUrls.condutaxi = uploadedFiles.condutaxi.url;
        hasAnyFile = true;
      }

      // Documentos dinâmicos do localStorage
      if (saved.optionId) {
        const opt = prod.options.find((o: ProductOption) => o.id === saved.optionId);
        if (opt?.documents) {
          const newPreviews: Record<number, string> = {};
          for (const doc of opt.documents as Array<{ id: number; label: string }>) {
            const localKey = `doc_${doc.id}`;
            if (uploadedFiles[localKey]) {
              newPreviews[doc.id] = uploadedFiles[localKey].url;
              newRestoredUrls.dynamicDocs[doc.id] = uploadedFiles[localKey].url;
              hasAnyFile = true;
            }
          }
          if (Object.keys(newPreviews).length > 0) {
            setDocFilePreviews(prev => ({ ...prev, ...newPreviews }));
          }
        }
      }

      // Fallback: buscar no banco (para pedidos que já foram finalizados anteriormente)
      const phone = saved.clientPhone || '';
      if (!hasAnyFile && phone.replace(/\D/g, '').length >= 8) {
        try {
          const clientFiles = await trpcUtils.orderStatus.getClientFiles.fetch({ phone });
          if (clientFiles && clientFiles.length > 0) {
            // Foto de perfil
            const profileFile = clientFiles.find(f =>
              f.label === 'Foto de Perfil' || f.label.toLowerCase().includes('perfil') || f.label.toLowerCase().includes('selfie') || f.label.toLowerCase().includes('foto-perfil')
            );
            if (profileFile && !newRestoredUrls.profilePhoto) {
              setProfilePhotoPreview(profileFile.fileUrl);
              newRestoredUrls.profilePhoto = profileFile.fileUrl;
            }

            // Comprovante PIX
            const proofFile = clientFiles.find(f =>
              f.label === 'Comprovante PIX' || f.label.toLowerCase().includes('comprovante') || f.label.toLowerCase().includes('comprovante-pix')
            );
            if (proofFile && !newRestoredUrls.paymentProof) {
              const mime = proofFile.mimeType || '';
              setPaymentProofPreview(mime === 'application/pdf' ? 'pdf' : proofFile.fileUrl);
              newRestoredUrls.paymentProof = proofFile.fileUrl;
            }

            // Documento do carro
            const carFile = clientFiles.find(f => f.label === 'Documento do Carro' || f.label.toLowerCase().includes('documento-carro'));
            if (carFile && !newRestoredUrls.carDocument) {
              setDocFilePreviews(prev => ({ ...prev, [-1]: carFile.fileUrl }));
              newRestoredUrls.carDocument = carFile.fileUrl;
            }

            // Alvará
            const alvaraFileFound = clientFiles.find(f => f.label.toLowerCase().includes('alvar'));
            if (alvaraFileFound && !newRestoredUrls.alvara) {
              newRestoredUrls.alvara = alvaraFileFound.fileUrl;
            }

            // Condutaxi
            const condutaxiFileFound = clientFiles.find(f => f.label.toLowerCase().includes('condutaxi'));
            if (condutaxiFileFound && !newRestoredUrls.condutaxi) {
              newRestoredUrls.condutaxi = condutaxiFileFound.fileUrl;
            }

            // Documentos dinâmicos (fallback por label flexível)
            if (saved.optionId) {
              const opt = prod.options.find((o: ProductOption) => o.id === saved.optionId);
              if (opt?.documents) {
                const newPreviews: Record<number, string> = {};
                for (const doc of opt.documents as Array<{ id: number; label: string }>) {
                  if (newRestoredUrls.dynamicDocs[doc.id]) continue; // já restaurado do localStorage
                  const docLabelNorm = doc.label.trim().toLowerCase();
                  const found = clientFiles.find(f => {
                    const fLabelNorm = f.label.trim().toLowerCase();
                    return fLabelNorm === docLabelNorm || fLabelNorm.includes(docLabelNorm) || docLabelNorm.includes(fLabelNorm);
                  });
                  if (found) {
                    newPreviews[doc.id] = found.fileUrl;
                    newRestoredUrls.dynamicDocs[doc.id] = found.fileUrl;
                  }
                }
                if (Object.keys(newPreviews).length > 0) {
                  setDocFilePreviews(prev => ({ ...prev, ...newPreviews }));
                }
              }
            }
          }
        } catch {
          // Silencioso — não bloquear o fluxo se a busca falhar
        }
      }

      setRestoredFileUrls(newRestoredUrls);
    } catch {}
    setShowResumeModal(false);
  };

  const handleStartFresh = () => {
    try {
      const raw = localStorage.getItem(PROGRESS_KEY);
      const saved = raw ? JSON.parse(raw) : null;
      if (Number(saved?.vipInstallment?.pendingRegistrationId || 0) > 0) {
        toast.error('Existe um pedido Parcelamento VIP já criado. Retome o pedido para concluir o contrato.');
        void restoreProgress();
        return;
      }
    } catch {}
    localStorage.removeItem(PROGRESS_KEY);
    localStorage.removeItem(UPLOADED_FILES_KEY);
    setShowResumeModal(false);
  };

  // ===== CARRINHO =====
  const [cart, setCart] = useState<CartItem[]>([]);
  const [showCart, setShowCart] = useState(false);
  const [validraCartModal,setValidraCartModal]=useState<ValidraCartSelection[]|null>(null);
  const [validraInitialCoupon,setValidraInitialCoupon]=useState("");
  const [cartPendingProduct, setCartPendingProduct] = useState<Product | null>(null);

  const addToCart = (product: Product, option: ProductOption | null, priceModel: OptionPriceModel | null = null, tier: WarrantyTier | null = null) => {
    const id = `${product.id}-${option?.id ?? 'none'}-${priceModel?.id ?? 'base'}-${Date.now()}`;
    setCart(prev => [...prev, { id, product, option, priceModel, tier }]);
    toast.success(`"${product.name}" adicionado ao carrinho!`);
    setShowCart(true);
  };

  const removeFromCart = (id: string) => {
    setCart(prev => prev.filter(item => item.id !== id));
  };

  const handleAddToCartClick = (product: Product) => {
    if (product.options.filter(o => o.isActive === 1).length > 0) {
      // Precisa escolher opção — abre o seletor de opção mas no modo carrinho
      setCartPendingProduct(product);
    } else {
      addToCart(product, null);
    }
  };

  const handleCartOptionSelect = (option: ProductOption) => {
    if (cartPendingProduct) {
      addToCart(cartPendingProduct, option);
      setCartPendingProduct(null);
    }
  };

  const startCartCheckout = () => {
    if (cart.length === 0) return;
    setValidraInitialCoupon("");
    if(customerSessionToken.length>=32&&clientPhoneFromSession&&readPendingValidraCart(clientPhoneFromSession)){
      setShowCart(false);setValidraCartModal([]);return;
    }
    if(checkoutProvider.data?.cartReady&&checkoutProvider.data.provider==="validrapay"&&!checkoutProvider.isError){
      if(customerSessionToken.length<32||!clientPhoneFromSession){toast.error("Faça login novamente antes de pagar.");return;}
      if(cart.some(item=>!item.option)){toast.error("Selecione uma opção para cada item do carrinho.");return;}
      setShowCart(false);setValidraCartModal(cart.map(item=>({productId:item.product.id,optionId:item.option!.id,
        priceModelId:item.priceModel?.id||undefined,warrantyTierId:item.tier?.id||undefined})));return;
    }
    setFlowOrigin('cart');
    // Usa o primeiro item do carrinho para iniciar o fluxo
    const first = cart[0];
    setSelectedProduct(first.product);
    setSelectedOption(first.option);
    setSelectedPriceModel(first.priceModel);
    setSelectedTier(first.tier);
    // Limpar uploads anteriores
    localStorage.removeItem(UPLOADED_FILES_KEY);
    setDocFiles({});
    setProfilePhoto(null); setProfilePhotoPreview(null);
    setCarDocument(null); setCarDocumentYear('');
    setAlvaraFile(null); setCondutaxiFile(null);
    setQuestionAnswers({});
    setShowCart(false);
    // Seguir o mesmo fluxo de etapas que handleOptionSelection
    const option = first.option;
    const product = first.product;
    const optType = option?.type?.toLowerCase();
    if (optType === 'pdf-only' || optType === 'pdf' || option?.isPdfOnly === 1) {
      setStep('pdf-upload');
    } else if (needsFileUpload(product, option)) {
      setStep('upload');
    } else if (option?.questions && option.questions.length > 0) {
      setQuestionFlowEndMessage(null); setStep('questions'); setCurrentQuestionIndex(0);
    } else {
      setStep('cadastro');
      setCadastroSubStep('dados');
    }
  };

  // ===== SORTEIO =====
  const { data: activeRaffle } = trpc.raffles.active.useQuery();
  const { data: raffleResult } = trpc.raffles.result.useQuery();
  const { data: raffleEntries } = trpc.raffles.entries.useQuery(
    { raffleId: activeRaffle?.id ?? 0 },
    { enabled: !!activeRaffle, refetchInterval: 10000 }
  );
  const clientPhoneForRaffle = typeof window !== 'undefined' ? localStorage.getItem('walk_client_phone') || '' : '';
  const { data: myRaffleEntry } = trpc.raffles.myEntry.useQuery(
    { raffleId: activeRaffle?.id ?? 0, phone: clientPhoneForRaffle },
    { enabled: !!activeRaffle && !!clientPhoneForRaffle }
  );
  const chooseNumberMutation = trpc.raffles.chooseNumber.useMutation();
  const [raffleSelectedNumber, setRaffleSelectedNumber] = useState<number | null>(null);
  const [raffleName, setRaffleName] = useState("");
  const [rafflePhone, setRafflePhone] = useState("");
  const [raffleSubmitting, setRaffleSubmitting] = useState(false);
  const [raffleSubmitted, setRaffleSubmitted] = useState(false);


  const handleRaffleSubmit = async () => {
    if (!activeRaffle || !raffleSelectedNumber) return;
    if (!raffleName.trim()) { toast.error("Informe seu nome"); return; }
    const phoneDigits = rafflePhone.replace(/\D/g, '');
    if (phoneDigits.length !== 11) { toast.error("Telefone deve ter 11 dígitos"); return; }
    setRaffleSubmitting(true);
    try {
      const res = await chooseNumberMutation.mutateAsync({
        raffleId: activeRaffle.id,
        number: raffleSelectedNumber,
        customerName: raffleName.trim(),
        customerPhone: phoneDigits,
      });
      if (res.success) {
        setRaffleSubmitted(true);
        toast.success("Número confirmado com sucesso!");
      } else {
        toast.error(res.error || "Erro ao confirmar número");
      }
    } catch (e: any) {
      toast.error("Erro ao confirmar número");
    } finally {
      setRaffleSubmitting(false);
    }
  };

  // Carregar dados do cliente a partir da sessão (já cadastrado no PasswordGate)
  const clientPhoneFromSession = typeof window !== 'undefined' ? localStorage.getItem('walk_client_phone') || '' : '';
  const customerSessionToken = typeof window !== 'undefined' ? localStorage.getItem('cp_token') || '' : '';
  const assigned=useAssignedCoupons(customerSessionToken,clientPhoneFromSession);
  const [showMyData, setShowMyData] = useState(false);
  const myActiveScheduleQuery = trpc.schedule.getMyActive.useQuery(
    { cpToken: customerSessionToken, phone: clientPhoneFromSession },
    {
      enabled: customerSessionToken.length >= 32 && clientPhoneFromSession.length >= 8,
      retry: false,
      refetchInterval: 30000,
      refetchOnWindowFocus: true,
    }
  );

  // Pedido com agendamento automático deve refletir no botão da vitrine
  // imediatamente, sem esperar o próximo intervalo de atualização.
  useEffect(() => {
    if (automaticScheduleLinks.length === 0) return;
    if (customerSessionToken.length < 32 || clientPhoneFromSession.length < 8) return;
    void myActiveScheduleQuery.refetch();
  }, [
    automaticScheduleLinks,
    customerSessionToken,
    clientPhoneFromSession,
  ]);
  // Controle de acesso por produto
  const allowedProductsQuery = trpc.customers.getAllowedProducts.useQuery(
    { phone: clientPhoneFromSession },
    { enabled: !!clientPhoneFromSession }
  );
  const myProfileQuery = trpc.customers.getMyProfile.useQuery(
    { phone: clientPhoneFromSession },
    { enabled: !!clientPhoneFromSession }
  );
  const customerCheck = trpc.customers.checkByPhone.useQuery(
    { phone: clientPhoneFromSession },
    { enabled: !!clientPhoneFromSession, staleTime: 0, refetchOnWindowFocus: true }
  );
  // Status do pedido do cliente
  const { data: activeBanners = [] } = trpc.banners.listActive.useQuery({ page: 'pedidos' });
  const { data: featureCardsList = [] } = trpc.featureCards.list.useQuery();
  const myStatusQuery = trpc.orderStatus.getMyStatus.useQuery(
    { phone: clientPhoneFromSession },
    { enabled: !!clientPhoneFromSession, refetchInterval: 60000 }
  );

  // Foto protegida
  const { data: _activeProtectedPhotoList } = trpc.protectedPhotos.getActive.useQuery();
  const activeProtectedPhoto = _activeProtectedPhotoList?.[0] ?? null;
  const [protectedPhotoPhone, setProtectedPhotoPhone] = useState("");
  const [protectedPhotoAccess, setProtectedPhotoAccess] = useState<boolean | null>(null);
  const [checkingPhotoAccess, setCheckingPhotoAccess] = useState(false);
  const [protectedPhotoExpanded, setProtectedPhotoExpanded] = useState(false);
  // Se já tem sessão, verificar acesso automaticamente
  const photoAccessQuery = trpc.protectedPhotos.checkAccess.useQuery(
    { phone: clientPhoneFromSession },
    { enabled: !!clientPhoneFromSession && !!activeProtectedPhoto }
  );

  // Busca automática por telefone digitado manualmente no formulário
  const [manualPhoneSearch, setManualPhoneSearch] = useState("");
  const [customerAutoFilled, setCustomerAutoFilled] = useState(false);
  const manualCustomerCheck = trpc.customers.checkByPhone.useQuery(
    { phone: manualPhoneSearch },
    { enabled: manualPhoneSearch.length >= 10 }
  );

  const updateEmailMutation = trpc.customers.updateEmailByPhone.useMutation();
  const updateReferralMutation = trpc.customers.updateReferral.useMutation();
  // Query de desconto de revendedor
  const resellerDiscountQuery = trpc.customers.getResellerDiscount.useQuery(
    { phone: clientPhoneFromSession },
    { enabled: !!clientPhoneFromSession, staleTime: 0 }
  );
  const resellerInfo = resellerDiscountQuery.data;

  useEffect(() => {
    if (customerCheck.data?.exists && customerCheck.data.customer) {
      setClientName(customerCheck.data.customer.name);
      setClientPhone(clientPhoneFromSession);
      setClientCity(customerCheck.data.customer.city || '');
      setClientEmail(customerCheck.data.customer.email || '');
      setReferrerName(customerCheck.data.customer.referredBy || '');
      setReferrerPhone(customerCheck.data.customer.referredByPhone || '');
    } else if (clientPhoneFromSession) {
      setClientPhone(clientPhoneFromSession);
    }
  }, [customerCheck.data, clientPhoneFromSession]);

  // Preencher campos quando cliente é encontrado pelo telefone digitado manualmente
  useEffect(() => {
    if (!manualCustomerCheck.data) return;
    if (manualCustomerCheck.data.exists && manualCustomerCheck.data.customer) {
      const c = manualCustomerCheck.data.customer;
      if (c.name) setClientName(c.name);
      if (c.city) setClientCity(c.city);
      if (c.email) setClientEmail(c.email);
      if (c.referredBy) setReferrerName(c.referredBy);
      setCustomerAutoFilled(true);
    }
  }, [manualCustomerCheck.data]);

  // Configurações dinâmicas do PIX
  const manualCheckoutEnabled = checkoutProvider.data?.manualEnabled === true && !checkoutProvider.isError;
  const PIX_KEY = manualCheckoutEnabled ? (activePix?.pixKey || settings?.pix_key || "11915193551") : "";
  const PIX_NAME = manualCheckoutEnabled ? (activePix?.pixName || settings?.pix_name || "Adiel Cardeal dos Santos") : "";
  const PIX_BANK = manualCheckoutEnabled ? (activePix?.pixBank || settings?.pix_bank || "99Pay") : "";

  const WHATSAPP_NUMBER_RAW = settings?.whatsapp_number || "5511978307371";
  const WHATSAPP_NUMBER = WHATSAPP_NUMBER_RAW.replace(/[^\d+]/g, '');
  const WHATSAPP_DISPLAY = settings?.whatsapp_display || "(11) 97830-7371";

  // Textos dinâmicos
  const HERO_TITLE = settings?.hero_title || '';
  const HERO_SUBTITLE = settings?.hero_subtitle || "";
  const HERO_BUTTON = settings?.hero_button_text || "";
  const SERVICES_TITLE = settings?.services_title || "";
  const SERVICES_SUBTITLE = settings?.services_subtitle || "";
  const FOOTER_TEXT = settings?.footer_text || "";
  const SITE_NAME = settings?.site_name || "WALK AJUDA";
  const SITE_LOGO_URL = settings?.site_logo_url || "";
  const shortcutLabel = (key: string, fallback: string) => settings?.[`home_shortcut_${key}_title`]?.trim() || fallback;
  const shortcutSubtitle = (key: string, fallback: string) => settings?.[`home_shortcut_${key}_subtitle`]?.trim() || fallback;
  const shortcutLogo = (key: string) => settings?.[`home_shortcut_${key}_logo_url`]?.trim() || "";
  const shortcutUrl = (key: string, fallback: string) => {
    const configured = settings?.[`home_shortcut_${key}_url`]?.trim();
    return configured && /^\/[a-z0-9/_?#=&%-]*$/i.test(configured) && !configured.startsWith("//") ? configured : fallback;
  };
  const VIDEO_URL = settings?.video_url || "";
  const [videoError, setVideoError] = useState(false);
  const [videoLoaded, setVideoLoaded] = useState(false);
  // Reset video error when URL changes
  useEffect(() => { setVideoError(false); setVideoLoaded(false); }, [VIDEO_URL]);
  const FEATURE1_TITLE = settings?.feature1_title || "";
  const FEATURE1_DESC = settings?.feature1_desc || "";
  const FEATURE2_TITLE = settings?.feature2_title || "";
  const FEATURE2_DESC = settings?.feature2_desc || "";
  const FEATURE3_TITLE = settings?.feature3_title || "";
  const FEATURE3_DESC = settings?.feature3_desc || "";

  const submitMutation = trpc.uploads.submitFiles.useMutation();
  const validraFrozenSubmission=useRef<Parameters<typeof submitMutation.mutateAsync>[0]|null>(null);
  const submitSingleOrder=async(payload:Parameters<typeof submitMutation.mutateAsync>[0])=>{
    if(!payload.validraAttemptId)return submitMutation.mutateAsync(payload);
    const prior=validraFrozenSubmission.current;
    if(prior?.validraAttemptId===payload.validraAttemptId){
      if(prior.phone!==payload.phone)throw new Error("Cliente da tentativa mudou. Consulte o pagamento antes de continuar.");
      return submitMutation.mutateAsync({...prior,cpToken:payload.cpToken,accessCode:payload.accessCode});
    }
    validraFrozenSubmission.current=payload;
    return submitMutation.mutateAsync(payload);
  };
  const validateCouponMutation = trpc.coupons.validate.useMutation();
  const registerResellerOrderMutation = trpc.resellers.registerOrder.useMutation();
  const addBlockingNoteMutation = trpc.customers.addBlockingNote.useMutation();
  const prepareVipInstallmentCheckoutMutation = trpc.vipInstallments.prepareCheckout.useMutation();
  const finalizeVipInstallmentCheckoutMutation = trpc.vipInstallments.finalizeCheckout.useMutation();
  const recoverVipInstallmentCheckoutMutation = trpc.vipInstallments.recoverCheckout.useMutation();
  const cancelVipInstallmentCheckoutMutation = trpc.vipInstallments.cancelCheckout.useMutation();



  const createVipCheckoutToken = () => {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID().replace(/-/g, '');
    return `vip_${Date.now()}_${Math.random().toString(36).slice(2)}_${Math.random().toString(36).slice(2)}`;
  };

  const releaseVipCheckoutReservation = useCallback(() => {
    if (vipPendingRegistrationIdRef.current) return;
    const checkoutToken = vipCheckoutTokenRef.current;
    if (!checkoutToken) return;
    const cpToken = localStorage.getItem('cp_token') || '';
    if (cpToken.length >= 32) {
      cancelVipInstallmentCheckoutMutation.mutate({ cpToken, phone: clientPhone.trim() || undefined, checkoutToken });
    }
    vipCheckoutTokenRef.current = '';
    vipPendingRegistrationIdRef.current = null;
  }, [cancelVipInstallmentCheckoutMutation, clientPhone]);

  // Determinar se é fluxo PDF-only - agora vem da opção selecionada
  const isPDFOnly = selectedOption?.isPdfOnly === 1 || selectedProduct?.isPdfOnly === 1;
  const showVehicleWarning = selectedOption?.requireVehicle2016 === 1 || selectedProduct?.requireVehicle2016 === 1;

  // Documentos dinâmicos da opção selecionada
  const dynamicDocs = selectedOption?.documents || [];
  const hasDynamicDocs = dynamicDocs.length > 0;

  const { isVipCustomer } = useVipMembership();
  // Valor efetivo usado na cobrança/pedido: aplica benefício VIP quando o cliente está ativo.
  const getPriceModelServiceValue = (model: OptionPriceModel | null | undefined): string => model ? sitePromoOverrides ? globalPromotionPrice(model, globalPromotion) : applyVipBenefitToPrice(model.price, model, isVipCustomer) : '';
  // Valor normal de referência: nunca recebe desconto VIP.
  const getPriceModelNormalValue = (model: OptionPriceModel | null | undefined): string => model ? String(model.price || '') : '';

  // vip-checkout-reset: troca de produto/preço/cupom invalida qualquer reserva antiga.
  useEffect(() => {
    if (vipCheckoutTokenRef.current) releaseVipCheckoutReservation();
    setVipInstallmentSelection({ mode: "cash", installmentCount: 2, frequency: "monthly", quote: null });
  }, [selectedProduct?.id, selectedOption?.id, selectedPriceModel?.id, selectedTier?.id, couponValid, couponCode]);

  // Obter valor atual (usa benefício VIP do Modelo/Categoria quando configurado)
  const getCurrentServiceValue = (): string => {
    if (selectedPriceModel) return getPriceModelServiceValue(selectedPriceModel);
    if (selectedTier) return sitePromoOverrides ? globalPromotionPrice(selectedTier, globalPromotion) : selectedTier.price;
    if (selectedOption) return sitePromoOverrides ? globalPromotionPrice(selectedOption, globalPromotion) : selectedOption.price;
    return "Consulte";
  };

  const getCurrentNormalServiceValue = (): string => {
    if (sitePromoOverrides) { const source = selectedPriceModel || selectedTier || selectedOption; return source ? calculateGlobalPromotionPrice(source, globalPromotion).base : "Consulte"; }
    if (selectedPriceModel) return getPriceModelNormalValue(selectedPriceModel);
    if (selectedTier) return sitePromoOverrides ? globalPromotionPrice(selectedTier, globalPromotion) : selectedTier.price;
    if (selectedOption) return sitePromoOverrides ? globalPromotionPrice(selectedOption, globalPromotion) : selectedOption.price;
    return "Consulte";
  };

  // Calcula se o item atual tem promoção ativa (preço riscado)
  const hasActivePromotion = (): boolean => {
    if (sitePromoOverrides) return true;
    if (selectedPriceModel) return !!selectedPriceModel.originalPrice;
    // Se tem tier selecionado, verifica se o tier tem promoção
    if (selectedTier) return !!(selectedTier as any).originalPrice;
    // Se tem opção selecionada, verifica se a opção tem promoção
    if (selectedOption) return !!(selectedOption as any).originalPrice;
    return false;
  };

  // Calcula o desconto de revendedor para o valor atual
  // Retorna a % de desconto efetiva do revendedor para o produto atual:
  // prioridade: % do produto > % global do cadastro do revendedor
  const getEffectiveResellerDiscountPercent = (): number | null => {
    if (!resellerInfo?.isReseller) return null;
    // % do produto tem prioridade
    if (selectedProduct?.resellerDiscount != null && selectedProduct.resellerDiscount !== '') {
      const pct = parseFloat(String(selectedProduct.resellerDiscount));
      if (!isNaN(pct) && pct > 0) return pct;
    }
    // Fallback: % global do cadastro do revendedor (apenas tipo 'percent')
    if (resellerInfo.discountType === 'percent' && resellerInfo.discountValue > 0) {
      return resellerInfo.discountValue;
    }
    return null;
  };

  const getResellerDiscountAmount = (): number => {
    if (sitePromoOverrides) return 0;
    if (!resellerInfo?.isReseller) return 0;
    if (hasActivePromotion()) return 0; // promoção tem prioridade
    const rawValue = getCurrentServiceValue();
    const numericValue = parseFloat(rawValue.replace('R$ ', '').replace('.', '').replace(',', '.'));
    if (isNaN(numericValue)) return 0;
    // Usar % efetiva (produto ou global)
    const effectivePct = getEffectiveResellerDiscountPercent();
    if (effectivePct !== null) {
      return numericValue * effectivePct / 100;
    }
    // Fallback para desconto fixo global
    if (resellerInfo.discountType === 'fixed') {
      return Math.min(resellerInfo.discountValue, numericValue);
    }
    return 0;
  };

  const calculateDiscountedValue = (originalValue: string): string => {
    if (sitePromoOverrides) return originalValue;
    const numericValue = parseFloat(originalValue.replace('R$ ', '').replace('.', '').replace(',', '.'));
    if (isNaN(numericValue)) return originalValue;
    let discounted = numericValue;
    // Aplicar desconto de cupom
    if (couponDiscount && (couponDiscount.productId == null || selectedProduct?.id === couponDiscount.productId || (cart.length > 1 && cart.every(item => item.product.id === couponDiscount.productId))) && (couponDiscount.optionId == null || selectedOption?.id === couponDiscount.optionId || (cart.length > 1 && cart.every(item => item.option?.id === couponDiscount.optionId)))) {
      if (couponDiscount.type === 'percentage') {
        discounted = discounted - (discounted * couponDiscount.value / 100);
      } else {
        discounted = discounted - couponDiscount.value;
      }
    }
    // Aplicar desconto de revendedor (se não tiver promoção)
    const resellerDiscount = getResellerDiscountAmount();
    if (resellerDiscount > 0) {
      discounted = discounted - resellerDiscount;
    }
    if (discounted < 0) discounted = 0;
    if (!couponDiscount && resellerDiscount === 0) return originalValue;
    return `R$ ${discounted.toFixed(2).replace('.', ',')}`;
  };

  const handleCopyPix = useCallback(() => {
    navigator.clipboard.writeText(PIX_KEY).then(() => {
      setPixCopied(true);
      toast.success("Chave PIX copiada!");
      setTimeout(() => setPixCopied(false), 3000);
    }).catch(() => {
      const textArea = document.createElement('textarea');
      textArea.value = PIX_KEY;
      document.body.appendChild(textArea);
      textArea.select();
      document.execCommand('copy');
      document.body.removeChild(textArea);
      setPixCopied(true);
      toast.success("Chave PIX copiada!");
      setTimeout(() => setPixCopied(false), 3000);
    });
  }, [PIX_KEY]);

  const uploadPaymentProof = async (selectedFile: File) => {
    if (paymentProofUploadBusyRef.current) return;
    paymentProofUploadBusyRef.current = true;
    const requestId = ++paymentProofUploadRequestRef.current;
    setPaymentProofUploadError('');
    // "uploading" is shown immediately. The shared reliable uploader handles the single compression pass.
    setPaymentProofUploadState('uploading');
    setRestoredFileUrls(prev => ({ ...prev, paymentProof: undefined }));
    removeUploadedFileUrl('paymentProof');
    setPaymentProof(selectedFile);

    const isPdf = selectedFile.type === 'application/pdf' || /\.pdf$/i.test(selectedFile.name);
    if (isPdf) {
      setPaymentProofPreview('pdf');
    } else {
      try {
        setPaymentProofPreview(prev => {
          if (prev?.startsWith('blob:')) URL.revokeObjectURL(prev);
          return URL.createObjectURL(selectedFile);
        });
      } catch {
        setPaymentProofPreview('');
      }
    }

    try {
      const phone = clientPhone.trim() || 'temp';
      const result = await uploadFileToServer(selectedFile, 'comprovante-pix', phone);
      if (requestId !== paymentProofUploadRequestRef.current) return;

      if (!result) {
        setPaymentProofUploadState('failed');
        setPaymentProofUploadError('O arquivo foi selecionado, mas ainda não foi enviado. Toque em “Tentar enviar novamente”.');
        return;
      }
      saveUploadedFileUrl('paymentProof', result.url, result.mimeType);
      setRestoredFileUrls(prev => ({ ...prev, paymentProof: result.url }));
      setPaymentProofUploadState('uploaded');
    } catch {
      if (requestId !== paymentProofUploadRequestRef.current) return;
      setPaymentProofUploadState('failed');
      setPaymentProofUploadError('Não foi possível concluir o envio. Tente novamente.');
    } finally {
      if (requestId === paymentProofUploadRequestRef.current) paymentProofUploadBusyRef.current = false;
    }
  };

  const handlePaymentProofSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (paymentProofUploadBusyRef.current) { e.target.value = ''; return; }
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    const isImage = file.type.startsWith('image/') || file.type === '' || file.type === 'application/octet-stream';
    const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    const imageExts = ['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif', 'gif', 'bmp', 'tiff'];
    if (!isImage && !isPdf && !imageExts.includes(ext)) { toast.error('Formato não suportado. Use JPG, PNG, PDF ou captura de tela.'); return; }
    if (file.size > 15 * 1024 * 1024) { toast.error('Arquivo muito grande. Máximo 15MB.'); return; }
    void uploadPaymentProof(file);
  };

  const retryPaymentProofUpload = () => {
    if (!paymentProofUploadBusyRef.current && paymentProof) void uploadPaymentProof(paymentProof);
  };

  // Comprime uma imagem no navegador via canvas: redimensiona p/ máx 1600px, exporta JPEG ~0.8.
  // Converte HEIC/HEIF/PNG/etc para JPEG, eliminando problemas de upload em celulares.
  const compressImageFile = (file: File): Promise<{ file: File; previewUrl: string }> => {
    return new Promise((resolve, reject) => {
      const objectUrl = URL.createObjectURL(file);
      const img = new Image();
      const timeout = setTimeout(() => { URL.revokeObjectURL(objectUrl); reject(new Error('timeout')); }, 20000);
      img.onload = () => {
        clearTimeout(timeout);
        try {
          const MAX = 1600;
          let { width, height } = img;
          if (width > MAX || height > MAX) {
            if (width >= height) { height = Math.round((height * MAX) / width); width = MAX; }
            else { width = Math.round((width * MAX) / height); height = MAX; }
          }
          const canvas = document.createElement('canvas');
          canvas.width = width; canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) { URL.revokeObjectURL(objectUrl); reject(new Error('no ctx')); return; }
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(img, 0, 0, width, height);
          canvas.toBlob((blob) => {
            URL.revokeObjectURL(objectUrl);
            if (!blob) { reject(new Error('no blob')); return; }
            const newName = (file.name.replace(/\.[^.]+$/, '') || 'comprovante') + '.jpg';
            const compressedFile = new File([blob], newName, { type: 'image/jpeg' });
            const previewUrl = canvas.toDataURL('image/jpeg', 0.8);
            resolve({ file: compressedFile, previewUrl });
          }, 'image/jpeg', 0.8);
        } catch (err) {
          URL.revokeObjectURL(objectUrl);
          reject(err);
        }
      };
      img.onerror = () => { clearTimeout(timeout); URL.revokeObjectURL(objectUrl); reject(new Error('img load error')); };
      img.src = objectUrl;
    });
  };

  // Prepara um arquivo para upload: comprime imagens grandes (reduz falhas de upload em
  // celular/4G) e mantém PDFs intactos. Se a compressão falhar, retorna o arquivo original.
  const prepareForUpload = async (file: File): Promise<File> => {
    const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
    if (isPdf) return file;
    const isImage = file.type.startsWith('image/') || /\.(jpe?g|png|webp|heic|heif|gif|bmp|tiff)$/i.test(file.name);
    if (!isImage) return file;
    // Só comprime se valer a pena (> 1.2MB) para não degradar imagens já pequenas.
    if (file.size <= 1.2 * 1024 * 1024) return file;
    try {
      const { file: compressed } = await compressImageFile(file);
      // Usa o menor entre original e comprimido.
      return compressed.size > 0 && compressed.size < file.size ? compressed : file;
    } catch {
      return file;
    }
  };

  const handleValidateCoupon = async () => {
    if (!couponCode.trim()) { setCouponValid(null); setCouponDiscount(null); setCouponMessage(''); return; }
    setIsValidatingCoupon(true);
    try {
      const selectedIds = cart.length > 1
        ? cart.map(item => item.product.id)
        : selectedProduct?.id ? [selectedProduct.id] : [];
      const selectedOptionIds = cart.length > 1
        ? cart.map(item => item.option?.id).filter((id): id is number => typeof id === "number")
        : selectedOption?.id ? [selectedOption.id] : [];
      const result = await validateCouponMutation.mutateAsync({
        code: couponCode.trim(), ...(selectedIds.length ? { productIds: selectedIds } : {}),
        ...(selectedOptionIds.length ? { optionIds: selectedOptionIds } : {}),
      });
      if (result.valid) {
        setCouponValid(true);
        setCouponDiscount({ type: result.discountType!, value: result.discountValue!, productId: result.productId ?? null, optionId: result.optionId ?? null });
        const discountText = result.discountType === 'percentage'
          ? `${result.discountValue}% de desconto`
          : `R$ ${result.discountValue!.toFixed(2).replace('.', ',')} de desconto`;
        const scope = result.productName
          ? ` Válido para: ${result.productName}${result.optionName ? " — " + result.optionName : " (todas as opções)"}.`
          : " Válido para todos os produtos.";
        setCouponMessage(`Cupom válido! ${discountText}.${scope}`);
        toast.success(`Cupom aplicado: ${discountText}.${scope}`);
      } else {
        setCouponValid(false); setCouponDiscount(null);
        setCouponMessage(result.reason || 'Cupom inválido');
        toast.error(result.reason || 'Cupom inválido');
      }
    } catch { setCouponValid(false); setCouponDiscount(null); setCouponMessage('Erro ao validar cupom'); toast.error('Erro ao validar cupom'); }
    setIsValidatingCoupon(false);
  };

  // Upload de arquivo via JSON base64 (robusto em produção/celular).
  // O arquivo (já comprimido para JPEG no caso de imagens) é lido como base64
  // e enviado dentro de um JSON. SEM multipart/form-data — isso elimina as
  // falhas de upload no celular causadas pelo parsing de multipart no proxy.
  const uploadFileToServer = async (file: File, label: string, _phone: string): Promise<{ url: string; fileKey: string; mimeType: string } | null> => {
    const result = await uploadOrderFileReliably(file, label);
    return result.ok ? { url: result.url, fileKey: result.fileKey, mimeType: result.mimeType } : null;
  };
    /* legacy implementation retained below for reference only
    const MAX_RETRIES = 4;
    // Lê o arquivo como base64 puro (sem o prefixo data URI)
    let base64: string;
    try {
      base64 = await fileToBase64(file);
    } catch (e) {
      console.error(`[Upload] Falha ao ler arquivo "${label}":`, e);
      return null;
    }
    if (!base64) {
      console.error(`[Upload] Arquivo vazio "${label}"`);
      return null;
    }
    const cpToken = localStorage.getItem('cp_token') || '';
    if (!cpToken) {
      console.error(`[Upload] Sessão ausente para "${label}"`);
      return null;
    }
    const payload = {
      label,
      phone,
      data: base64,
      mimeType: file.type || 'image/jpeg',
      filename: file.name || `${label}.jpg`,
    };
    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 120000); // 120s (conexões móveis lentas)
        const res = await fetch('/api/upload/order-file-base64', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-customer-session': cpToken },
          body: JSON.stringify(payload),
          credentials: 'include',
          signal: controller.signal,
        }).finally(() => clearTimeout(timeoutId));
        if (!res.ok) {
          const err = await res.json().catch(() => ({ error: res.statusText }));
          const uploadError: Error & { httpStatus?: number } = new Error(err.error || `HTTP ${res.status}`);
          uploadError.httpStatus = res.status;
          throw uploadError;
        }
        const data = await res.json();
        return { url: data.fileUrl, fileKey: data.fileKey, mimeType: data.mimeType };
      } catch (e: any) {
        const status = Number(e?.httpStatus || 0);
        // 400/401/403 não melhoram com nova tentativa: arquivo, sessão ou permissão precisam de ação do cliente.
        const transient = !status || status === 408 || status === 429 || status >= 500;
        if (!transient || attempt === MAX_RETRIES) {
          console.error(`[Upload] Falha após ${attempt} tentativa(s) para "${label}":`, e);
          return null;
        }
        await new Promise(r => setTimeout(r, 1000 * Math.pow(2, attempt - 1)));
      }
    }
    return null;
  };

  */
  const fileToBase64 = (file: File): Promise<string> => {
    // Tenta ler o arquivo; em caso de erro, tenta novamente uma vez
    const tryRead = (attempt: number): Promise<string> => new Promise((resolve, reject) => {
      const timeoutMs = file.size > 5 * 1024 * 1024 ? 60000 : 30000; // 60s para arquivos > 5MB
      const timeout = setTimeout(() => reject(new Error(`Timeout ao ler arquivo (tentativa ${attempt})`)), timeoutMs);
      const reader = new FileReader();
      reader.onload = () => {
        clearTimeout(timeout);
        const result = reader.result as string;
        // Extrair base64 do data URL
        const base64 = result.includes(',') ? result.split(',')[1] : result;
        resolve(base64 || '');
      };
      reader.onerror = () => { clearTimeout(timeout); reject(new Error(`Erro ao ler arquivo: ${file.name}`)); };
      reader.onabort = () => { clearTimeout(timeout); reject(new Error(`Leitura cancelada: ${file.name}`)); };
      try { reader.readAsDataURL(file); } catch (e) { clearTimeout(timeout); reject(e); }
    });
    return tryRead(1).catch(() => {
      // Retry automático após 500ms
      return new Promise(res => setTimeout(res, 500)).then(() => tryRead(2));
    });
  };

  const validraStorageKey = "h2_validra_attempt:" + [clientPhone.replace(/\D/g, ""), selectedProduct?.id || 0, selectedOption?.id || 0, selectedPriceModel?.id || 0, selectedTier?.id || 0].join(":");
  const savedValidraAttempt = (() => { try { return localStorage.getItem(validraStorageKey); } catch { return null; } })();
  // Private coupons are selected in the summary, before creating any payment grant.
  // Never mutate a frozen or already-submitted checkout.
  const giftsEnabled=checkoutProvider.data?.provider==="validrapay"&&!checkoutProvider.isError&&!sitePromoOverrides&&!activeResellerSlug&&!resellerInfo?.isReseller;
  const chosenGift=giftsEnabled&&selectedProduct&&selectedOption&&cart.length===0&&vipInstallmentSelection.mode!=="vip_installment"&&!thirdPartyName.trim()&&!thirdPartyPhone.trim()
    ?pickAutomaticCoupon(assigned.coupons,[{productId:selectedProduct.id,optionId:selectedOption.id}]):undefined;
  const giftLookupRequired=Boolean(giftsEnabled&&customerSessionToken.length>=32&&clientPhoneFromSession&&selectedProduct&&selectedOption&&cart.length===0&&vipInstallmentSelection.mode!=="vip_installment");
  const giftApplied=Boolean(chosenGift&&couponValid&&couponCode===chosenGift.code&&
    automaticCouponRef.current===chosenGift.code&&couponDiscount?.type===chosenGift.discountType&&
    couponDiscount?.value===chosenGift.discountValue&&couponDiscount?.productId===chosenGift.productId&&couponDiscount?.optionId===chosenGift.optionId);
  const giftTotals=(()=>{
    if(!chosenGift)return null;
    try{return applyCouponDiscountToCents(parseBrazilMoneyToCents(getCurrentServiceValue()),{type:chosenGift.discountType,value:chosenGift.discountValue});}
    catch{return null;}
  })();
  const giftMinimumBlocked=Boolean(!savedValidraAttempt&&chosenGift&&(!giftTotals||giftTotals.totalCents<51));
  const {mutateAsync:reviewGiftAttempt}=trpc.pix.reviewPrivateGiftAttempt.useMutation();
  const [giftReview,setGiftReview]=useState<{key:string;status:"checking"|"pending"|"paid"|"review"|"retry"|"failed";previousAmountCents?:number;expiresAt?:string}|null>(null);
  const [giftReviewRevision,setGiftReviewRevision]=useState(0);
  const giftReviewKey=savedValidraAttempt&&chosenGift&&step==="cadastro"&&cadastroSubStep!=="dados"
    ?JSON.stringify([validraStorageKey,savedValidraAttempt,customerSessionToken,chosenGift.code]):"";
  const previousGiftAttempt=Boolean(giftReviewKey);
  const currentGiftReview=giftReview?.key===giftReviewKey?giftReview:null;
  // A previously issued Pix is immutable. Never expose an old higher-value
  // QR code as payment for the new gift quote.
  const previousGiftMatches=Boolean(previousGiftAttempt&&currentGiftReview?.status==="pending"&&giftTotals&&
    currentGiftReview.previousAmountCents===giftTotals.totalCents&&giftTotals.totalCents>=51);
  const giftReviewBlocked=previousGiftAttempt&&!previousGiftMatches;
  const giftLookupBlocked=giftReviewBlocked||giftMinimumBlocked||Boolean(!savedValidraAttempt&&giftLookupRequired&&
    (!assigned.ready||(chosenGift?!giftApplied:Boolean(automaticCouponRef.current))));
  useEffect(()=>{
    if(!giftReviewKey||!savedValidraAttempt||isSubmitting)return;
    let active=true;
    let retryTimer:ReturnType<typeof setTimeout>|undefined;
    setGiftReview(prior=>prior?.key===giftReviewKey?prior:{key:giftReviewKey,status:"checking"});
    const retryReview=()=>{retryTimer=setTimeout(()=>{if(active)setGiftReviewRevision(v=>v+1);},15000);};
    void reviewGiftAttempt({cpToken:customerSessionToken,phone:clientPhone.trim(),attemptId:savedValidraAttempt})
      .then(result=>{
        if(!active)return;
        if(result.canReprice){
          // Only the authenticated server may release the old pointer. A different
          // attempt written by another tab must never be removed.
          if(localStorage.getItem(validraStorageKey)===savedValidraAttempt){
            localStorage.removeItem(validraStorageKey);
            validraFrozenSubmission.current=null;
            setValidraPayment(null);
            setPilotDecision(null);
            setSubmitFailure("");
            setCadastroSubStep("resumo");
            assigned.refresh();
          }
          setGiftReview(null);
        }else{
          const status=result.status==="released"?"retry":result.status;
          setGiftReview({key:giftReviewKey,status,previousAmountCents:result.previousAmountCents,expiresAt:result.expiresAt});
          if(cadastroSubStep==="resumo"&&(status==="pending"||status==="retry"))retryReview();
        }
      }).catch(()=>{if(active){setGiftReview({key:giftReviewKey,status:"failed"});if(cadastroSubStep==="resumo")retryReview();}});
    return()=>{active=false;if(retryTimer!==undefined)clearTimeout(retryTimer);};
  },[giftReviewKey,giftReviewRevision,isSubmitting,reviewGiftAttempt,cadastroSubStep]);
  useEffect(()=>{
    if(savedValidraAttempt||isSubmitting||step!=="cadastro"||cadastroSubStep==="dados")return;
    if(chosenGift&&!giftApplied){
      automaticCouponRef.current=chosenGift.code;
      setCouponCode(chosenGift.code);
      setCouponValid(true);
      setCouponDiscount({type:chosenGift.discountType,value:chosenGift.discountValue,productId:chosenGift.productId,optionId:chosenGift.optionId});
      setCouponMessage("🎁 Presente aplicado automaticamente: "+giftDiscount(chosenGift));
    }else if(!chosenGift&&automaticCouponRef.current){
      automaticCouponRef.current=null;setCouponCode("");setCouponValid(null);setCouponDiscount(null);setCouponMessage("");
    }
  },[chosenGift?.code,chosenGift?.discountValue,chosenGift?.discountType,chosenGift?.productId,chosenGift?.optionId,giftApplied,savedValidraAttempt,isSubmitting,step,cadastroSubStep]);
  // Check eligibility once on entering payment. The token is sent only in a
  // POST body; neither a phone nor a token from an anonymous lookup grants access.
  const {mutateAsync:checkPilotEligibility}=trpc.pix.validraCheckoutSelection.useMutation();
  const [pilotDecision,setPilotDecision]=useState<{key:string;eligible:boolean;grantId:string|null;blocked:boolean}|null>(null);
  const validraCouponCode = !sitePromoOverrides && couponDiscount && couponCode.trim() ? couponCode.trim().toUpperCase() : undefined;
  const expectedGiftAmountCents=!savedValidraAttempt&&giftApplied&&giftTotals&&giftTotals.totalCents>=51?giftTotals.totalCents:undefined;
  const canCheckPilot=Boolean(customerSessionToken.length>=32 &&
    clientPhone.trim() && selectedProduct?.id && selectedOption?.id && cart.length===0 &&
    (!validraCouponCode || checkoutProvider.data?.provider === "validrapay") && !activeResellerSlug && !resellerInfo?.isReseller && !thirdPartyName.trim() && !thirdPartyPhone.trim() &&
    !getResellerDiscountAmount() && vipInstallmentSelection.mode!=="vip_installment" &&
    !restoredFileUrls.paymentProof && paymentProofUploadState!=="uploading" && paymentProofUploadState!=="preparing");
  const pilotKey=canCheckPilot&&!giftLookupBlocked&&step==="cadastro"&&cadastroSubStep==="pagamento"&&!savedValidraAttempt
    ? validraStorageKey+":"+customerSessionToken+":"+(checkoutProvider.data?.provider??"loading")+":"+Boolean(checkoutProvider.data?.pilotEnabled)+":"+(validraCouponCode??"")+":"+(expectedGiftAmountCents??"") : "";
  useEffect(()=>{
    if(!pilotKey){setPilotDecision(null);return;}
    let active=true;
    setPilotDecision(null);
    void checkPilotEligibility({cpToken:customerSessionToken,phone:clientPhone.trim(),
      productId:selectedProduct!.id,optionId:selectedOption!.id,
      priceModelId:selectedPriceModel?.id||undefined,warrantyTierId:selectedTier?.id||undefined,couponCode:validraCouponCode,expectedAmountCents:expectedGiftAmountCents})
      .then(result=>{if(active)setPilotDecision({key:pilotKey,eligible:result.eligible,grantId:result.grantId,blocked:result.blocked});})
      .catch(()=>{if(active)setPilotDecision({key:pilotKey,eligible:false,grantId:null,blocked:true});});
    return()=>{active=false;};
  },[pilotKey,checkPilotEligibility]);
  const pilotChecking=Boolean(pilotKey&&pilotDecision?.key!==pilotKey);
  const pilotEligible=Boolean(pilotKey&&pilotDecision?.key===pilotKey&&pilotDecision.eligible);
  const usingValidraCheckout = Boolean(savedValidraAttempt || pilotEligible);
  const pendingCartAttempt=customerSessionToken.length>=32&&Boolean(readPendingValidraCart(clientPhoneFromSession));
  const checkoutBlocked=giftLookupBlocked||pendingCartAttempt||Boolean(pilotKey&&pilotDecision?.key===pilotKey&&pilotDecision.blocked)||(!usingValidraCheckout&&!pilotChecking&&(!manualCheckoutEnabled||Boolean(chosenGift)));
  const currentValidraPayment = validraPayment?.externalId === savedValidraAttempt ? validraPayment : null;

  const handleFinalSubmit = async () => {
    if (submitLockRef.current || isSubmitting || pilotChecking || checkoutBlocked || readPendingValidraCart(clientPhoneFromSession)) return;
    setSubmitFailure('');
    const reportSubmitFailure = (message: string, options?: { duration?: number }) => {
      setSubmitFailure(message);
      toast.error(message, options);
    };

    if (!clientName.trim()) { reportSubmitFailure('Preencha seu nome completo'); submitLockRef.current = false; return; }
    if (!clientPhone.trim()) { reportSubmitFailure('Preencha seu telefone'); submitLockRef.current = false; return; }
    if (!clientCity.trim()) { reportSubmitFailure('Preencha sua cidade'); submitLockRef.current = false; return; }
    if (!clientEmail.trim()) { reportSubmitFailure('Preencha seu email para receber atualizações do pedido'); submitLockRef.current = false; return; }
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(clientEmail.trim())) { reportSubmitFailure('Digite um email válido'); submitLockRef.current = false; return; }
    if (usingValidraCheckout && (cart.length > 1 || activeResellerSlug || getResellerDiscountAmount() > 0 || vipInstallmentSelection.mode === 'vip_installment')) {
      reportSubmitFailure('Esta modalidade ainda não está disponível na ValidraPay. Nenhum PIX foi gerado.');
      return;
    }
    if (!usingValidraCheckout && !restoredFileUrls.paymentProof) {
      const message = paymentProofUploadState === 'uploading' || paymentProofUploadState === 'preparing'
        ? 'Aguarde o envio do comprovante terminar.'
        : paymentProofUploadState === 'failed'
          ? (paymentProofUploadError || 'O comprovante ainda não foi enviado. Toque em “Tentar enviar novamente”.')
          : 'Envie o comprovante de pagamento PIX';
      reportSubmitFailure(message);
      submitLockRef.current = false;
      return;
    }

    // Preflight: keep failures visible even when a client-side validation throws.
    try {
    // Validar somente as perguntas que pertencem ao caminho REAL escolhido.
    // Regras "Encerrar questionário" / "Encerrar com mensagem" cortam todas as
    // perguntas posteriores também na finalização do pedido.
    const optQuestions = selectedOption?.questions || [];
    if (optQuestions.length > 0) {
      const orderedVisibleQuestions: ProductQuestion[] = [];
      const appendVisible = (q: ProductQuestion) => {
        if (orderedVisibleQuestions.some(item => item.id === q.id)) return;
        orderedVisibleQuestions.push(q);

        const children = optQuestions
          .filter(child => child.parentQuestionId === q.id)
          .sort((a, b) => a.sortOrder - b.sortOrder);

        for (const child of children) {
          const parentAnswer = questionAnswers[q.id]?.trim() || "";
          const parentKind = getVehicleQuestionKind(q.question);
          const childKind = getVehicleQuestionKind(child.question);
          const isGenericVehicleModel = parentKind === 'brand' && childKind === 'model';
          const isVisible = isGenericVehicleModel
            ? !!parentAnswer
            : (!child.triggerOption || normalizeConditionalValue(parentAnswer) === normalizeConditionalValue(child.triggerOption));
          if (isVisible) appendVisible(child);
        }
      };

      optQuestions
        .filter(q => !q.parentQuestionId)
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .forEach(appendVisible);

      const activeFlowQuestions = applyQuestionFlow(
        orderedVisibleQuestions,
        questionAnswers,
        extractFlowRules(optQuestions),
      ).questions;

      for (const q of activeFlowQuestions) {
        const hasAudio = q.fieldType === 'audio' && !!questionAudioAnswers[q.id];
        if (q.isRequired === 1 && !(hasAudio || questionAnswers[q.id]?.trim())) {
          reportSubmitFailure(`Responda: ${q.question}`);
          submitLockRef.current = false;
          return;
        }
      }
    }

    // Validar uploads: documentos dinâmicos ou legados
    if (hasDynamicDocs) {
      for (const doc of dynamicDocs) {
        // Aceitar File local OU URL já salva no servidor
        if (!docFiles[doc.id] && !restoredFileUrls.dynamicDocs[doc.id]) {
          reportSubmitFailure(`Envie o documento: ${doc.label}`);
          submitLockRef.current = false;
          return;
        }
      }
    } else {
      const reqSource = selectedOption || selectedProduct;
      if (!isPDFOnly) {
        if (reqSource?.requireProfilePhoto === 1 && !profilePhoto && !restoredFileUrls.profilePhoto) { reportSubmitFailure('Selecione a foto de perfil'); submitLockRef.current = false; return; }
        if (reqSource?.requireCarDocument === 1 && !carDocument && !restoredFileUrls.carDocument) { reportSubmitFailure('Selecione o documento do carro'); submitLockRef.current = false; return; }
        if (reqSource?.requireAlvara === 1 && !alvaraFile && !restoredFileUrls.alvara) { reportSubmitFailure('Selecione o Alvará'); submitLockRef.current = false; return; }
        if (reqSource?.requireCondutaxi === 1 && !condutaxiFile && !restoredFileUrls.condutaxi) { reportSubmitFailure('Selecione o Condutaxi'); submitLockRef.current = false; return; }
      } else {
        if (!carDocument && !restoredFileUrls.carDocument) { reportSubmitFailure('Selecione o documento PDF'); submitLockRef.current = false; return; }
      }
    }

    } catch (preflightError: any) {
      reportSubmitFailure('Não foi possível validar os dados do pedido: ' + (preflightError?.message || 'verifique as informações preenchidas.'));
      submitLockRef.current = false;
      return;
    }

    // Capturar se o cliente é NOVO antes de enviar o pedido
    // hasOrders = true significa que já fez pedido antes (não é primeiro pedido)
    const wasExistingCustomer = customerCheck.data?.hasOrders === true;
    setIsNewCustomerOrder(!wasExistingCustomer);

    // Lock only after synchronous validation; preflight exceptions must never leave the button stuck.
    submitLockRef.current = true;
    setIsSubmitting(true);
    setSubmitProgress('Verificando dados...');
    try {
      const accessCode = localStorage.getItem('walk_access_code') || '';
      const cpTokenForSubmit = localStorage.getItem('cp_token') || '';
      // Verificar se tem alguma forma de autenticação válida
      if (!accessCode && !cpTokenForSubmit) {
        reportSubmitFailure('Sessão expirada. Faça login novamente.');
        localStorage.removeItem('walk_access_granted');
        localStorage.removeItem('walk_access_code');
        localStorage.removeItem('walk_access_type');
        window.location.reload();
        submitLockRef.current = false; return;
      }

      const phone = clientPhone.trim();

      // ── NOVO FLUXO: Upload multipart direto (sem base64) ──────────────────────
      // Cada arquivo é enviado individualmente antes de finalizar o pedido.
      // Isso evita payloads gigantes que travam em celulares com 4G instável.
      // ─────────────────────────────────────────────────────────────────────────

      // Documentos dinâmicos
      const frozen=usingValidraCheckout&&savedValidraAttempt&&validraFrozenSubmission.current?.validraAttemptId===savedValidraAttempt
        ?validraFrozenSubmission.current:null;
      const dynamicDocsArray: { label: string; url?: string; fileKey?: string; data?: string; mime?: string }[] = frozen?.documents?[...frozen.documents]:[];
      if (!frozen && hasDynamicDocs) {
        const docsNeedingUpload = dynamicDocs.filter(d => docFiles[d.id] && !restoredFileUrls.dynamicDocs[d.id]);
        const totalDocs = docsNeedingUpload.length;
        let uploadedCount = 0;
        for (const doc of dynamicDocs) {
          if (restoredFileUrls.dynamicDocs[doc.id]) {
            // Já foi enviado ao S3 (upload imediato ou restaurado) — reutilizar URL
            dynamicDocsArray.push({ label: doc.label, url: restoredFileUrls.dynamicDocs[doc.id] });
          } else if (docFiles[doc.id]) {
            // Tem File local sem URL salva — fazer upload
            uploadedCount++;
            setSubmitProgress(`Enviando ${doc.label} (${uploadedCount}/${totalDocs})...`);
            const fileToSend = await prepareForUpload(docFiles[doc.id]);
            const uploaded = await uploadFileToServer(fileToSend, doc.label, phone);
            if (uploaded) {
              dynamicDocsArray.push({ label: doc.label, url: uploaded.url, fileKey: uploaded.fileKey, mime: uploaded.mimeType });
            } else {
              throw new Error('UPLOAD_FAILED');
            }
          }
        }
      }

      // Documentos legados (foto, CRLV, alvará, condutaxi) — sempre URL, nunca base64
      setSubmitProgress('Enviando documentos...');
      if (!frozen && !hasDynamicDocs) {
        if (restoredFileUrls.profilePhoto) {
          dynamicDocsArray.push({ label: 'Foto de Perfil', url: restoredFileUrls.profilePhoto });
        } else if (profilePhoto) {
          const up = await uploadFileToServer(await prepareForUpload(profilePhoto), 'foto-perfil', phone);
          if (up) dynamicDocsArray.push({ label: 'Foto de Perfil', url: up.url, fileKey: up.fileKey, mime: up.mimeType });
          else throw new Error('UPLOAD_FAILED');
        }
        if (restoredFileUrls.carDocument) {
          dynamicDocsArray.push({ label: 'Documento do Carro', url: restoredFileUrls.carDocument });
        } else if (carDocument) {
          const up = await uploadFileToServer(await prepareForUpload(carDocument), 'documento-carro', phone);
          if (up) dynamicDocsArray.push({ label: 'Documento do Carro', url: up.url, fileKey: up.fileKey, mime: up.mimeType });
          else throw new Error('UPLOAD_FAILED');
        }
        if (restoredFileUrls.alvara) {
          dynamicDocsArray.push({ label: 'Alvará', url: restoredFileUrls.alvara });
        } else if (alvaraFile) {
          const up = await uploadFileToServer(await prepareForUpload(alvaraFile), 'alvara', phone);
          if (up) dynamicDocsArray.push({ label: 'Alvará', url: up.url, fileKey: up.fileKey, mime: up.mimeType });
          else throw new Error('UPLOAD_FAILED');
        }
        if (restoredFileUrls.condutaxi) {
          dynamicDocsArray.push({ label: 'Condutaxi', url: restoredFileUrls.condutaxi });
        } else if (condutaxiFile) {
          const up = await uploadFileToServer(await prepareForUpload(condutaxiFile), 'condutaxi', phone);
          if (up) dynamicDocsArray.push({ label: 'Condutaxi', url: up.url, fileKey: up.fileKey, mime: up.mimeType });
          else throw new Error('UPLOAD_FAILED');
        }
      }

      // Comprovante PIX já deve estar confirmado no servidor antes de Finalizar.
      // Não abrir outro upload aqui evita concorrência e duplicidade em 4G instável.
      const paymentProofUploadedUrl = restoredFileUrls.paymentProof;
      if (!usingValidraCheckout && !paymentProofUploadedUrl) throw new Error('PROOF_NOT_UPLOADED');
      let validraAttemptId: string | undefined;
      if (usingValidraCheckout) {
        validraAttemptId = savedValidraAttempt || pilotDecision?.grantId || undefined;
        if(!validraAttemptId)throw new Error("Autorização do piloto indisponível. Não foi criada cobrança.");
        localStorage.setItem(validraStorageKey, validraAttemptId);
      }

      // Normalizar MIME type do comprovante (HEIC/HEIF → image/jpeg para compatibilidade)
      const getProofMime = (f: File | null) => {
        if (!f) return undefined;
        if (f.type && f.type !== 'application/octet-stream' && f.type !== '') return f.type;
        const ext = f.name.split('.').pop()?.toLowerCase() || '';
        if (ext === 'pdf') return 'application/pdf';
        if (ext === 'png') return 'image/png';
        if (ext === 'webp') return 'image/webp';
        return 'image/jpeg'; // default para HEIC e outros formatos de imagem
      };

      // Montar respostas das perguntas (incluindo optionsMeta para preservar cores)
      // Filtrar perguntas condicionais que não estavam visíveis
      const isQVisibleFinal = (q: ProductQuestion): boolean => {
        if (!q.parentQuestionId) return true;
        const parentAnswer = questionAnswers[q.parentQuestionId]?.trim() || "";
        const parentQuestion = (selectedOption?.questions || []).find(item => item.id === q.parentQuestionId);
        if (getVehicleQuestionKind(q.question) === 'model' && parentQuestion && getVehicleQuestionKind(parentQuestion.question) === 'brand') {
          return !!parentAnswer;
        }
        if (!q.triggerOption) return !!parentAnswer;
        return parentAnswer === q.triggerOption;
      };
      // Construir answersArray com ordenação hierárquica (pai → sub → sub-sub) e depth
      const allQs = selectedOption?.questions || [];
      const includedFlowAnswers = new Set(applyQuestionFlow(
        (() => {
          const arranged: ProductQuestion[] = [];
          const visit = (q: ProductQuestion) => {
            if (arranged.some(item => item.id === q.id)) return;
            arranged.push(q);
            allQs.filter(child => child.parentQuestionId === q.id)
              .sort((a,b)=>a.sortOrder-b.sortOrder).forEach(child => {
                if(isQVisibleFinal(child)) visit(child);
              });
          };
          allQs.filter(q=>!q.parentQuestionId).sort((a,b)=>a.sortOrder-b.sortOrder).forEach(visit);
          return arranged;
        })(), questionAnswers, extractFlowRules(allQs)
      ).questions.map(q=>q.id));
      const orderedAnswers: Array<{ question: string; questionId: number; answer: string; answerType?: string; depth: number; optionsMeta?: string; audioUrl?: string; durationSeconds?: number }> = [];
      const addWithDepth = (q: ProductQuestion, depth: number) => {
        const audio = questionAudioAnswers[q.id];
        if (!includedFlowAnswers.has(q.id) || !isQVisibleFinal(q) || (!audio && !questionAnswers[q.id]?.trim())) return;
        const base: { question: string; questionId: number; answer: string; answerType?: string; depth: number; optionsMeta?: string; audioUrl?: string; durationSeconds?: number } = audio
          ? { question: q.question, questionId: q.id, answer: 'Áudio anexado', answerType: 'audio', audioUrl: audio.audioUrl, durationSeconds: audio.durationSeconds, depth }
          : { question: q.question, questionId: q.id, answer: questionAnswers[q.id], depth };
        if (q.fieldType === 'select' && q.options) {
          try { const parsed = JSON.parse(q.options); if (Array.isArray(parsed) && parsed[0]?.label !== undefined) base.optionsMeta = q.options; } catch {}
        }
        orderedAnswers.push(base);
        // Inserir filhos logo após o pai
        allQs.filter(c => c.parentQuestionId === q.id).sort((a, b) => a.sortOrder - b.sortOrder)
          .forEach(child => addWithDepth(child, depth + 1));
      };
      allQs.filter(q => !q.parentQuestionId).sort((a, b) => a.sortOrder - b.sortOrder)
        .forEach(root => addWithDepth(root, 0));
      const answersArray = orderedAnswers;
      // Answers are tied to the option being completed, never to unrelated cart items.
      const answersForCartItem = (item: NonNullable<typeof cartItems>[number]) => {
        if (!item.option || !selectedOption || item.option.id !== selectedOption.id ||
            item.product.id !== selectedProduct?.id) return [];
        const validIds = new Set((item.option.questions || []).map(q => q.id));
        return answersArray.filter(a => validIds.has(a.questionId));
      };
      const optionHasAudioQuestions = allQs.some(q => q.fieldType === 'audio');
      const audioDraftIdsForSubmit = Object.values(questionAudioAnswers).map(audio => audio.id);

      // Parcelamento VIP é exclusivo do fluxo direto de um único produto nesta primeira versão.
      const vipInstallmentActive = vipInstallmentSelection.mode === 'vip_installment';
      if (vipInstallmentActive && (sitePromoOverrides || cart.length > 0 || activeResellerSlug || !selectedProduct || !selectedOption)) {
        throw new Error('Parcelamento VIP disponível somente para compra direta de um produto por vez.');
      }
      if (vipInstallmentActive && !vipCheckoutTokenRef.current) {
        throw new Error('Reserva do Parcelamento VIP ausente. Volte ao resumo e faça a simulação novamente.');
      }

      // Se carrinho tem múltiplos itens, criar um pedido para cada item
      const cartItems = cart.length > 1 ? cart : null;

      if (cartItems) {
        if ((couponDiscount?.productId != null && !cartItems.every(item => item.product.id === couponDiscount.productId)) ||
          (couponDiscount?.optionId != null && !cartItems.every(item => item.option?.id === couponDiscount.optionId))) {
          toast.error("Este cupom não vale para todos os produtos do carrinho. Remova os outros produtos ou retire o cupom.");
          setSubmitFailure("Cupom exclusivo de outro produto. Revise o carrinho.");
          setIsSubmitting(false);
          submitLockRef.current = false;
          return;
        }
        // Gerar cartGroupId único para agrupar todos os itens deste carrinho
        const cartGroupId = `cart_${Date.now()}_${Math.random().toString(36).slice(2)}`;
        // Calcular total bruto do carrinho
        let cartTotalValue = 0;
        for (const item of cartItems) {
          const price = getPriceModelServiceValue(item.priceModel) || (item.tier ? globalPromotionPrice(item.tier, globalPromotion) : item.option ? globalPromotionPrice(item.option, globalPromotion) : '0');
          const num = parseFloat(price.replace('R$ ', '').replace('.', '').replace(',', '.'));
          if (!isNaN(num)) cartTotalValue += num;
        }
        // Calcular desconto do cupom sobre o total
        let cartCouponDiscountValue: number | undefined;
        if (!sitePromoOverrides && couponDiscount && (
          (couponDiscount.productId == null || cartItems.every(item => item.product.id === couponDiscount.productId)) &&
          (couponDiscount.optionId == null || cartItems.every(item => item.option?.id === couponDiscount.optionId))
        )) {
          if (couponDiscount.type === 'percentage') {
            cartCouponDiscountValue = Math.min(cartTotalValue, cartTotalValue * couponDiscount.value / 100);
          } else {
            cartCouponDiscountValue = Math.min(cartTotalValue, couponDiscount.value);
          }
        }
        // Enviar um pedido por item do carrinho
        setSubmitProgress(`Enviando pedido 1 de ${cartItems.length}...`);
        let successCount = 0;
        const cartScheduleLinks: string[] = [];
        for (let i = 0; i < cartItems.length; i++) {
          const item = cartItems[i];
          setSubmitProgress(`Enviando pedido ${i + 1} de ${cartItems.length}: ${item.product.name}...`);
          // Calcular preço individual do item (sem desconto — o desconto é do carrinho todo)
          const itemRawPrice = getPriceModelServiceValue(item.priceModel) || (item.tier ? globalPromotionPrice(item.tier, globalPromotion) : item.option ? globalPromotionPrice(item.option, globalPromotion) : undefined);
          try {
            const itemResult = await submitMutation.mutateAsync({
              clientName: clientName.trim() || 'Cliente',
              service: item.product.name,
              nameOption: item.option ? `${item.option.label}${item.priceModel ? ` — ${item.priceModel.label}` : ''}` : 'N/A',
              referrerName: referrerName.trim() || undefined,
              referrerPhone: referrerPhone.trim() || undefined,
              bypassCode: bypassCode.trim() || undefined,
              // Documentos: apenas no primeiro item (cartItemIndex=0), os demais não têm docs próprios
              documents: i === 0 && dynamicDocsArray.length > 0 ? dynamicDocsArray : undefined,
              profilePhoto: undefined,
              carDocument: undefined,
              carDocumentMime: undefined,
              carDocumentYear: carDocumentYear || undefined,
              alvara: undefined,
              alvaraMime: undefined,
              condutaxi: undefined,
              condutaxiMime: undefined,
              phone,
              city: clientCity.trim(),
              email: clientEmail.trim(),
              accessCode: accessCode || undefined,
              cpToken: cpTokenForSubmit || undefined,
              couponCode: !sitePromoOverrides && couponDiscount && couponCode.trim() ? couponCode.trim().toUpperCase() : undefined,
              // Comprovante PIX: apenas no primeiro item (cartItemIndex=0)
              paymentProof: undefined,
              paymentProofUrl: i === 0 ? paymentProofUploadedUrl : undefined,
              paymentProofMime: i === 0 ? getProofMime(paymentProof) : undefined,
              answers: answersForCartItem(item).length > 0 ? JSON.stringify(answersForCartItem(item)) : undefined,
              productId: item.product?.id ?? selectedProduct?.id,
              optionId: item.option?.id ?? selectedOption?.id,
              autoScheduleOptionId: item.option?.id || undefined,
              questionAudioFlowId: optionHasAudioQuestions ? questionAudioFlowId : undefined,
              audioDraftIds: optionHasAudioQuestions ? audioDraftIdsForSubmit : undefined,
              docNameMode: item.option?.docNameMode || 'none',
              docCustomName: item.option?.docCustomName || '',
              price: itemRawPrice,
              priceModelId: item.priceModel?.id || undefined,
              warrantyTierId: item.tier?.id || undefined,
        thirdPartyName: thirdPartyName.trim() || undefined,
              thirdPartyPhone: thirdPartyPhone.trim() || undefined,
              resellerDiscountApplied: (() => { const d = getResellerDiscountAmount(); return d > 0 ? d : undefined; })(),
              // Campos de agrupamento de carrinho
              cartGroupId,
              cartTotal: cartTotalValue,
              cartCouponCode: !sitePromoOverrides && couponDiscount && couponCode.trim() ? couponCode.trim().toUpperCase() : undefined,
              cartCouponDiscount: sitePromoOverrides ? undefined : cartCouponDiscountValue,
              cartItemIndex: i,
              cartItemCount: cartItems.length,
            });
            if (!isPersistedOrderResult(itemResult)) {
              throw new Error('O servidor não confirmou o registro deste pedido.');
            }
            const itemScheduleUrl = (itemResult as any).scheduleUrl;
            if (typeof itemScheduleUrl === 'string' && itemScheduleUrl) cartScheduleLinks.push(itemScheduleUrl);
            successCount++;
          } catch (err) {
            console.error(`Erro ao enviar pedido ${i + 1}:`, err);
          }
        }
        if (successCount !== cartItems.length) {
          reportSubmitFailure('Nem todos os pedidos foram registrados. Nada foi confirmado como concluído; tente novamente.');
          setIsSubmitting(false);
          submitLockRef.current = false;
          return;
        }
        setCart([]);
        const uniqueScheduleLinks = Array.from(new Set(cartScheduleLinks));
        setAutomaticScheduleLinks(uniqueScheduleLinks);
        setPostOrderScheduleDecision(uniqueScheduleLinks.length > 0 ? 'choose' : 'completed');
        // Salvar dados do pedido para mensagem WhatsApp
        const cartTotalPago = cartTotalValue - (sitePromoOverrides ? 0 : (cartCouponDiscountValue || 0));
        setSubmittedOrderData({
          cartItems: cartItems.map(item => ({
            service: item.product.name,
            nameOption: item.option ? `${item.option.label}${item.priceModel ? ` — ${item.priceModel.label}` : ''}` : 'N/A',
            price: getPriceModelServiceValue(item.priceModel) || (item.tier ? globalPromotionPrice(item.tier, globalPromotion) : item.option ? globalPromotionPrice(item.option, globalPromotion) : ''),
            answers: answersForCartItem(item),
          })),
          answers: [],
          docs: dynamicDocsArray.filter(d => d.url).map(d => ({ label: d.label, url: d.url! })),
          totalValue: `R$ ${cartTotalPago.toFixed(2).replace('.', ',')}`,
          referrerName: referrerName.trim(),
          referrerPhone: referrerPhone.trim(),
          clientName: clientName.trim() || 'Cliente',
          clientPhone: phone,
          clientCity: clientCity.trim(),
          profilePhotoUrl: String(myProfileQuery.data?.profilePhotoUrl || '').trim() || undefined,
        });
        // Sessão VIP mantida até o cliente confirmar no WhatsApp
        setSuccessMessage(`${successCount} pedido(s) enviado(s) com sucesso!`);
        setIsSubmitting(false);
        setPostOrderReferralStep('done');
        setStep("success");
        submitLockRef.current = false;
        return;
      }

      if ((couponDiscount?.productId != null && selectedProduct?.id !== couponDiscount.productId) ||
          (couponDiscount?.optionId != null && selectedOption?.id !== couponDiscount.optionId)) {
        toast.error("Este cupom não vale para o produto selecionado.");
        setSubmitFailure("Cupom exclusivo de outro produto. Selecione o produto correto.");
        setIsSubmitting(false);
        submitLockRef.current = false;
        return;
      }
      setSubmitProgress('Enviando pedido...');
      // Construir nameOption com tier de garantia se selecionado
      const optionNameWithModel = selectedOption ? `${selectedOption.label}${selectedPriceModel ? ` — ${selectedPriceModel.label}` : ''}` : 'N/A';
      const nameOptionWithTier = selectedOption
        ? (selectedTier
          ? `${optionNameWithModel} - Garantia: ${selectedTier.warrantyValue > 0 ? `${selectedTier.warrantyValue} ${selectedTier.warrantyType}` : (selectedTier.warrantyLabel || selectedTier.warrantyType)}${selectedTier.warrantyLabel && selectedTier.warrantyValue > 0 ? ` ${selectedTier.warrantyLabel}` : ''}`
          : optionNameWithModel)
        : 'N/A';
      if (vipInstallmentActive && !vipPendingRegistrationIdRef.current && vipCheckoutTokenRef.current) {
        try {
          const recovered = await recoverVipInstallmentCheckoutMutation.mutateAsync({
            cpToken: cpTokenForSubmit,
            phone: phone || undefined,
            checkoutToken: vipCheckoutTokenRef.current,
          });
          const recoveredId = Number(recovered?.registrationId || 0);
          if (recoveredId > 0) persistVipInstallmentRecovery(recoveredId, vipCheckoutTokenRef.current);
        } catch (recoverError) {
          console.warn('[VIP Installments] Nenhum pedido anterior seguro para recuperar antes do envio:', recoverError);
        }
      }

      const result = vipInstallmentActive && vipPendingRegistrationIdRef.current
        ? ({ success: true, persisted: true, registrationId: vipPendingRegistrationIdRef.current } as any)
        : await submitSingleOrder({
        clientName: clientName.trim() || 'Cliente',
        service: selectedProduct?.name || 'Não especificado',
        nameOption: nameOptionWithTier,
        referrerName: referrerName.trim() || undefined,
        referrerPhone: referrerPhone.trim() || undefined,
        bypassCode: bypassCode.trim() || undefined,
        documents: dynamicDocsArray.length > 0 ? dynamicDocsArray : undefined,
        profilePhoto: undefined,
        carDocument: undefined,
        carDocumentMime: undefined,
        carDocumentYear: carDocumentYear || undefined,
        alvara: undefined,
        alvaraMime: undefined,
        condutaxi: undefined,
        condutaxiMime: undefined,
        phone,
        city: clientCity.trim(),
        email: clientEmail.trim(),
        accessCode: accessCode || undefined,
        cpToken: cpTokenForSubmit || undefined,
        couponCode: !sitePromoOverrides && couponDiscount && couponCode.trim() ? couponCode.trim().toUpperCase() : undefined,
        vipInstallmentCheckoutToken: vipInstallmentActive ? vipCheckoutTokenRef.current : undefined,
        validraAttemptId,
        paymentProof: undefined,
        paymentProofUrl: usingValidraCheckout ? undefined : paymentProofUploadedUrl,
        paymentProofMime: getProofMime(paymentProof),
        answers: answersArray.length > 0 ? JSON.stringify(answersArray) : undefined,
        productId: selectedProduct?.id,
        optionId: selectedOption?.id,
        autoScheduleOptionId: selectedOption?.id || undefined,
        questionAudioFlowId: optionHasAudioQuestions ? questionAudioFlowId : undefined,
        audioDraftIds: optionHasAudioQuestions ? audioDraftIdsForSubmit : undefined,
        docNameMode: selectedOption?.docNameMode || 'none',
        docCustomName: selectedOption?.docCustomName || '',
        originalPrice: getPriceModelServiceValue(selectedPriceModel) || (selectedTier ? globalPromotionPrice(selectedTier, globalPromotion) : selectedOption ? globalPromotionPrice(selectedOption, globalPromotion) : undefined),
        price: (() => {
          const rawPrice = getPriceModelServiceValue(selectedPriceModel) || (selectedTier ? globalPromotionPrice(selectedTier, globalPromotion) : selectedOption ? globalPromotionPrice(selectedOption, globalPromotion) : undefined);
          if (!rawPrice) return undefined;
          const resellerDiscount = getResellerDiscountAmount();
          return (couponDiscount || resellerDiscount > 0) ? calculateDiscountedValue(rawPrice) : rawPrice;
        })(),
        priceModelId: selectedPriceModel?.id || undefined,
        warrantyTierId: selectedTier?.id || undefined,
        thirdPartyName: thirdPartyName.trim() || undefined,
        thirdPartyPhone: thirdPartyPhone.trim() || undefined,
        resellerDiscountApplied: (() => {
          const d = getResellerDiscountAmount();
          return d > 0 ? d : undefined;
        })(),
      });

      if (usingValidraCheckout && 'validraExpired' in result && result.validraExpired) {
        localStorage.removeItem(validraStorageKey);
        validraFrozenSubmission.current=null;
        setValidraPayment(null);
        setPilotDecision(null);
        if(chosenGift||automaticCouponRef.current){
          setGiftReview(null);
          assigned.refresh();
          setCadastroSubStep("resumo");
          toast.info("Pix anterior vencido. Confira o novo valor com o presente.");
        }else{
          resetAllStates();
          toast.info("Pix vencido. Compra não paga descartada.");
        }
        return;
      }
      if (usingValidraCheckout && 'validraCouponRetry' in result && result.validraCouponRetry) {
        localStorage.removeItem(validraStorageKey);
        validraFrozenSubmission.current=null;
        setValidraPayment(null);
        setPilotDecision(null);
        automaticCouponRef.current=null;
        setCouponCode("");
        setCouponValid(null);
        setCouponDiscount(null);
        setCouponMessage("");
        assigned.refresh();
        setCadastroSubStep("resumo");
        reportSubmitFailure(result.message || 'Revise o cupom e tente novamente.');
        return;
      }
      if (usingValidraCheckout && 'validraPayment' in result && result.validraPayment) {
        setValidraPayment(result.validraPayment);
        return;
      }
      if (isPersistedOrderResult(result)) {
        if (usingValidraCheckout) {
          localStorage.removeItem(validraStorageKey);
          validraFrozenSubmission.current=null;
          setValidraPayment(null);
        }
        if (vipInstallmentActive) {
          persistVipInstallmentRecovery(result.registrationId, vipCheckoutTokenRef.current);
          setSubmitProgress('Finalizando Parcelamento VIP...');
          const cpToken = localStorage.getItem('cp_token') || '';
          const finalized = await finalizeVipInstallmentCheckoutMutation.mutateAsync({
            cpToken,
            phone: phone || undefined,
            checkoutToken: vipCheckoutTokenRef.current,
            registrationId: result.registrationId,
            paymentProofUrl: paymentProofUploadedUrl,
            paymentProofMime: getProofMime(paymentProof),
          });
          if (!finalized?.planId) throw new Error('O pedido foi salvo, mas o contrato parcelado não foi confirmado. Tente finalizar novamente.');
          vipPendingRegistrationIdRef.current = null;
          vipCheckoutTokenRef.current = '';
        }
        // Registrar pedido do revendedor se houver slug ativo
        if (activeResellerSlug && result.registrationId && selectedOption) {
          try {
            await registerResellerOrderMutation.mutateAsync({
              resellerSlug: activeResellerSlug,
              registrationId: result.registrationId,
              customerPhone: phone,
              optionId: selectedOption.id,
            });
          } catch (e) { /* silencioso — não bloqueia o fluxo */ }
        }
        // Salvar dados do pedido para mensagem WhatsApp
        const singlePrice = (() => {
          const rawPrice = getPriceModelServiceValue(selectedPriceModel) || (selectedTier ? globalPromotionPrice(selectedTier, globalPromotion) : selectedOption ? globalPromotionPrice(selectedOption, globalPromotion) : undefined);
          if (!rawPrice) return '';
          const resellerDiscount = getResellerDiscountAmount();
          return (couponDiscount || resellerDiscount > 0) ? calculateDiscountedValue(rawPrice) : rawPrice;
        })();
        setSubmittedOrderData({
          cartItems: [{
            service: selectedProduct?.name || 'N/A',
            nameOption: selectedOption ? `${selectedOption.label}${selectedPriceModel ? ` — ${selectedPriceModel.label}` : ''}` : 'N/A',
            price: singlePrice,
          }],
          answers: answersArray,
          docs: dynamicDocsArray.filter(d => d.url).map(d => ({ label: d.label, url: d.url! })),
          totalValue: singlePrice,
          referrerName: referrerName.trim(),
          referrerPhone: referrerPhone.trim(),
          clientName: clientName.trim() || 'Cliente',
          clientPhone: phone,
          clientCity: clientCity.trim(),
          profilePhotoUrl: String(myProfileQuery.data?.profilePhotoUrl || '').trim() || undefined,
        });
        // Sessão VIP mantida até o cliente confirmar no WhatsApp
        setSuccessMessage('Arquivos enviados com sucesso!');
        const scheduleUrl = (result as any).scheduleUrl;
        const nextScheduleLinks = typeof scheduleUrl === 'string' && scheduleUrl ? [scheduleUrl] : [];
        setAutomaticScheduleLinks(nextScheduleLinks);
        setPostOrderScheduleDecision(nextScheduleLinks.length > 0 ? 'choose' : 'completed');
        setIsSubmitting(false);
        setPostOrderReferralStep('done');
        setStep("success");
        submitLockRef.current = false;
        return;
      } else {
        reportSubmitFailure(result.message || (result.success
          ? 'O servidor não confirmou o registro do pedido. Tente novamente.'
          : 'Erro ao enviar'));
      }
    } catch (error: any) {
      console.error('Erro no envio:', error);
      const msg = error?.message || 'Erro ao enviar. Tente novamente.';
      if (msg.includes('Timeout') || msg.includes('timeout') || msg.includes('network') || msg.includes('Network')) {
        reportSubmitFailure('Conexão lenta. Verifique sua internet e tente novamente.', { duration: 6000 });
      } else if (msg === 'UPLOAD_FAILED') {
        reportSubmitFailure('Não foi possível enviar um documento. Mantenha a tela aberta e tente reenviar o arquivo indicado.', { duration: 9000 });
      } else if (msg === 'PROOF_NOT_UPLOADED') {
        reportSubmitFailure('O comprovante ainda não foi confirmado no servidor. Toque em “Tentar enviar novamente”.', { duration: 8000 });
      } else if (msg.includes('ler arquivo') || msg.includes('Leitura') || msg.includes('cancelada')) {
        // Limpar o comprovante para forçar nova seleção
        setPaymentProof(null);
        setPaymentProofPreview(null);
        reportSubmitFailure('Não foi possível ler o arquivo. Por favor, selecione o comprovante novamente.', { duration: 8000 });
      } else {
        reportSubmitFailure(msg, { duration: 6000 });
      }
    } finally {
      setIsSubmitting(false);
      setSubmitProgress('');
      submitLockRef.current = false;
    }
  };

  // Same existing checkout, with automatic consultation while the payment
  // screen is open. Stop on errors and preserve the explicit consult button.
  useEffect(()=>{
    if(!usingValidraCheckout||!currentValidraPayment||
      step!=="cadastro"||cadastroSubStep!=="pagamento"||isSubmitting||submitFailure)return;
    const timer=window.setTimeout(()=>void handleFinalSubmit(),7000);
    return ()=>window.clearTimeout(timer);
  },[usingValidraCheckout,currentValidraPayment,step,cadastroSubStep,isSubmitting,submitFailure]);

  const needsFileUpload = (product: Product | null, option?: ProductOption | null): boolean => {
    // Se tem opção selecionada, verificar documentos dinâmicos primeiro
    if (option) {
      if (option.documents && option.documents.length > 0) return true;
      return option.requireProfilePhoto === 1 ||
        option.requireCarDocument === 1 ||
        option.requireAlvara === 1 ||
        option.requireCondutaxi === 1;
    }
    // Fallback para produto (sem opções)
    if (!product) return false;
    return product.requireProfilePhoto === 1 ||
      product.requireCarDocument === 1 ||
      product.requireAlvara === 1 ||
      product.requireCondutaxi === 1;
  };

  const handleOptionSelection = (option: ProductOption, tier?: WarrantyTier | null) => {
    setSelectedOption(option);
    setSelectedTier(tier || null);
    setDocFiles({});
    setProfilePhoto(null); setProfilePhotoPreview(null);
    setCarDocument(null); setCarDocumentYear('');
    setAlvaraFile(null); setCondutaxiFile(null);
    setQuestionAnswers({});
    setRestoredFileUrls({ dynamicDocs: {} });
    localStorage.removeItem(UPLOADED_FILES_KEY);
    const optType = option.type?.toLowerCase();
    if (optType === 'pdf-only' || optType === 'pdf' || option.isPdfOnly === 1) {
      setStep("pdf-upload");
    } else if (needsFileUpload(selectedProduct, option)) {
      setStep("upload");
    } else if (option.questions && option.questions.length > 0) {
      setQuestionFlowEndMessage(null); setStep("questions"); setCurrentQuestionIndex(0);
    } else {
      setStep("cadastro"); setCadastroSubStep('dados');
    }
  };

  const startDirectOptionCheckout = (product: Product, option: ProductOption, tier: WarrantyTier | null = null, priceModel: OptionPriceModel | null = null) => {
    setFlowOrigin('storefront');
    storefrontScrollRef.current = typeof window !== 'undefined' ? window.scrollY : 0;
    setSelectedProduct(product);
    setSelectedOption(option);
    setSelectedTier(tier);
    setSelectedPriceModel(priceModel);
    setDocFiles({});
    setProfilePhoto(null); setProfilePhotoPreview(null);
    setCarDocument(null); setCarDocumentYear('');
    setAlvaraFile(null); setCondutaxiFile(null);
    setQuestionAnswers({});
    setRestoredFileUrls({ dynamicDocs: {} });
    localStorage.removeItem(UPLOADED_FILES_KEY);
    const optType = option.type?.toLowerCase();
    if (optType === 'pdf-only' || optType === 'pdf' || option.isPdfOnly === 1) {
      setStep("pdf-upload");
    } else if (needsFileUpload(product, option)) {
      setStep("upload");
    } else if (option.questions && option.questions.length > 0) {
      setStep("questions");
      setCurrentQuestionIndex(0);
    } else {
      setStep("cadastro");
      setCadastroSubStep('dados');
    }
  };

  const handleServiceClick = (product: Product) => {
    setFlowOrigin('legacy');
    setSelectedProduct(product);
    setSelectedOption(null);
    setSelectedTier(null);
    setQuestionAnswers({});
    setDocFiles({});
    setProfilePhoto(null); setProfilePhotoPreview(null);
    setCarDocument(null); setCarDocumentYear('');
    setAlvaraFile(null); setCondutaxiFile(null);
    setRestoredFileUrls({ dynamicDocs: {} });
    localStorage.removeItem(UPLOADED_FILES_KEY);
    if (product.options.length === 0) {
      // Sem opções - sem perguntas
      setSelectedOption(null);
      if (product.isPdfOnly === 1) {
        setStep("pdf-upload");
      } else if (needsFileUpload(product, null)) {
        setStep("upload");
      } else {
        setStep("cadastro"); setCadastroSubStep('dados');
      }
    } else {
      setStep("name-select");
    }
  };

  const resetAllStates = useCallback(() => {
    vipCheckoutTokenRef.current = '';
    vipPendingRegistrationIdRef.current = null;
    setVipInstallmentSelection({ mode: 'cash', installmentCount: 2, frequency: 'monthly', quote: null });
    localStorage.removeItem(PROGRESS_KEY);
    localStorage.removeItem(UPLOADED_FILES_KEY);
    setStep("home"); setSelectedProduct(null); setSelectedOption(null);
    setProfilePhoto(null); setProfilePhotoPreview(null);
    setCarDocument(null); setCarDocumentYear("");
    setAlvaraFile(null); setCondutaxiFile(null);
    setDocFiles({});
    setClientName(''); setClientPhone(''); setClientCity('');
    setReferrerName(''); setReferrerPhone('');
    automaticCouponRef.current=null;
    setSuccessMessage(''); setAutomaticScheduleLinks([]); setPostOrderScheduleDecision('completed'); setCouponCode(''); setCouponValid(null);
    try { sessionStorage.removeItem(POST_ORDER_FLOW_KEY); } catch {}
    try { sessionStorage.removeItem(POST_ORDER_CONFIRMATION_KEY); } catch {}
    setCouponDiscount(null); setCouponMessage('');
    setPaymentProof(null); setPaymentProofPreview(null);
    setPixCopied(false); setIsSubmitting(false); setShowExamplePhoto(false);
    setQuestionAnswers({});
    submitLockRef.current = false;
    setPostOrderReferralStep('question');
    setPostOrderReferralPhone('');
    setPostOrderReferralName('');
    setPostOrderReferralError('');
    setPostOrderReferralSaving(false);
    setIsNewCustomerOrder(false);
    setRestoredFileUrls({ dynamicDocs: {} });
    setFlowOrigin('legacy');
  }, []);

  const returnToFlowOrigin = useCallback(() => {
    if (flowOrigin === 'legacy') {
      setSelectedOption(null);
      setSelectedTier(null);
      setStep('name-select');
      return;
    }

    const destination = flowOrigin;
    resetAllStates();
    if (destination === 'cart') {
      setShowCart(true);
      return;
    }

    requestAnimationFrame(() => {
      window.setTimeout(() => window.scrollTo({ top: storefrontScrollRef.current, behavior: 'auto' }), 0);
    });
  }, [flowOrigin, resetAllStates]);

  // O valor efetivo continua sendo a fonte da cobrança. O valor normal existe apenas
  // como referência para mostrar corretamente o desconto VIP ao cliente.
  const originalValue = getCurrentServiceValue();
  const normalValue = getCurrentNormalServiceValue();
  const normalValueNumber = parseBrazilMoney(normalValue);
  const vipEffectiveValueNumber = parseBrazilMoney(originalValue);
  const vipDiscountValue = isVipCustomer
    ? Math.max(0, normalValueNumber - vipEffectiveValueNumber)
    : 0;
  const hasVipPriceDiscount = vipDiscountValue > 0;

  const hasResellerDiscount = !sitePromoOverrides && getResellerDiscountAmount() > 0;
  // Nao exibir preco promocional de outro produto apos mudar a selecao.
  const couponMatchesSelection = !couponDiscount || (
    (couponDiscount.productId == null ||
      (cart.length > 1
        ? cart.every(item => item.product.id === couponDiscount.productId)
        : selectedProduct?.id === couponDiscount.productId)) &&
    (couponDiscount.optionId == null ||
      (cart.length > 1
        ? cart.every(item => item.option?.id === couponDiscount.optionId)
        : selectedOption?.id === couponDiscount.optionId))
  );
  const activeCouponDiscount = sitePromoOverrides || !couponMatchesSelection ? null : couponDiscount;
  const finalValue = giftApplied&&giftTotals&&!savedValidraAttempt
    ?formatBrazilMoney(giftTotals.totalCents/100)
    :(activeCouponDiscount || hasResellerDiscount) ? calculateDiscountedValue(originalValue) : originalValue;

  // Calcular totais do carrinho: normal para referência e efetivo VIP para cobrança.
  const cartTotals = useMemo(() => {
    if (cart.length <= 1) return { normal: null as number | null, effective: null as number | null };
    let normal = 0;
    let effective = 0;
    for (const item of cart) {
      const normalPrice = sitePromoOverrides ? (item.priceModel ? calculateGlobalPromotionPrice(item.priceModel, globalPromotion).base : item.tier ? calculateGlobalPromotionPrice(item.tier, globalPromotion).base : item.option ? calculateGlobalPromotionPrice(item.option, globalPromotion).base : '0') : (getPriceModelNormalValue(item.priceModel) || item.tier?.price || item.option?.price || '0');
      const effectivePrice = getPriceModelServiceValue(item.priceModel) || (item.tier ? globalPromotionPrice(item.tier, globalPromotion) : item.option ? globalPromotionPrice(item.option, globalPromotion) : '0');
      normal += parseBrazilMoney(normalPrice);
      effective += parseBrazilMoney(effectivePrice);
    }
    return { normal, effective };
  }, [cart, isVipCustomer, globalPromotion, sitePromoOverrides, promotionNowMs]);

  const cartTotal = cartTotals.effective;
  const cartNormalTotal = cartTotals.normal;
  const cartVipDiscountValue = isVipCustomer && cartNormalTotal !== null && cartTotal !== null
    ? Math.max(0, cartNormalTotal - cartTotal)
    : 0;
  const cartHasVipPriceDiscount = cartVipDiscountValue > 0;
  const cartNormalTotalFormatted = cartNormalTotal !== null ? formatBrazilMoney(cartNormalTotal) : null;
  const cartTotalFormatted = cartTotal !== null ? formatBrazilMoney(cartTotal) : null;
  const cartTotalWithDiscount = (cartTotal !== null && (activeCouponDiscount || hasResellerDiscount)) ? calculateDiscountedValue(cartTotalFormatted!) : cartTotalFormatted;

  // Valor a exibir no PIX: à vista mantém o cálculo atual; Parcelamento VIP cobra a entrada quando configurada.
  const cashPixValue = cart.length > 1 ? ((activeCouponDiscount || hasResellerDiscount) ? cartTotalWithDiscount : cartTotalFormatted) : ((activeCouponDiscount || hasResellerDiscount) ? finalValue : originalValue);
  const vipEntryCents = Number(vipInstallmentSelection.quote?.quote?.firstInstallmentAmountCents || 0);
  const vipFirstParcelCents = Number(vipInstallmentSelection.quote?.quote?.installments?.[0]?.amountCents || 0);
  const vipCurrentPixCents = vipEntryCents > 0 ? vipEntryCents : vipFirstParcelCents;
  const pixValue = vipInstallmentSelection.mode === "vip_installment" && vipCurrentPixCents > 0
    ? (vipCurrentPixCents / 100).toFixed(2).replace('.', ',')
    : cashPixValue;

  const getPostOrderCustomerPhotoPreviewUrls = () => {
    const od = submittedOrderData;
    const profilePhotoUrl = String(od?.profilePhotoUrl || myProfileQuery.data?.profilePhotoUrl || '').trim();
    if (!profilePhotoUrl) return { pageUrl: '', imageUrl: '' };
    // Enviar chave curta e estável ao WhatsApp, sem URL codificada dentro de URL.
    // O servidor valida a origem e mantém compatibilidade com links antigos (src=).
    let photoKey = "";
    try {
      const parsed = new URL(profilePhotoUrl);
      if (parsed.protocol === "https:" && parsed.hostname === "midia.h2colombiano.com" &&
          !parsed.username && !parsed.password && !parsed.port && !parsed.search && !parsed.hash &&
          /^\/profile-photos\/[a-zA-Z0-9_-][a-zA-Z0-9._-]{0,220}\.(?:jpg|jpeg|png|webp)$/i.test(parsed.pathname) &&
          !parsed.pathname.includes("..")) {
        photoKey = parsed.pathname.slice(1);
      }
    } catch { /* não enviar um link quebrado */ }
    if (!photoKey) return { pageUrl: '', imageUrl: '' };
    const param = `k=${encodeURIComponent(photoKey)}`;
    return {
      pageUrl: publicSiteUrl(`/link/foto-cliente?${param}`),
      imageUrl: publicSiteUrl(`/link/foto-cliente-img?${param}`),
    };
  };

  const prewarmPostOrderCustomerPhotoPreview = () => {
    const { pageUrl, imageUrl } = getPostOrderCustomerPhotoPreviewUrls();
    if (!pageUrl || !imageUrl) return;
    void fetch(imageUrl, { method: 'GET', cache: 'force-cache', credentials: 'omit' }).catch(() => {});
    void fetch(pageUrl, { method: 'GET', cache: 'force-cache', credentials: 'omit' }).catch(() => {});
  };

  const buildPostOrderWhatsappUrl = () => {
    const od = submittedOrderData;
    const { pageUrl: profilePhotoPreviewUrl } = getPostOrderCustomerPhotoPreviewUrls();
    let msg = profilePhotoPreviewUrl
      ? `${profilePhotoPreviewUrl}\n\nNOVO PEDIDO - ${SITE_NAME}`
      : `NOVO PEDIDO - ${SITE_NAME}`;

    const rName = od?.referrerName || referrerName.trim();
    const rPhone = od?.referrerPhone || referrerPhone.trim();
    if (rName || rPhone) {
      msg += `\nQUEM INDICOU:`;
      if (rName) msg += `\nNome: ${rName}`;
      if (rPhone) msg += `\nTelefone: ${rPhone}`;
    }

    msg += `\nCLIENTE:`;
    msg += `\nNome: ${od?.clientName || clientName}`;
    msg += `\nTelefone: ${od?.clientPhone || clientPhone}`;
    if (od?.clientCity || clientCity) msg += `\nCidade: ${od?.clientCity || clientCity}`;

    const items = od?.cartItems || [];
    if (items.length > 1) {
      items.forEach((item, idx) => {
        msg += `\n\n====== PEDIDO ${idx + 1} DE ${items.length} ======`;
        msg += `\nServico: ${item.service}`;
        msg += `\nOpcao: ${item.nameOption}`;
        if (item.price) msg += `\nValor: ${item.price}`;
        if (item.answers?.length) {
          msg += `\nRESPOSTAS DESTE PEDIDO:`;
          item.answers.forEach(a => { msg += `\n${a.question}: ${a.answer}`; });
        }
      });
      if (od?.totalValue) msg += `\n\nValor Total: ${od.totalValue}`;
    } else if (items.length === 1) {
      msg += `\n\nServico: ${items[0].service}`;
      msg += `\nOpcao: ${items[0].nameOption}`;
      if (items[0].price) msg += `\nValor: ${items[0].price}`;
      if (items[0].answers?.length) {
        msg += `\nRESPOSTAS DESTE PEDIDO:`;
        items[0].answers.forEach(a => { msg += `\n${a.question}: ${a.answer}`; });
      }
    } else {
      msg += `\n\nServico: ${selectedProduct?.name || 'N/A'}`;
      if (selectedOption?.label) msg += `\nOpcao: ${selectedOption.label}`;
      msg += `\nValor: ${pixValue || (couponDiscount || hasResellerDiscount ? finalValue : originalValue)}`;
    }

    msg += `\nComprovante PIX: Enviado`;

    const answers = od?.answers || [];
    if (answers.length > 0) {
      msg += `\n\nRESPOSTAS DO FORMULARIO:`;
      answers.forEach(answer => {
        msg += `\n-------------------------`;
        msg += `\n*************************`;
        msg += `\n${answer.question}`;
        msg += `\n${answer.answer}`;
      });
      msg += `\n-------------------------`;
      msg += `\n*************************`;
    }

    const docs = od?.docs || [];
    if (docs.length > 0) {
      msg += `\n\nARQUIVOS:`;
      docs.forEach(doc => {
        msg += `\n-------------------------`;
        msg += `\n*************************`;
        msg += `\n${doc.label}`;
        msg += `\n${doc.url}`;
      });
      msg += `\n-------------------------`;
      msg += `\n*************************`;
    }

    return `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeWhatsappMessage(msg)}`;
  };

  useEffect(() => {
    if (step !== 'success') return;
    prewarmPostOrderCustomerPhotoPreview();
  }, [
    step,
    submittedOrderData?.profilePhotoUrl,
    myProfileQuery.data?.profilePhotoUrl,
  ]);

  const persistPostOrderScheduleFlow = (links: string[], currentIndex: number) => {
    const whatsappUrl = buildPostOrderWhatsappUrl();
    try {
      sessionStorage.setItem(POST_ORDER_FLOW_KEY, JSON.stringify({
        version: 2,
        scheduleLinks: links,
        currentIndex,
        submittedOrderData,
        whatsappUrl,
        createdAt: Date.now(),
      }));
    } catch {
      // O pedido continua salvo; apenas a retomada automática fica indisponível.
    }
  };

  const startPostOrderScheduleNow = () => {
    prewarmPostOrderCustomerPhotoPreview();
    const validLinks = automaticScheduleLinks.filter(link => scheduleTokenFromUrl(link));
    if (validLinks.length === 0) {
      setPostOrderScheduleDecision('completed');
      return;
    }
    const whatsappUrl = buildPostOrderWhatsappUrl();
    if (!whatsappUrl) {
      toast.error('Não foi possível preparar a mensagem do pedido para o WhatsApp.');
      return;
    }
    setPostOrderScheduleDecision('now');
    persistPostOrderScheduleFlow(validLinks, 0);
    window.location.href = validLinks[0];
  };

  useEffect(() => {
    if (profilePhoto) {
      const url = URL.createObjectURL(profilePhoto);
      setProfilePhotoPreview(url);
      return () => URL.revokeObjectURL(url);
    } else if (!restoredFileUrls.profilePhoto) {
      // Só limpa preview se NÃO houver URL restaurada do banco
      setProfilePhotoPreview(null);
    }
  }, [profilePhoto, restoredFileUrls.profilePhoto]);

  const EXAMPLE_PHOTO_URL = settings?.example_photo_url || "https://d2xsxph8kpxj0f.cloudfront.net/310519663543456340/RjBUSWZB6B8QJu724zr2z2/exemplo-foto-perfil_5421e597.png";
  const displayPhotoUrl = profilePhotoPreview || EXAMPLE_PHOTO_URL;
  const isClientPhoto = !!profilePhotoPreview;

  // Detectar se um documento dinâmico é "Foto de Perfil" pelo label
  const isProfilePhotoDoc = (label: string): boolean => {
    const normalized = label.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    return normalized.includes('foto') && (normalized.includes('perfil') || normalized.includes('profile'));
  };

  // Gerar previews para documentos dinâmicos (imagens)
  useEffect(() => {
    const newPreviews: Record<number, string> = {};
    const toRevoke: string[] = [];
    Object.entries(docFiles).forEach(([idStr, file]) => {
      const id = Number(idStr);
      if (file.type.startsWith('image/')) {
        const url = URL.createObjectURL(file);
        newPreviews[id] = url;
      }
    });
    // Preservar previews restaurados do banco (URLs do servidor) que não foram substituídos por File local
    Object.entries(restoredFileUrls.dynamicDocs).forEach(([idStr, serverUrl]) => {
      const id = Number(idStr);
      if (!newPreviews[id]) {
        newPreviews[id] = serverUrl;
      }
    });
    // Preservar preview do carro restaurado
    if (restoredFileUrls.carDocument && !newPreviews[-1]) {
      newPreviews[-1] = restoredFileUrls.carDocument;
    }
    // Revocar URLs antigas (apenas objectURLs criadas localmente, não URLs do servidor)
    Object.values(docFilePreviews).forEach(url => {
      if (url.startsWith('blob:') && !Object.values(newPreviews).includes(url)) toRevoke.push(url);
    });
    setDocFilePreviews(newPreviews);
    return () => { toRevoke.forEach(url => URL.revokeObjectURL(url)); };
  }, [docFiles, restoredFileUrls.dynamicDocs, restoredFileUrls.carDocument]);

  // ========== COMPONENTES DE UPLOAD REUTILIZÁVEIS ==========
  const renderPhotoExample = () => (
    <div className="bg-blue-900/40 border border-blue-500/40 rounded-xl p-3">
      <p className="text-blue-300 font-bold text-sm mb-2 text-center">{isClientPhoto ? "Sua foto de perfil" : "Exemplo de foto de perfil"} <span className="text-blue-400/70 text-xs">(toque para ampliar)</span>:</p>
      <div className="flex items-start gap-3">
        <div className={`w-20 h-20 rounded-full overflow-hidden flex-shrink-0 border-2 ${isClientPhoto ? 'border-green-400' : 'border-blue-400'} shadow-lg cursor-pointer hover:scale-105 transition-all duration-200 relative group`}
          onClick={() => setShowExamplePhoto(true)}>
          <img src={displayPhotoUrl} alt={isClientPhoto ? "Sua foto" : "Exemplo"} className="w-full h-full object-cover" />
          <div className="absolute inset-0 bg-black/30 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity rounded-full">
            <ImageIcon className="w-5 h-5 text-white" />
          </div>
        </div>
        <div>
          {isClientPhoto ? (
            <div className="text-green-300 text-xs space-y-0.5">
              <p className="font-bold text-green-400">Foto selecionada!</p>
              <p>{profilePhoto?.name}</p>
            </div>
          ) : (
            <ul className="text-blue-200/80 text-xs space-y-0.5">
              <li>Foto frontal do rosto, bem iluminada</li>
              <li>Sem óculos escuros ou boné</li>
              <li>Fundo neutro (parede branca ou clara)</li>
              <li>Somente você na foto</li>
            </ul>
          )}
        </div>
      </div>
    </div>
  );

  const renderProfilePhotoInput = (inputId: string) => {
    const cameraInputId = `${inputId}-camera`;
    const galleryInputId = `${inputId}-gallery`;
    
    return (
      <div>
        <label className="block text-black font-semibold mb-2 bg-white px-2 py-1 rounded">Foto de Perfil OBRIGATÓRIO</label>
        
        <input 
          type="file" 
          id={cameraInputId} 
          accept="image/*" 
          capture="user"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) {
              if (!["image/jpeg", "image/jpg", "image/png", "image/webp", "image/heic", "image/heif"].includes(file.type)) { 
                toast.error("Foto deve ser JPG, PNG ou WebP"); 
                return; 
              }
              setProfilePhoto(file); 
              toast.success(`Foto ${file.name} selecionada`);
              // Upload imediato ao S3
              void (async () => {
                const phone = clientPhone.trim() || 'temp';
                const prepared = await prepareForUpload(file);
                const result = await uploadFileToServer(prepared, 'foto-perfil', phone);
                if (result) {
                  saveUploadedFileUrl('profilePhoto', result.url, result.mimeType);
                  setRestoredFileUrls(prev => ({ ...prev, profilePhoto: result.url }));
                }
              })();
            }
            e.target.value = '';
          }}
        />
        
        <input 
          type="file" 
          id={galleryInputId} 
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) {
              if (!["image/jpeg", "image/jpg", "image/png", "image/webp", "image/heic", "image/heif"].includes(file.type)) { 
                toast.error("Foto deve ser JPG, PNG ou WebP"); 
                return; 
              }
              setProfilePhoto(file); 
              toast.success(`Foto ${file.name} selecionada`);
              // Upload imediato ao S3
              void (async () => {
                const phone = clientPhone.trim() || 'temp';
                const prepared = await prepareForUpload(file);
                const result = await uploadFileToServer(prepared, 'foto-perfil', phone);
                if (result) {
                  saveUploadedFileUrl('profilePhoto', result.url, result.mimeType);
                  setRestoredFileUrls(prev => ({ ...prev, profilePhoto: result.url }));
                }
              })();
            }
            e.target.value = '';
          }}
        />
        
        <div className="flex gap-2">
          <button 
            onClick={() => document.getElementById(cameraInputId)?.click()}
            className="flex-1 px-4 py-2 bg-blue-600 border border-blue-700 hover:bg-blue-700 text-white font-semibold rounded-lg transition-all duration-300 flex items-center justify-center gap-2 text-sm">
            📷 Câmera
          </button>
          <button 
            onClick={() => document.getElementById(galleryInputId)?.click()}
            className="flex-1 px-4 py-2 bg-purple-600 border border-purple-700 hover:bg-purple-700 text-white font-semibold rounded-lg transition-all duration-300 flex items-center justify-center gap-2 text-sm">
            🖼️ Galeria
          </button>
        </div>
        
        {profilePhoto ? (
          <div className="mt-2 text-green-400 text-sm font-semibold flex items-center gap-2">
            ✓ {profilePhoto.name}
          </div>
        ) : restoredFileUrls.profilePhoto ? (
          <div className="mt-2 text-green-400 text-sm font-semibold flex items-center gap-2">
            ✅ Foto já enviada anteriormente
          </div>
        ) : null}
      </div>
    );
  };

  const renderVehicleWarning = () => {
    if (!showVehicleWarning) return null;
    return (
      <div className="bg-amber-900/40 border border-amber-500/50 rounded-xl p-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 bg-amber-600/30 rounded-lg flex items-center justify-center flex-shrink-0">
            <Car className="w-5 h-5 text-amber-400" />
          </div>
          <div>
            <p className="text-amber-300 font-bold text-sm flex items-center gap-1"><AlertTriangle className="w-4 h-4" /> ATENÇÃO</p>
            <p className="text-amber-200/80 text-xs mt-0.5">O veículo deve ser a partir do <strong className="text-amber-100">ano 2016</strong>.</p>
          </div>
        </div>
      </div>
    );
  };

  const renderCarDocInput = (inputId: string) => (
    <div>
      <label className="block text-black font-semibold mb-2 bg-white px-2 py-1 rounded">Documento do Carro (PDF ou JPG) OBRIGATÓRIO</label>
      <input type="file" id={inputId} accept=".pdf,.jpg,.jpeg" className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) {
            if (!["application/pdf", "image/jpeg", "image/jpg"].includes(file.type)) { toast.error("Deve ser PDF ou JPG"); return; }
            setCarDocument(file); toast.success(`Documento ${file.name} selecionado`);
            // Upload imediato ao S3
            void (async () => {
              const phone = clientPhone.trim() || 'temp';
              const prepared = await prepareForUpload(file);
              const result = await uploadFileToServer(prepared, 'documento-carro', phone);
              if (result) {
                saveUploadedFileUrl('carDocument', result.url, result.mimeType);
                setRestoredFileUrls(prev => ({ ...prev, carDocument: result.url }));
              }
            })();
          }
        }}
      />
      <button onClick={() => document.getElementById(inputId)?.click()}
        className={`w-full px-4 py-2 border font-semibold rounded-lg transition-all duration-300 flex items-center justify-center gap-2 text-sm ${(carDocument || restoredFileUrls.carDocument) ? 'bg-green-700 border-green-600 text-green-200' : 'bg-red-700 border-red-800 hover:bg-red-800 text-green-400'}`}>
        📎 {carDocument ? carDocument.name : restoredFileUrls.carDocument ? '✅ Já enviado' : "Selecionar Documento"}
      </button>
    </div>
  );

  const renderExtras = () => {
    const reqSrc = selectedOption || selectedProduct;
    const extras = [];
    if (reqSrc?.requireAlvara === 1) {
      extras.push(
        <div key="alvara">
          <label className="block text-black font-semibold mb-2 bg-white px-2 py-1 rounded">Alvará (PDF ou JPG) OBRIGATÓRIO</label>
          <input type="file" id="alvara-upload" accept=".pdf,.jpg,.jpeg" className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) {
                if (!["application/pdf", "image/jpeg", "image/jpg"].includes(file.type)) { toast.error("Alvará deve ser PDF ou JPG"); return; }
                setAlvaraFile(file); toast.success(`Alvará ${file.name} selecionado`);
                // Upload imediato ao S3
                void (async () => {
                  const phone = clientPhone.trim() || 'temp';
                  const prepared = await prepareForUpload(file);
                  const result = await uploadFileToServer(prepared, 'alvara', phone);
                  if (result) {
                    saveUploadedFileUrl('alvara', result.url, result.mimeType);
                    setRestoredFileUrls(prev => ({ ...prev, alvara: result.url }));
                  }
                })();
              }
            }}
          />
          <button onClick={() => document.getElementById("alvara-upload")?.click()}
            className={`w-full px-4 py-2 border font-semibold rounded-lg transition-all duration-300 flex items-center justify-center gap-2 text-sm ${(alvaraFile || restoredFileUrls.alvara) ? 'bg-green-700 border-green-600 text-green-200' : 'bg-red-700 border-red-800 hover:bg-red-800 text-green-400'}`}>
            📎 {alvaraFile ? alvaraFile.name : restoredFileUrls.alvara ? '✅ Já enviado' : "Selecionar Alvará"}
          </button>
        </div>
      );
    }
    if (reqSrc?.requireCondutaxi === 1) {
      extras.push(
        <div key="condutaxi">
          <label className="block text-black font-semibold mb-2 bg-white px-2 py-1 rounded">Condutaxi (PDF ou JPG) OBRIGATÓRIO</label>
          <input type="file" id="condutaxi-upload" accept=".pdf,.jpg,.jpeg" className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) {
                if (!["application/pdf", "image/jpeg", "image/jpg"].includes(file.type)) { toast.error("Condutaxi deve ser PDF ou JPG"); return; }
                setCondutaxiFile(file); toast.success(`Condutaxi ${file.name} selecionado`);
                // Upload imediato ao S3
                void (async () => {
                  const phone = clientPhone.trim() || 'temp';
                  const prepared = await prepareForUpload(file);
                  const result = await uploadFileToServer(prepared, 'condutaxi', phone);
                  if (result) {
                    saveUploadedFileUrl('condutaxi', result.url, result.mimeType);
                    setRestoredFileUrls(prev => ({ ...prev, condutaxi: result.url }));
                  }
                })();
              }
            }}
          />
          <button onClick={() => document.getElementById("condutaxi-upload")?.click()}
            className={`w-full px-4 py-2 border font-semibold rounded-lg transition-all duration-300 flex items-center justify-center gap-2 text-sm ${(condutaxiFile || restoredFileUrls.condutaxi) ? 'bg-green-700 border-green-600 text-green-200' : 'bg-red-700 border-red-800 hover:bg-red-800 text-green-400'}`}>
            📎 {condutaxiFile ? condutaxiFile.name : restoredFileUrls.condutaxi ? '✅ Já enviado' : "Selecionar Condutaxi"}
          </button>
        </div>
      );
    }
    return extras;
  };

  const renderQuestions = () => {
    const qs = selectedOption?.questions || [];
    if (qs.length === 0) return null;

    // Determinar quais perguntas estão visíveis com base nas respostas atuais
    const isQuestionVisible = (q: ProductQuestion): boolean => {
      if (!q.parentQuestionId) return true; // sem pai = sempre visível
      const parentAnswer = questionAnswers[q.parentQuestionId]?.trim() || "";
      if (!q.triggerOption) return !!parentAnswer; // qualquer resposta ativa
      return parentAnswer === q.triggerOption;
    };

    return (
      <div className="bg-purple-500/10 border border-purple-500/30 rounded-lg p-3">
        <p className="text-purple-400 font-bold text-sm mb-3 text-center">INFORMAÇÕES ADICIONAIS</p>
        <div className="space-y-3">
          {qs.filter(q => isQuestionVisible(q)).map(q => (
            <div key={q.id} ref={el => { questionRefs.current[q.id] = el; }}>
              {(q.questionPresentation !== 'audio' || q.showQuestionTextWithAudio === 1) && (
                <Label className="text-white mb-1 block text-xs">
                  {q.question} {q.isRequired === 1 && <span className="text-red-400">*</span>}
                </Label>
              )}
              {q.questionPresentation === 'audio' && q.questionAudioUrl && (
                <div className="mb-2 rounded-lg border border-cyan-400/40 bg-cyan-500/10 p-2">
                  <p className="mb-1 text-[11px] font-bold text-cyan-200">🔊 Ouça a pergunta</p>
                  <audio controls preload="metadata" src={q.questionAudioUrl} className="h-8 w-full" />
                </div>
              )}
              {q.fieldType === 'select' && q.options ? (() => {
                // Verificar se as opções têm cores (formato JSON enriquecido)
                let parsedOpts: Array<{ label: string; color: string | null }> | null = null;
                try {
                  const p = JSON.parse(q.options!);
                  if (Array.isArray(p) && p[0]?.label !== undefined) parsedOpts = p;
                } catch {}
                if (parsedOpts) {
                  return (
                    <div className="flex flex-wrap gap-2">
                      {parsedOpts.map((opt, i) => {
                        const isSelected = questionAnswers[q.id] === opt.label;
                        const color = opt.color || '#6b7280';
                        const isBlocking = (opt as any).blocking === true;
                        return (
                          <button
                            key={i}
                            type="button"
                            onClick={() => {
                              setQuestionAnswers(prev => ({ ...prev, [q.id]: opt.label }));
                              if (isBlocking) {
                                // Registrar aviso no cadastro do cliente
                                const phone = clientPhone || '';
                                if (phone) {
                                  addBlockingNoteMutation.mutate({ phone, question: q.question, answer: opt.label });
                                }
                                // Deslogar imediatamente
                                localStorage.removeItem('walk_access_granted');
                                localStorage.removeItem('walk_access_code');
                                localStorage.removeItem('walk_access_type');
                                localStorage.removeItem('walk_access_expires');
                                localStorage.removeItem('vip_allowed_products');
                                localStorage.removeItem('walk_client_phone');
                                setBlockedByQuestion({ question: q.question, answer: opt.label });
                              } else {
                                // Limpar bloqueio se mudou para opção não-bloqueante
                                setBlockedByQuestion(null);
                                scrollToNextQuestion(q.id, qs, opt.label);
                              }
                            }}
                            className="px-4 py-2 rounded-xl text-sm font-bold transition-all border-2"
                            style={{
                              backgroundColor: isSelected ? color : color + '22',
                              color: isSelected ? '#fff' : color,
                              borderColor: color,
                              transform: (highlightedAnswer?.qId === q.id && highlightedAnswer?.label === opt.label) ? 'scale(1.15)' : isSelected ? 'scale(1.05)' : 'scale(1)',
                              boxShadow: (highlightedAnswer?.qId === q.id && highlightedAnswer?.label === opt.label) ? `0 0 24px ${color}cc` : isSelected ? `0 0 12px ${color}66` : 'none',
                              transition: 'all 0.15s ease',
                            }}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  );
                }
                return (
                  <select
                    value={questionAnswers[q.id] || ""}
                    onChange={(e) => { commitAnswerChange(q.id, e.target.value); }}
                    style={{ backgroundColor: '#ffffff', color: '#000000', fontSize: '16px', textAlign: 'center', border: '2px double #000', borderRadius: '8px', padding: '8px 12px', width: '100%', fontWeight: 500 }}
                  >
                    <option value="">Selecione...</option>
                    {(() => {
                      let opts: string[] = [];
                      try {
                        const p = JSON.parse(q.options!);
                        if (Array.isArray(p)) opts = p.map((o: any) => typeof o === 'string' ? o : (o.label || String(o)));
                        else opts = q.options!.split(',').map(o => o.trim()).filter(Boolean);
                      } catch {
                        opts = q.options!.split(',').map(o => o.trim()).filter(Boolean);
                      }
                      return opts.map((opt, i) => <option key={i} value={opt}>{opt}</option>);
                    })()}
                  </select>
                );
              })() : q.fieldType === 'audio' ? (
                selectedProduct && selectedOption ? <QuestionAudioRecorder
                  questionId={q.id}
                  productId={selectedProduct.id}
                  optionId={selectedOption.id}
                  flowId={questionAudioFlowId}
                  phone={clientPhone || localStorage.getItem('walk_client_phone') || undefined}
                  minDurationSeconds={q.audioMinDurationSeconds || 1}
                  maxDurationSeconds={q.audioMaxDurationSeconds || 120}
                  allowRerecord={q.allowAudioRerecord !== 0}
                  allowFileUpload={q.allowAudioFileUpload !== 0}
                  helpText={q.helpText}
                  value={questionAudioAnswers[q.id]}
                  onConfirmed={audio => { commitAnswerChange(q.id, 'Áudio anexado'); setQuestionAudioAnswers(prev => ({ ...prev, [q.id]: audio })); }}
                  onClear={() => { setQuestionAudioAnswers(prev => { const next = { ...prev }; delete next[q.id]; return next; }); setQuestionAnswers(prev => { const next = { ...prev }; delete next[q.id]; return next; }); }}
                /> : null
              ) : q.fieldType === 'textarea' ? (
                <textarea
                  value={questionAnswers[q.id] || ""}
                  onChange={(e) => { commitAnswerChange(q.id, e.target.value); }}
                  placeholder="Digite aqui..."
                  className="w-full rounded-md p-2 text-sm"
                  style={{ backgroundColor: '#ffffff', color: '#000000', border: '2px double #000' }}
                  rows={3}
                />
              ) : (
                <Input
                  type="text"
                  value={questionAnswers[q.id] || ""}
                  onChange={(e) => setQuestionAnswers(prev => ({ ...prev, [q.id]: e.target.value }))}
                  placeholder="Digite aqui..."
                  className="border-2 text-center placeholder-black/50"
                  style={{ backgroundColor: '#ffffff', color: '#000000', fontSize: '16px', borderStyle: 'double', borderColor: '#000' }}
                />
              )}
            </div>
          ))}
        </div>
      </div>
    );
  };

  const hasQuestions = selectedOption?.questions && selectedOption.questions.length > 0;

  const validateUploadsAndProceed = () => {
    // Validar documentos dinâmicos
    if (hasDynamicDocs) {
      for (const doc of dynamicDocs) {
        // Aceitar File local OU URL já salva no servidor
        if (!docFiles[doc.id] && !restoredFileUrls.dynamicDocs[doc.id]) {
          toast.error(`Envie o documento: ${doc.label}`);
          return;
        }
      }
    } else {
      const reqSrc = selectedOption || selectedProduct;
      if (reqSrc?.requireProfilePhoto === 1 && !profilePhoto && !restoredFileUrls.profilePhoto) { toast.error('Selecione a foto de perfil'); return; }
      if (reqSrc?.requireCarDocument === 1 && !carDocument && !restoredFileUrls.carDocument) { toast.error('Selecione o documento do carro'); return; }
      if (reqSrc?.requireAlvara === 1 && !alvaraFile && !restoredFileUrls.alvara) { toast.error('Selecione o Alvará'); return; }
      if (reqSrc?.requireCondutaxi === 1 && !condutaxiFile && !restoredFileUrls.condutaxi) { toast.error('Selecione o Condutaxi'); return; }
    }
    if (hasQuestions) { setQuestionFlowEndMessage(null); setStep("questions"); setCurrentQuestionIndex(0); } else { setStep("cadastro"); setCadastroSubStep('dados'); }
  };

  // ========== RENDER ==========
  return (
    <div className="min-h-screen bg-background">

      {/* ========== TELA DE ESCOLHA MANIFESTO ========== */}
      {botEnabled && showBotChoice && (
        <div className="fixed inset-0 z-[9995] flex flex-col bg-zinc-950">
          {/* Fundo gradiente sutil */}
          <div className="absolute inset-0 bg-gradient-to-b from-violet-950/40 via-zinc-950 to-zinc-950 pointer-events-none" />

          <div className="relative flex-1 flex flex-col items-center justify-center px-6 pb-8">

            {/* Cabeçalho visual da atendente */}
            <div className="mb-6 flex flex-col items-center gap-3">
              <div className="relative">
                {settings?.bot_assistant_avatar ? (
                  <img src={settings.bot_assistant_avatar} alt={settings?.bot_assistant_name || 'Colombia'} className="w-28 h-28 rounded-full object-cover shadow-2xl shadow-violet-500/40 ring-4 ring-violet-500/30" />
                ) : (
                  <div className="w-28 h-28 rounded-full bg-gradient-to-br from-violet-500 to-blue-600 flex items-center justify-center shadow-2xl shadow-violet-500/40 ring-4 ring-violet-500/30">
                    <span className="text-5xl select-none">👨‍💻</span>
                  </div>
                )}
                <div className="absolute bottom-1 right-1 w-5 h-5 bg-emerald-400 rounded-full border-2 border-zinc-950 shadow-lg">
                  <div className="absolute inset-0 rounded-full bg-emerald-400 animate-ping opacity-60" />
                </div>
              </div>
              <div className="text-center">
                <h2 className="text-2xl font-black tracking-wide" style={{ color: settings?.bot_assistant_name_color || '#ffffff' }}>{settings?.bot_assistant_name || 'Colombia'}</h2>
                <p className="text-emerald-400 text-xs font-semibold mt-0.5">● Online agora — pronto para te atender</p>
              </div>
            </div>

            {/* Botões de escolha */}
            <div className="w-full max-w-sm space-y-3">
              {/* Botão principal — com assistente */}
              <button
                onClick={() => { setShowBotChoice(false); setShowColombiaBot(true); }}
                className="w-full flex items-center gap-4 px-5 py-4 rounded-2xl bg-gradient-to-r from-violet-600 to-blue-600 hover:from-violet-500 hover:to-blue-500 active:scale-[0.97] transition-all shadow-xl shadow-violet-500/30 border border-violet-400/30"
              >
                <div className="w-11 h-11 rounded-xl bg-white/20 flex items-center justify-center shrink-0 text-xl">
                  👨‍💻
                </div>
                <div className="flex-1 text-left">
                  <p className="font-black text-white text-sm">{settings?.bot_btn_primary_text || `QUERO AJUDA DO ${(settings?.bot_assistant_name || 'COLOMBIA').toUpperCase()}`}</p>
                  <p className="text-violet-200 text-xs mt-0.5">{settings?.bot_btn_primary_sub || 'Atendimento guiado passo a passo'}</p>
                </div>
                <svg xmlns="http://www.w3.org/2000/svg" className="w-5 h-5 text-white/60 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 5l7 7-7 7" /></svg>
              </button>

              {/* Botão secundário — manual */}
              <button
                onClick={() => setShowBotChoice(false)}
                className="w-full flex items-center gap-4 px-5 py-4 rounded-2xl bg-zinc-800/80 hover:bg-zinc-700/80 border border-zinc-700 active:scale-[0.97] transition-all"
              >
                <div className="w-11 h-11 rounded-xl bg-zinc-700 flex items-center justify-center shrink-0 text-xl">
                  📋
                </div>
                <div className="flex-1 text-left">
                  <p className="font-bold text-zinc-200 text-sm">{settings?.bot_btn_secondary_text || 'PREFIRO FAZER SOZINHO'}</p>
                  <p className="text-zinc-500 text-xs mt-0.5">{settings?.bot_btn_secondary_sub || 'Navegar pelo site manualmente'}</p>
                </div>
                <svg xmlns="http://www.w3.org/2000/svg" className="w-5 h-5 text-zinc-600 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========== MODAL DE PROPAGANDA OBRIGATÓRIA ========== */}
      {adVisible && adCampaign && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/90 backdrop-blur-md p-2 sm:p-4">
          <div
            className="relative w-full rounded-2xl overflow-hidden shadow-2xl flex flex-col"
            style={{ border: '1.5px solid rgba(0,200,255,0.35)', boxShadow: '0 0 40px 4px rgba(0,180,255,0.15), 0 8px 32px rgba(0,0,0,0.8)', maxWidth: '520px', maxHeight: '96vh' }}
          >
            <div className="absolute top-3 left-3 z-10 flex items-center gap-1.5 bg-black/70 backdrop-blur-sm rounded-full px-3 py-1 border border-white/10">
              <span className="text-xs text-gray-300 font-medium">Exibição obrigatória</span>
            </div>
            <div className="bg-[#080c1e] flex flex-col">
              {adCampaign.type === 'image' && adCampaign.imageUrl ? (
                <img src={adCampaign.imageUrl} alt={adCampaign.title || 'Propaganda'} className="w-full object-contain" style={{ maxHeight: '55vh', minHeight: '200px' }} />
              ) : adCampaign.type === 'video' && adCampaign.videoUrl ? (
                <div className="w-full relative bg-black" style={{ maxHeight: '60vh' }}>
                  <video
                    src={adCampaign.videoUrl}
                    className="w-full object-contain"
                    style={{ display: 'block', maxHeight: '60vh', width: '100%' }}
                    autoPlay playsInline muted crossOrigin="anonymous"
                    ref={(el) => { if (el) { el.muted = false; el.play().catch(() => { el.muted = true; el.play().catch(() => {}); }); } }}
                    onTimeUpdate={(e) => {
                      const v = e.currentTarget;
                      if (v.duration && v.duration > 0) {
                        const pct = Math.min(100, Math.round((v.currentTime / v.duration) * 100));
                        setAdProgress(pct);
                        if (pct >= 100) setAdCanClose(true);
                      }
                    }}
                    onEnded={() => {
                      setAdProgress(100);
                      setAdCanClose(true);
                      setTimeout(() => setAdVisible(false), 250);
                    }}
                    />
                </div>
              ) : (
                <div className="w-full h-40 flex items-center justify-center bg-gradient-to-br from-blue-900/40 to-cyan-900/30">
                  <span className="text-4xl">📢</span>
                </div>
              )}
              {(adCampaign.title || adCampaign.description) && (
                <div className="px-4 pt-3 pb-1">
                  {adCampaign.title && <p className="text-white font-bold text-base">{adCampaign.title}</p>}
                  {adCampaign.description && <p className="text-gray-400 text-sm mt-0.5">{adCampaign.description}</p>}
                </div>
              )}
              <div className="px-4 pt-3 pb-4">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs text-gray-400">{adCanClose ? 'Propaganda concluída' : adCampaign.type === 'video' ? 'Reproduzindo vídeo' : `Encerrando em ${Math.ceil((adCampaign.requiredSeconds || 20) * (1 - adProgress / 100))}s`}</span>
                  <span className="text-xs font-bold" style={{ color: adProgress < 30 ? '#ef4444' : adProgress < 70 ? '#f59e0b' : adProgress < 100 ? '#00d4ff' : '#22c55e' }}>{adProgress}%</span>
                </div>
                <div className="w-full h-2.5 rounded-full overflow-hidden" style={{ background: 'rgba(255,255,255,0.08)' }}>
                  <div className="h-full rounded-full transition-all duration-200" style={{ width: `${adProgress}%`, background: adProgress < 30 ? 'linear-gradient(90deg, #ef4444, #f97316)' : adProgress < 70 ? 'linear-gradient(90deg, #f59e0b, #fbbf24)' : adProgress < 100 ? 'linear-gradient(90deg, #00d4ff, #0ea5e9)' : 'linear-gradient(90deg, #22c55e, #4ade80)' }} />
                </div>
                {adCampaign.linkUrl && (
                  <a href={adCampaign.linkUrl} target={adCampaign.linkTarget || '_blank'} rel="noopener noreferrer" className="mt-3 block w-full text-center py-2 rounded-lg text-sm font-semibold text-white transition-all" style={{ background: 'linear-gradient(90deg, #0ea5e9, #06b6d4)', boxShadow: '0 0 16px rgba(14,165,233,0.3)' }}>
                    {adCampaign.linkText || 'Saiba Mais'}
                  </a>
                )}
                <button onClick={() => adCanClose && setAdVisible(false)} disabled={!adCanClose} className="mt-3 w-full py-2.5 rounded-lg text-sm font-semibold transition-all" style={{ background: adCanClose ? 'rgba(255,255,255,0.1)' : 'rgba(255,255,255,0.03)', color: adCanClose ? '#fff' : '#555', border: adCanClose ? '1px solid rgba(255,255,255,0.2)' : '1px solid rgba(255,255,255,0.05)', cursor: adCanClose ? 'pointer' : 'not-allowed' }}>
                  {adCanClose ? 'Fechar propaganda ✕' : adCampaign.type === 'video' ? 'Aguarde o fim do vídeo' : `Aguarde ${Math.ceil((adCampaign.requiredSeconds || 20) * (1 - adProgress / 100))}s para fechar`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========== MODAL: RETOMADA DE PROGRESSO ========== */}
      {showResumeModal && (
        <div className="fixed inset-0 z-[300] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="backdrop-blur-md border border-yellow-500/40 rounded-2xl p-6 max-w-sm w-full shadow-2xl" style={{ backgroundColor: 'rgba(10, 10, 30, 0.97)' }}>
            <div className="text-center mb-4">
              <div className="text-4xl mb-2">⏸️</div>
              <h3 className="text-xl font-bold text-white">Pedido em andamento</h3>
              <p className="text-white/60 text-sm mt-1">Você tem um pedido não finalizado:</p>
              <div className="mt-2 px-3 py-2 bg-yellow-500/10 border border-yellow-500/30 rounded-lg">
                <p className="text-yellow-300 font-semibold text-sm">{savedProgressLabel}</p>
              </div>
            </div>
            <p className="text-white/70 text-sm text-center mb-5">Deseja continuar de onde parou ou começar um novo pedido?</p>
            <div className="space-y-3">
              <button
                onClick={restoreProgress}
                className="w-full px-4 py-3 bg-gradient-to-r from-green-600 to-emerald-600 hover:from-green-500 hover:to-emerald-500 text-white font-bold rounded-xl transition-all duration-200 text-sm"
              >
                ▶️ Continuar de onde parei
              </button>
              <button
                onClick={handleStartFresh}
                className="w-full px-4 py-3 bg-white/10 hover:bg-white/20 text-white/80 font-semibold rounded-xl transition-all duration-200 text-sm"
              >
                🔄 Começar do início
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal FAQ */}
      {showFaqModal && faqData && (
        <div className="fixed inset-0 z-[200] flex items-end justify-center bg-black/70 backdrop-blur-sm" onClick={() => setShowFaqModal(false)}>
          <div
            className="w-full max-w-lg rounded-t-2xl overflow-hidden shadow-2xl"
            style={{ maxHeight: '85vh' }}
            onClick={e => e.stopPropagation()}
          >
            {/* Header */}
            <div className="px-5 py-4 flex items-start justify-between" style={{ backgroundColor: faqData.config.headerColor }}>
              <div>
                <h2 className="font-bold text-lg leading-tight" style={{ color: faqData.config.headerTextColor }}>
                  {faqData.config.title}
                </h2>
                {faqData.config.subtitle && (
                  <p className="text-sm mt-1 opacity-80" style={{ color: faqData.config.headerTextColor }}>
                    {faqData.config.subtitle}
                  </p>
                )}
              </div>
              <button onClick={() => setShowFaqModal(false)} className="ml-3 mt-0.5 opacity-70 hover:opacity-100" style={{ color: faqData.config.headerTextColor }}>
                <X size={22} />
              </button>
            </div>
            {/* Perguntas */}
            <div className="bg-gray-900 overflow-y-auto" style={{ maxHeight: 'calc(85vh - 80px)' }}>
              {faqData.items.map((item, idx) => (
                <div key={item.id} className="border-b border-gray-800 last:border-0">
                  <button
                    className="w-full px-5 py-4 flex items-center justify-between gap-3 text-left hover:bg-gray-800/50 transition-colors"
                    onClick={() => setFaqOpenIndex(faqOpenIndex === idx ? null : idx)}
                  >
                    <span className="font-semibold text-sm" style={{ color: faqData.config.accentColor }}>
                      ❓ {item.question}
                    </span>
                    <ChevronDown
                      size={16}
                      className="shrink-0 text-gray-400 transition-transform duration-200"
                      style={{ transform: faqOpenIndex === idx ? 'rotate(180deg)' : 'rotate(0deg)' }}
                    />
                  </button>
                  {faqOpenIndex === idx && (
                    <div className="px-5 pb-4">
                      <p className="text-sm text-gray-300 leading-relaxed whitespace-pre-wrap">{item.answer}</p>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Lightbox - legado */}
      {showExamplePhoto && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 backdrop-blur-md p-4" onClick={() => setShowExamplePhoto(false)}>
          <div className="relative max-w-sm w-full" onClick={(e) => e.stopPropagation()}>
            <button onClick={() => setShowExamplePhoto(false)} className="absolute -top-3 -right-3 w-8 h-8 bg-white rounded-full flex items-center justify-center text-black font-bold text-lg shadow-lg hover:bg-gray-200 z-10">X</button>
            <img src={displayPhotoUrl} alt="Foto" className="w-full rounded-2xl shadow-2xl" />
          </div>
        </div>
      )}

      {/* Lightbox - documentos dinâmicos (foto de perfil) */}
      {showDocPhotoPreview !== null && (() => {
        const activeDoc = dynamicDocs.find(d => d.id === showDocPhotoPreview);
        const docPreviewUrl = docFilePreviews[showDocPhotoPreview] || activeDoc?.exampleImageUrl || EXAMPLE_PHOTO_URL;
        return (
          <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 backdrop-blur-md p-4" onClick={() => setShowDocPhotoPreview(null)}>
            <div className="relative max-w-sm w-full" onClick={(e) => e.stopPropagation()}>
              <button onClick={() => setShowDocPhotoPreview(null)} className="absolute -top-3 -right-3 w-8 h-8 bg-white rounded-full flex items-center justify-center text-black font-bold text-lg shadow-lg hover:bg-gray-200 z-10">X</button>
              <img src={docPreviewUrl} alt="Foto" className="w-full rounded-2xl shadow-2xl" />
            </div>
          </div>
        );
      })()}

      {/* ========== MODAL: SELEÇÃO DE OPÇÃO ========== */}
      {step === "name-select" && selectedProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="backdrop-blur-md border border-primary/30 rounded-2xl p-6 max-w-md w-full shadow-2xl max-h-[90vh] overflow-y-auto" style={{ backgroundColor: 'rgba(10, 10, 30, 0.95)' }}>
            {faqData?.config?.enabled === 1 && faqData.items.length > 0 && (
              <div className="mb-4">
                <button
                  onClick={() => { setShowFaqModal(true); setFaqOpenIndex(null); }}
                  style={{
                    backgroundColor: faqData.config.buttonColor,
                    color: faqData.config.buttonTextColor,
                    boxShadow: `0 0 16px ${faqData.config.buttonColor}88`
                  }}
                  className="w-full px-4 py-3 rounded-xl font-black text-sm flex flex-col items-center justify-center gap-1 animate-pulse hover:animate-none hover:scale-105 active:scale-95 transition-all duration-200 border-2 border-white/30"
                >
                  <span className="font-black text-sm text-center leading-snug w-full">{faqData.config.buttonLabel}</span>
                  <span className="text-base animate-bounce">👉 Clique aqui</span>
                </button>
              </div>
            )}
            <h3 className="text-2xl font-bold text-white mb-2">Selecione uma Opção</h3>
            <p className="text-white/70 mb-4">{selectedProduct.name}</p>
            <div className="space-y-3">
              {selectedProduct.options.filter(o => o.isActive === 1).map((option, optIdx) => {
                const hasTiers = (option.warrantyTiers || []).length > 0;
                const headerColors = [
                  { bg: 'linear-gradient(90deg,#ff6b00,#ff9500)', text: '#fff', shadow: '#ff6b0066' },
                  { bg: 'linear-gradient(90deg,#7c3aed,#a855f7)', text: '#fff', shadow: '#7c3aed66' },
                  { bg: 'linear-gradient(90deg,#0ea5e9,#06b6d4)', text: '#fff', shadow: '#0ea5e966' },
                  { bg: 'linear-gradient(90deg,#16a34a,#22c55e)', text: '#fff', shadow: '#16a34a66' },
                  { bg: 'linear-gradient(90deg,#e11d48,#f43f5e)', text: '#fff', shadow: '#e11d4866' },
                ];
                const hc = headerColors[optIdx % headerColors.length];
                return (
                  <div key={option.id} className="rounded-xl overflow-hidden" style={{ border: '2px solid rgba(255,255,255,0.15)', boxShadow: `0 0 18px ${hc.shadow}` }}>
                    {/* Cabeçalho da opção */}
                    <div className="flex items-center justify-between px-4 py-3" style={{ background: hc.bg }}>
                      <span className="font-black text-base tracking-wide" style={{ color: hc.text, textShadow: '0 1px 4px rgba(0,0,0,0.4)' }}>{option.label}</span>
                      {!hasTiers && (
                        <div className="flex items-center gap-2">
                          {option.originalPrice && option.originalPrice.trim() !== '' && (
                            <span className="text-white font-semibold text-sm" style={{ textDecoration: 'line-through', textDecorationColor: '#ef4444', textDecorationThickness: '2px', opacity: 0.85 }}>{option.originalPrice}</span>
                          )}
                          <span className="font-bold text-white text-sm" style={{ backgroundColor: option.originalPrice && option.originalPrice.trim() !== '' ? '#16a34a' : '#e60000', padding: '3px 10px', borderRadius: '4px' }}>{resellerPriceMap[option.id] || option.price}</span>
                        </div>
                      )}
                    </div>
                    {/* Especificação/Descrição da opção */}
                    {(option as any).description && (option as any).description.trim() !== '' && (
                      <div className="px-4 py-2 bg-cyan-950/30 border-t border-cyan-500/20">
                        <p className="text-cyan-200 text-xs leading-relaxed whitespace-pre-line">{(option as any).description}</p>
                      </div>
                    )}
                    {/* Garantia da opção (legado - texto simples) */}
                    {!hasTiers && (option as any).warranty && (option as any).warranty.trim() !== '' && (
                      <div className="px-4 py-1.5 bg-emerald-900/30 border-t border-emerald-500/20 flex items-center gap-1.5">
                        <span className="text-emerald-400 text-xs">🛡️</span>
                        <span className="text-emerald-300 text-xs font-medium">Garantia: {(option as any).warranty}</span>
                      </div>
                    )}
                    {/* Tiers de Garantia - seletor de garantia com preço dinâmico */}
                    {hasTiers && (
                      <div className="px-4 py-3 bg-emerald-950/30 border-t border-emerald-500/20 space-y-2">
                        <p className="text-emerald-400 text-xs font-bold">🛡️ Escolha a Garantia:</p>
                        <div className="space-y-1.5">
                          {(option.warrantyTiers || []).map(tier => {
                            const tierLabel = tier.warrantyValue > 0
                              ? `${tier.warrantyValue} ${tier.warrantyType}${tier.warrantyLabel ? ` ${tier.warrantyLabel}` : ''}`
                              : (tier.warrantyLabel || tier.warrantyType);
                            const isSelected = selectedOption?.id === option.id && selectedTier?.id === tier.id;
                            return (
                              <div
                                key={tier.id}
                                onClick={() => { setSelectedOption(option); setSelectedTier(tier); }}
                                className={`flex items-center justify-between px-3 py-2 rounded-lg cursor-pointer transition-all border ${
                                  isSelected
                                    ? 'border-emerald-400 bg-emerald-500/20'
                                    : 'border-white/10 bg-white/5 hover:border-emerald-500/50 hover:bg-emerald-900/20'
                                }`}
                              >
                                <div className="flex items-center gap-2">
                                  <div className={`w-4 h-4 rounded-full border-2 flex items-center justify-center flex-shrink-0 ${
                                    isSelected ? 'border-emerald-400 bg-emerald-400' : 'border-white/30'
                                  }`}>
                                    {isSelected && <div className="w-2 h-2 rounded-full bg-white" />}
                                  </div>
                                  <span className="text-white text-xs font-medium">{tierLabel}</span>
                                </div>
                                <div className="flex items-center gap-1.5">
                                  {tier.originalPrice && tier.originalPrice.trim() !== '' && (
                                    <span className="text-white/50 text-xs line-through">{tier.originalPrice}</span>
                                  )}
                                  <span className="font-bold text-white text-xs" style={{ backgroundColor: tier.originalPrice && tier.originalPrice.trim() !== '' ? '#16a34a' : '#e60000', padding: '2px 8px', borderRadius: '4px' }}>{tier.price}</span>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                    {/* Aviso de garantia obrigatória */}
                    {hasTiers && !(selectedOption?.id === option.id && selectedTier) && (
                      <div className="px-4 py-2 bg-red-900/30 border-t border-red-500/30">
                        <p className="text-red-400 text-xs font-semibold text-center">⚠️ Selecione uma garantia para continuar</p>
                      </div>
                    )}
                    {/* Botões de ação */}
                    {(() => {
                      const tierSelected = !hasTiers || (selectedOption?.id === option.id && !!selectedTier);
                      return (
                        <div className="flex gap-0">
                          <button
                            disabled={!tierSelected}
                            onClick={() => {
                              if (hasTiers) {
                                const tier = selectedOption?.id === option.id ? selectedTier : null;
                                if (tier) handleOptionSelection(option, tier);
                              } else {
                                handleOptionSelection(option, null);
                              }
                            }}
                            className={`flex-1 px-3 py-2.5 font-bold text-sm transition-all border-r border-gray-200 ${
                              tierSelected
                                ? 'bg-white hover:bg-gray-100 text-black cursor-pointer'
                                : 'bg-gray-600/40 text-gray-400 cursor-not-allowed opacity-50'
                            }`}>
                            COMPRAR
                          </button>
                          <button
                            disabled={!tierSelected}
                            onClick={() => {
                              if (!tierSelected) return;
                              addToCart(selectedProduct, option);
                              setStep("home");
                            }}
                            className={`flex-1 px-3 py-2.5 font-bold text-sm transition-all flex items-center justify-center gap-1.5 ${
                              tierSelected
                                ? 'bg-primary/20 hover:bg-primary/30 text-primary cursor-pointer'
                                : 'bg-gray-600/20 text-gray-500 cursor-not-allowed opacity-50'
                            }`}>
                            <ShoppingCart className="w-4 h-4" />
                            CARRINHO
                          </button>
                        </div>
                      );
                    })()}
                  </div>
                );
              })}
              <button onClick={() => setStep("home")}
                className="w-full px-4 py-3 font-semibold rounded-lg transition-all duration-300 hover:opacity-90 bg-white/10 text-white/70 hover:bg-white/20">
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}



      {/* ========== MODAL: UPLOAD DE ARQUIVOS ========== */}
      {step === "upload" && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="backdrop-blur-md border border-primary/30 rounded-2xl p-6 max-w-md w-full shadow-2xl max-h-[90vh] overflow-y-auto" style={{ backgroundColor: 'rgba(10, 10, 30, 0.95)' }}>
            <h3 className="text-2xl font-bold text-white mb-2">Enviar Arquivos</h3>
            <p className="text-white/70 mb-6">Selecione seus arquivos</p>
            <div className="space-y-4">
              {/* Documentos dinâmicos (novo sistema) */}
              {hasDynamicDocs ? (
                <>
                  {dynamicDocs.map(doc => {
                    const isPhotoProfile = isProfilePhotoDoc(doc.label);
                    const hasCustomExample = !!doc.exampleImageUrl;
                    const hasFile = !!docFiles[doc.id] || !!restoredFileUrls.dynamicDocs[doc.id];
                    const previewUrl = docFilePreviews[doc.id];
                    // Prioridade: preview do cliente > foto exemplo personalizada > foto exemplo padrão (só para foto de perfil)
                    const docExampleUrl = doc.exampleImageUrl || (isPhotoProfile ? EXAMPLE_PHOTO_URL : null);
                    const docDisplayUrl = previewUrl || docExampleUrl;
                    const isClientPhotoDoc = hasFile && !!previewUrl;
                    const showPhotoPreview = (isPhotoProfile || hasCustomExample) && !!docDisplayUrl;

                    return (
                      <div key={doc.id}>
                        {/* Se tem foto exemplo (personalizada ou padrão para foto de perfil), mostrar modelo/preview */}
                        {showPhotoPreview && (
                          <div className="bg-blue-900/40 border border-blue-500/40 rounded-xl p-3 mb-2">
                            <p className="text-blue-300 font-bold text-sm mb-2 text-center">
                              {isClientPhotoDoc ? (isPhotoProfile ? "Sua foto de perfil" : "Seu arquivo") : (isPhotoProfile ? "Exemplo de foto de perfil" : `Exemplo: ${doc.label}`)}
                              <span className="text-blue-400/70 text-xs"> (toque para ampliar)</span>
                            </p>
                            <div className="flex items-start gap-3">
                              <div className={`w-20 h-20 rounded-full overflow-hidden flex-shrink-0 border-2 ${isClientPhotoDoc ? 'border-green-400' : 'border-blue-400'} shadow-lg cursor-pointer hover:scale-105 transition-all duration-200 relative group`}
                                onClick={() => setShowDocPhotoPreview(doc.id)}>
                                <img src={docDisplayUrl} alt={isClientPhotoDoc ? "Sua foto" : "Exemplo"} className="w-full h-full object-cover" />
                                <div className="absolute inset-0 bg-black/30 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity rounded-full">
                                  <ImageIcon className="w-5 h-5 text-white" />
                                </div>
                              </div>
                              <div>
                                {isClientPhotoDoc ? (
                                  <div className="text-green-300 text-xs space-y-0.5">
                                    <p className="font-bold text-green-400">{isPhotoProfile ? 'Foto selecionada!' : 'Arquivo selecionado!'}</p>
                                    <p>{docFiles[doc.id]?.name || '✅ Já enviado anteriormente'}</p>
                                  </div>
                                ) : (doc as any).exampleText && (doc as any).exampleText.trim() !== '' ? (
                                  <p className="text-blue-200/80 text-xs whitespace-pre-line leading-relaxed">{(doc as any).exampleText}</p>
                                ) : isPhotoProfile ? (
                                  <ul className="text-blue-200/80 text-xs space-y-0.5">
                                    <li>Foto frontal do rosto, bem iluminada</li>
                                    <li>Sem óculos escuros ou boné</li>
                                    <li>Fundo neutro (parede branca ou clara)</li>
                                    <li>Somente você na foto</li>
                                  </ul>
                                ) : (
                                  <p className="text-blue-200/80 text-xs">Envie o documento conforme o exemplo ao lado</p>
                                )}
                              </div>
                            </div>
                          </div>
                        )}

                        <label className="block text-black font-semibold mb-2 bg-white px-2 py-1 rounded">{doc.label} OBRIGATÓRIO</label>
                        {/* Instrução do documento */}
                        {(doc as any).instruction && (doc as any).instruction.trim() !== '' && (
                          <div className="mb-2 px-3 py-2 rounded-lg bg-amber-900/40 border border-amber-500/40">
                            <p className="text-amber-200 text-xs leading-relaxed whitespace-pre-line">📌 {(doc as any).instruction}</p>
                          </div>
                        )}
                        
                        {/* Renderizar inputs de câmera e galeria conforme inputSource */}
                        {(doc.inputSource === 'both' || doc.inputSource === 'camera') && (
                          <input type="file" id={`doc-upload-${doc.id}-camera`} accept={isPhotoProfile ? ".jpg,.jpeg" : ".jpg,.jpeg,.png,.pdf,.webp"} capture="user" className="hidden"
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              if (file) {
                                if (file.size > 10 * 1024 * 1024) { toast.error('Arquivo muito grande. Máximo 10MB.'); return; }
                                if (isPhotoProfile && !["image/jpeg", "image/jpg"].includes(file.type)) { toast.error("Foto de perfil deve ser JPG"); return; }
                                setDocFiles(prev => ({ ...prev, [doc.id]: file }));
                                toast.success(`${doc.label}: ${file.name} selecionado`);
                                // Upload imediato ao S3 e salvar URL no localStorage
                                void (async () => {
                                  const phone = clientPhone.trim() || 'temp';
                                  const prepared = await prepareForUpload(file);
                                  const result = await uploadFileToServer(prepared, doc.label, phone);
                                  if (result) {
                                    saveUploadedFileUrl(`doc_${doc.id}`, result.url, result.mimeType);
                                    setRestoredFileUrls(prev => ({ ...prev, dynamicDocs: { ...prev.dynamicDocs, [doc.id]: result.url } }));
                                  }
                                })();
                              }
                            }}
                          />
                        )}
                        {(doc.inputSource === 'both' || doc.inputSource === 'gallery') && (
                          <input type="file" id={`doc-upload-${doc.id}-gallery`} accept={isPhotoProfile ? ".jpg,.jpeg" : ".jpg,.jpeg,.png,.pdf,.webp"} className="hidden"
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              if (file) {
                                if (file.size > 10 * 1024 * 1024) { toast.error('Arquivo muito grande. Máximo 10MB.'); return; }
                                if (isPhotoProfile && !["image/jpeg", "image/jpg"].includes(file.type)) { toast.error("Foto de perfil deve ser JPG"); return; }
                                setDocFiles(prev => ({ ...prev, [doc.id]: file }));
                                toast.success(`${doc.label}: ${file.name} selecionado`);
                                // Upload imediato ao S3 e salvar URL no localStorage
                                void (async () => {
                                  const phone = clientPhone.trim() || 'temp';
                                  const prepared = await prepareForUpload(file);
                                  const result = await uploadFileToServer(prepared, doc.label, phone);
                                  if (result) {
                                    saveUploadedFileUrl(`doc_${doc.id}`, result.url, result.mimeType);
                                    setRestoredFileUrls(prev => ({ ...prev, dynamicDocs: { ...prev.dynamicDocs, [doc.id]: result.url } }));
                                  }
                                })();
                              }
                            }}
                          />
                        )}
                        
                        {/* Mostrar botões conforme inputSource */}
                        {doc.inputSource === 'both' ? (
                          <div className="flex gap-2">
                            <button onClick={() => document.getElementById(`doc-upload-${doc.id}-camera`)?.click()}
                              className={`flex-1 px-4 py-2 border font-semibold rounded-lg transition-all duration-300 flex items-center justify-center gap-2 text-sm ${hasFile ? 'bg-green-700 border-green-600 text-green-200' : 'bg-blue-600 border-blue-700 text-white hover:bg-blue-700'}`}>
                              📷 Câmera
                            </button>
                            <button onClick={() => document.getElementById(`doc-upload-${doc.id}-gallery`)?.click()}
                              className={`flex-1 px-4 py-2 border font-semibold rounded-lg transition-all duration-300 flex items-center justify-center gap-2 text-sm ${hasFile ? 'bg-green-700 border-green-600 text-green-200' : 'bg-purple-600 border-purple-700 text-white hover:bg-purple-700'}`}>
                              🖼️ Galeria
                            </button>
                          </div>
                        ) : doc.inputSource === 'camera' ? (
                          <button onClick={() => document.getElementById(`doc-upload-${doc.id}-camera`)?.click()}
                            className={`w-full px-4 py-2 border font-semibold rounded-lg transition-all duration-300 flex items-center justify-center gap-2 text-sm ${hasFile ? 'bg-green-700 border-green-600 text-green-200' : 'bg-blue-600 border-blue-700 text-white hover:bg-blue-700'}`}>
                            📷 {hasFile ? (docFiles[doc.id]?.name || '✅ Já enviado') : `Tirar Foto - ${doc.label}`}
                          </button>
                        ) : doc.inputSource === 'gallery' ? (
                          <button onClick={() => document.getElementById(`doc-upload-${doc.id}-gallery`)?.click()}
                            className={`w-full px-4 py-2 border font-semibold rounded-lg transition-all duration-300 flex items-center justify-center gap-2 text-sm ${hasFile ? 'bg-green-700 border-green-600 text-green-200' : 'bg-purple-600 border-purple-700 text-white hover:bg-purple-700'}`}>
                            🖼️ {hasFile ? (docFiles[doc.id]?.name || '✅ Já enviado') : `Selecionar Galeria - ${doc.label}`}
                          </button>
                        ) : (
                          <button onClick={() => document.getElementById(`doc-upload-${doc.id}-gallery`)?.click()}
                            className={`w-full px-4 py-2 border font-semibold rounded-lg transition-all duration-300 flex items-center justify-center gap-2 text-sm ${hasFile ? 'bg-green-700 border-green-600 text-green-200' : 'bg-red-600 border-red-700 text-green-400 hover:bg-red-700'}`}>
                            📎 {hasFile ? (docFiles[doc.id]?.name || '✅ Já enviado') : `Selecionar ${doc.label}`}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </>
              ) : (
                <>
                  {/* Campos legados */}
                  {(selectedOption?.requireProfilePhoto === 1 || (!selectedOption && selectedProduct?.requireProfilePhoto === 1)) && renderPhotoExample()}
                  {(selectedOption?.requireProfilePhoto === 1 || (!selectedOption && selectedProduct?.requireProfilePhoto === 1)) && renderProfilePhotoInput("profile-photo-upload")}
                  {renderVehicleWarning()}
                  {(selectedOption?.requireCarDocument === 1 || (!selectedOption && selectedProduct?.requireCarDocument === 1)) && renderCarDocInput("car-doc-upload")}
                  {renderExtras()}
                </>
              )}
              <button onClick={validateUploadsAndProceed}
                className="w-full px-4 py-3 bg-gradient-to-r from-primary to-purple-600 hover:from-primary/80 hover:to-purple-600/80 text-white font-semibold rounded-lg transition-all duration-300 transform hover:scale-105 mt-4">
                PRÓXIMO
              </button>
              <button onClick={() => returnToFlowOrigin()} className="w-full px-4 py-3 bg-white/10 hover:bg-white/20 text-white font-semibold rounded-lg transition-all duration-300">
                Voltar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========== MODAL: UPLOAD PDF-ONLY ========== */}
      {step === "pdf-upload" && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="backdrop-blur-md border border-primary/30 rounded-2xl p-6 max-w-md w-full shadow-2xl max-h-[90vh] overflow-y-auto" style={{ backgroundColor: 'rgba(10, 10, 30, 0.95)' }}>
            <h3 className="text-2xl font-bold text-white mb-2">Enviar Documento PDF</h3>
            <p className="text-white/70 mb-6">Selecione seu documento</p>
            <div className="space-y-4">
              <div>
                <label className="block text-white font-semibold mb-2">Documento (PDF)</label>
                <input type="file" id="pdf-doc-upload" accept=".pdf" className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) {
                      if (file.type !== "application/pdf") { toast.error("Arquivo deve ser PDF"); return; }
                      setCarDocument(file); toast.success(`Documento ${file.name} selecionado`);
                      // Upload imediato ao S3
                      void (async () => {
                        const phone = clientPhone.trim() || 'temp';
                        const result = await uploadFileToServer(file, 'documento-carro', phone);
                        if (result) {
                          saveUploadedFileUrl('carDocument', result.url, result.mimeType);
                          setRestoredFileUrls(prev => ({ ...prev, carDocument: result.url }));
                        }
                      })();
                    }
                  }}
                />
                <button onClick={() => document.getElementById("pdf-doc-upload")?.click()}
                  className={`w-full px-4 py-2 border font-semibold rounded-lg transition-all duration-300 flex items-center justify-center gap-2 text-sm ${(carDocument || restoredFileUrls.carDocument) ? 'bg-green-700 border-green-600 text-green-200' : 'bg-black border-white/20 hover:bg-white/10 text-white'}`}>
                  📎 {carDocument ? carDocument.name : restoredFileUrls.carDocument ? '✅ Já enviado' : "Selecionar PDF"}
                </button>
              </div>
              {selectedProduct?.showYearField === 1 && (
                <div>
                  <label className="block text-white font-semibold mb-2">Qual ano deseja colocar no documento?</label>
                  <select value={carDocumentYear} onChange={(e) => setCarDocumentYear(e.target.value)}
                    style={{ backgroundColor: '#ffffff', color: '#000000', fontSize: '18px', textAlign: 'center', border: '3px double #000', borderRadius: '8px', padding: '8px 12px', width: '100%', fontWeight: 500, cursor: 'pointer' }}>
                    <option value="">Selecione o ano</option>
                    {Array.from({ length: new Date().getFullYear() - 2015 }, (_, i) => 2016 + i).reverse().map(year => (
                      <option key={year} value={String(year)}>{year}</option>
                    ))}
                  </select>
                </div>
              )}
              <button onClick={() => {
                if (!carDocument && !restoredFileUrls.carDocument) { toast.error("Selecione um documento PDF"); return; }
                if (selectedProduct?.showYearField === 1 && !carDocumentYear) { toast.error("Selecione o ano"); return; }
                if (hasQuestions) { setQuestionFlowEndMessage(null); setStep("questions"); setCurrentQuestionIndex(0); } else { setStep("cadastro"); setCadastroSubStep('dados'); }
              }} className="w-full px-4 py-3 bg-gradient-to-r from-primary to-purple-600 hover:from-primary/80 hover:to-purple-600/80 text-white font-semibold rounded-lg transition-all duration-300 transform hover:scale-105">
                Próximo
              </button>
              <button onClick={() => returnToFlowOrigin()}
                className="w-full px-4 py-3 bg-white/10 hover:bg-white/20 text-white font-semibold rounded-lg transition-all duration-300">
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========== MODAL: PERGUNTAS DO PRODUTO ========== */}
      {step === "questions" && (() => {
        const allQsModal = selectedOption?.questions || [];

        // QUESTION_TREE_UNLIMITED_DEPTH_20261024
        // Monta a arvore em qualquer profundidade. Cada filho so entra quando a
        // resposta do pai satisfaz triggerOption. As regras finish/message podem
        // portanto encerrar o questionario em qualquer nivel.
        const normalizeConditionalValue = (value: string | null | undefined) =>
          String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLocaleUpperCase('pt-BR');

        const buildOrderedQs = (answers: Record<number, string>): ProductQuestion[] => {
          const result: ProductQuestion[] = [];
          const visited = new Set<number>();

          const appendTree = (question: ProductQuestion) => {
            if (visited.has(question.id)) return;
            visited.add(question.id);
            result.push(question);

            const rawChildren = allQsModal
              .filter(child => child.parentQuestionId === question.id)
              .sort((a, b) => a.sortOrder - b.sortOrder);

            const vehicleModelChildren = getVehicleQuestionKind(question.question) === 'brand'
              ? rawChildren.filter(child => getVehicleQuestionKind(child.question) === 'model')
              : [];
            const children = vehicleModelChildren.length > 0
              ? [vehicleModelChildren[0], ...rawChildren.filter(child => getVehicleQuestionKind(child.question) !== 'model')]
              : rawChildren;

            const parentAnswer = answers[question.id]?.trim() || '';
            for (const child of children) {
              const isGenericVehicleModel = getVehicleQuestionKind(question.question) === 'brand'
                && getVehicleQuestionKind(child.question) === 'model';
              const isVisible = isGenericVehicleModel
                ? !!parentAnswer
                : (!child.triggerOption || normalizeConditionalValue(parentAnswer) === normalizeConditionalValue(child.triggerOption));
              if (isVisible) appendTree(child);
            }
          };

          allQsModal
            .filter(question => !question.parentQuestionId)
            .sort((a, b) => a.sortOrder - b.sortOrder)
            .forEach(appendTree);
          return result;
        };

        // FLOW_STALE_ANSWERS_CLEANUP_20261025
        const flowRules = extractFlowRules(allQsModal);
        const resolveFlow = (answers: Record<number,string>) => applyQuestionFlow(buildOrderedQs(answers), answers, flowRules);
        const flowState = resolveFlow(questionAnswers);
        const visibleQs = flowState.questions;
        const totalQs = visibleQs.length;
        const safeIndex = Math.min(currentQuestionIndex, Math.max(0, totalQs - 1));
        const currentQ = visibleQs[safeIndex];
        const isLastQuestion = safeIndex === totalQs - 1;
        const progressPct = totalQs > 0 ? Math.round(((safeIndex) / totalQs) * 100) : 0;
        const currentAnswer = currentQ ? questionAnswers[currentQ.id]?.trim() : '';
        const currentFlowRule = currentQ && currentAnswer
          ? flowRules.find(rule =>
              rule.questionId === currentQ.id &&
              normalizeConditionalValue(rule.answer) === normalizeConditionalValue(currentAnswer)
            )
          : undefined;
        const currentFlowMessage =
          currentFlowRule?.action === 'message' ? (currentFlowRule.message || null) : null;

        const goBackQuestion = () => {
          if (safeIndex <= 0) return;
          const targetIndex = safeIndex - 1;
          const targetQuestion = visibleQs[targetIndex];
          if (!targetQuestion) return;

          const currentOrder = buildOrderedQs(questionAnswers);
          const targetPos = currentOrder.findIndex(item => item.id === targetQuestion.id);
          const keepIds = new Set(
            (targetPos >= 0 ? currentOrder.slice(0, targetPos + 1) : visibleQs.slice(0, targetIndex + 1))
              .map(item => item.id)
          );

          const nextAnswers = { ...questionAnswers };
          for (const question of allQsModal) {
            if (!keepIds.has(question.id)) delete nextAnswers[question.id];
          }
          setQuestionAnswers(nextAnswers);
          setQuestionAudioAnswers(prev => {
            const next = { ...prev };
            for (const id of Object.keys(next)) {
              if (!keepIds.has(Number(id))) delete next[Number(id)];
            }
            return next;
          });
          setBlockedByQuestion(null);
          setCurrentQuestionIndex(targetIndex);
        };

        // Ao alterar uma resposta, respostas posteriores e descendentes deixam de ser válidas.
        // Isso evita que uma regra antiga de "Encerrar" continue afetando o novo caminho.
        const prepareAnswerChange = (questionId: number, value: string) => {
          const nextAnswers = { ...questionAnswers };
          const clearedIds = new Set<number>();

          const currentOrder = buildOrderedQs(questionAnswers);
          const currentPos = currentOrder.findIndex(item => item.id === questionId);
          if (currentPos >= 0) {
            for (const item of currentOrder.slice(currentPos + 1)) {
              delete nextAnswers[item.id];
              clearedIds.add(item.id);
            }
          }

          const clearDescendants = (parentId: number) => {
            for (const child of allQsModal.filter(item => item.parentQuestionId === parentId)) {
              delete nextAnswers[child.id];
              clearedIds.add(child.id);
              clearDescendants(child.id);
            }
          };
          clearDescendants(questionId);
          nextAnswers[questionId] = value;

          if (clearedIds.size) {
            setQuestionAudioAnswers(prev => {
              const next = { ...prev };
              clearedIds.forEach(id => { delete next[id]; });
              return next;
            });
          }
          return nextAnswers;
        };

        const commitAnswerChange = (questionId: number, value: string) => {
          const nextAnswers = prepareAnswerChange(questionId, value);
          setQuestionAnswers(nextAnswers);
          return nextAnswers;
        };

        // Calcula o próximo índice considerando sub-perguntas que podem aparecer após responder
        const getNextIndex = (newAnswers: Record<number, string>): number => {
          const nextList = resolveFlow(newAnswers).questions;
          // Encontrar a posição atual na nova lista
          const currentIdInNew = nextList.findIndex(q => q.id === currentQ?.id);
          if (currentIdInNew === -1) return safeIndex + 1;
          return currentIdInNew + 1;
        };

        const finishQuestionnaireFlow = (state: ReturnType<typeof resolveFlow>) => {
          if (!state.ended) return false;
          if (state.message) {
            setQuestionFlowEndMessage(state.message);
            return true;
          }
          setStep("cadastro");
          setCadastroSubStep('dados');
          return true;
        };

        const goToNext = () => {
          if (!currentQ) return;
          if (currentQ.isRequired === 1 && !(currentQ.fieldType === 'audio' ? questionAudioAnswers[currentQ.id] : questionAnswers[currentQ.id]?.trim())) {
            toast.error(`Preencha: ${currentQ.question}`);
            return;
          }
          const latestFlowState = resolveFlow(questionAnswers);
          if (finishQuestionnaireFlow(latestFlowState)) return;
          if (isLastQuestion) {
            if (blockedByQuestion) {
              toast.error('Não é possível continuar. Você selecionou uma opção que impede o pedido.');
              return;
            }
            const missing = visibleQs.find(q => q.isRequired === 1 && !(q.fieldType === 'audio' ? questionAudioAnswers[q.id] : questionAnswers[q.id]?.trim()));
            if (missing) { toast.error(`Preencha: ${missing.question}`); return; }
            setStep("cadastro"); setCadastroSubStep('dados');
          } else {
            setCurrentQuestionIndex(safeIndex + 1);
          }
        };

        const renderQuestionInput = (q: typeof currentQ) => {
          if (!q) return null;

          const vehicleKind = getVehicleQuestionKind(q.question);
          if (vehicleKind) {
            const clearDescendants = (rootId: number, answers: Record<number, string>) => {
              for (const child of allQsModal.filter(item => item.parentQuestionId === rootId)) {
                delete answers[child.id];
                clearDescendants(child.id, answers);
              }
            };
            const chooseVehicleValue = (value: string, autoAdvance = true) => {
              const nextAnswers = commitAnswerChange(q.id, value);
              if (vehicleKind === 'brand') clearDescendants(q.id, nextAnswers);
              setQuestionAnswers(nextAnswers);
              setBlockedByQuestion(null);
              if (autoAdvance && value) {
                const nextFlowState = resolveFlow(nextAnswers);
                if (finishQuestionnaireFlow(nextFlowState)) return;
                const nextIdx = getNextIndex(nextAnswers);
                const nextList = nextFlowState.questions;
                setTimeout(() => { if (nextIdx < nextList.length) setCurrentQuestionIndex(nextIdx); }, 80);
              }
            };

            if (vehicleKind === 'model') {
              const brand = q.parentQuestionId ? questionAnswers[q.parentQuestionId] || '' : '';
              const models = getVehicleModels(brand);
              const listId = `vehicle-models-${q.id}`;
              return (
                <div className="space-y-2">
                  <div className="rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-3 py-2 text-xs text-cyan-200">
                    Marca selecionada: <strong>{brand || 'selecione a marca primeiro'}</strong>
                  </div>
                  <input
                    list={listId}
                    value={questionAnswers[q.id] || ''}
                    onChange={(e) => chooseVehicleValue(e.target.value.toUpperCase(), false)}
                    placeholder={models.length ? 'Selecione ou digite o modelo' : 'Digite o modelo'}
                    className="w-full rounded-lg border-2 border-white/20 bg-white px-3 py-3 text-center text-base font-semibold text-black"
                  />
                  <datalist id={listId}>{models.map(model => <option key={model} value={model} />)}</datalist>
                </div>
              );
            }

            const values = vehicleKind === 'brand' ? VEHICLE_BRANDS : vehicleKind === 'year' ? VEHICLE_YEARS : VEHICLE_COLORS;
            return (
              <select
                value={questionAnswers[q.id] || ''}
                onChange={(e) => chooseVehicleValue(e.target.value)}
                className="w-full rounded-lg border-2 border-white/20 bg-white px-3 py-3 text-center text-base font-semibold text-black"
              >
                <option value="">Selecione {vehicleKind === 'brand' ? 'a marca' : vehicleKind === 'year' ? 'o ano' : 'a cor'}</option>
                {values.map(value => <option key={value} value={value}>{value}</option>)}
              </select>
            );
          }

          if (q.fieldType === 'select' && q.options) {
            let parsedOpts2: Array<{ label: string; color: string | null }> | null = null;
            try {
              const p2 = JSON.parse(q.options!);
              if (Array.isArray(p2) && p2[0]?.label !== undefined) parsedOpts2 = p2;
            } catch {}
            if (parsedOpts2) {
              return (
                <div className="flex flex-col gap-3 w-full">
                  {parsedOpts2.map((opt, i) => {
                    const isSelected2 = questionAnswers[q.id] === opt.label;
                    const isBlocking2 = (opt as any).blocking === true;
                    return (
                      <button
                        key={i}
                        type="button"
                        onClick={() => {
                          const newAnswers = commitAnswerChange(q.id, opt.label);
                          if (isBlocking2) {
                            const phone = clientPhone || '';
                            if (phone) {
                              addBlockingNoteMutation.mutate({ phone, question: q.question, answer: opt.label });
                            }
                            localStorage.removeItem('walk_access_granted');
                            localStorage.removeItem('walk_access_code');
                            localStorage.removeItem('walk_access_type');
                            localStorage.removeItem('walk_access_expires');
                            localStorage.removeItem('vip_allowed_products');
                            localStorage.removeItem('walk_client_phone');
                            setBlockedByQuestion({ question: q.question, answer: opt.label });
                          } else {
                            setBlockedByQuestion(null);
                            // Auto-avança para próxima pergunta após breve delay
                            // Usa getNextIndex com as novas respostas para incluir sub-perguntas que acabaram de ficar visíveis
                            const nextFlowState = resolveFlow(newAnswers);
                            if (finishQuestionnaireFlow(nextFlowState)) return;
                            const nextIdx = getNextIndex(newAnswers);
                            const nextList = nextFlowState.questions;
                            setTimeout(() => {
                              if (nextIdx < nextList.length) setCurrentQuestionIndex(nextIdx);
                            }, 100);
                          }
                        }}
                        className="w-full flex items-center gap-4 px-4 py-3.5 rounded-xl text-left transition-all duration-150"
                        style={{
                          backgroundColor: isSelected2 ? 'rgba(37,99,235,0.15)' : '#0F172A',
                          border: isSelected2 ? '2px solid #2563EB' : '2px solid rgba(255,255,255,0.08)',
                          boxShadow: isSelected2 ? '0 0 16px rgba(37,99,235,0.4)' : 'none',
                          transform: isSelected2 ? 'scale(1.01)' : 'scale(1)',
                          transition: 'all 0.15s ease',
                        }}
                      >
                        {/* Anel radio button */}
                        <span
                          className="flex-shrink-0 w-5 h-5 rounded-full flex items-center justify-center"
                          style={{
                            border: isSelected2 ? '2px solid #2563EB' : '2px solid #475569',
                            backgroundColor: isSelected2 ? '#2563EB' : 'transparent',
                            boxShadow: isSelected2 ? '0 0 8px rgba(37,99,235,0.7)' : 'none',
                            transition: 'all 0.15s ease',
                          }}
                        >
                          {isSelected2 && (
                            <span className="w-2 h-2 rounded-full bg-white block" />
                          )}
                        </span>
                        {/* Texto da opção */}
                        <span
                          className="text-sm font-semibold flex-1"
                          style={{
                            color: isSelected2 ? '#FFFFFF' : '#94A3B8',
                            fontWeight: isSelected2 ? 700 : 500,
                            transition: 'all 0.15s ease',
                          }}
                        >
                          {opt.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              );
            }
            // Fallback: opções simples (string separada por vírgula) — também vira radio buttons
            const simpleOpts = q.options!.split(',').map(o => o.trim()).filter(Boolean);
            return (
              <div className="flex flex-col gap-3 w-full">
                {simpleOpts.map((opt, i) => {
                  const isSelected2 = questionAnswers[q.id] === opt;
                  return (
                    <button
                      key={i}
                      type="button"
                      onClick={() => {
                        const newAnswers2 = commitAnswerChange(q.id, opt);
                        setBlockedByQuestion(null);
                        const nextFlowState2 = resolveFlow(newAnswers2);
                        if (finishQuestionnaireFlow(nextFlowState2)) return;
                        const nextIdx2 = getNextIndex(newAnswers2);
                        const nextList2 = nextFlowState2.questions;
                        setTimeout(() => {
                          if (nextIdx2 < nextList2.length) setCurrentQuestionIndex(nextIdx2);
                        }, 350);
                      }}
                      className="w-full flex items-center gap-4 px-4 py-3.5 rounded-xl text-left transition-all duration-150"
                      style={{
                        backgroundColor: isSelected2 ? 'rgba(37,99,235,0.15)' : '#0F172A',
                        border: isSelected2 ? '2px solid #2563EB' : '2px solid rgba(255,255,255,0.08)',
                        boxShadow: isSelected2 ? '0 0 16px rgba(37,99,235,0.4)' : 'none',
                        transform: isSelected2 ? 'scale(1.01)' : 'scale(1)',
                        transition: 'all 0.15s ease',
                      }}
                    >
                      <span
                        className="flex-shrink-0 w-5 h-5 rounded-full flex items-center justify-center"
                        style={{
                          border: isSelected2 ? '2px solid #2563EB' : '2px solid #475569',
                          backgroundColor: isSelected2 ? '#2563EB' : 'transparent',
                          boxShadow: isSelected2 ? '0 0 8px rgba(37,99,235,0.7)' : 'none',
                          transition: 'all 0.15s ease',
                        }}
                      >
                        {isSelected2 && <span className="w-2 h-2 rounded-full bg-white block" />}
                      </span>
                      <span
                        className="text-sm flex-1"
                        style={{
                          color: isSelected2 ? '#FFFFFF' : '#94A3B8',
                          fontWeight: isSelected2 ? 700 : 500,
                          transition: 'all 0.15s ease',
                        }}
                      >
                        {opt}
                      </span>
                    </button>
                  );
                })}
              </div>
            );
          }
          if (q.fieldType === 'audio') {
            if (!selectedProduct || !selectedOption) return null;
            return <QuestionAudioRecorder
              questionId={q.id}
              productId={selectedProduct.id}
              optionId={selectedOption.id}
              flowId={questionAudioFlowId}
              phone={clientPhone || localStorage.getItem('walk_client_phone') || undefined}
              minDurationSeconds={q.audioMinDurationSeconds || 1}
              maxDurationSeconds={q.audioMaxDurationSeconds || 120}
              allowRerecord={q.allowAudioRerecord !== 0}
              allowFileUpload={q.allowAudioFileUpload !== 0}
              helpText={q.helpText}
              value={questionAudioAnswers[q.id]}
              onConfirmed={audio => { setQuestionAudioAnswers(prev => ({ ...prev, [q.id]: audio })); setQuestionAnswers(prev => ({ ...prev, [q.id]: 'Áudio anexado' })); }}
              onClear={() => { setQuestionAudioAnswers(prev => { const next = { ...prev }; delete next[q.id]; return next; }); setQuestionAnswers(prev => { const next = { ...prev }; delete next[q.id]; return next; }); }}
            />;
          }
          if (q.fieldType === 'textarea') {
            return (
              <textarea
                value={questionAnswers[q.id] || ""}
                onChange={(e) => setQuestionAnswers(prev => ({ ...prev, [q.id]: e.target.value }))}
                placeholder="Digite aqui..."
                className="w-full rounded-md p-2 text-sm"
                style={{ backgroundColor: '#ffffff', color: '#000000', border: '2px double #000' }}
                rows={3}
              />
            );
          }
          return (
            <Input
              type="text"
              value={questionAnswers[q.id] || ""}
              onChange={(e) => setQuestionAnswers(prev => ({ ...prev, [q.id]: e.target.value }))}
              placeholder="Digite aqui..."
              className="border-2 text-center placeholder-black/50"
              style={{ backgroundColor: '#ffffff', color: '#000000', fontSize: '16px', borderStyle: 'double', borderColor: '#000' }}
            />
          );
        };

        return (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4" style={{ overscrollBehavior: 'contain' }}>
          <div className="rounded-2xl max-w-md w-full shadow-2xl flex flex-col" style={{ backgroundColor: '#020617', border: '1px solid rgba(37,99,235,0.25)', maxHeight: '90dvh' }}>
            {questionFlowEndMessage ? (
              <>
                <div className="px-6 py-8 text-center">
                  <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full border border-cyan-400/40 bg-cyan-500/10 text-2xl">✅</div>
                  <h3 className="text-xl font-bold text-white mb-4">Informações Adicionais</h3>
                  <div className="rounded-xl border border-cyan-400/40 bg-cyan-500/10 px-4 py-5 text-base leading-relaxed text-cyan-100">
                    {questionFlowEndMessage}
                  </div>
                  <p className="mt-4 text-xs text-white/50">Questionário encerrado conforme a regra configurada pelo administrador.</p>
                </div>
                <div className="px-6 pb-6">
                  <button
                    type="button"
                    onClick={() => {
                      setQuestionFlowEndMessage(null);
                      setStep("cadastro");
                      setCadastroSubStep('dados');
                    }}
                    className="w-full px-4 py-3 font-bold rounded-xl transition-all duration-200 active:scale-95"
                    style={{ backgroundColor: '#2563EB', color: '#FFFFFF', boxShadow: '0 0 16px rgba(37,99,235,0.5)', border: '1px solid rgba(37,99,235,0.6)' }}
                  >
                    CONTINUAR
                  </button>
                </div>
              </>
            ) : (
              <>
            {/* Cabeçalho fixo */}
            <div className="px-6 pt-6 pb-4 flex-shrink-0">
            <h3 className="text-xl font-bold text-white mb-4 text-center tracking-wide">Informações Adicionais</h3>
            {/* Indicador de progresso */}
            <div>
              <div className="flex justify-between text-xs mb-2" style={{ color: '#94A3B8' }}>
                <span>Pergunta {safeIndex + 1} de {totalQs}</span>
                <span style={{ color: '#2563EB', fontWeight: 600 }}>{progressPct}%</span>
              </div>
              <div className="w-full h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: 'rgba(255,255,255,0.08)' }}>
                <div
                  className="h-full rounded-full transition-all duration-500"
                  style={{ width: `${progressPct}%`, background: 'linear-gradient(90deg, #1d4ed8, #2563EB, #3b82f6)', boxShadow: '0 0 8px rgba(37,99,235,0.6)' }}
                />
              </div>
            </div>
            </div>
            {/* Área scrollável: pergunta + opções */}
            <div className="flex-1 overflow-y-auto px-6 pb-2" style={{ overscrollBehavior: 'contain' }}>
            {/* Pergunta atual */}
            {currentQ && (
              <div className="space-y-4">
                {(currentQ.questionPresentation !== 'audio' || currentQ.showQuestionTextWithAudio === 1) && (
                  <div>
                    <p className="text-white text-base font-bold uppercase tracking-wider leading-snug">
                      {currentQ.question} {currentQ.isRequired === 1 && <span className="text-red-400">*</span>}
                    </p>
                  </div>
                )}
                {currentQ.questionPresentation === 'audio' && currentQ.questionAudioUrl && (
                  <div className="rounded-xl border border-cyan-400/40 bg-cyan-500/10 p-3"><p className="mb-2 text-xs font-bold text-cyan-200">🔊 Ouça a pergunta</p><audio controls preload="metadata" src={currentQ.questionAudioUrl} className="h-8 w-full" /></div>
                )}
                <div>
                  {renderQuestionInput(currentQ)}
                  {currentFlowMessage && questionAnswers[currentQ.id] && (
                    <div className="mt-3 rounded border border-cyan-400/30 bg-cyan-500/10 p-3 text-sm text-cyan-100">{currentFlowMessage}</div>
                  )}
                </div>
              </div>
            )}
            </div>
            {/* Botões de navegação fixos no rodapé */}
            <div className="px-6 pb-6 pt-3 flex-shrink-0" style={{ borderTop: '1px solid rgba(255,255,255,0.06)' }}>
            <div className="flex gap-3">
              {safeIndex > 0 && (
                <button
                  onClick={goBackQuestion}
                  className="flex-1 px-4 py-3 font-semibold rounded-xl transition-all duration-200 active:scale-95"
                  style={{ backgroundColor: '#1E293B', color: '#94A3B8', border: '1px solid rgba(255,255,255,0.08)' }}
                >
                  ← Voltar
                </button>
              )}
              {safeIndex === 0 && (
                <button onClick={() => {
                  const isPDF = selectedOption?.isPdfOnly === 1 || selectedOption?.type?.toLowerCase() === 'pdf-only';
                  const hasUpload = needsFileUpload(selectedProduct, selectedOption);
                  if (isPDF) { setStep("pdf-upload"); }
                  else if (hasUpload) { setStep("upload"); }
                  else { returnToFlowOrigin(); }
                }}
                  className="flex-1 px-4 py-3 font-semibold rounded-xl transition-all duration-200 active:scale-95"
                  style={{ backgroundColor: '#1E293B', color: '#94A3B8', border: '1px solid rgba(255,255,255,0.08)' }}
                >
                  Voltar
                </button>
              )}
              <button
                onClick={goToNext}
                className="flex-1 px-4 py-3 font-bold rounded-xl transition-all duration-200 active:scale-95"
                style={{ backgroundColor: '#2563EB', color: '#FFFFFF', boxShadow: '0 0 16px rgba(37,99,235,0.5)', border: '1px solid rgba(37,99,235,0.6)' }}
              >
                {isLastQuestion ? 'PRÓXIMO' : 'Continuar →'}
                            </button>
            </div>
            </div>{/* fim rodapé */}
            {/* Modal de bloqueio */}
            {blockedByQuestion && (
              <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-6">
                <div className="bg-gray-950 border-2 border-red-600 rounded-2xl p-8 max-w-sm w-full text-center space-y-5 shadow-2xl">
                  <div className="text-6xl">🚫</div>
                  <p className="text-red-400 font-bold text-xl">Atendimento Encerrado</p>
                  <p className="text-white/90 text-base leading-relaxed">Não podemos continuar com o atendimento ou venda.</p>
                  <p className="text-white/50 text-xs">Sua sessão foi encerrada.</p>
                  <button onClick={() => { window.location.reload(); }} className="w-full px-4 py-3 bg-red-700 hover:bg-red-600 text-white font-semibold rounded-xl transition-colors text-sm">Fechar</button>
                </div>
              </div>
            )}
              </>
            )}
          </div>
        </div>
        );
      })()}

      {/* ========== MODAL DE CADASTRO UNIFICADO ========== */}
      {((step === "cadastro" && cadastroSubStep === 'pagamento') || step === "success") && <PaymentTutorial />}
      {step === "cadastro" && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4 overflow-y-auto">
          <div className="backdrop-blur-md border border-primary/30 rounded-2xl p-6 max-w-md w-full shadow-2xl my-auto" style={{ backgroundColor: 'rgba(10, 10, 30, 0.95)' }}>
            {cadastroSubStep === 'dados' && <h3 className="text-2xl font-bold text-white mb-4 text-center">SEUS DADOS</h3>}
            <div className="space-y-4">

              {cadastroSubStep === 'dados' && (<>
              {/* DADOS DO CLIENTE */}
              <div className="bg-blue-500/10 border border-blue-500/30 rounded-lg p-3">
                <p className="text-blue-400 font-bold text-sm mb-3 text-center">SEUS DADOS</p>
                <div className="space-y-3">
                  <div>
                    <Label className="text-white mb-1 block text-xs">Nome Completo</Label>
                    <Input type="text" placeholder="Seu nome" value={clientName} onChange={(e) => setClientName(e.target.value)}
                      className="border-2 text-center placeholder-black/50" style={{ backgroundColor: '#ffffff', color: '#000000', fontSize: '18px', borderStyle: 'double', borderColor: '#000' }} />
                  </div>
                  <div>
                    <Label className="text-white mb-1 block text-xs">Telefone</Label>
                    <Input
                      type="tel"
                      placeholder="(11) 98765-4321"
                      value={clientPhone}
                      onChange={(e) => {
                        setClientPhone(e.target.value);
                        const digits = e.target.value.replace(/\D/g, '');
                        if (digits.length >= 10) {
                          setManualPhoneSearch(digits);
                          setCustomerAutoFilled(false);
                        } else {
                          setManualPhoneSearch('');
                          setCustomerAutoFilled(false);
                        }
                      }}
                      className="border-2 text-center placeholder-black/50"
                      style={{ backgroundColor: '#ffffff', color: '#000000', fontSize: '18px', borderStyle: 'double', borderColor: '#000' }}
                    />
                    {manualCustomerCheck.isFetching && (
                      <p className="text-yellow-300 text-xs mt-1 text-center">Buscando dados...</p>
                    )}
                    {customerAutoFilled && (
                      <p className="text-green-300 text-xs mt-1 text-center">✅ Dados preenchidos automaticamente</p>
                    )}
                  </div>
                  <div>
                    <Label className="text-white mb-1 block text-xs">Cidade</Label>
                    <Input type="text" placeholder="São Paulo" value={clientCity} onChange={(e) => setClientCity(e.target.value)}
                      className="border-2 text-center placeholder-black/50" style={{ backgroundColor: '#ffffff', color: '#000000', fontSize: '18px', borderStyle: 'double', borderColor: '#000' }} />
                  </div>
                  <div>
                    <Label className="text-white mb-1 block text-xs">
                      Email <span className="text-red-400 font-normal">*</span>
                    </Label>
                    <Input type="email" placeholder="seu@email.com" value={clientEmail} onChange={(e) => setClientEmail(e.target.value)}
                      className="border-2 text-center placeholder-black/50" style={{ backgroundColor: '#ffffff', color: '#000000', fontSize: '16px', borderStyle: 'double', borderColor: '#000' }} />
                    <div className="mt-1.5 flex items-start gap-1.5 bg-yellow-500/20 border border-yellow-500/40 rounded-lg px-2.5 py-2">
                      <span className="text-yellow-400 text-xs flex-shrink-0 mt-0.5">⚠️</span>
                      <p className="text-yellow-200 text-xs leading-relaxed">
                        <strong>O email não é para criar conta.</strong> Usado apenas para você receber atualizações sobre o seu pedido.
                      </p>
                    </div>
                  </div>
                  
                  {/* INDICADOR OBRIGATÓRIO OU CÓDIGO DE BYPASS */}
                  {referrerName && (
                    <div className="border-2 border-green-500/50 rounded-lg p-3 bg-green-500/10">
                      <p className="text-green-400 font-bold text-sm mb-2">✅ INDICADOR CONFIRMADO</p>
                      <div className="bg-green-900/30 border border-green-500/40 rounded-lg p-3">
                        <p className="text-sm text-green-300 font-bold">{referrerName}</p>
                      </div>
                    </div>
                  )}
                  {!referrerName && (
                    <div className="border-2 border-blue-500/40 rounded-lg p-3 bg-blue-500/10">
                      <p className="text-blue-300 font-bold text-sm">Indicador (opcional)</p>
                      <p className="text-blue-200 text-xs mt-1">Se você tiver um indicador, pode informar. Não é obrigatório para continuar.</p>
                    </div>
                  )}
                </div>
              </div>

              {/* BOTÃO CONTINUAR PARA PAGAMENTO */}
              <button onClick={async () => {
                if (!clientName.trim()) { alert('Preencha seu nome completo'); return; }
                const rawPhone = clientPhone.replace(/\D/g, '');
                if (rawPhone.length < 10) { alert('Preencha seu telefone com DDD'); return; }
                if (!clientCity.trim()) { alert('Preencha sua cidade'); return; }
                if (!clientEmail.trim()) { alert('Preencha seu email'); return; }
                const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
                if (!emailRegex.test(clientEmail.trim())) { alert('Digite um email válido'); return; }
                if (rawPhone.length >= 10 && customerCheck.data?.exists) {
                  try { await updateEmailMutation.mutateAsync({ phone: rawPhone, email: clientEmail.trim() }); } catch (e) { /* silencioso */ }
                }
                setCadastroSubStep('resumo');
              }}
                className="w-full px-4 py-4 bg-gradient-to-r from-blue-600 to-blue-500 hover:from-blue-600/80 hover:to-blue-500/80 text-white font-bold rounded-lg transition-all duration-300 transform hover:scale-105 text-lg">
                CONTINUAR
              </button>
              <button onClick={() => {
                if (hasQuestions) {
                  setQuestionFlowEndMessage(null);
                  setStep("questions");
                  setCurrentQuestionIndex(0);
                } else if (isPDFOnly) {
                  setStep("pdf-upload");
                } else if (needsFileUpload(selectedProduct, selectedOption)) {
                  setStep("upload");
                } else {
                  returnToFlowOrigin();
                }
              }}
                className="w-full px-4 py-3 bg-white/10 hover:bg-white/20 text-white font-semibold rounded-lg transition-all duration-300">
                Voltar
              </button>
              </>)}

              {(cadastroSubStep === 'resumo' || cadastroSubStep === 'pagamento') && (<>
              {/* ESTILOS NEON PAGAMENTO */}
              <style>{`
                @keyframes neonGreen {
                  0%,100% { box-shadow: 0 0 6px #22c55e, 0 0 20px #22c55e, 0 0 40px #16a34a; border-color: #22c55e; }
                  50% { box-shadow: 0 0 18px #4ade80, 0 0 55px #22c55e, 0 0 90px #16a34a; border-color: #4ade80; }
                }
                @keyframes neonBlue {
                  0%,100% { box-shadow: 0 0 6px #3b82f6, 0 0 20px #3b82f6, 0 0 40px #1d4ed8; border-color: #3b82f6; }
                  50% { box-shadow: 0 0 18px #60a5fa, 0 0 55px #3b82f6, 0 0 90px #1d4ed8; border-color: #60a5fa; }
                }
                @keyframes neonYellowPulse {
                  0%,100% { box-shadow: 0 0 8px #eab308, 0 0 24px #eab308, 0 0 48px #ca8a04; border-color: #eab308; background-color: rgba(234,179,8,0.12); }
                  50% { box-shadow: 0 0 22px #fde047, 0 0 60px #eab308, 0 0 100px #ca8a04; border-color: #fde047; background-color: rgba(234,179,8,0.22); }
                }
                @keyframes neonGreenPulse {
                  0%,100% { box-shadow: 0 0 8px #22c55e, 0 0 24px #22c55e, 0 0 48px #16a34a; border-color: #22c55e; background: linear-gradient(135deg,#14532d,#166534); }
                  50% { box-shadow: 0 0 22px #4ade80, 0 0 60px #22c55e, 0 0 100px #16a34a; border-color: #4ade80; background: linear-gradient(135deg,#166534,#15803d); }
                }
                .neon-green-border { border: 2px solid #22c55e; animation: neonGreen 2s ease-in-out infinite; border-radius: 0.75rem; }
                .neon-blue-border { border: 2px solid #3b82f6; animation: neonBlue 2s ease-in-out infinite; border-radius: 0.75rem; }
                .neon-upload-pulse { border: 2px dashed #eab308; animation: neonYellowPulse 1.3s ease-in-out infinite; border-radius: 0.75rem; }
                .neon-finalizar-pulse { border: 2px solid #22c55e; animation: neonGreenPulse 1.3s ease-in-out infinite; border-radius: 0.75rem; }
                .neon-upload-stop { border: 2px dashed #eab308; border-radius: 0.75rem; opacity: 0.6; }
                .pix-logo { width: 56px; height: 56px; border: 2px solid #38bdf8; border-radius: 8px; display: flex; align-items: center; justify-content: center; background: rgba(56,189,248,0.1); }
              `}</style>

              {/* CABEÇALHO PAGAMENTO */}
              <div className="flex items-center gap-3 mb-2">
                <div className="w-12 h-12 rounded-xl bg-green-500/20 border-2 border-green-400 flex items-center justify-center">
                  <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#4ade80" strokeWidth="2"><rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/></svg>
                </div>
                <div>
                  <h3 className="text-2xl font-black text-white tracking-wide">{cadastroSubStep === 'resumo' ? 'RESUMO' : 'PAGAMENTO'}</h3>
                  <p className="text-green-400 text-xs flex items-center gap-1"><svg width="12" height="12" viewBox="0 0 24 24" fill="#4ade80"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg> {cadastroSubStep === 'resumo' ? 'Confira os dados do seu pedido' : 'Faça o PIX e envie o comprovante'}</p>
                </div>
              </div>

              {/* RESUMO DO PEDIDO - só no substep resumo */}
              {cadastroSubStep === 'resumo' && <div className="neon-green-border p-4" style={{background:'rgba(0,0,0,0.7)'}}>
                <div className="flex items-center justify-center gap-2 mb-3">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#4ade80" strokeWidth="2"><path d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2"/><rect x="9" y="3" width="6" height="4" rx="1"/></svg>
                  <p className="text-green-400 font-black text-base tracking-widest">RESUMO DO PEDIDO</p>
                </div>
                {cart.length > 1 ? (
                  // Múltiplos itens do carrinho
                  <div className="space-y-2 mb-3">
                    {cart.map((item, idx) => (
                      <div key={item.id} className="bg-black/50 rounded-lg p-3">
                        <div className="flex justify-between items-center mb-1">
                          <span className="text-white/70 text-xs">#{idx + 1} Serviço:</span>
                          <span className="text-white font-bold text-xs">{item.product.name}</span>
                        </div>
                        {item.option && (
                          <div className="flex justify-between items-center mb-1">
                            <span className="text-white/70 text-xs">Opção:</span>
                            <span className="text-white text-xs">{item.option.label}</span>
                          </div>
                        )}
                        <div className="flex justify-between items-center">
                          <span className="text-white/70 text-xs">Valor:</span>
                          <span className="text-green-400 font-bold text-sm">{getPriceModelServiceValue(item.priceModel) || item.option?.price || 'Consulte'}</span>
                        </div>
                      </div>
                    ))}
                    <div className="bg-green-500/20 border border-green-500/40 rounded-lg p-3">
                      <div className="flex justify-between items-center">
                        <span className="text-green-300 font-bold text-sm">TOTAL ({cart.length} itens):</span>
                        {(!sitePromoOverrides && (couponDiscount || hasResellerDiscount)) && cartTotalFormatted ? (
                          <div className="flex items-center gap-2">
                            <span className="text-white/50 line-through text-sm font-semibold">{cartTotalFormatted}</span>
                            <span className="text-green-400 font-bold text-xl">{cartTotalWithDiscount}</span>
                          </div>
                        ) : (
                          <span className="font-bold text-lg text-green-400">{cartTotalFormatted || 'Consulte'}</span>
                        )}
                      </div>
                      {(!sitePromoOverrides && (couponDiscount || hasResellerDiscount)) && cartTotalFormatted && (
                        <div className="flex justify-between items-center mt-1">
                          <span className="text-green-300 text-xs">
                            {hasResellerDiscount && !couponDiscount && `🏷️ Desconto revendedor aplicado`}
                            {!sitePromoOverrides && couponDiscount && !hasResellerDiscount && `🎫 Cupom aplicado`}
                            {couponDiscount && hasResellerDiscount && `🏷️ Revendedor + 🎫 Cupom`}
                          </span>
                          <span className="text-green-300 text-xs font-bold">
                            Economia: R$ {(parseFloat(cartTotalFormatted.replace('R$ ', '').replace('.', '').replace(',', '.')) - parseFloat((cartTotalWithDiscount || cartTotalFormatted).replace('R$ ', '').replace('.', '').replace(',', '.'))).toFixed(2).replace('.', ',')}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  // Item único
                  <div className="bg-black/50 rounded-lg p-3 mb-3">
                    <div className="flex justify-between items-center mb-1">
                      <span className="text-white/70 text-sm">Serviço:</span>
                      <span className="text-white font-bold text-sm">{selectedProduct?.name || 'N/A'}</span>
                    </div>
                    {selectedOption && (
                      <div className="flex justify-between items-center mb-1">
                        <span className="text-white/70 text-sm">Opção:</span>
                        <span className="text-white text-sm">{selectedOption.label}{selectedPriceModel ? ` — ${selectedPriceModel.label}` : ''}</span>
                      </div>
                    )}
                    <div className="border-t border-white/10 mt-2 pt-2">
                      <div className="flex justify-between items-center">
                        <span className="text-white/70 text-sm">Valor:</span>
                        {chosenGift&&giftTotals ? (
                          <div className="flex items-center gap-2">
                            <span className="text-white/50 line-through text-sm font-semibold">{originalValue}</span>
                            <span className="text-green-400 font-bold text-lg">{formatBrazilMoney(giftTotals.totalCents/100)}</span>
                          </div>
                        ) : (!sitePromoOverrides && (activeCouponDiscount || hasResellerDiscount)) ? (
                          <div className="flex items-center gap-2">
                            <span className="text-white/50 line-through text-sm font-semibold">{originalValue}</span>
                            <span className="text-green-400 font-bold text-lg">{finalValue}</span>
                          </div>
                        ) : (
                          <span className="font-bold text-lg text-green-400">{originalValue}</span>
                        )}
                      </div>
                      {chosenGift&&giftTotals ? (
                        <div className="flex justify-between items-center mt-1 text-green-300 text-xs font-bold">
                          <span>🎁 Presente exclusivo{previousGiftAttempt&&!previousGiftMatches?" (novo Pix)":""}</span>
                          <span>− {formatBrazilMoney(giftTotals.discountCents/100)}</span>
                        </div>
                      ) : !previousGiftAttempt&&(!sitePromoOverrides && (activeCouponDiscount || hasResellerDiscount)) && (
                        <div className="flex justify-between items-center mt-1">
                          <span className="text-green-300 text-xs">
                            {hasResellerDiscount && !couponDiscount && `🏷️ Desconto revendedor: -R$ ${getResellerDiscountAmount().toFixed(2).replace('.', ',')}`}
                            {couponDiscount && !hasResellerDiscount && (giftApplied?"🎁 Desconto exclusivo":"🎫 Cupom aplicado")}
                            {couponDiscount && hasResellerDiscount && `🏷️ Revendedor + 🎫 Cupom`}
                          </span>
                          <span className="text-green-300 text-xs font-bold">
                            Economia: {giftApplied&&giftTotals?formatBrazilMoney(giftTotals.discountCents/100):formatBrazilMoney(parseBrazilMoney(originalValue)-parseBrazilMoney(finalValue))}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Cupom suspenso enquanto a promoção geral estiver ligada */}
                {sitePromoOverrides && <p className="text-emerald-300 text-xs font-bold py-2">🏷️ PROMOÇÃO GERAL PROGRAMADA — outras ofertas ficam suspensas enquanto esta programação estiver habilitada.</p>}
                {!sitePromoOverrides && <div className="border-t border-green-500/20 pt-3">
                  <Label className="text-green-400 mb-2 block flex items-center gap-1 text-xs">
                    <Ticket className="w-4 h-4" /> Cupom de Desconto (opcional)
                  </Label>
                  <div className="flex gap-2">
                    <Input type="text" placeholder="Digite o código" value={chosenGift?(previousGiftAttempt&&!previousGiftMatches?"PRESENTE RESERVADO PARA NOVO PIX":giftApplied||previousGiftMatches?"PRESENTE AUTOMÁTICO":"APLICANDO PRESENTE"):couponCode} readOnly={Boolean(chosenGift)}
                      onChange={(e) => { setCouponCode(e.target.value.toUpperCase()); setCouponValid(null); setCouponDiscount(null); setCouponMessage(''); }}
                      className="border-2 text-center placeholder-black/50 flex-1" style={{ backgroundColor: '#ffffff', color: '#000000', fontSize: '16px', borderStyle: 'double', borderColor: '#000' }} />
                    <button onClick={handleValidateCoupon} disabled={Boolean(chosenGift)||isValidatingCoupon || !couponCode.trim()}
                      className="px-4 py-2 bg-green-600 hover:bg-green-700 disabled:bg-gray-600 text-white font-semibold rounded-lg transition-all text-sm whitespace-nowrap">
                      {isValidatingCoupon ? '...' : 'Aplicar'}
                    </button>
                  </div>
                  {previousGiftAttempt&&!previousGiftMatches&&<div className="text-amber-300 text-xs font-semibold mt-2 space-y-1" role="status">
                    {currentGiftReview?.previousAmountCents!==undefined&&<p>Pix anterior: {formatBrazilMoney(currentGiftReview.previousAmountCents/100)}.</p>}
                    <p>{currentGiftReview?.status==="paid"?"Pagamento anterior identificado. Não pague novamente. Consulte seus pedidos ou fale com o suporte.":currentGiftReview?.status==="review"?"A cobrança anterior precisa de revisão pelo suporte. Nenhum novo Pix será emitido até a confirmação.":currentGiftReview?.status==="pending"?"O novo total com o presente está acima. Aguardando confirmação do vencimento do Pix anterior.":currentGiftReview?.status==="failed"||currentGiftReview?.status==="retry"?"Não foi possível confirmar o Pix anterior agora. O sistema consultará novamente sem gerar outra cobrança.":"Consultando a cobrança anterior na ValidraPay. O novo total está acima."}</p>
                    {currentGiftReview?.status==="pending"&&currentGiftReview.expiresAt&&<p>Vencimento informado: {new Date(currentGiftReview.expiresAt).toLocaleTimeString("pt-BR")}.</p>}
                  </div>}
                  {!previousGiftAttempt&&giftMinimumBlocked&&<p role="alert" className="text-red-300 text-xs font-semibold">O total com o presente está abaixo do mínimo do Pix (R$ 0,51). Nenhuma cobrança será gerada. Fale com o suporte para concluir o pedido.</p>}
                  {!previousGiftAttempt&&couponMessage && <p className={`text-xs mt-1 font-semibold ${couponValid && couponMatchesSelection ? 'text-green-400' : 'text-red-400'}`}>{couponMatchesSelection ? couponMessage : "Este cupom não vale para a opção selecionada. Escolha a opção correta ou remova o cupom."}</p>}
                  {!previousGiftAttempt&&couponValid && couponMatchesSelection && <p className="text-amber-300 text-xs font-semibold mt-1">🏷️ Compras com cupom não geram comissão de indicação.</p>}
                </div>}

                {/* Campo de cliente final para revendedores */}
                {resellerInfo?.isReseller && (
                  <div className="border-t border-blue-500/20 pt-3">
                    <Label className="text-blue-400 mb-2 block flex items-center gap-1 text-xs">
                      👤 Para quem é este pedido? (opcional)
                    </Label>
                    <Input
                      type="text"
                      placeholder="Nome do cliente final"
                      value={thirdPartyName}
                      onChange={(e) => setThirdPartyName(e.target.value)}
                      className="border-2 text-center placeholder-black/50"
                      style={{ backgroundColor: '#ffffff', color: '#000000', fontSize: '16px', borderStyle: 'double', borderColor: '#3b82f6' }}
                    />
                    <Input
                      type="tel"
                      placeholder="Telefone do cliente final (ex: 11999999999)"
                      value={thirdPartyPhone}
                      onChange={(e) => setThirdPartyPhone(e.target.value.replace(/\D/g, ''))}
                      className="border-2 text-center placeholder-black/50 mt-2"
                      style={{ backgroundColor: '#ffffff', color: '#000000', fontSize: '16px', borderStyle: 'double', borderColor: '#3b82f6' }}
                    />
                    <p className="text-xs text-blue-300/70 mt-1">Informe o nome e telefone da pessoa para quem está revendendo (não obrigatório)</p>
                    {/* Desconto de revendedor */}
                    {getResellerDiscountAmount() > 0 && (() => {
                      const effectivePct = getEffectiveResellerDiscountPercent();
                      const isProductSpecific = selectedProduct?.resellerDiscount != null && selectedProduct.resellerDiscount !== '' && parseFloat(String(selectedProduct.resellerDiscount)) > 0;
                      return (
                        <div className="mt-2 bg-yellow-500/10 border border-yellow-500/30 rounded-lg p-2 flex items-center justify-between">
                          <span className="text-xs text-yellow-300">
                            🏷️ {isProductSpecific ? 'Desconto deste produto' : 'Desconto revendedor'}: {effectivePct}%
                          </span>
                          <span className="text-xs font-bold text-yellow-300">
                            -{effectivePct}% = -R$ {getResellerDiscountAmount().toFixed(2).replace('.', ',')}
                          </span>
                        </div>
                      );
                    })()}
                    {hasActivePromotion() && resellerInfo?.isReseller && (
                      <div className="mt-2 bg-amber-500/10 border border-amber-500/30 rounded-lg p-2">
                        <span className="text-xs text-amber-300">⚠️ Promoção ativa — desconto de revendedor não acumula</span>
                      </div>
                    )}
                  </div>
                )}
              </div>}
              {cadastroSubStep === 'resumo' && (
                <VipInstallmentCheckoutBox
                  key={`vip-checkout-${selectedProduct?.id || 0}-${selectedOption?.id || 0}-${selectedPriceModel?.id || 0}-${selectedTier?.id || 0}-${couponValid ? couponCode : ''}`}
                  cpToken={localStorage.getItem('cp_token') || ''}
                  phone={clientPhone.trim() || undefined}
                  productId={selectedProduct?.id || null}
                  optionId={selectedOption?.id || null}
                  priceModelId={selectedPriceModel?.id || null}
                  warrantyTierId={selectedTier?.id || null}
                  couponCode={!sitePromoOverrides && couponValid ? couponCode : null}
                  disabledReason={sitePromoOverrides ? "Parcelamento VIP temporariamente indisponível durante a Promoção Geral. Preço promocional válido para pagamento à vista." : cart.length > 0 ? 'Nesta primeira versão, o Parcelamento VIP está disponível somente na compra direta de um produto por vez.' : activeResellerSlug ? 'Parcelamento VIP não está disponível no fluxo de revendedor.' : !selectedProduct || !selectedOption ? 'Selecione um produto e uma opção para consultar o parcelamento.' : null}
                  onSelectionChange={setVipInstallmentSelection}
                />
              )}

              {/* BOTÃO AVANÇAR PARA PAGAMENTO - só aparece no resumo */}
              {cadastroSubStep === 'resumo' && (
                <>
                {giftLookupBlocked&&!giftMinimumBlocked&&!giftReviewBlocked&&<p className="text-amber-200 text-sm">Consultando seus presentes antes de avançar. {assigned.failed&&<button type="button" className="underline" onClick={assigned.refresh}>Tentar novamente</button>}</p>}
                {giftReviewBlocked&&currentGiftReview?.status!=="paid"&&<button type="button" disabled={isSubmitting||!currentGiftReview||currentGiftReview.status==="checking"} onClick={()=>setGiftReviewRevision(v=>v+1)} className="w-full rounded-xl border border-amber-400/40 p-3 font-bold text-amber-200 disabled:opacity-50">RECONSULTAR PIX ANTERIOR</button>}
                <button onClick={async () => {
                  if (giftLookupBlocked) return;
                  if (vipInstallmentSelection.mode !== 'vip_installment') { setCadastroSubStep('pagamento'); return; }
                  if (!vipInstallmentSelection.quote || !selectedProduct || !selectedOption) { toast.error('Aguarde a simulação do Parcelamento VIP.'); return; }
                  const cpToken = localStorage.getItem('cp_token') || '';
                  if (cpToken.length < 32) { toast.error('Sua sessão expirou. Entre novamente para parcelar.'); return; }
                  const checkoutToken = vipCheckoutTokenRef.current || createVipCheckoutToken();
                  vipCheckoutTokenRef.current = checkoutToken;
                  try {
                    const prepared = await prepareVipInstallmentCheckoutMutation.mutateAsync({
                      cpToken,
                      phone: clientPhone.trim() || undefined,
                      checkoutToken,
                      items: [{ productId: selectedProduct.id, optionId: selectedOption.id, priceModelId: selectedPriceModel?.id || null, warrantyTierId: selectedTier?.id || null }],
                      couponCode: !sitePromoOverrides && couponDiscount && couponCode.trim() ? couponCode.trim().toUpperCase() : undefined,
                      installmentCount: vipInstallmentSelection.installmentCount,
                      frequency: vipInstallmentSelection.frequency,
                    });
                    setVipInstallmentSelection(prev => ({ ...prev, quote: { pricing: prepared.pricing, quote: prepared.quote } }));
                    persistVipInstallmentRecovery(null, checkoutToken);
                    setCadastroSubStep('pagamento');
                  } catch (error: any) {
                    vipCheckoutTokenRef.current = '';
                    toast.error(error?.message || 'Não foi possível reservar o Parcelamento VIP.');
                  }
                }} disabled={giftLookupBlocked||prepareVipInstallmentCheckoutMutation.isPending}
                  className="w-full px-4 py-4 bg-gradient-to-r from-green-600 to-green-500 hover:from-green-500 hover:to-green-400 text-white font-black rounded-xl transition-all duration-300 transform hover:scale-105 text-lg tracking-wider shadow-[0_0_20px_rgba(34,197,94,0.4)] disabled:opacity-50">
                  {giftReviewBlocked?"AGUARDANDO LIBERAÇÃO DO PIX":previousGiftMatches?"CONSULTAR PIX COM DESCONTO":"AVANÇAR PARA PAGAMENTO"}
                </button>
                <button onClick={() => setCadastroSubStep('dados')}
                  className="w-full px-4 py-3 bg-white/5 hover:bg-white/10 text-white/70 font-semibold rounded-xl transition-all duration-300 border border-white/10 flex items-center justify-center gap-2">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#ef4444" strokeWidth="2"><polyline points="15 18 9 12 15 6"/></svg>
                  <span className="text-red-400">VOLTAR</span>
                </button>
                </>
              )}
              {/* PAGAMENTO PIX - só aparece no substep pagamento */}
              {cadastroSubStep === 'pagamento' && (<>
              {checkoutBlocked ? <div className="neon-blue-border p-4 text-center text-amber-300">Não foi possível liberar esta compra. Se existir um PIX pendente, consulte o pedido anterior antes de pagar novamente. Volte ao resumo para tentar outra consulta ou fale com o suporte.</div> : pilotChecking ? <div className="neon-blue-border p-4 text-center text-white/70">Verificando forma de pagamento...</div> : usingValidraCheckout ? (
                <div className="neon-blue-border p-4 space-y-3">
                  <p className="text-blue-300 font-black text-center">PIX VALIDRAPAY</p>
                  {currentValidraPayment ? <>
                    <p className="text-white font-bold text-center">R$ {currentValidraPayment.amount.replace(".", ",")}</p>
                    {currentValidraPayment.qrCodePngBase64 && <img className="mx-auto max-w-56 rounded-lg" alt="QR Code Pix" src={"data:image/png;base64," + currentValidraPayment.qrCodePngBase64} />}
                    {currentValidraPayment.pixCopyPaste && <button type="button" className="w-full rounded-lg bg-blue-600 p-3 text-white font-bold" onClick={async () => { try { await navigator.clipboard.writeText(currentValidraPayment.pixCopyPaste!); toast.success("PIX copiado!"); } catch { toast.error("Não foi possível copiar o PIX."); } }}>COPIAR PIX</button>}
                    {currentValidraPayment.expiresAt&&<p className="text-amber-300 text-center text-sm">Válido até {new Date(currentValidraPayment.expiresAt).toLocaleTimeString("pt-BR")}. Novos Pix vencem em 5 minutos.</p>}
                    <p className="text-white/70 text-sm text-center">{currentValidraPayment.status === "processing" ? "Preparando cobrança. Consulte novamente." : "Pague uma única vez. A confirmação é consultada automaticamente nesta tela. Não envie comprovante."}</p>
                  </> : <div className="text-white/70 text-sm text-center">
                    {giftApplied&&giftTotals&&!savedValidraAttempt&&<p className="text-green-400 font-bold text-lg">{formatBrazilMoney(giftTotals.totalCents/100)}</p>}
                    <p>{savedValidraAttempt?"Consulte o Pix anterior antes de pagar.":"Gere a cobrança para receber o QR Code e o Pix copia e cola."}</p>
                  </div>}
                </div>
              ) : (<>
              <div className="neon-blue-border p-4" style={{background:'rgba(0,0,0,0.8)'}}>
                <div className="flex items-center justify-center gap-2 mb-3">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#60a5fa" strokeWidth="2"><path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5"/></svg>
                  <p className="text-blue-400 font-black text-base tracking-widest">PAGAMENTO VIA PIX</p>
                  {vipInstallmentSelection.mode === 'vip_installment' && <p className="text-violet-300 text-xs font-black">{vipEntryCents > 0 ? 'ENTRADA' : `PARCELA 1 DE ${vipInstallmentSelection.installmentCount}`}</p>}
                </div>
                {/* Valor + logo PIX */}
                <div className="bg-black/60 border border-blue-500/30 rounded-xl p-4 mb-3">
                  {vipInstallmentSelection.mode !== 'vip_installment' && (hasVipPriceDiscount || cartHasVipPriceDiscount) && (
                    <div className="mb-3 space-y-2 rounded-xl border border-amber-400/25 bg-amber-500/[0.07] p-3">
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-white/60 text-xs font-bold uppercase tracking-wide">Valor normal</span>
                        <span className="text-white text-sm font-black">
                          {cart.length > 1 ? (cartNormalTotalFormatted || 'R$ 0,00') : formatBrazilMoney(normalValueNumber)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-amber-200 text-xs font-black uppercase tracking-wide">👑 Desconto VIP</span>
                        <span className="text-emerald-300 text-sm font-black">
                          -{formatBrazilMoney(cart.length > 1 ? cartVipDiscountValue : vipDiscountValue)}
                        </span>
                      </div>
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-white/60 text-xs tracking-widest mb-1">{vipInstallmentSelection.mode === 'vip_installment' && vipEntryCents > 0 ? 'VALOR DA ENTRADA' : 'VALOR A PAGAR'}</p>
                      <p className="text-blue-300 font-black text-3xl drop-shadow-[0_0_10px_#3b82f6]">R$ {pixValue}</p>
                      {vipInstallmentSelection.mode !== 'vip_installment' && (hasVipPriceDiscount || cartHasVipPriceDiscount) && (
                        <p className="mt-1 text-[10px] font-black uppercase tracking-wide text-emerald-300">Benefício VIP aplicado</p>
                      )}
                    </div>
                  <div className="pix-logo">
                    <svg width="32" height="32" viewBox="0 0 24 24" fill="#38bdf8"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"/></svg>
                    </div>
                  </div>
                </div>
                {/* Chave PIX */}
                <p className="text-white/60 text-xs tracking-widest mb-1.5">COPIE A CHAVE PIX ABAIXO E PAGUE NO SEU BANCO</p>
                <div className="bg-white/5 border border-blue-500/20 rounded-xl p-3 mb-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="text-white font-bold text-base tracking-wide">{PIX_KEY}</p>
                      <p className="text-white/60 text-xs mt-0.5">{PIX_NAME}</p>
                      <p className="text-white/40 text-xs">{PIX_BANK}</p>
                    </div>
                    <button onClick={handleCopyPix} className="p-2.5 bg-blue-500/20 hover:bg-blue-500/40 rounded-xl border border-blue-500/40 transition-all flex-shrink-0" type="button">
                      {pixCopied ? <Check className="w-5 h-5 text-green-400" /> : <Copy className="w-5 h-5 text-blue-400" />}
                    </button>
                  </div>
                </div>
                <button onClick={handleCopyPix} type="button" data-tour="copiar-pix"
                  className="w-full px-4 py-3 bg-blue-600 hover:bg-blue-500 text-white font-black rounded-xl transition-all text-sm flex items-center justify-center gap-2 tracking-wider shadow-[0_0_20px_rgba(59,130,246,0.5)]">
                  {pixCopied ? <><Check className="w-5 h-5" /> COPIADO!</> : <><Copy className="w-5 h-5" /> COPIAR CHAVE PIX</>}
                </button>
              </div>

              {/* COMPROVANTE PIX */}
              <div data-tour="comprovante" className={restoredFileUrls.paymentProof ? 'neon-upload-stop p-4' : 'neon-upload-pulse p-4'} style={{background:'rgba(0,0,0,0.8)'}}>
                <div className="flex items-center gap-2 mb-2">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="#eab308"><path d="M23 19a2 2 0 01-2 2H3a2 2 0 01-2-2V8a2 2 0 012-2h4l2-3h6l2 3h4a2 2 0 012 2z"/><circle cx="12" cy="13" r="4"/></svg>
                  <p className="text-yellow-400 font-black text-sm tracking-widest">ENVIE O COMPROVANTE DE PAGAMENTO</p>
                </div>
                <div className="flex items-center gap-1.5 mb-3">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="#eab308"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12" stroke="#000" strokeWidth="2"/><line x1="12" y1="16" x2="12.01" y2="16" stroke="#000" strokeWidth="2"/></svg>
                  <p className="text-yellow-200/80 text-xs">Após realizar o PIX, envie a captura de tela do comprovante</p>
                </div>
                {paymentProofPreview ? (
                  <div className="relative mb-2">
                    {paymentProofPreview === 'pdf' ? (
                      <div className="w-full flex flex-col items-center justify-center py-4 rounded-xl border border-yellow-500/40 bg-white/5">
                        <FileUp className="w-10 h-10 text-yellow-400 mb-1" />
                        <p className="text-white/80 text-xs">{paymentProof?.name || '✅ Comprovante já enviado'}</p>
                      </div>
                    ) : (
                      <img src={paymentProofPreview} alt="Comprovante" className="w-full max-h-40 object-contain rounded-xl border border-yellow-500/40" />
                    )}
                    <button onClick={() => { paymentProofUploadRequestRef.current++; paymentProofUploadBusyRef.current = false; if (paymentProofPreview?.startsWith('blob:')) URL.revokeObjectURL(paymentProofPreview); setPaymentProof(null); setPaymentProofPreview(null); setPaymentProofUploadState('idle'); setPaymentProofUploadError(''); removeUploadedFileUrl('paymentProof'); setRestoredFileUrls(prev => ({ ...prev, paymentProof: undefined })); }} type="button"
                      className="absolute top-1 right-1 bg-red-600 text-white rounded-full w-6 h-6 flex items-center justify-center text-xs hover:bg-red-500">✕</button>
                    {restoredFileUrls.paymentProof ? (
                      <p className="text-green-400 text-xs mt-2 font-black text-center">✓ Comprovante enviado com sucesso!</p>
                    ) : paymentProofUploadState === 'preparing' || paymentProofUploadState === 'uploading' ? (
                      <p className="text-yellow-300 text-xs mt-2 font-black text-center flex items-center justify-center gap-1"><Loader2 className="w-3.5 h-3.5 animate-spin" /> {paymentProofUploadState === 'preparing' ? 'Preparando comprovante...' : 'Enviando comprovante...'}</p>
                    ) : (
                      <div className="mt-2 text-center space-y-2">
                        <p className="text-red-300 text-xs font-bold">{paymentProofUploadError || 'O comprovante ainda não foi enviado.'}</p>
                        <button type="button" onClick={retryPaymentProofUpload} className="px-3 py-1.5 rounded-lg bg-amber-500/20 border border-amber-400/50 text-amber-200 text-xs font-black hover:bg-amber-500/30">TENTAR ENVIAR NOVAMENTE</button>
                      </div>
                    )}
                  </div>
                ) : (
                  <label className="cursor-pointer block">
                    <div className="rounded-xl p-5 flex flex-col items-center gap-2 hover:bg-yellow-500/10 transition-all">
                      <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="#eab308" strokeWidth="1.5"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
                      <p className="text-white font-black text-base text-center tracking-wide">CLIQUE PARA ENVIAR COMPROVANTE</p>
                      <p className="text-white/50 text-xs text-center">Imagens ou PDF • a imagem é otimizada automaticamente</p>
                    </div>
                    <input type="file" accept="image/*,application/pdf,.heic,.heif" className="hidden" onChange={handlePaymentProofSelect} />
                  </label>
                )}
              </div>

              </>)}
              {/* FINALIZAR */}
              {isSubmitting && (
                <div className="w-full bg-[#0d0d1a] border border-purple-500/30 rounded-xl p-4 space-y-3">
                  <div className="flex items-center justify-center gap-3">
                    <Loader2 className="w-6 h-6 text-purple-400 animate-spin flex-shrink-0" />
                    <span className="text-purple-300 font-semibold text-sm">{submitProgress || 'Processando...'}</span>
                  </div>
                  <div className="w-full bg-white/10 rounded-full h-2 overflow-hidden">
                    <div className="h-full rounded-full animate-shimmer-bar" />
                  </div>
                  <p className="text-white/40 text-xs text-center">Por favor, aguarde. Isso pode levar alguns segundos...</p>
                </div>
              )}
              {submitFailure && !isSubmitting && (
                <div role="alert" aria-live="assertive" className="mb-3 rounded-xl border-2 border-red-400 bg-red-950 px-4 py-3 text-sm font-bold text-white">
                  ⚠️ NÃO FOI POSSÍVEL FINALIZAR: {submitFailure}
                </div>
              )}
              {/* Botão FINALIZAR — pulsa neon verde somente quando comprovante carregado */}
              <button type="button" data-tour="finalizar" onClick={handleFinalSubmit} disabled={checkoutBlocked || pilotChecking || (!usingValidraCheckout && !restoredFileUrls.paymentProof) || isSubmitting}
                className={`w-full px-4 py-4 font-black rounded-xl transition-all duration-300 text-lg flex items-center justify-center gap-3 tracking-wider ${
                  isSubmitting ? 'bg-gray-700 text-gray-400 cursor-not-allowed' :
                  (usingValidraCheckout || restoredFileUrls.paymentProof) ? 'neon-finalizar-pulse text-white cursor-pointer' :
                  'bg-gray-700/60 text-gray-500 cursor-not-allowed border-2 border-gray-600'
                }`}>
                {isSubmitting ? (
                  <><Loader2 className="w-5 h-5 animate-spin" /> {submitProgress || 'ENVIANDO...'}</>
                ) : checkoutBlocked ? "CONSULTE O PAGAMENTO" : pilotChecking ? "VERIFICANDO PAGAMENTO..." : usingValidraCheckout ? (currentValidraPayment || savedValidraAttempt ? "CONSULTAR PAGAMENTO E FINALIZAR" : "GERAR PIX") : restoredFileUrls.paymentProof ? (
                  <><div className="w-10 h-10 rounded-full bg-white/20 flex items-center justify-center flex-shrink-0"><svg width="22" height="22" viewBox="0 0 24 24" fill="white"><path d="M6 2l.01 6L10 12l-3.99 4.01L6 22h12v-6l-4-4 4-3.99V2H6zm10 14.5V20H8v-3.5l4-4 4 4z"/></svg></div><div className="text-left"><p className="text-white font-black text-base">CLIQUE AQUI PARA FINALIZAR</p><p className="text-green-200 text-xs font-normal">Seu pedido será liberado após a confirmação do pagamento.</p></div><svg width="20" height="20" viewBox="0 0 24 24" fill="white"><polyline points="9 18 15 12 9 6"/></svg></>
                ) : paymentProofUploadState === 'preparing' || paymentProofUploadState === 'uploading' ? 'AGUARDE O ENVIO DO COMPROVANTE' : 'ENVIE O COMPROVANTE PARA FINALIZAR'}
              </button>
              {usingValidraCheckout&&savedValidraAttempt&&<button type="button" className="w-full rounded-xl border border-red-500/40 p-3 text-red-300 font-bold" disabled={isSubmitting} onClick={()=>{setValidraPayment(null);validraFrozenSubmission.current=null;setPilotDecision(null);resetAllStates();toast.info("Compra descartada da tela. O Pix anterior será liberado após o vencimento confirmado.");}}>DESISTIR DA COMPRA</button>}
              <button onClick={() => { if (vipInstallmentSelection.mode === 'vip_installment') releaseVipCheckoutReservation(); setCadastroSubStep('resumo'); }} disabled={isSubmitting}
                className="w-full px-4 py-3 bg-white/5 hover:bg-white/10 text-white/70 font-semibold rounded-xl transition-all duration-300 disabled:opacity-50 border border-white/10 flex items-center justify-center gap-2">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#ef4444" strokeWidth="2"><polyline points="15 18 9 12 15 6"/></svg>
                <span className="text-red-400">VOLTAR</span>
              </button>
              </>)}
              </>)}
            </div>
          </div>
        </div>
      )}

      {/* ========== TELA DE CONFIRMAÇÃO PÓS-ENVIO ========== */}
      {step === "success" && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 backdrop-blur-md overflow-y-auto py-4">
          <div className="bg-black/90 backdrop-blur-md border-2 border-green-500/60 rounded-2xl p-6 md:p-8 max-w-md mx-4 shadow-2xl text-center">
            {/* Checkmark animado */}
            <div className="mb-5">
              <div className="w-20 h-20 bg-green-500/20 rounded-full flex items-center justify-center mx-auto mb-4 border-2 border-green-500/50 animate-pulse">
                <Check className="w-10 h-10 text-green-400" />
              </div>
              <div className="bg-green-600 px-4 py-3 rounded-xl mb-3">
                <h3 className="text-xl font-black text-white tracking-wide">PEDIDO ENVIADO COM SUCESSO</h3>
              </div>
              <p className="text-green-400 font-bold text-sm">Seus arquivos e comprovante foram recebidos!</p>
            </div>

            {automaticScheduleLinks.length > 0 && postOrderScheduleDecision === 'choose' && (
              <div className="mb-5 rounded-2xl border-2 border-fuchsia-400/60 bg-gradient-to-br from-fuchsia-950/80 to-violet-950/70 p-5 text-center shadow-[0_0_28px_rgba(217,70,239,0.18)]">
                <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full border border-fuchsia-300/40 bg-fuchsia-400/15">
                  <CalendarDays className="h-7 w-7 text-fuchsia-200" />
                </div>
                <p className="text-sm font-black uppercase tracking-wide text-fuchsia-100">📸 Agendamento para foto</p>
                <p className="mt-2 text-xs leading-relaxed text-white/70">
                  Deseja escolher agora o dia e o horário da sua foto?
                </p>
                <div className="mt-4 grid gap-2">
                  <button
                    type="button"
                    onClick={startPostOrderScheduleNow}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-fuchsia-600 px-4 py-3.5 text-sm font-black text-white transition hover:bg-fuchsia-500 active:scale-[0.98]"
                  >
                    <CalendarDays className="h-5 w-5" />
                    FAZER AGORA
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPostOrderScheduleDecision('later');
                      try { sessionStorage.removeItem(POST_ORDER_FLOW_KEY); } catch {}
                    }}
                    className="flex w-full items-center justify-center gap-2 rounded-xl border border-emerald-400/40 bg-emerald-500/15 px-4 py-3.5 text-sm font-black text-emerald-100 transition hover:bg-emerald-500/25 active:scale-[0.98]"
                  >
                    <MessageCircle className="h-5 w-5" />
                    AGENDAR DEPOIS
                  </button>
                </div>
                <p className="mt-3 text-[10px] leading-relaxed text-white/45">
                  Se escolher depois, o agendamento continuará disponível em Acompanhar Pedido e na sua vitrine.
                </p>
              </div>
            )}

            {automaticScheduleLinks.length > 0 && postOrderScheduleDecision === 'completed' && (
              <div className="mb-5 rounded-2xl border border-emerald-400/40 bg-emerald-500/10 p-4 text-center">
                <p className="text-sm font-black text-emerald-200">✅ AGENDAMENTO CONFIRMADO</p>
                <p className="mt-1 text-xs text-white/60">Data e horário salvos. Agora conclua o envio pelo WhatsApp.</p>
              </div>
            )}

            {/* Senha de acompanhamento removida — cliente usa a senha da conta para rastrear */}

            {/* ===== FORMULÁRIO DE INDICAÇÃO PÓS-PEDIDO ===== */}
            {/* Só aparece para clientes NOVOS (primeiro pedido) */}
            {!isNewCustomerOrder && postOrderReferralStep === 'question' && (
              // Cliente já existente: pular direto para 'done' sem mostrar o formulário
              // (useEffect abaixo cuida disso)
              null
            )}
            {(automaticScheduleLinks.length === 0 || postOrderScheduleDecision === 'later' || postOrderScheduleDecision === 'completed') && isNewCustomerOrder && postOrderReferralStep === 'question' && (
              <div className="relative overflow-hidden rounded-2xl mb-5"
                style={{
                  background: 'linear-gradient(135deg, #7c3aed 0%, #4f46e5 50%, #7c3aed 100%)',
                  border: '3px solid #a78bfa',
                  boxShadow: '0 0 30px rgba(167,139,250,0.5), 0 0 60px rgba(124,58,237,0.3)',
                  animation: 'pulse-border 2s ease-in-out infinite'
                }}>
                {/* Brilho decorativo */}
                <div className="absolute -top-8 -right-8 w-32 h-32 rounded-full blur-2xl pointer-events-none" style={{ background: 'rgba(167,139,250,0.4)' }} />
                <div className="absolute -bottom-6 -left-6 w-24 h-24 rounded-full blur-xl pointer-events-none" style={{ background: 'rgba(99,102,241,0.4)' }} />
                {/* Faixa superior chamativa */}
                <div className="w-full py-2 text-center font-black text-xs uppercase tracking-widest" style={{ background: 'rgba(0,0,0,0.3)', color: '#fde68a', letterSpacing: '0.2em' }}>
                  ⚡ ATENÇÃO — PASSO IMPORTANTE ⚡
                </div>
                <div className="relative p-6">
                  <div className="flex items-center gap-2 justify-center mb-3">
                    <span className="text-4xl" style={{ animation: 'bounce 1.5s infinite' }}>🎁</span>
                    <p className="font-black text-xl uppercase tracking-wider" style={{ color: '#fde68a', textShadow: '0 0 10px rgba(253,230,138,0.6)' }}>ALGUÉM TE INDICOU?</p>
                  </div>
                  <div className="rounded-xl p-4 mb-5 text-center" style={{ background: 'rgba(0,0,0,0.35)', border: '1px solid rgba(253,230,138,0.3)' }}>
                    <p className="font-bold text-sm leading-relaxed" style={{ color: '#ffffff' }}>
                      Informe o telefone de quem te indicou.
                    </p>
                    <p className="font-black text-sm mt-2" style={{ color: '#fde68a' }}>⭐ Quem indicou ganha bônus e vantagens!</p>
                  </div>
                  <div className="flex gap-3">
                    <button
                      data-tour="indicador-sim"
                      type="button"
                      onClick={() => setPostOrderReferralStep('form')}
                      className="flex-1 py-4 font-black rounded-xl transition-all active:scale-95 text-sm uppercase tracking-wide"
                      style={{
                        background: 'linear-gradient(135deg, #fbbf24, #f59e0b)',
                        color: '#1a1a1a',
                        boxShadow: '0 4px 20px rgba(251,191,36,0.5)',
                        border: '2px solid #fde68a',
                        fontSize: '0.9rem'
                      }}
                    >
                      ✅ SIM, TENHO INDICADOR
                    </button>
                    <button
                      data-tour="indicador-sim"
                      type="button"
                      onClick={() => setPostOrderReferralStep('done')}
                      className="flex-1 py-4 font-bold rounded-xl transition-all active:scale-95 text-sm"
                      style={{
                        background: 'rgba(255,255,255,0.12)',
                        border: '2px solid rgba(255,255,255,0.3)',
                        color: '#e2e8f0'
                      }}
                    >
                      Não
                    </button>
                  </div>
                </div>
              </div>
            )}

            {(automaticScheduleLinks.length === 0 || postOrderScheduleDecision === 'later' || postOrderScheduleDecision === 'completed') && postOrderReferralStep === 'form' && (
              <div className="bg-yellow-500/10 border-2 border-yellow-500/40 rounded-xl p-5 mb-5 space-y-4">
                <div className="text-center">
                  <p className="text-yellow-300 font-black text-sm uppercase tracking-wide mb-1">🎁 Quem te indicou?</p>
                  <p className="text-white/60 text-xs">Digite o telefone de quem te indicou (com DDD)</p>
                </div>
                <div>
                  <input
                    type="tel"
                    inputMode="numeric"
                    placeholder="(11) 99999-9999"
                    value={postOrderReferralPhone.replace(/^(\d{2})(\d{5})(\d{4})$/, '($1) $2-$3').replace(/^(\d{2})(\d{4})(\d{4})$/, '($1) $2-$3').replace(/^(\d{2})(\d+)$/, '($1) $2').replace(/^(\d{1,2})$/, '($1')}
                    onChange={(e) => {
                      const rawDigits = e.target.value.replace(/\D/g, '');
                      const digits = rawDigits.startsWith('55') && (rawDigits.length === 12 || rawDigits.length === 13)
                        ? rawDigits.slice(2)
                        : rawDigits.slice(0, 11);
                      setPostOrderReferralPhone(digits.slice(0, 11));
                      setPostOrderReferralError('');
                    }}
                    className="w-full px-4 py-4 bg-white text-black text-lg text-center font-medium rounded-xl border-2 border-black focus:border-yellow-500 focus:ring-2 focus:ring-yellow-500/30 outline-none transition-all"
                  />
                  {postOrderReferralError && (
                    <p className="text-red-400 text-sm mt-2 text-center">{postOrderReferralError}</p>
                  )}
                </div>
                <button
                  type="button"
                  disabled={postOrderReferralPhone.length !== 11 || postOrderReferralSaving}
                  onClick={async () => {
                    const selfDigits = clientPhone.replace(/\D/g, '');
                    if (postOrderReferralPhone === selfDigits) {
                      setPostOrderReferralError('Você não pode indicar a si mesmo!');
                      return;
                    }
                    setPostOrderReferralSaving(true);
                    setPostOrderReferralError('');
                    try {
                      const result = await updateReferralMutation.mutateAsync({
                        phone: selfDigits,
                        referredBy: postOrderReferralName || 'Informado pós-pedido',
                        referredByPhone: postOrderReferralPhone,
                      });
                      if (!result.success) {
                        setPostOrderReferralError((result as any).message || 'Telefone do indicador não encontrado. Verifique o número.');
                        return;
                      }
                      setReferrerPhone(postOrderReferralPhone);
                      setReferrerName(postOrderReferralName || 'Indicador');
                      setPostOrderReferralStep('done');
                    } catch (err: any) {
                      const msg = err?.message || 'Erro ao salvar indicação. Tente novamente.';
                      setPostOrderReferralError(msg);
                    } finally {
                      setPostOrderReferralSaving(false);
                    }
                  }}
                  className="w-full py-3 bg-gradient-to-r from-yellow-600 to-yellow-500 hover:from-yellow-500 hover:to-yellow-400 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold rounded-xl transition-all active:scale-95"
                >
                  {postOrderReferralSaving ? 'Salvando...' : 'SALVAR E CONTINUAR'}
                </button>
                <button
                  data-tour="indicador-pular"
                  type="button"
                  onClick={() => { setPostOrderReferralStep('done'); setPostOrderReferralError(''); }}
                  className="w-full py-3 mt-2 text-white font-bold text-sm rounded-xl border-2 border-red-400/60 bg-red-500/20 hover:bg-red-500/30 transition-all active:scale-95"
                >
                  Não tenho indicador - PULAR
                </button>
              </div>
            )}

            {(automaticScheduleLinks.length === 0 || postOrderScheduleDecision === 'later' || postOrderScheduleDecision === 'completed') && postOrderReferralStep === 'done' && referrerPhone && postOrderReferralPhone && (
              <div className="bg-gradient-to-r from-green-500/20 to-emerald-500/20 border-2 border-green-400/50 rounded-2xl p-4 mb-4">
                <div className="flex items-center gap-3">
                  <span className="text-3xl">🎉</span>
                  <div>
                    <p className="text-green-300 font-black text-sm uppercase tracking-wide">Indicação registrada!</p>
                    <p className="text-white/70 text-xs mt-0.5">Obrigado! Quem te indicou será bonificado. ❤️</p>
                  </div>
                </div>
              </div>
            )}

            {/* Aviso e botão WhatsApp — só aparecem após responder a pergunta de indicação */}
            {(automaticScheduleLinks.length === 0 || postOrderScheduleDecision === 'later' || postOrderScheduleDecision === 'completed') && postOrderReferralStep === 'done' && (
            <>
            {/* Aviso OBRIGATÓRIO */}
            <div className="bg-red-500/15 border-2 border-red-500/50 rounded-xl p-4 mb-5">
              <div className="flex items-center gap-2 justify-center mb-2">
                <AlertTriangle className="w-5 h-5 text-red-400" />
                <p className="text-red-400 font-black text-sm">ATENÇÃO - PASSO OBRIGATÓRIO</p>
              </div>
              <p className="text-white font-semibold text-sm leading-relaxed">
                Para concluir seu pedido, você <span className="text-red-400 font-black underline">PRECISA</span> clicar no botão abaixo e enviar a mensagem no WhatsApp.
              </p>
              <p className="text-white/60 text-xs mt-2">
                Sem essa confirmação, seu pedido não será processado.
              </p>
            </div>

            {/* Link nativo: abre pelo gesto do cliente, sem bloqueio de popup por window.open. */}
            <a
              href={buildPostOrderWhatsappUrl()}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => {
                prewarmPostOrderCustomerPhotoPreview();
                setWhatsappClicked(true);
              }}
              data-tour="whatsapp-confirmar"
              className={`w-full px-6 py-5 text-white font-black text-xl rounded-xl transition-all duration-300 flex items-center justify-center gap-3 transform hover:scale-105 shadow-lg mb-4 ${whatsappClicked ? 'bg-gradient-to-r from-green-700 to-green-600 shadow-green-600/20' : 'bg-gradient-to-r from-green-600 to-green-500 hover:from-green-500 to-green-400 shadow-green-500/30 animate-bounce'}`}
              style={{ animationDuration: '2s' }}
            >
              <MessageCircle className="w-7 h-7" />
              {whatsappClicked ? 'ABRIR WHATSAPP NOVAMENTE' : 'CONFIRMAR NO WHATSAPP'}
            </a>

            {/* Alternativas para navegadores que não abrem WhatsApp em outra aba. */}
            <div className="mb-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
              <a
                href={buildPostOrderWhatsappUrl()}
                target="_self"
                onClick={() => setWhatsappClicked(true)}
                className="flex min-h-[48px] items-center justify-center rounded-lg border border-green-400/50 bg-green-500/15 px-3 py-2 text-center text-sm font-bold text-green-200"
              >
                ABRIR NESTA ABA
              </a>
              <button
                type="button"
                onClick={async () => {
                  try {
                    const message = new URL(buildPostOrderWhatsappUrl()).searchParams.get('text') || '';
                    if (!message) throw new Error('Mensagem vazia');
                    if (navigator.clipboard?.writeText) {
                      await navigator.clipboard.writeText(message);
                    } else {
                      const field = document.createElement('textarea');
                      field.value = message;
                      field.style.position = 'fixed';
                      field.style.opacity = '0';
                      document.body.appendChild(field);
                      field.select();
                      const copied = document.execCommand('copy');
                      field.remove();
                      if (!copied) throw new Error('Cópia indisponível');
                    }
                    toast.success('Mensagem copiada! Cole no atendimento do WhatsApp.');
                  } catch {
                    toast.error('Não foi possível copiar. Use ABRIR NESTA ABA para enviar.');
                  }
                }}
                className="flex min-h-[48px] items-center justify-center rounded-lg border border-white/30 bg-white/10 px-3 py-2 text-center text-sm font-bold text-white"
              >
                COPIAR MENSAGEM
              </button>
            </div>

            {automaticScheduleLinks.length === 0 && (
              <p className="mb-4 text-xs text-white/60">
                Se este serviço precisar de foto agendada, consulte a liberação em{' '}
                <a href="/acompanhar" className="font-bold text-fuchsia-200 underline">Acompanhar Pedido</a>.
              </p>
            )}
            {whatsappClicked ? (
              <>
                <p className="text-green-400 text-xs mb-3 font-semibold">
                  Se o WhatsApp abriu, envie a mensagem. Se não abriu, use ABRIR NESTA ABA ou COPIAR MENSAGEM. Conclua apenas após enviar.
                </p>
                <button onClick={() => {
                  // Logout completo ao confirmar envio no WhatsApp
                  localStorage.removeItem('walk_access_granted');
                  localStorage.removeItem('walk_access_code');
                  localStorage.removeItem('walk_access_type');
                  localStorage.removeItem('walk_access_expires');
                  localStorage.removeItem('vip_allowed_products');
                  setWhatsappClicked(false);
                  resetAllStates();
                  window.location.reload();
                }}
                  className="w-full px-4 py-3 bg-green-600/80 hover:bg-green-500 text-white font-semibold rounded-lg transition-all duration-300 text-sm">
                  Já enviei no WhatsApp - Concluir
                </button>
              </>
            ) : (
              <p className="text-red-400/70 text-xs font-semibold">
                Clique no botão verde acima para abrir o WhatsApp primeiro.
              </p>
            )}
            </>
            )}
          </div>
        </div>
      )}
      {/* ===== MODAL: SELETOR DE OPÇÃO PARA CARRINHO ===== */}
      {cartPendingProduct && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="backdrop-blur-md border border-primary/30 rounded-2xl p-6 max-w-md w-full shadow-2xl max-h-[90vh] overflow-y-auto" style={{ backgroundColor: 'rgba(10, 10, 30, 0.97)' }}>
            <h3 className="text-xl font-bold text-white mb-2">Selecione uma Opção</h3>
            <p className="text-white/70 mb-4 text-sm">{cartPendingProduct.name}</p>
            <div className="space-y-2">
              {cartPendingProduct.options.filter(o => o.isActive === 1).map(option => (
                <button key={option.id} onClick={() => handleCartOptionSelect(option)}
                  className="w-full px-4 py-3 border border-white/20 font-semibold rounded-lg transition-all duration-300 hover:scale-105 flex items-center justify-between hover:opacity-90 text-left"
                  style={{ backgroundColor: '#ffffff', color: '#000000' }}>
                  <span>{option.label}</span>
                  <div className="flex items-center gap-2">
                    {option.originalPrice && option.originalPrice.trim() !== '' && (
                      <span className="text-gray-500 text-xs line-through">{option.originalPrice}</span>
                    )}
                    <span className={`font-bold text-sm ${option.originalPrice && option.originalPrice.trim() !== '' ? 'text-green-600' : 'text-green-700'}`}>{resellerPriceMap[option.id] || option.price}</span>
                  </div>
                </button>
              ))}
            </div>
            <button onClick={() => setCartPendingProduct(null)}
              className="mt-4 w-full px-4 py-2 bg-white/10 hover:bg-white/20 text-white font-semibold rounded-lg transition-all text-sm">
              Cancelar
            </button>
          </div>
        </div>
      )}

      {validraCartModal!==null&&customerSessionToken.length>=32&&clientPhoneFromSession&&<ValidraCartCheckout
        key={customerSessionToken+":"+clientPhoneFromSession} cpToken={customerSessionToken} phone={clientPhoneFromSession} items={validraCartModal} initialCoupon={validraInitialCoupon}
        automaticCoupons={sitePromoOverrides?[]:assigned.coupons} couponsReady={assigned.ready} couponsFailed={assigned.failed} retryCoupons={assigned.refresh}
        allowNew={Boolean(checkoutProvider.data?.cartReady&&checkoutProvider.data.provider==="validrapay"&&!checkoutProvider.isError)}
        onClose={()=>{const pending=readPendingValidraCart(clientPhoneFromSession);setValidraCartModal(null);setValidraInitialCoupon("");if(pending){setCart([]);setShowCart(false);resetAllStates();}else setShowCart(true);}}
        onComplete={(summary,orders)=>{
          assigned.refresh();setValidraCartModal(null);setShowCart(false);setCart([]);setShowResumeModal(false);
          try{localStorage.removeItem(PROGRESS_KEY);localStorage.removeItem(UPLOADED_FILES_KEY);}catch{}
          setSubmittedOrderData({cartItems:summary.items.map(item=>({service:item.service,nameOption:item.nameOption,price:formatBrazilMoney(item.amountCents/100)})),
            answers:[],docs:[],totalValue:formatBrazilMoney(summary.amountCents/100),referrerName:"",referrerPhone:"",
            clientName:summary.clientName,clientPhone:summary.phone,clientCity:clientCity||"",profilePhotoUrl:String(myProfileQuery.data?.profilePhotoUrl||"").trim()||undefined});
          setAutomaticScheduleLinks([]);setPostOrderScheduleDecision("completed");setPostOrderReferralStep("done");
          setSuccessMessage(orders.length+" pedido(s) registrado(s). Pagamento confirmado!");setStep("success");
        }}/>} 
      {/* ===== MODAL: CARRINHO ===== */}
      {showCart && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="backdrop-blur-md border border-primary/30 rounded-2xl p-6 max-w-md w-full shadow-2xl max-h-[90vh] overflow-y-auto" style={{ backgroundColor: 'rgba(10, 10, 30, 0.97)' }}>
            <div className="flex items-center justify-between mb-5">
              <div className="flex items-center gap-2">
                <ShoppingCart className="w-6 h-6 text-primary" />
                <h3 className="text-xl font-bold text-white">Carrinho</h3>
                <span className="bg-primary text-white text-xs font-bold px-2 py-0.5 rounded-full">{cart.length}</span>
              </div>
              <button onClick={() => setShowCart(false)} className="w-8 h-8 bg-white/10 hover:bg-white/20 rounded-full flex items-center justify-center text-white transition-all">
                <X className="w-4 h-4" />
              </button>
            </div>

            {pendingCartAttempt&&<button type="button" className="mb-4 w-full rounded-lg bg-blue-600 p-3 font-bold text-white" onClick={()=>{setShowCart(false);setValidraCartModal([]);}}>Consultar Pix pendente</button>}
            {cart.length === 0 ? (
              <div className="text-center py-10">
                <ShoppingCart className="w-12 h-12 text-white/20 mx-auto mb-3" />
                <p className="text-white/50 text-sm">Carrinho vazio</p>
                <button onClick={() => setShowCart(false)} className="mt-4 px-4 py-2 bg-primary/20 hover:bg-primary/30 text-primary rounded-lg text-sm font-semibold transition-all">
                  Continuar comprando
                </button>
              </div>
            ) : (
              <>
                <div className="space-y-3 mb-5">
                  {cart.map((item, idx) => (
                    <div key={item.id} className="flex items-start gap-3 bg-white/5 border border-white/10 rounded-xl p-3">
                      <div className="flex-shrink-0 w-8 h-8 bg-primary/20 rounded-lg flex items-center justify-center text-primary font-bold text-sm">
                        {idx + 1}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-white font-semibold text-sm truncate">{item.product.name}</p>
                        {item.option && (
                          <p className="text-white/60 text-xs mt-0.5">{item.option.label}</p>
                        )}
                        {(getPriceModelServiceValue(item.priceModel) || item.option?.price) && (
                          <div className="flex items-center gap-2 mt-1">
                            {(item.priceModel?.originalPrice || item.option?.originalPrice) && (
                              <span className="text-gray-500 text-xs line-through">{item.priceModel?.originalPrice || item.option?.originalPrice}</span>
                            )}
                            <p className="text-green-400 font-bold text-sm">{item.priceModel?.price || (item.option ? (resellerPriceMap[item.option.id] || item.option.price) : '')}</p>
                          </div>
                        )}
                      </div>
                      <button onClick={() => removeFromCart(item.id)}
                        className="flex-shrink-0 w-7 h-7 bg-red-500/20 hover:bg-red-500/40 text-red-400 rounded-lg flex items-center justify-center transition-all">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>

                {/* Total do carrinho */}
                {cart.length > 1 && (() => {
                  let total = 0;
                  for (const item of cart) {
                    const price = getPriceModelServiceValue(item.priceModel) || (item.tier ? globalPromotionPrice(item.tier, globalPromotion) : item.option ? globalPromotionPrice(item.option, globalPromotion) : '0');
                    const num = parseFloat(price.replace('R$ ', '').replace('.', '').replace(',', '.'));
                    if (!isNaN(num)) total += num;
                  }
                  return (
                    <div className="bg-green-500/10 border border-green-500/30 rounded-xl p-3 mb-3">
                      <div className="flex justify-between items-center">
                        <span className="text-green-300 font-bold text-sm">Total ({cart.length} itens):</span>
                        <span className="text-green-400 font-bold text-lg">R$ {total.toFixed(2).replace('.', ',')}</span>
                      </div>
                    </div>
                  );
                })()}

                <div className="bg-blue-500/10 border border-blue-500/30 rounded-xl p-3 mb-4">
                  <p className="text-blue-300 text-xs text-center">📋 Você preencherá seus dados <strong>uma única vez</strong> e criaremos um pedido para cada produto selecionado.</p>
                </div>

                <button onClick={startCartCheckout}
                  className="w-full px-4 py-3 bg-gradient-to-r from-green-600 to-green-500 hover:from-green-700 hover:to-green-600 text-white font-bold rounded-xl transition-all duration-300 hover:scale-105 flex items-center justify-center gap-2 text-base">
                  <ShoppingCart className="w-5 h-5" />
                  Finalizar Pedido ({cart.length} {cart.length === 1 ? 'item' : 'itens'})
                </button>
                <button onClick={() => setShowCart(false)}
                  className="mt-2 w-full px-4 py-2 bg-white/10 hover:bg-white/20 text-white font-semibold rounded-lg transition-all text-sm">
                  Continuar comprando
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Header */}
      <header className="relative bg-black/40 backdrop-blur-md shadow-sm border-b border-primary/30">
        <div className="container flex flex-col gap-2 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3 sm:py-4">
          <div className="flex items-center gap-2">
            <div className="w-10 h-10 bg-gradient-to-br from-primary to-purple-600 rounded-lg flex items-center justify-center">
              {SITE_LOGO_URL ? <img src={SITE_LOGO_URL} alt={SITE_NAME} className="h-full w-full rounded-lg object-contain" /> : <Zap className="w-6 h-6 text-white" />}
            </div>
            <h1 className="text-xl font-bold text-white">{SITE_NAME}</h1>
          </div>
          <div className="flex w-full items-center justify-end gap-2 sm:w-auto sm:gap-3">
            <p className="hidden md:block text-sm text-white/70">Atendimento Rápido no WhatsApp</p>
            {/* Botão do Carrinho */}
            <button
              onClick={() => setShowCart(true)}
              className="relative flex items-center gap-1.5 px-3 py-1.5 bg-primary/20 hover:bg-primary/30 border border-primary/40 text-white rounded-lg text-xs font-medium transition-colors"
            >
              <ShoppingCart className="w-4 h-4" />
              <span className="hidden sm:inline">Carrinho</span>
              {cart.length > 0 && (
                <span className="absolute -top-1.5 -right-1.5 bg-red-500 text-white text-[10px] font-black w-4 h-4 rounded-full flex items-center justify-center">
                  {cart.length}
                </span>
              )}
            </button>
            {clientPhoneFromSession && (
              <button
                onClick={() => setShowMyData(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-white/10 hover:bg-white/20 border border-white/20 text-white rounded-lg text-xs font-medium transition-colors"
              >
                <UserCircle className="w-4 h-4" />
                Meus Dados
              </button>
            )}
            <button
              onClick={() => {
                localStorage.removeItem('walk_access_granted');
                localStorage.removeItem('walk_access_code');
                localStorage.removeItem('walk_access_type');
                localStorage.removeItem('walk_access_expires');
                localStorage.removeItem('walk_client_phone');
                localStorage.removeItem('vip_allowed_products');
                localStorage.removeItem('cp_token');
                localStorage.removeItem('gastos_token');
                localStorage.removeItem('gastos_clientId');
                localStorage.removeItem('gastos_clientName');
                localStorage.removeItem('walk_online_entry_token');
                localStorage.removeItem('cp_expires_at');
                localStorage.removeItem('cp_session_type');
                window.location.reload();
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-red-500/10 hover:bg-red-500/20 border border-red-500/20 text-red-400 hover:text-red-300 rounded-lg text-xs font-medium transition-colors"
            >
              <LogOut className="w-4 h-4" />
              <span className="hidden sm:inline">Sair</span>
            </button>
          </div>
        </div>

        {step==="home"&&customerSessionToken.length>=32&&<div className="container pb-3"><AssignedCouponsPanel coupons={assigned.coupons} suspended={!giftsEnabled} failed={assigned.failed} onRetry={assigned.refresh}/></div>}
        <div data-testid="storefront-quick-services" className="h2-storefront-quick-services container pb-2 sm:pb-4">
          <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-400 sm:hidden">Meus serviços</p>
          <div className="grid grid-cols-2 gap-1.5 sm:gap-3">
            <button data-h2-service="orders" onClick={() => { window.location.href = settings?.home_btn2_url?.startsWith('/') && !settings.home_btn2_url.startsWith('//') ? settings.home_btn2_url : '/acompanhar'; }} className="group flex min-h-[44px] min-w-0 items-center gap-2 rounded-xl sm:rounded-2xl border border-cyan-400/35 bg-gradient-to-br from-cyan-500/15 to-blue-500/10 px-2.5 py-1.5 text-left sm:py-3 shadow-[0_0_18px_rgba(34,211,238,0.08)] transition-all hover:border-cyan-300/60 hover:bg-cyan-500/20 active:scale-[0.98] sm:min-h-[86px] sm:gap-3 sm:px-4" aria-label={settings?.home_btn2_text || "Acompanhar pedido"} title={settings?.home_btn2_text || "Acompanhar pedido"}>
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md sm:rounded-xl bg-cyan-400/15 text-cyan-200 ring-1 ring-cyan-300/25 sm:h-10 sm:w-10"><Package className="h-4 w-4 sm:hidden" aria-hidden="true" />{settings?.home_btn2_logo_url ? <img src={settings.home_btn2_logo_url} alt="" className="hidden h-7 w-7 object-contain sm:block" /> : <Clock className="hidden h-5 w-5 sm:block" />}</span>
              <span className="min-w-0"><span className="block break-words text-[11px] font-bold leading-tight text-white sm:text-xs sm:font-black sm:uppercase sm:tracking-wide">{settings?.home_btn2_text || "Acompanhar pedido"}</span><span className="mt-1 hidden whitespace-pre-line text-[10px] leading-tight text-cyan-100/60 sm:block">{settings?.home_btn2_subtitle || "Ver andamento"}</span></span>
            </button>
            <button data-h2-service="loan" onClick={() => { window.location.href = shortcutUrl('loan', '/emprestimo'); }} className="group flex min-h-[44px] min-w-0 items-center gap-2 rounded-xl sm:rounded-2xl border border-amber-400/35 bg-gradient-to-br from-amber-500/15 to-orange-500/10 px-2.5 py-1.5 text-left sm:py-3 shadow-[0_0_18px_rgba(251,191,36,0.08)] transition-all hover:border-amber-300/60 hover:bg-amber-500/20 active:scale-[0.98] sm:min-h-[86px] sm:gap-3 sm:px-4" aria-label={shortcutLabel("loan", "Empréstimo")} title={shortcutLabel("loan", "Empréstimo")}>
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md sm:rounded-xl bg-amber-400/15 text-amber-200 ring-1 ring-amber-300/25 sm:h-10 sm:w-10"><Wallet className="h-4 w-4 sm:hidden" aria-hidden="true" />{shortcutLogo("loan") ? <img src={shortcutLogo("loan")} alt="" className="hidden h-7 w-7 object-contain sm:block" /> : <Ticket className="hidden h-5 w-5 sm:block" />}</span>
              <span className="min-w-0"><span className="block break-words text-[11px] font-bold leading-tight text-white sm:text-xs sm:font-black sm:uppercase sm:tracking-wide">{shortcutLabel("loan", "Empréstimo")}</span><span className="mt-1 hidden whitespace-pre-line text-[10px] leading-tight text-amber-100/60 sm:block">{shortcutSubtitle("loan", "Consultar e solicitar")}</span></span>
            </button>
            <button data-h2-service="gastos" onClick={() => { window.location.href = shortcutUrl('gastos', '/gastos'); }} className="group flex min-h-[44px] min-w-0 items-center gap-2 rounded-xl sm:col-span-2 sm:rounded-2xl border border-emerald-400/35 bg-gradient-to-br from-emerald-500/15 to-green-500/10 px-2.5 py-1.5 text-left sm:py-3 shadow-[0_0_18px_rgba(52,211,153,0.08)] transition-all hover:border-emerald-300/60 hover:bg-emerald-500/20 active:scale-[0.98] sm:min-h-[86px] sm:gap-3 sm:px-4" aria-label={shortcutLabel("gastos", "Planilha de gastos")} title={shortcutLabel("gastos", "Planilha de gastos")}>
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md sm:rounded-xl bg-emerald-400/15 text-emerald-200 ring-1 ring-emerald-300/25 sm:h-10 sm:w-10"><BarChart3 className="h-4 w-4 sm:hidden" aria-hidden="true" />{shortcutLogo("gastos") ? <img src={shortcutLogo("gastos")} alt="" className="hidden h-7 w-7 object-contain sm:block" /> : <FileUp className="hidden h-5 w-5 sm:block" />}</span>
              <span className="min-w-0"><span className="block break-words text-[11px] font-bold leading-tight text-white sm:text-xs sm:font-black sm:uppercase sm:tracking-wide">{shortcutLabel("gastos", "Planilha de gastos")}</span><span className="mt-1 hidden whitespace-pre-line text-[10px] leading-tight text-emerald-100/60 sm:block">{shortcutSubtitle("gastos", "Controle diário")}</span></span>
            </button>
            <button
              type="button"
              data-h2-service="vip"
              onClick={() => { window.location.href = shortcutUrl('vip', '/parcelas-vip'); }}
              className="group flex min-h-[44px] w-full min-w-0 items-center gap-2 rounded-xl sm:order-5 sm:rounded-2xl border border-amber-300/55 bg-gradient-to-br from-amber-500/22 to-orange-500/10 px-2.5 py-1.5 text-left sm:py-3 shadow-[0_0_24px_rgba(251,191,36,0.16)] transition-all hover:border-amber-200/80 hover:bg-amber-500/28 active:scale-[0.99] sm:min-h-[90px] sm:gap-3 sm:px-4"
              aria-label={shortcutLabel("vip", "Pague suas parcelas")}
              title={shortcutLabel("vip", "Pague suas parcelas")}
            >
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md sm:h-10 sm:w-10 sm:rounded-xl bg-amber-400/15 text-amber-200 ring-1 ring-amber-300/35">
                <CreditCard className="h-4 w-4 sm:hidden" aria-hidden="true" />{shortcutLogo("vip") ? <img src={shortcutLogo("vip")} alt="" className="hidden h-7 w-7 object-contain sm:block" /> : <CreditCard className="hidden h-5 w-5 sm:block" />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block break-words text-[11px] font-bold leading-tight text-white sm:text-xs sm:font-black sm:uppercase sm:tracking-wide">{shortcutLabel("vip", "PAGUE SUAS PARCELAS")}</span>
                <span className="mt-1 hidden text-[10px] leading-tight text-amber-100/75 sm:block">{shortcutSubtitle("vip", "Acesse suas parcelas VIP e faça o pagamento")}</span>
              </span>
            </button>
            {(() => {
              const schedule = myActiveScheduleQuery.data;
              const isActive = schedule?.active === true;
              const isConfirmed = isActive && schedule.status === 'confirmed';
              const confirmedDate = isConfirmed && schedule.slotDate
                ? new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${schedule.slotDate}T12:00:00Z`))
                : '';
              const title = isConfirmed
                ? 'Agendamento confirmado'
                : isActive ? 'Agendamento disponível' : shortcutLabel('schedule', 'Agendamento para foto');
              const subtitle = isConfirmed
                ? `Confirmado: ${confirmedDate}${schedule.slotTime ? ` às ${schedule.slotTime}` : ''}`
                : isActive ? 'Clique para agendar agora' : shortcutSubtitle('schedule', 'Aguardando liberação do ADM');

              return (
                <button
                    type="button"
                    data-h2-service="schedule"
                    disabled={!isActive}
                    onClick={() => { if (isActive) window.location.href = `/agendar/${schedule.token}`; }}
                    className={`group col-span-2 flex min-h-[44px] w-full min-w-0 items-center gap-2 rounded-xl border px-2.5 py-1.5 text-left transition-all sm:order-4 sm:col-span-1 sm:rounded-2xl sm:py-3 sm:min-h-[90px] sm:gap-3 sm:px-4 ${isConfirmed
                      ? 'h2-schedule-card-confirmed border-green-400/70 bg-gradient-to-br from-green-500/24 to-emerald-500/12 shadow-[0_0_24px_rgba(74,222,128,0.20)] hover:border-green-300/90 hover:bg-green-500/28 active:scale-[0.99]'
                      : isActive
                        ? 'h2-schedule-card-available border-cyan-400/70 bg-gradient-to-br from-cyan-500/22 to-sky-500/10 shadow-[0_0_24px_rgba(34,211,238,0.20)] hover:border-cyan-300/90 hover:bg-cyan-500/26 active:scale-[0.99]'
                        : 'cursor-not-allowed border-violet-400/40 bg-gradient-to-br from-violet-500/16 to-fuchsia-500/8 shadow-[0_0_20px_rgba(167,139,250,0.09)]'
                    }`}
                    aria-label={title}
                    title={title}
                  >
                    <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md ring-1 sm:h-10 sm:w-10 sm:rounded-xl ${isConfirmed
                      ? 'bg-green-400/15 text-green-200 ring-green-300/40'
                      : isActive
                        ? 'bg-cyan-400/15 text-cyan-200 ring-cyan-300/40'
                        : 'bg-violet-400/15 text-violet-200 ring-violet-300/30'}`}>
                      <CalendarDays className="h-4 w-4 sm:hidden" aria-hidden="true" />{shortcutLogo("schedule") ? <img src={shortcutLogo("schedule")} alt="" className="hidden h-7 w-7 object-contain sm:block" /> : <CalendarDays className="hidden h-5 w-5 sm:block" />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block break-words text-[11px] font-bold leading-tight text-white sm:text-xs sm:font-black sm:uppercase sm:tracking-wide">{title}</span>
                      <span className={`mt-1 hidden text-[10px] leading-tight sm:block ${isConfirmed ? 'text-green-100/80' : isActive ? 'text-cyan-100/80' : 'text-violet-100/75'}`}>{subtitle}</span>
                    </span>
                    <ChevronDown aria-hidden="true" className="h-4 w-4 shrink-0 -rotate-90 text-slate-300 sm:hidden" />
                </button>
              );
            })()}
          </div>
        </div>
      </header>





      {/* O titulo do Hero aceita HTML completo. O fundo galactico e o texto precisam
          permanecer como uma unica composicao: centraliza o bloco sem esticar sua largura. */}
      <style>{`
        @keyframes h2ScheduleAvailablePulse {
          0%, 100% {
            border-color: rgba(34, 211, 238, .58);
            box-shadow: 0 0 16px rgba(34, 211, 238, .20), inset 0 0 0 1px rgba(103, 232, 249, .04);
          }
          50% {
            border-color: rgba(103, 232, 249, .98);
            box-shadow: 0 0 32px rgba(34, 211, 238, .52), 0 0 0 2px rgba(34, 211, 238, .10), inset 0 0 18px rgba(34, 211, 238, .08);
          }
        }
        @keyframes h2ScheduleConfirmedPulse {
          0%, 100% {
            border-color: rgba(74, 222, 128, .58);
            box-shadow: 0 0 15px rgba(74, 222, 128, .18), inset 0 0 0 1px rgba(134, 239, 172, .04);
          }
          50% {
            border-color: rgba(134, 239, 172, .96);
            box-shadow: 0 0 28px rgba(74, 222, 128, .42), 0 0 0 2px rgba(74, 222, 128, .09), inset 0 0 16px rgba(74, 222, 128, .07);
          }
        }
        .h2-schedule-card-available {
          animation: h2ScheduleAvailablePulse 1.7s ease-in-out infinite;
        }
        .h2-schedule-card-confirmed {
          animation: h2ScheduleConfirmedPulse 2.1s ease-in-out infinite;
        }
        @media (max-width: 639px) {
          .h2-storefront-quick-services .h2-schedule-card-available,
          .h2-storefront-quick-services .h2-schedule-card-confirmed {
            animation: none;
          }
        }
        @media (prefers-reduced-motion: reduce) {
          .h2-schedule-card-available,
          .h2-schedule-card-confirmed {
            animation: none;
          }
        }

        .public-hero-title-shell {
          width: 100%;
          min-width: 0;
        }
        .public-hero-title-html {
          width: 100%;
          min-width: 0;
        }
        .public-hero-title-html .h2-hero-colombiano {
          max-width: 100% !important;
          margin-left: auto !important;
          margin-right: auto !important;
          box-sizing: border-box !important;
        }
      `}</style>

      {/* Hero Section */}
      <section className="relative overflow-hidden py-2 md:py-20">
        <div className="container">
          <div className={`grid grid-cols-1 gap-8 md:gap-12 items-center ${VIDEO_URL && !videoError ? 'md:grid-cols-2' : 'md:grid-cols-1'}`}>
            {/* Vídeo mobile — só exibe se houver URL e não houver erro */}
            {VIDEO_URL && !videoError && (
              <div className={`relative md:hidden order-first -mx-4 px-4 mb-4 transition-all duration-300 ${videoLoaded ? 'opacity-100' : 'h-0 overflow-hidden opacity-0'}`}>
                <video key={VIDEO_URL} autoPlay muted loop playsInline preload="auto" className="relative rounded-xl shadow-lg w-full max-h-48 object-cover" onError={() => setVideoError(true)} onLoadedData={() => setVideoLoaded(true)} ref={(el) => { if (el) { el.muted = true; el.play().catch(() => {}); } }}>
                  <source src={VIDEO_URL} type="video/mp4" />
                </video>
              </div>
            )}

            {/* Conteúdo */}
            <div className={`space-y-6 ${VIDEO_URL && !videoError ? '' : 'w-full max-w-6xl mx-auto text-center'}`}>
              <div className={`space-y-3 ${VIDEO_URL && !videoError ? '' : 'w-full flex flex-col items-center'}`}>
                {HERO_TITLE && (
                  <div className={`public-hero-title-shell text-4xl md:text-5xl font-bold text-foreground leading-tight ${VIDEO_URL && !videoError ? '' : 'w-full text-center'}`}>
                    <div className="public-hero-title-html w-full" dangerouslySetInnerHTML={{ __html: HERO_TITLE }} />
                  </div>
                )}
                {HERO_SUBTITLE && <p className="text-lg text-muted-foreground">{HERO_SUBTITLE}</p>}
              </div>
              {(FEATURE1_TITLE || FEATURE2_TITLE || FEATURE3_TITLE) && (
              <div className="space-y-4 pt-4">
                {(FEATURE1_TITLE || FEATURE1_DESC) && (
                <div className="flex items-start gap-3">
                  <Clock className="w-5 h-5 text-primary flex-shrink-0 mt-1" />
                  <div><h3 className="font-bold text-foreground">{FEATURE1_TITLE}</h3><p className="text-sm text-muted-foreground">{FEATURE1_DESC}</p></div>
                </div>
                )}
                {(FEATURE2_TITLE || FEATURE2_DESC) && (
                <div className="flex items-start gap-3">
                  <MessageCircle className="w-5 h-5 text-secondary flex-shrink-0 mt-1" />
                  <div><h3 className="font-bold text-foreground">{FEATURE2_TITLE}</h3><p className="text-sm text-muted-foreground">{FEATURE2_DESC}</p></div>
                </div>
                )}
                {(FEATURE3_TITLE || FEATURE3_DESC) && (
                <div className="flex items-start gap-3">
                  <Users className="w-5 h-5 text-accent flex-shrink-0 mt-1" />
                  <div><h3 className="font-bold text-foreground">{FEATURE3_TITLE}</h3><p className="text-sm text-muted-foreground">{FEATURE3_DESC}</p></div>
                </div>
                )}
              </div>
              )}
            </div>

            {/* Vídeo desktop — só exibe se houver URL e não houver erro */}
            {VIDEO_URL && !videoError && (
              <div className="relative hidden md:block">
                <div className="absolute inset-0 bg-gradient-to-br from-primary/10 to-secondary/10 rounded-3xl blur-3xl"></div>
                <video key={VIDEO_URL} autoPlay muted loop playsInline className="relative rounded-2xl shadow-2xl w-full h-auto object-cover" onError={() => setVideoError(true)}>
                  <source src={VIDEO_URL} type="video/mp4" />
                </video>
              </div>
            )}
          </div>
        </div>
      </section>



      {/* Banner de Promoções em Destaque: suspenso enquanto a promoção geral está programada */}
      {!sitePromoOverrides && (() => {
        const now = Date.now();
        const allPromoOptions = (products || []).flatMap((p: Product) =>
          (p.options || []).filter((o: ProductOption) =>
            o.isActive === 1 &&
            o.originalPrice && o.originalPrice.trim() !== '' &&
            (!o.promoEndsAt || o.promoEndsAt > now)
          ).map((o: ProductOption) => ({ product: p, option: o }))
        );
        if (allPromoOptions.length === 0) return null;

        return (
          <section className="py-6 px-4">
            <div className="container">
              {/* Header da seção */}
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-2">
                  <span className="text-2xl">🔥</span>
                  <h3 className="text-xl font-black text-white tracking-wide">PROMOÇÕES ATIVAS</h3>
                  <span className="bg-red-500 text-white text-xs font-bold px-2.5 py-1 rounded-full animate-bounce">
                    {allPromoOptions.length} oferta{allPromoOptions.length > 1 ? 's' : ''}
                  </span>
                </div>
              </div>

              {/* Grid de cards de promoção */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {allPromoOptions.map(({ product: p, option: o }) => (
                  <PromoCard
                    key={`${p.id}-${o.id}`}
                    product={p}
                    option={o}
                    onExpire={() => trpcUtils.products.listActive.invalidate()}
                    onSelect={() => {
                      document.getElementById(`product-card-${p.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                      setTimeout(() => {
                        const el = document.getElementById(`product-card-${p.id}`);
                        if (el) {
                          el.style.transition = 'box-shadow 0.3s';
                          el.style.boxShadow = '0 0 0 3px #f97316, 0 0 30px #f9731680';
                          setTimeout(() => { el.style.boxShadow = ''; }, 1800);
                        }
                      }, 400);
                      setTimeout(() => handleServiceClick(p), 600);
                    }}
                  />
                ))}
              </div>
            </div>
          </section>
        );
      })()}

      {/* Seção de Serviços */}
      <section className="pt-2 pb-16 md:pt-3 md:pb-24 bg-black/10">
        <div className="container">
          <div className="mb-2 text-center sm:mb-5">
            {SERVICES_TITLE && <h2 className="mb-1 text-2xl font-bold neon-lightning sm:mb-3 sm:text-3xl md:text-4xl" style={{ color: '#00FFFF' }}>{SERVICES_TITLE}</h2>}
            {SERVICES_SUBTITLE && <p className="text-lg text-white/70">{SERVICES_SUBTITLE}</p>}
          </div>

          {/* Banner Colombia Bot — aparece somente para clientes logados quando o bot está ativo */}
          {botEnabled && !!localStorage.getItem('cp_token') && (
            <div className="mb-8 mx-auto max-w-lg">
              <button
                onClick={() => setShowColombiaBot(true)}
                className="w-full flex items-center gap-4 px-5 py-4 rounded-2xl border border-violet-500/40 bg-gradient-to-r from-violet-600/20 to-blue-600/20 hover:from-violet-600/30 hover:to-blue-600/30 transition-all active:scale-[0.98] shadow-lg shadow-violet-500/10"
              >
                <div className="w-12 h-12 rounded-full bg-gradient-to-br from-violet-600 to-blue-600 flex items-center justify-center shrink-0 shadow-lg">
                  <span className="text-2xl">🤖</span>
                </div>
                <div className="flex-1 text-left">
                  <p className="font-bold text-white text-sm">{settings?.bot_assistant_name || 'Colombia'} — Assistente de Pedidos</p>
                  <p className="text-xs text-violet-300 mt-0.5">Precisa de ajuda? Clique aqui e eu te guio passo a passo</p>
                </div>
                <div className="shrink-0 text-violet-400">
                  <svg xmlns="http://www.w3.org/2000/svg" className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
                </div>
              </button>
            </div>
          )}

          {(() => {
            const visibleProducts = (products || []).filter((product: Product) => {
              const vipAllowedRaw = localStorage.getItem('vip_allowed_products');
              if (vipAllowedRaw) {
                try {
                  const vipIds: number[] = JSON.parse(vipAllowedRaw);
                  if (vipIds.length > 0 && !vipIds.includes(product.id)) return false;
                } catch { /* manter comportamento atual quando o armazenamento estiver inválido */ }
              }
              if (allowedProductsQuery.data?.restricted && allowedProductsQuery.data.productIds.length > 0) {
                return allowedProductsQuery.data.productIds.includes(product.id);
              }
              return true;
            });
            const catalogItems = visibleProducts.flatMap((product: Product) =>
              product.options.filter((option) => option.isActive === 1).map((option) => ({
                product,
                option,
                category: getCatalogCategory(product),
              }))
            );
            const { categories: availableCategories, counts: categoryCounts } = catalogCategoryAvailability(catalogItems);
            const selectedCatalogCategory = availableCategories.includes(catalogCategory as typeof availableCategories[number]) ? catalogCategory : 'Todos';
            const normalizedSearch = catalogSearch.trim().toLocaleLowerCase('pt-BR');
            const filteredCatalogItems = catalogItems.filter((item) => {
              const categoryMatches = selectedCatalogCategory === 'Todos' || item.category === selectedCatalogCategory;
              if (!categoryMatches) return false;
              if (!normalizedSearch) return true;
              const searchable = [
                item.product.name,
                item.product.description || '',
                item.option.label,
                (item.option as any).description || '',
                ...(item.option.documents || []).map((document) => document.label),
              ].join(' ').toLocaleLowerCase('pt-BR');
              return searchable.includes(normalizedSearch);
            });

            return (
              <div>
                <StorefrontFilters
                  search={catalogSearch}
                  onSearchChange={setCatalogSearch}
                  categories={availableCategories}
                  categoryCounts={categoryCounts}
                  activeCategory={selectedCatalogCategory}
                  onCategoryChange={setCatalogCategory}
                  resultCount={filteredCatalogItems.length}
                />
                {filteredCatalogItems.length > 0 ? (
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:!grid-cols-3 xl:!grid-cols-3 2xl:!grid-cols-3">
                    {filteredCatalogItems.map((item) => (
                      <StorefrontProductCard
                        key={`${item.product.id}-${item.option.id}`}
                        item={item as StorefrontCatalogItem}
                        globalPromotion={globalPromotion}
                        automaticGift={giftsEnabled?pickAutomaticCoupon(assigned.coupons,[{productId:item.product.id,optionId:item.option.id}]):undefined}
                        onBuy={(tier, priceModel) => startDirectOptionCheckout(item.product, item.option, tier as unknown as WarrantyTier | null, priceModel as OptionPriceModel | null)}
                        onAddToCart={(tier, priceModel) => addToCart(item.product, item.option, priceModel as OptionPriceModel | null, tier as WarrantyTier | null)}
                      />
                    ))}
                  </div>
                ) : (
                  <div className="rounded-3xl border border-white/10 bg-slate-950/70 px-6 py-14 text-center">
                    <h3 className="text-lg font-black text-white">Nenhum produto encontrado para sua busca.</h3>
                    <p className="mt-2 text-sm text-white/60">Tente outro nome, documento ou categoria.</p>
                    <button type="button" onClick={() => { setCatalogSearch(''); setCatalogCategory('Todos'); }} className="mt-5 rounded-xl border border-violet-400/40 bg-violet-500/15 px-4 py-2.5 text-sm font-black text-violet-100">
                      Limpar filtros
                    </button>
                  </div>
                )}
              </div>
            );
          })()}

          <div className="hidden">
            {(products || []).filter((product: Product) => {
              // Filtro 1: restrição por senha VIP (salvo no sessionStorage ao logar)
              const vipAllowedRaw = localStorage.getItem('vip_allowed_products');
              if (vipAllowedRaw) {
                try {
                  const vipIds: number[] = JSON.parse(vipAllowedRaw);
                  if (vipIds.length > 0 && !vipIds.includes(product.id)) return false;
                } catch { /* ignore */ }
              }
              // Filtro 2: restrição por senha fixa individual do cliente
              if (allowedProductsQuery.data?.restricted && allowedProductsQuery.data.productIds.length > 0) {
                return allowedProductsQuery.data.productIds.includes(product.id);
              }
              return true; // Sem restrição = vê tudo
            }).map((product: Product) => {
              const cardStyle: React.CSSProperties = {
                borderColor: product.cardColor || 'rgba(var(--primary), 0.3)',
              };
              if (product.cardBgColor) {
                cardStyle.background = product.cardBgColor;
              } else {
                cardStyle.background = 'linear-gradient(to bottom right, rgba(30,58,138,0.6), rgba(88,28,135,0.6))';
              }
              if (product.cardColor) {
                cardStyle.boxShadow = `0 0 15px ${product.cardColor}33, inset 0 1px 0 ${product.cardColor}22`;
              }
              // Calcular % de desconto efetiva para este produto (para exibir na etiqueta)
              const productDiscountPct = (() => {
                if (!resellerInfo?.isReseller) return null;
                if (product.resellerDiscount != null && product.resellerDiscount !== '') {
                  const pct = parseFloat(String(product.resellerDiscount));
                  if (!isNaN(pct) && pct > 0) return pct;
                }
                if (resellerInfo.discountType === 'percent' && resellerInfo.discountValue > 0) return resellerInfo.discountValue;
                return null;
              })();
              return (
                <div key={product.id} id={`product-card-${product.id}`}
                  className="relative overflow-hidden rounded-2xl border transition-all duration-300 hover:-translate-y-1 hover:shadow-2xl flex flex-col"
                  style={cardStyle}
                >
                  {/* Brilho decorativo no topo */}
                  <div className="absolute top-0 left-0 right-0 h-px" style={{ background: `linear-gradient(90deg, transparent, ${product.cardColor || 'rgba(139,92,246,0.8)'}, transparent)` }} />

                  {/* Etiqueta de desconto */}
                  {productDiscountPct !== null && (
                    <div className="absolute top-3 right-3 z-10">
                      <div className="bg-yellow-400 text-black text-[11px] font-extrabold px-2.5 py-1 rounded-full flex items-center gap-1 shadow-lg">
                        <span>🏷️</span>
                        <span>{productDiscountPct}% OFF</span>
                      </div>
                    </div>
                  )}

                  {/* Corpo do card */}
                  <div className="p-5 flex-1 flex flex-col">
                    {/* Ícone + Título em linha */}
                    <div className="flex items-center gap-3 mb-3">
                      {product.iconUrl ? (
                        <div className="w-14 h-14 rounded-xl flex items-center justify-center flex-shrink-0 overflow-hidden" style={{ background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.12)' }}>
                          <img src={product.iconUrl} alt={product.name} className="w-10 h-10 object-contain" />
                        </div>
                      ) : null}
                      <div className="flex-1 min-w-0">
                        <h3 className="text-base font-black leading-tight tracking-wide" style={{ color: product.cardTextColor || '#ffffff' }}>{product.name}</h3>
                      </div>
                    </div>

                    {/* Separador */}
                    <div className="h-px mb-3" style={{ background: `linear-gradient(90deg, ${product.cardColor || 'rgba(139,92,246,0.5)'}, transparent)` }} />

                    {/* Descrição */}
                    {product.description && (
                      <div className="flex-1 mb-4 text-sm leading-relaxed whitespace-pre-wrap"
                        style={{ color: product.cardTextColor ? product.cardTextColor + 'cc' : 'rgba(255,255,255,0.75)' }}
                        dangerouslySetInnerHTML={{ __html: product.description }}
                      />
                    )}

                    {/* Botões */}
                    <div className="flex flex-col gap-2 mt-auto">
                      <button
                        onClick={() => handleServiceClick(product)}
                        className="w-full px-4 py-3 rounded-xl font-black text-sm tracking-wide transition-all duration-200 active:scale-[0.97] shadow-md"
                        style={{
                          backgroundColor: product.cardBtnColor || '#f3f4f6',
                          color: '#000000',
                          boxShadow: product.cardBtnColor ? `0 4px 14px ${product.cardBtnColor}55` : '0 4px 14px rgba(0,0,0,0.3)',
                        }}
                      >
                        {product.buttonText || `COMPRAR`}
                      </button>
                      <button
                        onClick={() => handleAddToCartClick(product)}
                        className="w-full px-4 py-2.5 rounded-xl font-semibold text-sm transition-all duration-200 active:scale-[0.97] flex items-center justify-center gap-2"
                        style={{
                          background: 'rgba(255,255,255,0.08)',
                          border: `1px solid ${product.cardColor || 'rgba(139,92,246,0.4)'}`,
                          color: product.cardTextColor || '#ffffff',
                        }}
                      >
                        <ShoppingCart className="w-4 h-4" />
                        Adicionar ao Carrinho
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          
          {/* Cards de Destaque Dinâmicos */}
          {featureCardsList.filter((c: any) => c.isActive).length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 mt-6">
              {featureCardsList.filter((c: any) => c.isActive).map((card: any) => (
                <div key={card.id} className="rounded-2xl p-5 shadow-md hover:shadow-xl hover:-translate-y-1 transition-all duration-300 border border-white/10" style={{ backgroundColor: card.bgColor }}>
                  <div className="flex items-start gap-3 mb-4">
                    {card.logoUrl ? (
                      <img src={card.logoUrl} alt={card.title} className="w-14 h-14 rounded-xl object-cover flex-shrink-0" />
                    ) : (
                      <div className="w-14 h-14 rounded-xl bg-white/20 flex items-center justify-center flex-shrink-0 text-2xl">📋</div>
                    )}
                    <div className="flex-1 min-w-0">
                      <h3 className="text-base font-black leading-tight" style={{ color: card.titleColor }}>{card.title}</h3>
                      {card.description && <p className="text-xs mt-1 leading-relaxed" style={{ color: card.descColor }}>{card.description}</p>}
                    </div>
                  </div>
                  {card.buttonLink && (
                    <a
                      href={card.buttonLink}
                      target={card.openInNewTab ? '_blank' : '_self'}
                      rel="noreferrer"
                      className="block w-full text-center py-2.5 rounded-xl font-black text-sm text-white transition-all hover:opacity-90 active:scale-95"
                      style={{ backgroundColor: card.buttonColor }}
                    >
                      {card.buttonText}
                    </a>
                  )}
                </div>
              ))}
            </div>
          )}
          
          {/* Boneco Android — aparece no navegador, oculto quando já está no APK (standalone) */}
          {typeof window !== 'undefined' && !window.matchMedia('(display-mode: standalone)').matches && (window.navigator as any).standalone !== true && (
            <div className="mt-6 flex flex-col items-center">
              {/* Boneco Android CSS animado */}
              <div className="relative flex flex-col items-center mb-3" style={{ animation: 'androidBounce 2s ease-in-out infinite' }}>
                <style>{`
                  @keyframes androidBounce { 0%,100%{transform:translateY(0)} 50%{transform:translateY(-8px)} }
                  @keyframes androidAntenna { 0%,100%{transform:rotate(-10deg)} 50%{transform:rotate(10deg)} }
                `}</style>
                <svg width="64" height="72" viewBox="0 0 64 72" fill="none" xmlns="http://www.w3.org/2000/svg">
                  {/* Antenas */}
                  <line x1="22" y1="10" x2="16" y2="2" stroke="#3ddc84" strokeWidth="2.5" strokeLinecap="round"/>
                  <line x1="42" y1="10" x2="48" y2="2" stroke="#3ddc84" strokeWidth="2.5" strokeLinecap="round"/>
                  {/* Cabeça */}
                  <path d="M12 22 Q12 10 32 10 Q52 10 52 22 L52 28 Q52 32 48 32 L16 32 Q12 32 12 28 Z" fill="#3ddc84"/>
                  {/* Olhos */}
                  <circle cx="24" cy="21" r="2.5" fill="white"/>
                  <circle cx="40" cy="21" r="2.5" fill="white"/>
                  {/* Corpo */}
                  <rect x="10" y="34" width="44" height="26" rx="6" fill="#3ddc84"/>
                  {/* Braços */}
                  <rect x="2" y="34" width="6" height="18" rx="3" fill="#3ddc84"/>
                  <rect x="56" y="34" width="6" height="18" rx="3" fill="#3ddc84"/>
                  {/* Pernas */}
                  <rect x="16" y="62" width="10" height="10" rx="3" fill="#3ddc84"/>
                  <rect x="38" y="62" width="10" height="10" rx="3" fill="#3ddc84"/>
                  {/* Linha do corpo */}
                  <line x1="32" y1="34" x2="32" y2="60" stroke="#2db870" strokeWidth="1.5" strokeDasharray="3 3"/>
                </svg>
              </div>
              <p className="text-sm font-bold text-[#3ddc84] mb-1">Baixe o aplicativo</p>
              <p className="text-xs text-gray-400 mb-4 text-center">Acesse o sistema completo pelo app</p>
              <div className="flex gap-3 w-full max-w-xs">
                <a
                  href="/app"
                  className="flex-1 flex flex-col items-center gap-1 bg-[#3ddc84]/10 hover:bg-[#3ddc84]/20 border border-[#3ddc84]/30 rounded-xl px-3 py-3 text-xs font-bold text-[#3ddc84] transition-all active:scale-95"
                >
                  <span className="text-lg">📱</span>
                  <span>Colombiano</span>
                  <span className="text-[#3ddc84]/50 font-normal text-[10px]">Sistema completo</span>
                </a>
                <a
                  href="/app-pro"
                  className="flex-1 flex flex-col items-center gap-1 bg-blue-500/10 hover:bg-blue-500/20 border border-blue-500/30 rounded-xl px-3 py-3 text-xs font-bold text-blue-400 transition-all active:scale-95"
                >
                  <span className="text-lg">⚡</span>
                  <span>Driver Pro</span>
                  <span className="text-blue-400/50 font-normal text-[10px]">Planilha + Analisador</span>
                </a>
              </div>
            </div>
          )}

          {/* Banners Informativos — no mesmo grid dos cards, mesma largura de coluna */}
          {activeBanners.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 mt-6">
              {activeBanners.map(b => (
                <div
                  key={b.id}
                  className="rounded-xl px-4 py-3 border border-white/10 flex items-start gap-3"
                  style={{ backgroundColor: b.bgColor, color: b.textColor }}
                >
                  <span className="text-base flex-shrink-0 mt-0.5">📢</span>
                  <div className="min-w-0">
                    {b.title && <p className="text-sm font-bold leading-tight mb-0.5">{b.title}</p>}
                    <p className="text-xs leading-relaxed whitespace-pre-wrap opacity-90">{b.content}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Foto Protegida */}
      {activeProtectedPhoto && (
        <section className="py-6 px-4">
          <div className="container max-w-2xl">
            <div className="bg-black/60 border border-purple-500/40 rounded-2xl overflow-hidden shadow-2xl">
              {/* Header */}
              <div className="flex items-center gap-3 px-5 py-4 border-b border-purple-500/20">
                <div className="w-9 h-9 rounded-xl bg-purple-600/30 flex items-center justify-center flex-shrink-0">
                  <span className="text-lg">🔒</span>
                </div>
                <div>
                  <p className="text-white font-bold text-sm">{activeProtectedPhoto.title}</p>
                  <p className="text-purple-300/70 text-xs">Conteúdo exclusivo para clientes cadastrados</p>
                </div>
              </div>

              {/* Imagem */}
              <div className="relative">
                {/* Verificar acesso: sessão existente OU acesso manual verificado */}
                {(photoAccessQuery.data?.hasAccess || protectedPhotoAccess === true) ? (
                  // ACESSO LIBERADO
                  <div>
                    <img
                      src={activeProtectedPhoto.imageUrl}
                      alt={activeProtectedPhoto.title}
                      className="w-full object-contain cursor-pointer"
                      style={{ maxHeight: '70vh' }}
                      onClick={() => setProtectedPhotoExpanded(true)}
                    />
                    <p className="text-center text-xs text-green-400/80 py-2">✅ Acesso liberado — clique na imagem para ampliar</p>
                  </div>
                ) : (
                  // ACESSO BLOQUEADO
                  <div className="relative">
                    <img
                      src={activeProtectedPhoto.imageUrl}
                      alt=""
                      className="w-full object-contain"
                      style={{ maxHeight: '70vh', filter: 'blur(24px) brightness(0.4)', userSelect: 'none', pointerEvents: 'none' }}
                    />
                    <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center">
                      <div className="bg-black/80 backdrop-blur-sm border border-purple-500/40 rounded-2xl p-6 max-w-sm w-full space-y-4">
                        <div className="text-4xl">🔒</div>
                        <p className="text-white font-bold text-base whitespace-pre-wrap">{activeProtectedPhoto.message}</p>
                        {protectedPhotoAccess === false && (
                          <p className="text-red-400 text-sm font-semibold">❌ Número não encontrado. Faça seu cadastro primeiro.</p>
                        )}
                        {/* Input de telefone para verificar acesso */}
                        <div className="space-y-2">
                          <input
                            type="tel"
                            value={protectedPhotoPhone}
                            onChange={e => setProtectedPhotoPhone(e.target.value.replace(/\D/g, '').slice(0, 11))}
                            placeholder="Digite seu telefone (11 dígitos)"
                            className="w-full px-4 py-2.5 rounded-xl text-white text-sm text-center"
                            style={{ background: 'rgba(255,255,255,0.1)', border: '1px solid rgba(139,92,246,0.5)', outline: 'none' }}
                          />
                          <button
                            disabled={checkingPhotoAccess || protectedPhotoPhone.length < 10}
                            onClick={async () => {
                              if (protectedPhotoPhone.length < 10) return;
                              setCheckingPhotoAccess(true);
                              try {
                                // Usar fetch direto para não criar hook condicional
                                const res = await fetch('/api/trpc/protectedPhotos.checkAccess?input=' + encodeURIComponent(JSON.stringify({ phone: protectedPhotoPhone })));
                                const json = await res.json();
                                const hasAccess = json?.result?.data?.json?.hasAccess ?? false;
                                setProtectedPhotoAccess(hasAccess);
                              } catch {
                                setProtectedPhotoAccess(false);
                              } finally {
                                setCheckingPhotoAccess(false);
                              }
                            }}
                            className="w-full py-2.5 rounded-xl font-bold text-sm transition-all"
                            style={{ background: checkingPhotoAccess || protectedPhotoPhone.length < 10 ? 'rgba(139,92,246,0.3)' : 'rgba(139,92,246,0.8)', color: '#fff', cursor: checkingPhotoAccess || protectedPhotoPhone.length < 10 ? 'not-allowed' : 'pointer' }}
                          >
                            {checkingPhotoAccess ? 'Verificando...' : '🔓 Verificar Acesso'}
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Lightbox foto protegida */}
      {protectedPhotoExpanded && activeProtectedPhoto && (
        <div
          className="fixed inset-0 z-[200] flex items-center justify-center bg-black/95 p-4"
          onClick={() => setProtectedPhotoExpanded(false)}
        >
          <img
            src={activeProtectedPhoto.imageUrl}
            alt={activeProtectedPhoto.title}
            className="max-w-full max-h-full object-contain rounded-xl"
            onClick={e => e.stopPropagation()}
          />
          <button
            onClick={() => setProtectedPhotoExpanded(false)}
            className="absolute top-4 right-4 w-10 h-10 bg-white/20 hover:bg-white/30 rounded-full flex items-center justify-center text-white font-bold text-xl"
          >✕</button>
        </div>
      )}

      {/* Banner de aviso para participar do sorteio */}
      {activeRaffle && (
        <section className="py-6 px-4">
          <div className="container max-w-4xl">
            <a href="#sorteio" className="block">
              <div className="relative overflow-hidden bg-gradient-to-r from-yellow-500/20 via-yellow-600/30 to-yellow-500/20 border-2 border-yellow-500/60 rounded-2xl p-5 md:p-6 animate-pulse-slow">
                <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_50%,rgba(255,215,0,0.1),transparent_70%)]" />
                <div className="relative flex items-center justify-center gap-3 flex-wrap">
                  <span className="text-3xl">🎉</span>
                  <div className="text-center">
                    <p className="text-yellow-400 font-black text-lg md:text-xl uppercase tracking-wide">Participe do Sorteio!</p>
                    <p className="text-white/80 text-sm md:text-base mt-1">Escolha seu número da sorte de 1 a 100 e concorra ao prêmio!</p>
                  </div>
                  <span className="text-3xl">🎁</span>
                </div>
                <div className="text-center mt-3 flex items-center justify-center gap-3 flex-wrap">
                  <span className="inline-block bg-yellow-500 text-black font-bold text-sm px-4 py-1.5 rounded-full">CLIQUE AQUI PARA PARTICIPAR ↓</span>
                  {raffleResult && (
                    <button
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        document.getElementById('raffle-result')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                      }}
                      className="inline-flex items-center gap-1.5 bg-white/10 hover:bg-white/20 border border-white/30 text-white font-bold text-sm px-4 py-1.5 rounded-full transition-colors"
                    >
                      🏆 Ver resultado
                    </button>
                  )}
                </div>
              </div>
            </a>
          </div>
        </section>
      )}

      {/* Seção de Sorteio */}
      {activeRaffle && (
        <section id="sorteio" className="py-16 md:py-24 bg-gradient-to-b from-purple-900/20 to-black/20">
          <div className="container max-w-4xl">
            <div className="text-center mb-8">
              <div className="inline-flex items-center gap-2 bg-yellow-500/20 border border-yellow-500/40 rounded-full px-4 py-1 mb-4">
                <span className="text-yellow-400 text-sm font-bold">SORTEIO ATIVO</span>
              </div>
              <h2 className="text-3xl md:text-4xl font-bold mb-3" style={{ color: '#FFD700' }}>{activeRaffle.title}</h2>
              {activeRaffle.description && <p className="text-lg text-white/70">{activeRaffle.description}</p>}
              {!!activeRaffle.prizes?.some(Boolean) && <div className="mt-4 grid gap-2 sm:grid-cols-2">{activeRaffle.prizes.map((prize, index) => <div key={index} className="rounded-lg border border-yellow-500/30 bg-yellow-500/10 p-3 break-words"><strong className="text-yellow-300">{index + 1}º prêmio</strong><p className="text-white">{prize || "Conforme as regras"}</p></div>)}</div>}
              {!(myRaffleEntry?.hasEntry || raffleSubmitted) && <p className="text-white/60 mt-2">Escolha um número de 1 a 100 para participar!</p>}
            </div>

            {/* Cliente já escolheu número - mostrar sem permitir alterar */}
            {(myRaffleEntry?.hasEntry || raffleSubmitted) ? (
              <div className="bg-green-900/30 border border-green-500/40 rounded-2xl p-6 text-center">
                <div className="text-4xl mb-3">✅</div>
                <h3 className="text-xl font-bold text-green-400 mb-2">Você já está participando!</h3>
                <p className="text-white/70">Seu número escolhido: <span className="text-yellow-400 font-bold text-3xl">{myRaffleEntry?.number ?? raffleSelectedNumber}</span></p>
                <p className="text-white/50 text-sm mt-3">Não é possível alterar o número após a escolha. Boa sorte!</p>
              </div>
            ) : (
              <>
                {/* Grid de números */}
                <div className="bg-black/40 backdrop-blur-md border border-yellow-500/30 rounded-2xl p-4 md:p-6 mb-6">
                  <div className="grid grid-cols-10 gap-1 md:gap-2">
                    {Array.from({ length: 100 }, (_, i) => i + 1).map(num => {
                      const isTaken = activeRaffle.takenNumbers.includes(num);
                      const isSelected = raffleSelectedNumber === num;
                      const entry = raffleEntries?.find(e => e.number === num);
                      const photoUrl = entry?.profilePhotoUrl;
                      return (
                        <button
                          key={num}
                          onClick={() => !isTaken && setRaffleSelectedNumber(isSelected ? null : num)}
                          disabled={isTaken}
                          title={isTaken && entry ? entry.customerName : undefined}
                          className={`relative aspect-square rounded-md text-xs md:text-sm font-bold transition-all duration-200 overflow-hidden ${
                            isTaken ? 'cursor-not-allowed' :
                            isSelected ? 'bg-yellow-500 text-black scale-110 shadow-lg shadow-yellow-500/50 ring-2 ring-yellow-300' :
                            'bg-white/10 text-white hover:bg-yellow-500/30 hover:text-yellow-300 border border-white/10 hover:border-yellow-500/50'
                          }`}
                          style={isTaken && photoUrl ? { backgroundImage: `url(${photoUrl})`, backgroundSize: 'cover', backgroundPosition: 'center' } : undefined}
                        >
                          {isTaken && photoUrl && (
                            <span className="absolute inset-0 bg-black/40" />
                          )}
                          {isTaken && !photoUrl && (
                            <span className="absolute inset-0 bg-red-600/60" />
                          )}
                          <span className={`relative z-10 ${
                            isTaken ? 'text-white/80 line-through' : ''
                          }`}>{num}</span>
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex items-center gap-4 mt-4 text-xs text-white/60">
                    <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-white/10 border border-white/10"></span> Disponível</span>
                    <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-red-600/60"></span> Ocupado</span>
                    <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-yellow-500"></span> Selecionado</span>
                  </div>
                </div>

                {/* Formulário de confirmação */}
                {raffleSelectedNumber && (
                  <div className="bg-black/40 backdrop-blur-md border border-yellow-500/30 rounded-2xl p-6">
                    <h3 className="text-xl font-bold text-yellow-400 mb-4 text-center">Confirmar Número {raffleSelectedNumber}</h3>
                    <div className="space-y-3 max-w-sm mx-auto">
                      <div>
                        <label className="text-white/80 text-sm mb-1 block">Seu Nome *</label>
                        <input type="text" value={raffleName} onChange={(e) => setRaffleName(e.target.value)}
                          className="w-full px-4 py-2 rounded-lg bg-white/10 border border-white/20 text-white placeholder-white/40 focus:border-yellow-500 focus:outline-none"
                          placeholder="Nome completo" />
                      </div>
                      <div>
                        <label className="text-white/80 text-sm mb-1 block">Seu Telefone *</label>
                        <input type="tel" value={rafflePhone} onChange={(e) => {
                          const digits = e.target.value.replace(/\D/g, '').slice(0, 11);
                          let formatted = digits;
                          if (digits.length > 2) formatted = `(${digits.slice(0,2)}) ${digits.slice(2)}`;
                          if (digits.length > 7) formatted = `(${digits.slice(0,2)}) ${digits.slice(2,7)}-${digits.slice(7)}`;
                          setRafflePhone(formatted);
                        }}
                          className="w-full px-4 py-2 rounded-lg bg-white/10 border border-white/20 text-white placeholder-white/40 focus:border-yellow-500 focus:outline-none"
                          placeholder="(11) 99999-9999" />
                      </div>
                      <button onClick={handleRaffleSubmit} disabled={raffleSubmitting}
                        className="w-full py-3 rounded-lg font-bold text-black bg-gradient-to-r from-yellow-400 to-yellow-600 hover:from-yellow-500 hover:to-yellow-700 transition-all duration-300 disabled:opacity-50">
                        {raffleSubmitting ? 'Confirmando...' : 'CONFIRMAR NÚMERO'}
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </section>
      )}

      {/* Resultado do Sorteio */}
      {raffleResult && (
        <section id="raffle-result" className="py-16 md:py-24 bg-gradient-to-b from-yellow-900/10 to-black/20">
          <div className="container max-w-2xl text-center">
            <div className="bg-black/40 backdrop-blur-md border border-yellow-500/40 rounded-2xl p-8">
              <div className="text-5xl mb-4">🏆</div>
              <h2 className="text-3xl font-bold text-yellow-400 mb-2">Resultado do Sorteio</h2>
              <p className="text-white/70 mb-6">{raffleResult.title}</p>
              <div className="grid gap-3 sm:grid-cols-2">
                {raffleResult.winners.map(winner => (
                  <div key={winner.rank} className="bg-yellow-500/10 border border-yellow-500/30 rounded-xl p-5">
                    <p className="text-yellow-300 font-bold">{winner.rank}º prêmio</p>
                    {winner.prizeDescription && <p className="text-white/80 break-words">{winner.prizeDescription}</p>}
                    <p className="text-white/60 text-sm mt-3">Número sorteado</p>
                    <p className="text-5xl font-bold text-yellow-400 mb-4">{winner.winnerNumber}</p>
                    <div className="flex justify-center mb-4">
                      {winner.winnerProfilePhotoUrl ? <img src={winner.winnerProfilePhotoUrl} alt="Foto do ganhador" className="w-24 h-24 rounded-full object-cover border-4 border-yellow-400" /> : <div className="w-24 h-24 rounded-full bg-yellow-500/20 border-4 border-yellow-400/50 flex items-center justify-center"><Users className="w-12 h-12 text-yellow-400/70" /></div>}
                    </div>
                    <p className="text-xl font-bold text-white break-words">{winner.winnerName}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Serviços Extras / Consultas — fim do conteúdo */}
      {clientPhoneFromSession && (
        <section className="px-4 pt-5 pb-6">
          <div className="container max-w-2xl">
            <ServicosExtras
              customerPhone={clientPhoneFromSession}
              customerName={clientName}
              customerEmail={clientEmail}
              customerPhoto={customerCheck.data?.customer?.profilePhotoUrl || ""}
              prominent
            />
          </div>
        </section>
      )}

      {/* Footer */}
      <footer className="bg-gradient-to-r from-primary/20 via-secondary/20 to-accent/20 backdrop-blur-sm text-white py-8 border-t border-primary/30">
        <div className="container">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-8 mb-8">
            <div>
              <h4 className="font-bold mb-3">{SITE_NAME}</h4>
              {FOOTER_TEXT && <p className="text-white/70">{FOOTER_TEXT}</p>}
            </div>
            <div>
              <h4 className="font-bold mb-3">Serviços</h4>
              <ul className="space-y-2 text-white/70">
                {(products || []).map((p: Product) => <li key={p.id}>{p.name}</li>)}
              </ul>
            </div>
            <div>
              <h4 className="font-bold mb-3">Contato</h4>
              <p className="text-white/70 mb-2">WhatsApp: {WHATSAPP_DISPLAY}</p>
              <p className="text-white/70">Disponível 24H</p>
            </div>
          </div>
          <div className="border-t border-primary/30 pt-8 text-center text-white/70">
            <p>&copy; {new Date().getFullYear()} {SITE_NAME}. Todos os direitos reservados.</p>
          </div>
        </div>
      </footer>

      {/* WhatsApp Flutuante */}
      {/* Modal Meus Dados */}
      {showMyData && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4" onClick={() => setShowMyData(false)}>
          <div className="relative bg-card border border-border rounded-2xl shadow-2xl max-w-sm w-full p-6 space-y-4" onClick={(e) => e.stopPropagation()}>
            <button onClick={() => setShowMyData(false)} className="absolute top-3 right-3 w-8 h-8 flex items-center justify-center rounded-full bg-muted hover:bg-muted/80 text-muted-foreground">
              <X className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-3">
              {myProfileQuery.data?.profilePhotoUrl ? (
                <img src={myProfileQuery.data.profilePhotoUrl} alt="foto" className="w-14 h-14 rounded-full object-cover border-2 border-primary/50" />
              ) : (
                <div className="w-14 h-14 rounded-full bg-primary/20 flex items-center justify-center">
                  <UserCircle className="w-8 h-8 text-primary" />
                </div>
              )}
              <div>
                <h2 className="text-base font-bold text-foreground">Meus Dados</h2>
                <p className="text-xs text-muted-foreground">Somente visualização</p>
              </div>
            </div>

            {myProfileQuery.isLoading ? (
              <div className="flex items-center justify-center py-6">
                <div className="w-6 h-6 border-2 border-primary border-t-transparent rounded-full animate-spin" />
              </div>
            ) : myProfileQuery.data ? (
              <div className="space-y-3">
                <div className="bg-muted/30 rounded-xl p-3 space-y-2">
                  <div>
                    <p className="text-xs text-muted-foreground">Nome completo</p>
                    <p className="text-sm font-semibold text-foreground">{myProfileQuery.data.name}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Telefone</p>
                    <p className="text-sm font-semibold text-foreground">{myProfileQuery.data.phone}</p>
                  </div>
                  {myProfileQuery.data.email && (
                    <div>
                      <p className="text-xs text-muted-foreground">E-mail</p>
                      <p className="text-sm font-semibold text-foreground">{myProfileQuery.data.email}</p>
                    </div>
                  )}
                  {myProfileQuery.data.city && (
                    <div>
                      <p className="text-xs text-muted-foreground">Cidade</p>
                      <p className="text-sm font-semibold text-foreground">{myProfileQuery.data.city}{myProfileQuery.data.uf ? ` / ${myProfileQuery.data.uf}` : ''}</p>
                    </div>
                  )}
                  <div>
                    <p className="text-xs text-muted-foreground">Cadastro desde</p>
                    <p className="text-sm font-semibold text-foreground">{new Date(myProfileQuery.data.createdAt).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })}</p>
                  </div>
                </div>
                <p className="text-xs text-muted-foreground text-center">Para alterar seus dados, entre em contato pelo WhatsApp.</p>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground text-center py-4">Dados não encontrados.</p>
            )}
          </div>
        </div>
      )}

      {/* Botão WhatsApp gerenciado globalmente via WhatsAppFloat (App.tsx) — apenas na tela inicial */}

      {/* O link direto também deve respeitar a ativação no ADM. */}
      {matchBot && settings && !botEnabled && (
        <div role="status" className="fixed inset-0 z-[9990] flex items-center justify-center bg-zinc-950 p-5 text-white">
          <div className="w-full max-w-md space-y-4 rounded-2xl border border-cyan-400/30 bg-zinc-900 p-6 text-center">
            <h2 className="text-xl font-bold">Assistente temporariamente indisponível</h2>
            <p className="text-sm text-slate-300">O assistente de pedidos está desativado pelo administrador. Você pode continuar pelo atendimento normal.</p>
            <a href="/pedidos" className="block rounded-xl bg-cyan-500 px-4 py-3 font-bold text-zinc-950">Voltar aos pedidos</a>
          </div>
        </div>
      )}
      {/* Colombia Bot — aguardar catálogo oficial antes de iniciar/reabrir rascunho. */}
      {botEnabled && showColombiaBot && !botCatalogReady && (
        <div data-testid="colombia-bot-catalog-loading" role="status" aria-live="polite" className="fixed inset-0 z-[9990] flex items-center justify-center bg-zinc-950 p-5 text-white">
          <div className="w-full max-w-md space-y-4 rounded-2xl border border-cyan-400/40 bg-zinc-900 p-6 text-center">
            <h2 className="text-xl font-bold">{botCatalogError ? 'Não foi possível carregar os preços' : 'Carregando serviços e valores...'}</h2>
            <p className="text-sm text-zinc-300">{botCatalogError ? 'Não podemos abrir o pedido sem consultar os valores oficiais. Tente novamente.' : 'Consultando as opções e os preços cadastrados antes de iniciar seu pedido.'}</p>
            {botCatalogError && <button type="button" onClick={() => window.location.reload()} className="rounded-xl bg-cyan-500 px-5 py-3 font-bold text-zinc-950">Tentar novamente</button>}
          </div>
        </div>
      )}
      {/* Colombia Bot — modal de tela cheia */}
      {botEnabled && showColombiaBot && botCatalogReady && (
        <ColombiaBot
          products={(products || []) as any}
          botName={settings?.bot_assistant_name || undefined}
          botAvatar={settings?.bot_assistant_avatar || undefined}
          botWelcome={settings?.bot_assistant_welcome || undefined}
          directEntry={matchBot}
          onStartNormal={() => setShowColombiaBot(false)}
          onAutomaticPix={(selection,coupon,phone)=>{
            if(customerSessionToken.length<32||!clientPhoneFromSession||phone.replace(/\D/g,"")!==clientPhoneFromSession.replace(/\D/g,"")){
              toast.error("Entre com a conta do cliente para continuar no Pix automático.");return;
            }
            setValidraInitialCoupon(coupon);setShowColombiaBot(false);setShowCart(false);
            setValidraCartModal(readPendingValidraCart(clientPhoneFromSession)?[]:[selection]);
          }}
          onSelectProduct={(product: any) => {
            setShowColombiaBot(false);
            handleServiceClick(product);
          }}
          onSelectOption={(product: any, option: any) => {
            setShowColombiaBot(false);
            setSelectedProduct(product);
            handleOptionSelection(option, null);
          }}
          onOrderComplete={(data: any) => {
            // Defesa complementar ao Bot: pedido confirmado não pode ficar salvo como pendente.
            localStorage.removeItem(PROGRESS_KEY);
            localStorage.removeItem(UPLOADED_FILES_KEY);
            setShowResumeModal(false);
            setShowColombiaBot(false);
            setSubmittedOrderData({
              cartItems: data.cartItems,
              answers: data.answers,
              docs: data.docs,
              totalValue: data.totalValue,
              referrerName: data.referrerName,
              referrerPhone: data.referrerPhone,
              clientName: data.clientName,
              clientPhone: data.clientPhone,
              clientCity: data.clientCity,
              profilePhotoUrl: String(myProfileQuery.data?.profilePhotoUrl || '').trim() || undefined,
            });
            const botScheduleLinks = data.scheduleUrl ? [data.scheduleUrl] : [];
            setAutomaticScheduleLinks(botScheduleLinks);
            setPostOrderScheduleDecision(botScheduleLinks.length > 0 ? 'choose' : 'completed');
            setSuccessMessage('Pedido enviado com sucesso!');
            setPostOrderReferralStep('done');
            setStep('success');
          }}
        />
      )}
    </div>
  );
}
