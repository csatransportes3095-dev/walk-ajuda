import { z } from "zod";
import { randomUUID } from "node:crypto";
import { VALIDRA_FINANCE_THRESHOLD_CENTS, VALIDRA_FINANCE_REFRESH_MS, type FinanceBalance, type FinanceReadDiagnostic, type FinanceKeyFormat, type FinanceIssue, type FinancePayout, type FinancePayoutStatus, type FinanceSnapshot } from "../shared/validraFinanceView";

// Deliberately separate from ValidraPayClient. No POST/preview/signing or
// fallback to the current checkout key; no actual transfer path exists here.
const API = "https://app.validrapay.com/v1";
const money = z.string().regex(/^\d{1,12}\.\d{2}$/).transform(v => Number(v.replace(".", "")));
const time = z.string().max(40).refine(v => /^\d{4}-\d{2}-\d{2}T/.test(v) && Number.isFinite(Date.parse(v)));
const meSchema = z.object({
  environment: z.literal("production"),
  api_key: z.object({ scopes: z.array(z.string()) }),
  principal: z.object({ role: z.enum(["holder", "representative"]), permissions: z.unknown().optional() }),
});
// The provider documents an array of active permission identifiers, but not a
// specific mandate identifier. Do not infer a mandate from any returned name.
const principalPermissionNames=z.array(z.string().max(48).regex(/^[a-z][a-z0-9]*(?:_[a-z0-9]+){1,5}$/).refine(v=>! /^(vpk|vps|vpw|pay|pvw|cli|req)_/.test(v))).max(32);
const balanceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("account_balance"), status: z.literal("ready"), available: money, blocked: money, read_at: time, source: z.literal("institution") }),
  z.object({ kind: z.literal("representative_allowance"), available_to_send: money, sales_total: money, sent_total: money, recipient_returned_total: money, since: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), computed_at: time }),
]);
const payoutSchema = z.object({
  id: z.string().regex(/^pay_[0-9a-f]{32}$/),
  status: z.string().max(80), amount: money, fee: money,
  updated_at: time, end_to_end_id: z.string().nullable().optional(),
});
const historySchema = z.object({ items: z.array(payoutSchema).max(20), next_cursor: z.string().nullable() });
const statuses = new Set<string>(["processing","pending_approval","settled","rejected","failed","cancelled","refunded_by_recipient","partially_refunded_by_recipient"]);
type ReadPath = "/me" | "/balance" | "/payouts?limit=20";
const stages: Record<ReadPath, FinanceReadDiagnostic["stage"]> = {"/me":"identity","/balance":"balance","/payouts?limit=20":"history"};
const knownErrorCodes = new Set<string>(["unauthorized","forbidden","account_not_ready","account_unavailable","account_not_enabled","account_limited","send_on_hold","payouts_not_enabled","rate_limited","cooldown_active","request_in_progress","temporarily_unavailable","internal_error"]);

/** Keep the configured authentication scheme. No fallback attempts, no secret
 * values in the response, no second Authorization header. */
function authorizationValue(key: string, format: FinanceKeyFormat) {
  if (format !== "basic_header") return "Bearer " + key;
  const at = key.lastIndexOf("_");
  return "Basic " + Buffer.from(key.slice(0, at) + ":" + key.slice(at + 1), "utf8").toString("base64");
}

async function readDiagnostic(response: Response, path: ReadPath, sentId: string): Promise<FinanceReadDiagnostic> {
  let code: FinanceReadDiagnostic["code"] = "unknown";
  try {
    const parsed = z.object({code:z.string()}).safeParse(await response.json());
    if (parsed.success && knownErrorCodes.has(parsed.data.code)) code = parsed.data.code as FinanceReadDiagnostic["code"];
  } catch { /* Never return raw bodies or upstream error messages. */ }
  const receivedId = response.headers.get("X-Request-Id");
  // Only our generated reference or the provider's documented req_ format.
  const requestId = receivedId === sentId || (receivedId && /^req_[0-9a-f]{32}$/.test(receivedId)) ? receivedId : sentId;
  return {stage:stages[path],httpStatus:response.status,code,requestId};
}
class FinanceReadError extends Error {
  constructor(readonly issue: FinanceIssue, readonly retryMs = 0) { super(issue); }
}
function issueOf(error: unknown): FinanceIssue {
  return error instanceof FinanceReadError ? error.issue : "unavailable";
}
function retryAfterMs(header: string | null, now: number) {
  if (!header) return 0;
  const ms = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - now;
  return Number.isFinite(ms) ? Math.max(0, ms) : 0;
}
function parse<T>(schema: z.ZodType<T>, raw: unknown): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new FinanceReadError("invalid_response");
  return parsed.data;
}

