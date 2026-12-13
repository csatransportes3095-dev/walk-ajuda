import { prepareWhatsappMessage } from "@shared/whatsappMessageText";
import { formatRaffleWhatsappParticipant, joinRaffleWhatsappParticipants } from "@shared/raffleWhatsappList";
import { buildWhatsappMessageUrl } from "@shared/whatsappUrl";
import { useState, useEffect } from "react";
import { MAX_RAFFLE_PRIZES, MAX_PRIZE_DESCRIPTION_LENGTH, type RafflePrizeWinner } from "@shared/rafflePrizes";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import { Gift, Plus, Trash2, Play, Eye, EyeOff, Edit2, Trophy, Users, Shield, Key, Ticket, Package, Globe, Lock, ExternalLink, Save, Copy, MessageCircle, CalendarClock, ImageDown, CreditCard } from "lucide-react";
import AdminHeader from "@/components/AdminHeader";

type Raffle = {
  id: number;
  title: string;
  description: string | null;
  status: "open" | "closed" | "drawn";
  prizes?: string[];
  prizeWinners?: RafflePrizeWinner[];
  prizesLocked?: boolean;
  prizeRank?: number;
  prizeDescription?: string;
  winnerNumber: number | null;
  winnerName: string | null;
  winnerPhone: string | null;
  winnerEmail?: string | null;
  winnerProfilePhotoUrl?: string | null;
  drawnAt: Date | null;
  createdAt: Date;
  maxNumbersPerPerson: number | null;
  pricePerNumberCents?: number | null;
  paymentMethod?: "manual" | "automatic";
  automaticPaymentAuthorized?: number;
  drawMode?: "manual" | "automatic";
  scheduledDrawAt?: Date | null;
  drawEligibility?: "all" | "paid";
  autoDrawState?: "idle" | "scheduled" | "processing" | "completed" | "failed";
  autoDrawError?: string | null;
  prizeStatus?: "awaiting_contact" | "pix_requested" | "pix_received" | "paid" | null;
};

type RaffleEntry = {
  id: number;
  raffleId: number;
  number: number;
  customerName: string;
  customerPhone: string;
  paymentStatus: 'pending' | 'paid';
  paymentAmountCents?: number | null;
  manualPaymentGroupId?: string | null;
  paymentExternalId?: string | null;
  paymentChargeId?: string | null;
  paymentProofUrl?: string | null;
  paymentProofMimeType?: string | null;
  createdAt: Date;
};

function PrizeEditor({ values, onChange, disabled = false }: { values: string[]; onChange: (values: string[]) => void; disabled?: boolean }) {
  return (
    <div className="rounded-xl border border-yellow-500/30 bg-yellow-500/5 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-yellow-200 font-bold flex items-center gap-2"><Trophy className="w-4 h-4" /> Configuração dos prêmios</p>
        <div className="flex items-center gap-2">
          <span className="text-sm text-white/70">Quantidade</span>
          <button type="button" aria-label="Remover último prêmio" disabled={disabled || values.length <= 1} onClick={() => onChange(values.slice(0, -1))} className="px-3 py-1 rounded-lg bg-white/10 text-white disabled:opacity-40">−</button>
          <span className="text-white font-bold tabular-nums" aria-live="polite">{values.length}</span>
          <button type="button" aria-label="Adicionar prêmio" disabled={disabled || values.length >= MAX_RAFFLE_PRIZES} onClick={() => onChange([...values, ""])} className="px-3 py-1 rounded-lg bg-yellow-500/20 text-yellow-200 disabled:opacity-40">+</button>
        </div>
      </div>
      {values.map((value, index) => (
        <label key={index} className="block text-sm text-white/75">
          {index + 1}º prêmio
          <input value={value} maxLength={MAX_PRIZE_DESCRIPTION_LENGTH} disabled={disabled}
            placeholder="Ex.: R$ 200,00 ou descrição do prêmio"
            onChange={e => onChange(values.map((item, i) => i === index ? e.target.value : item))}
            className="mt-1 w-full px-3 py-2 rounded-lg bg-white/10 border border-white/20 text-white placeholder-white/35 disabled:opacity-60" />
        </label>
      ))}
      {disabled ? <p className="text-xs text-yellow-200/80">A premiação fica protegida após a primeira reserva de número.</p> :
        <p className="text-xs text-white/50">Um único sorteio, um número diferente por prêmio. Até 100 prêmios (um por número disponível).</p>}
    </div>
  );
}
const isPrizeWinner = (raffle: Raffle, number: number) =>
  raffle.winnerNumber === number || !!raffle.prizeWinners?.some(winner => winner.number === number);

