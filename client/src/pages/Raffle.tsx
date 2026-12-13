import { useState, useEffect, useMemo, useRef } from "react";
import { trpc } from "@/lib/trpc";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { isValidCPF, normalizeCpf } from "@shared/cpf";
import { resolveRafflePaymentScope, type RafflePaymentScope } from "@shared/rafflePaymentScope";
import { toast } from "sonner";
import { QRCodeSVG } from "qrcode.react";
import { CustomerOtpLogin, type CustomerOtpResult } from "@/components/CustomerOtpLogin";
import { Gift, Lock, Trophy, Ticket, CheckCircle2, Phone, User, RefreshCw, LogOut, CalendarClock, Clock3, Info, AlertTriangle, UserPlus, ArrowLeft, Copy, Upload, ChevronDown } from "lucide-react";
import { uploadOrderFileReliably } from "@/lib/reliableOrderUpload";

const RAFFLE_SESSION_KEY = "walk_raffle_access";

/** Shared clipboard action for the manual key and automatic PIX payload. */
function RafflePixCopyButton({ value, label, successMessage, errorMessage }: {
  value: string;
  label: string;
  successMessage: string;
  errorMessage: string;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);
  useEffect(() => () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
  }, []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      if (timer.current !== null) window.clearTimeout(timer.current);
      setCopied(true);
      toast.success(successMessage);
      timer.current = window.setTimeout(() => {
        setCopied(false);
        timer.current = null;
      }, 3500);
    } catch {
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = null;
      setCopied(false);
      toast.error(errorMessage);
    }
  };
  return (
    <button type="button" onClick={() => void copy()}
      className={`mt-3 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border px-4 py-3 text-sm font-black transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300 ${copied ? "border-emerald-300/70 bg-emerald-500 text-slate-950" : "border-cyan-300/35 bg-cyan-500/15 text-cyan-100 hover:bg-cyan-500/25"}`}>
      {copied ? <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" /> : <Copy className="h-5 w-5 shrink-0" aria-hidden="true" />}
      <span aria-live="polite">{copied ? "Copiado!" : label}</span>
    </button>
  );
}

type RaffleAutomaticPaymentView = {
  entryId: number;
  paymentStatus: "pending" | "paid";
  amountCents: number;
  status: string;
  pixCopyPaste: string | null;
  qrCodePngBase64: string | null;
  expiresAt: string | null;
  reservationReleased?: boolean;
};

type RaffleProofMimeType = "application/pdf" | "image/jpeg" | "image/png" | "image/webp";

function isRaffleProofMimeType(value: string): value is RaffleProofMimeType {
  return value === "application/pdf" || value === "image/jpeg" || value === "image/png" || value === "image/webp";
}

function normalizeRafflePhone(value: string) {
  let digits = value.replace(/\D/g, "");
  if (digits.length > 11 && digits.startsWith("55")) digits = digits.slice(2);
  return digits.slice(0, 11);
}

// Display-only: do not rewrite the configured prize description in the database.
function displayPrizeDescription(description: string, rank: number): string {
  const value = description.trim();
  const prefix = value.match(/^(?:[🥇🥈🥉]\s*)?(\d+)\s*[º°ªo.]?\s*pr[eê]mio\s*[:–—-]\s*([\s\S]+)$/iu);
  return prefix && Number(prefix[1]) === rank ? prefix[2].trim() || value : value || "Conforme as regras";
}

export default function Raffle() {
  return <RaffleExperience />;
}

/** The storefront uses the exact same raffle experience, not a second reservation flow. */
export function EmbeddedRaffle({ cpToken }: { cpToken: string }) {
  return <RaffleExperience embedded storefrontToken={cpToken} />;
}

function RaffleExperience({ embedded = false, storefrontToken = "" }: { embedded?: boolean; storefrontToken?: string }) {
  const authMode = trpc.customerPassword.authMode.useQuery(undefined, { retry: 1 });
  const [standaloneToken, setToken] = useState(() => localStorage.getItem("cp_token") || "");
  const token = embedded ? storefrontToken : standaloneToken;
  const session = trpc.customerPassword.checkSession.useQuery({ token }, {
    enabled: authMode.data?.passwordless === true && !!token, retry: 1,
  });
  if (authMode.isPending || (authMode.data?.passwordless && token && session.isPending))
    return <div className={`${embedded ? "min-h-32 rounded-2xl" : "min-h-screen"} bg-slate-950 flex items-center justify-center text-white`}>Verificando acesso...</div>;
  if (authMode.isError || (authMode.data?.passwordless && session.isError))
    return <div className={`${embedded ? "min-h-32 rounded-2xl" : "min-h-screen"} bg-slate-950 flex items-center justify-center text-white`}>Acesso temporariamente indisponível.</div>;
  if (authMode.data?.passwordless && (!token || session.data?.valid !== true)) {
    // The storefront already owns customer login. Do not mount a second
    // full-page login or change the order flow from an embedded widget.
    if (embedded) return (
      <div className="rounded-2xl border border-amber-400/25 bg-slate-950 p-5 text-center text-sm text-amber-100">
        Entre novamente na sua conta para reservar números e acompanhar pagamentos.
        <a href="/login" className="ml-2 font-black underline underline-offset-2">Entrar</a>
      </div>
    );
    return <CustomerOtpLogin title="SORTEIO · H2 COLOMBIANO"
      onAuthenticated={async (result: CustomerOtpResult) => {
        localStorage.setItem("cp_token", result.token);
        localStorage.setItem("walk_client_phone", result.phone);
        setToken(result.token);
      }} />;
  }
  return <RaffleContent key={embedded ? token : undefined} passwordless={authMode.data?.passwordless === true} cpToken={token} embedded={embedded} />;
}

