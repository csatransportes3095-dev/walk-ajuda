import { createHash, createHmac } from "node:crypto";
import { z } from "zod";

/**
 * Phase 2B laboratory only. No HTTP transport, no production env reads,
 * no payout submission and no registration in the running application.
 * Contract: https://app.validrapay.com/docs/api (Pix enviado, 2026-12-24).
 */
export const PREVIEW_PATH = "/v1/payouts/preview";
export const AUTO_PAYOUT_ENABLED = false as const;
const hash = (v: string) => createHash("sha256").update(v, "utf8").digest("hex");
const idPattern = /^[0-9a-f]{64}$/;
const money = z.string().regex(/^\d{1,12}\.\d{2}$/).transform(v => Number(v.replace(".", "")));
const cents = (v: number) => Number.isSafeInteger(v) && v >= 0 && v <= 99999999999999;
export function decimalAmount(value: number): string {
  if (!cents(value) || value === 0) throw Error("invalid_amount");
  return Math.floor(value / 100) + "." + String(value % 100).padStart(2, "0");
}
export function simulationKeys(cycleId: string) {
  // The cycle must originate from a durable business event, never a polling
  // timestamp or a random retry. All attempts of one cycle use the same key.
  if (!idPattern.test(cycleId)) throw Error("invalid_cycle");
  const orderId = hash("h2-finance-payout-v1:" + cycleId);
  return { orderId, previewKey: "pvw-" + orderId, orderKey: "pay-" + orderId };
}

/** Pure serialization/signature of the documented PREVIEW request, never sent.
 * The caller must supply synthetic inputs; no authorization header is produced. */
export function preparePreviewRequest(pixKey: string, amountCents: number, idempotencyKey: string, fixtureSecret: string, unixSeconds: number) {
  if (!pixKey.trim() || pixKey !== pixKey.trim() || pixKey.length > 77 || /[\x00-\x1f\x7f]/.test(pixKey)) throw Error("invalid_destination");
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(idempotencyKey) || !/^vps_[A-Za-z0-9]{52}$/.test(fixtureSecret) ||
      !Number.isSafeInteger(unixSeconds) || unixSeconds <= 0 || unixSeconds > 999999999999) throw Error("invalid_signature_input");
  const body = JSON.stringify({ pix_key: pixKey, amount: decimalAmount(amountCents) });
  const message = [unixSeconds, "POST", PREVIEW_PATH, idempotencyKey, hash(body)].join(".");
  const digest = createHmac("sha256", fixtureSecret).update(message, "utf8").digest("hex");
  return { path: PREVIEW_PATH, method: "POST" as const, body, headers: {
    "Content-Type": "application/json",
    "Idempotency-Key": idempotencyKey,
    "Validra-Request-Signature": "t=" + unixSeconds + ",v1=" + digest,
  } };
}

const recipientText = z.string().min(1).max(200).refine(v => v.trim().length > 0 && !/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(v));
const maskedDocument = z.string().min(5).max(32).regex(/^[0-9.*\/-]+$/).refine(v => (v.match(/\*/g) || []).length >= 4);
const previewSchema = z.object({
  id: z.string().regex(/^pvw_[0-9a-f]{32}$/),
  status: z.literal("ready"),
  recipient: z.object({
    name: recipientText,
    document_masked: maskedDocument,
    institution_name: recipientText,
    ispb: z.string().regex(/^\d{8}$/),
  }),
  ownership: z.enum(["own", "third_party"]),
  new_destination: z.boolean(),
  amount: money, fee: money, total: money,
  checks: z.object({ within_limits: z.boolean(), balance_covers_fee: z.boolean().nullable(), max_sendable: money.nullable() }),
  expires_at: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/),
});

/** Decode the official response shape. A fixture is never proof of ownership. */
export function parseOfficialPreview(raw: unknown, expectedAmountCents: number, nowMs: number) {
  const result = previewSchema.safeParse(raw);
  if (!result.success) throw Error("invalid_preview");
  const p = result.data;
  const expiresMs = Date.parse(p.expires_at);
  if (!Number.isSafeInteger(nowMs) || !Number.isFinite(expiresMs) || expiresMs <= nowMs ||
      expiresMs > nowMs + 600_000 || !cents(expectedAmountCents) || expectedAmountCents === 0 ||
      p.amount !== expectedAmountCents || !cents(p.total) || p.total !== p.amount + p.fee) throw Error("invalid_preview");
  // Bind explicit confirmation to all security-relevant fields, not just a key or a name.
  const confirmationHash = hash(JSON.stringify([p.id, p.recipient.name, p.recipient.document_masked,
    p.recipient.institution_name, p.recipient.ispb, p.ownership, p.new_destination, p.amount, p.fee,
    p.total, p.checks.within_limits, p.checks.balance_covers_fee, p.checks.max_sendable, p.expires_at]));
  return { ...p, expiresMs, confirmationHash };
}

