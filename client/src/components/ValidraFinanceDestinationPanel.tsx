import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Landmark } from "lucide-react";
import type { FinanceDestinationChange, FinanceDestinationKind, FinanceDestinationView } from "@shared/validraFinanceDestination";
import { inspectAutoTransferReadiness, type FinanceDestinationPreview, type FinanceDestinationPreviewResult } from "@shared/validraFinanceDestinationPreview";
import type { FinanceSnapshot } from "@shared/validraFinanceView";
import { ValidraFinanceExecutionPanel, useFinanceExecutionView } from "./ValidraFinanceExecutionPanel";
const previewPath="/api/admin/validra-finance/destination-preview";
const PORTAL_SEND="https://app.validrapay.com/painel/enviar";
function parsePreviewCents(value:string):number|null{
  const match=/^(\d{1,4})(?:[,.](\d{1,2}))?$/.exec(value.trim());
  if(!match)return null;
  const cents=Number(match[1])*100+Number((match[2]??"").padEnd(2,"0"));
  return cents>=500&&cents<=100000?cents:null;
}
const brl=(c:number)=>new Intl.NumberFormat("pt-BR",{style:"currency",currency:"BRL"}).format(c/100);
const date=(iso:string)=>new Date(iso).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo"});
const previewErrors:Record<string,string>={
  wait:"A consulta anterior ainda está dentro da espera de segurança.",
  cooldown_active:"A ValidraPay informou carência de segurança. Respeite o prazo indicado.",
  destination_changed:"O destinatário mudou. Atualize o cadastro e confira a chave mascarada.",
  candidate_unreadable:"O cadastro protegido não pode ser lido. Confira a configuração antes de recadastrar.",
  destination_unavailable:"A ValidraPay não retornou um recebedor disponível para esta chave.",
  third_party_not_enabled:"A ValidraPay informou que a conta não tem envio para terceiros habilitado.",
  not_configured:"Credencial financeira ou segredo de assinatura não disponível no servidor.",
  signature_invalid:"A assinatura foi recusada. Confira a configuração com segurança.",
  signature_expired:"A assinatura expirou. Confira o relógio do servidor.",
  forbidden:"A ValidraPay recusou a permissão da consulta.",
  unauthorized:"A credencial financeira foi recusada.",
  representative_allowance_exceeded:"A ValidraPay informou disponibilidade insuficiente do representante.",
  insufficient_balance_for_fee:"A ValidraPay informou disponibilidade insuficiente para valor e tarifa.",
  preview_pending:"A consulta ainda está em processamento na instituição.",
  rate_limited:"Limite de consultas atingido. Respeite o prazo informado.",
  invalid_response:"A resposta da instituição não pôde ser validada.",
};

