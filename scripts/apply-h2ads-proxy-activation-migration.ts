import { readFile } from "node:fs/promises";
import path from "node:path";
import { createConnection } from "mysql2/promise";

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL não configurada para a migration de ativação H2 Ads.");
  const migrationPath = path.resolve(process.cwd(), "drizzle", "0149_h2ads_staged_proxy_activation.sql");
  const statement = (await readFile(migrationPath, "utf8")).trim();
  const allowed = /^CREATE TABLE IF NOT EXISTS `h2ads_proxy_pending_activations` \([\s\S]*`instanceId` int NOT NULL,[\s\S]*`proxyPoolId` int NOT NULL,[\s\S]*`validationResult` text NULL,[\s\S]*PRIMARY KEY \(`instanceId`\),[\s\S]*UNIQUE KEY `h2ads_pending_proxy_pool_uq` \(`proxyPoolId`\)[\s\S]*\) ENGINE=InnoDB;$/i;
  if (!allowed.test(statement) || statement.slice(0, -1).includes(";") || /\b(DROP|TRUNCATE|DELETE|UPDATE|INSERT|ALTER)\b/i.test(statement.replace(/\bON\s+UPDATE\s+CURRENT_TIMESTAMP\b/gi, ""))) {
    throw new Error("Migration de ativação H2 Ads inválida.");
  }
  const connection = await createConnection(process.env.DATABASE_URL);
  try {
    await connection.query(statement);
  } finally {
    await connection.end();
  }
}

main().catch(error => {
  console.error("[H2ADS-MIGRATION] staged proxy activation", error instanceof Error ? error.message : "falhou");
  process.exit(1);
});
