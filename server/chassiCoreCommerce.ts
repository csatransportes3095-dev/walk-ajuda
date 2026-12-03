import { randomUUID } from "node:crypto";
import type { Request, Response, RequestHandler, Router } from "express";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { getDb } from "./db";
import { createFipeCatalogService } from "./fipeCatalogProxy";
import {
  ChassiCorePaymentReviewError,
  ensureChassiCorePaymentSupport,
  readyChassiCorePaymentClient,
  resolveChassiCorePaymentRuntime,
  syncChassiCorePaymentAttempt,
  type ChassiCorePaymentRuntime,
} from "./chassiCorePayments";
import { ensureChassiCoreWallet, registerChassiCoreWallet } from "./chassiCoreWallet";
import { ValidraApiError } from "./validraPay";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type Dependencies = {
  storage: () => Promise<Db>;
  accountForSession: (db: Db, req: Request) => Promise<{ id: number; phone: string } | undefined>;
  adminOnly: RequestHandler;
  handle: (fn: (req: Request, res: Response) => Promise<void>) => RequestHandler;
  paymentRuntime?: ChassiCorePaymentRuntime;
};
type ProductStatus = "active" | "inactive" | "unavailable";
type ReferenceStatus = "available" | "unavailable" | "replenishment";
type AuthorizationStatus = "pending" | "approved" | "rejected";
type PaymentStatus = "pending" | "approved" | "refused" | "expired" | "cancelled" | "refunded";
type CheckoutResult =
  | { kind: "created" | "existing"; orderId: number; orderNumber: string; attemptId: number; paymentStatus: PaymentStatus }
  | { kind: "conflict" }
  | { kind: "product_missing" }
  | { kind: "unavailable" }
  | { kind: "vin_quantity" }
  | { kind: "professional_pending" }
  | { kind: "vehicle_pending" }
  | { kind: "invalid_authorization" };
type Transaction = Parameters<Parameters<Db["transaction"]>[0]>[0];

const id = z.number().int().min(1).max(2147483647);
const routeId = z.string().regex(/^[1-9]\d{0,9}$/).transform(Number).pipe(id);
const uuid = z.string().uuid();
const brandCode = z.string().regex(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i);
const modelCode = z.string().max(64).regex(/^(?:[0-9]+(?:-[0-9]+)?|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/i);
const year = z.number().int().min(1980).max(2100);
const vehicle = z.object({
  brand: brandCode,
  model: modelCode,
  year,
  manufacture: year,
}).strict().refine(value => value.manufacture <= value.year);
const referenceCode = z.string().trim().min(2).max(120).refine(value => !/[\r\n,;]/.test(value));
const vehicleIdentificationNumber = z.string().trim().transform(value => value.toUpperCase())
  .pipe(z.string().regex(/^[A-HJ-NPR-Z0-9]{17}$/));
const supplierId = z.string().trim().min(2).max(120).refine(value => !/[\r\n]/.test(value));
const evidenceReference = z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._/-]{2,119}$/);
const productDetails = z.object({
  version: z.string().trim().min(1).max(160),
  description: z.string().trim().min(3).max(500),
  priceCents: z.number().int().min(1).max(100000000),
  status: z.enum(["active", "inactive", "unavailable"]),
  supplierId,
  supplierReference: referenceCode,
  protectedSupply: z.boolean(),
}).strict();
const createProduct = z.object({
  vehicle,
  details: productDetails.extend({ initialStock: z.number().int().min(0).max(100000) }),
}).strict();
const editProduct = z.object({
  details: productDetails,
  expectedRevision: z.number().int().min(1).max(2147483646),
}).strict();
const productIdQuery = z.object({ productId: z.coerce.number().int().min(1).max(2147483647).optional() }).strict();
const importReferences = z.object({
  rows: z.array(z.object({
    productId: id,
    referenceCode,
    status: z.enum(["available", "unavailable", "replenishment"]),
  }).strict()).min(1).max(200),
}).strict();
const importVinInventory = z.object({
  productId: id,
  vins: z.array(vehicleIdentificationNumber).min(1).max(200),
}).strict();
const fipe = createFipeCatalogService();

function rows<T>(result: unknown): T[] {
  return (result as [T[]])[0];
}
function reject(res: Response, status: number, error: string) {
  res.status(status).json({ error });
}
function duplicate(error: unknown) {
  const value = error as { code?: string; cause?: { code?: string } };
  return value?.code === "ER_DUP_ENTRY" || value?.cause?.code === "ER_DUP_ENTRY";
}
function first<T>(result: unknown): T | undefined {
  return rows<T>(result)[0];
}
function normalizeProduct<T extends {
  id: number | string;
  year: number | string;
  manufacture: number | string;
  priceCents: number | string;
  status: ProductStatus;
  stockQuantity: number | string;
  reservedQuantity: number | string;
  revision: number | string;
  stockRevision: number | string;
  protectedSupply: number | boolean;
  vinInventory?: number | string | boolean;
  vinAvailableQuantity?: number | string;
}>(product: T) {
  const vinInventory = Boolean(Number(product.vinInventory));
  const stockQuantity = Number(product.stockQuantity);
  const reservedQuantity = Number(product.reservedQuantity);
  return {
    ...product,
    id: Number(product.id),
    year: Number(product.year),
    manufacture: Number(product.manufacture),
    priceCents: Number(product.priceCents),
    stockQuantity,
    reservedQuantity,
    availableQuantity: vinInventory
      ? Number(product.vinAvailableQuantity ?? stockQuantity - reservedQuantity)
      : stockQuantity - reservedQuantity,
    revision: Number(product.revision),
    stockRevision: Number(product.stockRevision),
    protectedSupply: Boolean(Number(product.protectedSupply)),
    vinInventory,
  };
}
function publicAvailability(product: { status: ProductStatus; availableQuantity: number; vinInventory: boolean }) {
  if (product.status === "inactive") return "inactive" as const;
  if (product.status === "unavailable" || !product.vinInventory || product.availableQuantity <= 0) return "replenishment" as const;
  return "available" as const;
}
const VIN_PREVIEW_VISIBLE_POSITIONS = new Set([0, 1, 3, 4, 5, 9, 13, 14]);
function maskVehicleIdentificationNumber(vin: string): string | null {
  const parsed = vehicleIdentificationNumber.safeParse(vin);
  if (!parsed.success) return null;
  return Array.from(parsed.data, (character, index) =>
    VIN_PREVIEW_VISIBLE_POSITIONS.has(index) ? character : "*",
  ).join("");
}

const productFields = sql.raw(`id,brand_code AS brand,model_code AS model,brand_name AS brandName,model_name AS modelName,
  model_year AS year,manufacture_year AS manufacture,commercial_version AS version,description,
  price_cents AS priceCents,status,supplier_id AS supplierId,supplier_reference AS supplierReference,
  protected_supply AS protectedSupply,stock_quantity AS stockQuantity,reserved_quantity AS reservedQuantity,
  revision,stock_revision AS stockRevision,created_at AS createdAt,updated_at AS updatedAt,
  EXISTS(SELECT 1 FROM chassicore_commercial_vin_products vp
    WHERE vp.product_id=chassicore_commercial_products.id) AS vinInventory,
  (SELECT COUNT(*) FROM chassicore_commercial_vin_units vu
    WHERE vu.product_id=chassicore_commercial_products.id AND vu.status='available') AS vinAvailableQuantity`);
const notArchived = sql.raw("NOT EXISTS(SELECT 1 FROM chassicore_commercial_archived_products ap WHERE ap.product_id=chassicore_commercial_products.id)");
const orderFields = sql.raw(`o.id,o.order_number AS orderNumber,o.account_id AS accountId,o.product_id AS productId,
  o.brand_name AS brandName,o.model_name AS modelName,o.model_year AS year,o.manufacture_year AS manufacture,
  o.commercial_version AS version,o.quantity,o.unit_price_cents AS unitPriceCents,o.total_cents AS totalCents,
  o.payment_status AS paymentStatus,o.authorization_status AS authorizationStatus,o.supply_status AS supplyStatus,
  o.revision,o.created_at AS createdAt,o.paid_at AS paidAt`);

