import { useLocation } from "wouter";
import { trpc } from "@/lib/trpc";
import CartaoAuthPage from "./CartaoAuthPage";
import CartaoDashboardPage from "./CartaoDashboardPage";
import CartaoDetailPage from "./CartaoDetailPage";
import CartaoDespesasPage from "./CartaoDespesasPage";
import PWAInstallPrompt from "@/components/PWAInstallPrompt";
import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getQueryKey } from "@trpc/react-query";
import { CustomerOtpLogin, type CustomerOtpResult } from "@/components/CustomerOtpLogin";

function CartaoRoutes({ onLogout, onSessionLost }: { onLogout?: () => void; onSessionLost?: () => void } = {}) {
  const [location, navigate] = useLocation();
  // wouter retorna path relativo quando montado via Route /cartoes/:rest*
  // Usar window.location.pathname para obter o path absoluto real
  const fullPath = typeof window !== 'undefined' ? window.location.pathname : location;
  const { data: user, isLoading, isError } = trpc.cartoes.auth.me.useQuery(undefined, {
    retry: false,
    refetchOnWindowFocus: false,
  });

  if (isLoading) {
    return (
      <div style={{ minHeight: "100dvh", display: "flex", alignItems: "center", justifyContent: "center", background: "#6750A4" }}>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 12 }}>
          <div style={{ width: 32, height: 32, border: "3px solid rgba(255,255,255,0.3)", borderTopColor: "#fff", borderRadius: "50%", animation: "spin 0.8s linear infinite" }} />
          <p style={{ color: "rgba(255,255,255,0.6)", fontSize: 14 }}>Carregando...</p>
        </div>
      </div>
    );
  }

  if (onSessionLost && (isError || !user)) {
    return <AccessNotice message="Não foi possível confirmar a sessão dos cartões." retry={onSessionLost} />;
  }
  if (!user) {
    return <CartaoAuthPage />;
  }

  let page = <CartaoDashboardPage onLogout={onLogout} />;

  // Roteamento manual usando path absoluto
  if (fullPath === "/cartoes/despesas") {
    page = <CartaoDespesasPage />;
  } else {
    const cartaoMatch = fullPath.match(/^\/cartoes\/cartao\/(\d+)$/);
    if (cartaoMatch) {
      page = <CartaoDetailPage />;
    }
  }

  return (
    <>
      {page}
      {fullPath !== "/cartoes" && fullPath !== "/cartoes/" && <button
        type="button"
        onClick={() => navigate("/gastos")}
        aria-label="Voltar para Planilha de Gastos"
        style={{
          position: "fixed",
          top: 16,
          right: 72,
          zIndex: 9999,
          height: 40,
          padding: "0 13px",
          borderRadius: 12,
          border: "1px solid rgba(255,255,255,0.18)",
          background: "rgba(25,20,44,0.98)",
          color: "#ffffff",
          fontSize: 12,
          fontWeight: 800,
          lineHeight: 1,
          cursor: "pointer",
          boxShadow: "0 8px 24px rgba(0,0,0,0.45)",
          backdropFilter: "blur(12px)",
          WebkitBackdropFilter: "blur(12px)",
        }}
      >
        ← Planilha
      </button>}
    </>
  );
}

// This is only a local preference to respect voluntary module logout. It is
// never an authorization credential and never changes the central session.
const CARDS_SIGNED_OUT = "h2_cartoes_signed_out";
const readIdentity = () => ({
  token: localStorage.getItem("cp_token") || "",
  signedOut: localStorage.getItem(CARDS_SIGNED_OUT) === "1",
});
type Identity = ReturnType<typeof readIdentity>;
type Prepared = { token: string; attempt: number; state: "ready" | "expired" | "error"; message?: string };
type CardUser = { id: number; phone: string; name: string };
class BridgeError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}
function AccessNotice({ message, retry }: { message: string; retry?: () => void }) {
  return <div className="min-h-[40dvh] bg-slate-950 text-white flex flex-col gap-3 items-center justify-center px-5 py-8 text-center">
    {!retry && <div aria-hidden="true" className="h-7 w-7 animate-spin rounded-full border-2 border-slate-600 border-t-cyan-300" />}
    <p role={retry ? "alert" : "status"} className="text-sm">{message}</p>
    {retry && <button type="button" className="min-h-11 rounded-xl border border-cyan-400/60 px-5 py-2 font-semibold text-cyan-200" onClick={retry}>Tentar novamente</button>}
  </div>;
}

