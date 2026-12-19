import { createConnection, type Connection, type RowDataPacket } from "mysql2/promise";

const TABLES = ["products", "productOptions"] as const;
const COLUMNS = {
  cardBackgroundImageUrl: "TEXT NULL",
  cardBackgroundOpacity: "INT NULL",
} as const;

/** Add only nullable presentation fields; never rewrite existing catalog rows. */
export async function migrateStorefrontCardBackground(connection: Connection) {
  for (const table of TABLES) {
    for (const [column, definition] of Object.entries(COLUMNS)) {
      const readColumn = async () => {
        const [rows] = await connection.query<RowDataPacket[]>(`SHOW COLUMNS FROM \`${table}\` LIKE ?`, [column]);
        return rows[0];
      };
      let existing = await readColumn();
      if (!existing) {
        try {
          await connection.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${definition}`);
        } catch (error) {
          // Another instance may have added the same column after our check.
          if ((error as { code?: string })?.code !== "ER_DUP_FIELDNAME") throw error;
        }
        existing = await readColumn();
      }

      const compatibleType = column === "cardBackgroundImageUrl"
        ? /^(?:text|mediumtext|longtext)$/i.test(String(existing?.Type || ""))
        : /^int(?:eger)?(?:\(\d+\))?(?: unsigned)?$/i.test(String(existing?.Type || ""));
      if (!existing || !compatibleType || existing.Null !== "YES") {
        throw new Error(`Coluna ${table}.${column} ausente ou incompatível; inicialização interrompida para preservar o catálogo.`);
      }
    }
  }
}

async function run() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL ausente para preparar o fundo dos cards.");
  const connection = await createConnection(process.env.DATABASE_URL);
  try {
    await migrateStorefrontCardBackground(connection);
    console.log("[storefront-card-background] Colunas verificadas. Dados e aparência existentes preservados.");
  } finally {
    await connection.end();
  }
}

if (process.argv[1]?.endsWith("apply-storefront-card-background-migration.ts")) {
  run().catch(error => {
    console.error("[storefront-card-background]", error instanceof Error ? error.message : "Falha na migração.");
    process.exitCode = 1;
  });
}
