import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const projectRoot = path.resolve(import.meta.dirname, "..");
const read = (file: string) => fs.readFileSync(path.join(projectRoot, file), "utf8");

describe("melhorias operacionais H2 Ads", () => {
  it("usa quatro instâncias por linha em desktop largo e amplia a área útil", () => {
    const source = read("client/src/pages/H2Ads.tsx");
    expect(source).toContain("grid-cols-1");
    expect(source).toContain("md:grid-cols-2");
    expect(source).toContain("xl:grid-cols-4");
    expect(source).toContain("max-w-none");
  });

  it("edita somente a rotação sem devolver credenciais protegidas ao navegador", () => {
    const ui = read("client/src/pages/H2Ads.tsx");
    const router = read("server/routers/h2ads.ts");
    const service = read("server/h2ads.ts");
    expect(ui).toContain("Avançado · reconexão automática (minutos)");
    expect(ui).toContain("updateProxyRotation");
    expect(ui).toContain('type={showNewRoute ? "text" : "password"}');
    expect(ui).toContain("IP fixo");
    expect(ui).toContain("IP rotativo");
    expect(ui).not.toContain("encryptedPayload");
    expect(router).toContain("updateProxyRotation: adminProcedure");
    expect(router).toContain("h2AdsUpdateProxyRotationSchema");
    expect(service).toContain("rotationMinutes");
    expect(service).toContain("proxyCredentialStatuses.map(({ encryptedPayload, ...credential })");
    expect(service).toContain("return { ...credential, rotationMinutes: proxy.rotationMinutes, proxyMode: proxy.proxyMode }");
    expect(service).toContain('return { ...credential, rotationMinutes: null, proxyMode: "fixed" as const }');
    expect(service).not.toContain("return { ...credential, encryptedPayload");
    for (const operation of ["listDashboard", "saveProxyCredential", "updateProxyRotation", "validateProxy"]) {
      expect(router).toContain(`${operation}: adminProcedure`);
    }
  });

  it("mantém o mesmo IP durante a sessão aberta e preserva o kill switch", () => {
    const worker = read("workers/windows/H2AdsWorker.ps1");
    const session = read("workers/windows/browser-session.mjs");
    expect(worker).toContain("Start-Sleep -Seconds 2");
    expect(worker).toContain('$AgentVersion = "1.4.15"');
    expect(worker).toContain("H2ADS Dedicated Chrome - Block Direct IPv4");
    expect(worker).toContain("H2ADS Dedicated Chrome - Block Direct IPv6");
    expect(session).toContain('proxyRotationPolicy: getProxyMode() === "fixed" ? "fixed_ip" : "provider_managed_rotating"');
    expect(session).toContain("rotationMinutes * 60_000");
    expect(session).toContain("verifyChromeProxyPath");
    expect(session).toContain("rotateRelay");
    expect(session).toContain('directBrowserEgress: "blocked_by_windows_firewall"');
    expect(session).toContain("await suspendProxyTraffic");
    expect(session).not.toContain('proxyRotationPolicy: "between_sessions_only"');
  });
});
