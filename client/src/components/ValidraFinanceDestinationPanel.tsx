import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Landmark, LockKeyhole } from "lucide-react";
import type { FinanceDestinationChange, FinanceDestinationKind, FinanceDestinationView } from "@shared/validraFinanceDestination";

const path="/api/admin/validra-finance/destination-candidate";
const labels:Record<FinanceDestinationKind,string>={cpf:"CPF",cnpj:"CNPJ",email:"E-mail",phone:"Celular",random:"Chave aleatória"};
async function read({signal}:{signal:AbortSignal}):Promise<FinanceDestinationView>{
  const response=await fetch(path,{credentials:"same-origin",cache:"no-store",signal});
  if(!response.ok)throw Error("unavailable");return response.json();
}
export function ValidraFinanceDestinationPanel(){
  const query=useQuery({queryKey:["validra-finance-destination"],queryFn:read,retry:false,gcTime:0,refetchOnWindowFocus:true});
  const [kind,setKind]=useState<FinanceDestinationKind>("cpf");
  const [key,setKey]=useState("");
  const [confirmed,setConfirmed]=useState(false);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const data=query.isError?undefined:query.data;
  async function change(action:"save"|"remove"){
    if(!data||busy)return;
    if(action==="save"&&(!key.trim()||!confirmed))return;
    if(action==="remove"&&!window.confirm("Remover o destino cadastrado no H2? Nenhum Pix será enviado."))return;
    const value:FinanceDestinationChange=action==="save"?{action,expectedRevision:data.revision,kind,key}:{action,expectedRevision:data.revision};
    setBusy(true);setMessage("");
    try{
      const response=await fetch(path,{method:"POST",credentials:"same-origin",cache:"no-store",
        headers:{"Content-Type":"application/json","X-H2-Finance-Control":"1"},body:JSON.stringify(value)});
      if(response.status===409){setMessage("O cadastro mudou em outra sessão. Confira o destino atualizado antes de repetir.");await query.refetch();return;}
      if(!response.ok){setMessage(response.status===400?"Formato da chave inválido. Confira o tipo e a chave.":"Não foi possível confirmar a alteração. Atualize a consulta antes de tentar novamente.");await query.refetch();return;}
      setMessage(action==="save"?"Destino cadastrado; validação bancária pendente.":"Destino removido.");
      await query.refetch();
    }catch{setMessage("Resultado da gravação desconhecido. Atualize a consulta antes de repetir.");await query.refetch();}
    finally{setKey("");setConfirmed(false);setBusy(false);}
  }
  return <section aria-label="Cadastro de destinatário Pix" className="space-y-4 rounded-xl border border-emerald-800/50 bg-gray-900 p-4">
    <h3 className="flex items-center gap-2 text-lg font-semibold text-white"><Landmark className="h-5 w-5 text-emerald-300"/> Destinatário Pix · H2 Finance</h3>
    <p className="text-sm text-gray-300">Cadastre a chave utilizada nos seus saques manuais. O cadastro é local e não cria uma ordem de Pix.</p>
    <div className="space-y-2 rounded-lg border border-gray-700 bg-gray-950/50 p-3 text-sm">
      <p className="font-medium text-white">{!data?"Cadastro indisponível ou aguardando leitura":data.storageIssue?"Cadastro protegido indisponível. Cadastre novamente ou remova.":data.candidate?"Chave cadastrada: "+labels[data.candidate.kind]+" · "+data.candidate.maskedKey:"Nenhum destinatário cadastrado no ADM."}</p>
      {data?.candidate&&<p className="text-xs text-gray-400">Gravado em {new Date(data.candidate.savedAt).toLocaleString("pt-BR",{timeZone:"America/Sao_Paulo"})}.</p>}
      <p className="text-amber-200">Validação bancária: pendente. Nome, documento e instituição serão confirmados na prévia oficial.</p>
      <p className="flex items-center gap-2 text-amber-200"><LockKeyhole className="h-4 w-4"/> Transferência automática desativada</p>
    </div>
    <form className="space-y-3" onSubmit={e=>{e.preventDefault();void change("save");}}>
      <label className="block text-sm text-gray-300" htmlFor="h2-destination-kind">Tipo de chave Pix</label>
      <select id="h2-destination-kind" disabled={busy||!data} value={kind} onChange={e=>{setKind(e.target.value as FinanceDestinationKind);setKey("");setConfirmed(false);}} className="w-full rounded-lg border border-gray-700 bg-gray-950 p-2 text-white">
        {Object.entries(labels).map(([v,label])=><option key={v} value={v}>{label}</option>)}
      </select>
      <label className="block text-sm text-gray-300" htmlFor="h2-destination-key">Chave Pix de destino</label>
      <input id="h2-destination-key" type="password" autoComplete="new-password" autoCapitalize="none" spellCheck={false} disabled={busy||!data} maxLength={128} value={key} onChange={e=>{setKey(e.target.value);setConfirmed(false);}} className="w-full rounded-lg border border-gray-700 bg-gray-950 p-2 text-white" placeholder="Digite a chave completa"/>
      <label className="flex items-start gap-2 text-sm text-gray-300"><input type="checkbox" checked={confirmed} disabled={busy||!data||!key.trim()} onChange={e=>setConfirmed(e.target.checked)}/> Confiro a chave digitada e entendo que o cadastro não comprova a titularidade nem permite saques.</label>
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy||query.isFetching||!data||!confirmed||!key.trim()} className="rounded-lg bg-emerald-700 px-4 py-2 font-medium text-white disabled:opacity-50">{busy?"Processando…":data?.candidate?"Substituir destinatário":"Salvar destinatário"}</button>
        {(data?.candidate||data?.storageIssue)&&<button type="button" disabled={busy||query.isFetching} onClick={()=>void change("remove")} className="rounded-lg border border-gray-600 px-3 py-2 text-sm text-gray-200 disabled:opacity-50">Remover destino</button>}
        <button type="button" disabled={busy||query.isFetching} onClick={()=>void query.refetch()} className="rounded-lg border border-gray-600 px-3 py-2 text-sm text-gray-200 disabled:opacity-50">Atualizar cadastro</button>
      </div>
    </form>
    {message&&<p role="status" className="text-sm text-gray-200">{message}</p>}
    <p className="text-xs text-gray-400">A chave é armazenada de forma cifrada no servidor. O painel retorna apenas uma versão mascarada. A integração com a ValidraPay e a autorização da titular serão verificadas separadamente.</p>
  </section>;
}
