import { initialH2AutoChoiceStage, h2AutoNaturalExistingCustomerIntent, h2AutoNaturalReferralsIntent, h2AutoNaturalNewCustomerIntent, h2AutoNavigationCommand } from "./h2-auto-validation-policy";

export type H2AutoFixedPhoneStage = "customer_phone" | "referrals_phone" | "referral_phone";
export type H2AutoFixedChoiceStage = H2AutoFixedPhoneStage | "referral_choice" | "choice";
export function normalizeFixedInput(input: string): string {
  return input.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[!?.,]+$/g,"").replace(/\s+/g," ").trim();
}
export function h2AutoFixedInitialChoice(input: string): H2AutoFixedChoiceStage | null {
  const text = normalizeFixedInput(input);
  if (/^(?:sim|sim ja sou cliente|ja sou cliente|sou cliente|ja tenho cadastro|ja tenho conta|tenho cadastro)$/.test(text)) return "customer_phone";
  if (/^(?:nao|nao sou cliente|ainda nao sou cliente|novo cliente|nao tenho cadastro|nao tenho conta|primeiro cadastro)$/.test(text)) return "referral_choice";
  const numeric = initialH2AutoChoiceStage(input);
  if (numeric) return numeric === "referral_phone" ? "referral_choice" : numeric;
  if (h2AutoNaturalExistingCustomerIntent(input)) return "customer_phone";
  if (h2AutoNaturalReferralsIntent(input)) return "referrals_phone";
  if (h2AutoNaturalNewCustomerIntent(input)) return "choice";
  return null;
}
export function h2AutoIndicatorAnswer(input: string): "yes" | "no" | null {
  const text = normalizeFixedInput(input);
  if (/^(?:1|sim|sim tenho indicador|tenho indicador|tenho um indicador|fui indicad[oa])$/.test(text)) return "yes";
  if (/^(?:2|nao|nao tenho indicador|nao tenho um indicador|nao tenho|sem indicador|nao fui indicad[oa]|ninguem me indicou)$/.test(text)) return "no";
  return null;
}
export function h2AutoFixedHumanRequest(input: string, stage?: string): boolean {
  const text = normalizeFixedInput(input);
  return /^(?:atendente|atendimento humano|falar com atendente|falar com um atendente|quero falar com (?:um )?atendente|preciso de (?:um )?atendente|quero falar com uma pessoa)$/.test(text)
    || ((stage === "referral_phone" || stage === "referral_choice") && text === "6");
}
export function h2AutoFixedResend(input: string): boolean {
  return /^(?:reenviar|reenviar codigo|reenviar o codigo|solicitar novo codigo|pedir novo codigo|enviar novamente|novo codigo)$/.test(normalizeFixedInput(input));
}
export function h2AutoFixedCodeHelp(input: string): boolean {
  const text = normalizeFixedInput(input);
  return /\b(?:codigo|email|e-mail)\b/.test(text) &&
    /\b(?:nao recebi|nao chegou|nao veio|nao recebo|nao tenho|nao encontrei|cade|onde|spam|nao esta chegando|nao consigo receber)\b/.test(text);
}
/** Navigation and non-phone speech never debit phone attempts. Malformed
 * numeric phone submissions still enter the existing strict validator. */
export function h2AutoFixedPhoneAttempt(input: string): boolean {
  const text = normalizeFixedInput(input);
  if (h2AutoNavigationCommand(input) || h2AutoIndicatorAnswer(input) || h2AutoFixedHumanRequest(input)
      || h2AutoFixedResend(input) || /^[0-9]{1,2}$/.test(text)) return false;
  return /^[0-9\s()+.\-–—/]+$/.test(input.trim()) && /\d/.test(input);
}
export function h2AutoFixedCodeAttempt(input: string): boolean {
  return /^[0-9]{6}$/.test(input.trim());
}
export function h2AutoFixedBack(stage: string): H2AutoFixedChoiceStage {
  if (stage === "customer_code") return "customer_phone";
  if (stage === "referrals_code") return "referrals_phone";
  if (stage === "referral_phone") return "referral_choice";
  return "choice";
}
