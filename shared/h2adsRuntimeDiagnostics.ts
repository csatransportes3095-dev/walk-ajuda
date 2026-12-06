// Read-only telemetry. These fields are observations, not security guarantees.
export type H2AdsRuntimeDiagnostic = {
  instanceId: number;
  workerId: number;
  reportedAt: number;
  recordAt: number | null;
  startedAt: number | null;
  lastVerifiedAt: number | null;
  networkState: "online" | "suspended" | "blocked" | "closed" | "unknown";
  failure: string | null;
  browserVerification: "verified" | "pending" | "failed" | "unknown";
  rotationPolicy: "fixed_ip" | "provider_managed_rotating" | "provider_managed_verified_recovery" | "provider_managed_between_sessions" | "between_sessions_only" | "unknown";
  browserConfirmed: boolean;
  runnerConfirmed: boolean;
  firewallRulesReported: boolean | null;
  recordFresh: boolean;
};
