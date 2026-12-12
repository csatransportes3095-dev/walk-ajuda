import { randomInt } from "crypto";
import nodemailer from "nodemailer";
import { sql } from "drizzle-orm";
import { getDb, getSetting } from "./db";
import { readPrizeDescriptions, readPrizeWinners, selectDistinctPrizeEntries, type PrizeStatus, type RafflePrizeWinner } from "../shared/rafflePrizes";

let infrastructurePromise: Promise<void> | null = null;
let workerStarted = false;

export async function ensureRaffleAutomationInfrastructure(): Promise<void> {
  if (!infrastructurePromise) {
    infrastructurePromise = (async () => {
      const db = await getDb();
      if (!db) throw new Error("Database not available");
      const columns = [
        "drawMode ENUM('manual','automatic') NOT NULL DEFAULT 'manual'",
        "pricePerNumberCents INT NULL",
        "paymentMethod ENUM('manual','automatic') NOT NULL DEFAULT 'manual'",
        "automaticPaymentAuthorized TINYINT NOT NULL DEFAULT 0",
        "scheduledDrawAt TIMESTAMP NULL",
        "drawEligibility ENUM('all','paid') NOT NULL DEFAULT 'paid'",
        "autoDrawState ENUM('idle','scheduled','processing','completed','failed') NOT NULL DEFAULT 'idle'",
        "autoDrawError TEXT NULL",
        "winnerEmail VARCHAR(320) NULL",
        "winnerNotifiedAt TIMESTAMP NULL",
        "adminNotifiedAt TIMESTAMP NULL",
        "prizeStatus ENUM('awaiting_contact','pix_requested','pix_received','paid') NULL",
        "pixRequestedAt TIMESTAMP NULL",
        "prizePaidAt TIMESTAMP NULL",
        "prizeDescriptionsJson MEDIUMTEXT NULL",
        "prizeWinnersJson MEDIUMTEXT NULL",
        "prizeConfigLocked TINYINT NOT NULL DEFAULT 0",
      ];
      for (const definition of columns) {
        try {
          await db.execute(sql.raw(`ALTER TABLE raffles ADD COLUMN IF NOT EXISTS ${definition}`));
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          if (!/duplicate column|already exists/i.test(message)) throw error;
        }
      }
      const entryColumns = [
        "paymentAmountCents INT NULL",
        "manualPaymentGroupId VARCHAR(36) NULL",
        "paymentExternalId VARCHAR(64) NULL",
        "paymentChargeId VARCHAR(36) NULL",
        "paymentProofUrl TEXT NULL",
        "paymentProofMimeType VARCHAR(128) NULL",
        "paymentCheckedAt TIMESTAMP NULL",
      ];
      for (const definition of entryColumns) {
        try {
          await db.execute(sql.raw(`ALTER TABLE raffleEntries ADD COLUMN IF NOT EXISTS ${definition}`));
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          if (!/duplicate column|already exists/i.test(message)) throw error;
        }
      }
      // Preserve the audit of reservations expiring before any payment attempt.
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS raffleReservationExpiryHistory (
          entryId INT NOT NULL PRIMARY KEY,
          raffleId INT NOT NULL,
          number INT NOT NULL,
          paymentAmountCents INT NULL,
          reservedAt TIMESTAMP NOT NULL,
          releasedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          reason VARCHAR(64) NOT NULL,
          INDEX idx_raffle_expiry_history_raffle (raffleId)
        ) ENGINE=InnoDB
      `);
      // Keep bank references for released reservations, including later bank activity.
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS raffleUnpaidChargeHistory (
          entryId INT NOT NULL PRIMARY KEY,
          raffleId INT NOT NULL,
          number INT NOT NULL,
          customerName VARCHAR(128) NOT NULL,
          customerPhone VARCHAR(32) NOT NULL,
          paymentExternalId VARCHAR(64) NOT NULL,
          paymentChargeId VARCHAR(36) NOT NULL,
          paymentAmountCents INT NOT NULL,
          reservedAt TIMESTAMP NOT NULL,
          releasedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          providerStatus VARCHAR(32) NOT NULL,
          lastCheckedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          reviewRequired TINYINT NOT NULL DEFAULT 0,
          reviewReason VARCHAR(64) NULL,
          INDEX idx_raffle_unpaid_history (raffleId, releasedAt),
          INDEX idx_raffle_unpaid_review (reviewRequired, lastCheckedAt)
        ) ENGINE=InnoDB
      `);
      // Preserve rejected manual receipts independently of the live reservation.
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS raffleManualProofReviewHistory (
          id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
          eventId VARCHAR(36) NOT NULL,
          raffleId INT NOT NULL,
          entryId INT NOT NULL,
          number INT NOT NULL,
          customerName VARCHAR(256) NOT NULL,
          paymentAmountCents INT NOT NULL,
          manualGroupId VARCHAR(36) NULL,
          proofUrl TEXT NOT NULL,
          proofMimeType VARCHAR(128) NULL,
          action ENUM('request_new','release') NOT NULL,
          reason VARCHAR(500) NOT NULL,
          reviewedBy VARCHAR(256) NOT NULL,
          reviewedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          UNIQUE KEY uq_raffle_proof_review_event (eventId, entryId),
          INDEX idx_raffle_proof_review_raffle (raffleId, reviewedAt),
          INDEX idx_raffle_proof_review_entry (entryId, id)
        ) ENGINE=InnoDB
      `);
      // One immutable bank reference for each group of reserved numbers.
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS rafflePaymentBatches (
          externalId VARCHAR(64) NOT NULL PRIMARY KEY,
          raffleId INT NOT NULL,
          customerPhone VARCHAR(32) NOT NULL,
          entryIdsJson TEXT NOT NULL,
          amountCents BIGINT NOT NULL,
          chargeId VARCHAR(36) NULL,
          state ENUM('pending','paid','released','review') NOT NULL DEFAULT 'pending',
          providerStatus VARCHAR(32) NULL,
          createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          checkedAt TIMESTAMP NULL,
          INDEX idx_raffle_batch_checks (state, checkedAt)
        ) ENGINE=InnoDB
      `);
      await db.execute(sql`
        UPDATE raffles r SET prizeConfigLocked = 1
        WHERE r.prizeConfigLocked = 0 AND (
          EXISTS (SELECT 1 FROM raffleEntries e WHERE e.raffleId = r.id)
          OR EXISTS (SELECT 1 FROM raffleReservationExpiryHistory h WHERE h.raffleId = r.id)
          OR EXISTS (SELECT 1 FROM raffleUnpaidChargeHistory h WHERE h.raffleId = r.id)
          OR EXISTS (SELECT 1 FROM raffleManualProofReviewHistory h WHERE h.raffleId = r.id)
          OR r.status = 'drawn')
      `);
      await db.execute(sql`
        UPDATE raffles
        SET autoDrawState = 'scheduled'
        WHERE status = 'open'
          AND drawMode = 'automatic'
          AND scheduledDrawAt IS NOT NULL
          AND autoDrawState = 'idle'
      `);
    })().catch((error) => {
      infrastructurePromise = null;
      throw error;
    });
  }
  await infrastructurePromise;
}

