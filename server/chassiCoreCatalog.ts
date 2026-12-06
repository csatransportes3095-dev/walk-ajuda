import type { Router, Request, Response, RequestHandler } from "express";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "./db";
import { createFipeCatalogService } from "./fipeCatalogProxy";
import { registerChassiCoreServiceReview } from "./chassiCoreServiceReview";
import { registerChassiCoreFinance } from "./chassiCoreFinance";
import { registerChassiCoreProducts } from "./chassiCoreProducts";
import { hasAvailableChassiCoreStock, registerChassiCoreCommerce } from "./chassiCoreCommerce";
import type { ChassiCorePaymentRuntime } from "./chassiCorePayments";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type Dependencies = {
  storage: () => Promise<Db>;
  accountForSession: (db: Db, req: Request) => Promise<{ id: number; phone: string } | undefined>;
  adminOnly: RequestHandler;
  handle: (fn: (req: Request, res: Response) => Promise<void>) => RequestHandler;
  paymentRuntime?: ChassiCorePaymentRuntime;
};
const fipe = createFipeCatalogService();
const brandCode = z.string().regex(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i);
const modelCode = z.string().max(64).regex(/^(?:[0-9]+(?:-[0-9]+)?|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/i);
const year = z.number().int().min(1980).max(2100);
const interestSchema = z.object({ brand: brandCode, model: modelCode.nullable(), year, manufacture: year }).strict().refine(v => v.manufacture <= v.year);
const configSchema = z.object({ productId: z.number().int().positive().max(2147483647).nullable(), interestEnabled: z.boolean() }).strict();
type Config = { product_id: number | null; interest_enabled: number };
type Draft = { id: number; name: string };
type DraftOption = { id: number; label: string; price: string };
function rows<T>(result: unknown) { return (result as [T[]])[0]; }
function reject(res: Response, status: number, error: string) { res.status(status).json({ error }); }
let ready: Promise<void> | undefined;
async function setup(db: Db) {
  if (!ready) ready = (async () => {
    await db.execute(sql`CREATE TABLE IF NOT EXISTS chassicore_catalog_config (
      id TINYINT UNSIGNED PRIMARY KEY, product_id INT NULL, interest_enabled TINYINT UNSIGNED NOT NULL DEFAULT 0
    ) ENGINE=InnoDB`);
    await db.execute(sql`INSERT IGNORE INTO chassicore_catalog_config(id) VALUES(1)`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS chassicore_model_interest (
      account_id INT UNSIGNED NOT NULL,
      brand_code VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
      model_code VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
      brand_name VARCHAR(500) NOT NULL, model_name VARCHAR(500) NOT NULL,
      model_year SMALLINT UNSIGNED NOT NULL, manufacture_year SMALLINT UNSIGNED NOT NULL,
      interest_day DATE NOT NULL, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY(account_id,brand_code,model_code,model_year,manufacture_year,interest_day),
      INDEX idx_chassicore_interest_day(interest_day),
      FOREIGN KEY(account_id) REFERENCES chassicore_accounts(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  })().catch(error => { ready = undefined; throw error; });
  await ready;
}
async function config(db: Db) {
  return rows<Config>(await db.execute(sql`SELECT product_id,interest_enabled FROM chassicore_catalog_config WHERE id=1`))[0];
}
async function drafts(db: Db) {
  return rows<Draft>(await db.execute(sql`SELECT id,name FROM products WHERE isActive=0 AND LOWER(TRIM(name))='chassicore' ORDER BY id LIMIT 100`));
}
async function options(db: Db, id: number) {
  return rows<DraftOption>(await db.execute(sql`SELECT id,label,price FROM productOptions WHERE productId=${id} AND isActive=0 ORDER BY sortOrder,id LIMIT 100`));
}
// Generic model-level service interest only. No vehicle identifiers, security credentials, or payments.
const rate = new Map<number, { count: number; until: number }>();
function allowInterest(id: number) {
  const now = Date.now();
  let entry = rate.get(id);
  if (!entry || entry.until <= now) {
    if (rate.size >= 10000) {
      for (const [key,item] of rate) if (item.until <= now) rate.delete(key);
      if (rate.size >= 10000) return false;
    }
    entry = { count: 0, until: now + 60000 };
    rate.set(id,entry);
  }
  return ++entry.count <= 10;
}
export function registerChassiCoreCatalog(routes: Router, deps: Dependencies) {
  const { storage, accountForSession, adminOnly, handle } = deps;
  async function dbReady() { const db = await storage(); await setup(db); return db; }
  registerChassiCoreServiceReview(routes, { dbReady, accountForSession, adminOnly, handle });
  const legacyFinanceDisabled: RequestHandler = (_req, res) => reject(res, 410, "A estimativa financeira de atendimentos foi desativada. Consulte o financeiro comercial.");
  routes.get("/admin/finance/config", adminOnly, legacyFinanceDisabled);
  routes.post("/admin/finance/config", adminOnly, legacyFinanceDisabled);
  routes.get("/admin/finance/history", adminOnly, legacyFinanceDisabled);
  registerChassiCoreFinance(routes, { dbReady, adminOnly, handle });
  registerChassiCoreProducts(routes, { dbReady, accountForSession, adminOnly, handle });
  registerChassiCoreCommerce(routes, { storage: dbReady, accountForSession, adminOnly, handle, paymentRuntime: deps.paymentRuntime });
  routes.get("/catalog/config", handle(async (req,res) => {
    const db = await dbReady();
    if (!await accountForSession(db,req)) return reject(res,401,"Entre novamente na sua conta.");
    res.json({ interestEnabled: Boolean((await config(db))?.interest_enabled), salesEnabled: false });
  }));
  routes.post("/catalog/interest", handle(async (req,res) => {
    const parsed = interestSchema.safeParse(req.body);
    if (!parsed.success) return reject(res,400,"Selecione marca, modelo e ano válidos.");
    const db = await dbReady();
    const account = await accountForSession(db,req);
    if (!account) return reject(res,401,"Entre novamente na sua conta.");
    if (!allowInterest(account.id)) return reject(res,429,"Muitas solicitações de interesse. Tente novamente em instantes.");
    if (!(await config(db))?.interest_enabled) return reject(res,409,"Recebimento de interesse desabilitado.");
    const { brand, model, year, manufacture } = parsed.data;
    const brandItems = await fipe.load({ kind: "brands" });
    const selectedBrand = brandItems.data.find(item => item.code.toLowerCase() === brand.toLowerCase());
    if (!selectedBrand) return reject(res,400,"Marca não localizada na FIPE.");
    const modelItems = await fipe.load({ kind: "brandModels", brand: selectedBrand.code, year });
    const selectedModel = model === null ? null : modelItems.data.find(item => item.code.toLowerCase() === model.toLowerCase());
    if (model !== null && !selectedModel) return reject(res,409,"Modelo não localizado. Atualize o catálogo.");
    const bc = selectedBrand.code.toLowerCase(), mc = selectedModel?.code.toLowerCase() || "missing";
    if (selectedModel && await hasAvailableChassiCoreStock(db, { brand: bc, model: mc, year, manufacture })) {
      return reject(res,409,"Há estoque disponível para este modelo. Consulte-o no catálogo comercial.");
    }
    if (!await accountForSession(db,req)) return reject(res,401,"Sessão encerrada.");
    await db.execute(sql`INSERT IGNORE INTO chassicore_model_interest
      (account_id,brand_code,model_code,brand_name,model_name,model_year,manufacture_year,interest_day)
      SELECT ${account.id},${bc},${mc},${selectedBrand.name},${selectedModel?.name || "Modelo não localizado"},${year},${manufacture},UTC_DATE()
      FROM chassicore_accounts a JOIN chassicore_catalog_config c ON c.id=1
      WHERE a.id=${account.id} AND a.blocked=0 AND c.interest_enabled=1`);
    const saved = rows<{ present: number }>(await db.execute(sql`SELECT 1 AS present FROM chassicore_model_interest
      WHERE account_id=${account.id} AND brand_code=${bc} AND model_code=${mc} AND model_year=${year}
      AND manufacture_year=${manufacture} AND interest_day=UTC_DATE() LIMIT 1`))[0];
    if (!saved) return reject(res,409,"Registro indisponível. Consulte novamente.");
    res.json({ success: true, salesEnabled: false });
  }));
  routes.get("/admin/catalog/config", adminOnly, handle(async (_req,res) => {
    const db = await dbReady(), c = await config(db), list = await drafts(db);
    const selected = list.find(item => item.id === c?.product_id);
    res.json({ productId: c?.product_id ?? null, interestEnabled: Boolean(c?.interest_enabled), drafts: list,
      options: selected ? await options(db,selected.id) : [], invalidReference: c?.product_id != null && !selected, salesEnabled: false });
  }));
  routes.post("/admin/catalog/config", adminOnly, handle(async (req,res) => {
    const parsed = configSchema.safeParse(req.body);
    if (!parsed.success) return reject(res,400,"Configuração inválida.");
    const db = await dbReady(), { productId,interestEnabled } = parsed.data;
    if (productId !== null && !(await drafts(db)).some(item => item.id === productId)) return reject(res,409,"Escolha apenas um produto ChassiCore inativo.");
    await db.execute(sql`UPDATE chassicore_catalog_config SET product_id=${productId},interest_enabled=${interestEnabled ? 1 : 0} WHERE id=1`);
    res.json({ success: true, salesEnabled: false });
  }));
  routes.get("/admin/catalog/interest-settings", adminOnly, handle(async (_req,res) => {
    const db = await dbReady(), current = await config(db);
    res.json({ interestEnabled: Boolean(current?.interest_enabled) });
  }));
  routes.post("/admin/catalog/interest-settings", adminOnly, handle(async (req,res) => {
    const parsed = z.object({ interestEnabled: z.boolean() }).strict().safeParse(req.body);
    if (!parsed.success) return reject(res,400,"Configuração de interesse inválida.");
    const db = await dbReady();
    await db.execute(sql`UPDATE chassicore_catalog_config
      SET interest_enabled=${parsed.data.interestEnabled ? 1 : 0} WHERE id=1`);
    res.json({ interestEnabled: parsed.data.interestEnabled });
  }));
  routes.get("/admin/catalog/demand", adminOnly, handle(async (_req,res) => {
    const db = await dbReady();
    const result = await db.execute(sql`SELECT brand_code,model_code,MAX(brand_name) AS brand_name,
      MAX(model_name) AS model_name,model_year,manufacture_year,COUNT(*) AS requests,
      COUNT(DISTINCT account_id) AS customers,MAX(created_at) AS latest
      FROM chassicore_model_interest WHERE interest_day>=DATE_SUB(UTC_DATE(),INTERVAL 29 DAY)
      GROUP BY brand_code,model_code,model_year,manufacture_year
      ORDER BY requests DESC,latest DESC LIMIT 100`);
    res.json({ demand: rows<Record<string,unknown>>(result).map(item => ({ ...item, requests:Number(item.requests), customers:Number(item.customers) })), days:30 });
  }));
}
