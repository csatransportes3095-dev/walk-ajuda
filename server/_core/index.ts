import { getVideoShareCover, isVideoShareMedia, loadVideoShareCover, videoShareCoverUrl, wantsVideoBytes } from "../videoSharePreview";
import { backfillCustomerTextNormalization } from "../customerTextNormalizationBackfill";
import { isChassisAdminPath } from "../../shared/chassisRoute";
// Force UTC timezone before any imports to ensure consistent date handling
// This prevents Drizzle ORM from misinterpreting MySQL timestamps based on server locale
process.env.TZ = "UTC";

import "dotenv/config";
import express from "express";
import { registerValidraWebhook } from "../validraWebhook";
import { startValidraRecoveryWorker } from "../validraPaymentRecovery";
import { startValidraCartWorker } from "../validraCartWorker";
import { startChassiCorePaymentWorker } from "../chassiCorePayments";
import type { TrpcContext } from "./context";
import { registerSiteIdentity } from "../siteAccessIdentity";
import { createSiteAccessGateway } from "../siteAccessGateway";
import { createServer } from "http";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { registerStorageProxy } from "./storageProxy";
import { registerUploadRoute } from "../uploadRoute";
import { registerApkDownloadRoute, ensureApkTable } from "../routers/apk";
import { registerH2AutoDeviceRoutes } from "../h2-auto-remote";
import { registerH2AutoOtpApkRoutes } from "../h2-auto-otp-apk";
import { registerH2AutoIncomingOtpRoutes } from "../h2-auto-incoming-otp";
import { registerH2AutoOrdersRoutes } from "../h2-auto-orders";
import { registerH2AutoAccessRoutes } from "../h2-auto-access";
import { registerH2AutoCodeJobRoutes } from "../h2-auto-code-jobs";
import { registerUnifiedCustomerSessionRoutes } from "../unifiedCustomerSessionRoutes";
import { appRouter } from "../routers";
import { reconcileDailyLoanLateFees, startLoanPixRecoveryWorker } from "../routers/loans";
import { startLoanAdminEmailWorker } from "../loans/adminEmailOutbox";
import { createContext } from "./context";
import { isAdminJwtValid } from "./trpc";
import { serveStatic, setupVite } from "./vite";
import { isIpBlocked, getSetting, getDb, getRaffleById, getAppointmentById, reopenAppointment } from "../db";
import { broadcastEmailHandler } from "../broadcastEmailHandler";
import { registerPingRoute } from "./pingRoute";
import { registerRaffleIntegrityRoutes } from "../raffleIntegrityRoutes";
import { registerH2AdsWorkerRoute } from "../h2adsWorkerRoute";
import { registerH2AndroidAgentRoutes } from "../h2AndroidAgentRoute";
import { registerFipeCatalogRoutes } from "../fipeCatalogProxy";
import { registerH2FaceRoutes } from "../h2FaceRoute";
import { registerH2BicoPhotoRoutes } from "../h2bicoPhotoRoute";
import { sendMail } from "./mailer";
import { ensureCustomerIdentityInfrastructure, reconcileLegacyLoanPermissions } from "../customerAccess";
import { getSharePreviewProfile, sharePreviewProxyPath, type SharePreviewProfileId } from "../sharePreviewProfiles";
import { publicSiteUrl } from "../../shared/publicLinks";
import { parseColombiaBotPhotoRequest, loadColombiaBotPhotoFromR2, optimizeColombiaBotWhatsappPhoto } from "../colombiaBotCustomerPhotoPreview";
import { bootstrapCardInvoices } from "../cardsBilling";
import { getBackupDownload, getBackupDownloadName } from "../routers/backup";
import { logProcessDiagnostic, reconcileBackupsAfterRestart } from "../backupService";
import { ensureRaffleAutomationInfrastructure, startRaffleAutoDrawWorker } from "../raffleAutomation";
import { startRafflePaymentReconciliationWorker } from "../rafflePayments";
import path from "path";
import fs from "fs";

let fatalProcessExitScheduled = false;

function scheduleFatalProcessExit() {
  if (fatalProcessExitScheduled) return;
  fatalProcessExitScheduled = true;
  process.exitCode = 1;
  setTimeout(() => process.exit(1), 0).unref?.();
}

