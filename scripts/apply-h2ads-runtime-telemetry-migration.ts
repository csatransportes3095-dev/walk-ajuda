import { readFile } from "node:fs/promises";
import path from "node:path";
import { createConnection, type RowDataPacket } from "mysql2/promise";

// Exact additive allowlist. Check the live schema before adding anything;
// MySQL versions without ADD COLUMN IF NOT EXISTS are supported.
const changes = [
  { table: "h2ads_instance_browser_runs", columns: [
    { name: "relayStatus", type: "enum('unknown','online','offline','suspended')", nullable: false },
    { name: "chromeStatus", type: "enum('unknown','starting','open','closed','failed')", nullable: false },
    { name: "proxyStatus", type: "enum('unknown','verified','unverified','blocked','suspended')", nullable: false },
    { name: "telemetryAt", type: "timestamp", nullable: true },
  ] },
  { table: "h2ads_browser_workers", columns: [
    { name: "agentScriptHash", type: "varchar(64)", nullable: true },
    { name: "runnerScriptHash", type: "varchar(64)", nullable: true },
    { name: "sessionScriptHash", type: "varchar(64)", nullable: true },
    { name: "sessionIoScriptHash", type: "varchar(64)", nullable: true },
  ] },
] as const;
const identifier = (name: string) => "`" + name + "`";
const definition = (column: typeof changes[number]["columns"][number]) =>
  identifier(column.name) + " " + column.type + (column.nullable ? " NULL" : " NOT NULL DEFAULT 'unknown'");
const normalize = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL não configurada para a migration de telemetria H2 Ads.");
  const source = await readFile(path.resolve(process.cwd(), "drizzle", "0148_h2ads_runtime_telemetry.sql"), "utf8");
  const statements = source.split("--> statement-breakpoint").map(normalize).filter(Boolean);
  const expected = changes.map(change => normalize("ALTER TABLE " + identifier(change.table) + " " +
    change.columns.map(column => "ADD COLUMN IF NOT EXISTS " + definition(column)).join(", ") + ";"));
  if (JSON.stringify(statements) !== JSON.stringify(expected)) throw new Error("Migration de telemetria H2 Ads inválida.");
  const connection = await createConnection(process.env.DATABASE_URL);
  try {
    const plans: Array<{ table: string; definitions: string[] }> = [];
    for (const change of changes) {
      const [rows] = await connection.execute<RowDataPacket[]>(
        "SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?", [change.table]);
      if (!rows.length) throw new Error("Tabela H2ADS necessária não encontrada: " + change.table);
      const missing: string[] = [];
      for (const column of change.columns) {
        const existing = rows.find(row => row.COLUMN_NAME === column.name);
        if (!existing) { missing.push(definition(column)); continue; }
        const defaultValue = existing.COLUMN_DEFAULT == null ? null : String(existing.COLUMN_DEFAULT).replace(/^'|'$/g, "");
        const actualType = String(existing.COLUMN_TYPE).toLowerCase().replace(/^timestamp\(0\)$/, "timestamp");
        if (actualType !== column.type || existing.IS_NULLABLE !== (column.nullable ? "YES" : "NO") ||
            (column.nullable ? defaultValue !== null && defaultValue.toUpperCase() !== "NULL" : defaultValue !== "unknown")) {
          throw new Error("Coluna H2ADS incompatível: " + change.table + "." + column.name);
        }
      }
      plans.push({ table: change.table, definitions: missing });
    }
    for (const plan of plans) {
      if (plan.definitions.length) {
        await connection.query("ALTER TABLE " + identifier(plan.table) + " " + plan.definitions.map(item => "ADD COLUMN " + item).join(", "));
      }
      console.info("[H2ADS-MIGRATION] " + plan.table + ": " + plan.definitions.length + " colunas adicionadas.");
    }
  } finally {
    await connection.end();
  }
}

main().catch(error => {
  console.error("[H2ADS-MIGRATION] runtime telemetry", error instanceof Error ? error.message : "falhou");
  process.exit(1);
});
