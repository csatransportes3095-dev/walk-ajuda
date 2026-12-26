import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { validraFinanceMonth, type MonthlyRevenue } from "@shared/validraFinanceMonthly";
import { ValidraFinanceMonitorPanel } from "./ValidraFinanceMonitorPanel";
import { ValidraFinanceDestinationPanel } from "./ValidraFinanceDestinationPanel";
import { Wallet, ShieldCheck, RefreshCw, BellRing, History, AlertTriangle, LockKeyhole } from "lucide-react";
import { estimateValidraReceipt, VALIDRA_FINANCE_REFRESH_MS, VALIDRA_FINANCE_THRESHOLD_CENTS, type FinanceSnapshot, type FinanceIssue, type FinanceReadDiagnostic, type FinanceKeyFormat, type FinancePayoutStatus } from "@shared/validraFinanceView";

const brl = (v: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v / 100);
const date = (v: string) => new Date(v).toLocaleString("pt-BR", {timeZone:"America/Sao_Paulo"});
const issues: Record<FinanceIssue,string> = {
  not_configured: "Chave financeira ainda não configurada no ambiente em execução.",
  invalid_key: "A chave não está no formato Bearer completo (Client ID + _ + Client Secret). Confira no Render, sem expor o valor.",
  unauthorized: "Acesso recusado pela ValidraPay. Confira a chave e as permissões.",
  missing_scope: "Permissão de consulta não concedida.",
  rate_limited: "Limite de consultas atingido. A próxima leitura respeitará a espera da API.",
  pending: "Consulta em andamento na instituição. Aguarde a próxima atualização.",
  unavailable: "Não foi possível obter uma leitura atual. Não considere o saldo disponível.",
  invalid_response: "Resposta não reconhecida. Consulta bloqueada por segurança.",
  role_mismatch: "Tipo de saldo incompatível com o perfil da chave.",
};
const keyFormatLabel: Record<FinanceKeyFormat,string> = {
  missing:"Chave financeira ausente.",
  client_id_only:"Somente o Client ID foi encontrado (35 caracteres). Falta o Client Secret. Use o Bearer completo ou o cabeçalho Basic completo.",
  client_secret_only:"Somente o Client Secret foi encontrado. Falta o Client ID. Use o Bearer completo ou o cabeçalho Basic completo.",
  signing_secret:"Foi encontrado um segredo de assinatura no campo da chave de API. Confira as duas variáveis.",
  invalid_format:"Formato não reconhecido. Copie o cabeçalho Bearer completo da ValidraPay (ou o cabeçalho Basic completo). Não use aspas.",
  bearer_key:"Chave Bearer completa reconhecida.",
  bearer_header:"Cabeçalho Bearer completo reconhecido.",
  basic_header:"Cabeçalho Basic completo reconhecido.",
};
const stageLabel: Record<FinanceReadDiagnostic["stage"],string> = {
  identity:"Autenticação (/me)", balance:"Consulta de disponibilidade", history:"Histórico de Pix enviados",
};
function diagnosticMessage(d: FinanceReadDiagnostic) {
  if (d.httpStatus === 401) return "A API recusou a credencial. Confira se a chave financeira atual está ativa e se o cabeçalho copiado pertence a ela.";
  if (d.httpStatus === 403) return "A API recusou esta operação. Confira com o titular as permissões e restrições da conta.";
  if (d.code === "cooldown_active") return "A API informou carência de segurança. Nenhum envio será realizado.";
  if (d.httpStatus === 429) return "Limite de consultas atingido; respeitando a espera informada pela API.";
  return "A consulta não foi concluída. Use a referência abaixo ao falar com o suporte.";
}
const statusLabel: Record<FinancePayoutStatus,string> = {
  processing:"Em processamento", pending_approval:"Aguardando aprovação", settled:"Liquidado", rejected:"Recusado",
  failed:"Falhou", cancelled:"Cancelado", refunded_by_recipient:"Devolvido", partially_refunded_by_recipient:"Devolução parcial", unknown:"Em revisão",
};

