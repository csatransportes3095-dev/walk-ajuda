import {useState} from "react";
import {CalendarDays,ChevronDown,ShieldCheck} from "lucide-react";
import {trpc} from "@/lib/trpc";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {toast} from "sonner";
import type {DailyHolidayPreview} from "../../../server/loans/dailyHolidayDeferral";

const fmtDate=(s:string)=>s.split("-").reverse().join("/");
const brl=(cents:number)=>(cents/100).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
export default function DailyLoanHolidayPanel({today}:{today:string}){
 const [open,setOpen]=useState(false),[date,setDate]=useState(today),[preview,setPreview]=useState<DailyHolidayPreview|null>(null);
 const [password,setPassword]=useState(""),[confirmed,setConfirmed]=useState(false),[loading,setLoading]=useState(false),[error,setError]=useState(""),[result,setResult]=useState("");
 const utils=trpc.useUtils(),apply=trpc.loans.applyDailyHoliday.useMutation();
 const busy=loading||apply.isPending;
 const clear=()=>{setPreview(null);setPassword("");setConfirmed(false);setError("");setResult("");};
 const fetchPreview=async()=>{
  clear();setLoading(true);
  try{const data=await utils.loans.previewDailyHoliday.fetch({date},{staleTime:0});setPreview(data);}
  catch(e){setError(e instanceof Error?e.message:"Não foi possível conferir os vencimentos.");}
  finally{setLoading(false);}
 };
 const confirm=async()=>{
  if(!preview||preview.date!==date||!preview.eligible.length||!confirmed||!password||busy)return;
  setError("");
  try{
   const saved=await apply.mutateAsync({date,signature:preview.signature,editPassword:password});
   clear();setResult(saved.count+" parcela(s) transferida(s) para o final dos respectivos contratos. Valor transferido: "+brl(saved.totalCents)+".");
   toast.success("Vencimentos atualizados!");
   await utils.loans.invalidate();
  }catch(e){setPassword("");setConfirmed(false);setError(e instanceof Error?e.message:"Não foi possível atualizar. Consulte uma nova prévia.");}
 };
 return <section data-testid="daily-holiday-panel" className="mb-4 rounded-xl border border-amber-400/40 bg-amber-500/5 p-3 sm:p-4">
  <button type="button" disabled={busy} aria-expanded={open} onClick={()=>setOpen(v=>!v)} className="flex min-h-12 w-full items-center gap-3 text-left">
   <CalendarDays className="h-6 w-6 shrink-0 text-amber-300"/><div className="min-w-0 flex-1"><h3 className="font-bold text-amber-200">Pular vencimento por feriado</h3><p className="text-xs text-muted-foreground">Somente empréstimos diários · transfere a parcela para o final.</p></div><ChevronDown className={"h-5 w-5 shrink-0 "+(open?"rotate-180":"")}/>
  </button>
  {open&&<div className="mt-3 space-y-3 border-t border-amber-400/20 pt-3">
   <p className="text-sm text-muted-foreground">Selecione a data. Os demais vencimentos, valores, quantidade de parcelas e pagamentos já registrados permanecem iguais.</p>
   <label className="block text-xs font-semibold">Data a pular<Input aria-label="Data a pular" type="date" min={today} value={date} disabled={busy} onChange={e=>{setDate(e.target.value);clear();}} className="mt-1"/></label>
   <Button type="button" variant="outline" className="w-full" disabled={busy||!date||date<today} onClick={()=>void fetchPreview()}>{loading?"Conferindo...":"Consultar parcelas da data"}</Button>
   {preview&&<div className="space-y-3" data-testid="daily-holiday-preview">
    <div className="grid grid-cols-2 gap-2 text-sm">
     <div className="rounded-lg border border-border bg-card p-3"><p className="text-xs text-muted-foreground">Parcelas elegíveis</p><strong className="text-lg">{preview.eligible.length}</strong></div>
     <div className="rounded-lg border border-border bg-card p-3"><p className="text-xs text-muted-foreground">Valor transferido</p><strong className="text-lg">{brl(preview.totalCents)}</strong></div>
    </div>
    {preview.eligible.length>0&&<div className="max-h-80 space-y-2 overflow-y-auto rounded-lg border border-border p-2">
     {preview.eligible.map(r=><div key={r.installmentId} className="rounded-lg bg-card p-3 text-sm"><p className="break-words font-semibold">{r.clientName} · Contrato #{r.loanId}</p><p className="mt-1 text-xs text-muted-foreground">Parcela #{r.installmentNumber} · {brl(Math.round(Number(r.amount)*100))}</p><p className="mt-1 text-amber-200">{fmtDate(r.oldDate)} → <strong>{fmtDate(r.newDate)}</strong></p><p className="text-xs text-muted-foreground">Novo vencimento final: {fmtDate(r.newFinalDate)}</p></div>)}
    </div>}
    {preview.blocked.length>0&&<details className="rounded-lg border border-border p-3 text-sm"><summary className="cursor-pointer font-semibold">{preview.blocked.length} parcela(s) protegida(s) — não serão alteradas</summary><div className="mt-2 max-h-60 space-y-2 overflow-y-auto">{preview.blocked.map(r=><p key={r.installmentId} className="break-words text-xs text-muted-foreground">{r.clientName} · Contrato #{r.loanId}, parcela #{r.installmentNumber}: {r.reason}</p>)}</div></details>}
    {!preview.eligible.length&&<p className="text-sm text-muted-foreground">Nenhuma parcela diária elegível nesta data.</p>}
    {preview.eligible.length>0&&<>
     <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1 h-4 w-4 shrink-0 accent-amber-400" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/>Confirmo transferir todos os vencimentos elegíveis de {fmtDate(date)} para o final de cada contrato, sem alterar valores.</label>
     <label className="block text-xs font-semibold">Senha interna do ADM<Input aria-label="Senha interna do ADM" type="password" autoComplete="off" value={password} disabled={busy} onChange={e=>setPassword(e.target.value)} className="mt-1"/></label>
     <Button type="button" data-testid="daily-holiday-confirm" className="w-full bg-amber-300 font-bold text-amber-950 hover:bg-amber-200" disabled={busy||!confirmed||!password} onClick={()=>void confirm()}>{apply.isPending?"Aplicando...":"Confirmar e pular "+preview.eligible.length+" parcela(s)"}</Button>
    </>}
   </div>}
   {error&&<p role="alert" className="break-words text-sm text-rose-300">{error}</p>}
   {result&&<p role="status" className="flex items-start gap-2 text-sm text-emerald-300"><ShieldCheck className="h-5 w-5 shrink-0"/>{result}</p>}
   <p className="text-xs text-muted-foreground">Ação pontual para contratos já existentes. Não configura feriados futuros automaticamente. Parcelas com histórico de pagamento, PIX ou multa ficam protegidas.</p>
  </div>}
 </section>;
}
