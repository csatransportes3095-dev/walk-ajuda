import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { VipStorefrontBanner } from "../client/src/components/VipStorefrontBanner";
import {resolveStorefrontServiceHub} from "../client/src/components/StorefrontServiceHub";
import { vipStorefrontAction, vipStorefrontHref, vipStorefrontPlan, type VipStorefrontMembership } from "../shared/vipStorefront";

const settings = { vip_membership_enabled: "1", vip_membership_title: "H2 VIP Teste", vip_membership_price: "49,90", vip_membership_days: "15", vip_membership_benefit_1: "Benefício configurado" };
const inactive: VipStorefrontMembership = { isVipCustomer: false, membershipActive: false, unlimited: false, daysLeft: 0, status: "none" };
const active = { ...inactive, isVipCustomer: true, membershipActive: true, daysLeft: 20, status: "active" };
const render = (config: Record<string, string> | undefined, member = inactive) =>
  renderToStaticMarkup(createElement(VipStorefrontBanner, { settings: config, membership: member, returnTo: "/login?categoria=Uber" }));

describe("independent H2 VIP storefront entry", () => {
  it("renders an independent subscription CTA from ADM settings", () => {
    const html = render(settings);
    expect(html).toContain('data-testid="storefront-vip-banner"');
    expect(html).toContain("H2 VIP Teste");
    expect(html).toContain("R$ 49,90");
    expect(html).toContain("Benefício configurado");
    expect(html).toContain("Quero ser VIP");
    expect(html).toContain("/vip?returnTo=%2Flogin%3Fcategoria%3DUber");
    expect(html).not.toContain("product=");
    expect(html).toContain("min-h-[44px]");
  });
  it("hides until settings load, when global VIP is off or the ADM hides the banner", () => {
    expect(render(undefined)).toBe("");
    expect(render({ ...settings, vip_membership_enabled: "0" })).toBe("");
    expect(render({ ...settings, vip_storefront_visible: "0" })).toBe("");
    expect(render({ ...settings, vip_storefront_visible: "1" })).not.toBe("");
  });
  it("does not invent the subscription price", () => {
    expect(render({ ...settings, vip_membership_price: "" })).toContain("Consulte o valor");
    expect(vipStorefrontPlan({ ...settings, vip_membership_price: "-3" })?.priceLabel).toBeNull();
  });
  it("uses a safe theme and preserves admin configuration", () => {
    expect(vipStorefrontPlan({ ...settings, vip_storefront_theme: "blue" })?.theme).toBe("blue");
    expect(vipStorefrontPlan({ ...settings, vip_storefront_theme: "unknown" })?.theme).toBe("gold");
    expect(render({ ...settings, vip_storefront_theme: "emerald" })).toContain("bg-emerald-300");
    expect(vipStorefrontHref("//outside.example")).toBe("/vip?returnTo=%2Flogin");
  });
  it("adapts to active, expiring, expired, unlimited and legacy access", () => {
    expect(render(settings, active)).toContain("Seu VIP está ativo");
    expect(render(settings, active)).not.toContain("Quero ser VIP");
    expect(render(settings, { ...active, daysLeft: 7 })).not.toContain("Renovar meu VIP");
    expect(render(settings, { ...active, daysLeft: 4 })).not.toContain("Renovar meu VIP");
    expect(render(settings, { ...active, daysLeft: 3 })).toContain("Renovar meu VIP");
    expect(render(settings, { ...inactive, status: "cancelled" })).toContain("Reativar meu VIP");
    expect(render(settings, { ...inactive, status: "cancelled" })).toContain("VIP sem assinatura");
    expect(render(settings, { ...inactive, status: "expired" })).toContain("Reativar meu VIP");
    const unlimited = render(settings, { ...active, unlimited: true });
    expect(unlimited).toContain("sem vencimento");
    expect(unlimited).not.toContain("R$ 49,90");
    expect(unlimited).not.toContain("Renovar meu VIP");
    expect(vipStorefrontAction({ ...inactive, isVipCustomer: true }).label).toBe("Conhecer o plano VIP");
  });
  it("mounts before catalog filters and keeps original product and installment actions", () => {
    const home = readFileSync("client/src/pages/Home.tsx", "utf8");
    const banner = home.indexOf("<VipStorefrontBanner");
    expect(banner).toBeGreaterThan(0);
    expect(banner).toBeLessThan(home.indexOf("const visibleProducts =", banner));
    expect(banner).toBeLessThan(home.indexOf("<StorefrontFilters", banner));
    expect(home).toContain('<StorefrontServiceHub settings={settings} schedule={myActiveScheduleQuery.data} />');
    expect(resolveStorefrontServiceHub(undefined).actions.find(a=>a.key==="vip")?.href).toBe("/parcelas-vip");
    expect(resolveStorefrontServiceHub({home_shortcut_vip_url:"/parcelas-vip?origem=adm"}).actions.find(a=>a.key==="vip")?.href).toBe("/parcelas-vip?origem=adm");
    expect(home).toContain("onBuy={(tier, priceModel) => startDirectOptionCheckout");
    expect(home).toContain("applyVipBenefitToPrice(model.price, model, isVipCustomer)");
  });
  it("uses existing admin-only settings update and existing payment flow", () => {
    const admin = readFileSync("client/src/pages/AdminVip.tsx", "utf8");
    const page = readFileSync("client/src/pages/VipPage.tsx", "utf8");
    expect(admin).toContain("vip_storefront_visible: form.storefrontVisible");
    expect(admin).toContain("vip_storefront_theme: normalizeVipStorefrontTheme");
    expect(admin).toContain("trpc.settings.update.useMutation");
    expect(page).toContain("trpc.vipMemberships.manualPayment.plan.useQuery");
    expect(page).toContain("navigator.clipboard.writeText(pixKey)");
    expect(page).toContain("https://wa.me/");
    expect(page).toContain("VIP sem assinatura");
    expect(page).toContain("onMembership={setVerified}");
    expect(page).toContain("canPay ? ");
  });
});
