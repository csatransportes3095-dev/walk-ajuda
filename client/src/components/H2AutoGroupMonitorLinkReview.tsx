import { useState } from "react";
import { trpc } from "@/lib/trpc";

const labels = {
  stale: "O participante ou grupo mudou. Atualize o monitor e reabra a revisão.",
  code_missing: "A notificação não contém um código cadastral válido. Solicite a correção na origem.",
  duplicate_group: "O mesmo código aparece em mais de um participante deste grupo. Não é seguro selecionar um deles manualmente.",
  duplicate_registry: "Existem dois ou mais cadastros ativos com o mesmo código. Revise o cadastro principal sem excluir registros automaticamente.",
  not_found: "Não foi localizado cadastro ativo com o código recebido.",
  blocked: "O cadastro não está autorizado para esta consulta.",
  name_mismatch: "Código único localizado, mas o primeiro nome é diferente. Você pode solicitar uma correção confirmada pelo cliente.",
  matched: "Código e primeiro nome correspondem. Use Confirmar vínculo após verificar a identidade e a autorização.",
  name_invalid: "O primeiro nome informado não corresponde ao cadastro desse código. Confira no cadastro principal.",
  already_linked: "Existe uma autorização anterior. Revogue o vínculo antes de solicitar uma nova correção.",
  pending: "Confirmação pendente.",
} as const;

type Props = { deviceId: string; groupId: string; row: {id:string;label:string}; onRefresh:()=>void };
type Conflict = {code:number;total:number;outsideReport:number;observations:{label:string;selected:boolean;count:number;first:number;last:number}[];
  review?:{states:{referenceKey:string;canMark:boolean;reviewedAt:number|null}[];outcome:"none"|"marked"|"undone"|"stale"};canResolve?:boolean};
const time = (value:number)=>new Date(value).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo",dateStyle:"short",timeStyle:"short"});

