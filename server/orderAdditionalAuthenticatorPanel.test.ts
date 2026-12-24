import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { additionalAuthenticatorWindow } from "../shared/orderAdditionalAuthenticatorClock";
import { generateTotp } from "./adminAuthenticatorVault";
const card=readFileSync("client/src/components/OrderAdditionalLoginsAdmin.tsx","utf8");
const qr=readFileSync("client/src/components/AuthenticatorQrAdminField.tsx","utf8");
const router=readFileSync("server/routers.ts","utf8");
const live=readFileSync("client/src/components/OrderAdditionalAuthenticatorCode.tsx","utf8");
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
    expect(card).toContain("Boolean(savedAuthCode) && !save.isPending && !saveAuthenticator.isPending");
    expect(card).toContain("CRIAR E VINCULAR");
    expect(card).toContain("saveAuthenticator.mutate({ registrationId, id, ...patch })");
    expect(card).toContain("saveAuthenticator.mutate({ registrationId, id, authCode: '', authenticatorQrAction: 'delete' })");
    expect(live).toContain("onClick={onDelete}");
    expect(card).toContain("authenticatorSecret={savedAuthCode}");
    expect(card).toContain("registrationId={registrationId} id={id} loginTitle={loginTitle}");
    expect(card).toContain('key={registrationId + ":" + row.id}');
    expect(live).toContain("getAdditionalAuthenticatorCodeForAdmin.useQuery(\n    { registrationId, id },");
    expect(live).toContain("code.isFetchedAfterMount && !code.isPlaceholderData && !code.isError");
    expect(live).toContain("gcTime: 0");
    expect(live).not.toContain("!code.isFetching &&");
    expect(live).not.toMatch(/getCodeForOrder|generateTotp|findB2CodeInput|localStorage/);
    expect(live).toContain('role="timer"');
    expect(live).toContain("Troca em 00:");
    expect(live).toContain("expiresAt - Date.now() + 120");
    expect(live).toContain("copyLoginText(current.code)");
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

describe("independent additional login 30-second windows",()=>{
  // Public RFC test vector + synthetic fixture, never production credentials.
  const keyA="GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ",keyB="AAAAAAAAAAAAAAAA";
  it("keeps a leading zero and expires the previous code exactly at the boundary",()=>{
    const snapshot={code:"012345",expiresAt:60_000};
    expect(additionalAuthenticatorWindow(snapshot,30_000)).toMatchObject({status:"valid",code:"012345",seconds:30,progress:100});
    expect(additionalAuthenticatorWindow(snapshot,59_001)).toMatchObject({code:"012345",seconds:1});
    expect(additionalAuthenticatorWindow(snapshot,60_000)).toMatchObject({status:"expired",code:null,seconds:0,progress:0});
  });
  it("uses each card's own server snapshot and renews on the next 30-second window",()=>{
    const a=generateTotp(keyA,59_000),b=generateTotp(keyB,59_000);
    expect(a.code).not.toBe(b.code);
    expect(additionalAuthenticatorWindow(a,59_000).code).toBe(a.code);
    expect(additionalAuthenticatorWindow(b,59_000).code).toBe(b.code);
    expect(additionalAuthenticatorWindow(a,60_000).code).toBeNull();
    const nextA=generateTotp(keyA,60_000),nextB=generateTotp(keyB,60_000);
    expect(additionalAuthenticatorWindow(nextA,60_000)).toMatchObject({code:nextA.code,seconds:30});
    expect(additionalAuthenticatorWindow(nextB,60_000)).toMatchObject({code:nextB.code,seconds:30});
    expect(nextA.code).not.toBe(a.code);
  });
  it("never displays a code for missing, malformed or clearly unsynchronized data",()=>{
    expect(additionalAuthenticatorWindow(null,0).code).toBeNull();
    expect(additionalAuthenticatorWindow({code:"invalid",expiresAt:30_000},0).code).toBeNull();
    expect(additionalAuthenticatorWindow({code:"012345",expiresAt:60_000},0)).toMatchObject({status:"clock",code:null});
  });
});
