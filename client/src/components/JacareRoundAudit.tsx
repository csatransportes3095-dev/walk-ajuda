import {useState} from "react";
import {trpc} from "@/lib/trpc";
const fmt=(n:number)=>n.toLocaleString("pt-BR",{maximumFractionDigits:2});
const labels={fish:"Peixe",duck:"Pato",turtle:"Tartaruga",croc:"Jacaré",bonus:"Bônus"};
const when=(n:number)=>new Date(n).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo"});
function Stat({label,value}:{label:string;value:number}){
  return <div className="rounded-lg bg-black/30 p-3 min-w-0"><p className="text-xs text-white/70">{label}</p><strong className="text-lg break-words">{fmt(value)}</strong></div>;
}
export default function JacareRoundAudit(){
  const [filter,setFilter]=useState(""),[customerId,setCustomerId]=useState<number|undefined>();
  const [cursor,setCursor]=useState<number|undefined>();
  const q=trpc.jacareDemo.roundAudit.useQuery({customerId,beforeSpent:cursor},{retry:false,refetchOnWindowFocus:false});
  const d=q.data;
  const valid=filter.trim()===""||/^\d+$/.test(filter.trim())&&Number.isSafeInteger(Number(filter))&&Number(filter)>0&&Number(filter)<=2147483647;
  const bad=!!d&&d.auditSince!==null&&(!d.reconciled||d.rows.some(r=>!r.consistent));
  return <section className="rounded-xl border border-emerald-700/50 p-4 space-y-4">
    <div className="flex flex-wrap justify-between items-center gap-2"><h2 className="text-xl font-bold">Jacaré · Auditoria de rodadas</h2><button type="button" className="underline text-sm" onClick={()=>void q.refetch()} disabled={q.isFetching}>Atualizar</button></div>
    <p className="text-sm text-white/70">Caixa coletivo exclusivamente fictício. Cada giro divide o valor utilizado entre reserva virtual e fundo. As recargas não são receitas de giro. O histórico é somente leitura e não modifica resultados.</p>
    {q.isError&&<p role="alert" className="text-red-300">Não foi possível consultar os registros. Tente atualizar.</p>}
    {q.isLoading&&<p>Consultando...</p>}
    {d&&<>
      <div className="grid grid-cols-2 gap-2">
        <Stat label="Utilizado em giros" value={d.totals.spent}/><Stat label="Reserva acumulada" value={d.reserve}/>
        <Stat label="Destinado ao fundo" value={d.totals.allocated/100}/><Stat label="Prêmios devolvidos" value={d.totals.paid}/>
        <Stat label="Fundo disponível" value={d.fund}/><Stat label="Rodadas auditadas" value={d.recorded.rounds}/>
      </div>
      <div className="rounded-lg border border-white/15 p-3 text-sm space-y-2">
        <strong className={bad?"text-red-300":d.reconciled?"text-emerald-300":"text-white/80"}>{bad?"Atenção: divergência":d.reconciled?"Caixa conciliado":"Aguardando primeira rodada auditada"}</strong>
        <p className="text-white/70">{d.auditSince===null?"Ainda não há registros detalhados.":"Registros desde "+when(d.auditSince)+"."} Totais anteriores são saldo de abertura, sem reconstrução das rodadas antigas.</p>
        <p>Utilizado antes da auditoria: {fmt(d.opening.spent)} · Rodadas auditadas: {fmt(d.recorded.spent)} créditos utilizados.</p>
        {bad&&<p role="alert" className="text-red-300">Diferenças: utilizado {fmt(d.difference.spent)}, destinado ao fundo {fmt(d.difference.allocated/100)}, prêmios {fmt(d.difference.paid)}. Registros com divergência contábil: {d.recorded.errors}.</p>}
      </div>
    </>}
    <form className="flex flex-wrap items-end gap-2" onSubmit={e=>{e.preventDefault();if(valid){setCustomerId(filter.trim()?Number(filter):undefined);setCursor(undefined);void q.refetch();}}}>
      <label className="flex-1 min-w-[140px] text-sm">ID interno do cliente (opcional)<input value={filter} onChange={e=>setFilter(e.target.value)} inputMode="numeric" placeholder="Todos os clientes" className="mt-1 w-full rounded-lg bg-black/40 border border-white/20 p-2"/></label>
      <button type="submit" disabled={!valid||q.isFetching} className="rounded-lg bg-emerald-700 px-4 py-2 font-bold disabled:opacity-50">Consultar</button>
      <button type="button" onClick={()=>{setFilter("");setCustomerId(undefined);setCursor(undefined);}} className="rounded-lg border border-white/20 px-3 py-2">Limpar</button>
    </form>
    {d&&<div className="space-y-2">
      <p className="font-semibold text-sm">{customerId?"Cliente ID "+customerId:"Todos os clientes"} · Resumo das rodadas registradas</p>
      <div className="grid grid-cols-2 gap-2">
        <Stat label="Sem prêmio" value={d.selected.losses}/><Stat label="Devolução integral" value={d.selected.returned}/>
        <Stat label="Ganho líquido" value={d.selected.wins}/><Stat label="Líquido em créditos" value={d.selected.paid-d.selected.spent}/>
      </div>
      {d.rows.length===0&&<p className="text-sm text-white/70">Nenhuma rodada registrada nesta consulta.</p>}
      {d.rows.map(r=><details key={r.spentAfter} className="rounded-lg bg-black/25 border border-white/10 p-3 text-sm">
        <summary className="cursor-pointer"><strong>Cliente {r.customerId} · Giro {r.sequence}</strong><span className="block text-white/70">{when(r.createdAt)} · Usado {fmt(r.cost)} · Devolvido {fmt(r.reward)} · {r.reward===0?"Sem prêmio":r.net===0?"Devolução integral":"Ganho líquido"}</span></summary>
        <div className="mt-3 space-y-2">
          <p className={r.consistent?"text-emerald-300":"text-red-300"}>{r.consistent?"Registro consistente":"Divergência neste registro"}</p>
          <div className="grid grid-cols-2 gap-2">
            <Stat label="Reserva do giro" value={r.reserve}/><Stat label="Para o fundo" value={r.contribution}/>
            <Stat label="Fundo antes" value={r.fundBefore}/><Stat label="Fundo depois" value={r.fundAfter}/>
            <Stat label="Saldo antes" value={r.balanceBefore}/><Stat label="Saldo depois" value={r.balanceAfter}/>
          </div>
          <p>Resultado: {r.symbol?labels[r.symbol]:"Sem prêmio"} · Percentual {r.housePercent}% · Sorteio {r.drawIndex} de 0 a {r.quote.scale-1}.</p>
          <p>Chance efetiva registrada: {(r.quote.winWeight*100/r.quote.scale).toLocaleString("pt-BR",{maximumFractionDigits:4})}%.</p>
          <div className="overflow-x-auto"><table className="w-full text-left text-xs"><thead><tr className="text-white/60"><th className="p-1">Símbolo</th><th className="p-1">Prêmio</th><th className="p-1">Chance</th></tr></thead><tbody>{r.quote.table.map(t=><tr key={t.kind} className="border-t border-white/10"><td className="p-1">{labels[t.kind]}</td><td className="p-1">{fmt(t.payout)}</td><td className="p-1">{(t.activeWeight*100/r.quote.scale).toLocaleString("pt-BR",{maximumFractionDigits:4})}% {t.eligible?"":"(fundo insuficiente)"}</td></tr>)}</tbody></table></div>
        </div>
      </details>)}
      <div className="flex flex-wrap gap-3 text-sm"><button type="button" className="underline disabled:opacity-40" disabled={cursor===undefined||q.isFetching} onClick={()=>setCursor(undefined)}>Mais recentes</button><button type="button" className="underline disabled:opacity-40" disabled={d.nextBeforeSpent===null||q.isFetching} onClick={()=>{if(d.nextBeforeSpent!==null)setCursor(d.nextBeforeSpent);}}>Rodadas anteriores</button></div>
    </div>}
  </section>;
}
