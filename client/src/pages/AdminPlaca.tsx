import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity, Car, Check, ChevronLeft, ChevronRight, CircleAlert, Clock3, Database,
  History, Loader2, Pause, Play, Plus, RefreshCw, RotateCcw, Search, Settings,
  ShieldCheck, Sparkles, X,
} from "lucide-react";
import { toast } from "sonner";
import AdminHeader from "@/components/AdminHeader";
import { trpc } from "@/lib/trpc";

type Section = "overview" | "lots" | "simulator" | "monitor" | "vault" | "history" | "extension";
type Candidate = {
  lotId: number;
  plate: string;
  model: string;
  year: number;
  source: "extension" | "manual";
};
type CandidateResult = {
  status: "matched" | "discarded" | "duplicate" | "error";
  recordId: number | null;
  message: string;
};
type LotCardItem = {
  id: number;
  name: string;
  referencePlate: string;
  desiredModel: string;
  yearMode: "any" | "specific" | "range";
  yearFrom: number | null;
  yearTo: number | null;
  status: "configured" | "running" | "paused" | "closed";
  targetCount: number;
  checkedCount: number;
  matchedCount: number;
  discardedCount: number;
  pendingCount: number;
  errorCount: number;
  storedCount: number;
  availableCount: number;
  usedCount: number;
  version: number;
};
type HistoryItem = {
  id: number;
  lotId: number | null;
  entityType: "lot" | "record" | "vault" | "simulation" | "settings";
  entityId: string;
  action: string;
  actor: string;
  createdAt: Date | string | null;
};
type SimulationHistoryItem = {
  runId: string;
  referencePlate: string;
  mode: "one" | "two" | "one_then_two";
  generatedCount: number;
  checkedCount: number;
  foundCount: number;
  createdBy: string;
  createdAt: Date | string | null;
};
type ListQuery<T> = {
  data: { items: T[] } | undefined;
  isError: boolean;
  error: { message: string } | null;
  isLoading: boolean;
};
type SimulationRun = {
  runId: string;
  referencePlate: string;
  mode: "one" | "two" | "one_then_two";
  counts: { generated: number; checked: number; found: number; discarded: number; pending: number; errors: number };
  items: Array<{
    testId: string;
    plate: string;
    differenceCount: 1 | 2;
    simulationOnly: true;
    outcome: "found" | "discarded" | "pending" | "error" | null;
  }>;
};
type LotForm = {
  name: string;
  referencePlate: string;
  desiredModel: string;
  yearMode: "any" | "specific" | "range";
  yearFrom: string;
  yearTo: string;
  targetCount: string;
};

const initialLotForm: LotForm = {
  name: "",
  referencePlate: "",
  desiredModel: "",
  yearMode: "any",
  yearFrom: "",
  yearTo: "",
  targetCount: "100",
};

const sections: Array<{ id: Section; label: string }> = [
  { id: "overview", label: "Painel geral" },
  { id: "lots", label: "Lotes" },
  { id: "simulator", label: "Simulador" },
  { id: "monitor", label: "Monitoramento" },
  { id: "vault", label: "Cofre de Placas" },
  { id: "history", label: "Histórico" },
  { id: "extension", label: "Extensão Chrome" },
];

const inputClass = "w-full rounded-xl border border-white/10 bg-slate-900 px-3 py-2.5 text-sm text-white outline-none placeholder:text-white/30 focus:border-cyan-400/50";
const selectClass = `${inputClass} [color-scheme:dark]`;
const primaryButton = "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-cyan-400 px-4 py-2 text-sm font-black text-slate-950 transition hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-50";
const secondaryButton = "inline-flex min-h-9 items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-xs font-bold text-white/85 transition hover:bg-white/[0.08] disabled:cursor-not-allowed disabled:opacity-50";

function displayDate(value: unknown) {
  if (!value) return "—";
  const date = new Date(value as string | number | Date);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString("pt-BR");
}

function StatCard({ label, value, note, icon: Icon, tone = "text-cyan-300" }: {
  label: string;
  value: number;
  note?: string;
  icon: typeof Activity;
  tone?: string;
}) {
  return (
    <article className="rounded-2xl border border-white/10 bg-slate-900/80 p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-white/45">{label}</p>
          <p className="mt-2 text-3xl font-black text-white">{value.toLocaleString("pt-BR")}</p>
          {note && <p className="mt-1 text-[11px] text-white/40">{note}</p>}
        </div>
        <Icon className={`h-5 w-5 ${tone}`} />
      </div>
    </article>
  );
}

function ProgressBar({ value, label }: { value: number; label: string }) {
  const progress = Math.max(0, Math.min(100, value));
  return (
    <div>
      <div className="mb-1 flex justify-between text-[11px] text-white/45">
        <span>{label}</span><span>{progress}%</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-white/10">
        <div className="h-full rounded-full bg-gradient-to-r from-cyan-400 to-emerald-300 transition-all" style={{ width: `${progress}%` }} />
      </div>
    </div>
  );
}

