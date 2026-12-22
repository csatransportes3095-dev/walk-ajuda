import { useState } from "react";
import { trpc } from "@/lib/trpc";

const labels = {
  stale: "O participante ou grupo mudou. Atualize o monitor e reabra a revisão.",
  code_missing: "A notificação não contém um código cadastral válido. Solicite a correção na origem.",
  duplicate_group: "Há mais de uma referência com o mesmo código no histórico.",
  duplicate_registry: "Existem dois ou mais cadastros ativos com o mesmo código. Revise o cadastro principal sem excluir registros automaticamente.",
  not_found: "Não foi localizado cadastro ativo com o código recebido.",
  blocked: "O cadastro não está autorizado para esta consulta.",
  name_mismatch: "Código localizado, mas o primeiro nome não confere. A atividade por nome permanece disponível.",
  matched: "Código e primeiro nome conferem com o cadastro. A atividade permanece disponível.",
  name_invalid: "O primeiro nome informado não corresponde ao cadastro desse código. Confira no cadastro principal.",
  already_linked: "Existe uma autorização anterior. Revogue o vínculo antes de solicitar uma nova correção.",
  pending: "Confirmação pendente.",
} as const;

type Props = { deviceId: string; groupId: string; row: {id:string;label:string}; onRefresh:()=>void };
type Conflict = {code:number;total:number;outsideReport:number;observations:{label:string;selected:boolean;count:number;first:number;last:number}[];
  review?:{states:{referenceKey:string;canMark:boolean;reviewedAt:number|null}[];outcome:"none"|"marked"|"undone"|"stale"};canResolve?:boolean;registryCheck?:"matched"|"name_mismatch"|"duplicate_registry"|"not_found"|"blocked"|"unavailable"};
const time = (value:number)=>new Date(value).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo",dateStyle:"short",timeStyle:"short"});

