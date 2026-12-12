import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { H2_AUTO_LOGIN_EMAIL_NOTICE_DEFAULT, H2_AUTO_LOGIN_EMAIL_NOTICE_KEY, H2_AUTO_LOGIN_EMAIL_NOTICE_MAX_LENGTH, h2AutoLoginEmailNoticeAt, h2AutoLoginEmailNoticeText, shouldShowH2AutoLoginEmailNotice } from "../shared/h2AutoLoginEmailNotice";

describe("H2 AUTO login: visual email reminder", () => {
  const issuedAt = 1_800_000_000_000;
  const at = h2AutoLoginEmailNoticeAt("both", true, issuedAt);
  it("appears after exactly 20 seconds and remains visible on return from WhatsApp", () => {
    expect(at).toBe(issuedAt + 20_000);
    expect(shouldShowH2AutoLoginEmailNotice("code", at, issuedAt + 19_999)).toBe(false);
    expect(shouldShowH2AutoLoginEmailNotice("code", at, issuedAt + 20_000)).toBe(true);
    expect(shouldShowH2AutoLoginEmailNotice("code", at, issuedAt + 45_000)).toBe(true);
  });
  it("does not claim dual delivery for email-only, WhatsApp-only or unprepared requests", () => {
    for (const channel of ["email", "whatsapp", "invalid"]) expect(h2AutoLoginEmailNoticeAt(channel, true, issuedAt)).toBe(0);
    expect(h2AutoLoginEmailNoticeAt("both", false, issuedAt)).toBe(0);
    expect(h2AutoLoginEmailNoticeAt("both", true, NaN)).toBe(0);
    expect(shouldShowH2AutoLoginEmailNotice("code", 0, issuedAt)).toBe(false);
  });
  it("disappears on returning to phone entry, successful reset, or draft expiry", () => {
    expect(shouldShowH2AutoLoginEmailNotice("phone", at, issuedAt + 30_000)).toBe(false);
    expect(shouldShowH2AutoLoginEmailNotice("code", 0, issuedAt + 30_000)).toBe(false);
    expect(shouldShowH2AutoLoginEmailNotice("code", at, issuedAt + 600_000)).toBe(false);
  });
  it("uses approved default and bounded administrator copy", () => {
    expect(H2_AUTO_LOGIN_EMAIL_NOTICE_DEFAULT).toBe("⚠️ Ainda não recebeu pelo WhatsApp? Seu código também foi enviado ao e-mail cadastrado.");
    for (const value of [null, undefined, "", "  ", "x".repeat(H2_AUTO_LOGIN_EMAIL_NOTICE_MAX_LENGTH + 1)]) expect(h2AutoLoginEmailNoticeText(value)).toBe(H2_AUTO_LOGIN_EMAIL_NOTICE_DEFAULT);
    expect(h2AutoLoginEmailNoticeText("  Confira seu e-mail cadastrado.  ")).toBe("Confira seu e-mail cadastrado.");
  });
  it("uses existing draft deadline and actual channel, and preserves the exact WhatsApp phrase", () => {
    const ui = readFileSync("client/src/components/CustomerOtpLogin.tsx", "utf8");
    expect(ui).toContain('saveOtpDraft(cleanPhone, "code", actualChannel, whatsappPrepared)');
    expect(ui).toContain("draft.expiresAt - OTP_DRAFT_TTL_MS");
    expect(ui).toContain('document.addEventListener("visibilitychange", updateClock)');
    expect(ui).toContain('setEmailNoticeAt(0)');
    expect(ui).toContain('data-testid="h2-auto-login-email-notice"');
    expect(ui).toContain("supportSettings?.[H2_AUTO_LOGIN_EMAIL_NOTICE_KEY]");
    expect(ui).toContain('buildNativeOtpWhatsappUrl(supportNumber, "Preciso receber meu código")');
    expect(ui).toContain('buildWhatsappMessageUrl(supportNumber, "Preciso receber meu código")');
  });
  it("keeps the editor in H2 AUTO and restricts the write to the dedicated setting", () => {
    const admin = readFileSync("client/src/pages/AdminH2Auto.tsx", "utf8");
    const remote = readFileSync("server/h2-auto-remote.ts", "utf8");
    expect(H2_AUTO_LOGIN_EMAIL_NOTICE_KEY).toBe("h2_auto_login_email_notice");
    expect(admin).toContain('section === "fixed" && <H2AutoLoginEmailNoticeEditor />');
    expect(admin).toContain("trpc.h2AutoAdmin.saveLoginEmailNotice.useMutation");
    expect(remote).toContain("saveLoginEmailNotice: adminProcedure");
    expect(remote).toContain("upsertSetting(H2_AUTO_LOGIN_EMAIL_NOTICE_KEY, input.message)");
    expect(remote).toContain("getSetting(H2_AUTO_LOGIN_EMAIL_NOTICE_KEY)");
  });
});
