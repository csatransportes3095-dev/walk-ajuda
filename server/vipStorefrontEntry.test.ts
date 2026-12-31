import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { VipStorefrontBanner } from "../client/src/components/VipStorefrontBanner";
import {resolveStorefrontServiceHub} from "../client/src/components/StorefrontServiceHub";
import { vipStorefrontAction, vipStorefrontHref, vipStorefrontPlan, type VipStorefrontMembership } from "../shared/vipStorefront";
import { DEFAULT_VIP_PROTECTION_COPY, VIP_PROTECTION_KEY, defaultVipProtectionConfig, readVipProtectionConfig, selectVipProtectionOffer, serializeVipProtectionConfig, vipProtectionHref, vipProtectionPageCopy, type VipProtectionConfig } from "../shared/vipProtectionOffer";

const settings = { vip_membership_enabled: "1", vip_membership_title: "H2 VIP Teste", vip_membership_price: "49,90", vip_membership_days: "15", vip_membership_benefit_1: "Benefício configurado", [VIP_PROTECTION_KEY]:serializeVipProtectionConfig({...defaultVipProtectionConfig(),global:{...DEFAULT_VIP_PROTECTION_COPY,title:"H2 VIP Teste",benefit1:"Benefício configurado",cta:"Quero ser VIP"}}) };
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
    expect(home.indexOf("const visibleProducts =")).toBeLessThan(banner);
    expect(home).toContain("catalog={vipProtectionCatalog}");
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

describe("H2 VIP protection display configuration",()=>{
 const global={...DEFAULT_VIP_PROTECTION_COPY,title:"Proteção global",cta:"Conhecer garantia"};
 const campaign={...global,productId:101,optionId:201,placement:"both" as const,title:"Campanha de teste"};
 const config:VipProtectionConfig={...defaultVipProtectionConfig(),global,campaigns:[campaign],featured:"101:201"};
 it("uses real plan price/days, text markup, no image or animation and no discount claim by default",()=>{
  const html=render({vip_membership_price:"29,90",vip_membership_days:"30"});
  expect(html).toContain('data-testid="vip-mark-title"');
  expect(html).toContain('data-testid="vip-mark-duration"');
  expect(html).toContain("30 DIAS");
  expect(html).toContain("R$ 29,90");
  expect(html).not.toContain("<img");
  expect(html).not.toContain("animate-");
  expect(html).not.toContain("Pague menos");
 });
 it("limits campaign to the exact catalog target and falls back when unavailable",()=>{
  const entry={placement:"entry" as const,membership:inactive};
  expect(selectVipProtectionOffer(config,{...entry,catalog:[{productId:101,optionId:201}]} )?.copy.title).toBe("Campanha de teste");
  expect(selectVipProtectionOffer(config,{...entry,catalog:[{productId:101,optionId:202}]} )?.copy.title).toBe("Proteção global");
  expect(selectVipProtectionOffer(config,{...entry,catalog:[{productId:101,optionId:201}],allowCampaigns:false})?.campaignKey).toBeNull();
  expect(selectVipProtectionOffer(config,{placement:"product",membership:inactive,target:{productId:101,optionId:201}})?.campaignKey).toBe("101:201");
  expect(selectVipProtectionOffer(config,{placement:"product",membership:inactive,target:{productId:101,optionId:202}})).toBeNull();
 });
 it("honors enabled, placement and audience without altering membership",()=>{
  const c={...config,campaigns:[{...campaign,audience:"nonactive" as const}],global:{...global,enabled:false}};
  expect(selectVipProtectionOffer(c,{placement:"entry",membership:active,catalog:[{productId:101,optionId:201}]})).toBeNull();
  expect(selectVipProtectionOffer(c,{placement:"entry",membership:{...inactive,isLoading:true},catalog:[{productId:101,optionId:201}]})).toBeNull();
  expect(selectVipProtectionOffer(c,{placement:"entry",membership:inactive,catalog:[{productId:101,optionId:201}]} )?.campaignKey).toBe("101:201");
  expect(vipProtectionPageCopy(c,"101:201",active).title).toBe(global.title);
 });
 it("persists plain text, rejects malformed or excessive input and keeps the CTA internal",()=>{
  expect(readVipProtectionConfig({[VIP_PROTECTION_KEY]:serializeVipProtectionConfig(config)})).toEqual(config);
  expect(readVipProtectionConfig({[VIP_PROTECTION_KEY]:"broken"})).toEqual(defaultVipProtectionConfig());
  expect(vipProtectionHref("//outside.example","101:201")).toBe("/vip?returnTo=%2Flogin&vipCampaign=101%3A201");
  expect(vipProtectionHref("/","bad&redirect=evil")).toBe("/vip?returnTo=%2F");
  expect(render({...settings,[VIP_PROTECTION_KEY]:serializeVipProtectionConfig({...config,global:{...global,title:"<script>alert(1)</script>"}})})).not.toContain("<script>");
 });
});
