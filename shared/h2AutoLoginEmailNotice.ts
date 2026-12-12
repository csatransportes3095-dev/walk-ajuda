/** Visual reminder for the existing dual-channel H2 AUTO website login.
 * No new code, notification, OTP verification or WhatsApp send is performed. */
export const H2_AUTO_LOGIN_EMAIL_NOTICE_KEY = "h2_auto_login_email_notice";
export const H2_AUTO_LOGIN_EMAIL_NOTICE_DEFAULT = "⚠️ Ainda não recebeu pelo WhatsApp? Seu código também foi enviado ao e-mail cadastrado.";
export const H2_AUTO_LOGIN_EMAIL_NOTICE_MAX_LENGTH = 500;
export const H2_AUTO_LOGIN_EMAIL_NOTICE_DELAY_MS = 20_000;
export const H2_AUTO_LOGIN_DRAFT_TTL_MS = 10 * 60_000;

export function h2AutoLoginEmailNoticeText(value: unknown): string {
  const text = typeof value === "string" ? value.trim() : "";
  return text && text.length <= H2_AUTO_LOGIN_EMAIL_NOTICE_MAX_LENGTH
    ? text : H2_AUTO_LOGIN_EMAIL_NOTICE_DEFAULT;
}

/** A combined request is eligible only after the server prepared WhatsApp
 * and accepted the existing email send. The caller supplies the actual channel. */
export function h2AutoLoginEmailNoticeAt(channel: string, whatsappPrepared: boolean, issuedAt: number): number {
  return channel === "both" && whatsappPrepared === true && Number.isFinite(issuedAt) && issuedAt > 0
    ? issuedAt + H2_AUTO_LOGIN_EMAIL_NOTICE_DELAY_MS : 0;
}

export function shouldShowH2AutoLoginEmailNotice(step: string, noticeAt: number, now: number): boolean {
  return step === "code" && Number.isFinite(noticeAt) && noticeAt > 0 &&
    Number.isFinite(now) && now >= noticeAt &&
    now < noticeAt + H2_AUTO_LOGIN_DRAFT_TTL_MS - H2_AUTO_LOGIN_EMAIL_NOTICE_DELAY_MS;
}
