import { encodeWhatsappMessage } from "@shared/whatsappMessageText";
import { useState, useEffect } from 'react';
import { LoansTab } from './LoansTab';
import { GastosLoginPage } from './GastosLoginPage';
import { trpc } from '@/lib/trpc';
import { PostLoginReferralManifest } from '@/components/PostLoginReferralManifest';
import { useLocation } from 'wouter';
import { LOAN_WALLPAPER_OPACITY } from '@shared/loanCustomerPresentation';
import { Wallet, ShieldCheck, LogOut } from 'lucide-react';

const TOKEN_KEY = 'gastos_token';
const CLIENT_ID_KEY = 'gastos_clientId';
const CLIENT_NAME_KEY = 'gastos_clientName';

function AcessoNegado({ routeLabel, reason }: { routeLabel: string; reason?: string | null }) {
  const { data: settings } = trpc.settings.getAll.useQuery();
  const rawNumber = settings?.whatsapp_number || '5511978307371';
  const adminNumber = rawNumber.replace(/\D/g, '');
  const msg = encodeWhatsappMessage(`Olá! Gostaria de solicitar acesso à área de ${routeLabel}. Meu cadastro já está feito.`);
  const href = `https://wa.me/${adminNumber}?text=${msg}`;
  return (
    <div className="min-h-screen bg-gradient-to-br from-[#070a16] via-[#0a0f22] to-[#070a16] flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-card/80 border border-red-500/30 rounded-2xl p-8 text-center space-y-4">
        <div className="w-16 h-16 bg-red-500/15 border border-red-500/30 rounded-full flex items-center justify-center mx-auto"><span className="text-3xl">🔒</span></div>
        <p className="text-xs font-black uppercase tracking-[0.18em] text-red-400">Aviso do sistema</p>
        <h2 className="text-xl font-bold text-red-200">Acesso temporariamente suspenso</h2>
        <p className="text-sm text-muted-foreground">O sistema informa que seu acesso à área de <strong className="text-foreground">{routeLabel}</strong> está desativado no momento.</p>
        <div className="rounded-xl border border-red-400/25 bg-red-950/20 p-3 text-left">
          <p className="text-[11px] font-black uppercase tracking-wide text-red-300">Motivo informado</p>
          <p className="mt-1 text-sm leading-5 text-foreground">{reason || 'Acesso ainda não liberado para esta área.'}</p>
        </div>
        <a href={href} target="_blank" rel="noopener noreferrer" className="flex items-center justify-center gap-2 w-full h-12 rounded-xl font-semibold text-white bg-[#25D366] hover:bg-[#1ebe5d] transition-colors">💬 Solicitar liberação pelo WhatsApp</a>
        <a href="https://h2colombiano.com/" className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-cyan-400/40 bg-cyan-400/10 px-4 py-3 text-center text-sm font-bold text-cyan-200 transition-colors hover:bg-cyan-400/20">← VOLTAR AO SITE</a>
      </div>
    </div>
  );
}

