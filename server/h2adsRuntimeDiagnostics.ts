import type { H2AdsRuntimeDiagnostic } from "../shared/h2adsRuntimeDiagnostics";

const TTL = 90_000;
const MAX_BATCH = 40;
const MAX_CACHE = 2000;
const allowedFailures = new Set([
  "session_ip_changed", "proxy_ip_changed_revalidating", "proxy_path_unverified",
  "ip_exclusivity_conflict", "ip_exclusivity_unavailable", "ip_origin_conflict",
  "proxy_auth_407", "proxy_dns_failed", "proxy_dns_timeout", "proxy_dns_temporary_failure",
  "proxy_connection_refused", "proxy_tcp_timeout", "proxy_unreachable", "proxy_tcp_failed",
  "proxy_connect_denied", "proxy_tls_failed", "proxy_request_timeout", "proxy_https_failed",
  "proxy_ip_response_invalid", "local_relay_down", "browser_proxy_unverified",
  "browser_proxy_probe_failed", "browser_probe_invalid_response", "exit_ip_mismatch",
  "route_unavailable", "proxy_unavailable", "hard_kill_switch_unavailable", "leak_protection_failed",
]);
type Sample = Omit<H2AdsRuntimeDiagnostic, "recordFresh">;
const cache = new Map<string, Sample>();
const key = (workerId: number, instanceId: number) => workerId + ":" + instanceId;
const prune = (now: number) => {
  for (const [id, value] of cache) if (now - value.reportedAt > TTL) cache.delete(id);
};
function dateValue(value: unknown, now: number): number | null {
  if (typeof value !== "string" || value.length > 40) return null;
  const at = Date.parse(value);
  return Number.isFinite(at) && at >= 946684800000 && at <= now + 60_000 ? at : null;
}
function oneOf<T extends string>(value: unknown, values: readonly T[], fallback: T): T {
  return typeof value === "string" && values.includes(value as T) ? value as T : fallback;
}

// Only accept data for assignments/open runs already checked by the server.
// No raw diagnostic object, URL, credentials, process identifiers or IPs are stored.
export function recordH2AdsDiagnosticBatch(workerId: number, input: unknown, allowedInstances: ReadonlySet<number>, now = Date.now()) {
  if (!Array.isArray(input) || input.length > MAX_BATCH) return;
  prune(now);
  for (const [id, value] of cache) if (value.workerId === workerId) cache.delete(id);
  for (const row of input) {
    if (!row || typeof row !== "object" || Array.isArray(row)) continue;
    const instanceId = row.instanceId;
    if (!Number.isSafeInteger(instanceId) || !allowedInstances.has(instanceId)) continue;
    const startedAt = dateValue(row.startedAt, now);
    const recordAt = dateValue(row.recordAt, now);
    const check = dateValue(row.lastVerifiedAt, now);
    const lastVerifiedAt = startedAt !== null && check !== null && check >= startedAt ? check : null;
    const failure = [row.killSwitchReason, row.networkFailureCategory].find(v => typeof v === "string" && allowedFailures.has(v)) ?? null;
    const sample: Sample = {
      workerId, instanceId, reportedAt: now, recordAt, startedAt, lastVerifiedAt,
      networkState: oneOf(row.networkState, ["online", "suspended", "blocked", "closed", "unknown"] as const, "unknown"),
      failure,
      browserVerification: oneOf(row.browserVerification, ["verified", "pending", "failed", "unknown"] as const, "unknown"),
      rotationPolicy: oneOf(row.rotationPolicy, ["fixed_ip", "provider_managed_rotating", "provider_managed_verified_recovery", "provider_managed_between_sessions", "between_sessions_only", "unknown"] as const, "unknown"),
      browserConfirmed: row.browserConfirmed === true,
      runnerConfirmed: row.runnerConfirmed === true,
      firewallRulesReported: typeof row.firewallRulesReported === "boolean" ? row.firewallRulesReported : null,
    };
    if (cache.size >= MAX_CACHE) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(key(workerId, instanceId), sample);
  }
}
export function getH2AdsRuntimeDiagnostic(workerId: number, instanceId: number, now = Date.now()): H2AdsRuntimeDiagnostic | null {
  const value = cache.get(key(workerId, instanceId));
  if (!value) return null;
  if (now - value.reportedAt > TTL) { cache.delete(key(workerId, instanceId)); return null; }
  const recordFresh = value.recordAt !== null && value.startedAt !== null &&
    value.recordAt >= value.startedAt && now - value.recordAt <= TTL && value.recordAt <= now + 60_000;
  return { ...value, recordFresh };
}
