import mysql from "mysql2/promise";

// Migração exclusiva do módulo. Executar primeiro em ambiente de homologação.
async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL não configurada.");
  const connection = await mysql.createConnection(url);
  try {
    await connection.query(`
      CREATE TABLE IF NOT EXISTS admin_vehicle_registry (
        id INT UNSIGNED NOT NULL AUTO_INCREMENT,
        reference VARCHAR(20) NOT NULL,
        model VARCHAR(140) NOT NULL,
        modelYear SMALLINT UNSIGNED NOT NULL,
        basis ENUM('own','authorized') NOT NULL,
        authorizationRef VARCHAR(100) NOT NULL,
        status ENUM('pending','reviewed') NOT NULL DEFAULT 'pending',
        version INT UNSIGNED NOT NULL DEFAULT 0,
        createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        reviewedAt TIMESTAMP NULL DEFAULT NULL,
        PRIMARY KEY (id),
        UNIQUE KEY uq_admin_vehicle_reference (reference),
        KEY idx_admin_vehicle_year_status (modelYear,status),
        KEY idx_admin_vehicle_created (createdAt,id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
    await connection.query(`
      CREATE TABLE IF NOT EXISTS admin_vehicle_registry_audit (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        entryId INT UNSIGNED NOT NULL,
        action ENUM('created','reviewed','reopened') NOT NULL,
        actor VARCHAR(128) NOT NULL,
        createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (id),
        KEY idx_admin_vehicle_audit_entry (entryId,id),
        CONSTRAINT fk_admin_vehicle_audit_entry FOREIGN KEY (entryId)
          REFERENCES admin_vehicle_registry(id) ON DELETE RESTRICT
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);
    console.log("[admin-placa] Estrutura criada ou já existente.");
  } finally {
    await connection.end();
  }
}

main().catch(error => {
  console.error("[admin-placa] Migração falhou:", error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
