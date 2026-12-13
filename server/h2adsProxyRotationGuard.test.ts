import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const source = fs.readFileSync(path.resolve(process.cwd(), "workers/windows/browser-session.mjs"), "utf8");

describe("H2ADS proxy rotation guard", () => {
  it("IP alterado exige nova autorização sem mudar a política do fornecedor", () => {
    expect(source).toContain("browserExitHandled || browserProbeInProgress");
    expect(source).not.toContain('if (fixedIp && sessionLockedIp && normalizeIp(observedIp) !== normalizeIp(sessionLockedIp))');
    expect(source).not.toContain('killSwitchReason: "session_ip_changed"');
    expect(source).toContain("isPublicExitIp(browserIp)");
    expect(source).toContain('await suspendProxyTraffic("proxy_ip_changed_revalidating")');
    expect(source).toContain('await authorizeVerifiedExit(observedIp,observedIp)');
    expect(source).toContain('await verifyCandidateExit(executable,candidateBackend.port)');
  });

  it("preserva proteção de egress e só agenda reconexão configurada", () => {
    expect(source).toContain('proxyMode: getProxyMode()');
    expect(source).toContain('proxyRotationPolicy: getProxyMode() === "fixed" ? "fixed_ip" : "provider_managed_rotating"');
    expect(source).toContain("if (rotationMinutes === null || !browser || browser.exitCode !== null || browserExitHandled) return");
    expect(source).toContain("rotationMinutes * 60_000");
    expect(source).toContain("isPublicExitIp");
    expect(source).toContain("directBrowserEgress: \"blocked_by_windows_firewall\"");
  });
});