function RaffleContent({ passwordless, cpToken, embedded }: { passwordless: boolean; cpToken: string; embedded: boolean }) {
  const [accessGranted, setAccessGranted] = useState(false);
  const [password, setPassword] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [checking, setChecking] = useState(true);

  const [selectedNumbers, setSelectedNumbers] = useState<number[]>([]);
  const selectedNumber = selectedNumbers[0] ?? null;
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [lastChosenNumber, setLastChosenNumber] = useState<number | null>(null);
  const [phoneChecked, setPhoneChecked] = useState(false); // true após digitar 11 dígitos
  const [showUnregisteredManifest, setShowUnregisteredManifest] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [proofUploadingEntryId, setProofUploadingEntryId] = useState<number | null>(null);
  const [automaticPayments, setAutomaticPayments] = useState<Record<number, RaffleAutomaticPaymentView>>({});
  const [paymentDialog, setPaymentDialog] = useState<RafflePaymentScope | null>(null);

  const { data: config, isLoading: configLoading } = trpc.raffleAccess.config.useQuery();
  const { data: activeRaffle } = trpc.raffles.active.useQuery(undefined, { enabled: accessGranted, refetchInterval: 8000, refetchOnWindowFocus: true });
  const hasPaymentConfigured = activeRaffle?.pricePerNumberCents != null;
  const customerSessionQuery = trpc.customerPassword.checkSession.useQuery(
    { token: cpToken },
    { enabled: hasPaymentConfigured && cpToken.length >= 32, retry: false, staleTime: 30_000 }
  );
  const hasValidCustomerSession = customerSessionQuery.data?.valid === true;
  const authenticatedPhone = normalizeRafflePhone(customerSessionQuery.data?.phone || "");
  const { data: activePix } = trpc.pix.getActive.useQuery(undefined, {
    enabled: activeRaffle?.paymentMethod === "manual" && hasPaymentConfigured,
  });
  const { data: automaticPaymentReadiness } = trpc.raffles.paymentReadiness.useQuery(undefined, {
    enabled: activeRaffle?.paymentMethod === "automatic",
    retry: false,
    staleTime: 60_000,
  });
  const { data: raffleResult } = trpc.raffles.result.useQuery(undefined, { enabled: accessGranted });
  const { data: raffleHistory } = trpc.raffles.history.useQuery(undefined, { enabled: accessGranted });
  const raffleId = useMemo(() => activeRaffle?.id ?? 0, [activeRaffle?.id]);
  const { data: raffleEntries, refetch: refetchEntries } = trpc.raffles.entries.useQuery(
    { raffleId },
    { enabled: accessGranted && !!activeRaffle, refetchInterval: 8000 }
  );
  const savedPhone = typeof window !== "undefined" ? localStorage.getItem("walk_client_phone") || "" : "";
  const normalizedTypedPhone = normalizeRafflePhone(phone);
  const normalizedSavedPhone = normalizeRafflePhone(savedPhone);
  const currentParticipantPhone = phone.trim()
    ? (normalizedTypedPhone.length === 11 ? normalizedTypedPhone : "")
    : normalizedSavedPhone;
  const paymentParticipantPhone = authenticatedPhone || currentParticipantPhone;
  const { data: myEntry, refetch: refetchMyEntry, isError: myEntryError } = trpc.raffles.myEntry.useQuery(
    { raffleId, phone: hasPaymentConfigured ? paymentParticipantPhone : currentParticipantPhone, cpToken: hasPaymentConfigured ? cpToken : undefined },
    {
      enabled: accessGranted && !!activeRaffle &&
        (hasPaymentConfigured ? hasValidCustomerSession && paymentParticipantPhone.length === 11 : currentParticipantPhone.length === 11),
      refetchInterval: 8000,
    }
  );
  const chooseNumberMutation = trpc.raffles.chooseNumber.useMutation();
  const releaseMyEntryMutation = trpc.raffles.releaseMyEntry.useMutation();
  const startAutomaticPaymentMutation = trpc.raffles.startAutomaticPayment.useMutation();
  const startBatchPaymentMutation = trpc.raffles.startBatchPayment.useMutation();
  const confirmBatchPaymentMutation = trpc.raffles.confirmBatchPayment.useMutation();
  const confirmAutomaticPaymentMutation = trpc.raffles.confirmAutomaticPayment.useMutation();
  const submitManualPaymentProofMutation = trpc.raffles.submitManualPaymentProof.useMutation();
  const verifyMutation = trpc.raffleAccess.verify.useMutation();
  const updateCpfMutation = trpc.customers.updateCpfByPhone.useMutation();

  // Estado para tela de atualização de CPF
  const [needsCpfUpdate, setNeedsCpfUpdate] = useState(false);
  const [cpfValue, setCpfValue] = useState('');
  const [cpfError, setCpfError] = useState('');
  const [cpfLoading, setCpfLoading] = useState(false);
  const { data: customerData } = trpc.customers.checkByPhone.useQuery(
    { phone: savedPhone },
    { enabled: !!savedPhone }
  );
  // Verificar se o telefone digitado no formulário está cadastrado
  const phoneDigits = normalizeRafflePhone(phone);
  const { data: phoneCheckData, isFetching: phoneCheckLoading } = trpc.customers.checkByPhone.useQuery(
    { phone: phoneDigits },
    { enabled: phoneDigits.length === 11 }
  );
  const isPhoneRegistered = phoneDigits.length === 11 ? (phoneCheckData?.exists ?? null) : null;

  useEffect(() => {
    // A prefilled phone in the embedded raffle must not interrupt orders.
    // The registration warning and its explicit action remain in the raffle.
    if (!embedded && phoneDigits.length === 11 && !phoneCheckLoading && isPhoneRegistered === false) {
      setShowUnregisteredManifest(true);
    }
  }, [embedded, phoneDigits, phoneCheckLoading, isPhoneRegistered]);

  // Verificar acesso na sessão
  useEffect(() => {
    if (configLoading) return;
    if (passwordless) { setAccessGranted(true); setChecking(false); return; }
    const sessionType = localStorage.getItem("walk_access_type");
    const sessionGranted = localStorage.getItem("walk_access_granted");
    if (sessionGranted === "true" && sessionType === "raffle") {
      setAccessGranted(true);
      setChecking(false);
      return;
    }
    if (!config?.passwordRequired) {
      setAccessGranted(true);
      setChecking(false);
      return;
    }
    const session = sessionStorage.getItem(RAFFLE_SESSION_KEY);
    if (session === "ok") {
      setAccessGranted(true);
    }
    setChecking(false);
  }, [config, configLoading, passwordless]);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Pré-preencher telefone e nome
  useEffect(() => {
    if (savedPhone) setPhone(savedPhone);
  }, [savedPhone]);
  useEffect(() => {
    if (!phone && authenticatedPhone) setPhone(authenticatedPhone);
  }, [phone, authenticatedPhone]);
  useEffect(() => {
    if (customerData?.customer?.name) setName(customerData.customer.name);
  }, [customerData]);

  const handleVerify = async () => {
    if (!password.trim()) { setPasswordError("Digite a senha"); return; }
    setVerifying(true);
    setPasswordError("");
    try {
      const result = await verifyMutation.mutateAsync({ password: password.trim() });
      if (result.success) {
        sessionStorage.setItem(RAFFLE_SESSION_KEY, "ok");
        setAccessGranted(true);
      } else {
        setPasswordError("Senha incorreta. Tente novamente.");
      }
    } catch {
      setPasswordError("Erro ao verificar. Tente novamente.");
    } finally {
      setVerifying(false);
    }
  };

  const maxAllowed = activeRaffle?.maxNumbersPerPerson ?? 1;
  const myChosenCount = myEntry?.count ?? 0;
  const myChosenNumbers = myEntry?.numbers ?? [];
  const canChooseMore = myChosenCount < maxAllowed;
  const remainingChoices = maxAllowed - myChosenCount;
  const paymentEntries = myEntry?.paymentEntries ?? [];
  const paidCount = paymentEntries.filter(entry => entry.paymentStatus === "paid").length;
  const allReservedPaid = myChosenCount > 0 && paidCount === myChosenCount;
  const currentPaymentDialog = hasPaymentConfigured && hasValidCustomerSession && selectedNumbers.length === 0 && paymentDialog?.raffleId === raffleId ? paymentDialog : null;
  const multiSelect = hasPaymentConfigured;
  const automaticSelection = activeRaffle?.paymentMethod === "automatic" && hasPaymentConfigured;
  const paymentGroups = useMemo(() => {
    const groups: Array<typeof paymentEntries> = [];
    const keyed = new Map<string, typeof paymentEntries>();
    for (const entry of paymentEntries) {
      const key = entry.manualPaymentGroupId ? `manual_${entry.manualPaymentGroupId}` : entry.paymentGroupId ? entry.paymentGroupId :
        automaticSelection && entry.paymentStatus === "pending" && !entry.paymentStarted &&
        !entry.paymentProofUrl && !entry.paymentProofMimeType ? "unstarted" : `single_${entry.id}`;
      const group = keyed.get(key);
      if (group) group.push(entry);
      else { const created = [entry]; groups.push(created); keyed.set(key, created); }
    }
    return groups.map(group => [...group].sort((a, b) => a.id - b.id));
  }, [paymentEntries, automaticSelection]);
  const dialogGroup = currentPaymentDialog && !myEntryError ? resolveRafflePaymentScope(paymentEntries, currentPaymentDialog, automaticSelection) : undefined;
  const dialogEntry = dialogGroup?.[0];
  const batchPaymentBusy = startBatchPaymentMutation.isPending || confirmBatchPaymentMutation.isPending;
  useEffect(() => { setSelectedNumbers([]); setPaymentDialog(null); }, [raffleId, activeRaffle?.paymentMethod, cpToken]);
  useEffect(() => {
    if (submitted && myEntry && canChooseMore) setSubmitted(false);
  }, [submitted, myEntry, canChooseMore]);

  const handleTryAnotherPhone = () => {
    setShowUnregisteredManifest(false);
    setPhone("");
    setName("");
    window.setTimeout(() => {
      document.getElementById("raffle-phone")?.focus();
    }, 0);
  };

  const handleChooseNumber = async () => {
    if (!activeRaffle || !selectedNumber || selectedNumbers.length > remainingChoices) return;
    const numbers = multiSelect ? [...selectedNumbers] : [selectedNumber];
    if (!name.trim()) { toast.error("Digite seu nome"); return; }
    if (!phone.trim() || phoneDigits.length < 11) { toast.error("Digite um telefone válido com DDD (11 dígitos)"); return; }
    if (hasPaymentConfigured && !hasValidCustomerSession) {
      toast.error("Entre na sua conta para reservar e pagar este número.");
      return;
    }
    if (hasPaymentConfigured && authenticatedPhone !== phoneDigits) {
      toast.error("Use o telefone vinculado à sua conta.");
      return;
    }
    // Verificar se o cliente tem CPF cadastrado
    if (phoneCheckData?.exists && !(phoneCheckData?.customer as any)?.cpf) {
      setNeedsCpfUpdate(true);
      return;
    }
    // Verificar se o telefone está cadastrado
    if (isPhoneRegistered === false) {
      setShowUnregisteredManifest(true);
      return;
    }
    if (isPhoneRegistered === null || phoneCheckLoading) {
      toast.error("Aguarde a verificação do telefone...");
      return;
    }
    setSubmitting(true);
    try {
      const result = await chooseNumberMutation.mutateAsync({
        raffleId: activeRaffle.id,
        ...(numbers.length > 1 ? { numbers } : { number: numbers[0] }),
        customerName: name.trim(),
        customerPhone: phoneDigits,
        cpToken: hasPaymentConfigured ? cpToken : undefined,
      });
      if (result.success) {
        localStorage.setItem("walk_client_phone", phoneDigits);
        setLastChosenNumber(selectedNumber);
        setSelectedNumbers([]);
        if (hasPaymentConfigured) {
          // Only the committed reservation response may open the new payment.
          const entryIds = Array.isArray(result.entryIds) ? result.entryIds : [];
          const expectedTotalCents = Number(result.paymentAmountCents);
          if (entryIds.length === numbers.length && new Set(entryIds).size === numbers.length &&
              entryIds.every(id => Number.isSafeInteger(id) && id > 0) &&
              Number.isSafeInteger(expectedTotalCents) && expectedTotalCents > 0) {
            setPaymentDialog({ raffleId: activeRaffle.id, entryIds, numbers, expectedTotalCents });
          } else {
            toast.warning("Reserva registrada. Consulte Minhas reservas para conferir os números e o valor antes de pagar.");
          }
        }
        await refetchEntries();
        await refetchMyEntry();
        const newCount = myChosenCount + numbers.length;
        if (newCount < maxAllowed) {
          toast.success(hasPaymentConfigured
            ? `${numbers.length} número(s) reservado(s). Confira o pagamento.`
            : `Número ${selectedNumber} confirmado! Você ainda pode escolher mais ${maxAllowed - newCount} número(s).`);
        } else {
          setSubmitted(true);
          toast.success(hasPaymentConfigured
            ? `${numbers.length} número(s) reservado(s). Confira o pagamento.`
            : `Número ${selectedNumber} escolhido com sucesso!`);
        }
      } else {
        toast.error(result.error || "Erro ao escolher número");
        refetchEntries();
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Erro ao participar. Tente novamente.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleStartAutomaticPayment = async (entryId: number, group?: typeof paymentEntries) => {
    if (!cpToken || !hasValidCustomerSession) {
      toast.error("Entre na sua conta antes de gerar o PIX.");
      return;
    }
    try {
      const identity = { cpToken, phone: customerSessionQuery.data?.phone || paymentParticipantPhone };
      const payment = group && group.length > 1
        ? await startBatchPaymentMutation.mutateAsync({ ...identity, entryIds: group.map(entry => entry.id) })
        : await startAutomaticPaymentMutation.mutateAsync({ ...identity, entryId });
      setAutomaticPayments(current => ({ ...current, [entryId]: payment }));
      if (payment.reservationReleased) {
        setPaymentDialog(null);
        await Promise.all([refetchMyEntry(), refetchEntries()]);
        toast.warning("PIX encerrado sem pagamento. Reserva liberada. Escolha novamente um número para gerar outro PIX.");
      } else {
        await refetchMyEntry();
        if (payment.paymentStatus === "paid") toast.success("Pagamento confirmado!");
        else if (payment.status === "cancelled" || payment.status === "expired") {
          toast.warning("PIX encerrado. Aguardando conciliação segura da reserva.");
        } else if (payment.status !== "active" || (!payment.pixCopyPaste && !payment.qrCodePngBase64)) {
          toast.warning("O banco ainda não disponibilizou o QR Code. Consulte novamente; não gere outra cobrança.");
        }
      }
    } catch (error) {
      void refetchMyEntry();
      toast.error(error instanceof Error ? error.message : "Não foi possível gerar o PIX.");
    }
  };

  const handleConfirmAutomaticPayment = async (entryId: number, grouped = false) => {
    if (!cpToken || !hasValidCustomerSession) return;
    try {
      const identity = { entryId, cpToken, phone: customerSessionQuery.data?.phone || paymentParticipantPhone };
      const result = grouped ? await confirmBatchPaymentMutation.mutateAsync(identity) : await confirmAutomaticPaymentMutation.mutateAsync(identity);
      if (result.reservationReleased) {
        setPaymentDialog(null);
        await Promise.all([refetchMyEntry(), refetchEntries()]);
        toast.warning("PIX encerrado sem pagamento. Reserva liberada para nova escolha.");
      } else if (result.paid) {
        await refetchMyEntry();
        toast.success("Pagamento confirmado!");
      } else {
        setAutomaticPayments(current => current[entryId] ? ({
          ...current, [entryId]: { ...current[entryId], status: result.status,
            ...(result.status !== "active" ? { pixCopyPaste: null, qrCodePngBase64: null } : {}) },
        }) : current);
        toast.warning(result.status === "expired" || result.status === "cancelled"
          ? "PIX encerrado. Aguardando conciliação segura da reserva."
          : "O pagamento ainda não foi confirmado pela ValidraPay.");
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível verificar o pagamento.");
    }
  };

  const handleSubmitManualPaymentProof = async (entryId: number, fileInput: HTMLInputElement, manualGroupId?: string) => {
    const file = fileInput.files?.[0];
    if (!file) return;
    if (!cpToken || !hasValidCustomerSession) {
      toast.error("Entre na sua conta antes de enviar o comprovante.");
      fileInput.value = "";
      return;
    }
    setProofUploadingEntryId(entryId);
    try {
      const uploaded = await uploadOrderFileReliably(file, "raffle-proof");
      if (!uploaded.ok) {
        toast.error(uploaded.message);
        return;
      }
      if (!isRaffleProofMimeType(uploaded.mimeType)) {
        toast.error("Formato de comprovante não permitido. Envie uma imagem ou PDF.");
        return;
      }
      const receiptResult = await submitManualPaymentProofMutation.mutateAsync({
        entryId, manualGroupId,
        cpToken,
        phone: customerSessionQuery.data?.phone || paymentParticipantPhone,
        fileKey: uploaded.fileKey,
        mimeType: uploaded.mimeType,
      });
      if (!receiptResult.success) throw new Error("Não foi possível confirmar o envio do comprovante.");
      toast.success("Comprovante enviado com sucesso! Boa sorte!", {
        description: manualGroupId
          ? "Comprovante recebido para o conjunto. Aguarde a confirmação do administrador."
          : "Aguarde a confirmação do pagamento pelo administrador.",
      });
      await refetchMyEntry();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível enviar o comprovante.");
    } finally {
      setProofUploadingEntryId(null);
      fileInput.value = "";
    }
  };

  const handleReleaseMyEntry = async (entry: (typeof paymentEntries)[number]) => {
    if (!cpToken || !hasValidCustomerSession) {
      toast.error("Entre na sua conta antes de liberar uma reserva.");
      return;
    }
    if (activeRaffle?.paymentMethod !== "automatic") {
      toast.error("A liberação pelo cliente só está disponível no PIX automático.");
      return;
    }
    if (entry.paymentStatus !== "pending" || entry.paymentStarted || entry.paymentProofUrl ||
        entry.paymentProofMimeType || automaticPayments[entry.id]) {
      toast.error("Esta reserva já tem pagamento iniciado ou aguarda conciliação.");
      return;
    }
    if (!window.confirm(`Deseja liberar o número #${entry.number}? Ele ficará disponível para outros participantes.`)) return;

    try {
      const result = await releaseMyEntryMutation.mutateAsync({ entryId: entry.id, cpToken });
      setSelectedNumbers([]);
      setSubmitted(false);
      setPaymentDialog(current => current?.raffleId === raffleId && current.entryIds.includes(entry.id) ? null : current);
      await Promise.all([refetchEntries(), refetchMyEntry()]);
      toast.success(`Número #${result.number} liberado. Você já pode escolher outro número.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível liberar este número.");
    }
  };

  // Reuse the existing payment UI; opening the dialog never creates a charge.
  const renderPaymentEntry = (entry: (typeof paymentEntries)[number], group = [entry]) => {
    const grouped = group.length > 1 || Boolean(entry.paymentGroupId);
    const cachedPayment = automaticPayments[entry.id];
    const amountCents = group.reduce((sum, item) => sum + Number(item.paymentAmountCents || 0), 0);
    // Never show a cached PIX belonging to a different total.
    const automaticPayment = cachedPayment?.amountCents === amountCents ? cachedPayment : undefined;
    const providerExpiry = automaticPayment?.expiresAt ? Date.parse(automaticPayment.expiresAt) : NaN;
    const pixSeconds = Number.isFinite(providerExpiry) ? Math.max(0, Math.ceil((providerExpiry - nowMs) / 1000)) : null;
    const terminalPix = automaticPayment?.status === "cancelled" || automaticPayment?.status === "expired";
    const showActivePix = automaticPayment?.status === "active" && pixSeconds !== 0;
    const dates = group.map(item => raffleEntries?.find(reservation => reservation.id === item.id)?.createdAt)
      .map(date => date ? new Date(date).getTime() : NaN);
    const expiresAtMs = Math.min(...dates) + 300_000;
    const remainingSeconds = Number.isFinite(expiresAtMs) ? Math.max(0, Math.ceil((expiresAtMs - nowMs) / 1000)) : null;
    const reservationExpired = remainingSeconds === 0;
    // A bound PIX retains its automatic payment controls after an admin
    // switches the raffle to manual. Never display a second payment path.
    const entryUsesAutomaticPayment = Boolean(entry.paymentStarted) || (!entry.manualPaymentGroupId && activeRaffle?.paymentMethod === "automatic");
    const hasUnstartedAutomaticPayment = entryUsesAutomaticPayment &&
      entry.paymentStatus === "pending" && !entry.paymentStarted && !automaticPayment && !entry.paymentProofUrl && !entry.paymentProofMimeType;
    return (
      <article key={entry.id} className="min-w-0 rounded-2xl border border-yellow-400/25 bg-gradient-to-br from-[#151c29] via-[#101623] to-[#0c121e] p-3.5 shadow-lg shadow-black/20 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-yellow-400/20 bg-yellow-400/[0.06] p-3">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-yellow-400/15 text-yellow-300"><Ticket className="h-5 w-5" aria-hidden="true" /></div>
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-wide text-yellow-200/75">Reserva registrada</p>
              <p className="break-words text-base font-black leading-tight text-white">{grouped ? `Números ${group.map(item => "#" + item.number).join(", ")}` : `Número #${entry.number}`}</p>
            </div>
          </div>
          <div className="shrink-0 text-right">
            <p className="text-[10px] font-bold uppercase tracking-wide text-white/55">{entry.paymentStatus === "paid" ? "Valor pago" : "Valor total a pagar"}</p>
            <p className="text-xl font-black tabular-nums text-yellow-300">R$ {(amountCents / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
          </div>
        </div>
        {hasUnstartedAutomaticPayment && remainingSeconds !== null && (
          <div className="mt-3 rounded-xl border border-amber-400/30 bg-amber-400/10 p-3 text-center">
            <p className="text-xs font-bold text-amber-200">Prazo para iniciar o PIX</p>
            <p className="text-2xl font-black tabular-nums text-amber-300">{String(Math.floor(remainingSeconds / 60)).padStart(2, "0")}:{String(remainingSeconds % 60).padStart(2, "0")}</p>
            <p className="mt-1 text-xs text-white/60">{reservationExpired ? "Prazo encerrado. Aguarde a liberação da reserva sem cobrança iniciada." : "A reserva sem cobrança iniciada será liberada após cinco minutos."}</p>
          </div>
        )}
        {entryUsesAutomaticPayment && entry.paymentStatus !== "paid" && entry.paymentStarted && (
          <p className="mt-2 text-xs text-amber-200">{terminalPix ? "PIX encerrado. A reserva só será liberada após confirmação bancária de que não houve pagamento." : "PIX iniciado. A confirmação depende do pagamento recebido pelo banco."}</p>
        )}
        {entry.paymentStatus === "paid" ? (
          <div role="status" className="mt-3 rounded-xl border border-emerald-400/35 bg-emerald-500/15 p-4 text-center text-emerald-100">
            <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-300" aria-hidden="true" />
            <p className="mt-2 text-base font-black">Pagamento confirmado!</p>
            <p className="mt-1 text-sm text-emerald-200">Boa sorte!</p>
          </div>
        ) : !entryUsesAutomaticPayment ? (
          <div className="mt-3 space-y-3 text-sm">
            {entry.paymentProofUrl ? (
              <div role="status" className="rounded-2xl border border-emerald-400/40 bg-gradient-to-br from-emerald-500/20 to-emerald-950/30 p-4 text-center text-emerald-100">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-400/20"><CheckCircle2 className="h-7 w-7 text-emerald-300" aria-hidden="true" /></div>
                <p className="mt-3 text-base font-black leading-snug">Comprovante enviado com sucesso!</p>
                <p className="mt-2 break-words text-sm font-bold text-emerald-100">Referente somente {group.length > 1 ? "aos números" : "ao número"} {group.map(item => "#" + item.number).join(", ")}.</p>
                <p className="mt-2 text-sm font-medium text-yellow-200">Aguardando confirmação do administrador.</p>
                <p className="mt-2 text-lg font-black text-emerald-300">Boa sorte!</p>
              </div>
            ) : activePix?.pixKey ? (
              <>
                {entry.proofReplacementRequested && <p role="status" className="rounded-xl border border-amber-400/40 bg-amber-500/10 p-3 text-sm font-bold text-amber-100">Comprovante não aprovado. Confira os dados e envie um novo comprovante válido. Se já pagou, não pague novamente: entre em contato com o administrador.</p>}
                {entry.manualPaymentGroupId && <p className="rounded-xl border border-yellow-400/25 bg-yellow-400/10 p-3 text-xs font-bold text-yellow-100">Pagamento único de {group.length} números. Faça um PIX pelo valor total acima e envie apenas um comprovante.</p>}
                <div className="rounded-xl border border-cyan-300/25 bg-[#07111e] p-3.5">
                  <p className="text-[11px] font-black uppercase tracking-wider text-cyan-200">Chave PIX</p>
                  <p className="mt-2 break-all font-mono text-base font-black text-white">{activePix.pixKey}</p>
                  <p className="mt-1 break-words text-xs leading-relaxed text-white/65">{activePix.pixName}{activePix.pixBank ? ` · ${activePix.pixBank}` : ""}</p>
                  <RafflePixCopyButton key={activePix.pixKey} value={activePix.pixKey} label="Copiar chave" successMessage="Chave PIX copiada com sucesso!" errorMessage="Não foi possível copiar a chave PIX." />
                </div>
                <label aria-busy={proofUploadingEntryId === entry.id}
                  className={`flex min-h-20 w-full items-center justify-center gap-3 rounded-2xl border border-emerald-300/50 bg-gradient-to-r from-emerald-500 to-green-400 p-4 text-left text-slate-950 shadow-lg shadow-emerald-950/40 transition focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-emerald-300 ${proofUploadingEntryId !== null ? "cursor-wait opacity-75" : "cursor-pointer hover:brightness-110 active:scale-[0.99]"}`}>
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-black/10">
                    {proofUploadingEntryId === entry.id ? <RefreshCw className="h-6 w-6 animate-spin" aria-hidden="true" /> : <Upload className="h-6 w-6" aria-hidden="true" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-base font-black leading-tight" aria-live="polite">{proofUploadingEntryId === entry.id ? "Enviando comprovante..." : entry.manualPaymentGroupId ? "Enviar comprovante único" : "Enviar comprovante"}</p>
                    <p className="mt-1 text-xs font-semibold text-slate-900/80">{proofUploadingEntryId === entry.id ? "Aguarde a confirmação do envio." : "Toque para anexar uma foto ou PDF"}</p>
                  </div>
                  <input
                    type="file"
                    aria-label="Enviar comprovante de pagamento"
                    accept="image/*,application/pdf"
                    className="sr-only"
                    disabled={proofUploadingEntryId !== null}
                    onChange={(event) => void handleSubmitManualPaymentProof(entry.id, event.currentTarget, entry.manualPaymentGroupId || undefined)}
                  />
                </label>
                <p className="text-center text-xs leading-relaxed text-white/70">Este comprovante será vinculado somente {group.length > 1 ? "aos números" : "ao número"} {group.map(item => "#" + item.number).join(", ")}. O envio não confirma automaticamente o pagamento.</p>
              </>
            ) : (
              <p className="text-amber-200">A chave PIX ainda não está configurada. Entre em contato com o administrador.</p>
            )}
          </div>
        ) : (
          <div className="mt-3 space-y-2">
            {showActivePix && pixSeconds !== null && <p className="text-center text-sm font-bold text-cyan-200">PIX válido por {String(Math.floor(pixSeconds / 60)).padStart(2, "0")}:{String(pixSeconds % 60).padStart(2, "0")}</p>}
            {showActivePix && automaticPayment?.qrCodePngBase64 && (
              <img
                src={`data:image/png;base64,${automaticPayment.qrCodePngBase64}`}
                alt={`QR Code PIX do número ${entry.number}`}
                className="mx-auto max-w-48 rounded-xl bg-white p-2"
              />
            )}
            {showActivePix && !automaticPayment?.qrCodePngBase64 && automaticPayment?.pixCopyPaste && (
              <div className="mx-auto w-fit rounded-xl bg-white p-2"><QRCodeSVG value={automaticPayment.pixCopyPaste} size={176} level="M" marginSize={4} title="QR Code PIX" /></div>
            )}
            {showActivePix && automaticPayment?.pixCopyPaste && (
              <>
                <div className="rounded-xl border border-cyan-300/25 bg-[#07111e] p-3">
                  <p className="text-[11px] font-black uppercase tracking-wider text-cyan-200">PIX copia e cola</p>
                  <p className="mt-2 break-all font-mono text-xs text-white/80">{automaticPayment.pixCopyPaste}</p>
                  <RafflePixCopyButton key={automaticPayment.pixCopyPaste} value={automaticPayment.pixCopyPaste} label="Copiar código PIX" successMessage="Código PIX copiado com sucesso!" errorMessage="Não foi possível copiar o código PIX." />
                </div>
              </>
            )}
            {automaticPayment && <p className="text-xs text-white/65">Status do PIX: {terminalPix ? (automaticPayment.status === "cancelled" ? "Cancelado" : "Expirado") : automaticPayment.status === "active" ? (pixSeconds === 0 ? "Prazo encerrado — verificar" : "Aguardando pagamento") : "Em verificação"}</p>}
            {!entry.paymentStarted && activeRaffle?.automaticPaymentAuthorized !== true && (
              <p className="text-xs text-amber-200">O PIX automático ainda não foi autorizado para este sorteio.</p>
            )}
            {!entry.paymentStarted && automaticPaymentReadiness?.ready === false && (
              <p className="text-xs text-amber-200">ValidraPay está temporariamente indisponível para gerar uma cobrança.</p>
            )}
            <div className="flex flex-wrap gap-2">
              <button type="button"
                onClick={() => void handleStartAutomaticPayment(entry.id, group)}
                disabled={startAutomaticPaymentMutation.isPending || batchPaymentBusy || releaseMyEntryMutation.isPending || !hasValidCustomerSession || (
                  !entry.paymentStarted &&
                  (reservationExpired || activeRaffle?.automaticPaymentAuthorized !== true || automaticPaymentReadiness?.ready !== true)
                )}
                className="min-h-12 flex-1 rounded-xl bg-gradient-to-r from-yellow-400 to-amber-300 px-4 py-3 text-sm font-black text-slate-950 disabled:opacity-50">
                {terminalPix || pixSeconds === 0 ? "Verificar cobrança" : automaticPayment ? "Atualizar PIX" : entry.paymentStarted ? "Recuperar PIX" : "GERAR PIX"}
              </button>
              {automaticPayment && (
                <button type="button"
                  onClick={() => void handleConfirmAutomaticPayment(entry.id, grouped)}
                  disabled={confirmAutomaticPaymentMutation.isPending || batchPaymentBusy}
                  className="min-h-12 flex-1 rounded-xl border border-emerald-400/40 bg-emerald-500/15 px-4 py-3 text-sm font-bold text-emerald-100 disabled:opacity-50">
                  Já paguei · verificar
                </button>
              )}
            </div>
          </div>
        )}
        {activeRaffle?.paymentMethod === "automatic" &&
          entry.paymentStatus !== "paid" &&
          !entry.paymentStarted &&
          !entry.manualPaymentGroupId &&
          !entry.paymentProofUrl &&
          !entry.paymentProofMimeType &&
          !automaticPayment && (
            <button
              type="button"
              onClick={() => void handleReleaseMyEntry(entry)}
              disabled={releaseMyEntryMutation.isPending || startAutomaticPaymentMutation.isPending || batchPaymentBusy || proofUploadingEntryId === entry.id}
              className="mt-3 w-full rounded-lg border border-rose-300/30 bg-rose-500/10 px-3 py-2 text-xs font-black text-rose-100 disabled:opacity-50">
              {grouped ? `LIBERAR #${entry.number}` : "LIBERAR / TROCAR NÚMERO"}
            </button>
          )}
          {activeRaffle?.paymentMethod === "automatic" && grouped && !entry.manualPaymentGroupId && !entry.paymentStarted && !automaticPayment && group.slice(1).map(item => (
            <button type="button" key={item.id} onClick={() => void handleReleaseMyEntry(item)}
              disabled={releaseMyEntryMutation.isPending || startAutomaticPaymentMutation.isPending || batchPaymentBusy}
              className="mt-2 w-full rounded-lg border border-rose-300/30 bg-rose-500/10 px-3 py-2 text-xs font-black text-rose-100 disabled:opacity-50">
              LIBERAR #{item.number}
            </button>
          ))}
      </article>
    );

  };

  const takenNumbers = useMemo(() => raffleEntries?.map(e => e.number) || activeRaffle?.takenNumbers || [], [raffleEntries, activeRaffle]);
  const entryByNumber = useMemo(() => new Map((raffleEntries || []).map((entry: any) => [entry.number, entry])), [raffleEntries]);

  const scheduledAtMs = activeRaffle?.scheduledDrawAt ? new Date(activeRaffle.scheduledDrawAt).getTime() : null;
  const remainingMs = scheduledAtMs ? Math.max(0, scheduledAtMs - nowMs) : 0;
  const countdown = {
    days: Math.floor(remainingMs / 86400000),
    hours: Math.floor((remainingMs % 86400000) / 3600000),
    minutes: Math.floor((remainingMs % 3600000) / 60000),
    seconds: Math.floor((remainingMs % 60000) / 1000),
  };
  const format2 = (value: number) => String(value).padStart(2, "0");
  const scheduledLabel = activeRaffle?.scheduledDrawAt
    ? new Date(activeRaffle.scheduledDrawAt).toLocaleString("pt-BR", {
        timeZone: "America/Sao_Paulo",
        day: "2-digit", month: "2-digit", year: "numeric",
        hour: "2-digit", minute: "2-digit",
      })
    : null;

  // Loading
  if (checking || configLoading) {
    return (
      <div className={`${embedded ? "min-h-32 rounded-2xl" : "min-h-screen"} bg-[#0a0a1a] flex items-center justify-center`}>
        <div className="w-10 h-10 border-4 border-yellow-500/30 border-t-yellow-500 rounded-full animate-spin" />
      </div>
    );
  }

  // Tela de senha
  if (!accessGranted) {
    return (
      <div className={`${embedded ? "min-h-[22rem] rounded-2xl py-6" : "min-h-screen"} bg-[#0a0a1a] flex flex-col items-center justify-center px-6 relative overflow-hidden`}>
        <div className="absolute inset-0 bg-gradient-to-br from-yellow-900/10 via-transparent to-orange-900/10" />
        <div className="absolute top-1/4 left-1/4 w-96 h-96 bg-yellow-700/10 rounded-full blur-3xl animate-pulse" />
        <div className="absolute bottom-1/4 right-1/4 w-96 h-96 bg-orange-700/10 rounded-full blur-3xl animate-pulse" style={{ animationDelay: "1s" }} />
        <div className="relative z-10 w-full max-w-sm mx-auto flex flex-col items-center text-center">
          <div className="w-24 h-24 bg-gradient-to-br from-yellow-500 to-orange-500 rounded-full flex items-center justify-center mb-6 shadow-2xl shadow-yellow-900/40">
            <Gift className="w-12 h-12 text-white" />
          </div>
          <h1 className="text-3xl font-black text-white mb-1">{config?.title || "SORTEIO"}</h1>
          <p className="text-white/50 text-sm mb-8">{config?.subtitle || "Área exclusiva"}</p>
          <div className="w-full bg-white/5 border border-white/10 rounded-2xl p-5 space-y-4">
            <div className="flex items-center gap-2 text-white/60 text-sm">
              <Lock className="w-4 h-4 text-yellow-400" />
              <span>Digite a senha para acessar</span>
            </div>
            <input
              type="password"
              value={password}
              onChange={(e) => { setPassword(e.target.value); setPasswordError(""); }}
              onKeyDown={(e) => e.key === "Enter" && handleVerify()}
              placeholder="Senha de acesso"
              className="w-full bg-black/40 border border-white/10 rounded-xl px-4 py-3 text-white placeholder-white/30 focus:outline-none focus:border-yellow-500/50 text-center text-lg tracking-widest"
              autoFocus={!embedded}
            />
            {passwordError && <p className="text-red-400 text-sm text-center">{passwordError}</p>}
            <button
              onClick={handleVerify}
              disabled={verifying}
              className="w-full bg-gradient-to-r from-yellow-500 to-orange-500 hover:from-yellow-400 hover:to-orange-400 disabled:opacity-50 text-white font-black text-lg rounded-xl py-4 transition-all duration-300 transform hover:scale-[1.02] active:scale-95 flex items-center justify-center gap-2"
            >
              {verifying ? <RefreshCw className="w-5 h-5 animate-spin" /> : <Gift className="w-5 h-5" />}
              {verifying ? "Verificando..." : "ACESSAR SORTEIO"}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // The storefront retains its existing read-only results section.
  if (embedded && !activeRaffle) return null;

  // Sem sorteio ativo
  if (!activeRaffle && !raffleResult) {
    return (
      <div className="min-h-screen bg-[#0a0a1a] flex flex-col items-center justify-center px-6">
        <div className="w-20 h-20 bg-white/5 rounded-full flex items-center justify-center mb-4">
          <Gift className="w-10 h-10 text-white/30" />
        </div>
        <h2 className="text-xl font-bold text-white mb-2">Nenhum sorteio ativo</h2>
        <p className="text-white/40 text-sm text-center">Fique de olho! Em breve teremos novidades.</p>
      </div>
    );
  }

  // Resultado / galeria de ganhadores
  if (!activeRaffle && raffleResult) {
    const winners = raffleHistory?.length ? raffleHistory : raffleResult.winners.map(winner => ({ ...winner, id: raffleResult.id, title: raffleResult.title, drawnAt: raffleResult.drawnAt }));
    return (
      <div className="min-h-screen bg-[#070912] text-white px-4 py-8 md:px-6 relative overflow-hidden">
        <div className="fixed inset-0 pointer-events-none bg-[radial-gradient(circle_at_top_left,rgba(124,58,237,0.18),transparent_34%),radial-gradient(circle_at_top_right,rgba(245,158,11,0.14),transparent_30%)]" />
        <div className="relative z-10 mx-auto w-full max-w-6xl">
          <div className="text-center">
            <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-gradient-to-br from-yellow-400 to-orange-500 shadow-2xl shadow-yellow-900/40">
              <Trophy className="h-10 w-10 text-white" />
            </div>
            <p className="mt-5 text-xs font-black uppercase tracking-[0.28em] text-yellow-300">H2 Colombiano</p>
            <h1 className="mt-2 text-3xl font-black md:text-5xl">GALERIA DE GANHADORES</h1>
            <p className="mx-auto mt-3 max-w-2xl text-sm text-white/50 md:text-base">
              Confira quem já ganhou nos sorteios anteriores. Seu nome pode ser o próximo.
            </p>
          </div>

          <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {winners.map((winner: any, index: number) => (
              <article
                key={`${winner.id}-${winner.rank ?? 1}`}
                className={`relative overflow-hidden rounded-3xl border ${index === 0 ? "border-yellow-400/50 bg-gradient-to-br from-yellow-500/15 via-[#11152a] to-orange-500/10 shadow-xl shadow-yellow-950/20" : "border-white/10 bg-[#0c1120]/92"} p-5`}
              >
                {index === 0 && (
                  <div className="absolute right-4 top-4 rounded-full border border-yellow-300/30 bg-yellow-400/10 px-3 py-1 text-[10px] font-black uppercase tracking-wider text-yellow-200">
                    Mais recente
                  </div>
                )}
                <div className="flex items-center gap-4">
                  <div className="relative h-20 w-20 shrink-0 overflow-hidden rounded-full border-4 border-yellow-400/70 bg-purple-950">
                    {winner.winnerProfilePhotoUrl ? (
                      <img src={winner.winnerProfilePhotoUrl} alt="" className="h-full w-full object-cover" />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-2xl font-black text-white">
                        {String(winner.winnerName || "H2").split(/\s+/).filter(Boolean).slice(0,2).map((part: string) => part[0]).join("").toUpperCase()}
                      </div>
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-black uppercase tracking-wider text-yellow-300">{winner.rank ?? 1}º prêmio — Ganhador</p>
                    <h2 className="mt-1 truncate text-lg font-black text-white">{winner.winnerName}</h2>
                    <p className="mt-1 text-sm text-white/45">{winner.title}</p>
                    {winner.prizeDescription && <p className="text-sm text-yellow-200 break-words">{winner.prizeDescription}</p>}
                  </div>
                </div>

                <div className="mt-5 rounded-2xl border border-yellow-400/20 bg-gradient-to-r from-yellow-500/10 to-orange-500/10 p-4 text-center">
                  <div className="text-5xl font-black text-yellow-300">#{winner.winnerNumber}</div>
                </div>

                <div className="mt-4 flex items-center justify-between text-xs text-white/40">
                  <span>Sorteio realizado</span>
                  <span>
                    {winner.drawnAt
                      ? new Date(winner.drawnAt).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })
                      : ""}
                  </span>
                </div>
              </article>
            ))}
          </div>
        </div>
      </div>
    );
  }

  // Sorteio ativo
  const prizes = activeRaffle?.prizes?.length ? activeRaffle.prizes : [""];
  const showContinueBar = canChooseMore && !submitted && selectedNumbers.length > 0;
  const ContentContainer = embedded ? "div" : "main";
  return (
    <div className={`${embedded ? "relative rounded-2xl" : "min-h-screen"} bg-[#070912] text-white ${showContinueBar && !embedded ? "pb-28 lg:pb-8" : "pb-8"}`}>
      {!embedded && <div className="fixed inset-0 pointer-events-none bg-[radial-gradient(circle_at_top_left,rgba(124,58,237,0.16),transparent_34%),radial-gradient(circle_at_top_right,rgba(245,158,11,0.10),transparent_32%)]" />}

      {!embedded && (
      <header className="sticky top-0 z-30 border-b border-white/10 bg-[#070912]/92 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-3 py-2 md:px-6">
          <div className="flex items-center gap-2 min-w-0">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-yellow-400/30 bg-yellow-400/10">
              <Gift className="h-4 w-4 text-yellow-300" />
            </div>
            <div className="min-w-0">
              <p className="text-[10px] font-black uppercase tracking-[0.18em] text-yellow-300">H2 Colombiano</p>
              <p className="truncate text-sm font-bold text-white/85">Sorteio oficial</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <button
              onClick={() => {
                sessionStorage.removeItem(RAFFLE_SESSION_KEY);
                localStorage.removeItem("walk_access_granted");
                localStorage.removeItem("walk_access_type");
                localStorage.removeItem("walk_client_phone");
                window.location.href = "/";
              }}
              className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-xs text-white/55 hover:text-red-300"
            >
              <LogOut className="h-4 w-4" /> Sair
            </button>
          </div>
        </div>
      </header>
      )}

      {showUnregisteredManifest && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 px-4 backdrop-blur-sm">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="raffle-unregistered-title"
            className="w-full max-w-sm overflow-hidden rounded-3xl border border-red-400/30 bg-[#0d1020] shadow-2xl shadow-black/60"
          >
            <div className="border-b border-white/10 bg-gradient-to-r from-red-500/15 via-orange-400/10 to-transparent p-5">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-red-400/30 bg-red-500/10">
                <AlertTriangle className="h-6 w-6 text-red-300" />
              </div>
              <h2 id="raffle-unregistered-title" className="mt-4 text-xl font-black text-white">
                Telefone não cadastrado
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-white/60">
                Este número não consta no cadastro do H2 Colombiano. Para participar do sorteio, faça seu cadastro ou informe outro telefone.
              </p>
            </div>

            <div className="space-y-3 p-5">
              <button
                type="button"
                onClick={() => {
                  // /login abre o PasswordGate, que é o cadastro principal (customers).
                  // Remove apenas uma sessão legada de acesso ao sorteio para não redirecionar
                  // de volta automaticamente antes de o cliente conseguir se cadastrar.
                  if (localStorage.getItem("walk_access_type") === "raffle") {
                    localStorage.removeItem("walk_access_granted");
                    localStorage.removeItem("walk_access_code");
                    localStorage.removeItem("walk_access_type");
                    localStorage.removeItem("walk_access_expires");
                  }
                  window.location.assign("/login");
                }}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-yellow-400 to-amber-300 px-4 py-3.5 font-black text-black transition active:scale-[0.98]"
              >
                <UserPlus className="h-5 w-5" />
                FAZER CADASTRO PRINCIPAL
              </button>

              <button
                type="button"
                onClick={handleTryAnotherPhone}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/[0.04] px-4 py-3.5 font-bold text-white transition hover:bg-white/[0.08] active:scale-[0.98]"
              >
                <ArrowLeft className="h-5 w-5" />
                INFORMAR OUTRO TELEFONE
              </button>
            </div>
          </div>
        </div>
      )}

      <ContentContainer className="relative z-10 mx-auto max-w-7xl px-2.5 pt-3 sm:px-4 md:px-6 md:pt-5">
        <section className="rounded-2xl border border-yellow-400/20 bg-gradient-to-br from-[#17151d] via-[#10121c] to-[#10111b] p-3 sm:p-5">
          <div className="flex items-center gap-1.5 text-[10px] font-black tracking-wide text-emerald-300">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" /> SORTEIO ATIVO
          </div>
          <h1 className="mt-2 text-center text-xl font-black leading-tight tracking-tight text-white sm:text-3xl">
            {activeRaffle?.title || config?.title || "Sorteio H2 Colombiano"}
          </h1>
          <div role="region" aria-label="Premiação do sorteio" tabIndex={prizes.length > 3 ? 0 : undefined}
            className="mt-3 grid grid-flow-col gap-1.5 overflow-x-auto overscroll-x-contain snap-x snap-proximity pb-1 sm:gap-3"
            style={{ gridAutoColumns: prizes.length > 3 ? "minmax(6rem, 31%)" : "minmax(0, 1fr)" }}>
            {prizes.map((prize, index) => (
              <div key={index} className={`min-w-0 snap-start rounded-xl border px-1.5 py-2 text-center sm:p-3 ${index === 0 ? "border-yellow-400/40 bg-yellow-400/10" : "border-white/10 bg-white/[0.04]"}`}>
                <p className={`text-[10px] font-black uppercase tracking-wide sm:text-xs ${index === 0 ? "text-yellow-300" : index === 1 ? "text-slate-300" : index === 2 ? "text-orange-200" : "text-white/60"}`}>{index + 1}º prêmio</p>
                <p className={`mt-1 break-words text-sm font-black leading-snug [overflow-wrap:anywhere] sm:text-lg ${index === 0 ? "text-yellow-200" : "text-white/90"}`}>{displayPrizeDescription(prize, index + 1)}</p>
              </div>
            ))}
          </div>
          {prizes.length > 3 && <p className="text-right text-[10px] text-white/45">Deslize para ver os {prizes.length} prêmios →</p>}
          {activeRaffle?.drawMode === "automatic" && scheduledLabel && (
            <div className="mt-2 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 border-t border-white/10 pt-2 text-[11px] text-white/65">
              <CalendarClock className="h-3.5 w-3.5 text-yellow-300" />
              <span>{scheduledLabel} · horário de São Paulo</span>
              <span className="font-bold tabular-nums text-yellow-200">{format2(countdown.days)}d {format2(countdown.hours)}h {format2(countdown.minutes)}m {format2(countdown.seconds)}s</span>
            </div>
          )}
        </section>

        {needsCpfUpdate && (
          <section className="mt-5 rounded-2xl border border-yellow-500/30 bg-yellow-500/[0.08] p-5">
            <p className="font-bold text-yellow-200">Atualização de cadastro necessária</p>
            <p className="mt-1 text-sm text-white/55">Informe seu CPF para continuar.</p>
            <div className="mt-3 max-w-md">
              <input
                type="text"
                inputMode="numeric"
                value={cpfValue}
                onChange={(e) => {
                  const d = e.target.value.replace(/\D/g, '').slice(0, 11);
                  let f = d;
                  if (d.length > 9) f = `${d.slice(0,3)}.${d.slice(3,6)}.${d.slice(6,9)}-${d.slice(9)}`;
                  else if (d.length > 6) f = `${d.slice(0,3)}.${d.slice(3,6)}.${d.slice(6)}`;
                  else if (d.length > 3) f = `${d.slice(0,3)}.${d.slice(3)}`;
                  setCpfValue(f);
                  setCpfError(d.length === 11 && !isValidCPF(d) ? 'CPF inválido.' : '');
                }}
                placeholder="000.000.000-00"
                className={`w-full rounded-xl border-2 bg-white px-4 py-3 text-center text-lg font-medium text-black outline-none ${cpfError ? 'border-red-500' : isValidCPF(cpfValue) ? 'border-green-500' : 'border-gray-300'}`}
              />
              {cpfError && <p className="mt-1 text-sm text-red-300">{cpfError}</p>}
              <button
                disabled={cpfLoading || !isValidCPF(cpfValue)}
                onClick={async () => {
                  const d = normalizeCpf(cpfValue);
                  if (!isValidCPF(d)) { setCpfError('CPF inválido.'); return; }
                  setCpfLoading(true);
                  try {
                    const res = await updateCpfMutation.mutateAsync({ phone: phoneDigits || savedPhone, cpf: d });
                    if (!res.success) { setCpfError(res.message || 'Erro ao salvar CPF'); return; }
                    setNeedsCpfUpdate(false);
                    toast.success('CPF cadastrado! Agora escolha seu número.');
                  } catch { setCpfError('Erro ao salvar. Tente novamente.'); }
                  finally { setCpfLoading(false); }
                }}
                className="mt-3 w-full rounded-xl bg-gradient-to-r from-yellow-500 to-amber-400 px-4 py-3 font-black text-black disabled:opacity-50"
              >
                {cpfLoading ? 'Salvando...' : 'SALVAR E CONTINUAR'}
              </button>
            </div>
          </section>
        )}

        <div className="mt-3 grid gap-3 lg:grid-cols-[minmax(0,1fr)_320px]">
          <section className="min-w-0 rounded-2xl border border-white/10 bg-[#0c1120]/90 p-2.5 sm:p-4">
            <div className="mb-2 flex flex-col gap-2">
              <div>
                <div className="flex items-center justify-between gap-2"><h2 className="text-base font-black sm:text-xl">Escolha seus números</h2><span aria-live="polite" className="shrink-0 text-xs font-bold tabular-nums text-yellow-300">{selectedNumbers.length}/{Math.max(0, remainingChoices)}</span></div>
                <p className="mt-0.5 text-[11px] text-white/60">Até {maxAllowed} por pessoa · {100 - takenNumbers.length} disponíveis</p>
                {activeRaffle && activeRaffle.pricePerNumberCents != null && (
                  <p className="mt-1 text-xs font-bold text-cyan-200">
                    R$ {(activeRaffle.pricePerNumberCents / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2 })} por número · PIX {activeRaffle.paymentMethod === "automatic" ? "automático" : "manual"}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[10px] font-semibold text-white/65">
                <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded bg-white/10 border border-white/15" /> Disponível</span>
                <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded bg-red-500/70" /> Ocupado</span>
                <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded bg-yellow-400" /> Selecionado (não reservado)</span>
                {myChosenNumbers.length > 0 && <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded bg-emerald-500/70" /> Seus números reservados</span>}
              </div>
            </div>

            {myEntry?.hasEntry && myChosenNumbers.length > 0 && (
              <div className="mb-2 rounded-lg border border-emerald-400/20 bg-emerald-500/[0.08] px-2.5 py-2">
                <p className="text-xs font-bold text-emerald-200 break-words">Seus números reservados ({myChosenCount}/{maxAllowed}): {myChosenNumbers.map(n => `#${n}`).join(" · ")}</p>
                {hasPaymentConfigured && <p className="mt-0.5 text-[11px] text-white/65">{paidCount} pagamento(s) confirmado(s) · {Math.max(0, myChosenCount - paidCount)} pendente(s)</p>}
              </div>
            )}
            {hasPaymentConfigured && !hasValidCustomerSession && (
              <div className="mb-4 rounded-xl border border-amber-400/25 bg-amber-500/[0.08] p-3 text-sm text-amber-100">
                Entre na sua conta para reservar números e acompanhar pagamentos.
                <a href="/login" className="ml-2 font-black underline underline-offset-2">Entrar</a>
              </div>
            )}

            <div className="grid grid-cols-10 gap-1 sm:gap-2">
              {Array.from({ length: 100 }, (_, i) => i + 1).map((num) => {
                const taken = takenNumbers.includes(num);
                const entry: any = entryByNumber.get(num);
                const isMyNumber = myChosenNumbers.includes(num);
                const isSelected = selectedNumbers.includes(num);
                return (
                  <button
                    key={num}
                    type="button"
                    aria-pressed={isSelected}
                    aria-label={`Número ${num}, ${isMyNumber ? "seu número" : taken ? "ocupado" : isSelected ? "selecionado" : "disponível"}`}
                    disabled={taken || !canChooseMore || submitting || (!isSelected && multiSelect && selectedNumbers.length >= remainingChoices)}
                    onClick={() => !taken && !isMyNumber && canChooseMore && setSelectedNumbers(current =>
                      current.includes(num) ? current.filter(value => value !== num) :
                      multiSelect ? current.length < remainingChoices ? [...current, num] : current : [num])}
                    className={`relative h-9 min-w-0 overflow-hidden rounded-md border text-[11px] font-black transition-colors duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-yellow-300 sm:h-11 sm:rounded-lg sm:text-sm ${isMyNumber
                      ? "border-emerald-400/50 bg-emerald-500/20 text-emerald-200"
                      : taken
                        ? "border-red-500/25 bg-red-500/15 text-white/90 cursor-not-allowed"
                        : isSelected
                          ? "border-yellow-300 bg-yellow-400 text-black"
                          : !canChooseMore
                            ? "border-white/5 bg-white/[0.02] text-white/20 cursor-not-allowed"
                            : "border-white/10 bg-white/[0.04] text-white/75 hover:border-white/25 hover:bg-white/[0.08]"
                    }`}
                  >
                    {taken && entry?.profilePhotoUrl && <img src={entry.profilePhotoUrl} alt="" className="absolute inset-0 h-full w-full object-cover opacity-70" />}
                    {taken && <span className="absolute inset-0 bg-gradient-to-t from-black/60 to-black/10" />}
                    <span className="relative z-10 drop-shadow">{num}</span>
                  </button>
                );
              })}
            </div>
            {embedded && showContinueBar && (
              <a href="#raffle-confirmation" className="mt-3 flex min-h-10 items-center justify-center rounded-lg bg-gradient-to-r from-yellow-400 to-amber-300 px-5 text-xs font-black text-black lg:hidden">
                CONTINUAR
              </a>
            )}
            <details className="group mt-3 rounded-lg border border-white/10 bg-white/[0.03]">
              <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2.5 text-xs font-bold text-white/75 [&::-webkit-details-marker]:hidden">
                <Info className="h-4 w-4 shrink-0 text-yellow-300" />
                Regras e informações do sorteio
                <ChevronDown className="ml-auto h-4 w-4 shrink-0 transition-transform group-open:rotate-180" />
              </summary>
              <div className="space-y-2 border-t border-white/10 px-3 py-3 text-xs leading-relaxed text-white/70">
                {activeRaffle?.drawMode === "automatic" && scheduledLabel ? (
                  <p><strong>Sorteio programado:</strong> {scheduledLabel} (horário de São Paulo).</p>
                ) : <p><strong>Sorteio manual:</strong> a equipe H2 realizará o sorteio e publicará o resultado aqui.</p>}
                <p>Participação mediante cadastro validado. Limite de {maxAllowed} número(s) por pessoa.</p>
                {activeRaffle?.description && <p className="whitespace-pre-wrap break-words">{activeRaffle.description}</p>}
              </div>
            </details>
          </section>

          <aside className="min-w-0 space-y-3">
            {canChooseMore && !submitted && (
              <div id="raffle-confirmation" className="scroll-mt-24 rounded-2xl border border-yellow-400/20 bg-gradient-to-br from-yellow-400/[0.08] to-transparent p-3 sm:p-5">
                <p className="font-black">{hasPaymentConfigured ? "Nova reserva" : "Confirmar participação"}</p>
                <p className="mt-1 text-xs text-white/65">{multiSelect ? `Selecione até ${remainingChoices} números e confirme seus dados.` : "Selecione um número e confirme seus dados."}</p>
                {hasPaymentConfigured && <p className="mt-2 text-xs font-bold text-yellow-200">1. Escolha os números · 2. Reserve · 3. Pague</p>}
                {!!selectedNumbers.length && <div className="mt-4 rounded-xl border border-yellow-400/30 bg-yellow-400/10 p-3 text-center">
                  <span className="text-xs font-bold text-yellow-100">Números selecionados ({selectedNumbers.length}/{remainingChoices})</span>
                  <p className="mt-1 text-xs font-bold text-amber-200">Ainda não reservados</p>
                  <div className="mt-2 flex flex-wrap justify-center gap-2">{[...selectedNumbers].sort((a, b) => a - b).map(number =>
                    <span key={number} className="rounded-md bg-yellow-400 px-2 py-1 font-black text-black">#{number}</span>)}</div>
                  {hasPaymentConfigured && <>
                    <div className="mt-3 text-xl font-black text-yellow-300">Prévia da seleção: R$ {((Number(activeRaffle?.pricePerNumberCents || 0) * selectedNumbers.length) / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}</div>
                    <p className="mt-2 text-xs leading-relaxed text-yellow-100/85">Confirme a reserva abaixo. O pagamento e o valor final serão exibidos somente após a confirmação do servidor.</p>
                  </>}
                </div>}
                <div className="mt-4 space-y-3">
                  <div className="relative"><User className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-white/25" /><input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="Seu nome completo" className="w-full rounded-xl border border-white/10 bg-black/30 py-3 pl-10 pr-3 text-sm outline-none focus:border-yellow-400/40" /></div>
                  <div className="relative"><Phone className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-white/25" /><input id="raffle-phone" type="tel" inputMode="numeric" maxLength={11} value={phone} onChange={(e) => { setPhone(normalizeRafflePhone(e.target.value)); if (showUnregisteredManifest) setShowUnregisteredManifest(false); }} placeholder="Telefone com DDD" className={`w-full rounded-xl border bg-black/30 py-3 pl-10 pr-9 text-sm outline-none ${isPhoneRegistered === true ? 'border-green-500/40' : isPhoneRegistered === false ? 'border-red-500/40' : 'border-white/10 focus:border-yellow-400/40'}`} />{phoneDigits.length === 11 && <div className="absolute right-3 top-1/2 -translate-y-1/2">{phoneCheckLoading ? <RefreshCw className="h-4 w-4 animate-spin text-white/30" /> : isPhoneRegistered === true ? <CheckCircle2 className="h-4 w-4 text-green-400" /> : <span className="font-bold text-red-400">×</span>}</div>}</div>
                </div>
                {isPhoneRegistered === false && <p className="mt-2 text-xs text-red-300">Telefone não cadastrado no sistema.</p>}
                {isPhoneRegistered === true && <p className="mt-2 text-xs text-emerald-300">Cliente confirmado.</p>}
                {embedded && isPhoneRegistered === false && (
                  <button type="button" onClick={() => setShowUnregisteredManifest(true)} className="mt-2 text-xs font-bold text-yellow-300 underline underline-offset-2">
                    Ver opções de cadastro
                  </button>
                )}
                <button
                  onClick={handleChooseNumber}
                  disabled={!selectedNumber || selectedNumbers.length > remainingChoices || selectedNumbers.some(number => takenNumbers.includes(number)) || !name.trim() || !phone.trim() || submitting || isPhoneRegistered === false || (phoneDigits.length === 11 && isPhoneRegistered === null) || (hasPaymentConfigured && !hasValidCustomerSession)}
                  className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-yellow-400 to-amber-300 px-4 py-3.5 font-black text-black disabled:opacity-35"
                >
                  {submitting ? <RefreshCw className="h-5 w-5 animate-spin" /> : <Ticket className="h-5 w-5" />}
                  {submitting ? "Confirmando..." : selectedNumbers.length > 1 ? `RESERVAR ${selectedNumbers.length} NÚMEROS` : hasPaymentConfigured ? selectedNumber ? `RESERVAR #${selectedNumber}` : "SELECIONE UM NÚMERO" : selectedNumber ? `CONFIRMAR #${selectedNumber}` : "SELECIONE UM NÚMERO"}
                </button>
              </div>
            )}

            {!canChooseMore && (
              <div className="rounded-3xl border border-emerald-400/20 bg-emerald-500/[0.08] p-5 text-center">
                {hasPaymentConfigured && !allReservedPaid ? <Clock3 className="mx-auto h-8 w-8 text-amber-300" /> : <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-400" />}
                <p className="mt-2 font-black">{hasPaymentConfigured && !allReservedPaid ? "Reserva realizada" : "Participação completa"}</p>
                <p className="mt-1 text-xs text-white/45">{hasPaymentConfigured && !allReservedPaid ? "Ainda há pagamento pendente." : `Você atingiu o limite de ${maxAllowed} número(s) deste sorteio.`}</p>
              </div>
            )}

            {hasPaymentConfigured && hasValidCustomerSession && !myEntryError && selectedNumbers.length === 0 && !!paymentEntries.length && (
              <details className="group rounded-2xl border border-cyan-300/25 bg-[#0c1120]/95">
                <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 p-4 text-sm font-black text-cyan-100 [&::-webkit-details-marker]:hidden">
                  <Ticket className="h-5 w-5 shrink-0" aria-hidden="true" />
                  Minhas reservas ({paymentEntries.length})
                  <ChevronDown className="ml-auto h-4 w-4 shrink-0 transition-transform group-open:rotate-180" aria-hidden="true" />
                </summary>
                <div className="space-y-2 border-t border-white/10 p-3">
                  <p className="text-xs text-white/60">Consulte uma reserva já registrada. Nenhuma cobrança será gerada ao abrir.</p>
                  {paymentGroups.map(group => {
                    const expectedTotalCents = group.reduce((sum, entry) => sum + Number(entry.paymentAmountCents), 0);
                    const scope: RafflePaymentScope = { raffleId, entryIds: group.map(entry => entry.id), numbers: group.map(entry => entry.number), expectedTotalCents };
                    const verified = resolveRafflePaymentScope(paymentEntries, scope, automaticSelection);
                    const paid = group.every(entry => entry.paymentStatus === "paid");
                    const proofReceived = group.every(entry => Boolean(entry.paymentProofUrl));
                    return (
                      <button key={group[0].id} type="button" disabled={!verified || submitting}
                        onClick={() => setPaymentDialog(scope)}
                        className="w-full rounded-xl border border-white/10 bg-white/[0.04] p-3 text-left text-sm transition hover:bg-white/[0.08] disabled:opacity-50">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-bold text-white break-words">{group.map(entry => "#" + entry.number).join(" · ")}</span>
                          <span className="font-black text-yellow-300">R$ {(expectedTotalCents / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}</span>
                        </div>
                        <p className="mt-1 text-xs text-white/70">{paid ? "Pagamento confirmado" : proofReceived ? "Comprovante recebido · aguardando conferência" : group.some(entry => entry.proofReplacementRequested) ? "Comprovante recusado · enviar novo" : "Reserva registrada · pagamento pendente"}</p>
                        <p className="mt-2 text-xs font-bold text-cyan-200">{verified ? "Consultar reserva" : "Aguarde a atualização dos dados"}</p>
                      </button>
                    );
                  })}
                </div>
              </details>
            )}

          </aside>
        </div>

        <Dialog open={currentPaymentDialog !== null} onOpenChange={(open) => { if (!open) setPaymentDialog(null); }}>
          <DialogContent className="max-h-[90dvh] max-w-[calc(100%-1rem)] gap-3 overflow-y-auto overscroll-contain rounded-3xl border-yellow-400/35 bg-[#0b1220] p-4 text-white shadow-2xl shadow-black/60 sm:max-w-lg sm:p-6">
            <DialogHeader className="items-center gap-2 text-center sm:text-center">
              <div className={`mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border ${dialogEntry?.paymentStatus === "paid" || dialogEntry?.paymentProofUrl ? "border-emerald-400/35 bg-emerald-500/15 text-emerald-300" : "border-yellow-400/35 bg-yellow-400/10 text-yellow-300"}`}>
                {dialogEntry?.paymentStatus === "paid" || dialogEntry?.paymentProofUrl ? <CheckCircle2 className="h-7 w-7" aria-hidden="true" /> : <Ticket className="h-7 w-7" aria-hidden="true" />}
              </div>
              <DialogTitle className="text-xl font-black leading-tight sm:text-2xl">{dialogEntry?.paymentStatus === "paid" ? "Pagamento confirmado" : dialogEntry?.paymentProofUrl ? "Comprovante recebido" : "Pagamento da reserva"}</DialogTitle>
              <DialogDescription className="text-sm leading-relaxed text-white/65">
                {dialogEntry?.paymentStatus === "paid" ? "Seu pagamento foi confirmado." : dialogEntry?.paymentProofUrl ? "Aguarde a conferência do pagamento pelo administrador." : "Confira a reserva, faça o PIX e siga as instruções de pagamento. A confirmação depende do pagamento efetivamente recebido."}
              </DialogDescription>
            </DialogHeader>
            {dialogEntry ? renderPaymentEntry(dialogEntry, dialogGroup) : (
              <div className="rounded-xl border border-white/10 p-4 text-sm text-white/70">
                <p role="status">Conferindo os números {currentPaymentDialog?.numbers.map(number => "#" + number).join(", ")} e o valor total da reserva. O pagamento só aparece quando a reserva completa estiver confirmada. Se ela mudou ou expirou, volte e consulte Minhas reservas.</p>
                <button type="button" onClick={() => void refetchMyEntry()} className="mt-3 rounded-lg border border-white/20 px-3 py-2">Atualizar reserva</button>
              </div>
            )}
            <button type="button" onClick={() => setPaymentDialog(null)} className="min-h-11 rounded-xl border border-white/15 bg-white/[0.03] px-4 py-3 text-sm font-bold text-white/70 transition hover:bg-white/[0.07]">Voltar ao sorteio</button>
          </DialogContent>
        </Dialog>

        {submitted && (
          <section className="mt-5 rounded-3xl border border-emerald-500/25 bg-emerald-500/[0.08] p-6 text-center">
            <CheckCircle2 className="mx-auto h-14 w-14 text-emerald-400" />
            <h3 className="mt-3 text-xl font-black">{hasPaymentConfigured ? "Reserva criada!" : "Participação confirmada!"}</h3>
            <p className="mt-1 text-sm text-white/45">{hasPaymentConfigured ? "Consulte Minhas reservas para concluir o pagamento e confirmar sua participação." : "Boa sorte! O resultado será publicado no sistema."}</p>
          </section>
        )}
      </ContentContainer>
      {showContinueBar && !embedded && (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-yellow-400/20 bg-[#0b0d17]/95 px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur lg:hidden">
          <div className="mx-auto flex max-w-xl items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold text-yellow-100">{selectedNumbers.length} número(s) selecionado(s)</p>
              {hasPaymentConfigured && <p className="text-xs font-black text-white">R$ {((Number(activeRaffle?.pricePerNumberCents || 0) * selectedNumbers.length) / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}</p>}
            </div>
            <a href="#raffle-confirmation" className="flex min-h-10 shrink-0 items-center justify-center rounded-lg bg-gradient-to-r from-yellow-400 to-amber-300 px-5 text-xs font-black text-black">CONTINUAR</a>
          </div>
        </div>
      )}
    </div>
  );
}
