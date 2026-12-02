import { normalizeIdentityPhone, identityConflictFields } from "../shared/customerLookup";
import { sql } from "drizzle-orm";
import { getDb } from "./db";
import { isValidCPF, normalizeCpf } from "@shared/cpf";

export const CUSTOMER_ROUTES = ["site", "acompanhar", "gastos", "emprestimo"] as const;
export type CustomerRoute = (typeof CUSTOMER_ROUTES)[number];

type MainCustomer = {
  id: number;
  customerNumber?: number | null;
  name?: string | null;
  phone?: string | null;
  cpf?: string | null;
  email?: string | null;
  profilePhotoUrl?: string | null;
  cep?: string | null;
  street?: string | null;
  addressNumber?: string | null;
  neighborhood?: string | null;
  addressComplement?: string | null;
  city?: string | null;
  uf?: string | null;
  referredBy?: string | null;
  referredByPhone?: string | null;
  blocked?: number | boolean | null;
  deletedAt?: Date | string | null;
};

type IdentityInput = { phone?: string | null; cpf?: string | null; email?: string | null };

let infrastructureReady = false;
let infrastructurePromise: Promise<void> | null = null;

export function normalizeCustomerPhone(value: unknown): string {
  return normalizeIdentityPhone(value);
}

export function normalizeCustomerCpf(value: unknown): string {
  const cpf = normalizeCpf(value);
  return /^\d{11}$/.test(cpf) ? cpf : "";
}

export function normalizeCustomerEmail(value: unknown): string {
  const email = String(value ?? "").trim().toLowerCase();
  return /^\S+@\S+\.\S+$/.test(email) ? email : "";
}

export const isValidBrazilianCpf = isValidCPF;

async function rows(db: any, query: any): Promise<any[]> {
  const result = await db.execute(query);
  return (result[0] || result || []) as any[];
}

/**
 * Retorna o perfil principal ativo usando CPF, telefone ou e-mail normalizados.
 * A comparação é feita em JavaScript de propósito: evita funções SQL incompatíveis
 * e reconhece dados legados salvos com pontuação, espaços ou DDI.
 */
export async function findMainCustomerByIdentity(identity: IdentityInput, dbArg?: any): Promise<MainCustomer | null> {
  const db = dbArg || await getDb() as any;
  if (!db) return null;
  const phone = normalizeCustomerPhone(identity.phone);
  const cpf = normalizeCustomerCpf(identity.cpf);
  const email = normalizeCustomerEmail(identity.email);
  if (!phone && !cpf && !email) return null;

  const candidates = await rows(db, sql`
    SELECT id, customerNumber, name, phone, cpf, email, cep, street, addressNumber, neighborhood, addressComplement, city, uf, referredBy, referredByPhone, profilePhotoUrl, blocked, deletedAt
    FROM customers
    WHERE deletedAt IS NULL
  `);
  return candidates.find((customer: MainCustomer) =>
    identityConflictFields(customer, { phone, cpf, email }).length > 0
  ) || null;
}

export async function getRouteAccess(customerId: number, dbArg?: any): Promise<{ restricted: boolean; routes: CustomerRoute[] }> {
  const db = dbArg || await getDb() as any;
  if (!db) return { restricted: false, routes: [] };
  await ensureCustomerIdentityInfrastructure(db);
  const permissions = await rows(db, sql`
    SELECT route FROM customerRoutePermissions
    WHERE customerId=${customerId} AND status='approved'
  `);
  const restrictionRows = await rows(db, sql`
    SELECT route FROM customerRouteRestrictionReasons
    WHERE customerId=${customerId}
  `);
  const routes = permissions
    .map((row: any) => String(row.route || ""))
    .filter((route: string): route is CustomerRoute => (CUSTOMER_ROUTES as readonly string[]).includes(route));
  // Cliente legado sem permissao e sem motivo continua com acesso total.
  // Motivo ativo preserva a restricao mesmo quando nenhuma rota esta liberada.
  return { restricted: routes.length > 0 || restrictionRows.length > 0, routes };
}

