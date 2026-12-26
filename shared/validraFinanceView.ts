// Monetary quantities are integer cents. The threshold is not a payout order.
export const VALIDRA_FINANCE_THRESHOLD_CENTS = 10_000;
export const VALIDRA_FINANCE_REFRESH_MS = 60_000;
export type FinanceRole = "holder" | "representative";
export type FinanceBalance =
  | { kind: "account_balance"; availableCents: number; blockedCents: number; reportedAt: string }
  | { kind: "representative_allowance"; availableCents: number; salesCents: number; sentCents: number; returnedCents: number; since: string; reportedAt: string };
export type FinancePayoutStatus = "processing" | "pending_approval" | "settled" | "rejected" | "failed" | "cancelled" | "refunded_by_recipient" | "partially_refunded_by_recipient" | "unknown";
export type FinancePayout = { id: string; status: FinancePayoutStatus; amountCents: number; feeCents: number; updatedAt: string };
export type FinanceIssue = "not_configured" | "invalid_key" | "unauthorized" | "missing_scope" | "rate_limited" | "pending" | "unavailable" | "invalid_response" | "role_mismatch";
export type FinanceReadDiagnostic = {
  stage: "identity" | "balance" | "history";
  httpStatus: number;
  code: "unauthorized" | "forbidden" | "account_not_ready" | "account_unavailable" | "account_not_enabled" | "account_limited" | "send_on_hold" | "payouts_not_enabled" | "rate_limited" | "cooldown_active" | "request_in_progress" | "temporarily_unavailable" | "internal_error" | "unknown";
  requestId: string;
};
export type FinanceSnapshot = {
  mode: "read_only";
  autoEnabled: false;
  autoRequested: boolean;
  signingSecretConfigured: boolean;
  keyFormat: FinanceKeyFormat;
  diagnostics: FinanceReadDiagnostic[];
  thresholdCents: number;
  checkedAt: string;
  role: FinanceRole | null;
  principalPermissions?: {kind:"holder"|"unavailable";observedAt:string}|{kind:"reported";names:string[];observedAt:string}|null;
  permissions: { balance: boolean; payoutRead: boolean; payoutWrite: boolean } | null;
  balance: FinanceBalance | null;
  balanceIssue: FinanceIssue | null;
  history: FinancePayout[] | null;
  historyIssue: FinanceIssue | null;
  moreHistory: boolean;
  thresholdReached: boolean;
};
export function estimateValidraReceipt(grossCents: number) {
  if (!Number.isSafeInteger(grossCents) || grossCents < 51 || grossCents > 100_000_000) return null;
  // User's tariff: 3%, or R$0.50 if higher. Never add both.
  // Estimate only; the provider's actual settlement/rounding prevails.
  const feeCents = Math.max(50, Math.round(grossCents * 3 / 100));
  return { grossCents, feeCents, netCents: grossCents - feeCents };
}

export type FinanceKeyFormat = "missing" | "client_id_only" | "client_secret_only" | "signing_secret" | "invalid_format" | "bearer_key" | "bearer_header" | "basic_header";
