import { and, eq, inArray, sql } from "drizzle-orm";
import { spreadsheetClients, spreadsheetGoals, type InsertSpreadsheetGoal } from "../drizzle/schema";

export class SpreadsheetStorageError extends Error {}

// Metadata only. Never change table engines during requests.
export async function requireInnoDBTables(tx: any, names: readonly string[]) {
  const result = await tx.execute(sql.raw("SELECT TABLE_NAME AS tableName, ENGINE AS engine FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN ('h2AssistantActions','h2AssistantAudit','spreadsheetClients','spreadsheetGoals','spreadsheetEarnings','spreadsheetExpenses','spreadsheetOperational','spreadsheetVehicleConfig')"));
  const rows = result[0] as Array<{ tableName: string; engine: string | null }>;
  if (!Array.isArray(rows) || names.some(name => !rows.some(row => row.tableName === name && row.engine?.toUpperCase() === "INNODB"))) {
    throw new SpreadsheetStorageError("Não foi possível garantir uma gravação transacional segura. Nenhum lançamento foi criado.");
  }
}

// Goal creation and full backup replacement serialize on the same account.
export async function lockSpreadsheetAccount(tx: any, userId: number) {
  const [client] = await tx.select({ id: spreadsheetClients.id }).from(spreadsheetClients)
    .where(eq(spreadsheetClients.id, userId)).limit(1).for("update");
  if (!client) throw new SpreadsheetStorageError("Conta financeira não encontrada.");
}

export async function upsertSpreadsheetGoalInTransaction(tx: any, data: InsertSpreadsheetGoal) {
  await lockSpreadsheetAccount(tx, data.userId);
  const where = and(eq(spreadsheetGoals.userId, data.userId), eq(spreadsheetGoals.month, data.month));
  // Callers use READ COMMITTED; the account lock serializes goal creation.
  // This read must not lock the entire goals table when (userId, month) is unindexed.
  const existing: { id: number }[] = await tx.select({ id: spreadsheetGoals.id }).from(spreadsheetGoals).where(where);
  // A manual deletion or bulk cleanup can race the nonlocking lookup.
  // Revalidate each candidate with an exact primary-key lock in ascending order.
  // Missing/moved rows must not count as successful updates. No unindexed locking scan.
  const lockedIds: number[] = [];
  for (const id of existing.map(row => row.id).sort((a, b) => a - b)) {
    const [current] = await tx.select({ id: spreadsheetGoals.id }).from(spreadsheetGoals)
      .where(and(eq(spreadsheetGoals.id, id), where)).limit(1).for("update");
    if (current) lockedIds.push(current.id);
  }
  // Preserve legitimate legacy rows; if all candidates disappeared, the authorized
  // create/update is now a new insert. Locked rows cannot disappear before commit.
  return lockedIds.length
    ? tx.update(spreadsheetGoals).set(data).where(and(where, inArray(spreadsheetGoals.id, lockedIds)))
    : tx.insert(spreadsheetGoals).values(data);
}

// Use the same entry point in the manual spreadsheet and in the isolated integration tests.
export async function upsertSpreadsheetGoal(db: any, data: InsertSpreadsheetGoal) {
  return db.transaction(async (tx: any) => {
    await requireInnoDBTables(tx, ["spreadsheetClients", "spreadsheetGoals"]);
    return upsertSpreadsheetGoalInTransaction(tx, data);
  }, { isolationLevel: "read committed" });
}