export type CustomerRouteRestrictionReason = {
  reason: string;
  updatedBy: string | null;
  updatedAt: string | null;
};

export async function getCustomerRouteRestrictionReason(
  customerId: number,
  route: CustomerRoute,
  dbArg?: any,
): Promise<CustomerRouteRestrictionReason | null> {
  const db = dbArg || await getDb() as any;
  if (!db) return null;
  await ensureCustomerIdentityInfrastructure(db);
  const result = await rows(db, sql`
    SELECT reason, updatedBy, updatedAt
    FROM customerRouteRestrictionReasons
    WHERE customerId=${customerId} AND route=${route}
    LIMIT 1
  `);
  const row = result[0];
  const reason = String(row?.reason || '').trim();
  if (!reason) return null;
  return {
    reason,
    updatedBy: row?.updatedBy ? String(row.updatedBy) : null,
    updatedAt: row?.updatedAt ? new Date(row.updatedAt).toISOString() : null,
  };
}

export async function clearCustomerRouteRestrictionReason(customerId: number, route: CustomerRoute, dbArg?: any): Promise<void> {
  const db = dbArg || await getDb() as any;
  if (!db) return;
  await ensureCustomerIdentityInfrastructure(db);
  await db.execute(sql`DELETE FROM customerRouteRestrictionReasons WHERE customerId=${customerId} AND route=${route}`);
}

export async function setCustomerRouteRestrictionReason(
  customerId: number,
  route: CustomerRoute,
  reasonInput: string,
  updatedBy = 'Administrador',
  dbArg?: any,
): Promise<void> {
  const db = dbArg || await getDb() as any;
  if (!db) throw new Error('Banco de dados indisponível');
  await ensureCustomerIdentityInfrastructure(db);
  const reason = String(reasonInput || '').trim().slice(0, 500);
  if (!reason) {
    await clearCustomerRouteRestrictionReason(customerId, route, db);
    return;
  }
  await db.execute(sql`
    INSERT INTO customerRouteRestrictionReasons (customerId, route, reason, updatedBy, createdAt, updatedAt)
    VALUES (${customerId}, ${route}, ${reason}, ${updatedBy}, NOW(), NOW())
    ON DUPLICATE KEY UPDATE reason=VALUES(reason), updatedBy=VALUES(updatedBy), updatedAt=NOW()
  `);
}

export async function hasRouteAccess(customerId: number, route: CustomerRoute, dbArg?: any): Promise<{ allowed: boolean; restricted: boolean; routes: CustomerRoute[] }> {
  const access = await getRouteAccess(customerId, dbArg);
  return { ...access, allowed: !access.restricted || access.routes.includes(route) };
}

export type RouteReleaseMode = 'automatico' | 'manual';

export async function getRouteReleaseMode(route: CustomerRoute, dbArg?: any): Promise<RouteReleaseMode> {
  const db = dbArg || await getDb() as any;
  if (!db) return 'automatico';
  await ensureCustomerIdentityInfrastructure(db);
  const config = await rows(db, sql`SELECT releaseMode FROM customerRouteReleaseModes WHERE route=${route} LIMIT 1`);
  return config[0]?.releaseMode === 'manual' ? 'manual' : 'automatico';
}