function CartaoOtpAccess() {
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const [identity, setIdentity] = useState(readIdentity);
  const [attempt, setAttempt] = useState(0);
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const flight = useRef<{ token: string; attempt: number; promise: Promise<CardUser> } | null>(null);
  const { token, signedOut } = identity;
  const session = trpc.customerPassword.checkSession.useQuery({ token }, {
    enabled: !!token && !signedOut, retry: 1, refetchOnMount: "always", refetchOnWindowFocus: false,
  });

  const clearCardCache = useCallback(async () => {
    const queryKey = getQueryKey(trpc.cartoes);
    await queryClient.cancelQueries({ queryKey });
    queryClient.removeQueries({ queryKey });
  }, [queryClient]);

  // A reload or account switch must not expose cached data from another card
  // account. A logout in another tab also stops automatic preparation.
  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== "cp_token" && event.key !== CARDS_SIGNED_OUT) return;
      setIdentity(readIdentity());
      setPrepared(null);
      setAttempt(previous => previous + 1);
    };
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, []);

  const prepareCards = useCallback((proof: string, generation: number) => {
    // Share the same in-flight promise during effect replays. Serialize
    // subsequent attempts in this mounted gate, rather than racing cookies.
    if (flight.current?.token === proof && flight.current.attempt === generation) return flight.current.promise;
    const previous = flight.current?.promise;
    const promise = (previous ? previous.catch(() => undefined) : Promise.resolve()).then(async () => {
      await clearCardCache();
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 15000);
      let data: any;
      try {
        const response = await fetch("/api/customer-session/cartoes", {
          method: "POST", credentials: "include", cache: "no-store",
          headers: { Authorization: "Bearer " + proof }, signal: controller.signal,
        });
        data = await response.json().catch(() => ({}));
        if (!response.ok) throw new BridgeError(data?.message || "Não foi possível acessar seus cartões.", response.status);
        if (data?.success !== true || !Number.isSafeInteger(Number(data?.user?.id)) || Number(data.user.id) <= 0)
          throw new Error("Não foi possível confirmar a conta dos cartões.");
      } finally {
        window.clearTimeout(timeout);
      }
      // Confirm the actual cookie issued by the server, not a cached identity
      // and never the central token alone. Keep the server's existing expiry.
      const user = await utils.client.cartoes.auth.me.query();
      if (!user || Number(user.id) !== Number(data.user.id))
        throw new Error("Não foi possível confirmar a sessão dos cartões.");
      return { id: Number(user.id), phone: String(user.phone), name: String(user.name) };
    });
    flight.current = { token: proof, attempt: generation, promise };
    return promise;
  }, [clearCardCache, utils.client]);

  const current = prepared?.token === token && prepared.attempt === attempt ? prepared : null;
  const validated = !signedOut && !!token && session.isSuccess && session.isFetchedAfterMount
    && !session.isFetching && session.data?.valid === true;

  useEffect(() => {
    if (!validated || current) return;
    let active = true;
    const stillCurrent = () => {
      const stored = readIdentity();
      return active && stored.token === token && !stored.signedOut;
    };
    void prepareCards(token, attempt).then(user => {
      if (!stillCurrent()) return;
      utils.cartoes.auth.me.setData(undefined, user);
      setPrepared({ token, attempt, state: "ready" });
    }).catch((error: unknown) => {
      if (!stillCurrent()) return;
      const expired = error instanceof BridgeError && error.status === 401;
      setPrepared({ token, attempt, state: expired ? "expired" : "error",
        message: error instanceof Error && error.name !== "AbortError" ? error.message : "Não foi possível preparar a sessão. Tente novamente." });
    });
    return () => { active = false; };
  }, [validated, current, token, attempt, prepareCards, utils]);

  const retryBridge = () => {
    setPrepared(null);
    setAttempt(previous => previous + 1);
  };
  const handleLogout = () => {
    // Called only after the existing server cookie logout succeeds.
    localStorage.setItem(CARDS_SIGNED_OUT, "1");
    setIdentity(readIdentity());
    setPrepared(null);
    setAttempt(previous => previous + 1);
    void clearCardCache();
  };
  const authenticate = async (value: CustomerOtpResult) => {
    const nextAttempt = attempt + 1;
    const user = await prepareCards(value.token, nextAttempt);
    // The OTP component also persists cp_token after this callback succeeds.
    // Do not persist a new token or lift voluntary logout if the bridge failed.
    localStorage.setItem("cp_token", value.token);
    localStorage.removeItem(CARDS_SIGNED_OUT);
    utils.cartoes.auth.me.setData(undefined, user);
    setPrepared({ token: value.token, attempt: nextAttempt, state: "ready" });
    setAttempt(nextAttempt);
    setIdentity(readIdentity());
  };

  if (signedOut || !token || current?.state === "expired")
    return <CustomerOtpLogin title="MEUS CARTÕES · H2 COLOMBIANO" onAuthenticated={authenticate} />;
  if (session.isError)
    return <AccessNotice message="Não foi possível verificar o acesso." retry={() => { void session.refetch(); }} />;
  if (!session.isFetchedAfterMount || session.isFetching || session.isPending)
    return <AccessNotice message="Verificando autenticação..." />;
  if (session.data?.valid !== true)
    return <CustomerOtpLogin title="MEUS CARTÕES · H2 COLOMBIANO" onAuthenticated={authenticate} />;
  if (current?.state === "error")
    return <AccessNotice message={current.message || "Não foi possível acessar seus cartões."} retry={retryBridge} />;
  if (current?.state !== "ready")
    return <AccessNotice message="Preparando acesso seguro..." />;
  return <><CartaoRoutes onLogout={handleLogout} onSessionLost={retryBridge} /><PWAInstallPrompt /></>;
}

export default function CartaoPage() {
  const mode = trpc.customerPassword.authMode.useQuery(undefined, { retry: 1 });
  if (mode.isPending) return <AccessNotice message="Verificando autenticação..." />;
  if (mode.isError) return <AccessNotice message="Não foi possível verificar o acesso." retry={() => { void mode.refetch(); }} />;
  if (mode.data?.passwordless) return <CartaoOtpAccess />;
  return <><CartaoRoutes /><PWAInstallPrompt /></>;
}
