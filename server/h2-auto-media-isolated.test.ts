import { describe, expect, it } from "vitest";
import { h2AutoMediaSchema, mergeH2AutoMediaSettings } from "../shared/h2AutoMediaSettings";
import { findH2AutoGlobalFaq, isH2AutoGlobalSearchEligible } from "../shared/h2AutoGlobalSearch";
import { H2_AUTO_PERSONALIZATION_DEFAULT, getH2AutoPersonalizedReply, type H2AutoFaqRule } from "../shared/h2AutoPersonalization";
import { h2AutoDiagnosticsSchema } from "./h2-auto-diagnostics";

const faq=(id:string,question:string,answer:string,variations="",enabled=true):H2AutoFaqRule=>({id,question,answer,variations,enabled});
const rules=[
  faq("prices","Valores","Resposta de valores"),
  faq("payments","Pagamento","Resposta de pagamento"),
  faq("photo","Agendar foto","Resposta de agendamento"),
  faq("split","Dividir valor","Resposta de parcelamento"),
  faq("disabled","Cupom","Não deve responder","",false),
];

describe("H2 AUTO: configuração independente de mídia",()=>{
  it("mantém categorias existentes e aceita GIF, localização e contato independentes",()=>{
    const old=h2AutoMediaSchema.parse({enabled:true,photoReply:"Minha foto",unknownReply:"Meu desconhecido"});
    expect(old.photoReply).toBe("Minha foto");
    expect(old.gifReply).toBeUndefined();
    const next=h2AutoMediaSchema.parse({...old,gifReply:"GIF",locationReply:"",contactReply:"Contato",globalSearchEnabled:true});
    expect(next.gifReply).toBe("GIF");
    expect(next.locationReply).toBe("");
    expect(next.contactReply).toBe("Contato");
    expect(next.photoReply).toBe("Minha foto");
    expect(next.unknownReply).toBe("Meu desconhecido");
  });
  it("valida os limites sem alterar os existentes",()=>{
    for(const [key,value] of [["cooldownSeconds",14],["maxAudioSeconds",121],["gifReply","a".repeat(3001)],["locationReply",false],["contactReply",5]]){
      expect(h2AutoMediaSchema.safeParse({[String(key)]:value}).success).toBe(false);
    }
    expect(h2AutoMediaSchema.parse({cooldownSeconds:15,maxAudioSeconds:120}).maxAudioSeconds).toBe(120);
  });
  it("preserva as mensagens novas quando um APK antigo salva a central",()=>{
    const previous={media:h2AutoMediaSchema.parse({gifReply:"GIF",locationReply:"",contactReply:"Contato",globalSearchEnabled:true}),
      personalization:{...H2_AUTO_PERSONALIZATION_DEFAULT,faq:rules,enabled:true,globalSearchEnabled:true},
      untouched:{sentinel:"original"}};
    const legacy=h2AutoMediaSchema.parse({enabled:true,audioFallback:"Nova alternativa"});
    const updated=mergeH2AutoMediaSettings(previous,legacy);
    expect(updated.media).toMatchObject({gifReply:"GIF",locationReply:"",contactReply:"Contato",globalSearchEnabled:true,audioFallback:"Nova alternativa"});
    expect(updated.personalization.faq).toBe(previous.personalization.faq);
    expect(updated.untouched).toBe(previous.untouched);
    const old={media:h2AutoMediaSchema.parse({}),personalization:H2_AUTO_PERSONALIZATION_DEFAULT};
    expect(mergeH2AutoMediaSettings(old,legacy).personalization).toBe(old.personalization);
    expect(mergeH2AutoMediaSettings(updated,h2AutoMediaSchema.parse({...updated.media,globalSearchEnabled:false})).personalization.globalSearchEnabled).toBe(false);
  });
});
describe("H2 AUTO: busca complementar de respostas aprovadas",()=>{
  it.each([
    ["Quanto custa?","prices"],
    ["Queria marcar minha foto","photo"],
    ["pagamnto","payments"],
    ["Vocês têm algum jeito de eu dividir o valor?","split"],
  ])("reconhece %s sem inventar resposta",(input,id)=>expect(findH2AutoGlobalFaq(input,rules)?.id).toBe(id));
  it("não escolhe resposta ambígua, assunto sem regra ou regra desligada",()=>{
    expect(findH2AutoGlobalFaq("Quanto custa?",[faq("one","Preço","Resposta um"),faq("two","Valor","Resposta dois")])).toBeNull();
    expect(findH2AutoGlobalFaq("Qual a cor do céu?",rules)).toBeNull();
    expect(findH2AutoGlobalFaq("Quero valores e pagamento",rules)).toBeNull();
    expect(findH2AutoGlobalFaq("cupom",rules)).toBeNull();
    expect(findH2AutoGlobalFaq("Quero pagar?",[faq("x","preço","Resposta X","Pagar")])?.id).toBe("x");
  });
  it.each(["123456","opção dois","código","codgo","meu token","senha","telefone","meu pedido","/H2","sim","dois tres quatro","meu e-mail","meu acesso","99"])("exclui %s da busca inteligente",input=>{
    expect(isH2AutoGlobalSearchEligible(input)).toBe(false);
    expect(findH2AutoGlobalFaq(input,rules)).toBeNull();
  });
  it("mantém precedência normal, exige opção ativa e atendimento autorizado para a nova busca",()=>{
    const config={...H2_AUTO_PERSONALIZATION_DEFAULT,enabled:true,globalSearchEnabled:true,faq:rules};
    expect(getH2AutoPersonalizedReply("Valores",config,{stage:"authorized"})?.faqId).toBe("prices");
    expect(getH2AutoPersonalizedReply("Quanto custa?",config,{stage:"authorized"})?.faqId).toBe("prices");
    expect(getH2AutoPersonalizedReply("Quanto custa?",{...config,globalSearchEnabled:false},{stage:"authorized"})).toBeNull();
    expect(getH2AutoPersonalizedReply("Quanto custa?",config)).toBeNull();
    for(const stage of ["choice","customer_phone","referrals_phone","referral_phone","referral_choice"] as const)
      expect(getH2AutoPersonalizedReply("Quanto custa?",config,{stage})).toBeNull();
    expect(getH2AutoPersonalizedReply("Quanto custa?",{...config,enabled:false},{stage:"authorized"})).toBeNull();
    expect(getH2AutoPersonalizedReply("Quanto custa?",config,{stage:"choice",publicQuestionAfterNavigation:true})?.faqId).toBe("prices");
    for(const stage of ["customer_phone","referrals_phone","referral_phone","referral_choice"] as const)
      expect(getH2AutoPersonalizedReply("Quanto custa?",config,{stage,publicQuestionAfterNavigation:true})).toBeNull();
    for(const text of ["1","2","3","123456","Meu código","Quero validar minha senha"])
      expect(getH2AutoPersonalizedReply(text,config,{stage:"choice",publicQuestionAfterNavigation:true})).toBeNull();
  });
});
describe("H2 AUTO: diagnóstico agregado de mídias",()=>{
  const baseline={apkVersion:"test",apkVersionCode:128,mediaEnabled:true,transcribeConfigured:true,recordAudioPermission:true,listenerConnected:true,statusCode:"MEDIA_DETECTED",statusAt:1,androidErrorCode:0,replyStatusCode:"MEDIA_SENT",replyStatusAt:1};
  const photo={kind:"photo",detected:3,accepted:2,skipped:1,failed:0,lastResult:"SEND_ACCEPTED",lastAt:1};
  it("mantém compatibilidade anterior e aceita contadores fixos",()=>{
    expect(h2AutoDiagnosticsSchema.safeParse(baseline).success).toBe(true);
    expect(h2AutoDiagnosticsSchema.safeParse({...baseline,mediaRecognition:[photo]}).success).toBe(true);
  });
  it("não aceita conteúdo privado, códigos arbitrários, duplicação ou valores fora dos limites",()=>{
    for(const entry of [{...photo,transcript:"texto privado"},{...photo,uri:"content://private"},{...photo,kind:"personal"},{...photo,lastResult:"CONFIRMED"},{...photo,detected:1000001}]){
      expect(h2AutoDiagnosticsSchema.safeParse({...baseline,mediaRecognition:[entry]}).success).toBe(false);
    }
    expect(h2AutoDiagnosticsSchema.safeParse({...baseline,mediaRecognition:[photo,photo]}).success).toBe(false);
  });
});