export async function setRouteReleaseMode(route: CustomerRoute, mode: RouteReleaseMode, updatedBy = 'Administrador', dbArg?: any): Promise<RouteReleaseMode> {
  const db = dbArg || await getDb() as any;
  if (!db) throw new Error('Banco de dados indisponível');
  await ensureCustomerIdentityInfrastructure(db);
  await db.execute(sql`
    INSERT INTO customerRouteReleaseModes (route, releaseMode, updatedBy, updatedAt)
    VALUES (${route}, ${mode}, ${updatedBy}, NOW())
    ON DUPLICATE KEY UPDATE releaseMode=VALUES(releaseMode), updatedBy=VALUES(updatedBy), updatedAt=NOW()
  `);

  // Regra do ADM: ao deixar a rota em automático, nenhuma solicitação daquela
  // rota pode continuar presa em "Aguardando". Libera todas as pendências já
  // existentes e mantém o comportamento automático para as próximas solicitações.
  if (mode === 'automatico') {
    const pendingRequests = await rows(db, sql`
      SELECT customerId
      FROM customerAccessRequests
      WHERE route=${route} AND status='pending' AND pendingKey=1
      ORDER BY id ASC
    `);
    const customerIds = [...new Set(pendingRequests.map((request: any) => Number(request.customerId)).filter(Boolean))];
    for (const customerId of customerIds) {
      await releaseAutomaticRouteForCustomer(db, customerId, route, `Liberação automática (${updatedBy})`);
    }
  }

  return mode;
}

export async function listRouteReleaseModes(dbArg?: any): Promise<Record<CustomerRoute, RouteReleaseMode>> {
  const db = dbArg || await getDb() as any;
  const defaults: Record<CustomerRoute, RouteReleaseMode> = { site: 'automatico', acompanhar: 'automatico', gastos: 'automatico', emprestimo: 'automatico' };
  if (!db) return defaults;
  await ensureCustomerIdentityInfrastructure(db);
  const configs = await rows(db, sql`SELECT route, releaseMode FROM customerRouteReleaseModes`);
  for (const config of configs) {
    const route = String(config.route || '') as CustomerRoute;
    if ((CUSTOMER_ROUTES as readonly string[]).includes(route)) {
      defaults[route] = config.releaseMode === 'manual' ? 'manual' : 'automatico';
    }
  }
  return defaults;
}

async function syncLegacyLoanPermission(db: any, customerId: number, loanAllowed: boolean): Promise<void> {
  try {
    const customer = (await rows(db, sql`
      SELECT id, name, phone, cpf, email, profilePhotoUrl
      FROM customers
      WHERE id=${customerId} AND deletedAt IS NULL
      LIMIT 1
    `))[0];
    if (!customer) return;

    const phone = normalizeCustomerPhone(customer.phone);
    const cpf = normalizeCustomerCpf(customer.cpf);
    const loanClients = await rows(db, sql`SELECT id, phone, cpf FROM loanClients`);
    const relatedIds = loanClients.filter((loanClient: any) =>
      (phone && samePhone(loanClient.phone, phone)) ||
      (cpf && normalizeCustomerCpf(loanClient.cpf) === cpf)
    ).map((loanClient: any) => Number(loanClient.id)).filter(Boolean);

    if (relatedIds.length) {
      await db.execute(sql`UPDATE loanClients SET loanEnabled=${loanAllowed ? 1 : 0}, updatedAt=NOW() WHERE id IN (${sql.raw(relatedIds.join(','))})`);
      return;
    }

    // Somente uma liberação EXPLÍCITA da rota Empréstimos pode criar o espelho
    // operacional. Clientes legados sem restrição continuam preservados e não
    // são cadastrados em massa no módulo financeiro apenas por abrir o sistema.
    if (!loanAllowed) return;
    const explicitLoanPermission = await rows(db, sql`
      SELECT 1 AS allowed
      FROM customerRoutePermissions
      WHERE customerId=${customerId} AND route='emprestimo' AND status='approved'
      LIMIT 1
    `);
    if (!explicitLoanPermission.length) return;

    // O módulo financeiro só recebe um cadastro quando a identidade principal
    // está completa. Isso evita loanClients técnicos/incompletos.
    const name = String(customer.name || '').trim();
    const email = normalizeCustomerEmail(customer.email);
    const profilePhotoUrl = String(customer.profilePhotoUrl || '').trim();
    if (!name || !phone || !cpf || !email || !profilePhotoUrl) return;

    const profiles = await rows(db, sql`
      SELECT creditLimit, interestRate, maxDays, defaultPaymentTypes
      FROM loanProfiles
      WHERE slug='bronze' AND isActive=1
      LIMIT 1
    `);
    const profile = profiles[0] || {};
    const creditLimit = Number(profile.creditLimit ?? 500);
    const interestRate = Number(profile.interestRate ?? 5);
    const maxDays = Number(profile.maxDays ?? 30);
    const allowedPaymentTypes = String(profile.defaultPaymentTypes || 'diario');

    await db.execute(sql`
      INSERT INTO loanClients (
        userId, name, cpf, phone, status, profileSlug, creditLimit,
        interestRate, maxDays, loanEnabled, allowedPaymentTypes
      )
      VALUES (
        1, ${name}, ${cpf}, ${phone}, 'ativo', 'bronze', ${creditLimit},
        ${interestRate}, ${maxDays}, 1, ${allowedPaymentTypes}
      )
    `);
    console.log(`[LoanAccess] cliente ${customerId} criado automaticamente em loanClients pela rota emprestimo.`);
  } catch (error: any) {
    console.warn('[customerAccess] espelho de Empréstimos não sincronizado:', error?.message);
  }
}

