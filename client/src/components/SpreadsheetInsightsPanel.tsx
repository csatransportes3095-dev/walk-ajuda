import { useRef, useState } from "react";
import { Download, Upload, Database, ChevronDown, ChevronUp, Trash2 } from "lucide-react";
import { H2DriverOverview } from "./H2DriverOverview";
import { driverToday,driverRange,driverPreviousMonth,validDriverMonth,driverMetrics,driverGoal,type DriverRow,type DriverPeriod } from "@shared/h2DriverCockpit";
import { trpc } from "@/lib/trpc";

type Period = DriverPeriod;

type Props = {
  token: string;
  selectedMonth: string;
  onSelectedMonthChange: (month: string) => void;
  onDataChanged: () => void | Promise<void>;
};

const BACKUP_LAST_KEY = "h2_gastos_last_backup_at";

function downloadJson(data: unknown, filename: string) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export function SpreadsheetInsightsPanel({ token, selectedMonth, onSelectedMonthChange, onDataChanged }: Props) {
  const [period, setPeriod] = useState<Period>("day");
  const [dataOpen, setDataOpen] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [message, setMessage] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  const today=driverToday(), currentMonth=today.slice(0,7);
  const month=validDriverMonth(selectedMonth)?selectedMonth:currentMonth;
  const activePeriod:Period=(period==="day"||period==="week")&&month!==currentMonth?"month":period;
  const range=driverRange(activePeriod,month,today), previous=driverPreviousMonth(month), year=month.slice(0,4);
  const crossesMonth=activePeriod==="week"&&range.start.slice(0,7)!==month;
  const yearView=activePeriod==="year";
  const enabled=!!token;
  const earningsQuery=trpc.spreadsheet.getEarningsByMonth.useQuery({token,month},{enabled});
  const expensesQuery=trpc.spreadsheet.getExpensesByMonth.useQuery({token,month},{enabled});
  const operationalQuery=trpc.spreadsheet.getOperationalByMonth.useQuery({token,month},{enabled:enabled&&!yearView});
  const goalsQuery=trpc.spreadsheet.getGoalsByMonth.useQuery({token,month},{enabled});
  const yearEarningsQuery=trpc.spreadsheet.getEarningsByYear.useQuery({token,year},{enabled:enabled&&yearView,staleTime:300000});
  const yearExpensesQuery=trpc.spreadsheet.getExpensesByYear.useQuery({token,year},{enabled:enabled&&yearView,staleTime:300000});
  const previousEarningsQuery=trpc.spreadsheet.getEarningsByMonth.useQuery({token,month:previous},{enabled:enabled&&crossesMonth});
  const previousExpensesQuery=trpc.spreadsheet.getExpensesByMonth.useQuery({token,month:previous},{enabled:enabled&&crossesMonth});
  const previousOperationalQuery=trpc.spreadsheet.getOperationalByMonth.useQuery({token,month:previous},{enabled:enabled&&crossesMonth});
  const backupQuery=trpc.spreadsheet.exportBackup.useQuery({token},{enabled:false,retry:false});
  const restoreMutation=trpc.spreadsheet.restoreBackup.useMutation();
  const deleteAllMutation=trpc.spreadsheet.deleteAllData.useMutation();
  type QueryLike={data:unknown;isError:boolean;isPending:boolean;refetch:()=>Promise<unknown>};
  const rows=(q:QueryLike):DriverRow[]|undefined=>!q.isError&&Array.isArray(q.data)?q.data as DriverRow[]:undefined;
  const combined=(a:QueryLike,b:QueryLike):DriverRow[]|undefined=>{const x=rows(a);if(!crossesMonth)return x;const y=rows(b);return x&&y?[...x,...y]:undefined;};
  const earnings=yearView?rows(yearEarningsQuery):combined(earningsQuery,previousEarningsQuery);
  const expenses=yearView?rows(yearExpensesQuery):combined(expensesQuery,previousExpensesQuery);
  // Annual operational query does not exist yet: explicitly omit, never
  // divide the annual ledger by the selected month's distance or time.
  const operational=yearView?undefined:combined(operationalQuery,previousOperationalQuery);
  const metrics=driverMetrics({range,earnings,expenses,operational});
  const goal=!goalsQuery.isError?driverGoal({month,today,earnings:rows(earningsQuery),monthlyGoal:(goalsQuery.data as any)?.monthlyGoal}):null;
  const required:QueryLike[]=yearView?[yearEarningsQuery,yearExpensesQuery]:[earningsQuery,expensesQuery,...(crossesMonth?[previousEarningsQuery,previousExpensesQuery]:[])];
  const failed=required.some(q=>q.isError),loading=enabled&&required.some(q=>q.isPending);
  const operationalRequired:QueryLike[]=yearView?[]:[operationalQuery,...(crossesMonth?[previousOperationalQuery]:[])];
  const operationalFailed=operationalRequired.some(q=>q.isError);
  const operationalLoading=enabled&&!operationalFailed&&operationalRequired.some(q=>q.isPending);
  const retryOperational=()=>{void Promise.allSettled(operationalRequired.map(q=>q.refetch()));};
  const retry=()=>{void Promise.all([...required,...(yearView?[]:[operationalQuery,...(crossesMonth?[previousOperationalQuery]:[])]),goalsQuery].map(q=>q.refetch()));};
  function changePeriod(next:Period){
    if(next==="day"||next==="week")onSelectedMonthChange(currentMonth);
    setPeriod(next);
  }
  function changeMonth(next:string){
    if(!validDriverMonth(next))return;
    onSelectedMonthChange(next);
    if(period==="day"||period==="week")setPeriod("month");
  }

  const lastBackup = Number(localStorage.getItem(BACKUP_LAST_KEY) || 0);
  const backupAgeDays = lastBackup ? Math.floor((Date.now() - lastBackup) / 86400000) : null;

  async function makeBackup() {
    setBackupBusy(true);
    setMessage("");
    try {
      const result = await backupQuery.refetch();
      if (!result.data) throw new Error("Não foi possível gerar o backup.");
      const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
      downloadJson(result.data, `h2-planilha-backup-${stamp}.json`);
      const now = Date.now();
      localStorage.setItem(BACKUP_LAST_KEY, String(now));
      setMessage("Backup baixado no aparelho com sucesso.");
    } catch (error: any) {
      setMessage(error?.message || "Erro ao gerar backup.");
    } finally {
      setBackupBusy(false);
    }
  }

  async function restoreFile(file: File) {
    setRestoreBusy(true);
    setMessage("");
    try {
      if (file.size > 15_000_000) throw new Error("Arquivo muito grande.");
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (parsed?.format !== "h2-spreadsheet-backup" || Number(parsed?.version) !== 1) throw new Error("Arquivo incompatível com a Planilha H2.");
      const confirmed = window.confirm("Restaurar este backup vai substituir os ganhos, gastos, operacional, metas e configuração do veículo atuais. Deseja continuar?");
      if (!confirmed) return;
      await restoreMutation.mutateAsync({ token, payload: text });
      await onDataChanged();
      setMessage("Backup restaurado com sucesso.");
      window.setTimeout(() => window.location.reload(), 700);
    } catch (error: any) {
      setMessage(error?.message || "Não foi possível restaurar o backup.");
    } finally {
      setRestoreBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  async function deleteAll() {
    const first = window.confirm("Isso vai apagar todos os lançamentos de ganhos, gastos, operacional e metas. Faça um backup antes. Continuar?");
    if (!first) return;
    const second = window.confirm("CONFIRMAÇÃO FINAL: esta ação não pode ser desfeita sem um arquivo de backup. Apagar os lançamentos?");
    if (!second) return;
    try { await deleteAllMutation.mutateAsync({ token }); await onDataChanged(); retry(); setMessage("Lançamentos apagados."); } catch(error:any) { setMessage(error?.message || "Não foi possível apagar os lançamentos."); }
  }

  return (
    <section className="mb-4 space-y-3" aria-label="Painel financeiro inteligente">
      <H2DriverOverview period={activePeriod} month={month} range={range} metrics={metrics} goal={goal} loading={loading} failed={failed} operationalFailed={operationalFailed} operationalLoading={operationalLoading} onRetryOperational={retryOperational} onPeriod={changePeriod} onMonth={changeMonth} onRetry={retry} />
      <div className="overflow-hidden rounded-xl border border-slate-700/70 bg-[#101b29]">
        <button type="button" aria-expanded={dataOpen} aria-controls="h2-driver-data-tools" onClick={() => setDataOpen((value) => !value)} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left">
          <div className="flex items-center gap-3"><Database className="h-5 w-5 text-cyan-300" /><div><p className="text-sm font-black text-white">Backup e dados</p><p className="text-[11px] text-slate-500">Salve no celular ou computador e restaure quando precisar.</p></div></div>
          {dataOpen ? <ChevronUp className="h-4 w-4 text-slate-400" /> : <ChevronDown className="h-4 w-4 text-slate-400" />}
        </button>
        {dataOpen && (
          <div id="h2-driver-data-tools" className="border-t border-white/10 p-4">
            <div className="grid gap-2 sm:grid-cols-2">
              <button type="button" onClick={makeBackup} disabled={backupBusy} className="flex items-center justify-center gap-2 rounded-xl bg-cyan-500 px-4 py-3 text-sm font-black text-slate-950 disabled:opacity-50"><Download className="h-4 w-4" />{backupBusy ? "Gerando..." : "Baixar backup"}</button>
              <button type="button" onClick={() => inputRef.current?.click()} disabled={restoreBusy} className="flex items-center justify-center gap-2 rounded-xl border border-cyan-400/30 bg-cyan-500/10 px-4 py-3 text-sm font-black text-cyan-200 disabled:opacity-50"><Upload className="h-4 w-4" />{restoreBusy ? "Restaurando..." : "Restaurar backup"}</button>
              <input ref={inputRef} type="file" accept="application/json,.json" className="hidden" onChange={(event) => { const file = event.target.files?.[0]; if (file) void restoreFile(file); }} />
            </div>
            <p className={`mt-2 text-xs ${backupAgeDays == null || backupAgeDays >= 7 ? "text-amber-300" : "text-slate-500"}`}>{backupAgeDays == null ? "Nenhum backup registrado neste aparelho. Recomendado fazer agora." : backupAgeDays === 0 ? "Backup realizado hoje neste aparelho." : `Último backup neste aparelho há ${backupAgeDays} dia(s).`}</p>
            {message && <p className="mt-2 rounded-lg bg-white/5 px-3 py-2 text-xs font-semibold text-slate-200">{message}</p>}
            <div className="mt-4 border-t border-red-500/15 pt-4">
              <button type="button" onClick={() => void deleteAll()} disabled={deleteAllMutation.isPending} className="flex w-full items-center justify-center gap-2 rounded-xl border border-red-500/25 bg-red-500/[.07] px-4 py-3 text-xs font-bold text-red-300"><Trash2 className="h-4 w-4" />Apagar todos os lançamentos</button>
              <p className="mt-2 text-center text-[10px] text-slate-600">Empréstimos, cartões e dados controlados pelo ADM não entram no backup nem nesta exclusão.</p>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
