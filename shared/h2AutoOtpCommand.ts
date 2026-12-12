/** Dedicated website-login WhatsApp command, not a general auto-reply rule. */
export const H2_AUTO_OTP_COMMAND_DEFAULT = "Preciso receber meu código";
export const H2_AUTO_OTP_COMMAND_MAX_LENGTH = 80;
export const H2_AUTO_OTP_COMMAND_MIN_APK = 128;
export const H2_AUTO_OTP_COMMAND_GRACE_MS = 15 * 60_000;
export const H2_AUTO_OTP_COMMAND_MAX_ALIASES = 12;
export const H2_AUTO_OTP_COMMAND_INITIAL_REVISION = "00000000000000000000000000000000";

export function normalizeH2AutoOtpCommand(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase().replace(/\s+/g, " ");
}
export function isH2AutoOtpCommand(value: unknown): value is string {
  if (typeof value !== "string" || value !== value.trim() || value.length < 12 || value.length > H2_AUTO_OTP_COMMAND_MAX_LENGTH
    || !/^[A-Za-zÀ-ÖØ-öø-ÿ .,!?;:'-]+$/.test(value)) return false;
  const normalized = normalizeH2AutoOtpCommand(value);
  return /\bcodigo\b/.test(normalized) &&
    /\b(preciso|quero|gostaria|solicito|solicitar|receber|enviar|envie|mande|mandar|enviem|receba)\b/.test(normalized) &&
    normalized.split(" ").length >= 3;
}
export function h2AutoOtpCommandOrDefault(value: unknown): string {
  return isH2AutoOtpCommand(value) ? value : H2_AUTO_OTP_COMMAND_DEFAULT;
}
export type H2AutoOtpCommandAlias = { message: string; expiresAt: number };
export function validH2AutoOtpCommandAliases(value: unknown, now: number): H2AutoOtpCommandAlias[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is H2AutoOtpCommandAlias =>
    !!item && isH2AutoOtpCommand(item.message) && Number.isSafeInteger(item.expiresAt) && item.expiresAt > now &&
    item.expiresAt <= now + H2_AUTO_OTP_COMMAND_GRACE_MS && normalizeH2AutoOtpCommand(item.message) !== normalizeH2AutoOtpCommand(H2_AUTO_OTP_COMMAND_DEFAULT))
    .slice(0, H2_AUTO_OTP_COMMAND_MAX_ALIASES);
}
export function retireH2AutoOtpCommand(current: string, next: string, aliases: unknown, now: number): H2AutoOtpCommandAlias[] | null {
  const currentKey = normalizeH2AutoOtpCommand(current);
  const nextKey = normalizeH2AutoOtpCommand(next);
  const previous = validH2AutoOtpCommandAliases(aliases, now).filter(item =>
    ![currentKey, nextKey].includes(normalizeH2AutoOtpCommand(item.message)));
  if (currentKey !== nextKey && currentKey !== normalizeH2AutoOtpCommand(H2_AUTO_OTP_COMMAND_DEFAULT))
    previous.push({ message: current, expiresAt: now + H2_AUTO_OTP_COMMAND_GRACE_MS });
  return previous.length <= H2_AUTO_OTP_COMMAND_MAX_ALIASES ? previous : null;
}
/** The public browser only gets the custom command after exact revision/token confirmation. */
export function h2AutoOtpCommandIsApplied(input: {
  revision: string; appliedRevision: unknown; deviceId: string; appliedDeviceId: unknown;
  tokenHash: unknown; appliedTokenHash: unknown; versionCode: unknown; listenerConnected: unknown; receivedAt: unknown;
}, now: number): boolean {
  const age = now - Number(input.receivedAt || 0);
  return /^[a-f0-9]{32}$/.test(input.revision) && input.appliedRevision === input.revision &&
    /^[a-f0-9]{24}$/.test(input.deviceId) && input.appliedDeviceId === input.deviceId &&
    typeof input.tokenHash === "string" && /^[a-f0-9]{64}$/.test(input.tokenHash) &&
    input.appliedTokenHash === input.tokenHash && typeof input.versionCode === "number" &&
    input.versionCode >= H2_AUTO_OTP_COMMAND_MIN_APK && input.listenerConnected === true &&
    Number.isFinite(age) && age >= 0 && age <= 5 * 60_000;
}
