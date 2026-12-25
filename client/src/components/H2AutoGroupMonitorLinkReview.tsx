import { useRef, useState } from "react";
import { Archive, CheckCircle2, AlertTriangle, RefreshCw, History } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { monitorReferenceStatus, summarizeMonitorReferenceReview, type MonitorReferenceConflict, type MonitorReferenceRow } from "@/lib/h2MonitorReviewPresentation";

const labels = {
  stale: "O grupo ou a referência mudou. Atualize a consulta.",
  code_missing: "Não há código cadastral válido na notificação.",
  duplicate_group: "Há referências com o mesmo código no histórico.",
  duplicate_registry: "Há mais de um cadastro ativo com esse código. Confira o Cadastro Global.",
  not_found: "Nenhum cadastro ativo localizado com esse código.",
  blocked: "Cadastro bloqueado para esta consulta.",
  name_mismatch: "O primeiro nome não confere com o cadastro.",
  matched: "Código e primeiro nome conferem. Isso não confirma a identidade nem autoriza o vínculo.",
  name_invalid: "O primeiro nome informado não corresponde ao cadastro.",
  already_linked: "Existe autorização anterior; confira o vínculo separado.",
  pending: "Confirmação pendente.",
} as const;

type Row = MonitorReferenceRow & {id:string;label:string;count:number;first:number;last:number};
type Props = { deviceId:string;groupId:string;row:Row;onRefresh:()=>void };
type Action="inspect"|"mark_previous"|"undo_previous";
type Result={status:keyof typeof labels;conflict:MonitorReferenceConflict|null;at:number;activityKey:string};
type Entry=ReturnType<typeof summarizeMonitorReferenceReview>["active"][number];
const time=(value:number)=>new Date(value).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo",dateStyle:"short",timeStyle:"short"});

function ReferenceCard({entry,busy,canChange,onChange}:{entry:Entry;busy:boolean;canChange:boolean;onChange:(action:Action,key:string)=>void}){
  const {observation,mark}=entry;
  const archived=mark?.reviewedAt!=null;
  return <li className="min-w-0 space-y-2 rounded-xl border border-white/10 bg-slate-950/50 p-3">
    <p className="break-words text-sm font-semibold text-white">{observation.label}</p>
    <p className={"text-xs font-semibold "+(archived?"text-slate-300":mark?.canMark?"text-amber-200":"text-cyan-200")}>
      {archived?"Arquivada":observation.selected?"Referência selecionada":mark?.canMark?"Referência anterior disponível para arquivar":"Referência não arquivada"}
    </p>
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-300">
      <span>{observation.count} {observation.count===1?"mensagem observada":"mensagens observadas"}</span>
      <span>Última atividade: {time(observation.last)}</span>
    </div>
    <details className="text-xs text-slate-400">
      <summary className="cursor-pointer">Mais detalhes</summary>
      <p className="mt-1">Primeira atividade: {time(observation.first)}</p>
      {archived&&<p>Arquivada pelo ADM em {time(mark!.reviewedAt!)}</p>}
    </details>
    {canChange&&mark&&(archived||mark.canMark)&&<button type="button" disabled={busy}
      onClick={()=>onChange(archived?"undo_previous":"mark_previous",mark.referenceKey)}
      className="rounded-lg border border-amber-400/40 px-3 py-2 text-xs font-bold text-amber-200 disabled:opacity-40">
      {archived?"Restaurar referência":"Arquivar referência antiga"}
    </button>}
  </li>;
}