export default function AdminRaffles() {
  const utils = trpc.useUtils();
  const { data: raffles, isLoading } = trpc.raffles.list.useQuery(undefined, {
  });
  const { data: paymentReadiness, isLoading: paymentReadinessLoading } = trpc.raffles.paymentReadiness.useQuery(undefined, { retry: false, staleTime: 60_000 });
  const createMutation = trpc.raffles.create.useMutation({
    onSuccess: () => utils.raffles.list.invalidate(),
    onError: (error) => toast.error(error.message || "Erro ao criar sorteio"),
  });
  const updateMutation = trpc.raffles.update.useMutation({ onSuccess: () => { utils.raffles.list.invalidate(); utils.raffles.getById.invalidate(); } });
  const paymentMethodMutation = trpc.raffles.setPaymentMethod.useMutation({
    onSuccess: async () => {
      await Promise.all([utils.raffles.list.invalidate(), utils.raffles.getById.invalidate(), utils.raffles.active.invalidate(), utils.raffles.myEntry.invalidate()]);
    },
  });
  const automaticPaymentAuthorizationMutation = trpc.raffles.setAutomaticPaymentAuthorization.useMutation({
    onSuccess: () => { utils.raffles.list.invalidate(); utils.raffles.getById.invalidate(); },
  });
  const deleteMutation = trpc.raffles.delete.useMutation({
    onSuccess: () => { utils.raffles.list.invalidate(); toast.success("Sorteio excluído!"); },
    onError: (error) => toast.error(error.message || "Não foi possível excluir o sorteio"),
  });
  const drawMutation = trpc.raffles.draw.useMutation({ onSuccess: () => { utils.raffles.list.invalidate(); utils.raffles.getById.invalidate(); } });
  const updateEntryPaymentMutation = trpc.raffles.updateEntryPayment.useMutation({
    onSuccess: () => { utils.raffles.getById.invalidate(); toast.success('Status atualizado!'); },
    onError: (error) => toast.error(error.message || 'Erro ao atualizar status'),
  });
  const reviewProofMutation = trpc.raffles.reviewManualProof.useMutation({
    onSuccess: async result => {
      setProofReview(null); setReviewReason(""); setBankChecked(false);
      await Promise.all([utils.raffles.getById.invalidate(), utils.raffles.list.invalidate(), utils.raffles.active.invalidate(), utils.raffles.entries.invalidate(), utils.raffles.myEntry.invalidate()]);
      toast.success(result.action === "release" ? "Comprovante recusado. Número(s) liberado(s)." : "Comprovante recusado. O cliente pode enviar outro.");
    },
    onError: error => toast.error(error.message || "Não foi possível revisar o comprovante."),
  });
  const prizeStatusMutation = trpc.raffles.updatePrizeStatus.useMutation({
    onSuccess: () => { utils.raffles.list.invalidate(); utils.raffles.getById.invalidate(); },
    onError: () => toast.error("Erro ao atualizar pagamento do prêmio"),
  });
  const removeEntryMutation = trpc.raffles.removeEntry.useMutation({
    onSuccess: () => {
      utils.raffles.getById.invalidate();
      utils.raffles.list.invalidate();
      toast.success('Número liberado com sucesso!');
      setConfirmRemoveEntry(null);
    },
    onError: (error) => toast.error(error.message || 'Erro ao liberar número'),
  });

  const [newTitle, setNewTitle] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [newPrizes, setNewPrizes] = useState<string[]>([""]);
  const [newMaxNumbers, setNewMaxNumbers] = useState(1);
  const [newPricePerNumber, setNewPricePerNumber] = useState("");
  const [newPaymentMethod, setNewPaymentMethod] = useState<"manual" | "automatic">("manual");
  const [newAutomaticPaymentAuthorized, setNewAutomaticPaymentAuthorized] = useState(false);
  const [newDrawMode, setNewDrawMode] = useState<"manual" | "automatic">("manual");
  const [newScheduledAt, setNewScheduledAt] = useState("");
  const [newDrawEligibility, setNewDrawEligibility] = useState<"all" | "paid">("paid");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editPrizes, setEditPrizes] = useState<string[]>([""]);
  const [originalPrizes, setOriginalPrizes] = useState<string[]>([""]);
  const [editMaxNumbers, setEditMaxNumbers] = useState(1);
  const [editDrawMode, setEditDrawMode] = useState<"manual" | "automatic">("manual");
  const [editScheduledAt, setEditScheduledAt] = useState("");
  const [editDrawEligibility, setEditDrawEligibility] = useState<"all" | "paid">("paid");
  const [viewingId, setViewingId] = useState<number | null>(null);
  const [confirmRemoveEntry, setConfirmRemoveEntry] = useState<{ entryId: number; raffleId: number; number: number; name: string; manualGroupId?: string; numbers?: number[] } | null>(null);
  const [releasingEntry, setReleasingEntry] = useState(false);
  const [proofReview, setProofReview] = useState<{
    raffleId: number; entryId: number; entryIds: number[]; numbers: number[]; name: string;
    manualGroupId?: string; expectedProofUrl: string; expectedProofMimeType: string | null;
    action: "request_new" | "release"; amountCents: number;
  } | null>(null);
  const [reviewReason, setReviewReason] = useState("");
  const [bankChecked, setBankChecked] = useState(false);
  const [whatsappListMode, setWhatsappListMode] = useState<"all" | "paid" | "pending">("all");

  // Configuração de senha do sorteio
  const { data: raffleConfig, refetch: refetchRaffleConfig } = trpc.raffleAccess.getConfig.useQuery();
  const saveRaffleConfigMutation = trpc.raffleAccess.saveConfig.useMutation({
    onSuccess: () => { toast.success('Configurações salvas!'); refetchRaffleConfig(); },
    onError: () => toast.error('Erro ao salvar configurações'),
  });
  const [rafflePassword, setRafflePassword] = useState('');
  const [rafflePasswordEnabled, setRafflePasswordEnabled] = useState('0');
  const [raffleTitle, setRaffleTitle] = useState('');
  const [raffleSubtitle, setRaffleSubtitle] = useState('');
  const [showRafflePassword, setShowRafflePassword] = useState(false);
  useEffect(() => {
    if (raffleConfig) {
      setRafflePassword(raffleConfig.password || '');
      setRafflePasswordEnabled(raffleConfig.enabled || '0');
      setRaffleTitle(raffleConfig.title || 'SORTEIO');
      setRaffleSubtitle(raffleConfig.subtitle || 'Participe do nosso sorteio exclusivo!');
    }
  }, [raffleConfig]);

  const { data: viewingRaffle } = trpc.raffles.getById.useQuery(
    { id: viewingId! },
    { enabled: viewingId !== null, refetchInterval: 10000 }
  );

  // Auth checks
  if (isLoading) {
    return <div className="min-h-screen bg-background flex items-center justify-center"><div className="text-white/60">Carregando...</div></div>;
  }
  const releasePendingNumber = async () => {
    if (!confirmRemoveEntry || releasingEntry) return;
    setReleasingEntry(true);
    try {
      const response = await fetch("/api/admin/raffle/release-number", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entryId: confirmRemoveEntry.entryId,
          raffleId: confirmRemoveEntry.raffleId,
          manualGroupId: confirmRemoveEntry.manualGroupId,
        }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || data?.success !== true) {
        throw new Error(data?.error || `Falha ao liberar número (HTTP ${response.status}).`);
      }
      await utils.raffles.getById.invalidate();
      await utils.raffles.list.invalidate();
      toast.success(confirmRemoveEntry.manualGroupId ? "Conjunto de números liberado com sucesso!" : `Número #${confirmRemoveEntry.number} liberado com sucesso!`);
      setConfirmRemoveEntry(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Erro ao liberar número");
    } finally {
      setReleasingEntry(false);
    }
  };

  const handleCreate = async () => {
    if (!newTitle.trim()) { toast.error("Informe o título do sorteio"); return; }
    if (newPrizes.some(prize => !prize.trim())) { toast.error("Informe a descrição de cada prêmio."); return; }
    const normalizedPrice = newPricePerNumber.trim().replace(",", ".");
    if (!/^\d+(?:\.\d{1,2})?$/.test(normalizedPrice)) { toast.error("Informe um preço válido com até duas casas decimais."); return; }
    const pricePerNumberCents = Math.round(Number(normalizedPrice) * 100);
    if (!Number.isSafeInteger(pricePerNumberCents) || pricePerNumberCents < 1 || pricePerNumberCents > 2147483647) {
      toast.error("O preço por número está fora do limite permitido.");
      return;
    }
    if (newPaymentMethod === "automatic" && pricePerNumberCents < 51) {
      toast.error("O pagamento automático exige valor mínimo de R$ 0,51 por número.");
      return;
    }
    if (newPaymentMethod === "automatic" && !paymentReadiness?.ready) {
      toast.error("O pagamento automático ainda não está liberado e validado pela ValidraPay.");
      return;
    }
    if (newPaymentMethod === "automatic" && !newAutomaticPaymentAuthorized) {
      toast.error("Confirme a autorização para cobranças PIX reais nesta rifa.");
      return;
    }
    if (newDrawMode === "automatic" && !newScheduledAt) { toast.error("Informe data e hora do sorteio automático."); return; }
    await createMutation.mutateAsync({
      title: newTitle.trim(),
      description: newDescription.trim() || undefined,
      prizes: newPrizes.map(value => value.trim()),
      maxNumbersPerPerson: newMaxNumbers,
      pricePerNumberCents,
      paymentMethod: newPaymentMethod,
      automaticPaymentAuthorized: newPaymentMethod === "automatic" && newAutomaticPaymentAuthorized,
      drawMode: newDrawMode,
      scheduledDrawAt: newDrawMode === "automatic" ? saoPauloInputToDate(newScheduledAt) : null,
      drawEligibility: newDrawEligibility,
    });
    setNewTitle("");
    setNewDescription("");
    setNewPrizes([""]);
    setNewMaxNumbers(1);
    setNewPricePerNumber("");
    setNewPaymentMethod("manual");
    setNewAutomaticPaymentAuthorized(false);
    setNewDrawMode("manual");
    setNewScheduledAt("");
    setNewDrawEligibility("paid");
    toast.success("Sorteio criado!");
  };

  const handleUpdate = async (id: number) => {
    if (editDrawMode === "automatic" && !editScheduledAt) { toast.error("Informe data e hora do sorteio automático."); return; }
    const prizesChanged = JSON.stringify(editPrizes.map(value => value.trim())) !== JSON.stringify(originalPrizes);
    if (prizesChanged && editPrizes.some(value => !value.trim())) { toast.error("Informe a descrição de cada prêmio."); return; }
    try {
      await updateMutation.mutateAsync({
      id,
      ...(prizesChanged ? { prizes: editPrizes.map(value => value.trim()) } : {}),
      title: editTitle.trim() || undefined,
      description: editDescription.trim() || undefined,
      maxNumbersPerPerson: editMaxNumbers,
      drawMode: editDrawMode,
      scheduledDrawAt: editDrawMode === "automatic" ? saoPauloInputToDate(editScheduledAt) : null,
      drawEligibility: editDrawEligibility,
    });
    setEditingId(null);
    toast.success("Sorteio atualizado!");
    } catch (error) { toast.error(error instanceof Error ? error.message : "Erro ao atualizar sorteio"); }
  };

  const handlePaymentMethodChange = async (raffle: Raffle, method: "manual" | "automatic") => {
    if ((raffle.paymentMethod ?? "manual") === method) return;
    const confirmation = method === "manual"
      ? "Ativar PIX manual neste sorteio? Novas cobranças automáticas serão bloqueadas. PIX já emitidos continuam em conciliação, sem alterar os números pagos."
      : "Ativar PIX automático via ValidraPay? Reservas manuais pendentes precisam ser resolvidas antes da mudança. Você autoriza novas cobranças reais neste sorteio?";
    if (!window.confirm(confirmation)) return;
    try {
      const saved = await paymentMethodMutation.mutateAsync({ id: raffle.id, paymentMethod: method });
      toast.success(saved.paymentMethod === "manual" ? "PIX manual ativado neste sorteio!" : "PIX automático ativado neste sorteio!");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível alterar a forma de pagamento.");
    }
  };

  const renderPaymentMethodControl = (raffle: Raffle) => {
    if (raffle.status === "drawn" || raffle.pricePerNumberCents == null) return null;
    const mode = raffle.paymentMethod ?? "manual";
    return (
      <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 p-3 space-y-2">
        <div className="flex items-center gap-2 font-bold text-cyan-100"><CreditCard className="w-4 h-4" /> Forma de pagamento</div>
        <div className="grid grid-cols-2 gap-2">
          {(["manual", "automatic"] as const).map(method => (
            <button key={method} type="button"
              disabled={paymentMethodMutation.isPending || raffle.autoDrawState === "processing" || mode === method}
              onClick={() => void handlePaymentMethodChange(raffle, method)}
              aria-pressed={mode === method}
              className={`rounded-lg border p-2 text-left text-sm font-bold disabled:cursor-default ${mode === method ? "border-emerald-400 bg-emerald-500/20 text-emerald-200" : "border-white/15 bg-white/5 text-white/80 disabled:opacity-50"}`}>
              {method === "manual" ? "PIX manual" : "PIX automático"}{mode === method ? " · ATIVO" : ""}
              <span className="block text-xs font-normal opacity-80">{method === "manual" ? "Chave PIX e comprovante" : "ValidraPay"}</span>
            </button>
          ))}
        </div>
        <p className="text-xs text-white/65">A alteração é salva ao confirmar a opção. Não altera a realização do sorteio, os números vendidos nem os PIX já iniciados.</p>
        {mode === "manual" && <p className="text-xs text-amber-200">Para voltar ao automático, resolva as reservas manuais pendentes primeiro.</p>}
      </div>
    );
  };

  const handleAutomaticPaymentAuthorization = async (raffle: Raffle) => {
    const authorized = Number(raffle.automaticPaymentAuthorized) === 1;
    const nextAuthorized = !authorized;
    const confirmation = nextAuthorized
      ? `Confirma a autorização de cobranças PIX reais via ValidraPay para "${raffle.title}"?`
      : `Bloquear novas cobranças PIX para "${raffle.title}"? Cobranças já emitidas continuarão disponíveis para confirmação e conciliação.`;
    if (!confirm(confirmation)) return;
    try {
      await automaticPaymentAuthorizationMutation.mutateAsync({ id: raffle.id, authorized: nextAuthorized });
      toast.success(nextAuthorized ? "Cobranças PIX autorizadas para esta rifa." : "Novas cobranças PIX bloqueadas para esta rifa.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível atualizar a autorização do PIX.");
    }
  };

  const handleToggleStatus = async (raffle: Raffle) => {
    const newStatus = raffle.status === "open" ? "closed" : "open";
    await updateMutation.mutateAsync({ id: raffle.id, status: newStatus });
    toast.success(newStatus === "open" ? "Sorteio ativado!" : "Sorteio desativado!");
  };

  const handleDraw = async (id: number) => {
    if (!confirm("Tem certeza que deseja realizar o sorteio? Esta ação não pode ser desfeita.")) return;
    const res = await drawMutation.mutateAsync({ id });
    if (res.success && res.winner) {
      toast.success(`Sorteio realizado! ${res.winners?.length ?? 1} prêmio(s) sorteado(s).`);
    } else {
      toast.error(res.error || "Erro ao realizar sorteio");
    }
  };

  const handleDelete = async (id: number) => {
    if (!confirm("Excluir este sorteio e todos os números escolhidos?")) return;
    deleteMutation.mutate({ id });
  };

  const toSaoPauloInput = (value?: Date | string | null) => {
    if (!value) return "";
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return "";
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
    }).formatToParts(d);
    const map = Object.fromEntries(parts.map(p => [p.type, p.value]));
    return `${map.year}-${map.month}-${map.day}T${map.hour}:${map.minute}`;
  };

  const saoPauloInputToDate = (value: string) => value ? new Date(`${value}:00-03:00`) : null;

  const formatDrawDate = (value?: Date | string | null) => value
    ? new Date(value).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })
    : "Não programado";

  const buildWinnerWhatsapp = (raffle: Raffle, askPix = false) => {
    const base = [
      "🏆 *H2 COLOMBIANO — GANHADOR DO SORTEIO*",
      `Olá, ${raffle.winnerName || "ganhador"}!`,
      `Número sorteado: *#${raffle.winnerNumber}*`,
      `Prêmio: *${raffle.prizeRank ?? 1}º prêmio${raffle.prizeDescription ? " — " + raffle.prizeDescription : ""}*`,
      `Sorteio: *${raffle.title}*`,
      `Data/Hora: *${formatDrawDate(raffle.drawnAt)}*`,
      "",
      "Parabéns! 🎉",
    ];
    if (askPix) base.push("", "Para realizarmos o pagamento do prêmio, envie sua *chave PIX* e o *nome do titular* por aqui.");
    else base.push("", "A equipe H2 entrará em contato para concluir a entrega do prêmio.");
    return base.join("\n");
  };

  const openWinnerWhatsapp = (raffle: Raffle, askPix = false) => {
    if (!raffle.winnerPhone) return toast.error("Telefone do ganhador não disponível.");
    const url = buildWhatsappMessageUrl(raffle.winnerPhone, prepareWhatsappMessage(buildWinnerWhatsapp(raffle, askPix)));
    window.open(url, "_blank", "noopener,noreferrer");
    if (askPix) prizeStatusMutation.mutate({ id: raffle.id, rank: raffle.prizeRank ?? 1, status: "pix_requested" });
  };

  const downloadWinnerCard = async (raffle: Raffle) => {
    if (!raffle.winnerName || !raffle.winnerNumber || !raffle.drawnAt) return toast.error("Resultado ainda não disponível.");

    const canvas = document.createElement("canvas");
    canvas.width = 1080;
    canvas.height = 1920;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const W = canvas.width;
    const H = canvas.height;
    const centerX = W / 2;
    const neonPurple = "#8b5cf6";
    const neonViolet = "#c026ff";
    const gold = "#facc15";
    const orange = "#ff8a00";
    const panel = "#090b18";

    const roundRect = (x: number, y: number, w: number, h: number, r: number) => {
      const rr = Math.min(r, w / 2, h / 2);
      ctx.beginPath();
      ctx.moveTo(x + rr, y);
      ctx.arcTo(x + w, y, x + w, y + h, rr);
      ctx.arcTo(x + w, y + h, x, y + h, rr);
      ctx.arcTo(x, y + h, x, y, rr);
      ctx.arcTo(x, y, x + w, y, rr);
      ctx.closePath();
    };
    const glowText = (text: string, x: number, y: number, size: number, color: string, maxWidth?: number) => {
      ctx.save();
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = `900 ${size}px Arial, sans-serif`;
      ctx.fillStyle = color;
      ctx.shadowColor = color;
      ctx.shadowBlur = 24;
      if (maxWidth) ctx.fillText(text, x, y, maxWidth); else ctx.fillText(text, x, y);
      ctx.shadowBlur = 4;
      ctx.fillText(text, x, y, maxWidth);
      ctx.restore();
    };
    const fitText = (text: string, maxWidth: number, startSize: number, minSize: number) => {
      let size = startSize;
      ctx.font = `900 ${size}px Arial, sans-serif`;
      while (ctx.measureText(text).width > maxWidth && size > minSize) {
        size -= 2;
        ctx.font = `900 ${size}px Arial, sans-serif`;
      }
      return size;
    };
    const neonPanel = (x: number, y: number, w: number, h: number, strokeA = neonPurple, strokeB = orange) => {
      const g = ctx.createLinearGradient(x, y, x + w, y + h);
      g.addColorStop(0, "rgba(25,16,58,0.96)");
      g.addColorStop(0.55, "rgba(8,10,24,0.98)");
      g.addColorStop(1, "rgba(48,19,10,0.96)");
      roundRect(x, y, w, h, 26);
      ctx.fillStyle = g;
      ctx.fill();
      ctx.save();
      ctx.lineWidth = 4;
      const sg = ctx.createLinearGradient(x, y, x + w, y);
      sg.addColorStop(0, strokeA);
      sg.addColorStop(0.5, gold);
      sg.addColorStop(1, strokeB);
      ctx.strokeStyle = sg;
      ctx.shadowColor = strokeA;
      ctx.shadowBlur = 18;
      ctx.stroke();
      ctx.restore();
    };

    // Fundo gamer/cinemático.
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, "#05030d");
    bg.addColorStop(0.35, "#13072c");
    bg.addColorStop(0.68, "#180622");
    bg.addColorStop(1, "#1b0902");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // Luzes laterais e feixes.
    for (const [x, color] of [[75, neonViolet], [W - 75, orange]] as const) {
      const lg = ctx.createLinearGradient(x - 45, 0, x + 45, 0);
      lg.addColorStop(0, "transparent"); lg.addColorStop(0.5, color); lg.addColorStop(1, "transparent");
      ctx.globalAlpha = 0.45; ctx.fillStyle = lg; ctx.fillRect(x - 50, 0, 100, H); ctx.globalAlpha = 1;
    }
    for (let i = 0; i < 34; i++) {
      const x = (i * 173 + 97) % W;
      const y = (i * 263 + 61) % H;
      const size = 2 + (i % 5);
      ctx.fillStyle = i % 2 ? "rgba(250,204,21,.65)" : "rgba(192,38,255,.6)";
      ctx.shadowColor = ctx.fillStyle; ctx.shadowBlur = 12;
      ctx.fillRect(x, y, size, size * 3);
    }
    ctx.shadowBlur = 0;

    // Topo / marca.
    ctx.textAlign = "center";
    glowText("H2 COLOMBIANO", centerX, 118, 56, gold, 850);
    ctx.strokeStyle = gold; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(150, 165); ctx.lineTo(390, 165); ctx.moveTo(690, 165); ctx.lineTo(930, 165); ctx.stroke();

    const title = "GANHADOR DO SORTEIO";
    const titleSize = fitText(title, 930, 92, 54);
    glowText(title, centerX, 255, titleSize, "#ffffff", 930);

    // Halo central atrás da foto.
    const halo = ctx.createRadialGradient(centerX, 600, 40, centerX, 600, 330);
    halo.addColorStop(0, "rgba(250,204,21,.42)");
    halo.addColorStop(.45, "rgba(139,92,246,.28)");
    halo.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = halo; ctx.fillRect(180, 270, 720, 720);

    // Foto do ganhador via proxy same-origin (não sofre CORS).
    const photoCx = centerX, photoCy = 615, photoR = 205;
    let photoLoaded = false;
    try {
      const response = await fetch(`/api/admin/raffle/winner-photo/${raffle.id}?rank=${raffle.prizeRank ?? 1}&v=${Date.now()}`, { credentials: "include", cache: "no-store" });
      if (response.ok) {
        const blob = await response.blob();
        const objectUrl = URL.createObjectURL(blob);
        try {
          const img = new Image();
          await new Promise<void>((resolve, reject) => { img.onload = () => resolve(); img.onerror = () => reject(new Error("imagem inválida")); img.src = objectUrl; });
          ctx.save();
          ctx.beginPath(); ctx.arc(photoCx, photoCy, photoR, 0, Math.PI * 2); ctx.clip();
          const scale = Math.max((photoR * 2) / img.width, (photoR * 2) / img.height);
          const iw = img.width * scale, ih = img.height * scale;
          ctx.drawImage(img, photoCx - iw / 2, photoCy - ih / 2, iw, ih);
          ctx.restore();
          photoLoaded = true;
        } finally {
          URL.revokeObjectURL(objectUrl);
        }
      }
    } catch {}

    if (!photoLoaded) {
      const fg = ctx.createRadialGradient(photoCx - 70, photoCy - 80, 20, photoCx, photoCy, photoR);
      fg.addColorStop(0, "#6d28d9"); fg.addColorStop(1, "#1e1b4b");
      ctx.fillStyle = fg; ctx.beginPath(); ctx.arc(photoCx, photoCy, photoR, 0, Math.PI * 2); ctx.fill();
      const initials = (raffle.winnerName || "H2").split(/\s+/).filter(Boolean).slice(0,2).map(x => x[0]).join("").toUpperCase();
      glowText(initials, photoCx, photoCy + 8, 122, "#ffffff");
    }

    // Anéis gamer da foto.
    for (const [r, width, color, blur] of [[218, 15, gold, 28], [235, 5, neonViolet, 22]] as const) {
      ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = width; ctx.shadowColor = color; ctx.shadowBlur = blur;
      ctx.beginPath(); ctx.arc(photoCx, photoCy, r, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
    }

    // Coroa geométrica.
    ctx.save(); ctx.translate(centerX, 350); ctx.fillStyle = gold; ctx.shadowColor = gold; ctx.shadowBlur = 24;
    ctx.beginPath(); ctx.moveTo(-72, 34); ctx.lineTo(-92, -28); ctx.lineTo(-36, 4); ctx.lineTo(0, -62); ctx.lineTo(38, 4); ctx.lineTo(94, -28); ctx.lineTo(72, 34); ctx.closePath(); ctx.fill();
    ctx.fillStyle = orange; ctx.fillRect(-72, 38, 144, 18); ctx.restore();

    // Nome.
    neonPanel(95, 860, 890, 126);
    const winnerName = (raffle.winnerName || "").toUpperCase();
    const nameSize = fitText(winnerName, 810, 54, 34);
    glowText(winnerName, centerX, 924, nameSize, "#ffffff", 820);

    // Número campeão.
    neonPanel(115, 1022, 850, 315, orange, neonPurple);
    glowText(`#${raffle.winnerNumber}`, centerX, 1174, 210, gold, 760);

    // Informações.
    neonPanel(155, 1372, 770, 108);
    ctx.fillStyle = "#ffffff"; ctx.textAlign = "center"; ctx.font = "800 42px Arial";
    const prizeLabel = `${raffle.prizeRank ?? 1}º PRÊMIO — ${raffle.prizeDescription || "Conforme as regras"}`;
    glowText(prizeLabel, centerX, 1434, fitText(prizeLabel, 680, 40, 12), gold, 700);

    neonPanel(155, 1503, 770, 108, neonPurple, neonPurple);
    ctx.fillStyle = "#ffffff"; ctx.font = "800 42px Arial"; ctx.textAlign = "center";
    ctx.fillText(formatDrawDate(raffle.drawnAt), centerX, 1568);

    // Parabéns.
    neonPanel(125, 1642, 830, 126, orange, neonPurple);
    glowText("PARABÉNS!", centerX, 1705, 70, gold, 700);

    ctx.fillStyle = "rgba(255,255,255,.65)";
    ctx.font = "700 30px Arial";
    ctx.textAlign = "center";
    ctx.fillText("h2colombiano.com", centerX, 1845);

    try {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png", 1));
      if (!blob) throw new Error("Falha ao gerar imagem.");
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `ganhador-sorteio-${raffle.id}-${raffle.winnerNumber}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      if (!photoLoaded) toast.warning("Arte criada, mas a foto do ganhador não pôde ser carregada. Verifique o cadastro.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Erro ao gerar arte do ganhador.");
    }
  };

  const formatPhone = (phone: string) => {
    const digits = String(phone || "").replace(/\D/g, "");
    if (digits.length === 13 && digits.startsWith("55")) return `+55 (${digits.slice(2,4)}) ${digits.slice(4,9)}-${digits.slice(9)}`;
    if (digits.length === 11) return `(${digits.slice(0,2)}) ${digits.slice(2,7)}-${digits.slice(7)}`;
    if (digits.length === 10) return `(${digits.slice(0,2)}) ${digits.slice(2,6)}-${digits.slice(6)}`;
    return phone;
  };

  // Emoticons do texto do WhatsApp são montados por code point, sem caracteres
  // emoji literais no bundle. Isso evita o U+FFFD (losango com ?) visto no WhatsApp.
  const whatsappEmoji = {
    ticket: String.fromCodePoint(0x1f39f) + String.fromCharCode(0xfe0f),
    trophy: String.fromCodePoint(0x1f3c6),
    clipboard: String.fromCodePoint(0x1f4cb),
    paid: String.fromCharCode(0x2705),
    pending: String.fromCharCode(0x23f3),
    chart: String.fromCodePoint(0x1f4ca),
    numbers: String.fromCodePoint(0x1f522),
    link: String.fromCodePoint(0x1f517),
  };

  const buildWhatsappRaffleList = (raffle: Raffle, entries: RaffleEntry[], mode: "all" | "paid" | "pending") => {
    const allEntries = [...entries].sort((a, b) => a.number - b.number);
    const filtered = mode === "all"
      ? allEntries
      : allEntries.filter(entry => entry.paymentStatus === mode);

    const paidCount = allEntries.filter(entry => entry.paymentStatus === "paid").length;
    const pendingCount = allEntries.filter(entry => entry.paymentStatus === "pending").length;
    const availableCount = Math.max(0, 100 - allEntries.length);
    const modeLabel = mode === "paid" ? "SOMENTE PAGOS" : mode === "pending" ? "AGUARDANDO PAGAMENTO" : "TODOS OS ESCOLHIDOS";

    const lines = filtered.map(entry => {
      return formatRaffleWhatsappParticipant({ number: entry.number, customerName: entry.customerName, formattedPhone: formatPhone(entry.customerPhone), paymentStatus: entry.paymentStatus });
    });

    return [
      `${whatsappEmoji.ticket} *SORTEIO H2 COLOMBIANO — LISTA ATUALIZADA*`,
      `${whatsappEmoji.trophy} *${raffle.title}*`,
      `${whatsappEmoji.clipboard} *${modeLabel}*`,
      "",
      joinRaffleWhatsappParticipants(lines),
      "",
      `${whatsappEmoji.chart} *RESUMO*`,
      `${whatsappEmoji.ticket} Escolhidos: *${allEntries.length}*`,
      `${whatsappEmoji.paid} Pagos: *${paidCount}*`,
      `${whatsappEmoji.pending} Aguardando: *${pendingCount}*`,
      `${whatsappEmoji.numbers} Disponíveis: *${availableCount}*`,
      "",
      `${whatsappEmoji.link} https://h2colombiano.com/sorteio`,
    ].join("\n").normalize("NFC");
  };

  const copyWhatsappRaffleList = async (raffle: Raffle, entries: RaffleEntry[]) => {
    const message = buildWhatsappRaffleList(raffle, entries, whatsappListMode);
    try {
      await navigator.clipboard.writeText(prepareWhatsappMessage(message));
      toast.success("Lista do WhatsApp copiada!");
    } catch {
      toast.error("Não foi possível copiar a lista.");
    }
  };

  const openWhatsappRaffleList = (raffle: Raffle, entries: RaffleEntry[]) => {
    const message = buildWhatsappRaffleList(raffle, entries, whatsappListMode);
    const whatsappUrl = buildWhatsappMessageUrl(null, message);
    window.open(whatsappUrl, "_blank");
  };

  return (
    <>
    <div className="min-h-screen bg-background">
      <AdminHeader title="Sorteios" icon={<Gift className="w-5 h-5 text-yellow-400" />} />

      <div className="container py-6 px-4 space-y-6">
        {/* Navigation Links */}
        <div className="grid grid-cols-3 md:grid-cols-6 gap-3">
          <a href="/admin/codes" className="bg-purple-600/20 border border-purple-500/40 rounded-xl p-3 text-center hover:bg-purple-600/30 transition-all">
            <Key className="w-5 h-5 text-purple-400 mx-auto mb-1" />
            <span className="text-xs font-bold text-white">Senhas Cadastro</span>
          </a>
          <a href="/admin/coupons" className="bg-green-600/20 border border-green-500/30 rounded-xl p-3 text-center hover:bg-green-600/30 transition-all">
            <Ticket className="w-5 h-5 text-green-400 mx-auto mb-1" />
            <span className="text-xs font-bold text-white">Cupons</span>
          </a>
          <a href="/admin/products" className="bg-blue-600/20 border border-blue-500/30 rounded-xl p-3 text-center hover:bg-blue-600/30 transition-all">
            <Package className="w-5 h-5 text-blue-400 mx-auto mb-1" />
            <span className="text-xs font-bold text-white">Cards</span>
          </a>
          <a href="/admin/customers" className="bg-cyan-600/20 border border-cyan-500/30 rounded-xl p-3 text-center hover:bg-cyan-600/30 transition-all">
            <Users className="w-5 h-5 text-cyan-400 mx-auto mb-1" />
            <span className="text-xs font-bold text-white">Clientes</span>
          </a>
          <a href="/admin/raffles" className="bg-yellow-600/20 border border-yellow-500/30 rounded-xl p-3 text-center hover:bg-yellow-600/30 transition-all ring-2 ring-yellow-500/50">
            <Gift className="w-5 h-5 text-yellow-400 mx-auto mb-1" />
            <span className="text-xs font-bold text-white">Sorteios</span>
          </a>
          <a href="/admin/settings" className="bg-orange-600/20 border border-orange-500/30 rounded-xl p-3 text-center hover:bg-orange-600/30 transition-all">
            <Globe className="w-5 h-5 text-orange-400 mx-auto mb-1" />
            <span className="text-xs font-bold text-white">Configurações</span>
          </a>
        </div>

        {/* Configuração de Senha do Sorteio */}
        <div className="bg-black/40 backdrop-blur-md border border-yellow-500/30 rounded-2xl p-4 md:p-6">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <Lock className="w-5 h-5 text-yellow-400" /> Acesso à Página de Sorteio
            </h3>
            <a href="/sorteio" target="_blank" rel="noopener noreferrer"
              className="flex items-center gap-1.5 text-xs text-yellow-400 hover:text-yellow-300 transition-colors">
              <ExternalLink className="w-3.5 h-3.5" /> Ver página
            </a>
          </div>
          <div className="space-y-4">

            {/* Seletor de modo de acesso */}
            <div>
              <label className="text-white/70 text-sm mb-2 block font-semibold">Modo de Acesso</label>
              <div className="grid grid-cols-2 gap-3">
                {/* Acesso Livre */}
                <button
                  type="button"
                  onClick={() => setRafflePasswordEnabled('0')}
                  className={`flex flex-col items-center gap-2 p-4 rounded-xl border-2 transition-all ${
                    rafflePasswordEnabled === '0'
                      ? 'bg-green-500/20 border-green-500 text-green-300'
                      : 'bg-white/5 border-white/10 text-white/50 hover:bg-white/10 hover:border-white/20'
                  }`}
                >
                  <Globe className="w-6 h-6" />
                  <div className="text-center">
                    <p className="font-bold text-sm">Acesso Livre</p>
                    <p className="text-xs opacity-70">Link direto, sem senha</p>
                  </div>
                  {rafflePasswordEnabled === '0' && (
                    <span className="text-xs font-bold bg-green-500/30 px-2 py-0.5 rounded-full">ATIVO</span>
                  )}
                </button>

                {/* Com Senha */}
                <button
                  type="button"
                  onClick={() => setRafflePasswordEnabled('1')}
                  className={`flex flex-col items-center gap-2 p-4 rounded-xl border-2 transition-all ${
                    rafflePasswordEnabled === '1'
                      ? 'bg-yellow-500/20 border-yellow-500 text-yellow-300'
                      : 'bg-white/5 border-white/10 text-white/50 hover:bg-white/10 hover:border-white/20'
                  }`}
                >
                  <Lock className="w-6 h-6" />
                  <div className="text-center">
                    <p className="font-bold text-sm">Com Senha</p>
                    <p className="text-xs opacity-70">Exige senha para entrar</p>
                  </div>
                  {rafflePasswordEnabled === '1' && (
                    <span className="text-xs font-bold bg-yellow-500/30 px-2 py-0.5 rounded-full">ATIVO</span>
                  )}
                </button>
              </div>

              {/* Status atual */}
              <div className={`mt-3 flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold ${
                rafflePasswordEnabled === '0'
                  ? 'bg-green-500/10 border border-green-500/30 text-green-300'
                  : 'bg-yellow-500/10 border border-yellow-500/30 text-yellow-300'
              }`}>
                {rafflePasswordEnabled === '0' ? (
                  <><Globe className="w-3.5 h-3.5" /> Qualquer pessoa com o link <span className="font-mono">/sorteio</span> entra direto, sem precisar de senha.</>
                ) : (
                  <><Lock className="w-3.5 h-3.5" /> Clientes precisam digitar a senha abaixo para acessar o sorteio.</>
                )}
              </div>
            </div>

            {/* Senha (só aparece quando modo = com senha) */}
            {rafflePasswordEnabled === '1' && (
            <div>
              <label className="text-white/70 text-sm mb-1 block">Senha de acesso</label>
              <div className="relative">
                <input
                  type={showRafflePassword ? 'text' : 'password'}
                  value={rafflePassword}
                  onChange={(e) => setRafflePassword(e.target.value)}
                  placeholder="Digite a senha exclusiva do sorteio"
                  className="w-full px-4 py-2 rounded-lg bg-white/10 border border-white/20 text-white placeholder-white/40 focus:border-yellow-500 focus:outline-none pr-10"
                />
                <button
                  type="button"
                  onClick={() => setShowRafflePassword(!showRafflePassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-white/40 hover:text-white/70"
                >
                  {showRafflePassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
            )}

            {/* Título e subtitulo da página */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="text-white/70 text-sm mb-1 block">Título da página</label>
                <input
                  type="text"
                  value={raffleTitle}
                  onChange={(e) => setRaffleTitle(e.target.value)}
                  placeholder="SORTEIO"
                  className="w-full px-4 py-2 rounded-lg bg-white/10 border border-white/20 text-white placeholder-white/40 focus:border-yellow-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="text-white/70 text-sm mb-1 block">Subtítulo</label>
                <input
                  type="text"
                  value={raffleSubtitle}
                  onChange={(e) => setRaffleSubtitle(e.target.value)}
                  placeholder="Participe do nosso sorteio exclusivo!"
                  className="w-full px-4 py-2 rounded-lg bg-white/10 border border-white/20 text-white placeholder-white/40 focus:border-yellow-500 focus:outline-none"
                />
              </div>
            </div>

            <button
              onClick={() => saveRaffleConfigMutation.mutate({
                password: rafflePassword,
                enabled: rafflePasswordEnabled,
                title: raffleTitle,
                subtitle: raffleSubtitle,
              })}
              disabled={saveRaffleConfigMutation.isPending}
              className="flex items-center gap-2 px-5 py-2 rounded-lg font-bold text-black bg-gradient-to-r from-yellow-400 to-yellow-600 hover:from-yellow-500 hover:to-yellow-700 transition-all disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              {saveRaffleConfigMutation.isPending ? 'Salvando...' : 'Salvar Configurações'}
            </button>
          </div>
        </div>

        {/* Criar novo sorteio */}
        <div className="bg-black/40 backdrop-blur-md border border-yellow-500/30 rounded-2xl p-4 md:p-6">
          <h3 className="text-base font-bold text-white mb-4 flex items-center gap-2">
            <Plus className="w-5 h-5 text-yellow-400" /> Criar Novo Sorteio
          </h3>
          <div className="space-y-3">
            <div>
              <label className="text-white/70 text-sm mb-1 block">Título *</label>
              <input type="text" value={newTitle} onChange={(e) => setNewTitle(e.target.value)}
                className="w-full px-4 py-2 rounded-lg bg-white/10 border border-white/20 text-white placeholder-white/40 focus:border-yellow-500 focus:outline-none"
                placeholder="Ex: Sorteio de Natal 2026" />
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              <div>
                <label className="text-white/70 text-sm mb-1 block">Preço por número (R$) *</label>
                <input type="text" inputMode="decimal" value={newPricePerNumber} onChange={(e) => setNewPricePerNumber(e.target.value)}
                  className="w-full px-4 py-2 rounded-lg bg-white/10 border border-white/20 text-white placeholder-white/40 focus:border-yellow-500 focus:outline-none"
                  placeholder="Ex: 5,00" />
              </div>
              <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/[0.07] p-3">
                <label className="text-white/70 text-sm mb-2 block">Pagamento desta rifa</label>
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" onClick={() => { setNewPaymentMethod("manual"); setNewAutomaticPaymentAuthorized(false); }}
                    className={`rounded-lg border px-3 py-2 text-sm font-bold ${newPaymentMethod === "manual" ? "border-cyan-300 bg-cyan-500/20 text-cyan-100" : "border-white/10 bg-white/5 text-white/60"}`}>
                    PIX manual
                  </button>
                  <button type="button" onClick={() => { setNewPaymentMethod("automatic"); setNewAutomaticPaymentAuthorized(false); }}
                    disabled={paymentReadinessLoading || !paymentReadiness?.ready}
                    title={paymentReadiness?.ready ? "Pagamento ValidraPay disponível" : "Aguarda liberação e validação da ValidraPay"}
                    className={`rounded-lg border px-3 py-2 text-sm font-bold disabled:cursor-not-allowed disabled:opacity-40 ${newPaymentMethod === "automatic" ? "border-emerald-300 bg-emerald-500/20 text-emerald-100" : "border-white/10 bg-white/5 text-white/60"}`}>
                    PIX automático
                  </button>
                </div>
                {!paymentReadiness?.ready && (
                  <p className="mt-2 text-xs text-amber-200/80">
                    {paymentReadinessLoading ? "Verificando ValidraPay..." : "Automático indisponível até a ValidraPay estar liberada e validada."}
                  </p>
                )}
                {newPaymentMethod === "automatic" && (
                  <label className="mt-3 flex items-start gap-2 text-xs text-emerald-100">
                    <input
                      type="checkbox"
                      checked={newAutomaticPaymentAuthorized}
                      onChange={(event) => setNewAutomaticPaymentAuthorized(event.target.checked)}
                      className="mt-0.5 accent-emerald-400"
                    />
                    <span>Autorizo cobranças PIX reais via ValidraPay exclusivamente nesta rifa.</span>
                  </label>
                )}
              </div>
            </div>
            <div>
              <label className="text-white/70 text-sm mb-1 block">Descrição / Regras (opcional)</label>
              <textarea value={newDescription} onChange={(e) => setNewDescription(e.target.value)}
                className="w-full px-4 py-2 rounded-lg bg-white/10 border border-white/20 text-white placeholder-white/40 focus:border-yellow-500 focus:outline-none resize-none whitespace-pre-wrap"
                rows={8} placeholder="Regras, prêmio, data do sorteio...\nUse Enter para quebras de linha." />
            </div>
            <PrizeEditor values={newPrizes} onChange={setNewPrizes} />
            <div>
              <label className="text-white/70 text-sm mb-1 block">Números por pessoa (máx.)</label>
              <div className="flex items-center gap-3">
                <input type="number" min={1} max={10} value={newMaxNumbers} onChange={(e) => setNewMaxNumbers(Math.max(1, Math.min(10, parseInt(e.target.value) || 1)))}
                  className="w-24 px-4 py-2 rounded-lg bg-white/10 border border-white/20 text-white focus:border-yellow-500 focus:outline-none text-center font-bold text-lg" />
                <span className="text-white/50 text-sm">número(s) por cadastro</span>
              </div>
            </div>
            <div className="rounded-xl border border-purple-500/30 bg-purple-500/10 p-4 space-y-3">
              <div className="flex items-center gap-2 text-purple-200 font-bold"><CalendarClock className="w-4 h-4" /> Modo do sorteio</div>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" onClick={() => setNewDrawMode("manual")} className={`rounded-lg border px-3 py-2 text-sm font-bold ${newDrawMode === "manual" ? "border-yellow-400 bg-yellow-500/20 text-yellow-200" : "border-white/10 bg-white/5 text-white/60"}`}>Manual</button>
                <button type="button" onClick={() => setNewDrawMode("automatic")} className={`rounded-lg border px-3 py-2 text-sm font-bold ${newDrawMode === "automatic" ? "border-fuchsia-400 bg-fuchsia-500/20 text-fuchsia-200" : "border-white/10 bg-white/5 text-white/60"}`}>Automático</button>
              </div>
              {newDrawMode === "automatic" && <>
                <div><label className="text-white/70 text-xs mb-1 block">Data e hora — São Paulo</label><input type="datetime-local" value={newScheduledAt} onChange={e => setNewScheduledAt(e.target.value)} className="w-full px-3 py-2 rounded-lg bg-black/30 border border-fuchsia-400/30 text-white" /></div>
                <div><label className="text-white/70 text-xs mb-1 block">Quem participa do automático</label><select value={newDrawEligibility} onChange={e => setNewDrawEligibility(e.target.value as "all"|"paid")} className="w-full px-3 py-2 rounded-lg bg-black/30 border border-fuchsia-400/30 text-white"><option value="paid">Somente números PAGOS</option><option value="all">Todos os números ocupados</option></select></div>
              </>}
            </div>
            <button onClick={handleCreate} disabled={createMutation.isPending}
              className="px-6 py-2 rounded-lg font-bold text-black bg-gradient-to-r from-yellow-400 to-yellow-600 hover:from-yellow-500 hover:to-yellow-700 transition-all disabled:opacity-50">
              {createMutation.isPending ? "Criando..." : "Criar Sorteio"}
            </button>
          </div>
        </div>

        {/* Lista de sorteios */}
        <div className="space-y-4">
          <h3 className="text-lg font-bold text-white flex items-center gap-2">
            <Gift className="w-5 h-5 text-yellow-400" /> Sorteios ({raffles?.length || 0})
          </h3>

          {isLoading && <p className="text-white/50 text-center py-8">Carregando...</p>}

          {!isLoading && (!raffles || raffles.length === 0) && (
            <p className="text-white/50 text-center py-8">Nenhum sorteio criado ainda.</p>
          )}

          {raffles?.map((raffle: Raffle) => (
            <div key={raffle.id} className="bg-black/40 backdrop-blur-md border border-white/10 rounded-2xl p-4">
              {editingId === raffle.id ? (
                /* Modo edição */
                <div className="space-y-3">
                  <div>
                    <label className="text-white/70 text-sm mb-1 block">Título</label>
                    <input type="text" value={editTitle} onChange={(e) => setEditTitle(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-white/10 border border-white/20 text-white focus:border-yellow-500 focus:outline-none" />
                  </div>
                  <div>
                    <label className="text-white/70 text-sm mb-1 block">Descrição / Regras</label>
                    <textarea value={editDescription} onChange={(e) => setEditDescription(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-white/10 border border-white/20 text-white focus:border-yellow-500 focus:outline-none resize-none whitespace-pre-wrap" rows={8} />
                  </div>
                  <PrizeEditor values={editPrizes} onChange={setEditPrizes} disabled={raffle.prizesLocked || raffle.autoDrawState === "processing"} />
                  <div>
                    <label className="text-white/70 text-sm mb-1 block">Números por pessoa (máx.)</label>
                    <div className="flex items-center gap-3">
                      <input type="number" min={1} max={10} value={editMaxNumbers} onChange={(e) => setEditMaxNumbers(Math.max(1, Math.min(10, parseInt(e.target.value) || 1)))}
                        className="w-24 px-3 py-2 rounded-lg bg-white/10 border border-white/20 text-white focus:border-yellow-500 focus:outline-none text-center font-bold text-lg" />
                      <span className="text-white/50 text-sm">número(s) por cadastro</span>
                    </div>
                  </div>
                  {renderPaymentMethodControl(raffle)}
                  <div className="rounded-xl border border-purple-500/30 bg-purple-500/10 p-4 space-y-3">
                    <div className="flex items-center gap-2 text-purple-200 font-bold"><CalendarClock className="w-4 h-4" /> Execução do sorteio</div>
                    <div className="grid grid-cols-2 gap-2">
                      <button type="button" onClick={() => setEditDrawMode("manual")} className={`rounded-lg border px-3 py-2 text-sm font-bold ${editDrawMode === "manual" ? "border-yellow-400 bg-yellow-500/20 text-yellow-200" : "border-white/10 bg-white/5 text-white/60"}`}>Manual</button>
                      <button type="button" onClick={() => setEditDrawMode("automatic")} className={`rounded-lg border px-3 py-2 text-sm font-bold ${editDrawMode === "automatic" ? "border-fuchsia-400 bg-fuchsia-500/20 text-fuchsia-200" : "border-white/10 bg-white/5 text-white/60"}`}>Automático</button>
                    </div>
                    {editDrawMode === "automatic" && <>
                      <div><label className="text-white/70 text-xs mb-1 block">Data e hora — São Paulo</label><input type="datetime-local" value={editScheduledAt} onChange={e => setEditScheduledAt(e.target.value)} className="w-full px-3 py-2 rounded-lg bg-black/30 border border-fuchsia-400/30 text-white" /></div>
                      <div><label className="text-white/70 text-xs mb-1 block">Participantes elegíveis</label><select value={editDrawEligibility} onChange={e => setEditDrawEligibility(e.target.value as "all"|"paid")} className="w-full px-3 py-2 rounded-lg bg-black/30 border border-fuchsia-400/30 text-white"><option value="paid">Somente números PAGOS</option><option value="all">Todos os números ocupados</option></select></div>
                    </>}
                  </div>
                  <div className="flex gap-2">
                    <button onClick={() => handleUpdate(raffle.id)} className="px-4 py-1.5 rounded-lg bg-yellow-500 text-black font-bold text-sm">Salvar</button>
                    <button onClick={() => setEditingId(null)} className="px-4 py-1.5 rounded-lg bg-white/10 text-white text-sm">Cancelar</button>
                  </div>
                </div>
              ) : (
                /* Modo visualização */
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h4 className="font-bold text-white text-lg">{raffle.title}</h4>
                      <span className={`text-xs px-2 py-0.5 rounded-full font-bold ${
                        raffle.status === "open" ? "bg-green-500/20 text-green-400 border border-green-500/40" :
                        raffle.status === "closed" ? "bg-red-500/20 text-red-400 border border-red-500/40" :
                        "bg-yellow-500/20 text-yellow-400 border border-yellow-500/40"
                      }`}>
                        {raffle.status === "open" ? "Ativo" : raffle.status === "closed" ? "Desativado" : "Sorteado"}
                      </span>
                    </div>
                    <span className="text-white/40 text-xs">{new Date(raffle.createdAt).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })}</span>
                  </div>

                  {raffle.description && <p className="text-white/60 text-sm mb-3 whitespace-pre-line">{raffle.description}</p>}
                  <div className="mb-3 rounded-lg border border-yellow-500/20 p-3 text-sm text-yellow-100">
                    {(raffle.prizes || [""]).map((prize, index) => <p key={index} className="break-words"><strong>{index + 1}º prêmio:</strong> {prize || "Conforme as regras"}</p>)}
                  </div>
                  <div className="mb-3 rounded-lg border border-cyan-500/20 bg-cyan-500/[0.06] px-3 py-2 text-sm text-cyan-100/90">
                    {raffle.pricePerNumberCents == null
                      ? "Rifa antiga sem preço por número configurado."
                      : `R$ ${(raffle.pricePerNumberCents / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2 })} por número · PIX ${raffle.paymentMethod === "automatic" ? "automático" : "manual"}`}
                  </div>
                  <div className="mb-3">{renderPaymentMethodControl(raffle)}</div>
                  {raffle.paymentMethod === "automatic" && (
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-500/25 bg-emerald-500/[0.06] p-3">
                      <p className="text-sm text-emerald-100">
                        {Number(raffle.automaticPaymentAuthorized) === 1
                          ? "Cobranças automáticas autorizadas. Pagamentos existentes seguem com confirmação e conciliação."
                          : "Novas cobranças estão bloqueadas até autorização explícita para esta rifa."}
                      </p>
                      <button
                        type="button"
                        onClick={() => void handleAutomaticPaymentAuthorization(raffle)}
                        disabled={automaticPaymentAuthorizationMutation.isPending || (
                          Number(raffle.automaticPaymentAuthorized) !== 1 &&
                          (!paymentReadiness?.ready || raffle.status !== "open" || Number(raffle.pricePerNumberCents || 0) < 51)
                        )}
                        className="rounded-lg border border-emerald-300/30 bg-emerald-500/15 px-3 py-1.5 text-xs font-bold text-emerald-100 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        {Number(raffle.automaticPaymentAuthorized) === 1 ? "Bloquear novas cobranças" : "Autorizar PIX automático"}
                      </button>
                      {Number(raffle.automaticPaymentAuthorized) !== 1 && !paymentReadiness?.ready && (
                        <p className="w-full text-xs text-amber-200">ValidraPay precisa estar pronta antes de autorizar cobranças reais.</p>
                      )}
                      {Number(raffle.automaticPaymentAuthorized) !== 1 && raffle.status !== "open" && (
                        <p className="w-full text-xs text-amber-200">Abra a rifa antes de autorizar novas cobranças.</p>
                      )}
                    </div>
                  )}
                  {raffle.status !== "drawn" && (
                    <div className={`mb-3 rounded-lg border p-3 text-sm ${raffle.drawMode === "automatic" ? "border-fuchsia-500/30 bg-fuchsia-500/10" : "border-white/10 bg-white/5"}`}>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-white">{raffle.drawMode === "automatic" ? "⏰ SORTEIO AUTOMÁTICO" : "▶ SORTEIO MANUAL"}</span>
                        {raffle.drawMode === "automatic" && <span className="text-fuchsia-200">{formatDrawDate(raffle.scheduledDrawAt)}</span>}
                        {raffle.drawMode === "automatic" && <span className="text-xs text-white/50">• {raffle.drawEligibility === "all" ? "todos os números" : "somente pagos"}</span>}
                        {raffle.autoDrawState === "failed" && <span className="text-red-300 text-xs">⚠ {raffle.autoDrawError || "Falha no automático"}</span>}
                      </div>
                    </div>
                  )}

                  {/* Resultado do sorteio */}
                  {raffle.status === "drawn" && (raffle.prizeWinners || []).map(winner => {
                    const prizeRaffle: Raffle = { ...raffle, prizeRank: winner.rank, prizeDescription: winner.description,
                      winnerNumber: winner.number, winnerName: winner.name, winnerPhone: winner.phone,
                      winnerEmail: winner.email, winnerProfilePhotoUrl: winner.photoUrl, prizeStatus: winner.status };
                    return (
                    <div key={winner.rank} className="bg-yellow-500/10 border border-yellow-500/30 rounded-xl p-4 mb-3">
                      <div className="flex flex-col md:flex-row gap-4">
                        {prizeRaffle.winnerProfilePhotoUrl ? <img src={prizeRaffle.winnerProfilePhotoUrl} alt="Foto do ganhador" className="w-24 h-24 rounded-full object-cover border-4 border-yellow-400 self-center md:self-start" /> : <div className="w-24 h-24 rounded-full bg-yellow-500/20 border-4 border-yellow-400 flex items-center justify-center text-3xl self-center md:self-start">🏆</div>}
                        <div className="flex-1">
                          <p className="text-yellow-400 font-black flex items-center gap-1 text-lg"><Trophy className="w-5 h-5" /> {winner.rank}º PRÊMIO — GANHADOR</p>
                          {winner.description && <p className="text-yellow-100 break-words">{winner.description}</p>}
                          <p className="text-white font-bold text-xl">{prizeRaffle.winnerName}</p>
                          <p className="text-yellow-300 text-3xl font-black">#{prizeRaffle.winnerNumber}</p>
                          <p className="text-white/60 text-sm">{prizeRaffle.winnerPhone && formatPhone(prizeRaffle.winnerPhone)}</p>
                          <p className="text-white/60 text-sm">{formatDrawDate(prizeRaffle.drawnAt)}</p>
                          <p className="text-xs text-white/40 mt-1">Status do prêmio: {prizeRaffle.prizeStatus === "pix_requested" ? "PIX solicitado" : prizeRaffle.prizeStatus === "pix_received" ? "PIX recebido" : prizeRaffle.prizeStatus === "paid" ? "Prêmio pago" : "Aguardando contato"}</p>
                        </div>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 mt-4">
                        <button type="button" onClick={() => openWinnerWhatsapp(prizeRaffle, false)} className="rounded-lg bg-green-600/20 border border-green-500/30 text-green-200 px-3 py-2 text-xs font-bold flex items-center justify-center gap-1"><MessageCircle className="w-4 h-4" /> WhatsApp</button>
                        <button type="button" onClick={() => openWinnerWhatsapp(prizeRaffle, true)} className="rounded-lg bg-emerald-600/20 border border-emerald-500/30 text-emerald-200 px-3 py-2 text-xs font-bold flex items-center justify-center gap-1"><CreditCard className="w-4 h-4" /> Pedir PIX</button>
                        <button type="button" onClick={() => void downloadWinnerCard(prizeRaffle)} className="rounded-lg bg-purple-600/20 border border-purple-500/30 text-purple-200 px-3 py-2 text-xs font-bold flex items-center justify-center gap-1"><ImageDown className="w-4 h-4" /> Arte do ganhador</button>
                        <button type="button" onClick={() => prizeStatusMutation.mutate({ id: prizeRaffle.id, rank: winner.rank, status: prizeRaffle.prizeStatus === "paid" ? "awaiting_contact" : "paid" })} className="rounded-lg bg-yellow-600/20 border border-yellow-500/30 text-yellow-200 px-3 py-2 text-xs font-bold">{prizeRaffle.prizeStatus === "paid" ? "Reabrir prêmio" : "✓ Marcar pago"}</button>
                      </div>
                    </div>
                    );
                  })}

                  {/* Ações */}
                  <div className="flex flex-wrap gap-2 mt-3">
                    {raffle.status !== "drawn" && (
                      <button onClick={() => handleToggleStatus(raffle)}
                        className={`flex items-center gap-1 px-3 py-1.5 rounded-lg text-sm font-medium transition-all ${
                          raffle.status === "open" 
                            ? "bg-red-500/20 text-red-400 hover:bg-red-500/30 border border-red-500/30" 
                            : "bg-green-500/20 text-green-400 hover:bg-green-500/30 border border-green-500/30"
                        }`}>
                        {raffle.status === "open" ? <><EyeOff className="w-4 h-4" /> Desativar</> : <><Eye className="w-4 h-4" /> Ativar</>}
                      </button>
                    )}

                    {raffle.status === "open" && (
                      <button onClick={() => handleDraw(raffle.id)}
                        className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-sm font-medium bg-yellow-500/20 text-yellow-400 hover:bg-yellow-500/30 border border-yellow-500/30 transition-all">
                        <Play className="w-4 h-4" /> Sortear
                      </button>
                    )}

                    <button onClick={() => { setViewingId(viewingId === raffle.id ? null : raffle.id); }}
                      className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-sm font-medium bg-blue-500/20 text-blue-400 hover:bg-blue-500/30 border border-blue-500/30 transition-all">
                      <Users className="w-4 h-4" /> Ver Números
                    </button>

                    {raffle.status !== "drawn" && (
                      <button onClick={() => { setEditingId(raffle.id); setEditTitle(raffle.title); setEditDescription(raffle.description || ""); setEditPrizes(raffle.prizes || [""]); setOriginalPrizes(raffle.prizes || [""]); setEditMaxNumbers(raffle.maxNumbersPerPerson ?? 1); setEditDrawMode(raffle.drawMode || "manual"); setEditScheduledAt(toSaoPauloInput(raffle.scheduledDrawAt)); setEditDrawEligibility(raffle.drawEligibility || "paid"); }}
                        className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-sm font-medium bg-white/10 text-white/70 hover:bg-white/20 border border-white/20 transition-all">
                        <Edit2 className="w-4 h-4" /> Editar
                      </button>
                    )}

                    <button onClick={() => handleDelete(raffle.id)}
                      className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-sm font-medium bg-red-500/10 text-red-400 hover:bg-red-500/20 border border-red-500/20 transition-all">
                      <Trash2 className="w-4 h-4" /> Excluir
                    </button>
                  </div>

                  {/* Tabela de números escolhidos */}
                  {viewingId === raffle.id && viewingRaffle && (
                    <div className="mt-4 bg-black/30 border border-white/10 rounded-lg p-4">
                      <h5 className="font-bold text-white mb-3 flex items-center gap-2">
                        <Users className="w-4 h-4 text-blue-400" /> Números Escolhidos ({viewingRaffle.entries?.length || 0})
                      </h5>

                      <div className="mb-4 rounded-xl border border-green-500/25 bg-green-500/[0.07] p-3">
                        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                          <div>
                            <p className="flex items-center gap-2 text-sm font-black text-green-300">
                              <MessageCircle className="h-4 w-4" /> Lista para WhatsApp
                            </p>
                            <p className="mt-1 text-xs text-white/50">Somente leitura: usa a lista atual deste sorteio sem alterar números, pagamentos ou participantes.</p>
                          </div>
                          <div className="flex flex-wrap gap-2">
                            <button type="button" onClick={() => setWhatsappListMode("all")}
                              className={`rounded-lg border px-3 py-1.5 text-xs font-bold transition-all ${whatsappListMode === "all" ? "border-blue-400/50 bg-blue-500/20 text-blue-200" : "border-white/10 bg-white/5 text-white/60 hover:bg-white/10"}`}>
                              Todos
                            </button>
                            <button type="button" onClick={() => setWhatsappListMode("paid")}
                              className={`rounded-lg border px-3 py-1.5 text-xs font-bold transition-all ${whatsappListMode === "paid" ? "border-green-400/50 bg-green-500/20 text-green-200" : "border-white/10 bg-white/5 text-white/60 hover:bg-white/10"}`}>
                              Pagos
                            </button>
                            <button type="button" onClick={() => setWhatsappListMode("pending")}
                              className={`rounded-lg border px-3 py-1.5 text-xs font-bold transition-all ${whatsappListMode === "pending" ? "border-orange-400/50 bg-orange-500/20 text-orange-200" : "border-white/10 bg-white/5 text-white/60 hover:bg-white/10"}`}>
                              Aguardando
                            </button>
                          </div>
                        </div>
                        <div className="mt-3 flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => void copyWhatsappRaffleList(raffle, (viewingRaffle.entries ?? []) as RaffleEntry[])}
                            disabled={!viewingRaffle.entries?.length}
                            className="inline-flex items-center gap-2 rounded-lg border border-cyan-400/30 bg-cyan-500/15 px-3 py-2 text-xs font-black text-cyan-200 transition hover:bg-cyan-500/25 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            <Copy className="h-4 w-4" /> COPIAR LISTA
                          </button>
                          <button
                            type="button"
                            onClick={() => openWhatsappRaffleList(raffle, (viewingRaffle.entries ?? []) as RaffleEntry[])}
                            disabled={!viewingRaffle.entries?.length}
                            className="inline-flex items-center gap-2 rounded-lg border border-green-400/30 bg-green-500/20 px-3 py-2 text-xs font-black text-green-100 transition hover:bg-green-500/30 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            <MessageCircle className="h-4 w-4" /> ABRIR WHATSAPP
                          </button>
                        </div>
                      </div>
                      {(!viewingRaffle.entries || viewingRaffle.entries.length === 0) ? (
                        <p className="text-white/50 text-sm">Nenhum número escolhido ainda.</p>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full text-sm">
                            <thead>
                              <tr className="text-white/50 border-b border-white/10">
                                <th className="text-left py-2 px-2">Nº</th>
                                <th className="text-left py-2 px-2">Nome</th>
                                <th className="text-left py-2 px-2">Telefone</th>
                                <th className="text-left py-2 px-2">Data/Hora</th>
                                <th className="text-left py-2 px-2">Pagamento</th>
                                <th className="text-left py-2 px-2">Ação</th>
                              </tr>
                            </thead>
                            <tbody>
                              {viewingRaffle.entries.filter((entry: RaffleEntry, index: number, all: RaffleEntry[]) =>
                                !entry.manualPaymentGroupId || all.findIndex(item => item.manualPaymentGroupId === entry.manualPaymentGroupId) === index
                              ).map((entry: RaffleEntry) => {
                                const group: RaffleEntry[] = entry.manualPaymentGroupId
                                  ? viewingRaffle.entries.filter((item: RaffleEntry) => item.manualPaymentGroupId === entry.manualPaymentGroupId)
                                  : [entry];
                                const numbers = group.map(item => item.number);
                                const groupPaid = group.every(item => item.paymentStatus === "paid");
                                const groupPending = group.every(item => item.paymentStatus === "pending");
                                const total = group.reduce((sum, item) => sum + Number(item.paymentAmountCents || 0), 0);
                                const hasBank = group.some(item => item.paymentExternalId || item.paymentChargeId);
                                const hasProof = group.some(item => item.paymentProofUrl || item.paymentProofMimeType);
                                const sameProof = Boolean(entry.paymentProofUrl) && group.every(item => item.paymentProofUrl === entry.paymentProofUrl && item.paymentProofMimeType === entry.paymentProofMimeType);
                                const canReviewProof = raffle.status === "open" && raffle.autoDrawState !== "processing" && raffle.paymentMethod === "manual" &&
                                  groupPending && !hasBank && sameProof && !numbers.some(n => isPrizeWinner(raffle, n));
                                const openProofReview = (action: "request_new" | "release") => {
                                  if (!canReviewProof || !entry.paymentProofUrl) return;
                                  setReviewReason(""); setBankChecked(false);
                                  setProofReview({ raffleId: raffle.id, entryId: entry.id, entryIds: group.map(item => item.id), numbers,
                                    name: entry.customerName, manualGroupId: entry.manualPaymentGroupId || undefined,
                                    expectedProofUrl: entry.paymentProofUrl, expectedProofMimeType: entry.paymentProofMimeType || null, action, amountCents: total });
                                };
                                return (
                                <tr key={entry.id} className={`border-b border-white/5 ${isPrizeWinner(raffle, entry.number) ? 'bg-yellow-500/10' : ''}`}>
                                  <td className={`py-2 px-2 font-bold ${isPrizeWinner(raffle, entry.number) ? 'text-yellow-400' : 'text-white'}`}>
                                    {numbers.map(n => `#${n}`).join(", ")} {numbers.some(n => isPrizeWinner(raffle, n)) && <Trophy className="w-3 h-3 inline text-yellow-400" />}
                                    {entry.manualPaymentGroupId && <div className="mt-1 text-xs text-cyan-200">{group.length} números · R$ {(total / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>}
                                  </td>
                                  <td className="py-2 px-2 text-white/80">{entry.customerName}</td>
                                  <td className="py-2 px-2 text-white/60">{formatPhone(entry.customerPhone)}</td>
                                  <td className="py-2 px-2 text-white/40">
                                    <div>{new Date(entry.createdAt).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })}</div>
                                    <div className="text-[10px] text-white/30">{new Date(entry.createdAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' })}</div>
                                  </td>
                                  <td className="py-2 px-2">
                                    <button
                                      onClick={() => {
                                        if (!window.confirm(groupPaid
                                          ? "Voltar o pagamento para aguardando? Verifique a conciliação antes de continuar."
                                          : `Confirme que conferiu no banco o recebimento de R$ ${(total / 100).toLocaleString("pt-BR", {minimumFractionDigits: 2, maximumFractionDigits: 2})} referente aos números ${numbers.map(n => "#" + n).join(", ")}.`)) return;
                                        updateEntryPaymentMutation.mutate({ entryId: entry.id, paymentStatus: groupPaid ? 'pending' : 'paid', manualGroupId: entry.manualPaymentGroupId || undefined });
                                      }}
                                      disabled={updateEntryPaymentMutation.isPending || raffle.paymentMethod === "automatic" || hasBank || (!groupPaid && !groupPending) || Boolean(entry.manualPaymentGroupId && !groupPaid && !sameProof)}
                                      title={hasBank ? "A ValidraPay confirma este pagamento automaticamente." : entry.manualPaymentGroupId ? "Conferir o comprovante e confirmar o conjunto completo." : undefined}
                                      className={`px-2 py-1 rounded text-xs font-semibold transition-colors border ${
                                        entry.paymentStatus === 'paid'
                                          ? 'bg-green-600/30 hover:bg-green-600/60 text-green-300 border-green-500/30'
                                          : 'bg-orange-600/30 hover:bg-orange-600/60 text-orange-300 border-orange-500/30'
                                      }`}
                                    >
                                      {groupPaid ? (entry.manualPaymentGroupId ? '✓ Todos pagos' : '✓ Pago') : entry.manualPaymentGroupId ? (sameProof ? 'Conferir e confirmar todos' : 'Aguardando comprovante único') : 'Aguardando'}
                                    </button>
                                    {entry.paymentProofUrl && (
                                      <a href={entry.paymentProofUrl} target="_blank" rel="noopener noreferrer"
                                        className="mt-1 block text-xs text-cyan-300 underline underline-offset-2">
                                        {entry.manualPaymentGroupId ? "Ver comprovante único" : "Ver comprovante"}
                                      </a>
                                    )}
                                  </td>
                                  <td className="py-2 px-2">
                                    {canReviewProof ? (
                                      <div className="flex min-w-[9rem] flex-col gap-1.5">
                                        <button type="button" disabled={reviewProofMutation.isPending} onClick={() => openProofReview("request_new")}
                                          className="rounded-lg border border-amber-400/40 bg-amber-500/15 px-2 py-2 text-xs font-black text-amber-200 hover:bg-amber-500/30 disabled:opacity-50">RECUSAR / PEDIR NOVO</button>
                                        <button type="button" disabled={reviewProofMutation.isPending} onClick={() => openProofReview("release")}
                                          className="rounded-lg border border-red-400/40 bg-red-500/15 px-2 py-2 text-xs font-black text-red-200 hover:bg-red-500/30 disabled:opacity-50">RECUSAR E LIBERAR</button>
                                      </div>
                                    ) : raffle.status === 'open' && !numbers.some(n => isPrizeWinner(raffle, n)) && groupPending &&
                                      !hasBank && !hasProof ? (
                                      <button
                                        onClick={() => setConfirmRemoveEntry({ entryId: entry.id, raffleId: raffle.id, number: entry.number, name: entry.customerName, manualGroupId: entry.manualPaymentGroupId || undefined, numbers })}
                                        className="inline-flex items-center gap-1 rounded-lg border border-red-400/40 bg-red-500/15 px-2.5 py-1.5 text-xs font-black text-red-200 transition hover:bg-red-500/30 hover:text-white"
                                        title="Remover reserva não paga e devolver o número para disponível"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" /> {entry.manualPaymentGroupId ? "LIBERAR CONJUNTO" : "LIBERAR Nº"}
                                      </button>
                                    ) : groupPaid ? (
                                      <span className="inline-flex items-center gap-1 rounded-lg border border-green-500/20 bg-green-500/10 px-2 py-1 text-[10px] font-bold text-green-300">
                                        <Lock className="w-3 h-3" /> PROTEGIDO
                                      </span>
                                    ) : hasBank ? (
                                      <span className="inline-flex items-center gap-1 rounded-lg border border-cyan-500/20 bg-cyan-500/10 px-2 py-1 text-[10px] font-bold text-cyan-200">
                                        <Lock className="w-3 h-3" /> PIX EM CONCILIAÇÃO AUTOMÁTICA
                                      </span>
                                    ) : null}
                                  </td>
                                </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}

                      {!!viewingRaffle.manualProofReviews?.length && (
                        <details className="mt-4 rounded-xl border border-amber-400/25 bg-amber-500/5 p-3">
                          <summary className="cursor-pointer text-sm font-bold text-amber-200">Histórico de comprovantes recusados ({viewingRaffle.manualProofReviews.length})</summary>
                          {viewingRaffle.manualProofReviews.map(item => (
                            <div key={String(item.id)} className="mt-3 space-y-1 border-t border-white/10 pt-3 text-xs">
                              <p className="font-bold text-white">#{item.number} · {item.customerName} · R$ {(Number(item.paymentAmountCents) / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}</p>
                              <p className="text-amber-200">{item.action === "release" ? "Recusado e liberado sem lançamento financeiro" : "Recusado · solicitado novo comprovante"}</p>
                              <p className="break-words text-white/70">Motivo: {item.reason}</p>
                              <p className="text-white/55">{item.reviewedBy} · {new Date(item.reviewedAt).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}</p>
                              <a href={item.proofUrl} target="_blank" rel="noopener noreferrer" className="text-cyan-300 underline">Ver comprovante original</a>
                            </div>
                          ))}
                        </details>
                      )}
                      {!!viewingRaffle.unpaidChargeHistory?.length && (
                        <div className="mt-4 rounded-xl border border-white/10 bg-white/5 p-3">
                          <h5 className="text-sm font-bold text-white">Histórico de reservas encerradas sem pagamento</h5>
                          {viewingRaffle.unpaidChargeHistory.map(item => (
                            <div key={item.entryId} className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-2 text-xs">
                              <span className="text-white">#{item.number} · {item.customerName}</span>
                              <span className={item.reviewRequired ? "font-bold text-amber-300" : "text-emerald-300"}>
                                {item.reviewRequired ? "ATENÇÃO: movimentação bancária posterior — conferir" : "Liberado sem lançamento financeiro"}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Grid visual dos números */}
                      <div className="mt-4">
                        <p className="text-white/50 text-xs mb-2">Mapa de números:</p>
                        <div className="grid grid-cols-10 gap-1">
                          {Array.from({ length: 100 }, (_, i) => i + 1).map(num => {
                            const entry = viewingRaffle.entries?.find((e: RaffleEntry) => e.number === num);
                            const isWinner = isPrizeWinner(raffle, num);
                            const isPending = entry?.paymentStatus === 'pending';
                            const canReleasePending = Boolean(entry && isPending && raffle.status === 'open' && !isWinner && !entry.manualPaymentGroupId && !entry.paymentExternalId && !entry.paymentChargeId && !entry.paymentProofUrl && !entry.paymentProofMimeType);
                            return (
                              <button
                                type="button"
                                key={num}
                                disabled={!canReleasePending}
                                onClick={() => {
                                  if (!entry || !canReleasePending) return;
                                  setConfirmRemoveEntry({ entryId: entry.id, raffleId: raffle.id, number: entry.number, name: entry.customerName });
                                }}
                                title={entry
                                  ? `${entry.customerName} - ${formatPhone(entry.customerPhone)} - ${entry.paymentStatus === 'paid' ? 'PAGO' : 'NÃO PAGO'}${canReleasePending ? ' — clique para liberar' : ''}`
                                  : `Número ${num} - Disponível`}
                                className={`aspect-square rounded text-[10px] flex items-center justify-center font-bold border transition ${
                                  isWinner ? 'bg-yellow-500 text-black ring-2 ring-yellow-300 border-yellow-300' :
                                  entry?.paymentStatus === 'paid' ? 'bg-green-600/50 text-white border-green-400/30 cursor-default' :
                                  entry ? 'bg-orange-600/45 text-orange-100 border-orange-400/40 hover:bg-red-600/60 hover:border-red-400 cursor-pointer' :
                                  'bg-white/5 text-white/30 border-white/5 cursor-default'
                                }`}
                              >
                                {num}
                              </button>
                            );
                          })}
                        </div>
                        <div className="flex items-center gap-4 mt-2 text-[10px] text-white/50">
                          <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded bg-white/5"></span> Disponível</span>
                          <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded bg-orange-600/60"></span> Não pago — clique se a reserva estiver liberável</span>
                          <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded bg-green-600/60"></span> Pago</span>
                          <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded bg-yellow-500"></span> Ganhador</span>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
    {proofReview && (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 backdrop-blur-sm">
        <div role="dialog" aria-modal="true" aria-labelledby="proof-review-title" className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-2xl border border-amber-400/30 bg-gray-900 p-5 shadow-2xl">
          <h3 id="proof-review-title" className="text-lg font-black text-white">{proofReview.action === "release" ? "Recusar e liberar reserva?" : "Recusar e solicitar novo comprovante?"}</h3>
          <p className="mt-2 text-sm text-yellow-200">{proofReview.numbers.map(n => "#" + n).join(", ")} · {proofReview.name} · R$ {(proofReview.amountCents / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}</p>
          <p className="mt-3 text-sm text-white/70">{proofReview.action === "release" ? "Os números voltarão a ficar disponíveis. Nenhum pagamento será lançado." : "A reserva será mantida e o cliente poderá anexar outro comprovante."} O arquivo original e o motivo serão registrados no histórico.</p>
          <a href={proofReview.expectedProofUrl} target="_blank" rel="noopener noreferrer" className="mt-3 block text-sm font-bold text-cyan-300 underline">Conferir comprovante</a>
          <label className="mt-4 block text-sm font-bold text-white">Motivo da recusa
            <textarea value={reviewReason} onChange={e => setReviewReason(e.target.value)} maxLength={500} rows={3} disabled={reviewProofMutation.isPending}
              placeholder="Ex.: valor não localizado no extrato" className="mt-2 w-full rounded-lg border border-white/20 bg-black/30 p-3 text-sm text-white" />
          </label>
          <label className="mt-3 flex items-start gap-2 rounded-lg border border-amber-400/25 bg-amber-400/10 p-3 text-sm text-amber-100">
            <input type="checkbox" checked={bankChecked} onChange={e => setBankChecked(e.target.checked)} disabled={reviewProofMutation.isPending} className="mt-1" />
            Conferi o extrato bancário e confirmei que o pagamento desta reserva não foi recebido.
          </label>
          <div className="mt-4 flex flex-col gap-2 sm:flex-row">
            <button type="button" disabled={reviewProofMutation.isPending} onClick={() => setProofReview(null)} className="flex-1 rounded-lg bg-white/10 px-3 py-3 text-sm font-bold text-white">Cancelar</button>
            <button type="button" disabled={!bankChecked || !reviewReason.trim() || reviewProofMutation.isPending}
              onClick={() => {
                if (!bankChecked || !reviewReason.trim() || reviewProofMutation.isPending) return;
                reviewProofMutation.mutate({ raffleId: proofReview.raffleId, entryId: proofReview.entryId, entryIds: proofReview.entryIds,
                  manualGroupId: proofReview.manualGroupId, expectedProofUrl: proofReview.expectedProofUrl,
                  expectedProofMimeType: proofReview.expectedProofMimeType, action: proofReview.action, reason: reviewReason.trim(), bankChecked: true });
              }} className="flex-1 rounded-lg bg-red-600 px-3 py-3 text-sm font-black text-white disabled:opacity-40">
              {reviewProofMutation.isPending ? "Registrando..." : proofReview.action === "release" ? "RECUSAR E LIBERAR" : "SOLICITAR NOVO"}
            </button>
          </div>
        </div>
      </div>
    )}
    {/* Modal de confirmação: liberar número */}
      {confirmRemoveEntry && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4" onClick={() => setConfirmRemoveEntry(null)}>
          <div className="bg-gray-900 border border-red-500/40 rounded-2xl shadow-2xl max-w-sm w-full p-6" onClick={e => e.stopPropagation()}>
            <h3 className="text-lg font-bold text-white mb-2">{confirmRemoveEntry.manualGroupId ? "Liberar todos os números do conjunto?" : `Liberar número ${confirmRemoveEntry.number}?`}</h3>
            <p className="text-white/60 text-sm mb-6">
              {confirmRemoveEntry.manualGroupId ? "Números " : "Número "}<span className="text-yellow-400 font-bold">{(confirmRemoveEntry.numbers || [confirmRemoveEntry.number]).map(n => `#${n}`).join(", ")}</span>, de <span className="text-white font-semibold">{confirmRemoveEntry.name}</span>. Confira no banco que não houve pagamento antes de liberar. Cobranças e comprovantes pendentes permanecem protegidos.
            </p>
            <div className="flex gap-3">
              <button onClick={() => setConfirmRemoveEntry(null)} className="flex-1 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-white text-sm transition-colors">Cancelar</button>
              <button
                onClick={() => void releasePendingNumber()}
                disabled={releasingEntry}
                className="flex-1 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-sm font-bold transition-colors disabled:opacity-50"
              >
                {releasingEntry ? 'Liberando...' : confirmRemoveEntry.manualGroupId ? 'LIBERAR CONJUNTO' : 'LIBERAR NÚMERO'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
