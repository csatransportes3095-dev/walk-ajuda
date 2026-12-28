import React from "react";
import {ShieldCheck,LockKeyhole} from "lucide-react";
export function OrderReserveCustomer({summary}:{summary:{available:number;authorized:number}|null|undefined}){
  if(!summary||summary.available+summary.authorized===0)return null;
  return <section aria-label="Sua garantia H2" className="space-y-3 rounded-2xl border border-violet-300/25 bg-[#141b2a] p-4 text-slate-100">
    <div className="flex items-center gap-3"><span className="rounded-xl bg-violet-400/15 p-3 text-violet-200"><ShieldCheck className="h-6 w-6"/></span><div><h3 className="font-bold">Sua garantia H2</h3><p className="text-xs text-slate-300">Reserva vinculada ao seu pedido</p></div></div>
    {summary.available>0&&<div className="flex items-start gap-2 rounded-xl bg-black/20 p-3"><LockKeyhole className="mt-1 h-4 w-4 shrink-0 text-violet-200"/><div><p className="text-sm font-semibold">{summary.available} {summary.available===1?"reserva protegida":"reservas protegidas"}</p><p className="text-xs text-slate-300">Aguardando autorização do atendimento H2.</p></div></div>}
    {summary.authorized>0&&<div className="rounded-xl border border-emerald-400/25 bg-emerald-400/5 p-3"><p className="text-sm font-semibold text-emerald-200">Garantia autorizada ({summary.authorized})</p><p className="mt-1 text-xs text-slate-300">Entre em contato com a equipe H2 para as orientações de atendimento. Utilize os canais oficiais da plataforma para recuperar ou acessar sua própria conta.</p></div>}
  </section>;
}
