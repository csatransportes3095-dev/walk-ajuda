import {beforeEach,afterEach,describe,it,expect,vi} from "vitest";
import {createHash,createHmac} from "node:crypto";
import {H2_AUTO_CONFIRMATION_DEFAULTS as copy} from "../shared/h2AutoConfirmation";
import {H2_AUTO_UNKNOWN_REPLY_DEFAULT} from "../shared/h2AutoUnknownReply";
const mocks=vi.hoisted(()=>({
  execute:vi.fn(),transaction:vi.fn(),failure:vi.fn(),clear:vi.fn(),send:vi.fn(),queue:vi.fn(),referral:vi.fn(),
}));
vi.mock("drizzle-orm",()=>({sql:(strings:TemplateStringsArray,...params:unknown[])=>({text:strings.join("?"),params})}));
vi.mock("./db",()=>({getDb:async()=>({execute:mocks.execute,transaction:mocks.transaction})}));
vi.mock("./customerAccess",()=>({
  normalizeCustomerPhone:(v:unknown)=>String(v??"").replace(/\D/g,"").replace(/^55(?=\d{10,11}$)/,""),
  normalizeCustomerEmail:(v:unknown)=>String(v??"").trim().toLowerCase(),
}));
vi.mock("./siteAccessOwnCodes",()=>({generateOwnSiteCode:()=>"123456"}));
vi.mock("./referral",()=>({resolveReferralDeclaration:mocks.referral}));
vi.mock("./h2-auto-order-email",()=>({sendH2AutoOrderCode:mocks.send}));
vi.mock("./h2-auto-validation-blocks",()=>({recordH2AutoPhoneFailure:mocks.failure,clearH2AutoPhoneFailures:mocks.clear}));
vi.mock("./h2-auto-customer-profile-guidance",()=>({h2AutoCustomerNeedsProfileUpdate:()=>false,selectH2AutoCustomerByPhone:(rows:any[])=>rows[0]??null}));
vi.mock("./h2-auto-learning",()=>({recordH2AutoUnknownQuestion:vi.fn(),safeH2AutoUnknownQuestion:()=>false}));
vi.mock("./h2-auto-code-jobs",()=>({enqueueH2AutoCodeJob:mocks.queue}));
vi.mock("./h2-auto-fixed-copy",()=>({applyH2AutoFixedCopyForDevice:vi.fn()}));
import {registerH2AutoAccessRoutes} from "./h2-auto-access";

