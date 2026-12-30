import {useEffect,useRef,useState} from "react";
import {QRCodeSVG} from "qrcode.react";
import {Copy,CheckCircle2,Clock,AlertTriangle,QrCode,Zap,ChevronRight} from "lucide-react";
import "./LoanPixDialog.css";
import {toast} from "sonner";
import {trpc} from "@/lib/trpc";
import {Button} from "@/components/ui/button";
import {Dialog,DialogContent,DialogDescription,DialogHeader,DialogTitle} from "@/components/ui/dialog";
import {canCopyLoanPix,loanPixCanStart,loanPixCanResume,loanPixCanAutoRecover,loanPixRemainingSeconds,loanPixStatusText,
  type LoanPixViewCharge,type LoanPixPurpose} from "@/lib/loanPixView";

type Props={token:string;installmentId:number;installmentNumber:number;preferredPurpose?:"interest";onClose:()=>void;onSettled:()=>void;onReleased?:()=>void};
const money=(cents:number)=> (cents/100).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
export function LoanPixDialog({token,installmentId,installmentNumber,preferredPurpose,onClose,onSettled,onReleased}:Props){
  const [charge,setCharge]=useState<LoanPixViewCharge|null>(null);
  const [seconds,setSeconds]=useState(0);
  const started=useRef(0);
  // An in-flight recovery must not restart the previous QR's countdown.
  const chargeStarted=useRef(0);
  const notified=useRef(false);
  const releasedNotified=useRef<string|null>(null);
  const [expiredReference,setExpiredReference]=useState<string|null>(null);
  const requestBusy=useRef(false);
  const lastAutoRead=useRef<{externalId:string;at:number}|null>(null);
  const statusQuery=trpc.loans.getLoanPixStatus.useQuery({token,installmentId},{
    refetchInterval:5000,refetchOnWindowFocus:true,refetchOnMount:"always",retry:false,staleTime:0,
  });
  const status=statusQuery.isFetchedAfterMount&&!statusQuery.isError?statusQuery.data:undefined;
  const create=trpc.loans.createLoanPix.useMutation({
    retry:false,
    onSuccess:result=>{
      if(result.status==="pending"&&result.pixCopyPaste)setExpiredReference(null);
      chargeStarted.current=started.current;
      setCharge(result);
      setSeconds(loanPixRemainingSeconds(result.expiresAt,result.serverNow,performance.now()-chargeStarted.current));
      void statusQuery.refetch();
    },
    onError:(error,input)=>{
      setCharge(null);setSeconds(0);
      if (!input.resumeOnly) toast.error(error.message||"A consulta continuará automaticamente.");
      void statusQuery.refetch();
    },
    onSettled:()=>{requestBusy.current=false;},
  });
  useEffect(()=>{
    if (!charge)return;
    const update=()=>setSeconds(loanPixRemainingSeconds(charge.expiresAt,charge.serverNow,performance.now()-chargeStarted.current));
    update();const timer=window.setInterval(update,250);
    return()=>window.clearInterval(timer);
  },[charge]);
  useEffect(()=>{
    if (status?.settled&&!notified.current){
      notified.current=true;setCharge(null);onSettled();
    }
  },[status?.settled,onSettled]);
  useEffect(()=>{
    const a=status?.attempt;
    if(a?.state==="released"&&!a.active&&releasedNotified.current!==a.externalId){
      releasedNotified.current=a.externalId;onReleased?.();
    }
  },[status?.attempt,onReleased]);
  // No storage and no new bank charge from effects, timers or status polling.
  useEffect(()=>{
    if (charge&&status&&(status.mode!=="automatic"||status.settled||
      (status.attempt?.externalId===charge.externalId&&!["pending","posting","reserved"].includes(status.attempt.state))||
      (status.attempt?.active&&status.attempt.externalId!==charge.externalId))) setCharge(null);
  },[charge,status]);
  const showCode=canCopyLoanPix(charge,status,seconds,statusQuery.isError);
  const canGenerate=!!status&&!statusQuery.isError&&!create.isPending;
  const expired=!!status?.attempt?.active&&(expiredReference===status.attempt.externalId||
    (!!charge?.pixCopyPaste&&charge.externalId===status.attempt.externalId&&charge.status==="pending"&&seconds<=0));
  useEffect(()=>{
    if(charge?.pixCopyPaste&&charge.status==="pending"&&seconds<=0)setExpiredReference(charge.externalId);
  },[charge,seconds]);
  const recoveryId=loanPixCanAutoRecover(status)?status!.attempt!.externalId:null;
  const recoveryPurpose=loanPixCanAutoRecover(status)?status!.attempt!.purpose:null;
  const codeAlreadyReceived=!!charge?.pixCopyPaste&&charge.externalId===recoveryId&&seconds>0;
  const shouldRecover=!!recoveryId&&!!recoveryPurpose&&!showCode&&!codeAlreadyReceived;
  const mutate=create.mutate;
  useEffect(()=>{
    if (!shouldRecover||!recoveryId||!recoveryPurpose||create.isPending||statusQuery.isFetching||statusQuery.isError) return;
    const last=lastAutoRead.current;
    const delay=last?.externalId===recoveryId?Math.max(0,3000-(performance.now()-last.at)):0;
    const timer=window.setTimeout(()=>{
      if (requestBusy.current) return;
      requestBusy.current=true;
      lastAutoRead.current={externalId:recoveryId,at:performance.now()};
      started.current=performance.now();
      mutate({token,installmentId,purpose:recoveryPurpose,resumeExternalId:recoveryId,resumeOnly:true});
    },delay);
    return()=>window.clearTimeout(timer);
  },[shouldRecover,recoveryId,recoveryPurpose,create.isPending,statusQuery.isFetching,statusQuery.isError,mutate,token,installmentId]);
  const issue=(purpose:LoanPixPurpose,resumeExternalId?:string)=>{
    if (!canGenerate||requestBusy.current) return;
    if (resumeExternalId) {
      if (!loanPixCanResume(status)||status?.attempt?.externalId!==resumeExternalId) return;
    } else if (!loanPixCanStart(status,purpose)) return;
    requestBusy.current=true;
    setCharge(null);setSeconds(0);setExpiredReference(null);started.current=performance.now();
    mutate({token,installmentId,purpose,resumeExternalId});
  };
  const copy=async()=>{
    if (!charge || !canCopyLoanPix(charge,status,
      loanPixRemainingSeconds(charge.expiresAt,charge.serverNow,performance.now()-chargeStarted.current),statusQuery.isError))return;
    try { await navigator.clipboard.writeText(charge.pixCopyPaste!);toast.success("PIX copia e cola copiado!"); }
    catch { toast.error("Não foi possível copiar. Selecione o código manualmente."); }
  };
  const active=status?.attempt?.active===true;
  const inReview=status?.attempt?.state==="review";
  const paid=status?.settled&&!inReview;
  const time=String(Math.floor(seconds/60)).padStart(2,"0")+":"+String(seconds%60).padStart(2,"0");
  return <Dialog open onOpenChange={open=>{if(!open)onClose();}}>
    <DialogContent className="loan-pix-gamer w-[calc(100%-1rem)] max-w-sm sm:max-w-sm max-h-[calc(100dvh-1rem)] min-w-0 overflow-y-auto overflow-x-hidden p-4 sm:p-5 gap-3">
      <DialogHeader className="loan-pix-header pr-10 text-left">
        <DialogTitle className="loan-pix-title flex min-w-0 items-center gap-3 text-left leading-tight font-black">
          <span className="loan-pix-brand-icon" aria-hidden="true"><QrCode className="size-5"/></span>
          <span className="min-w-0">{(status?.attempt?.active?status.attempt.purpose:preferredPurpose)==="interest"?"PIX somente juros":"PIX automático"} · Parcela #{installmentNumber}</span>
        </DialogTitle>
        <DialogDescription className="sr-only">Pagamento individual do empréstimo e consulta da confirmação bancária.</DialogDescription>
      </DialogHeader>
      <div className="loan-pix-divider" aria-hidden="true"><span/><i/><i/><i/><span/></div>
      <div role="status" className={`loan-pix-status rounded-xl border p-3 text-sm ${paid?"loan-pix-status-paid border-emerald-500/40 bg-emerald-500/10":inReview?"loan-pix-status-review border-amber-500/40 bg-amber-500/10":"border-border"}`}>
        <div className="flex items-center gap-3 font-bold leading-snug">
          <span className="loan-pix-status-icon" aria-hidden="true">{paid?<CheckCircle2 className="size-5 text-emerald-300"/>:inReview?<AlertTriangle className="size-5 text-amber-300"/>:<Clock className="size-5 text-cyan-200"/>}</span>
          <span className="min-w-0">{statusQuery.isError?"Não foi possível confirmar a situação":loanPixStatusText(status)}</span>
        </div>
        {inReview&&<p className="mt-2 text-xs">O banco ainda não confirmou uma situação segura para este PIX. Não faça outro pagamento até a conferência.</p>}
        {paid&&<p className="mt-2 text-xs">{status?.installmentStatus==="pago_juros"?"Juros registrados; a dívida renovada aparece no seu contrato.":"A parcela foi atualizada no seu contrato."}</p>}
        {!paid&&!inReview&&<p className="mt-2 text-xs text-muted-foreground">A confirmação é feita pelo banco. Não é necessário enviar comprovante para um PIX automático.</p>}
        {active&&!paid&&!inReview&&status?.mode==="automatic"&&!status.canResume&&
          <p className="mt-2 text-xs text-amber-400">O valor ou a situação mudou. Aguarde a conciliação; não faça outro pagamento.</p>}
      </div>
      {showCode&&charge&&<div className="loan-pix-code-panel min-w-0 space-y-3 rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3">
        <div className="flex items-center justify-between">
          <div><p className="text-xs text-muted-foreground">{charge.purpose==="interest"?"Somente juros":"Pagamento integral"}</p><p className="text-xl font-black">{money(charge.amountCents)}</p></div>
          <div className="text-right"><p className="text-xs text-muted-foreground">Expira em</p><p className="font-mono font-bold text-amber-400">{time}</p></div>
        </div>
        <div className="loan-pix-qr mx-auto w-full max-w-[232px] rounded-xl bg-white p-3"><QRCodeSVG value={charge.pixCopyPaste!} size={208} className="block h-auto w-full" level="M" marginSize={4} title="QR Code PIX da parcela"/></div>
        <label className="block text-xs font-semibold">PIX copia e cola</label>
        <textarea aria-label="Código PIX copia e cola" readOnly value={charge.pixCopyPaste!} rows={3} className="loan-pix-copy-code w-full rounded-lg border bg-background p-2 font-mono text-xs break-all" onFocus={event=>event.currentTarget.select()}/>
        <Button className="loan-pix-primary w-full min-w-0 min-h-11 h-auto whitespace-normal gap-2" onClick={()=>void copy()}><Copy className="w-4 h-4"/>Copiar PIX</Button>
      </div>}
      {expired&&!paid&&<p className="rounded-lg border border-amber-500/30 p-3 text-sm text-amber-400">Validade encerrada. Conferindo automaticamente no banco. Um novo PIX só será liberado após a confirmação de que o anterior não foi pago.</p>}
      {!paid&&!inReview&&!statusQuery.isError&&status?.mode==="automatic"&&<>
        {preferredPurpose!=="interest"&&loanPixCanStart(status,"full")&&<Button className="loan-pix-primary w-full min-w-0 min-h-12 h-auto whitespace-normal" disabled={!canGenerate} onClick={()=>issue("full")}><QrCode className="size-5" aria-hidden="true"/><span className="min-w-0 flex-1">{status.attempt?.state==="released"?"Gerar novo PIX integral":"Gerar PIX integral"} · {money(status.quotes.full!)}</span><ChevronRight className="size-4" aria-hidden="true"/></Button>}
        {loanPixCanStart(status,"interest")&&<Button variant="outline" className="loan-pix-secondary w-full min-w-0 min-h-11 h-auto whitespace-normal" disabled={!canGenerate} onClick={()=>issue("interest")}>Pagar somente juros · {money(status.quotes.interest!)}</Button>}
        {loanPixCanStart(status,"interest")&&<p className="text-xs text-muted-foreground">O principal não é quitado: uma nova parcela será criada conforme as condições do contrato.</p>}
        {!active&&(status.quoteWindowBlocked?.full||status.quoteWindowBlocked?.interest)&&<p role="status" className="rounded-lg border border-amber-500/30 p-3 text-xs text-amber-400">O valor está prestes a mudar. A tela será atualizada automaticamente; confirme o novo valor quando estiver disponível.</p>}
        {active&&!showCode&&!expired&&loanPixCanAutoRecover(status)&&<p role="status" className="text-xs text-muted-foreground">Buscando o QR Code automaticamente. Nenhuma nova cobrança será emitida.</p>}
        {active&&status.attempt?.state==="reserved"&&loanPixCanResume(status)&&<Button variant="outline" className="loan-pix-secondary w-full min-w-0 min-h-11 h-auto whitespace-normal" disabled={!canGenerate}
          onClick={()=>issue(status.attempt!.purpose,status.attempt!.externalId)}>Continuar emissão · {money(status.attempt!.amountCents)}</Button>}
      </>}
      {create.isPending&&<p className="loan-pix-loading flex items-center gap-2 text-sm" role="status"><span className="loan-pix-loading-dot" aria-hidden="true"/>Consultando cobrança no banco…</p>}
      <div className="loan-pix-note flex items-start gap-2"><Zap className="size-4 shrink-0 text-violet-300" aria-hidden="true"/><p className="text-xs leading-relaxed">A situação é consultada automaticamente. Você pode fechar esta tela; o sistema continua conciliando o PIX.</p></div>
      <Button variant="ghost" className="loan-pix-close w-full min-w-0 min-h-11 h-auto whitespace-normal" onClick={onClose}>Fechar</Button>
    </DialogContent>
  </Dialog>;
}
