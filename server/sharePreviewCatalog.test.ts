import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { SHARE_PREVIEW_CATALOG, SHARE_PREVIEW_CATALOG_IDS, resolveSharePreviewTestPath, expectedPublishedPreviewImage, safePublishedPreviewImagePath, type PublishedPreviewProfile } from "../shared/sharePreviewCatalog";
import { SHARE_PREVIEW_PROFILE_IDS, sharePreviewProfileForPath } from "./sharePreviewProfiles";

describe("catálogo administrativo de miniaturas", () => {
  it("expõe todos os perfis existentes no servidor, inclusive acompanhamento", () => {
    expect(SHARE_PREVIEW_CATALOG_IDS).toEqual(SHARE_PREVIEW_PROFILE_IDS);
    expect(Object.keys(SHARE_PREVIEW_CATALOG)).toEqual([...SHARE_PREVIEW_PROFILE_IDS]);
    expect(SHARE_PREVIEW_CATALOG.tracking.paths).toEqual(["/acompanhar", "/link/acompanhamento"]);
    const ui = readFileSync("client/src/components/SharePreviewSettings.tsx", "utf8");
    expect(ui).toContain("SHARE_PREVIEW_CATALOG_IDS as PROFILE_IDS");
    expect(ui).toContain("<PublishedSharePreviewCheck");
    expect(ui).toContain("1200 × 630 pixels");
  });
  it("valida links reais públicos e mantém os perfis separados", () => {
    const cases = [
      ["institutional", "/"], ["institutional", "/login"], ["tracking", "/acompanhar"],
      ["tracking", "/link/acompanhamento"], ["schedule", "/agendar/" + "a".repeat(32)],
      ["quote", "/orcamento/abc-123"], ["receipt", "/recibo/abc-123"],
      ["video", "/video/boas-vindas"], ["tutorial", "/video/tutorial"], ["app", "/app"], ["app", "/app-pro"],
    ] as const;
    for (const [id, path] of cases) {
      expect(resolveSharePreviewTestPath(id, "https://h2colombiano.com" + path + "?origem=teste#ancora")).toBe(path);
      expect(sharePreviewProfileForPath(path)).toBe(id);
    }
    expect(resolveSharePreviewTestPath("institutional", "/acompanhar")).toBeNull();
    expect(resolveSharePreviewTestPath("video", "/video/tutorial")).toBeNull();
    expect(resolveSharePreviewTestPath("schedule", "/agendar/invalido")).toBeNull();
  });
  it("não consulta URLs externas, administrativas, privadas ou esquemas alternativos", () => {
    for (const url of ["https://example.com/", "//example.com/", "https://h2colombiano.com.evil.test/", "https://x@h2colombiano.com/", "/admin/settings", "/api/trpc/sharePreview.list", "/foto/abc", "/documentos/abc", "http://h2colombiano.com/", "javascript:alert(1)", "/\\evil.test/"]) {
      for (const id of SHARE_PREVIEW_CATALOG_IDS) expect(resolveSharePreviewTestPath(id, url)).toBeNull();
    }
    expect(resolveSharePreviewTestPath("quote", "/orcamento/a%2Fb")).toBeNull();
  });
  it("constrói a imagem publicada versionada e rejeita outros perfis ou origens", () => {
    const profile: PublishedPreviewProfile = { id: "tracking", title: "Acompanhe", summary: "Pedido", imageUrl: "https://midia.h2colombiano.com/imagem.webp", imageVersion: "123" };
    expect(expectedPublishedPreviewImage(profile)).toBe("https://h2colombiano.com/share-preview/tracking?v=123");
    expect(safePublishedPreviewImagePath(profile, expectedPublishedPreviewImage(profile)!)).toBe("/share-preview/tracking?v=123");
    for (const image of ["https://example.com/share-preview/tracking?v=123", "https://h2colombiano.com/share-preview/institutional?v=123", "https://h2colombiano.com/share-preview/tracking?v=122", "https://h2colombiano.com/admin/settings?v=123"]) expect(safePublishedPreviewImagePath(profile,image)).toBeNull();
    const shield = {...profile, imageUrl:"/h2-brand-512.png"};
    expect(safePublishedPreviewImagePath(shield, expectedPublishedPreviewImage(shield)!)).toBe("/h2-brand-512.png?v=123");
    expect(expectedPublishedPreviewImage({...profile,imageUrl:null})).toBeNull();
  });
});
