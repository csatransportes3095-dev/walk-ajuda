import TrackingScheduleTopCard from "@/components/TrackingScheduleTopCard";
import DeliveredGuideTrackingPanel, { useDeliveredGuideTracking } from "@/components/DeliveredGuideTrackingPanel";
import { useAssignedCoupons } from "@/hooks/useAssignedCoupons";
import { AssignedCouponsPanel } from "@/components/AssignedCouponsPanel";
import { selectTrackingSchedule } from "@shared/trackingScheduleCard";
import { resolveStatusVisibility, getNextVisibleStatusKey } from "@shared/orderStatusVisibility";
import { compactCurrentDescription } from "@shared/orderTrackingPresentation";
import { globalActiveStatuses, unavailableFlowKeys } from "@shared/orderStatusScope";
import React, { useState, useMemo, useEffect } from "react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { publicSiteUrl } from "@shared/publicLinks";
import { safeLoginLink } from "@shared/orderLoginPresentation";
import { resolveReleasedLoginVisibility } from "@shared/orderLoginVisibility";
import {OrderReserveCustomer} from "@/components/OrderReserveCustomer";
import "@/styles/order-login-layout.css";
import { CustomerOtpLogin, type CustomerOtpResult } from "@/components/CustomerOtpLogin";
import { findProgressStatusIndex, resolveProgressPosition } from "@shared/orderProgressSequence";
import { Link, useSearch } from "wouter";
import { useDevToolsDetection } from "@/hooks/useDevToolsDetection";
import {
  Phone, Search, Package, Clock, FileCheck, Zap, DollarSign,
  XCircle, ChevronRight, ArrowLeft, CheckCircle2, Loader2, Eye, EyeOff, Wrench,
  Star, AlertCircle, Info, RefreshCw, Copy, Check, LogOut, Calendar, Download, Maximize2, QrCode,
} from "lucide-react";

const ICON_MAP: Record<string, React.ReactNode> = {
  Clock: <Clock className="w-5 h-5" />,
  Package: <Package className="w-5 h-5" />,
  DollarSign: <DollarSign className="w-5 h-5" />,
  Zap: <Zap className="w-5 h-5" />,
  FileCheck: <FileCheck className="w-5 h-5" />,
  XCircle: <XCircle className="w-5 h-5" />,
  Wrench: <Wrench className="w-5 h-5" />,
  CheckCircle2: <CheckCircle2 className="w-5 h-5" />,
  Star: <Star className="w-5 h-5" />,
  AlertCircle: <AlertCircle className="w-5 h-5" />,
  Info: <Info className="w-5 h-5" />,
};

function extractBorder(bgColor: string): string {
  // Tentar extrair do bgColor que já contém border-*
  const match = bgColor.match(/border-[\w/-]+/);
  if (match) return match[0];
  return "border-white/20";
}

function extractBg(bgColor: string): string {
  // Extrair apenas a parte bg-* do bgColor composto
  const match = bgColor.match(/bg-[\w/-]+/);
  if (match) return match[0];
  return "bg-white/10";
}

function formatPhone(p: string) {
  const d = p.replace(/\D/g, "");
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return p;
}

function formatDate(d: Date | string) {
  return new Date(d).toLocaleString("pt-BR", {
    day: "2-digit", month: "2-digit", year: "numeric",
    hour: "2-digit", minute: "2-digit",
    timeZone: "America/Sao_Paulo",
  });
}

function getYoutubeVideoId(url: string): string | null {
  const match = String(url || "").match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{11})/i);
  return match?.[1] || null;
}

