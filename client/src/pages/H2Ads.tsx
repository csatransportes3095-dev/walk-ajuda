import { type FormEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { toast } from "sonner";
import { Activity, ArrowDown, ArrowLeft, ArrowUp, ArrowUpDown, CheckCircle2, ChevronDown, ChevronRight, Copy, Eye, EyeOff, FolderPlus, KeyRound, Layers3, LockKeyhole, Monitor, Network, Pencil, Play, Plus, RefreshCw, Search, ShieldCheck, Square, Trash2, Wifi, WifiOff, X } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { deriveH2AdsAdminDeletionView, isH2AdsDeletionAccepted } from "@shared/h2adsAdminDeletionView";
import { deriveH2AdsRuntimeView, describeH2AdsRuntimeStatus } from "@/lib/h2adsRuntimeView";
import type { H2AdsRuntimeDiagnostic } from "@shared/h2adsRuntimeDiagnostics";
import H2AdsOrderLinkControl from "@/components/H2AdsOrderLinkControl";
import H2AdsNewInstanceOrderPicker, { suggestedH2AdsInstanceName, type H2AdsPendingOrderLink } from "@/components/H2AdsNewInstanceOrderPicker";
import H2AdsSavedLinksSidebar from "@/components/H2AdsSavedLinksSidebar";
import H2AdsSavedLinks from "@/components/H2AdsSavedLinks";
import { H2ADS_NAME_MIN_LENGTH, validateH2AdsName } from "@shared/h2adsValidation";
import { parseH2AdsProxyInput, type H2AdsProxyMode, type H2AdsProxyProtocol } from "@shared/h2adsProxyInput";
import { H2ADS_PROXY_IMPORT_BATCH_SIZE, H2ADS_PROXY_IMPORT_MAX_LINES, type H2AdsImportHealthCounts } from "@shared/h2adsProxyImportPolicy";
import { buildH2AdsAppointmentByInstance, h2AdsAppointmentSortValue, matchesH2AdsScheduleFilter, type H2AdsAppointmentLike, type H2AdsOrderLinkLike, type H2AdsScheduleFilter } from "@shared/h2adsSchedule";

const H2ADS_LOGO = "https://files.manuscdn.com/user_upload_by_module/session_file/310519663911003862/NUtvqlTplGBXXVCr.png";
const H2ADS_VISUAL_COLORS_KEY = "h2ads.visual-colors.v1";
const GROUP_DEFAULT_COLOR = "#F5B800";
const INSTANCE_DEFAULT_COLOR = "#148CFF";
type VisualColors = Record<string, string>;
const visualColorKey = (kind: "group" | "instance", id: number) => `${kind}:${id}`;
const readVisualColors = (): VisualColors => {
  if (typeof window === "undefined") return {};
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(H2ADS_VISUAL_COLORS_KEY) || "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const colors: VisualColors = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value)) colors[key] = value.toUpperCase();
    }
    return colors;
  } catch { return {}; }
};
const colorBackground = (hex: string) => `${hex}22`;
const normalizeH2AdsSearch = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLocaleLowerCase("pt-BR");

type GroupForm = { id?: number; name: string; description: string; status: "active" | "archived"; cardColor: string };
type InstanceForm = { id?: number; groupId: string; name: string; notes: string; status: "draft" | "paused" | "archived" };
type NetworkProfileForm = { instanceId: number; providerName: string; routeLabel: string; targetCountryCode: string; targetCity: string; expectedIsp: string; expectedAsn: string; setupStatus: "not_configured" | "metadata_ready" | "blocked" };
type NetworkProfile = {
  providerName: string | null; routeLabel: string | null; targetCountryCode: string | null; targetCity: string | null;
  expectedIsp: string | null; expectedAsn: string | null; setupStatus: "not_configured" | "metadata_ready" | "blocked";
  healthStatus: "not_checked" | "healthy" | "degraded" | "failed" | "blocked"; observedIp: string | null;
  observedCountryCode: string | null; observedCity: string | null; observedIsp: string | null; observedAsn: string | null;
  latencyMs: number | null; lastCheckedAt?: Date | string | null; lastCheckMessage: string | null;
};
type WorkerForm = { name: string; capacity: string };
type BrowserWorker = { id: number; workerKey: string; name: string; operatingSystem: "windows"; status: "active" | "revoked"; capacity: number; computerName: string | null; agentVersion: string | null; componentRevisionStatus: "current" | "outdated" | "incomplete" | "unknown"; lastSeenAt: Date | null; connectionStatus: "online" | "offline" | "revoked" };
type WorkerAssignment = { instanceId: number; workerId: number; profileState: "not_started" | "local_only" | "snapshot_ready" | "transferring" | "restore_failed"; profileVersion: number; lastSnapshotAt: Date | null };
type BrowserRun = {
  instanceId: number;
  workerId: number;
  state: "not_prepared" | "queued" | "preparing" | "proxy_verified" | "blocked" | "browser_open" | "closed";
  relayStatus: "unknown" | "online" | "offline" | "suspended";
  chromeStatus: "unknown" | "starting" | "open" | "closed" | "failed";
  proxyStatus: "unknown" | "verified" | "unverified" | "blocked" | "suspended";
  observedIp: string | null;
  lastErrorCategory: string | null;
  preparedAt: Date | null;
  telemetryAt: Date | null;
  runtimeDiagnostic?: H2AdsRuntimeDiagnostic | null;
};

