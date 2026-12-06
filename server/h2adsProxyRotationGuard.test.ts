import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const source = fs.readFileSync(path.resolve(process.cwd(), "workers/windows/browser-session.mjs"), "utf8");

describe("H2ADS proxy rotation guard", () => {
  it("mantém a estabilidade obrigatória no modo de IP fixo", () => {
    expect(source).toContain("browserExitHandled || browserProbeInProgress");
    expect(source).toContain('getProxyMode() === "fixed"');
    expect(source).toContain('if (fixedIp && sessionLockedIp && normalizeIp(observedIp) !== normalizeIp(sessionLockedIp))');
    expect(source).toContain('killSwitchReason: "session_ip_changed"');
  });

  it("aceita IP variável somente no modo rotativo e só agenda reconexão configurada", () => {
    expect(source).toContain('proxyMode: getProxyMode()');
    expect(source).toContain('proxyRotationPolicy: getProxyMode() === "fixed" ? "fixed_ip" : "provider_managed_rotating"');
    expect(source).toContain("if (rotationMinutes === null || !browser || browser.exitCode !== null || browserExitHandled) return");
    expect(source).toContain("rotationMinutes * 60_000");
    expect(source).toContain("isPublicExitIp");
    expect(source).toContain("directBrowserEgress: \"blocked_by_windows_firewall\"");
  });
});
