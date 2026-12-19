/** Image intensity in percent. The ADM exposes its inverse as transparency. */
export const DEFAULT_STOREFRONT_BACKGROUND_OPACITY = 20;

export type StorefrontCardBackgroundFields = {
  cardBackgroundImageUrl?: string | null;
  cardBackgroundOpacity?: number | null;
};

export type StorefrontCardBackground = {
  imageUrl: string | null;
  opacity: number;
  source: "product" | "option" | "none";
};

/** Only browser image URLs; no executable/data URLs, credentials or protocol-relative paths. */
export function isAllowedStorefrontBackgroundImageUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const url = value.trim();
  if (url === "") return true;
  if (url.length > 2048 || /[\u0000-\u0020\u007f\\]/.test(url)) return false;
  if (url.startsWith("/")) {
    if (url.startsWith("//")) return false;
    try {
      return new URL(url, "https://storefront.invalid").origin === "https://storefront.invalid";
    } catch {
      return false;
    }
  }
  try {
    const parsed = new URL(url);
    return (parsed.protocol === "https:" || parsed.protocol === "http:")
      && Boolean(parsed.hostname) && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

export function resolveStorefrontCardBackground(
  product?: StorefrontCardBackgroundFields | null,
  option?: StorefrontCardBackgroundFields | null,
): StorefrontCardBackground {
  const optionOverrides = option?.cardBackgroundImageUrl != null;
  const rawUrl = optionOverrides ? option.cardBackgroundImageUrl : product?.cardBackgroundImageUrl;
  const imageUrl = typeof rawUrl === "string" && isAllowedStorefrontBackgroundImageUrl(rawUrl)
    ? rawUrl.trim() || null
    : null;
  const rawOpacity = option?.cardBackgroundOpacity ?? product?.cardBackgroundOpacity ?? DEFAULT_STOREFRONT_BACKGROUND_OPACITY;
  const opacity = typeof rawOpacity === "number" && Number.isFinite(rawOpacity)
    ? Math.max(0, Math.min(100, rawOpacity)) / 100
    : DEFAULT_STOREFRONT_BACKGROUND_OPACITY / 100;
  return { imageUrl, opacity, source: imageUrl ? (optionOverrides ? "option" : "product") : "none" };
}