export async function configureRaffleAutomation(
  raffleId: number,
  input: { drawMode?: "manual" | "automatic"; scheduledDrawAt?: Date | null; drawEligibility?: "all" | "paid" },
): Promise<void> {
  await ensureRaffleAutomationInfrastructure();
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const rowsResult = await db.execute(sql`SELECT drawMode, scheduledDrawAt, drawEligibility, status FROM raffles WHERE id = ${raffleId} LIMIT 1`);
  const current = ((rowsResult as any)[0] || [])[0] as any;
  if (!current) throw new Error("Sorteio não encontrado");
  if (current.status === "drawn") throw new Error("Sorteio já realizado");

  const drawMode = input.drawMode ?? current.drawMode ?? "manual";
  const scheduledDrawAt = input.scheduledDrawAt !== undefined ? input.scheduledDrawAt : current.scheduledDrawAt;
  const drawEligibility = input.drawEligibility ?? current.drawEligibility ?? "paid";

  if (drawMode === "automatic" && !scheduledDrawAt) {
    throw new Error("Informe a data e a hora do sorteio automático.");
  }

  await db.execute(sql`
    UPDATE raffles
    SET drawMode = ${drawMode},
        scheduledDrawAt = ${drawMode === "automatic" ? scheduledDrawAt : null},
        drawEligibility = ${drawEligibility},
        autoDrawState = ${drawMode === "automatic" ? "scheduled" : "idle"},
        autoDrawError = NULL
    WHERE id = ${raffleId} AND status <> 'drawn' AND autoDrawState <> 'processing'
  `);
}

function formatSaoPauloDateTime(value: Date): string {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(value);
}

function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[char] || char));
}