/** Recognize the official credential representations only. Normalize copy/paste
 * whitespace around a value (and ASCII wrapping inside a copied token).
 * Never expose the token, decoded bytes or any substring in diagnostics. */
const fullKeyPattern = /^vpk_live_[A-Za-z0-9]{26}_[A-Z2-7]{52}$/;
export function parseFinanceCredential(raw: string | undefined): { key: string | null; format: FinanceKeyFormat } {
  const invalid = (format: FinanceKeyFormat = "invalid_format") => ({ key: null, format });
  if (!raw || !raw.trim()) return invalid("missing");
  if (raw.length > 512 || /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/.test(raw)) return invalid();
  const value = raw.trim().replace(/^Authorization:[ \t]*/i, "");
  const bearer = /^Bearer[ \t]+([\s\S]+)$/i.exec(value);
  const basic = /^Basic[ \t]+([\s\S]+)$/i.exec(value);
  const compact = (s: string) => s.replace(/[ \t\r\n]/g, "");
  if (basic) {
    const encoded = compact(basic[1]);
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) || encoded.length % 4 !== 0) return invalid();
    const bytes = Buffer.from(encoded, "base64");
    if (bytes.toString("base64") !== encoded) return invalid();
    const decoded = bytes.toString("utf8");
    const parts = /^(vpk_live_[A-Za-z0-9]{26}):([A-Z2-7]{52})$/.exec(decoded);
    return parts ? { key: parts[1] + "_" + parts[2], format: "basic_header" } : invalid();
  }
  const token = compact(bearer ? bearer[1] : value);
  if (fullKeyPattern.test(token)) return { key: token, format: bearer ? "bearer_header" : "bearer_key" };
  if (/^vpk_live_[A-Za-z0-9]{26}$/.test(token)) return invalid("client_id_only");
  if (/^[A-Z2-7]{52}$/.test(token)) return invalid("client_secret_only");
  if (/^vps_[A-Za-z0-9]{52}$/.test(token)) return invalid("signing_secret");
  return invalid();
}

