import { describe, expect, it } from "vitest";
import { resolveStorefrontWarrantyLabel, splitStorefrontWarrantyLabel, storefrontWarrantyAcceptanceKey } from "../shared/storefrontWarrantyLabel";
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
  it.each([
    ["COMPLETO", "20 corridas ou 15 dias", "20 corridas ou 15 dias"],
    ["SÓ PARA BLOCO", null, ""],
    ["  COMPLETO  ", "  50 corridas ou 15 dias  ", "50 corridas ou 15 dias"],
    ["30 corridas", "20 corridas ou 15 dias", "30 corridas"],
    ["15 dias", "20 corridas ou 15 dias", "15 dias"],
    ["SEM GARANTIA", "20 corridas ou 15 dias", "SEM GARANTIA"],
    ["GARANTIA VITALÍCIA", "20 corridas ou 15 dias", "GARANTIA VITALÍCIA"],
    ["101 CORRIDAS OU 31 DIAS", "50 corridas ou 15 dias", "101 CORRIDAS OU 31 DIAS"],
  ])("resolve a cobertura de %s sem combinar limites", (label, optionWarranty, expected) => {
    expect(resolveStorefrontWarrantyLabel(label, optionWarranty)).toBe(expected);
  });
});