const path="/api/admin/validra-finance/destination-candidate";
const labels:Record<FinanceDestinationKind,string>={cpf:"CPF",cnpj:"CNPJ",email:"E-mail",phone:"Celular",random:"Chave aleatória"};
async function read({signal}:{signal:AbortSignal}):Promise<FinanceDestinationView>{
  const response=await fetch(path,{credentials:"same-origin",cache:"no-store",signal});
  if(!response.ok)throw Error("unavailable");return response.json();
}
export function ValidraFinanceDestinationPanel({snapshot}:{snapshot?:FinanceSnapshot} = {}){
  const query=useQuery({queryKey:["validra-finance-destination"],queryFn:read,retry:false,gcTime:0,refetchOnWindowFocus:true,refetchInterval:30000});
  const [kind,setKind]=useState<FinanceDestinationKind>("cpf");
  const [key,setKey]=useState("");
  const [confirmed,setConfirmed]=useState(false);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const data=query.isError?undefined:query.data;
  const execution=useFinanceExecutionView();
  const executionView=execution.isError?undefined:execution.data;
  const readOnlyFallback=executionView?.available===false;
  const [preview,setPreview]=useState<FinanceDestinationPreview|null>(null);
  const [amount,setAmount]=useState("5,00");
  const amountCents=parsePreviewCents(amount);
  const [previewMessage,setPreviewMessage]=useState("");
  const [clock,setClock]=useState(Date.now);
  useEffect(()=>{setPreview(null);setPreviewMessage("");},[data?.revision]);
  useEffect(()=>{
    if(!preview&&!snapshot)return;
    const timer=window.setInterval(()=>setClock(Date.now()),1000);
    return ()=>window.clearInterval(timer);
  },[preview,snapshot]);
  const validPreview=preview&&data?.candidate&&preview.revision===data.revision&&preview.amountCents===amountCents&&Date.parse(preview.expiresAt)>clock?preview:null;
  const readiness=inspectAutoTransferReadiness({snapshot,preview:validPreview,revision:data?.candidate&&!data.storageIssue?data.revision:null,nowMs:clock});
  async function validate(){
    if(!readOnlyFallback||busy||!data?.revision||!data.candidate||amountCents===null)return;
    setBusy(true);setPreview(null);setPreviewMessage("");
    try{
      const r=await fetch(previewPath,{method:"POST",credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json","X-H2-Finance-Control":"1"},body:JSON.stringify({revision:data.revision,amountCents})});
      if(!r.ok){setPreviewMessage("Consulta não concluída. Confira a sessão e tente novamente quando disponível.");return;}
      const result:FinanceDestinationPreviewResult=await r.json();
      if(result.status==="ready"&&result.preview.revision===data.revision&&result.preview.amountCents===amountCents&&result.preview.payoutEnabled===false){setClock(Date.now());setPreview(result.preview);setPreviewMessage("Dados retornados pela prévia oficial. Confira o recebedor; nenhum Pix foi solicitado.");}
      else if(result.status==="unavailable"){setPreviewMessage((previewErrors[result.code]??"A consulta não está disponível. Nenhum Pix foi solicitado.")+(result.retryAt?" Nova tentativa a partir de "+date(result.retryAt)+".":""));}
      else setPreviewMessage("Resposta não reconhecida.");
      await query.refetch();
    }catch{setPreviewMessage("Não foi possível concluir a consulta. Nenhuma ordem de Pix foi criada.");}
    finally{setBusy(false);}
  }
  async function change(action:"save"|"remove"){
    if(!data||busy)return;
    if(action==="save"&&(!key.trim()||!confirmed))return;
    if(action==="remove"&&!window.confirm("Remover o destino cadastrado no H2? Nenhum Pix será enviado."))return;
    const value:FinanceDestinationChange=action==="save"?{action,expectedRevision:data.revision,kind,key}:{action,expectedRevision:data.revision};
    setBusy(true);setMessage("");setPreview(null);setPreviewMessage("");
    try{
      const response=await fetch(path,{method:"POST",credentials:"same-origin",cache:"no-store",
        headers:{"Content-Type":"application/json","X-H2-Finance-Control":"1"},body:JSON.stringify(value)});
      if(response.status===409){setMessage("O cadastro mudou em outra sessão. Confira o destino atualizado antes de repetir.");await query.refetch();return;}
      if(!response.ok){setMessage(response.status===400?"Formato da chave inválido. Confira o tipo e a chave.":"Não foi possível confirmar a alteração. Atualize a consulta antes de tentar novamente.");await query.refetch();return;}
      setMessage(action==="save"?"Destino cadastrado; validação bancária pendente.":"Destino removido.");
      await query.refetch();
    }catch{setMessage("Resultado da gravação desconhecido. Atualize a consulta antes de repetir.");await query.refetch();}
    finally{setKey("");setConfirmed(false);setBusy(false);}
  }
  const amountControl=<>
      <label className="block text-sm text-gray-300" htmlFor="h2-preview-amount">Valor do Pix (R$)</label>
      <input id="h2-preview-amount" inputMode="decimal" maxLength={7} value={amount} disabled={busy} onChange={e=>{setAmount(e.target.value);setPreview(null);setPreviewMessage("");}} className="w-full rounded-lg border border-gray-700 bg-gray-950 p-2 text-white" aria-invalid={amountCents===null}/>
      {amountCents===null&&<p className="text-xs text-amber-200">Informe um valor de R$ 5,00 a R$ 1.000,00.</p>}
    </>;
  return <section aria-label="Cadastro de destinatário Pix" className="space-y-4 rounded-xl border border-emerald-800/50 bg-gray-900 p-4">
    <h3 className="flex items-center gap-2 text-lg font-semibold text-white"><Landmark className="h-5 w-5 text-emerald-300"/> Saques Pix · H2 Finance</h3>
    <p className="text-sm text-gray-300">Confira o destino, informe o valor e escolha como enviar. Preparar não movimenta dinheiro.</p>
    <div className="space-y-2 rounded-lg border border-gray-700 bg-gray-950/50 p-3 text-sm">
      <p className="font-medium text-white">{!data?"Cadastro indisponível ou aguardando leitura":data.storageIssue?"Cadastro protegido indisponível. Cadastre novamente ou remova.":data.candidate?"Chave cadastrada: "+labels[data.candidate.kind]+" · "+data.candidate.maskedKey:"Nenhum destinatário cadastrado no ADM."}</p>
      {data?.candidate&&<p className="text-xs text-gray-400">Gravado em {new Date(data.candidate.savedAt).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo"})}.</p>}
      {!data?.candidate&&<p className="text-amber-200">Cadastre um destinatário abaixo antes de preparar um Pix.</p>}
    </div>
    <ValidraFinanceExecutionPanel query={execution} revision={data?.candidate&&!data.storageIssue?data.revision:null} amountCents={amountCents} amountControl={amountControl}/>
    {readOnlyFallback&&<details className="space-y-3 rounded-lg border border-gray-700 bg-gray-950/50 p-3">
      <summary className="cursor-pointer text-sm font-semibold text-white">Consulta bancária avulsa (sem envio)</summary>
      <p className="text-sm font-semibold text-white">Validação bancária oficial</p>
      <p className="text-xs text-gray-400">Confira a chave cadastrada, o valor e a tarifa antes de realizar o Pix no portal da ValidraPay. Esta consulta não cria ordem ou débito.</p>
      {amountControl}
      <button type="button" disabled={busy||query.isFetching||!data?.candidate||!data.revision||!!data.storageIssue||amountCents===null} onClick={()=>void validate()} className="rounded-lg bg-sky-700 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">{busy?"Processando…":"Validar destinatário Pix"}</button>
      {previewMessage&&<p role="status" className="text-sm text-gray-200">{previewMessage}</p>}
      {validPreview&&<dl className="space-y-2 break-words text-sm text-gray-200">
        <div><dt className="text-xs text-gray-400">Nome do recebedor</dt><dd>{validPreview.recipient.name}</dd></div>
        <div><dt className="text-xs text-gray-400">CPF/CNPJ mascarado</dt><dd>{validPreview.recipient.documentMasked}</dd></div>
        <div><dt className="text-xs text-gray-400">Instituição bancária</dt><dd>{validPreview.recipient.institutionName}</dd></div>
        <div><dt className="text-xs text-gray-400">Titularidade relativa à conta ValidraPay</dt><dd>{validPreview.ownership==="own"?"Próprio titular":"Terceiro — não autoriza envio automático"}</dd></div>
        <div><dt className="text-xs text-gray-400">Valor escolhido / tarifa / total estimado</dt><dd>{brl(validPreview.amountCents)} / {brl(validPreview.feeCents)} / {brl(validPreview.totalCents)}</dd></div>
        <div><dt className="text-xs text-gray-400">Dentro dos limites informados</dt><dd>{validPreview.withinLimits?"Sim":"Não"}</dd></div>
        <div><dt className="text-xs text-gray-400">Saldo cobre valor e tarifa</dt><dd>{validPreview.balanceCoversFee===null?"Não informado pela instituição":validPreview.balanceCoversFee?"Sim":"Não"}</dd></div>
        <div><dt className="text-xs text-gray-400">Prévia válida até</dt><dd>{date(validPreview.expiresAt)}</dd></div>
        <p className="text-xs text-amber-200">Conferência temporária, não é autorização de saque. Nenhum dado bancário desta prévia é salvo.</p>
      </dl>}
      </details>}
      <details className="space-y-2 rounded-lg border border-gray-700 p-3">
        <summary className="cursor-pointer text-sm font-semibold text-white">Alternativa: portal oficial da ValidraPay</summary>
        {(!executionView||executionView.order)&&<p role="alert" className="text-xs text-amber-200">Confira primeiro se existe uma operação pendente ou incerta no H2. Não repita um pagamento no portal.</p>}
        <p className="text-xs text-gray-300">O portal exige login, nova conferência do recebedor, valor e tarifa e a confirmação exigida pela ValidraPay. Nenhuma chave, dado ou ordem de pagamento será encaminhada pelo H2. O envio depende da autorização da conta e da instituição.</p>
        {validPreview&&(!validPreview.withinLimits||validPreview.balanceCoversFee===false)&&<p role="alert" className="text-xs text-amber-200">A prévia indicou restrição. Não prossiga com este pagamento sem resolver a recusa no portal.</p>}
        <a href={PORTAL_SEND} target="_blank" rel="noopener noreferrer" className="inline-block rounded-lg border border-emerald-600 px-4 py-2 text-sm font-medium text-emerald-200">Abrir portal ValidraPay — enviar Pix</a>
      </details>
    {readOnlyFallback&&<details className="space-y-2 rounded-lg border border-gray-700 bg-gray-950/50 p-3" aria-label="Prontidão da transferência automática">
      <summary className="cursor-pointer text-sm font-semibold text-white">Diagnóstico da consulta (avançado)</summary>
      <p className="text-xs text-gray-300">Avaliação das leituras já disponíveis. Não cria ordens, não autoriza saques e não faz novas chamadas bancárias. {readiness.remainingCents!==null&&readiness.remainingCents>0?"Faltam "+brl(readiness.remainingCents)+" para a meta.":""}</p>
      <ul className="space-y-2 text-xs">{readiness.checks.map(check=><li key={check.code} className={check.state==="ok"?"text-emerald-300":check.state==="waiting"?"text-gray-300":"text-amber-200"}><strong>{check.state==="ok"?"Conferido":check.state==="waiting"?"Aguardando":"Bloqueado"}:</strong> {check.detail}</li>)}</ul>
    </details>}
    <details open={!data?.candidate&&!data?.storageIssue||undefined} className="space-y-3 rounded-lg border border-gray-700 p-3">
      <summary className="cursor-pointer text-sm font-medium text-white">Cadastrar ou alterar chave Pix</summary>
    <form className="space-y-3" onSubmit={e=>{e.preventDefault();void change("save");}}>
      <label className="block text-sm text-gray-300" htmlFor="h2-destination-kind">Tipo de chave Pix</label>
      <select id="h2-destination-kind" disabled={busy||!data} value={kind} onChange={e=>{setKind(e.target.value as FinanceDestinationKind);setKey("");setConfirmed(false);}} className="w-full rounded-lg border border-gray-700 bg-gray-950 p-2 text-white">
        {Object.entries(labels).map(([v,label])=><option key={v} value={v}>{label}</option>)}
      </select>
      <label className="block text-sm text-gray-300" htmlFor="h2-destination-key">Chave Pix de destino</label>
      <input id="h2-destination-key" type="password" autoComplete="new-password" autoCapitalize="none" spellCheck={false} disabled={busy||!data} maxLength={128} value={key} onChange={e=>{setKey(e.target.value);setConfirmed(false);}} className="w-full rounded-lg border border-gray-700 bg-gray-950 p-2 text-white" placeholder="Digite a chave completa"/>
      <label className="flex items-start gap-2 text-sm text-gray-300"><input type="checkbox" checked={confirmed} disabled={busy||!data||!key.trim()} onChange={e=>setConfirmed(e.target.checked)}/> Confiro a chave digitada e entendo que o cadastro não comprova a titularidade nem permite saques.</label>
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy||query.isFetching||!data||!confirmed||!key.trim()} className="rounded-lg bg-emerald-700 px-4 py-2 font-medium text-white disabled:opacity-50">{busy?"Processando…":data?.candidate?"Substituir destinatário":"Salvar destinatário"}</button>
        {(data?.candidate||data?.storageIssue)&&<button type="button" disabled={busy||query.isFetching} onClick={()=>void change("remove")} className="rounded-lg border border-gray-600 px-3 py-2 text-sm text-gray-200 disabled:opacity-50">Remover destino</button>}
        <button type="button" disabled={busy||query.isFetching} onClick={()=>void query.refetch()} className="rounded-lg border border-gray-600 px-3 py-2 text-sm text-gray-200 disabled:opacity-50">Atualizar cadastro</button>
      </div>
    </form>
    {message&&<p role="status" className="text-sm text-gray-200">{message}</p>}
    <p className="text-xs text-gray-400">A chave é armazenada de forma cifrada no servidor. O painel retorna apenas uma versão mascarada. A consulta oficial não confirma mandato, não salva uma autorização e não libera transferências.</p>
    </details>
  </section>;
}
