import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { selectH2AutoOtpHealth, isH2AutoOtpHealthReady } from "../shared/h2AutoOtpHealth";

describe("H2 AUTO: OTP health independent of configuration ACK conflicts", () => {
  const now = 1800000000000;
  const token = "a".repeat(64);
  const legacy = {listenerConnected: true, apkVersionCode: 127};
  const base = {token_hash: token, received_at: now - 600000};
  const health = { ...base, health_token_hash: token, health_connected: 1, health_version: 127, health_at: now - 100 };
  it("recovers readiness with a fresh authenticated listener report even when legacy ACK is stale", () => {
    expect(isH2AutoOtpHealthReady(selectH2AutoOtpHealth(base, legacy), now)).toBe(false);
    expect(isH2AutoOtpHealthReady(selectH2AutoOtpHealth(health, legacy), now)).toBe(true);
  });
  it("does not override explicit disconnection, expiry, future timestamps or changed pairing", () => {
    for (const item of [{health_connected:0},{health_at:now-300001},{health_at:now+1},{health_token_hash:"b".repeat(64)},{health_version:0},{token_hash:null}])
      expect(isH2AutoOtpHealthReady(selectH2AutoOtpHealth({...health,received_at:now-1,...item},legacy),now)).toBe(false);
  });
  it("keeps legacy compatibility until the first independent heartbeat", () => {
    expect(isH2AutoOtpHealthReady(selectH2AutoOtpHealth({...base,received_at:now-1},legacy),now)).toBe(true);
    expect(isH2AutoOtpHealthReady(selectH2AutoOtpHealth({...base,received_at:now-1},null),now)).toBe(false);
  });
  it("persists only authenticated OTP health before revision/history guards, never acknowledges stale config", () => {
    const remote = readFileSync("server/h2-auto-remote.ts","utf8");
    const ack = remote.slice(remote.indexOf('app.post("/api/h2-auto/ack"'));
    expect(ack.indexOf("matchesHash(d.token_hash, token)")).toBeLessThan(ack.indexOf("await recordH2AutoOtpHealth"));
    expect(ack.indexOf("await recordH2AutoOtpHealth")).toBeLessThan(ack.indexOf("Number(d.revision) !== p.data.revision"));
    expect(ack.indexOf("await recordH2AutoOtpHealth")).toBeLessThan(ack.indexOf("mergeH2AutoHistory"));
    expect(ack).toContain('return respond(res, 409, { error: "outdated_revision" })');
    expect(ack).toContain('return respond(res, 409, { error: "history_conflict" })');
    expect(ack).toContain("WHERE id=${id} AND revision=${p.data.revision} AND token_hash=${hash(token)}");
    const storage = readFileSync("server/h2-auto-otp-health.ts","utf8");
    expect(storage).toContain("id !== process.env.H2_AUTO_OTP_DEVICE_ID");
    expect(storage).toContain("FROM h2_auto_devices d WHERE d.id=${id} AND d.token_hash=${tokenHash}");
    expect(storage).not.toContain("UPDATE h2_auto_devices");
    expect(storage).not.toContain("history_json");
  });
  it("uses the independent health for OTP readiness and custom phrase activation", () => {
    const otp = readFileSync("server/h2-auto-otp-apk.ts","utf8");
    const command = readFileSync("server/h2-auto-otp-command.ts","utf8");
    expect(otp).toContain("isH2AutoOtpHealthReady(await readH2AutoOtpHealth");
    expect(command).toContain("health?.tokenHash === row.token_hash");
    expect(command).toContain("receivedAt: diagnostics?.receivedAt");
  });
});
