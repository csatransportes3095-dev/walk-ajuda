import { describe,it,expect } from "vitest";
import { readFileSync } from "node:fs";
import { siteAccessDecision } from "./siteAccessPolicy";
const read=(path:string)=>readFileSync(path,"utf8");
describe("Orientações: integração isolada",()=>{
  const router=read("server/routers/deliveredOrderGuide.ts");
  const tracking=read("client/src/pages/OrderTracking.tsx");
  const page=read("client/src/pages/DeliveredOrderGuidePage.tsx");
  it("revalida sessão e proprietário antes de gravar progresso",()=>{
    const start=router.indexOf("async function authorizedLearningGuide");
    const auth=router.indexOf("await requireCustomerSession(input.customerSessionToken)",start);
    const owner=router.indexOf("sameDeliveredGuideCustomerPhone(session.phone, record.customerPhone)",auth);
    expect(start).toBeGreaterThan(0);
    expect(auth).toBeGreaterThan(start);
    expect(owner).toBeGreaterThan(auth);
    expect(router).toContain("return saveGuideLearning(record,blocks,input.sample)");
    expect(router).toContain('learningForOrder: adminProcedure');
  });
  it("permite apenas o endpoint exato de progresso na rota individual",()=>{
    const decide=(pathname:string)=>siteAccessDecision({mode:"blocked",pathname,hasAdminSession:false,hasAuthorizedSession:false});
    expect(decide("/api/trpc/deliveredOrderGuide.recordLearning")).toBe("allow");
    expect(decide("/api/trpc/deliveredOrderGuide.recordLearning,deliveredOrderGuide.saveGlobal")).toBe("deny");
    expect(decide("/api/trpc/deliveredOrderGuide.learningForOrder")).toBe("deny");
    expect(decide("/api/trpc/deliveredOrderGuide.learningForTracking")).toBe("deny");
  });
  it("mantém a confirmação independente das regras de acesso e preserva as mídias",()=>{
    expect(tracking).toContain("<DeliveredGuideTrackingPanel");
    expect(tracking).toContain("canAccess && showPrimaryPanel");
    expect(page).toContain("guidePlayedRanges(media.played,durationMs)");
    expect(page).toContain('document.visibilityState !== "visible"');
    expect(page).toContain("disabled={!ready||saving}");
    expect(router).toContain("required: z.boolean().default(false)");
    expect(router).toContain('resolveDeliveredGuideVideo(block.videoUrl)?.kind !== "file"');
    expect(page).toContain("Esta página não altera dados nem acesso");
  });
});
