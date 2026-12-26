import { useState } from "react";
import { AlertTriangle, Clock, MessageSquare, Phone, ShieldCheck, Smartphone, Users, Trash2 } from "lucide-react";
import { trpc } from "@/lib/trpc";
import H2AutoGroupMonitorLinkReview from "./H2AutoGroupMonitorLinkReview";
import H2MonitorContactNameCorrection from "./H2MonitorContactNameCorrection";
import { monitorReferenceStatus } from "@/lib/h2MonitorReviewPresentation";

type Props = { deviceId?: string; deviceLabel?: string; paired: boolean; loading: boolean };
const periods = [{ days: 1, label: "Hoje" }, { days: 7, label: "7 dias" }, { days: 30, label: "30 dias" }] as const;
const number = (value?: number) => value === undefined ? "—" : value.toLocaleString("pt-BR");
const timestamp = (value: number) => new Date(value).toLocaleString("pt-BR", {
  timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short",
});

function CustomerAvatar({ label, photoUrl }: { label: string; photoUrl: string | null }) {
  const [failed, setFailed] = useState(false);
  return photoUrl && !failed
    ? <img src={photoUrl} alt="Foto do cadastro" loading="lazy" referrerPolicy="no-referrer"
        className="h-16 w-16 shrink-0 rounded-xl border border-emerald-400/30 object-cover"
        onError={() => setFailed(true)} />
    : <span aria-hidden="true" className="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl bg-emerald-400/15 text-xl font-black text-emerald-200">{label.slice(0,1).toUpperCase()}</span>;
}
const displayPhone = (value: string) => {
  const m = /^\+55([0-9]{2})([0-9]{4,5})([0-9]{4})$/.exec(value);
  return m ? "+55 (" + m[1] + ") " + m[2] + "-" + m[3] : value;
};
const lookupLabels = {
  not_authorized: "Telefone/cadastro não autorizado ou indisponível",
  unsupported_phone: "Telefone fora do padrão do cadastro principal",
  ambiguous: "Atenção: identificação ambígua. Cadastro não vinculado.",
  not_found: "Atenção: cadastro principal não encontrado",
  matched: "Cadastro principal localizado",
  unavailable: "Consulta ao cadastro temporariamente indisponível",
  code_missing: "Código cadastral não identificado no nome. Verifique manualmente.",
  confirmation_required: "Confirmação de vínculo cadastral pendente",
  name_mismatch: "Código localizado, mas primeiro nome divergente. Verifique manualmente.",
} as const;