export default function H2AutoGroupMonitorLinkReview({deviceId,groupId,row,onRefresh}:Props) {
  const [open,setOpen]=useState(false);
  const [status,setStatus]=useState<keyof typeof labels|null>(null);
  const [conflict,setConflict]=useState<Conflict|null>(null);
  const [showConflict,setShowConflict]=useState(false);
  const [error,setError]=useState("");
  const review=trpc.h2AutoAdmin.groupMonitorLinkReview.useMutation();
  const code=/^\s*\*?\s*([0-9]{1,10})\s+/.exec(row.label)?.[1]??"Não identificado";

  async function run(action:"inspect"|"mark_previous"|"undo_previous",referenceKey?:string) {
    setError("");
    if(action==="inspect"){setConflict(null);setShowConflict(false);setStatus(null);}
    if(action==="mark_previous"&&!window.confirm("Remover esta referência anterior da lista principal? O histórico será preservado e poderá ser restaurado."))return;
    try {
      const result=await review.mutateAsync({
        id:deviceId,groupId,memberId:row.id,label:row.label,action,
        ...(referenceKey?{referenceKey}:{}),
      });
      if(result.status==="requested"){
        setError("Resposta inesperada. Atualize o Monitor.");
        return;
      }
      setStatus(result.status);
      if(result.status==="duplicate_group"){
        setConflict(result.conflict);setShowConflict(true);
      }else{
        setConflict(null);setShowConflict(false);
      }
      onRefresh();
    }catch{
      setError("Não foi possível concluir a revisão agora. Confira novamente.");
    }
  }

  return <div className="space-y-2">
    <button type="button" aria-expanded={open} onClick={()=>{setOpen(v=>!v);}}
      className="rounded-lg border border-violet-400/40 px-2 py-1 text-xs font-bold text-violet-200">
      {open?"FECHAR REVISÃO":"REVISAR HISTÓRICO"}
    </button>
    {open && <section className="space-y-3 rounded-xl border border-violet-400/30 bg-[#15182b] p-3 text-sm">
      <p className="font-bold text-violet-200">Revisão administrativa do histórico</p>
      <p className="break-words text-xs text-slate-300">Notificação original: <strong>{row.label}</strong></p>
      <p className="text-xs text-slate-300">Código recebido (fixo): <strong>{code}</strong></p>
      <button type="button" disabled={review.isPending} onClick={()=>void run("inspect")}
        className="rounded-lg border border-cyan-400/40 px-3 py-2 font-semibold text-cyan-200 disabled:opacity-40">{conflict?.canResolve?"Confirmar referência / pesquisar novamente":"Pesquisar novamente pelo código"}</button>
      {status && !conflict?.canResolve && <p role="status" className="text-xs leading-relaxed text-slate-300">{labels[status]}</p>}
      {status==="duplicate_group"&&conflict&& <div className="space-y-3 rounded-lg border border-amber-400/30 p-3">
        <p className="font-bold text-amber-200">Código #{conflict.code}: {conflict.total} referências no histórico</p>
        <button type="button" aria-expanded={showConflict} onClick={()=>setShowConflict(v=>!v)}
          className="rounded-lg border border-amber-400/40 px-3 py-2 text-xs font-semibold text-amber-200">
          {showConflict?"Ocultar conflitos":"Visualizar conflitos"}
        </button>
        {showConflict&& <>
          <p className="text-xs text-slate-300">Registros observados neste grupo nos últimos 30 dias. Etiquetas iguais não comprovam que sejam a mesma pessoa.</p>
          <p className="text-xs text-slate-300">Remova a referência antiga da lista principal. O registro fica arquivado e pode ser restaurado. Se houver nova atividade, ele volta para revisão.</p>
          {!conflict.review&&<p role="status" className="text-xs text-amber-200">Marcações administrativas temporariamente indisponíveis.</p>}
          {conflict.review?.outcome==="marked"&&<p role="status" className="text-xs font-semibold text-emerald-200">Referência anterior removida da lista principal. Pesquisa atualizada.</p>}
          {conflict.review?.outcome==="undone"&&<p role="status" className="text-xs font-semibold text-emerald-200">Marcação desfeita. Histórico preservado.</p>}
          {conflict.review?.outcome==="stale"&&<p role="status" className="text-xs text-amber-200">A referência mudou ou não é anterior. Confira a lista atualizada.</p>}
          <ul className="space-y-2">
            {conflict.observations.map((entry,index)=>{
              const mark=conflict.review?.states[index];
              const marked=mark?.reviewedAt!=null;
              return <li key={mark?.referenceKey??index} className="space-y-2 rounded-lg border border-white/10 bg-slate-950/50 p-3">
                <p className="break-words font-semibold text-slate-100">{entry.label}</p>
                {entry.selected&&<p className="text-xs text-cyan-200">Registro em revisão</p>}
                {marked&&<p className="text-xs font-semibold text-amber-200">Referência anterior (revisão ADM) · {time(mark!.reviewedAt!)}</p>}
                <p className="text-xs text-slate-300">{entry.count} mensagens observadas</p>
                <p className="text-xs text-slate-400">Primeira: {time(entry.first)} · Última: {time(entry.last)}</p>
                {mark&&(mark.canMark||marked)&&<button type="button" disabled={review.isPending}
                  onClick={()=>void run(marked?"undo_previous":"mark_previous",mark.referenceKey)}
                  className="rounded-lg border border-amber-400/40 px-3 py-2 text-xs font-semibold text-amber-200 disabled:opacity-40">
                  {marked?"Restaurar na lista":"Remover referência antiga"}
                </button>}
              </li>;
            })}
          </ul>
          {conflict.outsideReport>0&&<p className="text-xs text-amber-200">Também existem {conflict.outsideReport} referências sem atividade visível no relatório de 30 dias, que ainda participam da verificação de duplicidade.</p>}
          <p className="text-xs text-slate-400">A lista é uma consulta pontual. Verifique novamente após uma sincronização. As marcações expiram em até 30 dias e não escolhem, fundem ou excluem identidades.</p>
          {conflict.canResolve&&<div className="space-y-2 rounded-lg border border-emerald-400/30 p-3"><p className="font-bold text-emerald-200">Revisão de referências concluída</p><p className="text-xs text-slate-300">A referência atual fica disponível no Monitor sem login do cliente. A pesquisa de código e primeiro nome não cria um vínculo cadastral.</p>
            {conflict.registryCheck&&<p role="status" className={conflict.registryCheck==="matched"?"text-xs font-semibold text-emerald-200":"text-xs text-amber-200"}>
              {conflict.registryCheck==="unavailable"?"Pesquisa cadastral indisponível.":labels[conflict.registryCheck]}
            </p>}
          </div>}
        </>}
      </div>}
      {error&&<p role="status" className="text-xs text-slate-300">{error}</p>}
      <p className="text-xs text-slate-400">A revisão não altera o nome original, o cadastro, o APK ou a contagem de atividades.</p>
    </section>}
  </div>;
}