async function repairSchedule2040001Once() {
  const db = await getDb() as any;
  if (!db) return;
  const { sql } = await import("drizzle-orm");
  const marker = "repair_schedule_2940001_20261023_v1";

  const markerRows = await db.execute(sql.raw(
    "SELECT settingValue FROM siteSettings WHERE settingKey = '" + marker + "' LIMIT 1"
  ));
  if ((markerRows as any)?.[0]?.length) return;

  const rows = await db.execute(sql.raw(
    "SELECT id, registrationId, subOrderIndex, templateId, slotDate, slotTime, status, confirmedAt " +
    "FROM scheduleAppointments WHERE id = 2940001 AND registrationId = 2040001 AND subOrderIndex = 0 LIMIT 1"
  ));
  const appt = (rows as any)?.[0]?.[0];
  if (!appt) {
    await db.execute(sql.raw(
      "INSERT IGNORE INTO siteSettings (settingKey, settingValue) VALUES ('" + marker + "', 'appointment_not_found')"
    ));
    return;
  }

  if (String(appt.status) !== "completed" || String(appt.slotDate || "") !== "2026-10-24" || String(appt.slotTime || "") !== "11:30") {
    await db.execute(sql.raw(
      "INSERT IGNORE INTO siteSettings (settingKey, settingValue) VALUES ('" + marker + "', 'state_not_eligible')"
    ));
    return;
  }

  await db.transaction(async (tx: any) => {
    const slotResult = await tx.execute(sql.raw(
      "INSERT INTO scheduleSlots (templateId, slotDate, slotTime, capacity, bookedCount, status, note) VALUES (" +
      (appt.templateId == null ? "NULL" : Number(appt.templateId)) +
      ", '2026-10-24', '11:30', 1, 1, 'available', 'RECUPERADO AUTOMATICAMENTE - pedido 2040001')"
    ));
    const slotId = Number((slotResult as any)?.[0]?.insertId || (slotResult as any)?.insertId || 0);
    if (!slotId) throw new Error("Nao foi possivel recriar o slot 24/10 11:30");

    await tx.execute(sql.raw(
      "UPDATE scheduleAppointments SET status='confirmed', slotId=" + slotId +
      ", slotDate='2026-10-24', slotTime='11:30', confirmedAt=COALESCE(confirmedAt, NOW()) " +
      "WHERE id=2940001 AND registrationId=2040001 AND status='completed'"
    ));
    await tx.execute(sql.raw(
      "INSERT IGNORE INTO siteSettings (settingKey, settingValue) VALUES ('" + marker + "', 'restored_2026-10-24_11:30')"
    ));
  });

  console.warn("[ScheduleRepair] pedido 2040001 restaurado para 24/10/2026 11:30.");
}

async function ensureZohoOAuthInfrastructure() {
  const db = await getDb();
  if (!db) return;
  const { sql } = await import("drizzle-orm");

  // Bancos restaurados podem conter uma versao antiga/incompleta desta tabela.
  await db.execute(sql.raw(`CREATE TABLE IF NOT EXISTS zohoOAuthConfigs (
    id INT AUTO_INCREMENT NOT NULL PRIMARY KEY,
    name VARCHAR(128) NOT NULL,
    zohoOrgId VARCHAR(64) NOT NULL,
    zohoClientId VARCHAR(256) NOT NULL,
    zohoClientSecret VARCHAR(256) NOT NULL,
    zohoRefreshToken VARCHAR(512) NOT NULL,
    domain VARCHAR(255) NOT NULL DEFAULT 'h2colombiano.com',
    isActive INT NOT NULL DEFAULT 1,
    status ENUM('active','inactive','error') NOT NULL DEFAULT 'inactive',
    lastError TEXT NULL,
    lastTestAt BIGINT NULL,
    createdAt BIGINT NOT NULL DEFAULT 0,
    updatedAt BIGINT NOT NULL DEFAULT 0
  )`));

  const columns = [
    "domain VARCHAR(255) NOT NULL DEFAULT 'h2colombiano.com'",
    "isActive INT NOT NULL DEFAULT 1",
    "status ENUM('active','inactive','error') NOT NULL DEFAULT 'inactive'",
    "lastError TEXT NULL",
    "lastTestAt BIGINT NULL",
    "createdAt BIGINT NOT NULL DEFAULT 0",
    "updatedAt BIGINT NOT NULL DEFAULT 0",
  ];

  for (const definition of columns) {
    try {
      await db.execute(sql.raw(`ALTER TABLE zohoOAuthConfigs ADD COLUMN IF NOT EXISTS ${definition}`));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!/duplicate column|already exists/i.test(message)) {
        console.warn(`[ZohoOAuth] nao foi possivel garantir coluna ${definition.split(" ")[0]}:`, message);
      }
    }
  }
}

function registerProcessDiagnostics() {
  process.on("uncaughtException", (error) => {
    logProcessDiagnostic("uncaughtException", { error: error instanceof Error ? error.stack || error.message : String(error) });
    scheduleFatalProcessExit();
  });
  process.on("unhandledRejection", (reason) => {
    logProcessDiagnostic("unhandledRejection", { error: reason instanceof Error ? reason.stack || reason.message : String(reason) });
    scheduleFatalProcessExit();
  });
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) {
    const handler = () => {
      logProcessDiagnostic("signal", { signal });
      process.removeListener(signal, handler);
      process.kill(process.pid, signal);
    };
    process.on(signal, handler);
  }
}

registerProcessDiagnostics();

/** Extrai o IP real do cliente, respeitando proxies (Cloudflare, Cloud Run) */
export function getClientIp(req: express.Request): string {
  const forwarded = req.headers["x-forwarded-for"];
  if (forwarded) {
    const ips = (typeof forwarded === "string" ? forwarded : forwarded[0]).split(",");
    return ips[0].trim();
  }
  return req.socket?.remoteAddress || "unknown";
}

