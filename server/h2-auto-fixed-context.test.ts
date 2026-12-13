import {describe,it,expect} from "vitest";
import {readFileSync} from "node:fs";
import {H2_AUTO_CONFIRMATION_DEFAULTS as copy,h2AutoConfirmationSchema,H2_AUTO_CONFIRMATION_GROUPS} from "../shared/h2AutoConfirmation";
import {H2_AUTO_UNKNOWN_REPLY_DEFAULT} from "../shared/h2AutoUnknownReply";
import {h2AutoFixedInitialChoice,h2AutoIndicatorAnswer,h2AutoFixedPhoneAttempt,h2AutoFixedCodeAttempt,h2AutoFixedHumanRequest,h2AutoFixedResend,h2AutoFixedCodeHelp,h2AutoFixedBack} from "./h2-auto-fixed-policy";
import {h2AutoPhoneFailureMessage} from "./h2-auto-phone-attempt-message";
describe("H2 AUTO gabarito aprovado: contexto e proteção",()=>{
  it("contém 29 textos fixos + resposta sem regra, cada um editável",()=>{
    expect(Object.keys(copy)).toHaveLength(29);
    const keys=H2_AUTO_CONFIRMATION_GROUPS.flatMap(g=>g.fields.map(f=>f.key));
    expect(new Set(keys).size).toBe(29);
    expect(h2AutoConfirmationSchema.parse({})).toEqual(copy);
    expect(H2_AUTO_UNKNOWN_REPLY_DEFAULT).toContain("ATENDENTE");
    expect(copy.identificationWelcome).toContain("VOCÊ JÁ É NOSSO CLIENTE?");
    expect(copy.indicatorChoice).toContain("VOCÊ POSSUI UM INDICADOR?");
    expect(copy.newCustomerPrompt).toContain("pessoa que indicou você");
  });
  it("Queria uma conta pergunta SIM/NÃO antes de pedir dados",()=>{
    expect(h2AutoFixedInitialChoice("Queria uma conta")).toBe("choice");
    expect(h2AutoFixedInitialChoice("Queria uma conta 99")).toBeNull();
    for(const text of ["SIM","1","Já sou cliente"]) expect(h2AutoFixedInitialChoice(text)).toBe("customer_phone");
    for(const text of ["NÃO","2","Não sou cliente"]) expect(h2AutoFixedInitialChoice(text)).toBe("referral_choice");
    expect(h2AutoFixedInitialChoice("3")).toBe("referrals_phone");
    expect(h2AutoIndicatorAnswer("1")).toBe("yes");
    expect(h2AutoIndicatorAnswer("SIM")).toBe("yes");
    expect(h2AutoIndicatorAnswer("2")).toBe("no");
    expect(h2AutoIndicatorAnswer("NÃO")).toBe("no");
    expect(h2AutoIndicatorAnswer("Não tenho meu telefone")).toBeNull();
    expect(h2AutoIndicatorAnswer("11987654321")).toBeNull();
  });
  it("comandos e dúvidas não são tentativas de telefone ou código",()=>{
    for(const x of ["1","2","3","6","0","SIM","NÃO","MENU","ATENDENTE","REENVIAR","Não lembro meu telefone","Surf","?","Não recebi meu código"]) {
      expect(h2AutoFixedPhoneAttempt(x)).toBe(false);expect(h2AutoFixedCodeAttempt(x)).toBe(false);
    }
    for(const x of ["11987654321","+55 (11) 98765-4321","1198765432"]) expect(h2AutoFixedPhoneAttempt(x)).toBe(true);
    expect(h2AutoFixedCodeAttempt("123456")).toBe(true);
    expect(h2AutoFixedCodeAttempt("12345")).toBe(false);
    expect(h2AutoFixedCodeHelp("Não recebi meu código")).toBe(true);
    expect(h2AutoFixedCodeHelp("Não tenho meu telefone")).toBe(false);
    expect(h2AutoFixedHumanRequest("ATENDENTE")).toBe(true);
    expect(h2AutoFixedHumanRequest("6","referral_phone")).toBe(true);
    expect(h2AutoFixedHumanRequest("6","customer_code")).toBe(false);
    expect(h2AutoFixedResend("REENVIAR")).toBe(true);
  });
  it("voltar respeita a pergunta anterior",()=>{
    expect(h2AutoFixedBack("referral_phone")).toBe("referral_choice");
    expect(h2AutoFixedBack("referral_choice")).toBe("choice");
    expect(h2AutoFixedBack("referrals_code")).toBe("referrals_phone");
    expect(h2AutoFixedBack("customer_code")).toBe("customer_phone");
  });
  it("contador real sem duplicação de cabeçalhos ou menu depois do bloqueio",()=>{
    const first=h2AutoPhoneFailureMessage("indicador","formato",1,copy);
    expect(first).toContain(copy.referrerPhoneInvalid);
    expect(first).not.toContain("INDICADOR NÃO VALIDADO");
    expect(first).toContain("TENTATIVA 1 DE 3");
    expect(first).toContain("RESTAM 2 TENTATIVAS");
    const second=h2AutoPhoneFailureMessage("indicador","nao_confirmado",2,copy);
    expect(second).toContain("RESTA 1 TENTATIVA");
    const last=h2AutoPhoneFailureMessage("indicador","formato",3,copy);
    expect(last).toContain("ATENDIMENTO SUSPENSO");
    expect(last).toContain("3 DE 3 TENTATIVAS UTILIZADAS");
    expect(last).not.toContain("MENU");
  });
  it("mantém autorização e limites no servidor; reenvio não aceita destino do texto",()=>{
    const source=readFileSync("server/h2-auto-access.ts","utf8");
    expect(source.indexOf('if (s?.stage === "blocked")')).toBeLessThan(source.indexOf("h2AutoFixedHumanRequest(input, s?.stage)"));
    expect(source).toContain("stage='referral_phone'");
    expect(source).toContain("h2AutoFixedPhoneAttempt(input)");
    expect(source).toContain("h2AutoFixedCodeAttempt(input)");
    expect(source).toContain("await activeCustomerBinding(s)");
    expect(source).toContain("code_hash <=> "+String.fromCharCode(36)+"{previous.code_hash}");
    expect(source).toContain('limited("phone:" + phone, 5, hour, now)');
    expect(source).toContain("code_attempts=LEAST(code_attempts+1,5)");
    expect(source).toContain("whatsappQueued ? confirmation.codeSent : confirmation.emailOnlyCodeSent");
    expect(source).toContain('referralEntry ? grant("referrals") : confirmed("customer")');
    expect(source).toContain('confirmed("new")');
    expect(source).toContain("const treeEnabled = false");
  });
  it("campanha transacional preserva backup e altera só os campos de mensagens",()=>{
    const migration=readFileSync("server/h2-auto-fixed-copy.ts","utf8");
    expect(migration).toContain("FOR UPDATE");
    expect(migration).toContain("INSERT INTO h2_auto_short_copy_backups");
    expect(migration).toContain("'$.confirmation'");
    expect(migration).not.toContain("'$.unknownReplyText'");
    expect(migration).not.toContain("H2_AUTO_UNKNOWN_REPLY_DEFAULT");
    expect(migration).not.toContain("h2_auto_access_sessions");
    expect(migration).not.toContain("h2_auto_phone_attempts");
  });
});
