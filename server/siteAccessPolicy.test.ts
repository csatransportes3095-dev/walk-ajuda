import { describe, expect, it } from "vitest";
import {
  siteAccessDecision,
  safeReturnUrl,
  isSecurityPublicPath,
} from "./siteAccessPolicy";
const decision = (
  mode: "public" | "restricted" | "blocked",
  pathname: string,
  hasAdminSession = false,
  hasAuthorizedSession = false
) =>
  siteAccessDecision({ mode, pathname, hasAdminSession, hasAuthorizedSession });
describe("Seguranca do Site - regras de servidor", () => {
  it("mantem o site publico sem excecoes", () => {
    expect(decision("public", "/acompanhar")).toBe("allow");
    expect(decision("public", "/api/trpc/products.listActive")).toBe("allow");
  });
  it("protege rotas e APIs diretas", () => {
    for (const p of [
      "/",
      "/acompanhar",
      "/api/trpc/products.listActive",
      "/api/upload/client-file",
      "/link/foto-cliente",
    ]) {
      expect(decision("restricted", p)).toBe("challenge");
      expect(decision("blocked", p)).toBe("deny");
    }
  });
  it("deixa o visitante autorizado entrar somente no modo restrito", () => {
    expect(decision("restricted", "/acompanhar", false, true)).toBe("allow");
    expect(decision("blocked", "/acompanhar", false, true)).toBe("deny");
  });
  it("bloqueia portal e endpoints de autenticação do visitante no modo fechado", () => {
    for (const p of [
      "/site-access",
      "/api/site-access/request",
      "/api/site-access/verify",
      "/api/site-access/session",
      "/api/site-access/logout",
    ]) {
      expect(decision("blocked", p)).toBe("deny");
      expect(decision("restricted", p)).toBe("allow");
    }
  });
  it("reconhece rotas /adm/ sem liberar APIs protegidas", () => {
    for (const path of ["/adm/chassis", "/adm/placa", "/adm/transportes", "/adm/futuro-modulo"]) {
      expect(decision("restricted", path)).toBe("allow");
      expect(decision("blocked", path)).toBe("allow");
    }
    expect(decision("blocked", "/api/trpc/transportes.list")).toBe("deny");
  });
  it("H2 Android permanece acessivel sob o login ADM nos modos restrito e bloqueado", () => {
    for (const route of ["/adm/android", "/adm/android/", "/android", "/android/", "/admin/android"]) {
      expect(decision("restricted", route)).toBe("allow");
      expect(decision("blocked", route)).toBe("allow");
    }
    for (const other of ["/android/app", "/android-qualquer", "/api/trpc/h2Android.overview"]) {
      expect(decision("blocked", other)).toBe("deny");
    }
  });

  it("preserva emergencia do ADM com autenticação propria", () => {
    expect(decision("blocked", "/admin/login")).toBe("allow");
    expect(decision("blocked", "/api/trpc/adminAuth.login")).toBe("allow");
    expect(decision("blocked", "/api/trpc/siteSecurity.setMode", true)).toBe(
      "allow"
    );
  });
  it("nao admite bypass de APIs e batches", () => {
    expect(
      isSecurityPublicPath("/api/trpc/adminAuth.check,products.listActive")
    ).toBe(false);
    expect(isSecurityPublicPath("/api/trpc/customerPassword.login")).toBe(
      false
    );
    expect(isSecurityPublicPath("/api/trpc/siteSecurity.setMode")).toBe(false);
    expect(
      decision("blocked", "/api/trpc/products.listActive", false, false)
    ).toBe("deny");
  });
  it("preserva endpoints autenticados dos workers sem expor rotas arbitrarias", () => {
    expect(isSecurityPublicPath("/api/h2ads/worker/heartbeat")).toBe(true);
    expect(isSecurityPublicPath("/api/h2ads/administration")).toBe(false);
  });
  it("permite somente a rota exata de mídia do H2 Auto", () => {
    for (const path of [
      "/api/h2-auto/pair",
      "/api/h2-auto/config",
      "/api/h2-auto/import",
      "/api/h2-auto/ack",
      "/api/h2-auto/media",
    ])
      expect(isSecurityPublicPath(path)).toBe(true);
    for (const path of [
      "/api/h2-auto/media/",
      "/api/h2-auto/media/extra",
      "/api/h2-auto",
    ])
      expect(isSecurityPublicPath(path)).toBe(false);
  });
  it("restringe URL de retorno ao proprio site", () => {
    expect(safeReturnUrl("//evil.example")).toBe("/");
    expect(safeReturnUrl("/\\evil")).toBe("/");
    expect(safeReturnUrl("/admin/login")).toBe("/");
    expect(safeReturnUrl("/pedidos?tab=1")).toBe("/pedidos?tab=1");
  });
  it("permite apenas o arquivo exato de verificacao do Google", () => {
    for (const mode of ["public", "restricted", "blocked"] as const) {
      expect(decision(mode, "/googleb4ce80170eedf717.html")).toBe("allow");
    }
    for (const path of ["/googleother.html", "/googleb4ce80170eedf717.html/extra", "/admin-verification.html", "/api/googleb4ce80170eedf717.html"]) {
      expect(decision("restricted", path)).toBe("challenge");
      expect(decision("blocked", path)).toBe("deny");
    }
  });
});
