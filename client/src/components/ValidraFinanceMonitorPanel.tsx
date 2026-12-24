import {useQuery,useMutation} from "@tanstack/react-query";
import {Activity,BellRing,ShieldCheck} from "lucide-react";
import type {FinanceMonitorView} from "@shared/validraFinanceMonitor";
const path="/api/admin/validra-finance/monitor";
const date=(value:string|null)=>value?new Date(value).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo"}):"Ainda não registrada";
const mailLabels={off:"Só ADM",queued:"E-mail na fila",sending:"Enviando e-mail",accepted:"E-mail aceito pelo provedor",review:"Entrega incerta: revisar",cancelled:"E-mail cancelado"};
async function read({signal}:{signal:AbortSignal}):Promise<FinanceMonitorView>{
  const r=await fetch(path,{credentials:"same-origin",signal,cache:"no-store"});if(!r.ok)throw Error("unavailable");return r.json();
}
export function ValidraFinanceMonitorPanel(){
  const query=useQuery({queryKey:["validra-finance-monitor"],queryFn:read,retry:false,refetchInterval:30000,gcTime:0});
  const mutation=useMutation({mutationFn:async(value:{enabled:boolean;emailEnabled:boolean})=>{
    const r=await fetch(path,{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json","X-H2-Finance-Control":"1"},body:JSON.stringify(value)});
    if(!r.ok)throw Error("configuration_unavailable");return r.json();
  },onSuccess:()=>void query.refetch()});
  const data=query.isError?undefined:query.data;
  const online=Boolean(data?.lastCheckAt&&Date.now()-Date.parse(data.lastCheckAt)<180000);
  return <section className="rounded-xl border border-gray-800 bg-gray-900 p-4 space-y-4" aria-label="Monitor financeiro">
    <div className="flex flex-wrap justify-between gap-3 items-center"><h3 className="flex items-center gap-2 text-lg font-semibold text-white"><Activity className="h-5 w-5 text-emerald-300"/> Monitor financeiro · servidor</h3>
    <span className="text-sm text-gray-300">{!data?"Indisponível":!data.enabled?"Pausado":online?"Em execução":"Aguardando leitura do servidor"}</span></div>
    <p className="text-sm text-gray-300">Consulta a cada minuto enquanto o serviço estiver em execução, mesmo com o ADM fechado. Última leitura: {date(data?.lastCheckAt??null)}.</p>
    <p className="text-xs text-gray-400">Última leitura completa: {date(data?.lastSuccessfulAt??null)}. O resumo diário é parcial, a partir das 20h (Brasília), com as cobranças visíveis à API.</p>
    {data&&<div className="flex flex-wrap gap-2">
      <button type="button" disabled={mutation.isPending} onClick={()=>mutation.mutate({enabled:!data.enabled,emailEnabled:data.emailEnabled})} className="rounded-lg border border-gray-600 px-3 py-2 text-sm text-white disabled:opacity-50">{data.enabled?"Pausar monitoramento":"Ativar monitoramento"}</button>
      <button type="button" disabled={mutation.isPending||(!data.emailReady&&!data.emailEnabled)} onClick={()=>mutation.mutate({enabled:data.enabled,emailEnabled:!data.emailEnabled})} className="rounded-lg border border-gray-600 px-3 py-2 text-sm text-white disabled:opacity-50">{data.emailEnabled?"Pausar e-mails financeiros":"Ativar e-mails financeiros"}</button>
    </div>}
    <p className="text-xs text-gray-400">{data?.emailReady?"Canal de e-mail do ADM disponível.":"E-mail do ADM ou serviço de envio ainda não disponível."} E-mails atuais de pagamento não são alterados. Confira o destinatário administrativo nas configurações de e-mail antes de ativar. Avisos que já estiverem em envio poderão terminar após a pausa. WhatsApp ainda não integrado.</p>
    {mutation.isError&&<p role="alert" className="text-sm text-amber-200">Não foi possível salvar o controle. Confira a sessão e o canal de e-mail.</p>}
    <div className="rounded-lg border border-amber-900/60 p-3 text-sm text-amber-100 space-y-1">
      <p className="flex items-center gap-2 font-medium"><ShieldCheck className="h-5 w-5"/> Transferência automática desativada</p>
      <p>Destino: {data?.destinationConfigured?(data.destinationFormatValid?"Cadastrado no ambiente; titularidade ainda não verificada.":"Formato da chave Pix inválido."):"Não cadastrado no ambiente."}</p>
      <p className="text-xs">A ativação do envio exigirá mandato do titular, validação oficial do destino e uma etapa separada de segurança. Os botões acima não movimentam dinheiro.</p>
    </div>
    <h4 className="flex items-center gap-2 font-semibold text-white"><BellRing className="h-4 w-4"/> Alertas financeiros persistentes</h4>
    {!data?<p className="text-sm text-gray-400">Não foi possível consultar os alertas.</p>:data.events.length===0?<p className="text-sm text-gray-400">Nenhum novo evento registrado. O histórico anterior não gera avisos retroativos.</p>:<div className="max-h-96 overflow-y-auto space-y-2">{data.events.map(e=><div key={e.id} className="rounded-lg border border-gray-800 bg-gray-950/50 p-3"><p className="text-sm text-white">{e.message}</p><p className="mt-1 text-xs text-gray-400">{date(e.occurredAt)} · {mailLabels[e.emailState]}</p></div>)}</div>}
    <p className="text-xs text-gray-400">Últimos 30 avisos. Monitor de envios observa os 20 Pix mais recentes da API; não é extrato completo.</p>
  </section>;
}
