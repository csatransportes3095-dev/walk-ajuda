import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
const card=readFileSync("client/src/components/OrderAdditionalLoginsAdmin.tsx","utf8");
const qr=readFileSync("client/src/components/AuthenticatorQrAdminField.tsx","utf8");
const router=readFileSync("server/routers.ts","utf8");
describe("additional login authenticator isolation",()=>{
  it("keeps the existing key and QR in one explicit per-login section at the bottom",()=>{
    const panel=card.slice(card.indexOf('data-testid="additional-login-authenticator"'),card.indexOf("export function OrderAdditionalLoginsAdmin"));
    expect(panel).toContain('aria-label={"Chave do autenticador de " + loginTitle}');
    expect(panel).toContain('additionalLoginId={id}');
    expect(panel).toContain('registrationId={registrationId}');
    expect(panel).toContain('Salvar dados e autenticador de ');
    expect(card.indexOf("Texto / Instruções para o cliente")).toBeLessThan(card.indexOf('data-testid="additional-login-authenticator"'));
    expect(card.match(/value=\{draft\.authCode\}/g)).toHaveLength(2);
    expect(card).not.toContain("OrderLoginAuthenticatorCode");
  });
  it("refreshes the saved QR and code by the same pair after saving",()=>{
    expect(card).toContain("getAdditionalQrForAdmin.invalidate({ registrationId, id })");
    expect(card).toContain("getAdditionalAuthenticatorCodeForAdmin.invalidate({ registrationId, id })");
    expect(card).toContain("registrationId, id, ...draft");
    expect(card).toContain("!authenticatorChanged && !save.isPending && !code.isFetching && code.data?.code && seconds > 0");
    expect(card).toContain("disabled={busy}");
    expect(card).toContain("setNewLoginIds");
    expect(card).toContain("autoExpand={newLoginIds.includes(row.id)}");
  });
  it("uses existing protected routes and never falls back to the main QR",()=>{
    expect(qr).toContain("additionalLoginId ? additionalQuery.data : existingQuery.data");
    for(const [from,to] of [["saveAdditional: adminProcedure","deleteAdditional: adminProcedure"],["getAdditionalAuthenticatorCodeForAdmin: adminProcedure","getAdditionalQrForAdmin: adminProcedure"],["getAdditionalQrForAdmin: adminProcedure","getGlobalGroup: adminProcedure"]]){
      const route=router.slice(router.indexOf(from),router.indexOf(to));
      expect(route).toContain("eq(orderAdditionalLogins.registrationId, input.registrationId)");
      expect(route).toContain("eq(orderAdditionalLogins.id, input.id)");
    }
  });
});
