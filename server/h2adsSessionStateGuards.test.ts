import { describe, expect, it } from "vitest";
import { canRecoverH2AdsBrowserAfterBoot, canRequestH2AdsPreparation, canClaimH2AdsPreparation, canFinishH2AdsPreparation, shouldWriteH2AdsBrowserCommandState } from "./h2adsSessionStateGuards";
import fs from "node:fs";

describe("H2ADS - sessao ativa nao pode ser apagada por comandos antigos", () => {
  it("proibe preparar quando Chrome esta aberto ou comando esta em andamento", () => {
    for (const s of ["browser_open", "queued", "preparing"] as const) expect(canRequestH2AdsPreparation(s)).toBe(false);
    for (const s of ["not_prepared","closed","proxy_verified","blocked"] as const) expect(canRequestH2AdsPreparation(s)).toBe(true);
  });
  it("aceita reivindicacao e finalizacao somente nos respectivos estados", () => {
    expect(canClaimH2AdsPreparation("queued")).toBe(true);
    expect(canClaimH2AdsPreparation("browser_open")).toBe(false);
    expect(canFinishH2AdsPreparation("preparing")).toBe(true);
    expect(canFinishH2AdsPreparation("browser_open")).toBe(false);
  });
  it("erro ao fechar nao transforma navegador aberto em bloqueado", () => {
    expect(shouldWriteH2AdsBrowserCommandState("close_browser","blocked","browser_open")).toBe(false);
    expect(shouldWriteH2AdsBrowserCommandState("launch_browser","blocked","browser_open")).toBe(false);
    expect(shouldWriteH2AdsBrowserCommandState("close_browser","closed","browser_open")).toBe(true);
  });
  it("usa atualizacao condicional no banco e preserva guardas de protecao", () => {
    const src=fs.readFileSync("server/h2ads.ts","utf8");
    expect(src).toContain('eq(h2AdsInstanceBrowserRuns.state, "queued")');
    expect(src).toContain('eq(h2AdsInstanceBrowserRuns.state, "preparing")');
    expect(src).toContain("H2ADS_REPREPARABLE_STATES");
    const worker=fs.readFileSync("workers/windows/H2AdsWorker.ps1","utf8");
    expect(worker).toContain("AddMinutes(-5)");
    expect(worker).toContain("Test-H2AdsProfileBusy $profileDirectory");
  });
});

describe("H2ADS reboot recovery launch fence", () => {
  const boot = new Date("2026-12-04T17:26:40Z");
  const old = new Date("2026-12-03T22:19:58Z");
  const recent = new Date("2026-12-04T19:00:00Z");
  const launch = { workerId: 7, status: "succeeded", createdAt: old, claimedAt: old, completedAt: old };
  it("allows recovery of a proven old launch despite a more recent runtime IP update", () => {
    expect(canRecoverH2AdsBrowserAfterBoot(7, boot, recent, launch)).toBe(true);
  });
  it("rejects newer, pending, unconfirmed and differently assigned launches", () => {
    for (const x of [{...launch, createdAt: recent}, {...launch, claimedAt: recent}, {...launch, completedAt: recent}, {...launch, status: "queued"}, {...launch, status: "claimed"}, {...launch, completedAt: null}, {...launch, workerId: 8}]) {
      expect(canRecoverH2AdsBrowserAfterBoot(7, boot, recent, x)).toBe(false);
    }
    expect(canRecoverH2AdsBrowserAfterBoot(7, boot, recent, null)).toBe(false);
    expect(canRecoverH2AdsBrowserAfterBoot(7, boot, old, null)).toBe(true);
  });
});
