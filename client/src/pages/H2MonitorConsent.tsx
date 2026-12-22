import { useState } from "react";
import { trpc } from "@/lib/trpc";

type View = {status:"idle"|"unavailable"|"revoked"|"auth"} |
  {status:"ready"|"approved";group:string;label:string};

export default function H2MonitorConsent() {
  const [token]=useState(()=>window.location.hash.slice(1));
  const [view,setView]=useState<View>({status:"idle"});
  const [accepted,setAccepted]=useState(false);
  const mutation=trpc.h2AutoMonitorConsent.decide.useMutation();
  const valid=/^[a-f0-9]{64}$/.test(token);

  async function decide(action:"inspect"|"approve"|"revoke"){
    const cpToken=localStorage.getItem("cp_token")??"";
    if(!valid)return setView({status:"unavailable"});
    if(!cpToken)return setView({status:"auth"});
    try{
      const result=await mutation.mutateAsync({token,cpToken,action,...(action==="approve"?{accepted:true as const}:{})});
      if((result.status==="ready"||result.status==="approved")&&"group" in result&&"label" in result){
        setView({status:result.status,group:String(result.group),label:String(result.label)});
      }else setView({status:result.status==="revoked"?"revoked":"unavailable"});
      setAccepted(false);
    }catch(error){
      const code=(error as {data?:{code?:string}})?.data?.code;
      setView({status:code==="UNAUTHORIZED"?"auth":"unavailable"});setAccepted(false);
    }
  }

  return <main className="min-h-screen bg-[#0d0d1a] px-4 py-12 text-white">
    <section className="mx-auto max-w-md space-y-5 rounded-2xl border border-violet-500/30 bg-[#151125] p-6">
      <header><p className="text-xs font-bold tracking-widest text-violet-400">H2 COLOMBIANO</p>
        <h1 className="mt-2 text-xl font-bold">Autorizar correção de vínculo</h1></header>
      {!valid ? <p>Link inválido. Solicite um novo link pelo canal oficial.</p> : <>
        <p className="text-sm text-slate-300">A autorização é opcional. Entre na sua própria conta H2 para conferir a solicitação; o link sozinho não libera dados.</p>
        {(view.status==="idle"||view.status==="auth"||view.status==="unavailable")&&<div className="space-y-3">
          {view.status==="unavailable"&&<p role="status" className="text-sm text-amber-200">Solicitação indisponível para a sessão atual ou expirada. Nenhum dado foi autorizado.</p>}
          <a href="/login" target="_blank" rel="noopener noreferrer" className="block rounded-lg bg-violet-600 p-3 text-center font-semibold">Entrar na minha conta H2</a>
          <button disabled={mutation.isPending} onClick={()=>void decide("inspect")} className="w-full rounded-lg border border-violet-400/40 p-3 font-semibold disabled:opacity-40">Conferir solicitação</button>
        </div>}
        {(view.status==="ready"||view.status==="approved")&&<div className="space-y-4">
          <div className="space-y-1 rounded-xl border border-slate-700 p-3 text-sm">
            <p>Grupo: <strong>{view.group}</strong></p>
            <p>Identificação observada: <strong className="break-words">{view.label}</strong></p>
          </div>
          {view.status==="ready" ? <>
            <p className="text-sm text-slate-300">Se autorizar, o ADM poderá associar a atividade observada dessa identificação ao nome, foto cadastral e indicação de existência de pedido da sua conta, por até 30 dias. Não serão exibidos telefone, CPF, endereço, conteúdo de mensagens ou detalhes do pedido.</p>
            <label className="flex items-start gap-2 rounded-lg border border-slate-600 p-3 text-sm">
              <input className="mt-1" type="checkbox" checked={accepted} onChange={e=>setAccepted(e.target.checked)}/>
              Reconheço esta identificação como minha, compreendo a finalidade e autorizo voluntariamente o vínculo.
            </label>
            <button disabled={!accepted||mutation.isPending} onClick={()=>void decide("approve")} className="w-full rounded-lg bg-violet-600 p-3 font-semibold disabled:opacity-40">Autorizar vínculo</button>
          </> : <p role="status" className="font-semibold text-emerald-300">Autorização confirmada. Você pode revogá-la por este link.</p>}
        </div>}
        {view.status==="revoked" ? <p role="status" className="font-semibold text-emerald-300">Solicitação cancelada ou vínculo revogado.</p> :
          <button disabled={mutation.isPending} onClick={()=>void decide("revoke")} className="w-full rounded-lg border border-slate-600 p-3 text-sm disabled:opacity-40">Recusar / revogar autorização</button>}
      </>}
    </section>
  </main>;
}
