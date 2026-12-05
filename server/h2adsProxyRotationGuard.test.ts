import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const source = fs.readFileSync(path.resolve(process.cwd(), "workers/windows/browser-session.mjs"), "utf8");

describe("H2ADS proxy rotation guard", () => {
  it("mantem a trava de IP original em rotas fixas e revalida as rotativas configuradas", () => {
    expect(source).toContain("browserExitHandled || browserProbeInProgress");
    expect(source).toContain("!providerManagedRotation && sessionLockedIp && normalizeIp(observedIp) !== normalizeIp(sessionLockedIp)");
    expect(source).toContain('killSwitchReason: "session_ip_changed"');
  });

  it("distingue rotas configuradas para rotacao sem forcar trocas programadas", () => {
    expect(source).toContain('proxyRotationPolicy: rotationMinutes ? "provider_managed_verified_recovery" : "provider_managed_between_sessions"');
    expect(source).not.toContain("rotationMinutes * 60_000");
  });
});
