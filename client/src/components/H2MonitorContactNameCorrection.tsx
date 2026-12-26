import { useRef,useState } from "react";
import { ContactRound,Copy,ExternalLink,Search,Link2 } from "lucide-react";
import { trpc } from "@/lib/trpc";

const errors={
  invalid_phone:"Informe o telefone completo com DDD.",
  not_found:"Nenhum cadastro ativo localizado para esse telefone.",
  ambiguous_phone:"Mais de um cadastro usa esse telefone. Confira no Cadastro Global.",
  blocked:"Cadastro bloqueado para esta consulta.",
  missing_code:"O cadastro não possui um número oficial válido.",
  duplicate_code:"O número de cadastro está duplicado. Corrija no Cadastro Global.",
  invalid_name:"O nome oficial não cabe no formato atual do Monitor. Confira o cadastro.",
} as const;

type Props={label:string;linkTarget?:{id:string;groupId:string;memberId:string};pendingLink?:boolean;onRefresh:()=>void};
const requestErrors:Record<string,string>={
  stale:"A referência ou o cadastro mudou, ou há apelidos duplicados. Atualize antes de tentar novamente.",
  blocked:"Cadastro bloqueado para esta consulta.",
  not_found:"Cadastro não localizado pelo telefone conferido.",
  duplicate_registry:"Telefone ou código cadastral duplicado. Confira no Cadastro Global.",
  already_linked:"Já existe uma autorização ativa. Atualize o Monitor.",
  name_invalid:"Não foi possível confirmar os dados fornecidos.",
};

