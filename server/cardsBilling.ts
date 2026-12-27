import { sql, type SQL } from "drizzle-orm";
import { getDb } from "./db";

export type InvoiceStatus = "ABERTA" | "A_VENCER" | "VENCE_HOJE" | "VENCIDA" | "PAGA";

export type CardBillingConfig = {
  id: number;
  fechamentoDia: number | null;
  vencimentoDia: number;
};

let infrastructureReady = false;
let infrastructureRunning: Promise<void> | null = null;
let bootstrapRunning: Promise<void> | null = null;

function sqlValue(value: unknown): string {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "NULL";
  return `'${String(value).replace(/'/g, "''")}'`;
}

async function exec(query: string) {
  const db = await getDb() as any;
  if (!db) throw new Error("Banco indisponível para cartões");
  const result = await db.execute(sql.raw(query));
  return (result[0] as any[]) || [];
}

function dateOnly(date: Date) {
  return date.toISOString().slice(0, 10);
}

function clampDay(year: number, monthIndex: number, day: number) {
  return Math.min(Math.max(1, day), new Date(year, monthIndex + 1, 0).getDate());
}

export function competenceForDate(referenceDate: Date, fechamentoDia: number | null) {
  const day = referenceDate.getDate();
  const year = referenceDate.getFullYear();
  const month = referenceDate.getMonth();
  const competenceDate = fechamentoDia && day > fechamentoDia
    ? new Date(year, month + 1, 1)
    : new Date(year, month, 1);
  return `${competenceDate.getFullYear()}-${String(competenceDate.getMonth() + 1).padStart(2, "0")}`;
}

export function getCardBillingCycle(card: CardBillingConfig, competence: string) {
  const [year, month] = competence.split("-").map(Number);
  const monthIndex = month - 1;
  const closingDay = card.fechamentoDia ?? new Date(year, month, 0).getDate();
  const cycleEnd = new Date(year, monthIndex, clampDay(year, monthIndex, closingDay), 12);
  const previousMonth = new Date(year, monthIndex - 1, 1);
  const previousClosingDay = card.fechamentoDia
    ? clampDay(previousMonth.getFullYear(), previousMonth.getMonth(), card.fechamentoDia)
    : 0;
  const cycleStart = card.fechamentoDia
    ? new Date(previousMonth.getFullYear(), previousMonth.getMonth(), previousClosingDay + 1, 12)
    : new Date(year, monthIndex, 1, 12);

  // Sem dia de fechamento, a competência do mês vence no mês seguinte.
  // Com fechamento, vence no mesmo mês apenas quando o vencimento ocorre após o fechamento.
  const dueMonthOffset = !card.fechamentoDia || card.vencimentoDia <= card.fechamentoDia ? 1 : 0;
  const dueMonth = new Date(year, monthIndex + dueMonthOffset, 1);
  const dueDate = new Date(
    dueMonth.getFullYear(),
    dueMonth.getMonth(),
    clampDay(dueMonth.getFullYear(), dueMonth.getMonth(), card.vencimentoDia),
    12,
  );

  return {
    competence,
    cycleStart: dateOnly(cycleStart),
    cycleEnd: dateOnly(cycleEnd),
    closingDate: dateOnly(cycleEnd),
    dueDate: dateOnly(dueDate),
  };
}

export function getInvoiceStatus(invoice: { remainingAmount: number; closingDate: string; dueDate: string }, now = new Date()): InvoiceStatus {
  const remaining = Number(invoice.remainingAmount || 0);
  if (remaining <= 0.005) return "PAGA";
  const today = dateOnly(now);
  if (today <= invoice.closingDate) return "ABERTA";
  if (today < invoice.dueDate) return "A_VENCER";
  if (today === invoice.dueDate) return "VENCE_HOJE";
  return "VENCIDA";
}

async function tryExecute(query: string) {
  try { await exec(query); } catch { /* compatibility with older MySQL/TiDB syntax */ }
}

export async function ensureCardInvoiceInfrastructure() {
  if (infrastructureReady) return;
  if (!infrastructureRunning) infrastructureRunning = initializeCardInvoiceInfrastructure().finally(() => { infrastructureRunning = null; });
  return infrastructureRunning;
}

