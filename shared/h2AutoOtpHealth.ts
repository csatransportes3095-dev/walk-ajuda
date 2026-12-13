/** Independent, bounded health signal from the authenticated OTP device. */
export const H2_AUTO_OTP_HEALTH_MAX_AGE_MS = 5 * 60_000;
export type H2AutoOtpHealth = { tokenHash: string; listenerConnected: boolean; apkVersionCode: number; receivedAt: number };
export function selectH2AutoOtpHealth(row: any, legacy: {listenerConnected: boolean; apkVersionCode: number} | null): H2AutoOtpHealth | null {
  const tokenHash = String(row?.token_hash || "");
  if (!/^[a-f0-9]{64}$/.test(tokenHash)) return null;
  // Once independent health exists, never fall back to an older connected snapshot,
  // including after re-pairing or an explicit disconnected report.
  if (row.health_token_hash != null) {
    if (row.health_token_hash !== tokenHash || ![0, 1, false, true].includes(row.health_connected)) return null;
    const apkVersionCode = Number(row.health_version);
    const receivedAt = Number(row.health_at);
    if (!Number.isSafeInteger(apkVersionCode) || apkVersionCode < 1 || apkVersionCode > 100000 || !Number.isSafeInteger(receivedAt) || receivedAt <= 0) return null;
    return { tokenHash, listenerConnected: row.health_connected === 1 || row.health_connected === true, apkVersionCode, receivedAt };
  }
  if (!legacy) return null;
  return { tokenHash, listenerConnected: legacy.listenerConnected, apkVersionCode: legacy.apkVersionCode, receivedAt: Number(row.received_at || 0) };
}
export function isH2AutoOtpHealthReady(health: H2AutoOtpHealth | null, now: number): boolean {
  if (!health || health.listenerConnected !== true) return false;
  const age = now - health.receivedAt;
  return Number.isFinite(age) && age >= 0 && age <= H2_AUTO_OTP_HEALTH_MAX_AGE_MS;
}