export default function H2MonitorContactNameCorrection({label,linkTarget,pendingLink,onRefresh}:Props){
  const [open,setOpen]=useState(false);
  const [phone,setPhone]=useState("");
  const [confirmed,setConfirmed]=useState(false);
  const [feedback,setFeedback]=useState("");
  const generation=useRef(0);
  const lookup=trpc.h2AutoAdmin.prepareContactName.useMutation();
  const requestLink=trpc.h2AutoAdmin.groupMonitorContactLinkRequest.useMutation();
  const [invitation,setInvitation]=useState<{url:string;expiresAt:number}|null>(null);
  const [linkError,setLinkError]=useState("");
  const busy=lookup.isPending||requestLink.isPending;
  function clear(){
    generation.current++;lookup.reset();requestLink.reset();setInvitation(null);setLinkError("");setFeedback("");setConfirmed(false);
  }
  function close(){clear();setPhone("");setOpen(false);}
  async function copy(value:string,kind:"name"|"link"="name"){
    const request=generation.current;
    try{await navigator.clipboard.writeText(value);if(request===generation.current)setFeedback(kind==="link"?"Link copiado. Envie somente ao titular, em conversa privada.":"Nome copiado. Cole na edição do contato no WhatsApp.");}
    catch{if(request===generation.current)setFeedback("Não foi possível copiar automaticamente. Selecione o nome e copie manualmente.");}
  }
  const match=lookup.data?.status==="matched"?lookup.data:null;
  async function requestAuthorization(){
    if(!linkTarget||!match||!confirmed||busy)return;
    if(!window.confirm("Você verificou que este telefone pertence à pessoa observada nesta referência? O vínculo só será liberado quando o titular autorizar na conta H2. Nenhuma mensagem será enviada automaticamente."))return;
    const request=++generation.current;
    setInvitation(null);setLinkError("");setFeedback("");
    try{
      const response=await requestLink.mutateAsync({...linkTarget,label,confirmedPhone:match.phone,
        expectedCustomerNumber:match.customerNumber,attested:true});
      if(request!==generation.current)return;
      if(response.status==="requested"){
        setInvitation({url:window.location.origin+"/confirmar-vinculo-monitor#"+response.token,expiresAt:response.expiresAt});
      }else{
        setLinkError(requestErrors[response.status]??"Não foi possível iniciar o vínculo para esta referência.");
      }
      onRefresh();
    }catch{if(request===generation.current)setLinkError("Não foi possível gerar o link. Tente novamente.");}
  }
  return <div className="min-w-0 space-y-2">
    <button type="button" aria-expanded={open} onClick={()=>open?close():setOpen(true)}
      className="inline-flex items-center gap-2 rounded-lg border border-cyan-400/40 bg-cyan-400/10 px-3 py-2 text-xs font-bold text-cyan-200">
      <ContactRound className="h-4 w-4 shrink-0"/>{open?"Fechar correção":pendingLink?"Autorização pendente · Ver opções":"Corrigir nome na agenda"}
    </button>
    {open&&<section aria-label="Corrigir nome na agenda" className="space-y-3 rounded-xl border border-cyan-400/25 bg-slate-950/50 p-3 text-xs text-slate-200">
      <p className="font-bold text-white">Nome atual: <span className="break-words">{label}</span></p>
      <p>Abra os dados desse contato no WhatsApp e confira o telefone real. Digite-o abaixo para localizar o cadastro pelo número, nunca pelo apelido.</p>
      <label className="block space-y-1"><span className="font-semibold">Telefone conferido no WhatsApp</span>
        <input type="tel" inputMode="tel" autoComplete="off" maxLength={32} value={phone}
          disabled={busy} onChange={e=>{clear();setPhone(e.target.value);}}
          placeholder="DDD + telefone" className="w-full rounded-lg border border-slate-600 bg-slate-900 px-3 py-2 text-sm text-white"/>
      </label>
      <label className="flex items-start gap-2"><input type="checkbox" checked={confirmed} disabled={busy}
        onChange={e=>{clear();setConfirmed(e.target.checked);}} className="mt-0.5"/>
        <span>Conferi que esse é o telefone do contato que desejo corrigir.</span></label>
      <button type="button" disabled={!confirmed||phone.trim().length<10||busy}
        onClick={()=>{setFeedback("");lookup.mutate({phone,confirmedContactPhone:true});}}
        className="inline-flex items-center gap-1 rounded-lg bg-cyan-700 px-3 py-2 font-bold text-white disabled:opacity-40">
        <Search className="h-4 w-4"/>{lookup.isPending?"Consultando…":"Buscar nome oficial"}</button>
      {lookup.isError&&<p role="alert" className="text-amber-200">{lookup.error.message}</p>}
      {lookup.data&&lookup.data.status!=="matched"&&<p role="alert" className="text-amber-200">{errors[lookup.data.status]}</p>}
      {match&&<div className="space-y-3 rounded-lg border border-emerald-400/30 bg-emerald-500/5 p-3">
        <p className="font-bold text-emerald-200">Cadastro localizado pelo telefone informado</p>
        <p>{match.phone} · Cadastro #{match.customerNumber}</p>
        <label className="block space-y-1"><span>Nome oficial para salvar na agenda</span>
          <input readOnly value={match.contactName} onFocus={e=>e.currentTarget.select()}
            className="w-full rounded-lg border border-emerald-400/30 bg-slate-950 px-3 py-2 text-sm font-bold text-white"/></label>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={()=>void copy(match.contactName)} className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/40 px-3 py-2 font-bold text-emerald-200"><Copy className="h-4 w-4"/> Copiar nome oficial</button>
          <a href={"https://wa.me/55"+match.phone} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded-lg border border-cyan-400/40 px-3 py-2 font-bold text-cyan-200"><ExternalLink className="h-4 w-4"/> Abrir contato no WhatsApp</a>
        </div>
        <p>Confira os dados do contato, escolha Editar, substitua o nome pelo texto acima e salve no aparelho que monitora o grupo. Se o contato ainda não estiver salvo, adicione-o pelo número conferido.</p>
        {linkTarget&&<div className="space-y-2 rounded-lg border border-cyan-400/30 bg-cyan-400/5 p-3">
          <p className="text-sm font-bold text-cyan-200">Vincular esta referência ao cadastro #{match.customerNumber}</p>
          <p>Não precisa esperar outra mensagem no grupo. Solicite a autorização do titular para associar esta referência ao cadastro sem alterar as contagens.</p>
          {pendingLink&&!invitation&&<p className="text-amber-200">Já existe uma solicitação pendente. Gerar outra invalida o link anterior.</p>}
          <button type="button" disabled={busy} onClick={()=>void requestAuthorization()} className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-3 py-2 font-bold text-white disabled:opacity-40"><Link2 className="h-4 w-4"/>{requestLink.isPending?"Gerando autorização…":invitation||pendingLink?"Gerar novo link de autorização":"Solicitar vínculo agora"}</button>
          {linkError&&<p role="alert" className="text-amber-200">{linkError}</p>}
          {invitation&&<div className="space-y-2 rounded-lg border border-amber-400/30 p-3">
            <p className="font-bold text-amber-200">Aguardando autorização do titular</p>
            <p>Envie o link abaixo ao cliente em conversa privada. Ele deve entrar na própria conta H2 e autorizar a referência observada. O link expira às {new Date(invitation.expiresAt).toLocaleTimeString("pt-BR",{timeZone:"America/Sao_Paulo",hour:"2-digit",minute:"2-digit"})}.</p>
            <input aria-label="Link privado de autorização" readOnly value={invitation.url} onFocus={e=>e.currentTarget.select()} className="w-full rounded-lg border border-slate-600 bg-slate-950 px-2 py-2 text-xs"/>
            <button type="button" onClick={()=>void copy(invitation.url,"link")} className="inline-flex items-center gap-1 rounded-lg border border-cyan-400/40 px-3 py-2 font-bold text-cyan-200"><Copy className="h-4 w-4"/> Copiar link de autorização</button>
            <button type="button" onClick={onRefresh} className="ml-2 text-cyan-200 underline">Atualizar Monitor</button>
          </div>}
        </div>}
        <p className="text-slate-400">O site não altera a agenda sozinho nem envia mensagens. O nome salvo no aparelho pode aparecer em notificações futuras. O vínculo autorizado não renomeia nem funde o histórico.</p>
      </div>}
      {feedback&&<p role="status" className="text-cyan-200">{feedback}</p>}
    </section>}
  </div>;
}
