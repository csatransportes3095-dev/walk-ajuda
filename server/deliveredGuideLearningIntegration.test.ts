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
    const owner=router.indexOf("resolveGuideOrderOwner(stored,session.phone)",auth);
    expect(router.indexOf("if (!stored || !owner)",owner)).toBeGreaterThan(owner);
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
  it("preserva as mídias e as verificações anteriores de acesso",()=>{
    expect(tracking).toContain("<DeliveredGuideTrackingPanel");
    expect(tracking).toContain("canAccess && showPrimaryPanel");
    expect(page).toContain("guidePlayedRanges(media.played,durationMs)");
    expect(page).toContain('document.visibilityState !== "visible"');
    expect(page).toContain("disabled={!ready||saving}");
    expect(router).toContain("required: z.boolean().default(false)");
    expect(router).toContain('resolveDeliveredGuideVideo(block.videoUrl)?.kind !== "file"');
    expect(page).toContain("Esta página não altera dados nem acesso");
  });
  it("restringe a condição adicional ao card principal e seus autenticadores",()=>{
    const api=read("server/routers.ts");
    const login=api.slice(api.indexOf("  loginData: router({"),api.indexOf("  customerPin: router({"));
    const names=["getForClient","listReleasedForClient","getAdditionalQrForClient","getAuthenticatorCodeForClient","getAuthenticatorQrForClient"];
    for (const [index,name] of names.entries()) {
      const start=login.indexOf("    "+name+": publicProcedure");
      expect(start).toBeGreaterThanOrEqual(0);
      const route=login.slice(start,names[index+1]?login.indexOf("    "+names[index+1]+": publicProcedure"):undefined);
      if (index===1 || index===2) expect(route).not.toContain("canReleaseOrderLoginAfterGuide");
      else {
        expect(route.indexOf("canReadOrderLoginExtras")).toBeGreaterThanOrEqual(0);
        expect(route.indexOf("canReleaseOrderLoginAfterGuide")).toBeGreaterThan(route.indexOf("canReadOrderLoginExtras"));
      }
    }
    expect(router).toContain("items.length === requiredCount && guideAllConfirmed(items)");
    expect(router).toContain("record.subOrderIndex === 0 && currentOrder === orderNumber");
    expect(router).toContain("const session = await requireCustomerSession(sessionToken, customerPhone)");
    expect(tracking).toContain("const deliveredAccess = deliveredStatusAccess;");
    expect(tracking).toContain("const primaryGuideAccess = deliveredAccess && guideComplete;");
    expect(tracking).toContain("primaryConfirmed: primaryGuideAccess &&");
    expect(tracking).toContain("const showPrimaryPanel = primaryGuideAccess &&");
    expect(tracking.slice(tracking.indexOf("const releasedLoginsQuery"),tracking.indexOf("const visibility ="))).toContain("enabled: deliveredAccess");
  });
  it("persiste a notificação no commit da última confirmação, sem alterar as regras de acesso",()=>{
    const learning=read("server/deliveredGuideLearning.ts");
    const notice=read("server/deliveredGuideCompletionNotice.ts");
    const core=read("server/_core/index.ts");
    expect(learning).toContain("if(queueEligible && progress.confirmedAt)");
    expect(learning).toContain("confirmedCompletionIdentity(record,items)");
    expect(learning).toContain("queueGuideCompletionNotice(tx,identity)");
    expect(learning).toContain("SELECT id FROM deliveredOrderGuides WHERE id=");
    expect(notice).toContain("PRIMARY KEY (registrationId,orderNumber)");
    expect(notice).toContain("ON DUPLICATE KEY UPDATE");
    expect(notice).toContain("leaseId");
    expect(notice).toContain("state='retry'");
    expect(notice).toContain("state='accepted'");
    expect(core).toContain("startGuideCompletionNoticeWorker(readGuideCompletionNotice)");
    expect(router).toContain("!result.completionVerified");
    expect(router).toContain("r.primaryLoginReleased=1");
    expect(router).toContain("SELECT 1 AS released FROM orderLoginData");
    expect(router).toContain("completionNoticePhotoKey(profile.profilePhotoUrl");
    expect(notice).not.toContain("loginPassword");
    expect(notice).not.toContain("authCode");
  });
});
