import {useState} from "react";
import {useQuery,useMutation} from "@tanstack/react-query";
import type {ExecutionAction,ExecutionView,ExecutionState} from "@shared/validraFinanceExecution";
const path="/api/admin/validra-finance/execution";
const brl=(v:number)=>new Intl.NumberFormat("pt-BR",{style:"currency",currency:"BRL"}).format(v/100);
const labels:Record<ExecutionState,string>={prepared:"Aguardando confirmação",submitting:"Solicitação em envio",pending_approval:"Aguardando aprovação bancária",processing:"Processando na instituição",settled:"Liquidado",refused:"Recusado pela instituição — rotina pausada",review:"Revisão obrigatória — novos envios bloqueados",expired:"Prévia vencida",cancelled:"Preparação cancelada"};
const errors:Record<string,string>={disabled:"Execução não liberada no servidor.",busy:"Existe uma operação não concluída.",preview_wait:"Respeite a espera da consulta oficial (até cinco minutos ou prazo informado pela instituição).",invalid_preview:"A prévia oficial não confirmou as condições. Confira a conta e o portal.",automatic_authority:"Solicitações automáticas exigem um destino já utilizado, conferido e autorizado. Faça a primeira solicitação com confirmação individual.",permissions_or_balance:"Permissões ou disponibilidade atual insuficientes.",history_pending:"Há envios pendentes ou histórico indisponível.",insufficient_or_limit:"Valor, tarifa ou limites não confirmados.",institution_balance:"Saldo institucional não confirmado.",daily_cap:"Teto diário local excedido.",destination_changed:"Destino ou credencial mudou. Refaça a prévia.",confirmation_mismatch:"A confirmação não corresponde à ordem atual.",preview_expired:"Prévia vencida.",unavailable:"Não foi possível confirmar o resultado. Atualize antes de tentar novamente."};
export function ValidraFinanceExecutionPanel({revision,amountCents}:{revision:string|null;amountCents:number|null}){
  const [cap,setCap]=useState("100");
  const capNumber=/^\d{1,4}([,.]\d{1,2})?$/.test(cap.trim())?Math.round(Number(cap.replace(",","."))*100):NaN;
  const query=useQuery({queryKey:["validra-finance-execution"],queryFn:async({signal}):Promise<ExecutionView>=>{
    const r=await fetch(path,{credentials:"same-origin",cache:"no-store",signal});if(!r.ok)throw Error("unavailable");return r.json();
  },retry:false,refetchInterval:15000,gcTime:0});
  const mutation=useMutation({mutationFn:async(action:ExecutionAction)=>{
    const r=await fetch(path,{method:"POST",credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json","X-H2-Finance-Control":"1"},body:JSON.stringify(action)});
    const data=await r.json().catch(()=>({error:"unavailable"}));if(!r.ok)throw Error(data.error??"unavailable");return data as ExecutionView;
  },onSettled:()=>void query.refetch()});
  const d=query.isError?undefined:query.data,o=d?.order,prepared=o?.state==="prepared",busy=mutation.isPending||query.isFetching;
  const base=prepared&&o?{id:o.id,confirmationHash:o.confirmationHash,totalCents:o.totalCents,confirmed:true as const}:null;
  const configure=(mode:"prepare"|"auto")=>{
    if(!base||!o||!Number.isSafeInteger(capNumber)||capNumber<o.totalCents||capNumber>100000)return;
    const description=mode==="auto"?"AUTORIZO criar solicitações reais recorrentes para o recebedor conferido, confirmo que tenho autorização para solicitá-las e entendo que podem ser liquidadas pela instituição ou exigir aprovação adicional":"AUTORIZO apenas preparar solicitações, sem enviar automaticamente";
    if(window.confirm(description+"; valor por Pix "+brl(o.amountCents)+", tarifa máxima "+brl(o.feeCents)+", teto diário total "+brl(capNumber)+", gatilho de R$100. O banco continua aplicando todas as suas regras."))mutation.mutate({action:"configure",...base,mode,dailyCapCents:capNumber});
  };
  return <section className="rounded-lg border border-emerald-800/70 p-3 space-y-3" aria-label="Execução Pix no H2 Finance">
    <p className="text-sm font-semibold text-white">Execução Pix · H2 Finance</p>
    {!d?<p className="text-xs text-gray-400">Controle indisponível ou aguardando consulta.</p>:!d.available?<p className="text-xs text-amber-200">Execução real desativada no servidor. A consulta e o portal oficial continuam disponíveis.</p>:<>
      <p className="text-sm text-gray-200">Rotina: {d.mode==="auto"?"Solicitações Pix automáticas autorizadas no H2":d.mode==="prepare"?"Preparação automática — confirmar cada Pix":"Pausada"}. {d.mode!=="off"&&d.amountCents!==null?"Valor "+brl(d.amountCents)+", teto diário "+brl(d.dailyCapCents??0)+".":""}</p>
      {d.restartRequired&&<p className="text-xs text-amber-200">Servidor reiniciado: confirme uma nova prévia para reativar a rotina.</p>}
      {d.message&&<p className="text-xs text-amber-200">{errors[d.message]??"Rotina pausada; confira o estado das operações."}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy||!!o||!revision||amountCents===null} onClick={()=>revision&&amountCents!==null&&mutation.mutate({action:"prepare",revision,amountCents})} className="rounded bg-sky-700 px-3 py-2 text-sm text-white disabled:opacity-50">Preparar Pix para confirmação</button>
        <button type="button" disabled={mutation.isPending} onClick={()=>mutation.mutate({action:"pause"})} className="rounded border border-gray-600 px-3 py-2 text-sm text-white">Pausar rotina</button>
      </div>
      {o&&<div className="space-y-2 rounded border border-gray-700 p-3 text-sm text-gray-200">
        <strong>{labels[o.state]}</strong>
        <p>{o.recipient.name} · {o.recipient.documentMasked} · {o.recipient.institutionName}</p>
        <p>{o.ownership==="own"?"Destino próprio":"Terceiro"} · {o.bankBalanceConfirmed?"Saldo institucional confirmado na prévia":"Saldo institucional não confirmado; depende da instituição"}</p>
        <p>Pix {brl(o.amountCents)} · Tarifa {brl(o.feeCents)} · Total {brl(o.totalCents)}</p>
        {base&&<><p className="text-xs text-amber-200">Confira o recebedor. Confirmar solicita um Pix real pela API, sujeito à aprovação e conferências da ValidraPay. Não compartilhe códigos.</p>
          <button type="button" disabled={mutation.isPending||Date.parse(o.expiresAt)<=Date.now()} onClick={()=>{if(window.confirm("Confirmar solicitação REAL de Pix de "+brl(o.amountCents)+" para "+o.recipient.name+", total "+brl(o.totalCents)+"?"))mutation.mutate({action:"confirm",...base});}} className="rounded bg-emerald-700 px-3 py-2 font-medium text-white disabled:opacity-50">Confirmar e solicitar Pix real</button>
          <button type="button" disabled={mutation.isPending} onClick={()=>mutation.mutate({action:"cancel",id:o.id})} className="ml-2 rounded border border-gray-600 px-3 py-2">Cancelar preparação</button>
          <div className="space-y-2 border-t border-gray-700 pt-2">
            <p className="text-xs">Rotina ao atingir R$100 de disponibilidade: escolha o teto diário incluindo tarifas. A prévia exibida vincula o recebedor, valor e tarifa máxima.</p>
            <label className="block text-xs" htmlFor="h2-pix-cap">Teto diário (R$)</label><input id="h2-pix-cap" value={cap} onChange={e=>setCap(e.target.value)} inputMode="decimal" className="w-full rounded border border-gray-700 bg-gray-950 p-2"/>
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={mutation.isPending||!Number.isSafeInteger(capNumber)||capNumber<o.totalCents||capNumber>100000} onClick={()=>configure("prepare")} className="rounded border border-sky-600 px-3 py-2">Ativar preparação automática</button>
              {!o.newDestination&&<button type="button" disabled={mutation.isPending||!Number.isSafeInteger(capNumber)||capNumber<o.totalCents||capNumber>100000} onClick={()=>configure("auto")} className="rounded border border-emerald-600 px-3 py-2">Autorizar solicitações automáticas</button>}
            </div>
            <p className="text-xs text-gray-400">O primeiro envio para um novo destino exige confirmação individual. Solicitação automática não concede mandato: a instituição decide se exige aprovação e verifica saldo e limites. Rotinas rearmam após leitura abaixo da meta e exigem nova autorização após reinício. Pausar não cancela ordem já em envio.</p>
          </div>
        </>}
      </div>}
      <p className="text-xs text-gray-400">Histórico do H2: a confirmação bancária e o E2E são obrigatórios para marcar liquidação. Uma resposta incerta bloqueia novas ordens; não repita pelo portal antes de conferir.</p>
      {d.orders.map(r=><div key={r.id} className="rounded border border-gray-800 p-2 text-xs text-gray-300">{labels[r.state]} · {brl(r.amountCents)} + {brl(r.feeCents)} · {new Date(r.createdAt).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo"})}{r.endToEndId?" · E2E "+r.endToEndId:""}</div>)}
    </>}
    {mutation.isError&&<p role="alert" className="text-xs text-amber-200">{errors[mutation.error instanceof Error?mutation.error.message:""]??errors.unavailable}</p>}
  </section>;
}
