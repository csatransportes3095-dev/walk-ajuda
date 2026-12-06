import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { Express, Request, Response, RequestHandler } from "express";
import { Router } from "express";
import { parse } from "cookie";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, getSetting } from "./db";
import { parseMaintenanceManifest, isMaintenanceManifestActiveForPath } from "../shared/maintenanceManifest";
import { isAdminJwtValid } from "./_core/trpc";
import { isSystemRestoreLocked } from "./backupRestoreService";
import { registerChassiCoreCatalog } from "./chassiCoreCatalog";
import type { ChassiCorePaymentRuntime } from "./chassiCorePayments";

const SESSION = "chassicore_session";
const API_PATH = "/api/chassicore";
const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const RESET_MS = 30 * 60 * 1000;
const derive = promisify(scrypt);
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const randomToken = () => randomBytes(32).toString("hex");
const phoneSchema = z.string().min(10).max(32).transform(value => value.replace(/\D/g, "")).transform(value => value.length >= 12 && value.startsWith("55") ? value.slice(2) : value).refine(value => /^[1-9]\d{9,10}$/.test(value));
const passwordSchema = z.string().min(8).max(128).refine(value => Buffer.byteLength(value, "utf8") <= 128);
const credentials = z.object({ phone: phoneSchema, password: passwordSchema }).strict();
const tokenSchema = z.string().regex(/^[a-f0-9]{64}$/);
const idSchema = z.string().regex(/^[1-9]\d{0,9}$/).transform(Number);
const cookieOptions = { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict" as const, path: API_PATH };
const dummySalt = randomBytes(16);
async function passwordHash(password: string) {
  const salt = randomBytes(16);
  const key = await derive(password, salt, 64) as Buffer;
  return salt.toString("hex") + ":" + key.toString("hex");
}
async function passwordMatches(password: string, stored: string | undefined) {
  const valid = typeof stored === "string" && /^[a-f0-9]{32}:[a-f0-9]{128}$/.test(stored);
  const salt = valid ? Buffer.from(stored!.slice(0, 32), "hex") : dummySalt;
  const expected = valid ? Buffer.from(stored!.slice(33), "hex") : Buffer.alloc(64);
  const actual = await derive(password, salt, 64) as Buffer;
  return timingSafeEqual(expected, actual) && valid;
}

let schemaReady: Promise<void> | undefined;
async function storage() {
  const db = await getDb();
  if (!db) throw new Error("CHASSICORE_DB_UNAVAILABLE");
  if (!schemaReady) {
    schemaReady = (async () => {
      await db.execute(sql`CREATE TABLE IF NOT EXISTS chassicore_accounts (
        id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        phone VARCHAR(11) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
        password_hash VARCHAR(161) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        blocked TINYINT UNSIGNED NOT NULL DEFAULT 0,
        session_version INT UNSIGNED NOT NULL DEFAULT 1,
        reset_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
        reset_expires_ms BIGINT UNSIGNED NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS chassicore_sessions (
        token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
        account_id INT UNSIGNED NOT NULL,
        session_version INT UNSIGNED NOT NULL,
        expires_ms BIGINT UNSIGNED NOT NULL,
        INDEX idx_chassicore_session_expiry(expires_ms),
        INDEX idx_chassicore_session_account(account_id),
        FOREIGN KEY(account_id) REFERENCES chassicore_accounts(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
    })().catch(error => { schemaReady = undefined; throw error; });
  }
  await schemaReady;
  return db;
}
type Db = Awaited<ReturnType<typeof storage>>;
type Account = { id: number; phone: string; blocked: number; password_hash: string; session_version: number };
function first<T>(result: unknown): T | undefined {
  return (result as [T[]])[0]?.[0];
}
function affected(result: unknown) { return Number((result as [{ affectedRows?: number }])[0]?.affectedRows || 0); }
function sessionToken(req: Request) {
  const result = tokenSchema.safeParse(parse(req.headers.cookie || "")[SESSION]);
  return result.success ? result.data : null;
}
async function createSession(db: Db, res: Response, accountId: number, version: number) {
  const token = randomToken();
  await db.execute(sql`DELETE FROM chassicore_sessions WHERE expires_ms <= ${Date.now()} LIMIT 100`);
  await db.execute(sql`INSERT INTO chassicore_sessions(token_hash,account_id,session_version,expires_ms)
    VALUES(${hashToken(token)},${accountId},${version},${Date.now() + SESSION_MS})`);
  res.cookie(SESSION, token, { ...cookieOptions, maxAge: SESSION_MS });
}
async function accountForSession(db: Db, req: Request) {
  const token = sessionToken(req);
  if (!token) return undefined;
  return first<{ id: number; phone: string }>(await db.execute(sql`SELECT a.id,a.phone
    FROM chassicore_sessions s JOIN chassicore_accounts a ON a.id=s.account_id
    WHERE s.token_hash=${hashToken(token)} AND s.expires_ms>${Date.now()}
      AND a.blocked=0 AND a.session_version=s.session_version LIMIT 1`));
}

// Scoped throttles: no general H2 authentication is changed. These are per process.
const attempts = new Map<string, { count: number; until: number }>();
function permitted(key: string, limit: number, windowMs: number) {
  const now = Date.now();
  let item = attempts.get(key);
  if (!item || item.until <= now) {
    if (attempts.size >= 10000) {
      for (const [id, entry] of attempts) if (entry.until <= now) attempts.delete(id);
      if (attempts.size >= 10000) return false;
    }
    item = { count: 0, until: now + windowMs };
    attempts.set(key, item);
  }
  item.count++;
  return item.count <= limit;
}
function limitAuth(req: Request, res: Response, phone: string) {
  const ip = req.ip || req.socket.remoteAddress || "unknown";
  if (!permitted("global", 120, 60000) || !permitted("ip:" + ip, 40, 60000) || !permitted("phone:" + phone, 8, 600000)) {
    res.status(429).json({ error: "Muitas tentativas. Tente novamente mais tarde." });
    return false;
  }
  return true;
}
function fail(res: Response, status: number, error: string) { res.status(status).json({ error }); }
function safeChassiCoreErrorCode(error: unknown) {
  let current: unknown = error;
  for (let depth = 0; depth < 3 && typeof current === "object" && current !== null; depth++) {
    const candidate = current as { code?: unknown; message?: unknown; cause?: unknown };
    if (typeof candidate.code === "string" && /^[A-Za-z0-9_]{1,64}$/.test(candidate.code)) return candidate.code;
    if (typeof candidate.message === "string" && /^[a-z0-9_]{1,64}$/.test(candidate.message)) return candidate.message;
    current = candidate.cause;
  }
  return "request_failed";
}
function handle(fn: (req: Request, res: Response) => Promise<void>): RequestHandler {
  return (req, res) => { void fn(req, res).catch(error => {
    console.error("[ChassiCore] Request failed", { method: req.method, path: req.path, code: safeChassiCoreErrorCode(error) });
    if (!res.headersSent) fail(res, 503, "ChassiCore temporariamente indisponível.");
  }); };
}
const adminOnly: RequestHandler = (req, res, next) => {
  if (!isAdminJwtValid(req)) { fail(res, 403, "Acesso administrativo necessário."); return; }
  next();
};

export function registerChassiCoreAccounts(app: Express, paymentRuntime?: ChassiCorePaymentRuntime) {
  const routes = Router();
  routes.use((req, res, next) => {
    res.set("Cache-Control", "private, no-store, max-age=0");
    if (req.method !== "GET" && req.method !== "HEAD") {
      const origin = req.get("origin");
      const host = req.get("host");
      let originOk = !origin;
      try { if (origin) { const parsed = new URL(origin); originOk = parsed.host === host && (process.env.NODE_ENV !== "production" || parsed.protocol === "https:"); } } catch { originOk = false; }
      if (!originOk || req.get("x-chassicore-request") !== "1" || !req.is("application/json")) {
        fail(res, 403, "Solicitação não autorizada."); return;
      }
      if (isSystemRestoreLocked()) { fail(res, 409, "Sistema temporariamente indisponível para alterações."); return; }
    }
    next();
  });
  // The same site gateway still runs before this router. The standalone page
  // checks the existing maintenance manifest and admin session independently.
  routes.get("/access", handle(async (req, res) => {
    if (!await getDb()) return fail(res, 503, "Serviço temporariamente indisponível.");
    const config = parseMaintenanceManifest(await getSetting("maintenance_manifest"));
    const maintenance = isMaintenanceManifestActiveForPath(config, "/chassicore");
    res.json({ maintenance, title: config.title, message: config.message });
  }));
  routes.get("/admin/access", adminOnly, (_req, res) => { res.json({ authorized: true }); });
  routes.post("/register", handle(async (req, res) => {
    const input = credentials.safeParse(req.body);
    if (!input.success) return fail(res, 400, "Informe telefone válido e senha de no mínimo 8 caracteres.");
    const { phone, password } = input.data;
    if (!limitAuth(req, res, phone)) return;
    const db = await storage();
    const hash = await passwordHash(password);
    try {
      await db.execute(sql`INSERT INTO chassicore_accounts(phone,password_hash) VALUES(${phone},${hash})`);
    } catch (error: unknown) {
      const e = error as { code?: string; cause?: { code?: string } };
      if (e.code === "ER_DUP_ENTRY" || e.cause?.code === "ER_DUP_ENTRY") {
        return fail(res, 409, "Não foi possível cadastrar. Entre ou procure o ADM.");
      }
      throw error;
    }
    res.status(201).json({ success: true });
  }));
  routes.post("/login", handle(async (req, res) => {
    const input = credentials.safeParse(req.body);
    if (!input.success) return fail(res, 400, "Telefone ou senha inválidos.");
    const { phone, password } = input.data;
    if (!limitAuth(req, res, phone)) return;
    const db = await storage();
    const account = first<Account>(await db.execute(sql`SELECT id,phone,password_hash,blocked,session_version
      FROM chassicore_accounts WHERE phone=${phone} LIMIT 1`));
    const valid = await passwordMatches(password, account?.password_hash);
    if (!account || !valid || Number(account.blocked)) return fail(res, 401, "Telefone ou senha inválidos, ou conta bloqueada.");
    await createSession(db, res, account.id, account.session_version);
    res.json({ phone: account.phone });
  }));
  routes.get("/session", handle(async (req, res) => {
    const db = await storage();
    const account = await accountForSession(db, req);
    res.json({ phone: account?.phone || null });
  }));
  routes.post("/logout", handle(async (req, res) => {
    const token = sessionToken(req);
    if (token) {
      const db = await storage();
      await db.execute(sql`DELETE FROM chassicore_sessions WHERE token_hash=${hashToken(token)}`);
    }
    res.clearCookie(SESSION, cookieOptions);
    res.json({ success: true });
  }));
  routes.post("/reset", handle(async (req, res) => {
    const input = z.object({ phone: phoneSchema, token: tokenSchema, password: passwordSchema }).strict().safeParse(req.body);
    if (!input.success) return fail(res, 400, "Dados de redefinição inválidos.");
    const { phone, token, password } = input.data;
    if (!limitAuth(req, res, phone)) return;
    const db = await storage();
    const hash = await passwordHash(password);
    const result = await db.execute(sql`UPDATE chassicore_accounts SET password_hash=${hash},reset_hash=NULL,
      reset_expires_ms=NULL,session_version=session_version+1 WHERE phone=${phone} AND blocked=0
      AND reset_hash=${hashToken(token)} AND reset_expires_ms>${Date.now()}`);
    if (affected(result) !== 1) return fail(res, 400, "Código inválido ou expirado. Solicite outro ao ADM.");
    res.clearCookie(SESSION, cookieOptions);
    res.json({ success: true });
  }));
  routes.get("/admin/accounts", adminOnly, handle(async (req, res) => {
    const query = z.object({ phone: z.string().max(32).optional(), after: z.coerce.number().int().min(0).max(4294967295).optional() }).safeParse(req.query);
    if (!query.success) return fail(res, 400, "Filtro inválido.");
    const filter = (query.data.phone || "").replace(/\D/g, "");
    const after = query.data.after || 0;
    const db = await storage();
    const [rows] = await db.execute(sql`SELECT id,phone,blocked,created_at FROM chassicore_accounts
      WHERE id>${after} AND phone LIKE ${"%" + filter + "%"} ORDER BY id LIMIT 51`);
    const accounts = rows as unknown as Array<{ id: number; phone: string; blocked: number; created_at: unknown }>;
    res.json({ accounts: accounts.slice(0,50), next: accounts.length > 50 ? accounts[49].id : null });
  }));
  routes.post("/admin/accounts/:id/reset", adminOnly, handle(async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) return fail(res, 400, "Cliente inválido.");
    const db = await storage();
    const token = randomToken();
    const result = await db.execute(sql`UPDATE chassicore_accounts SET reset_hash=${hashToken(token)},
      reset_expires_ms=${Date.now() + RESET_MS},session_version=session_version+1 WHERE id=${id.data} AND blocked=0`);
    if (affected(result) !== 1) return fail(res, 404, "Cliente não encontrado ou bloqueado.");
    res.json({ token, expiresMinutes: 30 });
  }));
  routes.post("/admin/accounts/:id/block", adminOnly, handle(async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    const data = z.object({ blocked: z.boolean() }).strict().safeParse(req.body);
    if (!id.success || !data.success) return fail(res, 400, "Dados inválidos.");
    const db = await storage();
    const result = await db.execute(sql`UPDATE chassicore_accounts SET blocked=${data.data.blocked ? 1 : 0},
      session_version=session_version+1,reset_hash=NULL,reset_expires_ms=NULL WHERE id=${id.data}`);
    if (affected(result) !== 1) return fail(res, 404, "Cliente não encontrado.");
    res.json({ success: true });
  }));
  registerChassiCoreCatalog(routes, { storage, accountForSession, adminOnly, handle, paymentRuntime });
  app.use(API_PATH, routes);
}