async function sendWinnerNotifications(data: {
  raffleId: number;
  rank: number;
  raffleTitle: string;
  winnerName: string;
  winnerPhone: string;
  winnerEmail: string | null;
  winnerNumber: number;
  winnerPhoto: string | null;
  drawnAt: Date;
}): Promise<void> {
  const db = await getDb();
  if (!db) return;
  const password = process.env.SMTP_PASS || process.env.ZOHO_EMAIL_PASSWORD || "";
  if (!password) {
    console.warn("[RaffleAuto] SMTP não configurado; sorteio foi concluído sem e-mail.");
    return;
  }
  const transporter = nodemailer.createTransport({
    host: "smtp.zoho.com",
    port: 465,
    secure: true,
    auth: { user: "h2@h2colombiano.com", pass: password },
  });
  const when = formatSaoPauloDateTime(data.drawnAt);
  const photo = data.winnerPhoto
    ? `<div style="text-align:center;margin:18px 0"><img src="${escapeHtml(data.winnerPhoto)}" alt="Foto do ganhador" style="width:130px;height:130px;border-radius:999px;object-fit:cover;border:4px solid #facc15"></div>`
    : "";

  let winnerSent = false;
  if (data.winnerEmail) {
    try {
      await transporter.sendMail({
        from: '"H2 COLOMBIANO" <h2@h2colombiano.com>',
        to: data.winnerEmail,
        subject: `🏆 Você ganhou o sorteio H2 Colombiano — Nº ${data.winnerNumber}`,
        html: `
          <div style="font-family:Arial,sans-serif;max-width:620px;margin:auto;background:#090914;color:#fff;border-radius:16px;overflow:hidden">
            <div style="padding:26px;text-align:center;background:linear-gradient(135deg,#4c1d95,#a16207)">
              <h1 style="margin:0;color:#fff">🏆 PARABÉNS!</h1>
              <p style="margin:8px 0 0;color:#fde68a">Você foi o ganhador do sorteio H2 Colombiano</p>
            </div>
            <div style="padding:26px;text-align:center">
              ${photo}
              <h2 style="margin:6px 0">${escapeHtml(data.winnerName)}</h2>
              <div style="font-size:42px;font-weight:900;color:#facc15">#${data.winnerNumber}</div>
              <p style="color:#d1d5db"><strong>Sorteio:</strong> ${escapeHtml(data.raffleTitle)}</p>
              <p style="color:#d1d5db"><strong>Data/Hora:</strong> ${escapeHtml(when)}</p>
              <p style="margin-top:20px;color:#e5e7eb">A equipe H2 entrará em contato pelo WhatsApp para solicitar sua chave PIX e realizar o pagamento do prêmio.</p>
            </div>
          </div>`,
      });
      winnerSent = true;
    } catch (error) {
      console.warn("[RaffleAuto] falha no e-mail do ganhador:", error);
    }
  }

  const adminEmail = await getSetting("contact_email") || "h2@h2colombiano.com";
  let adminSent = false;
  try {
    await transporter.sendMail({
      from: '"H2 COLOMBIANO" <h2@h2colombiano.com>',
      to: adminEmail,
      subject: `🏆 Sorteio realizado — ${data.winnerName} ganhou o nº ${data.winnerNumber}`,
      html: `
        <div style="font-family:Arial,sans-serif;max-width:620px;margin:auto">
          <h2>🏆 Sorteio realizado com sucesso</h2>
          ${photo}
          <p><strong>Sorteio:</strong> ${escapeHtml(data.raffleTitle)}</p>
          <p><strong>Ganhador:</strong> ${escapeHtml(data.winnerName)}</p>
          <p><strong>Número:</strong> #${data.winnerNumber}</p>
          <p><strong>Telefone:</strong> ${escapeHtml(data.winnerPhone)}</p>
          <p><strong>E-mail:</strong> ${escapeHtml(data.winnerEmail || "Não cadastrado")}</p>
          <p><strong>Data/Hora:</strong> ${escapeHtml(when)} — America/Sao_Paulo</p>
          <p><strong>Próximo passo:</strong> contatar o ganhador manualmente pelo WhatsApp e solicitar a chave PIX.</p>
          <p><a href="https://h2colombiano.com/admin/raffles">Abrir painel de sorteios</a></p>
        </div>`,
    });
    adminSent = true;
  } catch (error) {
    console.warn("[RaffleAuto] falha no e-mail do ADM:", error);
  }

  if (winnerSent && data.rank === 1) {
    await db.execute(sql`UPDATE raffles SET winnerNotifiedAt = UTC_TIMESTAMP() WHERE id = ${data.raffleId}`);
  }
  if (adminSent && data.rank === 1) {
    await db.execute(sql`UPDATE raffles SET adminNotifiedAt = UTC_TIMESTAMP() WHERE id = ${data.raffleId}`);
  }
}

