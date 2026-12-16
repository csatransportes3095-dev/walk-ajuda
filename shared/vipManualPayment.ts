export const VIP_RECEIPT_MAX_BYTES = 5 * 1024 * 1024;
export const VIP_RECEIPT_MAX_BASE64 = Math.ceil(VIP_RECEIPT_MAX_BYTES / 3) * 4;
export const VIP_RECEIPT_CHUNK_BYTES = 256 * 1024;
export const VIP_RECEIPT_ACCEPT = "image/jpeg,image/png,image/webp,application/pdf";
export const VIP_UNLIMITED_MS = Date.UTC(9999, 11, 31, 23, 59, 59, 999);

export function manualVipExpiry(current: { status: string; startsAtMs: number; expiresAtMs: number } | null, days: number, now: number) {
  if (!Number.isSafeInteger(days) || days < 1 || days > 3650) throw new Error("Prazo VIP inválido.");
  const active = current?.status === "active" && current.expiresAtMs > now;
  if (active && current.expiresAtMs >= VIP_UNLIMITED_MS) throw new Error("Este cliente já tem VIP sem vencimento.");
  const expiresAtMs = (active ? current.expiresAtMs : now) + days * 86400000;
  if (!Number.isSafeInteger(expiresAtMs) || expiresAtMs >= VIP_UNLIMITED_MS) throw new Error("Validade VIP inválida.");
  return { startsAtMs: active && current.startsAtMs > 0 ? current.startsAtMs : now, expiresAtMs, action: active ? "renew" : "activate" };
}
