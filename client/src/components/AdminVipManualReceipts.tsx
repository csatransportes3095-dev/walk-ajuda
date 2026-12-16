import { useEffect, useState } from "react";
import { CheckCircle2, Eye, FileDown, RefreshCw, XCircle } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";

type ReceiptPreview = { id: number; blob: Blob; mime: string };
function ProofViewer({ proof }: { proof: ReceiptPreview }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const objectUrl = URL.createObjectURL(proof.blob);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [proof.blob]);
  if (!url) return <p className="text-sm text-slate-300">Preparando visualização...</p>;
  // Native browser PDF viewer; the authenticated bytes never receive a public URL.
  return proof.mime === "application/pdf" ? (
    <><iframe src={url} title="Comprovante PIX em PDF" referrerPolicy="no-referrer" className="h-[65vh] w-full rounded-lg bg-white" />
      <p className="text-xs text-slate-300">Se o PDF não aparecer aqui, <a href={url} target="_blank" rel="noopener noreferrer" className="font-bold text-cyan-200 underline">abra no visualizador do navegador</a> ou use Baixar comprovante.</p></>
  ) : (
    <div className="max-h-[65vh] overflow-auto rounded-lg bg-slate-900 text-center"><img src={url} alt="Comprovante PIX enviado pelo cliente" className="mx-auto max-w-full object-contain" /></div>
  );
}