function escapeHtml(value: string) {
  return value.replace(/[&<>\"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char] || char));
}

async function getPublicPreviewMeta(profileId: SharePreviewProfileId, canonicalUrl: string) {
  const profile = await getSharePreviewProfile(profileId);
  const imageBaseUrl = profile.imageUrl
    ? (profile.imageUrl.startsWith('/') ? publicSiteUrl(profile.imageUrl) : publicSiteUrl(sharePreviewProxyPath(profileId)))
    : null;
  const imageUrl = imageBaseUrl
    ? `${imageBaseUrl}${imageBaseUrl.includes('?') ? '&' : '?'}v=${encodeURIComponent(profile.imageVersion)}`
    : null;
  return { profile, canonicalUrl, imageUrl };
}

function renderPublicPreviewTags(meta: Awaited<ReturnType<typeof getPublicPreviewMeta>>, titleOverride?: string) {
  const title = escapeHtml(titleOverride || meta.profile.title);
  const description = escapeHtml(meta.profile.summary);
  const dimensions = meta.profile.imageWidth && meta.profile.imageHeight ? `<meta property="og:image:width" content="${meta.profile.imageWidth}"><meta property="og:image:height" content="${meta.profile.imageHeight}">` : '';
  const image = meta.imageUrl ? `<meta property="og:image" content="${escapeHtml(meta.imageUrl)}"><meta property="og:image:type" content="${escapeHtml(meta.profile.imageType || 'image/jpeg')}">${dimensions}<meta name="twitter:image" content="${escapeHtml(meta.imageUrl)}">` : '';
  return `<meta property="og:title" content="${title}"><meta property="og:description" content="${description}"><meta property="og:type" content="website"><meta property="og:url" content="${escapeHtml(meta.canonicalUrl)}"><meta property="og:site_name" content="H2 COLOMBIANO">${image}<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${title}"><meta name="twitter:description" content="${description}">`;
}

const customerPhotoPreviewCache = new Map<string, {
  buffer: Buffer;
  contentType: string;
  fetchedAt: number;
}>();
const CUSTOMER_PHOTO_PREVIEW_CACHE_TTL = 6 * 60 * 60 * 1000;
const CUSTOMER_PHOTO_PREVIEW_CACHE_MAX = 200;

function trimCustomerPhotoPreviewCache() {
  if (customerPhotoPreviewCache.size <= CUSTOMER_PHOTO_PREVIEW_CACHE_MAX) return;
  const oldest = [...customerPhotoPreviewCache.entries()]
    .sort((a, b) => a[1].fetchedAt - b[1].fetchedAt)
    .slice(0, customerPhotoPreviewCache.size - CUSTOMER_PHOTO_PREVIEW_CACHE_MAX);
  for (const [key] of oldest) customerPhotoPreviewCache.delete(key);
}

async function getCustomerPhotoPreview(sourceUrl: URL) {
  const key = sourceUrl.toString();
  const cached = customerPhotoPreviewCache.get(key);
  if (cached && Date.now() - cached.fetchedAt < CUSTOMER_PHOTO_PREVIEW_CACHE_TTL) {
    return cached;
  }

  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 8_000);
  try {
    let preview: { buffer: Buffer; contentType: string } | null = null;
    try {
      const upstream = await fetch(key, { redirect: "follow", signal: abort.signal });
      if (upstream.ok) {
        const contentType = upstream.headers.get("content-type") || "image/jpeg";
        const declaredLength = Number(upstream.headers.get("content-length") || "0");
        const maxPreviewBytes = 5 * 1024 * 1024;
        if (contentType.toLowerCase().startsWith("image/") &&
            declaredLength <= maxPreviewBytes) {
          const buffer = Buffer.from(await upstream.arrayBuffer());
          if (buffer.length > 0 && buffer.length <= maxPreviewBytes) {
            preview = { buffer, contentType };
          }
        }
      }
    } catch {
      // Se o endereço público não responder, tentar buscar o objeto no armazenamento.
    }
    if (!preview) {
      try {
        preview = await loadColombiaBotPhotoFromR2(sourceUrl);
      } catch {
        return null;
      }
    }
    if (!preview) return null;
    // Só a miniatura destinada ao WhatsApp é convertida; o arquivo R2 permanece original.
    try {
      preview = await optimizeColombiaBotWhatsappPhoto(preview);
    } catch {
      return null;
    }
    const entry = { ...preview, fetchedAt: Date.now() };
    customerPhotoPreviewCache.set(key, entry);
    trimCustomerPhotoPreviewCache();
    return entry;
  } finally {
    clearTimeout(timeout);
  }
}

async function startServer() {
  const app = express();
  app.use((_req, res, next) => {
    res.setHeader("Permissions-Policy", "clipboard-read=(self), clipboard-write=(self)");
    next();
  });
  // Keep gate before uploads, worker routes, storage proxies, tRPC and HTML fallback.
  // Only the independently authenticated H2 Android agent endpoints bypass the
  // site-access screen. Every other site route still passes through the gateway.
  app.use("/api/h2-android/agent", express.json({ limit: "24kb" }));
  registerH2AndroidAgentRoutes(app);
  registerValidraWebhook(app);
  app.use(createSiteAccessGateway());
  const server = createServer(app);
  // Recuperação automática e idempotente do agendamento encerrado por engano.
  try {
    const appt = await getAppointmentById(2940001);
    if (appt?.registrationId === 2040001 && appt.status === 'completed' && appt.slotDate === '2026-10-24' && appt.slotTime === '11:30') {
      await reopenAppointment(appt.id);
      console.warn('[ScheduleRepair] pedido 2040001 restaurado automaticamente para 24/10/2026 11:30.');
    }
  } catch (error) {
    console.error('[ScheduleRepair] falha ao restaurar pedido 2040001:', error);
  }

  // Register upload route BEFORE body parsers so multer can handle multipart streams correctly
  // A camada de identidade deve estar pronta antes de qualquer rota aceitar cadastro ou login.
  try {
    await ensureCustomerIdentityInfrastructure();
  } catch (error) {
    console.error('[CustomerIdentity] infraestrutura não inicializada:', error);
  }
  try {
    const outcome=await backfillCustomerTextNormalization();
    if(outcome.normalized)console.info("[CustomerText] cadastros normalizados:",outcome.normalized);
  } catch (error) {
    console.warn("[CustomerText] normalização recuperável pendente, sem bloquear o site:",error);
  }
  try {
    await repairSchedule2040001Once();
  } catch (error) {
    console.error('[ScheduleRepair] falha na recuperacao do pedido 2040001:', error);
  }
  try {
    await ensureZohoOAuthInfrastructure();
  } catch (error) {
    console.error('[ZohoOAuth] infraestrutura nao reparada:', error);
  }
  // A migração de cartões cria primeiro cópias de backup e só depois prepara faturas históricas.
  // Ela é executada sem bloquear a abertura da API; as rotas de cartão também aguardam a mesma
  // operação compartilhada quando necessário. Assim, uma reconciliação longa não derruba o site no deploy.
  void bootstrapCardInvoices().catch((error) => {
    console.error('[CardsBilling] infraestrutura de faturas não inicializada:', error);
  });
  // Reconciliador assíncrono: aplica as rotas do ADM a todos os registros legados de Empréstimos.
  void reconcileLegacyLoanPermissions().then((total) => {
    console.log(`[LoanAccess] permissões reconciliadas para ${total} clientes.`);
  }).catch((error) => {
    console.error('[LoanAccess] reconciliação de permissões não concluída:', error);
  });
  void reconcileBackupsAfterRestart().then((total) => {
    if (total > 0) console.warn(`[Backup] ${total} execução(ões) abandonada(s) marcada(s) como falha técnica.`);
  }).catch((error) => {
    console.error('[Backup] reconciliação de execuções abandonadas não concluída:', error);
  });
  try {
    await ensureRaffleAutomationInfrastructure();
    startRaffleAutoDrawWorker();
    startRafflePaymentReconciliationWorker();
  } catch (error) {
    console.error("[RaffleAuto] infraestrutura/worker não iniciado:", error);
  }
  registerUploadRoute(app);
  registerApkDownloadRoute(app);
  registerH2FaceRoutes(app);
  registerH2BicoPhotoRoutes(app);
  app.get("/api/admin/backups/:id/download", async (req, res) => {
    try {
      const artifact = await getBackupDownload(req, req.params.id);
      if (!artifact) {
        res.status(404).json({ error: "Backup não encontrado ou não autorizado." });
        return;
      }
      res.setHeader("Content-Type", "application/octet-stream");
      res.setHeader("Content-Disposition", `attachment; filename="${getBackupDownloadName(artifact.id)}"`);
      res.setHeader("Cache-Control", "no-store, private");
      if (artifact.fileSize !== null && artifact.fileSize !== undefined) {
        res.setHeader("Content-Length", String(artifact.fileSize));
      }
      // Streams can fail after the route handler returns. Awaiting pipeline
      // confines R2 and browser disconnect errors to this download.
      const { pipeline } = await import("node:stream/promises");
      await pipeline(artifact.body, res);
    } catch (error) {
      console.error("[Backup] falha no download administrativo:", error instanceof Error ? error.message : String(error));
      if (!res.headersSent) res.status(500).json({ error: "Não foi possível baixar o backup." });
      else if (!res.destroyed) res.destroy();
    }
  });
  ensureApkTable().catch(console.error);
  // Modos de pagamento gravados na ficha individual do cliente pelo ADM são
  // prioritários. A inicialização não pode filtrá-los ou regravá-los pelo perfil.
  // O perfil continua sendo usado apenas como padrão de criação de novos clientes.
  // Configure body parser with larger size limit for file uploads
  // O piloto H2ADS Mobile recebe somente JPEG pequeno, nunca uploads gerais de 200 MB.
  app.use("/api/h2ads/worker/mobile", express.json({ limit: "525kb" }));
  app.use("/api/chassicore", express.json({ limit: "8kb" }));
  app.use(express.json({ limit: "200mb" }));
  app.use(express.urlencoded({ limit: "200mb", extended: true }));
  // Ponte da sessão central para Gastos/Empréstimos/Cartões.
  // Deve existir antes do tRPC e do fallback estático.
  registerUnifiedCustomerSessionRoutes(app);
  // Rotas de identificação preparadas, sem alterar o acesso público existente.
  registerSiteIdentity(app);

  // Rota administrativa dedicada para liberar reserva NÃO PAGA do sorteio.
  // Usa a mesma autenticação JWT do adminProcedure, mas responde JSON puro para
  // não depender do transformer do tRPC neste fluxo crítico do painel.
  app.get("/api/admin/raffle/winner-photo/:raffleId", async (req, res) => {
    try {
      if (!isAdminJwtValid(req as any)) {
        res.status(403).end();
        return;
      }
      const raffleId = Number(req.params.raffleId);
      if (!Number.isInteger(raffleId) || raffleId <= 0) {
        res.status(400).end();
        return;
      }
      const raffle = await getRaffleById(raffleId);
      const rank = Number(req.query.rank ?? 1);
      if (!Number.isInteger(rank) || rank < 1 || rank > 100) { res.status(400).end(); return; }
      const { readPrizeWinners } = await import("../../shared/rafflePrizes");
      const winner = raffle?.status === "drawn" ? readPrizeWinners(raffle).find(item => item.rank === rank) : undefined;
      if (!raffle || !winner?.phone) { res.status(404).end(); return; }
      const { getCustomerByPhoneNormalized, updateRaffle } = await import("../db");
      const customer = await getCustomerByPhoneNormalized(winner.phone);
      const photoUrl = String(winner.photoUrl || customer?.profilePhotoUrl || "").trim();
      if (!photoUrl) {
        res.status(404).end();
        return;
      }
      if (rank === 1 && !raffle.winnerProfilePhotoUrl && customer?.profilePhotoUrl) {
        await updateRaffle(raffleId, { winnerProfilePhotoUrl: customer.profilePhotoUrl });
      }
      const absoluteUrl = photoUrl.startsWith("http")
        ? photoUrl
        : new URL(photoUrl, `${req.protocol}://${req.get("host")}`).toString();
      const response = await fetch(absoluteUrl, { headers: { "User-Agent": "H2-Raffle-Winner-Art/1.0" } });
      if (!response.ok) {
        res.status(502).end();
        return;
      }
      const buffer = Buffer.from(await response.arrayBuffer());
      const contentType = response.headers.get("content-type") || "image/jpeg";
      res.setHeader("Content-Type", contentType);
      res.setHeader("Cache-Control", "private, no-store");
      res.status(200).send(buffer);
    } catch (error) {
      console.error("[Raffle] falha ao carregar foto do ganhador:", error);
      res.status(500).end();
    }
  });

  app.post("/api/admin/raffle/release-number", async (req, res) => {
    try {
      if (!isAdminJwtValid(req as any)) {
        res.status(403).json({ success: false, error: "Acesso administrativo inválido." });
        return;
      }
      const entryId = Number(req.body?.entryId);
      const raffleId = Number(req.body?.raffleId);
      if (!Number.isInteger(entryId) || entryId <= 0 || !Number.isInteger(raffleId) || raffleId <= 0) {
        res.status(400).json({ success: false, error: "Dados inválidos para liberar o número." });
        return;
      }
      const manualGroupId = req.body?.manualGroupId;
      if (manualGroupId !== undefined && (typeof manualGroupId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(manualGroupId))) {
        res.status(400).json({ success: false, error: "Identificador de conjunto inválido." });
        return;
      }
      const { releaseRaffleEntrySafely } = await import("../rafflePayments");
      const result = await releaseRaffleEntrySafely(raffleId, entryId, manualGroupId);
      if (result.status === "raffle_not_found") {
        res.status(404).json({ success: false, error: "Sorteio não encontrado." });
        return;
      }
      if (result.status === "raffle_not_open") {
        res.status(409).json({ success: false, error: "Só é possível liberar números enquanto o sorteio estiver aberto." });
        return;
      }
      if (result.status === "entry_not_found") {
        res.status(404).json({ success: false, error: "Reserva não encontrada neste sorteio." });
        return;
      }
      if (result.status === "paid") {
        res.status(409).json({ success: false, error: "Número pago está protegido. Altere para Aguardando antes de liberar." });
        return;
      }
      if (result.status === "payment_in_progress") {
        res.status(409).json({ success: false, error: "A cobrança ValidraPay já foi iniciada. Não libere este número enquanto o pagamento é conciliado." });
        return;
      }
      if (result.status !== "released") {
        res.status(409).json({ success: false, error: "Reserva protegida por comprovante ou conjunto. Atualize e confira antes de liberar." });
        return;
      }
      res.setHeader("Cache-Control", "no-store");
      res.status(200).json({ success: true, number: result.number, numbers: result.numbers ?? [result.number] });
    } catch (error) {
      console.error("[Raffle] falha ao liberar número:", error);
      res.status(500).json({ success: false, error: "Não foi possível liberar o número." });
    }
  });

  // Integridade do sorteio vem antes do tRPC: uma entrada confirmada não pode
  // ser apagada nem por uma aba antiga do painel administrativo.
  registerRaffleIntegrityRoutes(app);
  registerH2AdsWorkerRoute(app);
  registerFipeCatalogRoutes(app);
  // Lazy, isolated API: never initialize ChassiCore while booting the H2 app.
  let chassiCoreApi: Promise<ReturnType<typeof express>> | undefined;
  app.use((req, res, next) => {
    if (!/^\/api\/chassicore(?:\/|$)/.test(req.path)) return next();
    chassiCoreApi ??= import("../chassiCoreAccounts").then(({registerChassiCoreAccounts}) => {
      const isolated = express();
      registerChassiCoreAccounts(isolated);
      isolated.use((_req, response) => response.status(404).json({error:"Rota indisponível."}));
      return isolated;
    }).catch(error => { chassiCoreApi = undefined; throw error; });
    void chassiCoreApi.then(isolated => isolated(req,res,next)).catch(() => {
      if (!res.headersSent) res.status(503).json({error:"ChassiCore temporariamente indisponível."});
    });
  });
  // Garantir charset UTF-8 em todas as respostas para evitar quebra de encoding
  app.use((_req, res, next) => {
    const origJson = res.json.bind(res);
    res.json = function(body) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      return origJson(body);
    };
    next();
  });
  registerPingRoute(app);
  registerH2AutoDeviceRoutes(app);
  registerH2AutoOtpApkRoutes(app);
  registerH2AutoIncomingOtpRoutes(app);
  registerH2AutoOrdersRoutes(app);
  registerH2AutoAccessRoutes(app);
  registerH2AutoCodeJobRoutes(app);

  registerStorageProxy(app);

  // Middleware de bloqueio de IP â€” bloqueia antes de qualquer rota de negócio
  app.use(async (req, res, next) => {
    // Não bloquear rotas admin (frontend) nem qualquer chamada tRPC de admin autenticado
    if ((req.path === "/adm" || req.path.startsWith("/adm/") || req.path.startsWith("/admin")) || isChassisAdminPath(req.path) || req.path.startsWith("/api/trpc/admin")) {
      return next();
    }
    // Não bloquear chamadas tRPC se o cookie admin_token estiver presente e válido
    const cookieHeader = req.headers.cookie || '';
    if (cookieHeader.includes('admin_token=')) {
      return next();
    }
    const ip = getClientIp(req);
    if (ip && ip !== "unknown") {
      try {
        const blocked = await isIpBlocked(ip);
        if (blocked) {
          res.status(403).json({ error: "Acesso bloqueado. Entre em contato pelo WhatsApp." });
          return;
        }
      } catch (e) { /* silenciar erros de verificação */ }
    }
    next();
  });

  // Preview público da foto do cadastro para WhatsApp.
  // A URL original nunca é exposta em metadados sem validação e passa por proxy do domínio H2.
  app.get("/link/foto-cliente", async (req, res) => {
    const sourceUrl = parseColombiaBotPhotoRequest(req.query);
    if (!sourceUrl) { res.status(400).end(); return; }

    const photoKey = sourceUrl.pathname.slice(1);
    const photoQuery = `k=${encodeURIComponent(photoKey)}`;
    const canonicalUrl = publicSiteUrl(`/link/foto-cliente?${photoQuery}`);
    const imageProxyUrl = publicSiteUrl(`/link/foto-cliente-img?${photoQuery}`);
    const imageType = "image/jpeg";
    const title = "H2 COLOMBIANO";
    const description = "Pedido recebido";

    res.set("Content-Type", "text/html; charset=utf-8");
    res.set("Cache-Control", "public, max-age=300, stale-while-revalidate=3600");
    res.send(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><meta property="og:title" content="${title}"><meta property="og:description" content="${description}"><meta property="og:type" content="website"><meta property="og:url" content="${escapeHtml(canonicalUrl)}"><meta property="og:site_name" content="H2 COLOMBIANO"><meta property="og:image" content="${escapeHtml(imageProxyUrl)}"><meta property="og:image:type" content="${imageType}"><meta property="og:image:width" content="512"><meta property="og:image:height" content="512"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="${escapeHtml(imageProxyUrl)}"><style>html,body{margin:0;min-height:100%;background:#070711}body{min-height:100vh;display:grid;place-items:center;padding:16px;box-sizing:border-box}.photo{display:block;max-width:min(96vw,900px);max-height:94vh;width:auto;height:auto;object-fit:contain;border-radius:14px;box-shadow:0 18px 60px rgba(0,0,0,.5)}</style></head><body><img class="photo" src="${escapeHtml(imageProxyUrl)}" alt="Foto de perfil do cliente"></body></html>`);
  });

  app.get("/link/foto-cliente-img", async (req, res) => {
    const sourceUrl = parseColombiaBotPhotoRequest(req.query);
    if (!sourceUrl) { res.status(400).end(); return; }

    try {
      const image = await getCustomerPhotoPreview(sourceUrl);
      if (!image) { res.status(502).end(); return; }

      res.status(200);
      res.set("Content-Type", image.contentType);
      res.set("Content-Length", String(image.buffer.length));
      res.set("Cache-Control", "public, max-age=86400, stale-while-revalidate=604800");
      res.end(image.buffer);
    } catch {
      res.status(502).end();
    }
  });

  // Link exclusivo de compartilhamento: força uma nova leitura do WhatsApp sem alterar o acesso real.
  app.get("/link/acompanhamento", async (_req, res) => {
    const canonicalUrl = publicSiteUrl("/link/acompanhamento");
    const preview = await getPublicPreviewMeta("tracking", canonicalUrl);
    res.set('Content-Type', 'text/html; charset=utf-8');
    res.send(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(preview.profile.title)}</title>${renderPublicPreviewTags(preview)}<meta http-equiv="refresh" content="0;url=/acompanhar"><style>body{font-family:system-ui,sans-serif;background:#070711;color:#fff;min-height:100vh;display:grid;place-items:center;margin:0}p{color:#bcb9d6}</style></head><body><p>Abrindo acompanhamento…</p><script>window.location.replace('/acompanhar')</script></body></html>`);
  });

  // Rota dinâmica de vídeos â€” busca fileKey no banco pelo slug
  // Rota pública para imagens com slug amigável: /foto/:slug
  // Proxy público da imagem para WhatsApp preview (og:image)
  app.get("/foto-img/:slug", async (req, res) => {
    const { slug } = req.params;
    try {
      const { getDb } = await import('../db');
      const { adminMediaFiles } = await import('../../drizzle/schema');
      const { eq: eqOp } = await import('drizzle-orm');
      const db = await getDb();
      if (!db) { res.status(503).end(); return; }
      const rows = await db.select().from(adminMediaFiles).where(eqOp(adminMediaFiles.videoSlug, slug)).limit(1);
      if (!rows.length) { res.status(404).end(); return; }
      const imageUrl = (rows[0] as any).url || '';
      if (!imageUrl) { res.status(502).end(); return; }
      // Buscar a imagem com redirecionamento seguido e responder diretamente.
      // O WhatsApp precisa de uma imagem pública, rápida, com Content-Type e Content-Length.
      const abort = new AbortController();
      const timeout = setTimeout(() => abort.abort(), 8_000);
      try {
        const imageResponse = await fetch(imageUrl, { redirect: 'follow', signal: abort.signal });
        if (!imageResponse.ok) { res.status(502).end(); return; }
        const contentType = imageResponse.headers.get('content-type') || 'image/jpeg';
        if (!contentType.toLowerCase().startsWith('image/')) { res.status(415).end(); return; }
        const declaredLength = Number(imageResponse.headers.get('content-length') || '0');
        const maxPreviewBytes = 5 * 1024 * 1024;
        if (declaredLength > maxPreviewBytes) { res.status(413).end(); return; }
        const buffer = Buffer.from(await imageResponse.arrayBuffer());
        if (buffer.length === 0 || buffer.length > maxPreviewBytes) { res.status(413).end(); return; }
        res.status(200);
        res.set('Content-Type', contentType);
        res.set('Content-Length', String(buffer.length));
        res.set('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
        res.end(buffer);
      } finally {
        clearTimeout(timeout);
      }
    } catch (err) {
      res.status(500).end();
    }
  });

  app.get("/foto/:slug", async (req, res) => {
    const { slug } = req.params;
    try {
      const { getDb } = await import('../db');
      const { adminMediaFiles } = await import('../../drizzle/schema');
      const { eq: eqOp } = await import('drizzle-orm');
      const db = await getDb();
      if (!db) { res.status(503).end(); return; }
      const rows = await db.select().from(adminMediaFiles).where(eqOp(adminMediaFiles.videoSlug, slug)).limit(1);
      if (!rows.length) { res.status(404).end(); return; }
      const imageUrl = (rows[0] as any).url || '';
      if (!imageUrl) { res.status(502).end(); return; }
      res.redirect(imageUrl);
    } catch (err) {
      res.status(500).end();
    }
  });

  app.get("/video/:slug/capa", async (req, res) => {
    try {
      const { adminMediaFiles } = await import('../../drizzle/schema');
      const { eq } = await import('drizzle-orm');
      const db = await getDb();
      if (!db) return res.status(503).end();
      const [media] = await db.select().from(adminMediaFiles).where(eq(adminMediaFiles.videoSlug, req.params.slug)).limit(1);
      if (!media || !isVideoShareMedia(media)) return res.status(404).end();
      const cover = await getVideoShareCover(media.id);
      if (!cover) return res.status(404).end();
      const buffer = await loadVideoShareCover(media.id, cover);
      res.set("Content-Type", cover.mimeType);
      res.set("Content-Length", String(buffer.length));
      res.set("Cache-Control", "public, max-age=300");
      res.set("X-Content-Type-Options", "nosniff");
      return res.end(buffer);
    } catch { return res.status(502).end(); }
  });

  app.get(["/video/:slug", "/video/:slug/arquivo"], async (req, res) => {
    const { slug } = req.params;
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(), 30_000);
    try {
      const { getDb } = await import('../db');
      const { adminMediaFiles } = await import('../../drizzle/schema');
      const { eq: eqOp } = await import('drizzle-orm');
      const { Readable } = await import('node:stream');
      const { pipeline } = await import('node:stream/promises');
      const db = await getDb();
      if (!db) { res.status(503).end(); return; }
      const rows = await db.select().from(adminMediaFiles).where(eqOp(adminMediaFiles.videoSlug, slug)).limit(1);
      if (!rows.length) { res.status(404).end(); return; }
      const media = rows[0] as any;
      const videoUrl = media.url || '';
      if (!videoUrl) { res.status(502).end(); return; }

      // Keep explicit byte/range requests and the dedicated stream endpoint.
      // HTML navigation and social crawlers receive a shareable page instead.
      res.vary("Accept");
      res.vary("Sec-Fetch-Dest");
      res.vary("Range");
      if (!req.path.endsWith("/arquivo") && !wantsVideoBytes(req.headers) && isVideoShareMedia(media)) {
        const canonicalUrl = publicSiteUrl("/video/" + encodeURIComponent(slug));
        const preview = await getPublicPreviewMeta("video", canonicalUrl);
        const cover = await getVideoShareCover(media.id);
        if (cover) {
          preview.imageUrl = videoShareCoverUrl(slug, cover);
          preview.profile = { ...preview.profile, imageType: cover.mimeType, imageWidth: cover.width, imageHeight: cover.height };
        }
        const title = escapeHtml(String(media.name || preview.profile.title).replace(/\.[a-z0-9]{2,5}$/i, ""));
        const streamUrl = escapeHtml(canonicalUrl + "/arquivo");
        const poster = preview.imageUrl ? ' poster="' + escapeHtml(preview.imageUrl) + '"' : "";
        res.set("Cache-Control", "no-store");
        return res.type("html").send(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>${renderPublicPreviewTags(preview, String(media.name || preview.profile.title).replace(/\.[a-z0-9]{2,5}$/i, ""))}<style>body{margin:0;background:#070711;color:#fff;font:16px system-ui;display:grid;place-items:center;min-height:100vh}main{width:min(94vw,800px);text-align:center}video{width:100%;max-height:75vh;background:#000;border-radius:12px}a{color:#c4b5fd}</style></head><body><main><h1>${title}</h1><video controls playsinline preload="metadata" src="${streamUrl}"${poster}></video><p><a href="${streamUrl}">Abrir arquivo de vídeo</a></p></main></body></html>`);
      }
      const headers: Record<string, string> = {};
      if (req.headers.range) headers.Range = req.headers.range;
      const upstream = await fetch(videoUrl, { redirect: 'follow', headers, signal: abort.signal });
      if (!upstream.ok && upstream.status !== 206) {
        console.error('[PublicVideo] upstream status', upstream.status, 'slug', slug);
        res.status(upstream.status === 404 ? 404 : 502).end();
        return;
      }
      if (!upstream.body) { res.status(502).end(); return; }

      res.status(upstream.status === 206 ? 206 : 200);
      res.setHeader('Content-Type', upstream.headers.get('content-type') || media.mimeType || 'video/mp4');
      res.setHeader('Accept-Ranges', upstream.headers.get('accept-ranges') || 'bytes');
      res.setHeader('Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400');
      res.setHeader('Access-Control-Allow-Origin', '*');
      for (const name of ['content-length', 'content-range', 'etag', 'last-modified'] as const) {
        const value = upstream.headers.get(name);
        if (value) res.setHeader(name, value);
      }
      // Await pipeline: both upstream and client disconnect errors are handled
      // within this route instead of becoming an uncaught stream exception that
      // terminates the entire Node process (502 on all unrelated routes).
      await pipeline(Readable.fromWeb(upstream.body as any), res);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('[PublicVideo] falha', slug, message);
      if (!res.headersSent) res.status(message.toLowerCase().includes('abort') ? 504 : 500).end();
    } finally {
      clearTimeout(timeout);
    }
  });

  // Endpoint para broadcast email em background
  app.post("/api/broadcast/email", broadcastEmailHandler);

  // tRPC API
  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
    })
  );

  if (process.env.NODE_ENV === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  const port = Number.parseInt(process.env.PORT || "3000", 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid PORT configuration");
  server.once("error", (error) => {
    console.error("[Server] failed to listen on configured PORT:", error);
    scheduleFatalProcessExit();
  });
  server.listen(port, "0.0.0.0", () => {
    console.log(`Server running on http://0.0.0.0:${port}/`);
    // Diagnostic audit is read-only (SELECT + external HEAD) and must not
    // delay Render's HTTP health check or block essential migrations.
    // It runs only after the server is bound; failure never takes down the API.
    if (process.env.NODE_ENV === "production" && process.env.H2_PROFILE_AUDIT_ON_BOOT !== "false") {
      const auditDelay = setTimeout(() => {
        void import("node:child_process").then(({ spawn }) => {
          const child = spawn("pnpm", ["exec", "tsx", "scripts/audit-customer-profile-integrity.ts"], {
            cwd: process.cwd(),
            env: process.env,
            stdio: "inherit",
          });
          child.on("error", (error) => {
            console.warn("[PROFILE-AUDIT] post-listen spawn failed:", error.message);
          });
          child.on("close", (code) => {
            if (code !== 0) console.warn("[PROFILE-AUDIT] post-listen read-only audit ended:", code);
          });
          child.unref();
        }).catch((error) => {
          console.warn("[PROFILE-AUDIT] post-listen launch failed:", error instanceof Error ? error.message : String(error));
        });
      }, 30_000);
      auditDelay.unref?.();
    }
    // Old loan photo repair queries R2 and is not needed for the listener to
    // become ready. The financial phase already completed before this point.
    // Give the server time to accept traffic first, and supervise any failure.
    if (process.env.NODE_ENV === "production" && process.env.H2_LOAN_PHOTO_REPAIR_ON_BOOT !== "false") {
      const photoRepairDelay = setTimeout(() => {
        void import("node:child_process").then(({ spawn }) => {
          const child = spawn("pnpm", [
            "exec", "tsx", "scripts/apply-loans-recovery-20260822-fix.ts", "--photos-only",
          ], {
            cwd: process.cwd(),
            env: process.env,
            stdio: "inherit",
          });
          child.on("error", (error) => {
            console.warn("[LOAN-PHOTO-REPAIR] post-listen spawn failed:", error.message);
          });
          child.on("close", (code) => {
            if (code !== 0) console.warn("[LOAN-PHOTO-REPAIR] post-listen repair ended:", code);
          });
          child.unref();
        }).catch((error) => {
          console.warn("[LOAN-PHOTO-REPAIR] post-listen launch failed:", error instanceof Error ? error.message : String(error));
        });
      }, 60_000);
      photoRepairDelay.unref?.();
    }
    // Notificações de empréstimos: filas persistentes e reenvio sem alterar pagamentos.
    startLoanAdminEmailWorker();
    startLoanPixRecoveryWorker();
    // In-process caller reuses the original procedure; there is no HTTP
    // endpoint that can supply the trusted recovery context.
    startValidraRecoveryWorker(async recovery=>{
      const context:TrpcContext={
        req:{headers:{},socket:{}} as TrpcContext["req"],
        res:{} as TrpcContext["res"],user:null,validraRecovery:recovery,
      };
      const caller=appRouter.createCaller(context);
      return caller.uploads.submitFiles(recovery.snapshot.input as Parameters<typeof caller.uploads.submitFiles>[0]);
    });
    startValidraCartWorker();
    startChassiCorePaymentWorker();
    // Empréstimos: reconcilia multas sem depender do ADM aberto.
    // Reutiliza a rotina do painel e os bloqueios de concorrência do MySQL.
    const reconcileLateFees = () => {
      void reconcileDailyLoanLateFees()
        .then(result => {
          if (result.applied > 0) console.info(`[LoanLateFeeWorker] ${result.applied} parcela(s) atualizada(s).`);
        })
        .catch(error => console.error("[LoanLateFeeWorker] falha ao atualizar taxas:", error));
    };
    reconcileLateFees();
    const lateFeeInterval = setInterval(reconcileLateFees, 60_000);
    lateFeeInterval.unref?.();
  });
}

startServer().catch((error) => {
  console.error("Failed to start server:", error);
  process.exit(1);
});
