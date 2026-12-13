import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const worker = fs.readFileSync(path.resolve(process.cwd(), "workers/windows/H2AdsWorker.ps1"), "utf8");
const route = fs.readFileSync(path.resolve(process.cwd(), "server/h2adsWorkerRoute.ts"), "utf8");
const revision = fs.readFileSync(path.resolve(process.cwd(), "server/h2adsWorkerRevision.ts"), "utf8");
const ui = fs.readFileSync(path.resolve(process.cwd(), "client/src/pages/H2Ads.tsx"), "utf8");

describe("H2ADS final privacy guard", () => {
  it("exige a versão mínima atual do Worker para comandos de navegador", () => {
    expect(revision).toContain('export const H2ADS_MIN_WORKER_VERSION = "1.4.6"');
    expect(route).toContain("isH2AdsWorkerVersionAtLeast(agentVersion, H2ADS_MIN_WORKER_VERSION)");
  });

  it("valida firewall IPv4 e IPv6 no Chrome dedicado", () => {
    expect(worker).toContain('H2ADS Dedicated Chrome - Block Direct IPv4');
    expect(worker).toContain('H2ADS Dedicated Chrome - Block Direct IPv6');
    expect(worker).toContain('Direction Outbound');
    expect(worker).toContain('Action Block');
    expect(worker).toContain('Get-NetFirewallApplicationFilter');
    expect(worker).toContain('$DedicatedChromePath');
  });

  it("impede preparar no painel com Worker antigo", () => {
    expect(ui).toContain("workerVersionOk");
    expect(ui).toContain("atualizar para 1.4.6+");
  });
});
