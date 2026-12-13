import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { canSendMediaReceipt, type MediaReceiptContext } from "../shared/h2AutoMediaReceiptPolicy";

const now=1_800_000_000_000;
const ordinary:MediaReceiptContext={
  botEnabled:true,mediaEnabled:true,blocked:false,sessionHours:24,
  session:{stage:"customer",updatedAt:now-1_000,expiresAt:now+60_000,bindingActive:true},
};
describe("H2 AUTO: prioridade de mídias sem interferir nos mecanismos protegidos",()=>{
  it("permite somente aviso configurado para conversa comum ou sem sessão",()=>{
    expect(canSendMediaReceipt(ordinary,now)).toBe(true);
    expect(canSendMediaReceipt({...ordinary,session:{...ordinary.session!,stage:"new"}},now)).toBe(true);
    expect(canSendMediaReceipt({...ordinary,session:null},now)).toBe(true);
  });
  it.each(["choice","customer_menu","new_menu","customer_phone","customer_code","referrals_phone","referrals_code","referral_choice","referral_phone","blocked","released_customer_phone","released_referral_phone","released_referrals_phone","unknown",""])("mídia genérica nunca interfere no estado simulado %s",stage=>{
    expect(canSendMediaReceipt({...ordinary,session:{...ordinary.session!,stage}},now)).toBe(false);
  });
  it("nega aviso quando o atendimento não está disponível, bloqueado ou expirado",()=>{
    for(const context of [
      {...ordinary,botEnabled:false},
      {...ordinary,mediaEnabled:false},
      {...ordinary,blocked:true},
      {...ordinary,session:{...ordinary.session!,bindingActive:false}},
      {...ordinary,session:{...ordinary.session!,expiresAt:now}},
      {...ordinary,session:{...ordinary.session!,updatedAt:now+1}},
      {...ordinary,session:{...ordinary.session!,updatedAt:now-24*3600000}},
      {...ordinary,sessionHours:0},
      {...ordinary,sessionHours:721},
      {...ordinary,session:{...ordinary.session!,updatedAt:NaN}},
      {...ordinary,session:{...ordinary.session!,expiresAt:Infinity}},
    ])expect(canSendMediaReceipt(context,now)).toBe(false);
  });
  it("a consulta exclusiva de mídia só lê dados e devolve um veto, sem carregar a lógica de códigos",()=>{
    const source=readFileSync(new URL("./h2-auto-remote.ts",import.meta.url),"utf8");
    const begin=source.indexOf('app.post("/api/h2-auto/media/receipt-eligibility"');
    const end=source.indexOf("// Persist only the media configuration",begin);
    expect(begin).toBeGreaterThan(0);expect(end).toBeGreaterThan(begin);
    const route=source.slice(begin,end);
    expect(route).toContain("matchesHash(device.token_hash,token)");
    expect(route).toContain("conversationId:z.string()");
    expect(route).toContain("WHERE s.id=");
    expect(route).toContain("AND s.device_id=");
    expect(route).toContain("canSendMediaReceipt(");
    expect(route).toContain("return respond(res,200,{allowed})");
    expect(route).toContain("return deny()");
    expect(route).not.toMatch(/\b(?:INSERT|UPDATE|DELETE|REPLACE|CREATE)\s+(?:INTO|FROM|TABLE|h2_)/i);
    expect(route).not.toMatch(/await\s+(?:ensure|enqueueH2AutoCodeJob|recordH2AutoPhoneFailure|clearH2AutoPhoneFailures|applyH2AutoFixedCopyForDevice|generateOwnSiteCode)\(/);
    expect(route).not.toMatch(/\bcode_(?:hash|expires|attempts)\b/);
    expect(route).not.toContain("req.body.input");
    expect(route).not.toContain("/access/step");
  });
});
