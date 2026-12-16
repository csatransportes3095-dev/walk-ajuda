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

export const VIP_RENEWAL_DAYS = 3;
export const VIP_RENEWAL_WINDOW_MS = VIP_RENEWAL_DAYS * 86400000;
export type VipRenewalWindow = { allowed: boolean; reason: "available" | "early" | "unlimited" | "unavailable"; opensAtMs: number | null };

/** Existing membership controls new payments; past receipts never grant access. */
export function vipRenewalWindow(current: { status: string; expiresAtMs: number } | null, now: number): VipRenewalWindow {
  if (!current || current.status !== "active") return { allowed: true, reason: "available", opensAtMs: null };
  if (!Number.isSafeInteger(current.expiresAtMs) || current.expiresAtMs <= 0 || !Number.isFinite(now))
    return { allowed: false, reason: "unavailable", opensAtMs: null };
  if (current.expiresAtMs >= VIP_UNLIMITED_MS) return { allowed: false, reason: "unlimited", opensAtMs: null };
  const opensAtMs = current.expiresAtMs - VIP_RENEWAL_WINDOW_MS;
  return now >= opensAtMs ? { allowed: true, reason: "available", opensAtMs }
    : { allowed: false, reason: "early", opensAtMs };
}

export function vipSubscriptionSnapshot(current: { status: string; expiresAtMs: number } | null, now: number) {
  const status = !current ? "none" : current.status === "cancelled" ? "cancelled"
    : current.status === "active" && current.expiresAtMs > now ? "active" : "expired";
  return { status, active: status === "active", expiresAtMs: status === "active" ? current!.expiresAtMs : null,
    unlimited: status === "active" && current!.expiresAtMs >= VIP_UNLIMITED_MS } as const;
}

/** Legacy access is retained only if there is no recorded subscription.
 * A cancelled/expired subscription must not be restored by stale local flags. */
export function effectiveVipCustomer(subscription: { active: boolean; status: string } | undefined, cachedActive: boolean, legacyActive: boolean) {
  if (subscription) return subscription.status === "none" ? subscription.active || legacyActive : subscription.active;
  return cachedActive || legacyActive;
}

/** Only current review information belongs on the purchase screen. */
export function showVipReceiptOnPurchase(status: string) { return status === "pending" || status === "rejected"; }
