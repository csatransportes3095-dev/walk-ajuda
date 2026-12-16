export function vipActiveNoticeHref(customer: { active: boolean; phone: string; name?: string; unlimited?: boolean; expiresAtMs?: number | null }, now = Date.now()) {
  if (!customer.active || (!customer.unlimited && (!customer.expiresAtMs || customer.expiresAtMs <= now))) return null;
  const digits = String(customer.phone || "").replace(/\D/g, "");
  const phone = digits.length === 10 || digits.length === 11 ? "55" + digits : /^55\d{10,11}$/.test(digits) ? digits : "";
  if (!phone) return null;
  const validity = customer.unlimited ? "Sem vencimento" : new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo" }).format(new Date(customer.expiresAtMs!));
  const message = "Olá" + (customer.name ? ", " + customer.name : "") + "! 👑 Seu H2 VIP está ativo.\nValidade: " + validity + ".\nVocê já pode aproveitar os benefícios VIP na vitrine.\nEquipe H2";
  return "https://wa.me/" + phone + "?text=" + encodeURIComponent(message);
}