async function fetchSnapshot({signal}: {signal: AbortSignal}): Promise<FinanceSnapshot> {
  const response = await fetch("/api/admin/validra-finance/snapshot", {credentials:"same-origin",cache:"no-store",signal});
  if (!response.ok) throw Error("finance_unavailable");
  return response.json();
}
async function fetchMonthly({signal}:{signal:AbortSignal}):Promise<MonthlyRevenue>{
  const response=await fetch("/api/admin/validra-finance/monthly",{credentials:"same-origin",cache:"no-store",signal});
  if(!response.ok)throw Error("monthly_unavailable");
  return response.json();
}
const calendarDate=(value:string)=>value.split("-").reverse().join("/");
export function ValidraFinanceReadPanel() {
  const [gross,setGross] = useState("100");
  const numeric = gross.trim().replace(",",".");
  const grossCents = /^\d{1,7}(?:\.\d{1,2})?$/.test(numeric) ? Math.round(Number(numeric)*100) : NaN;
  const estimate = estimateValidraReceipt(grossCents);
  const query = useQuery({queryKey:["validra-finance-read-only"],queryFn:fetchSnapshot,refetchInterval:VALIDRA_FINANCE_REFRESH_MS,
    refetchIntervalInBackground:false,retry:false,gcTime:0,staleTime:0,refetchOnWindowFocus:true});
  const data = query.isError ? undefined : query.data;
  const balance = data?.balance;
  const identityAge=Date.now()-Date.parse(data?.principalPermissions?.observedAt??"");
  const principal=Number.isFinite(identityAge)&&identityAge>=-5000&&identityAge<=120000?data?.principalPermissions:null;
  const threshold = data?.thresholdCents ?? VALIDRA_FINANCE_THRESHOLD_CENTS;
  const progress = balance ? Math.min(100,balance.availableCents/threshold*100) : 0;
  const representative = balance?.kind === "representative_allowance";
  const monthlyQuery=useQuery({queryKey:["validra-finance-monthly"],queryFn:fetchMonthly,refetchInterval:VALIDRA_FINANCE_REFRESH_MS,
    refetchIntervalInBackground:false,retry:false,gcTime:0,staleTime:0,refetchOnWindowFocus:true});
  const month=validraFinanceMonth(Date.now());
  const monthData=!monthlyQuery.isError&&monthlyQuery.data?.monthKey===month.monthKey?monthlyQuery.data:undefined;
  const period=monthData??month;
  const alerts: string[] = [];
  if (query.isError) alerts.push("Não foi possível consultar a central. Confira a sessão do ADM.");
  if (data?.balanceIssue) alerts.push(data.balanceIssue==="invalid_key" ? keyFormatLabel[data.keyFormat] : issues[data.balanceIssue]);
  if (data?.historyIssue && data.historyIssue!==data.balanceIssue) alerts.push("Histórico: "+issues[data.historyIssue]);
  if (data?.autoRequested) alerts.push("Variável de automação solicitada, porém este módulo não permite envios.");
  if (data?.thresholdReached) alerts.push("Meta de "+brl(threshold)+" atingida na leitura consultada. Consulte o controle de execução.");
  if (data?.history?.some(p=>p.status==="pending_approval")) alerts.push("Há Pix aguardando aprovação do titular.");
  if (data?.history?.some(p=>["failed","rejected","cancelled","unknown"].includes(p.status))) alerts.push("Há movimentações recentes que precisam de conferência no histórico.");
  return <section aria-label="Central financeira ValidraPay" className="space-y-4 pb-6">
    <div className="rounded-2xl border border-emerald-800/50 bg-gray-900 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3"><Wallet className="h-7 w-7 text-emerald-400"/><div>
          <h2 className="text-xl font-bold text-white">H2 Finance · ValidraPay</h2><p className="text-xs text-gray-400">Consulta segura · somente leitura</p>
        </div></div>
        <button type="button" disabled={query.isFetching||monthlyQuery.isFetching} onClick={()=>{void query.refetch();void monthlyQuery.refetch();}} className="inline-flex items-center gap-2 rounded-lg border border-gray-700 px-3 py-2 text-sm text-white disabled:opacity-50">
          <RefreshCw className={"h-4 w-4 "+(query.isFetching||monthlyQuery.isFetching?"animate-spin":"")}/> Atualizar leitura
        </button>
      </div>
      <div className="mt-5 grid gap-3 lg:grid-cols-2">
        <div className="rounded-xl border border-emerald-800/50 bg-emerald-950/30 p-4">
          <p className="text-sm text-emerald-200">{representative?"Disponível para solicitar Pix":balance?.kind==="account_balance"?"Saldo disponível na instituição":"Disponibilidade ainda não confirmada"}</p>
          <p className="my-3 break-words text-3xl font-bold text-emerald-300" aria-live="polite">{balance?brl(balance.availableCents):query.isFetching?"Consultando…":"—"}</p>
          {representative&&<p className="text-xs text-gray-300">Limite do representante, não é o saldo bancário real do titular.</p>}
          {balance&&<p className="mt-2 text-xs text-gray-400">Informado pela API em {date(balance.reportedAt)}.</p>}
          <div className="mt-4 h-2 overflow-hidden rounded-full bg-gray-800"><div className="h-full rounded-full bg-emerald-500" style={{width:progress+"%"}}/></div>
          <div className="mt-2 flex flex-wrap justify-between gap-2 text-xs text-gray-300"><span>Gatilho proposto: {brl(threshold)}</span><span>{balance?(data?.thresholdReached?"Meta atingida":"Faltam "+brl(Math.max(0,threshold-balance.availableCents))):"Aguardando leitura"}</span></div>
        </div>
        <div className="space-y-3 rounded-xl border border-gray-700 bg-gray-950/60 p-4">
          <div className="flex items-center gap-2 text-amber-300"><LockKeyhole className="h-5 w-5"/><strong>Consulta financeira · somente leitura</strong></div>
          <p className="text-sm text-gray-300">Envios automáticos bloqueados neste módulo de consulta: ele não cria ordens. O controle de execução separado exige autorização explícita e as verificações bancárias.</p>
          {data&&<p className="text-xs text-gray-400">Formato da API: {keyFormatLabel[data.keyFormat]} Nenhum valor secreto é exibido.</p>}
          <p className="text-xs text-gray-400">Perfil: {data?.role==="representative"?"Representante":data?.role==="holder"?"Titular":"Não confirmado"} · Reserva planejada: R$ 0,00</p>
          <div className="rounded-lg border border-gray-700 p-2 text-xs text-gray-300" aria-label="Permissões oficiais do perfil">
            <p className="font-medium text-white">Permissões do perfil · consulta oficial</p>
            <p>{principal?.kind==="holder"?"A API informou perfil de titular.":principal?.kind==="reported"?(principal.names.length?"Permissões ativas informadas: "+principal.names.join(", "):"Nenhuma permissão de representante retornada."):"Permissões do perfil indisponíveis ou leitura expirada."}</p>
            <p className="mt-1 text-gray-400">A lista não identifica por si só o mandato de envio; nenhum código é interpretado como liberação automática.</p>
          </div>
          <p className="text-xs text-gray-400">Consulta de saldo: {data?.permissions?.balance?"Autorizada":data?.permissions?"Não autorizada":"A verificar"} · Consulta de Pix: {data?.permissions?.payoutRead?"Autorizada":data?.permissions?"Não autorizada":"A verificar"}</p>
          <p className="text-xs text-gray-400">Escopo de envio: {data?.permissions?.payoutWrite?"Presente (não prova mandato)":data?.permissions?"Ausente":"A verificar"} · Segredo de assinatura: {data?.signingSecretConfigured?"Formato configurado":"A conferir"}</p>
          <p className="text-xs text-gray-400">Atualização a cada 60 segundos com o painel aberto; {data?"última consulta: "+date(data.checkedAt):"aguardando primeira consulta"}.</p>
        </div>
      </div>
      <div className="mt-4 rounded-xl border border-emerald-800/50 bg-emerald-950/20 p-4" aria-label="Faturamento do mês">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div><p className="text-sm font-medium text-emerald-200">Faturamento bruto do mês</p>
            <p className="mt-1 text-xs text-gray-300">{calendarDate(period.fromDate)} a {calendarDate(period.toDate)} · Horário de Brasília</p></div>
          <span className="rounded-md bg-gray-900 px-2 py-1 text-xs text-gray-400">Mês atual</span>
        </div>
        <p className="my-3 break-words text-3xl font-bold text-emerald-300" aria-live="polite">{monthData?.grossCents!=null?brl(monthData.grossCents):monthlyQuery.isFetching?"Consultando…":"—"}</p>
        {monthData?.grossCents!=null?<p className="text-xs text-gray-300">{monthData.paymentCount} cobrança(s) confirmada(s) · Atualizado em {date(monthData.checkedAt)}</p>:<p className="text-xs text-amber-200">{monthlyQuery.isFetching?"Consultando as cobranças deste período.":"Faturamento indisponível: a leitura não foi concluída. Nenhum total acumulado será usado como substituto."}</p>}
        {monthData?.estimatedReceiptFeesCents!=null&&monthData?.estimatedReceiptNetCents!=null&&<div className="mt-3 grid gap-2 sm:grid-cols-2">
          <div className="rounded-lg border border-gray-700 bg-gray-950/40 p-3">
            <p className="text-xs text-gray-400">Tarifas de recebimento estimadas neste mês</p><p className="mt-1 font-semibold text-amber-200">{brl(monthData.estimatedReceiptFeesCents)}</p>
          </div>
          <div className="rounded-lg border border-gray-700 bg-gray-950/40 p-3">
            <p className="text-xs text-gray-400">Líquido estimado após tarifas de recebimento</p><p className="mt-1 font-semibold text-emerald-200">{brl(monthData.estimatedReceiptNetCents)}</p>
          </div>
          <p className="text-xs text-gray-400 sm:col-span-2">3% por Pix recebido, mínimo de R$ 0,50 por cobrança, calculado individualmente. Não inclui devoluções nem tarifas de envio; não é saldo bancário.</p>
        </div>}
        <p className="mt-2 text-xs text-gray-400">Pix confirmados no mês, antes de tarifas e devoluções. Somente cobranças visíveis à chave de recebimentos{monthData?.coverageFrom?" criadas desde "+calendarDate(monthData.coverageFrom):""}. Não inclui recebimentos fora dessas cobranças. Atualização da apuração até a cada 5 minutos; virada do mês automática.</p>
      </div>
    </div>
    <ValidraFinanceDestinationPanel snapshot={data} />
    <ValidraFinanceMonitorPanel />
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="rounded-xl border border-gray-800 bg-gray-900 p-4">
        <h3 className="flex items-center gap-2 font-semibold text-white"><BellRing className="h-5 w-5 text-amber-300"/> Alertas do ADM</h3>
        <div className="mt-3 space-y-2" role="status">{alerts.length?alerts.map(message=><div key={message} className="flex items-start gap-2 rounded-lg border border-amber-800/40 bg-amber-950/20 p-3 text-sm text-amber-100"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0"/>{message}</div>):<p className="text-sm text-gray-400">{data?"Sem alertas nesta leitura.":"Aguardando consulta."}</p>}</div>
        {(data?.diagnostics??[]).map(d=><div key={d.stage} className="mt-3 space-y-2 rounded-lg border border-amber-800/40 bg-gray-950/60 p-3 text-sm">
          <p className="font-medium text-amber-200">{stageLabel[d.stage]} · HTTP {d.httpStatus}{d.code!=="unknown"?" · "+d.code:""}</p>
          <p className="text-gray-300">{diagnosticMessage(d)}</p>
          <p className="break-all text-xs text-gray-400">Referência para suporte: {d.requestId}</p>
        </div>)}
        <p className="mt-3 text-xs text-gray-400">Alertas desta consulta. O monitor do servidor registra eventos persistentes em um painel separado. E-mails atuais de pagamento permanecem intactos.</p>
      </div>
      <div className="rounded-xl border border-gray-800 bg-gray-900 p-4">
        <h3 className="flex items-center gap-2 font-semibold text-white"><ShieldCheck className="h-5 w-5 text-emerald-300"/> Simulador de recebimento</h3>
        <label className="mt-3 block text-sm text-gray-300" htmlFor="validra-finance-gross">Valor bruto (R$)</label>
        <input id="validra-finance-gross" inputMode="decimal" value={gross} onChange={e=>setGross(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-700 bg-gray-950 p-2 text-white"/>
        {estimate?<div className="mt-3 space-y-2 text-sm"><div className="flex justify-between"><span>Tarifa estimada</span><strong>{brl(estimate.feeCents)}</strong></div><div className="flex justify-between text-emerald-300"><span>Líquido estimado</span><strong>{brl(estimate.netCents)}</strong></div></div>:<p className="mt-3 text-sm text-gray-400">Informe um valor válido a partir de R$ 0,51.</p>}
        <p className="mt-3 text-xs text-gray-400">Maior valor entre 3% e R$ 0,50, sem somar as cobranças. Estimativa, não saldo. Tarifa de envio não incluída; será conferida separadamente na prévia oficial.</p>
      </div>
    </div>
    <div className="rounded-xl border border-gray-800 bg-gray-900 p-4">
      <h3 className="flex items-center gap-2 font-semibold text-white"><History className="h-5 w-5 text-blue-300"/> Últimos Pix enviados</h3>
      <p className="mt-1 text-xs text-gray-400">Até 20 solicitações visíveis para a chave financeira. A tarifa de envio vem da API e não é a tarifa de 3% dos recebimentos. Não é extrato completo.</p>
      {data?.history===null||!data?<p className="mt-4 text-sm text-gray-400">Histórico indisponível ou aguardando leitura.</p>:data.history.length===0?<p className="mt-4 text-sm text-gray-400">Nenhum envio retornado nesta consulta.</p>:<div className="mt-3 space-y-2">{data.history.map(p=><div key={p.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gray-800 bg-gray-950/50 p-3">
        <div><p className="font-semibold text-white">{brl(p.amountCents)}</p><p className="text-xs text-gray-400">Tarifa de envio informada pela API: {brl(p.feeCents)} · {date(p.updatedAt)}</p></div>
        <span className={p.status==="settled"?"text-sm text-emerald-300":"text-sm text-amber-200"}>{statusLabel[p.status]}</span>
      </div>)}</div>}
      {data?.moreHistory&&<p className="mt-2 text-xs text-gray-400">Há registros anteriores. Consulte o portal da ValidraPay.</p>}
    </div>
  </section>;
}
