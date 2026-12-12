import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { H2_AUTO_OTP_COMMAND_DEFAULT as original, H2_AUTO_OTP_COMMAND_GRACE_MS as grace, H2_AUTO_OTP_COMMAND_MAX_ALIASES, h2AutoOtpCommandIsApplied, h2AutoOtpCommandOrDefault, isH2AutoOtpCommand, normalizeH2AutoOtpCommand, retireH2AutoOtpCommand, validH2AutoOtpCommandAliases } from "../shared/h2AutoOtpCommand";

describe("H2 AUTO: editable website OTP request command", () => {
  const now = 1_800_000_000_000;
  const phrase = "Por favor, preciso receber meu código!";
  const next = "Quero receber meu código de acesso";
  it("accepts bounded specific phrases, retains accents and rejects general commands", () => {
    expect(original).toBe("Preciso receber meu código");
    expect(h2AutoOtpCommandOrDefault(phrase)).toBe(phrase);
    expect(normalizeH2AutoOtpCommand(phrase)).toBe("por favor, preciso receber meu codigo!");
    for (const invalid of ["oi", "2", "voltar", "receber código 123", "meu pedido de entrega", "Preciso receber código\n", "Preciso receber código https://site.com", "Preciso receber código " + "a".repeat(80)]) {
      expect(isH2AutoOtpCommand(invalid)).toBe(false);
      expect(h2AutoOtpCommandOrDefault(invalid)).toBe(original);
    }
  });
  it("retains previous custom phrases for existing 10-minute OTPs and always reserves original", () => {
    expect(retireH2AutoOtpCommand(original, phrase, [], now)).toEqual([]);
    const aliases = retireH2AutoOtpCommand(phrase, next, [], now)!;
    expect(aliases).toEqual([{ message: phrase, expiresAt: now + grace }]);
    expect(validH2AutoOtpCommandAliases(aliases, now + 10 * 60_000)).toEqual(aliases);
    expect(validH2AutoOtpCommandAliases(aliases, now + grace)).toEqual([]);
    expect(retireH2AutoOtpCommand(phrase, original, [], now)).toEqual(aliases);
  });
  it("does not discard live aliases on rapid changes", () => {
    const history = Array.from({length: H2_AUTO_OTP_COMMAND_MAX_ALIASES}, (_, i) => ({ message: "Preciso receber meu código " + String.fromCharCode(97+i), expiresAt: now + grace }));
    expect(retireH2AutoOtpCommand(phrase, next, history, now)).toBeNull();
    expect(retireH2AutoOtpCommand(phrase, history[0].message, history, now)).toHaveLength(H2_AUTO_OTP_COMMAND_MAX_ALIASES);
  });
  it("requires exact device, token, revision, new APK and fresh connected diagnostics", () => {
    const status = { revision: "a".repeat(32), appliedRevision: "a".repeat(32), deviceId:"b".repeat(24), appliedDeviceId:"b".repeat(24), tokenHash:"c".repeat(64), appliedTokenHash:"c".repeat(64), versionCode:128, listenerConnected:true, receivedAt:now-100 };
    expect(h2AutoOtpCommandIsApplied(status, now)).toBe(true);
    for (const invalid of [{appliedRevision:"d".repeat(32)},{appliedDeviceId:"e".repeat(24)},{appliedTokenHash:"f".repeat(64)},{versionCode:127},{listenerConnected:false},{receivedAt:now-300001},{receivedAt:now+1},{tokenHash:null}])
      expect(h2AutoOtpCommandIsApplied({...status,...invalid}, now)).toBe(false);
  });
  it("keeps the ACK separate, saves only the dedicated table, and falls back during rollout", () => {
    const remote = readFileSync("server/h2-auto-remote.ts","utf8");
    const source = readFileSync("server/h2-auto-otp-command.ts","utf8");
    expect(remote).toContain("saveLoginWhatsappCommand: adminProcedure");
    expect(remote).toContain('app.post("/api/h2-auto/otp/command/ack", acknowledgeH2AutoOtpCommand)');
    expect(source).toContain("await authorizedOtpDevice(req)");
    expect(source).toContain("c.revision=${revision} AND d.token_hash=${tokenHash}");
    expect(source).toContain("FOR UPDATE");
    expect(source).toContain("applied_revision=NULL");
    expect(source).toContain("catch { return H2_AUTO_OTP_COMMAND_DEFAULT; }");
    expect(source).not.toContain("UPDATE h2_auto_devices");
  });
  it("freezes the chosen server phrase in both automatic and manual WhatsApp links", () => {
    const login = readFileSync("client/src/components/CustomerOtpLogin.tsx","utf8");
    const access = readFileSync("server/customerOtpAccess.ts","utf8");
    expect(access).toContain("whatsappCommand: whatsappPrepared ? await getActiveH2AutoOtpCommand() : undefined");
    expect(login).toContain("h2AutoOtpCommandOrDefault(result.whatsappCommand)");
    expect(login).toContain("h2AutoOtpCommandOrDefault(draft.whatsappCommand)");
    expect(login).toContain("const whatsappUrl = urlForCommand(selectedCommand)");
    expect(login).toContain("const whatsappUrl = urlForCommand(whatsappCommand)");
    expect(login).toContain("setWhatsappCommand(selectedCommand)");
    expect(login).toContain('window.location.assign(whatsappUrl)');
    expect(login).toContain('window.open(whatsappUrl, "_blank")');
    expect(login).toContain("href={whatsappUrl}");
  });
});