type DrawResult = { success: boolean; error?: string; winner?: RafflePrizeWinner & { drawnAt: Date }; winners?: RafflePrizeWinner[] };
type DrawTransactionResult = DrawResult & { newlyDrawn?: boolean; title?: string };

export async function performRaffleDraw(raffleId: number, source: "manual" | "automatic"): Promise<DrawResult> {
  await ensureRaffleAutomationInfrastructure();
  const db = await getDb();
  if (!db) return { success: false, error: "Banco indisponível" };
  let outcome: DrawTransactionResult;
  try {
    outcome = await db.transaction(async (tx): Promise<DrawTransactionResult> => {
      const [rows] = await tx.execute(sql`SELECT * FROM raffles WHERE id = ${raffleId} LIMIT 1 FOR UPDATE`);
      const raffle = (rows as unknown as any[])[0];
      if (!raffle) return { success: false, error: "Sorteio não encontrado" };
      if (raffle.status === "drawn") {
        const winners = readPrizeWinners(raffle);
        return { success: true, winners, winner: winners[0] ? { ...winners[0], drawnAt: new Date(raffle.drawnAt || Date.now()) } : undefined };
      }
      const lockResult = source === "automatic"
        ? await tx.execute(sql`UPDATE raffles SET autoDrawState = 'processing', autoDrawError = NULL
            WHERE id = ${raffleId} AND status = 'open' AND drawMode = 'automatic'
              AND scheduledDrawAt IS NOT NULL AND scheduledDrawAt <= UTC_TIMESTAMP()
              AND autoDrawState IN ('scheduled','idle')`)
        : await tx.execute(sql`UPDATE raffles SET autoDrawState = 'processing', autoDrawError = NULL
            WHERE id = ${raffleId} AND status = 'open' AND autoDrawState <> 'processing'`);
      if (Number((lockResult as any)[0]?.affectedRows || 0) !== 1) return { success: false, error: "Sorteio indisponível, já processado ou em processamento." };
      const prizes = readPrizeDescriptions(raffle);
      const [entryRows] = await tx.execute(sql`SELECT number, customerName, customerPhone, paymentStatus FROM raffleEntries
        WHERE raffleId = ${raffleId} ORDER BY number FOR UPDATE`);
      const entries = entryRows as unknown as Array<{ number: number; customerName: string; customerPhone: string; paymentStatus: string }>;
      // Preserve the pre-existing manual/automatic eligibility policy.
      const eligibility = source === "automatic" ? String(raffle.drawEligibility || "paid") : "all";
      const eligible = eligibility === "paid" ? entries.filter(entry => entry.paymentStatus === "paid") : entries;
      const selected = selectDistinctPrizeEntries(eligible, prizes.length, length => randomInt(0, length));
      if (!selected) {
        const message = `Números elegíveis insuficientes para sortear ${prizes.length} prêmio(s).`;
        await tx.execute(sql`UPDATE raffles SET autoDrawState = ${source === "automatic" ? "failed" : "idle"}, autoDrawError = ${message} WHERE id = ${raffleId}`);
        return { success: false, error: message };
      }
      const drawnAt = new Date();
      const winners: RafflePrizeWinner[] = [];
      for (const [index, entry] of selected.entries()) {
        const digits = String(entry.customerPhone || "").replace(/\D/g, "").slice(-11);
        const customerRows = digits ? (await tx.execute(sql`SELECT email, profilePhotoUrl FROM customers
          WHERE RIGHT(REGEXP_REPLACE(phone, '[^0-9]', ''), 11) = ${digits} LIMIT 1`))[0] : [];
        const customer = (customerRows as unknown as Array<{ email: string | null; profilePhotoUrl: string | null }>)[0];
        winners.push({
          rank: index + 1, description: prizes[index], number: Number(entry.number),
          name: String(entry.customerName), phone: String(entry.customerPhone),
          email: customer?.email?.trim() || null, photoUrl: customer?.profilePhotoUrl || null,
          status: "awaiting_contact",
        });
      }
      const first = winners[0];
      const [saved] = await tx.execute(sql`UPDATE raffles SET status = 'drawn', winnerNumber = ${first.number},
        winnerName = ${first.name}, winnerPhone = ${first.phone}, winnerEmail = ${first.email},
        winnerProfilePhotoUrl = ${first.photoUrl}, drawnAt = ${drawnAt}, autoDrawState = 'completed',
        autoDrawError = NULL, prizeStatus = 'awaiting_contact', prizeConfigLocked = 1,
        prizeWinnersJson = ${JSON.stringify(winners)} WHERE id = ${raffleId} AND autoDrawState = 'processing'`);
      if (Number((saved as any).affectedRows || 0) !== 1) throw new Error("Não foi possível confirmar os resultados.");
      return { success: true, winners, winner: { ...first, drawnAt }, newlyDrawn: true, title: String(raffle.title || "Sorteio H2 Colombiano") };
    }, { isolationLevel: "read committed" });
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
  if (outcome.newlyDrawn && outcome.winner && outcome.winners) {
    const drawnAt = outcome.winner.drawnAt;
    const winners = outcome.winners;
    void (async () => {
      for (const winner of winners) {
        try {
          const label = winner.description ? ` — ${winner.rank}º prêmio: ${winner.description}` : "";
          await sendWinnerNotifications({
            raffleId, rank: winner.rank, raffleTitle: (outcome.title || "Sorteio H2 Colombiano") + label,
            winnerName: winner.name, winnerPhone: winner.phone, winnerEmail: winner.email,
            winnerNumber: winner.number, winnerPhoto: winner.photoUrl, drawnAt,
          });
        } catch (error) { console.warn("[RaffleAuto] notificação pós-sorteio:", error); }
      }
    })();
  }
  const { newlyDrawn, title, ...result } = outcome;
  return result;
}

export async function updateRafflePrizeStatus(raffleId: number, status: PrizeStatus, rank = 1): Promise<void> {
  await ensureRaffleAutomationInfrastructure();
  const db = await getDb();
  if (!db) throw new Error("Database not available");
  await db.transaction(async tx => {
    const [rows] = await tx.execute(sql`SELECT * FROM raffles WHERE id = ${raffleId} LIMIT 1 FOR UPDATE`);
    const raffle = (rows as unknown as any[])[0];
    if (!raffle || raffle.status !== "drawn") throw new Error("Sorteio não realizado.");
    const winners = readPrizeWinners(raffle);
    const winner = winners.find(item => item.rank === rank);
    if (!winner) throw new Error("Prêmio não encontrado.");
    winner.status = status;
    if (status === "pix_requested") winner.pixRequestedAt = new Date().toISOString();
    if (status === "paid") winner.paidAt = new Date().toISOString();
    else if (status === "awaiting_contact") winner.paidAt = null;
    if (rank === 1) {
      await tx.execute(sql`UPDATE raffles SET prizeWinnersJson = ${JSON.stringify(winners)}, prizeStatus = ${status},
        pixRequestedAt = CASE WHEN ${status} = 'pix_requested' THEN UTC_TIMESTAMP() ELSE pixRequestedAt END,
        prizePaidAt = CASE WHEN ${status} = 'paid' THEN UTC_TIMESTAMP() WHEN ${status} = 'awaiting_contact' THEN NULL ELSE prizePaidAt END
        WHERE id = ${raffleId} AND status = 'drawn'`);
    } else {
      await tx.execute(sql`UPDATE raffles SET prizeWinnersJson = ${JSON.stringify(winners)} WHERE id = ${raffleId} AND status = 'drawn'`);
    }
  }, { isolationLevel: "read committed" });
}

export async function processDueAutomaticRaffles(): Promise<void> {
  await ensureRaffleAutomationInfrastructure();
  const db = await getDb();
  if (!db) return;
  const result = await db.execute(sql`
    SELECT id
    FROM raffles
    WHERE status = 'open'
      AND drawMode = 'automatic'
      AND scheduledDrawAt IS NOT NULL
      AND scheduledDrawAt <= UTC_TIMESTAMP()
      AND autoDrawState IN ('scheduled','idle')
    ORDER BY scheduledDrawAt ASC
    LIMIT 10
  `);
  const rows = ((result as any)[0] || []) as Array<{ id: number }>;
  for (const row of rows) {
    const outcome = await performRaffleDraw(Number(row.id), "automatic");
    if (!outcome.success) console.warn(`[RaffleAuto] sorteio #${row.id}: ${outcome.error}`);
  }
}

export function startRaffleAutoDrawWorker(): void {
  if (workerStarted) return;
  workerStarted = true;
  const run = () => void processDueAutomaticRaffles().catch((error) => console.error("[RaffleAuto] worker:", error));
  run();
  const timer = setInterval(run, 15_000);
  timer.unref?.();
}
