import { formatBrazilMoney, parseBrazilMoney } from "./vipPricing";
import { VIP_RENEWAL_DAYS } from "./vipManualPayment";

export const VIP_STOREFRONT_THEMES = [
  { id: "gold", label: "Dourado e roxo" },
  { id: "violet", label: "Roxo" },
  { id: "emerald", label: "Verde" },
  { id: "blue", label: "Azul" },
] as const;
export type VipStorefrontTheme = typeof VIP_STOREFRONT_THEMES[number]["id"];
export function normalizeVipStorefrontTheme(value: unknown): VipStorefrontTheme {
  return value === "violet" || value === "emerald" || value === "blue" ? value : "gold";
}

export type VipStorefrontMembership = {
  isVipCustomer: boolean;
  membershipActive: boolean;
  unlimited: boolean;
  daysLeft: number;
  status: string;
  isLoading?: boolean;
};

export function vipStorefrontPlan(settings: Record<string, string> | undefined) {
  if (!settings || settings.vip_membership_enabled === "0" || settings.vip_storefront_visible === "0") return null;
  const price = parseBrazilMoney(settings.vip_membership_price);
  const days = Math.max(1, Math.floor(Number(settings.vip_membership_days || 30) || 30));
  return {
    title: settings.vip_membership_title?.trim() || "H2 VIP",
    subtitle: settings.vip_membership_subtitle?.trim() || "Pague menos nos modelos e categorias com benefício VIP.",
    priceLabel: Number.isFinite(price) && price > 0 ? formatBrazilMoney(price) : null,
    days: Number.isFinite(days) ? days : 30,
    benefits: [
      settings.vip_membership_benefit_1?.trim() || "Preços especiais em modelos e categorias selecionados",
      settings.vip_membership_benefit_2?.trim() || "Acesso a opções exclusivas marcadas como SOMENTE VIP",
      settings.vip_membership_benefit_3?.trim() || "Compare o preço normal e o preço VIP antes de comprar",
    ],
    theme: normalizeVipStorefrontTheme(settings.vip_storefront_theme),
  };
}

export function vipStorefrontAction(membership: VipStorefrontMembership) {
  if (membership.membershipActive && membership.unlimited) return { label: "Ver meu VIP", status: "Seu VIP está ativo • sem vencimento", showOffer: false, active: true };
  if (membership.membershipActive && membership.daysLeft <= VIP_RENEWAL_DAYS && membership.daysLeft >= 0) return { label: "Renovar meu VIP", status: membership.daysLeft === 0 ? "VIP próximo do vencimento" : "VIP ativo • " + membership.daysLeft + (membership.daysLeft === 1 ? " dia restante" : " dias restantes"), showOffer: true, active: true };
  if (membership.membershipActive) return { label: "Ver meu VIP", status: "Seu VIP está ativo", showOffer: false, active: true };
  if (membership.status === "expired" || membership.status === "cancelled") return { label: "Reativar meu VIP", status: "VIP sem assinatura", showOffer: true, active: false };
  if (membership.isVipCustomer) return { label: "Conhecer o plano VIP", status: "Você possui acesso VIP", showOffer: true, active: false };
  if (membership.isLoading) return { label: "Conhecer o VIP", status: "", showOffer: true, active: false };
  return { label: "Quero ser VIP", status: "", showOffer: true, active: false };
}

export function vipStorefrontHref(returnTo: string) {
  const safe = returnTo.startsWith("/") && !returnTo.startsWith("//") && !/[\\\u0000-\u001f\u007f]/.test(returnTo) ? returnTo : "/login";
  return "/vip?" + new URLSearchParams({ returnTo: safe }).toString();
}
