import { describe, expect, it } from "vitest";
import { splitStorefrontWarrantyLabel, storefrontWarrantyAcceptanceKey } from "../shared/storefrontWarrantyLabel";
import fs from "node:fs";
describe("Vitrine horizontal", () => {
  it.each(["20 corridas ou 15 dias", "GARANTIA DE 20 CORRIDAS - 15 DIAS", "20 corridas | 15 dias"])("preserva os limites explícitos: %s", label => {
    expect(splitStorefrontWarrantyLabel(label)).toEqual({ title: "20 corridas", subtitle: "15 dias", dual: true });
  });
  it.each(["COMPLETO", "SÓ PARA BLOCO", "15 dias", "20 corridas", "SEM GARANTIA", "20 corridas e 15 dias"])("não inventa regra dupla: %s", label => {
    expect(splitStorefrontWarrantyLabel(label)).toEqual({ title: label, subtitle: "", dual: false });
    expect(storefrontWarrantyAcceptanceKey(1, 2, null, label)).toBeNull();
  });
  it("vincula ciência ao produto, categoria e texto", () => {
    const key = storefrontWarrantyAcceptanceKey(1, 2, null, "20 corridas ou 15 dias");
    expect(key).not.toBeNull();
    expect(storefrontWarrantyAcceptanceKey(1, 3, null, "20 corridas ou 15 dias")).not.toBe(key);
    expect(storefrontWarrantyAcceptanceKey(1, 2, null, "20 corridas ou 30 dias")).not.toBe(key);
    expect(storefrontWarrantyAcceptanceKey(2, 2, null, "20 corridas ou 15 dias")).not.toBe(key);
  });
  it("preserva callbacks, manifesto e bloqueio de ações", () => {
    const card = fs.readFileSync("client/src/components/StorefrontProductCard.tsx", "utf8");
    expect(card).toContain('data-testid="storefront-horizontal-options"');
    expect(card).toContain("grid-cols-1 gap-2");
    expect(card).toContain("aria-pressed={selected}");
    expect(card).toContain("if (actionDisabled) return;");
    expect(card.match(/disabled=\{actionDisabled\}/g)).toHaveLength(2);
    expect(card).toContain("requestProductManifest(manifestKeys, key");
    expect(card).toContain("onBuy(selectedTier, selectedPriceModel)");
    expect(card).toContain("onAddToCart(selectedTier, selectedPriceModel)");
    expect(card.match(/O QUE VENCER PRIMEIRO/g)).toHaveLength(1);
  });
});