async function initializeCardInvoiceInfrastructure() {
  // Existing compatibility migration; only perform it if the column is missing.
  const columns = await exec("SHOW COLUMNS FROM cc_gastos LIKE 'cicloFatura'");
  if (!columns.length) {
    await tryExecute("ALTER TABLE cc_gastos ADD COLUMN cicloFatura VARCHAR(7) NULL");
    if (!(await exec("SHOW COLUMNS FROM cc_gastos LIKE 'cicloFatura'")).length) throw new Error("Coluna de ciclo de cartões indisponível");
  }

  // Backup lógico não destrutivo. Os dados são copiados uma única vez, antes de qualquer reconciliação.
  await tryExecute("CREATE TABLE IF NOT EXISTS cc_backup_20260812_cartoes AS SELECT * FROM cc_cartoes");
  await tryExecute("CREATE TABLE IF NOT EXISTS cc_backup_20260812_gastos AS SELECT * FROM cc_gastos");
  await tryExecute("CREATE TABLE IF NOT EXISTS cc_backup_20260812_pagamentos AS SELECT * FROM cc_pagamentos");
  await tryExecute("CREATE TABLE IF NOT EXISTS cc_backup_20260812_parcelamentos AS SELECT * FROM cc_parcelamentos");

  await exec(`CREATE TABLE IF NOT EXISTS cc_faturas (
    id INT AUTO_INCREMENT PRIMARY KEY,
    cartaoId INT NOT NULL,
    competencia VARCHAR(7) NOT NULL,
    cycleStart DATE NOT NULL,
    cycleEnd DATE NOT NULL,
    closingDate DATE NOT NULL,
    dueDate DATE NOT NULL,
    originalAmount DECIMAL(12,2) NOT NULL DEFAULT 0,
    paidAmount DECIMAL(12,2) NOT NULL DEFAULT 0,
    legacyPaidAmount DECIMAL(12,2) NOT NULL DEFAULT 0,
    remainingAmount DECIMAL(12,2) NOT NULL DEFAULT 0,
    status VARCHAR(20) NOT NULL DEFAULT 'ABERTA',
    paidAt DATETIME NULL,
    requiresReview TINYINT NOT NULL DEFAULT 0,
    createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY cc_faturas_cartao_cycle_end_uq (cartaoId, cycleEnd),
    KEY cc_faturas_cartao_comp_idx (cartaoId, competencia),
    KEY cc_faturas_status_idx (status)
  )`);

  await tryExecute("ALTER TABLE cc_pagamentos ADD COLUMN invoiceId INT NULL");
  await tryExecute("ALTER TABLE cc_gastos ADD COLUMN invoiceId INT NULL");
  await tryExecute("CREATE INDEX cc_pagamentos_invoice_idx ON cc_pagamentos (invoiceId)");
  await tryExecute("CREATE INDEX cc_gastos_invoice_idx ON cc_gastos (invoiceId)");
  infrastructureReady = true;
}

async function ensureInvoiceForCycle(card: CardBillingConfig, competence: string) {
  const cycle = getCardBillingCycle(card, competence);
  await exec(`INSERT IGNORE INTO cc_faturas (cartaoId, competencia, cycleStart, cycleEnd, closingDate, dueDate)
    VALUES (${card.id}, ${sqlValue(cycle.competence)}, ${sqlValue(cycle.cycleStart)}, ${sqlValue(cycle.cycleEnd)}, ${sqlValue(cycle.closingDate)}, ${sqlValue(cycle.dueDate)})`);
  const invoices = await exec(`SELECT * FROM cc_faturas WHERE cartaoId = ${card.id} AND cycleEnd = ${sqlValue(cycle.cycleEnd)} LIMIT 1`);
  return invoices[0] as any;
}

async function linkLegacyPayments(invoice: any) {
  const groups = await exec(`SELECT DATE_FORMAT(data, '%Y-%m-%d %H:%i') AS paidMinute, ROUND(SUM(valor), 2) AS amount
    FROM cc_gastos
    WHERE invoiceId = ${invoice.id} AND paga = 1 AND dataOriginal IS NOT NULL
    GROUP BY DATE_FORMAT(data, '%Y-%m-%d %H:%i')`);

  for (const group of groups) {
    const matchingPayments = await exec(`SELECT id FROM cc_pagamentos
      WHERE cartaoId = ${invoice.cartaoId} AND invoiceId IS NULL
        AND ROUND(valorPago, 2) = ${Number(group.amount || 0)}
        AND DATE_FORMAT(dataPagamento, '%Y-%m-%d %H:%i') = ${sqlValue(group.paidMinute)}
      ORDER BY id ASC LIMIT 2`);
    if (matchingPayments.length === 1) {
      await exec(`UPDATE cc_pagamentos SET invoiceId = ${invoice.id} WHERE id = ${matchingPayments[0].id}`);
    }
  }
}