const emptyGroup: GroupForm = { name: "", description: "", status: "active", cardColor: INSTANCE_DEFAULT_COLOR };
const emptyInstance: InstanceForm = { groupId: "", name: "", notes: "", status: "draft" };
const emptyWorker: WorkerForm = { name: "", capacity: "1" };
const errorText = (error: unknown, fallback: string) => error instanceof Error && error.message ? error.message : fallback;
const statusName = (status: string) => ({ active: "Ativo", archived: "Arquivado", draft: "Rascunho", paused: "Pausado" }[status] ?? status);
const healthName = (status: NetworkProfile["healthStatus"]) => ({ not_checked: "Ainda não testada", healthy: "Aprovada", degraded: "Degradada", failed: "Falhou", blocked: "Bloqueada" }[status]);
const healthClass = (status: NetworkProfile["healthStatus"]) => status === "healthy" ? "text-emerald-200" : status === "failed" || status === "blocked" ? "text-rose-200" : status === "degraded" ? "text-amber-200" : "text-slate-400";
const hasProxyConfigurationFormat = (value: string) => /^[a-zA-Z0-9.-]+:\d{1,5}:[^:\s]+:.+$/.test(value.trim());
const isWorkerVersionAtLeast = (version: string | null | undefined, minimum = "1.4.6") => {
  if (!version) return false;
  const left = version.split(".").map(Number);
  const right = minimum.split(".").map(Number);
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const a = Number.isFinite(left[i]) ? left[i] : 0;
    const b = Number.isFinite(right[i]) ? right[i] : 0;
    if (a !== b) return a > b;
  }
  return true;
};
const browserErrorName = (category: string | null | undefined) => ({
  proxy_ip_changed_revalidating: "Rota em revalidação",
  proxy_path_unverified: "Rota não confirmada",
  proxy_auth_407: "Autenticação do proxy recusada (407)",
  proxy_dns_failed: "DNS do proxy falhou",
  proxy_dns_timeout: "DNS do proxy expirou",
  proxy_dns_temporary_failure: "DNS do proxy temporariamente indisponível",
  proxy_connection_refused: "Conexão do proxy recusada",
  proxy_tcp_timeout: "Conexão TCP do proxy expirou",
  proxy_unreachable: "Proxy inacessível",
  proxy_tcp_failed: "Falha TCP no proxy",
  proxy_connect_denied: "Conexão pelo proxy negada",
  proxy_tls_failed: "Falha TLS no proxy",
  proxy_request_timeout: "Teste HTTPS do proxy expirou",
  proxy_https_failed: "Teste HTTPS do proxy falhou",
  proxy_ip_response_invalid: "Resposta de IP do proxy inválida",
  proxy_google_challenge: "Desafio do Google detectado; sessão suspensa",
  verifier_unavailable: "Verificadores externos indisponíveis",
  local_relay_down: "Relay local indisponível",
  dedicated_browser_unavailable: "Chrome dedicado indisponível",
  hard_kill_switch_unavailable: "Firewall/kill switch não confirmado",
  leak_protection_failed: "Proteção contra vazamento não confirmada",
  browser_proxy_unverified: "Chrome não confirmou a saída pelo proxy",
  exit_ip_mismatch: "IP do Chrome diferente do IP validado",
  session_ip_changed: "IP de saída do proxy mudou",
  invalid_exit_ip: "A rota retornou um IP não público",
  browser_probe_invalid_response: "Chrome retornou um IP de saída inválido",
  route_unavailable: "Rota protegida indisponível",
  proxy_unavailable: "Proxy indisponível",
  browser_launch_failed: "Falha ao iniciar o navegador",
  testing_browser_admin_required: "Chrome for Testing precisa de instalação ou reparo como Administrador",
  testing_browser_version_mismatch: "Versão do Chrome for Testing incompatível",
  testing_browser_firewall_unavailable: "Firewall do Chrome for Testing não confirmado",
}[category || ""] ?? (category ? `Falha: ${category}` : "Operação bloqueada"));
const componentRevisionName = (status: BrowserWorker["componentRevisionStatus"]) => ({
  current: "processos confirmados",
  outdated: "processos desatualizados",
  incomplete: "processos ainda não informados",
  unknown: "processos não verificados",
}[status]);
function Modal({ title, subtitle, onClose, children }: { title: string; subtitle: string; onClose: () => void; children: ReactNode }) {
  return <div className="fixed inset-0 z-50 grid place-items-center bg-black/75 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label={title}>
    <section className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-3xl border border-white/10 bg-[#0D1016] shadow-2xl">
      <header className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-white/10 bg-[#0D1016]/95 px-5 py-4 backdrop-blur sm:px-6"><div><h3 className="text-lg font-black text-white">{title}</h3><p className="mt-1 text-xs leading-5 text-slate-400">{subtitle}</p></div><button type="button" onClick={onClose} className="rounded-lg p-2 text-slate-400 hover:bg-white/5 hover:text-white" aria-label="Fechar"><X className="h-5 w-5" /></button></header>
      <div className="p-5 sm:p-6">{children}</div>
    </section>
  </div>;
}

export default function H2Ads() {
  const [, setLocation] = useLocation();
  const utils = trpc.useUtils();
  const dashboard = trpc.h2Ads.listDashboard.useQuery(undefined, { retry: false, staleTime: 0, refetchInterval: 1_000, refetchIntervalInBackground: true, refetchOnWindowFocus: true });
  const proxySecurityStatus = trpc.h2Ads.proxySecurityStatus.useQuery(undefined, { retry: false });
  const scheduleLinksQuery = trpc.h2Ads.listOrderLinks.useQuery(undefined, { staleTime: 0, refetchOnWindowFocus: true });
  const scheduleAppointmentsQuery = trpc.schedule.listAppointments.useQuery(undefined, { staleTime: 0, refetchOnWindowFocus: true, refetchInterval: 15_000, refetchIntervalInBackground: false });
  const startupSites = trpc.h2Ads.startupSites.useQuery(undefined, { retry: false });
  const addStartupSite = trpc.h2Ads.addStartupSite.useMutation();
  const toggleStartupSite = trpc.h2Ads.toggleStartupSite.useMutation();
  const removeStartupSite = trpc.h2Ads.removeStartupSite.useMutation();
  const [newSiteUrl, setNewSiteUrl] = useState("");
  const [newSiteName, setNewSiteName] = useState("");
  const globalExtensions = trpc.h2Ads.globalExtensions.useQuery(undefined, { retry: false });
  const addGlobalExtension = trpc.h2Ads.addGlobalExtension.useMutation();
  const toggleGlobalExtension = trpc.h2Ads.toggleGlobalExtension.useMutation();
  const removeGlobalExtension = trpc.h2Ads.removeGlobalExtension.useMutation();
  const [newExtensionUrl, setNewExtensionUrl] = useState("");
  const [newExtensionName, setNewExtensionName] = useState("");
  const proxyPool = trpc.h2Ads.proxyPool.useQuery(undefined, { retry: false, staleTime: 0, refetchInterval: 2_000, refetchOnWindowFocus: true });
  const createGroup = trpc.h2Ads.createGroup.useMutation();
  const updateGroup = trpc.h2Ads.updateGroup.useMutation();
  const deleteGroup = trpc.h2Ads.deleteGroup.useMutation();
  const createInstance = trpc.h2Ads.createInstance.useMutation();
  const createInstanceLinkedOrder = trpc.h2Ads.createInstanceLinkedOrder.useMutation();
  const updateInstance = trpc.h2Ads.updateInstance.useMutation();
  const deleteInstance = trpc.h2Ads.deleteInstance.useMutation();
  const saveNetworkProfile = trpc.h2Ads.saveNetworkProfile.useMutation();
  const saveProxyCredential = trpc.h2Ads.saveProxyCredential.useMutation();
  const validateProxy = trpc.h2Ads.validateProxy.useMutation();
  const createWorkerPairing = trpc.h2Ads.createWorkerPairing.useMutation();
  const assignWorker = trpc.h2Ads.assignWorker.useMutation();
  const revokeWorker = trpc.h2Ads.revokeWorker.useMutation();
  const prepareBrowser = trpc.h2Ads.prepareBrowser.useMutation();
  const rotateProxyAuto = trpc.h2Ads.rotateProxyAuto.useMutation();
  const launchBrowser = trpc.h2Ads.launchBrowser.useMutation();
  const closeBrowser = trpc.h2Ads.closeBrowser.useMutation();
  const updateProxyRotation = trpc.h2Ads.updateProxyRotation.useMutation();
  const importProxyPool = trpc.h2Ads.importProxyPool.useMutation();
  const deleteUnusedProxyPool = trpc.h2Ads.deleteUnusedProxyPool.useMutation();
  const [groupForm, setGroupForm] = useState<GroupForm | null>(null);
  const [instanceForm, setInstanceForm] = useState<InstanceForm | null>(null);
  const [newInstanceOrderLink, setNewInstanceOrderLink] = useState<H2AdsPendingOrderLink | null>(null);
  const [networkForm, setNetworkForm] = useState<NetworkProfileForm | null>(null);
  const [proxyConfig, setProxyConfig] = useState("");
  const [proxyProtocol, setProxyProtocol] = useState<H2AdsProxyProtocol>("http");
  const [proxyMode, setProxyMode] = useState<H2AdsProxyMode>("fixed");
  const [proxyRotationMinutes, setProxyRotationMinutes] = useState("");
  const [showNewRoute, setShowNewRoute] = useState(false);
  const [workerForm, setWorkerForm] = useState<WorkerForm | null>(null);
  const [pairingCode, setPairingCode] = useState<{ code: string; expiresAt: Date } | null>(null);
  const [instanceAction, setInstanceAction] = useState<Record<number, string>>({});
  const [acceptedDeletionIds, setAcceptedDeletionIds] = useState<ReadonlySet<number>>(() => new Set());
  const [closeActions, setCloseActions] = useState<Record<number, string>>({});
  const closeInFlight = useRef(new Set<number>());
  const closePageActive = useRef(true);
  useEffect(() => {
    closePageActive.current = true;
    return () => { closePageActive.current = false; };
  }, []);
  const [visualColors, setVisualColors] = useState<VisualColors>(() => readVisualColors());
  const [expandedGroups, setExpandedGroups] = useState<Set<number>>(() => new Set());
  const [orderingGroups, setOrderingGroups] = useState(false);
  const [instanceSearch, setInstanceSearch] = useState("");
  const [closingAllBrowsers, setClosingAllBrowsers] = useState(false);
  const [scheduleFilter, setScheduleFilter] = useState<H2AdsScheduleFilter>("all");
  const [proxyPoolText, setProxyPoolText] = useState("");
  const [proxyPoolProtocol, setProxyPoolProtocol] = useState<H2AdsProxyProtocol>("http");
  const [proxyImportRunning, setProxyImportRunning] = useState(false);
  const proxyImportBusy = useRef(false);
  const [proxyImportProgress, setProxyImportProgress] = useState<(H2AdsImportHealthCounts & { done: number; total: number; interrupted: boolean }) | null>(null);

  const groups = dashboard.data?.groups ?? [];
  const registeredInstances = dashboard.data?.instances ?? [];
  const persistedDeletionIds = dashboard.data?.pendingDeletionInstanceIds ?? [];
  const deletionView = useMemo(
    () => deriveH2AdsAdminDeletionView(registeredInstances, persistedDeletionIds, acceptedDeletionIds),
    [registeredInstances, persistedDeletionIds, acceptedDeletionIds],
  );
  const { instances, hiddenInstances, hiddenIds, registeredCountByGroup } = deletionView;
  const networkProfiles = dashboard.data?.networkProfiles ?? [];
  const credentialStatuses = dashboard.data?.proxyCredentialStatuses ?? [];
  const pendingProxyActivationInstanceIds = dashboard.data?.pendingProxyActivationInstanceIds ?? [];
  const browserWorkers = (dashboard.data?.browserWorkers ?? []) as BrowserWorker[];
  const workerAssignments = (dashboard.data?.instanceWorkerAssignments ?? []) as WorkerAssignment[];
  const browserRuns = (dashboard.data?.instanceBrowserRuns ?? []) as BrowserRun[];
  const activeBrowserInstanceIds = useMemo(() => Array.from(new Set(browserRuns.filter(run => run.state === "browser_open").map(run => run.instanceId))), [browserRuns]);
  const activeGroups = useMemo(() => groups.filter(group => group.status === "active"), [groups]);
  const instancesByGroup = useMemo(() => instances.reduce((map, instance) => {
    const current = map.get(instance.groupId) ?? [];
    current.push(instance);
    map.set(instance.groupId, current);
    return map;
  }, new Map<number, typeof instances>()), [instances]);
  const instanceSearchKey = useMemo(() => normalizeH2AdsSearch(instanceSearch), [instanceSearch]);
  const masterSearchResults = useMemo(() => {
    if (!instanceSearchKey) return [];
    return groups.map(group => ({
      group,
      instances: (instancesByGroup.get(group.id) ?? []).filter(instance => normalizeH2AdsSearch(instance.name).includes(instanceSearchKey)),
    })).filter(result => result.instances.length > 0);
  }, [groups, instancesByGroup, instanceSearchKey]);
  const masterSearchMatchCount = useMemo(() => masterSearchResults.reduce((total, result) => total + result.instances.length, 0), [masterSearchResults]);
  const visibleGroups = useMemo(() => instanceSearchKey ? masterSearchResults.map(result => result.group) : groups, [groups, instanceSearchKey, masterSearchResults]);
  const visibleInstancesByGroup = useMemo(() => {
    if (!instanceSearchKey) return instancesByGroup;
    const visible = new Map<number, typeof instances>();
    for (const result of masterSearchResults) visible.set(result.group.id, result.instances);
    return visible;
  }, [instanceSearchKey, instancesByGroup, masterSearchResults]);
  const profileByInstance = useMemo(() => new Map(networkProfiles.map(profile => [profile.instanceId, profile])), [networkProfiles]);
  const credentialByInstance = useMemo(() => new Map(credentialStatuses.map(status => [status.instanceId, status])), [credentialStatuses]);
  const pendingProxyActivationByInstance = useMemo(() => new Set(pendingProxyActivationInstanceIds), [pendingProxyActivationInstanceIds]);
  const workerById = useMemo(() => new Map(browserWorkers.map(worker => [worker.id, worker])), [browserWorkers]);
  const assignmentByInstance = useMemo(() => new Map(workerAssignments.map(assignment => [assignment.instanceId, assignment])), [workerAssignments]);
  const browserRunByInstance = useMemo(() => new Map(browserRuns.map(run => [run.instanceId, run])), [browserRuns]);
  const appointmentByInstance = useMemo(() => buildH2AdsAppointmentByInstance(
    (scheduleLinksQuery.data ?? []) as H2AdsOrderLinkLike[],
    (scheduleAppointmentsQuery.data ?? []) as H2AdsAppointmentLike[],
  ), [scheduleLinksQuery.data, scheduleAppointmentsQuery.data]);
  const confirmedScheduleCount = useMemo(() => instances.filter(instance => appointmentByInstance.get(instance.id)?.status === "confirmed").length, [instances, appointmentByInstance]);
  const pendingScheduleCount = useMemo(() => instances.filter(instance => appointmentByInstance.get(instance.id)?.status === "pending").length, [instances, appointmentByInstance]);
  const scheduleFilteredInstances = useMemo(() => {
    if (scheduleFilter === "all") return [] as typeof instances;
    return instances
      .filter(instance => matchesH2AdsScheduleFilter(appointmentByInstance.get(instance.id), scheduleFilter))
      .filter(instance => !instanceSearchKey || normalizeH2AdsSearch(instance.name).includes(instanceSearchKey))
      .sort((a, b) => {
        const appointmentA = appointmentByInstance.get(a.id);
        const appointmentB = appointmentByInstance.get(b.id);
        const byDateTime = h2AdsAppointmentSortValue(appointmentA).localeCompare(h2AdsAppointmentSortValue(appointmentB));
        if (byDateTime !== 0) return byDateTime;
        return a.name.localeCompare(b.name, "pt-BR", { sensitivity: "base" });
      });
  }, [instances, appointmentByInstance, scheduleFilter, instanceSearchKey]);
  const selectedInstance = networkForm ? instances.find(instance => instance.id === networkForm.instanceId) : undefined;
  const encryptionReady = proxySecurityStatus.data?.encryptionReady === true;
  const saving = createGroup.isPending || updateGroup.isPending || deleteGroup.isPending || createInstance.isPending || createInstanceLinkedOrder.isPending || updateInstance.isPending || deleteInstance.isPending || saveNetworkProfile.isPending || saveProxyCredential.isPending || updateProxyRotation.isPending || validateProxy.isPending || createWorkerPairing.isPending || assignWorker.isPending || revokeWorker.isPending || importProxyPool.isPending;
  const refresh = async () => { await Promise.all([dashboard.refetch(), proxyPool.refetch()]); };
  const setVisualColor = (kind: "group" | "instance", id: number, color: string) => {
    if (!/^#[0-9a-fA-F]{6}$/.test(color)) return;
    setVisualColors(current => {
      const next = { ...current, [visualColorKey(kind, id)]: color.toUpperCase() };
      try { window.localStorage.setItem(H2ADS_VISUAL_COLORS_KEY, JSON.stringify(next)); } catch { }
      return next;
    });
  };
  const setAction = (instanceId: number, label: string | null) => setInstanceAction(current => {
    const next = { ...current };
    if (label) next[instanceId] = label; else delete next[instanceId];
    return next;
  });
  const refreshCommandState = (instanceId: number) => {
    void refresh();
    for (const delay of [120, 300, 600, 1_000, 1_500, 2_200, 3_200, 4_800, 6_500]) window.setTimeout(() => { void refresh(); }, delay);
    window.setTimeout(() => setAction(instanceId, null), 7_000);
  };
  // A timeout ends only the UI wait, never a local Windows process or command.
  const boundedCloseRequest = async <T,>(request: Promise<T>, timeoutMs: number): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([request, new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Tempo limite da comunicação com o painel.")), timeoutMs);
      })]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  };
  const setCloseAction = (instanceId: number, label: string | null) => {
    if (!closePageActive.current) return;
    setCloseActions(current => {
      const next = { ...current };
      if (label) next[instanceId] = label; else delete next[instanceId];
      return next;
    });
  };

  const toggleGroup = (groupId: number) => setExpandedGroups(current => {
    const next = new Set(current);
    if (next.has(groupId)) next.delete(groupId); else next.add(groupId);
    return next;
  });

  const moveInstanceToGroup = async (instanceId: number, targetGroupId: number) => {
    const instance = instances.find(item => item.id === instanceId);
    const targetGroup = activeGroups.find(group => group.id === targetGroupId);
    if (!instance) { toast.error("Instância não encontrada."); return; }
    if (!targetGroup) { toast.error("Grupo de destino não está ativo."); return; }
    if (instance.groupId === targetGroupId) { toast.info(`A instância já está em ${targetGroup.name}.`); return; }
    try {
      await updateInstance.mutateAsync({ id: instanceId, groupId: targetGroupId });
      setExpandedGroups(current => new Set([...current, targetGroupId]));
      await refresh();
      toast.success(`Instância movida para ${targetGroup.name}.`);
    } catch (error) { toast.error(errorText(error, "Não foi possível trocar o grupo da instância.")); }
  };

  const moveGroup = async (groupId: number, direction: -1 | 1) => {
    const index = groups.findIndex(group => group.id === groupId);
    const targetIndex = index + direction;
    if (index < 0 || targetIndex < 0 || targetIndex >= groups.length) return;
    const current = groups[index];
    const target = groups[targetIndex];
    try {
      await Promise.all([
        updateGroup.mutateAsync({ id: current.id, sortOrder: targetIndex + 1 }),
        updateGroup.mutateAsync({ id: target.id, sortOrder: index + 1 }),
      ]);
      await refresh();
    } catch (error) { toast.error(errorText(error, "Não foi possível ordenar os grupos.")); }
  };

  const removeGroup = async (groupId: number, groupName: string) => {
    const count = registeredCountByGroup.get(groupId) ?? 0;
    if (count > 0) { toast.error(`O grupo ${groupName} possui ${count} instância(s) cadastrada(s) ou em limpeza. Mova ou aguarde a exclusão definitiva antes de apagar o grupo.`); return; }
    if (!window.confirm(`Excluir definitivamente o grupo ${groupName}?`)) return;
    try {
      await deleteGroup.mutateAsync({ id: groupId });
      setExpandedGroups(current => { const next = new Set(current); next.delete(groupId); return next; });
      toast.success("Grupo excluído.");
      await refresh();
    } catch (error) { toast.error(errorText(error, "Não foi possível excluir o grupo.")); }
  };

  const newInstance = (groupId?: number) => {
    if (!activeGroups.length) { toast.info("Crie primeiro um grupo H2 Ads ativo."); setGroupForm({ ...emptyGroup }); return; }
    setNewInstanceOrderLink(null);
    setInstanceForm({ ...emptyInstance, groupId: String(groupId ?? activeGroups[0].id) });
  };

  const openRouteEditor = (instanceId: number) => {
    const profile = profileByInstance.get(instanceId);
    setNetworkForm({
      instanceId, providerName: profile?.providerName ?? "", routeLabel: profile?.routeLabel ?? "", targetCountryCode: profile?.targetCountryCode ?? "",
      targetCity: profile?.targetCity ?? "", expectedIsp: profile?.expectedIsp ?? "", expectedAsn: profile?.expectedAsn ?? "", setupStatus: profile?.setupStatus ?? "not_configured",
    });
    setProxyConfig("");
    setProxyProtocol("http");
    setProxyMode(credentialByInstance.get(instanceId)?.proxyMode ?? "fixed");
    setProxyRotationMinutes(String(credentialByInstance.get(instanceId)?.rotationMinutes ?? ""));
    setShowNewRoute(false);
  };

  const closeRouteEditor = () => { setNetworkForm(null); setProxyConfig(""); setProxyProtocol("http"); setProxyMode("fixed"); setProxyRotationMinutes(""); setShowNewRoute(false); };

  const addProxyPool = async () => {
    if (proxyImportBusy.current || deleteUnusedProxyPool.isPending) return;
    const rawLines=proxyPoolText.split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
    if (!rawLines.length) { toast.error("Cole um ou mais proxies, um por linha."); return; }
    if (rawLines.length > H2ADS_PROXY_IMPORT_MAX_LINES) { toast.error("Adicione no máximo 1000 proxies por vez."); return; }
    if (proxyPoolText.length > 2_000_000) { toast.error("O lote excede o tamanho permitido."); return; }
    const lines=[...new Set(rawLines)];
    const protocol=proxyPoolProtocol;
    const retryLines:string[]=[];
    let offset=0;
    let progress={done:rawLines.length-lines.length,total:rawLines.length,added:0,duplicates:rawLines.length-lines.length,invalid:0,failed:0,inconclusive:0,interrupted:false};
    proxyImportBusy.current=true;
    setProxyImportRunning(true);
    setProxyImportProgress(progress);
    try {
      for (;offset<lines.length;offset+=H2ADS_PROXY_IMPORT_BATCH_SIZE) {
        const batch=lines.slice(offset,offset+H2ADS_PROXY_IMPORT_BATCH_SIZE);
        const result=await importProxyPool.mutateAsync({proxies:batch.join("\n"),proxyProtocol:protocol});
        for (const index of result.retryIndices) {
          if (Number.isInteger(index) && index>=0 && index<batch.length) retryLines.push(batch[index]);
        }
        progress={...progress,done:progress.done+batch.length,added:progress.added+result.added,
          duplicates:progress.duplicates+result.duplicates,invalid:progress.invalid+result.invalid,
          failed:progress.failed+result.failed,inconclusive:progress.inconclusive+result.inconclusive};
        setProxyImportProgress(progress);
      }
      const message=`${progress.added} aprovados e adicionados · ${progress.failed} rejeitados · ${progress.inconclusive} inconclusivos · ${progress.duplicates} repetidos · ${progress.invalid} inválidos`;
      if (progress.added && !progress.failed && !progress.inconclusive && !progress.invalid) toast.success(message);
      else toast.warning(message);
    } catch {
      retryLines.push(...lines.slice(offset));
      setProxyImportProgress({...progress,interrupted:true});
      toast.error("Validação interrompida. Os resultados confirmados foram preservados; confira as linhas restantes antes de tentar novamente.");
    } finally {
      setProxyPoolText(retryLines.join("\n"));
      setProxyImportRunning(false);
      proxyImportBusy.current=false;
      void proxyPool.refetch();
    }
  };

  const removeUnusedProxies = async () => {
    if (proxyImportBusy.current) return;
    const counts = proxyPool.data?.counts;
    const candidates = (counts?.available ?? 0) + (counts?.used ?? 0)
      + (counts?.failed ?? 0) + (counts?.disabled ?? 0);
    if (candidates < 1) {
      toast.info("Nenhum proxy sem uso para excluir.");
      return;
    }
    if (!window.confirm(
      "Excluir proxies não utilizadas da fila H2 ADS?\n\n" +
      "Disponíveis, usadas anteriormente, com falha e desativadas serão verificadas. " +
      "As proxies atribuídas ou ainda configuradas em alguma instância serão preservadas.\n\n" +
      "A exclusão é definitiva e permite cadastrar novamente as removidas."
    )) return;
    try {
      const result = await deleteUnusedProxyPool.mutateAsync();
      toast.success(`${result.deleted} proxy(s) excluída(s). ${result.protected} preservada(s) por vínculo.`);
      await proxyPool.refetch();
    } catch (error) {
      toast.error(errorText(error, "Não foi possível excluir proxies sem uso."));
    }
  };

  const saveGroup = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!groupForm) return;
    const name = groupForm.name.trim();
    const validation = validateH2AdsName(name, "grupo");
    if (validation) { toast.error(validation); return; }
    try {
      const payload = { name, description: groupForm.description.trim() || null, status: groupForm.status, cardColor: groupForm.cardColor.toUpperCase() };
      if (groupForm.id) await updateGroup.mutateAsync({ id: groupForm.id, ...payload }); else await createGroup.mutateAsync(payload);
      setGroupForm(null); toast.success("Grupo salvo."); await refresh();
    } catch (error) { toast.error(errorText(error, "Não foi possível salvar o grupo.")); }
  };

  const saveInstance = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!instanceForm) return;
    const groupId = Number(instanceForm.groupId);
    const name = newInstanceOrderLink ? suggestedH2AdsInstanceName(newInstanceOrderLink) : instanceForm.name.trim();
    if (!Number.isInteger(groupId) || groupId < 1) { toast.error("Selecione um grupo ativo."); return; }
    const validation = validateH2AdsName(name, "instância");
    if (validation) { toast.error(validation); return; }
    try {
      const payload = { groupId, name, notes: instanceForm.notes.trim() || null, status: instanceForm.status };
      if (instanceForm.id) {
        await updateInstance.mutateAsync({ id: instanceForm.id, ...payload });
      } else if (newInstanceOrderLink) {
        await createInstanceLinkedOrder.mutateAsync({ ...payload, registrationId: newInstanceOrderLink.registrationId, subOrderIndex: newInstanceOrderLink.subOrderIndex });
      } else {
        await createInstance.mutateAsync(payload);
      }
      setInstanceForm(null); setNewInstanceOrderLink(null); toast.success(newInstanceOrderLink ? "Instância criada e cliente vinculado." : "Instância salva."); await refresh();
    } catch (error) { toast.error(errorText(error, "Não foi possível salvar a instância.")); }
  };

  const saveMetadata = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!networkForm) return;
    const visibleFields = [networkForm.providerName, networkForm.routeLabel, networkForm.targetCity, networkForm.expectedIsp, networkForm.expectedAsn];
    if (visibleFields.some(hasProxyConfigurationFormat)) { toast.error("Cole a rota apenas no campo de rota nova."); return; }
    try {
      await saveNetworkProfile.mutateAsync({
        instanceId: networkForm.instanceId, providerName: networkForm.providerName.trim() || null, routeLabel: networkForm.routeLabel.trim() || null,
        targetCountryCode: null, targetCity: networkForm.targetCity.trim() || null, expectedIsp: networkForm.expectedIsp.trim() || null,
        expectedAsn: networkForm.expectedAsn.trim() || null, setupStatus: networkForm.setupStatus,
      });
      toast.success("Metadados salvos."); await refresh();
    } catch (error) { toast.error(errorText(error, "Não foi possível salvar os metadados.")); }
  };

  const replaceRoute = async () => {
    if (!networkForm) return;
    if (!encryptionReady) { toast.error("A chave segura não está disponível no ambiente."); return; }
    if (!proxyConfig.trim()) { toast.error("Cole uma rota nova antes de salvar."); return; }
    const rotationMinutes = proxyRotationMinutes.trim() ? Number(proxyRotationMinutes) : null;
    if (rotationMinutes !== null && (!Number.isInteger(rotationMinutes) || rotationMinutes < 1 || rotationMinutes > 1_440)) { toast.error("Informe um tempo de rotação entre 1 e 1440 minutos."); return; }
    try {
      await saveProxyCredential.mutateAsync({ instanceId: networkForm.instanceId, proxyConfig: proxyConfig.trim(), proxyProtocol, proxyMode, rotationMinutes });
      setProxyConfig(""); setShowNewRoute(false); toast.success("Rota vinculada a esta instância."); await refresh();
    } catch (error) { toast.error(errorText(error, "Não foi possível salvar a rota.")); }
  };

  const saveRotation = async () => {
    if (!networkForm || !credentialByInstance.has(networkForm.instanceId)) return;
    const rotationMinutes = proxyRotationMinutes.trim() ? Number(proxyRotationMinutes) : null;
    if (rotationMinutes !== null && (!Number.isInteger(rotationMinutes) || rotationMinutes < 1 || rotationMinutes > 1_440)) { toast.error("Informe um tempo de rotação entre 1 e 1440 minutos."); return; }
    try {
      await updateProxyRotation.mutateAsync({ instanceId: networkForm.instanceId, rotationMinutes, proxyMode });
      toast.success(`Política ${proxyMode === "fixed" ? "de IP fixo" : "de IP rotativo"} salva${rotationMinutes ? ` · reconexão a cada ${rotationMinutes} minuto(s)` : " · sem reconexão programada"}.`);
      await refresh();
    } catch (error) { toast.error(errorText(error, "Não foi possível atualizar o tempo de rotação.")); }
  };

  const validateRoute = async () => {
    if (!networkForm) return;
    try {
      const result = await validateProxy.mutateAsync({ instanceId: networkForm.instanceId });
      toast.success(`Rota aprovada: ${result.observed.countryCode ?? "país não informado"}.`); await refresh();
    } catch (error) { toast.error(errorText(error, "A validação da rota falhou.")); await refresh(); }
  };

  const createPairing = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!workerForm) return;
    const capacity = Number(workerForm.capacity);
    if (!workerForm.name.trim() || !Number.isInteger(capacity) || capacity < 1 || capacity > 20) { toast.error("Informe nome e capacidade entre 1 e 20 instâncias."); return; }
    try {
      const result = await createWorkerPairing.mutateAsync({ name: workerForm.name.trim(), capacity });
      setPairingCode({ code: result.pairingCode, expiresAt: result.expiresAt });
      toast.success("Código temporário criado.");
    } catch (error) { toast.error(errorText(error, "Não foi possível criar o pareamento.")); }
  };

  const copyPairingCode = async () => {
    if (!pairingCode) return;
    try { await navigator.clipboard.writeText(pairingCode.code); toast.success("Código copiado."); } catch { toast.error("Não foi possível copiar. Selecione e copie o código manualmente."); }
  };

  const updateInstanceWorker = async (instanceId: number, workerId: string) => {
    if (!workerId) return;
    try { await assignWorker.mutateAsync({ instanceId, workerId: Number(workerId) }); toast.success("Worker atribuído à instância."); await refresh(); } catch (error) { toast.error(errorText(error, "Não foi possível atribuir o Worker.")); }
  };

  const disableWorker = async (worker: BrowserWorker) => {
    if (!window.confirm(`Revogar o Worker ${worker.name}? Ele não poderá mais enviar presença até ser pareado novamente.`)) return;
    try { await revokeWorker.mutateAsync({ workerId: worker.id }); toast.success("Worker revogado."); await refresh(); } catch (error) { toast.error(errorText(error, "Não foi possível revogar o Worker.")); }
  };

  const requestBrowserPreparation = async (instanceId: number) => {
    setAction(instanceId, "Preparando perfil e verificando proxy...");
    try {
      await prepareBrowser.mutateAsync({ instanceId });
      toast.success("Preparação enviada. Acompanhe o estado no próprio cartão.");
      refreshCommandState(instanceId);
    } catch (error) { setAction(instanceId, null); toast.error(errorText(error, "Não foi possível preparar esta instância.")); }
  };

  const requestLiveProxySwap = async (instanceId: number) => {
    setAction(instanceId, "Validando e trocando proxy sem fechar o Chrome...");
    try {
      const result = await rotateProxyAuto.mutateAsync({ instanceId });
      toast.info(result.message);
      await refresh();
    } catch (error) {
      toast.error(errorText(error, "Falha ao trocar o proxy; o navegador foi preservado."));
    } finally {
      setAction(instanceId, null);
    }
  };

  const requestBrowserLaunch = async (instanceId: number) => {
    setAction(instanceId, "Abrindo browser no Windows...");
    try {
      await launchBrowser.mutateAsync({ instanceId });
      toast.success("Comando de abertura enviado.");
      refreshCommandState(instanceId);
    } catch (error) { setAction(instanceId, null); toast.error(errorText(error, "Não foi possível solicitar a abertura do browser.")); }
  };

  const requestBrowserClose = async (instanceId: number, quiet = false): Promise<boolean> => {
    if (closeInFlight.current.has(instanceId)) return false;
    closeInFlight.current.add(instanceId);
    setCloseAction(instanceId, "Encerrando browser · enviando comando...");
    try {
      const result = await boundedCloseRequest(closeBrowser.mutateAsync({ instanceId }), 15_000);
      if (!closePageActive.current) return false;
      // 30s to claim + 90s to finish; allow a small margin for network jitter.
      const deadline = Date.now() + 125_000;
      setCloseAction(instanceId, "Encerrando browser · aguardando Worker...");
      while (closePageActive.current && Date.now() < deadline) {
        let status;
        try {
          status = await boundedCloseRequest(utils.h2Ads.closeCommandStatus.fetch({ instanceId, commandId: result.commandId }, { staleTime: 0, retry: false }), 8_000);
        } catch {
          setCloseAction(instanceId, "Encerrando browser · reconectando ao painel...");
          await new Promise<void>(resolve => window.setTimeout(resolve, 2_000));
          continue;
        }
        if (!closePageActive.current) return false;
        if (!status) throw new Error("Comando não localizado. Confira a sessão antes de tentar novamente.");
        if (status.status === "succeeded") {
          if (status.state !== "closed") throw new Error("O Worker respondeu, mas a sessão não está confirmada como encerrada.");
          if (!quiet) toast.success("Browser encerrado. Perfil local preservado.");
          return true;
        }
        if (status.status === "failed" || status.status === "cancelled") {
          if (status.state === "closed") {
            if (!quiet) toast.success("Sessão encerrada, conforme estado confirmado pelo Worker.");
            return true;
          }
          const message = status.errorCategory === "close_process_still_running"
            ? "O browser ou processo auxiliar continua aberto no Windows."
            : status.errorCategory === "close_verification_failed"
            ? "O Worker não conseguiu verificar o fechamento."
            : "O Worker não confirmou o encerramento. Confira o computador e tente fechar novamente.";
          throw new Error(message);
        }
        setCloseAction(instanceId, status.status === "claimed" ? "Encerrando browser · Worker executando..." : "Encerrando browser · aguardando Worker...");
        await new Promise<void>(resolve => window.setTimeout(resolve, 2_000));
      }
      if (closePageActive.current) throw new Error("Não houve confirmação no prazo. Confira o Worker e tente novamente. Nenhum novo fechamento foi disparado automaticamente.");
      return false;
    } catch (error) {
      if (closePageActive.current && !quiet) toast.error(errorText(error, "Não foi possível confirmar o encerramento do browser."));
      return false;
    } finally {
      closeInFlight.current.delete(instanceId);
      setCloseAction(instanceId, null);
      if (closePageActive.current) void refresh().catch(() => undefined);
    }
  };

  const requestCloseAllBrowsers = async () => {
    const instanceIds = activeBrowserInstanceIds.filter(id => !closeInFlight.current.has(id));
    if (!instanceIds.length) { toast.info("Nenhuma instância disponível para fechar."); return; }
    if (!window.confirm(`Fechar ${instanceIds.length} instância(s) ativa(s)?

Isso encerra somente os browsers abertos. Grupos, clientes vinculados, proxies e configurações serão mantidos.`)) return;
    setClosingAllBrowsers(true);
    let closedCount = 0;
    let failedCount = 0;
    try {
      // Wait for each result instead of filling the queue with expiring closes.
      for (const instanceId of instanceIds) {
        if (!closePageActive.current) return;
        if (await requestBrowserClose(instanceId, true)) closedCount += 1;
        else failedCount += 1;
      }
      if (!closePageActive.current) return;
      if (failedCount) toast.error(`${closedCount} encerrada(s) com confirmação; ${failedCount} sem confirmação. Confira os Workers.`);
      else toast.success(`${closedCount} instância(s) encerrada(s) com confirmação.`);
    } finally {
      if (closePageActive.current) setClosingAllBrowsers(false);
    }
  };

  const removeInstance = async (instanceId: number, instanceName: string) => {
    const run = browserRunByInstance.get(instanceId);
    if (run?.state === "browser_open") { toast.error("Encerre o browser antes de excluir esta instância."); return; }
    if (!window.confirm(`Excluir definitivamente a instância ${instanceName}? A operação é irreversível e apagará perfil, sessões, backups, histórico e configurações desta instância. Assim que a solicitação for aceita, o card sairá do ADM. A limpeza definitiva continuará separadamente e com todas as proteções.`)) return;
    setAction(instanceId, "Excluindo instância...");
    try {
      const result = await deleteInstance.mutateAsync({ id: instanceId });
      if (isH2AdsDeletionAccepted(result)) {
        setAcceptedDeletionIds(current => new Set([...current, instanceId]));
        if (result.success) toast.success("Instância excluída e limpeza confirmada.");
        else toast.success("Instância removida do painel. Limpeza definitiva pendente.");
      } else {
        toast.error("Exclusão ainda não confirmada.");
      }
      setAction(instanceId, null);
      // Refetch must not delay the removal or report an accepted deletion as failed.
      void refresh().catch(() => {});
    } catch (error) { setAction(instanceId, null); toast.error(errorText(error, "Não foi possível excluir a instância.")); }
  };

  return <div className="h2ads-workspace min-h-screen overflow-hidden bg-[#06070A] text-slate-100">
    <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(circle_at_12%_-5%,rgba(245,184,0,0.18),transparent_28%),radial-gradient(circle_at_92%_10%,rgba(20,140,255,0.16),transparent_28%)]" />
    <header className="relative border-b border-white/10 bg-black/30 backdrop-blur-xl"><div className="mx-auto flex max-w-none items-center justify-between gap-4 px-4 py-3 sm:px-6 lg:px-5 2xl:px-8">
      <div className="flex min-w-0 items-center gap-3"><button type="button" onClick={() => setLocation("/admin/codes")} className="grid h-10 w-10 place-items-center rounded-xl border border-white/10 bg-white/[0.04] text-slate-300 hover:border-[#F5B800]/40 hover:text-[#FFE37A]" aria-label="Voltar ao painel administrativo"><ArrowLeft className="h-4 w-4" /></button><img src={H2ADS_LOGO} alt="H2 Colombia" className="h-11 w-11 rounded-xl border border-[#F5B800]/45 object-cover" /><div><p className="text-[10px] font-black uppercase tracking-[0.24em] text-[#FFE37A]">H2 Colombia</p><h1 className="text-lg font-black text-white sm:text-xl">H2 ADS <span className="font-medium text-slate-400">· Instâncias</span></h1></div></div>
      <div className="hidden items-center gap-2 rounded-full border border-[#F5B800]/25 bg-[#F5B800]/10 px-3 py-1.5 text-xs font-bold text-[#FFE37A] sm:flex"><LockKeyhole className="h-3.5 w-3.5" />Acesso administrativo</div>
    </div></header>
    <main className="relative mx-auto max-w-none px-4 py-4 sm:px-6 sm:py-5 lg:px-5 2xl:px-8">
      <section className="flex flex-col gap-3 rounded-2xl border border-white/10 bg-black/20 p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <div className="inline-flex items-center gap-2 rounded-full border border-[#148CFF]/25 bg-[#148CFF]/10 px-2.5 py-1 text-[10px] font-bold text-[#8CC8FF]"><Activity className="h-3 w-3" />H2ADS ADMIN</div>
          <h2 className="mt-2 text-xl font-black tracking-tight text-white sm:text-2xl">Instâncias e rotas</h2>
        </div>
        <Link href="/h2ads/mobile" className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-[#148CFF] px-4 text-xs font-black text-white"><Monitor className="h-4 w-4" /> Painel Mobile</Link>
      </section>
      {hiddenInstances.length > 0 && <p role="status" className="mt-3 rounded-xl border border-amber-400/20 bg-amber-400/[0.05] px-3 py-2 text-xs font-medium text-amber-200">{hiddenInstances.length} instância(s) fora da lista operacional, com limpeza definitiva pendente de confirmação.</p>}
      <section className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4"><Metric icon={Layers3} value={groups.length} label="grupos" text="" tone="gold" /><Metric icon={Monitor} value={instances.length} label="instâncias" text="" tone="blue" /><Metric icon={WifiOff} value={credentialStatuses.filter(credential => !hiddenIds.has(credential.instanceId)).length} label="rotas vinculadas" text="" tone="red" /><Metric icon={Wifi} value={browserWorkers.filter(worker => worker.connectionStatus === "online").length} label="Workers online" text="" tone="blue" /></section>
<details className="mt-3 overflow-hidden rounded-2xl border border-white/10 bg-[#0D1016]/90">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 hover:bg-white/[0.03]">
          <div><p className="text-sm font-black text-white">PROXIES</p><p className="mt-0.5 text-[10px] text-slate-500">Fila, status e automação</p></div>
          <ChevronDown className="h-4 w-4 text-slate-400" />
        </summary>
        <div className="border-t border-white/10">      <section className="mt-6 overflow-hidden rounded-3xl border border-cyan-400/20 bg-[#0D1016]/90 shadow-[0_20px_60px_rgba(0,0,0,0.24)]">
        <header className="flex flex-col gap-3 border-b border-white/10 px-5 py-5 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.18em] text-cyan-300">Fila de Proxies H2ADS</p>
            <h3 className="mt-1 text-xl font-black text-white">Cole os proxies aqui</h3>
            <p className="mt-1 text-xs leading-5 text-slate-400">Um proxy por linha no formato host:porta:usuário:senha. O conteúdo é cifrado e nunca volta a aparecer na tela.</p>
          </div>
          <div className="flex flex-wrap gap-2 text-[11px] font-black">
            <span className="rounded-full border border-emerald-400/25 bg-emerald-400/10 px-3 py-1.5 text-emerald-200">DISPONÍVEIS {proxyPool.data?.counts.available ?? 0}</span>
            <span className="rounded-full border border-blue-400/25 bg-blue-400/10 px-3 py-1.5 text-blue-200">EM USO {proxyPool.data?.counts.assigned ?? 0}</span>
            <span className="rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 text-slate-300">USADOS {proxyPool.data?.counts.used ?? 0}</span>
            <span className="rounded-full border border-rose-400/25 bg-rose-400/10 px-3 py-1.5 text-rose-200">FALHARAM {proxyPool.data?.counts.failed ?? 0}</span>
          </div>
        </header>
        <div className="grid gap-4 p-5 lg:grid-cols-[1fr_280px] sm:p-6">
          <div>
            <textarea
              value={proxyPoolText}
              disabled={proxyImportRunning}
              onChange={event => setProxyPoolText(event.target.value)}
              placeholder={"proxy1.exemplo.com:1234:usuario:senha\nproxy2.exemplo.com:1234:usuario:senha"}
              className="min-h-40 w-full rounded-2xl border border-white/10 bg-black/25 px-4 py-3 font-mono text-xs leading-6 text-white outline-none placeholder:text-slate-600 focus:border-cyan-400/50"
              spellCheck={false}
            />
            <div className="mt-3 flex flex-col gap-2 sm:flex-row">
              <select value={proxyPoolProtocol} disabled={proxyImportRunning} onChange={event => setProxyPoolProtocol(event.target.value as H2AdsProxyProtocol)} className="h-11 rounded-xl border border-white/10 bg-black/25 px-3 text-xs font-black text-white">
                <option value="http">HTTP</option>
                <option value="https">HTTPS</option>
                <option value="socks5">SOCKS5</option>
              </select>
              <button type="button" onClick={() => void addProxyPool()} disabled={proxyImportRunning || importProxyPool.isPending || deleteUnusedProxyPool.isPending || !proxyPoolText.trim() || !encryptionReady} className="h-11 rounded-xl bg-cyan-500 px-5 text-sm font-black text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40">
                {proxyImportRunning ? "VALIDANDO..." : "TESTAR E ADICIONAR À FILA"}
              </button>
              <button type="button" onClick={() => void removeUnusedProxies()} disabled={proxyImportRunning || deleteUnusedProxyPool.isPending || importProxyPool.isPending || proxyPool.isLoading || proxyPool.isError || !encryptionReady || ((proxyPool.data?.counts.available ?? 0) + (proxyPool.data?.counts.used ?? 0) + (proxyPool.data?.counts.failed ?? 0) + (proxyPool.data?.counts.disabled ?? 0)) === 0} className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-rose-400/40 bg-rose-500/10 px-4 text-xs font-black text-rose-200 transition hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-40">
                <Trash2 className="h-4 w-4" /> {deleteUnusedProxyPool.isPending ? "EXCLUINDO..." : "EXCLUIR NÃO USADAS"}
              </button>
            </div>
            <p className="mt-2 text-xs text-slate-400">Somente rotas aprovadas no teste de conectividade entram na fila. A criação da instância continuará verificando a rota novamente.</p>
            {proxyImportProgress && <div role="status" className="mt-3 space-y-2 rounded-xl border border-white/10 bg-black/20 p-3 text-xs">
              <div className="flex justify-between gap-2"><strong>{proxyImportRunning ? "TESTANDO PROXIES" : proxyImportProgress.interrupted ? "VALIDAÇÃO INTERROMPIDA" : "VALIDAÇÃO CONCLUÍDA"}</strong><span>{proxyImportProgress.done}/{proxyImportProgress.total}</span></div>
              <progress className="h-2 w-full accent-cyan-400" value={proxyImportProgress.done} max={proxyImportProgress.total}/>
              <div className="flex flex-wrap gap-3">
                <span className="text-emerald-300">APROVADOS / ADICIONADOS: {proxyImportProgress.added}</span>
                <span className="text-rose-300">REJEITADOS: {proxyImportProgress.failed}</span>
                <span className="text-amber-300">INCONCLUSIVOS: {proxyImportProgress.inconclusive}</span>
                <span>REPETIDOS: {proxyImportProgress.duplicates}</span><span>INVÁLIDOS: {proxyImportProgress.invalid}</span>
              </div>
              {!proxyImportRunning && (proxyImportProgress.inconclusive>0 || proxyImportProgress.interrupted) && <p className="text-amber-200">As linhas inconclusivas ou sem resposta confirmada ficaram no campo para nova tentativa. A proteção contra duplicatas continua ativa.</p>}
            </div>}
          </div>
          <aside className="rounded-2xl border border-[#148CFF]/20 bg-[#148CFF]/[0.05] p-4">
            <p className="text-[10px] font-black uppercase tracking-[0.16em] text-[#8CC8FF]">Automação</p>
            <p className="mt-2 text-sm font-black text-white">Worker automático: {proxyPool.data?.autoWorker.name || "WALK1"}</p>
            <p className={`mt-1 text-xs font-bold ${proxyPool.data?.autoWorker.online ? "text-emerald-300" : "text-amber-300"}`}>
              {proxyPool.data?.autoWorker.online ? "ONLINE · pronto para preparar instâncias" : proxyPool.data?.autoWorker.found ? "OFFLINE" : "WALK1 ainda não localizado"}
            </p>
            <p className="mt-3 text-[11px] leading-5 text-slate-400">Proxy repetido não entra novamente. Assim que um proxy é atribuído, ele sai dos disponíveis. Ao trocar ou excluir uma instância, o proxy anterior permanece fora da fila.</p>
          </aside>
        </div>
      </section>
</div>
      </details>
            {dashboard.isError && <section className="mt-6 rounded-2xl border border-rose-400/30 bg-rose-400/10 p-5 text-sm text-rose-100" role="alert"><strong>Base H2 Ads indisponível.</strong><p className="mt-1 text-xs">Nenhum dado de outra área será usado como alternativa.</p></section>}
<details className="mt-3 overflow-hidden rounded-2xl border border-white/10 bg-[#0D1016]/90">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 hover:bg-white/[0.03]">
          <div><p className="text-sm font-black text-white">EXTENSÕES</p><p className="mt-0.5 text-[10px] text-slate-500">Configuração global do Chrome</p></div>
          <ChevronDown className="h-4 w-4 text-slate-400" />
        </summary>
        <div className="border-t border-white/10">      <section className="mt-6 rounded-3xl border border-[#148CFF]/25 bg-[#0D1016]/90 p-5 sm:p-6">
        <header className="mb-4"><h3 className="text-xl font-black text-white">Extensões globais</h3><p className="mt-1 text-xs leading-5 text-slate-400">Catálogo automático para instâncias novas e existentes. As extensões ativadas são sincronizadas pelo proxy e carregadas na próxima abertura do Chrome dedicado H2ADS; o Chrome pessoal e os perfis permanecem separados.</p></header>
        <form className="grid gap-2 sm:grid-cols-[1fr_180px_auto]" onSubmit={async event => { event.preventDefault(); try { await addGlobalExtension.mutateAsync({ url: newExtensionUrl, name: newExtensionName }); setNewExtensionUrl(""); setNewExtensionName(""); await globalExtensions.refetch(); toast.success("Extensão adicionada ao catálogo global."); } catch (error) { toast.error(errorText(error, "Não foi possível cadastrar extensão.")); } }}>
          <input type="url" required value={newExtensionUrl} onChange={event => setNewExtensionUrl(event.target.value)} placeholder="Link da Chrome Web Store" aria-label="Link da extensão" className="min-w-0 rounded-xl border border-white/10 bg-black/30 p-3 text-sm text-white" />
          <input type="text" required maxLength={90} value={newExtensionName} onChange={event => setNewExtensionName(event.target.value)} placeholder="Nome da extensão" aria-label="Nome da extensão" className="min-w-0 rounded-xl border border-white/10 bg-black/30 p-3 text-sm text-white" />
          <button type="submit" disabled={addGlobalExtension.isPending} className="rounded-xl bg-[#F5B800] px-4 py-3 text-sm font-black text-black disabled:opacity-50">Adicionar</button>
        </form>
        {globalExtensions.isError && <p className="mt-3 text-xs text-rose-300">Catálogo indisponível. Verifique a conexão e tente novamente.</p>}
        <div className="mt-4 space-y-2">
          {(globalExtensions.data ?? []).map(ext => <div key={ext.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-black/20 p-3">
            <div className="min-w-0 flex-1"><strong className="block break-words text-sm text-white">{ext.name}</strong><span className="text-xs text-slate-400">{ext.enabled ? "Ativa globalmente · aplica na próxima abertura da instância" : "Desativada globalmente · sem apagar arquivos dos perfis"}</span></div>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className="rounded-lg border border-white/15 px-3 py-2 text-xs font-bold text-slate-200" onClick={() => { void navigator.clipboard.writeText("https://chromewebstore.google.com/detail/" + ext.id).then(() => toast.success("Link da Chrome Web Store copiado.")); }}>Copiar link</button>
              <button type="button" disabled={toggleGlobalExtension.isPending} className="rounded-lg border border-[#148CFF]/35 px-3 py-2 text-xs font-bold text-[#8CC8FF]" onClick={async () => { try { await toggleGlobalExtension.mutateAsync({ id: ext.id, enabled: !ext.enabled }); await globalExtensions.refetch(); } catch (e) { toast.error(errorText(e, "Não foi possível alterar.")); } }}>{ext.enabled ? "Desativar" : "Ativar geral"}</button>
              <button type="button" disabled={removeGlobalExtension.isPending} className="rounded-lg border border-rose-400/30 px-3 py-2 text-xs font-bold text-rose-200" onClick={async () => { if (!window.confirm("Remover do catálogo? As extensões já instaladas nos perfis não serão apagadas.")) return; try { await removeGlobalExtension.mutateAsync({ id: ext.id }); await globalExtensions.refetch(); } catch (e) { toast.error(errorText(e, "Não foi possível remover.")); } }}>Remover</button>
            </div>
          </div>)}
          {!globalExtensions.isLoading && !globalExtensions.isError && (globalExtensions.data ?? []).length === 0 && <p className="text-xs text-slate-400">Nenhuma extensão cadastrada.</p>}
        </div>
      </section>
</div>
      </details>
      <H2AdsSavedLinks workers={browserWorkers} />
      <details className="mt-3 overflow-hidden rounded-2xl border border-white/10 bg-[#0D1016]/90">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 hover:bg-white/[0.03]">
          <div><p className="text-sm font-black text-white">SITES PARA ABRIR</p><p className="mt-0.5 text-[10px] text-slate-500">Abas automáticas na inicialização</p></div>
          <ChevronDown className="h-4 w-4 text-slate-400" />
        </summary>
        <div className="border-t border-white/10">      <section className="mt-6 rounded-3xl border border-[#148CFF]/25 bg-[#0D1016]/90 p-5 sm:p-6">
        <header className="mb-4"><h3 className="text-xl font-black text-white">Sites para abrir</h3><p className="mt-1 text-xs leading-5 text-slate-400">Links HTTPS abertos em abas separadas na proxima inicializacao de cada instancia. Nao altera as abas de instancias ja abertas.</p></header>
        <form className="grid gap-2 sm:grid-cols-[1fr_180px_auto]" onSubmit={async event => { event.preventDefault(); try { await addStartupSite.mutateAsync({ url: newSiteUrl, name: newSiteName }); setNewSiteUrl(""); setNewSiteName(""); await startupSites.refetch(); toast.success("Site adicionado."); } catch (error) { toast.error(errorText(error, "Nao foi possivel adicionar o site.")); } }}>
          <input type="url" required value={newSiteUrl} onChange={event => setNewSiteUrl(event.target.value)} placeholder="https://exemplo.com" aria-label="Link do site" className="min-w-0 rounded-xl border border-white/10 bg-black/30 p-3 text-sm text-white" />
          <input type="text" required maxLength={90} value={newSiteName} onChange={event => setNewSiteName(event.target.value)} placeholder="Nome do site" aria-label="Nome do site" className="min-w-0 rounded-xl border border-white/10 bg-black/30 p-3 text-sm text-white" />
          <button type="submit" disabled={addStartupSite.isPending} className="rounded-xl bg-[#F5B800] px-4 py-3 text-sm font-black text-black disabled:opacity-50">Adicionar</button>
        </form>
        {startupSites.isError && <p role="alert" className="mt-3 text-xs text-rose-300">Sites indisponiveis. Tente novamente.</p>}
        <div className="mt-4 space-y-2">
          {(startupSites.data ?? []).map(site => <div key={site.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-black/20 p-3">
            <div className="min-w-0 flex-1"><strong className="block break-words text-sm text-white">{site.name}</strong><span className="block break-all text-xs text-slate-400">{site.url}</span><span className="text-xs text-slate-400">{site.enabled ? "Ativo na proxima abertura" : "Desativado"}</span></div>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" disabled={toggleStartupSite.isPending} className="rounded-lg border border-[#148CFF]/35 px-3 py-2 text-xs font-bold text-[#8CC8FF]" onClick={async () => { try { await toggleStartupSite.mutateAsync({ id: site.id, enabled: !site.enabled }); await startupSites.refetch(); } catch (error) { toast.error(errorText(error, "Nao foi possivel alterar.")); } }}>{site.enabled ? "Desativar" : "Ativar"}</button>
              <button type="button" disabled={removeStartupSite.isPending} className="rounded-lg border border-rose-400/30 px-3 py-2 text-xs font-bold text-rose-200" onClick={async () => { if (!window.confirm("Remover este site?")) return; try { await removeStartupSite.mutateAsync({ id: site.id }); await startupSites.refetch(); } catch (error) { toast.error(errorText(error, "Nao foi possivel remover.")); } }}>Remover</button>
            </div>
          </div>)}
          {!startupSites.isLoading && !startupSites.isError && !startupSites.data?.length && <p className="text-xs text-slate-400">Nenhum site cadastrado.</p>}
        </div>
      </section>
</div>
      </details>
            <details className="mt-3 overflow-hidden rounded-2xl border border-white/10 bg-[#0D1016]/90">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 hover:bg-white/[0.03]">
          <div><p className="text-sm font-black text-white">WORKERS</p><p className="mt-0.5 text-[10px] text-slate-500">Computadores de execução</p></div>
          <span className="rounded-full border border-emerald-400/20 bg-emerald-400/10 px-2 py-1 text-[10px] font-black text-emerald-200">${browserWorkers.filter(worker => worker.connectionStatus === "online").length} ONLINE</span>
        </summary>
        <div className="border-t border-white/10">
          <WorkerPanel workers={browserWorkers} onCreate={() => { setPairingCode(null); setWorkerForm({ ...emptyWorker }); }} onRevoke={disableWorker} busy={saving} />
        </div>
      </details>
      <div className="mt-4 grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_300px]"><section className="overflow-hidden rounded-2xl border border-white/10 bg-[#0D1016]/90 shadow-[0_18px_50px_rgba(0,0,0,0.25)]"><header className="flex flex-col gap-3 border-b border-white/10 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"><div><p className="text-xs font-black uppercase tracking-[0.18em] text-[#FFE37A]">GRUPOS E INSTÂNCIAS</p></div><div className="flex flex-wrap gap-2"><button type="button" onClick={() => void requestCloseAllBrowsers()} disabled={closingAllBrowsers || activeBrowserInstanceIds.length === 0} title={activeBrowserInstanceIds.length ? "Fecha somente os browsers atualmente abertos; grupos, vínculos, proxies e configurações permanecem." : "Nenhuma instância com browser aberto"} className="inline-flex items-center gap-2 rounded-xl border border-rose-400/40 bg-rose-500/15 px-4 py-2.5 text-sm font-black text-rose-100 transition hover:border-rose-300/70 hover:bg-rose-500/25 disabled:cursor-not-allowed disabled:opacity-40"><Square className="h-4 w-4 fill-current" />{closingAllBrowsers ? "FECHANDO..." : `FECHAR TODAS ATIVAS${activeBrowserInstanceIds.length ? ` (${activeBrowserInstanceIds.length})` : ""}`}</button><button type="button" onClick={() => setOrderingGroups(value => !value)} disabled={Boolean(instanceSearchKey)} title={instanceSearchKey ? "Limpe a pesquisa para ordenar os grupos" : undefined} className={`inline-flex items-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-black disabled:cursor-not-allowed disabled:opacity-40 ${orderingGroups ? "border-[#148CFF]/40 bg-[#148CFF]/15 text-[#8CC8FF]" : "border-white/10 bg-white/[0.03] text-slate-300"}`}><ArrowUpDown className="h-4 w-4" />{orderingGroups ? "Concluir ordem" : "Ordenar grupos"}</button><button type="button" onClick={() => setGroupForm({ ...emptyGroup })} className="inline-flex items-center gap-2 rounded-xl border border-[#F5B800]/30 bg-[#F5B800]/10 px-4 py-2.5 text-sm font-black text-[#FFE37A]"><FolderPlus className="h-4 w-4" />Novo grupo</button><button type="button" onClick={() => newInstance()} className="inline-flex items-center gap-2 rounded-xl bg-[#F5B800] px-4 py-2.5 text-sm font-black text-[#171003]"><Plus className="h-4 w-4" />Nova instância</button></div></header>
        <div className="border-b border-white/10 bg-[#081018] px-4 py-3 sm:px-6" data-h2ads-schedule-topbar>
          <div className="flex flex-col gap-2 xl:flex-row xl:items-center xl:justify-between">
            <div className="min-w-0">
              <p className="text-[10px] font-black uppercase tracking-[0.14em] text-cyan-200">Agendamentos H2ADS</p>
              <p className="mt-0.5 text-[9px] font-semibold text-slate-500">Filtro preso à barra superior · não cobre os grupos nem as instâncias.</p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button type="button" onClick={() => setScheduleFilter("all")} className={`rounded-lg border px-3 py-2 text-[10px] font-black transition-colors ${scheduleFilter === "all" ? "border-white/25 bg-white/15 text-white" : "border-white/10 bg-white/[0.03] text-slate-300 hover:bg-white/[0.08]"}`}>TODOS ({instances.length})</button>
              <button type="button" onClick={() => { setScheduleFilter("confirmed"); if (orderingGroups) setOrderingGroups(false); }} className={`rounded-lg border px-3 py-2 text-[10px] font-black transition-colors ${scheduleFilter === "confirmed" ? "border-cyan-300/60 bg-cyan-400 text-[#031018]" : "border-cyan-400/20 bg-cyan-400/[0.06] text-cyan-100 hover:bg-cyan-400/[0.12]"}`}>AGENDAMENTOS CONFIRMADOS ({confirmedScheduleCount})</button>
              <button type="button" onClick={() => { setScheduleFilter("pending"); if (orderingGroups) setOrderingGroups(false); }} className={`rounded-lg border px-3 py-2 text-[10px] font-black transition-colors ${scheduleFilter === "pending" ? "border-amber-300/60 bg-amber-400 text-[#1A1000]" : "border-amber-400/20 bg-amber-400/[0.06] text-amber-100 hover:bg-amber-400/[0.12]"}`}>AGUARDANDO AGENDAMENTO ({pendingScheduleCount})</button>
            </div>
          </div>
        </div>
        <div className="border-b border-white/10 bg-black/20 px-4 py-4 sm:px-6">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-[#8CC8FF]" />
              <input type="search" value={instanceSearch} onChange={event => { setInstanceSearch(event.target.value); if (orderingGroups) setOrderingGroups(false); }} onKeyDown={event => { if (event.key === "Escape") setInstanceSearch(""); }} placeholder="Pesquisar instância em todos os grupos..." autoComplete="off" aria-label="Pesquisar instância em todos os grupos" className="h-12 w-full rounded-2xl border border-[#148CFF]/30 bg-[#07101D] pl-12 pr-12 text-sm font-bold text-white outline-none transition placeholder:text-slate-500 focus:border-[#148CFF] focus:ring-2 focus:ring-[#148CFF]/20" />
              {instanceSearch && <button type="button" onClick={() => setInstanceSearch("")} className="absolute right-3 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-lg text-slate-400 hover:bg-white/5 hover:text-white" aria-label="Limpar pesquisa"><X className="h-4 w-4" /></button>}
            </div>
            <div className={`rounded-xl border px-4 py-3 text-xs font-black ${instanceSearchKey ? "border-[#148CFF]/30 bg-[#148CFF]/10 text-[#8CC8FF]" : "border-white/10 bg-white/[0.03] text-slate-400"}`}>
              {instanceSearchKey ? (scheduleFilter === "all" ? `${masterSearchMatchCount} instância(s) encontrada(s) em ${masterSearchResults.length} grupo(s)` : `${scheduleFilteredInstances.length} instância(s) no filtro selecionado`) : "Filtro mestre · busca em todos os grupos"}
            </div>
          </div>
        </div>
        <div className="p-4 sm:p-6">
          {dashboard.isLoading && <div className="grid min-h-48 place-items-center text-sm text-slate-400">Carregando instâncias H2 Ads...</div>}
          {!dashboard.isLoading && groups.length === 0 && <EmptyState />}
          {!dashboard.isLoading && groups.length > 0 && scheduleFilter !== "all" && <section className="overflow-hidden rounded-2xl border border-cyan-400/20 bg-black/20">
            <header className="border-b border-white/8 px-4 py-3">
              <p className="text-[10px] font-black uppercase tracking-[0.14em] text-cyan-200">{scheduleFilter === "confirmed" ? "Agendamentos confirmados" : "Aguardando agendamento"}</p>
              <p className="mt-1 text-xs font-semibold text-slate-400">Visualização de agenda · grupos e configurações originais continuam preservados.</p>
            </header>
            {scheduleFilteredInstances.length === 0 ? <div className="p-6 text-center"><p className="font-black text-slate-300">Nenhuma instância neste filtro.</p><p className="mt-1 text-xs text-slate-500">Clique em TODOS para voltar aos grupos.</p></div> : <div className="grid grid-cols-1 gap-4 p-3 md:grid-cols-2 xl:grid-cols-4">{scheduleFilteredInstances.map(instance => {
              const group = groups.find(item => item.id === instance.groupId);
              const groupColor = group?.cardColor || visualColors[visualColorKey("group", instance.groupId)] || INSTANCE_DEFAULT_COLOR;
              const assignment = assignmentByInstance.get(instance.id);
              return <InstanceCard key={instance.id} instance={instance} profile={profileByInstance.get(instance.id)} hasCredential={credentialByInstance.has(instance.id)} proxyActivationPending={pendingProxyActivationByInstance.has(instance.id)} assignment={assignment} browserRun={browserRunByInstance.get(instance.id)} worker={assignment ? workerById.get(assignment.workerId) : undefined} workers={browserWorkers} busy={saving} visualColor={groupColor} actionState={closeActions[instance.id] ?? instanceAction[instance.id]} onAssignWorker={updateInstanceWorker} onPrepareBrowser={requestBrowserPreparation} onRotateProxy={requestLiveProxySwap} onLaunchBrowser={requestBrowserLaunch} onCloseBrowser={instanceId => { void requestBrowserClose(instanceId); }} groups={activeGroups} onMoveGroup={moveInstanceToGroup} onDelete={() => removeInstance(instance.id, instance.name)} onEditInstance={() => setInstanceForm({ id: instance.id, groupId: String(instance.groupId), name: instance.name, notes: instance.notes ?? "", status: instance.status })} onEditRoute={() => openRouteEditor(instance.id)} />;
            })}</div>}
          </section>}
          {!dashboard.isLoading && groups.length > 0 && scheduleFilter === "all" && instanceSearchKey && masterSearchMatchCount === 0 && <div className="mb-4 rounded-2xl border border-dashed border-[#F5B800]/30 bg-[#F5B800]/[0.06] p-5 text-center"><p className="font-black text-[#FFE37A]">Nenhuma instância encontrada.</p><p className="mt-1 text-xs text-slate-400">Tente outro nome. A pesquisa verifica todos os grupos.</p></div>}
          {scheduleFilter === "all" && visibleGroups.map(group => <GroupSection key={group.id} group={group} instances={visibleInstancesByGroup.get(group.id) ?? []} registeredCount={registeredCountByGroup.get(group.id) ?? 0} profileByInstance={profileByInstance} credentialByInstance={credentialByInstance} pendingProxyActivationByInstance={pendingProxyActivationByInstance} workerById={workerById} assignmentByInstance={assignmentByInstance} browserRunByInstance={browserRunByInstance} workers={browserWorkers} groups={activeGroups} busy={saving} visualColors={visualColors} onVisualColor={setVisualColor} onEditGroup={() => setGroupForm({ id: group.id, name: group.name, description: group.description ?? "", status: group.status, cardColor: group.cardColor || INSTANCE_DEFAULT_COLOR })} onNewInstance={() => newInstance(group.id)} onEditInstance={instance => setInstanceForm({ id: instance.id, groupId: String(instance.groupId), name: instance.name, notes: instance.notes ?? "", status: instance.status })} onEditRoute={openRouteEditor} onAssignWorker={updateInstanceWorker} onPrepareBrowser={requestBrowserPreparation} onRotateProxy={requestLiveProxySwap} onLaunchBrowser={requestBrowserLaunch} onCloseBrowser={instanceId => { void requestBrowserClose(instanceId); }} onMoveInstanceGroup={moveInstanceToGroup} onDeleteInstance={removeInstance} instanceAction={{...instanceAction, ...closeActions}} expanded={instanceSearchKey ? true : expandedGroups.has(group.id)} onToggle={() => toggleGroup(group.id)} ordering={orderingGroups && !instanceSearchKey} canMoveUp={groups.indexOf(group) > 0} canMoveDown={groups.indexOf(group) < groups.length - 1} onMoveUp={() => void moveGroup(group.id, -1)} onMoveDown={() => void moveGroup(group.id, 1)} onDeleteGroup={() => void removeGroup(group.id, group.name)} />)}
        </div>
      </section><H2AdsSavedLinksSidebar links={((scheduleLinksQuery.data ?? []) as H2AdsOrderLinkLike[]).filter(link => !hiddenIds.has(link.instanceId))} instances={instances} /></div>
    </main>
    {groupForm && <Modal title={groupForm.id ? "Editar grupo" : "Novo grupo"} subtitle="Organização interna do H2 Ads." onClose={() => setGroupForm(null)}><form onSubmit={saveGroup} className="grid gap-4"><Field label="Nome do grupo"><input required minLength={H2ADS_NAME_MIN_LENGTH} value={groupForm.name} onChange={event => setGroupForm({ ...groupForm, name: event.target.value })} placeholder="Ex.: Operação São Paulo" /></Field><Field label="Descrição"><textarea value={groupForm.description} onChange={event => setGroupForm({ ...groupForm, description: event.target.value })} placeholder="Opcional" /></Field><Field label="Cor dos cards das instâncias"><div className="flex items-center gap-3"><input type="color" value={groupForm.cardColor} onChange={event => setGroupForm({ ...groupForm, cardColor: event.target.value.toUpperCase() })} className="h-11 w-16 cursor-pointer rounded-lg border border-white/10 bg-black/20 p-1" /><div className="flex-1 rounded-lg border border-white/10 px-3 py-2 text-xs font-bold text-slate-300" style={{ backgroundColor: colorBackground(groupForm.cardColor), borderColor: groupForm.cardColor }}>{groupForm.cardColor} · todas as instâncias deste grupo</div></div></Field><Field label="Estado"><select value={groupForm.status} onChange={event => setGroupForm({ ...groupForm, status: event.target.value as GroupForm["status"] })}><option value="active">Ativo</option><option value="archived">Arquivado</option></select></Field><ActionBar saving={saving} label="Salvar grupo" onCancel={() => setGroupForm(null)} /></form></Modal>}
    {workerForm && !pairingCode && <Modal title="Adicionar Browser Worker" subtitle="Crie um código temporário para parear um computador Windows autorizado." onClose={() => setWorkerForm(null)}><form onSubmit={createPairing} className="grid gap-4"><Field label="Nome do computador"><input required value={workerForm.name} onChange={event => setWorkerForm({ ...workerForm, name: event.target.value })} placeholder="Ex.: Computador principal" /></Field><Field label="Capacidade de instâncias"><input required type="number" min="1" max="20" value={workerForm.capacity} onChange={event => setWorkerForm({ ...workerForm, capacity: event.target.value })} /></Field><p className="-mt-2 text-xs leading-5 text-slate-500">Defina quantas instâncias este computador poderá manter abertas no futuro. Nesta entrega, nenhum browser será iniciado.</p><ActionBar saving={saving} label="Criar código de pareamento" onCancel={() => setWorkerForm(null)} /></form></Modal>}
    {pairingCode && <Modal title="Código temporário do Worker" subtitle="Use este código apenas no seu computador Windows. Ele expira em 15 minutos e não será mostrado novamente depois de fechar." onClose={() => { setPairingCode(null); setWorkerForm(null); }}><div className="space-y-4"><div className="rounded-2xl border border-[#F5B800]/30 bg-[#F5B800]/[0.08] p-4"><p className="text-xs font-black uppercase tracking-[0.14em] text-[#FFE37A]">Código de pareamento</p><code className="mt-3 block break-all rounded-xl bg-black/40 p-3 text-sm font-bold text-white">{pairingCode.code}</code><p className="mt-3 text-xs text-slate-400">Expira às {new Date(pairingCode.expiresAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}.</p></div><div className="flex flex-wrap gap-2"><button type="button" onClick={copyPairingCode} className="inline-flex items-center gap-2 rounded-xl border border-[#148CFF]/35 bg-[#148CFF]/10 px-4 py-2.5 text-sm font-black text-[#8CC8FF]"><Copy className="h-4 w-4" />Copiar código</button><a href="/api/h2ads/worker/windows-agent.ps1" className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/[0.04] px-4 py-2.5 text-sm font-black text-slate-200"><Monitor className="h-4 w-4" />Baixar agente Windows</a></div><div className="rounded-xl border border-white/10 bg-black/20 p-3"><p className="text-xs font-bold text-slate-200">No PowerShell, execute apenas:</p><code className="mt-2 block break-all text-xs text-[#8CC8FF]">powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\Downloads\H2AdsWorker.ps1" -Install</code><p className="mt-2 text-[11px] leading-4 text-slate-500">O próprio agente solicitará o código uma única vez; cole somente o código copiado acima. Ele não aparecerá no terminal.</p></div></div></Modal>}
    {instanceForm && <Modal title={instanceForm.id ? "Editar instância" : "Nova instância"} subtitle="A rota será configurada no cartão da instância depois de salvar." onClose={() => setInstanceForm(null)}><form onSubmit={saveInstance} className="grid gap-4"><div className="grid gap-4 sm:grid-cols-3"><Field label="Grupo"><select required value={instanceForm.groupId} onChange={event => setInstanceForm({ ...instanceForm, groupId: event.target.value })}><option value="">Selecione</option>{activeGroups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}</select></Field><Field label="Nome da instância" className="sm:col-span-2"><input required minLength={H2ADS_NAME_MIN_LENGTH} value={newInstanceOrderLink ? suggestedH2AdsInstanceName(newInstanceOrderLink) : instanceForm.name} readOnly={Boolean(newInstanceOrderLink)} onChange={event => setInstanceForm({ ...instanceForm, name: event.target.value })} placeholder="Ex.: Instância 01" /></Field></div><Field label="Notas"><textarea value={instanceForm.notes} onChange={event => setInstanceForm({ ...instanceForm, notes: event.target.value })} placeholder="Opcional" /></Field>{!instanceForm.id && <H2AdsNewInstanceOrderPicker value={newInstanceOrderLink} onChange={order => { setNewInstanceOrderLink(order); if (order) setInstanceForm({ ...instanceForm, name: suggestedH2AdsInstanceName(order) }); }} />}<Field label="Estado"><select value={instanceForm.status} onChange={event => setInstanceForm({ ...instanceForm, status: event.target.value as InstanceForm["status"] })}><option value="draft">Rascunho</option><option value="paused">Pausado</option><option value="archived">Arquivado</option></select></Field><ActionBar saving={saving} label="Salvar instância" onCancel={() => setInstanceForm(null)} /></form></Modal>}
    {networkForm && selectedInstance && <RouteEditor instance={selectedInstance} profile={profileByInstance.get(selectedInstance.id)} hasCredential={credentialByInstance.has(selectedInstance.id)} form={networkForm} setForm={setNetworkForm} proxyConfig={proxyConfig} setProxyConfig={setProxyConfig} proxyProtocol={proxyProtocol} setProxyProtocol={setProxyProtocol} proxyMode={proxyMode} setProxyMode={setProxyMode} rotationMinutes={proxyRotationMinutes} setRotationMinutes={setProxyRotationMinutes} showNewRoute={showNewRoute} setShowNewRoute={setShowNewRoute} encryptionReady={encryptionReady} saving={saving} onSaveRoute={replaceRoute} onSaveRotation={saveRotation} onValidate={validateRoute} onSaveMetadata={saveMetadata} onClose={closeRouteEditor} />}
  </div>;
}

function RouteEditor({ instance, profile, hasCredential, form, setForm, proxyConfig, setProxyConfig, proxyProtocol, setProxyProtocol, proxyMode, setProxyMode, rotationMinutes, setRotationMinutes, showNewRoute, setShowNewRoute, encryptionReady, saving, onSaveRoute, onSaveRotation, onValidate, onSaveMetadata, onClose }: { instance: { id: number; name: string; status: "draft" | "paused" | "archived" }; profile?: NetworkProfile; hasCredential: boolean; form: NetworkProfileForm; setForm: (next: NetworkProfileForm) => void; proxyConfig: string; setProxyConfig: (value: string) => void; proxyProtocol: H2AdsProxyProtocol; setProxyProtocol: (value: H2AdsProxyProtocol) => void; proxyMode: H2AdsProxyMode; setProxyMode: (value: H2AdsProxyMode) => void; rotationMinutes: string; setRotationMinutes: (value: string) => void; showNewRoute: boolean; setShowNewRoute: (value: boolean) => void; encryptionReady: boolean; saving: boolean; onSaveRoute: () => void; onSaveRotation: () => void; onValidate: () => void; onSaveMetadata: (event: FormEvent<HTMLFormElement>) => void; onClose: () => void }) {
  const isBlocked = profile?.healthStatus === "blocked" || profile?.healthStatus === "failed";
  const parsedRoute = useMemo(() => { if (!proxyConfig.trim()) return null; try { return parseH2AdsProxyInput(proxyConfig, proxyProtocol); } catch { return null; } }, [proxyConfig, proxyProtocol]);
  const protocols: { value: H2AdsProxyProtocol; label: string }[] = [{ value: "http", label: "HTTP" }, { value: "https", label: "HTTPS" }, { value: "socks5", label: "SOCKS5" }];
  const proxyModes: { value: H2AdsProxyMode; label: string; description: string }[] = [
    { value: "fixed", label: "IP fixo", description: "Mudanças de IP do fornecedor não bloqueiam a sessão; a saída continua sendo verificada pelo proxy." },
    { value: "rotating", label: "IP rotativo", description: "Mudanças de IP do fornecedor não bloqueiam a sessão; reconexões programadas seguem o intervalo configurado." },
  ];
  const rotationNumber = rotationMinutes.trim() ? Number(rotationMinutes) : null;
  const rotationValid = rotationNumber === null || (Number.isInteger(rotationNumber) && rotationNumber >= 1 && rotationNumber <= 1_440);
  return <Modal title={`Rota · ${instance.name}`} subtitle="Uma rota pertence somente a esta instância. Trocar a linha não altera as demais." onClose={onClose}>
    <section className="overflow-hidden rounded-2xl border border-[#F5B800]/30 bg-[#0A0C11] shadow-[0_16px_42px_rgba(0,0,0,0.28)]">
      <header className="flex flex-col gap-3 border-b border-[#F5B800]/15 bg-gradient-to-r from-[#1E1705] via-[#15130B] to-[#0C1119] px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5"><div className="flex items-start gap-3"><span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-[#F5B800]/35 bg-[#F5B800]/12 text-sm font-black text-[#FFE37A]">1</span><div><h4 className="text-base font-black text-white">{hasCredential ? "Trocar proxy desta instância" : "Configurar proxy desta instância"}</h4><p className="mt-1 text-xs leading-5 text-slate-400">Cole o novo proxy, confira os dados e salve. O proxy atual só é substituído depois da confirmação.</p></div></div><span className={`inline-flex w-fit items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-black ${hasCredential ? "border-emerald-400/25 bg-emerald-400/10 text-emerald-200" : "border-white/10 bg-white/[0.04] text-slate-400"}`}>{hasCredential ? <CheckCircle2 className="h-3.5 w-3.5" /> : <KeyRound className="h-3.5 w-3.5" />}{hasCredential ? "Rota vinculada" : "Sem rota"}</span></header>
      <div className="border-b border-white/10 bg-black/10 px-4 py-4 sm:px-5">
        <p className="text-[11px] font-black uppercase tracking-[0.16em] text-[#FFE37A]">Política de IP</p>
        <div className="mt-2 grid grid-cols-2 gap-2" role="group" aria-label="Modo de IP">
          {proxyModes.map(option => <button key={option.value} type="button" onClick={() => setProxyMode(option.value)} aria-pressed={proxyMode === option.value} className={`rounded-xl border px-3 py-2.5 text-xs font-black transition-colors ${proxyMode === option.value ? "border-[#F5B800]/60 bg-[#F5B800] text-[#171003]" : "border-white/10 bg-white/[0.03] text-slate-300 hover:border-[#F5B800]/35 hover:text-[#FFE37A]"}`}>{option.label}</button>)}
        </div>
        <p className="mt-2 text-xs leading-5 text-slate-400">{proxyModes.find(option => option.value === proxyMode)?.description} A reconexão programada é independente e não é acionada por CAPTCHA ou bloqueios de terceiros.</p>
        {hasCredential && <button type="button" disabled={saving || !rotationValid} onClick={onSaveRotation} className="mt-3 rounded-xl border border-[#148CFF]/35 bg-[#148CFF]/10 px-4 py-2.5 text-xs font-black text-[#8CC8FF] disabled:cursor-not-allowed disabled:opacity-45">Salvar política do proxy</button>}
      </div>
      <div className="grid gap-4 p-4 sm:p-5 lg:grid-cols-[minmax(0,1.25fr)_minmax(270px,0.75fr)]">
        <div className="space-y-4"><div><p className="text-[11px] font-black uppercase tracking-[0.16em] text-[#FFE37A]">Protocolo da rota</p><div className="mt-2 grid grid-cols-3 gap-2" role="group" aria-label="Tipo de proxy">{protocols.map(option => <button key={option.value} type="button" onClick={() => setProxyProtocol(option.value)} aria-pressed={proxyProtocol === option.value} className={`rounded-xl border px-2 py-2.5 text-xs font-black transition-colors ${proxyProtocol === option.value ? "border-[#F5B800]/60 bg-[#F5B800] text-[#171003]" : "border-white/10 bg-white/[0.03] text-slate-300 hover:border-[#F5B800]/35 hover:text-[#FFE37A]"}`}>{option.label}</button>)}</div></div><label className="grid gap-2 text-[11px] font-black uppercase tracking-[0.16em] text-slate-400">Novo proxy<div className="flex rounded-xl border border-white/10 bg-black/30 p-1.5 focus-within:border-[#148CFF]/55 focus-within:ring-2 focus-within:ring-[#148CFF]/15"><input type={showNewRoute ? "text" : "password"} autoComplete="new-password" spellCheck={false} value={proxyConfig} onChange={event => setProxyConfig(event.target.value)} className="h-10 min-w-0 flex-1 bg-transparent px-2 font-mono text-sm tracking-tight text-white outline-none placeholder:text-slate-600" placeholder="host:porta:utilizador:palavra-passe" aria-label="Nova rota da instância" /><button type="button" onClick={() => setShowNewRoute(!showNewRoute)} className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-white/10 px-3 text-xs font-bold normal-case tracking-normal text-slate-300 hover:bg-white/5 hover:text-white">{showNewRoute ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}{showNewRoute ? "Ocultar" : "Mostrar"}</button></div></label><p className="text-xs leading-5 text-slate-500">A palavra-passe fica somente nesta entrada temporária e não é exibida na conferência.</p><label className="grid gap-2 text-[11px] font-black uppercase tracking-[0.16em] text-slate-400">Avançado · reconexão automática (minutos)<div className="flex flex-col gap-2 sm:flex-row"><input type="number" min="1" max="1440" inputMode="numeric" value={rotationMinutes} onChange={event => setRotationMinutes(event.target.value)} placeholder="Ex.: 30" className="h-11 min-w-0 flex-1 rounded-xl border border-white/10 bg-black/30 px-3 text-sm font-bold text-white outline-none focus:border-[#148CFF]/55 focus:ring-2 focus:ring-[#148CFF]/15" />{hasCredential && <button type="button" disabled={saving || !rotationValid} onClick={onSaveRotation} className="rounded-xl border border-[#148CFF]/35 bg-[#148CFF]/10 px-4 py-2.5 text-xs font-black normal-case tracking-normal text-[#8CC8FF] disabled:cursor-not-allowed disabled:opacity-45">Salvar tempo</button>}</div><span className="normal-case tracking-normal text-slate-500">Opcional. Deixe vazio para não forçar reconexões locais. Isto não altera o TTL/sessão definido pelo fornecedor do proxy.</span></label>{proxyConfig.trim() && !parsedRoute && <p className="rounded-xl border border-rose-400/25 bg-rose-400/[0.08] px-3 py-2.5 text-xs font-semibold text-rose-100">Formato inválido. Use <span className="font-mono">host:porta:utilizador:palavra-passe</span>.</p>}</div>
        <aside className="rounded-2xl border border-[#148CFF]/22 bg-[linear-gradient(145deg,rgba(20,140,255,0.10),rgba(7,12,20,0.38))] p-4"><div className="flex items-start gap-2"><span className="grid h-6 w-6 place-items-center rounded-lg bg-[#148CFF]/15 text-[11px] font-black text-[#8CC8FF]">2</span><div><p className="text-sm font-black text-white">Conferência automática</p><p className="mt-0.5 text-[11px] leading-4 text-slate-400">Dados extraídos da nova linha antes de salvar.</p></div></div><div className="mt-4 grid grid-cols-2 gap-2"><ExtractedRouteField label="Tipo" value={parsedRoute?.protocol.toUpperCase() ?? proxyProtocol.toUpperCase()} highlight /><ExtractedRouteField label="Porta" value={parsedRoute ? String(parsedRoute.port) : "Aguardando"} /><ExtractedRouteField label="Host" value={parsedRoute?.host ?? "Aguardando linha"} className="col-span-2" /><ExtractedRouteField label="Utilizador" value={parsedRoute?.username ?? "Aguardando linha"} className="col-span-2" /></div><p className="mt-3 border-t border-white/10 pt-3 text-[11px] leading-4 text-slate-500">Host, porta e utilizador ficam visíveis para conferência. A palavra-passe não aparece aqui.</p></aside>
      </div>
      <footer className="flex flex-col gap-3 border-t border-white/10 bg-black/20 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5"><div>{!encryptionReady ? <p className="text-xs font-semibold text-rose-200">A chave segura não está disponível; a rota não será salva.</p> : profile?.lastCheckMessage ? <p className={`text-xs font-semibold ${healthClass(profile.healthStatus)}`}>{profile.lastCheckMessage}</p> : <p className="text-xs text-slate-500">Salve a rota para deixá-la vinculada a esta instância.</p>}{isBlocked && <p className="mt-1 text-xs text-rose-200">Substitua a rota e valide novamente para atualizar o estado.</p>}</div><div className="flex flex-wrap gap-2"><button type="button" disabled={saving || !encryptionReady || !parsedRoute} onClick={onSaveRoute} className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#F5B800] px-4 py-2.5 text-sm font-black text-[#171003] transition-transform active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45"><LockKeyhole className="h-4 w-4" />{hasCredential ? "Salvar novo proxy" : "Salvar proxy"}</button><button type="button" disabled={saving || !hasCredential} onClick={onValidate} className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#148CFF]/35 bg-[#148CFF]/10 px-4 py-2.5 text-sm font-black text-[#8CC8FF] hover:bg-[#148CFF]/15 disabled:cursor-not-allowed disabled:opacity-45"><Activity className="h-4 w-4" />Verificar rota</button></div></footer>
    </section>
    <form onSubmit={onSaveMetadata} className="mt-5"><details className="group rounded-2xl border border-white/10 bg-black/20"><summary className="cursor-pointer list-none px-4 py-3 text-sm font-black text-slate-200"><span className="mr-2 text-[#8CC8FF]">+</span>Metadados opcionais da rota</summary><div className="border-t border-white/10 p-4"><div className="mb-4 rounded-xl border border-[#148CFF]/20 bg-[#148CFF]/[0.06] px-3 py-2.5"><p className="text-xs font-black text-[#8CC8FF]">País e cidade vêm do teste da própria rota</p><p className="mt-1 text-[11px] leading-4 text-slate-400">O painel registra a localização devolvida pelo proxy; esse dado não precisa ser preenchido manualmente.</p></div><p className="mb-4 text-xs leading-5 text-slate-500">Use apenas rótulos administrativos. Não cole uma configuração de proxy nestes campos.</p><div className="grid gap-3 sm:grid-cols-2"><Field label="Fornecedor"><input value={form.providerName} onChange={event => setForm({ ...form, providerName: event.target.value })} placeholder="Ex.: Fornecedor autorizado" /></Field><Field label="Rótulo interno"><input value={form.routeLabel} onChange={event => setForm({ ...form, routeLabel: event.target.value })} placeholder="Ex.: Rota BR-SP-01" /></Field><Field label="ISP previsto"><input value={form.expectedIsp} onChange={event => setForm({ ...form, expectedIsp: event.target.value })} placeholder="Opcional" /></Field><Field label="ASN previsto"><input value={form.expectedAsn} onChange={event => setForm({ ...form, expectedAsn: event.target.value })} placeholder="Opcional" /></Field></div><div className="mt-3"><Field label="Estado"><select value={form.setupStatus} onChange={event => setForm({ ...form, setupStatus: event.target.value as NetworkProfileForm["setupStatus"] })}><option value="not_configured">Não configurado</option><option value="metadata_ready">Metadados prontos</option><option value="blocked">Bloqueado</option></select></Field></div><ActionBar saving={saving} label="Salvar metadados" onCancel={onClose} /></div></details></form>
  </Modal>;
}

function ExtractedRouteField({ label, value, highlight = false, className = "" }: { label: string; value: string; highlight?: boolean; className?: string }) { return <div className={`min-w-0 rounded-xl border border-white/8 bg-black/20 px-3 py-2.5 ${className}`}><p className="text-[10px] font-black uppercase tracking-[0.14em] text-slate-500">{label}</p><p className={`mt-1 truncate font-mono text-xs font-bold ${highlight ? "text-[#8CC8FF]" : value.startsWith("Aguardando") ? "text-slate-500" : "text-slate-100"}`} title={value}>{value}</p></div>; }

function WorkerPanel({ workers, onCreate, onRevoke, busy }: { workers: BrowserWorker[]; onCreate: () => void; onRevoke: (worker: BrowserWorker) => void; busy: boolean }) {
  return <section className="mt-6 overflow-hidden rounded-3xl border border-[#148CFF]/20 bg-[#0D1016]/90"><header className="flex flex-col gap-3 border-b border-white/10 px-5 py-5 sm:flex-row sm:items-center sm:justify-between sm:px-6"><div><p className="text-xs font-black uppercase tracking-[0.18em] text-[#8CC8FF]">Browser Workers</p><h3 className="mt-1 text-xl font-black text-white">Computadores de execução</h3><p className="mt-1 text-xs leading-5 text-slate-400">Cada computador é pareado individualmente. Nesta fase, o painel acompanha somente a presença e a atribuição.</p></div><button type="button" onClick={onCreate} className="inline-flex w-fit items-center gap-2 rounded-xl border border-[#148CFF]/30 bg-[#148CFF]/10 px-4 py-2.5 text-sm font-black text-[#8CC8FF]"><Plus className="h-4 w-4" />Adicionar Worker</button></header><div className="p-4 sm:p-5">{workers.length === 0 ? <div className="rounded-2xl border border-dashed border-white/15 bg-black/20 p-5"><p className="font-bold text-slate-200">Nenhum computador pareado.</p><p className="mt-1 text-xs leading-5 text-slate-500">Crie um código temporário para conectar o seu Windows principal. Outros computadores poderão ser adicionados depois.</p></div> : <div className="grid gap-3 lg:grid-cols-2">{workers.map(worker => <article key={worker.id} className="rounded-2xl border border-white/10 bg-black/20 p-4"><div className="flex items-start justify-between gap-3"><div><div className="flex flex-wrap items-center gap-2"><p className="text-lg font-black text-white">{worker.name}</p><WorkerPresence worker={worker} /></div><p className="mt-1.5 text-sm text-slate-400">{worker.computerName || "Aguardando primeiro contacto"} · Windows · capacidade {worker.capacity}</p></div>{worker.status === "active" && <button type="button" disabled={busy} onClick={() => onRevoke(worker)} className="text-xs font-bold text-rose-200 hover:text-rose-100 disabled:opacity-50">Revogar</button>}</div><div className="mt-3 border-t border-white/8 pt-3 text-[11px] text-slate-500"><p>{worker.agentVersion ? `Agente ${worker.agentVersion}` : "Agente ainda não identificado"}</p><p className="mt-1">{worker.lastSeenAt ? `Último sinal: ${new Date(worker.lastSeenAt).toLocaleString("pt-BR")}` : "Ainda não recebeu sinal."}</p></div></article>)}</div>}</div></section>;
}

function WorkerPresence({ worker }: { worker: BrowserWorker }) { const present = worker.connectionStatus === "online"; const revoked = worker.connectionStatus === "revoked"; return <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-black uppercase ${present ? "border-emerald-400/25 bg-emerald-400/10 text-emerald-200" : revoked ? "border-rose-400/25 bg-rose-400/10 text-rose-200" : "border-amber-400/25 bg-amber-400/10 text-amber-100"}`}>{present ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}{present ? "Online" : revoked ? "Revogado" : "Offline"}</span>; }

function GroupSection({ group, instances, registeredCount, profileByInstance, credentialByInstance, pendingProxyActivationByInstance, workerById, assignmentByInstance, browserRunByInstance, workers, groups, busy, visualColors, onVisualColor, onEditGroup, onNewInstance, onEditInstance, onEditRoute, onAssignWorker, onPrepareBrowser, onRotateProxy, onLaunchBrowser, onCloseBrowser, onMoveInstanceGroup, onDeleteInstance, instanceAction, expanded, onToggle, ordering, canMoveUp, canMoveDown, onMoveUp, onMoveDown, onDeleteGroup }: { group: { id: number; name: string; description: string | null; status: "active" | "archived"; cardColor: string; sortOrder: number }; instances: { id: number; groupId: number; name: string; notes: string | null; status: "draft" | "paused" | "archived" }[]; registeredCount: number; profileByInstance: Map<number, NetworkProfile>; credentialByInstance: Map<number, unknown>; pendingProxyActivationByInstance: Set<number>; workerById: Map<number, BrowserWorker>; assignmentByInstance: Map<number, WorkerAssignment>; browserRunByInstance: Map<number, BrowserRun>; workers: BrowserWorker[]; groups: { id: number; name: string; status: "active" | "archived" }[]; busy: boolean; visualColors: VisualColors; onVisualColor: (kind: "group" | "instance", id: number, color: string) => void; onEditGroup: () => void; onNewInstance: () => void; onEditInstance: (instance: { id: number; groupId: number; name: string; notes: string | null; status: "draft" | "paused" | "archived" }) => void; onEditRoute: (id: number) => void; onAssignWorker: (instanceId: number, workerId: string) => void; onPrepareBrowser: (instanceId: number) => void; onRotateProxy: (instanceId: number) => void; onLaunchBrowser: (instanceId: number) => void; onCloseBrowser: (instanceId: number) => void; onMoveInstanceGroup: (instanceId: number, targetGroupId: number) => void; onDeleteInstance: (instanceId: number, instanceName: string) => void; instanceAction: Record<number, string>; expanded: boolean; onToggle: () => void; ordering: boolean; canMoveUp: boolean; canMoveDown: boolean; onMoveUp: () => void; onMoveDown: () => void; onDeleteGroup: () => void }) {
  const groupColor = group.cardColor || INSTANCE_DEFAULT_COLOR;
  return <section className="mb-4 overflow-visible rounded-2xl border border-white/10 bg-black/20">
    <header className={`z-20 flex flex-col gap-3 rounded-t-2xl p-4 sm:flex-row sm:items-start sm:justify-between ${expanded ? "sticky top-0 border-b border-white/8 bg-[#0D1016]/95 shadow-[0_8px_30px_rgba(0,0,0,0.35)] backdrop-blur-xl" : ""}`}>
      <div className="min-w-0"><div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={onToggle} className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-white/[0.03] text-slate-300" title={expanded ? "Recolher grupo" : "Abrir grupo"}>{expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</button>
        <h4 className="rounded-lg border px-2.5 py-1 text-lg font-black text-white xl:text-xl" style={{ borderColor: groupColor, backgroundColor: colorBackground(groupColor) }}>{group.name}</h4>
        
        <span className={`rounded-full border px-2 py-0.5 text-[10px] font-black uppercase ${group.status === "active" ? "border-emerald-400/25 bg-emerald-400/10 text-emerald-200" : "border-white/10 bg-white/[0.04] text-slate-400"}`}>{statusName(group.status)}</span>
        <span className="rounded-full border border-white/10 bg-white/[0.03] px-2 py-0.5 text-[10px] font-black text-slate-400">{instances.length} instância{instances.length === 1 ? "" : "s"}</span>
      </div><p className="mt-1.5 text-sm text-slate-400">{group.description || "Sem descrição administrativa."}</p></div>
      <div className="flex flex-wrap gap-2">
        {ordering && <><button type="button" disabled={!canMoveUp || busy} onClick={onMoveUp} className="inline-flex items-center gap-1 rounded-lg border border-white/10 px-2.5 py-2 text-xs font-bold text-slate-300 disabled:opacity-30"><ArrowUp className="h-3.5 w-3.5" />Subir</button><button type="button" disabled={!canMoveDown || busy} onClick={onMoveDown} className="inline-flex items-center gap-1 rounded-lg border border-white/10 px-2.5 py-2 text-xs font-bold text-slate-300 disabled:opacity-30"><ArrowDown className="h-3.5 w-3.5" />Descer</button></>}
        <button type="button" onClick={onToggle} className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-2 text-xs font-bold text-slate-300">{expanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}{expanded ? "Recolher" : "Abrir"}</button>
        <button type="button" onClick={onEditGroup} className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-2 text-xs font-bold text-slate-300"><Pencil className="h-3.5 w-3.5" />Editar</button>
        <button type="button" disabled={group.status !== "active"} onClick={onNewInstance} className="inline-flex items-center gap-1.5 rounded-lg border border-[#148CFF]/25 bg-[#148CFF]/10 px-3 py-2 text-xs font-bold text-[#8CC8FF] disabled:opacity-40"><Plus className="h-3.5 w-3.5" />Instância</button>
        <button type="button" disabled={busy || registeredCount > 0} onClick={onDeleteGroup} title={registeredCount > 0 ? "Mova as instâncias ou aguarde a limpeza definitiva antes de apagar o grupo" : "Excluir grupo"} className="inline-flex items-center gap-1.5 rounded-lg border border-rose-400/20 bg-rose-400/[0.06] px-3 py-2 text-xs font-bold text-rose-300 disabled:cursor-not-allowed disabled:opacity-35"><Trash2 className="h-3.5 w-3.5" />Excluir</button>
      </div>
    </header>
    {expanded && <div className="grid grid-cols-1 gap-4 overflow-hidden rounded-b-2xl p-3 md:grid-cols-2 xl:grid-cols-4">{instances.length === 0 ? <p className="px-1 py-2 text-xs text-slate-500">Nenhuma instância cadastrada neste grupo.</p> : instances.map(instance => <InstanceCard key={instance.id} instance={instance} profile={profileByInstance.get(instance.id)} hasCredential={credentialByInstance.has(instance.id)} proxyActivationPending={pendingProxyActivationByInstance.has(instance.id)} assignment={assignmentByInstance.get(instance.id)} browserRun={browserRunByInstance.get(instance.id)} worker={assignmentByInstance.get(instance.id) ? workerById.get(assignmentByInstance.get(instance.id)!.workerId) : undefined} workers={workers} busy={busy} visualColor={groupColor} actionState={instanceAction[instance.id]} onAssignWorker={onAssignWorker} onPrepareBrowser={onPrepareBrowser} onRotateProxy={onRotateProxy} onLaunchBrowser={onLaunchBrowser} onCloseBrowser={onCloseBrowser} groups={groups} onMoveGroup={onMoveInstanceGroup} onDelete={() => onDeleteInstance(instance.id, instance.name)} onEditInstance={() => onEditInstance(instance)} onEditRoute={() => onEditRoute(instance.id)} />)}</div>}
  </section>;
}

function RuntimeDiagnostic({ data, worker }: { data?: H2AdsRuntimeDiagnostic | null; worker?: BrowserWorker }) {
  const formatAt = (at: number | null) => at === null ? "Não informado" : new Date(at).toLocaleString("pt-BR");
  const view = deriveH2AdsRuntimeView(data, worker?.connectionStatus === "online", undefined, Date.now());
  const reportedState = data ? ({ online: "Online informado", suspended: "Suspenso", blocked: "Bloqueado", closed: "Encerrado", unknown: "Desconhecido" }[data.networkState]) : "Sem dados";
  const policy =
    data?.rotationPolicy === "fixed_ip" ? "IP fixo (sem bloqueio por mudança)" :
      data?.rotationPolicy === "provider_managed_rotating" ? "Rotativo do provedor" :
        data?.rotationPolicy === "provider_managed_verified_recovery" ? "Recuperação configurada" :
          data?.rotationPolicy === "provider_managed_between_sessions" || data?.rotationPolicy === "between_sessions_only" ? "Entre sessões" : "Não identificada";
  return <details className="mt-2 rounded-lg border border-white/10 bg-black/30 p-2 text-[11px] text-slate-300" open>
    <summary className="cursor-pointer font-black text-slate-100">Diagnóstico da conexão</summary>
    {!data ? <p className="mt-2 text-amber-200">Sem telemetria recente. Worker 1.4.8 ou superior necessário para o diagnóstico.</p> : <>
      <p className={`mt-2 font-black ${view.healthyReported ? "text-emerald-200" : "text-amber-200"}`}>{!view.heartbeatFresh ? "Heartbeat desatualizado" : view.healthyReported ? "Última verificação aprovada" : "Conexão não confirmada"}</p>
      <dl className="mt-2 grid gap-1.5">
        <div><dt className="text-slate-400">Estado informado</dt><dd>{reportedState}</dd></div>
        <div><dt className="text-slate-400">Chrome / processo</dt><dd>{view.processOwnershipAvailable && data.browserConfirmed ? "Chrome confirmado" : "Chrome não confirmado"}</dd></div>
        <div><dt className="text-slate-400">Runner / processo</dt><dd>{view.processOwnershipAvailable && data.runnerConfirmed ? "Runner confirmado" : "Runner não confirmado"}</dd></div>
        <div><dt className="text-slate-400">Motivo registrado</dt><dd>{data.failure ? browserErrorName(data.failure) : "Nenhum motivo informado"}</dd></div>
        <div><dt className="text-slate-400">Última verificação da rota</dt><dd>{formatAt(data.lastVerifiedAt)}</dd></div>
        <div><dt className="text-slate-400">Última leitura recebida</dt><dd>{formatAt(data.reportedAt)}</dd></div>
        <div><dt className="text-slate-400">Registro JSON</dt><dd>{view.recordFresh ? "Atual" : "Histórico / não atual"}</dd></div>
        <div><dt className="text-slate-400">Política de rotação</dt><dd>{policy}</dd></div>
        <div><dt className="text-slate-400">Firewall IPv4/IPv6</dt><dd>{view.firewallCurrent ? "Regras de bloqueio reportadas pelo Worker" : "Regras não confirmadas"} </dd></div>
      </dl>
      <p className="mt-2 text-[10px] text-slate-400">Leitura operacional; não comprova ausência de vazamento nem altera a sessão.</p>
    </>}
  </details>;
}

function InstanceCard({
  instance, profile, hasCredential, proxyActivationPending, assignment, browserRun,
  worker, workers, groups, busy, visualColor, actionState, onAssignWorker,
  onPrepareBrowser, onRotateProxy, onLaunchBrowser, onCloseBrowser, onMoveGroup,
  onDelete, onEditInstance, onEditRoute,
}: {
  instance: { id: number; groupId: number; name: string; notes: string | null; status: "draft" | "paused" | "archived" };
  profile?: NetworkProfile;
  hasCredential: boolean;
  proxyActivationPending: boolean;
  assignment?: WorkerAssignment;
  browserRun?: BrowserRun;
  worker?: BrowserWorker;
  workers: BrowserWorker[];
  groups: { id: number; name: string; status: "active" | "archived" }[];
  busy: boolean;
  visualColor: string;
  actionState?: string;
  onAssignWorker: (instanceId: number, workerId: string) => void;
  onPrepareBrowser: (instanceId: number) => void;
  onRotateProxy: (instanceId: number) => void;
  onLaunchBrowser: (instanceId: number) => void;
  onCloseBrowser: (instanceId: number) => void;
  onMoveGroup: (instanceId: number, targetGroupId: number) => void;
  onDelete: () => void;
  onEditInstance: () => void;
  onEditRoute: () => void;
}) {
  const observedLocation = [profile?.observedCountryCode, profile?.observedCity].filter(Boolean).join(" · ");
  const isArchived = instance.status === "archived";
  const isOnline = worker?.connectionStatus === "online";
  const workerVersionOk = isWorkerVersionAtLeast(worker?.agentVersion) && worker?.componentRevisionStatus === "current";
  const canPrepare = Boolean(assignment && isOnline && workerVersionOk && hasCredential && profile?.healthStatus === "healthy" && !isArchived);
  const canLaunch = Boolean(assignment && isOnline && workerVersionOk && !isArchived && (browserRun?.state === "proxy_verified" || browserRun?.state === "closed"));
  const canClose = Boolean(assignment && isOnline && !isArchived && browserRun?.state === "browser_open");
  const canSwapProxy = Boolean(assignment && isOnline && workerVersionOk && hasCredential && !isArchived && browserRun?.state === "browser_open");
  const actionCompleted = Boolean(actionState && ((actionState.startsWith("Preparando") && (browserRun?.state === "proxy_verified" || browserRun?.state === "blocked")) || (actionState.startsWith("Abrindo") && (browserRun?.state === "browser_open" || browserRun?.state === "blocked")) || (actionState.startsWith("Encerrando") && browserRun?.state === "closed")));
  const visibleActionState = actionCompleted ? undefined : actionState;
  const instanceBusy = Boolean(visibleActionState);
  const browserState = browserRun?.state === "browser_open" ? "Browser aberto no perfil local" : browserRun?.state === "closed" ? "Browser encerrado · perfil local preservado" : browserRun?.state === "proxy_verified" ? "Perfil local pronto · proxy e proteção confirmados" : browserRun?.state === "queued" ? "Comando na fila do Worker" : browserRun?.state === "preparing" ? "Verificando proxy e proteção de vazamento" : browserRun?.state === "blocked" ? browserErrorName(browserRun?.lastErrorCategory) : "Browser ainda não preparado";
  const runtimeView = deriveH2AdsRuntimeView(browserRun?.runtimeDiagnostic, isOnline, browserRun, Date.now());
  const telemetryLabel = runtimeView.telemetryCurrent ? "Atual" : browserRun?.telemetryAt ? "Última telemetria: não atual" : "Sem dados";
  const relayLabel = describeH2AdsRuntimeStatus(browserRun?.relayStatus, runtimeView.relayCurrent, Boolean(browserRun?.telemetryAt));
  const chromeLabel = describeH2AdsRuntimeStatus(browserRun?.chromeStatus, runtimeView.chromeCurrent, Boolean(browserRun?.telemetryAt));
  const proxyLabel = describeH2AdsRuntimeStatus(browserRun?.proxyStatus, runtimeView.proxyCurrent, Boolean(browserRun?.telemetryAt));
  const historicalCheck = profile?.lastCheckMessage
    ? `Histórico · ${profile.lastCheckMessage}${profile.lastCheckedAt ? ` · ${new Date(profile.lastCheckedAt).toLocaleString("pt-BR")}` : ""}`
    : "Nenhuma validação executada.";
  const runtimeBadgeClass = (tone: "current" | "stale" | "neutral") => tone === "current"
    ? "border-emerald-400/20 bg-emerald-400/10 text-emerald-100"
    : tone === "stale"
      ? "border-amber-400/20 bg-amber-400/[0.06] text-amber-100"
      : "border-white/8 bg-black/20 text-slate-300";
  const firewallBadgeClass = runtimeView.firewallCurrent ? "border-emerald-400/20 bg-emerald-400/10 text-emerald-100" : "border-white/8 bg-black/20 text-slate-300";
  const proxyRelayBadgeClass = runtimeView.proxyRelayCurrent ? "border-emerald-400/20 bg-emerald-400/10 text-emerald-100" : "border-white/8 bg-black/20 text-slate-300";
  return <article id={`h2ads-instance-${instance.id}`} className="min-w-0 scroll-mt-6 rounded-[22px] border-2 border-black bg-[#050505] p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.08),inset_0_-1px_0_rgba(0,0,0,0.9),0_10px_24px_rgba(0,0,0,0.28)] xl:p-4" style={{ boxShadow: `inset 0 1px 0 ${visualColor}18, inset 0 -1px 0 rgba(0,0,0,0.95), 0 10px 24px rgba(0,0,0,0.28)` }}>
    <div className="flex items-start justify-between gap-2"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h5 className="max-w-full break-words rounded-lg border px-2.5 py-1 text-base font-black tracking-tight text-white" style={{ borderColor: visualColor, backgroundColor: colorBackground(visualColor) }}>{instance.name}</h5><span className="rounded-full border border-[#148CFF]/25 bg-[#148CFF]/10 px-2 py-0.5 text-[10px] font-black uppercase text-[#8CC8FF]">{statusName(instance.status)}</span></div><p className="mt-1.5 text-xs leading-5 text-slate-400">{instance.notes || "Rota individual desta instância."}</p></div><button type="button" disabled={isArchived} onClick={onEditRoute} className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#F5B800] px-2.5 py-2 text-xs font-black text-[#171003] disabled:opacity-40"><KeyRound className="h-3.5 w-3.5" />{hasCredential ? "Proxy" : "Configurar"}</button></div>
    <div className="mt-4 grid grid-cols-2 gap-3 rounded-xl border border-white/8 bg-black/20 p-3 text-xs"><div><p className="font-semibold text-slate-400">Rota</p><p className={`mt-1 font-black ${hasCredential ? "text-emerald-200" : "text-slate-400"}`}>{hasCredential ? "Vinculada" : "Não configurada"}</p></div><div><p className="font-semibold text-slate-400">Último teste</p><p className={`mt-1 font-black ${healthClass(profile?.healthStatus ?? "not_checked")}`}>{healthName(profile?.healthStatus ?? "not_checked")}</p></div>{profile?.observedIp && <div className="col-span-2 border-t border-white/8 pt-2"><p className="font-semibold text-slate-400">Resultado</p><p className="mt-1 break-words font-bold text-slate-100">IP {profile.observedIp}{observedLocation ? ` · ${observedLocation}` : ""}{profile.latencyMs !== null ? ` · ${profile.latencyMs} ms` : ""}</p></div>}</div>
    <H2AdsOrderLinkControl instanceId={instance.id} currentGroupId={instance.groupId} groups={groups} onMoveGroup={targetGroupId => onMoveGroup(instance.id, targetGroupId)} />
    <div className="mt-3 rounded-xl border border-[#148CFF]/15 bg-[#148CFF]/[0.04] p-3">
      <div className="flex items-center justify-between gap-2"><p className="text-[10px] font-black uppercase tracking-[0.12em] text-[#8CC8FF]">Worker</p>{worker && <WorkerPresence worker={worker} />}</div>
      <select disabled={busy || isArchived} value={assignment?.workerId ? String(assignment.workerId) : ""} onChange={event => onAssignWorker(instance.id, event.target.value)} className="mt-2 h-9 w-full rounded-lg border border-white/10 bg-black/20 px-2 text-xs font-bold text-slate-100 disabled:opacity-50"><option value="">{workers.length ? "Selecione um Worker" : "Cadastre um Worker"}</option>{workers.filter(item => item.status === "active").map(item => <option key={item.id} value={item.id}>{item.name} · {item.connectionStatus === "online" ? "online" : "offline"}</option>)}</select>
      <p className="mt-2 text-[10px] font-medium text-slate-400">{assignment ? `Perfil: ${assignment.profileState.replace("_", " ")} · v${assignment.profileVersion}` : "Sem Worker atribuído."}</p>
      {worker && <p className={`mt-1 text-[10px] font-bold ${workerVersionOk ? "text-emerald-200" : "text-rose-200"}`}>Worker {worker.agentVersion ?? "sem versão"} · {componentRevisionName(worker.componentRevisionStatus)}{workerVersionOk ? "" : " · atualizar para 1.4.6+"}</p>}
    </div>
    <div className="mt-3 rounded-xl border border-emerald-400/15 bg-emerald-400/[0.035] p-3">
      <p className="text-[10px] font-black uppercase tracking-[0.12em] text-emerald-200">Sessão local</p>
      <p className={`mt-1 text-xs font-semibold leading-5 ${browserRun?.state === "blocked" ? "text-rose-200" : browserRun?.state === "browser_open" ? "text-emerald-100" : "text-slate-400"}`}>{visibleActionState || browserState}{browserRun?.observedIp ? ` · IP ${browserRun.observedIp}` : ""}</p>
      {browserRun?.state === "browser_open" && <RuntimeDiagnostic data={browserRun.runtimeDiagnostic} worker={worker} />}
      <div className="mt-2 grid grid-cols-2 gap-1.5 text-[10px]">
        <p className={`rounded-md border px-2 py-1 ${runtimeBadgeClass(relayLabel.tone)}`}>Relay · {relayLabel.text}</p>
        <p className={`rounded-md border px-2 py-1 ${runtimeBadgeClass(chromeLabel.tone)}`}>Chrome · {chromeLabel.text}</p>
        <p className={`rounded-md border px-2 py-1 ${runtimeBadgeClass(proxyLabel.tone)}`}>Proxy · {proxyLabel.text}</p>
        <p className={`rounded-md border px-2 py-1 ${runtimeView.telemetryCurrent ? "border-emerald-400/20 bg-emerald-400/10 text-emerald-100" : browserRun?.telemetryAt ? "border-amber-400/20 bg-amber-400/[0.06] text-amber-200" : "border-white/8 text-slate-300"}`}>Telemetria · {telemetryLabel}</p>
        {browserRun?.lastErrorCategory && <p className="col-span-2 rounded-md border border-rose-400/20 bg-rose-400/5 px-2 py-1 text-rose-200">Erro · {browserErrorName(browserRun.lastErrorCategory)}</p>}
      </div>
      {proxyActivationPending && <p className="mt-2 rounded-md border border-amber-400/25 bg-amber-400/[0.06] px-2 py-1.5 text-[10px] font-semibold text-amber-100">Novo proxy validado. A rota atual continua ativa até a confirmação do Worker e do Chrome.</p>}
      {(browserRun?.state === "proxy_verified" || browserRun?.state === "browser_open" || browserRun?.state === "closed") && <div className="mt-2 grid grid-cols-2 gap-1.5 text-[10px] font-bold"><span className={`rounded-md border px-2 py-1 ${firewallBadgeClass}`}>{runtimeView.firewallCurrent ? "IPv4 direto bloqueado" : "IPv4 direto · não revalidado"}</span><span className={`rounded-md border px-2 py-1 ${firewallBadgeClass}`}>{runtimeView.firewallCurrent ? "IPv6 direto bloqueado" : "IPv6 direto · não revalidado"}</span><span className="rounded-md border border-white/8 bg-black/20 px-2 py-1 text-slate-300">WebRTC {runtimeView.webRtcLabel}</span><span className={`rounded-md border px-2 py-1 ${proxyRelayBadgeClass}`}>{runtimeView.proxyRelayCurrent ? "Proxy/relay confirmado" : "Proxy/relay · não revalidado"}</span></div>}
      <div className="mt-2 flex flex-wrap gap-1.5"><button type="button" disabled={instanceBusy || !canPrepare || browserRun?.state === "queued" || browserRun?.state === "preparing" || browserRun?.state === "browser_open"} onClick={() => onPrepareBrowser(instance.id)} title={browserRun?.state === "browser_open" ? "Com Chrome aberto, use Trocar proxy sem fechar" : "Preparar o perfil e validar a rota"} className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/30 bg-emerald-400/10 px-2 py-1.5 text-[11px] font-black text-emerald-100 disabled:cursor-not-allowed disabled:opacity-45"><ShieldCheck className="h-3 w-3" />Preparar</button><button type="button" disabled={instanceBusy || !canSwapProxy} onClick={() => onRotateProxy(instance.id)} className="inline-flex items-center gap-1 rounded-lg border border-cyan-400/40 bg-cyan-400/10 px-2 py-1.5 text-[11px] font-black text-cyan-200 disabled:cursor-not-allowed disabled:opacity-45" title="Trocar por proxy validado da fila mantendo o Chrome aberto"><RefreshCw className="h-3 w-3" />Trocar proxy</button><button type="button" disabled={instanceBusy || !canLaunch} onClick={() => onLaunchBrowser(instance.id)} className="inline-flex items-center gap-1 rounded-lg bg-[#F5B800] px-2 py-1.5 text-[11px] font-black text-[#171003] disabled:cursor-not-allowed disabled:opacity-45"><Play className="h-3 w-3" />Abrir</button><button type="button" disabled={instanceBusy || !canClose} onClick={() => onCloseBrowser(instance.id)} className="inline-flex items-center gap-1 rounded-lg border border-rose-400/30 bg-rose-400/10 px-2 py-1.5 text-[11px] font-black text-rose-100 disabled:cursor-not-allowed disabled:opacity-45"><Square className="h-3 w-3" />Fechar</button></div>
    </div>
    <div className="mt-3 flex items-center justify-between gap-2"><p className="min-w-0 truncate text-[10px] font-medium text-slate-400" title={historicalCheck}>{historicalCheck}</p><div className="flex shrink-0 items-center gap-2"><button type="button" onClick={onEditInstance} className="text-xs font-bold text-slate-300 hover:text-white">Editar</button><button type="button" disabled={instanceBusy || browserRun?.state === "browser_open"} onClick={onDelete} className="inline-flex items-center gap-1 text-xs font-bold text-rose-300 hover:text-rose-200 disabled:cursor-not-allowed disabled:opacity-35" title={browserRun?.state === "browser_open" ? "Encerre o browser antes de excluir" : "Excluir instância"}><Trash2 className="h-3 w-3" />Excluir</button></div></div>
  </article>;
}

function Metric({ icon: Icon, value, label, text, tone }: { icon: typeof Monitor; value: number; label: string; text: string; tone: "gold" | "blue" | "red" }) { const color = tone === "gold" ? "text-[#F5B800] bg-[#F5B800]/10 border-[#F5B800]/20" : tone === "blue" ? "text-[#66B5FF] bg-[#148CFF]/10 border-[#148CFF]/20" : "text-[#FF9C9C] bg-rose-400/10 border-rose-400/20"; return <article className="rounded-2xl border border-white/8 bg-[#10131A]/85 p-4"><div className={`grid h-10 w-10 place-items-center rounded-xl border ${color}`}><Icon className="h-5 w-5" /></div><h3 className="mt-4 text-sm font-black text-white">{value} {label}</h3><p className="mt-1.5 text-xs text-slate-400">{text}</p></article>; }
function Field({ label, className = "", children }: { label: string; className?: string; children: ReactNode }) { return <label className={`grid gap-1.5 text-xs font-bold text-slate-300 ${className}`}>{label}<span className="[&>input]:h-10 [&>input]:rounded-lg [&>input]:border [&>input]:border-white/10 [&>input]:bg-black/20 [&>input]:px-3 [&>input]:text-sm [&>input]:text-white [&>select]:h-10 [&>select]:rounded-lg [&>select]:border [&>select]:border-white/10 [&>select]:bg-black/20 [&>select]:px-3 [&>select]:text-sm [&>select]:text-white [&>textarea]:min-h-20 [&>textarea]:rounded-lg [&>textarea]:border [&>textarea]:border-white/10 [&>textarea]:bg-black/20 [&>textarea]:px-3 [&>textarea]:py-2 [&>textarea]:text-sm [&>textarea]:text-white">{children}</span></label>; }
function ActionBar({ saving, label, onCancel }: { saving: boolean; label: string; onCancel: () => void }) { return <div className="mt-5 flex gap-2"><button disabled={saving} className="rounded-lg bg-[#F5B800] px-4 py-2 text-sm font-black text-[#171003] disabled:opacity-60">{saving ? "Salvando..." : label}</button><button type="button" onClick={onCancel} className="rounded-lg border border-white/10 px-4 py-2 text-sm font-bold text-slate-300">Cancelar</button></div>; }
function EmptyState() { return <div className="grid min-h-[250px] place-items-center text-center"><div className="max-w-md"><div className="mx-auto grid h-16 w-16 place-items-center rounded-2xl border border-[#148CFF]/25 bg-[#148CFF]/10 text-[#66B5FF]"><Monitor className="h-8 w-8" /></div><h4 className="mt-5 text-lg font-black text-white">Nenhum grupo criado</h4><p className="mt-2 text-sm leading-6 text-slate-400">Crie um grupo para organizar as instâncias de rota individual.</p></div></div>; }
