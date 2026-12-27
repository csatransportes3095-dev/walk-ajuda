import {useEffect,useState,type ReactNode} from "react";
import {useQuery,useMutation,useQueryClient} from "@tanstack/react-query";
import {EXECUTION_MAX_DAILY_CENTS,EXECUTION_MAX_PIX_CENTS,type EditableExecutionLimits,type ExecutionAction,type ExecutionAmountMode,type ExecutionView,type ExecutionState} from "@shared/validraFinanceExecution";
const path="/api/admin/validra-finance/execution";
const brl=(v:number)=>new Intl.NumberFormat("pt-BR",{style:"currency",currency:"BRL"}).format(v/100);
const labels:Record<ExecutionState,string>={prepared:"Aguardando confirmação",submitting:"Solicitação em envio",pending_approval:"Aguardando aprovação bancária",processing:"Processando na instituição",settled:"Liquidado",refused:"Recusado pela instituição — rotina pausada",review:"Revisão obrigatória — novos envios bloqueados",expired:"Prévia vencida",cancelled:"Preparação cancelada"};
const errors:Record<string,string>={disabled:"Execução não liberada no servidor.",busy:"Existe uma operação não concluída.",preview_wait:"Respeite a espera da consulta oficial (até cinco minutos ou prazo informado pela instituição).",invalid_preview:"A prévia oficial não confirmou as condições. Confira a conta e o portal.",automatic_authority:"Solicitações automáticas exigem um destino já utilizado, conferido e autorizado. Faça a primeira solicitação com confirmação individual.",permissions_or_balance:"Não há leitura atual suficiente para preparar o Pix. Use Atualizar leitura na central financeira e aguarde a resposta da instituição.",history_pending:"Há Pix pendentes ou o histórico bancário está indisponível. Confira a central financeira antes de preparar outro Pix.",insufficient_or_limit:"Disponibilidade insuficiente para o valor e a tarifa ou limite não confirmado.",policy_changed:"A configuração mudou ou o destino ainda não tem uma liquidação conciliada elegível. Atualize o controle.",institution_balance:"Saldo institucional não confirmado.",daily_cap:"Teto diário local excedido.",destination_changed:"Destino ou credencial mudou. Refaça a prévia.",confirmation_mismatch:"A confirmação não corresponde à ordem atual.",preview_expired:"Prévia vencida.",unavailable:"Não foi possível confirmar o resultado. Atualize antes de tentar novamente."};
const executionKey=["validra-finance-execution"] as const;
function EditExecutionLimits({limits,busy,onSave}:{limits:EditableExecutionLimits;busy:boolean;onSave:(action:ExecutionAction)=>void}){
  const [minimum,setMinimum]=useState(String(limits.thresholdCents/100).replace(".",","));
  const [cap,setCap]=useState(String(limits.dailyCapCents/100).replace(".",","));
  const parse=(v:string)=>/^\d{1,4}([,.]\d{1,2})?$/.test(v.trim())?Math.round(Number(v.replace(",","."))*100):NaN;
  const min=parse(minimum),daily=parse(cap);
  const validMinimum=(n:number)=>Number.isSafeInteger(n)&&n>=550&&n<=EXECUTION_MAX_PIX_CENTS;
  const validDaily=(n:number)=>Number.isSafeInteger(n)&&n>=550&&n<=EXECUTION_MAX_DAILY_CENTS;
  return <div className="space-y-3 rounded-lg border border-emerald-700 p-3">
    <p className="font-semibold text-white">Alterar saldo mínimo e teto diário</p>
    <p className="text-xs text-gray-300">Mesmo destino já conferido e liquidado: {limits.recipient.name} · {limits.recipient.documentMasked} · {limits.recipient.institutionName}. Não é necessário ter saldo para editar.</p>
    <label className="block text-sm text-gray-300" htmlFor="h2-edit-minimum">Saldo mínimo para sacar (R$)</label>
    <input id="h2-edit-minimum" value={minimum} onChange={e=>setMinimum(e.target.value)} inputMode="decimal" disabled={busy} aria-invalid={!validMinimum(min)} className="w-full rounded border border-gray-700 bg-gray-950 p-2 text-white"/>
    <label className="block text-sm text-gray-300" htmlFor="h2-edit-daily">Teto diário (R$), incluindo tarifas</label>
    <input id="h2-edit-daily" value={cap} onChange={e=>setCap(e.target.value)} inputMode="decimal" disabled={busy} aria-invalid={!validDaily(daily)} className="w-full rounded border border-gray-700 bg-gray-950 p-2 text-white"/>
    <p className="text-xs text-gray-300">Até {brl(EXECUTION_MAX_PIX_CENTS)} por Pix e {brl(EXECUTION_MAX_DAILY_CENTS)} por dia (tarifas incluídas no teto local). A instituição pode aplicar limites menores.</p>
    {!validMinimum(min)&&<p className="text-xs text-amber-200">Saldo mínimo: R$ 5,50 a R$ 1.000,00.</p>}
    {!validDaily(daily)&&<p className="text-xs text-amber-200">Teto diário: R$ 5,50 a R$ 3.000,00.</p>}
    <button type="button" disabled={busy||!validMinimum(min)||!validDaily(daily)||!limits.needsReauthorization&&min===limits.thresholdCents&&daily===limits.dailyCapCents} onClick={()=>{
      if(window.confirm("AUTORIZO solicitações Pix reais recorrentes do máximo disponível após tarifa de 3% (mínimo R$ 0,50) para "+limits.recipient.name+" ("+limits.recipient.documentMasked+"); saldo mínimo "+brl(min)+"; até "+brl(EXECUTION_MAX_PIX_CENTS)+" por Pix; teto diário incluindo tarifas "+brl(daily)+". Confirmo que tenho autorização. A rotina poderá solicitar Pix reais quando as condições forem atendidas; a instituição continua exigindo suas verificações e eventuais aprovações."))onSave({action:"adjust_limits",generation:limits.generation,settledOrderId:limits.settledOrderId,thresholdCents:min,dailyCapCents:daily,confirmed:true});
    }} className="rounded-lg bg-emerald-700 px-4 py-3 text-sm font-semibold text-white disabled:opacity-50">{limits.needsReauthorization?"Salvar e reautorizar saque automático":"Salvar novos limites"}</button>
    <p className="text-xs text-gray-400">Salvar não cria um Pix. A consulta oficial e a conciliação continuam obrigatórias para cada saque.</p>
  </div>;
}
export function useFinanceExecutionView(){
  return useQuery({queryKey:executionKey,queryFn:async({signal}):Promise<ExecutionView>=>{
    const r=await fetch(path,{credentials:"same-origin",cache:"no-store",signal});if(!r.ok)throw Error("unavailable");return r.json();
  },retry:false,refetchInterval:15000,gcTime:0});
}
export function ValidraFinanceExecutionPanel({query,revision,amountCents,amountControl}:{query:ReturnType<typeof useFinanceExecutionView>;revision:string|null;amountCents:number|null;amountControl:ReactNode}){
  const [cap,setCap]=useState("1000");
  const [amountMode,setAmountMode]=useState<ExecutionAmountMode>("max");
  const [minimum,setMinimum]=useState("15");
  const minNumber=/^\d{1,4}([,.]\d{1,2})?$/.test(minimum.trim())?Math.round(Number(minimum.replace(",","."))*100):NaN;
  const minValid=Number.isSafeInteger(minNumber)&&minNumber>=550&&minNumber<=EXECUTION_MAX_PIX_CENTS;
  const capNumber=/^\d{1,4}([,.]\d{1,2})?$/.test(cap.trim())?Math.round(Number(cap.replace(",","."))*100):NaN;
  const client=useQueryClient();
  const [clock,setClock]=useState(Date.now);
  useEffect(()=>{const timer=window.setInterval(()=>setClock(Date.now()),1000);return ()=>window.clearInterval(timer);},[]);
  const mutation=useMutation({mutationFn:async(action:ExecutionAction)=>{
    const r=await fetch(path,{method:"POST",credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json","X-H2-Finance-Control":"1"},body:JSON.stringify(action)});
    const data=await r.json().catch(()=>({error:"unavailable"}));if(!r.ok)throw Error(data.error??"unavailable");return data as ExecutionView;
  },onSuccess:data=>client.setQueryData(executionKey,data),onSettled:()=>void query.refetch()});
  const d=query.isError?undefined:query.data,o=d?.order,prepared=o?.state==="prepared",busy=mutation.isPending||query.isFetching;
  const retryMs=Date.parse(d?.nextPrepareAt??"");
  const waiting=Number.isFinite(retryMs)&&retryMs>clock;
  const remaining=Math.max(0,Math.ceil((retryMs-clock)/1000));
  const countdown=Math.floor(remaining/60)+":"+String(remaining%60).padStart(2,"0");
  const base=prepared&&o?{id:o.id,confirmationHash:o.confirmationHash,totalCents:o.totalCents,confirmed:true as const}:null;
  const configure=(mode:"prepare"|"auto")=>{
    if(!base||!o||!minValid||!Number.isSafeInteger(capNumber)||capNumber<o.totalCents||capNumber>EXECUTION_MAX_DAILY_CENTS)return;
    const description=mode==="auto"?"AUTORIZO criar solicitações reais recorrentes para o recebedor conferido, confirmo que tenho autorização para solicitá-las e entendo que podem ser liquidadas pela instituição ou exigir aprovação adicional":"AUTORIZO apenas preparar solicitações, sem enviar automaticamente";
    const value=amountMode==="max"?"máximo disponível após tarifa de 3% (mínimo R$ 0,50, arredondada para cima em centavos)":("valor fixo "+brl(o.amountCents)+", tarifa máxima "+brl(o.feeCents));
    const trigger=amountMode==="fixed"?Math.max(minNumber,o.totalCents):minNumber;
    if(window.confirm(description+" para "+o.recipient.name+" ("+o.recipient.documentMasked+"); "+value+"; até "+brl(EXECUTION_MAX_PIX_CENTS)+" por Pix; teto diário total incluindo tarifas "+brl(capNumber)+"; saldo mínimo "+brl(trigger)+". A instituição continua aplicando suas regras. "+(mode==="auto"?"A rotina poderá solicitar Pix reais assim que as condições forem atendidas.":"Cada Pix ainda exigirá sua confirmação.")+""))mutation.mutate({action:"configure",...base,mode,dailyCapCents:capNumber,amountMode,thresholdCents:minNumber});
  };
  return <section className="rounded-lg border border-emerald-800/70 p-3 space-y-3" aria-label="Execução Pix no H2 Finance">
    <p className="text-base font-semibold text-white">Execução Pix · H2 Finance</p>
    {!d?<div className="space-y-2"><p className="text-sm text-gray-300">{query.isError?"Não foi possível consultar o controle Pix.":"Carregando controle Pix…"}</p>{query.isError&&<button type="button" onClick={()=>void query.refetch()} className="rounded border border-gray-600 px-3 py-2 text-sm text-white">Atualizar controle</button>}</div>:!d.available?<p className="text-sm text-amber-200">{d.message==="disabled"?"Execução Pix desativada no servidor.":"Controle Pix temporariamente indisponível."} Use a consulta avulsa abaixo, se necessário.</p>:<>
      <p className="text-sm text-gray-200">Rotina: {d.mode==="auto"?"Solicitações Pix automáticas autorizadas no H2":d.mode==="prepare"?"Preparação automática — confirmar cada Pix":"Pausada"}. {d.mode!=="off"?" "+(d.amountMode==="max"?"Máximo disponível após tarifa":"Valor fixo "+brl(d.amountCents??0))+" · saldo mínimo "+brl(d.thresholdCents??10000)+" · teto diário "+brl(d.dailyCapCents??0)+".":""}</p>
      {d.restartRequired&&<p className="text-xs text-amber-200">{d.editableLimits?"Servidor reiniciado: confira e reautorize os limites abaixo para reativar.":"Servidor reiniciado: confirme uma nova prévia para reativar a rotina."}</p>}
      {d.message&&<p className="text-xs text-amber-200">{errors[d.message]??"Rotina pausada; confira o estado das operações."}</p>}
      {!o&&d.editableLimits&&<EditExecutionLimits key={d.editableLimits.generation} limits={d.editableLimits} busy={mutation.isPending} onSave={action=>mutation.mutate(action)}/>}
      {!o&&<details open={!d.editableLimits||undefined} className="space-y-3">
        <summary className="cursor-pointer text-sm font-semibold text-gray-300">{d.editableLimits?"Alterar modo ou conferir novamente o destino":"Configurar rotina"}</summary>
        <div className="space-y-3">
        <fieldset disabled={mutation.isPending} className="space-y-2">
          <label className="block text-sm text-gray-300" htmlFor="h2-pix-amount-mode">Como sacar</label>
          <select id="h2-pix-amount-mode" value={amountMode} onChange={e=>setAmountMode(e.target.value==="fixed"?"fixed":"max")} className="w-full rounded-lg border border-gray-700 bg-gray-950 p-2 text-white">
            <option value="max">Sacar o máximo disponível, descontando a tarifa</option>
            <option value="fixed">Sacar um valor fixo</option>
          </select>
          {amountMode==="fixed"?amountControl:<p className="text-xs text-gray-400">A consulta de R$ 5,00 é apenas para conferir o destinatário. A rotina calculará o valor de cada saque.</p>}
        </fieldset>
        {waiting&&<p role="status" className="text-sm text-amber-200">Nova consulta disponível em {countdown} (às {new Date(retryMs).toLocaleTimeString("pt-BR",{timeZone:"America/Sao_Paulo"})}). Aguarde o prazo; não é necessário validar duas vezes.</p>}
        {!revision&&<p className="text-xs text-amber-200">Cadastre ou atualize a chave Pix antes de preparar.</p>}
        <button type="button" disabled={busy||waiting||!revision||amountMode==="fixed"&&amountCents===null} onClick={()=>revision&&(amountMode==="max"||amountCents!==null)&&mutation.mutate({action:"prepare",revision,amountCents:amountMode==="max"?500:amountCents!})} className="w-full rounded-lg bg-sky-700 px-4 py-3 text-sm font-semibold text-white disabled:opacity-50 sm:w-auto">{mutation.isPending?"Consultando a ValidraPay…":waiting?"Aguardando intervalo de segurança":"Configurar saque automático"}</button>
        <p className="text-xs text-gray-400">Confira o destinatário, valor e tarifa uma única vez para configurar a rotina. Nesta etapa, nenhum Pix é enviado.</p>
      </div></details>}
      <button type="button" disabled={mutation.isPending} onClick={()=>mutation.mutate({action:"pause"})} className="rounded border border-gray-600 px-3 py-2 text-sm text-white">Pausar rotina</button>
      {o&&<div className="space-y-2 rounded border border-gray-700 p-3 text-sm text-gray-200">
        <strong>{labels[o.state]}</strong>
        <p>{o.recipient.name} · {o.recipient.documentMasked} · {o.recipient.institutionName}</p>
        <p>{o.ownership==="own"?"Destino próprio":"Terceiro"} · {o.bankBalanceConfirmed?"Saldo institucional confirmado na prévia":"Saldo institucional não confirmado; depende da instituição"}</p>
        <div className="grid grid-cols-1 gap-2 rounded-lg bg-gray-950/60 p-3 sm:grid-cols-3"><span>Pix <strong className="block text-white">{brl(o.amountCents)}</strong></span><span>Tarifa <strong className="block text-white">{brl(o.feeCents)}</strong></span><span>Total <strong className="block text-white">{brl(o.totalCents)}</strong></span></div>
        {base&&<p className="text-xs text-gray-400">Prévia válida até {new Date(o.expiresAt).toLocaleTimeString("pt-BR",{timeZone:"America/Sao_Paulo"})}. {Date.parse(o.expiresAt)<=clock?"Expirada; atualize o controle.":""}</p>}
        {base&&<>
          <div className="space-y-2 border-t border-gray-700 pt-2">
            <p className="font-semibold text-white">Configurar saque automático</p>
            <label className="block text-sm text-gray-300" htmlFor="h2-pix-confirm-mode">Modo do saque automático</label>
            <select id="h2-pix-confirm-mode" value={amountMode} onChange={e=>setAmountMode(e.target.value==="fixed"?"fixed":"max")} className="w-full rounded border border-gray-700 bg-gray-950 p-2 text-white"><option value="max">Máximo disponível após tarifa</option><option value="fixed">Valor fixo da prévia</option></select>
            <label className="block text-sm text-gray-300" htmlFor="h2-pix-minimum">Saldo mínimo para sacar (R$)</label>
            <input id="h2-pix-minimum" value={minimum} onChange={e=>setMinimum(e.target.value)} inputMode="decimal" aria-invalid={!minValid} className="w-full rounded border border-gray-700 bg-gray-950 p-2 text-white"/>
            {!minValid&&<p className="text-xs text-amber-200">Informe entre R$ 5,50 e R$ 1.000,00.</p>}
            <p className="text-xs">{amountMode==="max"?"Ao atingir o mínimo, calcula o maior Pix que cabe na disponibilidade e no teto diário, reservando 3% ou R$ 0,50 de tarifa. A prévia acima é só uma conferência; a tarifa real será verificada antes de cada envio.":"O saque fixo só dispara se houver saldo para o valor mais a tarifa autorizada, além do mínimo escolhido."}</p>
            <label className="block text-xs" htmlFor="h2-pix-cap">Teto diário (R$), incluindo tarifas (até R$ 3.000,00)</label><input id="h2-pix-cap" value={cap} onChange={e=>setCap(e.target.value)} inputMode="decimal" className="w-full rounded border border-gray-700 bg-gray-950 p-2"/>
            <p className="text-xs text-gray-300">Cada Pix é limitado a R$ 1.000,00. O modo máximo pode dividir o saldo em novos saques, respeitando a espera oficial, a conciliação e o teto diário.</p>
            <div className="space-y-2">
              {!o.newDestination?<button type="button" disabled={mutation.isPending||Date.parse(o.expiresAt)<=clock||!minValid||!Number.isSafeInteger(capNumber)||capNumber<o.totalCents||capNumber>EXECUTION_MAX_DAILY_CENTS} onClick={()=>configure("auto")} className="w-full rounded-lg bg-emerald-700 px-4 py-3 font-semibold text-white disabled:opacity-50 sm:w-auto">Ativar saque automático</button>:<p role="status" className="text-sm text-amber-200">A instituição informou que o destino é novo. A rotina de envio automático só está disponível para destinos já utilizados e conferidos.</p>}
              <details className="space-y-2 rounded border border-gray-700 p-2">
                <summary className="cursor-pointer text-sm text-gray-300">Outras opções de saque</summary>
                <p className="text-xs text-amber-200">Enviar agora solicita um Pix real, sujeito à aprovação e conferências da ValidraPay. Não compartilhe códigos.</p>
                <div className="flex flex-wrap gap-2">
          <button type="button" disabled={mutation.isPending||Date.parse(o.expiresAt)<=clock} onClick={()=>{if(window.confirm("Confirmar solicitação REAL de Pix de "+brl(o.amountCents)+" para "+o.recipient.name+", total "+brl(o.totalCents)+"?"))mutation.mutate({action:"confirm",...base});}} className="rounded bg-emerald-700 px-3 py-2 font-medium text-white disabled:opacity-50">Enviar Pix agora</button>
                  <button type="button" disabled={mutation.isPending||Date.parse(o.expiresAt)<=clock||!minValid||!Number.isSafeInteger(capNumber)||capNumber<o.totalCents||capNumber>EXECUTION_MAX_DAILY_CENTS} onClick={()=>configure("prepare")} className="rounded border border-sky-600 px-3 py-2">Preparar automaticamente (confirmar cada Pix)</button>
                </div>
              </details>
          <button type="button" disabled={mutation.isPending} onClick={()=>mutation.mutate({action:"cancel",id:o.id})} className="ml-2 rounded border border-gray-600 px-3 py-2">Cancelar preparação</button>
            </div>
            <p className="text-xs text-gray-400">O primeiro envio para um novo destino exige confirmação individual. Solicitação automática não concede mandato: a instituição decide se exige aprovação e verifica saldo e limites. Rotinas rearmam após leitura abaixo do mínimo; no modo máximo, um Pix de R$ 1.000,00 pode ser seguido de outro no mesmo dia após liquidação, leitura atualizada e espera oficial, dentro do teto diário. Saldo residual limitado pelo teto pode continuar em outro dia. Reinício exige nova autorização. Pausar não cancela ordem já em envio.</p>
          </div>
        </>}
      </div>}
      {o&&!base&&<p className="text-sm text-amber-200">Não repita o Pix enquanto a operação estiver pendente ou em revisão. A liquidação precisa de confirmação bancária e E2E.</p>}
      <details className="space-y-2"><summary className="cursor-pointer text-sm text-gray-300">Histórico de saques ({d.orders.length})</summary>
      {d.orders.map(r=><div key={r.id} className="rounded border border-gray-800 p-2 text-xs text-gray-300">{labels[r.state]} · {brl(r.amountCents)} + {brl(r.feeCents)} · {new Date(r.createdAt).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo"})}{r.endToEndId?" · E2E "+r.endToEndId:""}</div>)}
      </details>
    </>}
    {mutation.isError&&!(waiting&&mutation.error instanceof Error&&mutation.error.message==="preview_wait")&&<p role="alert" className="text-sm text-amber-200">{errors[mutation.error instanceof Error?mutation.error.message:""]??errors.unavailable}</p>}
  </section>;
}
