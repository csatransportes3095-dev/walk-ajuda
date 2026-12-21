import { useState } from "react";
import { Clock, MessageSquare, ShieldCheck, Smartphone, Users } from "lucide-react";
import { trpc } from "@/lib/trpc";

type Props = { deviceId?: string; deviceLabel?: string; paired: boolean; loading: boolean };
const periods = [{ days: 1, label: "Hoje" }, { days: 7, label: "7 dias" }, { days: 30, label: "30 dias" }] as const;
const number = (value?: number) => value === undefined ? "—" : value.toLocaleString("pt-BR");
const timestamp = (value: number) => new Date(value).toLocaleString("pt-BR", {
  timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short",
});

export default function H2AutoGroupMonitorPanel({ deviceId, deviceLabel, paired, loading }: Props) {
  const [period, setPeriod] = useState<1 | 7 | 30>(1);
  const query = trpc.h2AutoAdmin.groupMonitor.useQuery({ id: deviceId ?? "", period }, {
    enabled: !!deviceId && paired, refetchInterval: 15000,
  });
  const response = paired && !query.isError ? query.data : undefined;
  const summary = response?.summary ?? null;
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
        <p className="text-xs font-black tracking-widest text-emerald-200">GRUPO AUTORIZADO SELECIONADO</p>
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
          <p className="text-xs font-bold text-slate-300 sm:text-sm">Participantes ativos</p>
          <p className="mt-1 text-3xl font-black tabular-nums text-emerald-300 sm:text-4xl">{number(summary?.activeMembers)}</p>
        </div>
        <div className="rounded-2xl border border-cyan-400/20 bg-[#102535] p-3 sm:p-5">
          <MessageSquare className="mb-3 h-5 w-5 text-cyan-300" />
          <p className="text-xs font-bold text-slate-300 sm:text-sm">Mensagens registradas</p>
          <p className="mt-1 text-3xl font-black tabular-nums text-cyan-300 sm:text-4xl">{number(summary?.observedMessages)}</p>
        </div>
      </div>
      <div className="space-y-3 rounded-2xl border border-white/10 bg-[#081321] p-4">
        <h3 className="font-black text-white">Participação registrada por membro</h3>
        <p className="text-xs text-slate-400">Participante · mensagens observadas · última atividade · horário de Brasília</p>
        {summary?.participants.length ? <ul className="divide-y divide-white/10">
          {summary.participants.map(row => <li key={row.id} className="flex items-center gap-3 py-3">
            <span aria-hidden="true" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-400/15 font-black text-emerald-200">{row.label[0]}</span>
            <div className="min-w-0 flex-1">
              <p className="break-words font-bold text-white">{row.label}</p>
              <p className="flex items-center gap-1 text-xs text-slate-400"><Clock className="h-3 w-3 shrink-0" />{timestamp(row.last)}</p>
            </div>
            <div className="text-right"><p className="text-xl font-black tabular-nums text-emerald-300">{number(row.count)}</p><p className="text-xs text-slate-400">mensagens</p></div>
          </li>)}
        </ul> : <p role="status" className="rounded-xl bg-slate-900 p-4 text-sm leading-relaxed text-slate-300">
          {summary ? "Nenhuma atividade autorizada registrada neste período." : "Sem dados confirmados. Nenhum total será estimado a partir do atendimento PV."}
        </p>}
      </div>
      <p className="flex items-start gap-2 text-xs leading-relaxed text-slate-400">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
        Somente participação autorizada. Os totais são eventos observados e deduplicados, não todas as mensagens do WhatsApp. Dados ficam indisponíveis após 24 horas sem sincronização.
      </p>
    </section>
  );
}
