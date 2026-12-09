import mysql from "mysql2/promise";

const statements = [
  `CREATE TABLE IF NOT EXISTS admin_placa_lots (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    lotKey CHAR(36) NOT NULL,
    name VARCHAR(120) NOT NULL,
    referencePlate CHAR(7) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    desiredModel VARCHAR(140) NOT NULL,
    desiredModelNormalized VARCHAR(140) NOT NULL,
    yearMode ENUM('any','specific','range') NOT NULL,
    yearFrom SMALLINT UNSIGNED NULL,
    yearTo SMALLINT UNSIGNED NULL,
    targetCount INT UNSIGNED NOT NULL DEFAULT 100,
    status ENUM('configured','running','paused','closed') NOT NULL DEFAULT 'configured',
    checkedCount INT UNSIGNED NOT NULL DEFAULT 0,
    matchedCount INT UNSIGNED NOT NULL DEFAULT 0,
    discardedCount INT UNSIGNED NOT NULL DEFAULT 0,
    pendingCount INT UNSIGNED NOT NULL DEFAULT 0,
    errorCount INT UNSIGNED NOT NULL DEFAULT 0,
    storedCount INT UNSIGNED NOT NULL DEFAULT 0,
    availableCount INT UNSIGNED NOT NULL DEFAULT 0,
    usedCount INT UNSIGNED NOT NULL DEFAULT 0,
    version INT UNSIGNED NOT NULL DEFAULT 0,
    createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_admin_placa_lot_key (lotKey),
    KEY idx_admin_placa_lot_status_created (status,createdAt,id),
    KEY idx_admin_placa_lot_model_year (desiredModelNormalized,yearMode,yearFrom,yearTo)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS admin_placa_config (
    id TINYINT UNSIGNED NOT NULL,
    extensionEnabled TINYINT(1) NOT NULL DEFAULT 1,
    autoStoreAuthorizedRecords TINYINT(1) NOT NULL DEFAULT 0,
    defaultLotId INT UNSIGNED NULL,
    updatedBy VARCHAR(128) NULL,
    updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_admin_placa_config_default_lot (defaultLotId),
    CONSTRAINT fk_admin_placa_config_default_lot FOREIGN KEY (defaultLotId)
      REFERENCES admin_placa_lots(id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS admin_placa_queue (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    lotId INT UNSIGNED NOT NULL,
    plate CHAR(7) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    model VARCHAR(140) NOT NULL,
    modelYear SMALLINT UNSIGNED NOT NULL,
    source ENUM('fixture','extension') NOT NULL DEFAULT 'fixture',
    queriesPerMinute TINYINT UNSIGNED NOT NULL DEFAULT 30,
    status ENUM('queued','claimed','completed','failed') NOT NULL DEFAULT 'queued',
    attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
    leaseToken CHAR(36) NULL,
    leaseUntil TIMESTAMP NULL DEFAULT NULL,
    claimedBy VARCHAR(128) NULL,
    claimedAt TIMESTAMP NULL DEFAULT NULL,
    completedAt TIMESTAMP NULL DEFAULT NULL,
    resultStatus ENUM('matched','discarded','duplicate','error') NULL,
    lastError VARCHAR(255) NULL,
    createdBy VARCHAR(128) NOT NULL,
    createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_admin_placa_queue_lot_plate (lotId,plate),
    KEY idx_admin_placa_queue_claim (lotId,status,id),
    KEY idx_admin_placa_queue_lease (status,leaseUntil),
    CONSTRAINT fk_admin_placa_queue_lot FOREIGN KEY (lotId)
      REFERENCES admin_placa_lots(id) ON DELETE RESTRICT
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS admin_placa_records (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    lotId INT UNSIGNED NOT NULL,
    plate CHAR(7) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    plateNormalized CHAR(7) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    model VARCHAR(140) NOT NULL,
    modelNormalized VARCHAR(140) NOT NULL,
    modelYear SMALLINT UNSIGNED NOT NULL,
    matchStatus ENUM('matched','discarded') NOT NULL,
    status ENUM('pending','stored','discarded') NOT NULL,
    source ENUM('extension','manual') NOT NULL,
    createdBy VARCHAR(128) NOT NULL,
    authorizationConfirmedAt TIMESTAMP NULL DEFAULT NULL,
    authorizationConfirmedBy VARCHAR(128) NULL,
    createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    storedAt TIMESTAMP NULL DEFAULT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_admin_placa_record_plate (plateNormalized),
    KEY idx_admin_placa_record_lot_status (lotId,status,id),
    KEY idx_admin_placa_record_model_year (modelNormalized,modelYear),
    CONSTRAINT fk_admin_placa_record_lot FOREIGN KEY (lotId)
      REFERENCES admin_placa_lots(id) ON DELETE RESTRICT
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS admin_placa_vault (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    recordId INT UNSIGNED NOT NULL,
    lotId INT UNSIGNED NOT NULL,
    plate CHAR(7) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    plateNormalized CHAR(7) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    model VARCHAR(140) NOT NULL,
    modelNormalized VARCHAR(140) NOT NULL,
    modelYear SMALLINT UNSIGNED NOT NULL,
    status ENUM('available','used') NOT NULL DEFAULT 'available',
    version INT UNSIGNED NOT NULL DEFAULT 0,
    storedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    lastUsedAt TIMESTAMP NULL DEFAULT NULL,
    updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_admin_placa_vault_record (recordId),
    UNIQUE KEY uq_admin_placa_vault_plate (plateNormalized),
    KEY idx_admin_placa_vault_status_stored (status,storedAt,id),
    KEY idx_admin_placa_vault_model_year (modelNormalized,modelYear,id),
    KEY idx_admin_placa_vault_lot (lotId,status,id),
    CONSTRAINT fk_admin_placa_vault_record FOREIGN KEY (recordId)
      REFERENCES admin_placa_records(id) ON DELETE RESTRICT,
    CONSTRAINT fk_admin_placa_vault_lot FOREIGN KEY (lotId)
      REFERENCES admin_placa_lots(id) ON DELETE RESTRICT
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS admin_placa_history (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    lotId INT UNSIGNED NULL,
    entityType ENUM('lot','record','vault','simulation','settings') NOT NULL,
    entityId VARCHAR(64) NOT NULL,
    action VARCHAR(50) NOT NULL,
    details JSON NULL,
    actor VARCHAR(128) NOT NULL,
    createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_admin_placa_history_lot (lotId,id),
    KEY idx_admin_placa_history_entity (entityType,entityId,id),
    CONSTRAINT fk_admin_placa_history_lot FOREIGN KEY (lotId)
      REFERENCES admin_placa_lots(id) ON DELETE RESTRICT
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS admin_placa_audit (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    actor VARCHAR(128) NOT NULL,
    action VARCHAR(50) NOT NULL,
    entityType VARCHAR(24) NOT NULL,
    entityId VARCHAR(64) NULL,
    details JSON NULL,
    createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_admin_placa_audit_actor (actor,id),
    KEY idx_admin_placa_audit_entity (entityType,entityId,id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS admin_placa_simulations (
    runId CHAR(36) NOT NULL,
    referencePlate CHAR(7) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    mode ENUM('one','two','one_then_two') NOT NULL,
    generatedCount INT UNSIGNED NOT NULL,
    checkedCount INT UNSIGNED NOT NULL DEFAULT 0,
    foundCount INT UNSIGNED NOT NULL DEFAULT 0,
    discardedCount INT UNSIGNED NOT NULL DEFAULT 0,
    pendingCount INT UNSIGNED NOT NULL DEFAULT 0,
    errorCount INT UNSIGNED NOT NULL DEFAULT 0,
    createdBy VARCHAR(128) NOT NULL,
    createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (runId),
    KEY idx_admin_placa_simulation_created (createdAt,runId)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS admin_placa_simulation_reviews (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    runId CHAR(36) NOT NULL,
    testId VARCHAR(16) NOT NULL,
    plate CHAR(7) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    differenceCount TINYINT UNSIGNED NOT NULL,
    outcome ENUM('found','discarded','pending','error') NOT NULL,
    createdBy VARCHAR(128) NOT NULL,
    createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_admin_placa_simulation_review (runId,testId),
    KEY idx_admin_placa_simulation_review_outcome (runId,outcome,id),
    CONSTRAINT fk_admin_placa_simulation_review_run FOREIGN KEY (runId)
      REFERENCES admin_placa_simulations(runId) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
];

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL não configurada.");
  const connection = await mysql.createConnection(url);
  try {
    for (const statement of statements) await connection.query(statement);
    const [columns] = await connection.query(`
      SELECT COLUMN_NAME
      FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'admin_placa_records'
        AND COLUMN_NAME IN ('authorizationConfirmedAt', 'authorizationConfirmedBy')
    `);
    if (!Array.isArray(columns)) {
      throw new Error("Não foi possível verificar as colunas de autorização.");
    }
    const existingColumns = new Set<string>();
    for (const column of columns) {
      if (
        typeof column === "object" &&
        column !== null &&
        "COLUMN_NAME" in column &&
        typeof column.COLUMN_NAME === "string"
      ) {
        existingColumns.add(column.COLUMN_NAME);
      }
    }
    if (!existingColumns.has("authorizationConfirmedAt")) {
      await connection.query(
        "ALTER TABLE admin_placa_records ADD COLUMN authorizationConfirmedAt TIMESTAMP NULL DEFAULT NULL",
      );
    }
    if (!existingColumns.has("authorizationConfirmedBy")) {
      await connection.query(
        "ALTER TABLE admin_placa_records ADD COLUMN authorizationConfirmedBy VARCHAR(128) NULL",
      );
    }
    const [configColumns] = await connection.query(`
      SELECT COLUMN_NAME
      FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'admin_placa_config'
        AND COLUMN_NAME = 'autoStoreAuthorizedRecords'
    `);
    if (!Array.isArray(configColumns)) {
      throw new Error("Não foi possível verificar a configuração de armazenamento automático.");
    }
    if (!configColumns.some((column) =>
      typeof column === "object" &&
      column !== null &&
      "COLUMN_NAME" in column &&
      column.COLUMN_NAME === "autoStoreAuthorizedRecords"
    )) {
      await connection.query(
        "ALTER TABLE admin_placa_config ADD COLUMN autoStoreAuthorizedRecords TINYINT(1) NOT NULL DEFAULT 0",
      );
    }
    await connection.query("INSERT IGNORE INTO admin_placa_config (id, extensionEnabled, autoStoreAuthorizedRecords) VALUES (1, 1, 0)");
    console.log("[admin-placa] Estrutura criada ou já existente.");
  } finally {
    await connection.end();
  }
}

main().catch((error: unknown) => {
  console.error("[admin-placa] Migração falhou:", error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