let ready: Promise<void> | undefined;
async function ensure(db: Db) {
  if (!ready) ready = (async () => {
    await db.execute(sql`CREATE TABLE IF NOT EXISTS chassicore_commercial_products(
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      brand_code VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
      model_code VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
      brand_name VARCHAR(500) NOT NULL,model_name VARCHAR(500) NOT NULL,
      model_year SMALLINT UNSIGNED NOT NULL,manufacture_year SMALLINT UNSIGNED NOT NULL,
      commercial_version VARCHAR(160) NOT NULL,description VARCHAR(500) NOT NULL,
      price_cents INT UNSIGNED NOT NULL,
      status ENUM('active','inactive','unavailable') NOT NULL DEFAULT 'inactive',
      supplier_id VARCHAR(120) NOT NULL,supplier_reference VARCHAR(120) NOT NULL,
      protected_supply TINYINT UNSIGNED NOT NULL DEFAULT 0,
      stock_quantity INT UNSIGNED NOT NULL DEFAULT 0,reserved_quantity INT UNSIGNED NOT NULL DEFAULT 0,
      revision INT UNSIGNED NOT NULL DEFAULT 1,stock_revision INT UNSIGNED NOT NULL DEFAULT 1,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uniq_chassicore_commercial_vehicle_version(brand_code,model_code,model_year,manufacture_year,commercial_version),
      UNIQUE KEY uniq_chassicore_commercial_supplier_ref(supplier_id,supplier_reference),
      INDEX idx_chassicore_commercial_status(status,id),
      INDEX idx_chassicore_commercial_vehicle(brand_code,model_code,model_year,manufacture_year)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS chassicore_commercial_product_history(
      product_id INT UNSIGNED NOT NULL,revision INT UNSIGNED NOT NULL,
      commercial_version VARCHAR(160) NOT NULL,description VARCHAR(500) NOT NULL,
      price_cents INT UNSIGNED NOT NULL,status ENUM('active','inactive','unavailable') NOT NULL,
      supplier_id VARCHAR(120) NOT NULL,supplier_reference VARCHAR(120) NOT NULL,
      protected_supply TINYINT UNSIGNED NOT NULL,
      changed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY(product_id,revision),
      FOREIGN KEY(product_id) REFERENCES chassicore_commercial_products(id) ON DELETE RESTRICT
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS chassicore_reference_import_batches(
      id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
      imported_rows SMALLINT UNSIGNED NOT NULL,created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS chassicore_commercial_references(
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      product_id INT UNSIGNED NOT NULL,supplier_id VARCHAR(120) NOT NULL,
      reference_code VARCHAR(120) NOT NULL,
      status ENUM('available','unavailable','replenishment') NOT NULL,
      import_batch_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uniq_chassicore_reference_supplier_code(supplier_id,reference_code),
      INDEX idx_chassicore_reference_product(product_id,id),
      FOREIGN KEY(product_id) REFERENCES chassicore_commercial_products(id) ON DELETE RESTRICT,
      FOREIGN KEY(import_batch_id) REFERENCES chassicore_reference_import_batches(id) ON DELETE RESTRICT
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS chassicore_stock_movements(
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,product_id INT UNSIGNED NOT NULL,
      quantity_delta INT NOT NULL,stock_quantity_after INT UNSIGNED NOT NULL,
      reserved_quantity_after INT UNSIGNED NOT NULL,
      reason ENUM('initial','restock','adjustment','reservation','release','sale','refund_return') NOT NULL,
      order_id INT UNSIGNED NULL,created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_chassicore_stock_product(product_id,id),
      FOREIGN KEY(product_id) REFERENCES chassicore_commercial_products(id) ON DELETE RESTRICT
    ) ENGINE=InnoDB`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS chassicore_professional_authorizations(
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,account_id INT UNSIGNED NOT NULL UNIQUE,
      status ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending',
      evidence_reference VARCHAR(120) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
      revision INT UNSIGNED NOT NULL DEFAULT 1,reviewed_at TIMESTAMP NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      FOREIGN KEY(account_id) REFERENCES chassicore_accounts(id) ON DELETE RESTRICT
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS chassicore_vehicle_access_authorizations(
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,account_id INT UNSIGNED NOT NULL,
      product_id INT UNSIGNED NOT NULL,
      status ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending',
      evidence_reference VARCHAR(120) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
      revision INT UNSIGNED NOT NULL DEFAULT 1,reviewed_at TIMESTAMP NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uniq_chassicore_vehicle_case(account_id,product_id,evidence_reference),
      INDEX idx_chassicore_vehicle_auth_account(account_id,product_id,id),
      INDEX idx_chassicore_vehicle_auth_status(status,id),
      FOREIGN KEY(account_id) REFERENCES chassicore_accounts(id) ON DELETE RESTRICT,
      FOREIGN KEY(product_id) REFERENCES chassicore_commercial_products(id) ON DELETE RESTRICT
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS chassicore_authorization_events(
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      authorization_type ENUM('professional','vehicle') NOT NULL,
      authorization_id INT UNSIGNED NOT NULL,account_id INT UNSIGNED NOT NULL,
      status ENUM('pending','approved','rejected') NOT NULL,
      actor_role ENUM('customer','admin') NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_chassicore_auth_events_account(account_id,id)
    ) ENGINE=InnoDB`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS chassicore_commercial_orders(
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      order_number CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
      idempotency_key CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
      account_id INT UNSIGNED NOT NULL,product_id INT UNSIGNED NOT NULL,
      vehicle_authorization_id INT UNSIGNED NULL,
      brand_name VARCHAR(500) NOT NULL,model_name VARCHAR(500) NOT NULL,
      model_year SMALLINT UNSIGNED NOT NULL,manufacture_year SMALLINT UNSIGNED NOT NULL,
      commercial_version VARCHAR(160) NOT NULL,quantity SMALLINT UNSIGNED NOT NULL,
      unit_price_cents INT UNSIGNED NOT NULL,total_cents INT UNSIGNED NOT NULL,
      payment_status ENUM('pending','approved','refused','expired','cancelled','refunded') NOT NULL DEFAULT 'pending',
      authorization_status ENUM('not_required','pending','approved','rejected') NOT NULL,
      supply_status ENUM('pending','ready','replenishment','fulfilled','cancelled') NOT NULL DEFAULT 'pending',
      revision INT UNSIGNED NOT NULL DEFAULT 1,paid_at DATETIME(3) NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_chassicore_orders_account(account_id,id),
      INDEX idx_chassicore_orders_payment(payment_status,created_at),
      INDEX idx_chassicore_orders_product(product_id,payment_status),
      FOREIGN KEY(account_id) REFERENCES chassicore_accounts(id) ON DELETE RESTRICT,
      FOREIGN KEY(product_id) REFERENCES chassicore_commercial_products(id) ON DELETE RESTRICT,
      FOREIGN KEY(vehicle_authorization_id) REFERENCES chassicore_vehicle_access_authorizations(id) ON DELETE RESTRICT
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS chassicore_commercial_vin_products(
      product_id INT UNSIGNED PRIMARY KEY,created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(product_id) REFERENCES chassicore_commercial_products(id) ON DELETE RESTRICT
    ) ENGINE=InnoDB`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS chassicore_commercial_vin_units(
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,product_id INT UNSIGNED NOT NULL,
      vin CHAR(17) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
      status ENUM('available','reserved','held','sold') NOT NULL DEFAULT 'available',
      current_order_id INT UNSIGNED NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uniq_chassicore_vin(vin),
      UNIQUE KEY uniq_chassicore_vin_order(current_order_id),
      INDEX idx_chassicore_vin_product_status(product_id,status,id),
      FOREIGN KEY(product_id) REFERENCES chassicore_commercial_products(id) ON DELETE RESTRICT,
      FOREIGN KEY(current_order_id) REFERENCES chassicore_commercial_orders(id) ON DELETE RESTRICT
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS chassicore_commercial_vin_events(
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,unit_id INT UNSIGNED NOT NULL,order_id INT UNSIGNED NULL,
      action ENUM('imported','reserved','released','held','sold') NOT NULL,
      actor_role ENUM('admin','customer','provider','system') NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_chassicore_vin_events_unit(unit_id,id),
      INDEX idx_chassicore_vin_events_order(order_id,id),
      FOREIGN KEY(unit_id) REFERENCES chassicore_commercial_vin_units(id) ON DELETE RESTRICT,
      FOREIGN KEY(order_id) REFERENCES chassicore_commercial_orders(id) ON DELETE RESTRICT
    ) ENGINE=InnoDB`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS chassicore_payment_attempts(
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      order_id INT UNSIGNED NOT NULL,provider VARCHAR(32) NOT NULL,
      external_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
      provider_charge_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL UNIQUE,
      amount_cents INT UNSIGNED NOT NULL,
      status ENUM('pending','approved','refused','expired','cancelled','refunded') NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_chassicore_payment_order(order_id,id),
      FOREIGN KEY(order_id) REFERENCES chassicore_commercial_orders(id) ON DELETE RESTRICT
    ) ENGINE=InnoDB`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS chassicore_commercial_order_history(
      order_id INT UNSIGNED NOT NULL,revision INT UNSIGNED NOT NULL,
      action VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
      actor_role ENUM('customer','admin','provider','system') NOT NULL,
      payment_status ENUM('pending','approved','refused','expired','cancelled','refunded') NOT NULL,
      authorization_status ENUM('not_required','pending','approved','rejected') NOT NULL,
      supply_status ENUM('pending','ready','replenishment','fulfilled','cancelled') NOT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY(order_id,revision),
      FOREIGN KEY(order_id) REFERENCES chassicore_commercial_orders(id) ON DELETE RESTRICT
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS chassicore_commercial_settings(
      id TINYINT UNSIGNED PRIMARY KEY,supplier_channel_url VARCHAR(2048) NULL,
      revision INT UNSIGNED NOT NULL DEFAULT 1,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
    await db.execute(sql`INSERT IGNORE INTO chassicore_commercial_settings(id) VALUES(1)`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS chassicore_commercial_settings_history(
      revision INT UNSIGNED PRIMARY KEY,supplier_channel_url VARCHAR(2048) NULL,
      changed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS chassicore_commercial_deleted_products(
      product_id INT UNSIGNED PRIMARY KEY,
      product_snapshot LONGTEXT NOT NULL,history_snapshot LONGTEXT NOT NULL,
      stock_snapshot LONGTEXT NOT NULL,
      deleted_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS chassicore_commercial_archived_products(
      product_id INT UNSIGNED PRIMARY KEY,
      archived_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(product_id) REFERENCES chassicore_commercial_products(id) ON DELETE RESTRICT
    ) ENGINE=InnoDB`);
    await ensureChassiCorePaymentSupport(db);
  })().catch(error => { ready = undefined; throw error; });
  await ready;
}

export async function hasAvailableChassiCoreStock(db: Db, value: {
  brand: string;
  model: string;
  year: number;
  manufacture: number;
}) {
  await ensure(db);
  const products = rows<Parameters<typeof normalizeProduct>[0]>(await db.execute(sql`SELECT ${productFields}
    FROM chassicore_commercial_products
    WHERE brand_code=${value.brand.toLowerCase()} AND model_code=${value.model.toLowerCase()}
      AND model_year=${value.year} AND manufacture_year=${value.manufacture} AND ${notArchived}`));
  return products.some(product => publicAvailability(normalizeProduct(product)) === "available");
}

function recordAuthorizationEvent(
  tx: Transaction,
  type: "professional" | "vehicle",
  authorizationId: number,
  accountId: number,
  status: AuthorizationStatus,
  actor: "customer" | "admin",
) {
  return tx.execute(sql`INSERT INTO chassicore_authorization_events
    (authorization_type,authorization_id,account_id,status,actor_role)
    VALUES(${type},${authorizationId},${accountId},${status},${actor})`);
}

export function registerChassiCoreCommerce(routes: Router, deps: Dependencies) {
  const { storage, accountForSession, adminOnly, handle } = deps;
  const paymentRuntime = resolveChassiCorePaymentRuntime(deps.paymentRuntime);
  async function dbReady() {
    const db = await storage();
    await ensure(db);
    return db;
  }
  const productSelect = (where: ReturnType<typeof sql>) =>
    sql`SELECT ${productFields} FROM chassicore_commercial_products WHERE ${where}`;
  const validateFipeVehicle = async (value: z.infer<typeof vehicle>) => {
    const brands = await fipe.load({ kind: "brands" });
    const brand = brands.data.find(item => item.code.toLowerCase() === value.brand.toLowerCase());
    if (!brand) return { error: "Marca não localizada na FIPE." } as const;
    const models = await fipe.load({ kind: "brandModels", brand: brand.code, year: value.year });
    const model = models.data.find(item => item.code.toLowerCase() === value.model.toLowerCase());
    if (!model) return { error: "Modelo não localizado para o ano escolhido." } as const;
    return { brand, model } as const;
  };

  routes.get("/admin/commerce/dashboard", adminOnly, handle(async (_req, res) => {
    const db = await dbReady();
    const productStats = first<{ total: number; active: number; available: number; replenishment: number }>(
      await db.execute(sql`SELECT COUNT(*) AS total,
        SUM(status='active') AS active,
        SUM(status='active' AND stock_quantity>reserved_quantity) AS available,
        SUM(status='unavailable' OR (status='active' AND stock_quantity<=reserved_quantity)) AS replenishment
        FROM chassicore_commercial_products WHERE ${notArchived}`),
    );
    const orderStats = first<{ total: number; pending: number; approved: number; other: number }>(
      await db.execute(sql`SELECT COUNT(*) AS total,
        SUM(payment_status='pending') AS pending,SUM(payment_status='approved') AS approved,
        SUM(payment_status IN ('refused','expired','cancelled','refunded')) AS other
        FROM chassicore_commercial_orders`),
    );
    res.json({
      products: {
        total: Number(productStats?.total || 0),
        active: Number(productStats?.active || 0),
        available: Number(productStats?.available || 0),
        replenishment: Number(productStats?.replenishment || 0),
      },
      orders: {
        total: Number(orderStats?.total || 0),
        pending: Number(orderStats?.pending || 0),
        approved: Number(orderStats?.approved || 0),
        other: Number(orderStats?.other || 0),
      },
      payments: { provider: "validrapay", chargesEnabled: paymentRuntime.chargesEnabled() },
    });
  }));

  routes.get("/admin/commerce/products", adminOnly, handle(async (req, res) => {
    const parsed = z.object({
      after: z.coerce.number().int().min(0).max(2147483647).default(0),
      status: z.enum(["all", "active", "inactive", "unavailable"]).default("all"),
      archived: z.enum(["exclude", "only"]).default("exclude"),
      protected: z.enum(["all", "true", "false"]).default("all"),
      search: z.string().trim().max(120).default(""),
    }).strict().safeParse(req.query);
    if (!parsed.success) return reject(res, 400, "Filtro de produtos inválido.");
    const db = await dbReady();
    const conditions = [
      parsed.data.status === "all" ? sql`1=1` : sql`status=${parsed.data.status}`,
      parsed.data.protected === "all" ? sql`1=1` : sql`protected_supply=${parsed.data.protected === "true" ? 1 : 0}`,
      parsed.data.search ? sql`INSTR(LOWER(CONCAT_WS(' ',brand_name,model_name,commercial_version,description)),
        LOWER(${parsed.data.search}))>0` : sql`1=1`,
    ];
    const result = rows<Record<string, unknown>>(await db.execute(sql`SELECT ${productFields}
      FROM chassicore_commercial_products WHERE id>${parsed.data.after}
      AND ${conditions[0]} AND ${conditions[1]} AND ${conditions[2]}
      AND ${parsed.data.archived === "only" ? sql`NOT (${notArchived})` : notArchived} ORDER BY id LIMIT 51`));
    const page = result.slice(0, 50).map(row => normalizeProduct(row as Parameters<typeof normalizeProduct>[0]));
    res.json({ products: page, next: result.length > 50 ? Number(page[49].id) : null });
  }));

  routes.post("/admin/commerce/products", adminOnly, handle(async (req, res) => {
    const parsed = createProduct.safeParse(req.body);
    if (!parsed.success) return reject(res, 400, "Informe veículo FIPE, versão, descrição, preço, fornecedor, referência e estoque válidos.");
    const resolved = await validateFipeVehicle(parsed.data.vehicle);
    if ("error" in resolved) return reject(res, 400, resolved.error ?? "Não foi possível validar o veículo na FIPE.");
    const db = await dbReady();
    const { vehicle: v, details: d } = parsed.data;
    try {
      const saved = await db.transaction(async tx => {
        const [result] = await tx.execute(sql`INSERT INTO chassicore_commercial_products
          (brand_code,model_code,brand_name,model_name,model_year,manufacture_year,commercial_version,
           description,price_cents,status,supplier_id,supplier_reference,protected_supply,stock_quantity)
          VALUES(${v.brand.toLowerCase()},${v.model.toLowerCase()},${resolved.brand.name},${resolved.model.name},
           ${v.year},${v.manufacture},${d.version},${d.description},${d.priceCents},${d.status},
           ${d.supplierId},${d.supplierReference},${d.protectedSupply ? 1 : 0},${d.initialStock})`);
        const productId = Number((result as { insertId?: number }).insertId);
        if (!Number.isSafeInteger(productId) || productId <= 0) throw new Error("commercial_product_insert_failed");
        await tx.execute(sql`INSERT INTO chassicore_commercial_product_history
          (product_id,revision,commercial_version,description,price_cents,status,supplier_id,supplier_reference,protected_supply)
          VALUES(${productId},1,${d.version},${d.description},${d.priceCents},${d.status},${d.supplierId},${d.supplierReference},${d.protectedSupply ? 1 : 0})`);
        if (d.initialStock > 0) {
          await tx.execute(sql`INSERT INTO chassicore_stock_movements
            (product_id,quantity_delta,stock_quantity_after,reserved_quantity_after,reason)
            VALUES(${productId},${d.initialStock},${d.initialStock},0,'initial')`);
        }
        return first<Record<string, unknown>>(await tx.execute(productSelect(sql`id=${productId}`)));
      });
      if (!saved) throw new Error("commercial_product_not_confirmed");
      res.status(201).json({ product: normalizeProduct(saved as Parameters<typeof normalizeProduct>[0]) });
    } catch (error) {
      if (duplicate(error)) return reject(res, 409, "Já existe um produto ou referência comercial com estes dados.");
      throw error;
    }
  }));

  routes.post("/admin/commerce/products/:id", adminOnly, handle(async (req, res) => {
    const productId = routeId.safeParse(req.params.id);
    const parsed = editProduct.safeParse(req.body);
    if (!productId.success || !parsed.success) return reject(res, 400, "Produto ou revisão inválidos.");
    const db = await dbReady();
    const { details: d, expectedRevision } = parsed.data;
    try {
      const result = await db.transaction(async tx => {
        const current = first<Record<string, unknown>>(await tx.execute(sql`SELECT ${productFields}
          FROM chassicore_commercial_products WHERE id=${productId.data} AND ${notArchived} FOR UPDATE`));
        if (!current) return { kind: "missing" as const };
        if (Number(current.revision) !== expectedRevision) return { kind: "conflict" as const };
        const revision = expectedRevision + 1;
        await tx.execute(sql`UPDATE chassicore_commercial_products SET
          commercial_version=${d.version},description=${d.description},price_cents=${d.priceCents},
          status=${d.status},supplier_id=${d.supplierId},supplier_reference=${d.supplierReference},
          protected_supply=${d.protectedSupply ? 1 : 0},revision=${revision}
          WHERE id=${productId.data}`);
        await tx.execute(sql`INSERT INTO chassicore_commercial_product_history
          (product_id,revision,commercial_version,description,price_cents,status,supplier_id,supplier_reference,protected_supply)
          VALUES(${productId.data},${revision},${d.version},${d.description},${d.priceCents},${d.status},
          ${d.supplierId},${d.supplierReference},${d.protectedSupply ? 1 : 0})`);
        return {
          kind: "saved" as const,
          product: first<Record<string, unknown>>(await tx.execute(productSelect(sql`id=${productId.data}`))),
        };
      });
      if (result.kind === "missing") return reject(res, 404, "Produto não encontrado.");
      if (result.kind === "conflict") return reject(res, 409, "Produto alterado por outra sessão. Atualize antes de editar.");
      if (!result.product) throw new Error("commercial_product_not_confirmed");
      res.json({ product: normalizeProduct(result.product as Parameters<typeof normalizeProduct>[0]) });
    } catch (error) {
      if (duplicate(error)) return reject(res, 409, "Já existe um produto ou referência comercial com estes dados.");
      throw error;
    }
  }));

  routes.post("/admin/commerce/products/:id/delete", adminOnly, handle(async (req, res) => {
    const productId = routeId.safeParse(req.params.id);
    const parsed = z.object({
      expectedRevision: z.number().int().min(1).max(2147483647),
      expectedStockRevision: z.number().int().min(1).max(2147483647),
    }).strict().safeParse(req.body);
    if (!productId.success || !parsed.success) return reject(res, 400, "Produto ou revisão inválidos.");
    const db = await dbReady();
    await ensureChassiCoreWallet(db);
    try {
      const result = await db.transaction(async tx => {
        const current = first<Record<string, unknown>>(await tx.execute(sql`SELECT *
          FROM chassicore_commercial_products WHERE id=${productId.data} AND ${notArchived} FOR UPDATE`));
        if (!current) return "missing" as const;
        if (Number(current.revision) !== parsed.data.expectedRevision ||
            Number(current.stock_revision) !== parsed.data.expectedStockRevision) return "conflict" as const;
        const pending = first<{ pending: number | string }>(await tx.execute(sql`SELECT (
          EXISTS(SELECT 1 FROM chassicore_commercial_orders WHERE product_id=${productId.data}
            AND (payment_status='pending' OR (payment_status='approved' AND supply_status NOT IN ('fulfilled','cancelled')))) OR
          EXISTS(SELECT 1 FROM chassicore_commercial_vin_units WHERE product_id=${productId.data} AND status IN ('reserved','held')) OR
          EXISTS(SELECT 1 FROM chassicore_payment_reconciliation r JOIN chassicore_payment_attempts a ON a.id=r.attempt_id
            JOIN chassicore_commercial_orders o ON o.id=a.order_id WHERE o.product_id=${productId.data} AND r.state='review')
        ) AS pending`));
        if (!pending || Number(current.reserved_quantity) !== 0 || Number(pending.pending)) return "pending" as const;
        const links = first<{ linked: number | string }>(await tx.execute(sql`SELECT (
          EXISTS(SELECT 1 FROM chassicore_commercial_orders WHERE product_id=${productId.data}) OR
          EXISTS(SELECT 1 FROM chassicore_vehicle_access_authorizations WHERE product_id=${productId.data}) OR
          EXISTS(SELECT 1 FROM chassicore_commercial_references WHERE product_id=${productId.data}) OR
          EXISTS(SELECT 1 FROM chassicore_commercial_vin_products WHERE product_id=${productId.data}) OR
          EXISTS(SELECT 1 FROM chassicore_commercial_vin_units WHERE product_id=${productId.data}) OR
          EXISTS(SELECT 1 FROM chassicore_stock_movements WHERE product_id=${productId.data} AND order_id IS NOT NULL) OR
          EXISTS(SELECT 1 FROM chassicore_consultations WHERE product_id=${productId.data})
        ) AS linked`));
        if (!links) throw new Error("commercial_product_links_unconfirmed");
        if (Number(links.linked)) {
          await tx.execute(sql`UPDATE chassicore_commercial_products
            SET status='inactive',revision=revision+1 WHERE id=${productId.data}`);
          await tx.execute(sql`INSERT INTO chassicore_commercial_product_history
            (product_id,revision,commercial_version,description,price_cents,status,supplier_id,supplier_reference,protected_supply)
            SELECT id,revision,commercial_version,description,price_cents,status,supplier_id,supplier_reference,protected_supply
            FROM chassicore_commercial_products WHERE id=${productId.data}`);
          await tx.execute(sql`INSERT INTO chassicore_commercial_archived_products(product_id) VALUES(${productId.data})`);
          return "archived" as const;
        }
        const history = rows<Record<string, unknown>>(await tx.execute(sql`SELECT *
          FROM chassicore_commercial_product_history WHERE product_id=${productId.data} ORDER BY revision`));
        const movements = rows<Record<string, unknown>>(await tx.execute(sql`SELECT *
          FROM chassicore_stock_movements WHERE product_id=${productId.data} ORDER BY id`));
        const snapshot = (value: unknown) => JSON.stringify(value, (_key, item) =>
          typeof item === "bigint" ? item.toString() : item);
        await tx.execute(sql`INSERT INTO chassicore_commercial_deleted_products
          (product_id,product_snapshot,history_snapshot,stock_snapshot)
          VALUES(${productId.data},${snapshot(current)},${snapshot(history)},${snapshot(movements)})`);
        await tx.execute(sql`DELETE FROM chassicore_commercial_product_history WHERE product_id=${productId.data}`);
        await tx.execute(sql`DELETE FROM chassicore_stock_movements WHERE product_id=${productId.data}`);
        await tx.execute(sql`DELETE FROM chassicore_commercial_products WHERE id=${productId.data}`);
        return "deleted" as const;
      });
      if (result === "missing") return reject(res, 404, "Produto não encontrado.");
      if (result === "conflict") return reject(res, 409, "Produto ou estoque alterado. Atualize a lista antes de excluir.");
      if (result === "pending") return reject(res, 409, "Há pedidos, reservas ou pagamentos em andamento. Conclua-os antes de retirar o produto.");
      if (result === "archived") { res.json({ deleted: true, archived: true, productId: productId.data }); return; }
      res.json({ deleted: true, productId: productId.data });
    } catch (error) {
      const value = error as { code?: string; cause?: { code?: string } };
      if ([value?.code, value?.cause?.code].includes("ER_ROW_IS_REFERENCED_2"))
        return reject(res, 409, "Produto com registros vinculados. Nenhum dado foi excluído.");
      throw error;
    }
  }));

  routes.post("/admin/commerce/products/:id/restore", adminOnly, handle(async (req, res) => {
    const productId = routeId.safeParse(req.params.id);
    const parsed = z.object({ expectedRevision: id, expectedStockRevision: id }).strict().safeParse(req.body);
    if (!productId.success || !parsed.success) return reject(res, 400, "Produto ou revisão inválidos.");
    const db = await dbReady();
    const result = await db.transaction(async tx => {
      const current = first<{ revision: number; stock_revision: number }>(await tx.execute(sql`SELECT revision,stock_revision
        FROM chassicore_commercial_products WHERE id=${productId.data} AND NOT (${notArchived}) FOR UPDATE`));
      if (!current) return "missing" as const;
      if (Number(current.revision) !== parsed.data.expectedRevision ||
          Number(current.stock_revision) !== parsed.data.expectedStockRevision) return "conflict" as const;
      await tx.execute(sql`UPDATE chassicore_commercial_products
        SET status='inactive',revision=revision+1 WHERE id=${productId.data}`);
      await tx.execute(sql`INSERT INTO chassicore_commercial_product_history
        (product_id,revision,commercial_version,description,price_cents,status,supplier_id,supplier_reference,protected_supply)
        SELECT id,revision,commercial_version,description,price_cents,status,supplier_id,supplier_reference,protected_supply
        FROM chassicore_commercial_products WHERE id=${productId.data}`);
      await tx.execute(sql`DELETE FROM chassicore_commercial_archived_products WHERE product_id=${productId.data}`);
      return "restored" as const;
    });
    if (result === "missing") return reject(res, 404, "Produto arquivado não encontrado.");
    if (result === "conflict") return reject(res, 409, "Produto ou estoque alterado. Atualize antes de restaurar.");
    res.json({ restored: true, productId: productId.data });
  }));

  routes.get("/admin/commerce/products/:id/history", adminOnly, handle(async (req, res) => {
    const productId = routeId.safeParse(req.params.id);
    if (!productId.success) return reject(res, 400, "Produto inválido.");
    const db = await dbReady();
    const product = first<{ id: number }>(await db.execute(sql`SELECT id FROM chassicore_commercial_products WHERE id=${productId.data}`));
    if (!product) return reject(res, 404, "Produto não encontrado.");
    const entries = rows<Record<string, unknown>>(await db.execute(sql`SELECT revision,commercial_version AS version,
      description,price_cents AS priceCents,status,supplier_id AS supplierId,
      supplier_reference AS supplierReference,protected_supply AS protectedSupply,changed_at AS changedAt
      FROM chassicore_commercial_product_history WHERE product_id=${productId.data}
      ORDER BY revision DESC LIMIT 100`));
    res.json({ entries: entries.map(entry => ({ ...entry, revision: Number(entry.revision), priceCents: Number(entry.priceCents), protectedSupply: Boolean(Number(entry.protectedSupply)) })) });
  }));

  routes.post("/admin/commerce/products/:id/stock", adminOnly, handle(async (req, res) => {
    const productId = routeId.safeParse(req.params.id);
    const parsed = z.object({
      delta: z.number().int().min(-100000).max(100000).refine(value => value !== 0),
      reason: z.enum(["restock", "adjustment"]),
      expectedStockRevision: z.number().int().min(1).max(2147483646),
    }).strict().safeParse(req.body);
    if (!productId.success || !parsed.success) return reject(res, 400, "Movimentação de estoque inválida.");
    const db = await dbReady();
    const result = await db.transaction(async tx => {
      const product = first<{ stock_quantity: number; reserved_quantity: number; stock_revision: number; vin_inventory: number }>(
        await tx.execute(sql`SELECT stock_quantity,reserved_quantity,stock_revision,
            EXISTS(SELECT 1 FROM chassicore_commercial_vin_products vp
              WHERE vp.product_id=chassicore_commercial_products.id) AS vin_inventory
          FROM chassicore_commercial_products WHERE id=${productId.data} AND ${notArchived} FOR UPDATE`),
      );
      if (!product) return { kind: "missing" as const };
      if (Number(product.vin_inventory)) return { kind: "vin_inventory" as const };
      if (Number(product.stock_revision) !== parsed.data.expectedStockRevision) return { kind: "conflict" as const };
      const next = Number(product.stock_quantity) + parsed.data.delta;
      if (next < Number(product.reserved_quantity) || next > 1000000) return { kind: "invalid" as const };
      const nextRevision = parsed.data.expectedStockRevision + 1;
      await tx.execute(sql`UPDATE chassicore_commercial_products
        SET stock_quantity=${next},stock_revision=${nextRevision} WHERE id=${productId.data}`);
      await tx.execute(sql`INSERT INTO chassicore_stock_movements
        (product_id,quantity_delta,stock_quantity_after,reserved_quantity_after,reason)
        VALUES(${productId.data},${parsed.data.delta},${next},${Number(product.reserved_quantity)},${parsed.data.reason})`);
      return { kind: "saved" as const, stockQuantity: next, stockRevision: nextRevision };
    });
    if (result.kind === "missing") return reject(res, 404, "Produto não encontrado.");
    if (result.kind === "vin_inventory") return reject(res, 409, "Este produto usa estoque por chassi. Cadastre unidades VIN em vez de ajustar o estoque agregado.");
    if (result.kind === "conflict") return reject(res, 409, "Estoque alterado por outra sessão. Atualize antes de movimentar.");
    if (result.kind === "invalid") return reject(res, 409, "A quantidade não pode ficar abaixo do estoque reservado.");
    res.json(result);
  }));

  routes.get("/admin/commerce/references", adminOnly, handle(async (req, res) => {
    const parsed = productIdQuery.safeParse(req.query);
    if (!parsed.success) return reject(res, 400, "Filtro de produto inválido.");
    const db = await dbReady();
    const entries = parsed.data.productId
      ? rows<Record<string, unknown>>(await db.execute(sql`SELECT r.id,r.product_id AS productId,p.brand_name AS brandName,
          p.model_name AS modelName,p.commercial_version AS version,r.supplier_id AS supplierId,
          r.reference_code AS referenceCode,r.status,r.import_batch_id AS importBatchId,r.created_at AS createdAt
          FROM chassicore_commercial_references r JOIN chassicore_commercial_products p ON p.id=r.product_id
          WHERE r.product_id=${parsed.data.productId} ORDER BY r.id DESC LIMIT 300`))
      : rows<Record<string, unknown>>(await db.execute(sql`SELECT r.id,r.product_id AS productId,p.brand_name AS brandName,
          p.model_name AS modelName,p.commercial_version AS version,r.supplier_id AS supplierId,
          r.reference_code AS referenceCode,r.status,r.import_batch_id AS importBatchId,r.created_at AS createdAt
          FROM chassicore_commercial_references r JOIN chassicore_commercial_products p ON p.id=r.product_id
          ORDER BY r.id DESC LIMIT 300`));
    res.json({ entries });
  }));

  routes.post("/admin/commerce/references/import", adminOnly, handle(async (req, res) => {
    const parsed = importReferences.safeParse(req.body);
    if (!parsed.success) return reject(res, 400, "Importação inválida. Use até 200 referências comerciais por lote.");
    const db = await dbReady();
    const batchId = randomUUID();
    try {
      const result = await db.transaction(async tx => {
        const uniqueIds = [...new Set(parsed.data.rows.map(item => item.productId))].sort((a, b) => a - b);
        const productRows = rows<{ id: number; supplier_id: string; supplier_reference: string }>(
          await tx.execute(sql`SELECT id,supplier_id,supplier_reference FROM chassicore_commercial_products
            WHERE id IN (${sql.join(uniqueIds.map(productId => sql`${productId}`), sql`,`)}) AND ${notArchived} FOR UPDATE`),
        );
        const byId = new Map(productRows.map(product => [Number(product.id), product]));
        if (byId.size !== uniqueIds.length) return { kind: "missing" as const };
        const seen = new Set<string>();
        const toInsert: Array<{ productId: number; supplier: string; reference: string; status: ReferenceStatus }> = [];
        for (const [index, item] of parsed.data.rows.entries()) {
          const product = byId.get(item.productId)!;
          const key = product.supplier_id.toLowerCase() + "\u0000" + item.referenceCode.toLowerCase();
          if (seen.has(key) || product.supplier_reference.toLowerCase() === item.referenceCode.toLowerCase()) {
            return { kind: "duplicate" as const, line: index + 1 };
          }
          seen.add(key);
          toInsert.push({ productId: item.productId, supplier: product.supplier_id, reference: item.referenceCode, status: item.status });
        }
        const existing = rows<{ supplier_id: string; reference_code: string }>(
          await tx.execute(sql`SELECT supplier_id,reference_code FROM chassicore_commercial_references
            WHERE (${sql.join(toInsert.map(item => sql`(supplier_id=${item.supplier} AND reference_code=${item.reference})`), sql` OR `)})`),
        );
        const existingKeys = new Set(existing.map(item => item.supplier_id.toLowerCase() + "\u0000" + item.reference_code.toLowerCase()));
        for (const [index, item] of toInsert.entries()) {
          if (existingKeys.has(item.supplier.toLowerCase() + "\u0000" + item.reference.toLowerCase())) {
            return { kind: "duplicate" as const, line: index + 1 };
          }
        }
        await tx.execute(sql`INSERT INTO chassicore_reference_import_batches(id,imported_rows)
          VALUES(${batchId},${toInsert.length})`);
        await tx.execute(sql`INSERT INTO chassicore_commercial_references(product_id,supplier_id,reference_code,status,import_batch_id)
          VALUES ${sql.join(toInsert.map(item => sql`(${item.productId},${item.supplier},${item.reference},${item.status},${batchId})`), sql`,`)}`);
        return { kind: "saved" as const, imported: toInsert.length };
      });
      if (result.kind === "missing") return reject(res, 404, "Um ou mais produtos não existem; nenhum dado foi importado.");
      if (result.kind === "duplicate") return reject(res, 409, `Referência duplicada na linha ${result.line}; nenhum dado foi importado.`);
      res.status(201).json({ batchId, imported: result.imported });
    } catch (error) {
      if (duplicate(error)) return reject(res, 409, "Referência já cadastrada; nenhum dado foi importado.");
      throw error;
    }
  }));

  routes.get("/admin/commerce/vin-inventory", adminOnly, handle(async (req, res) => {
    const parsed = productIdQuery.safeParse(req.query);
    if (!parsed.success) return reject(res, 400, "Filtro de produto inválido.");
    const db = await dbReady();
    const productFilter = parsed.data.productId ? sql`u.product_id=${parsed.data.productId}` : sql`1=1`;
    const entries = rows<Record<string, unknown>>(await db.execute(sql`SELECT u.id,u.product_id AS productId,
        p.brand_name AS brandName,p.model_name AS modelName,p.commercial_version AS version,
        u.vin,u.status,u.current_order_id AS orderId,o.order_number AS orderNumber,u.created_at AS createdAt
      FROM chassicore_commercial_vin_units u
      JOIN chassicore_commercial_products p ON p.id=u.product_id
      LEFT JOIN chassicore_commercial_orders o ON o.id=u.current_order_id
      WHERE ${productFilter} ORDER BY u.id DESC LIMIT 300`));
    res.json({ entries });
  }));

  routes.post("/admin/commerce/vin-inventory/import", adminOnly, handle(async (req, res) => {
    const parsed = importVinInventory.safeParse(req.body);
    if (!parsed.success) return reject(res, 400, "Importação inválida. Informe até 200 VINs de 17 caracteres, um por unidade.");
    const vins = parsed.data.vins;
    const seen = new Set<string>();
    for (const [index, vin] of vins.entries()) {
      if (seen.has(vin)) return reject(res, 409, `VIN duplicado na linha ${index + 1}; nenhum dado foi importado.`);
      seen.add(vin);
    }

    const db = await dbReady();
    try {
      const result = await db.transaction(async tx => {
        const product = first<{
          id: number | string;
          stock_quantity: number | string;
          reserved_quantity: number | string;
          stock_revision: number | string;
        }>(await tx.execute(sql`SELECT id,stock_quantity,reserved_quantity,stock_revision
          FROM chassicore_commercial_products WHERE id=${parsed.data.productId} AND ${notArchived} FOR UPDATE`));
        if (!product) return { kind: "missing" as const };

        const mode = first<{ product_id: number | string }>(await tx.execute(sql`SELECT product_id
          FROM chassicore_commercial_vin_products WHERE product_id=${parsed.data.productId} FOR UPDATE`));
        const stock = Number(product.stock_quantity);
        const reserved = Number(product.reserved_quantity);
        const firstImport = !mode;
        if (firstImport && reserved > 0) return { kind: "pending_orders" as const };
        if (firstImport && stock !== 0 && stock !== vins.length) return { kind: "stock_mismatch" as const };

        const existing = rows<{ vin: string }>(await tx.execute(sql`SELECT vin
          FROM chassicore_commercial_vin_units
          WHERE vin IN (${sql.join(vins.map(vin => sql`${vin}`), sql`,`)})`));
        if (existing.length) {
          const existingVins = new Set(existing.map(item => item.vin));
          const line = vins.findIndex(vin => existingVins.has(vin));
          return { kind: "duplicate" as const, line: line + 1 };
        }

        const nextStock = firstImport && stock === 0 ? vins.length : stock + (firstImport ? 0 : vins.length);
        if (nextStock > 1000000 || nextStock < reserved) return { kind: "stock_limit" as const };
        if (firstImport) {
          await tx.execute(sql`INSERT INTO chassicore_commercial_vin_products(product_id)
            VALUES(${parsed.data.productId})`);
        }
        await tx.execute(sql`INSERT INTO chassicore_commercial_vin_units(product_id,vin,status)
          VALUES ${sql.join(vins.map(vin => sql`(${parsed.data.productId},${vin},'available')`), sql`,`)}`);

        const units = rows<{ id: number | string }>(await tx.execute(sql`SELECT id
          FROM chassicore_commercial_vin_units
          WHERE product_id=${parsed.data.productId}
            AND vin IN (${sql.join(vins.map(vin => sql`${vin}`), sql`,`)})`));
        if (units.length !== vins.length) throw new Error("chassicore_vin_import_incomplete");
        await tx.execute(sql`INSERT INTO chassicore_commercial_vin_events(unit_id,action,actor_role)
          VALUES ${sql.join(units.map(unit => sql`(${Number(unit.id)},'imported','admin')`), sql`,`)}`);

        const stockDelta = nextStock - stock;
        const stockRevision = Number(product.stock_revision) + 1;
        await tx.execute(sql`UPDATE chassicore_commercial_products
          SET stock_quantity=${nextStock},stock_revision=${stockRevision}
          WHERE id=${parsed.data.productId}`);
        if (stockDelta !== 0) {
          await tx.execute(sql`INSERT INTO chassicore_stock_movements
            (product_id,quantity_delta,stock_quantity_after,reserved_quantity_after,reason)
            VALUES(${parsed.data.productId},${stockDelta},${nextStock},${reserved},${firstImport ? "initial" : "restock"})`);
        }
        const available = first<{ count: number | string }>(await tx.execute(sql`SELECT COUNT(*) AS count
          FROM chassicore_commercial_vin_units
          WHERE product_id=${parsed.data.productId} AND status='available'`));
        return {
          kind: "saved" as const,
          imported: vins.length,
          stockQuantity: nextStock,
          stockRevision,
          availableQuantity: Number(available?.count || 0),
        };
      });
      if (result.kind === "missing") return reject(res, 404, "Produto não encontrado; nenhum VIN foi importado.");
      if (result.kind === "pending_orders") return reject(res, 409, "Conclua os pedidos reservados antes de converter este produto para estoque por chassi.");
      if (result.kind === "stock_mismatch") return reject(res, 409, "O estoque agregado deve estar zerado ou corresponder à quantidade importada de VINs.");
      if (result.kind === "duplicate") return reject(res, 409, `VIN já cadastrado na linha ${result.line}; nenhum dado foi importado.`);
      if (result.kind === "stock_limit") return reject(res, 409, "O estoque ultrapassaria o limite permitido.");
      res.status(201).json(result);
    } catch (error) {
      if (duplicate(error)) return reject(res, 409, "VIN já cadastrado; nenhum dado foi importado.");
      throw error;
    }
  }));

  routes.get("/catalog/commercial", handle(async (req, res) => {
    const parsed = z.object({
      brand: brandCode.optional(), model: modelCode.optional(),
      year: z.coerce.number().int().min(1980).max(2100).optional(),
      manufacture: z.coerce.number().int().min(1980).max(2100).optional(),
    }).strict().refine(value => {
      const count = [value.brand, value.model, value.year, value.manufacture].filter(item => item !== undefined).length;
      return count === 0 || count === 4;
    }).safeParse(req.query);
    if (!parsed.success) return reject(res, 400, "Filtro de catálogo inválido.");
    const db = await dbReady();
    const account = await accountForSession(db, req);
    if (!account) return reject(res, 401, "Entre novamente na sua conta.");
    const v = parsed.data;
    const where = v.brand
      ? sql`status<>'inactive' AND brand_code=${v.brand.toLowerCase()} AND model_code=${v.model!.toLowerCase()}
        AND model_year=${v.year} AND manufacture_year=${v.manufacture}`
      : sql`status<>'inactive'`;
    const items = rows<Parameters<typeof normalizeProduct>[0] & {
      brand: string;
      model: string;
      brandName: string;
      modelName: string;
      version: string;
      description: string;
      availableVinUnitId: number | string | null;
      availableVin: string | null;
    }>(await db.execute(sql`SELECT ${productFields}
      ,(SELECT vu.id FROM chassicore_commercial_vin_units vu
        WHERE vu.product_id=chassicore_commercial_products.id AND vu.status='available' ORDER BY vu.id LIMIT 1) AS availableVinUnitId
      ,(SELECT vu.vin FROM chassicore_commercial_vin_units vu
        WHERE vu.product_id=chassicore_commercial_products.id AND vu.status='available' ORDER BY vu.id LIMIT 1) AS availableVin
      FROM chassicore_commercial_products WHERE ${where} AND ${notArchived} ORDER BY brand_name,model_name,commercial_version,id LIMIT 100`));
    const professional = first<{ status: AuthorizationStatus }>(await db.execute(sql`SELECT status
      FROM chassicore_professional_authorizations WHERE account_id=${account.id}`));
    const vehicleAuthorizations = rows<{ id: number; product_id: number; status: AuthorizationStatus }>(
      await db.execute(sql`SELECT id,product_id,status FROM chassicore_vehicle_access_authorizations
        WHERE account_id=${account.id} ORDER BY id DESC`),
    );
    const latestVehicle = new Map<number, { id: number; status: AuthorizationStatus }>();
    for (const entry of vehicleAuthorizations) {
      if (!latestVehicle.has(Number(entry.product_id))) latestVehicle.set(Number(entry.product_id), { id: Number(entry.id), status: entry.status });
    }
    const settings = first<{ supplier_channel_url: string | null }>(await db.execute(sql`SELECT supplier_channel_url
      FROM chassicore_commercial_settings WHERE id=1`));
    const professionalStatus = professional?.status ?? "pending";
    res.json({
      products: items.map(item => {
        const product = normalizeProduct(item);
        const caseStatus = latestVehicle.get(product.id);
        const supplierAccessAuthorized = !product.protectedSupply ||
          (professionalStatus === "approved" && caseStatus?.status === "approved");
        const availableVin = typeof item.availableVin === "string" ? item.availableVin : null;
        const availableVinUnitId = item.availableVinUnitId === null ? null : Number(item.availableVinUnitId);
        let maskedVin: string | null = null;
        let vinUnitId: number | null = null;
        if (supplierAccessAuthorized && publicAvailability(product) === "available" && product.vinInventory && availableVin !== null &&
          availableVinUnitId !== null && Number.isSafeInteger(availableVinUnitId)) {
          maskedVin = maskVehicleIdentificationNumber(availableVin);
          if (maskedVin !== null) vinUnitId = availableVinUnitId;
        }
        return {
          id: product.id, brand: product.brand, model: product.model, brandName: product.brandName,
          modelName: product.modelName, year: product.year, manufacture: product.manufacture,
          version: product.version, description: product.description, priceCents: product.priceCents,
          status: product.status, availability: publicAvailability(product),
          availableQuantity: product.vinInventory ? product.availableQuantity : 0,
          protectedSupply: product.protectedSupply, vinInventory: product.vinInventory,
          maskedVin, vinUnitId,
          professionalAuthorizationStatus: professionalStatus,
          vehicleAuthorization: caseStatus ?? null,
          supplierChannelUrl: supplierAccessAuthorized ? settings?.supplier_channel_url ?? null : null,
        };
      }),
      chargesEnabled: paymentRuntime.chargesEnabled(),
    });
  }));

  routes.get("/authorization/status", handle(async (req, res) => {
    const db = await dbReady();
    const account = await accountForSession(db, req);
    if (!account) return reject(res, 401, "Entre novamente na sua conta.");
    const professional = first<{ id: number; status: AuthorizationStatus; revision: number; updated_at: unknown }>(
      await db.execute(sql`SELECT id,status,revision,updated_at FROM chassicore_professional_authorizations
        WHERE account_id=${account.id}`),
    );
    const vehicles = rows<Record<string, unknown>>(await db.execute(sql`SELECT v.id,v.product_id AS productId,
      p.brand_name AS brandName,p.model_name AS modelName,p.commercial_version AS version,
      v.status,v.revision,v.created_at AS createdAt,v.reviewed_at AS reviewedAt
      FROM chassicore_vehicle_access_authorizations v
      JOIN chassicore_commercial_products p ON p.id=v.product_id
      WHERE v.account_id=${account.id} ORDER BY v.id DESC LIMIT 100`));
    res.json({
      professional: professional ? { id: Number(professional.id), status: professional.status, revision: Number(professional.revision), updatedAt: professional.updated_at } : null,
      vehicles: vehicles.map(item => ({ ...item, id: Number(item.id), productId: Number(item.productId), revision: Number(item.revision) })),
    });
  }));

  routes.post("/authorization/professional", handle(async (req, res) => {
    const parsed = z.object({ evidenceReference }).strict().safeParse(req.body);
    if (!parsed.success) return reject(res, 400, "Informe a referência do caso validado no canal do fornecedor; não envie documentos ou códigos de segurança.");
    const db = await dbReady();
    const account = await accountForSession(db, req);
    if (!account) return reject(res, 401, "Entre novamente na sua conta.");
    const result = await db.transaction(async tx => {
      const current = first<{ id: number; status: AuthorizationStatus; revision: number }>(
        await tx.execute(sql`SELECT id,status,revision FROM chassicore_professional_authorizations
          WHERE account_id=${account.id} FOR UPDATE`),
      );
      if (current?.status === "approved") return { kind: "approved" as const };
      if (current) {
        const nextRevision = Number(current.revision) + 1;
        await tx.execute(sql`UPDATE chassicore_professional_authorizations
          SET status='pending',evidence_reference=${parsed.data.evidenceReference},revision=${nextRevision},reviewed_at=NULL
          WHERE id=${current.id}`);
        await recordAuthorizationEvent(tx, "professional", Number(current.id), account.id, "pending", "customer");
        return { kind: "saved" as const, id: Number(current.id), revision: nextRevision };
      }
      const [inserted] = await tx.execute(sql`INSERT INTO chassicore_professional_authorizations(account_id,status,evidence_reference)
        VALUES(${account.id},'pending',${parsed.data.evidenceReference})`);
      const authorizationId = Number((inserted as { insertId?: number }).insertId);
      if (!Number.isSafeInteger(authorizationId) || authorizationId <= 0) throw new Error("professional_authorization_insert_failed");
      await recordAuthorizationEvent(tx, "professional", authorizationId, account.id, "pending", "customer");
      return { kind: "saved" as const, id: authorizationId, revision: 1 };
    });
    if (result.kind === "approved") return reject(res, 409, "A autorização já está aprovada. Fale com o fornecedor se precisar atualizá-la.");
    res.status(201).json({ id: result.id, status: "pending", revision: result.revision });
  }));

  routes.post("/authorization/vehicle", handle(async (req, res) => {
    const parsed = z.object({ productId: id, evidenceReference }).strict().safeParse(req.body);
    if (!parsed.success) return reject(res, 400, "Informe produto protegido e referência do caso de acesso ao veículo.");
    const db = await dbReady();
    const account = await accountForSession(db, req);
    if (!account) return reject(res, 401, "Entre novamente na sua conta.");
    const result = await db.transaction(async tx => {
      const product = first<{ id: number; protected_supply: number }>(await tx.execute(sql`SELECT id,protected_supply
        FROM chassicore_commercial_products WHERE id=${parsed.data.productId} AND ${notArchived} FOR UPDATE`));
      if (!product) return { kind: "missing" as const };
      if (!Number(product.protected_supply)) return { kind: "not_protected" as const };
      const professional = first<{ status: string }>(await tx.execute(sql`SELECT status
        FROM chassicore_professional_authorizations WHERE account_id=${account.id} FOR UPDATE`));
      if (professional?.status !== "approved") return { kind: "professional_pending" as const };
      try {
        const [inserted] = await tx.execute(sql`INSERT INTO chassicore_vehicle_access_authorizations
          (account_id,product_id,status,evidence_reference)
          VALUES(${account.id},${parsed.data.productId},'pending',${parsed.data.evidenceReference})`);
        const authorizationId = Number((inserted as { insertId?: number }).insertId);
        if (!Number.isSafeInteger(authorizationId) || authorizationId <= 0) throw new Error("vehicle_authorization_insert_failed");
        await recordAuthorizationEvent(tx, "vehicle", authorizationId, account.id, "pending", "customer");
        return { kind: "saved" as const, id: authorizationId };
      } catch (error) {
        if (duplicate(error)) return { kind: "duplicate" as const };
        throw error;
      }
    });
    if (result.kind === "missing") return reject(res, 404, "Produto não encontrado.");
    if (result.kind === "not_protected") return reject(res, 409, "O produto não exige autorização de acesso.");
    if (result.kind === "professional_pending") return reject(res, 409, "A autorização profissional precisa ser aprovada antes da análise do veículo.");
    if (result.kind === "duplicate") return reject(res, 409, "Esta referência de verificação já foi enviada.");
    res.status(201).json({ id: result.id, status: "pending" });
  }));

  routes.get("/admin/commerce/authorizations", adminOnly, handle(async (_req, res) => {
    const db = await dbReady();
    const professionals = rows<Record<string, unknown>>(await db.execute(sql`SELECT a.id,a.account_id AS accountId,
      c.phone,a.status,a.revision,a.evidence_reference AS evidenceReference,a.created_at AS createdAt,a.reviewed_at AS reviewedAt
      FROM chassicore_professional_authorizations a JOIN chassicore_accounts c ON c.id=a.account_id
      ORDER BY FIELD(a.status,'pending','approved','rejected'),a.id DESC LIMIT 300`));
    const vehicles = rows<Record<string, unknown>>(await db.execute(sql`SELECT v.id,v.account_id AS accountId,c.phone,
      v.product_id AS productId,p.brand_name AS brandName,p.model_name AS modelName,p.commercial_version AS version,
      v.status,v.revision,v.evidence_reference AS evidenceReference,v.created_at AS createdAt,v.reviewed_at AS reviewedAt
      FROM chassicore_vehicle_access_authorizations v JOIN chassicore_accounts c ON c.id=v.account_id
      JOIN chassicore_commercial_products p ON p.id=v.product_id
      ORDER BY FIELD(v.status,'pending','approved','rejected'),v.id DESC LIMIT 300`));
    res.json({ professionals, vehicles });
  }));

  routes.post("/admin/commerce/authorizations/professional/:id", adminOnly, handle(async (req, res) => {
    const authorizationId = routeId.safeParse(req.params.id);
    const parsed = z.object({
      status: z.enum(["approved", "rejected"]),
      expectedRevision: z.number().int().min(1).max(2147483646),
      evidenceReviewedExternally: z.literal(true),
    }).strict().safeParse(req.body);
    if (!authorizationId.success || !parsed.success) return reject(res, 400, "Confirme a conferência da referência no canal do fornecedor.");
    const db = await dbReady();
    const result = await db.transaction(async tx => {
      const current = first<{ account_id: number; revision: number }>(await tx.execute(sql`SELECT account_id,revision
        FROM chassicore_professional_authorizations WHERE id=${authorizationId.data} FOR UPDATE`));
      if (!current) return "missing" as const;
      if (Number(current.revision) !== parsed.data.expectedRevision) return "conflict" as const;
      const revision = parsed.data.expectedRevision + 1;
      await tx.execute(sql`UPDATE chassicore_professional_authorizations
        SET status=${parsed.data.status},revision=${revision},reviewed_at=CURRENT_TIMESTAMP
        WHERE id=${authorizationId.data}`);
      await recordAuthorizationEvent(tx, "professional", authorizationId.data, Number(current.account_id), parsed.data.status, "admin");
      return "saved" as const;
    });
    if (result === "missing") return reject(res, 404, "Autorização não encontrada.");
    if (result === "conflict") return reject(res, 409, "Autorização alterada por outra sessão. Atualize a lista.");
    res.json({ status: parsed.data.status });
  }));

  routes.post("/admin/commerce/authorizations/vehicle/:id", adminOnly, handle(async (req, res) => {
    const authorizationId = routeId.safeParse(req.params.id);
    const parsed = z.object({
      status: z.enum(["approved", "rejected"]),
      expectedRevision: z.number().int().min(1).max(2147483646),
      evidenceReviewedExternally: z.literal(true),
    }).strict().safeParse(req.body);
    if (!authorizationId.success || !parsed.success) return reject(res, 400, "Confirme a conferência da referência no canal do fornecedor.");
    const db = await dbReady();
    const result = await db.transaction(async tx => {
      const current = first<{ account_id: number; revision: number; product_id: number }>(
        await tx.execute(sql`SELECT account_id,product_id,revision
          FROM chassicore_vehicle_access_authorizations WHERE id=${authorizationId.data} FOR UPDATE`),
      );
      if (!current) return "missing" as const;
      if (Number(current.revision) !== parsed.data.expectedRevision) return "conflict" as const;
      if (parsed.data.status === "approved") {
        const professional = first<{ status: string }>(await tx.execute(sql`SELECT status
          FROM chassicore_professional_authorizations WHERE account_id=${current.account_id} FOR UPDATE`));
        if (professional?.status !== "approved") return "professional_pending" as const;
      }
      const revision = parsed.data.expectedRevision + 1;
      await tx.execute(sql`UPDATE chassicore_vehicle_access_authorizations
        SET status=${parsed.data.status},revision=${revision},reviewed_at=CURRENT_TIMESTAMP
        WHERE id=${authorizationId.data}`);
      await recordAuthorizationEvent(tx, "vehicle", authorizationId.data, Number(current.account_id), parsed.data.status, "admin");
      return "saved" as const;
    });
    if (result === "missing") return reject(res, 404, "Comprovação não encontrada.");
    if (result === "conflict") return reject(res, 409, "Comprovação alterada por outra sessão. Atualize a lista.");
    if (result === "professional_pending") return reject(res, 409, "A autorização profissional deixou de estar aprovada.");
    res.json({ status: parsed.data.status });
  }));

  routes.get("/admin/commerce/availability", adminOnly, handle(async (_req, res) => {
    const db = await dbReady();
    const items = rows<Record<string, unknown>>(await db.execute(sql`SELECT ${productFields}
      FROM chassicore_commercial_products WHERE status<>'inactive' AND ${notArchived}
      ORDER BY (stock_quantity<=reserved_quantity) DESC,brand_name,model_name,commercial_version LIMIT 300`));
    res.json({ items: items.map(item => {
      const product = normalizeProduct(item as Parameters<typeof normalizeProduct>[0]);
      return { ...product, availability: publicAvailability(product) };
    }) });
  }));

  routes.get("/orders", handle(async (req, res) => {
    const db = await dbReady();
    const account = await accountForSession(db, req);
    if (!account) return reject(res, 401, "Entre novamente na sua conta.");
    const orders = rows<Record<string, unknown>>(await db.execute(sql`SELECT ${orderFields},
      EXISTS(SELECT 1 FROM chassicore_payment_attempts a WHERE a.order_id=o.id) AS hasPaymentAttempt,
      COALESCE((SELECT r.refunded_cents FROM chassicore_payment_attempts a
        JOIN chassicore_payment_reconciliation r ON r.attempt_id=a.id WHERE a.order_id=o.id LIMIT 1),0) AS refundedCents,
      EXISTS(SELECT 1 FROM chassicore_payment_attempts a
        JOIN chassicore_payment_reconciliation r ON r.attempt_id=a.id
        WHERE a.order_id=o.id AND r.state='review') AS paymentReview,
      EXISTS(SELECT 1 FROM chassicore_commercial_vin_units u WHERE u.current_order_id=o.id) AS vinUnitAssigned,
      CASE WHEN o.payment_status='approved' AND o.supply_status='fulfilled'
        AND o.authorization_status IN ('not_required','approved')
        AND NOT EXISTS(SELECT 1 FROM chassicore_payment_attempts a
          JOIN chassicore_payment_reconciliation r ON r.attempt_id=a.id
          WHERE a.order_id=o.id AND r.state='review')
        AND (p.protected_supply=0 OR (
          o.authorization_status='approved'
          AND EXISTS(SELECT 1 FROM chassicore_professional_authorizations pa
            WHERE pa.account_id=o.account_id AND pa.status='approved')
          AND EXISTS(SELECT 1 FROM chassicore_vehicle_access_authorizations va
            WHERE va.id=o.vehicle_authorization_id AND va.account_id=o.account_id
              AND va.product_id=o.product_id AND va.status='approved')
        ))
        THEN (SELECT u.vin FROM chassicore_commercial_vin_units u
          WHERE u.current_order_id=o.id AND u.status='sold' LIMIT 1)
        ELSE NULL END AS vehicleIdentificationNumber
      FROM chassicore_commercial_orders o
      JOIN chassicore_commercial_products p ON p.id=o.product_id
      WHERE o.account_id=${account.id} ORDER BY o.id DESC LIMIT 100`));
    res.json({ orders: orders.map(order => ({
      ...order,
      id: Number(order.id),
      quantity: Number(order.quantity),
      unitPriceCents: Number(order.unitPriceCents),
      totalCents: Number(order.totalCents),
      revision: Number(order.revision),
      hasPaymentAttempt: Boolean(Number(order.hasPaymentAttempt)),
      refundedCents: Number(order.refundedCents),
      paymentReview: Boolean(Number(order.paymentReview)),
      vinUnitAssigned: Boolean(Number(order.vinUnitAssigned)),
      vehicleIdentificationNumber: typeof order.vehicleIdentificationNumber === "string" ? order.vehicleIdentificationNumber : null,
    })) });
  }));

  routes.post("/orders", handle(async (req, res) => {
    const parsed = z.object({
      productId: id,
      quantity: z.number().int().min(1).max(20),
      idempotencyKey: uuid,
      vehicleAuthorizationId: id.optional(),
    }).strict().safeParse(req.body);
    if (!parsed.success) return reject(res, 400, "Dados do pedido inválidos.");
    const db = await dbReady();
    const account = await accountForSession(db, req);
    if (!account) return reject(res, 401, "Entre novamente na sua conta.");
    let client;
    try {
      client = await readyChassiCorePaymentClient(paymentRuntime);
    } catch (error) {
      if (!(error instanceof ValidraApiError)) throw error;
      console.error("[ChassiCore ValidraPay] Readiness check failed", { code: error.code, requestId: error.requestId });
      return reject(res, 503, "ValidraPay indisponível. Nenhum pedido ou cobrança foi criado.");
    }
    if (!client) return reject(res, 503, "Cobranças reais estão desativadas ou o provedor ainda não está pronto. Nenhum pedido foi criado.");

    const { productId, quantity, idempotencyKey } = parsed.data;
    const vehicleAuthorizationId = parsed.data.vehicleAuthorizationId ?? null;
    let checkout: CheckoutResult;
    try {
      checkout = await db.transaction(async tx => {
        const previous = first<{
          id: number | string;
          order_number: string;
          account_id: number | string;
          product_id: number | string;
          quantity: number | string;
          vehicle_authorization_id: number | string | null;
          payment_status: PaymentStatus;
        }>(await tx.execute(sql`SELECT id,order_number,account_id,product_id,quantity,vehicle_authorization_id,payment_status
          FROM chassicore_commercial_orders WHERE idempotency_key=${idempotencyKey} FOR UPDATE`));
        if (previous) {
          const previousAuthorizationId = previous.vehicle_authorization_id === null ? null : Number(previous.vehicle_authorization_id);
          if (Number(previous.account_id) !== account.id || Number(previous.product_id) !== productId
            || Number(previous.quantity) !== quantity || previousAuthorizationId !== vehicleAuthorizationId) {
            return { kind: "conflict" as const };
          }
          const attempt = first<{ id: number | string }>(await tx.execute(sql`SELECT id
            FROM chassicore_payment_attempts WHERE order_id=${previous.id} LIMIT 1`));
          if (!attempt) throw new Error("chassicore_payment_attempt_missing");
          return {
            kind: "existing" as const,
            orderId: Number(previous.id),
            orderNumber: previous.order_number,
            attemptId: Number(attempt.id),
            paymentStatus: previous.payment_status,
          };
        }

        const product = first<{
          id: number | string;
          brand_name: string;
          model_name: string;
          model_year: number | string;
          manufacture_year: number | string;
          commercial_version: string;
          price_cents: number | string;
          status: ProductStatus;
          protected_supply: number | boolean;
          stock_quantity: number | string;
          reserved_quantity: number | string;
          vin_inventory: number | boolean;
        }>(await tx.execute(sql`SELECT id,brand_name,model_name,model_year,manufacture_year,commercial_version,
          price_cents,status,protected_supply,stock_quantity,reserved_quantity,
          EXISTS(SELECT 1 FROM chassicore_commercial_vin_products vp
            WHERE vp.product_id=chassicore_commercial_products.id) AS vin_inventory
          FROM chassicore_commercial_products WHERE id=${productId} AND ${notArchived} FOR UPDATE`));
        if (!product) return { kind: "product_missing" as const };
        const vinInventory = Boolean(Number(product.vin_inventory));
        let vinUnit: { id: number | string } | undefined;
        if (product.status !== "active") return { kind: "unavailable" as const };
        if (vinInventory) {
          if (quantity !== 1) return { kind: "vin_quantity" as const };
          if (Number(product.stock_quantity) - Number(product.reserved_quantity) < 1) return { kind: "unavailable" as const };
          vinUnit = first<{ id: number | string }>(await tx.execute(sql`SELECT id
            FROM chassicore_commercial_vin_units
            WHERE product_id=${productId} AND status='available'
            ORDER BY id LIMIT 1 FOR UPDATE`));
          if (!vinUnit) return { kind: "unavailable" as const };
        } else if (Number(product.stock_quantity) - Number(product.reserved_quantity) < quantity) {
          return { kind: "unavailable" as const };
        }

        const protectedSupply = Boolean(Number(product.protected_supply));
        if (protectedSupply) {
          const professional = first<{ status: AuthorizationStatus }>(await tx.execute(sql`SELECT status
            FROM chassicore_professional_authorizations WHERE account_id=${account.id} FOR UPDATE`));
          if (professional?.status !== "approved") return { kind: "professional_pending" as const };
          if (vehicleAuthorizationId === null) return { kind: "vehicle_pending" as const };
          const authorization = first<{ id: number | string; status: AuthorizationStatus }>(await tx.execute(sql`SELECT id,status
            FROM chassicore_vehicle_access_authorizations
            WHERE id=${vehicleAuthorizationId} AND account_id=${account.id} AND product_id=${productId} FOR UPDATE`));
          if (!authorization || authorization.status !== "approved") return { kind: "vehicle_pending" as const };
        } else if (vehicleAuthorizationId !== null) {
          return { kind: "invalid_authorization" as const };
        }

        const unitPriceCents = Number(product.price_cents);
        const totalCents = unitPriceCents * quantity;
        if (!Number.isSafeInteger(totalCents) || totalCents < 51 || totalCents > 4294967295) {
          return { kind: "unavailable" as const };
        }
        const orderNumber = randomUUID();
        const externalId = "cc_" + randomUUID().replace(/-/g, "");
        const [insertedOrder] = await tx.execute(sql`INSERT INTO chassicore_commercial_orders
          (order_number,idempotency_key,account_id,product_id,vehicle_authorization_id,brand_name,model_name,
           model_year,manufacture_year,commercial_version,quantity,unit_price_cents,total_cents,
           payment_status,authorization_status,supply_status)
          VALUES(${orderNumber},${idempotencyKey},${account.id},${productId},${vehicleAuthorizationId},
           ${product.brand_name},${product.model_name},${Number(product.model_year)},${Number(product.manufacture_year)},
           ${product.commercial_version},${quantity},${unitPriceCents},${totalCents},'pending',
           ${protectedSupply ? "approved" : "not_required"},'pending')`);
        const orderId = Number((insertedOrder as { insertId?: number }).insertId);
        if (!Number.isSafeInteger(orderId) || orderId <= 0) throw new Error("chassicore_order_insert_failed");
        if (vinUnit) {
          const [reservedUnit] = await tx.execute(sql`UPDATE chassicore_commercial_vin_units
            SET status='reserved',current_order_id=${orderId}
            WHERE id=${vinUnit.id} AND status='available'`);
          if (Number((reservedUnit as { affectedRows?: number }).affectedRows || 0) !== 1) {
            throw new Error("chassicore_vin_reservation_conflict");
          }
          await tx.execute(sql`INSERT INTO chassicore_commercial_vin_events(unit_id,order_id,action,actor_role)
            VALUES(${vinUnit.id},${orderId},'reserved','customer')`);
        }
        const revision = Number(product.reserved_quantity) + quantity;
        await tx.execute(sql`UPDATE chassicore_commercial_products
          SET reserved_quantity=${revision},stock_revision=stock_revision+1 WHERE id=${productId}`);
        await tx.execute(sql`INSERT INTO chassicore_stock_movements
          (product_id,quantity_delta,stock_quantity_after,reserved_quantity_after,reason,order_id)
          VALUES(${productId},0,${Number(product.stock_quantity)},${revision},'reservation',${orderId})`);
        await tx.execute(sql`INSERT INTO chassicore_commercial_order_history
          (order_id,revision,action,actor_role,payment_status,authorization_status,supply_status)
          VALUES(${orderId},1,'created','customer','pending',${protectedSupply ? "approved" : "not_required"},'pending')`);
        const [insertedAttempt] = await tx.execute(sql`INSERT INTO chassicore_payment_attempts
          (order_id,provider,external_id,amount_cents,status)
          VALUES(${orderId},'validrapay',${externalId},${totalCents},'pending')`);
        const attemptId = Number((insertedAttempt as { insertId?: number }).insertId);
        if (!Number.isSafeInteger(attemptId) || attemptId <= 0) throw new Error("chassicore_payment_attempt_insert_failed");
        await tx.execute(sql`INSERT INTO chassicore_payment_reconciliation(attempt_id,state,next_check_at)
          VALUES(${attemptId},'pending',CURRENT_TIMESTAMP(3)+INTERVAL 15 SECOND)`);
        return { kind: "created" as const, orderId, orderNumber, attemptId, paymentStatus: "pending" as const };
      }, { isolationLevel: "read committed" });
    } catch (error) {
      if (!duplicate(error)) throw error;
      const previous = first<{
        id: number | string;
        order_number: string;
        account_id: number | string;
        product_id: number | string;
        quantity: number | string;
        vehicle_authorization_id: number | string | null;
        payment_status: PaymentStatus;
      }>(await db.execute(sql`SELECT id,order_number,account_id,product_id,quantity,vehicle_authorization_id,payment_status
        FROM chassicore_commercial_orders WHERE idempotency_key=${idempotencyKey}`));
      if (!previous) throw error;
      const previousAuthorizationId = previous.vehicle_authorization_id === null ? null : Number(previous.vehicle_authorization_id);
      if (Number(previous.account_id) !== account.id || Number(previous.product_id) !== productId
        || Number(previous.quantity) !== quantity || previousAuthorizationId !== vehicleAuthorizationId) {
        return reject(res, 409, "Chave de idempotência já utilizada por outro pedido.");
      }
      const attempt = first<{ id: number | string }>(await db.execute(sql`SELECT id
        FROM chassicore_payment_attempts WHERE order_id=${previous.id} LIMIT 1`));
      if (!attempt) throw new Error("chassicore_payment_attempt_missing");
      checkout = {
        kind: "existing",
        orderId: Number(previous.id),
        orderNumber: previous.order_number,
        attemptId: Number(attempt.id),
        paymentStatus: previous.payment_status,
      };
    }

    if (checkout.kind === "conflict") return reject(res, 409, "Chave de idempotência já utilizada por outro pedido.");
    if (checkout.kind === "product_missing") return reject(res, 404, "Produto não encontrado.");
    if (checkout.kind === "unavailable") return reject(res, 409, "Produto indisponível ou estoque insuficiente.");
    if (checkout.kind === "vin_quantity") return reject(res, 409, "Para estoque individualizado por chassi, faça um pedido por unidade.");
    if (checkout.kind === "professional_pending") return reject(res, 409, "A autorização profissional precisa estar aprovada antes da compra.");
    if (checkout.kind === "vehicle_pending") return reject(res, 409, "A autorização de acesso ao veículo precisa estar aprovada antes da compra.");
    if (checkout.kind === "invalid_authorization") return reject(res, 400, "Autorização de veículo não aplicável a este produto.");

    if (checkout.paymentStatus !== "pending") {
      res.status(checkout.kind === "created" ? 201 : 200).json({
        orderId: checkout.orderId,
        orderNumber: checkout.orderNumber,
        paymentStatus: checkout.paymentStatus,
        payment: null,
      });
      return;
    }

    try {
      const synced = await syncChassiCorePaymentAttempt(db, checkout.attemptId, client, true);
      res.status(checkout.kind === "created" ? 201 : 200).json({
        orderId: checkout.orderId,
        orderNumber: checkout.orderNumber,
        paymentStatus: synced.paymentStatus,
        refundedCents: synced.refundedCents,
        paymentReview: synced.review,
        payment: {
          amount: synced.charge.amount,
          expiresAt: synced.charge.expires_at,
          pixCopyPaste: !synced.review && synced.paymentStatus === "pending" && synced.charge.status === "active"
            ? synced.charge.pix_copy_paste : null,
          qrCodePngBase64: !synced.review && synced.paymentStatus === "pending" && synced.charge.status === "active"
            ? synced.charge.qr_code_png_base64 : null,
        },
      });
      return;
    } catch (error) {
      if (error instanceof ChassiCorePaymentReviewError) {
        res.status(409).json({
          error: "Os dados da cobrança não coincidem com o pedido. O pagamento foi encaminhado para revisão.",
          orderId: checkout.orderId,
          orderNumber: checkout.orderNumber,
          paymentReview: true,
        });
        return;
      }
      if (!(error instanceof ValidraApiError)) throw error;
      console.error("[ChassiCore ValidraPay] Charge request failed", { code: error.code, requestId: error.requestId });
      res.status(503).json({
        error: "O pedido foi reservado, mas a cobrança ainda não foi confirmada. Consulte o pedido antes de tentar novamente.",
        orderNumber: checkout.orderNumber,
      });
      return;
    }
  }));

  routes.post("/orders/:id/payment", handle(async (req, res) => {
    const orderId = routeId.safeParse(req.params.id);
    if (!orderId.success || !z.object({}).strict().safeParse(req.body).success) return reject(res, 400, "Pedido inválido.");
    const db = await dbReady();
    const account = await accountForSession(db, req);
    if (!account) return reject(res, 401, "Entre novamente na sua conta.");
    const order = first<{ order_number: string; payment_status: PaymentStatus; attempt_id: number | string | null }>(
      await db.execute(sql`SELECT o.order_number,o.payment_status,a.id AS attempt_id
        FROM chassicore_commercial_orders o LEFT JOIN chassicore_payment_attempts a ON a.order_id=o.id
        WHERE o.id=${orderId.data} AND o.account_id=${account.id} LIMIT 1`),
    );
    if (!order) return reject(res, 404, "Pedido não encontrado.");
    if (order.payment_status !== "pending") {
      res.json({ orderId: orderId.data, orderNumber: order.order_number, paymentStatus: order.payment_status, payment: null });
      return;
    }
    if (!order.attempt_id) return reject(res, 409, "Este pedido não possui uma tentativa de pagamento.");
    let client;
    try {
      client = await readyChassiCorePaymentClient(paymentRuntime);
    } catch (error) {
      if (!(error instanceof ValidraApiError)) throw error;
      console.error("[ChassiCore ValidraPay] Readiness check failed", { code: error.code, requestId: error.requestId });
      return reject(res, 503, "ValidraPay indisponível. A conciliação tentará novamente.");
    }
    if (!client) return reject(res, 503, "Cobranças reais estão desativadas ou o provedor ainda não está pronto.");
    try {
      const synced = await syncChassiCorePaymentAttempt(db, Number(order.attempt_id), client, true);
      res.json({
        orderId: orderId.data,
        orderNumber: order.order_number,
        paymentStatus: synced.paymentStatus,
        refundedCents: synced.refundedCents,
        paymentReview: synced.review,
        payment: {
          amount: synced.charge.amount,
          expiresAt: synced.charge.expires_at,
          pixCopyPaste: !synced.review && synced.paymentStatus === "pending" && synced.charge.status === "active"
            ? synced.charge.pix_copy_paste : null,
          qrCodePngBase64: !synced.review && synced.paymentStatus === "pending" && synced.charge.status === "active"
            ? synced.charge.qr_code_png_base64 : null,
        },
      });
    } catch (error) {
      if (error instanceof ChassiCorePaymentReviewError) {
        res.status(409).json({
          error: "Os dados da cobrança não coincidem com o pedido. O pagamento foi encaminhado para revisão.",
          orderId: orderId.data,
          orderNumber: order.order_number,
          paymentReview: true,
        });
        return;
      }
      if (!(error instanceof ValidraApiError)) throw error;
      console.error("[ChassiCore ValidraPay] Charge resume failed", { code: error.code, requestId: error.requestId });
      return reject(res, 503, "Não foi possível consultar a cobrança. A conciliação tentará novamente.");
    }
  }));

  routes.get("/admin/commerce/orders", adminOnly, handle(async (req, res) => {
    const parsed = z.object({
      status: z.enum(["all", "pending", "approved", "refused", "expired", "cancelled", "refunded"]).default("all"),
      before: z.coerce.number().int().min(1).max(2147483647).default(2147483647),
    }).strict().safeParse(req.query);
    if (!parsed.success) return reject(res, 400, "Filtro de pedidos inválido.");
    const db = await dbReady();
    const statusFilter = parsed.data.status === "all" ? sql`1=1` : sql`o.payment_status=${parsed.data.status}`;
    const items = rows<Record<string, unknown>>(await db.execute(sql`SELECT ${orderFields},a.phone,
      p.protected_supply AS protectedSupply,
      u.vin AS vehicleIdentificationNumber,u.status AS vinUnitStatus,
      COALESCE((SELECT r.refunded_cents FROM chassicore_payment_attempts pa
        JOIN chassicore_payment_reconciliation r ON r.attempt_id=pa.id WHERE pa.order_id=o.id LIMIT 1),0) AS refundedCents,
      EXISTS(SELECT 1 FROM chassicore_payment_attempts pa
        JOIN chassicore_payment_reconciliation r ON r.attempt_id=pa.id
        WHERE pa.order_id=o.id AND r.state='review') AS paymentReview
      FROM chassicore_commercial_orders o JOIN chassicore_accounts a ON a.id=o.account_id
      JOIN chassicore_commercial_products p ON p.id=o.product_id
      LEFT JOIN chassicore_commercial_vin_units u ON u.current_order_id=o.id
      WHERE ${statusFilter} AND o.id<${parsed.data.before} ORDER BY o.id DESC LIMIT 51`));
    const page = items.slice(0, 50);
    res.json({ orders: page.map(order => ({
      ...order,
      id: Number(order.id),
      quantity: Number(order.quantity),
      unitPriceCents: Number(order.unitPriceCents),
      totalCents: Number(order.totalCents),
      revision: Number(order.revision),
      protectedSupply: Boolean(Number(order.protectedSupply)),
      vinInventoryUnit: typeof order.vinUnitStatus === "string",
      vehicleIdentificationNumber: typeof order.vehicleIdentificationNumber === "string" ? order.vehicleIdentificationNumber : null,
      refundedCents: Number(order.refundedCents),
      paymentReview: Boolean(Number(order.paymentReview)),
    })), next: items.length > 50 ? Number(page[49].id) : null, chargesEnabled: paymentRuntime.chargesEnabled(), paymentProvider: "validrapay" });
  }));

  routes.get("/admin/commerce/orders/:id/history", adminOnly, handle(async (req, res) => {
    const orderId = routeId.safeParse(req.params.id);
    if (!orderId.success) return reject(res, 400, "Pedido inválido.");
    const db = await dbReady();
    const order = first<{ id: number }>(await db.execute(sql`SELECT id FROM chassicore_commercial_orders WHERE id=${orderId.data}`));
    if (!order) return reject(res, 404, "Pedido não encontrado.");
    const entries = rows<Record<string, unknown>>(await db.execute(sql`SELECT revision,action,actor_role AS actorRole,
      payment_status AS paymentStatus,authorization_status AS authorizationStatus,supply_status AS supplyStatus,
      created_at AS createdAt FROM chassicore_commercial_order_history WHERE order_id=${orderId.data}
      ORDER BY revision DESC LIMIT 100`));
    res.json({ entries });
  }));

  routes.post("/admin/commerce/orders/:id/cancel", adminOnly, handle(async (req, res) => {
    const orderId = routeId.safeParse(req.params.id);
    const parsed = z.object({ expectedRevision: z.number().int().min(1).max(2147483646) }).strict().safeParse(req.body);
    if (!orderId.success || !parsed.success) return reject(res, 400, "Pedido ou revisão inválidos.");
    const db = await dbReady();
    const result = await db.transaction(async tx => {
      const order = first<{ product_id: number; quantity: number; payment_status: PaymentStatus; authorization_status: string; supply_status: string; revision: number }>(
        await tx.execute(sql`SELECT product_id,quantity,payment_status,authorization_status,supply_status,revision
          FROM chassicore_commercial_orders WHERE id=${orderId.data} FOR UPDATE`),
      );
      if (!order) return "missing" as const;
      if (Number(order.revision) !== parsed.data.expectedRevision) return "conflict" as const;
      if (order.payment_status === "approved" || order.payment_status === "refunded") return "refund_required" as const;
      if (["cancelled", "expired", "refused"].includes(order.payment_status)) return "invalid" as const;
      const attempt = first<{ status: PaymentStatus }>(await tx.execute(sql`SELECT status
        FROM chassicore_payment_attempts WHERE order_id=${orderId.data} FOR UPDATE`));
      if (attempt?.status === "pending") return "provider_pending" as const;
      const product = first<{ stock_quantity: number; reserved_quantity: number; stock_revision: number }>(
        await tx.execute(sql`SELECT stock_quantity,reserved_quantity,stock_revision FROM chassicore_commercial_products
          WHERE id=${order.product_id} FOR UPDATE`),
      );
      if (!product || Number(product.reserved_quantity) < Number(order.quantity)) return "inventory_conflict" as const;
      const vinMode = first<{ product_id: number | string }>(await tx.execute(sql`SELECT product_id
        FROM chassicore_commercial_vin_products WHERE product_id=${order.product_id} FOR UPDATE`));
      const vinUnit = vinMode ? first<{ id: number | string; status: string }>(await tx.execute(sql`SELECT id,status
        FROM chassicore_commercial_vin_units
        WHERE current_order_id=${orderId.data} FOR UPDATE`)) : undefined;
      if (vinMode && (Number(order.quantity) !== 1 || !vinUnit || vinUnit.status !== "reserved")) {
        return "inventory_conflict" as const;
      }
      const next = Number(product.reserved_quantity) - Number(order.quantity);
      const nextRevision = Number(order.revision) + 1;
      await tx.execute(sql`UPDATE chassicore_commercial_products
        SET reserved_quantity=${next},stock_revision=stock_revision+1 WHERE id=${order.product_id}`);
      await tx.execute(sql`INSERT INTO chassicore_stock_movements
        (product_id,quantity_delta,stock_quantity_after,reserved_quantity_after,reason,order_id)
        VALUES(${order.product_id},${Number(order.quantity)},${Number(product.stock_quantity)},${next},'release',${orderId.data})`);
      if (vinUnit) {
        await tx.execute(sql`UPDATE chassicore_commercial_vin_units
          SET status='available',current_order_id=NULL
          WHERE id=${vinUnit.id} AND status='reserved'`);
        await tx.execute(sql`INSERT INTO chassicore_commercial_vin_events(unit_id,order_id,action,actor_role)
          VALUES(${vinUnit.id},${orderId.data},'released','admin')`);
      }
      await tx.execute(sql`UPDATE chassicore_commercial_orders SET payment_status='cancelled',
        supply_status='cancelled',revision=${nextRevision} WHERE id=${orderId.data}`);
      await tx.execute(sql`INSERT INTO chassicore_commercial_order_history
        (order_id,revision,action,actor_role,payment_status,authorization_status,supply_status)
        VALUES(${orderId.data},${nextRevision},'cancelled','admin','cancelled',${order.authorization_status},'cancelled')`);
      return "saved" as const;
    });
    if (result === "missing") return reject(res, 404, "Pedido não encontrado.");
    if (result === "conflict") return reject(res, 409, "Pedido alterado por outra sessão. Atualize a lista.");
    if (result === "refund_required") return reject(res, 409, "Pedido pago: não é possível cancelar sem integração de reembolso.");
    if (result === "provider_pending") return reject(res, 409, "A cobrança ainda pode ser paga. Aguarde a confirmação de expiração ou cancelamento do provedor.");
    if (result === "inventory_conflict") return reject(res, 409, "Reserva de estoque inconsistente; solicite conciliação administrativa.");
    if (result === "invalid") return reject(res, 409, "O pedido já está encerrado.");
    res.json({ success: true });
  }));

  routes.post("/admin/commerce/orders/:id/supply", adminOnly, handle(async (req, res) => {
    const orderId = routeId.safeParse(req.params.id);
    const parsed = z.object({
      action: z.enum(["ready", "replenishment", "fulfilled"]),
      expectedRevision: z.number().int().min(1).max(2147483646),
    }).strict().safeParse(req.body);
    if (!orderId.success || !parsed.success) return reject(res, 400, "Ação de fornecimento inválida.");
    const db = await dbReady();
    const result = await db.transaction(async tx => {
      const order = first<{
        payment_status: PaymentStatus;
        authorization_status: string;
        revision: number;
        account_id: number;
        product_id: number;
        vehicle_authorization_id: number | null;
        protected_supply: number;
        vin_inventory: number | boolean;
      }>(
        await tx.execute(sql`SELECT o.payment_status,o.authorization_status,o.revision,o.account_id,o.product_id,
            o.vehicle_authorization_id,p.protected_supply,
            EXISTS(SELECT 1 FROM chassicore_commercial_vin_products vp
              WHERE vp.product_id=o.product_id) AS vin_inventory
          FROM chassicore_commercial_orders o
          JOIN chassicore_commercial_products p ON p.id=o.product_id
          WHERE o.id=${orderId.data} FOR UPDATE`),
      );
      if (!order) return "missing" as const;
      if (Number(order.revision) !== parsed.data.expectedRevision) return "conflict" as const;
      if (order.payment_status !== "approved") return "payment_pending" as const;
      if (Number(order.vin_inventory) && parsed.data.action !== "fulfilled") return "vin_auto_supply" as const;
      if (!["not_required", "approved"].includes(order.authorization_status)) return "authorization_pending" as const;
      if (Number(order.protected_supply)) {
        if (order.authorization_status !== "approved" || order.vehicle_authorization_id === null) return "authorization_pending" as const;
        const professional = first<{ status: string }>(await tx.execute(sql`SELECT status
          FROM chassicore_professional_authorizations WHERE account_id=${order.account_id} FOR UPDATE`));
        const vehicleAuthorization = first<{ status: string }>(await tx.execute(sql`SELECT status
          FROM chassicore_vehicle_access_authorizations WHERE id=${order.vehicle_authorization_id}
            AND account_id=${order.account_id} AND product_id=${order.product_id} FOR UPDATE`));
        if (professional?.status !== "approved" || vehicleAuthorization?.status !== "approved") return "authorization_pending" as const;
      }
      if (Number(order.vin_inventory)) {
        const vinUnit = first<{ id: number | string; status: string }>(await tx.execute(sql`SELECT id,status
          FROM chassicore_commercial_vin_units WHERE current_order_id=${orderId.data} FOR UPDATE`));
        if (!vinUnit || !["reserved", "held", "sold"].includes(vinUnit.status)) return "vin_inventory_conflict" as const;
        if (vinUnit.status !== "sold") {
          await tx.execute(sql`UPDATE chassicore_commercial_vin_units
            SET status='sold' WHERE id=${vinUnit.id} AND current_order_id=${orderId.data}`);
          await tx.execute(sql`INSERT INTO chassicore_commercial_vin_events(unit_id,order_id,action,actor_role)
            VALUES(${vinUnit.id},${orderId.data},'sold','admin')`);
        }
      }
      const revision = Number(order.revision) + 1;
      await tx.execute(sql`UPDATE chassicore_commercial_orders SET supply_status=${parsed.data.action},
        revision=${revision} WHERE id=${orderId.data}`);
      await tx.execute(sql`INSERT INTO chassicore_commercial_order_history
        (order_id,revision,action,actor_role,payment_status,authorization_status,supply_status)
        VALUES(${orderId.data},${revision},${parsed.data.action},'admin',${order.payment_status},
        ${order.authorization_status},${parsed.data.action})`);
      return "saved" as const;
    });
    if (result === "missing") return reject(res, 404, "Pedido não encontrado.");
    if (result === "conflict") return reject(res, 409, "Pedido alterado por outra sessão. Atualize a lista.");
    if (result === "payment_pending") return reject(res, 409, "A aprovação financeira precisa ser confirmada pelo provedor.");
    if (result === "authorization_pending") return reject(res, 409, "A autorização profissional e do veículo ainda não está aprovada.");
    if (result === "vin_auto_supply") return reject(res, 409, "O chassi reservado é liberado automaticamente após pagamento e autorizações aplicáveis.");
    if (result === "vin_inventory_conflict") return reject(res, 409, "Unidade VIN inconsistente; solicite conciliação administrativa.");
    res.json({ success: true });
  }));

  routes.get("/admin/commerce/finance", adminOnly, handle(async (_req, res) => {
    const db = await dbReady();
    const values = first<Record<string, number | string>>(await db.execute(sql`SELECT
      COALESCE(SUM(CASE WHEN o.payment_status='approved' AND o.paid_at>=UTC_DATE()
        THEN GREATEST(o.total_cents-COALESCE(r.refunded_cents,0),0) ELSE 0 END),0) AS dailyCents,
      COALESCE(SUM(CASE WHEN o.payment_status='approved' AND o.paid_at>=DATE_SUB(UTC_DATE(),INTERVAL 6 DAY)
        THEN GREATEST(o.total_cents-COALESCE(r.refunded_cents,0),0) ELSE 0 END),0) AS weeklyCents,
      COALESCE(SUM(CASE WHEN o.payment_status='approved' AND o.paid_at>=DATE_FORMAT(UTC_DATE(),'%Y-%m-01')
        THEN GREATEST(o.total_cents-COALESCE(r.refunded_cents,0),0) ELSE 0 END),0) AS monthlyCents,
      COALESCE(SUM(CASE WHEN o.payment_status='approved'
        THEN GREATEST(o.total_cents-COALESCE(r.refunded_cents,0),0) ELSE 0 END),0) AS totalCents,
      COALESCE(SUM(COALESCE(r.refunded_cents,0)),0) AS refundedCents,
      COALESCE(SUM(o.payment_status='approved'),0) AS approvedCount,
      COALESCE(SUM(o.payment_status='pending'),0) AS pendingCount,
      COALESCE(SUM(o.payment_status='refused'),0) AS refusedCount,
      COALESCE(SUM(o.payment_status='expired'),0) AS expiredCount,
      COALESCE(SUM(o.payment_status='cancelled'),0) AS cancelledCount,
      COALESCE(SUM(o.payment_status='refunded'),0) AS refundedCount,
      COALESCE(SUM(o.payment_status='approved' AND COALESCE(r.refunded_cents,0)>0),0) AS partialRefundCount,
      COALESCE(SUM(r.state='review'),0) AS reviewCount,
      COALESCE(SUM(CASE WHEN r.state='review' THEN o.total_cents ELSE 0 END),0) AS reviewCents
      FROM chassicore_commercial_orders o
      LEFT JOIN chassicore_payment_attempts a ON a.order_id=o.id
      LEFT JOIN chassicore_payment_reconciliation r ON r.attempt_id=a.id`));
    const [popularRows, bestSellingRows] = await Promise.all([
      db.execute(sql`SELECT MAX(brand_name) AS brandName,MAX(model_name) AS modelName,
        model_year AS year,manufacture_year AS manufacture,COUNT(*) AS requests,
        COUNT(DISTINCT account_id) AS customers
        FROM chassicore_model_interest
        WHERE interest_day>=DATE_SUB(UTC_DATE(),INTERVAL 29 DAY)
        GROUP BY brand_code,model_code,model_year,manufacture_year
        ORDER BY requests DESC LIMIT 10`),
      db.execute(sql`SELECT product_id AS productId,MAX(brand_name) AS brandName,MAX(model_name) AS modelName,
        MAX(commercial_version) AS version,COUNT(*) AS orders,SUM(quantity) AS sold
        FROM chassicore_commercial_orders WHERE payment_status='approved'
        GROUP BY product_id ORDER BY sold DESC LIMIT 10`),
    ]);
    res.json({
      dailyCents: Number(values?.dailyCents || 0), weeklyCents: Number(values?.weeklyCents || 0),
      monthlyCents: Number(values?.monthlyCents || 0), totalCents: Number(values?.totalCents || 0),
      refundedCents: Number(values?.refundedCents || 0),
      approvedCount: Number(values?.approvedCount || 0), pendingCount: Number(values?.pendingCount || 0),
      refusedCount: Number(values?.refusedCount || 0), expiredCount: Number(values?.expiredCount || 0),
      cancelledCount: Number(values?.cancelledCount || 0), refundedCount: Number(values?.refundedCount || 0),
      partialRefundCount: Number(values?.partialRefundCount || 0),
      paymentReviewCount: Number(values?.reviewCount || 0),
      paymentReviewCents: Number(values?.reviewCents || 0),
      popular: rows<Record<string, unknown>>(popularRows).map(item => ({
        ...item, year: Number(item.year), manufacture: Number(item.manufacture),
        requests: Number(item.requests), customers: Number(item.customers),
      })),
      bestSelling: rows<Record<string, unknown>>(bestSellingRows).map(item => ({
        ...item, productId: Number(item.productId), orders: Number(item.orders), sold: Number(item.sold),
      })),
      chargesEnabled: paymentRuntime.chargesEnabled(),
    });
  }));

  routes.get("/admin/commerce/movements", adminOnly, handle(async (_req, res) => {
    const db = await dbReady();
    const [stock, references, authorizations, orders] = await Promise.all([
      db.execute(sql`SELECT m.id,m.product_id AS entityId,p.brand_name AS brandName,p.model_name AS modelName,
        m.reason AS action,m.quantity_delta AS delta,m.stock_quantity_after AS stockQuantity,
        m.reserved_quantity_after AS reservedQuantity,m.created_at AS createdAt
        FROM chassicore_stock_movements m JOIN chassicore_commercial_products p ON p.id=m.product_id
        ORDER BY m.id DESC LIMIT 100`),
      db.execute(sql`SELECT id,imported_rows AS count,created_at AS createdAt
        FROM chassicore_reference_import_batches ORDER BY created_at DESC LIMIT 100`),
      db.execute(sql`SELECT id,authorization_type AS type,status,actor_role AS actorRole,created_at AS createdAt
        FROM chassicore_authorization_events ORDER BY id DESC LIMIT 100`),
      db.execute(sql`SELECT h.order_id AS entityId,h.action,h.actor_role AS actorRole,
        h.payment_status AS paymentStatus,h.authorization_status AS authorizationStatus,
        h.supply_status AS supplyStatus,h.created_at AS createdAt
        FROM chassicore_commercial_order_history h ORDER BY h.order_id DESC,h.revision DESC LIMIT 100`),
    ]);
    const entries: Record<string, unknown>[] = [
      ...rows<Record<string, unknown>>(stock).map(item => ({ ...item, type: "stock" })),
      ...rows<Record<string, unknown>>(references).map(item => ({ ...item, type: "reference_import", action: "imported" })),
      ...rows<Record<string, unknown>>(authorizations).map(item => ({ ...item, type: "authorization", entityId: item.id, action: item.status })),
      ...rows<Record<string, unknown>>(orders).map(item => ({ ...item, type: "order" })),
    ];
    entries.sort((a, b) => new Date(String(b["createdAt"])).getTime() - new Date(String(a["createdAt"])).getTime());
    res.json({ entries: entries.slice(0, 100) });
  }));

  routes.get("/admin/commerce/settings", adminOnly, handle(async (_req, res) => {
    const db = await dbReady();
    const settings = first<{ supplier_channel_url: string | null; revision: number; updated_at: unknown }>(
      await db.execute(sql`SELECT supplier_channel_url,revision,updated_at FROM chassicore_commercial_settings WHERE id=1`),
    );
    res.json({
      supplierChannelUrl: settings?.supplier_channel_url ?? "",
      revision: Number(settings?.revision || 1),
      updatedAt: settings?.updated_at ?? null,
      paymentProvider: "validrapay",
      chargesEnabled: paymentRuntime.chargesEnabled(),
      checkoutMessage: paymentRuntime.chargesEnabled()
        ? "O checkout consulta a prontidão da conta ValidraPay antes de criar cada cobrança."
        : "A integração ValidraPay está preparada; cobranças reais permanecem desativadas por configuração.",
    });
  }));

  routes.post("/admin/commerce/settings", adminOnly, handle(async (req, res) => {
    const parsed = z.object({
      supplierChannelUrl: z.union([z.literal(""), z.string().trim().url().max(2048)]),
      expectedRevision: z.number().int().min(1).max(2147483646),
    }).strict().safeParse(req.body);
    if (!parsed.success) return reject(res, 400, "Configuração inválida.");
    if (parsed.data.supplierChannelUrl) {
      const url = new URL(parsed.data.supplierChannelUrl);
      if (url.protocol !== "https:" || url.username || url.password) return reject(res, 400, "O canal do fornecedor deve usar HTTPS e não pode incluir credenciais na URL.");
    }
    const db = await dbReady();
    const result = await db.transaction(async tx => {
      const current = first<{ revision: number; supplier_channel_url: string | null }>(
        await tx.execute(sql`SELECT revision,supplier_channel_url FROM chassicore_commercial_settings WHERE id=1 FOR UPDATE`),
      );
      if (!current) return "missing" as const;
      if (Number(current.revision) !== parsed.data.expectedRevision) return "conflict" as const;
      const revision = parsed.data.expectedRevision + 1;
      const channel = parsed.data.supplierChannelUrl || null;
      await tx.execute(sql`UPDATE chassicore_commercial_settings SET supplier_channel_url=${channel},revision=${revision} WHERE id=1`);
      await tx.execute(sql`INSERT INTO chassicore_commercial_settings_history(revision,supplier_channel_url)
        VALUES(${revision},${channel})`);
      return { revision, supplierChannelUrl: channel } as const;
    });
    if (result === "missing") return reject(res, 503, "Configuração ainda não inicializada.");
    if (result === "conflict") return reject(res, 409, "Configuração alterada por outra sessão. Atualize antes de salvar.");
    res.json({ ...result, chargesEnabled: paymentRuntime.chargesEnabled() });
  }));

  registerChassiCoreWallet(routes, { storage, accountForSession, adminOnly, handle, paymentRuntime });
}
