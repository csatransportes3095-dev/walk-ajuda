import { useEffect, useRef, useState } from "react";
import { Clock3, Copy, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { copyLoginText } from "@/components/OrderLoginCopyButton";
import { additionalAuthenticatorWindow } from "@shared/orderAdditionalAuthenticatorClock";

/** Mounted only for an expanded additional login with a saved key.
 * No main-order query, secret prop, DOM lookup or browser-generated TOTP.
 * A new mount after saving requires a fresh response for this exact card. */
export function OrderAdditionalAuthenticatorCode({ registrationId, id, loginTitle, disabled, onDelete }: {
  registrationId: number; id: number; loginTitle: string; disabled: boolean; onDelete: () => void;
}) {
  const [visible, setVisible] = useState(() => typeof document === "undefined" || !document.hidden);
  const [now, setNow] = useState(() => Date.now());
  const lastRefreshedExpiry = useRef<number | null>(null);
  const code = trpc.loginData.getAdditionalAuthenticatorCodeForAdmin.useQuery(
    { registrationId, id },
    {
      enabled: visible, staleTime: 0, gcTime: 0, retry: false,
      refetchOnMount: "always", refetchOnWindowFocus: "always",
      refetchInterval: visible ? 5000 : false, refetchIntervalInBackground: false,
    },
  );
  useEffect(() => {
    const visibility = () => { setNow(Date.now()); setVisible(!document.hidden); };
    document.addEventListener("visibilitychange", visibility);
    return () => document.removeEventListener("visibilitychange", visibility);
  }, []);
  useEffect(() => {
    if (!visible) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [visible]);
  // Preserve an unexpired code while polling; hide it on query errors and
  // never show an old cached result when this login is reopened after editing.
  const confirmed = visible && code.isFetchedAfterMount && !code.isPlaceholderData && !code.isError;
  const expiresAt = confirmed ? code.data?.expiresAt : undefined;
  const refetch = code.refetch;
  useEffect(() => {
    if (!visible || !expiresAt || lastRefreshedExpiry.current === expiresAt) return;
    const delay = Math.max(0, expiresAt - Date.now() + 120);
    if (delay > 31_120) return;
    const timer = window.setTimeout(() => {
      lastRefreshedExpiry.current = expiresAt;
      setNow(Date.now());
      void refetch();
    }, delay);
    return () => window.clearTimeout(timer);
  }, [visible, expiresAt, refetch]);
  const windowState = additionalAuthenticatorWindow(confirmed ? code.data : null, now);
  const liveCode = windowState.code;
  const copy = async () => {
    // Revalidate at the click, not at the last render tick.
    const current = additionalAuthenticatorWindow(confirmed && !document.hidden ? code.data : null, Date.now());
    if (!current.code) { toast.error("Código expirado. Aguarde a atualização."); return; }
    try {
      if (!await copyLoginText(current.code)) throw Error("clipboard_unavailable");
      toast.success("Código de " + loginTitle + " copiado.");
    } catch { toast.error("Não foi possível copiar o código."); }
  };
  const message = code.isError ? "Não foi possível consultar o código deste login." :
    windowState.status === "clock" ? "Confira a data e hora automáticas do aparelho." :
    confirmed && code.data === null ? "Chave inválida ou não disponível. Confira e salve a chave deste login." :
    "Atualizando código…";
  return (
    <div data-testid="additional-login-live-code" data-login-id={id} data-registration-id={registrationId}
      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-500/30 bg-slate-950/80 p-3">
      <div className="min-w-0">
        <p className="break-words text-sm font-black text-white">{loginTitle}</p>
        <p className="text-xs text-slate-300">Conta vinculada a este login · código exclusivo</p>
      </div>
      {liveCode ? (
        <div className="flex shrink-0 flex-col items-end gap-1">
          <button type="button" onClick={() => void copy()} aria-label={"Copiar código temporário de " + loginTitle}
            className="flex items-center gap-2 rounded-lg px-2 py-1 font-mono text-xl font-black tracking-[0.18em] text-cyan-100 hover:bg-cyan-400/10 focus-visible:outline focus-visible:outline-cyan-300">
            <span>{liveCode}</span><Copy className="h-4 w-4 text-red-300" aria-hidden="true" />
          </button>
          <span role="timer" aria-label={"Código de " + loginTitle + " troca em " + windowState.seconds + " segundos"}
            className={"inline-flex items-center gap-1 text-[11px] font-bold " + (windowState.seconds <= 5 ? "text-amber-300" : "text-cyan-300")}>
            <Clock3 className="h-3 w-3" aria-hidden="true" /> Troca em 00:{String(windowState.seconds).padStart(2, "0")}
          </span>
          <span className="h-1 w-32 max-w-full overflow-hidden rounded-full bg-slate-700/80" aria-hidden="true">
            <span className={"block h-full rounded-full transition-[width] duration-300 " + (windowState.seconds <= 5 ? "bg-amber-400" : "bg-cyan-400")} style={{ width: windowState.progress + "%" }} />
          </span>
        </div>
      ) : (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span role="status" className="text-xs text-amber-200">{message}</span>
          {visible && <button type="button" disabled={code.isFetching} onClick={() => void refetch()} aria-label={"Atualizar código de " + loginTitle}
            className="rounded-md border border-red-400/30 px-2 py-1 text-xs text-red-200 disabled:opacity-50">
            <RefreshCw className={"mr-1 inline h-3 w-3 " + (code.isFetching ? "animate-spin" : "")} aria-hidden="true" /> Atualizar
          </button>}
        </div>
      )}
      <button type="button" onClick={onDelete} disabled={disabled} aria-label={"Excluir autenticador de " + loginTitle} title="Excluir somente este autenticador" className="shrink-0 rounded-lg border border-red-500/30 bg-red-500/10 p-2 text-red-300 hover:bg-red-500/20 disabled:opacity-40"><Trash2 className="h-4 w-4" aria-hidden="true" /></button>
    </div>
  );
}