export type SimulationEvidence = {
  mode: "simulation";
  role: "holder" | "representative";
  writeScope: boolean;
  readScope: boolean;
  mandateConfirmed: boolean;
  cooldownUntilMs: number;
  checkedAtMs: number;
  availableCents: number;
  // Never infer institution balance from representative allowance. In this
  // laboratory, an independently modeled balance is required for that case.
  institutionAvailableCents: number | null;
  reserveCents: number;
  maxOrderCents: number;
};
export type SimulationPlan = {
  mode: "simulation";
  orderId: string; previewKey: string; orderKey: string;
  previewId: string; confirmationHash: string;
  amountCents: number; feeCents: number; totalCents: number;
  expiresMs: number; createdMs: number;
};
export function planSimulation(input: {
  cycleId: string; rawPreview: unknown; expectedAmountCents: number;
  confirmedPreviewHash: string | null; evidence: SimulationEvidence; nowMs: number;
}): SimulationPlan {
  const { evidence: e, nowMs: now } = input;
  const p = parseOfficialPreview(input.rawPreview, input.expectedAmountCents, now);
  const keys = simulationKeys(input.cycleId);
  if (e.mode !== "simulation" || !["holder", "representative"].includes(e.role) ||
      e.writeScope !== true || e.readScope !== true || (e.role === "representative" && e.mandateConfirmed !== true)) throw Error("authorization_missing");
  if (!Number.isSafeInteger(e.cooldownUntilMs) || e.cooldownUntilMs <= 0 || e.cooldownUntilMs > now) throw Error("cooldown");
  // A snapshot taken during the cooldown is not proof of readiness after it.
  if (!Number.isSafeInteger(e.checkedAtMs) || e.checkedAtMs < e.cooldownUntilMs ||
      e.checkedAtMs > now || now - e.checkedAtMs > 60_000) throw Error("stale_balance");
  if (!input.confirmedPreviewHash || input.confirmedPreviewHash !== p.confirmationHash) throw Error("recipient_not_confirmed");
  // Conservative initial policy: only the account holder's own destination.
  if (p.ownership !== "own") throw Error("third_party_blocked");
  // Documented per-transfer range, in addition to the official preview
  // and the stricter local limits. The actual preview fee is authoritative.
  if (p.amount < 500 || p.amount > 100_000 ||
      p.checks.within_limits !== true || p.checks.max_sendable === null || p.amount > p.checks.max_sendable) throw Error("limit_blocked");
  if (e.role === "holder" ? p.checks.balance_covers_fee !== true : p.checks.balance_covers_fee !== null) throw Error("balance_not_verified");
  if (!cents(e.availableCents) || !cents(e.reserveCents) || !cents(e.maxOrderCents) ||
      e.institutionAvailableCents === null || !cents(e.institutionAvailableCents)) throw Error("balance_not_verified");
  if (e.availableCents < 10_000 || p.amount > e.maxOrderCents ||
      p.total + e.reserveCents > Math.min(e.availableCents, e.institutionAvailableCents)) throw Error("insufficient_or_local_limit");
  return { mode: "simulation", ...keys, previewId: p.id, confirmationHash: p.confirmationHash,
    amountCents: p.amount, feeCents: p.fee, totalCents: p.total, expiresMs: p.expiresMs, createdMs: now };
}


/** A pure fixture decision for a preview response. No sleeping, fetch, secret
 * access or automatic retry. The caller must preserve the original body/key
 * and obtain a new signature timestamp for any later simulated attempt. */
export type PreviewRetryDecision =
  | { action: "ready"; preview: ReturnType<typeof parseOfficialPreview> }
  | { action: "retry_same_preview"; notBeforeMs: number }
  | { action: "review"; reason: "invalid_response" | "retry_budget" | "denied" | "idempotency_conflict" | "unrecognized" };