export default function AdminPlaca() {
  const utils = trpc.useUtils();
  const [section, setSection] = useState<Section>("overview");
  const [lotPage, setLotPage] = useState(1);
  const [selectedLotId, setSelectedLotId] = useState<number | null>(null);
  const [lotForm, setLotForm] = useState<LotForm>(initialLotForm);
  const [candidate, setCandidate] = useState<Candidate | null>(null);
  const [candidateResult, setCandidateResult] = useState<CandidateResult | null>(null);
  const [candidateQueued, setCandidateQueued] = useState(false);
  const [queueNotice, setQueueNotice] = useState("");
  const [isProcessingQueue, setIsProcessingQueue] = useState(false);
  const stopQueueRef = useRef(false);
  const [manualCandidate, setManualCandidate] = useState({ plate: "", model: "", year: "" });
  const [extensionNotice, setExtensionNotice] = useState("");
  const [vaultFilter, setVaultFilter] = useState({
    plate: "",
    plateMatch: "all" as "exact" | "similar" | "one" | "two" | "sequential" | "all",
    model: "",
    yearMin: "",
    yearMax: "",
    lotId: "",
    usageStatus: "all" as "all" | "available" | "used",
  });
  const [vaultInput, setVaultInput] = useState({
    page: 1,
    pageSize: 24,
    plate: "",
    plateMatch: "all" as "exact" | "similar" | "one" | "two" | "sequential" | "all",
    model: "",
    yearMin: "",
    yearMax: "",
    lotId: "",
    usageStatus: "all" as "all" | "available" | "used",
  });
  const [vaultSearchEnabled, setVaultSearchEnabled] = useState(false);
  const [vaultPage, setVaultPage] = useState(1);
  const [simulationReference, setSimulationReference] = useState("");
  const [simulationMode, setSimulationMode] = useState<"one" | "two" | "one_then_two">("one_then_two");
  const [simulationPage, setSimulationPage] = useState(1);
  const [simulationRun, setSimulationRun] = useState<SimulationRun | null>(null);
  const [extensionEnabled, setExtensionEnabled] = useState(true);
  const [autoStoreAuthorizedRecords, setAutoStoreAuthorizedRecords] = useState(false);
  const [defaultLotId, setDefaultLotId] = useState("");

  const dashboardQuery = trpc.adminPlaca.dashboard.useQuery(undefined, { refetchInterval: 15000 });
  const lotsQuery = trpc.adminPlaca.listLots.useQuery({ page: lotPage, pageSize: 50 }, { refetchInterval: 15000 });
  const settingsQuery = trpc.adminPlaca.settings.useQuery();
  const lots = lotsQuery.data?.items ?? [];
  const selectedLot = lots.find((lot) => lot.id === selectedLotId) ?? null;
  const candidateLot = candidate ? lots.find((lot) => lot.id === candidate.lotId) ?? null : null;
  const pendingQuery = trpc.adminPlaca.pendingCandidates.useQuery(
    { page: 1, pageSize: 50, lotId: selectedLotId ?? undefined },
    { enabled: section === "monitor" || section === "overview", refetchInterval: 10000 },
  );
  const queueStatusQuery = trpc.adminPlaca.queueStatus.useQuery(
    { lotId: selectedLotId ?? 1, source: "extension" },
    { enabled: section === "monitor" && selectedLotId !== null, refetchInterval: section === "monitor" ? 5000 : false },
  );
  const historyQuery = trpc.adminPlaca.history.useQuery(
    { page: 1, pageSize: 30, lotId: selectedLotId ?? undefined },
    { enabled: section === "history" || section === "lots" },
  );
  const simulationHistoryQuery = trpc.adminPlaca.simulationHistory.useQuery(
    { page: 1, pageSize: 20 },
    { enabled: section === "history" },
  );
  const vaultQuery = trpc.adminPlaca.searchVault.useQuery(
    {
      page: vaultInput.page,
      pageSize: vaultInput.pageSize,
      plate: vaultInput.plate || undefined,
      plateMatch: vaultInput.plateMatch,
      model: vaultInput.model || undefined,
      yearMin: vaultInput.yearMin ? Number(vaultInput.yearMin) : undefined,
      yearMax: vaultInput.yearMax ? Number(vaultInput.yearMax) : undefined,
      lotId: vaultInput.lotId ? Number(vaultInput.lotId) : undefined,
      usageStatus: vaultInput.usageStatus,
    },
    { enabled: vaultSearchEnabled && section === "vault" },
  );

  const createLotMutation = trpc.adminPlaca.createLot.useMutation();
  const setLotStatusMutation = trpc.adminPlaca.setLotStatus.useMutation();
  const updateSettingsMutation = trpc.adminPlaca.updateSettings.useMutation();
  const submitCandidateMutation = trpc.adminPlaca.submitCandidate.useMutation();
  const enqueueExtensionMutation = trpc.adminPlaca.enqueueExtensionCandidate.useMutation();
  const claimNextMutation = trpc.adminPlaca.claimNext.useMutation();
  const processQueueItemMutation = trpc.adminPlaca.processQueueItem.useMutation();
  const confirmCandidateMutation = trpc.adminPlaca.confirmCandidate.useMutation();
  const setVaultStatusMutation = trpc.adminPlaca.setVaultStatus.useMutation();
  const simulateMutation = trpc.adminPlaca.simulate.useMutation();
  const reviewSimulationMutation = trpc.adminPlaca.reviewSimulation.useMutation();
  const dashboard = dashboardQuery.data;

  useEffect(() => {
    const params = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    if (params.get("source") !== "chrome-extension") return;
    const lotId = Number(params.get("lotId"));
    const year = Number(params.get("year"));
    const plate = params.get("plate") || "";
    const model = params.get("model") || "";
    if (Number.isSafeInteger(lotId) && lotId > 0 && Number.isInteger(year) && model.length > 0 && plate.length > 0) {
      setCandidate({ lotId, plate, model, year, source: "extension" });
      setCandidateResult(null);
      setCandidateQueued(false);
      setQueueNotice("");
      setSection("monitor");
      setExtensionNotice("Consulta individual recebida da extensão. Revise e registre a conferência.");
      setSelectedLotId(lotId);
    } else {
      setExtensionNotice("A extensão enviou dados incompletos. Confira o título e a configuração do lote.");
    }
    window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
  }, []);

  useEffect(() => {
    if (settingsQuery.data) {
      setExtensionEnabled(settingsQuery.data.extensionEnabled);
      setAutoStoreAuthorizedRecords(settingsQuery.data.autoStoreAuthorizedRecords);
      setDefaultLotId(settingsQuery.data.defaultLotId ? String(settingsQuery.data.defaultLotId) : "");
    }
  }, [settingsQuery.data]);

  useEffect(() => {
    if (selectedLotId !== null && lots.some((lot) => lot.id === selectedLotId)) return;
    const preferred = candidate?.lotId ?? settingsQuery.data?.defaultLotId ?? lots[0]?.id;
    if (preferred && lots.some((lot) => lot.id === preferred)) setSelectedLotId(preferred);
  }, [candidate?.lotId, lots, selectedLotId, settingsQuery.data?.defaultLotId]);

  useEffect(() => {
    if (selectedLot && !simulationReference) setSimulationReference(String(selectedLot.referencePlate));
  }, [selectedLot, simulationReference]);

  const refreshModule = async () => {
    await Promise.all([
      utils.adminPlaca.dashboard.invalidate(),
      utils.adminPlaca.listLots.invalidate(),
      utils.adminPlaca.pendingCandidates.invalidate(),
      ...(selectedLotId === null ? [] : [utils.adminPlaca.queueStatus.invalidate({ lotId: selectedLotId, source: "extension" })]),
      utils.adminPlaca.searchVault.invalidate(),
      utils.adminPlaca.history.invalidate(),
    ]);
  };

  const handleCreateLot = async (event: React.FormEvent) => {
    event.preventDefault();
    try {
      const yearFrom = lotForm.yearMode === "any" ? null : Number(lotForm.yearFrom);
      const yearTo = lotForm.yearMode === "any"
        ? null
        : lotForm.yearMode === "specific"
          ? Number(lotForm.yearFrom)
          : Number(lotForm.yearTo);
      const created = await createLotMutation.mutateAsync({
        name: lotForm.name,
        referencePlate: lotForm.referencePlate,
        desiredModel: lotForm.desiredModel,
        yearMode: lotForm.yearMode,
        yearFrom,
        yearTo,
        targetCount: Number(lotForm.targetCount),
      });
      setLotForm(initialLotForm);
      setLotPage(1);
      setSelectedLotId(created.id);
      toast.success("Lote criado.");
      await refreshModule();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível criar o lote.");
    }
  };

  const changeLotStatus = async (lot: { id: number; version: number }, status: "running" | "paused" | "closed") => {
    try {
      await setLotStatusMutation.mutateAsync({ id: lot.id, version: lot.version, status });
      toast.success(status === "running" ? "Lote em andamento." : status === "paused" ? "Lote pausado." : "Lote encerrado.");
      await refreshModule();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível alterar o status do lote.");
    }
  };

  const submitCandidate = async (value: Candidate) => {
    setCandidate(value);
    setCandidateResult(null);
    setCandidateQueued(false);
    setSelectedLotId(value.lotId);
    try {
      const result = await submitCandidateMutation.mutateAsync({
        lotId: value.lotId,
        plate: value.plate,
        model: value.model,
        year: value.year,
        source: value.source,
      });
      setCandidateResult(result);
      toast[result.status === "matched" ? "success" : result.status === "discarded" || result.status === "duplicate" ? "warning" : "error"](result.message);
      await refreshModule();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível registrar a consulta.");
    }
  };

  const enqueueExtensionCandidate = async (value: Candidate) => {
    if (value.source !== "extension") return;
    setSelectedLotId(value.lotId);
    setQueueNotice("");
    try {
      const result = await enqueueExtensionMutation.mutateAsync({
        lotId: value.lotId,
        plate: value.plate,
        model: value.model,
        year: value.year,
      });
      setCandidateQueued(true);
      const message = result.inserted
        ? "Consulta manual adicionada à fila."
        : `Esta placa já consta na fila (${result.status}).`;
      setQueueNotice(message);
      toast[result.inserted ? "success" : "warning"](message);
      await queueStatusQuery.refetch();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível adicionar a consulta à fila.");
    }
  };

  const processExtensionQueue = async () => {
    if (selectedLotId === null || isProcessingQueue) return;
    stopQueueRef.current = false;
    setIsProcessingQueue(true);
    let processed = 0;
    let stored = 0;
    try {
      while (!stopQueueRef.current) {
        const claim = await claimNextMutation.mutateAsync({ lotId: selectedLotId, source: "extension" });
        if (!claim.item) {
          setQueueNotice(claim.reason === "empty" ? "Fila de consultas manuais concluída." :
            claim.reason === "paused" ? "O lote está pausado." : "O lote não está em andamento.");
          break;
        }
        const result = await processQueueItemMutation.mutateAsync({
          id: claim.item.id,
          leaseToken: claim.item.leaseToken,
        });
        if (!result.processed) {
          setQueueNotice(result.reason === "extension_disabled"
            ? "A extensão foi desativada; o item voltou para a fila."
            : "O lote foi pausado ou encerrado; o item voltou para a fila.");
          break;
        }
        processed += 1;
        stored += Number(result.stored);
        setQueueNotice(result.message);
        await Promise.all([queueStatusQuery.refetch(), refreshModule()]);
      }
      if (processed > 0) {
        toast.success(`${processed} consulta(s) processada(s); ${stored} armazenada(s) automaticamente.`);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "O processamento da fila foi interrompido.");
    } finally {
      setIsProcessingQueue(false);
    }
  };

  const handleManualCandidate = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedLotId) {
      toast.error("Selecione um lote em andamento.");
      return;
    }
    const year = Number(manualCandidate.year);
    if (!manualCandidate.plate.trim() || !manualCandidate.model.trim() || !Number.isInteger(year)) {
      toast.error("Informe placa, modelo e ano para conferir o registro.");
      return;
    }
    await submitCandidate({
      lotId: selectedLotId,
      plate: manualCandidate.plate,
      model: manualCandidate.model,
      year,
      source: "manual",
    });
  };

  const storeCandidate = async (recordId: number, plate: string) => {
    if (!window.confirm(`Confirma que a placa ${plate} foi obtida por uma consulta autorizada e pode ser armazenada no cofre?`)) {
      return;
    }
    try {
      const result = await confirmCandidateMutation.mutateAsync({ recordId, authorizationConfirmed: true });
      setCandidateResult(null);
      toast.success(`Placa ${result.plate} armazenada no cofre.`);
      await refreshModule();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível armazenar a placa.");
    }
  };

  const changeVaultStatus = async (record: NonNullable<typeof vaultQuery.data>["items"][number]) => {
    const nextStatus = record.status === "available" ? "used" : "available";
    if (nextStatus === "used" && !window.confirm(`Marcar ${record.plate} como utilizada?`)) return;
    try {
      await setVaultStatusMutation.mutateAsync({ id: record.id, version: record.version, status: nextStatus });
      toast.success(nextStatus === "used" ? "Placa marcada como utilizada." : "Status da placa restaurado.");
      await refreshModule();
      await vaultQuery.refetch();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível alterar o status da placa.");
    }
  };

  const handleVaultSearch = (event: React.FormEvent) => {
    event.preventDefault();
    if (vaultFilter.plateMatch !== "all" &&
        vaultFilter.plateMatch !== "sequential" &&
        !vaultFilter.plate.trim()) {
      toast.error("Informe uma placa matriz para usar esta comparação.");
      return;
    }
    if (vaultFilter.yearMin && vaultFilter.yearMax && Number(vaultFilter.yearMin) > Number(vaultFilter.yearMax)) {
      toast.error("O ano inicial não pode ser maior que o final.");
      return;
    }
    setVaultPage(1);
    setVaultInput({
      page: 1,
      pageSize: 24,
      plate: vaultFilter.plate.trim(),
      plateMatch: vaultFilter.plateMatch,
      model: vaultFilter.model.trim(),
      yearMin: vaultFilter.yearMin,
      yearMax: vaultFilter.yearMax,
      lotId: vaultFilter.lotId,
      usageStatus: vaultFilter.usageStatus,
    });
    setVaultSearchEnabled(true);
  };

  const generateSimulation = async (event: React.FormEvent) => {
    event.preventDefault();
    try {
      const run = await simulateMutation.mutateAsync({ referencePlate: simulationReference, mode: simulationMode });
      setSimulationRun(run);
      setSimulationPage(1);
      toast.success(`Simulação isolada criada: ${run.counts.generated.toLocaleString("pt-BR")} combinações.`);
      await dashboardQuery.refetch();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível gerar a simulação.");
    }
  };

  const reviewSimulation = async (
    item: NonNullable<typeof simulationRun>["items"][number],
    outcome: "found" | "discarded" | "pending" | "error",
  ) => {
    if (!simulationRun) return;
    try {
      await reviewSimulationMutation.mutateAsync({
        runId: simulationRun.runId,
        testId: item.testId,
        plate: item.plate,
        outcome,
      });
      setSimulationRun((current) => current ? {
        ...current,
        counts: {
          ...current.counts,
          checked: current.counts.checked + 1,
          found: current.counts.found + (outcome === "found" ? 1 : 0),
          discarded: current.counts.discarded + (outcome === "discarded" ? 1 : 0),
          pending: current.counts.pending + (outcome === "pending" ? 1 : 0),
          errors: current.counts.errors + (outcome === "error" ? 1 : 0),
        },
        items: current.items.map((row) => row.testId === item.testId ? { ...row, outcome } : row),
      } : current);
      await dashboardQuery.refetch();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível registrar o resultado de teste.");
    }
  };

  const saveExtensionSettings = async (event: React.FormEvent) => {
    event.preventDefault();
    try {
      await updateSettingsMutation.mutateAsync({
        extensionEnabled,
        autoStoreAuthorizedRecords,
        defaultLotId: defaultLotId ? Number(defaultLotId) : null,
      });
      await settingsQuery.refetch();
      toast.success("Configuração da extensão salva.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível salvar a configuração.");
    }
  };

  const copyExtensionConfig = async () => {
    if (!selectedLot) {
      toast.error("Selecione um lote para configurar a extensão.");
      return;
    }
    const config = {
      panelUrl: window.location.origin,
      lotId: selectedLot.id,
      model: selectedLot.desiredModel,
      yearMode: selectedLot.yearMode,
      yearFrom: selectedLot.yearFrom === null ? null : Number(selectedLot.yearFrom),
      yearTo: selectedLot.yearTo === null ? null : Number(selectedLot.yearTo),
    };
    try {
      await navigator.clipboard.writeText(JSON.stringify(config));
      toast.success("Configuração do lote copiada. Importe-a nas opções da extensão.");
    } catch {
      toast.error("Não foi possível copiar. Verifique a permissão de área de transferência do navegador.");
    }
  };

  const selectedLotProgress = selectedLot
    ? Math.round((selectedLot.storedCount / Math.max(1, selectedLot.targetCount)) * 100)
    : 0;
  const simulationPageSize = 24;
  const simulationPageCount = simulationRun ? Math.ceil(simulationRun.items.length / simulationPageSize) : 0;
  const simulationItems = useMemo(() => simulationRun
    ? simulationRun.items.slice((simulationPage - 1) * simulationPageSize, simulationPage * simulationPageSize)
    : [], [simulationPage, simulationRun]);
  const vaultPages = Math.max(1, Math.ceil((vaultQuery.data?.total ?? 0) / 24));

  return (
    <div className="min-h-screen bg-[#070b14] text-white">
      <AdminHeader title="Central de Placas" icon={<Car className="h-5 w-5" />} backTo="/admin/codes" />
      <main className="mx-auto max-w-7xl space-y-5 px-4 py-5 sm:px-6 lg:px-8">
        <section className="relative overflow-hidden rounded-3xl border border-cyan-300/15 bg-gradient-to-br from-cyan-950/70 via-slate-900 to-emerald-950/40 p-5 sm:p-7">
          <div className="pointer-events-none absolute -right-10 -top-20 h-56 w-56 rounded-full bg-cyan-300/10 blur-3xl" />
          <div className="relative flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="text-xs font-black uppercase tracking-[0.2em] text-cyan-200">Administração · dados autorizados</p>
              <h1 className="mt-2 text-2xl font-black sm:text-3xl">Central de Placas</h1>
              <p className="mt-2 max-w-2xl text-sm text-white/60">
                Controle de lotes, conferência individual e cofre permanente. Consultas externas em massa não são executadas.
              </p>
            </div>
            <div className="flex items-center gap-2 rounded-xl border border-emerald-300/20 bg-emerald-300/[0.07] px-3 py-2 text-xs font-bold text-emerald-100">
              <ShieldCheck className="h-4 w-4" /> Acesso administrativo protegido
            </div>
          </div>
          {extensionNotice && (
            <div className="relative mt-5 flex items-start gap-2 rounded-xl border border-cyan-300/25 bg-cyan-300/[0.08] p-3 text-sm text-cyan-50">
              <Activity className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{extensionNotice}</span>
              {candidate && <span className="ml-auto shrink-0 font-black">{candidate.plate}</span>}
            </div>
          )}
        </section>

        <nav className="flex gap-2 overflow-x-auto pb-1" aria-label="Seções da Central de Placas">
          {sections.map((item) => (
            <button key={item.id} type="button" onClick={() => setSection(item.id)}
              className={`shrink-0 rounded-xl px-3 py-2.5 text-xs font-bold transition ${section === item.id ? "bg-cyan-300 text-slate-950" : "border border-white/10 bg-white/[0.035] text-white/65 hover:bg-white/[0.08]"}`}>
              {item.label}
            </button>
          ))}
        </nav>

        {dashboardQuery.isError && <p role="alert" className="rounded-xl border border-red-400/30 bg-red-500/10 p-3 text-sm text-red-100">Não foi possível carregar os indicadores: {dashboardQuery.error.message}</p>}
        {lotsQuery.isError && <p role="alert" className="rounded-xl border border-red-400/30 bg-red-500/10 p-3 text-sm text-red-100">Não foi possível carregar os lotes: {lotsQuery.error.message}</p>}
        {dashboardQuery.isLoading && <div className="flex items-center gap-2 text-sm text-white/55"><Loader2 className="h-4 w-4 animate-spin" /> Carregando painel…</div>}

        {section === "overview" && dashboard && (
          <section className="space-y-5">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label="Lotes em andamento" value={dashboard.runningLots} note={`${dashboard.lots} lotes cadastrados`} icon={Activity} />
              <StatCard label="Consultas conferidas" value={dashboard.checked} note="Dados reais dos lotes" icon={Search} tone="text-blue-300" />
              <StatCard label="Correspondências pendentes" value={dashboard.pending} note={`${dashboard.matched} correspondências`} icon={Clock3} tone="text-amber-300" />
              <StatCard label="Placas disponíveis" value={dashboard.available} note={`${dashboard.used} utilizadas`} icon={Database} tone="text-emerald-300" />
              <StatCard label="Registros descartados" value={dashboard.discarded} icon={X} tone="text-rose-300" />
              <StatCard label="Erros de conferência" value={dashboard.errors} icon={CircleAlert} tone="text-orange-300" />
              <StatCard label="Armazenadas no cofre" value={dashboard.stored} icon={ShieldCheck} tone="text-emerald-300" />
              <StatCard label="Testes gerados" value={dashboard.testGenerated} note="Simulação isolada; nunca é dado real" icon={Sparkles} tone="text-violet-300" />
            </div>

            <div className="rounded-2xl border border-violet-300/15 bg-violet-500/[0.04] p-4">
              <div className="flex items-center gap-2 text-sm font-black text-violet-100"><Sparkles className="h-4 w-4" /> Contadores exclusivos do simulador</div>
              <div className="mt-3 grid grid-cols-2 gap-3 text-xs sm:grid-cols-5">
                <span>Conferidos: <b>{dashboard.testConsulted}</b></span>
                <span>Encontrados: <b>{dashboard.testFound}</b></span>
                <span>Descartados: <b>{dashboard.testDiscarded}</b></span>
                <span>Pendentes: <b>{dashboard.testPending}</b></span>
                <span>Erros: <b>{dashboard.testErrors}</b></span>
              </div>
            </div>

            <LotCards lots={lots} selectedLotId={selectedLotId} onSelect={setSelectedLotId} onStatus={changeLotStatus} isBusy={setLotStatusMutation.isPending} />
          </section>
        )}

        {section === "lots" && (
          <section className="grid gap-5 xl:grid-cols-[minmax(0,1.1fr)_minmax(320px,.9fr)]">
            <div className="space-y-4">
              <LotCards lots={lots} selectedLotId={selectedLotId} onSelect={setSelectedLotId} onStatus={changeLotStatus} isBusy={setLotStatusMutation.isPending} />
              {lotsQuery.data && <PageControls page={lotPage} totalPages={Math.max(1, Math.ceil(lotsQuery.data.total / 50))} onPage={setLotPage} />}
              {selectedLot && (
                <article className="rounded-2xl border border-cyan-300/15 bg-slate-900/80 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div><p className="text-xs font-bold uppercase tracking-wider text-cyan-200">Lote selecionado</p><h2 className="mt-1 text-lg font-black">{selectedLot.name}</h2></div>
                    <StatusPill value={selectedLot.status} />
                  </div>
                  <p className="mt-3 text-sm text-white/60">Matriz {selectedLot.referencePlate} · {selectedLot.desiredModel} · {yearDescription(selectedLot.yearMode, selectedLot.yearFrom, selectedLot.yearTo)}</p>
                  <div className="mt-4"><ProgressBar value={selectedLotProgress} label={`Meta armazenada (${selectedLot.storedCount}/${selectedLot.targetCount})`} /></div>
                  <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <MiniCount label="Conferidos" value={selectedLot.checkedCount} />
                    <MiniCount label="Correspondências" value={selectedLot.matchedCount} />
                    <MiniCount label="Descartados" value={selectedLot.discardedCount} />
                    <MiniCount label="Erros" value={selectedLot.errorCount} />
                  </div>
                  <p className="mt-3 text-[11px] text-white/35">Criado em {displayDate(selectedLot.createdAt)} · {selectedLot.pendingCount} pendente(s) · {selectedLot.availableCount} disponível(is) · {selectedLot.usedCount} utilizado(s)</p>
                </article>
              )}
            </div>
            <form onSubmit={handleCreateLot} className="h-fit space-y-4 rounded-2xl border border-white/10 bg-slate-900/80 p-4">
              <div><h2 className="text-lg font-black">Configurar novo lote</h2><p className="mt-1 text-xs text-white/45">Cada lote mantém seus próprios filtros, estado e progresso.</p></div>
              <Field label="Nome do lote"><input className={inputClass} maxLength={120} required value={lotForm.name} onChange={(event) => setLotForm({ ...lotForm, name: event.target.value })} placeholder="Ex.: Corolla 2020–2024" /></Field>
              <Field label="Placa matriz de referência"><input className={`${inputClass} uppercase`} required value={lotForm.referencePlate} onChange={(event) => setLotForm({ ...lotForm, referencePlate: event.target.value.toUpperCase() })} placeholder="ABC1D23" /></Field>
              <Field label="Modelo desejado"><input className={inputClass} maxLength={140} required value={lotForm.desiredModel} onChange={(event) => setLotForm({ ...lotForm, desiredModel: event.target.value })} placeholder="Toyota Corolla" /></Field>
              <Field label="Filtro de ano">
                <select className={selectClass} value={lotForm.yearMode} onChange={(event) => setLotForm({ ...lotForm, yearMode: event.target.value as LotForm["yearMode"] })}>
                  <option value="any">Qualquer ano</option><option value="specific">Ano específico</option><option value="range">Intervalo de anos</option>
                </select>
              </Field>
              {lotForm.yearMode !== "any" && (
                <div className="grid grid-cols-2 gap-3">
                  <Field label={lotForm.yearMode === "specific" ? "Ano" : "Ano inicial"}><input className={inputClass} type="number" min="1886" max="2100" required value={lotForm.yearFrom} onChange={(event) => setLotForm({ ...lotForm, yearFrom: event.target.value, ...(lotForm.yearMode === "specific" ? { yearTo: event.target.value } : {}) })} /></Field>
                  {lotForm.yearMode === "range" && <Field label="Ano final"><input className={inputClass} type="number" min="1886" max="2100" required value={lotForm.yearTo} onChange={(event) => setLotForm({ ...lotForm, yearTo: event.target.value })} /></Field>}
                </div>
              )}
              <Field label="Meta de placas no cofre"><input className={inputClass} type="number" min="1" max="1000000" required value={lotForm.targetCount} onChange={(event) => setLotForm({ ...lotForm, targetCount: event.target.value })} /></Field>
              <button className={`${primaryButton} w-full`} type="submit" disabled={createLotMutation.isPending}>
                {createLotMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Criar lote
              </button>
            </form>
          </section>
        )}

        {section === "simulator" && (
          <section className="space-y-4">
            <div className="rounded-2xl border border-violet-300/15 bg-slate-900/80 p-4">
              <div className="flex items-start gap-3"><Sparkles className="mt-0.5 h-5 w-5 text-violet-300" /><div><h2 className="text-lg font-black">Simulador offline</h2><p className="mt-1 text-sm text-white/50">Gera combinações determinísticas com IDs SIM. Não chama serviços externos e nunca grava no cofre real.</p></div></div>
              <form onSubmit={generateSimulation} className="mt-4 grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
                <Field label="Placa matriz"><input className={`${inputClass} uppercase`} required value={simulationReference} onChange={(event) => setSimulationReference(event.target.value.toUpperCase())} placeholder="ABC1D23" /></Field>
                <Field label="Modo">
                  <select className={selectClass} value={simulationMode} onChange={(event) => setSimulationMode(event.target.value as typeof simulationMode)}>
                    <option value="one">Um caractere diferente · 111</option>
                    <option value="two">Dois caracteres diferentes · 5.061</option>
                    <option value="one_then_two">Um, depois dois · 5.172</option>
                  </select>
                </Field>
                <button className={`${primaryButton} self-end`} type="submit" disabled={simulateMutation.isPending}>
                  {simulateMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} Gerar
                </button>
              </form>
            </div>
            {simulationRun && (
              <div className="space-y-4 rounded-2xl border border-violet-300/15 bg-slate-900/80 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div><h3 className="font-black">Execução SIM · {simulationRun.referencePlate}</h3><p className="mt-1 text-xs text-white/45">ID {simulationRun.runId} · {simulationRun.mode} · somente teste</p></div>
                  <button className={secondaryButton} type="button" onClick={() => setSimulationRun(null)}><X className="h-3.5 w-3.5" /> Fechar</button>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-6">
                  <MiniCount label="Gerados" value={simulationRun.counts.generated} />
                  <MiniCount label="Conferidos" value={simulationRun.counts.checked} />
                  <MiniCount label="Encontrados" value={simulationRun.counts.found} />
                  <MiniCount label="Descartados" value={simulationRun.counts.discarded} />
                  <MiniCount label="Pendentes" value={simulationRun.counts.pending} />
                  <MiniCount label="Erros" value={simulationRun.counts.errors} />
                </div>
                <div className="space-y-2">
                  {simulationItems.map((item) => (
                    <div key={item.testId} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/5 bg-black/20 p-3">
                      <div><b className="font-mono text-cyan-100">{item.plate}</b><span className="ml-2 text-[10px] text-violet-200">{item.testId} · {item.differenceCount} diferença(s)</span>
                        {item.outcome && <span className="ml-2 text-[10px] text-white/50">{outcomeLabel(item.outcome)}</span>}
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {(["found", "discarded", "pending", "error"] as const).map((outcome) => (
                          <button key={outcome} type="button" className={`${secondaryButton} min-h-7 px-2 py-1 text-[10px]`}
                            disabled={reviewSimulationMutation.isPending || item.outcome !== null}
                            onClick={() => void reviewSimulation(item, outcome)}>{outcomeLabel(outcome)}</button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
                <PageControls page={simulationPage} totalPages={simulationPageCount} onPage={setSimulationPage} />
              </div>
            )}
          </section>
        )}

        {section === "monitor" && (
          <section className="space-y-5">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label="Conferidos" value={dashboard?.checked ?? 0} icon={Search} />
              <StatCard label="Encontrados" value={dashboard?.matched ?? 0} icon={Check} tone="text-emerald-300" />
              <StatCard label="Descartados" value={dashboard?.discarded ?? 0} icon={X} tone="text-rose-300" />
              <StatCard label="Pendentes" value={dashboard?.pending ?? 0} icon={Clock3} tone="text-amber-300" />
              <StatCard label="Erros" value={dashboard?.errors ?? 0} icon={CircleAlert} tone="text-orange-300" />
              <StatCard label="Armazenados" value={dashboard?.stored ?? 0} icon={Database} tone="text-cyan-300" />
              <StatCard label="Utilizados" value={dashboard?.used ?? 0} icon={Car} tone="text-rose-300" />
              <StatCard label="Disponíveis" value={dashboard?.available ?? 0} icon={ShieldCheck} tone="text-emerald-300" />
            </div>
            <div className="grid gap-4 xl:grid-cols-2">
              <form onSubmit={handleManualCandidate} className="space-y-3 rounded-2xl border border-white/10 bg-slate-900/80 p-4">
                <div><h2 className="font-black">Conferência individual</h2><p className="mt-1 text-xs text-white/45">Registre somente placa, modelo e ano informados pelo operador.</p></div>
                <Field label="Lote em andamento">
                  <select className={selectClass} value={selectedLotId ?? ""} onChange={(event) => setSelectedLotId(event.target.value ? Number(event.target.value) : null)}>
                    <option value="">Selecione um lote</option>
                    {lots.filter((lot) => lot.status === "running").map((lot) => <option key={lot.id} value={lot.id}>{lot.name} · {lot.desiredModel}</option>)}
                  </select>
                </Field>
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="Placa"><input className={`${inputClass} uppercase`} required value={manualCandidate.plate} onChange={(event) => setManualCandidate({ ...manualCandidate, plate: event.target.value.toUpperCase() })} /></Field>
                  <Field label="Modelo"><input className={inputClass} required value={manualCandidate.model} onChange={(event) => setManualCandidate({ ...manualCandidate, model: event.target.value })} /></Field>
                  <Field label="Ano"><input className={inputClass} type="number" min="1886" max="2100" required value={manualCandidate.year} onChange={(event) => setManualCandidate({ ...manualCandidate, year: event.target.value })} /></Field>
                </div>
                <button className={primaryButton} type="submit" disabled={submitCandidateMutation.isPending || !selectedLotId}>
                  {submitCandidateMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />} Conferir filtros
                </button>
                {candidate && (
                  <div className="rounded-xl border border-cyan-300/15 bg-cyan-500/[0.06] p-3 text-sm">
                    <p className="font-bold">Recebido: {candidate.plate} · {candidate.model} · {candidate.year}</p>
                    <p className="mt-1 text-xs text-white/45">Origem: {candidate.source === "extension" ? "extensão Chrome" : "entrada manual"}{candidateLot ? ` · lote ${candidateLot.name}` : ""}</p>
                    {candidate.source === "extension" && !candidateQueued && (
                      <button className={`${primaryButton} mt-3`} type="button"
                        disabled={enqueueExtensionMutation.isPending || !extensionEnabled || (candidateLot !== null && candidateLot.status !== "running")}
                        onClick={() => void enqueueExtensionCandidate(candidate)}>
                        {enqueueExtensionMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Adicionar à fila manual
                      </button>
                    )}
                    {candidate.source === "extension" && candidateQueued && <p className="mt-2 text-xs text-emerald-200">Consulta adicionada à fila de processamento.</p>}
                    {candidate.source === "manual" && !candidateResult && <button className={`${primaryButton} mt-3`} type="button" disabled={submitCandidateMutation.isPending} onClick={() => void submitCandidate(candidate)}>Registrar conferência</button>}
                    {candidateResult && <p className="mt-2 text-xs text-white/75">{candidateResult.message}</p>}
                    {candidateResult?.status === "matched" && candidateResult.recordId && (
                      <button className={`${primaryButton} mt-3`} type="button" disabled={confirmCandidateMutation.isPending} onClick={() => void storeCandidate(candidateResult.recordId!, candidate.plate)}>
                        {confirmCandidateMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Database className="h-4 w-4" />} Confirmar autorização e armazenamento
                      </button>
                    )}
                  </div>
                )}
              </form>
              <div className="space-y-3 rounded-2xl border border-white/10 bg-slate-900/80 p-4">
                <div className="flex items-center justify-between gap-3"><div><h2 className="font-black">Correspondências pendentes</h2><p className="mt-1 text-xs text-white/45">Exige confirmação antes de entrar no cofre.</p></div><button className={secondaryButton} type="button" onClick={() => void pendingQuery.refetch()}><RefreshCw className="h-3.5 w-3.5" /> Atualizar</button></div>
                {pendingQuery.isError && <p role="alert" className="text-xs text-red-200">{pendingQuery.error.message}</p>}
                {pendingQuery.isLoading && <p className="text-xs text-white/45">Carregando pendências…</p>}
                {!pendingQuery.isLoading && !pendingQuery.data?.items.length && <p className="rounded-xl border border-white/5 bg-black/20 p-3 text-sm text-white/45">Nenhuma correspondência pendente neste lote.</p>}
                {pendingQuery.data?.items.map((item) => (
                  <article key={item.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300/10 bg-amber-400/[0.04] p-3">
                    <div><b className="font-mono text-amber-100">{item.plate}</b><p className="mt-1 text-xs text-white/65">{item.model} · {item.modelYear} · {item.lotName}</p><p className="text-[10px] text-white/35">{displayDate(item.createdAt)}</p></div>
                    <button className={primaryButton} type="button" disabled={confirmCandidateMutation.isPending} onClick={() => void storeCandidate(item.id, item.plate)}>
                      <Check className="h-4 w-4" /> Confirmar autorização
                    </button>
                  </article>
                ))}
              </div>
            </div>
            <section className="space-y-4 rounded-2xl border border-cyan-300/15 bg-slate-900/80 p-4">
              <div>
                <h2 className="font-black">Fila de consultas manuais</h2>
                <p className="mt-1 text-xs text-white/45">Processa sequencialmente apenas placa, modelo e ano recebidos da extensão. Não consulta serviços externos.</p>
              </div>
              {queueStatusQuery.isError && <p role="alert" className="text-xs text-red-200">{queueStatusQuery.error.message}</p>}
              {queueStatusQuery.data && (
                <>
                  <ProgressBar value={queueStatusQuery.data.percent} label={`Processadas ${queueStatusQuery.data.processed}/${queueStatusQuery.data.total}`} />
                  <div className="grid grid-cols-2 gap-3 text-xs text-white/65 sm:grid-cols-4">
                    <span>Na fila: <b>{queueStatusQuery.data.queued}</b></span>
                    <span>Em andamento: <b>{queueStatusQuery.data.claimed}</b></span>
                    <span>Concluídas: <b>{queueStatusQuery.data.completed}</b></span>
                    <span>Falhas: <b>{queueStatusQuery.data.failed}</b></span>
                  </div>
                  {queueStatusQuery.data.etaMinutes !== null && <p className="text-[11px] text-white/40">Previsão da fila: {queueStatusQuery.data.etaMinutes} min</p>}
                </>
              )}
              {queueNotice && <p role="status" className="text-xs text-cyan-100">{queueNotice}</p>}
              <div className="flex flex-wrap gap-2">
                <button className={primaryButton} type="button"
                  disabled={selectedLotId === null || (selectedLot !== null && selectedLot.status !== "running") || !extensionEnabled || isProcessingQueue}
                  onClick={() => void processExtensionQueue()}>
                  {isProcessingQueue ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />} Iniciar processamento
                </button>
                {isProcessingQueue && <button className={secondaryButton} type="button" onClick={() => { stopQueueRef.current = true; }}>
                  <Pause className="h-4 w-4" /> Parar após o item atual
                </button>}
              </div>
            </section>
            <LotCards lots={lots} selectedLotId={selectedLotId} onSelect={setSelectedLotId} onStatus={changeLotStatus} isBusy={setLotStatusMutation.isPending} />
          </section>
        )}

        {section === "vault" && (
          <section className="space-y-4">
            <form onSubmit={handleVaultSearch} className="grid gap-3 rounded-2xl border border-white/10 bg-slate-900/80 p-4 sm:grid-cols-2 lg:grid-cols-4">
              <Field label="Placa exata ou matriz"><input className={`${inputClass} uppercase`} value={vaultFilter.plate} onChange={(event) => setVaultFilter({ ...vaultFilter, plate: event.target.value.toUpperCase() })} placeholder="ABC1D23" /></Field>
              <Field label="Comparação de placa">
                <select className={selectClass} value={vaultFilter.plateMatch} onChange={(event) => setVaultFilter({ ...vaultFilter, plateMatch: event.target.value as typeof vaultFilter.plateMatch })}>
                  <option value="similar">Exata e até 2 diferenças</option><option value="exact">Exata</option><option value="one">1 caractere diferente</option><option value="two">2 caracteres diferentes</option><option value="sequential">Dígitos finais sequenciais</option><option value="all">Todas as placas</option>
                </select>
              </Field>
              <Field label="Modelo"><input className={inputClass} value={vaultFilter.model} onChange={(event) => setVaultFilter({ ...vaultFilter, model: event.target.value })} /></Field>
              <Field label="Lote">
                <select className={selectClass} value={vaultFilter.lotId} onChange={(event) => setVaultFilter({ ...vaultFilter, lotId: event.target.value })}>
                  <option value="">Todos os lotes</option>{lots.map((lot) => <option key={lot.id} value={lot.id}>{lot.name}</option>)}
                </select>
              </Field>
              <Field label="Ano inicial"><input className={inputClass} type="number" min="1886" max="2100" value={vaultFilter.yearMin} onChange={(event) => setVaultFilter({ ...vaultFilter, yearMin: event.target.value })} /></Field>
              <Field label="Ano final"><input className={inputClass} type="number" min="1886" max="2100" value={vaultFilter.yearMax} onChange={(event) => setVaultFilter({ ...vaultFilter, yearMax: event.target.value })} /></Field>
              <Field label="Utilização">
                <select className={selectClass} value={vaultFilter.usageStatus} onChange={(event) => setVaultFilter({ ...vaultFilter, usageStatus: event.target.value as typeof vaultFilter.usageStatus })}>
                  <option value="all">Todos</option><option value="available">Não utilizados</option><option value="used">Já utilizados</option>
                </select>
              </Field>
              <button className={`${primaryButton} self-end`} type="submit"><Search className="h-4 w-4" /> Pesquisar no cofre</button>
            </form>
            {vaultSearchEnabled && vaultQuery.isError && <p role="alert" className="rounded-xl border border-red-400/30 bg-red-500/10 p-3 text-sm text-red-100">{vaultQuery.error.message}</p>}
            {vaultSearchEnabled && vaultQuery.isLoading && <p className="flex items-center gap-2 text-sm text-white/55"><Loader2 className="h-4 w-4 animate-spin" /> Pesquisando apenas no cofre local…</p>}
            {vaultSearchEnabled && vaultQuery.data && (
              <>
                <p className="text-xs text-white/45">{vaultQuery.data.total.toLocaleString("pt-BR")} registro(s) encontrados. Correspondências exatas aparecem primeiro.</p>
                {!vaultQuery.data.items.length && <p className="rounded-xl border border-white/5 p-4 text-sm text-white/45">Nenhum registro corresponde aos filtros.</p>}
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {vaultQuery.data.items.map((record) => (
                    <article key={record.id} className={`rounded-2xl border p-4 ${record.status === "available" ? "border-emerald-400/30 bg-emerald-500/[0.08]" : "border-rose-400/30 bg-rose-500/[0.08]"}`}>
                      <div className="flex items-start justify-between gap-3">
                        <div><p className="font-mono text-xl font-black tracking-wider">{record.plate}</p><p className="mt-1 text-sm font-bold text-white/85">{record.model} · {record.modelYear}</p></div>
                        <span className={`rounded-full px-2 py-1 text-[10px] font-black uppercase ${record.status === "available" ? "bg-emerald-300/15 text-emerald-100" : "bg-rose-300/15 text-rose-100"}`}>{record.status === "available" ? "Disponível" : "Utilizada"}</span>
                      </div>
                      {record.plateDifference !== null && <p className="mt-2 text-xs text-cyan-100">{record.plateDifference === 0 ? "Correspondência exata" : `${record.plateDifference} caractere(s) diferente(s)`}</p>}
                      <div className="mt-3 space-y-1 text-[11px] text-white/50">
                        <p>Lote: {record.lotName}</p><p>Armazenada: {displayDate(record.storedAt)}</p><p>Última utilização: {displayDate(record.lastUsedAt)}</p>
                      </div>
                      <div className="mt-4 flex flex-wrap gap-2">
                        <button className={secondaryButton} type="button" disabled={setVaultStatusMutation.isPending} onClick={() => void changeVaultStatus(record)}>
                          {record.status === "available" ? <X className="h-3.5 w-3.5" /> : <RotateCcw className="h-3.5 w-3.5" />}
                          {record.status === "available" ? "Marcar utilizada" : "Restaurar status"}
                        </button>
                        <HistoryButton recordId={record.id} />
                      </div>
                    </article>
                  ))}
                </div>
                <PageControls page={vaultPage} totalPages={vaultPages} onPage={(page) => {
                  setVaultPage(page);
                  setVaultInput((current) => ({ ...current, page }));
                }} />
              </>
            )}
          </section>
        )}

        {section === "history" && (
          <section className="grid gap-4 xl:grid-cols-2">
            <HistoryList title={selectedLot ? `Histórico · ${selectedLot.name}` : "Histórico dos lotes"} query={historyQuery} />
            <SimulationHistory query={simulationHistoryQuery} />
          </section>
        )}

        {section === "extension" && (
          <section className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(320px,.8fr)]">
            <form onSubmit={saveExtensionSettings} className="space-y-4 rounded-2xl border border-white/10 bg-slate-900/80 p-4">
              <div className="flex items-start gap-3"><Settings className="mt-0.5 h-5 w-5 text-cyan-200" /><div><h2 className="font-black">Configuração da extensão Chrome</h2><p className="mt-1 text-xs text-white/45">Ative a conferência individual e selecione o lote sugerido.</p></div></div>
              <label className="flex items-center justify-between gap-3 rounded-xl border border-white/5 bg-black/20 p-3 text-sm">
                <span><b>Extensão habilitada</b><span className="mt-1 block text-xs text-white/40">Quando desativada, o servidor rejeita entradas de origem da extensão.</span></span>
                <input type="checkbox" checked={extensionEnabled} onChange={(event) => setExtensionEnabled(event.target.checked)} className="h-5 w-5 accent-cyan-400" />
              </label>
              <label className="flex items-center justify-between gap-3 rounded-xl border border-amber-300/10 bg-amber-400/[0.04] p-3 text-sm">
                <span><b>Armazenar automaticamente correspondências autorizadas</b><span className="mt-1 block text-xs text-white/45">Ao salvar, você confirma a autorização da fonte consultada. Aplica-se somente à fila da extensão e nunca a fixtures ou ao simulador. Desativado por padrão.</span></span>
                <input type="checkbox" checked={autoStoreAuthorizedRecords} onChange={(event) => setAutoStoreAuthorizedRecords(event.target.checked)} className="h-5 w-5 accent-amber-400" />
              </label>
              <Field label="Lote padrão">
                <select className={selectClass} value={defaultLotId} onChange={(event) => setDefaultLotId(event.target.value)}>
                  <option value="">Nenhum lote padrão</option>
                  {lots.filter((lot) => lot.status !== "closed").map((lot) => <option key={lot.id} value={lot.id}>{lot.name} · {lot.desiredModel}</option>)}
                </select>
              </Field>
              <button className={primaryButton} type="submit" disabled={updateSettingsMutation.isPending}>
                {updateSettingsMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Salvar configuração
              </button>
              <div className={`rounded-xl border p-3 text-xs ${candidate?.source === "extension" ? "border-emerald-300/20 bg-emerald-500/[0.07] text-emerald-100" : "border-white/10 bg-black/20 text-white/55"}`}>
                <p className="font-bold">{candidate?.source === "extension" ? "Extensão conectada nesta conferência" : "Aguardando conferência da extensão"}</p>
                <p className="mt-1">A extensão não recebe credenciais. O painel usa sua sessão administrativa normal.</p>
              </div>
              <div className="rounded-xl border border-cyan-300/15 bg-cyan-500/[0.05] p-3">
                <div className="flex items-center justify-between gap-3"><div><p className="text-sm font-bold">Preferências do lote selecionado</p><p className="mt-1 text-xs text-white/45">{selectedLot ? `${selectedLot.name} · ${yearDescription(selectedLot.yearMode, selectedLot.yearFrom, selectedLot.yearTo)}` : "Selecione um lote na aba Lotes."}</p></div><button className={secondaryButton} type="button" disabled={!selectedLot} onClick={() => void copyExtensionConfig()}>Copiar JSON</button></div>
              </div>
            </form>
            <div className="space-y-4 rounded-2xl border border-white/10 bg-slate-900/80 p-4">
              <h2 className="font-black">Instalação local · Manifest V3</h2>
              <ol className="list-inside list-decimal space-y-2 text-sm text-white/65">
                <li>Abra <code className="text-cyan-100">chrome://extensions</code> e habilite o modo do desenvolvedor.</li>
                <li>Escolha <b>Carregar sem compactação</b> e selecione a pasta da extensão.</li>
                <li>Abra Opções da extensão, cole o JSON copiado e salve.</li>
                <li>Em uma consulta iniciada manualmente, clique no ícone e revise a leitura do título.</li>
                <li>Confirme o registro no painel antes de armazená-lo no cofre.</li>
              </ol>
              <div className="rounded-xl border border-amber-300/15 bg-amber-500/[0.05] p-3 text-xs text-amber-100/80">
                Caminho: <code>chrome-extension/admin-placa-v3</code>. A extensão lê somente título, placa, modelo e ano. Sem automação de consultas externas, coleta de dados pessoais adicionais ou arquivos de exportação.
              </div>
              {settingsQuery.isError && <p role="alert" className="text-xs text-red-200">{settingsQuery.error.message}</p>}
              <p className="text-[11px] text-white/35">Última alteração: {displayDate(settingsQuery.data?.updatedAt)}</p>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block space-y-1.5 text-xs font-bold text-white/60"><span>{label}</span>{children}</label>;
}

function MiniCount({ label, value }: { label: string; value: number }) {
  return <div className="rounded-xl border border-white/5 bg-black/20 p-3"><p className="text-[10px] font-bold uppercase tracking-wider text-white/40">{label}</p><p className="mt-1 text-lg font-black">{value.toLocaleString("pt-BR")}</p></div>;
}

function StatusPill({ value }: { value: "configured" | "running" | "paused" | "closed" }) {
  const label = { configured: "Configurado", running: "Em andamento", paused: "Pausado", closed: "Encerrado" }[value];
  const tone = value === "running" ? "bg-emerald-300/15 text-emerald-100" : value === "closed" ? "bg-rose-300/15 text-rose-100" : "bg-amber-300/15 text-amber-100";
  return <span className={`rounded-full px-2.5 py-1 text-[10px] font-black uppercase ${tone}`}>{label}</span>;
}

function LotCards({ lots, selectedLotId, onSelect, onStatus, isBusy }: {
  lots: LotCardItem[];
  selectedLotId: number | null;
  onSelect: (id: number) => void;
  onStatus: (lot: { id: number; version: number }, status: "running" | "paused" | "closed") => void;
  isBusy: boolean;
}) {
  if (!lots.length) return <div className="rounded-2xl border border-white/10 bg-slate-900/70 p-5 text-sm text-white/45">Nenhum lote cadastrado. Crie o primeiro lote para iniciar a conferência.</div>;
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      {lots.map((lot) => {
        const progress = Math.min(100, Math.round((lot.storedCount / Math.max(1, lot.targetCount)) * 100));
        return (
          <article key={lot.id} className={`rounded-2xl border p-4 transition ${selectedLotId === lot.id ? "border-cyan-300/35 bg-cyan-500/[0.06]" : "border-white/10 bg-slate-900/70"}`}>
            <div className="flex items-start justify-between gap-3">
              <button type="button" className="min-w-0 text-left" onClick={() => onSelect(lot.id)}>
                <span className="block truncate text-base font-black">{lot.name}</span>
                <span className="mt-1 block truncate text-xs text-white/45">{lot.referencePlate} · {lot.desiredModel} · {yearDescription(lot.yearMode, lot.yearFrom, lot.yearTo)}</span>
              </button>
              <StatusPill value={lot.status} />
            </div>
            <div className="mt-4"><ProgressBar value={progress} label={`Cofre: ${lot.storedCount}/${lot.targetCount}`} /></div>
            <div className="mt-3 grid grid-cols-4 gap-2 text-center">
              <TinyMetric label="Conferidos" value={lot.checkedCount} />
              <TinyMetric label="Encontrados" value={lot.matchedCount} />
              <TinyMetric label="Descartados" value={lot.discardedCount} />
              <TinyMetric label="Pendentes" value={lot.pendingCount} />
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              {lot.status === "configured" && <button type="button" className={secondaryButton} disabled={isBusy} onClick={() => onStatus(lot, "running")}><Play className="h-3.5 w-3.5" /> Iniciar</button>}
              {lot.status === "running" && <button type="button" className={secondaryButton} disabled={isBusy} onClick={() => onStatus(lot, "paused")}><Pause className="h-3.5 w-3.5" /> Pausar</button>}
              {lot.status === "paused" && <button type="button" className={secondaryButton} disabled={isBusy} onClick={() => onStatus(lot, "running")}><Play className="h-3.5 w-3.5" /> Continuar</button>}
              {lot.status !== "closed" && <button type="button" className={`${secondaryButton} text-rose-100`} disabled={isBusy} onClick={() => onStatus(lot, "closed")}><X className="h-3.5 w-3.5" /> Encerrar</button>}
              {lot.status === "closed" && <span className="text-[11px] text-white/35">Lote somente para consulta histórica</span>}
            </div>
          </article>
        );
      })}
    </div>
  );
}

function TinyMetric({ label, value }: { label: string; value: number }) {
  return <div className="rounded-lg bg-black/20 px-1 py-2"><p className="text-[9px] uppercase text-white/35">{label}</p><p className="mt-1 text-xs font-black">{value.toLocaleString("pt-BR")}</p></div>;
}

function PageControls({ page, totalPages, onPage }: { page: number; totalPages: number; onPage: (page: number) => void }) {
  return (
    <div className="flex items-center justify-between rounded-xl border border-white/5 bg-black/15 px-3 py-2">
      <button type="button" className={secondaryButton} disabled={page <= 1} onClick={() => onPage(page - 1)}><ChevronLeft className="h-3.5 w-3.5" /> Anterior</button>
      <span className="text-xs text-white/45">Página {page} de {totalPages}</span>
      <button type="button" className={secondaryButton} disabled={page >= totalPages} onClick={() => onPage(page + 1)}>Próxima <ChevronRight className="h-3.5 w-3.5" /></button>
    </div>
  );
}

function HistoryButton({ recordId }: { recordId: number }) {
  const [open, setOpen] = useState(false);
  const query = trpc.adminPlaca.history.useQuery(
    { page: 1, pageSize: 15, entityType: "vault", entityId: String(recordId) },
    { enabled: open },
  );
  return (
    <div className="contents">
      <button className={secondaryButton} type="button" onClick={() => setOpen((value) => !value)}><History className="h-3.5 w-3.5" /> Histórico</button>
      {open && (
        <div className="basis-full rounded-xl border border-white/10 bg-black/20 p-3">
          {query.isLoading && <p className="text-xs text-white/45">Carregando histórico…</p>}
          {query.isError && <p role="alert" className="text-xs text-red-200">{query.error.message}</p>}
          {query.data?.items.map((item) => <p key={item.id} className="border-b border-white/5 py-1.5 text-[11px] text-white/60">{historyActionLabel(item.action)} · {item.actor} · {displayDate(item.createdAt)}</p>)}
          {!query.isLoading && !query.data?.items.length && <p className="text-xs text-white/45">Sem alterações registradas.</p>}
        </div>
      )}
    </div>
  );
}

function HistoryList({ title, query }: { title: string; query: ListQuery<HistoryItem> }) {
  return (
    <div className="rounded-2xl border border-white/10 bg-slate-900/80 p-4">
      <div className="flex items-center gap-2"><History className="h-4 w-4 text-cyan-200" /><h2 className="font-black">{title}</h2></div>
      {query.isError && <p role="alert" className="mt-3 text-xs text-red-200">{query.error?.message}</p>}
      {query.isLoading && <p className="mt-3 text-xs text-white/45">Carregando histórico…</p>}
      <div className="mt-3 space-y-2">
        {query.data?.items.map((item) => (
          <article key={item.id} className="rounded-xl border border-white/5 bg-black/20 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2"><b className="text-xs">{historyActionLabel(item.action)}</b><span className="text-[10px] text-white/40">{displayDate(item.createdAt)}</span></div>
            <p className="mt-1 text-[11px] text-white/45">{item.actor} · {item.entityType} #{item.entityId}</p>
          </article>
        ))}
        {!query.isLoading && !query.data?.items.length && <p className="text-sm text-white/45">Nenhum evento registrado.</p>}
      </div>
    </div>
  );
}

function SimulationHistory({ query }: { query: ListQuery<SimulationHistoryItem> }) {
  return (
    <div className="rounded-2xl border border-violet-300/15 bg-slate-900/80 p-4">
      <div className="flex items-center gap-2"><Sparkles className="h-4 w-4 text-violet-200" /><h2 className="font-black">Histórico de simulações</h2></div>
      {query.isError && <p role="alert" className="mt-3 text-xs text-red-200">{query.error?.message}</p>}
      {query.isLoading && <p className="mt-3 text-xs text-white/45">Carregando simulações…</p>}
      <div className="mt-3 space-y-2">
        {query.data?.items.map((run) => (
          <article key={run.runId} className="rounded-xl border border-white/5 bg-black/20 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2"><b className="font-mono text-xs text-violet-100">{run.referencePlate} · {run.mode}</b><span className="text-[10px] text-white/40">{displayDate(run.createdAt)}</span></div>
            <p className="mt-1 text-[11px] text-white/45">SIM · {run.generatedCount} gerados · {run.checkedCount} conferidos · {run.foundCount} encontrados</p>
            <p className="mt-1 break-all text-[9px] text-white/25">{run.runId}</p>
          </article>
        ))}
        {!query.isLoading && !query.data?.items.length && <p className="text-sm text-white/45">Nenhuma simulação registrada.</p>}
      </div>
    </div>
  );
}

function yearDescription(mode: "any" | "specific" | "range", from: number | string | null, to: number | string | null) {
  if (mode === "any") return "qualquer ano";
  if (mode === "specific") return String(from ?? "—");
  return `${from ?? "—"}–${to ?? "—"}`;
}

function outcomeLabel(value: "found" | "discarded" | "pending" | "error") {
  return { found: "Encontrado", discarded: "Descartado", pending: "Pendente", error: "Erro" }[value];
}

function historyActionLabel(action: string) {
  const labels: Record<string, string> = {
    lot_created: "Lote criado",
    lot_status_changed: "Status do lote alterado",
    extension_settings_changed: "Configuração da extensão alterada",
    candidate_validation_error: "Entrada inválida",
    candidate_duplicate: "Placa duplicada descartada",
    candidate_matched: "Consulta correspondente",
    candidate_discarded: "Consulta descartada",
    record_stored: "Placa armazenada",
    vault_marked_used: "Placa marcada utilizada",
    vault_restored: "Status restaurado",
    simulation_generated: "Simulação criada",
    simulation_item_reviewed: "Teste da simulação conferido",
  };
  return labels[action] || action;
}