export function EmprestimoPage() {
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [clientName, setClientName] = useState<string | null>(null);
  const [requiredProfilePhone, setRequiredProfilePhone] = useState<string>('');
  const [manifestCompleted, setManifestCompleted] = useState(false);
  const [, navigate] = useLocation();

  // cp_token é a sessão oficial. Empréstimos usa gastos_token apenas como legado/fallback.
  const [savedToken] = useState<string>(() => localStorage.getItem('cp_token') || localStorage.getItem(TOKEN_KEY) || '');
  const [isLoading, setIsLoading] = useState<boolean>(() => !!(localStorage.getItem('cp_token') || localStorage.getItem(TOKEN_KEY)));

  const logoutMutation = trpc.spreadsheet.logout.useMutation();
  const sessionQuery = trpc.customerPassword.checkSession.useQuery(
    { token: savedToken },
    { enabled: !!savedToken && !isLoggedIn, retry: 2, refetchOnWindowFocus: false, refetchOnReconnect: true },
  );
  const metadataQuery = trpc.spreadsheet.verifySession.useQuery(
    { token: savedToken },
    { enabled: !!savedToken && !!sessionQuery.data?.valid, retry: 1, refetchOnWindowFocus: false, refetchOnReconnect: true },
  );
  const routeAccessQuery = trpc.spreadsheet.checkRouteAccess.useQuery(
    { token: token || '', route: 'emprestimo' },
    { enabled: !!token && isLoggedIn, retry: 1, refetchOnWindowFocus: true, refetchInterval: 60000 },
  );

  useEffect(() => {
    if (!savedToken) { setIsLoading(false); return; }
    if (sessionQuery.isLoading) return;

    if (sessionQuery.data?.valid) {
      const phone = sessionQuery.data.phone || '';
      if (sessionQuery.data.profileUpdateRequired) {
        localStorage.setItem('customer_update_token', savedToken);
        if (phone) localStorage.setItem('customer_update_phone_hint', phone);
        setRequiredProfilePhone(phone);
        setManifestCompleted(false);
        setIsLoading(false);
        navigate('/atualizarcadastro');
        return;
      }

      localStorage.setItem('cp_token', savedToken);
      localStorage.setItem(TOKEN_KEY, savedToken);
      setToken(savedToken);
      const name = metadataQuery.data?.clientName ?? localStorage.getItem(CLIENT_NAME_KEY);
      setClientName(name || null);
      if (metadataQuery.data?.clientId != null) localStorage.setItem(CLIENT_ID_KEY, String(metadataQuery.data.clientId));
      if (metadataQuery.data?.clientName) localStorage.setItem(CLIENT_NAME_KEY, metadataQuery.data.clientName);
      setIsLoggedIn(true);
      setIsLoading(false);
      return;
    }

    if (sessionQuery.isError) {
      // Falha técnica não deve voltar o cliente para a tela de login.
      setToken(savedToken);
      setClientName(localStorage.getItem(CLIENT_NAME_KEY));
      setIsLoggedIn(true);
      setIsLoading(false);
      return;
    }

    if (sessionQuery.isSuccess && !sessionQuery.data?.valid) {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem('cp_token');
      localStorage.removeItem(CLIENT_ID_KEY);
      localStorage.removeItem(CLIENT_NAME_KEY);
      setManifestCompleted(false);
      setIsLoggedIn(false);
      setIsLoading(false);
    }
  }, [savedToken, sessionQuery.isLoading, sessionQuery.isError, sessionQuery.isSuccess, sessionQuery.data, metadataQuery.data, navigate]);

  const handleLoginSuccess = (newToken: string, newClientId: number, newClientName: string) => {
    localStorage.setItem('cp_token', newToken);
    localStorage.setItem(TOKEN_KEY, newToken);
    localStorage.setItem(CLIENT_ID_KEY, String(newClientId));
    localStorage.setItem(CLIENT_NAME_KEY, newClientName);
    setRequiredProfilePhone('');
    setToken(newToken);
    setClientName(newClientName);
    setManifestCompleted(false);
    setIsLoggedIn(true);
  };

  const handleLogout = () => {
    const current = localStorage.getItem('cp_token') || localStorage.getItem(TOKEN_KEY);
    if (current) logoutMutation.mutate({ token: current });
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem('cp_token');
    localStorage.removeItem('walk_online_entry_token');
    localStorage.removeItem(CLIENT_ID_KEY);
    localStorage.removeItem(CLIENT_NAME_KEY);
    setRequiredProfilePhone('');
    setToken(null);
    setClientName(null);
    setManifestCompleted(false);
    setIsLoggedIn(false);
  };

  if (isLoading) {
    return <div className="min-h-screen bg-gradient-to-br from-[#070a16] via-[#0a0f22] to-[#070a16] flex items-center justify-center"><div className="text-center"><div className="w-12 h-12 border-4 border-primary/30 border-t-primary rounded-full animate-spin mx-auto mb-4"></div><p className="text-foreground">Carregando...</p></div></div>;
  }

  if (!isLoggedIn) return <GastosLoginPage onLoginSuccess={handleLoginSuccess} sourceRoute="emprestimo" requiredProfilePhone={requiredProfilePhone || undefined} />;
  // Fail closed: never render protected customer data until the server confirms route permission.
  if (routeAccessQuery.isLoading || (routeAccessQuery.isFetching && !routeAccessQuery.data)) {
    return <div className="min-h-screen flex items-center justify-center text-foreground">Verificando autorização...</div>;
  }
  if (routeAccessQuery.isError || routeAccessQuery.data?.allowed !== true) {
    return <AcessoNegado routeLabel="Empréstimos" reason={(routeAccessQuery.data as any)?.restrictionReason || "Não foi possível confirmar sua autorização."} />;
  }
  if (!manifestCompleted) return <PostLoginReferralManifest token={token || ''} route="emprestimo" onComplete={() => setManifestCompleted(true)} />;

  return (
    <div className="relative isolate min-h-screen bg-[#080d1b] text-white" data-testid="loan-premium-page">
      <div aria-hidden="true" data-testid="loan-wallpaper" className="pointer-events-none fixed inset-0 -z-10 bg-center bg-no-repeat bg-cover" style={{backgroundImage:"url('/loan-wallpaper.webp')",opacity:LOAN_WALLPAPER_OPACITY}} />
      <main className="mx-auto w-full max-w-2xl space-y-4 px-3 py-5 sm:px-5 sm:py-6">
        <header className="flex min-w-0 items-center gap-3">
          <div className="grid h-12 w-12 shrink-0 place-items-center rounded-xl border border-violet-400/40 bg-[#2c2050]"><Wallet aria-hidden="true" className="h-6 w-6 text-violet-200" /></div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold tracking-wide text-violet-300">H2 COLOMBIANO</p>
            <h1 className="break-words text-xl font-black leading-tight text-white sm:text-2xl">Central de Empréstimos</h1>
          </div>
          <button type="button" onClick={handleLogout} className="flex min-h-11 shrink-0 items-center gap-1 rounded-lg px-2 text-sm text-slate-200 hover:bg-white/10" aria-label="Sair"><LogOut className="h-4 w-4" />Sair</button>
        </header>
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-slate-200">
          <p className="min-w-0 break-words">{clientName ? `Olá, ${clientName}` : "Olá!"}</p>
          <span className="flex items-center gap-1 text-xs text-emerald-300"><ShieldCheck className="h-4 w-4" />Área protegida</span>
        </div>
        <LoansTab token={token || ''} />
      </main>
    </div>
  );
}
