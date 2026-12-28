import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { H2_AUTO_LOGIN_DRAFT_TTL_MS } from "../shared/h2AutoLoginEmailNotice";
const login = readFileSync("client/src/components/CustomerOtpLogin.tsx","utf8");
const send = login.slice(login.indexOf("async function send("),login.indexOf("async function confirm("));
describe("H2 OTP iPhone: redirecionamento automático sem página em branco",()=>{
  it("não cria aba temporária nem tela de preparação",()=>{
    expect(login).not.toContain('window.open("",');
    expect(login).not.toContain('window.open("about:blank"');
    expect(login).not.toContain('openWhatsappWaitingTab');
    expect(login).not.toContain('tab.document.');
    expect(login).not.toContain('Preparando seu código');
    expect(login).not.toContain('whatsappTab');
  });
  it("solicita o desafio, salva a tela de 6 dígitos e abre automaticamente",()=>{
    // The shared dual-channel notice now persists the actual accepted channel
    // and server-confirmed WhatsApp command with the same challenge.
    const request=send.indexOf('await requestCode.mutateAsync({phone: cleanPhone, channel})');
    const actual=send.indexOf('const actualChannel: OtpChannel = channel === "both" && !whatsappPrepared ? "email" : channel;');
    const command=send.indexOf('const selectedCommand = h2AutoOtpCommandOrDefault(result.whatsappCommand);');
    const persist=send.indexOf('saveOtpDraft(cleanPhone, "code", actualChannel, whatsappPrepared, selectedCommand)');
    const flush=send.indexOf('flushSync(() => {');
    const step=send.indexOf('setStep("code")',flush);
    const fallback=send.indexOf('setShowWhatsappLink(whatsappPrepared)',flush);
    const native=send.indexOf('window.location.assign(whatsappUrl)');
    const desktop=send.indexOf('window.open(whatsappUrl, "_blank")');
    for(const offset of [request,actual,command,persist,flush,step,fallback,native,desktop])expect(offset).toBeGreaterThanOrEqual(0);
    expect(request).toBeLessThan(actual);
    expect(actual).toBeLessThan(command);
    expect(command).toBeLessThan(persist);
    expect(persist).toBeLessThan(flush);
    expect(flush).toBeLessThan(step);
    expect(step).toBeLessThan(fallback);
    expect(fallback).toBeLessThan(native);
    expect(fallback).toBeLessThan(desktop);
    expect(send).toContain('window.location.assign(whatsappUrl)');
    expect(send).toContain('if (nativeWhatsapp)');
    expect(send).toContain('if (whatsappPrepared)');
    expect(send).toContain('setShowWhatsappLink(true)');
  });
  it("mantém recuperação sem recriar o código",()=>{
    expect(login).toContain('const OTP_DRAFT_TTL_MS = H2_AUTO_LOGIN_DRAFT_TTL_MS;');
    expect(H2_AUTO_LOGIN_DRAFT_TTL_MS).toBe(10 * 60 * 1000);
    expect(login).toContain('draft.expiresAt > Date.now()');
    expect(login).toContain('draft.expiresAt <= Date.now() + OTP_DRAFT_TTL_MS');
    expect(login).toContain('const draft = JSON.stringify({phone, step, channel, whatsappPrepared, whatsappCommand, expiresAt: issuedAt + OTP_DRAFT_TTL_MS});');
    expect(login).toContain('kind === "session" ? window.sessionStorage : window.localStorage');
    expect(login).toContain('matchingDraft?.step || "phone"');
    expect(login).toContain('autoComplete="one-time-code"');
    expect(login).toContain('await verifyCode.mutateAsync({ phone: cleanPhone, code: digits })');
    expect(login).toContain('data-testid="h2-otp-open-whatsapp"');
    expect(login).toContain('ABRIR WHATSAPP PARA<br />RECEBER CÓDIGO');
    expect(login).toContain('useState(initialState.step === "code" && initialState.whatsappPrepared)');
    expect(login).toContain('whatsappCommand: h2AutoOtpCommandOrDefault(draft.whatsappCommand)');
    const retryLink=login.slice(login.indexOf('data-testid="h2-otp-whatsapp-direct"'),login.indexOf('className="h2g-confirm"'));
    expect(retryLink).toContain('href={whatsappUrl}');
    expect(retryLink).not.toContain('requestCode.mutateAsync');
    expect(retryLink).not.toContain('send("both")');
  });
});