// Shared formula: preserve the established rules for partial and legacy payments.
function calculateInvoiceValues(invoice: any, expense: any, payment: any, now = new Date()) {
  const originalAmount = Number(expense?.originalAmount || 0);
  const paidExpenseAmount = Number(expense?.paidExpenseAmount || 0);
  const paidAmount = Number(payment?.paidAmount || 0);
  const legacyPaidAmount = Math.max(0, Math.min(originalAmount - paidAmount, paidExpenseAmount - paidAmount));
  const remainingAmount = Math.max(0, Math.round((originalAmount - paidAmount - legacyPaidAmount) * 100) / 100);
  const status = getInvoiceStatus({ remainingAmount, closingDate: invoice.closingDate, dueDate: invoice.dueDate }, now);
  const requiresReview = paidExpenseAmount > 0 && paidAmount === 0 ? 1 : 0;
  const paidAt = status === "PAGA" ? (payment?.lastPaidAt || invoice.paidAt || now.toISOString().slice(0, 19).replace("T", " ")) : null;
  return { originalAmount, paidAmount, legacyPaidAmount, remainingAmount, status, paidAt, requiresReview };
}

export async function refreshInvoice(invoiceId: number) {
  const rows = await exec(`SELECT * FROM cc_faturas WHERE id = ${invoiceId} LIMIT 1`);
  const invoice = rows[0] as any;
  if (!invoice) throw new Error("Fatura não encontrada");

  const expenseTotals = await exec(`SELECT
      ROUND(COALESCE(SUM(valor), 0), 2) AS originalAmount,
      ROUND(COALESCE(SUM(CASE WHEN paga = 1 THEN valor ELSE 0 END), 0), 2) AS paidExpenseAmount
    FROM cc_gastos WHERE invoiceId = ${invoiceId}`);
  await linkLegacyPayments(invoice);
  const paymentTotals = await exec(`SELECT ROUND(COALESCE(SUM(valorPago), 0), 2) AS paidAmount, MAX(dataPagamento) AS lastPaidAt
    FROM cc_pagamentos WHERE invoiceId = ${invoiceId}`);
  const { originalAmount, paidAmount, legacyPaidAmount, remainingAmount, status, paidAt, requiresReview } = calculateInvoiceValues(invoice, expenseTotals[0], paymentTotals[0]);

  await exec(`UPDATE cc_faturas SET
      originalAmount = ${originalAmount}, paidAmount = ${paidAmount}, legacyPaidAmount = ${legacyPaidAmount},
      remainingAmount = ${remainingAmount}, status = ${sqlValue(status)}, paidAt = ${sqlValue(paidAt)}, requiresReview = ${requiresReview}
    WHERE id = ${invoiceId}`);
  const refreshed = await exec(`SELECT * FROM cc_faturas WHERE id = ${invoiceId} LIMIT 1`);
  return refreshed[0] as any;
}

export async function bootstrapCardInvoices() {
  if (bootstrapRunning) return bootstrapRunning;
  bootstrapRunning = (async () => {
    await ensureCardInvoiceInfrastructure();
    const cards = await exec("SELECT id, fechamentoDia, vencimentoDia FROM cc_cartoes");
    for (const rawCard of cards) {
      const card: CardBillingConfig = {
        id: Number(rawCard.id),
        fechamentoDia: rawCard.fechamentoDia ? Number(rawCard.fechamentoDia) : null,
        vencimentoDia: Number(rawCard.vencimentoDia),
      };
      const competences = await exec(`SELECT DISTINCT cicloFatura AS competencia FROM cc_gastos
        WHERE cartaoId = ${card.id} AND cicloFatura IS NOT NULL ORDER BY cicloFatura`);
      for (const row of competences) {
        const invoice = await ensureInvoiceForCycle(card, String(row.competencia));
        await exec(`UPDATE cc_gastos SET invoiceId = ${invoice.id}
          WHERE cartaoId = ${card.id} AND cicloFatura = ${sqlValue(row.competencia)} AND (invoiceId IS NULL OR invoiceId <> ${invoice.id})`);
        await refreshInvoice(invoice.id);
      }
    }
  })();
  try {
    await bootstrapRunning;
  } finally {
    bootstrapRunning = null;
  }
}

