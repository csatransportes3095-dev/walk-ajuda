import { useRef,useState } from "react";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import AdminActionPasswordDialog from "@/components/AdminActionPasswordDialog";
type Customer={id:number;customerNumber:number|null;name:string};
type Draft={customerId:number;credits:number;reason:string;requestId:string};
const ADMIN_GRANT_MAX=4294967295;
const fmt=(n:number)=>n.toLocaleString("pt-BR",{maximumFractionDigits:1});
const field="block w-full rounded-lg bg-black/40 border border-white/20 p-3 text-white";
export default function JacareDemoExtraCredits(){
  const [search,setSearch]=useState(""),[submitted,setSubmitted]=useState("");
  const [customer,setCustomer]=useState<Customer|null>(null);
  const [credits,setCredits]=useState(""),[reason,setReason]=useState("");
  const [confirm,setConfirm]=useState<Draft|null>(null);
  const [receipt,setReceipt]=useState<{credits:number;balanceBefore:number;balanceAfter:number;duplicate:boolean}|null>(null);
  const request=useRef<Draft|null>(null);
  const matches=trpc.jacareDemo.grantCustomers.useQuery({query:submitted},{enabled:submitted.length>0,retry:false});
  const history=trpc.jacareDemo.grantHistory.useQuery({customerId:customer?.id??1},{enabled:!!customer,retry:false});
  const grant=trpc.jacareDemo.grantExtra.useMutation({onSuccess:data=>{
    setReceipt(data);setConfirm(null);request.current=null;setCredits("");setReason("");void history.refetch();toast.success(data.duplicate?"Recarga anterior confirmada, sem duplicação.":"Créditos fictícios adicionados.");
  },onError:e=>{toast.error(e.message);void history.refetch();}});
  const validSearch=/^\d+$/.test(search.trim())||search.trim().length>=3;
  const amount=Number(credits);
  const valid=!!customer&&/^\d+$/.test(credits)&&Number.isSafeInteger(amount)&&amount>=1&&amount<=ADMIN_GRANT_MAX&&reason.trim().length>=3&&reason.trim().length<=240;
  const locked=!!confirm||grant.isPending;
  function select(c:Customer){setCustomer(c);setCredits("");setReason("");setReceipt(null);request.current=null;}
  function review(){
    if(!customer||!valid||locked)return;
    setReceipt(null);grant.reset();
    const draft={customerId:customer.id,credits:amount,reason:reason.trim()};
    const old=request.current;
    const next=old&&old.customerId===draft.customerId&&old.credits===draft.credits&&old.reason===draft.reason?old:{...draft,requestId:crypto.randomUUID()};
    request.current=next;setConfirm(next);
  }
  return <section className="rounded-xl border border-emerald-700/50 p-4 space-y-4">
    <h2 className="text-xl font-bold">Recarga extra · créditos fictícios</h2>
    <p className="text-sm text-white/70">Apenas testes e correção administrativa. Sem limite diário de recargas pelo ADM. A recarga gratuita de 1.000 créditos a cada 24h continua separada. Limite técnico por operação: 4.294.967.295 créditos. Não há pagamento, depósito, saque nem conversão em dinheiro.</p>
    <form className="flex flex-wrap gap-2" onSubmit={e=>{e.preventDefault();if(validSearch&&!locked){if(submitted===search.trim())void matches.refetch();else setSubmitted(search.trim());setCustomer(null);setReceipt(null);request.current=null;}}}>
      <label className="w-full text-sm">Localizar cliente por nome, WhatsApp, telefone, CPF ou cadastro<input placeholder="Nome, telefone, CPF ou número do cadastro" autoComplete="off" value={search} maxLength={128} onChange={e=>setSearch(e.target.value)} disabled={locked} className={field+" mt-1"}/></label>
      <button type="submit" disabled={!validSearch||locked} className="rounded-lg bg-emerald-700 px-4 py-2 font-bold disabled:opacity-50">Buscar cliente</button>
    </form>
    {submitted&&matches.isFetching&&<p className="text-sm">Consultando...</p>}
    {matches.isError&&<p role="alert" className="text-red-300">{matches.error.message}</p>}
    {submitted&&matches.data?.length===0&&<p className="text-sm">Nenhum cliente ativo encontrado. Confira os dados informados.</p>}
    {!!matches.data?.length&&<div className="max-h-48 overflow-auto space-y-2">{matches.data.map(c=><button type="button" key={c.id} disabled={locked} aria-pressed={customer?.id===c.id} onClick={()=>select(c)} className={"block w-full rounded-lg border p-3 text-left "+(customer?.id===c.id?"border-emerald-300 bg-emerald-900":"border-white/15 bg-black/20")}><strong>{c.name}</strong><span className="block text-sm">Cadastro {c.customerNumber??"—"} · ID {c.id}</span></button>)}</div>}
    {customer&&<>
      <div className="rounded-lg bg-black/25 p-3"><p className="text-xs text-white/60">Cliente selecionado</p><strong>{customer.name} · ID {customer.id}</strong></div>
      <label className="block text-sm">Créditos extras<input type="number" min={1} max={ADMIN_GRANT_MAX} step={1} inputMode="numeric" value={credits} onChange={e=>setCredits(e.target.value)} disabled={locked} className={field+" mt-1"} placeholder="Quantidade de créditos"/></label>
      <label className="block text-sm">Motivo da operação<textarea value={reason} onChange={e=>setReason(e.target.value)} maxLength={240} rows={2} disabled={locked} className={field+" mt-1"} placeholder="Ex.: teste de interface"/></label>
      <button type="button" disabled={!valid||locked} onClick={review} className="rounded-lg bg-emerald-600 px-5 py-3 font-bold disabled:opacity-50">Conferir e autorizar recarga</button>
      {grant.isError&&<p role="alert" className="text-red-300 text-sm">Confira o histórico. Se repetir a mesma solicitação, o código da operação será reutilizado.</p>}
      {receipt&&<div role="status" className="rounded-lg border border-emerald-600 p-3 text-sm"><strong>Recarga confirmada: +{fmt(receipt.credits)}</strong><p>Saldo anterior: {fmt(receipt.balanceBefore)} · Saldo após a recarga: {fmt(receipt.balanceAfter)}.</p><p>{receipt.duplicate?"Operação anterior, sem novo crédito.":"O novo saldo está disponível nos dois jogos na próxima consulta."}</p></div>}
      <div className="space-y-2">
        <div className="flex justify-between items-center gap-2"><h3 className="font-bold">Histórico do cliente</h3><button type="button" onClick={()=>void history.refetch()} className="underline text-sm">Atualizar</button></div>
        {history.isError&&<p className="text-red-300 text-sm">Falha ao consultar o histórico.</p>}
        {history.isLoading&&<p className="text-sm">Consultando histórico...</p>}
        {history.data?.length===0&&<p className="text-sm text-white/60">Nenhuma recarga extra registrada.</p>}
        <div className="max-h-80 overflow-auto space-y-2">{history.data?.map(h=><article key={h.requestId} className="rounded-lg bg-black/25 border border-white/10 p-3 text-sm break-words"><div className="flex flex-wrap justify-between gap-2"><strong>+{fmt(h.credits)} créditos</strong><span>{new Date(h.createdAt).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo"})}</span></div><p>Saldo: {fmt(h.balanceBefore)} → {fmt(h.balanceAfter)}</p><p>Motivo: {h.reason}</p><p>Operador autenticado: {h.operator}</p><p className="text-xs text-white/60">Operação: {h.requestId}</p></article>)}</div>
      </div>
    </>}
    <AdminActionPasswordDialog open={!!confirm} title="Autorizar recarga fictícia" description={confirm?"Adicionar "+fmt(confirm.credits)+" créditos à carteira de "+(customer?.name??"cliente")+" (ID "+confirm.customerId+").":""} onCancel={()=>{if(!grant.isPending)setConfirm(null);}} isPending={grant.isPending} onConfirm={password=>{if(confirm&&!grant.isPending)grant.mutate({...confirm,editPassword:password});}}/>
  </section>;
}
