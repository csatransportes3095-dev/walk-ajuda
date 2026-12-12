import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { H2AutoLoginEmailNotice } from "../client/src/components/H2AutoLoginEmailNotice";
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
    expect(H2_AUTO_LOGIN_EMAIL_NOTICE_DEFAULT).toBe("SEU CÓDIGO TAMBÉM FOI\nENVIADO PARA O\nE-MAIL CADASTRADO.");
    for (const value of [null, undefined, "", "  ", "x".repeat(H2_AUTO_LOGIN_EMAIL_NOTICE_MAX_LENGTH + 1)]) expect(h2AutoLoginEmailNoticeText(value)).toBe(H2_AUTO_LOGIN_EMAIL_NOTICE_DEFAULT);
    expect(h2AutoLoginEmailNoticeText("  Confira seu e-mail cadastrado.  ")).toBe("Confira seu e-mail cadastrado.");
  });
  it("uses existing draft deadline and actual channel, and preserves the exact WhatsApp phrase", () => {
    const ui = readFileSync("client/src/components/CustomerOtpLogin.tsx", "utf8");
    expect(ui).toContain('saveOtpDraft(cleanPhone, "code", actualChannel, whatsappPrepared, selectedCommand)');
    expect(ui).toContain("draft.expiresAt - OTP_DRAFT_TTL_MS");
    expect(ui).toContain('document.addEventListener("visibilitychange", updateClock)');
    expect(ui).toContain('setEmailNoticeAt(0)');
    expect(ui).toContain('showEmailNotice && <H2AutoLoginEmailNotice message={emailNoticeText} />');
    expect(ui).toContain("supportSettings?.[H2_AUTO_LOGIN_EMAIL_NOTICE_KEY]");
    expect(ui).toContain('buildNativeOtpWhatsappUrl(supportNumber, command)');
    expect(ui).toContain('buildWhatsappMessageUrl(supportNumber, command)');
    expect(ui).toContain('h2AutoOtpCommandOrDefault(result.whatsappCommand)');
  });
  it("renders the approved notice, exact line breaks and colors, and safely escapes editable text", () => {
    const html = renderToStaticMarkup(createElement(H2AutoLoginEmailNotice, { message: H2_AUTO_LOGIN_EMAIL_NOTICE_DEFAULT }));
    expect(html).toContain('data-testid="h2-auto-login-email-notice"');
    expect(html).toContain('CANAL ALTERNATIVO ATIVO');
    expect(html).toContain('NÃO RECEBEU<br/>NO WHATSAPP?');
    expect(html).toContain('CONFIRA<br/>SEU E-MAIL!');
    expect(html).toContain('⚠ VERIFIQUE TAMBÉM<br/>A PASTA DE SPAM');
    expect(html).toContain(H2_AUTO_LOGIN_EMAIL_NOTICE_DEFAULT);
    const custom = renderToStaticMarkup(createElement(H2AutoLoginEmailNotice, { message: '<script>alert(1)</script>' }));
    expect(custom).toContain('&lt;script&gt;');
    expect(custom).not.toContain('<script>');
    const css = readFileSync("client/src/components/h2AutoLoginGamer.css", "utf8");
    for (const token of ['#0645cc','#00f6ff','#6133ff','#ff00c8','#7aff00','#00ffab','font-size:34px','font-size:16px','max-width:365px','animation:h2g-rgbflow 4s linear infinite','animation:h2g-glow 2.4s ease-in-out infinite','animation:h2g-scan 5s linear infinite','prefers-reduced-motion:reduce','white-space:pre-wrap']) expect(css).toContain(token);
  });
  it("renders the same gamer card immediately for email-only without claiming WhatsApp delivery", () => {
    const html = renderToStaticMarkup(createElement(H2AutoLoginEmailNotice, { message: H2_AUTO_LOGIN_EMAIL_NOTICE_DEFAULT, emailOnly: true }));
    expect(html).toContain('class="h2g-rgb"');
    expect(html).toContain("CANAL DE E-MAIL ATIVO");
    expect(html).toContain("RECEBA SEU CÓDIGO<br/>POR E-MAIL");
    expect(html).toContain("CONFIRA<br/>SEU E-MAIL!");
    expect(html).toContain("⚠ VERIFIQUE TAMBÉM<br/>A PASTA DE SPAM");
    expect(html).not.toContain("WHATSAPP");
    expect(html).not.toContain("TAMBÉM FOI");
    const ui = readFileSync("client/src/components/CustomerOtpLogin.tsx", "utf8");
    expect(ui).toContain('deliveryChannel === "email" && <H2AutoLoginEmailNotice message={emailNoticeText} emailOnly />');
    expect(ui).toContain('!showEmailNotice && deliveryChannel !== "email"');
  });
  it("styles only the confirmation step and retains the actual login controls", () => {
    const ui = readFileSync("client/src/components/CustomerOtpLogin.tsx", "utf8");
    expect(ui).toContain('step === "code" ? "h2g-stage"');
    expect(ui).toContain('step === "phone" ? (');
    expect(ui).toContain('<form onSubmit={confirm}>');
    expect(ui).toContain('pattern="[0-9]{6}" maxLength={6}');
    expect(ui).toContain('disabled={busy || code.length !== 6}');
    expect(ui).toContain('autoComplete="one-time-code"');
    expect(ui).toContain('href={whatsappUrl}');
    expect(ui).toContain('onClick={() => void send("both")}');
    expect(ui).toContain('ABRIR WHATSAPP PARA<br />RECEBER CÓDIGO');
    expect(ui).toContain('login_footer_banner_url');
    expect(ui).not.toContain('Prévia visual — nenhum código será enviado.');
  });
  it("keeps the editor in H2 AUTO and restricts the write to the dedicated setting", () => {
    const admin = readFileSync("client/src/pages/AdminH2Auto.tsx", "utf8");
    const remote = readFileSync("server/h2-auto-remote.ts", "utf8");
    expect(H2_AUTO_LOGIN_EMAIL_NOTICE_KEY).toBe("h2_auto_login_email_notice");
    expect(admin).toContain('section === "fixed" && <H2AutoLoginEmailNoticeEditor />');
    expect(admin).toContain("trpc.h2AutoAdmin.saveLoginEmailNotice.useMutation");
    expect(admin).toContain("<H2AutoLoginEmailNotice message={h2AutoLoginEmailNoticeText(value)} />");
    expect(remote).toContain("saveLoginEmailNotice: adminProcedure");
    expect(remote).toContain("upsertSetting(H2_AUTO_LOGIN_EMAIL_NOTICE_KEY, input.message)");
    expect(remote).toContain("getSetting(H2_AUTO_LOGIN_EMAIL_NOTICE_KEY)");
  });
});
