import { useRef,useState } from "react";
import { ContactRound,Copy,ExternalLink,Search } from "lucide-react";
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

export default function H2MonitorContactNameCorrection({label}:{label:string}){
  const [open,setOpen]=useState(false);
  const [phone,setPhone]=useState("");
  const [confirmed,setConfirmed]=useState(false);
  const [feedback,setFeedback]=useState("");
  const generation=useRef(0);
  const lookup=trpc.h2AutoAdmin.prepareContactName.useMutation();
  function clear(){
    generation.current++;lookup.reset();setFeedback("");setConfirmed(false);
  }
  function close(){clear();setPhone("");setOpen(false);}
  async function copy(value:string){
    const request=generation.current;
    try{await navigator.clipboard.writeText(value);if(request===generation.current)setFeedback("Nome copiado. Cole na edição do contato no WhatsApp.");}
    catch{if(request===generation.current)setFeedback("Não foi possível copiar automaticamente. Selecione o nome e copie manualmente.");}
  }
  const match=lookup.data?.status==="matched"?lookup.data:null;
  return <div className="min-w-0 space-y-2">
    <button type="button" aria-expanded={open} onClick={()=>open?close():setOpen(true)}
      className="inline-flex items-center gap-2 rounded-lg border border-cyan-400/40 bg-cyan-400/10 px-3 py-2 text-xs font-bold text-cyan-200">
      <ContactRound className="h-4 w-4 shrink-0"/>{open?"Fechar correção":"Corrigir nome na agenda"}
    </button>
    {open&&<section aria-label="Corrigir nome na agenda" className="space-y-3 rounded-xl border border-cyan-400/25 bg-slate-950/50 p-3 text-xs text-slate-200">
      <p className="font-bold text-white">Nome atual: <span className="break-words">{label}</span></p>
      <p>Abra os dados desse contato no WhatsApp e confira o telefone real. Digite-o abaixo para localizar o cadastro pelo número, nunca pelo apelido.</p>
      <label className="block space-y-1"><span className="font-semibold">Telefone conferido no WhatsApp</span>
        <input type="tel" inputMode="tel" autoComplete="off" maxLength={32} value={phone}
          disabled={lookup.isPending} onChange={e=>{clear();setPhone(e.target.value);}}
          placeholder="DDD + telefone" className="w-full rounded-lg border border-slate-600 bg-slate-900 px-3 py-2 text-sm text-white"/>
      </label>
      <label className="flex items-start gap-2"><input type="checkbox" checked={confirmed} disabled={lookup.isPending}
        onChange={e=>{clear();setConfirmed(e.target.checked);}} className="mt-0.5"/>
        <span>Conferi que esse é o telefone do contato que desejo corrigir.</span></label>
      <button type="button" disabled={!confirmed||phone.trim().length<10||lookup.isPending}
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
        <p className="text-slate-400">O site não altera a agenda sozinho nem envia mensagens. O Monitor depende de novas notificações e sincronização. O histórico anterior e as regras de autorização permanecem intactos.</p>
      </div>}
      {feedback&&<p role="status" className="text-cyan-200">{feedback}</p>}
    </section>}
  </div>;
}