export function classifyPreviewFixture(input: {
  response: { status: number; body: unknown; retryAfter?: string } | null;
  expectedAmountCents: number;
  startedMs: number;
  nowMs: number;
  attempt: number;
}): PreviewRetryDecision {
  const { response, nowMs, startedMs, attempt } = input;
  const review = (reason: Extract<PreviewRetryDecision, { action: "review" }>["reason"]): PreviewRetryDecision => ({ action: "review", reason });
  // Local policy: no more than three attempts or five minutes in a preview
  // cycle. Never shorten an upstream Retry-After to fit this budget.
  if (![nowMs, startedMs, attempt].every(Number.isSafeInteger) || startedMs <= 0 ||
      nowMs < startedMs || nowMs - startedMs > 300_000 || attempt < 1 || attempt > 3) return review("retry_budget");
  if (response?.status === 201) {
    try { return { action: "ready", preview: parseOfficialPreview(response.body, input.expectedAmountCents, nowMs) }; }
    catch { return review("invalid_response"); }
  }
  const parsed = z.object({ code: z.string().max(80) }).safeParse(response?.body);
  const code = parsed.success ? parsed.data.code : null;
  const status = response?.status;
  if (status === 409 && code === "idempotency_key_reused") return review("idempotency_conflict");
  const transient = response === null ||
    (status === 409 && code === "request_in_progress") ||
    (status === 429 && code === "rate_limited") ||
    (status === 500 && code === "internal_error") ||
    (status === 503 && (code === "preview_pending" || code === "temporarily_unavailable")) ||
    status === 502 || status === 504;
  if (!transient) return review(status !== undefined && status >= 400 && status < 500 ? "denied" : "unrecognized");
  if (attempt >= 3) return review("retry_budget");
  const header = response?.retryAfter;
  if (header !== undefined && !/^\d{1,10}$/.test(header)) return review("invalid_response");
  const waitMs = Math.max(2_000 * 2 ** (attempt - 1), header === undefined ? 0 : Number(header) * 1000);
  const notBeforeMs = nowMs + waitMs;
  if (!Number.isSafeInteger(notBeforeMs) || notBeforeMs > startedMs + 300_000) return review("retry_budget");
  return { action: "retry_same_preview", notBeforeMs };
}

const payoutObservationSchema = z.object({
  id: z.string().regex(/^pay_[0-9a-f]{32}$/),
  status: z.string().max(80),
  amount: money, fee: money,
  recipient: z.object({ name: recipientText, document_masked: maskedDocument, institution_name: recipientText }),
  ownership: z.enum(["own", "third_party"]),
  end_to_end_id: z.string().nullable(),
  created_at: z.string(), updated_at: z.string(),
});

/** Classifies an official-shaped payout observation against the confirmed
 * preview in the laboratory. Never submits, releases or resends an order.
 * A simulated settlement is NOT an instruction to modify the ledger. */
export function classifyPayoutFixture(raw: unknown, expected: {
  providerId: string; amountCents: number; feeCents: number;
  recipient: { name: string; document_masked: string; institution_name: string };
  ownership: "own" | "third_party"; lastObservedMs: number; nowMs: number;
}): "pending" | "simulated_settled" | "review" {
  const parsed = payoutObservationSchema.safeParse(raw);
  if (!parsed.success) return "review";
  const p = parsed.data;
  const created = Date.parse(p.created_at), updated = Date.parse(p.updated_at);
  if (!Number.isSafeInteger(expected.nowMs) || !Number.isSafeInteger(expected.lastObservedMs) ||
      !Number.isFinite(created) || !Number.isFinite(updated) || updated < created ||
      updated < expected.lastObservedMs || updated > expected.nowMs + 5000 ||
      p.id !== expected.providerId || p.amount !== expected.amountCents || p.fee !== expected.feeCents ||
      p.ownership !== expected.ownership || p.recipient.name !== expected.recipient.name ||
      p.recipient.document_masked !== expected.recipient.document_masked ||
      p.recipient.institution_name !== expected.recipient.institution_name) return "review";
  if (p.status === "processing" || p.status === "pending_approval") return p.end_to_end_id === null ? "pending" : "review";
  if (p.status === "settled" && p.end_to_end_id && /^E[A-Za-z0-9]{31}$/.test(p.end_to_end_id)) return "simulated_settled";
  // Unknown, refunded, rejected, failed, cancelled, or malformed settlement:
  // retain review fence until an explicitly authorized reconciliation exists.
  return "review";
}