const digest=(v:string)=>createHash("sha256").update(v).digest("hex");
const device="a".repeat(24), token="b".repeat(64), conversation="c".repeat(64);
const secret="test-secret-".repeat(4), sid=digest(device+"|"+conversation);
const customer={id:71,phone:"11987654321",email:"cliente@example.invalid",blocked:0};
const hash=createHmac("sha256",secret).update("h2-auto-access:"+sid+":123456").digest("hex");
let session:any, codeDebits:number;
let liveOverrides:Record<string,unknown>;
const atStage=(stage:string,extra:object={})=>({
  id:sid,device_id:device,stage,customer_id:null,referrer_id:null,customer_phone_hash:null,customer_email_hash:null,
  code_hash:null,code_expires:null,code_attempts:0,resend_after:0,expires_at:0,updated_at:Date.now(),...extra,
});
const bound=(extra:object={})=>atStage("customer_code",{
  customer_id:customer.id,customer_phone_hash:digest(customer.phone),customer_email_hash:digest(customer.email),
  code_hash:hash,code_expires:Date.now()+300000,...extra,
});
let handler:any;
registerH2AutoAccessRoutes({post:(path:string,fn:any)=>{if(path==="/api/h2-auto/access/step")handler=fn;}} as any);
async function invoke(input:string,inputKind?:string) {
  let status=0,body:any;
  const res:any={status:(n:number)=>{status=n;return res;},set:()=>res,json:(v:any)=>{body=v;return res;}};
  await handler({header:(k:string)=>k==="x-h2-device-id"?device:k==="x-h2-device-token"?token:"",body:{conversationId:conversation,input,...(inputKind?{inputKind}:{})}},res);
  expect(status).toBe(200);
  return body;
}
beforeEach(()=>{
  vi.clearAllMocks();
  vi.stubEnv("H2_SITE_ACCESS_SECRET",secret);
  session=atStage("choice");codeDebits=0;liveOverrides={};
  mocks.failure.mockResolvedValue({accepted:true,attempts:1,blocked:false});
  mocks.clear.mockResolvedValue(undefined);
  mocks.send.mockResolvedValue(undefined);
  mocks.queue.mockResolvedValue(undefined);
  mocks.referral.mockResolvedValue({issue:null,linkedReferrer:{id:8}});
  mocks.transaction.mockImplementation(async(fn:any)=>fn({execute:mocks.execute}));
  mocks.execute.mockImplementation(async(q:any)=>{
    const {text:t,params:p}=q;
    if(t.includes("SELECT token_hash FROM h2_auto_devices"))return [[{token_hash:digest(token)}]];
    if(t.includes(" AS active")&&t.includes("FROM h2_auto_devices"))return [[{active:"true"}]];
    if(t.includes("SELECT device_id FROM h2_auto_learning_optin"))return [[{device_id:device}]];
    if(t.includes(" AS confirmation_json"))return [[{bot_on:"true",identity_on:"true",session_hours:24,confirmation_json:copy,personalization_json:{enabled:false},collection_on:"false",unknown_reply:H2_AUTO_UNKNOWN_REPLY_DEFAULT,local_rules:[],...liveOverrides}]];
    if(t.includes("SELECT * FROM h2_auto_access_sessions"))return [session?[session]:[]];
    if(t.includes("SELECT id,phone,email FROM customers"))return [[customer]];
    if(t.includes("SELECT phone FROM customers"))return [[{phone:customer.phone}]];
    if(t.includes("SELECT id,phone,email,blocked"))return [[customer]];
    if(t.includes("SELECT hits FROM h2_auto_access_limits"))return [[{hits:1}]];
    if(t.includes("INSERT INTO h2_auto_access_sessions"))session=atStage("choice");
    if(t.includes("UPDATE h2_auto_access_sessions SET ? WHERE")&&p[0]?.text?.includes("stage=?"))session.stage=p[0].params[0];
    if(t.includes("SET stage='referral_phone'")&&session?.stage==="referral_choice")session.stage="referral_phone";
    if(t.includes("SET stage='new'"))session.stage="new";
    if(t.includes("SET code_attempts=LEAST"))codeDebits++;
    if(t.includes("stage='customer',code_hash=NULL"))session.stage="customer";
    if(t.includes("code_hash=?,code_expires=?,code_attempts=0"))session.stage=p[0];
    return [{affectedRows:1}];
  });
});
afterEach(()=>vi.unstubAllEnvs());
describe("H2 AUTO: rota de atendimento, sem envios ou banco reais",()=>{
  it("reproduz conta nova e interpreta SIM/NÃO de acordo com a pergunta",async()=>{
    expect((await invoke("Queria uma conta")).message).toBe(copy.identificationWelcome);
    expect((await invoke("2")).message).toBe(copy.indicatorChoice);
    expect(session.stage).toBe("referral_choice");
    expect((await invoke("NÃO")).message).toBe(copy.noIndicatorMessage);
    expect((await invoke("SIM")).message).toBe(copy.newCustomerPrompt);
    expect(session.stage).toBe("referral_phone");
    expect((await invoke("1")).message).toBe(copy.newCustomerPrompt);
    expect(mocks.failure).not.toHaveBeenCalled();
    expect((await invoke("0")).message).toBe(copy.indicatorChoice);
    expect((await invoke("0")).message).toBe(copy.identificationWelcome);
    expect(mocks.clear).not.toHaveBeenCalled();
  });
  it("separa cliente, indicador e indicações; pergunta não debita tentativas",async()=>{
    expect((await invoke("SIM")).message).toBe(copy.existingCustomerPrompt);
    expect((await invoke("Não lembro meu telefone cadastrado")).message).toBe(copy.existingCustomerPrompt);
    liveOverrides.unknown_reply_explicit="true";
    expect((await invoke("Não lembro meu telefone cadastrado")).message).toContain("ATENDENTE");
    liveOverrides={};
    expect(mocks.failure).not.toHaveBeenCalled();
    expect((await invoke("MENU")).message).toBe(copy.identificationWelcome);
    expect((await invoke("3")).message).toBe(copy.phonePrompt);
    session=atStage("referral_phone");
    expect((await invoke("Não tenho meu telefone")).message).not.toBe(copy.noIndicatorMessage);
    expect(mocks.failure).not.toHaveBeenCalled();
    expect((await invoke("1198765432")).message).toContain("TENTATIVA 1 DE 3");
    expect(mocks.failure).toHaveBeenCalledOnce();
    expect((await invoke(customer.phone)).message).toBe(copy.indicatorConfirmed);
  });
  it("não envia a mensagem histórica implícita e respeita a origem de áudio",async()=>{
    expect(await invoke("Uma dúvida sem regra")).toEqual({state:"tree_disabled",audience:"new_open",message:""});
    liveOverrides={unknown_reply:"Resposta de texto salva no ADM",unknown_reply_explicit:"true"};
    expect((await invoke("Uma dúvida sem regra")).message).toBe("Resposta de texto salva no ADM");
    expect(await invoke("Uma dúvida sem regra","audio_transcribed")).toEqual({state:"tree_disabled",audience:"new_open",message:""});
    liveOverrides.local_rules=[{trigger:"Uma dúvida sem regra",reply:"Resposta local cadastrada",enabled:true,mode:"exact"}];
    expect(await invoke("Uma dúvida sem regra","audio_transcribed")).toEqual({state:"tree_disabled",audience:"new_open",message:""});
    expect(session.stage).toBe("choice");
    expect(mocks.failure).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it("pesquisa pergunta pública transcrita antes de alternativa, sem avançar a identificação",async()=>{
    liveOverrides={personalization_json:{enabled:true,globalSearchEnabled:true,faq:[
      {id:"valores",question:"Valores",variations:"",answer:"Resposta de valores aprovada no ADM",enabled:true}
    ]},unknown_reply:"Mensagem alternativa",unknown_reply_explicit:"true"};
    const answer=await invoke("Quanto custa?","audio_transcribed");
    expect(answer.message).toContain("Resposta de valores aprovada no ADM");
    expect(answer.message).not.toContain("Mensagem alternativa");
    expect(session.stage).toBe("choice");
    expect(mocks.failure).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
    session=bound();
    expect((await invoke("Quanto custa?","audio_transcribed")).message).toBe(copy.codePrompt);
    expect(codeDebits).toBe(0);
  });
  it("ATENDENTE usa a pausa já suportada e jamais libera bloqueio",async()=>{
    for(const stage of ["choice","customer_phone","referral_choice","referral_phone","customer_code"]) {
      session=atStage(stage);
      expect(await invoke("ATENDENTE")).toEqual({state:"human",message:copy.referralHumanHelp});
    }
    session=atStage("blocked");
    for(const msg of ["MENU","0","ATENDENTE","SIM","REENVIAR"])expect((await invoke(msg)).state).toBe("blocked");
    expect(mocks.failure).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it("dúvidas não debitam OTP; código vencido, incorreto e limite são distintos",async()=>{
    session=bound();
    expect((await invoke("Não recebi meu código")).message).toBe(copy.codeNotReceived);
    expect((await invoke("?")).message).toBe(copy.codePrompt);
    expect((await invoke("12345")).message).toBe(copy.codePrompt);
    expect(codeDebits).toBe(0);
    expect((await invoke("654321")).message).toBe(copy.codeInvalid);
    expect(codeDebits).toBe(1);
    session=bound({code_expires:Date.now()-1000});
    expect((await invoke("123456")).message).toBe(copy.codeExpired);
    session=bound({code_attempts:5});
    expect((await invoke("123456")).message).toBe(copy.codeRateLimit);
    expect(codeDebits).toBe(1);
    session=bound();
    expect((await invoke("123456")).message).toBe(copy.customerConfirmed);
  });
  it("reenvio respeita vínculo, intervalo e resultado real dos canais",async()=>{
    session=bound({resend_after:Date.now()+50000});
    expect((await invoke("REENVIAR")).message).toBe(copy.codeResendWait);
    expect(mocks.send).not.toHaveBeenCalled();
    session=bound({customer_email_hash:"0".repeat(64)});
    expect((await invoke("REENVIAR")).message).toBe(copy.customerAccessNotConfirmed);
    expect(mocks.send).not.toHaveBeenCalled();
    session=bound();
    expect((await invoke("REENVIAR")).message).toBe(copy.codeSent);
    expect(mocks.send).toHaveBeenCalledWith(customer.email,"123456",10,"access");
    expect(mocks.queue).toHaveBeenCalledWith(expect.objectContaining({targetPhone:customer.phone}));
    mocks.queue.mockRejectedValueOnce(new Error("queue unavailable"));
    session=bound();
    expect((await invoke("REENVIAR")).message).toBe(copy.emailOnlyCodeSent);
    mocks.send.mockRejectedValueOnce(new Error("mail unavailable"));
    session=bound();
    expect((await invoke("REENVIAR")).message).toBe(copy.codeSendFailed);
  });
});
