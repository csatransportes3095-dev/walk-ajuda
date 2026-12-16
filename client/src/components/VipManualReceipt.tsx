import { useEffect, useRef, useState, type ReactNode } from "react";
import { CheckCircle2, FileUp, Loader2, LockKeyhole, RefreshCw } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import { VIP_RECEIPT_ACCEPT, VIP_RECEIPT_MAX_BYTES, showVipReceiptOnPurchase, type vipSubscriptionSnapshot } from "@shared/vipManualPayment";

export function VipManualReceipt({ quote, paymentContent, onMembership }: {
  quote: string | null;
  paymentContent?: ReactNode;
  onMembership?: (membership: ReturnType<typeof vipSubscriptionSnapshot> | null) => void;
}) {
  const token = typeof window === "undefined" ? "" : localStorage.getItem("cp_token") || "";
  const [file, setFile] = useState<File | null>(null);
  const [reading, setReading] = useState(false);
  const [checked, setChecked] = useState(false);
  const [sessionError, setSessionError] = useState(false);
  const [error, setError] = useState("");
  const state = trpc.vipMemberships.manualPayment.state.useMutation();
  const send = trpc.vipMemberships.manualPayment.submit.useMutation();
  const utils = trpc.useUtils();
  type PaymentState = NonNullable<typeof state.data>;
  const [snapshot, setSnapshot] = useState<PaymentState | null>(null);
  const receipt = snapshot?.receipt ?? null;
  const renewal = snapshot?.renewal;
  const membership = snapshot?.membership;
  const latest = useRef(state.mutateAsync);
  latest.current = state.mutateAsync;
  const notify = useRef(onMembership);
  notify.current = onMembership;
  const busy = useRef(false);
  const sequence = useRef(0);
  const lastMembership = useRef("");
  const refreshRef = useRef<(preserveError?: boolean) => Promise<void>>(async () => {});
  refreshRef.current = async (preserveError = false) => {
    if (token.length < 32 || busy.current) return;
    const request = ++sequence.current;
    try {
      const current = await latest.current({ cpToken: token });
      if (request !== sequence.current) return;
      setSnapshot(current); setSessionError(false); setChecked(true); if (!preserveError) setError("");
      notify.current?.(current.membership);
      const key = JSON.stringify(current.membership);
      if (key !== lastMembership.current) { lastMembership.current = key; void utils.vipMemberships.status.invalidate(); }
    } catch (e: any) {
      if (request !== sequence.current) return;
      setChecked(false); notify.current?.(null); setSessionError(e?.data?.code === "UNAUTHORIZED" || e?.data?.code === "FORBIDDEN"); setError("Não foi possível consultar sua assinatura. Tente novamente.");
    }
  };
  const refresh = () => refreshRef.current();
  useEffect(() => {
    setSnapshot(null); setChecked(false); setSessionError(false); setError(""); setFile(null);
    notify.current?.(null); lastMembership.current = "";
    if (token.length < 32) return;
    void refreshRef.current();
    const onFocus = () => { if (document.visibilityState === "visible") void refreshRef.current(); };
    const timer = window.setInterval(onFocus, 30000);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => { ++sequence.current; window.clearInterval(timer); window.removeEventListener("focus", onFocus); document.removeEventListener("visibilitychange", onFocus); };
  }, [token]);
  const showPayment = checked && renewal?.allowed === true && receipt?.status !== "pending";
  async function submit() {
    if (!file || !quote || !showPayment || busy.current || reading || send.isPending) return;
    busy.current = true; ++sequence.current;
    setReading(true); setError("");
    let saved = false;
    let conflict = false;
    try {
      const encoded = await new Promise<string>((resolve,reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
        reader.onerror = () => reject(new Error("Não foi possível ler o comprovante."));
        reader.readAsDataURL(file);
      });
      const result = await send.mutateAsync({ cpToken: token, quote, proof: encoded });
      if (result.status !== "pending") { conflict = true; setChecked(false); throw new Error("Unexpected non-pending receipt"); }
      setSnapshot(current => current ? { ...current, receipt: result } : current); setFile(null); setChecked(false); saved = true;
      toast.success(result.status === "pending" ? "Comprovante enviado para análise." : "Comprovante já registrado.");
      if (result.status === "approved") void utils.vipMemberships.status.invalidate();
    } catch (e: any) {
      conflict = conflict || e?.data?.code === "CONFLICT";
      const safeMessages = ["Comprovante já utilizado. Envie outro ou fale com o ADM.", "Já existe um comprovante em análise. Aguarde o ADM.", "Seu VIP não tem vencimento.", "A renovação VIP só é liberada nos 3 dias anteriores ao vencimento. Não pague antecipadamente.", "O valor, prazo ou PIX mudou. Se já pagou, fale com o ADM antes de pagar novamente.", "Comprovante já enviado. Atualize a situação."];
      setError(conflict && safeMessages.includes(e?.message) ? e.message : conflict ? "Não foi possível enviar agora. Confira o arquivo ou fale com o ADM." : "Falha ao enviar comprovante. Tente novamente ou fale com o ADM.");
      if (e?.data?.code === "UNAUTHORIZED" || e?.data?.code === "FORBIDDEN") setSessionError(true);
      if (conflict) setChecked(false);
    } finally { busy.current = false; setReading(false); }
    if (saved || conflict) void refreshRef.current(conflict);
  }
  if (token.length < 32 || sessionError) return <div className="mt-4 rounded-xl border border-amber-300/35 bg-amber-400/10 p-4 text-sm text-amber-100">
    <p className="font-bold">Entre na sua conta para enviar o comprovante.</p>
    <p className="mt-1 text-xs">Acesse a vitrine e volte pelo destaque H2 VIP. Assim o comprovante fica no cadastro correto.</p>
    <a href="/login" className="mt-3 inline-flex min-h-11 items-center rounded-lg bg-amber-300 px-4 font-black text-[#251600]">Entrar na minha conta</a>
  </div>;
  return <div data-testid="vip-manual-receipt" className="mt-4 space-y-3">
    {receipt && showVipReceiptOnPurchase(receipt.status) && <div className="space-y-2">
      {receipt.status === "pending" ? <>
        <div role="status" className="rounded-xl border border-emerald-400 bg-emerald-500/10 p-4 text-center text-emerald-200"><CheckCircle2 className="mx-auto mb-2 h-8 w-8" /><p className="font-black">Comprovante enviado com sucesso!</p></div>
        <div className="rounded-xl border border-amber-400/45 bg-amber-500/10 p-3 text-sm text-amber-100"><p className="font-black">Comprovante em análise — aguardando aprovação do ADM</p><p className="mt-1 text-xs">Não pague novamente.</p></div>
      </> : <div className="rounded-xl border border-rose-400/45 bg-rose-500/10 p-3 text-sm text-rose-100"><p className="font-black">Comprovante recusado</p><p className="mt-1 text-xs">{receipt.reviewNote || "Fale com o ADM."}</p></div>}
    </div>}
    <button type="button" onClick={() => void refresh()} disabled={state.isPending || reading} className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-white/15 px-3 text-xs font-black text-slate-200 disabled:opacity-50"><RefreshCw className="h-4 w-4" /> Atualizar situação</button>
    {error && <p role="alert" className="break-words text-xs font-semibold text-rose-200">{error}</p>}
    {!checked && !error && <p className="text-xs text-slate-300">Consultando seu cadastro...</p>}
    {checked && renewal?.allowed === false && <div data-testid="vip-renewal-locked" className="rounded-xl border border-amber-300/35 bg-amber-400/10 p-4 text-sm text-amber-100">
      <div className="flex items-start gap-2"><LockKeyhole className="mt-0.5 h-5 w-5 shrink-0" /><div>
        <p className="font-black">{renewal.reason === "unlimited" ? "Seu VIP não tem vencimento" : renewal.reason === "early" ? "Seu VIP está ativo — renovação ainda não liberada" : "Validade VIP indisponível"}</p>
        {renewal.reason === "early" && renewal.opensAtMs != null && <><p className="mt-1 text-xs">A renovação será liberada 3 dias antes do vencimento.</p><p className="mt-1 font-bold">Disponível em {new Date(renewal.opensAtMs).toLocaleString("pt-BR")}</p><p className="mt-1 text-xs">Não faça um novo PIX agora.</p></>}
        {renewal.reason === "unavailable" && <p className="mt-1 text-xs">Consulte o ADM antes de pagar.</p>}
      </div></div>
    </div>}
    {showPayment && paymentContent}
    {showPayment && quote && <div className="space-y-3">
      <label className={"block cursor-pointer rounded-2xl border-2 border-dashed p-4 text-center " + (file ? "border-emerald-400 bg-emerald-500/10" : "border-amber-300/50 bg-amber-400/5")}>
        {file ? <CheckCircle2 className="mx-auto mb-2 h-8 w-8 text-emerald-300" /> : <FileUp className="mx-auto mb-2 h-8 w-8 text-amber-300" />}
        <span className={"block break-all text-sm font-black " + (file ? "text-emerald-100" : "text-amber-100")}>{file ? file.name : "Anexar comprovante PIX"}</span>
        {file && <span role="status" className="mt-2 block text-sm font-bold text-emerald-300">Comprovante carregado com sucesso! Pronto para enviar.</span>}
        {file && <span className="mt-1 block text-xs text-emerald-100">Trocar comprovante — ainda não enviado ao ADM.</span>}
        <span className="mt-1 block text-xs text-slate-300">Foto JPG, PNG, WEBP ou PDF — até 5 MB</span>
        <input type="file" accept={VIP_RECEIPT_ACCEPT} className="sr-only" disabled={reading || send.isPending} onChange={e => { const selected = e.target.files?.[0]; if (!selected) return; if (!selected.size || selected.size > VIP_RECEIPT_MAX_BYTES) { setFile(null); setError("Selecione um arquivo de até 5 MB."); } else if (!VIP_RECEIPT_ACCEPT.split(",").includes(selected.type) && !(selected.type === "" && /\.(jpe?g|png|webp|pdf)$/i.test(selected.name))) { setFile(null); setError("Formato inválido. Use JPG, PNG, WEBP ou PDF."); } else { setFile(selected); setError(""); toast.success("Comprovante carregado com sucesso! Pronto para enviar."); } e.target.value = ""; }} />
      </label>
      <button type="button" onClick={() => void submit()} disabled={!file || reading || send.isPending} className="inline-flex min-h-[58px] w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-amber-300 to-yellow-400 px-4 text-sm font-black uppercase text-[#251600] disabled:opacity-50">
        {reading || send.isPending ? <><Loader2 className="h-5 w-5 animate-spin" /> Enviando...</> : <><FileUp className="h-5 w-5" /> Enviar comprovante</>}
      </button>
      <p className="text-center text-[11px] leading-4 text-slate-400">O envio não ativa o VIP. A liberação acontece após a conferência manual do pagamento pelo ADM.</p>
    </div>}
  </div>;
}