export default function H2AutoGroupMonitorLinkReview({deviceId,groupId,row,onRefresh}:Props) {
  const [open,setOpen]=useState(false);
  const [status,setStatus]=useState<keyof typeof labels|null>(null);
  const [conflict,setConflict]=useState<Conflict|null>(null);
  const [showConflict,setShowConflict]=useState(false);
  const [first,setFirst]=useState("");
  const [attested,setAttested]=useState(false);
  const [invitation,setInvitation]=useState<{url:string;expiresAt:number}|null>(null);
  const [error,setError]=useState("");
  const review=trpc.h2AutoAdmin.groupMonitorLinkReview.useMutation();
  const code=/^\s*\*?\s*([0-9]{1,10})\s+/.exec(row.label)?.[1]??"Não identificado";

  async function run(action:"inspect"|"request"|"mark_previous"|"undo_previous",referenceKey?:string) {
    setError("");
    if(action==="inspect"||action==="request"){setConflict(null);setShowConflict(false);setStatus(null);}
    try {
      const result=await review.mutateAsync({
        id:deviceId,groupId,memberId:row.id,label:row.label,action,
        ...(action==="request"?{correctedFirstName:first.trim(),attested:true as const}:{}),
        ...(referenceKey?{referenceKey}:{}),
      });
      if(result.status==="requested"){
        setInvitation({url:window.location.origin+"/confirmar-vinculo-monitor#"+result.token,expiresAt:result.expiresAt});
        setStatus(null);
        setFirst("");setAttested(false);
        onRefresh();
      }else {
        setStatus(result.status);setInvitation(null);
        if(result.status==="duplicate_group"){setConflict(result.conflict);setShowConflict(true);if(action==="mark_previous"||action==="undo_previous")onRefresh();}
        else {setConflict(null);setShowConflict(false);}
      }
    }catch{
      setError("Não foi possível revisar agora. Nenhum vínculo foi liberado. Atualize o monitor e confira novamente.");
    }
  }
  async function copy(){
    if(!invitation)return;
    try{await navigator.clipboard.writeText(invitation.url);setError("Link copiado. Envie somente ao cliente cuja identidade você verificou.");}
    catch{setError("Selecione e copie o link abaixo manualmente.");}
  }

  return <div className="space-y-2">
    <button type="button" aria-expanded={open} onClick={()=>{setOpen(v=>!v);}}
      className="rounded-lg border border-violet-400/40 px-2 py-1 text-xs font-bold text-violet-200">
      {open?"FECHAR REVISÃO":"EDITAR / REVISAR VÍNCULO"}
    </button>
    {open && <section className="space-y-3 rounded-xl border border-violet-400/30 bg-[#15182b] p-3 text-sm">
      <p className="font-bold text-violet-200">Revisão da referência cadastral</p>
      <p className="break-words text-xs text-slate-300">Notificação original: <strong>{row.label}</strong></p>
      <p className="text-xs text-slate-300">Código recebido (fixo): <strong>{code}</strong></p>
      <button type="button" disabled={review.isPending} onClick={()=>void run("inspect")}
        className="rounded-lg border border-cyan-400/40 px-3 py-2 font-semibold text-cyan-200 disabled:opacity-40">Verificar cadastro pelo código</button>
      {status && <p role="status" className="text-xs leading-relaxed text-amber-200">{labels[status]}</p>}
      {status==="duplicate_group"&&conflict&& <div className="space-y-3 rounded-lg border border-amber-400/30 p-3">
        <p className="font-bold text-amber-200">Código #{conflict.code}: {conflict.total} referências conflitantes</p>
        <button type="button" aria-expanded={showConflict} onClick={()=>setShowConflict(v=>!v)}
          className="rounded-lg border border-amber-400/40 px-3 py-2 text-xs font-semibold text-amber-200">
          {showConflict?"Ocultar conflitos":"Visualizar conflitos"}
        </button>
        {showConflict&& <>
          <p className="text-xs text-slate-300">Registros observados neste grupo nos últimos 30 dias. Etiquetas iguais não comprovam que sejam a mesma pessoa.</p>
          <p className="text-xs text-slate-300">Arquive uma observação anterior para retirá-la da lista principal, sem excluir o histórico. O arquivo não comprova identidade nem libera dados cadastrais. Uma nova atividade invalida o arquivo.</p>
          {!conflict.review&&<p role="status" className="text-xs text-amber-200">Marcações administrativas temporariamente indisponíveis.</p>}
          {conflict.review?.outcome==="marked"&&<p role="status" className="text-xs font-semibold text-emerald-200">Referência arquivada. Somente uma autorização independente e válida da referência atual pode liberar seu vínculo.</p>}
          {conflict.review?.outcome==="undone"&&<p role="status" className="text-xs font-semibold text-emerald-200">Marcação desfeita. Histórico preservado.</p>}
          {conflict.review?.outcome==="stale"&&<p role="status" className="text-xs text-amber-200">A referência mudou ou não é anterior. Confira a lista atualizada.</p>}
          <ul className="space-y-2">
            {conflict.observations.map((entry,index)=>{
              const mark=conflict.review?.states[index];
              const marked=mark?.reviewedAt!=null;
              return <li key={mark?.referenceKey??index} className="space-y-2 rounded-lg border border-white/10 bg-slate-950/50 p-3">
                <p className="break-words font-semibold text-slate-100">{entry.label}</p>
                {entry.selected&&<p className="text-xs text-cyan-200">Registro em revisão</p>}
                {marked&&<p className="text-xs font-semibold text-amber-200">Referência anterior (revisão ADM) · {time(mark!.reviewedAt!)} · Identidade não confirmada</p>}
                <p className="text-xs text-slate-300">{entry.count} mensagens observadas · Vínculo bloqueado por conflito</p>
                <p className="text-xs text-slate-400">Primeira: {time(entry.first)} · Última: {time(entry.last)}</p>
                {mark&&(mark.canMark||marked)&&<button type="button" disabled={review.isPending}
                  onClick={()=>void run(marked?"undo_previous":"mark_previous",mark.referenceKey)}
                  className="rounded-lg border border-amber-400/40 px-3 py-2 text-xs font-semibold text-amber-200 disabled:opacity-40">
                  {marked?"Restaurar referência na lista":"Arquivar referência anterior"}
                </button>}
              </li>;
            })}
          </ul>
          {conflict.outsideReport>0&&<p className="text-xs text-amber-200">Também existem {conflict.outsideReport} referências sem atividade visível no relatório de 30 dias, que ainda participam da verificação de duplicidade.</p>}
          <p className="text-xs text-slate-400">A lista é uma consulta pontual. Verifique novamente após uma sincronização. As marcações expiram em até 30 dias e não escolhem, fundem ou excluem identidades.</p>
          {conflict.canResolve&&<div className="space-y-2 rounded-lg border border-emerald-400/30 p-3"><p className="font-bold text-emerald-200">Revisão de referências concluída</p><p className="text-xs text-slate-300">Uma autorização autenticada ainda válida para esta referência exata será reaproveitada ao atualizar o Monitor. Se o vínculo continuar bloqueado, é necessária uma confirmação individual, sem atribuir a atividade anterior ao cadastro.</p></div>}
        </>}
      </div>}
      {(status==="name_mismatch"||status==="name_invalid"||(status==="duplicate_group"&&conflict?.canResolve))&& <div className="space-y-3 border-t border-white/10 pt-3">
        <label className="block text-xs font-semibold text-slate-200">
          Primeiro nome correto conforme cadastro
          <input value={first} onChange={e=>setFirst(e.target.value)} maxLength={64} autoComplete="off"
            className="mt-1 w-full rounded-lg border border-slate-600 bg-slate-950 px-3 py-2 text-sm text-white" placeholder="Primeiro nome"/>
        </label>
        <label className="flex items-start gap-2 text-xs leading-relaxed text-slate-300">
          <input type="checkbox" checked={attested} onChange={e=>setAttested(e.target.checked)} className="mt-1"/>
          Verifiquei a identidade em canal confiável e vou encaminhar o pedido de autorização somente ao próprio cliente.
        </label>
        <button type="button" disabled={review.isPending||!attested||!first.trim()} onClick={()=>void run("request")}
          className="rounded-lg bg-violet-600 px-3 py-2 font-bold text-white disabled:opacity-40">{status==="duplicate_group"?"Validar referência atual com autorização":"Solicitar confirmação do cliente"}</button>
      </div>}
      {invitation && <div className="space-y-2 rounded-lg border border-emerald-400/30 p-3">
        <p role="status" className="font-semibold text-emerald-200">Aguardando autorização do cliente</p>
        <p className="text-xs text-slate-300">O link expira às {new Date(invitation.expiresAt).toLocaleTimeString("pt-BR",{timeZone:"America/Sao_Paulo",hour:"2-digit",minute:"2-digit"})}. Somente a conta H2 correta pode autorizar. Após a confirmação, atualize o monitor.</p>
        <textarea readOnly value={invitation.url} rows={3} onFocus={e=>e.target.select()}
          aria-label="Link de confirmação individual" className="w-full rounded-lg border border-slate-600 bg-slate-950 p-2 text-xs text-slate-200"/>
        <button type="button" onClick={()=>void copy()} className="rounded-lg border border-emerald-400/40 px-3 py-2 text-xs font-bold text-emerald-200">Copiar link</button>
      </div>}
      {error&&<p role="status" className="text-xs text-slate-300">{error}</p>}
      <p className="text-xs text-slate-400">A revisão não altera o nome original, o cadastro, o APK ou a contagem de atividades.</p>
    </section>}
  </div>;
}
