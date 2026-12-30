import {useState} from "react";
import {trpc} from "@/lib/trpc";
import {Button} from "@/components/ui/button";
import {Card} from "@/components/ui/card";
import {Input} from "@/components/ui/input";
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from "@/components/ui/dialog";
import AdminActionPasswordDialog from "@/components/AdminActionPasswordDialog";
import {toast} from "sonner";
import {RefreshCw,Search,Eye} from "lucide-react";

const filters=["all","pending","settled","review","released"] as const;
type Filter=typeof filters[number];
const labels:Record<Filter,string>={all:"Todos",pending:"Pendentes",settled:"Liquidados",review:"Em análise",released:"Encerrados sem pagamento"};
const money=(n:number)=> (n/100).toLocaleString("pt-BR",{style:"currency",currency:"BRL"});
const date=(v:string|null|undefined)=>{
  if(!v)return "—";const d=new Date(v);
  return Number.isFinite(d.getTime())?d.toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo"}):v;
};
const reasons:Record<string,string>={
  installment_already_settled_or_changed:"Parcela já liquidada ou alterada",
  financial_quote_changed:"Valor ou condições do contrato divergentes",
  provider_binding_mismatch:"Referência bancária divergente",
  bank_activity_after_release:"Movimentação após encerramento",
  bank_activity_after_settlement:"Movimentação após liquidação",
  bank_identifier_already_used:"Identificador de recebimento já utilizado (banco ou baixa externa)",
  contract_closed_before_bank_settlement:"PIX recebido depois do encerramento administrativo; confira o valor sem nova baixa",
  owner_changed:"Titularidade alterada",
  provider_status_requires_review:"Situação bancária requer análise",
  provider_pix_not_ready:"Aguardando código PIX do banco",
  provider_terminal_not_confirmed:"Aguardando encerramento bancário",
  provider_payment_requires_review:"Movimentação financeira exige conferência",
  verified_unpaid_after_review:"Banco confirmou encerramento sem pagamento após análise",
};
function Field({label,value}:{label:string;value:string|number|null|undefined}){
  return <div className="min-w-0"><p className="text-xs text-muted-foreground">{label}</p><p className="break-all text-sm">{value??"—"}</p></div>;
}
export function LoanPixReconciliation({initialExternalId=""}:{initialExternalId?:string}={}){
  const [filter,setFilter]=useState<Filter>("all");
  const [purpose,setPurpose]=useState<"all"|"full"|"interest">("all");
  const [draft,setDraft]=useState(initialExternalId);
  const [search,setSearch]=useState(initialExternalId);
  const [page,setPage]=useState(1);
  const [selected,setSelected]=useState<string|null>(initialExternalId||null);
  const [action,setAction]=useState<"inspect"|"queue"|"readiness"|null>(null);
  const list=trpc.loans.listAdminLoanPix.useQuery({filter,purpose,search,page,pageSize:20},{retry:false,refetchInterval:30000});
  const detail=trpc.loans.getAdminLoanPixDetail.useQuery({externalId:selected||""},{enabled:!!selected,retry:false,refetchInterval:15000});
  const readiness=trpc.loans.checkLoanPixReadiness.useMutation({
    onSuccess:result=>{setAction(null);if(result.ready)toast.success("Conexão bancária verificada.");else toast.error("Configuração bancária não aprovada.");},
    onError:e=>{setAction(null);toast.error(e.message);},
  });
  const inspect=trpc.loans.inspectAdminLoanPixBank.useMutation({
    onSuccess:()=>{setAction(null);toast.success("Consulta bancária concluída. Nenhuma baixa realizada.");},
    onError:e=>{setAction(null);toast.error(e.message);},
  });
  const queue=trpc.loans.requestAdminLoanPixRecheck.useMutation({
    onSuccess:r=>{setAction(null);toast.success(r.queued?"Conferência solicitada. Aguarde a conciliação.":"Já existe uma solicitação recente.");void detail.refetch();void list.refetch();},
    onError:e=>{setAction(null);toast.error(e.message);},
  });
  const choose=(id:string)=>{inspect.reset();queue.reset();setSelected(id);};
  const data=list.isError?undefined:list.data;
  const current=detail.isError?undefined:detail.data;
  const item=current?.attempt;
  const canCheck=!!item&&data?.automaticReady===true&&item.state!=="reserved"&&!(item.state==="released"&&!item.chargeId);
  const pending=inspect.isPending||queue.isPending||readiness.isPending;
  return <section className="space-y-4 min-w-0">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div><h2 className="text-xl font-bold">Conciliação bancária PIX</h2>
      <p className="text-sm text-muted-foreground">Recebimentos automáticos de empréstimos · ValidraPay</p></div>
      <div className="flex flex-wrap gap-2 min-w-0 max-w-full">
        <Button variant="outline" onClick={()=>void list.refetch()} disabled={list.isFetching}><RefreshCw className="mr-2 w-4 h-4"/>Atualizar</Button>
        <Button variant="outline" className="max-w-full min-w-0 h-auto min-h-9 whitespace-normal" disabled={pending} onClick={()=>{readiness.reset();setAction("readiness");}}>Verificar conexão ValidraPay</Button>
      </div>
    </div>
    {data&&!data.automaticReady&&<p className="rounded-lg border border-amber-500/30 p-3 text-sm text-amber-400">Ativação automática bloqueada até a liberação final. Modo atual: {data.mode==="manual"?"manual":"automático"}.</p>}
    {readiness.data&&<Card className="p-3 gap-2">
      <p className="font-semibold">{readiness.data.ready?"Conexão bancária aprovada":"Conexão bancária não aprovada"}</p>
      <p className="text-xs">Cobranças habilitadas: {readiness.data.chargesEnabled?"Sim":"Não"} · Permissões adequadas: {readiness.data.validScopes?"Sim":"Não"} · Webhook configurado: {readiness.data.webhookConfigured?"Sim":"Não"}</p>
      <p className="text-xs text-muted-foreground">Consultado em {date(readiness.data.checkedAt)}. Consulta somente leitura; não ativa o PIX e não emite cobranças.</p>
    </Card>}
    {list.isError&&<p role="alert" className="text-red-400">Não foi possível consultar os registros. Os valores não serão apresentados como zero.</p>}
    {list.isLoading&&<p role="status">Consultando registros...</p>}
    {data&&<div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
      {(["settled","pending","review","released"] as const).map(key=><Card key={key} className="p-3 min-w-0 gap-1">
        <p className="text-xs text-muted-foreground">{labels[key]}</p>
        <p className="text-base sm:text-lg font-bold break-all tabular-nums">{money(data.summary[key].amountCents)}</p>
        <p className="text-xs">{data.summary[key].count} cobrança(s)</p>
        <p className="text-xs text-muted-foreground">{key==="settled"?"Valor liquidado registrado":"Valor previsto, não receita"}</p>
      </Card>)}
    </div>}
    <p className="text-xs text-muted-foreground">Resumo de todo o histórico. Valores previstos podem incluir tentativas anteriores da mesma parcela; não representam saldo a receber.</p>
    <div className="flex flex-wrap gap-2">{filters.map(f=><Button key={f} size="sm" className="max-w-full min-w-0 h-auto min-h-8 whitespace-normal" variant={filter===f?"default":"outline"} onClick={()=>{setFilter(f);setPage(1);}}>{labels[f]}</Button>)}</div>
    <form className="flex flex-wrap items-center gap-2" onSubmit={e=>{e.preventDefault();setSearch(draft.trim());setPage(1);}}>
      <Input className="flex-1 min-w-[120px] max-w-full" aria-label="Buscar cobrança" placeholder="Cliente, contrato, parcela ou referência" maxLength={128} value={draft} onChange={e=>setDraft(e.target.value)}/>
      <Button type="submit" variant="outline"><Search className="w-4 h-4"/>Buscar</Button>
      <select aria-label="Tipo de pagamento" className="max-w-full rounded-md border bg-background p-2 text-sm" value={purpose} onChange={e=>{setPurpose(e.target.value as typeof purpose);setPage(1);}}>
        <option value="all">Todos os tipos</option><option value="full">Integral</option><option value="interest">Somente juros</option>
      </select>
    </form>
    {data&&data.items.length===0&&<Card className="p-6 text-center text-muted-foreground">Nenhuma cobrança encontrada.</Card>}
    {data?.items.map(row=><Card key={row.externalId} className="p-3 gap-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 max-w-full"><p className="font-semibold break-words">{row.currentClientName||"Cliente ID "+row.customerId}</p>
          <p className="text-xs text-muted-foreground">Contrato #{row.loanId} · Parcela {row.installmentNumber??"ID "+row.installmentId} · {row.purpose==="interest"?"Juros":"Integral"}</p></div>
        <div className="text-right"><p className="font-bold">{money(row.amountCents)}</p><p className={row.category==="settled"?"text-xs text-emerald-400":row.category==="review"?"text-xs text-amber-400":"text-xs text-muted-foreground"}>{labels[row.category]}</p></div>
      </div>
      <div className="grid sm:grid-cols-2 gap-2"><Field label="Referência" value={row.externalId}/><Field label="Pagamento bancário registrado" value={date(row.providerPaidAt)}/></div>
      {row.category==="review"&&<p className="text-xs text-amber-400">{reasons[row.reviewReason||""]||row.reviewReason||"Conferência necessária"}</p>}
      <Button variant="outline" className="w-full sm:w-fit" onClick={()=>choose(row.externalId)}><Eye className="w-4 h-4"/>Detalhes</Button>
    </Card>)}
    {data&&<div className="flex flex-wrap justify-between items-center gap-2"><span className="text-sm">{data.total} registro(s) · página {page}</span><div className="flex gap-2"><Button variant="outline" disabled={page<=1||list.isFetching} onClick={()=>setPage(p=>p-1)}>Anterior</Button><Button variant="outline" disabled={page*20>=data.total||list.isFetching} onClick={()=>setPage(p=>p+1)}>Próxima</Button></div></div>}
    <Dialog open={!!selected&&!action} onOpenChange={open=>{if(!open&&!pending&&!action)setSelected(null);}}>
      <DialogContent className="w-[calc(100%-1rem)] max-w-lg sm:max-w-lg max-h-[calc(100dvh-1rem)] overflow-y-auto overflow-x-hidden p-4">
        <DialogHeader className="pr-6"><DialogTitle>Detalhes da conciliação</DialogTitle><DialogDescription>Registro histórico e conferência da cobrança. Não permite baixa forçada.</DialogDescription></DialogHeader>
        {detail.isError&&<p role="alert" className="text-red-400">Detalhes indisponíveis.</p>}
        {!item&&!detail.isError&&<p>Carregando...</p>}
        {item&&current&&<>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Contrato / parcela ID" value={item.loanId+" / "+item.installmentId}/>
            <Field label="Valor da cobrança" value={money(item.amountCents)}/>
            <Field label="Situação" value={labels[item.category]}/>
            <Field label="Situação da parcela" value={item.installmentStatus}/>
            <Field label="Referência externa" value={item.externalId}/>
            <Field label="ID bancário" value={item.chargeId}/>
            <Field label="End-to-End" value={item.endToEndId}/>
            <Field label="Pago em" value={date(item.providerPaidAt)}/>
            <Field label="Validade da reserva" value={date(item.validUntil)}/>
            <Field label="Próxima conferência" value={date(item.nextCheckAt)}/>
            <Field label="Falhas de recuperação" value={item.recoveryFailures}/>
            <Field label="Motivo registrado" value={reasons[item.reviewReason||""]||item.reviewReason}/>
          </div>
          <h3 className="font-semibold">Eventos bancários (últimos 50)</h3>
          {current.events.length===0?<p className="text-xs text-muted-foreground">Nenhum evento registrado.</p>:current.events.map(e=><div key={e.id} className="border rounded-md p-2 text-xs break-all">{e.type} · {date(e.receivedAt)}<br/>{e.id}</div>)}
          <h3 className="font-semibold">Notificações</h3>
          {current.notices.length===0?<p className="text-xs text-muted-foreground">Nenhuma notificação registrada.</p>:current.notices.map(n=><div key={n.kind} className="border rounded-md p-2 text-xs">{n.kind} · {n.state} · {n.attempts} tentativa(s)</div>)}
          {inspect.data&&<div className="rounded-lg border p-3 space-y-2"><h3 className="font-semibold">Última consulta bancária</h3><Field label="Situação no banco" value={inspect.data.status}/><Field label="Valor informado" value={inspect.data.paymentAmount??"Sem pagamento"}/><Field label="Valor devolvido (R$)" value={inspect.data.refundedAmount}/><Field label="Conferência" value={inspect.data.assessment}/><Field label="Consultado em" value={date(inspect.data.checkedAt)}/><p className="text-xs">Consulta não altera a baixa.</p></div>}
          <Button variant="outline" disabled={!canCheck||pending} onClick={()=>setAction("inspect")}>Consultar banco</Button>
          <Button variant="outline" className="min-w-0 h-auto min-h-9 whitespace-normal" disabled={!canCheck||pending} onClick={()=>setAction("queue")}>Solicitar nova conferência</Button>
          <p className="text-xs text-muted-foreground">Divergências permanecem em análise. Nenhuma ação nesta tela força pagamentos, estornos ou renovações.</p>
        </>}
      </DialogContent>
    </Dialog>
    <AdminActionPasswordDialog contentClassName="w-[calc(100%-1rem)] max-w-sm sm:max-w-sm max-h-[calc(100dvh-1rem)] min-w-0 overflow-y-auto p-4 sm:p-5 [&_[data-slot=dialog-title]]:pr-5" open={!!action} title="Autorizar conferência bancária" description={action==="readiness"?"Confirme a senha interna para verificar a configuração bancária. Nenhuma cobrança será emitida.":"Confirme a senha interna para consultar ou solicitar a conferência do PIX."} isPending={pending}
      onCancel={()=>{if(!pending)setAction(null);}} onConfirm={editPassword=>{if(pending)return;if(action==="readiness"){readiness.mutate({editPassword});return;}if(!selected||!canCheck)return;const input={externalId:selected,editPassword};if(action==="inspect")inspect.mutate(input);else if(action==="queue")queue.mutate(input);}}/>
  </section>;
}
