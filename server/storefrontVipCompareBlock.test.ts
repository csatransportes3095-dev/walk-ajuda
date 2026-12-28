import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const source = fs.readFileSync(
  path.resolve(process.cwd(), "client/src/components/StorefrontProductCard.tsx"),
  "utf8",
);

describe("comparação SEM VIP x COM VIP na vitrine", () => {
  it("mostra preço normal e preço VIP no mesmo bloco", () => {
    // The existing horizontal catalog separates the normal total from the
    // member benefit, with membership-specific labels. It no longer uses
    // the older four uppercase strings.
    const normal=source.indexOf('data-testid="storefront-final-price"');
    const benefit=source.indexOf('data-testid="storefront-vip-benefit"');
    const actions=source.indexOf('className="mt-auto"',benefit);
    expect(normal).toBeGreaterThan(0);
    expect(benefit).toBeGreaterThan(normal);
    expect(actions).toBeGreaterThan(benefit);
    const normalBlock=source.slice(normal,benefit);
    expect(normalBlock).toContain('modelHasVipPrice ? "Valor normal" : "Valor final"');
    expect(normalBlock).toContain('effectivePrice ? asMoney(effectivePrice)');
    expect(normalBlock).toContain("const normalPrice = selectedPriceModel.price");
    expect(normalBlock).toContain("applyVipBenefitToPrice(normalPrice, selectedPriceModel, true)");
    expect(normalBlock).toContain("!promoOverrides && selectedPriceModel && hasVipBenefit(selectedPriceModel)");
    const vipBlock=source.slice(benefit,actions);
    expect(vipBlock).toContain('isVipCustomer ? "Seu preço exclusivo" : "Preço exclusivo para membros"');
    expect(vipBlock).toContain("{asMoney(vipPrice)}");
    expect(vipBlock).toContain('!isVipCustomer && <a href={vipHref}');
  });

  it("mantém economia e CTA somente para quem não é VIP", () => {
    expect(source).toContain("Você economiza");
    expect(source).toContain("Você economizou");
    expect(source).toContain("Quero ser VIP");
    expect(source).toContain("!isVipCustomer");
  });

  it("remove o selo redundante de benefício disponível", () => {
    expect(source).not.toContain("BENEFÍCIO VIP DISPONÍVEL");
  });
});
