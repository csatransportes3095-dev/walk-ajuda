import type { H2AutoConfirmation } from "../shared/h2AutoConfirmation";
/** WhatsApp text remains short enough for a phone screen; no animated media required. */
export type H2AutoPhoneKind = "cadastro" | "indicador" | "indicacoes";
export type H2AutoPhoneFailure = "formato" | "nao_confirmado";
export const H2_AUTO_PHONE_MAX_ATTEMPTS = 3;

export function h2AutoPhoneFailureMessage(
  kind: H2AutoPhoneKind,
  reason: H2AutoPhoneFailure,
  attempts: number,
  templates?: H2AutoConfirmation,
): string {
  const used = Math.min(H2_AUTO_PHONE_MAX_ATTEMPTS, Math.max(1, Math.floor(attempts)));
  const remaining = H2_AUTO_PHONE_MAX_ATTEMPTS - used;
  const title = kind === "indicador" ? "INDICADOR NÃO VALIDADO" :
    kind === "indicacoes" ? "CONSULTA NÃO VALIDADA" : "CADASTRO NÃO VALIDADO";
  const defaultCause = reason === "formato"
    ? ["Informe um celular válido", "com DDD. Aceitamos espaços,", "hífens, parênteses e +55."]
    : kind === "indicador"
      ? ["Não foi possível localizar", "ou autorizar o indicador", "com esse telefone."]
      : ["Não foi possível localizar", "ou confirmar um cadastro ativo", "com esse telefone."];

  const key: keyof H2AutoConfirmation = reason === "formato" ? (kind === "indicador" ? "referrerPhoneInvalid" : kind === "indicacoes" ? "referralsPhoneInvalid" : "phoneInvalid") : (kind === "indicador" ? "referrerNotFound" : kind === "indicacoes" ? "referralsPhoneNotFound" : "phoneNotFound");
  const cause = templates?.[key]?.trim() ? templates[key].split("\n") : defaultCause;

  if (remaining === 0) {
    const suspension = templates?.suspended?.trim() ||
      "⛔ *ATENDIMENTO SUSPENSO*\n\n🔒 Por segurança, seu atendimento automático foi suspenso.\n\n👨‍💻 Aguarde a liberação pela nossa equipe.";
    const lines = suspension.split("\n");
    return [lines[0], "", "🔢 *3 DE 3 TENTATIVAS UTILIZADAS*", ...lines.slice(1)].join("\n");
  }
  const heading = /\*[^*]+\*/.test(cause[0] || "") ? [] : ["⚠️ *" + title + "*", ""];
  return [
    ...heading, ...cause, "",
    "🔢 *TENTATIVA " + used + " DE 3*",
    (remaining === 1 ? "🟠" : "🟡") + (remaining === 1 ? " *RESTA " : " *RESTAM ") + remaining +
      (remaining === 1 ? " TENTATIVA*" : " TENTATIVAS*"),
    "",
    "🔙 *0* para voltar.",
    "",
    "🏠 *MENU* para início.",
  ].join("\n");
}
