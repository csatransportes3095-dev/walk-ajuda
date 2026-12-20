import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolveReleasedLoginVisibility } from "../shared/orderLoginVisibility";

describe("order login visibility and existing delivery rules",()=>{
  it.each([
    [true,true,[],true,[]],
    [true,false,[2],false,[2]],
    [true,true,[2],true,[2]],
    [true,false,[],false,[]],
    [false,true,[2],false,[]],
  ] as const)("shows only confirmed releases (access %s, primary %s, additional %j)",(access,primaryConfirmed,ids,primary,additionalIds)=>{
    expect(resolveReleasedLoginVisibility({access,primaryConfirmed,additionalConfirmed:true,additionalIds:ids})).toEqual({primary,additionalIds});
  });
  it("never uses stale additional rows after permission or query failure",()=>{
    expect(resolveReleasedLoginVisibility({access:true,primaryConfirmed:false,additionalConfirmed:false,additionalIds:[2]})).toEqual({primary:false,additionalIds:[]});
    expect(resolveReleasedLoginVisibility({access:false,primaryConfirmed:true,additionalConfirmed:true,additionalIds:[2]})).toEqual({primary:false,additionalIds:[]});
  });
  it("keeps the existing normal flow for one populated card, excluding empty cards",()=>{
    const admin=readFileSync("client/src/pages/AdminOrders.tsx","utf8");
    const selection=admin.slice(admin.indexOf("const requestFolderDelivery"),admin.indexOf("const handleUpdateStatus ="));
    expect(selection.match(/preview\.items\.length <= 1/g)).toHaveLength(2);
    expect(selection.match(/preview\.items\.map\(item => item\.key\)/g)).toHaveLength(2);
    const router=readFileSync("server/routers.ts","utf8");
    const preview=router.slice(router.indexOf("getDeliverySelection: adminProcedure"),router.indexOf("listAdditional: adminProcedure"));
    expect(preview).toContain("additional.filter(populated)");
    expect(preview).toContain("items.length > 1");
    const delivery=router.slice(router.indexOf("let releaseKeys: string[] | null = null"),router.indexOf("// Save the release selection BEFORE"));
    expect(delivery).toContain("additional.filter(filled)");
    expect(delivery).toContain("available.length > 1 && input.releasedLoginKeys === undefined");
    expect(delivery).toContain("selected.some(key => !available.includes(key))");
  });
  it("does not render cached private dialogs without a current release",()=>{
    const client=readFileSync("client/src/pages/OrderTracking.tsx","utf8");
    expect(client).toContain("primaryReleased && qrExpanded");
    expect(client).toContain("{additionalQrAllowed && (");
    expect(client).toContain("if (!primaryReleased) setQrExpanded(false)");
    expect(client).toContain("if (!additionalQrAllowed) setAdditionalQrId(null)");
    expect(client).toContain("additionalConfirmed: releasedLoginsQuery.isSuccess && !releasedLoginsQuery.isPlaceholderData");
    expect(client).toContain("primaryReleased && loginDataQuery.data");
    expect(client).toContain("visibility.additionalIds.length === 0");
  });
  it("removes obsolete editor fields while preserving stored legacy data",()=>{
    const card=readFileSync("client/src/components/OrderAdditionalLoginsAdmin.tsx","utf8");
    expect(card).not.toContain("Link de acesso ao e-mail");
    expect(card).not.toContain("Identificação do cartão");
    expect(card).toContain("emailLink: undefined,");
    expect(card).toContain('className="order-login-fields-grid"');
    expect(card).toContain("Remover login");
  });
});
