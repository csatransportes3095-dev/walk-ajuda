import { and, eq, sql } from "drizzle-orm";
import { spreadsheetClients, spreadsheetGoals, type InsertSpreadsheetGoal } from "../drizzle/schema";

export class SpreadsheetStorageError extends Error {}

// Metadata only. Never change table engines during requests.
export async function requireInnoDBTables(tx: any, names: readonly string[]) {
  const result = await tx.execute(sql.raw("SELECT TABLE_NAME AS tableName, ENGINE AS engine FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('h2AssistantActions','h2AssistantAudit','spreadsheetClients','spreadsheetGoals','spreadsheetEarnings','spreadsheetExpenses')"));
  const rows = result[0] as Array<{ tableName: string; engine: string | null }>;
  if (!Array.isArray(rows) || names.some(name => !rows.some(row => row.tableName === name && row.engine?.toUpperCase() === "INNODB"))) {
    throw new SpreadsheetStorageError("Não foi possível garantir uma gravação transacional segura. Nenhum lançamento foi criado.");
  }
}

// Manual and assistant goal creation share the same account row lock.
export async function upsertSpreadsheetGoalInTransaction(tx: any, data: InsertSpreadsheetGoal) {
  const [client] = await tx.select({ id: spreadsheetClients.id }).from(spreadsheetClients)
    .where(eq(spreadsheetClients.id, data.userId)).limit(1).for("update");
  if (!client) throw new SpreadsheetStorageError("Conta financeira não encontrada.");
  const where = and(eq(spreadsheetGoals.userId, data.userId), eq(spreadsheetGoals.month, data.month));
  const existing = await tx.select({ id: spreadsheetGoals.id }).from(spreadsheetGoals).where(where).limit(1).for("update");
  // Preserve the existing behavior for legacy accounts with multiple goal rows.
  return existing.length
    ? tx.update(spreadsheetGoals).set(data).where(where)
    : tx.insert(spreadsheetGoals).values(data);
}