export async function getCardInvoices(card: CardBillingConfig) {
  await bootstrapCardInvoices();
  const rows = await exec(`SELECT * FROM cc_faturas WHERE cartaoId = ${card.id} ORDER BY cycleEnd DESC`);
  const refreshed: any[] = [];
  for (const row of rows) refreshed.push(await refreshInvoice(Number(row.id)));
  return refreshed;
}

export async function getCurrentInvoice(card: CardBillingConfig, referenceDate = new Date()) {
  await bootstrapCardInvoices();
  const competence = competenceForDate(referenceDate, card.fechamentoDia);
  const invoice = await ensureInvoiceForCycle(card, competence);
  return refreshInvoice(Number(invoice.id));
}

export async function getNextInvoice(card: CardBillingConfig, referenceDate = new Date()) {
  const competence = competenceForDate(referenceDate, card.fechamentoDia);
  const [year, month] = competence.split("-").map(Number);
  const next = new Date(year, month, 1);
  const nextCompetence = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}`;
  const invoice = await ensureInvoiceForCycle(card, nextCompetence);
  return refreshInvoice(Number(invoice.id));
}

export async function getOverdueInvoices(cardId: number) {
  await bootstrapCardInvoices();
  const rows = await exec(`SELECT * FROM cc_faturas WHERE cartaoId = ${cardId} ORDER BY dueDate ASC`);
  const overdue: any[] = [];
  for (const row of rows) {
    const invoice = await refreshInvoice(Number(row.id));
    if (invoice.status === "VENCIDA" && Number(invoice.remainingAmount) > 0) overdue.push(invoice);
  }
  return overdue;
}

export async function markInvoiceAsPaid(invoiceId: number, cartaoId: number, amount: number, observacao?: string, dataPagamento?: string) {
  const invoiceRows = await exec(`SELECT * FROM cc_faturas WHERE id = ${invoiceId} AND cartaoId = ${cartaoId} LIMIT 1`);
  const invoice = invoiceRows[0] as any;
  if (!invoice) throw new Error("Fatura não encontrada para este cartão");
  const refreshed = await refreshInvoice(invoiceId);
  const remaining = Number(refreshed.remainingAmount || 0);
  if (remaining <= 0) throw new Error("Esta fatura já está paga");
  if (Math.round(amount * 100) > Math.round(remaining * 100)) throw new Error("O pagamento não pode ser maior que o saldo da fatura");

  // A data é aplicada apenas ao novo registro de pagamento; nenhuma fatura ou lançamento anterior é reprocessado.
  const paymentTimestamp = dataPagamento ? `${dataPagamento} 12:00:00` : null;
  await exec(`INSERT INTO cc_pagamentos (cartaoId, invoiceId, valorPago, observacao, dataPagamento)
    VALUES (${cartaoId}, ${invoiceId}, ${amount}, ${sqlValue(observacao || null)}, ${paymentTimestamp ? sqlValue(paymentTimestamp) : "NOW()"})`);
  const updated = await refreshInvoice(invoiceId);
  if (updated.status === "PAGA") {
    await exec(`UPDATE cc_gastos SET paga = 1, dataOriginal = COALESCE(dataOriginal, data), data = NOW() WHERE invoiceId = ${invoiceId}`);
    return refreshInvoice(invoiceId);
  }
  return updated;
}

export async function reverseInvoicePayment(paymentId: number, cartaoId: number) {
  const rows = await exec(`SELECT * FROM cc_pagamentos WHERE id = ${paymentId} AND cartaoId = ${cartaoId} LIMIT 1`);
  const payment = rows[0] as any;
  if (!payment) throw new Error("Pagamento não encontrado");
  if (!payment.invoiceId) throw new Error("Pagamento antigo sem fatura vinculada: requer revisão antes de reverter");
  const invoiceId = Number(payment.invoiceId);
  await exec(`DELETE FROM cc_pagamentos WHERE id = ${paymentId} AND cartaoId = ${cartaoId}`);
  const refreshed = await refreshInvoice(invoiceId);
  // A reversão atua somente na fatura vinculada. Se outros pagamentos ainda a quitarem,
  // os lançamentos permanecem quitados; caso contrário retornam ao estado pendente.
  if (refreshed.status === "PAGA") {
    await exec(`UPDATE cc_gastos SET paga = 1, dataOriginal = COALESCE(dataOriginal, data), data = NOW() WHERE invoiceId = ${invoiceId}`);
  } else {
    await exec(`UPDATE cc_gastos SET paga = 0, data = COALESCE(dataOriginal, data), dataOriginal = NULL WHERE invoiceId = ${invoiceId}`);
  }
  return refreshInvoice(invoiceId);
}

export async function createExpenseInvoiceLink(card: CardBillingConfig, competence: string, expenseId: number) {
  const invoice = await ensureInvoiceForCycle(card, competence);
  await exec(`UPDATE cc_gastos SET invoiceId = ${invoice.id} WHERE id = ${expenseId} AND cartaoId = ${card.id}`);
  return refreshInvoice(invoice.id);
}

export async function reconcileCardInvoices(card: CardBillingConfig) {
  const invoices = await getCardInvoices(card);
  return invoices.map((invoice: any) => ({
    ...invoice,
    needsReview: Boolean(invoice.requiresReview),
  }));
}

export async function reconcileAllCardInvoices() {
  await bootstrapCardInvoices();
  const cards = await exec("SELECT id, fechamentoDia, vencimentoDia FROM cc_cartoes ORDER BY id");
  const result: any[] = [];
  for (const raw of cards) {
    const card: CardBillingConfig = { id: Number(raw.id), fechamentoDia: raw.fechamentoDia ? Number(raw.fechamentoDia) : null, vencimentoDia: Number(raw.vencimentoDia) };
    const invoices = await reconcileCardInvoices(card);
    result.push({ cardId: card.id, invoices });
  }
  return result;
}

// Scoped fresh snapshot. Caller must have verified ownership of card.id.
// No financial cache across requests and no global customer reconciliation.
type SqlExecutor = { execute(statement: SQL): Promise<any> };
async function scopedRows(tx: SqlExecutor, statement: SQL): Promise<any[]> {
  return (await tx.execute(statement))[0] as any[];
}
const chunks = <T,>(items: T[], size = 100) => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};
function nextCompetence(competence: string) {
  const [year, month] = competence.split("-").map(Number);
  return competenceForDate(new Date(year, month, 1), null);
}
function timestampKey(value: any): string | null {
  if (value === null || value === undefined) return null;
  return value instanceof Date ? value.toISOString().slice(0, 19).replace("T", " ") : String(value).slice(0, 19).replace("T", " ");
}
async function backfillScopedCycles(tx: SqlExecutor, card: CardBillingConfig) {
  // Same previous backfill rules, but only for NULL cycles of this card.
  const missing = await scopedRows(tx, sql`SELECT g.id, g.data, g.dataOriginal, g.paga,
    g.parcelamentoId, g.numeroParcela, p.dataInicio
    FROM cc_gastos g LEFT JOIN cc_parcelamentos p ON p.id = g.parcelamentoId AND p.cartaoId = g.cartaoId
    WHERE g.cartaoId = ${card.id} AND g.cicloFatura IS NULL
      AND (g.parcelamentoId IS NULL OR p.id IS NOT NULL)`);
  const updates = missing.map(row => {
    const parcel = row.parcelamentoId !== null && row.parcelamentoId !== undefined;
    const reference = new Date(parcel ? row.dataInicio : Number(row.paga) === 1 && row.dataOriginal ? row.dataOriginal : row.data);
    if (!Number.isFinite(reference.getTime())) throw new Error("Data de ciclo inválida");
    let competence = competenceForDate(reference, card.fechamentoDia);
    if (parcel) {
      const [year, month] = competence.split("-").map(Number);
      competence = competenceForDate(new Date(year, month - 1 + (Number(row.numeroParcela) || 1) - 1, 1), null);
    }
    return { id: Number(row.id), competence };
  });
  for (const group of chunks(updates)) {
    await tx.execute(sql`UPDATE cc_gastos SET cicloFatura = CASE id
      ${sql.join(group.map(row => sql`WHEN ${row.id} THEN ${row.competence}`), sql` `)}
      ELSE cicloFatura END WHERE cartaoId = ${card.id} AND cicloFatura IS NULL
        AND id IN (${sql.join(group.map(row => sql`${row.id}`), sql`, `)})`);
  }
}
async function linkScopedLegacyPayments(tx: SqlExecutor, invoices: any[], cardId: number) {
  // Two grouped reads for the exceptional legacy case, instead of queries
  // per invoice and per paid minute. The original unique-candidate rule and
  // invoice order are preserved, including ambiguous matches.
  const unlinked = await scopedRows(tx, sql`SELECT id, DATE_FORMAT(dataPagamento, '%Y-%m-%d %H:%i') AS paidMinute,
    ROUND(valorPago, 2) AS amount FROM cc_pagamentos WHERE cartaoId = ${cardId} AND invoiceId IS NULL ORDER BY id ASC FOR UPDATE`);
  if (!unlinked.length) return;
  const groups = await scopedRows(tx, sql`SELECT invoiceId, DATE_FORMAT(data, '%Y-%m-%d %H:%i') AS paidMinute, ROUND(SUM(valor), 2) AS amount
    FROM cc_gastos WHERE cartaoId = ${cardId} AND invoiceId IS NOT NULL AND paga = 1 AND dataOriginal IS NOT NULL
    GROUP BY invoiceId, DATE_FORMAT(data, '%Y-%m-%d %H:%i')`);
  const key = (row: any) => JSON.stringify([String(row.paidMinute), Math.round(Number(row.amount || 0) * 100)]);
  const candidates = new Map<string, number[]>();
  for (const row of unlinked) {
    const k = key(row), ids = candidates.get(k) ?? [];
    ids.push(Number(row.id)); candidates.set(k, ids);
  }
  const byInvoice = new Map<number, any[]>();
  for (const row of groups) {
    const id = Number(row.invoiceId), items = byInvoice.get(id) ?? [];
    items.push(row); byInvoice.set(id, items);
  }
  const seen = new Set<number>(), matches: {paymentId:number;invoiceId:number}[] = [];
  for (const invoice of invoices) {
    const invoiceId = Number(invoice.id);
    if (seen.has(invoiceId)) continue;
    seen.add(invoiceId);
    for (const group of byInvoice.get(invoiceId) ?? []) {
      const k = key(group), ids = candidates.get(k);
      if (ids?.length === 1) {
        matches.push({ paymentId: ids[0], invoiceId });
        candidates.delete(k);
      }
    }
  }
  for (const group of chunks(matches)) {
    await tx.execute(sql`UPDATE cc_pagamentos SET invoiceId = CASE id
      ${sql.join(group.map(row => sql`WHEN ${row.paymentId} THEN ${row.invoiceId}`), sql` `)} ELSE invoiceId END
      WHERE cartaoId = ${cardId} AND invoiceId IS NULL
        AND id IN (${sql.join(group.map(row => sql`${row.paymentId}`), sql`, `)})`);
  }
}

type CardInvoiceSnapshot = {
  invoices: any[]; current: any; next: any; overdue: any[];
  totalAVista: number; totalParcelado: number; numParcelasAtivas: number;
  pagamentosFaturas: {invoiceId:number;totalPago:number}[];
};
export async function getCardInvoiceSnapshot(card: CardBillingConfig, includeCurrentNext = true, referenceDate = new Date()): Promise<CardInvoiceSnapshot> {
  await ensureCardInvoiceInfrastructure();
  const db = await getDb() as any;
  if (!db) throw new Error("Banco indisponível para cartões");
  return db.transaction(async (tx: SqlExecutor) => {
    // Serialize snapshots of the same card, rather than the whole customer base.
    const locked = await scopedRows(tx, sql`SELECT id, fechamentoDia, vencimentoDia FROM cc_cartoes WHERE id = ${card.id} FOR UPDATE`);
    if (!locked.length) throw new Error("Cartão não encontrado");
    const raw = locked[0];
    const config: CardBillingConfig = { id: Number(raw.id), fechamentoDia: raw.fechamentoDia ? Number(raw.fechamentoDia) : null, vencimentoDia: Number(raw.vencimentoDia) };
    await backfillScopedCycles(tx, config);
    const links = await scopedRows(tx, sql`SELECT DISTINCT cicloFatura AS competencia, invoiceId FROM cc_gastos
      WHERE cartaoId = ${config.id} AND cicloFatura IS NOT NULL ORDER BY cicloFatura`);
    const currentCompetence = competenceForDate(referenceDate, config.fechamentoDia);
    const futureCompetence = nextCompetence(currentCompetence);
    const existingCompetences = [...new Set<string>(links.map(row => String(row.competencia)))].sort();
    const competences = [...new Set([...existingCompetences, ...(includeCurrentNext ? [currentCompetence, futureCompetence] : [])])];
    const cycleMap = new Map(competences.map(competence => {
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(competence)) throw new Error("Competência de fatura inválida");
      return [competence, getCardBillingCycle(config, competence)] as const;
    }));
    const readInvoices = () => scopedRows(tx, sql`SELECT *, DATE_FORMAT(cycleEnd, '%Y-%m-%d') AS snapshotCycleEnd
      FROM cc_faturas WHERE cartaoId = ${config.id} ORDER BY cycleEnd DESC, id DESC FOR UPDATE`);
    let rows = await readInvoices();
    let byCycle = new Map(rows.map(row => [String(row.snapshotCycleEnd), row]));
    const absent = [...cycleMap.values()].filter(cycle => !byCycle.has(cycle.cycleEnd));
    for (const group of chunks(absent)) {
      await tx.execute(sql`INSERT IGNORE INTO cc_faturas (cartaoId, competencia, cycleStart, cycleEnd, closingDate, dueDate)
        VALUES ${sql.join(group.map(cycle => sql`(${config.id}, ${cycle.competence}, ${cycle.cycleStart}, ${cycle.cycleEnd}, ${cycle.closingDate}, ${cycle.dueDate})`), sql`, `)}`);
    }
    if (absent.length) { rows = await readInvoices(); byCycle = new Map(rows.map(row => [String(row.snapshotCycleEnd), row])); }
    const invoiceByCompetence = new Map<string, any>();
    for (const [competence, cycle] of cycleMap) {
      const invoice = byCycle.get(cycle.cycleEnd);
      if (!invoice) throw new Error("Fatura do ciclo não encontrada");
      invoiceByCompetence.set(competence, invoice);
    }
    const mismatches = [...new Set<string>(links.filter(row => Number(row.invoiceId) !== Number(invoiceByCompetence.get(String(row.competencia))?.id)).map(row => String(row.competencia)))];
    for (const group of chunks(mismatches)) {
      const cases = sql`CASE cicloFatura ${sql.join(group.map(competence => sql`WHEN ${competence} THEN ${Number(invoiceByCompetence.get(competence).id)}`), sql` `)} ELSE invoiceId END`;
      await tx.execute(sql`UPDATE cc_gastos SET invoiceId = ${cases} WHERE cartaoId = ${config.id}
        AND cicloFatura IN (${sql.join(group.map(competence => sql`${competence}`), sql`, `)})`);
    }
    await linkScopedLegacyPayments(tx, [...existingCompetences.map(c => invoiceByCompetence.get(c)), ...rows], config.id);
    const expenses = await scopedRows(tx, sql`SELECT invoiceId,
      ROUND(COALESCE(SUM(valor), 0), 2) AS originalAmount,
      ROUND(COALESCE(SUM(CASE WHEN paga = 1 THEN valor ELSE 0 END), 0), 2) AS paidExpenseAmount,
      ROUND(COALESCE(SUM(CASE WHEN paga = 0 AND COALESCE(numeroParcela, 0) = 0 THEN valor ELSE 0 END), 0), 2) AS totalAVista,
      ROUND(COALESCE(SUM(CASE WHEN paga = 0 AND COALESCE(numeroParcela, 0) <> 0 THEN valor ELSE 0 END), 0), 2) AS totalParcelado,
      SUM(CASE WHEN paga = 0 AND COALESCE(numeroParcela, 0) <> 0 THEN 1 ELSE 0 END) AS numParcelasAtivas
      FROM cc_gastos WHERE cartaoId = ${config.id} GROUP BY invoiceId`);
    const payments = await scopedRows(tx, sql`SELECT invoiceId, ROUND(COALESCE(SUM(valorPago), 0), 2) AS paidAmount,
      MAX(dataPagamento) AS lastPaidAt FROM cc_pagamentos WHERE cartaoId = ${config.id} AND invoiceId IS NOT NULL GROUP BY invoiceId`);
    // Invalid cross-card links must not silently change a customer's balance.
    // Do not inspect or repair another customer's financial records here.
    const ownedIds = new Set(rows.map(row => Number(row.id)));
    if (payments.some(row => !ownedIds.has(Number(row.invoiceId))) ||
        expenses.some(row => row.invoiceId !== null && !ownedIds.has(Number(row.invoiceId))))
      throw new Error("Vínculo de fatura inconsistente; requer conferência");
    const foreignLinks = await scopedRows(tx, sql`SELECT f.id FROM cc_faturas f
      WHERE f.cartaoId = ${config.id} AND (
        EXISTS (SELECT 1 FROM cc_gastos g WHERE g.invoiceId = f.id AND g.cartaoId <> f.cartaoId)
        OR EXISTS (SELECT 1 FROM cc_pagamentos p WHERE p.invoiceId = f.id AND p.cartaoId <> f.cartaoId)
      ) LIMIT 1`);
    if (foreignLinks.length) throw new Error("Vínculo de fatura inconsistente; requer conferência");
    const expenseById = new Map(expenses.filter(e => e.invoiceId !== null).map(e => [Number(e.invoiceId), e]));
    const paymentById = new Map(payments.map(p => [Number(p.invoiceId), p]));
    const now = new Date();
    const values = rows.map(invoice => ({ id: Number(invoice.id), ...calculateInvoiceValues(invoice, expenseById.get(Number(invoice.id)), paymentById.get(Number(invoice.id)), now) }));
    const changed = values.filter((value, index) => {
      const row = rows[index];
      return Number(row.originalAmount) !== value.originalAmount || Number(row.paidAmount) !== value.paidAmount ||
        Number(row.legacyPaidAmount) !== value.legacyPaidAmount || Number(row.remainingAmount) !== value.remainingAmount ||
        row.status !== value.status || Number(row.requiresReview) !== value.requiresReview || timestampKey(row.paidAt) !== timestampKey(value.paidAt);
    });
    for (const group of chunks(changed)) {
      const columns = ["originalAmount", "paidAmount", "legacyPaidAmount", "remainingAmount", "status", "paidAt", "requiresReview"] as const;
      const assignments = columns.map(column => sql`${sql.identifier(column)} = CASE id
        ${sql.join(group.map(value => sql`WHEN ${value.id} THEN ${column === "paidAt" ? timestampKey(value.paidAt) : value[column]}`), sql` `)} ELSE ${sql.identifier(column)} END`);
      await tx.execute(sql`UPDATE cc_faturas SET ${sql.join(assignments, sql`, `)}
        WHERE cartaoId = ${config.id} AND id IN (${sql.join(group.map(value => sql`${value.id}`), sql`, `)})`);
    }
    if (changed.length) rows = await readInvoices();
    const invoices = rows.map(({ snapshotCycleEnd, ...row }) => row);
    const byId = new Map(invoices.map(row => [Number(row.id), row]));
    const current = includeCurrentNext ? byId.get(Number(invoiceByCompetence.get(currentCompetence)?.id)) : null;
    const next = includeCurrentNext ? byId.get(Number(invoiceByCompetence.get(futureCompetence)?.id)) : null;
    if (includeCurrentNext && (!current || !next)) throw new Error("Faturas atual e próxima não confirmadas");
    const overdue = invoices.filter(row => row.status === "VENCIDA" && Number(row.remainingAmount) > 0)
      .sort((a, b) => String(timestampKey(a.dueDate)).localeCompare(String(timestampKey(b.dueDate))) || Number(a.id) - Number(b.id));
    const sum = (column: "totalAVista" | "totalParcelado") => Math.round(expenses.reduce((total, row) => total + Number(row[column] || 0), 0) * 100) / 100;
    return { invoices, current, next, overdue, totalAVista: sum("totalAVista"), totalParcelado: sum("totalParcelado"),
      numParcelasAtivas: expenses.reduce((total, row) => total + Number(row.numParcelasAtivas || 0), 0),
      pagamentosFaturas: payments.map(row => ({ invoiceId: Number(row.invoiceId), totalPago: Number(row.paidAmount || 0) })) };
  });
}