export default function AdminVipManualReceipts({ onReviewed }: { onReviewed: () => Promise<void> }) {
  const list = trpc.vipMemberships.manualPayment.adminList.useQuery(undefined, { refetchInterval: 30000, refetchOnWindowFocus: true });
  const download = trpc.vipMemberships.manualPayment.adminProof.useMutation();
  const review = trpc.vipMemberships.manualPayment.review.useMutation();
  const [opened, setOpened] = useState<number | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [note, setNote] = useState("");
  const [showHistory, setShowHistory] = useState(false);
  const [preview, setPreview] = useState<ReceiptPreview | null>(null);
  const pending = (list.data || []).filter(row => row.status === "pending");
  const visible = showHistory ? list.data || [] : pending;
  async function open(id: number, mode: "view" | "download") {
    try {
      const proof = await download.mutateAsync({ id });
      const bytes = Uint8Array.from(atob(proof.base64), char => char.charCodeAt(0));
      const ext = ({ "application/pdf": "pdf", "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" } as Record<string,string>)[proof.mime];
      if (!ext) throw new Error("Formato inválido.");
      const blob = new Blob([bytes], { type: proof.mime });
      if (mode === "view") {
        setPreview({ id, blob, mime: proof.mime });
      } else {
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a"); a.href = url; a.download = "comprovante-vip-" + id + "." + ext; document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
      }
      setOpened(id); setConfirm(false); setNote("");
    } catch (e: any) { toast.error(e?.message || "Não foi possível abrir o comprovante."); }
  }
  async function decide(id: number, decision: "approve" | "reject") {
    if (opened !== id || review.isPending || (decision === "approve" && !confirm) || (decision === "reject" && !note.trim())) return;
    try {
      await review.mutateAsync({ id, decision, confirmed: confirm, note: note.trim() || undefined });
      toast.success(decision === "approve" ? "Comprovante aprovado e VIP liberado." : "Comprovante recusado.");
      setOpened(null); setConfirm(false); setNote("");
      await Promise.all([list.refetch(), onReviewed()]);
    } catch (e: any) { toast.error(e?.message || "Não foi possível concluir a análise."); await list.refetch(); }
  }
  return <section data-testid="admin-vip-manual-receipts" className="mt-8 rounded-2xl border border-amber-300/35 bg-amber-400/[0.05] p-4 sm:p-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 className="text-xl font-black text-amber-200">Comprovantes H2 VIP</h2><p className="mt-1 text-sm text-slate-300">Confira o PIX recebido antes de liberar. Nenhum pagamento é aprovado automaticamente.</p></div>
      <button type="button" onClick={() => void list.refetch()} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-white/15 px-3 text-xs font-black"><RefreshCw className="h-4 w-4" /> Atualizar</button>
    </div>
    <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm"><strong>{pending.length} aguardando análise (até 200 registros por consulta)</strong><label className="flex items-center gap-2"><input type="checkbox" checked={showHistory} onChange={e=>setShowHistory(e.target.checked)} /> Mostrar analisados</label></div>
    {list.isLoading && <p className="mt-3 text-sm text-slate-400">Carregando...</p>}
    {list.isError && <p role="alert" className="mt-3 text-sm text-rose-300">Não foi possível consultar os comprovantes.</p>}
    {!list.isLoading && !list.isError && visible.length === 0 && <p className="mt-3 text-sm text-slate-400">Nenhum comprovante nesta lista.</p>}
    <div className="mt-3 space-y-3">{visible.map(row => <article key={row.id} className="min-w-0 rounded-xl border border-white/10 bg-slate-950/60 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0"><p className="break-words font-black">#{row.id} • {row.name}</p><p className="break-words text-xs text-slate-400">{row.phone}{row.customerNumber ? " • Cadastro #" + row.customerNumber : ""} • {new Date(row.createdAt).toLocaleString("pt-BR")}</p></div><div className="text-right text-sm"><strong className="text-amber-200">{(row.amountCents/100).toLocaleString("pt-BR",{style:"currency",currency:"BRL"})}</strong><p className="text-xs text-slate-400">{row.days} dias • {row.status === "pending" ? "Em análise" : row.status === "approved" ? "Aprovado" : "Recusado"}</p></div></div>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" disabled={download.isPending || review.isPending} onClick={() => void open(row.id, "view")} className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-cyan-300 px-3 text-sm font-black text-cyan-950 disabled:opacity-50"><Eye className="h-4 w-4" /> Visualizar comprovante</button>
        <button type="button" disabled={download.isPending || review.isPending} onClick={() => void open(row.id, "download")} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-cyan-300/40 px-3 text-sm font-bold text-cyan-200 disabled:opacity-50"><FileDown className="h-4 w-4" /> Baixar comprovante</button>
      </div>
      {row.reviewNote && <p className="mt-2 break-words text-xs text-slate-300">{row.reviewNote}</p>}
      {row.status === "pending" && opened === row.id && <div className="mt-3 space-y-3 border-t border-white/10 pt-3">
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirm} onChange={e=>setConfirm(e.target.checked)} className="mt-1 h-4 w-4 shrink-0 accent-emerald-400" /> Conferi o comprovante e confirmei o valor recebido na conta PIX.</label>
        <label className="block text-xs font-bold text-slate-300">Observação / motivo da recusa<textarea value={note} maxLength={255} rows={2} onChange={e=>setNote(e.target.value)} className="mt-1 w-full rounded-lg border border-white/15 bg-slate-950 p-2 text-sm text-white" /></label>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={!confirm || review.isPending} onClick={() => void decide(row.id,"approve")} className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-emerald-400 px-3 text-sm font-black text-emerald-950 disabled:opacity-40"><CheckCircle2 className="h-4 w-4"/> Aprovar e liberar VIP</button>
          <button type="button" disabled={!note.trim() || review.isPending} onClick={() => void decide(row.id,"reject")} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-rose-400/45 bg-rose-500/10 px-3 text-sm font-black text-rose-200 disabled:opacity-40"><XCircle className="h-4 w-4"/> Recusar comprovante</button>
        </div>
      </div>}
    </article>)}</div>
    <Dialog open={preview !== null} onOpenChange={open => { if (!open) setPreview(null); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto border-slate-700 bg-slate-950 text-white sm:max-w-4xl">
        <DialogTitle>Comprovante VIP #{preview?.id}</DialogTitle>
        <DialogDescription className="text-slate-300">Visualização privada. Confira também o recebimento na conta PIX antes de aprovar.</DialogDescription>
        {preview && <ProofViewer key={preview.id} proof={preview} />}
        <button type="button" onClick={() => setPreview(null)} className="min-h-11 rounded-lg border border-white/20 px-4 font-bold">Fechar visualização</button>
      </DialogContent>
    </Dialog>
  </section>;
}