export default function H2AutoGroupMonitorPanel({ deviceId, deviceLabel, paired, loading }: Props) {
  const [period, setPeriod] = useState<1 | 7 | 30>(1);
  const [codeSearch,setCodeSearch]=useState("");
  const [showArchived,setShowArchived]=useState(false);
  const [linkFeedback,setLinkFeedback]=useState<Record<string,string>>({});
  const mutation=trpc.h2AutoAdmin.groupMonitorCodeLink.useMutation();
  const resetMutation=trpc.h2AutoAdmin.groupMonitorResetMemberHistory.useMutation();
  const [resetFeedback,setResetFeedback]=useState<{scope:string;message:string;error:boolean}|null>(null);
  const utils=trpc.useUtils();
  const query = trpc.h2AutoAdmin.groupMonitor.useQuery({ id: deviceId ?? "", period }, {
    enabled: !!deviceId && paired, refetchInterval: 15000,
  });
  const response = paired && !query.isError ? query.data : undefined;
  const summary = response?.summary ?? null;
  const codeFilter=codeSearch.replace(/^\s*\*?\s*/,"").trim();
  const filteredParticipants=summary?.participants.filter(row=>{
    if(summary.mode!=="names_only"||!codeFilter)return true;
    const match=/^\s*\*?\s*([0-9]{1,10})\s+\p{L}/u.exec(row.label);
    return !!match&&/^\d{1,10}$/.test(codeFilter)&&Number(match[1])===Number(codeFilter);
  })??[];
  const archivedCount=filteredParticipants.filter(row=>row.referenceArchived===true).length;
  const visibleParticipants=filteredParticipants.filter(row=>showArchived||row.referenceArchived!==true);
  const changeLink=async (row:{id:string;label:string},action:"confirm"|"revoke")=>{
    if(!deviceId||!summary||summary.mode!=="names_only"||mutation.isPending)return;
    const key=deviceId+":"+summary.groupId+":"+row.id+":"+row.label;
    const message=action==="confirm"
      ? "Confirme somente se você verificou por uma fonte confiável que esta pessoa é titular do cadastro e obteve autorização informada para exibir nome, foto e existência de pedido no ADM. O código e o primeiro nome isolados não comprovam a identidade. A confirmação vale por até 30 dias."
      : "Revogar a consulta cadastral deste participante? A atividade por nome será preservada.";
    if(!window.confirm(message))return;
    try{
      const result=await mutation.mutateAsync({id:deviceId,groupId:summary.groupId,memberId:row.id,label:row.label,action,attested:true});
      setLinkFeedback(prev=>({...prev,[key]:result.status==="matched"?"Vínculo confirmado.":result.status==="revoked"?"Vínculo revogado.":result.status==="stale"?"O grupo ou participante mudou. Atualize e tente novamente.":lookupLabels[result.status]}));
      await query.refetch();
    }catch{setLinkFeedback(prev=>({...prev,[key]:"Consulta indisponível. Nenhum vínculo confirmado."}));}
  };
  const resetMember=async(row:{id:string;label:string;last:number})=>{
    if(!deviceId||!summary||summary.mode!=="names_only"||resetMutation.isPending||mutation.isPending)return;
    const scope=deviceId+":"+summary.groupId;
    if(!window.confirm("Apagar todo o histórico individual desta referência no Monitor?\n\n"+row.label+
      "\n\nSomente as atividades e os vínculos de exibição desta referência no Monitor serão removidos, em todos os períodos. Cadastros, pedidos, agenda e demais participantes não serão alterados. Não há como desfazer. As próximas mensagens poderão voltar a aparecer."))return;
    setResetFeedback(null);
    try{
      await utils.h2AutoAdmin.groupMonitor.cancel({id:deviceId,period});
      const result=await resetMutation.mutateAsync({id:deviceId,groupId:summary.groupId,memberId:row.id,
        label:row.label,expectedLast:row.last,confirmed:true});
      setResetFeedback({scope,message:result.status==="cleared"?"Histórico individual apagado. Novas atividades serão contabilizadas a partir do reinício.":"A referência mudou. Confira o registro atualizado antes de apagar.",error:result.status!=="cleared"});
    }catch{
      setResetFeedback({scope,message:"Não foi possível confirmar a exclusão. Atualize o Monitor e confira antes de tentar novamente.",error:true});
    }finally{await utils.h2AutoAdmin.groupMonitor.invalidate({id:deviceId});}
  };
  const status = loading || (paired && query.isLoading) ? "Consultando…" :
    !paired ? "Aguardando vínculo" : query.isError ? "Consulta indisponível" :
    response?.status === "active" ? "Monitoramento sincronizado" :
    response?.status === "disabled" ? "Desativado" : "Aguardando sincronização";
  return (
    <section aria-label="H2 AUTO MONITOR" className="space-y-5 rounded-[28px] border border-emerald-400/30 bg-[#091827] p-4 shadow-xl sm:p-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="rounded-2xl bg-emerald-400/10 p-3 text-emerald-300"><Users className="h-7 w-7" /></span>
          <div>
            <h2 className="text-xl font-black tracking-tight text-white sm:text-2xl">H2 AUTO MONITOR</h2>
            <p className="text-sm text-slate-300">Monitoramento de participação</p>
          </div>
        </div>
        <button type="button" disabled={!paired || query.isFetching} onClick={() => void query.refetch()}
          className="min-h-11 rounded-xl border border-cyan-300/50 px-4 py-2 text-xs font-black text-cyan-200 disabled:opacity-40">ATUALIZAR</button>
      </header>
      <div className="space-y-2 rounded-2xl border border-emerald-400/25 bg-[#102631] p-4">
        <p className="text-xs font-black tracking-widest text-emerald-200">GRUPO SELECIONADO</p>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="break-words text-lg font-black text-white">{summary?.group ?? "Nenhum grupo sincronizado"}</h3>
          <span role="status" className={"rounded-full border px-3 py-1 text-xs font-bold " + (summary ? "border-emerald-400/40 text-emerald-200" : "border-amber-400/40 text-amber-200")}>{status}</span>
        </div>
        <p className="flex items-center gap-2 text-sm text-slate-300"><Smartphone className="h-4 w-4 shrink-0" />
          {deviceLabel ?? "Nenhum aparelho selecionado"}{paired ? " · Vinculado ao ADM" : ""}
        </p>
        <p className="text-xs leading-relaxed text-slate-300">{response?.receivedAt ? "Última sincronização do monitor: " + timestamp(response.receivedAt) : "Selecione o grupo e autorize a sincronização no APK. O vínculo do atendimento não ativa o monitor."}</p>
      </div>
      <div aria-label="Período do relatório" className="grid grid-cols-3 gap-2 rounded-xl bg-slate-950/60 p-2">
        {periods.map(item => <button key={item.days} type="button" aria-pressed={period === item.days}
          onClick={() => setPeriod(item.days)}
          className={"min-h-11 rounded-lg px-2 py-2 text-sm font-bold " + (period === item.days ? "bg-emerald-400 text-slate-950" : "text-slate-300 hover:bg-white/10")}>{item.label}</button>)}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-2xl border border-emerald-400/20 bg-[#102535] p-3 sm:p-5">
          <Users className="mb-3 h-5 w-5 text-emerald-300" />
          <p className="text-xs font-bold text-slate-300 sm:text-sm">Referências com atividade</p>
          <p className="mt-1 text-3xl font-black tabular-nums text-emerald-300 sm:text-4xl">{number(summary?.activeMembers)}</p>
        </div>
        <div className="rounded-2xl border border-cyan-400/20 bg-[#102535] p-3 sm:p-5">
          <MessageSquare className="mb-3 h-5 w-5 text-cyan-300" />
          <p className="text-xs font-bold text-slate-300 sm:text-sm">Mensagens registradas</p>
          <p className="mt-1 text-3xl font-black tabular-nums text-cyan-300 sm:text-4xl">{number(summary?.observedMessages)}</p>
        </div>
      </div>
      <div className="space-y-3 rounded-2xl border border-white/10 bg-[#081321] p-4">
        <h3 className="font-black text-white">Participação observada no grupo</h3>
        {resetFeedback&&resetFeedback.scope===deviceId+":"+summary?.groupId&&<p role={resetFeedback.error?"alert":"status"} className={"rounded-lg border p-3 text-xs "+(resetFeedback.error?"border-amber-400/40 text-amber-200":"border-emerald-400/40 text-emerald-200")}>{resetFeedback.message}</p>}
        <p className="text-xs text-slate-400">Participante · mensagens observadas · última atividade · horário de Brasília</p>
        {summary?.mode==="names_only"&&<div className="space-y-2">
          <label htmlFor="h2-monitor-code-search" className="text-xs font-semibold text-slate-300">Pesquisar código no relatório</label>
          <div className="flex flex-wrap gap-2">
            <input id="h2-monitor-code-search" value={codeSearch} onChange={event=>setCodeSearch(event.target.value)}
              placeholder="Ex.: 155 ou *155" maxLength={14} autoComplete="off"
              className="min-w-0 flex-1 rounded-lg border border-cyan-400/30 bg-slate-950 px-3 py-2 text-sm text-white"/>
            <button type="button" onClick={()=>setCodeSearch("")} className="rounded-lg border border-slate-600 px-3 py-2 text-xs font-semibold text-slate-200">Limpar</button>
          </div>
          {codeFilter&&<p className="text-xs text-slate-400">{visibleParticipants.length} registros visíveis neste período. Para ampliar a consulta do relatório, selecione 30 dias.</p>}
          {archivedCount>0&&<button type="button" aria-expanded={showArchived} onClick={()=>setShowArchived(v=>!v)} className="rounded-lg border border-slate-600 px-3 py-2 text-xs font-bold text-slate-200">Histórico arquivado ({archivedCount}) · {showArchived?"Ocultar":"Mostrar"}</button>}
          {archivedCount>0&&<p className="text-xs text-slate-400">O arquivo é apenas um filtro visual. Os totais e o histórico original permanecem intactos.</p>}
        </div>}
        {summary && visibleParticipants.length ? <ul className="space-y-3">
          {visibleParticipants.map(row => {
            const namesOnly = summary.mode === "names_only";
            const customer = row.customer;
            const feedbackKey=deviceId+":"+summary.groupId+":"+row.id+":"+row.label;
            const label = customer?.name || row.label;
            const referenceStatus = monitorReferenceStatus(row);
            return <li key={row.id} className="rounded-2xl border border-emerald-400/20 bg-[#102535] p-4">
              <div className="flex flex-wrap items-start gap-3">
                {(!namesOnly || customer) && <CustomerAvatar key={row.id + ":" + (customer?.photoUrl ?? "")} label={label} photoUrl={customer?.photoUrl ?? null} />}
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="break-words text-base font-black text-white sm:text-lg">{label}</p>
                  {customer && <p className="text-xs font-bold tracking-wide text-emerald-300">{customer.customerNumber != null ? "CADASTRO #" + customer.customerNumber : "CADASTRO SEM CÓDIGO ATRIBUÍDO"}</p>}
                  {customer && row.label !== label && <p className="break-words text-xs text-slate-400">WhatsApp: {row.label}</p>}
                  {!namesOnly && <><p className="flex flex-wrap items-center gap-1 text-sm font-medium text-slate-200"><Phone className="h-4 w-4 shrink-0 text-cyan-300" />{row.phone ? displayPhone(row.phone) : "Telefone não informado"}</p>
                  <p className="text-xs text-slate-400">{lookupLabels[row.customerStatus]}</p></>}
                  {namesOnly && referenceStatus==="reviewed" && <p className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/30 bg-emerald-400/10 px-2 py-1 text-xs font-bold text-emerald-200"><ShieldCheck className="h-3.5 w-3.5"/> Revisão concluída · referência atual</p>}
                  {namesOnly && referenceStatus==="archived" && <p className="text-xs font-bold text-slate-300">Histórico arquivado</p>}
                  {namesOnly && referenceStatus==="pending" && <p className="inline-flex items-center gap-1 rounded-lg border border-amber-400/30 bg-amber-400/10 px-2 py-1 text-xs font-bold text-amber-200"><AlertTriangle className="h-3.5 w-3.5"/> Precisa revisar · mesmo código</p>}
                  {namesOnly && !customer && referenceStatus==="observed" && <p className="text-xs text-slate-400">Atividade registrada por nome.</p>}
                  {namesOnly && !customer && referenceStatus==="no-code" && <p className="text-xs text-amber-200">Nome sem código cadastral. Corrija o contato na agenda para usar o padrão oficial.</p>}
                  {namesOnly && customer && <button type="button" disabled={mutation.isPending||query.isFetching} onClick={()=>void changeLink(row,"revoke")} className="rounded-lg border border-cyan-400/30 px-2 py-1 text-xs font-bold text-cyan-200 disabled:opacity-40">REVOGAR VÍNCULO</button>}
                  {namesOnly && !customer && row.customerStatus !== "code_missing" && <details className="rounded-lg border border-slate-700 p-2 text-xs text-slate-300">
                    <summary className="cursor-pointer font-semibold">Vínculo cadastral (opcional)</summary>
                    <p className="mt-2">{row.referenceReviewed?"Revisão de referências não é autorização de vínculo.":lookupLabels[row.customerStatus]} A atividade pode ser consultada sem vínculo cadastral.</p>
                    {row.referenceReviewed && row.referenceRegistryCheck && <p className="mt-1 text-slate-400">Comparação: {row.referenceRegistryCheck==="matched"?"código e primeiro nome conferem; identidade não comprovada":row.referenceRegistryCheck==="duplicate_registry"?"código duplicado no cadastro":row.referenceRegistryCheck==="name_mismatch"?"primeiro nome divergente":row.referenceRegistryCheck==="not_found"?"cadastro não encontrado":row.referenceRegistryCheck==="blocked"?"cadastro bloqueado":"consulta indisponível"}.</p>}
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      {((!row.referenceArchived && !row.referenceReviewed && row.customerStatus!=="ambiguous") || (!row.referenceArchived && row.referenceReviewed && row.referenceLinkEligible && row.referenceRegistryCheck==="matched")) && <button type="button" disabled={mutation.isPending||query.isFetching} onClick={()=>void changeLink(row,"confirm")} className="rounded-lg border border-cyan-400/30 px-2 py-1 font-bold text-cyan-200 disabled:opacity-40">CONFIRMAR VÍNCULO CADASTRAL</button>}
                      <button type="button" disabled={mutation.isPending} onClick={()=>void changeLink(row,"revoke")} className="text-slate-300 underline">Revogar vínculo anterior</button>
                    </div>
                  </details>}
                  {namesOnly && !row.referenceArchived && (!customer || row.referenceRegistryCheck==="name_mismatch") && <H2MonitorContactNameCorrection key={feedbackKey+":contact-name"} label={row.label}/>}
                  {namesOnly && referenceStatus!=="no-code" && (!customer || row.referenceReviewed || row.referenceArchived) && deviceId && <H2AutoGroupMonitorLinkReview
                    key={feedbackKey} deviceId={deviceId} groupId={summary.groupId} row={row}
                    onRefresh={()=>{void query.refetch();}} />}
                  {namesOnly && !customer && linkFeedback[feedbackKey] && <p role="status" className="text-xs text-slate-300">{linkFeedback[feedbackKey]}</p>}
                  {customer && <p role="status" className={"inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs font-bold " +
                    (customer.hasOrder === true ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-200" :
                     customer.hasOrder === false ? "border-amber-400/40 bg-amber-400/10 text-amber-200" : "border-white/15 text-slate-300")}>
                    {customer.hasOrder === false && <AlertTriangle className="h-3.5 w-3.5" />}
                    {customer.hasOrder === true ? "POSSUI PEDIDO" : customer.hasOrder === false ? "SEM PEDIDO REGISTRADO" : "CONSULTA DE PEDIDOS INDISPONÍVEL"}
                  </p>}
                </div>
                <div className="ml-auto text-right"><p className="text-2xl font-black tabular-nums text-emerald-300">{number(row.count)}</p><p className="text-xs text-slate-400">mensagens</p></div>
              </div>
              {namesOnly&&<button type="button" disabled={resetMutation.isPending||mutation.isPending} onClick={()=>void resetMember(row)}
                className="mt-3 inline-flex items-center gap-2 rounded-lg border border-red-400/35 bg-red-400/5 px-3 py-2 text-xs font-semibold text-red-300 hover:bg-red-400/10 disabled:opacity-40"><Trash2 className="h-4 w-4"/> Apagar histórico individual</button>}
              <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t border-white/10 pt-2 text-xs text-slate-300">
                <span className="flex items-center gap-1"><Clock className="h-3 w-3 shrink-0" />Primeira atividade: {timestamp(row.first)}</span>
                <span>Última atividade: {timestamp(row.last)}</span>
              </div>
            </li>;
          })}
        </ul> : <p role="status" className="rounded-xl bg-slate-900 p-4 text-sm leading-relaxed text-slate-300">
          {summary ? (archivedCount>0&&!showArchived?"As referências deste filtro estão arquivadas. Use Mostrar referências arquivadas.":summary.mode==="names_only"&&codeFilter?"Nenhum registro com esse código no período selecionado.":"Nenhuma atividade observada neste período.") : "Sem dados confirmados. Nenhum total será estimado a partir do atendimento PV."}
        </p>}
      </div>
      <p className="flex items-start gap-2 text-xs leading-relaxed text-slate-400">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
        {summary?.mode === "names_only" ? "Só nomes: a captura permanece sem telefone, foto ou consulta cadastral. O ADM consulta foto, nome e existência de pedido somente após confirmação individual autorizada, por até 30 dias. Código ou nome divergente não prova ausência de cadastro. Ausência de registro não prova inatividade. " : "Somente participação autorizada. Telefone, foto, cadastro e existência de pedidos dependem de autorização adicional e correspondência exata. "}A exclusão individual limpa o relatório do ADM, não o histórico local do aparelho. Em um dia parcialmente acumulado antes do reinício, a primeira nova sincronização considera apenas o último evento comprovadamente novo; as seguintes contabilizam os incrementos. Os totais contam referências e eventos observados, não pessoas únicas nem todas as mensagens do WhatsApp. Primeira e última atividade não são horários de entrada e saída do grupo. Dados ficam indisponíveis após 24 horas sem sincronização.
      </p>
    </section>
  );
}
