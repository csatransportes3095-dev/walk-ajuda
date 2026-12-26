import { VALIDRA_FINANCE_THRESHOLD_CENTS, type FinanceSnapshot } from "./validraFinanceView";

export type FinanceDestinationPreview = {
  revision:string;
  recipient:{name:string;documentMasked:string;institutionName:string};
  ownership:"own"|"third_party";
  amountCents:number;feeCents:number;totalCents:number;
  withinLimits:boolean;balanceCoversFee:boolean|null;
  expiresAt:string;
  payoutEnabled:false;
};
export type FinanceDestinationPreviewResult =
 | {status:"ready";preview:FinanceDestinationPreview}
 | {status:"unavailable";code:string;retryAt:string|null;payoutEnabled:false};


// Preflight only. This is an informational decision, never an authorization,
// payout instruction, durable order, or substitute for provider checks.
export type AutoReadinessCode = "threshold" | "permissions" | "preview" | "limits" | "funding" | "institution" | "history" | "authority" | "executor";
export type AutoReadinessCheck = { code: AutoReadinessCode; state: "ok" | "waiting" | "blocked"; detail: string };
export function inspectAutoTransferReadiness(input: {
  snapshot?: FinanceSnapshot | null;
  preview: FinanceDestinationPreview | null;
  revision: string | null;
  nowMs: number;
}): { payoutEnabled: false; checks: AutoReadinessCheck[]; remainingCents: number | null } {
  const {snapshot:s, preview:p, revision, nowMs:now} = input;
  const checks: AutoReadinessCheck[] = [];
  const add=(code:AutoReadinessCode,state:AutoReadinessCheck["state"],detail:string)=>checks.push({code,state,detail});
  const fresh=(iso:string|undefined)=>{
    const age=now-Date.parse(iso??"");
    return Number.isSafeInteger(now)&&Number.isFinite(age)&&age>=-5000&&age<=120000;
  };
  const cents=(n:number)=>Number.isSafeInteger(n)&&n>=0;
  const roleMatches=!!s?.balance&&((s.role==="holder"&&s.balance.kind==="account_balance")||(s.role==="representative"&&s.balance.kind==="representative_allowance"));
  const balance=s&&s.balance&&!s.balanceIssue&&roleMatches&&fresh(s.checkedAt)&&fresh(s.balance.reportedAt)&&cents(s.balance.availableCents)?s.balance:null;
  const remaining=balance?Math.max(0,VALIDRA_FINANCE_THRESHOLD_CENTS-balance.availableCents):null;
  if(!balance)add("threshold","waiting","Disponibilidade atual indisponível ou leitura vencida.");
  else if(remaining!==0)add("threshold","waiting","Meta de R$ 100,00 ainda não atingida.");
  else add("threshold","ok","Meta de disponibilidade de R$ 100,00 atingida; não significa autorização de débito.");
  const perms=!!s&&fresh(s.checkedAt)&&!!s.role&&s.permissions?.balance===true&&s.permissions.payoutRead===true&&s.permissions.payoutWrite===true&&s.signingSecretConfigured===true;
  add("permissions",perms?"ok":"blocked",perms?"Escopos de leitura e envio presentes; formato do segredo configurado.":"Escopos, perfil ou configuração de assinatura não confirmados na leitura atual.");
  const expiry=Date.parse(p?.expiresAt??"");
  const validPreview=!!p&&!!revision&&p.revision===revision&&Number.isFinite(expiry)&&expiry>now&&expiry<=now+605000&&
    cents(p.amountCents)&&p.amountCents>=500&&p.amountCents<=100000&&cents(p.feeCents)&&cents(p.totalCents)&&p.totalCents===p.amountCents+p.feeCents&&
    (p.ownership==="own"||p.ownership==="third_party")&&p.payoutEnabled===false;
  add("preview",validPreview?"ok":"waiting",validPreview?"Prévia atual corresponde ao destinatário e valor escolhido.":"Consulte uma prévia válida para o destinatário atual e o valor pretendido.");
  add("limits",!validPreview?"waiting":p!.withinLimits===true?"ok":"blocked",!validPreview?"Limites dependem de prévia atual.":p!.withinLimits===true?"Valor dentro dos limites informados na prévia.":"A prévia não confirmou os limites.");
  const funded=!!balance&&validPreview&&balance.availableCents>=p!.totalCents;
  add("funding",!balance||!validPreview?"waiting":funded?"ok":"blocked",!balance||!validPreview?"Aguardando disponibilidade e tarifa oficial.":funded?"A disponibilidade consultada cobre valor e tarifa desta prévia.":"Valor e tarifa superam a disponibilidade consultada.");
  const bankConfirmed=!!balance&&balance.kind==="account_balance"&&validPreview&&funded&&p!.balanceCoversFee===true;
  add("institution",bankConfirmed?"ok":"blocked",bankConfirmed?"A leitura de titular e a prévia confirmaram saldo para valor e tarifa.":validPreview&&p!.balanceCoversFee===false?"A instituição indicou saldo insuficiente.":balance?.kind==="representative_allowance"?"Disponibilidade do representante não é saldo bancário da conta.":"Saldo bancário para valor e tarifa não confirmado.");
  const historyCurrent=!!s&&fresh(s.checkedAt)&&s.historyIssue===null&&Array.isArray(s.history);
  const historyClear=historyCurrent&&!s!.history!.some(h=>h.status==="processing"||h.status==="pending_approval"||h.status==="unknown");
  add("history",historyClear?"ok":"blocked",!historyCurrent?"Histórico atual indisponível.":historyClear?"Nenhuma pendência nos registros recentes consultados; não é extrato completo.":"Há envio pendente, em processamento ou incerto; requer conciliação.");
  add("authority","blocked",validPreview&&p!.ownership==="third_party"?"Destinatário de terceiro; autorização bancária para automação não registrada.":s?.role==="representative"?"Mandato de envio do representante não comprovado.":"Autorização para automação ainda não registrada.");
  add("executor","blocked","Esta avaliação informativa não cria ordens. Consulte o controle separado de execução para preparação, confirmação e estado da rotina.");
  return {payoutEnabled:false,checks,remainingCents:remaining};
}
