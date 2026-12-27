import { and, eq } from "drizzle-orm";
import { h2AssistantActions, h2AssistantAudit, spreadsheetEarnings, spreadsheetExpenses } from "../../drizzle/schema";
import { requireInnoDBTables, SpreadsheetStorageError, upsertSpreadsheetGoalInTransaction } from "../spreadsheet-goal-store";
import type { AssistantUserContext } from "./service";

const kinds = { CREATE_EARNING: "earning", CREATE_EXPENSE: "expense", CREATE_GOAL: "goal" } as const;
const earningFields = new Set(["uber", "ninetynine", "indrive", "particular", "deliveries", "tips", "otherEarnings"]);
const expenseFields = new Set(["fuel", "carRental", "maintenance", "oilChange", "washing", "insurance", "internetPhone", "food", "parking", "tolls", "financing", "fines", "accessories", "otherExpenses"]);
export function isAtomicFinanceAction(type: string): boolean {
  return Object.prototype.hasOwnProperty.call(kinds, type);
}
class FinanceActionError extends Error {}
function reject(message: string): never { throw new FinanceActionError(message); }

function money(value: unknown, allowZero = false): string {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1_000_000) reject("Valor da prévia inválido.");
  const cents = Math.round(value * 100);
  if ((!allowZero && cents === 0) || Math.abs(value * 100 - cents) > 0.000001) reject("Valor da prévia inválido em centavos.");
  return (cents / 100).toFixed(2);
}
function date(value: unknown): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) reject("Data da prévia inválida.");
  const d = new Date(value + "T00:00:00Z");
  if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0, 10) !== value) reject("Data da prévia inválida.");
  return value;
}
function month(value: unknown): string {
  if (typeof value !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) reject("Mês da prévia inválido.");
  return value;
}
function completed(actionId: number, result?: unknown, alreadyCompleted = false) {
  return { actionId, status: "CONCLUIDA" as const, message: alreadyCompleted ? "Esta ação já foi confirmada. Nenhum lançamento adicional foi criado." : "Ação confirmada e registrada com sucesso.", result, alreadyCompleted };
}
function persistedResult(raw: unknown): unknown {
  try { return typeof raw === "string" ? JSON.parse(raw) : undefined; } catch { return undefined; }
}
function writeResult(raw: any) {
  const row = Array.isArray(raw) ? raw[0] : raw;
  return { insertId: Number(row?.insertId || 0), affectedRows: Number(row?.affectedRows || 0) };
}

