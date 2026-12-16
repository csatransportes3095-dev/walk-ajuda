import { useEffect, useRef, useState } from "react";
import { FileUp, Loader2, RefreshCw } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import { VIP_RECEIPT_ACCEPT, VIP_RECEIPT_MAX_BYTES } from "@shared/vipManualPayment";

export function VipManualReceipt({ quote }: { quote: string | null }) {
  const token = typeof window === "undefined" ? "" : localStorage.getItem("cp_token") || "";
  const [file, setFile] = useState<File | null>(null);
  const [reading, setReading] = useState(false);
  const [checked, setChecked] = useState(false);
  const [sessionError, setSessionError] = useState(false);
  const [error, setError] = useState("");
  const mine = trpc.vipMemberships.manualPayment.mine.useMutation();
  const send = trpc.vipMemberships.manualPayment.submit.useMutation();
  const utils = trpc.useUtils();
  type Receipt = NonNullable<typeof mine.data>;
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const latest = useRef(mine.mutateAsync);
  latest.current = mine.mutateAsync;
  const refresh = async () => {
    if (token.length < 32) return;
    try { const current = await latest.current({ cpToken: token }); setReceipt(current); setSessionError(false); setChecked(true); setError(""); if (current?.status === "approved") void utils.vipMemberships.status.invalidate(); }
    catch (e: any) { setChecked(false); setSessionError(e?.data?.code === "UNAUTHORIZED" || e?.data?.code === "FORBIDDEN"); setError(e?.message || "Não foi possível consultar o comprovante."); }
  };
  useEffect(() => {
    if (token.length < 32) return;
    let live = true;
    void latest.current({ cpToken: token }).then(current => { if (live) { setReceipt(current); setChecked(true); } }).catch((e: any) => { if (live) { setChecked(false); setSessionError(e?.data?.code === "UNAUTHORIZED" || e?.data?.code === "FORBIDDEN"); setError(e?.message || "Falha ao consultar."); } });
    return () => { live = false; };
  }, [token]);
  async function submit() {
    if (!file || !quote || !checked || receipt?.status === "pending" || reading || send.isPending) return;
    setReading(true); setError("");
    try {
      const encoded = await new Promise<string>((resolve,reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
        reader.onerror = () => reject(new Error("Não foi possível ler o comprovante."));
        reader.readAsDataURL(file);
      });
      const result = await send.mutateAsync({ cpToken: token, quote, proof: encoded });
      setReceipt(result); setFile(null);
      toast.success(result.status === "pending" ? "Comprovante enviado para análise." : "Comprovante já registrado.");
      if (result.status === "approved") void utils.vipMemberships.status.invalidate();
    } catch (e: any) {
      setError(e?.message || "Falha ao enviar comprovante.");
      if (e?.data?.code === "UNAUTHORIZED" || e?.data?.code === "FORBIDDEN") setSessionError(true);
    } finally { setReading(false); }
  }
  if (token.length < 32 || sessionError) return <div className="mt-4 rounded-xl border border-amber-300/35 bg-amber-400/10 p-4 text-sm text-amber-100">
    <p className="font-bold">Entre na sua conta para enviar o comprovante.</p>
    <p className="mt-1 text-xs">Acesse a vitrine e volte pelo destaque H2 VIP. Assim o comprovante fica no cadastro correto.</p>
    <a href="/login" className="mt-3 inline-flex min-h-11 items-center rounded-lg bg-amber-300 px-4 font-black text-[#251600]">Entrar na minha conta</a>
  </div>;
  return <div data-testid="vip-manual-receipt" className="mt-4 space-y-3">
    {receipt && <div className={"rounded-xl border p-3 text-sm " + (receipt.status === "pending" ? "border-amber-400/45 bg-amber-500/10 text-amber-100" : receipt.status === "approved" ? "border-emerald-400/45 bg-emerald-500/10 text-emerald-100" : "border-rose-400/45 bg-rose-500/10 text-rose-100")}>
      <p className="font-black">Protocolo VIP #{receipt.id} — {receipt.status === "pending" ? "Comprovante em análise" : receipt.status === "approved" ? "Comprovante aprovado pelo ADM" : "Comprovante recusado"}</p>
      <p className="mt-1 text-xs">{receipt.status === "pending" ? "Não pague novamente. A equipe H2 vai conferir e liberar o VIP." : receipt.status === "approved" ? "A liberação foi realizada manualmente." : receipt.reviewNote || "Fale com o ADM."}</p>
      {receipt.expiresAtMs && <p className="mt-1 text-xs">Validade registrada: {new Date(receipt.expiresAtMs).toLocaleDateString("pt-BR")}</p>}
    </div>}
    <button type="button" onClick={() => void refresh()} disabled={mine.isPending || reading} className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-white/15 px-3 text-xs font-black text-slate-200 disabled:opacity-50"><RefreshCw className="h-4 w-4" /> Atualizar situação</button>
    {error && <p role="alert" className="break-words text-xs font-semibold text-rose-200">{error}</p>}
    {!checked && !error && <p className="text-xs text-slate-300">Consultando seu cadastro...</p>}
    {checked && quote && receipt?.status !== "pending" && <div className="space-y-3">
      <label className="block cursor-pointer rounded-2xl border-2 border-dashed border-amber-300/50 bg-amber-400/5 p-4 text-center">
        <FileUp className="mx-auto mb-2 h-8 w-8 text-amber-300" />
        <span className="block text-sm font-black text-amber-100">{file ? file.name : "Anexar comprovante PIX"}</span>
        <span className="mt-1 block text-xs text-slate-300">Foto JPG, PNG, WEBP ou PDF — até 5 MB</span>
        <input type="file" accept={VIP_RECEIPT_ACCEPT} className="sr-only" disabled={reading || send.isPending} onChange={e => { const selected = e.target.files?.[0]; if (!selected) return; if (!selected.size || selected.size > VIP_RECEIPT_MAX_BYTES) { setFile(null); setError("Selecione um arquivo de até 5 MB."); } else { setFile(selected); setError(""); } e.target.value = ""; }} />
      </label>
      <button type="button" onClick={() => void submit()} disabled={!file || reading || send.isPending} className="inline-flex min-h-[58px] w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-amber-300 to-yellow-400 px-4 text-sm font-black uppercase text-[#251600] disabled:opacity-50">
        {reading || send.isPending ? <><Loader2 className="h-5 w-5 animate-spin" /> Enviando...</> : <><FileUp className="h-5 w-5" /> Enviar comprovante</>}
      </button>
      <p className="text-center text-[11px] leading-4 text-slate-400">O envio não ativa o VIP. A liberação acontece após a conferência manual do pagamento pelo ADM.</p>
    </div>}
  </div>;
}