export async function setCustomerRoutePermissions(
  customerId: number,
  routesInput: string[],
  grantedBy = "Administrador",
  dbArg?: any,
): Promise<CustomerRoute[]> {
  const db = dbArg || await getDb() as any;
  if (!db) throw new Error("Banco de dados indisponível");
  await ensureCustomerIdentityInfrastructure(db);
  const routes = [...new Set(routesInput.filter((route): route is CustomerRoute => (CUSTOMER_ROUTES as readonly string[]).includes(route)))];
  await db.execute(sql`DELETE FROM customerRoutePermissions WHERE customerId=${customerId}`);
  for (const route of routes) {
    await db.execute(sql`
      INSERT INTO customerRoutePermissions (customerId, route, status, grantedBy, grantedAt, updatedAt)
      VALUES (${customerId}, ${route}, 'approved', ${grantedBy}, NOW(), NOW())
    `);
    // Ao liberar novamente uma rota, remove o motivo antigo para ele não reaparecer ao cliente.
    await clearCustomerRouteRestrictionReason(customerId, route, db);
  }
  await syncLegacyLoanPermission(db, customerId, routes.includes('emprestimo'));
  return routes;
}

async function releaseAutomaticRouteForCustomer(db: any, customerId: number, route: CustomerRoute, grantedBy: string): Promise<void> {
  const access = await getRouteAccess(customerId, db);

  // Cliente legado sem restrição já possui acesso total. Nesse caso, apenas
  // finalizamos a pendência para não transformar o acesso total em acesso parcial.
  if (access.restricted && !access.routes.includes(route)) {
    await setCustomerRoutePermissions(customerId, [...access.routes, route], grantedBy, db);
  }

  await db.execute(sql`
    UPDATE customerAccessRequests
    SET status='approved', pendingKey=NULL, analyzedAt=NOW(), analyzedBy=${grantedBy}
    WHERE customerId=${customerId} AND route=${route} AND status='pending' AND pendingKey=1
  `);
}

export async function reconcileLegacyLoanPermissions(dbArg?: any): Promise<number> {
  const db = dbArg || await getDb() as any;
  if (!db) return 0;
  await ensureCustomerIdentityInfrastructure(db);
  const customers = await rows(db, sql`SELECT id FROM customers WHERE deletedAt IS NULL`);
  let synchronized = 0;
  for (const customer of customers) {
    const customerId = Number(customer.id);
    if (!customerId) continue;
    const access = await getRouteAccess(customerId, db);
    await syncLegacyLoanPermission(db, customerId, !access.restricted || access.routes.includes('emprestimo'));
    synchronized++;
  }
  return synchronized;
}

export type CustomerRouteState = {
  allowed: boolean;
  pending: boolean;
  denied: boolean;
  retryAtMs: number | null;
  daysRemaining: number;
};

