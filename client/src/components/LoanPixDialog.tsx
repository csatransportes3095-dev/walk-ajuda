import {useEffect,useRef,useState} from "react";
import {QRCodeSVG} from "qrcode.react";
import {Copy,CheckCircle2,Clock,RefreshCw,AlertTriangle} from "lucide-react";
import {toast} from "sonner";
import {trpc} from "@/lib/trpc";
import {Button} from "@/components/ui/button";
import {Dialog,DialogContent,DialogDescription,DialogHeader,DialogTitle} from "@/components/ui/dialog";
import {canCopyLoanPix,loanPixCanStart,loanPixCanResume,loanPixRemainingSeconds,loanPixStatusText,
  type LoanPixViewCharge,type LoanPixPurpose} from "@/lib/loanPixView";

type Props={token:string;installmentId:number;installmentNumber:number;onClose:()=>void;onSettled:()=>void};
const money=(cents:number)=> (cents/100).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
export function LoanPixDialog({token,installmentId,installmentNumber,onClose,onSettled}:Props){
  const [charge,setCharge]=useState<LoanPixViewCharge|null>(null);
  const [seconds,setSeconds]=useState(0);
  const started=useRef(0);
  const notified=useRef(false);
  const statusQuery=trpc.loans.getLoanPixStatus.useQuery({token,installmentId},{
    refetchInterval:5000,refetchOnWindowFocus:true,refetchOnMount:"always",retry:false,staleTime:0,
  });
  const status=statusQuery.isFetchedAfterMount&&!statusQuery.isError?statusQuery.data:undefined;
  const create=trpc.loans.createLoanPix.useMutation({
    retry:false,
    onSuccess:result=>{
      setCharge(result);
      setSeconds(loanPixRemainingSeconds(result.expiresAt,result.serverNow,performance.now()-started.current));
      void statusQuery.refetch();
    },
    onError:error=>{
      setCharge(null);setSeconds(0);
      toast.error(error.message||"Não foi possível consultar o PIX. Atualize a situação antes de tentar novamente.");
      void statusQuery.refetch();
    },
  });
  useEffect(()=>{
    if (!charge)return;
    const update=()=>setSeconds(loanPixRemainingSeconds(charge.expiresAt,charge.serverNow,performance.now()-started.current));
    update();const timer=window.setInterval(update,250);
    return()=>window.clearInterval(timer);
  },[charge]);
  useEffect(()=>{
    if (status?.settled&&!notified.current){
      notified.current=true;setCharge(null);onSettled();
    }
  },[status?.settled,onSettled]);
  // No storage and no new charge from effects, timers or status polling.
  useEffect(()=>{
    if (charge&&status&&(status.mode!=="automatic"||status.settled||
      (status.attempt?.externalId===charge.externalId&&!["pending","posting","reserved"].includes(status.attempt.state))||
      (status.attempt?.active&&status.attempt.externalId!==charge.externalId))) setCharge(null);
  },[charge,status]);
  const showCode=canCopyLoanPix(charge,status,seconds,statusQuery.isError);
  const canGenerate=!statusQuery.isError&&!create.isPending&&!statusQuery.isFetching;
  const issue=(purpose:LoanPixPurpose,resumeExternalId?:string)=>{
    if (!canGenerate) return;
    if (resumeExternalId) {
      if (!loanPixCanResume(status)||status?.attempt?.externalId!==resumeExternalId) return;
    } else if (!loanPixCanStart(status,purpose)) return;
    setCharge(null);setSeconds(0);started.current=performance.now();
    create.mutate({token,installmentId,purpose,resumeExternalId});
  };
  const copy=async()=>{
    if (!charge || !canCopyLoanPix(charge,status,
      loanPixRemainingSeconds(charge.expiresAt,charge.serverNow,performance.now()-started.current),statusQuery.isError))return;
    try { await navigator.clipboard.writeText(charge.pixCopyPaste!);toast.success("PIX copia e cola copiado!"); }
    catch { toast.error("Não foi possível copiar. Selecione o código manualmente."); }
  };
  const active=status?.attempt?.active===true;
  const inReview=status?.attempt?.state==="review";
  const paid=status?.settled&&!inReview;
  const expired=!!charge&&charge.status==="pending"&&seconds<=0;
  const time=String(Math.floor(seconds/60)).padStart(2,"0")+":"+String(seconds%60).padStart(2,"0");
  return <Dialog open onOpenChange={open=>{if(!open)onClose();}}>
    <DialogContent className="w-[calc(100%-1rem)] max-w-sm sm:max-w-sm max-h-[calc(100dvh-1rem)] min-w-0 overflow-y-auto overflow-x-hidden p-4 sm:p-5 gap-3">
      <DialogHeader className="pr-6"><DialogTitle>PIX automático · Parcela #{installmentNumber}</DialogTitle><DialogDescription className="sr-only">Pagamento individual do empréstimo e consulta da confirmação bancária.</DialogDescription></DialogHeader>
      <div role="status" className={`rounded-xl border p-3 text-sm ${paid?"border-emerald-500/40 bg-emerald-500/10":inReview?"border-amber-500/40 bg-amber-500/10":"border-border"}`}>
        <div className="flex items-center gap-2 font-semibold">
          {paid?<CheckCircle2 className="w-5 h-5 text-emerald-400"/>:inReview?<AlertTriangle className="w-5 h-5 text-amber-400"/>:<Clock className="w-5 h-5"/>}
          {statusQuery.isError?"Não foi possível confirmar a situação":loanPixStatusText(status)}
        </div>
        {inReview&&<p className="mt-2 text-xs">O banco ainda não confirmou uma situação segura para este PIX. Não faça outro pagamento até a conferência.</p>}
        {paid&&<p className="mt-2 text-xs">{status?.installmentStatus==="pago_juros"?"Juros registrados; a dívida renovada aparece no seu contrato.":"A parcela foi atualizada no seu contrato."}</p>}
        {!paid&&!inReview&&<p className="mt-2 text-xs text-muted-foreground">A confirmação é feita pelo banco. Não é necessário enviar comprovante para um PIX automático.</p>}
        {active&&!paid&&!inReview&&status?.mode==="automatic"&&!status.canResume&&
          <p className="mt-2 text-xs text-amber-400">O valor ou a situação mudou. Aguarde a conciliação; não faça outro pagamento.</p>}
      </div>
      {showCode&&charge&&<div className="min-w-0 space-y-3 rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3">
        <div className="flex items-center justify-between">
          <div><p className="text-xs text-muted-foreground">{charge.purpose==="interest"?"Somente juros":"Pagamento integral"}</p><p className="text-xl font-black">{money(charge.amountCents)}</p></div>
          <div className="text-right"><p className="text-xs text-muted-foreground">Expira em</p><p className="font-mono font-bold text-amber-400">{time}</p></div>
        </div>
        <div className="mx-auto w-full max-w-[232px] rounded-xl bg-white p-3"><QRCodeSVG value={charge.pixCopyPaste!} size={208} className="block h-auto w-full" level="M" marginSize={4} title="QR Code PIX da parcela"/></div>
        <label className="block text-xs font-semibold">PIX copia e cola</label>
        <textarea aria-label="Código PIX copia e cola" readOnly value={charge.pixCopyPaste!} rows={3} className="w-full rounded-lg border bg-background p-2 font-mono text-xs break-all" onFocus={event=>event.currentTarget.select()}/>
        <Button className="w-full min-w-0 min-h-10 h-auto whitespace-normal gap-2" onClick={()=>void copy()}><Copy className="w-4 h-4"/>Copiar PIX</Button>
      </div>}
      {expired&&!paid&&<p className="rounded-lg border border-amber-500/30 p-3 text-sm text-amber-400">Validade encerrada. Aguarde a confirmação de encerramento pelo banco antes de gerar outro PIX.</p>}
      {!paid&&!inReview&&!statusQuery.isError&&status?.mode==="automatic"&&<>
        {loanPixCanStart(status,"full")&&<Button className="w-full min-w-0 min-h-10 h-auto whitespace-normal" disabled={!canGenerate} onClick={()=>issue("full")}>Gerar PIX integral · {money(status.quotes.full!)}</Button>}
        {loanPixCanStart(status,"interest")&&<Button variant="outline" className="w-full min-w-0 min-h-10 h-auto whitespace-normal" disabled={!canGenerate} onClick={()=>issue("interest")}>Pagar somente juros · {money(status.quotes.interest!)}</Button>}
        {loanPixCanStart(status,"interest")&&<p className="text-xs text-muted-foreground">O principal não é quitado: uma nova parcela será criada conforme as condições do contrato.</p>}
        {active&&status?.attempt?.state==="posting"&&!showCode&&<p className="text-xs text-muted-foreground">A cobrança foi solicitada. Recupere o código da mesma cobrança, sem criar outra.</p>}
        {active&&!showCode&&!expired&&loanPixCanResume(status)&&<Button variant="outline" className="w-full min-w-0 min-h-10 h-auto whitespace-normal" disabled={!canGenerate}
          onClick={()=>issue(status.attempt!.purpose,status.attempt!.externalId)}>Recuperar PIX anterior · {money(status.attempt!.amountCents)}</Button>}
      </>}
      {create.isPending&&<p className="text-sm text-muted-foreground" role="status">Consultando cobrança no banco…</p>}
      <Button variant="outline" className="w-full min-w-0 min-h-10 h-auto whitespace-normal gap-2" disabled={statusQuery.isFetching||create.isPending} onClick={()=>void statusQuery.refetch()}>
        <RefreshCw className={`w-4 h-4 ${statusQuery.isFetching?"animate-spin":""}`}/>Atualizar situação
      </Button>
      <p className="text-xs text-muted-foreground">Você pode fechar esta tela. O sistema continua conciliando o PIX mesmo sem o aplicativo aberto.</p>
      <Button variant="ghost" className="w-full min-w-0 min-h-10 h-auto whitespace-normal" onClick={onClose}>Fechar</Button>
    </DialogContent>
  </Dialog>;
}
