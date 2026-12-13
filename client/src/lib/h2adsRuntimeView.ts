import type { H2AdsRuntimeDiagnostic } from "@shared/h2adsRuntimeDiagnostics";

export const H2ADS_RUNTIME_HEARTBEAT_MAX_AGE_MS = 90_000;
export const H2ADS_RUNTIME_TELEMETRY_MAX_AGE_MS = 45_000;

export type H2AdsRuntimeWorkerLike = {
  connectionStatus?: string | null;
};

export type H2AdsRuntimeRunLike = {
  state?: string | null;
  relayStatus?: string | null;
  chromeStatus?: string | null;
  proxyStatus?: string | null;
  telemetryAt?: Date | number | string | null;
};

export type H2AdsRuntimeStatusTone = "current" | "stale" | "neutral";

export type H2AdsRuntimeStatusLabel = {
  text: string;
  tone: H2AdsRuntimeStatusTone;
  current: boolean;
};

export type H2AdsRuntimeView = {
  diagnosticPresent: boolean;
  heartbeatFresh: boolean;
  recordFresh: boolean;
  processOwnershipAvailable: boolean;
  browserProcessConfirmed: boolean;
  runnerProcessConfirmed: boolean;
  lastVerifiedRecent: boolean;
  healthyReported: boolean;
  telemetryCurrent: boolean;
  relayCurrent: boolean;
  chromeCurrent: boolean;
  proxyCurrent: boolean;
  firewallCurrent: boolean;
  runtimeBrowserVerifiedRecent: boolean;
  proxyRelayCurrent: boolean;
  webRtcCurrent: false;
  webRtcLabel: "configurado · não revalidado";
};

const asTimestamp = (value: unknown): number | null => {
  const timestamp = value instanceof Date
    ? value.getTime()
    : typeof value === "number"
      ? value
      : typeof value === "string"
        ? Date.parse(value)
        : NaN;
  return Number.isFinite(timestamp) ? timestamp : null;
};

/** A future reading is never current evidence. */
export const isH2AdsFreshTimestamp = (
  value: unknown,
  maxAgeMs: number,
  now = Date.now(),
): boolean => {
  const timestamp = asTimestamp(value);
  if (timestamp === null || !Number.isFinite(now) || timestamp > now) return false;
  return now - timestamp <= maxAgeMs;
};

export const isH2AdsDiagnosticHeartbeatFresh = (
  diagnostic: Pick<H2AdsRuntimeDiagnostic, "reportedAt"> | null | undefined,
  workerOnline: boolean,
  now = Date.now(),
): boolean => Boolean(
  workerOnline && diagnostic && isH2AdsFreshTimestamp(
    diagnostic.reportedAt,
    H2ADS_RUNTIME_HEARTBEAT_MAX_AGE_MS,
    now,
  ),
);

export const isH2AdsRuntimeTelemetryCurrent = (
  run: H2AdsRuntimeRunLike | null | undefined,
  workerOnline: boolean,
  now = Date.now(),
): boolean => Boolean(
  workerOnline && run?.state === "browser_open" && isH2AdsFreshTimestamp(
    run.telemetryAt,
    H2ADS_RUNTIME_TELEMETRY_MAX_AGE_MS,
    now,
  ),
);

const statusText: Record<string, string> = {
  online: "Ativo",
  offline: "Offline",
  suspended: "Suspenso",
  unknown: "Não informado",
  starting: "Iniciando",
  open: "Aberto",
  closed: "Fechado",
  failed: "Falhou",
  verified: "Confirmado",
  unverified: "Não confirmado",
  blocked: "Bloqueado",
};

/**
 * Statuses from an old heartbeat remain visible as historical context, never
 * as a current green claim. Missing telemetry is deliberately neutral.
 */
export const describeH2AdsRuntimeStatus = (
  status: unknown,
  current: boolean,
  hasTelemetry = true,
): H2AdsRuntimeStatusLabel => {
  const text = typeof status === "string" && statusText[status]
    ? statusText[status]
    : "Não informado";
  if (current) return { text, tone: "current", current: true };
  if (!hasTelemetry || status === undefined || status === null) {
    return { text: "Sem telemetria atual", tone: "neutral", current: false };
  }
  return { text: `Último estado: ${text}`, tone: "stale", current: false };
};

export function deriveH2AdsRuntimeView(
  diagnostic: H2AdsRuntimeDiagnostic | null | undefined,
  workerOnline: boolean,
  run: H2AdsRuntimeRunLike | null | undefined,
  now = Date.now(),
): H2AdsRuntimeView {
  const heartbeatFresh = isH2AdsDiagnosticHeartbeatFresh(diagnostic, workerOnline, now);
  const recordFresh = diagnostic?.recordFresh === true;
  const processOwnershipAvailable = heartbeatFresh && Boolean(diagnostic);
  const browserProcessConfirmed = processOwnershipAvailable && diagnostic?.browserConfirmed === true;
  const runnerProcessConfirmed = processOwnershipAvailable && diagnostic?.runnerConfirmed === true;
  const lastVerifiedRecent = isH2AdsFreshTimestamp(
    diagnostic?.lastVerifiedAt,
    H2ADS_RUNTIME_HEARTBEAT_MAX_AGE_MS,
    now,
  );
  const runtimeBrowserVerifiedRecent = Boolean(
    heartbeatFresh &&
    recordFresh &&
    lastVerifiedRecent &&
    browserProcessConfirmed &&
    runnerProcessConfirmed &&
    diagnostic?.networkState === "online" &&
    diagnostic?.failure == null &&
    diagnostic?.browserVerification === "verified",
  );
  const healthyReported = runtimeBrowserVerifiedRecent && diagnostic?.firewallRulesReported === true;
  const telemetryCurrent = isH2AdsRuntimeTelemetryCurrent(run, workerOnline, now);
  const relayCurrent = telemetryCurrent && run?.relayStatus === "online";
  const chromeCurrent = telemetryCurrent && run?.chromeStatus === "open";
  const proxyCurrent = telemetryCurrent && runtimeBrowserVerifiedRecent && run?.proxyStatus === "verified";
  const firewallCurrent = heartbeatFresh && diagnostic?.firewallRulesReported === true;

  return {
    diagnosticPresent: Boolean(diagnostic),
    heartbeatFresh,
    recordFresh,
    processOwnershipAvailable,
    browserProcessConfirmed,
    runnerProcessConfirmed,
    lastVerifiedRecent,
    healthyReported,
    telemetryCurrent,
    relayCurrent,
    chromeCurrent,
    proxyCurrent,
    firewallCurrent,
    runtimeBrowserVerifiedRecent,
    proxyRelayCurrent: Boolean(
      telemetryCurrent &&
      relayCurrent &&
      chromeCurrent &&
      proxyCurrent &&
      runtimeBrowserVerifiedRecent,
    ),
    webRtcCurrent: false,
    webRtcLabel: "configurado · não revalidado",
  };
}

export const getH2AdsRuntimeView = deriveH2AdsRuntimeView;
export const resolveH2AdsRuntimeView = deriveH2AdsRuntimeView;