export function createValidraFinanceReader(env: NodeJS.ProcessEnv = process.env, transport: typeof fetch = fetch, now: () => number = Date.now) {
  let cached: FinanceSnapshot | null = null;
  let cachedUntil = 0;
  let inFlight: Promise<FinanceSnapshot> | null = null;
  let lastConfig: string | undefined;
  let generation = 0;
  async function load(credential: ReturnType<typeof parseFinanceCredential>, autoRequested: boolean, signingSecretConfigured: boolean): Promise<{snapshot: FinanceSnapshot; waitMs: number}> {
    const key = credential.key;
    const snapshot: FinanceSnapshot = {
      mode: "read_only", autoEnabled: false, autoRequested, signingSecretConfigured, keyFormat: credential.format, diagnostics: [],
      thresholdCents: VALIDRA_FINANCE_THRESHOLD_CENTS, checkedAt: new Date(now()).toISOString(),
      role: null, permissions: null, principalPermissions: null, balance: null, balanceIssue: null,
      history: null, historyIssue: null, moreHistory: false, thresholdReached: false,
    };
    let waitMs = VALIDRA_FINANCE_REFRESH_MS;
    const mark = (error: unknown) => {
      if (error instanceof FinanceReadError) waitMs = Math.max(waitMs, error.retryMs);
      return issueOf(error);
    };
    // No raw provider bodies, key identifiers, recipient data or credentials
    // are returned to the browser or written into logs.
    async function get(path: ReadPath): Promise<unknown> {
      if (!key) throw new FinanceReadError("invalid_key");
      const requestId = "h2finance-" + randomUUID().replace(/-/g, "");
      let response: Response;
      try {
        response = await transport(API + path, {
          method: "GET", headers: { Authorization: authorizationValue(key, credential.format), Accept: "application/json", "X-Request-Id": requestId },
          cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10_000),
        });
      } catch { throw new FinanceReadError("unavailable"); }
      const retry = retryAfterMs(response.headers.get("Retry-After"), now());
      if (!response.ok) snapshot.diagnostics.push(await readDiagnostic(response, path, requestId));
      if (response.status === 202) throw new FinanceReadError("pending", retry);
      if (response.status === 429) throw new FinanceReadError("rate_limited", retry);
      if (response.status === 401 || response.status === 403) throw new FinanceReadError("unauthorized", retry);
      if (!response.ok) throw new FinanceReadError("unavailable", retry);
      try { return await response.json(); } catch { throw new FinanceReadError("invalid_response"); }
    }
    try {
      if (!key) throw new FinanceReadError(credential.format === "missing" ? "not_configured" : "invalid_key");
      const me = parse(meSchema, await get("/me"));
      snapshot.role = me.principal.role;
      const observedAt=new Date(now()).toISOString();
      const reported=principalPermissionNames.safeParse(me.principal.permissions);
      snapshot.principalPermissions=me.principal.role==="holder"&&me.principal.permissions===null?{kind:"holder",observedAt}:me.principal.role==="representative"&&reported.success?{kind:"reported",names:[...new Set(reported.data)].sort(),observedAt}:{kind:"unavailable",observedAt};
      const scopes = me.api_key.scopes;
      snapshot.permissions = { balance: scopes.includes("balance:read"), payoutRead: scopes.includes("withdrawals:read"), payoutWrite: scopes.includes("withdrawals:write") };
      await Promise.all([
        (async () => {
          try {
            if (!snapshot.permissions!.balance) throw new FinanceReadError("missing_scope");
            const b = parse(balanceSchema, await get("/balance"));
            let balance: FinanceBalance;
            if (b.kind === "account_balance" && me.principal.role === "holder") {
              balance = { kind: b.kind, availableCents: b.available, blockedCents: b.blocked, reportedAt: b.read_at };
            } else if (b.kind === "representative_allowance" && me.principal.role === "representative") {
              balance = { kind: b.kind, availableCents: b.available_to_send, salesCents: b.sales_total, sentCents: b.sent_total, returnedCents: b.recipient_returned_total, since: b.since, reportedAt: b.computed_at };
            } else throw new FinanceReadError("role_mismatch");
            // A stale or future upstream reading must not mark the threshold as reached.
            const age = now() - Date.parse(balance.reportedAt);
            if (age < -5_000 || age > 120_000) throw new FinanceReadError("unavailable");
            snapshot.balance = balance;
            snapshot.thresholdReached = balance.availableCents >= snapshot.thresholdCents;
          } catch (error) { snapshot.balanceIssue = mark(error); }
        })(),
        (async () => {
          try {
            if (!snapshot.permissions!.payoutRead) throw new FinanceReadError("missing_scope");
            const page = parse(historySchema, await get("/payouts?limit=20"));
            snapshot.history = page.items.map((p): FinancePayout => ({
              id: p.id, amountCents: p.amount, feeCents: p.fee, updatedAt: p.updated_at,
              status: (statuses.has(p.status) && (p.status !== "settled" || Boolean(p.end_to_end_id))) ? p.status as FinancePayoutStatus : "unknown",
            }));
            snapshot.moreHistory = page.next_cursor !== null;
          } catch (error) { snapshot.historyIssue = mark(error); }
        })(),
      ]);
    } catch (error) {
      snapshot.balanceIssue = snapshot.historyIssue = mark(error);
    }
    snapshot.checkedAt = new Date(now()).toISOString();
    return { snapshot, waitMs };
  }
  return async function snapshot(): Promise<FinanceSnapshot> {
    const raw = env.VALIDRA_FINANCE_API_KEY;
    const credential = parseFinanceCredential(raw);
    const autoRequested = env.VALIDRA_FINANCE_AUTO_ENABLED === "true";
    // Presence/shape only. The signing secret is not used in this phase.
    const signingSecretConfigured = /^vps_[A-Za-z0-9]{52}$/.test(env.VALIDRA_FINANCE_SIGNING_SECRET || "");
    const config = JSON.stringify([raw, autoRequested, signingSecretConfigured]);
    if (lastConfig !== config) {
      lastConfig = config; generation++; cached = null; cachedUntil = 0; inFlight = null;
    }
    if (cached && now() < cachedUntil) {
      const identityAge=now()-Date.parse(cached.principalPermissions?.observedAt??"");
      const view=Number.isFinite(identityAge)&&identityAge>=-5000&&identityAge<=120000?cached:{...cached,principalPermissions:null};
      // A longer Retry-After from history must never keep an old balance
      // marked eligible. A failed provider read is not a balance of zero.
      if (cached.balance && now() - Date.parse(cached.balance.reportedAt) > 120_000) {
        return { ...view, balance: null, balanceIssue: "unavailable", thresholdReached: false };
      }
      return view;
    }
    if (inFlight) return inFlight;
    const current = generation;
    const pending = load(credential, autoRequested, signingSecretConfigured).then(({snapshot, waitMs}) => {
      if (current === generation) { cached = snapshot; cachedUntil = now() + waitMs; }
      return snapshot;
    }).finally(() => { if (current === generation) inFlight = null; });
    inFlight = pending;
    return pending;
  };
}
