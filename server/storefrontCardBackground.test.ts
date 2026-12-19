import { describe, expect, it } from "vitest";
import {
  DEFAULT_STOREFRONT_BACKGROUND_OPACITY,
  isAllowedStorefrontBackgroundImageUrl,
  resolveStorefrontCardBackground,
} from "../shared/storefrontCardBackground";

const productUrl = "https://images.example.test/product.png";
const optionUrl = "https://images.example.test/option.webp";

describe("Fundo de foto da vitrine", () => {
  it("mantém cards antigos sem foto e usa intensidade padrão de 20%", () => {
    expect(DEFAULT_STOREFRONT_BACKGROUND_OPACITY).toBe(20);
    expect(resolveStorefrontCardBackground()).toEqual({ imageUrl: null, opacity: 0.2, source: "none" });
    expect(resolveStorefrontCardBackground({ cardBackgroundImageUrl: productUrl })).toEqual({ imageUrl: productUrl, opacity: 0.2, source: "product" });
  });

  it("herda imagem e intensidade quando os campos da opção são nulos ou ausentes", () => {
    const product = { cardBackgroundImageUrl: productUrl, cardBackgroundOpacity: 45 };
    for (const option of [undefined, {}, { cardBackgroundImageUrl: null, cardBackgroundOpacity: null }]) {
      expect(resolveStorefrontCardBackground(product, option)).toEqual({ imageUrl: productUrl, opacity: 0.45, source: "product" });
    }
  });

  it("substitui somente a foto da opção e mantém a intensidade herdada", () => {
    expect(resolveStorefrontCardBackground(
      { cardBackgroundImageUrl: productUrl, cardBackgroundOpacity: 35 },
      { cardBackgroundImageUrl: optionUrl, cardBackgroundOpacity: null },
    )).toEqual({ imageUrl: optionUrl, opacity: 0.35, source: "option" });
  });

  it("distingue desativar a opção de restaurar sua herança", () => {
    const product = { cardBackgroundImageUrl: productUrl, cardBackgroundOpacity: 20 };
    expect(resolveStorefrontCardBackground(product, { cardBackgroundImageUrl: "" })).toEqual({ imageUrl: null, opacity: 0.2, source: "none" });
    expect(resolveStorefrontCardBackground(product, { cardBackgroundImageUrl: null })).toEqual({ imageUrl: productUrl, opacity: 0.2, source: "product" });
  });

  it("preserva intensidade zero sem convertê-la em valor padrão", () => {
    expect(resolveStorefrontCardBackground({ cardBackgroundImageUrl: productUrl, cardBackgroundOpacity: 0 }).opacity).toBe(0);
    expect(resolveStorefrontCardBackground(
      { cardBackgroundImageUrl: productUrl, cardBackgroundOpacity: 70 },
      { cardBackgroundImageUrl: optionUrl, cardBackgroundOpacity: 0 },
    )).toEqual({ imageUrl: optionUrl, opacity: 0, source: "option" });
  });

  it("permite à opção ajustar a intensidade da foto herdada", () => {
    expect(resolveStorefrontCardBackground(
      { cardBackgroundImageUrl: productUrl, cardBackgroundOpacity: 20 },
      { cardBackgroundImageUrl: null, cardBackgroundOpacity: 60 },
    )).toEqual({ imageUrl: productUrl, opacity: 0.6, source: "product" });
  });

  it("não aplica URL inválida da opção nem reativa silenciosamente a imagem do produto", () => {
    expect(resolveStorefrontCardBackground(
      { cardBackgroundImageUrl: productUrl },
      { cardBackgroundImageUrl: "javascript:alert(1)" },
    ).imageUrl).toBeNull();
  });

  it.each(["", "/uploads/wallpaper.png", productUrl, "http://images.example.test/photo.jpg"])("aceita uma origem de imagem permitida: %s", (url) => {
    expect(isAllowedStorefrontBackgroundImageUrl(url)).toBe(true);
  });

  it.each([
    "javascript:alert(1)",
    "data:image/svg+xml,<svg onload='alert(1)'/>",
    "blob:https://example.test/fake",
    "file:///etc/passwd",
    "//untrusted.example.test/photo.png",
    "https://user:password@example.test/photo.png",
    "https://example.test/a\nphoto.png",
    "/\\untrusted.example.test/photo.png",
  ])("rejeita URL com execução, credenciais ou origem ambígua: %s", (url) => {
    expect(isAllowedStorefrontBackgroundImageUrl(url)).toBe(false);
  });
});
