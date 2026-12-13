import { createConnection, type Connection, type RowDataPacket } from 'mysql2/promise';

// Widen only; never truncate, convert to numbers or rewrite existing values.
export async function ensureOrderCnhColumn(
  connection: Connection,
  table: 'orderLoginData' | 'orderAdditionalLogins',
) {
  if (table !== 'orderLoginData' && table !== 'orderAdditionalLogins') throw new Error('Invalid CNH table');
  const [columns] = await connection.query<RowDataPacket[]>(`SHOW COLUMNS FROM \`${table}\` LIKE 'cnhCode'`);
  if (!columns.length) {
    try { await connection.query(`ALTER TABLE \`${table}\` ADD COLUMN \`cnhCode\` VARCHAR(11) NULL`); }
    catch (error) { if ((error as any)?.code !== 'ER_DUP_FIELDNAME') throw error; }
    return;
  }
  const width = /^varchar\((\d+)\)$/i.exec(String(columns[0].Type));
  if (!width) throw new Error('Unexpected CNH column type; manual review required.');
  if (Number(width[1]) < 11) {
    await connection.query(`ALTER TABLE \`${table}\` MODIFY COLUMN \`cnhCode\` VARCHAR(11) NULL`);
  }
}

export async function migrateOrderLoginImprovements(connection: Connection) {
  // Existing login values, links, QR bytes, passwords and statuses are untouched.
  await ensureOrderCnhColumn(connection, 'orderLoginData');
  await connection.query(`CREATE TABLE IF NOT EXISTS orderLoginDefaults (
    id INT NOT NULL PRIMARY KEY,
    groupLink VARCHAR(1024) NULL,
    revision INT NOT NULL DEFAULT 1,
    updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  // Do not insert a singleton until the administrator explicitly saves/removes.
}
async function run() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL ausente para verificar os dados de login.');
  const connection = await createConnection(process.env.DATABASE_URL);
  try { await migrateOrderLoginImprovements(connection); console.log('[order-login-migrate] Estrutura verificada. Dados existentes preservados.'); }
  finally { await connection.end(); }
}
if (process.argv[1]?.endsWith('apply-order-login-improvements-migration.ts')) {
  run().catch(error => { console.error('[order-login-migrate]', error instanceof Error ? error.message : 'Falha na migração.'); process.exitCode = 1; });
}
