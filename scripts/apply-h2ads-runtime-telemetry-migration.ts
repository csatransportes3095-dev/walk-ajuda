import { readFile } from "node:fs/promises";
import path from "node:path";
import { createConnection } from "mysql2/promise";

const migrationPath = path.resolve(process.cwd(), "drizzle", "0148_h2ads_runtime_telemetry.sql");
const allowedChanges = [
  { table: "h2ads_instance_browser_runs", columns: ["relayStatus", "chromeStatus", "proxyStatus", "telemetryAt"] },
  { table: "h2ads_browser_workers", columns: ["agentScriptHash", "runnerScriptHash", "sessionScriptHash", "sessionIoScriptHash"] },
];

function isAllowedStatement(statement: string, expected: typeof allowedChanges[number]): boolean {
  if (!statement.toLowerCase().startsWith(`alter table \`${expected.table.toLowerCase()}\``)) return false;
  if (/\b(drop|truncate|delete|update|insert|create)\b/i.test(statement) || statement.slice(0, -1).includes(";")) return false;
  const columns = [...statement.matchAll(/ADD COLUMN IF NOT EXISTS `([^`]+)`/gi)].map(match => match[1]);
  return statement.trimEnd().endsWith(";") &&
    columns.length === expected.columns.length &&
    columns.every((column, index) => column === expected.columns[index]);
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL não configurada para a migration de telemetria H2 Ads.");
  const statements = (await readFile(migrationPath, "utf8"))
    .split("--> statement-breakpoint")
    .map(statement => statement.trim())
    .filter(Boolean);
  if (statements.length !== allowedChanges.length || statements.some((statement, index) => !isAllowedStatement(statement, allowedChanges[index]))) {
    throw new Error("Migration de telemetria H2 Ads inválida.");
  }
  const connection = await createConnection(process.env.DATABASE_URL);
  try {
    for (const statement of statements) await connection.query(statement);
  } finally {
    await connection.end();
  }
}

main().catch(error => {
  console.error("[H2ADS-MIGRATION] runtime telemetry", error instanceof Error ? error.message : "falhou");
  process.exit(1);
});
