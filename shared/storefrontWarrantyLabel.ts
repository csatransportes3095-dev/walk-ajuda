/**
 * Use the actual ADM label. Only interpret an explicit number of rides and days;
 * never invent coverage for generic categories or single-limit warranties.
 */
export function splitStorefrontWarrantyLabel(label: string | null | undefined): { title: string; subtitle: string; dual: boolean } {
  const raw = String(label || "").trim();
  const match = raw.match(/^(?:garantia\s+(?:de\s+)?)?(\d+\s+corridas?)\s*(?:ou|[-–—|•/])\s*(\d+\s+dias?)$/i);
  return match
    ? { title: match[1].toLowerCase(), subtitle: match[2].toLowerCase(), dual: true }
    : { title: raw, subtitle: "", dual: false };
}

export function storefrontWarrantyAcceptanceKey(optionId: number, modelId: number | null, tierId: number | null, label: string | null | undefined): string | null {
  if (!splitStorefrontWarrantyLabel(label).dual) return null;
  return JSON.stringify([optionId, modelId, tierId, label]);
}