const ROUTE_DENIAL_COOLDOWN_MS = 15 * 24 * 60 * 60 * 1000;

export async function getCustomerRouteStates(customerId: number, dbArg?: any): Promise<Record<CustomerRoute, CustomerRouteState>> {
  const db = dbArg || await getDb() as any;
  const access = await getRouteAccess(customerId, db);
  const defaults = Object.fromEntries(CUSTOMER_ROUTES.map((route) => [route, {
    allowed: !access.restricted || access.routes.includes(route),
    pending: false,
    denied: false,
    retryAtMs: null,
    daysRemaining: 0,
  }])) as Record<CustomerRoute, CustomerRouteState>;
  if (!db || !access.restricted) return defaults;

  const requests = await rows(db, sql`
    SELECT route, status, UNIX_TIMESTAMP(COALESCE(analyzedAt, createdAt)) * 1000 AS actionAtMs
    FROM customerAccessRequests
    WHERE customerId=${customerId}
    ORDER BY id DESC
  `);
  for (const route of CUSTOMER_ROUTES) {
    if (defaults[route].allowed) continue;
    const latest = requests.find((request: any) => String(request.route) === route);
    if (!latest) continue;
    if (String(latest.status) === 'pending') {
      defaults[route].pending = true;
      continue;
    }
    if (String(latest.status) === 'denied') {
      const retryAtMs = Number(latest.actionAtMs || 0) + ROUTE_DENIAL_COOLDOWN_MS;
      const remainingMs = retryAtMs - Date.now();
      defaults[route].denied = true;
      defaults[route].retryAtMs = retryAtMs;
      defaults[route].daysRemaining = Math.max(0, Math.ceil(remainingMs / (24 * 60 * 60 * 1000)));
    }
  }
  return defaults;
}

export async function requestCustomerRouteAccess(customerId: number, route: CustomerRoute, dbArg?: any): Promise<{ created: boolean; pending: boolean; cooldown: boolean; retryAtMs: number | null; daysRemaining: number }> {
  const db = dbArg || await getDb() as any;
  if (!db) throw new Error("Banco de dados indisponível");
  await ensureCustomerIdentityInfrastructure(db);

  // A fonte de verdade é o modo configurado no ADM. Em automático, nenhuma
  // chamada pode criar ou manter uma solicitação pendente.
  const releaseMode = await getRouteReleaseMode(route, db);
  if (releaseMode === 'automatico') {
    await releaseAutomaticRouteForCustomer(db, customerId, route, 'Liberação automática');
    return { created: false, pending: false, cooldown: false, retryAtMs: null, daysRemaining: 0 };
  }

  const pending = await rows(db, sql`
    SELECT id FROM customerAccessRequests
    WHERE customerId=${customerId} AND route=${route} AND pendingKey=1
    LIMIT 1
  `);
  if (pending.length) return { created: false, pending: true, cooldown: false, retryAtMs: null, daysRemaining: 0 };

  const denied = await rows(db, sql`
    SELECT UNIX_TIMESTAMP(COALESCE(analyzedAt, createdAt)) * 1000 AS actionAtMs
    FROM customerAccessRequests
    WHERE customerId=${customerId} AND route=${route} AND status='denied'
    ORDER BY id DESC LIMIT 1
  `);
  if (denied[0]?.actionAtMs) {
    const retryAtMs = Number(denied[0].actionAtMs) + ROUTE_DENIAL_COOLDOWN_MS;
    const remainingMs = retryAtMs - Date.now();
    if (remainingMs > 0) {
      return { created: false, pending: false, cooldown: true, retryAtMs, daysRemaining: Math.ceil(remainingMs / (24 * 60 * 60 * 1000)) };
    }
  }

  await db.execute(sql`
    INSERT INTO customerAccessRequests (customerId, route, status, pendingKey, createdAt)
    VALUES (${customerId}, ${route}, 'pending', 1, NOW())
  `);
  return { created: true, pending: true, cooldown: false, retryAtMs: null, daysRemaining: 0 };
}