export default function H2AutoGroupMonitorLinkReview({deviceId,groupId,row,onRefresh}:Props){
  const [open,setOpen]=useState(false);
  const [result,setResult]=useState<Result|null>(null);
  const [showArchived,setShowArchived]=useState(false);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const gate=useRef(false);
  const review=trpc.h2AutoAdmin.groupMonitorLinkReview.useMutation();
  const liveStatus=monitorReferenceStatus(row);
  const activityKey=JSON.stringify([row.first,row.last,row.count]);
  const code=/^\s*\*?\s*([0-9]{1,10})\s+/.exec(row.label)?.[1]??"Não identificado";
  const presentation=result?.conflict?summarizeMonitorReferenceReview(result.conflict):null;
  // A periodic report refresh can invalidate the last inspection. Never treat
  // the cached comparison as proof that an active conflict is still resolved.
  const changed=!!result&&(result.activityKey!==activityKey||
    (presentation?.resolved===true&&liveStatus!=="reviewed")||
    (result.status==="matched"&&liveStatus==="pending"));
  const current=changed?null:result;
  const conflict=current?.conflict??null;
  const view=conflict?summarizeMonitorReferenceReview(conflict):null;

  async function run(action:Action,referenceKey?:string){
    if(gate.current)return;
    if(action==="mark_previous"&&!window.confirm("Arquivar esta referência antiga? Ela sairá da lista principal, mas o histórico será preservado. Isso não confirma a identidade."))return;
    if(action==="undo_previous"&&!window.confirm("Restaurar esta referência na lista principal? O código poderá voltar para revisão."))return;
    gate.current=true;setBusy(true);setError("");
    if(action==="inspect"){setResult(null);setShowArchived(false);}
    try{
      const response=await review.mutateAsync({id:deviceId,groupId,memberId:row.id,label:row.label,action,
        ...(referenceKey?{referenceKey}:{}),
      });
      if(response.status==="requested"){
        setResult(null);setError("Resposta inesperada. Atualize o Monitor.");return;
      }
      const nextConflict=response.status==="duplicate_group"?response.conflict:null;
      setResult({status:response.status,conflict:nextConflict,at:Date.now(),activityKey});
      if(nextConflict?.review?.outcome==="marked"&&nextConflict.canResolve)setShowArchived(false);
      if(nextConflict?.review?.outcome==="stale")setError("A referência mudou. Confira o resultado atualizado antes de continuar.");
      onRefresh();
    }catch{
      setResult(null);
      setError("Não foi possível consultar ou atualizar a revisão. Atualize antes de tentar novamente.");
    }finally{gate.current=false;setBusy(false);}
  }

  function toggle(){
    if(open){setOpen(false);return;}
    setOpen(true);setShowArchived(false);void run("inspect");
  }

  return <div className="min-w-0 space-y-2">
    <button type="button" aria-expanded={open} disabled={busy&&!open} onClick={toggle}
      className={"inline-flex max-w-full items-center gap-2 rounded-lg border px-3 py-2 text-xs font-bold "+
        (liveStatus==="pending"?"border-amber-400/40 bg-amber-400/10 text-amber-200":"border-violet-400/40 text-violet-200")}>
      <History className="h-4 w-4 shrink-0"/>{open?"Fechar histórico":liveStatus==="pending"?"Revisar referências":"Ver histórico de referências"}
    </button>
    {open&&<section aria-label="Histórico de referências" className="min-w-0 space-y-3 rounded-xl border border-violet-400/30 bg-[#15182b] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-bold text-white">Histórico · código #{code}</p>
        <button type="button" disabled={busy} onClick={()=>void run("inspect")} className="inline-flex items-center gap-1 rounded-lg border border-cyan-400/40 px-3 py-2 text-xs font-bold text-cyan-200 disabled:opacity-40">
          <RefreshCw className={"h-3.5 w-3.5 "+(busy?"animate-spin":"")}/> {busy?"Consultando…":"Atualizar consulta"}
        </button>
      </div>
      {busy&&!current&&<p role="status" className="text-xs text-slate-300">Consultando referências do grupo…</p>}
      {error&&<p role="alert" className="rounded-lg border border-amber-400/30 p-2 text-xs text-amber-200">{error}</p>}
      {changed&&!busy&&<p role="status" className="rounded-lg border border-amber-400/30 p-2 text-xs text-amber-200">O Monitor mudou desde a última consulta. Atualize para conferir a revisão atual.</p>}
      {view&&conflict&&<>
        <div role="status" className={"rounded-xl border p-3 "+(view.resolved?"border-emerald-400/30 bg-emerald-500/10":liveStatus==="archived"?"border-slate-600 bg-slate-900/60":"border-amber-400/30 bg-amber-500/10")}>
          <p className={"flex items-center gap-2 text-sm font-bold "+(view.resolved?"text-emerald-200":liveStatus==="archived"?"text-slate-200":"text-amber-200")}>
            {view.resolved?<CheckCircle2 className="h-4 w-4 shrink-0"/>:liveStatus==="archived"?<Archive className="h-4 w-4 shrink-0"/>:<AlertTriangle className="h-4 w-4 shrink-0"/>}
            {view.resolved?"Revisão concluída":liveStatus==="archived"?"Referência arquivada":!view.metadataReady?"Revisão indisponível":view.pending>0?"Precisa revisar":"Confira referências pendentes"}
          </p>
          <p className="mt-1 text-xs text-slate-200">{view.active.length} não {view.active.length===1?"arquivada":"arquivadas"} · {view.archived.length} {view.archived.length===1?"arquivada":"arquivadas"}{conflict.outsideReport>0?" · "+conflict.outsideReport+" fora do relatório":""}</p>
          {view.resolved&&<p className="mt-1 text-xs text-slate-300">A lista principal mantém a referência atual. Nenhum vínculo cadastral foi confirmado por esta revisão.</p>}
          {!view.metadataReady&&<p className="mt-1 text-xs text-amber-200">As marcações estão indisponíveis. Nenhuma ação de arquivamento está habilitada.</p>}
        </div>
        {view.active.length>0&&<div className="space-y-2">
          <p className="text-xs font-bold text-slate-300">{view.resolved?"Referência atual":"Referências na lista principal"}</p>
          {!view.resolved&&view.pending>0&&<p className="text-xs text-slate-400">Arquive somente as referências antigas que você revisou. Os registros não serão apagados.</p>}
          <ul className="space-y-2">{view.active.map(entry=><ReferenceCard key={entry.mark?.referenceKey??entry.index} entry={entry}
            busy={busy} canChange={view.metadataReady&&!view.resolved} onChange={(action,key)=>void run(action,key)}/>)}</ul>
        </div>}
        {view.archived.length>0&&<div className="space-y-2">
          <button type="button" aria-expanded={showArchived} onClick={()=>setShowArchived(v=>!v)}
            className="flex w-full min-w-0 items-center gap-2 rounded-xl border border-slate-600 bg-slate-900/60 px-3 py-2 text-left text-xs font-bold text-slate-200">
            <Archive className="h-4 w-4 shrink-0"/><span className="flex-1">Histórico arquivado ({view.archived.length})</span><span>{showArchived?"Ocultar":"Mostrar"}</span>
          </button>
          {showArchived&&<ul className="space-y-2">{view.archived.map(entry=><ReferenceCard key={entry.mark!.referenceKey} entry={entry}
            busy={busy} canChange={view.metadataReady} onChange={(action,key)=>void run(action,key)}/>)}</ul>}
        </div>}
        {conflict.outsideReport>0&&<p className="text-xs text-amber-200">Há referências fora dos últimos 30 dias que ainda impedem concluir a revisão. Nenhum registro oculto será identificado aqui.</p>}
        {view.resolved&&conflict.registryCheck&&<div className="rounded-lg border border-cyan-400/20 p-3">
          <p className="text-xs font-bold text-cyan-200">Comparação com Cadastro Global</p>
          <p className="mt-1 text-xs text-slate-300">{conflict.registryCheck==="unavailable"?"Consulta cadastral indisponível.":labels[conflict.registryCheck]}</p>
        </div>}
        <details className="text-xs text-slate-400"><summary className="cursor-pointer">Entenda as regras do histórico</summary>
          <p className="mt-1">As marcações expiram em até 30 dias e podem ser desfeitas. Nova atividade em uma referência antiga pode exigir nova revisão. Nomes iguais não comprovam identidade. A revisão não altera o cadastro, o APK nem os totais de atividade.</p>
        </details>
      </>}
      {current&&current.status!=="duplicate_group"&&<div role="status" className={"rounded-xl border p-3 text-xs "+(current.status==="matched"?"border-cyan-400/30 text-cyan-200":"border-amber-400/30 text-amber-200")}>
        {current.status==="matched"&&<p className="mb-1 font-bold">Comparação cadastral</p>}{labels[current.status]}
      </div>}
      {current&&<p className="text-[10px] text-slate-400">Última consulta: {time(current.at)} · consulta pontual</p>}
    </section>}
  </div>;
}
