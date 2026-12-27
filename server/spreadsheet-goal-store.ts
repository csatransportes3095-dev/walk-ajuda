import { and, eq, inArray, sql } from "drizzle-orm";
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
  // Callers use READ COMMITTED; the account lock serializes goal creation.
  // This read must not lock the entire goals table when (userId, month) is unindexed.
  const existing: { id: number }[] = await tx.select({ id: spreadsheetGoals.id }).from(spreadsheetGoals).where(where);
  // Update by primary keys while preserving all legitimate legacy rows and tenant scope.
  return existing.length
    ? tx.update(spreadsheetGoals).set(data).where(and(where, inArray(spreadsheetGoals.id, existing.map(row => row.id))))
    : tx.insert(spreadsheetGoals).values(data);
}

// Use the same entry point in the manual spreadsheet and in the isolated integration tests.
export async function upsertSpreadsheetGoal(db: any, data: InsertSpreadsheetGoal) {
  return db.transaction(async (tx: any) => {
    await requireInnoDBTables(tx, ["spreadsheetClients", "spreadsheetGoals"]);
    return upsertSpreadsheetGoalInTransaction(tx, data);
  }, { isolationLevel: "read committed" });
}