export async function ensureCustomerIdentityInfrastructure(dbArg?: any): Promise<void> {
  if (infrastructureReady) return;
  if (infrastructurePromise) return infrastructurePromise;
  infrastructurePromise = (async () => {
    const db = dbArg || await getDb() as any;
    if (!db) return;
    try {
      const customerColumns = await rows(db, sql`SHOW COLUMNS FROM customers`);
      const customerColumnNames = new Set(customerColumns.map((column: any) => String(column.Field || "").toLowerCase()));
      if (!customerColumnNames.has("normalizedphone")) {
        await db.execute(sql.raw("ALTER TABLE customers ADD COLUMN normalizedPhone VARCHAR(16) NULL"));
      }
      if (!customerColumnNames.has("normalizedcpf")) {
        await db.execute(sql.raw("ALTER TABLE customers ADD COLUMN normalizedCpf VARCHAR(11) NULL"));
      }
      if (!customerColumnNames.has("normalizedemail")) {
        await db.execute(sql.raw("ALTER TABLE customers ADD COLUMN normalizedEmail VARCHAR(320) NULL"));
      }

      await db.execute(sql.raw(`
        CREATE TABLE IF NOT EXISTS customerRoutePermissions (
          id INT AUTO_INCREMENT PRIMARY KEY,
          customerId INT NOT NULL,
          route VARCHAR(32) NOT NULL,
          status VARCHAR(16) NOT NULL DEFAULT 'approved',
          grantedBy VARCHAR(100) NULL,
          grantedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY customer_route_permission_unique (customerId, route),
          KEY customer_route_permission_route_status (route, status)
        )
      `));
      await db.execute(sql.raw(`
        CREATE TABLE IF NOT EXISTS customerRouteRestrictionReasons (
          id INT AUTO_INCREMENT PRIMARY KEY,
          customerId INT NOT NULL,
          route VARCHAR(32) NOT NULL,
          reason VARCHAR(500) NOT NULL,
          updatedBy VARCHAR(100) NULL,
          createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          UNIQUE KEY customer_route_restriction_reason_unique (customerId, route),
          KEY customer_route_restriction_reason_route (route, updatedAt)
        )
      `));
      await db.execute(sql.raw(`
        CREATE TABLE IF NOT EXISTS customerRouteReleaseModes (
          route VARCHAR(32) PRIMARY KEY,
          releaseMode VARCHAR(16) NOT NULL DEFAULT 'automatico',
          updatedBy VARCHAR(100) NULL,
          updatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        )
      `));
      for (const route of CUSTOMER_ROUTES) {
        await db.execute(sql`
          INSERT IGNORE INTO customerRouteReleaseModes (route, releaseMode, updatedBy)
          VALUES (${route}, 'automatico', 'Sistema')
        `);
      }
      await db.execute(sql.raw(`
        CREATE TABLE IF NOT EXISTS customerAccessRequests (
          id INT AUTO_INCREMENT PRIMARY KEY,
          customerId INT NOT NULL,
          route VARCHAR(32) NOT NULL,
          status VARCHAR(16) NOT NULL DEFAULT 'pending',
          pendingKey TINYINT NULL,
          requestedAt DATETIME NULL,
          analyzedAt DATETIME NULL,
          analyzedBy VARCHAR(100) NULL,
          createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          UNIQUE KEY customer_access_request_pending_unique (customerId, route, pendingKey),
          KEY customer_access_request_status (status, createdAt)
        )
      `));

      // Registros na lixeira não podem reservar chaves normalizadas únicas.
      // Mantemos todos os dados originais; liberamos apenas as colunas técnicas.
      await db.execute(sql`
        UPDATE customers
        SET normalizedPhone=NULL, normalizedCpf=NULL, normalizedEmail=NULL
        WHERE deletedAt IS NOT NULL
          AND (normalizedPhone IS NOT NULL OR normalizedCpf IS NOT NULL OR normalizedEmail IS NOT NULL)
      `);

      const customers = await rows(db, sql`SELECT id, phone, cpf, email FROM customers WHERE deletedAt IS NULL`);
      for (const customer of customers) {
        const phone = normalizeCustomerPhone(customer.phone) || null;
        const cpf = normalizeCustomerCpf(customer.cpf) || null;
        const email = normalizeCustomerEmail(customer.email) || null;
        try {
          await db.execute(sql`
            UPDATE customers
            SET normalizedPhone=${phone}, normalizedCpf=${cpf}, normalizedEmail=${email}
            WHERE id=${customer.id}
          `);
        } catch (error: any) {
          const code = String(error?.code || error?.cause?.code || "");
          const message = String(error?.message || error?.cause?.message || "");
          if (code === "ER_DUP_ENTRY" || /duplicate entry/i.test(message)) {
            console.warn(
              `[CustomerIdentity] normalização duplicada ignorada para customerId=${customer.id}; acesso preservado.`
            );
            continue;
          }
          throw error;
        }
      }

      const duplicatePhone = await rows(db, sql`
        SELECT normalizedPhone FROM customers
        WHERE normalizedPhone IS NOT NULL
        GROUP BY normalizedPhone HAVING COUNT(*) > 1 LIMIT 1
      `);
      const duplicateCpf = await rows(db, sql`
        SELECT normalizedCpf FROM customers
        WHERE normalizedCpf IS NOT NULL
        GROUP BY normalizedCpf HAVING COUNT(*) > 1 LIMIT 1
      `);
      const indexes = await rows(db, sql`SHOW INDEX FROM customers`);
      const indexNames = new Set(indexes.map((index: any) => String(index.Key_name || "").toLowerCase()));
      if (!duplicatePhone.length && !indexNames.has("customers_normalized_phone_unique")) {
        await db.execute(sql.raw("CREATE UNIQUE INDEX customers_normalized_phone_unique ON customers (normalizedPhone)"));
      }
      if (!duplicateCpf.length && !indexNames.has("customers_normalized_cpf_unique")) {
        await db.execute(sql.raw("CREATE UNIQUE INDEX customers_normalized_cpf_unique ON customers (normalizedCpf)"));
      }
      if (!indexNames.has("customers_normalized_email_index")) {
        await db.execute(sql.raw("CREATE INDEX customers_normalized_email_index ON customers (normalizedEmail)"));
      }
      // Só retire a unicidade legada do telefone bruto quando a proteção
      // normalizada estiver instalada e todos os telefones ativos estiverem cobertos.
      const currentIndexes = await rows(db, sql`SHOW INDEX FROM customers`);
      const uniqueKeys = new Map<string, any[]>();
      for (const index of currentIndexes) {
        if (Number(index.Non_unique) !== 0) continue;
        const key = String(index.Key_name || "");
        const entries = uniqueKeys.get(key) || [];
        entries.push(index);
        uniqueKeys.set(key, entries);
      }
      const normalizedUnique = [...uniqueKeys.values()].some(entries =>
        entries.length === 1 && String(entries[0].Column_name).toLowerCase() === "normalizedphone" && entries[0].Sub_part == null);
      const uncovered = await rows(db, sql`SELECT id FROM customers WHERE deletedAt IS NULL
        AND (normalizedPhone IS NULL OR normalizedPhone = '') LIMIT 1`);
      if (normalizedUnique && !uncovered.length && !duplicatePhone.length) {
        for (const [key, entries] of uniqueKeys) {
          if (key === "PRIMARY" || !/^[A-Za-z0-9_]+$/.test(key)) continue;
          if (entries.length === 1 && String(entries[0].Column_name).toLowerCase() === "phone") {
            await db.execute(sql.raw("ALTER TABLE customers DROP INDEX \`" + key + "\`"));
          }
        }
      }
      infrastructureReady = true;
    } catch (error) {
      infrastructurePromise = null;
      throw error;
    }
  })();
  return infrastructurePromise;
}