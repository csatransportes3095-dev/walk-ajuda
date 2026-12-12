import { sql } from "drizzle-orm";
import { H2_AUTO_CONFIRMATION_DEFAULTS } from "../shared/h2AutoConfirmation";
import { H2_AUTO_UNKNOWN_REPLY_DEFAULT } from "../shared/h2AutoUnknownReply";

/** Explicitly approved campaign, backup + atomic update of message properties. */
export const H2_AUTO_FIXED_COPY_CAMPAIGN = "fixed-context-approved-20261212-v1";
const completed = new Set<string>();
let tableReady: Promise<void> | undefined;
async function ensureBackup(db: any) {
  if (!tableReady) tableReady = db.execute(sql`CREATE TABLE IF NOT EXISTS h2_auto_short_copy_backups (
    device_id VARCHAR(32) NOT NULL, campaign_key VARCHAR(80) NOT NULL,
    previous_config JSON NOT NULL, previous_revision INT NOT NULL,
    applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (device_id, campaign_key)
  )`).then(() => undefined).catch((error: unknown) => { tableReady = undefined; throw error; });
  await tableReady;
}
export async function applyH2AutoFixedCopyForDevice(db: any, deviceId: string): Promise<void> {
  if (completed.has(deviceId)) return;
  await ensureBackup(db);
  const applied = await db.transaction(async (tx: any) => {
    const result = await tx.execute(sql`SELECT config_json,revision FROM h2_auto_devices
      WHERE id=${deviceId} LIMIT 1 FOR UPDATE`);
    const row = result[0]?.[0];
    if (!row || Number(row.revision) < 1) return false;
    const previous = await tx.execute(sql`SELECT device_id FROM h2_auto_short_copy_backups
      WHERE device_id=${deviceId} AND campaign_key=${H2_AUTO_FIXED_COPY_CAMPAIGN} LIMIT 1`);
    if (previous[0]?.length) return true;
    const original = typeof row.config_json === "string" ? row.config_json : JSON.stringify(row.config_json);
    await tx.execute(sql`INSERT INTO h2_auto_short_copy_backups
      (device_id,campaign_key,previous_config,previous_revision)
      VALUES (${deviceId},${H2_AUTO_FIXED_COPY_CAMPAIGN},${original},${Number(row.revision)})`);
    const changed = await tx.execute(sql`UPDATE h2_auto_devices
      SET config_json=JSON_SET(config_json,'$.confirmation',CAST(${JSON.stringify(H2_AUTO_CONFIRMATION_DEFAULTS)} AS JSON),
        '$.unknownReplyText',CAST(${JSON.stringify(H2_AUTO_UNKNOWN_REPLY_DEFAULT)} AS JSON)),revision=revision+1
      WHERE id=${deviceId} AND revision=${Number(row.revision)}`);
    if (!changed[0]?.affectedRows) throw Error("fixed_copy_revision_conflict");
    return true;
  });
  if (applied) completed.add(deviceId);
}
export async function applyH2AutoFixedCopyForExistingDevices(db: any): Promise<void> {
  const result = await db.execute(sql`SELECT id FROM h2_auto_devices WHERE revision>0 ORDER BY created_at ASC LIMIT 1000`);
  for (const row of result[0] || []) await applyH2AutoFixedCopyForDevice(db, String(row.id));
}
