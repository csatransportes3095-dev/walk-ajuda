import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Clock3, LogOut } from "lucide-react";
import { trpc } from "@/lib/trpc";

const KEY = "h2_customer_registration_waiting";
const CHANGE = "h2-customer-registration-waiting";
const POLL_MS = 5000;
type Pending = {token:string;returnTo:string};
function safeReturn(raw:string):string {
  try {
    if (!raw.startsWith("/") || raw.startsWith("//")) return "/login";
    const url=new URL(raw,window.location.origin);
    if (url.origin!==window.location.origin) return "/login";
    const p=url.pathname.toLowerCase();
    if (["/","/login","/bot","/gastos","/emprestimo","/acompanhar","/foto","/vip","/indicacoes","/sorteio","/atualizarcadastro","/jacare","/jacaré","/cartoes"].includes(p)
      || p.startsWith("/cartoes/") || /^\/r\/[a-z0-9_-]+$/i.test(p)) return url.pathname+url.search+url.hash;
  } catch {}
  return "/login";
}
function readPending():Pending|null {
  try {
    const value=JSON.parse(localStorage.getItem(KEY)||"null");
    return value && /^h2otp_[0-9a-f]{64}$/.test(value.token) ? {token:value.token,returnTo:safeReturn(String(value.returnTo||""))}:null;
  } catch {return null;}
}
export function beginPendingCustomerRegistration(token:string, returnTo?:string) {
  if (!/^h2otp_[0-9a-f]{64}$/.test(token)) throw new Error("Não foi possível confirmar a sessão.");
  const target=safeReturn(returnTo || window.location.pathname+window.location.search+window.location.hash);
  // Never expose the pending credential to clients of the existing protected APIs.
  for (const key of ["cp_token","walk_client_phone","walk_access_granted","walk_access_code","walk_access_type","walk_access_expires","customer_update_token","customer_update_phone_hint"])
    localStorage.removeItem(key);
  localStorage.setItem(KEY,JSON.stringify({token,returnTo:target}));
  window.dispatchEvent(new Event(CHANGE));
}
export function usePendingCustomerRegistration() {
  const [pending,setPending]=useState(readPending);
  useEffect(()=>{
    const sync=()=>{const next=readPending();setPending(old=>old?.token===next?.token&&old?.returnTo===next?.returnTo?old:next);};
    sync();
    window.addEventListener("storage",sync);
    window.addEventListener(CHANGE,sync);
    window.addEventListener("focus",sync);
    return ()=>{window.removeEventListener("storage",sync);window.removeEventListener(CHANGE,sync);window.removeEventListener("focus",sync);};
  },[]);
  return pending;
}
export function CustomerRegistrationWaitingGate({pending}:{pending:Pending}) {
  const check=trpc.customerPassword.registrationSessionStatus.useMutation();
  const logout=trpc.customerPassword.logout.useMutation();
  const checkRef=useRef(check.mutateAsync);checkRef.current=check.mutateAsync;
  const [state,setState]=useState<"checking"|"pending"|"approved"|"invalid"|"error">("checking");
  const [expires,setExpires]=useState<number|null>(null);
  const [leaving,setLeaving]=useState(false);
  const stopping=useRef(false);
  useEffect(()=>{
    let alive=true,busy=false,timer:number|undefined;
    const poll=async()=>{
      if(!alive||busy||stopping.current)return;
      busy=true;
      try{
        const result=await checkRef.current({token:pending.token});
        if(!alive||stopping.current||readPending()?.token!==pending.token)return;
        if(result.status==="invalid"){setState("invalid");return;}
        if(result.status==="approved"){
          setState("approved");
          localStorage.setItem("cp_token",pending.token);
          localStorage.setItem("walk_client_phone",result.phone);
          const target=safeReturn(pending.returnTo);
          if(result.profileUpdateRequired||target==="/atualizarcadastro"){
            localStorage.setItem("customer_update_token",pending.token);
            localStorage.setItem("customer_update_phone_hint",result.phone);
            if(target!=="/atualizarcadastro")sessionStorage.setItem("h2_customer_return_to",target);
          }
          localStorage.removeItem(KEY);
          window.location.replace(result.profileUpdateRequired?"/atualizarcadastro":target);
          return;
        }
        setExpires(result.expiresAtMs);setState("pending");
      }catch{if(alive&&!stopping.current)setState("error");}
      finally{busy=false;}
      if(alive&&!stopping.current)timer=window.setTimeout(poll,POLL_MS);
    };
    const focus=()=>{if(document.visibilityState==="visible"){window.clearTimeout(timer);void poll();}};
    void poll();
    window.addEventListener("focus",focus);document.addEventListener("visibilitychange",focus);
    return()=>{alive=false;window.clearTimeout(timer);window.removeEventListener("focus",focus);document.removeEventListener("visibilitychange",focus);};
  },[pending.token,pending.returnTo]);
  async function exit(){
    if(leaving)return;
    setLeaving(true);stopping.current=true;
    try{
      await logout.mutateAsync({token:pending.token});
      if(readPending()?.token===pending.token)localStorage.removeItem(KEY);
      window.location.replace("/login");
    }catch{stopping.current=false;setLeaving(false);setState("error");window.location.reload();}
  }
  return <main className="min-h-screen bg-slate-950 px-5 py-12 flex items-center justify-center text-white">
    <section className="w-full max-w-md rounded-3xl border border-white/10 bg-slate-900 p-6 text-center space-y-5" aria-live="polite">
      <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-400"/>
      <p className="font-black text-emerald-300">E-MAIL / IDENTIDADE CONFIRMADA</p>
      {state==="approved"?<><h1 className="text-2xl font-black text-emerald-300">CADASTRO APROVADO!</h1><p>Liberando seu acesso...</p></>:
       state==="invalid"?<><h1 className="text-2xl font-black text-amber-300">SESSÃO INDISPONÍVEL</h1><p>Sua sessão expirou ou o cadastro não está disponível. Entre novamente ou fale com o atendimento.</p></>:
       <><div className="rounded-2xl border border-amber-400/40 bg-amber-500/10 p-5 space-y-3"><Clock3 className="mx-auto h-12 w-12 text-amber-300"/><h1 className="text-2xl font-black text-amber-300">CADASTRO EM ANÁLISE</h1><p>Seu cadastro está aguardando aprovação do administrador.</p><p className="text-sm text-slate-300">Não precisa solicitar outro código enquanto sua sessão estiver válida. A liberação será automática.</p></div>
       <p className="text-sm text-slate-300">{state==="error"?"Não foi possível consultar agora. Tentaremos novamente.":"Aguardando liberação automática..."}</p>
       {expires!=null&&<p className="text-xs text-slate-400">Sessão válida até {new Date(expires).toLocaleString("pt-BR")}.</p>}</>}
      {state!=="approved"&&<button type="button" disabled={leaving} onClick={()=>void exit()} className="mx-auto flex min-h-11 items-center gap-2 rounded-lg border border-white/20 px-4 font-bold"><LogOut className="h-4 w-4"/>{state==="invalid"?"Voltar ao login":"Sair"}</button>}
    </section>
  </main>;
}