export async function executeAtomicFinanceAction(ctx: AssistantUserContext, actionId: number) {
  const where = and(eq(h2AssistantActions.id, actionId), eq(h2AssistantActions.userId, ctx.userId));
  try {
    const outcome = await ctx.db.transaction(async (tx: any) => {
      // The row lock serializes confirmation and cancellation of the same preview.
      const [action] = await tx.select().from(h2AssistantActions).where(where).limit(1).for("update");
      if (!action || !isAtomicFinanceAction(action.actionType)) reject("Ação financeira não encontrada.");
      if (action.status === "CONCLUIDA") return completed(actionId, persistedResult(action.resultJson), true);
      // Legacy PROCESSANDO/FALHOU actions may have committed partially. Never replay them blindly.
      if (action.status !== "PENDENTE") reject("Esta prévia não pode ser confirmada. Se o resultado anterior for incerto, consulte o histórico antes de criar outro lançamento.");
      // Check that every participating table supports rollback before changing state.
      const tables = ["h2AssistantActions", "h2AssistantAudit", ...(action.actionType === "CREATE_GOAL"
        ? ["spreadsheetClients", "spreadsheetGoals"]
        : [action.actionType === "CREATE_EARNING" ? "spreadsheetEarnings" : "spreadsheetExpenses"])];
      await requireInnoDBTables(tx, tables);
      const expiry = new Date(action.expiresAt).getTime();
      if (!Number.isFinite(expiry) || expiry <= Date.now()) {
        await tx.update(h2AssistantActions).set({ status: "EXPIRADA" }).where(where);
        return { status: "EXPIRADA" as const };
      }
      let payload: any;
      try { payload = JSON.parse(action.payloadJson); } catch { reject("Prévia inválida."); }
      if (!payload?.data || payload.kind !== kinds[action.actionType as keyof typeof kinds]) reject("Tipo de prévia inválido.");
      let raw: any;
      if (payload.kind === "earning" || payload.kind === "expense") {
        const fields = payload.kind === "earning" ? earningFields : expenseFields;
        const field = payload.data.field;
        if (typeof field !== "string" || !fields.has(field)) reject("Categoria da prévia inválida.");
        const data = { userId: ctx.userId, date: date(payload.data.date), [field]: money(payload.data.amount) };
        raw = await tx.insert(payload.kind === "earning" ? spreadsheetEarnings : spreadsheetExpenses).values(data);
      } else {
        const data = { userId: ctx.userId, month: month(payload.data.month), dailyGoal: money(payload.data.dailyGoal, true), weeklyGoal: money(payload.data.weeklyGoal, true), monthlyGoal: money(payload.data.monthlyGoal) };
        raw = await upsertSpreadsheetGoalInTransaction(tx, data);
      }
      const result = writeResult(raw);
      const now = new Date();
      const changed = await tx.update(h2AssistantActions).set({ status: "CONCLUIDA", resultJson: JSON.stringify(result), confirmedAt: now, completedAt: now }).where(and(where, eq(h2AssistantActions.status, "PENDENTE")));
      if (writeResult(changed).affectedRows !== 1) throw new Error("Confirmation transition did not affect exactly one row");
      await tx.insert(h2AssistantAudit).values({ userId: ctx.userId, conversationId: action.conversationId, actionId, eventType: "ACAO_CONCLUIDA", toolName: action.toolName, correlationId: action.idempotencyKey, detailJson: JSON.stringify({ actionId, result }) });
      return completed(actionId, result);
    }, { isolationLevel: "read committed" });
    if (outcome.status === "EXPIRADA") reject("A prévia expirou. Peça uma nova confirmação.");
    return outcome as ReturnType<typeof completed>;
  } catch (error) {
    if (error instanceof FinanceActionError || error instanceof SpreadsheetStorageError) throw error;
    // A failed response to COMMIT does not prove rollback. Read persisted state;
    // if unavailable/uncertain, do not write FALHOU or perform a new operation.
    try {
      const [action] = await ctx.db.select().from(h2AssistantActions).where(where).limit(1);
      if (action?.status === "CONCLUIDA") return completed(actionId, persistedResult(action.resultJson), true);
    } catch { /* Database unavailable: leave durable state unchanged. */ }
    throw new Error("Não foi possível confirmar o resultado agora. Não crie outro lançamento: consulte ou confirme novamente a mesma prévia.");
  }
}


// Financial cancellation uses the same row lock and atomic audit as confirmation.
export async function cancelAtomicFinanceAction(ctx: AssistantUserContext, actionId: number) {
  const where = and(eq(h2AssistantActions.id, actionId), eq(h2AssistantActions.userId, ctx.userId));
  try {
    return await ctx.db.transaction(async (tx: any) => {
      const [action] = await tx.select().from(h2AssistantActions).where(where).limit(1).for("update");
      if (!action || !isAtomicFinanceAction(action.actionType)) reject("Ação financeira não encontrada.");
      if (action.status === "CANCELADA") return { success: true };
      if (action.status !== "PENDENTE") reject("Esta ação já foi processada.");
      await requireInnoDBTables(tx, ["h2AssistantActions", "h2AssistantAudit"]);
      const changed = await tx.update(h2AssistantActions).set({ status: "CANCELADA", cancelledAt: new Date() }).where(and(where, eq(h2AssistantActions.status, "PENDENTE")));
      if (writeResult(changed).affectedRows !== 1) throw new Error("Cancellation transition did not affect exactly one row");
      await tx.insert(h2AssistantAudit).values({ userId: ctx.userId, conversationId: action.conversationId, actionId, eventType: "PREVIA_CANCELADA", toolName: action.toolName, correlationId: action.idempotencyKey, detailJson: JSON.stringify({ actionId }) });
      return { success: true };
    });
  } catch (error) {
    if (error instanceof FinanceActionError || error instanceof SpreadsheetStorageError) throw error;
    try {
      const [action] = await ctx.db.select().from(h2AssistantActions).where(where).limit(1);
      if (action?.status === "CANCELADA") return { success: true };
    } catch { /* No reliable outcome. */ }
    throw new Error("Não foi possível verificar o cancelamento. Consulte a mesma prévia antes de criar outro lançamento.");
  }
}