function canPreviewDirectVideo(url: string): boolean {
  const value = String(url || "").trim();
  if (!value) return false;
  try {
    const parsed = new URL(value, window.location.origin);
    if (/\.(mp4|webm|m4v|mov)(?:$|[?#])/i.test(parsed.pathname)) return true;
    if (/^(?:www\.)?h2colombiano\.com$/i.test(parsed.hostname) && /^\/video\/[^/]+/i.test(parsed.pathname)) return true;
  } catch {
    return false;
  }
  return false;
}

function GlobalVideoPreview({ url, title }: { url: string; title: string }) {
  const youtubeId = getYoutubeVideoId(url);
  const directVideo = !youtubeId && canPreviewDirectVideo(url);
  const [started, setStarted] = useState(false);
  const [finished, setFinished] = useState(false);

  useEffect(() => {
    setStarted(false);
    setFinished(false);
  }, [url]);

  if (!youtubeId && !directVideo) return null;

  if (youtubeId) {
    return (
      <div className="relative aspect-video w-full overflow-hidden border-y border-purple-500/20 bg-black">
        {started && !finished ? (
          <iframe
            src={`https://www.youtube.com/embed/${youtubeId}?autoplay=1&controls=0&start=0&end=15&playsinline=1&rel=0&modestbranding=1`}
            title={`Prévia de 15 segundos — ${title}`}
            allow="autoplay; encrypted-media; picture-in-picture"
            className="absolute inset-0 h-full w-full"
            style={{ border: 0 }}
          />
        ) : (
          <>
            <img
              src={`https://img.youtube.com/vi/${youtubeId}/hqdefault.jpg`}
              alt=""
              className="absolute inset-0 h-full w-full object-cover opacity-75"
            />
            <div className="absolute inset-0 bg-black/35" />
            <button
              type="button"
              onClick={() => {
                setFinished(false);
                setStarted(true);
                window.setTimeout(() => {
                  setStarted(false);
                  setFinished(true);
                }, 15_250);
              }}
              className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-white"
            >
              <span className="flex h-12 w-12 items-center justify-center rounded-full border border-white/30 bg-purple-600/90 text-xl shadow-lg">▶</span>
              <span className="rounded-full bg-black/70 px-3 py-1 text-[11px] font-bold">
                {finished ? 'Rever prévia de 15s' : 'Prévia de 15s'}
              </span>
            </button>
          </>
        )}
        {started && !finished && (
          <span className="pointer-events-none absolute left-2 top-2 rounded-full bg-black/75 px-2 py-1 text-[10px] font-bold text-white">
            PRÉVIA • 15s
          </span>
        )}
      </div>
    );
  }

  return (
    <div className="relative aspect-video w-full overflow-hidden border-y border-purple-500/20 bg-black">
      <video
        key={url}
        src={url}
        muted
        playsInline
        preload="metadata"
        className="h-full w-full object-contain"
        onClick={(event) => {
          const media = event.currentTarget;
          if (finished) {
            media.currentTime = 0;
            setFinished(false);
          }
          if (media.paused) {
            void media.play().then(() => setStarted(true)).catch(() => {});
          } else {
            media.pause();
            setStarted(false);
          }
        }}
        onTimeUpdate={(event) => {
          const media = event.currentTarget;
          if (media.currentTime >= 15) {
            media.pause();
            media.currentTime = 0;
            setStarted(false);
            setFinished(true);
          }
        }}
        onEnded={(event) => {
          const media = event.currentTarget;
          media.currentTime = 0;
          setStarted(false);
          setFinished(true);
        }}
      />
      {!started && (
        <button
          type="button"
          onClick={(event) => {
            const media = event.currentTarget.parentElement?.querySelector('video');
            if (!(media instanceof HTMLVideoElement)) return;
            if (finished) media.currentTime = 0;
            setFinished(false);
            void media.play().then(() => setStarted(true)).catch(() => {});
          }}
          className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/30 text-white"
        >
          <span className="flex h-12 w-12 items-center justify-center rounded-full border border-white/30 bg-purple-600/90 text-xl shadow-lg">▶</span>
          <span className="rounded-full bg-black/70 px-3 py-1 text-[11px] font-bold">
            {finished ? 'Rever prévia de 15s' : 'Prévia de 15s'}
          </span>
        </button>
      )}
      {started && (
        <span className="pointer-events-none absolute left-2 top-2 rounded-full bg-black/75 px-2 py-1 text-[10px] font-bold text-white">
          PRÉVIA • MÁX. 15s • SEM ÁUDIO
        </span>
      )}
    </div>
  );
}

// Renderiza texto com URLs convertidas em links clicáveis
function renderTextWithLinks(text: string): React.ReactNode {
  if (!text) return null;
  const urlRegex = /(https?:\/\/[^\s]+|www\.[^\s]+)/g;
  const parts = text.split(urlRegex);
  return parts.map((part, idx) => {
    if (part && urlRegex.test(part)) {
      const href = part.startsWith('www.') ? `https://${part}` : part;
      return (
        <a
          key={idx}
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="text-emerald-400 hover:text-emerald-300 underline hover:brightness-125 cursor-pointer transition-colors"
        >
          {part}
        </a>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

export default function OrderTracking() {
  const mode = trpc.customerPassword.authMode.useQuery(undefined, { retry: 1, staleTime: 0 });
  const [verifiedToken, setVerifiedToken] = useState(() => localStorage.getItem("cp_token") || "");
  const session = trpc.customerPassword.checkSession.useQuery({ token: verifiedToken }, {
    enabled: mode.data?.passwordless === true && !!verifiedToken, retry: 1, staleTime: 0,
  });
  if (mode.isPending || (mode.data?.passwordless && verifiedToken && session.isPending)) {
    return <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center">Verificando acesso...</div>;
  }
  if (mode.isError || (mode.data?.passwordless && session.isError)) {
    return <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center">Não foi possível verificar o acesso.</div>;
  }
  if (mode.data?.passwordless && (!verifiedToken || session.data?.valid !== true)) {
    return <CustomerOtpLogin title="ACOMPANHAR PEDIDO · H2 COLOMBIANO"
      onAuthenticated={async (value: CustomerOtpResult) => {
        localStorage.setItem("cp_token", value.token);
        localStorage.setItem("walk_client_phone", value.phone);
        sessionStorage.setItem("ot_searchPhone", value.phone);
        sessionStorage.setItem("ot_phoneInput", value.phone);
        sessionStorage.setItem("ot_searched", "true");
        setVerifiedToken(value.token);
      }} />;
  }
  return <OrderTrackingContent />;
}

function OrderTrackingContent() {
  // Modo ADM: ativado via URL ?adm=3095 — libera acesso administrativo e desativa DevTools
  const ADM_PASSWORD = '3095';
  const searchStr = useSearch();
  const [admMode, setAdmMode] = useState(() => {
    // Verificar query string na URL
    const params = new URLSearchParams(searchStr);
    if (params.get('adm') === ADM_PASSWORD) {
      sessionStorage.setItem('ot_adm', 'true');
      // Limpar da URL sem recarregar
      if (typeof window !== 'undefined') {
        const url = new URL(window.location.href);
        url.searchParams.delete('adm');
        window.history.replaceState({}, '', url.pathname + (url.search || ''));
      }
      return true;
    }
    return sessionStorage.getItem('ot_adm') === 'true';
  });

  // Persistir estado no sessionStorage para sobreviver ao refresh
  const [phoneInput, setPhoneInput] = useState(() => sessionStorage.getItem('ot_phoneInput') || "");
  const [searchPhone, setSearchPhone] = useState(() => sessionStorage.getItem('ot_searchPhone') || "");
  const [searched, setSearched] = useState(() => sessionStorage.getItem('ot_searched') === 'true');
  const [showNote, setShowNote] = useState(false);
  // ─── Novo sistema de senha (customerPassword) ───────────────────────────
  const [pwdToken, setPwdToken] = useState(() => localStorage.getItem('cp_token') || '');
  const [pwdVerified, setPwdVerified] = useState(false);
  // Estados de senha
  const [cpwdStatus, setCpwdStatus] = useState<'idle'|'no_password'|'pending_approval'|'expired'|'active'|'not_found'>('idle');
  const [cpwdModeChecked, setCpwdModeChecked] = useState(false);
  const [cpwdMode, setCpwdMode] = useState<'auto'|'manual'>('manual');
  // Telas
  const [cpwdScreen, setCpwdScreen] = useState<'login'|'create'|'pending'|'expired'|'blocked'>('login');
  const [cpwdInput, setCpwdInput] = useState('');
  const [cpwdShowPwd, setCpwdShowPwd] = useState(false);
  const [cpwdError, setCpwdError] = useState('');
  const [cpwdLoading, setCpwdLoading] = useState(false);
  // Criar senha
  const [cpwdNew, setCpwdNew] = useState('');
  const [cpwdNewConfirm, setCpwdNewConfirm] = useState('');
  const [cpwdNewError, setCpwdNewError] = useState('');
  const phoneDigits = useMemo(() => phoneInput.replace(/\D/g, ""), [phoneInput]);

  const formatInput = (val: string) => {
    const d = val.replace(/\D/g, "").slice(0, 11);
    if (d.length <= 2) return d;
    if (d.length <= 7) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
    if (d.length <= 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
    return val;
  };

  // Ler configuração global de proteção DevTools
  const siteSettingsQuery = trpc.settings.getAll.useQuery(undefined, { staleTime: 0, refetchInterval: 2_000, refetchIntervalInBackground: true, refetchOnWindowFocus: true });
  const devtoolsProtectionEnabled = siteSettingsQuery.data ? siteSettingsQuery.data['devtools_protection'] === '1' : false;

  const statusQuery = trpc.orderStatus.getMyStatus.useQuery(
    { phone: searchPhone },
    {
      enabled: !!searchPhone && searchPhone.length >= 10,
      staleTime: 0,
      refetchInterval: 5_000,
      refetchIntervalInBackground: true,
      refetchOnWindowFocus: true,
    }
  );

  const clientNameQuery = trpc.orderStatus.getClientName.useQuery(
    { phone: searchPhone },
    { enabled: !!searchPhone && searchPhone.length >= 10 }
  );

  // Banners informativos da página de acompanhamento
  const { data: activeBanners = [] } = trpc.banners.listActive.useQuery({ page: 'acompanhar' });

  // ===== PROPAGANDA OBRIGATÓRIA =====
  const [adVisible, setAdVisible] = useState(false);
  const [adProgress, setAdProgress] = useState(0);
  const [adCanClose, setAdCanClose] = useState(false);
  const [adCampaign, setAdCampaign] = useState<any>(null);
  const adSessionKey = useMemo(() => {
    const k = sessionStorage.getItem('walk_ad_session_key_ot') || Math.random().toString(36).slice(2);
    sessionStorage.setItem('walk_ad_session_key_ot', k);
    return k;
  }, []);
  const { data: adData } = trpc.adCampaigns.checkForPage.useQuery(
    { page: 'acompanhar', sessionKey: adSessionKey },
    { staleTime: Infinity }
  );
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

  // Query de status dinâmicos do banco
  const statusTypesQuery = trpc.statusTypes.list.useQuery(undefined, {
    staleTime: 5_000,
    refetchInterval: 15_000,
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: true,
  });
  const dynamicStatuses = useMemo(
    () => (statusTypesQuery.data ?? []).filter((s: any) => s.isActive === 1).sort((a: any, b: any) => a.sortOrder - b.sortOrder),
    [statusTypesQuery.data]
  );

  // Helper para obter configuração de um status pelo key
  const getStatusCfg = (key: string) => {
    const s = dynamicStatuses.find((x: any) => x.key === key);
    if (s) {
      return {
        label: s.label,
        color: s.color,
        bg: extractBg(s.bgColor),
        border: extractBorder(s.bgColor),
        icon: (s as any).imageUrl
          ? <img src={(s as any).imageUrl} alt="" className="w-full h-full object-contain p-0" />
          : (ICON_MAP[s.icon] ?? <Clock className="w-7 h-7" />),
        step: s.sortOrder,
        description: s.description ?? null,
        pulseColor: (s as any).pulseColor ?? null,
      };
    }
    return {
      label: key,
      color: "text-white/60",
      bg: "bg-white/10",
      border: "border-white/20",
      icon: <Clock className="w-5 h-5" />,
      step: 0,
      description: null as string | null,
      pulseColor: null as string | null,
    };
  };

  const handleSearch = () => {
    if (phoneDigits.length < 10) return;
    setSearchPhone(phoneDigits);
    sessionStorage.setItem('ot_searchPhone', phoneDigits);
    sessionStorage.setItem('ot_phoneInput', phoneInput);
    setSearched(true);
    sessionStorage.setItem('ot_searched', 'true');
    setPwdVerified(false);
    setCpwdScreen('login');
    setCpwdInput('');
    setCpwdError('');
    setCpwdNew('');
    setCpwdNewConfirm('');
    setCpwdNewError('');
    setSelectedOrderIdx(0);
  };

  const handleRefresh = () => {
    statusQuery.refetch();
    adminFilesQuery.refetch();
  };

  const handleCopyOrderNumber = (num: number | string) => {
    navigator.clipboard.writeText(String(num)).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }).catch(() => {});
  };

  // Mutations do novo sistema de senha
  const cpwdCheckStatusQuery = trpc.customerPassword.checkStatus.useQuery(
    { phone: searchPhone },
    { enabled: !!searchPhone && searchPhone.length >= 10 && !pwdVerified && !admMode, staleTime: 0 }
  );
  const cpwdModeQuery = trpc.customerPassword.getMode.useQuery(
    undefined,
    { enabled: !!searchPhone && searchPhone.length >= 10 && !pwdVerified && !admMode }
  );
  const cpwdLoginMut = trpc.customerPassword.login.useMutation();
  const cpwdCreateAutoMut = trpc.customerPassword.clientCreateAuto.useMutation();
  const cpwdCreateManualMut = trpc.customerPassword.clientCreateManual.useMutation();
  const cpwdCheckSessionQuery = trpc.customerPassword.checkSession.useQuery(
    { token: pwdToken },
    { enabled: !!pwdToken && !pwdVerified && !admMode, staleTime: 0 }
  );

  // Query para checar dados do cliente (CPF)
  const customerCheckQuery = trpc.customers.checkByPhone.useQuery(
    { phone: searchPhone },
    { enabled: !!searchPhone && searchPhone.length >= 10, staleTime: 0 }
  );


  const allHistory = statusQuery.data || [];

  // Separar histórico em pedidos individuais usando registrationId (identificador único de cada pedido)
  // O histórico vem ordenado DESC (mais recente primeiro)
  const orders = useMemo(() => {
    if (allHistory.length === 0) return [];
    // Agrupar por registrationId
    const grouped = new Map<number, typeof allHistory>();
    for (const entry of allHistory) {
      const rid = (entry as any).registrationId ?? 0;
      if (!grouped.has(rid)) grouped.set(rid, []);
      grouped.get(rid)!.push(entry);
    }
    // Converter para array de arrays, ordenado pelo registrationId mais recente primeiro
    const result = Array.from(grouped.entries())
      .sort((a, b) => b[0] - a[0]) // registrationId maior = mais recente
      .map(([, entries]) => entries); // já estão em DESC por createdAt
    // Ocultar pedidos com status mais recente = "login_de_acesso" (interno do admin)
    return result.filter(ord => {
      const latest = ord[0]?.status;
      return latest !== 'login_de_acesso';
    });
  }, [allHistory]);

  // Estado para selecionar qual pedido visualizar
  const [selectedOrderIdx, setSelectedOrderIdx] = useState(0);
  const [devToolsBlocked, setDevToolsBlocked] = useState(false);
  const securityAlertMut = trpc.system.securityAlert.useMutation();

  // A configuração do ADM sempre prevalece. Se a proteção for desligada em
  // outro aparelho/aba, o bloqueio atual é removido assim que a configuração
  // sincronizar, sem exigir refresh do cliente.
  useEffect(() => {
    if (!devtoolsProtectionEnabled || admMode) setDevToolsBlocked(false);
  }, [devtoolsProtectionEnabled, admMode]);

  // Status que dispensam o alerta de DevTools (cliente já tem acesso liberado)
  const EXEMPT_STATUSES = ['login_liberado', 'entregue', 'pedido_entregue'];

  useDevToolsDetection(() => {
    // Regra do ADM é soberana; evita qualquer bloqueio por callback atrasado.
    if (!devtoolsProtectionEnabled || admMode) return;
    const currentStatus = orders.length > 0 ? (orders[selectedOrderIdx] || orders[0])?.[0]?.status : null;
    if (currentStatus && EXEMPT_STATUSES.includes(currentStatus)) return;
    setDevToolsBlocked(true);
    securityAlertMut.mutate({
      type: 'DevTools / Inspetor aberto',
      phone: searchPhone || undefined,
      page: window.location.pathname,
      userAgent: navigator.userAgent.slice(0, 200),
    });
  }, !admMode && devtoolsProtectionEnabled);
  const [copied, setCopied] = useState(false);

  // Pedido atualmente selecionado
  const history = orders.length > 0 ? orders[selectedOrderIdx] || orders[0] : [];

  // Pegar o status mais recente para a timeline
  const latestStatus = history.length > 0 ? history[0].status : null;
  const latestCfg = latestStatus ? getStatusCfg(latestStatus) : null;
  const previousLiveStatusRef = React.useRef<string | null>(null);
  useEffect(() => {
    if (!latestStatus) return;
    if (previousLiveStatusRef.current && previousLiveStatusRef.current !== latestStatus) {
      const cfg = getStatusCfg(latestStatus);
      toast.success(`Pedido atualizado: ${cfg.label}`);
    }
    previousLiveStatusRef.current = latestStatus;
  }, [latestStatus]);

  // Conjunto de status que realmente existem no histórico do pedido
  const completedStatusKeys = useMemo(
    () => new Set(history.map((h: any) => h.status)),
    [history]
  );

  // Verificar sessão salva ao carregar
  const sessionOk = cpwdCheckSessionQuery.data?.valid === true;
  const canAccess = pwdVerified || sessionOk || admMode;
  const assigned=useAssignedCoupons(pwdToken,searchPhone,canAccess&&!admMode);

  // Sincronizar pwdVerified com sessão válida
  useEffect(() => {
    if (sessionOk && !pwdVerified && !admMode) {
      setPwdVerified(true);
    }
  }, [sessionOk, pwdVerified, admMode]);

  // SEGURANÇA: sincronizar searchPhone com o phone da sessão autenticada
  // Isso evita que o sessionStorage de outro cliente seja exibido
  useEffect(() => {
    const sessionData = cpwdCheckSessionQuery.data;
    if (sessionData?.valid === true && sessionData.phone) {
      const digits = sessionData.phone.replace(/\D/g, '');
      if (digits && digits !== searchPhone) {
        setSearchPhone(digits);
        setPhoneInput(formatInput(digits));
        sessionStorage.setItem('ot_searchPhone', digits);
        sessionStorage.setItem('ot_phoneInput', formatInput(digits));
        setSearched(true);
        sessionStorage.setItem('ot_searched', 'true');
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cpwdCheckSessionQuery.data?.valid, cpwdCheckSessionQuery.data?.phone]);

  // Limpar token inválido do localStorage quando checkSession retorna valid: false
  useEffect(() => {
    if (cpwdCheckSessionQuery.data?.valid === false && pwdToken) {
      localStorage.removeItem('cp_token');
      setPwdToken('');
      setPwdVerified(false);
      // Limpar sessionStorage para não mostrar dados de outro cliente
      sessionStorage.removeItem('ot_searchPhone');
      sessionStorage.removeItem('ot_phoneInput');
      sessionStorage.removeItem('ot_searched');
      setSearchPhone('');
      setPhoneInput('');
      setSearched(false);
    }
  }, [cpwdCheckSessionQuery.data]);

  // Determinar tela a mostrar quando há pedido mas sem acesso
  const cpwdStatusData = cpwdCheckStatusQuery.data;
  const cpwdModeData = cpwdModeQuery.data?.mode ?? 'manual';

  const isFinalStatus = false;

  // Dados do pedido (da entrada mais antiga com serviceName)
  const orderInfo = [...history].reverse().find(h => h.serviceName);

  // Nota do status atual: busca a nota mais recente que não seja nula para o status atual
  const currentNote = history.find(h => h.status === latestStatus && h.note)?.note ?? null;

  // Previsão de entrega: pega o primeiro registro com deliveryEstimate válido
  // Trata casos onde o banco retorna string "NULL", "null", "0" ou bigint como string
  const deliveryEstimate = (() => {
    for (const h of history) {
      const v = h.deliveryEstimate;
      if (v === null || v === undefined) continue;
      const num = typeof v === 'string' ? parseInt(v, 10) : Number(v);
      if (!isNaN(num) && num > 0) return num;
    }
    return null;
  })();

  // Dados de login liberado
  const registrationId = history.length > 0 ? ((history[0] as any).registrationId ?? 0) : 0;
  const selectedOrderNumber = history.find((entry: any) => entry.orderNumber != null)?.orderNumber ?? null;
  const statusVisibilityQuery = trpc.statusVisibility.forOrder.useQuery(
    { registrationId, orderNumber:selectedOrderNumber ?? null, currentStatusKey:latestStatus || "recebido" },
    { enabled:canAccess && registrationId>0 && !!latestStatus, refetchInterval:15000, refetchOnWindowFocus:true }
  );
  const statusFlowForOrderQuery = trpc.statusFlows.forOrder.useQuery(
    { registrationId, orderNumber: selectedOrderNumber ?? undefined },
    { enabled: canAccess && registrationId > 0, staleTime: 0, refetchInterval: 15_000, refetchOnWindowFocus: true }
  );
  // Documentos enviados pelo admin para o cliente (filtrado pelo pedido selecionado)
  const adminFilesQuery = trpc.orderStatus.getAdminFilesForClient.useQuery(
    { phone: searchPhone, registrationId: registrationId > 0 ? registrationId : undefined },
    { enabled: canAccess && history.length > 0, staleTime: 0, refetchInterval: 30000 }
  );
  const globalVideosQuery = trpc.orderStatus.getGlobalOrderVideos.useQuery(
    { status: latestStatus || undefined },
    { enabled: canAccess && history.length > 0, staleTime: 0, refetchInterval: 30000, refetchOnWindowFocus: true }
  );
  const deliveredStatusAccess = canAccess && !!pwdToken && registrationId > 0 &&
    (latestStatus === 'entregue' || latestStatus === 'pedido_entregue');
  const guideTracking = useDeliveredGuideTracking({
    registrationId, orderNumber: Number(selectedOrderNumber), customerSessionToken: pwdToken,
    enabled: !admMode && deliveredStatusAccess && pwdToken.length >= 32 && Number(selectedOrderNumber) > 0,
  });
  const guideResult = guideTracking.result;
  const guideComplete = Boolean(guideResult?.found && guideResult.accessReady &&
    guideResult.total > 0 && guideResult.completed === guideResult.total);
  const reserveSummaryQuery=trpc.loginData.reserveSummary.useQuery({registrationId,orderNumber:Number(selectedOrderNumber)||0,customerPhone:searchPhone,cpToken:pwdToken},{enabled:!admMode&&deliveredStatusAccess&&Number(selectedOrderNumber)>0,staleTime:0,gcTime:0,refetchInterval:15000,refetchOnWindowFocus:true});
  const deliveredAccess = deliveredStatusAccess;
  const primaryGuideAccess = deliveredAccess && guideComplete;
  const loginDataQuery = trpc.loginData.getForClient.useQuery(
    { registrationId, customerPhone: searchPhone, cpToken: pwdToken || undefined },
    { enabled: primaryGuideAccess, staleTime: 0, refetchInterval: 15000, refetchOnWindowFocus: true }
  );
  const releasedLoginsQuery = trpc.loginData.listReleasedForClient.useQuery(
    { registrationId, customerPhone: searchPhone, cpToken: pwdToken },
    { enabled: deliveredAccess, staleTime: 0, refetchInterval: 15000, refetchOnWindowFocus: true }
  );
  const visibility = resolveReleasedLoginVisibility({
    access: deliveredAccess,
    primaryConfirmed: primaryGuideAccess && loginDataQuery.isSuccess && !loginDataQuery.isPlaceholderData && Boolean(loginDataQuery.data),
    additionalConfirmed: releasedLoginsQuery.isSuccess && !releasedLoginsQuery.isPlaceholderData,
    additionalIds: releasedLoginsQuery.data?.map(login => login.id) ?? [],
  });
  const primaryReleased = visibility.primary;
  const [additionalQrId, setAdditionalQrId] = useState<number | null>(null);
  const additionalQrAllowed = additionalQrId !== null && visibility.additionalIds.includes(additionalQrId);
  const showPrimaryPanel = primaryGuideAccess && (primaryReleased ||
    (visibility.additionalIds.length === 0 && !loginDataQuery.isError && !releasedLoginsQuery.isError &&
      (loginDataQuery.isLoading || releasedLoginsQuery.isSuccess)));
  const additionalQrQuery = trpc.loginData.getAdditionalQrForClient.useQuery(
    { registrationId, customerPhone: searchPhone, cpToken: pwdToken, id: additionalQrId || 0 },
    { enabled: additionalQrAllowed, staleTime: 0, gcTime: 0, refetchOnWindowFocus: true }
  );
  const authenticatorQrQuery = trpc.loginData.getAuthenticatorQrForClient.useQuery(
    { registrationId, cpToken: pwdToken },
    { enabled: primaryReleased, staleTime: 0, gcTime: 0, refetchOnWindowFocus: true }
  );
  const authenticatorCodeQuery = trpc.loginData.getAuthenticatorCodeForClient.useQuery(
    { registrationId, cpToken: pwdToken },
    {
      enabled: primaryReleased,
      staleTime: 0,
      refetchInterval: 5000,
      refetchOnWindowFocus: true,
    }
  );
  const [authenticatorNow, setAuthenticatorNow] = useState(() => Date.now());
  useEffect(() => {
    if (!authenticatorCodeQuery.data?.expiresAt) return;
    const timer = window.setInterval(() => setAuthenticatorNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [authenticatorCodeQuery.data?.expiresAt]);
  const authenticatorSecondsLeft = authenticatorCodeQuery.data?.expiresAt
    ? Math.max(0, Math.ceil((authenticatorCodeQuery.data.expiresAt - authenticatorNow) / 1000))
    : 0;
  const [qrExpanded, setQrExpanded] = useState(false);
  useEffect(() => { if (!primaryReleased) setQrExpanded(false); }, [primaryReleased]);
  useEffect(() => { if (!additionalQrAllowed) setAdditionalQrId(null); }, [additionalQrAllowed]);
  useEffect(() => {
    setQrExpanded(false);
    setAdditionalQrId(null);
  }, [registrationId, searchPhone, pwdToken]);
  const downloadAuthenticatorQr = () => {
    const qr = authenticatorQrQuery.data;
    if (!primaryReleased || !authenticatorQrQuery.isSuccess || authenticatorQrQuery.isFetching || !qr) return;
    try {
      const binary = atob(qr.data);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      const blob = new Blob([bytes], { type: qr.mimeType });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `qr-autenticador.${qr.mimeType === 'image/png' ? 'png' : qr.mimeType === 'image/webp' ? 'webp' : 'jpg'}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch {
      toast.error('Não foi possível salvar o QR no aparelho.');
    }
  };
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const copyField = (text: string, field: string) => {
    navigator.clipboard.writeText(text).then(() => {
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 2000);
    }).catch(() => {});
  };

  // Controle de documentos já lidos pelo cliente (persistido em localStorage)
  const readDocsKey = `read-admin-docs-${searchPhone}`;
  const [readDocs, setReadDocs] = useState<Set<number>>(() => {
    try {
      const stored = localStorage.getItem(`read-admin-docs-${searchPhone}`);
      return stored ? new Set(JSON.parse(stored) as number[]) : new Set<number>();
    } catch { return new Set<number>(); }
  });

  const markDocAsRead = (id: number) => {
    setReadDocs(prev => {
      const next = new Set(prev);
      next.add(id);
      try { localStorage.setItem(readDocsKey, JSON.stringify(Array.from(next))); } catch {}
      return next;
    });
  };

  // Solicitações de documentos pendentes do admin
  const pendingDocReqQuery = trpc.docRequests.getPendingForClient.useQuery(
    { phone: searchPhone },
    { enabled: canAccess && !!searchPhone && history.length > 0 }
  );
  const answerDocReqMut = trpc.docRequests.answer.useMutation({
    onSuccess: () => {
      setPendingDocReqFile(null);
      setPendingDocReqLabel('');
      setAnsweringDocReqId(null);
      pendingDocReqQuery.refetch();
    },
  });
  const [answeringDocReqId, setAnsweringDocReqId] = useState<number | null>(null);
  const [pendingDocReqFile, setPendingDocReqFile] = useState<File | null>(null);
  const [pendingDocReqLabel, setPendingDocReqLabel] = useState('');
  const [uploadingDocReq, setUploadingDocReq] = useState(false);

  const handleDocReqUpload = async (req: { id: number; message: string }) => {
    if (!pendingDocReqFile) return;
    setUploadingDocReq(true);
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.readAsDataURL(pendingDocReqFile!);
        reader.onload = () => resolve((reader.result as string).split(',')[1]);
        reader.onerror = () => reject(new Error('Falha ao ler arquivo'));
      });
      await answerDocReqMut.mutateAsync({
        docRequestId: req.id,
        registrationId,
        customerPhone: searchPhone,
        label: pendingDocReqLabel || 'Documento reenvio',
        fileBase64: base64,
        mimeType: pendingDocReqFile.type,
      });
    } catch (err) {
      console.error('Erro ao enviar documento:', err);
      toast.error('Erro ao enviar documento. Tente novamente.');
    } finally {
      setUploadingDocReq(false);
    }
  };

  // === FORMULÁRIO DINÂMICO DE ACOMPANHAMENTO (perguntas enviadas individualmente por pedido) ===
  const assignmentsQuery = trpc.trackingQuestions.getAssignments.useQuery(
    { orderId: registrationId },
    { enabled: canAccess && registrationId > 0, refetchInterval: 30000 }
  );
  const saveAssignmentAnswerMut = trpc.trackingQuestions.saveAssignmentAnswer.useMutation({
    onSuccess: () => { assignmentsQuery.refetch(); },
    onError: () => toast.error('Erro ao salvar resposta'),
  });
  const [trackingFormAnswers, setTrackingFormAnswers] = useState<Record<string | number, string>>({});
  const [submittedAssignmentIds, setSubmittedAssignmentIds] = useState<Set<number>>(new Set<number>());
  const handleSubmitAssignmentAnswer = async (questionId: number) => {
    const answer = trackingFormAnswers[questionId];
    if (!answer || !registrationId) return;
    await saveAssignmentAnswerMut.mutateAsync({
      orderId: registrationId,
      questionId,
      answer,
    });
    setSubmittedAssignmentIds(prev => {
      const next = new Set(prev);
      next.add(questionId);
      return next;
    });
  };

  // Timeline steps: todos os status dinâmicos ativos, excluindo "cancelado"
  const timelineSteps = useMemo(
    () => dynamicStatuses.filter((s: any) => s.key !== 'cancelado'),
    [dynamicStatuses]
  );

  // Sequência global do cliente. Enquanto ela ainda não foi ativada pelo ADM,
  // preserva a configuração individual antiga como fallback de compatibilidade.
  const subOrderIndex = selectedOrderIdx;
  const globalProgressSequenceQuery = trpc.statusTypes.getProgressSequence.useQuery(undefined, {
    enabled: canAccess,
    staleTime: 5_000,
    refetchInterval: 10_000,
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: true,
  });
  const progressConfigPublicQuery = trpc.orderStatus.getProgressConfigPublic.useQuery(
    { registrationId, subOrderIndex },
    { enabled: canAccess && registrationId > 0 && globalProgressSequenceQuery.data?.enabled !== true, staleTime: 30000, refetchInterval: 60000 }
  );

  // Agendamentos deste cliente (busca por telefone — chave confiável)
  const scheduleQuery = trpc.schedule.listForTrackingByPhone.useQuery(
    { phone: searchPhone, cpToken: !admMode && pwdToken.length >= 32 ? pwdToken : undefined },
    { enabled: canAccess && !!searchPhone && searchPhone.length >= 10, staleTime: 0, refetchInterval: 15000, refetchOnWindowFocus: true, refetchOnReconnect: true }
  );
  // Appointment state, not a translated/renamed order status, controls the shortcut.
  const currentTrackingSchedule = !scheduleQuery.isError
    ? selectTrackingSchedule(scheduleQuery.data, registrationId)
    : null;
  useEffect(() => {
    if (canAccess && searchPhone.length >= 10 && registrationId > 0) void scheduleQuery.refetch();
  }, [canAccess, searchPhone, registrationId, latestStatus]);
  return (
    <div className="min-h-screen bg-[#0d0d1a] text-white">
      {/* ========== MODAL DE PROPAGANDA OBRIGATÓRIA ========== */}
      {adVisible && adCampaign && (
        <div className="fixed inset-0 z-[9998] flex items-center justify-center bg-black/90 backdrop-blur-md p-2 sm:p-4">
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

      {/* Bloqueio de segurança - DevTools detectado (não aplica para login_liberado/entregue) */}
      {devtoolsProtectionEnabled && devToolsBlocked && !EXEMPT_STATUSES.includes(latestStatus || '') && (
        <div className="fixed inset-0 z-[9999] bg-black flex flex-col items-center justify-center p-6">
          <div className="text-6xl mb-4">🔒</div>
          <h2 className="text-xl font-bold text-red-400 mb-2 text-center">Acesso Bloqueado</h2>
          <p className="text-sm text-white/60 text-center max-w-xs">
            Ferramentas de desenvolvedor foram detectadas. Por segurança, o acesso foi bloqueado e o administrador foi notificado.
          </p>
          <button
            onClick={() => { window.location.href = '/'; }}
            className="mt-6 px-6 py-2 bg-red-500/20 border border-red-500/40 text-red-300 rounded-lg text-sm font-medium hover:bg-red-500/30 transition-colors"
          >
            Voltar ao início
          </button>
        </div>
      )}
      {/* Header */}
      <div className="sticky top-0 z-10 bg-[#0d0d1a]/95 backdrop-blur border-b border-white/5 px-4 py-3 flex items-center gap-3">
        <Link href="/login">
          <button className="p-2 rounded-lg hover:bg-white/5 transition-colors text-muted-foreground hover:text-white">
            <ArrowLeft className="w-5 h-5" />
          </button>
        </Link>
        <div className="flex-1">
          <h1 className="text-base font-bold text-white">Acompanhar Pedido</h1>
          <p className="text-xs text-muted-foreground">
            {sessionOk && searchPhone
              ? `📱 ${formatPhone(searchPhone)}`
              : 'Consulte o status pelo seu telefone'}
          </p>
        </div>
        {canAccess && searched && history.length > 0 && (
          <button
            onClick={() => {
              // Limpar sessionStorage ao sair
              sessionStorage.removeItem('ot_searchPhone');
              sessionStorage.removeItem('ot_phoneInput');
              sessionStorage.removeItem('ot_searched');
              sessionStorage.removeItem('ot_adm');
              localStorage.removeItem('cp_token');
              setAdmMode(false);
              setSearchPhone("");
              setPhoneInput("");
              setSearched(false);
              setPwdVerified(false);
              setPwdToken('');
              setCpwdScreen('login');
              setCpwdInput('');
              setCpwdError('');
              setSelectedOrderIdx(0);
            }}
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-400 hover:text-red-300 transition-colors text-xs font-semibold border border-red-500/20"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sair
          </button>
        )}
      </div>

      <div className="max-w-lg mx-auto px-4 py-6 space-y-6">
        {canAccess&&!admMode&&pwdToken.length>=32&&(assigned.ready||assigned.failed)&&<AssignedCouponsPanel coupons={assigned.coupons} orders failed={assigned.failed} onRetry={assigned.refresh}/> }
        {/* Campo de busca — oculto quando cliente já tem sessão válida */}
        {!sessionOk && <div className="bg-[#12122a] rounded-2xl border border-white/10 p-5 space-y-4">
          <div className="flex items-center gap-2 text-purple-400">
            <Phone className="w-5 h-5" />
            <span className="font-semibold text-sm">Digite seu número de telefone</span>
          </div>
          <div className="flex gap-2">
            <input
              type="tel"
              value={phoneInput}
              onChange={e => setPhoneInput(formatInput(e.target.value))}
              onKeyDown={e => e.key === "Enter" && handleSearch()}
              placeholder="(11) 99999-9999"
              className="flex-1 px-4 py-3 bg-[#0d0d1a] border border-white/10 rounded-xl text-white placeholder:text-white/30 text-center text-lg font-mono focus:outline-none focus:ring-2 focus:ring-purple-500/50"
            />
            <button
              onClick={handleSearch}
              disabled={phoneDigits.length < 10}
              className="px-4 py-3 bg-purple-600 hover:bg-purple-700 disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-xl transition-colors"
            >
              <Search className="w-5 h-5" />
            </button>
          </div>
          <p className="text-xs text-white/30 text-center">
            Use o mesmo número cadastrado no pedido
          </p>
          {/* Indicador de modo ADM ativo (só aparece quando ativo via URL) */}
          {admMode && (
            <div className="flex items-center justify-between pt-1 border-t border-amber-500/20">
              <span className="text-xs text-amber-400/70">🔓 Modo ADM ativo</span>
              <button
                onClick={() => {
                  setAdmMode(false);
                  sessionStorage.removeItem('ot_adm');
                }}
                className="text-xs text-amber-400/50 hover:text-amber-400 transition-colors underline"
              >
                Desativar
              </button>
            </div>
          )}
        </div>}

        {/* Banners informativos */}
        {activeBanners.length > 0 && (
          <div className="space-y-3">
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

        {/* Loading */}
        {statusQuery.isLoading && (
          <div className="flex items-center justify-center gap-3 py-12 text-purple-400">
            <Loader2 className="w-6 h-6 animate-spin" />
            <span className="text-sm">Buscando pedido...</span>
          </div>
        )}

        {/* Sem resultados */}
        {searched && !statusQuery.isLoading && history.length === 0 && (
          <div className="bg-[#12122a] rounded-2xl border border-white/10 p-8 text-center space-y-3">
            <div className="text-4xl">🔍</div>
            <p className="text-white font-semibold">Nenhum pedido encontrado</p>
            <p className="text-sm text-white/40">
              Não encontramos pedidos para o número{" "}
              <strong className="text-white/60">{formatPhone(searchPhone)}</strong>.
              Verifique se o número está correto.
            </p>
          </div>
        )}

        {/* ===== SISTEMA ÚNICO DE SENHA ===== */}
        {/* Bloqueado pelo admin (via customerCheckQuery - bloqueia mesmo sem pedido) */}
        {searched && customerCheckQuery.data?.customerBlocked === true && (
          <div className="bg-[#12122a] rounded-2xl border border-red-500/30 p-6 space-y-3 text-center">
            <div className="text-4xl">🚫</div>
            <p className="text-red-400 font-bold text-lg">Acesso Bloqueado</p>
            {(customerCheckQuery.data as any)?.blockReason && (
              <p className="text-sm text-red-300/80 font-medium">{(customerCheckQuery.data as any).blockReason}</p>
            )}
            <p className="text-xs text-white/40">Entre em contato com o suporte para mais informações.</p>
          </div>
        )}
        {/* Bloqueado (via cpwdStatusData - bloqueia no fluxo de senha) */}
        {history.length > 0 && !canAccess && cpwdStatusData?.status === 'blocked' && customerCheckQuery.data?.customerBlocked !== true && (
          <div className="bg-[#12122a] rounded-2xl border border-red-500/30 p-6 space-y-3 text-center">
            <div className="text-4xl">🚫</div>
            <p className="text-red-400 font-bold text-lg">Acesso Bloqueado</p>
            {(cpwdStatusData as any)?.blockReason && (
              <p className="text-sm text-red-300/80 font-medium">{(cpwdStatusData as any).blockReason}</p>
            )}
            <p className="text-xs text-white/40">Entre em contato com o suporte para mais informações.</p>
          </div>
        )}

        {/* Aguardando liberação */}
        {history.length > 0 && !canAccess && cpwdStatusData?.status === 'pending_approval' && (
          <div className="bg-[#12122a] rounded-2xl border border-amber-500/30 p-6 space-y-3 text-center">
            <div className="text-4xl">⏳</div>
            <p className="text-amber-400 font-bold text-lg">Aguardando Liberação</p>
            <p className="text-sm text-white/50">Sua senha está sendo analisada pelo administrador. Aguarde a liberação para acessar.</p>
          </div>
        )}

        {/* Senha expirada */}
        {history.length > 0 && !canAccess && cpwdStatusData?.status === 'expired' && (
          <div className="bg-[#12122a] rounded-2xl border border-orange-500/30 p-6 space-y-4 text-center">
            <div className="text-4xl">⏰</div>
            <p className="text-orange-400 font-bold text-lg">Senha Expirada</p>
            <p className="text-sm text-white/50">Sua senha de acesso expirou. Crie uma nova senha para continuar.</p>
            <button
              onClick={() => setCpwdScreen('create')}
              className="w-full py-3 bg-orange-600 hover:bg-orange-700 text-white font-semibold rounded-xl transition-colors"
            >
              Criar Nova Senha
            </button>
          </div>
        )}

        {/* Sem senha - criar */}
        {history.length > 0 && !canAccess && cpwdStatusData?.status === 'no_password' && cpwdScreen !== 'create' && (
          <div className="bg-[#12122a] rounded-2xl border border-green-500/30 p-6 space-y-4 text-center">
            <div className="text-4xl">🔑</div>
            <p className="text-white font-bold text-lg">Primeiro Acesso</p>
            <p className="text-sm text-white/50">Crie uma senha para acessar o acompanhamento do seu pedido.</p>
            <button
              onClick={() => setCpwdScreen('create')}
              className="w-full py-3 bg-green-600 hover:bg-green-700 text-white font-semibold rounded-xl transition-colors"
            >
              Criar Minha Senha
            </button>
          </div>
        )}

        {/* Tela de criar senha */}
        {history.length > 0 && !canAccess && cpwdScreen === 'create' && (
          <div className="bg-[#12122a] rounded-2xl border border-green-500/30 p-6 space-y-4">
            <div className="text-center space-y-2">
              <div className="text-3xl">🔐</div>
              <p className="text-white font-bold text-lg">Criar Senha de Acesso</p>
              <p className="text-sm text-white/50">
                {cpwdModeData === 'auto'
                  ? 'Crie sua senha. O acesso será liberado automaticamente por 30 dias.'
                  : 'Crie sua senha. O administrador irá liberar seu acesso em breve.'}
              </p>
            </div>
            <div className="space-y-3">
              <div>
                <label className="text-xs text-white/50 mb-1 block">Nova senha (mínimo 4 caracteres)</label>
                <div className="relative">
                  <input
                    type={cpwdShowPwd ? 'text' : 'password'}
                    value={cpwdNew}
                    onChange={e => { setCpwdNew(e.target.value); setCpwdNewError(''); }}
                    placeholder="Crie sua senha"
                    className="w-full px-4 py-3 bg-[#0d0d1a] border border-white/10 rounded-xl text-white focus:outline-none focus:ring-2 focus:ring-green-500/50 pr-10"
                  />
                  <button type="button" onClick={() => setCpwdShowPwd(!cpwdShowPwd)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-white/40 hover:text-white">
                    {cpwdShowPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
              <div>
                <label className="text-xs text-white/50 mb-1 block">Confirme a senha</label>
                <input
                  type="password"
                  value={cpwdNewConfirm}
                  onChange={e => { setCpwdNewConfirm(e.target.value); setCpwdNewError(''); }}
                  placeholder="Confirme sua senha"
                  className="w-full px-4 py-3 bg-[#0d0d1a] border border-white/10 rounded-xl text-white focus:outline-none focus:ring-2 focus:ring-green-500/50"
                />
              </div>
              {cpwdNewError && <p className="text-red-400 text-xs text-center">{cpwdNewError}</p>}
              <button
                onClick={async () => {
                  if (cpwdNew.length < 4) { setCpwdNewError('A senha deve ter pelo menos 4 caracteres.'); return; }
                  if (cpwdNew !== cpwdNewConfirm) { setCpwdNewError('As senhas não coincidem.'); return; }
                  setCpwdLoading(true);
                  try {
                    if (cpwdModeData === 'auto') {
                      const res = await cpwdCreateAutoMut.mutateAsync({ phone: searchPhone, password: cpwdNew });
                      if (res.token) {
                        localStorage.setItem('cp_token', res.token);
                        setPwdToken(res.token);
                        setPwdVerified(true);
                      }
                    } else {
                      await cpwdCreateManualMut.mutateAsync({ phone: searchPhone, password: cpwdNew });
                      setCpwdScreen('pending');
                    }
                  } catch (e: any) {
                    setCpwdNewError(e?.message || 'Erro ao criar senha.');
                  } finally {
                    setCpwdLoading(false);
                  }
                }}
                disabled={cpwdLoading || cpwdNew.length < 4}
                className="w-full py-3 bg-green-600 hover:bg-green-700 disabled:opacity-40 disabled:cursor-not-allowed text-white font-semibold rounded-xl transition-colors flex items-center justify-center gap-2"
              >
                {cpwdLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                {cpwdModeData === 'auto' ? 'Criar e Acessar' : 'Enviar para Liberação'}
              </button>
              {cpwdScreen === 'create' && cpwdStatusData?.status !== 'no_password' && (
                <button onClick={() => setCpwdScreen('login')} className="w-full text-xs text-white/30 hover:text-white/60 transition-colors">
                  Voltar para login
                </button>
              )}
            </div>
          </div>
        )}

        {/* Tela de senha pendente (após criar em modo manual) */}
        {history.length > 0 && !canAccess && cpwdScreen === 'pending' && (
          <div className="bg-[#12122a] rounded-2xl border border-amber-500/30 p-6 space-y-3 text-center">
            <div className="text-4xl">⏳</div>
            <p className="text-amber-400 font-bold text-lg">Senha Enviada!</p>
            <p className="text-sm text-white/50">Sua senha foi criada e está aguardando liberação pelo administrador. Volte em breve.</p>
          </div>
        )}

        {/* Tela de login com senha */}
        {history.length > 0 && !canAccess && cpwdStatusData?.status === 'active' && cpwdScreen === 'login' && (
          <div className="bg-[#12122a] rounded-2xl border border-white/10 p-6 space-y-4">
            <div className="text-center space-y-2">
              <div className="text-3xl">🔐</div>
              <p className="text-white font-semibold">Pedido encontrado!</p>
              <p className="text-sm text-white/50">Digite sua senha para acessar</p>
            </div>
            <div className="relative">
              <input
                type={cpwdShowPwd ? 'text' : 'password'}
                value={cpwdInput}
                onChange={e => { setCpwdInput(e.target.value); setCpwdError(''); }}
                onKeyDown={e => { if (e.key === 'Enter') {
                  (async () => {
                    if (!cpwdInput) return;
                    setCpwdLoading(true);
                    try {
                      const res = await cpwdLoginMut.mutateAsync({ phone: searchPhone, password: cpwdInput });
                      if (res.success && res.token) {
                        localStorage.setItem('cp_token', res.token);
                        setPwdToken(res.token);
                        setPwdVerified(true);
                      } else if ((res as any).error === 'blocked') {
                        setCpwdError('Acesso bloqueado' + ((res as any).blockReason ? ': ' + (res as any).blockReason : '') + '. Entre em contato com o suporte.');
                      } else {
                        setCpwdError(res.error === 'expired' ? 'Senha expirada. Crie uma nova.' : 'Senha incorreta.');
                      }
                    } catch { setCpwdError('Erro ao verificar senha.'); }
                    finally { setCpwdLoading(false); }
                  })();
                }}}
                placeholder="Digite sua senha"
                className={`w-full px-4 py-3 bg-[#0d0d1a] border rounded-xl text-white focus:outline-none focus:ring-2 pr-10 ${
                  cpwdError ? 'border-red-500 focus:ring-red-500/50' : 'border-white/10 focus:ring-purple-500/50'
                }`}
              />
              <button type="button" onClick={() => setCpwdShowPwd(!cpwdShowPwd)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-white/40 hover:text-white">
                {cpwdShowPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            {cpwdError && <p className="text-red-400 text-xs text-center">{cpwdError}</p>}
            <button
              onClick={async () => {
                if (!cpwdInput) return;
                setCpwdLoading(true);
                try {
                  const res = await cpwdLoginMut.mutateAsync({ phone: searchPhone, password: cpwdInput });
                  if (res.success && res.token) {
                    localStorage.setItem('cp_token', res.token);
                    setPwdToken(res.token);
                    setPwdVerified(true);
                  } else if ((res as any).error === 'blocked') {
                    setCpwdError('Acesso bloqueado' + ((res as any).blockReason ? ': ' + (res as any).blockReason : '') + '. Entre em contato com o suporte.');
                  } else {
                    setCpwdError(res.error === 'expired' ? 'Senha expirada. Crie uma nova.' : 'Senha incorreta.');
                  }
                } catch { setCpwdError('Erro ao verificar senha.'); }
                finally { setCpwdLoading(false); }
              }}
              disabled={cpwdLoading || !cpwdInput}
              className="w-full py-3 bg-purple-600 hover:bg-purple-700 disabled:opacity-40 disabled:cursor-not-allowed text-white font-semibold rounded-xl transition-colors flex items-center justify-center gap-2"
            >
              {cpwdLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
              Acessar Pedido
            </button>
            <button onClick={() => setCpwdScreen('create')} className="w-full text-xs text-white/30 hover:text-white/60 transition-colors">
              Esqueci minha senha
            </button>
          </div>
        )}

        {/* Resultados - conteúdo acessível somente após autenticação vigente */}
        {history.length > 0 && canAccess && latestStatus && latestCfg && (
          <>
            {/* Seletor de pedidos quando há múltiplos */}
            {orders.length > 1 && (
              <div className="bg-[#12122a] rounded-2xl border border-purple-500/30 p-4 space-y-3">
                <p className="text-xs text-purple-400 font-semibold uppercase tracking-wider">Você tem {orders.length} pedidos</p>
                <div className="flex gap-2 flex-wrap">
                  {orders.map((ord, idx) => {
                    const ordInfo = [...ord].reverse().find(h => h.serviceName);
                    const ordStatus = ord[0]?.status;
                    const ordCfg = ordStatus ? getStatusCfg(ordStatus) : null;
                    return (
                      <button
                        key={idx}
                        onClick={() => setSelectedOrderIdx(idx)}
                        className={`flex-1 min-w-[140px] p-3 rounded-xl border text-left transition-all ${
                          selectedOrderIdx === idx
                            ? 'bg-purple-500/20 border-purple-500 ring-1 ring-purple-500/50'
                            : 'bg-white/5 border-white/10 hover:bg-white/10'
                        }`}
                      >
                        <p className="text-xs font-bold text-white truncate">
                          {ordInfo?.serviceName || `Pedido ${orders.length - idx}`}
                        </p>
                        <p className={`text-[10px] mt-0.5 ${ordCfg?.color || 'text-white/40'}`}>
                          {ordCfg?.label || ordStatus}
                        </p>
                        {(() => {
                          const oldest = ord[ord.length - 1]?.createdAt;
                          if (!oldest) return null;
                          return (
                            <p className="text-[10px] mt-1 text-white/40">
                              {new Date(oldest).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'America/Sao_Paulo' })}
                            </p>
                          );
                        })()}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Atalho de agendamento real do pedido, antes da situação atual. */}
            <TrackingScheduleTopCard key={currentTrackingSchedule?.token ?? registrationId} appointment={currentTrackingSchedule} />

            {/* Sincronização automática — botão manual fica apenas como contingência */}
            <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-500/20 bg-emerald-500/5 px-3 py-2.5">
              <div className="flex min-w-0 items-center gap-2">
                <span className="relative flex h-2.5 w-2.5 flex-shrink-0">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-70" />
                  <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-400" />
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-black uppercase leading-tight tracking-[0.06em] text-emerald-300 drop-shadow-[0_0_10px_rgba(52,211,153,0.32)] sm:text-base">Acompanhamento ao vivo</p>
                </div>
              </div>
              <button
                onClick={handleRefresh}
                disabled={statusQuery.isFetching}
                className="flex flex-shrink-0 items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-[10px] font-semibold text-white/45 transition-colors hover:bg-white/10 hover:text-white/80 disabled:opacity-40"
                title="Sincronizar agora"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${statusQuery.isFetching ? 'animate-spin' : ''}`} />
                Agora
              </button>
            </div>

            {/* === JORNADA VERTICAL DO PEDIDO === */}
            {(() => {
              if (statusFlowForOrderQuery.isLoading) return <p className="text-xs text-white/50">Carregando sequencia do pedido...</p>;
              if (statusFlowForOrderQuery.isError) return <p className="text-xs text-amber-200">Nao foi possivel carregar as etapas. O status atual do pedido permanece acima.</p>;
              const customFlow = statusFlowForOrderQuery.data && statusFlowForOrderQuery.data.isDefault !== 1;
              const productFlowKeys = customFlow ? (statusFlowForOrderQuery.data?.statusKeys ?? []) : [];
              if (customFlow && unavailableFlowKeys(productFlowKeys, dynamicStatuses).length > 0) {
                return <p className="rounded-xl border border-amber-400/20 bg-amber-500/5 p-3 text-sm text-amber-100">As etapas deste servico estao em revisao. O status atual do seu pedido continua disponivel acima.</p>;
              }
              const globalStatuses = globalActiveStatuses(dynamicStatuses).filter(status => status.key !== 'cancelado');
              const allowedGlobal = new Set(globalStatuses.map(status => status.key));
              const configuredKeys = customFlow
                ? productFlowKeys
                : (globalProgressSequenceQuery.data?.enabled
                  ? (globalProgressSequenceQuery.data.keys ?? [])
                  : (progressConfigPublicQuery?.data ?? [])).filter((key: string) => allowedGlobal.has(key));

              // Status alternativos funcionam tanto em sequências personalizadas
              // quanto no Padrão H2 global.
              const rawAlternativeRules = (customFlow
                ? (statusFlowForOrderQuery.data?.alternativeRules ?? [])
                : (globalProgressSequenceQuery.data?.alternativeRules ?? [])) as Array<{ primaryKey: string; alternativeKey: string }>;

              // Defesa adicional no cliente: nunca aceita cadeia de alternativas,
              // mesmo se houver cache antigo durante a atualização do backend.
              const rawPrimaryKeys = new Set(rawAlternativeRules.map(rule => rule.primaryKey));
              const alternativeRules = rawAlternativeRules.filter(rule => !rawPrimaryKeys.has(rule.alternativeKey));

              const alternativesByPrimary = new Map<string, string[]>();
              const alternativeKeys = new Set<string>();
              for (const rule of alternativeRules) {
                if (!alternativesByPrimary.has(rule.primaryKey)) alternativesByPrimary.set(rule.primaryKey, []);
                alternativesByPrimary.get(rule.primaryKey)!.push(rule.alternativeKey);
                alternativeKeys.add(rule.alternativeKey);
              }

              const resolvedConfiguredKeys = configuredKeys.flatMap((key: string) => {
                if (alternativeKeys.has(key)) return [];
                const alternatives = alternativesByPrimary.get(key) ?? [];
                if (alternatives.length === 0) return [key];

                const groupKeys = new Set([key, ...alternatives]);
                const latestDecision = history.find((entry: any) => groupKeys.has(entry.status))?.status;
                return [latestDecision && groupKeys.has(latestDecision) ? latestDecision : key];
              });

              // A custom flow, even empty, never inherits unrelated global stages.
              const progressKeys = customFlow || resolvedConfiguredKeys.length > 0 ? resolvedConfiguredKeys : globalStatuses.map(status => status.key);
              const progressSteps = progressKeys
                .map((key: string) => dynamicStatuses.find((status: any) => status.key === key))
                .filter(Boolean);

              if (progressSteps.length === 0) return null;

              const keys = progressSteps.map((status: any) => status.key);
              // Visibility only affects the client rendering. Retain original stages for operational progress.
              const presentation = resolveStatusVisibility(keys, latestStatus, statusVisibilityQuery.data);
              const exactCurrentIdx = findProgressStatusIndex(keys, latestStatus);
              const progressPosition = resolveProgressPosition({
                progressKeys: keys,
                latestStatus,
                historyStatuses: history.map((entry: any) => entry.status),
              });
              const baseIdx = Math.max(0, Math.min(progressSteps.length - 1, progressPosition.currentIndex));
              const currentIdx = exactCurrentIdx >= 0 ? exactCurrentIdx : baseIdx;
              const nextVisibleKey = getNextVisibleStatusKey(keys,presentation.visibleKeys,currentIdx);
              const nextStep = nextVisibleKey ? progressSteps.find((step:any)=>step.key===nextVisibleKey) : null;
              const nextCfg = nextStep ? getStatusCfg(nextStep.key) : null;
              const totalSteps = progressSteps.length;
              const stageNumber = Math.min(totalSteps, Math.max(1, currentIdx + 1));
              const progressPercent = Math.round((stageNumber / totalSteps) * 100);
              const currentDescription = compactCurrentDescription(latestCfg.description, latestCfg.label);

              return (
                <div className="rounded-2xl border border-cyan-400/20 bg-[#101827] shadow-lg shadow-black/20">
                  <div className="p-3.5 sm:p-5">
                    {/* A single source of truth for the client's current status. */}
                    <section aria-label="Situação atual do pedido" className="rounded-xl border border-cyan-400/25 bg-cyan-500/[0.07] p-3.5 sm:p-4">
                      <div className="flex items-start gap-3">
                        <div className={"flex h-11 w-11 flex-shrink-0 items-center justify-center overflow-hidden rounded-xl border bg-black/20 " + latestCfg.border + " " + latestCfg.color}>
                          {latestCfg.icon}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-[11px] font-bold uppercase tracking-wider text-cyan-300">Situação atual</p>
                          <h2 className="mt-1 break-words text-lg font-bold leading-snug text-white sm:text-xl">{latestCfg.label}</h2>
                          <p className="mt-1 text-xs text-white/50">Atualizado em {formatDate(history[0].createdAt)}</p>
                        </div>
                      </div>
                      {currentDescription && (
                        <div className="mt-3 whitespace-pre-line break-words text-sm leading-relaxed text-white/75">
                          {renderTextWithLinks(currentDescription)}
                        </div>
                      )}
                      {currentNote && (
                        <div className="mt-3 rounded-lg border border-white/10 bg-white/5 p-3">
                          <p className="mb-1 text-xs font-semibold text-white/55">Observação do atendimento</p>
                          <p className="whitespace-pre-line break-words text-sm leading-relaxed text-white/85">{currentNote}</p>
                        </div>
                      )}

                      {/* Keep the future step small, and do not repeat its long description. */}
                      {presentation.showNextStep && !progressPosition.cancelled && nextStep && nextCfg && (
                        <div className="mt-4 flex items-start gap-2 border-t border-white/10 pt-3">
                          <ChevronRight className="mt-0.5 h-4 w-4 flex-shrink-0 text-cyan-300/80" />
                          <div className="min-w-0">
                            <p className="text-[11px] font-semibold uppercase tracking-wide text-white/55">O que vem depois</p>
                            <p className="mt-0.5 break-words text-sm font-semibold text-white/90">{nextCfg.label}</p>
                          </div>
                        </div>
                      )}
                    </section>

                    {progressPosition.cancelled && (
                      <div className="mt-3 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm font-medium text-red-300">Pedido cancelado. Não existem próximas etapas.</div>
                    )}

                    {presentation.showProgress && (
                      <div className="mt-3 rounded-xl border border-white/10 bg-white/[0.025] px-3 py-3">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-white/75">Andamento do pedido</span>
                          <span className="font-medium text-white/50">Etapa {stageNumber} de {totalSteps}</span>
                        </div>
                        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-label="Progresso do pedido" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progressPercent}>
                          <div className="h-full rounded-full bg-cyan-400 transition-all duration-500" style={{ width: progressPercent + "%" }} />
                        </div>
                      </div>
                    )}

                    {/* Native details: collapsed by default, resets when switching order/status. */}
                    {presentation.showTimeline && (
                      <details
                        key={String(registrationId) + ":" + String(selectedOrderIdx) + ":" + latestStatus}
                        className="group relative mt-3 overflow-hidden rounded-2xl border-2 border-lime-400 bg-[#071522] shadow-[0_0_0_1px_rgba(34,211,238,0.40),0_0_25px_rgba(34,211,238,0.22),0_0_30px_rgba(163,230,53,0.26)]"
                      >
                        <summary
                          className="relative isolate flex min-h-[96px] cursor-pointer flex-col justify-center gap-3 overflow-hidden px-4 py-4 text-white transition-[filter] duration-300 hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-4px] focus-visible:outline-cyan-300 [&::-webkit-details-marker]:hidden sm:min-h-[88px] sm:flex-row sm:items-center sm:gap-4 sm:px-5"
                          style={{ backgroundImage: "linear-gradient(115deg, #051523 0%, #0b2935 52%, #0b2b1d 100%)" }}
                        >
                          {/* Cyberpunk HUD: light scan grid, neon rails, and a subtle indicator pulse. */}
                          <span
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-0 opacity-75"
                            style={{ backgroundImage: "repeating-linear-gradient(125deg, transparent 0px, transparent 29px, rgba(125,211,252,0.055) 30px, transparent 31px)" }}
                          />
                          <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-lime-300 via-cyan-300 to-lime-300 shadow-[0_0_14px_rgba(34,211,238,0.75)]" />
                          <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] bg-gradient-to-r from-cyan-300 via-lime-300 to-cyan-300 shadow-[0_0_12px_rgba(163,230,53,0.65)]" />
                          <div className="relative z-10 flex w-full min-w-0 items-center gap-3 sm:flex-1">
                            <span className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-cyan-300/70 bg-cyan-400/10 text-lime-300 shadow-[0_0_16px_rgba(34,211,238,0.32)]">
                              <Zap className="h-6 w-6" fill="currentColor" strokeWidth={2.25} />
                              <span aria-hidden="true" className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full border border-[#051523] bg-lime-300 shadow-[0_0_10px_rgba(163,230,53,0.95)] motion-safe:animate-pulse" />
                            </span>
                            <div className="min-w-0 flex-1">
                              <span className="block text-[9px] font-bold uppercase tracking-[0.22em] text-cyan-200/80 sm:text-[10px]">
                                PAINEL DE ETAPAS
                              </span>
                              <span
                                className="block text-[16px] font-extrabold uppercase leading-snug tracking-[0.015em] text-white sm:text-[19px]"
                                style={{
                                  fontFamily: '"Orbitron", "Poppins", sans-serif',
                                  fontWeight: 800,
                                  textShadow: "0 0 10px rgba(34,211,238,0.30)",
                                }}
                              >
                                VER TODAS AS ETAPAS
                              </span>
                            </div>
                          </div>
                          <div className="relative z-10 flex w-full items-center justify-between gap-3 pl-14 sm:w-auto sm:shrink-0 sm:pl-0">
                            <span
                              className="whitespace-nowrap rounded-lg border border-cyan-300/75 bg-cyan-400/15 px-3 py-2 text-[12px] font-extrabold uppercase tracking-[0.025em] text-cyan-50 shadow-[0_0_15px_rgba(34,211,238,0.22)] sm:text-[13px]"
                              style={{ fontFamily: '"Orbitron", "Poppins", sans-serif', fontWeight: 800 }}
                            >
                              {presentation.visibleKeys.length} {presentation.visibleKeys.length === 1 ? "ETAPA" : "ETAPAS"}
                            </span>
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-lime-300/70 bg-lime-400/15 text-lime-200 shadow-[0_0_12px_rgba(163,230,53,0.25)]">
                              <ChevronRight className="h-5 w-5 transition-transform duration-300 group-open:rotate-90" strokeWidth={2.5} />
                            </span>
                          </div>
                        </summary>
                        <div className="divide-y divide-white/[0.07] border-t border-white/10 px-3 py-1">
                          {progressSteps.filter((step: any) => presentation.visibleKeys.includes(step.key)).map((step: any) => {
                            const idx = progressSteps.findIndex((item: any) => item.key === step.key);
                            const cfg = getStatusCfg(step.key);
                            const isDone = !progressPosition.cancelled && idx < currentIdx;
                            const isCurrent = !progressPosition.cancelled && idx === currentIdx;
                            const isNext = presentation.showNextStep && !progressPosition.cancelled && step.key === nextVisibleKey;
                            const stateLabel = isDone ? "Concluído" : isCurrent ? "Atual" : isNext ? "Próximo" : "Pendente";
                            return (
                              <div key={step.id ?? step.key} className="flex min-w-0 items-center gap-2.5 py-2.5">
                                <span aria-hidden="true" className={"flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full border text-[10px] font-bold " + (isDone ? "border-emerald-400/40 bg-emerald-400/10 text-emerald-300" : isCurrent ? "border-cyan-400/50 bg-cyan-400/15 text-cyan-200" : "border-white/15 bg-white/5 text-white/40")}>
                                  {isDone ? <Check className="h-3.5 w-3.5" /> : isCurrent ? <span className="h-2 w-2 rounded-full bg-current" /> : idx + 1}
                                </span>
                                <p className={"min-w-0 flex-1 break-words text-sm font-medium " + (isCurrent ? "text-cyan-200" : isDone ? "text-emerald-300" : "text-white/65")}>{cfg.label}</p>
                                <span className={"flex-shrink-0 whitespace-nowrap rounded-full px-2 py-1 text-[10px] font-medium " + (isDone ? "bg-emerald-400/10 text-emerald-300" : isCurrent ? "bg-cyan-400/10 text-cyan-200" : isNext ? "bg-violet-400/10 text-violet-200" : "bg-white/5 text-white/45")}>{stateLabel}</span>
                              </div>
                            );
                          })}
                        </div>
                      </details>
                    )}
                  </div>
                </div>
              );
            })()}

            {/* Previsão de Entrega — bloco destacado separado */}
            {deliveryEstimate && latestStatus !== 'entregue' && latestStatus !== 'pedido_entregue' && latestStatus !== 'cancelado' && (
              <div className="relative overflow-hidden rounded-2xl border-2 border-amber-400/60 bg-gradient-to-br from-amber-500/20 via-orange-500/10 to-amber-400/10 p-5 shadow-lg shadow-amber-500/10">
                {/* Brilho de fundo */}
                <div className="absolute inset-0 bg-gradient-to-r from-amber-400/5 to-orange-400/5 pointer-events-none" />
                <div className="relative flex items-center gap-4">
                  <div className="flex-shrink-0 w-12 h-12 rounded-xl bg-amber-400/20 border border-amber-400/40 flex items-center justify-center">
                    <Clock className="w-6 h-6 text-amber-400" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-bold text-amber-400 uppercase tracking-widest mb-0.5">⏰ Previsão de Entrega</p>
                    <p className="text-xl font-extrabold text-white leading-tight">{formatDate(new Date(deliveryEstimate))}</p>
                  </div>
                </div>
              </div>
            )}

            {/* Dados do pedido */}
            {orderInfo && (
              <div className="bg-[#12122a] rounded-2xl border border-white/10 p-5 space-y-3 min-w-0">
                <p className="text-xs text-white/50 font-medium uppercase tracking-wider">Detalhes do Pedido</p>
                <div className="space-y-2 min-w-0">
                  {clientNameQuery.data?.name && (
                    <div className="grid min-w-0 grid-cols-[96px_minmax(0,1fr)] items-start gap-2 text-sm">
                      <span className="min-w-0 leading-snug text-white/50">Nome</span>
                      <span className="min-w-0 whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-right leading-snug text-white font-medium">{clientNameQuery.data.name}</span>
                    </div>
                  )}
                  {orderInfo.orderNumber && (
                    <div className="grid min-w-0 grid-cols-[96px_minmax(0,1fr)] items-start gap-2 text-sm">
                      <span className="min-w-0 leading-snug text-white/50">Nº do Pedido</span>
                      <div className="flex min-w-0 items-start justify-end gap-2">
                        <span className="min-w-0 break-all text-right leading-snug text-white font-bold font-mono">#{orderInfo.orderNumber}</span>
                        <button
                          type="button"
                          onClick={() => handleCopyOrderNumber(orderInfo.orderNumber!)}
                          className="shrink-0 p-1 rounded-lg hover:bg-white/10 transition-colors text-white/40 hover:text-white/80"
                          title="Copiar número do pedido"
                        >
                          {copied ? <Check className="w-3.5 h-3.5 text-green-400" /> : <Copy className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    </div>
                  )}
                  {orderInfo.serviceName && (
                    <div className="grid min-w-0 grid-cols-[96px_minmax(0,1fr)] items-start gap-2 text-sm">
                      <span className="min-w-0 leading-snug text-white/50">Serviço</span>
                      <span className="min-w-0 whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-right leading-snug text-white font-medium">{orderInfo.serviceName}</span>
                    </div>
                  )}
                  {orderInfo.serviceOption && (
                    <div className="grid min-w-0 grid-cols-[96px_minmax(0,1fr)] items-start gap-2 text-sm">
                      <span className="min-w-0 leading-snug text-white/50">Opção</span>
                      <span className="min-w-0 whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-right leading-snug text-white font-medium">{orderInfo.serviceOption}</span>
                    </div>
                  )}
                  <div className="grid min-w-0 grid-cols-[96px_minmax(0,1fr)] items-start gap-2 text-sm">
                    <span className="min-w-0 leading-snug text-white/50">Telefone</span>
                    <span className="min-w-0 whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-right leading-snug text-white font-medium font-mono">{formatPhone(searchPhone)}</span>
                  </div>
                  {/* Respostas do formulário */}
                  {(() => {
                    const answersRaw = [...history].reverse().find(h => h.answers)?.answers;
                    if (!answersRaw) return null;
                    try {
                      const parsed = JSON.parse(answersRaw);
                      const entries: Array<{ question: string; answer: unknown }> = Array.isArray(parsed)
                        ? parsed.filter((a: any) => a.question && a.answer).map((a: any) => ({ question: String(a.question), answer: a.answer }))
                        : Object.entries(parsed).map(([q, a]) => ({ question: q, answer: a }));
                      if (!entries.length) return null;

                      // Agrupamento apenas visual: mantém cada pergunta e resposta original.
                      const answerGroups = [
                        { title: "Cadastro e histórico", items: [] as typeof entries },
                        { title: "Foto e orientações", items: [] as typeof entries },
                        { title: "Aparelho e veículo", items: [] as typeof entries },
                        { title: "Outras perguntas", items: [] as typeof entries },
                      ];
                      for (const entry of entries) {
                        const question = entry.question.toLocaleLowerCase("pt-BR");
                        const groupIndex = /aparelho|celular|android|iphone|veículo|veiculo|carro|placa/.test(question)
                          ? 2
                          : /barba|maquiagem|óculos|oculos|foto|perfil|agendamento/.test(question)
                            ? 1
                            : /conta|fake|quantas|cadastro|nome|histórico|historico/.test(question)
                              ? 0
                              : 3;
                        answerGroups[groupIndex].items.push(entry);
                      }

                      return (
                        <details
                          key={`primary-answers-${registrationId}-${selectedOrderIdx}`}
                          className="group mt-2 overflow-hidden rounded-xl border border-cyan-400/30 bg-[#0a2030]/70"
                        >
                          <summary className="flex min-h-[62px] cursor-pointer list-none items-center gap-3 px-3 py-3 transition-colors hover:bg-cyan-400/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300 [&::-webkit-details-marker]:hidden">
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-cyan-400/35 bg-cyan-400/10 text-cyan-300">
                              <FileCheck className="h-4.5 w-4.5" />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block text-[12px] font-black uppercase tracking-[0.07em] text-cyan-200">PERGUNTAS PRINCIPAIS</span>
                              <span className="block text-[11px] text-white/55">
                                {entries.length} {entries.length === 1 ? "resposta cadastrada" : "respostas cadastradas"} · Toque para visualizar
                              </span>
                            </span>
                            <ChevronRight className="h-5 w-5 shrink-0 text-cyan-300 transition-transform duration-200 group-open:rotate-90" />
                          </summary>
                          <div className="space-y-3 border-t border-cyan-400/20 px-3 py-3">
                            {answerGroups.filter(group => group.items.length > 0).map(group => (
                              <section key={group.title} className="min-w-0">
                                <div className="mb-2 flex items-center justify-between gap-2">
                                  <h4 className="text-[11px] font-extrabold uppercase tracking-wide text-white/75">{group.title}</h4>
                                  <span className="shrink-0 rounded-full bg-white/5 px-2 py-0.5 text-[10px] font-semibold text-white/50">
                                    {group.items.length}
                                  </span>
                                </div>
                                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                                  {group.items.map((entry, i) => (
                                    group.title === "Cadastro e histórico" && i === 0 ? (
                                      // The first question needs full-width text and an independent answer row on narrow screens.
                                      <article key={i} className="relative isolate min-w-0 overflow-hidden rounded-lg border border-cyan-400/20 bg-[#091929] px-3 py-3">
                                        <p className="block min-w-0 w-full whitespace-normal break-words [overflow-wrap:anywhere] text-[12px] leading-5 text-white/75">
                                          {entry.question}
                                        </p>
                                        <div className="mt-2 flex min-w-0 w-full flex-wrap items-center gap-2 border-t border-white/10 pt-2">
                                          <span className="shrink-0 text-[11px] font-medium text-white/50">Resposta</span>
                                          <span className="inline-block min-w-[2.5rem] max-w-full whitespace-normal break-words [overflow-wrap:anywhere] rounded-md bg-cyan-400/10 px-2 py-1 text-[12px] font-bold leading-5 text-cyan-100">
                                            {String(entry.answer)}
                                          </span>
                                        </div>
                                      </article>
                                    ) : (
                                      <div key={i} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-2 rounded-lg border border-white/[0.06] bg-black/20 px-2.5 py-2.5 sm:grid-cols-1 sm:gap-1">
                                        <span className="min-w-0 break-words text-[12px] leading-snug text-white/65">{entry.question}</span>
                                        <span className="max-w-[9rem] whitespace-pre-wrap break-words text-right text-[12px] font-bold leading-snug text-cyan-100 sm:max-w-none sm:text-left">{String(entry.answer)}</span>
                                      </div>
                                    )
                                  ))}
                                </div>
                              </section>
                            ))}
                          </div>
                        </details>
                      );
                    } catch { return null; }
                  })()}
                </div>
              </div>
            )}

            {/* === AGENDAMENTO DE ATENDIMENTO === */}
            {canAccess && currentTrackingSchedule && (
              <div className="space-y-3">
                {[currentTrackingSchedule].map((a) => {
                  const link = publicSiteUrl(`/agendar/${a.token}`);

                  // ── CONFIRMADO ──────────────────────────────────────────
                  if (a.status === "confirmed" && a.slotDate) {
                    const [y, m, d] = a.slotDate.split("-");
                    return (
                      <div key={a.id} className="rounded-2xl overflow-hidden border-2 border-green-500/60 shadow-lg shadow-green-900/30">
                        {/* Cabeçalho */}
                        <div className="bg-green-700/40 px-5 py-3 flex items-center gap-2 border-b border-green-500/30">
                          <CheckCircle2 className="w-5 h-5 text-green-400 flex-shrink-0" />
                          <div>
                            <p className="text-green-300 text-xs font-black uppercase tracking-widest">✅ Agendamento Confirmado</p>
                            {a.serviceName && <p className="text-white/60 text-xs">{a.serviceName}</p>}
                          </div>
                        </div>
                        {/* Data e hora em destaque */}
                        <div className="bg-gradient-to-br from-green-900/50 to-[#0d1f14] px-5 py-6 text-center">
                          <p className="text-white/50 text-xs uppercase tracking-wider mb-2">Seu atendimento está marcado para</p>
                          <p className="text-green-300 text-4xl font-black leading-none">{d}/{m}/{y}</p>
                          <p className="text-white text-2xl font-bold mt-1">às {a.slotTime}</p>
                          <p className="text-white/40 text-xs mt-4 leading-relaxed max-w-xs mx-auto">
                            O atendimento será feito pelo WhatsApp neste horário.<br />
                            Fique disponível — se não atender quando for chamado, será necessário reagendar.
                          </p>
                        </div>
                        {/* Ações */}
                        <div className="bg-green-900/20 px-4 pb-4 pt-3 flex flex-col gap-2">
                          <a
                            href={link}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-center justify-center gap-2 w-full py-3 rounded-xl bg-green-600/30 border border-green-500/40 text-green-200 text-sm font-semibold hover:bg-green-600/50 active:scale-[0.98] transition-all"
                          >
                            <Calendar className="w-4 h-4" /> Ver detalhes do agendamento
                          </a>
                          <a
                            href={link}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-center justify-center gap-2 w-full py-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs font-medium hover:bg-amber-500/20 active:scale-[0.98] transition-all"
                          >
                            ⚠️ Não poderei comparecer — autenticar e reagendar
                          </a>
                        </div>
                      </div>
                    );
                  }

                  // ── PENDENTE (escolher horário) ──────────────────────────
                  return (
                    <a
                      key={a.id}
                      href={link}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block rounded-2xl overflow-hidden border-2 border-fuchsia-500/70 shadow-lg shadow-fuchsia-900/30 hover:border-fuchsia-400 hover:shadow-fuchsia-800/40 active:scale-[0.98] transition-all"
                    >
                      <div className="bg-gradient-to-br from-fuchsia-900/60 to-purple-900/40 px-5 py-5 space-y-4">
                        <div className="flex items-start gap-3">
                          <div className="w-12 h-12 rounded-xl bg-fuchsia-500/20 border border-fuchsia-400/50 flex items-center justify-center flex-shrink-0">
                            <Calendar className="w-6 h-6 text-fuchsia-300 animate-pulse" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="text-fuchsia-200 text-[10px] font-black uppercase tracking-[0.18em]">Agendamento obrigatório</p>
                            <p className="text-white text-lg font-black leading-tight mt-1">FOTO DE PERFIL</p>
                            {a.serviceName && <p className="text-fuchsia-200/70 text-xs font-semibold mt-1">{a.serviceName}</p>}
                          </div>
                        </div>

                        <div className="rounded-xl border border-white/10 bg-black/20 p-3">
                          <p className="text-[10px] font-black uppercase tracking-wider text-fuchsia-200/70 mb-1.5">Para que serve este agendamento?</p>
                          <p className="text-xs leading-relaxed text-white/75">
                            Este agendamento é para realizar sua FOTO DE PERFIL com a equipe H2.
                            Escolha um horário em que você esteja disponível.
                          </p>
                        </div>

                        <div className="rounded-xl border border-amber-400/20 bg-amber-500/10 p-3">
                          <p className="text-[10px] font-black uppercase tracking-wider text-amber-300 mb-2">Antes de agendar</p>
                          <div className="space-y-1.5 text-xs leading-relaxed text-white/70">
                            <p>✓ Celular do procedimento em mãos.</p>
                            <p>✓ WhatsApp disponível.</p>
                            <p>✓ Aparelho e aplicativo preparados.</p>
                            <p>✓ Esteja disponível no horário escolhido.</p>
                          </div>
                        </div>

                        <div className="rounded-xl border border-red-400/20 bg-red-500/10 px-3 py-2.5">
                          <p className="text-xs font-semibold leading-relaxed text-red-200">
                            ⚠️ Se não estiver disponível no horário, será necessário reagendar.
                          </p>
                        </div>

                        <div className="w-full py-3.5 rounded-xl bg-fuchsia-600 hover:bg-fuchsia-500 text-white text-sm font-black flex items-center justify-center gap-2 transition-colors">
                          <Calendar className="w-5 h-5" /> ESCOLHER DATA E HORÁRIO
                        </div>
                        <p className="text-center text-[10px] text-white/40">Toque no botão acima para visualizar os horários disponíveis.</p>
                      </div>
                    </a>
                  );
                })}
              </div>
            )}

            {/* === FORMULÁRIO DINÂMICO DE ACOMPANHAMENTO (perguntas enviadas individualmente) === */}
            {canAccess && registrationId > 0 && (() => {
              const assignments = assignmentsQuery.data || [];
              // Perguntas pendentes (sem resposta no banco e não submetidas nesta sessão)
              const pendingAssignments = assignments.filter((a: any) => !a.answer && !submittedAssignmentIds.has(a.questionId));
              // Perguntas já respondidas (no banco)
              const answeredAssignments = assignments.filter((a: any) => !!a.answer);
              if (pendingAssignments.length === 0 && answeredAssignments.length === 0) return null;
              return (
                <div className="bg-[#0d1a2a] rounded-2xl border border-blue-500/30 p-5 space-y-4">
                  <p className="text-xs text-blue-400 font-semibold uppercase tracking-wider flex items-center gap-1.5">
                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8.228 9c.549-1.165 2.03-2 3.772-2 2.21 0 4 1.343 4 3 0 1.4-1.278 2.575-3.006 2.907-.542.104-.994.54-.994 1.093m0 3h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                    Perguntas para Você
                  </p>

                  {/* Perguntas pendentes */}
                  {pendingAssignments.map((a: any) => {
                    const opts: { label: string; color?: string }[] = (() => { try { return JSON.parse(a.questionOptions || '[]'); } catch { return []; } })();
                    const selected = trackingFormAnswers[a.questionId];
                    const isSubmitted = submittedAssignmentIds.has(a.questionId);
                    return (
                      <div key={a.id} className="space-y-3">
                        <p className="text-sm font-medium text-white">{a.questionText}</p>
                        <div className="flex flex-wrap gap-2">
                          {opts.map((opt, i) => (
                            <button
                              key={i}
                              onClick={() => !isSubmitted && setTrackingFormAnswers(prev => ({ ...prev, [a.questionId]: opt.label }))}
                              disabled={isSubmitted}
                              className={`px-4 py-2 rounded-full text-sm font-bold transition-all border-2 ${
                                selected === opt.label
                                  ? 'border-white text-white scale-105 shadow-lg'
                                  : 'border-transparent text-white/80 hover:scale-105'
                              } ${isSubmitted ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}
                              style={{ backgroundColor: selected === opt.label ? (opt.color || '#6b7280') : (opt.color || '#6b7280') + '55' }}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                        {!isSubmitted && (
                          <button
                            onClick={() => handleSubmitAssignmentAnswer(a.questionId)}
                            disabled={!selected || saveAssignmentAnswerMut.isPending}
                            className="w-full py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white rounded-xl text-sm font-medium transition-colors"
                          >
                            {saveAssignmentAnswerMut.isPending ? 'Enviando...' : 'Confirmar Resposta'}
                          </button>
                        )}
                        {isSubmitted && (
                          <p className="text-xs text-green-400 flex items-center gap-1">
                            <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" /></svg>
                            Resposta enviada: {selected}
                          </p>
                        )}
                      </div>
                    );
                  })}

                  {/* Respostas já enviadas (com opção de editar) */}
                  {answeredAssignments.length > 0 && (
                    <div className="space-y-3">
                      {pendingAssignments.length > 0 && <hr className="border-white/10" />}
                      {answeredAssignments.map((a: any) => {
                        const opts: { label: string; color?: string }[] = (() => { try { return JSON.parse(a.questionOptions || '[]'); } catch { return []; } })();
                        const isEditing = trackingFormAnswers[`edit_${a.questionId}`] !== undefined;
                        const editSelected = trackingFormAnswers[`edit_${a.questionId}`];
                        return (
                          <div key={a.id} className="space-y-2">
                            <p className="text-sm font-medium text-white/80">{a.questionText}</p>
                            {!isEditing ? (
                              <div className="flex items-center gap-2">
                                <span
                                  className="inline-block px-3 py-1.5 rounded-full text-sm font-bold"
                                  style={{ backgroundColor: (opts.find(o => o.label === a.answer)?.color || '#6b7280') + '33', color: opts.find(o => o.label === a.answer)?.color || '#9ca3af', border: `1px solid ${opts.find(o => o.label === a.answer)?.color || '#6b7280'}55` }}
                                >
                                  {a.answer}
                                </span>
                                <button
                                  onClick={() => setTrackingFormAnswers(prev => ({ ...prev, [`edit_${a.questionId}`]: a.answer }))}
                                  className="text-[11px] text-blue-400/70 hover:text-blue-400 underline transition-colors"
                                >
                                  Editar
                                </button>
                              </div>
                            ) : (
                              <div className="space-y-2">
                                <div className="flex flex-wrap gap-2">
                                  {opts.map((opt, i) => (
                                    <button
                                      key={i}
                                      onClick={() => setTrackingFormAnswers(prev => ({ ...prev, [`edit_${a.questionId}`]: opt.label }))}
                                      className={`px-4 py-2 rounded-full text-sm font-bold transition-all border-2 ${
                                        editSelected === opt.label
                                          ? 'border-white text-white scale-105 shadow-lg'
                                          : 'border-transparent text-white/80 hover:scale-105'
                                      } cursor-pointer`}
                                      style={{ backgroundColor: editSelected === opt.label ? (opt.color || '#6b7280') : (opt.color || '#6b7280') + '55' }}
                                    >
                                      {opt.label}
                                    </button>
                                  ))}
                                </div>
                                <div className="flex gap-2">
                                  <button
                                    onClick={async () => {
                                      if (!editSelected || editSelected === a.answer) {
                                        setTrackingFormAnswers(prev => { const n = { ...prev }; delete n[`edit_${a.questionId}`]; return n; });
                                        return;
                                      }
                                      await saveAssignmentAnswerMut.mutateAsync({ orderId: registrationId, questionId: a.questionId, answer: editSelected });
                                      setTrackingFormAnswers(prev => { const n = { ...prev }; delete n[`edit_${a.questionId}`]; return n; });
                                    }}
                                    disabled={!editSelected || saveAssignmentAnswerMut.isPending}
                                    className="flex-1 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white rounded-xl text-sm font-medium transition-colors"
                                  >
                                    {saveAssignmentAnswerMut.isPending ? 'Salvando...' : 'Salvar'}
                                  </button>
                                  <button
                                    onClick={() => setTrackingFormAnswers(prev => { const n = { ...prev }; delete n[`edit_${a.questionId}`]; return n; })}
                                    className="px-4 py-2 bg-white/5 hover:bg-white/10 text-white/60 rounded-xl text-sm transition-colors"
                                  >
                                    Cancelar
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Mensagem de cancelamento */}
            {latestStatus === 'cancelado' && (
              <div className="bg-red-500/10 rounded-2xl border border-red-500/30 p-5 text-center space-y-2">
                <div className="text-3xl">❌</div>
                <p className="text-red-400 font-bold">Pedido Cancelado</p>
                <p className="text-sm text-white/50">Este pedido foi cancelado. Entre em contato conosco se tiver dúvidas.</p>
              </div>
            )}



            {/* Orientações: condição adicional às verificações existentes de acesso. */}
            {!admMode && canAccess && pwdToken.length >= 32 && registrationId > 0 && Number(selectedOrderNumber) > 0 &&
              (latestStatus === 'entregue' || latestStatus === 'pedido_entregue') && (
                <DeliveredGuideTrackingPanel {...guideTracking}/>
              )}

            {deliveredStatusAccess && !guideComplete && (
              <section className="order-login-client bg-[#0e1f12] rounded-2xl border border-lime-500/40 p-5 space-y-3 text-center" aria-live="polite">
                <p className="text-xs font-semibold uppercase tracking-wider text-lime-400">🔒 Seus Dados de Acesso</p>
                <p className="text-sm font-bold text-lime-100">Acesso temporariamente bloqueado</p>
                <p className="text-xs leading-relaxed text-white/70">Conclua 100% das orientações obrigatórias para liberar os dados de acesso, respeitando a liberação do ADM.</p>
                {guideResult?.found && guideResult.total > guideResult.completed
                  ? <p className="text-xs text-lime-200">{guideResult.total-guideResult.completed} orientação(ões) restante(s).</p>
                  : <p className="text-xs text-white/50">{guideTracking.failed || guideResult ? "Não foi possível validar a conclusão. Confira as orientações ou fale com a equipe H2." : "Verificando as orientações..."}</p>}
              </section>
            )}

            {!admMode&&deliveredStatusAccess&&Number(selectedOrderNumber)>0&&reserveSummaryQuery.isSuccess&&reserveSummaryQuery.isFetchedAfterMount&&!reserveSummaryQuery.isPlaceholderData&&<OrderReserveCustomer summary={reserveSummaryQuery.data}/>}
            {/* === BLOCO LOGIN / ENTREGUE — visível somente após entrega e confirmação das orientações === */}
            {(latestStatus === 'entregue' || latestStatus === 'pedido_entregue') && canAccess && showPrimaryPanel && (
              <div className="order-login-client bg-[#0e1f12] rounded-2xl border border-lime-500/40 p-5 space-y-4">
                <p className="text-xs text-lime-400 font-semibold uppercase tracking-wider flex items-center gap-1.5">
                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 7a2 2 0 012 2m4 0a6 6 0 01-7.743 5.743L11 17H9v2H7v2H4a1 1 0 01-1-1v-2.586a1 1 0 01.293-.707l5.964-5.964A6 6 0 1121 9z" /></svg>
                  Seus Dados de Acesso
                </p>
                <p className="text-xs text-white/50">Você está recebendo seu login e senha. Assista o vídeo no final da página para saber como usar.</p>
                {loginDataQuery.isLoading ? (
                  <div className="flex items-center justify-center py-4">
                    <Loader2 className="w-5 h-5 animate-spin text-lime-400" />
                  </div>
                ) : primaryReleased && loginDataQuery.data ? (
                  <div className="order-login-fields-grid">
                    {(loginDataQuery.data as any).loginPhone && (
                      <div className="bg-black/30 rounded-xl p-3 flex items-center justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <p className="text-[10px] text-white/40 uppercase tracking-wider mb-0.5">LOGIN 1 — TELEFONE</p>
                          <p className="text-sm font-mono text-white font-semibold break-all">{(loginDataQuery.data as any).loginPhone}</p>
                        </div>
                        <button
                          onClick={() => copyField((loginDataQuery.data as any).loginPhone!, 'phone')}
                          className="flex-shrink-0 p-2 rounded-lg bg-lime-500/10 hover:bg-lime-500/20 border border-lime-500/30 text-lime-400 transition-colors"
                          title="Copiar telefone"
                        >
                          {copiedField === 'phone' ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                        </button>
                      </div>
                    )}
                    {loginDataQuery.data.loginEmail && (
                      <div className="bg-black/30 rounded-xl p-3 flex items-center justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <p className="text-[10px] text-white/40 uppercase tracking-wider mb-0.5">LOGIN 2 — E-MAIL</p>
                          <p className="text-sm font-mono text-white font-semibold break-all">{loginDataQuery.data.loginEmail}</p>
                        </div>
                        <button
                          onClick={() => copyField(loginDataQuery.data!.loginEmail!, 'email')}
                          className="flex-shrink-0 p-2 rounded-lg bg-lime-500/10 hover:bg-lime-500/20 border border-lime-500/30 text-lime-400 transition-colors"
                          title="Copiar login"
                        >
                          {copiedField === 'email' ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                        </button>
                      </div>
                    )}
                    {loginDataQuery.data.loginPassword && (
                      <div className="bg-black/30 rounded-xl p-3 flex items-center justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <p className="text-[10px] text-white/40 uppercase tracking-wider mb-0.5">SENHA PARA ENTRAR NO APP UBER</p>
                          <p className="text-sm font-mono text-white font-semibold break-all">{loginDataQuery.data.loginPassword}</p>
                          <p className="text-[10px] text-lime-400/70 mt-1">🔑 Use esta senha para entrar no app Uber</p>
                        </div>
                        <button
                          onClick={() => copyField(loginDataQuery.data!.loginPassword!, 'password')}
                          className="flex-shrink-0 p-2 rounded-lg bg-lime-500/10 hover:bg-lime-500/20 border border-lime-500/30 text-lime-400 transition-colors"
                          title="Copiar senha"
                        >
                          {copiedField === 'password' ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                        </button>
                      </div>
                    )}
                    {loginDataQuery.data.cnhCode && (
                      <div className="min-w-0 rounded-xl border border-lime-400/25 bg-black/30 p-3 flex items-center justify-between gap-3" data-login-field="cnh">
                        <div className="min-w-0 flex-1"><p className="text-[11px] text-lime-200/70 mb-1">Código de Habilitação CNH</p><p className="font-mono text-xl font-semibold tracking-widest text-white">{loginDataQuery.data.cnhCode}</p></div>
                        <button type="button" onClick={() => copyField(loginDataQuery.data!.cnhCode!, 'cnhcode')} title="Copiar código CNH" className="shrink-0 rounded-lg border border-lime-500/30 bg-lime-500/10 p-3 text-lime-300">{copiedField === 'cnhcode' ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}</button>
                      </div>
                    )}
                    {(loginDataQuery.data as any).emailLink && (
                      <details className="order-login-full rounded-xl border border-white/10"><summary className="cursor-pointer p-3 text-xs text-white/50">Acesso ao e-mail (registro anterior)</summary><div className="bg-black/30 rounded-xl p-3 flex items-center justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <p className="text-[10px] text-white/40 uppercase tracking-wider mb-0.5">Link de Acesso ao E-mail</p>
                          <p className="text-xs font-mono text-blue-300 break-all">{(loginDataQuery.data as any).emailLink}</p>
                        </div>
                        <div className="flex gap-2 flex-shrink-0">
                          <button
                            onClick={() => copyField((loginDataQuery.data as any).emailLink, 'emaillink')}
                            className="p-2 rounded-lg bg-lime-500/10 hover:bg-lime-500/20 border border-lime-500/30 text-lime-400 transition-colors"
                            title="Copiar link"
                          >
                            {copiedField === 'emaillink' ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                          </button>
                          <button
                            onClick={() => {
                              const url = (loginDataQuery.data as any).emailLink;
                              const finalUrl = url.startsWith('http') ? url : 'https://' + url;
                              window.open(finalUrl, '_blank', 'noopener,noreferrer');
                            }}
                            className="p-2 rounded-lg bg-blue-500/10 hover:bg-blue-500/20 border border-blue-500/30 text-blue-400 transition-colors"
                            title="Abrir e-mail em nova aba"
                          >
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" /></svg>
                          </button>
                        </div>
                      </div></details>
                    )}
                    {loginDataQuery.data.loginGroupLink && (
                      <div className="order-login-full flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-400/25 bg-emerald-500/5 p-3" data-login-field="group">
                        <div><p className="text-sm font-semibold text-emerald-100">Grupo do WhatsApp</p><p className="mt-1 text-xs text-white/50">Acesse pelo botão abaixo.</p></div>
                        <div className="flex flex-wrap gap-2">
                          {safeLoginLink(loginDataQuery.data.loginGroupLink) && <a href={safeLoginLink(loginDataQuery.data.loginGroupLink)!} target="_blank" rel="noopener noreferrer" className="rounded-lg bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white">Entrar no grupo</a>}
                          <button type="button" onClick={() => copyField(loginDataQuery.data!.loginGroupLink!, 'grouplink')} title="Copiar link do grupo" className="rounded-lg border border-emerald-400/30 px-3 py-2 text-emerald-200">{copiedField === 'grouplink' ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}</button>
                        </div>
                      </div>
                    )}
                    {(loginDataQuery.data as any).loginNotes && (
                      <div className="order-login-full bg-black/30 rounded-xl p-3" data-login-field="notes">
                        <p className="text-[10px] text-white/40 uppercase tracking-wider mb-1.5">📝 Instruções</p>
                        <p className="text-xs text-white/80 whitespace-pre-line leading-relaxed">{(loginDataQuery.data as any).loginNotes}</p>
                      </div>
                    )}
                    <div className="order-login-full space-y-3" data-login-field="authenticator">
                    {loginDataQuery.data.authCode && (
                      <div className="bg-black/30 rounded-xl p-3 flex items-center justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <p className="text-[10px] text-white/40 uppercase tracking-wider mb-0.5">CHAVE DO AUTENTICADOR</p>
                          <p className="text-sm font-mono text-white font-semibold break-all">{loginDataQuery.data.authCode}</p>
                        </div>
                        <button
                          onClick={() => copyField(loginDataQuery.data!.authCode!, 'authcode')}
                          className="flex-shrink-0 p-2 rounded-lg bg-lime-500/10 hover:bg-lime-500/20 border border-lime-500/30 text-lime-400 transition-colors"
                          title="Copiar chave do autenticador"
                        >
                          {copiedField === 'authcode' ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                        </button>
                      </div>
                    )}
                    {authenticatorCodeQuery.isSuccess && !authenticatorCodeQuery.isFetching && authenticatorSecondsLeft > 0 && authenticatorCodeQuery.data?.code && (
                      <div className="rounded-xl border border-cyan-400/35 bg-cyan-500/[0.07] p-3 flex items-center justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <p className="text-[10px] text-cyan-200/70 uppercase tracking-wider mb-1">CÓDIGO DO AUTENTICADOR</p>
                          <p className="font-mono text-2xl font-black tracking-[0.22em] text-white">
                            {authenticatorCodeQuery.data.code}
                          </p>
                          <p className="mt-1 text-[10px] text-cyan-200/70">
                            Novo código em {authenticatorSecondsLeft}s
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => copyField(authenticatorCodeQuery.data!.code!, 'totpcode')}
                          className="flex-shrink-0 p-3 rounded-lg bg-cyan-500/10 hover:bg-cyan-500/20 border border-cyan-400/30 text-cyan-300 transition-colors"
                          title="Copiar código de 6 dígitos"
                        >
                          {copiedField === 'totpcode' ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                        </button>
                      </div>
                    )}
                    {authenticatorQrQuery.isSuccess && !authenticatorQrQuery.isFetching && authenticatorQrQuery.data && (
                      <div className="rounded-xl border border-lime-400/35 bg-lime-500/[0.07] p-3 space-y-2.5">
                        <div className="flex items-start gap-2">
                          <QrCode className="w-4 h-4 text-lime-300 mt-0.5 flex-shrink-0" />
                          <div>
                            <p className="text-xs font-bold text-lime-200">QR CODE DO AUTENTICADOR</p>
                            <p className="text-[11px] text-lime-100/65">Use este QR somente para configurar o autenticador da sua conta.</p>
                          </div>
                        </div>
                        {authenticatorQrQuery.data ? (
                          <>
                            <div className="mx-auto w-fit max-w-full rounded-lg bg-white p-3 flex justify-center">
                              <img src={`data:${authenticatorQrQuery.data.mimeType};base64,${authenticatorQrQuery.data.data}`} alt="QR Code do autenticador" className="max-h-56 max-w-full object-contain" />
                            </div>
                            <div className="grid grid-cols-2 gap-2">
                              <button type="button" onClick={() => setQrExpanded(true)} className="rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-xs font-semibold text-white hover:bg-white/10"><Maximize2 className="inline w-3.5 h-3.5 mr-1" />Ampliar</button>
                              <button type="button" onClick={downloadAuthenticatorQr} className="rounded-lg border border-lime-400/35 bg-lime-500/15 px-3 py-2 text-xs font-semibold text-lime-100 hover:bg-lime-500/25"><Download className="inline w-3.5 h-3.5 mr-1" />Salvar imagem</button>
                            </div>
                          </>
                        ) : null}
                      </div>
                    )}
                    </div>
                    {!loginDataQuery.data.cnhCode && !loginDataQuery.data.loginPhone && !loginDataQuery.data.loginEmail && !loginDataQuery.data.loginPassword && !loginDataQuery.data.authCode && !(loginDataQuery.data as any).emailLink && !(loginDataQuery.data as any).loginGroupLink && !(loginDataQuery.data as any).loginNotes && !authenticatorCodeQuery.data?.code && !authenticatorQrQuery.data && (
                      <p className="text-xs text-white/40 text-center py-2">Aguarde — os dados serão disponibilizados em breve.</p>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-white/40 text-center py-2">Aguarde — os dados serão disponibilizados em breve.</p>
                )}
              </div>
            )}
            {primaryReleased && qrExpanded && authenticatorQrQuery.isSuccess && !authenticatorQrQuery.isFetching && authenticatorQrQuery.data && (
              <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/85 p-4" onClick={() => setQrExpanded(false)}>
                <div className="max-h-full max-w-full rounded-xl bg-white p-4 shadow-2xl" onClick={event => event.stopPropagation()}>
                  <img src={`data:${authenticatorQrQuery.data.mimeType};base64,${authenticatorQrQuery.data.data}`} alt="QR Code do autenticador ampliado" className="max-h-[78vh] max-w-[86vw] object-contain" />
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <button type="button" onClick={downloadAuthenticatorQr} className="rounded-lg bg-lime-600 px-3 py-2 text-xs font-bold text-white"><Download className="inline w-3.5 h-3.5 mr-1" />Salvar</button>
                    <button type="button" onClick={() => setQrExpanded(false)} className="rounded-lg bg-slate-800 px-3 py-2 text-xs font-bold text-white">Fechar</button>
                  </div>
                </div>
              </div>
            )}


            {/* Logins adicionais são independentes do Login 1 e só chegam aqui após liberação no servidor. */}
            {(latestStatus === 'entregue' || latestStatus === 'pedido_entregue') && canAccess &&
              visibility.additionalIds.length > 0 && (
              <div className="space-y-4">
                {releasedLoginsQuery.data!.filter(login => visibility.additionalIds.includes(login.id)).map(login => (
                  <div key={login.id} className="rounded-2xl border border-lime-500/40 bg-[#0e1f12] p-5 space-y-3">
                    <h3 className="text-base font-black text-lime-300">🔐 {login.label}</h3>
                    {([
                      ['Telefone', login.loginPhone],
                      ['E-mail', login.loginEmail],
                      ['Senha', login.loginPassword],
                      ['Código CNH', login.cnhCode],
                      ['Chave do autenticador', login.authCode],
                    ] as const).filter(([, value]) => !!value).map(([label, value]) => (
                      <div key={label} className="flex items-center justify-between gap-3 rounded-xl bg-black/30 p-3">
                        <div className="min-w-0 flex-1">
                          <p className="text-[10px] font-semibold uppercase text-white/45">{label}</p>
                          <p className="break-all font-mono text-sm text-white">{value}</p>
                        </div>
                        <button type="button" onClick={() => copyField(value!, String(login.id) + label)}
                          className="rounded-lg border border-lime-500/30 bg-lime-500/10 p-2 text-lime-300"
                          title={'Copiar ' + label}>
                          {copiedField === String(login.id) + label ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                        </button>
                      </div>
                    ))}
                    {login.authenticatorCode && (
                      <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 p-3">
                        <p className="text-[10px] uppercase text-cyan-200/70">Código atual do autenticador</p>
                        <p className="font-mono text-2xl font-black tracking-widest text-white">{login.authenticatorCode}</p>
                        <p className="mt-1 text-xs text-cyan-200/70">Atualiza automaticamente</p>
                      </div>
                    )}
                    {login.hasAuthenticatorQr && (
                      <button type="button" onClick={() => setAdditionalQrId(login.id)}
                        className="w-full rounded-lg border border-lime-400/30 bg-lime-500/10 px-3 py-2 text-sm font-bold text-lime-200">
                        <QrCode className="mr-2 inline h-4 w-4" />Visualizar QR do autenticador
                      </button>
                    )}
                    {login.emailLink && safeLoginLink(login.emailLink) && (
                      <a href={safeLoginLink(login.emailLink)!} target="_blank" rel="noopener noreferrer"
                        className="block rounded-lg border border-white/15 p-3 text-center text-sm text-blue-300">
                        Abrir acesso ao e-mail
                      </a>
                    )}
                    {login.loginGroupLink && safeLoginLink(login.loginGroupLink) && (
                      <a href={safeLoginLink(login.loginGroupLink)!} target="_blank" rel="noopener noreferrer"
                        className="block rounded-lg border border-green-500/30 p-3 text-center text-sm text-green-300">
                        Entrar no grupo do WhatsApp
                      </a>
                    )}
                    {login.loginNotes && <p className="whitespace-pre-line rounded-xl bg-black/30 p-3 text-sm text-white/80">{login.loginNotes}</p>}
                  </div>
                ))}
              </div>
            )}
            {additionalQrAllowed && (
              <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/85 p-4"
                onClick={() => setAdditionalQrId(null)}>
                <div className="w-full max-w-sm rounded-xl bg-zinc-900 p-4 text-center"
                  onClick={event => event.stopPropagation()}>
                  <h3 className="mb-3 text-sm font-bold text-white">QR do autenticador</h3>
                  {additionalQrQuery.isFetching ? <Loader2 className="mx-auto h-6 w-6 animate-spin text-lime-400" /> :
                    additionalQrQuery.isSuccess && additionalQrQuery.data ? (
                      <img src={`data:${additionalQrQuery.data.mimeType};base64,${additionalQrQuery.data.data}`}
                        alt="QR do autenticador" className="mx-auto max-h-72 max-w-full rounded-lg bg-white p-3" />
                    ) : <p className="text-xs text-zinc-400">QR não disponível.</p>}
                  <button type="button" onClick={() => setAdditionalQrId(null)}
                    className="mt-4 w-full rounded-lg bg-zinc-700 px-4 py-2 text-sm font-bold text-white">Fechar</button>
                </div>
              </div>
            )}
            {/* Alerta de Documentos Pendentes solicitados pelo admin */}
            {canAccess && pendingDocReqQuery.data && pendingDocReqQuery.data.length > 0 && (
              <div className="bg-[#1a1200] rounded-2xl border border-amber-500/50 p-5 space-y-3">
                <div className="flex items-center gap-2">
                  <span className="text-xl">⚠️</span>
                  <div>
                    <p className="text-sm font-bold text-amber-400">Documento(s) Pendente(s)</p>
                    <p className="text-xs text-amber-300/70">O administrador precisa que você reenvie um ou mais documentos.</p>
                  </div>
                </div>
                {pendingDocReqQuery.data.map(req => (
                  <div key={req.id} className="rounded-xl border border-amber-500/30 overflow-hidden">
                    {/* Nome do documento — estilo badge/botão */}
                    {(req as any).docLabel && (
                      <div className="bg-amber-500 px-4 py-2 flex items-center gap-2">
                        <svg className="w-4 h-4 text-black flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
                        <span className="text-sm font-bold text-black tracking-wide">{(req as any).docLabel}</span>
                      </div>
                    )}
                    {/* Observação — estilo card */}
                    <div className="bg-[#1a1000] px-4 py-3">
                      <p className="text-[11px] font-semibold text-amber-400/70 uppercase tracking-wider mb-1">Observação</p>
                      <p className="text-sm text-white/85 leading-relaxed">{req.message}</p>
                    </div>
                    {/* Ação de envio */}
                    <div className="bg-[#120e00] px-4 py-3">
                      {answeringDocReqId === req.id ? (
                        <div className="space-y-2">
                          <label className={`flex items-center justify-center gap-2 w-full py-3 rounded-xl border-2 border-dashed cursor-pointer transition-colors ${
                            uploadingDocReq ? 'border-amber-500/20 text-white/30 cursor-not-allowed' : 'border-amber-500/40 text-amber-400 hover:bg-amber-500/5'
                          }`}>
                            {uploadingDocReq ? (
                              <><div className="animate-spin rounded-full h-4 w-4 border-t-2 border-amber-400" /><span className="text-xs">Enviando...</span></>
                            ) : pendingDocReqFile ? (
                              <><span className="text-xs text-amber-300">✓ {pendingDocReqFile.name}</span><span className="text-xs text-amber-400/60 ml-1">(trocar)</span></>
                            ) : (
                              <><svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" /></svg><span className="text-xs font-medium">Selecionar arquivo (imagem ou PDF)</span></>
                            )}
                            <input
                              type="file"
                              accept="image/*,application/pdf"
                              className="hidden"
                              disabled={uploadingDocReq}
                              onChange={e => {
                                const f = e.target.files?.[0];
                                if (f) setPendingDocReqFile(f);
                              }}
                            />
                          </label>
                          <div className="flex gap-2">
                            <button
                              onClick={() => handleDocReqUpload(req)}
                              disabled={!pendingDocReqFile || uploadingDocReq}
                              className="flex-1 py-2.5 bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-black text-sm font-bold rounded-lg transition-colors"
                            >
                              {uploadingDocReq ? 'Enviando...' : 'Enviar Documento'}
                            </button>
                            <button
                              onClick={() => { setAnsweringDocReqId(null); setPendingDocReqFile(null); setPendingDocReqLabel(''); }}
                              className="px-4 py-2 border border-amber-500/30 text-amber-400 text-xs rounded-lg hover:bg-amber-500/10 transition-colors"
                            >
                              Cancelar
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          onClick={() => { setAnsweringDocReqId(req.id); setPendingDocReqFile(null); setPendingDocReqLabel(''); }}
                          className="w-full py-3 bg-amber-500 hover:bg-amber-400 text-black text-sm font-bold rounded-lg transition-colors"
                        >
                          Enviar Documento
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Vídeos globais configurados pelo ADM — independentes do pedido */}
            {globalVideosQuery.data && globalVideosQuery.data.length > 0 && (
              <div className="rounded-2xl border border-purple-500/30 bg-gradient-to-br from-purple-950/35 to-[#12122a] p-5">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-purple-300">
                    <span>🎬</span>
                    Vídeos e Orientações H2
                  </p>
                  <span className="rounded-full border border-purple-400/25 bg-purple-500/10 px-2 py-0.5 text-[9px] font-bold text-purple-300">GLOBAL</span>
                </div>
                <div className="space-y-3">
                  {globalVideosQuery.data.map((video: any) => (
                    <div key={video.id} className="overflow-hidden rounded-xl border border-purple-500/20 bg-black/20">
                      <div className="p-3">
                        <p className="text-sm font-bold text-white">{video.title}</p>
                        {video.description && (
                          <p className="mt-1.5 whitespace-pre-line text-xs leading-relaxed text-purple-100/70">{video.description}</p>
                        )}
                      </div>
                      <GlobalVideoPreview url={video.url} title={video.title} />
                      <a
                        href={video.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex w-full items-center justify-center gap-2 border-t border-purple-500/20 bg-purple-600/20 py-3 text-sm font-bold text-purple-200 transition-colors hover:bg-purple-600/30"
                      >
                        <span>▶</span>
                        Assistir Vídeo
                      </a>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Documentos enviados pelo admin */}
            {adminFilesQuery.data && adminFilesQuery.data.length > 0 && (
              <div className="bg-[#12122a] rounded-2xl border border-emerald-500/30 p-5">
                <div className="flex items-center justify-between mb-3">
                  <p className="text-xs text-emerald-400 font-semibold uppercase tracking-wider flex items-center gap-1.5">
                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
                    Documentos para Você
                  </p>
                  {adminFilesQuery.data.filter(f => !readDocs.has(f.id)).length > 0 && (
                    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-400 text-black leading-none animate-pulse">
                      {adminFilesQuery.data.filter(f => !readDocs.has(f.id)).length} novo{adminFilesQuery.data.filter(f => !readDocs.has(f.id)).length > 1 ? 's' : ''}
                    </span>
                  )}
                </div>
                <div className="space-y-2">
                  {adminFilesQuery.data.map(f => {
                    const isPdf = f.mimeType.includes('pdf');
                    const isImg = f.mimeType.startsWith('image/');
                    const isVid = f.mimeType.startsWith('video/');
                    const isExternalVideo = f.mimeType === 'video/external';
                    const isNew = !readDocs.has(f.id);
                    if (isVid) {
                      const ytMatch = f.fileUrl.match(/(?:youtube\.com\/(?:watch\?v=|embed\/)|youtu\.be\/|youtube\.com\/shorts\/)+([\w-]{11})/);
                      const ytId = ytMatch?.[1];
                      return (
                        <div
                          key={f.id}
                          onClick={() => markDocAsRead(f.id)}
                          className={`rounded-xl border overflow-hidden transition-colors ${
                            isNew
                              ? 'border-emerald-400/50'
                              : 'border-emerald-500/20'
                          }`}
                        >
                          <div className={`flex items-center gap-2 px-3 py-2 ${
                            isNew ? 'bg-emerald-500/10' : 'bg-emerald-500/5'
                          }`}>
                            <span className="text-lg">🎬</span>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2">
                                <p className="text-sm font-medium text-white truncate">{f.label}</p>
                                {isNew && (
                                  <span className="flex-shrink-0 inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-400 text-black leading-none animate-pulse">
                                    NOVO
                                  </span>
                                )}
                              </div>
                              <p className="text-xs text-emerald-400/70">Vídeo</p>
                            </div>
                          </div>
                          {isExternalVideo ? (
                            ytId ? (
                              <div className="relative w-full" style={{ paddingTop: '56.25%' }}>
                                <iframe
                                  src={`https://www.youtube.com/embed/${ytId}`}
                                  title={f.label}
                                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                                  allowFullScreen
                                  className="absolute inset-0 w-full h-full"
                                  style={{ border: 'none' }}
                                />
                              </div>
                            ) : (
                              <a
                                href={f.fileUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex items-center justify-center gap-2 w-full py-5 bg-purple-600/20 hover:bg-purple-600/30 text-purple-300 text-sm font-semibold transition-colors"
                              >
                                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z" /><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                                Assistir Vídeo
                              </a>
                            )
                          ) : (
                            <video
                              src={f.fileUrl}
                              controls
                              playsInline
                              controlsList="nodownload"
                              onContextMenu={e => e.preventDefault()}
                              className="w-full bg-black"
                              style={{ display: 'block', userSelect: 'none', WebkitUserSelect: 'none', maxHeight: '70vh' }}
                            />
                          )}
                        </div>
                      );
                    }
                    return (
                      <a
                        key={f.id}
                        href={f.fileUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => markDocAsRead(f.id)}
                        className={`flex items-center gap-3 p-3 rounded-xl border transition-colors ${
                          isNew
                            ? 'bg-emerald-500/10 border-emerald-400/50 hover:bg-emerald-500/15'
                            : 'bg-emerald-500/5 border-emerald-500/20 hover:bg-emerald-500/10'
                        }`}
                      >
                        <span className="text-2xl flex-shrink-0">{isPdf ? '📄' : isImg ? '🖼️' : '📎'}</span>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2">
                            <p className="text-sm font-medium text-white truncate">{f.label}</p>
                            {isNew && (
                              <span className="flex-shrink-0 inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-400 text-black leading-none animate-pulse">
                                NOVO
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-emerald-400/70">{isPdf ? 'PDF' : isImg ? 'Imagem' : 'Arquivo'} — Toque para abrir</p>
                        </div>
                        <svg className="w-4 h-4 text-emerald-400 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" /></svg>
                      </a>
                    );
                  })}
                </div>
              </div>
            )}


          </>
        )}
      </div>
    </div>
  );
}
