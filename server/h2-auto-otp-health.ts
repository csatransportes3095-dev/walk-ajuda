import { sql } from "drizzle-orm";
import { decodeH2AutoDiagnostics, type H2AutoDiagnostics } from "./h2-auto-diagnostics";
import { selectH2AutoOtpHealth } from "../shared/h2AutoOtpHealth";

let ready: Promise<void> | null = null;
async function ensure(db: any) {
  if (!ready) ready = db.execute(sql`CREATE TABLE IF NOT EXISTS h2_auto_otp_health (
    device_id VARCHAR(32) PRIMARY KEY, token_hash CHAR(64) NOT NULL,
    listener_connected TINYINT NOT NULL, apk_version_code INT NOT NULL, received_at BIGINT NOT NULL
  ) ENGINE=InnoDB`).then(() => undefined).catch((error: unknown) => { ready = null; throw error; });
  await ready;
}
/** Only the already authenticated designated OTP device can update health.
 * The SQL rechecks the current token, including if pairing changed mid-request.
 * No configuration revision, history, code, phone or message is changed. */
export async function recordH2AutoOtpHealth(db: any, id: string, tokenHash: string, diagnostics: H2AutoDiagnostics, receivedAt: number) {
  if (process.env.H2_AUTO_OTP_APK_ENABLED !== "true" || id !== process.env.H2_AUTO_OTP_DEVICE_ID) return;
  await ensure(db);
  await db.execute(sql`INSERT INTO h2_auto_otp_health
    (device_id,token_hash,listener_connected,apk_version_code,received_at)
    SELECT d.id,d.token_hash,${diagnostics.listenerConnected ? 1 : 0},${diagnostics.apkVersionCode},${receivedAt}
    FROM h2_auto_devices d WHERE d.id=${id} AND d.token_hash=${tokenHash}
    ON DUPLICATE KEY UPDATE
      listener_connected=IF(VALUES(received_at)>=h2_auto_otp_health.received_at OR h2_auto_otp_health.token_hash<>VALUES(token_hash),VALUES(listener_connected),h2_auto_otp_health.listener_connected),
      apk_version_code=IF(VALUES(received_at)>=h2_auto_otp_health.received_at OR h2_auto_otp_health.token_hash<>VALUES(token_hash),VALUES(apk_version_code),h2_auto_otp_health.apk_version_code),
      received_at=IF(h2_auto_otp_health.token_hash<>VALUES(token_hash),VALUES(received_at),GREATEST(h2_auto_otp_health.received_at,VALUES(received_at))),
      token_hash=VALUES(token_hash)`);
}
export async function readH2AutoOtpHealth(db: any, deviceId: string) {
  await ensure(db);
  const result = await db.execute(sql`SELECT d.token_hash,x.diagnostics_json,x.received_at,
    h.token_hash AS health_token_hash,h.listener_connected AS health_connected,
    h.apk_version_code AS health_version,h.received_at AS health_at
    FROM h2_auto_devices d LEFT JOIN h2_auto_diagnostics x ON x.device_id=d.id
    LEFT JOIN h2_auto_otp_health h ON h.device_id=d.id WHERE d.id=${deviceId} LIMIT 1`);
  const row = result[0]?.[0];
  return selectH2AutoOtpHealth(row, decodeH2AutoDiagnostics(row?.diagnostics_json));
}
