import { useEffect, useState } from "react";
import { trpc } from "@/lib/trpc";
import { Clock3, ShieldCheck } from "lucide-react";

const WAIT_KEY="h2_registration_wait_token";
const LEGACY_KEYS=["cp_token","walk_client_phone","walk_access_granted","walk_access_code","walk_access_type","walk_access_expires","customer_update_token","customer_update_phone_hint"];
export function persistRegistrationWait(token:string) {
  // No pending credential is ever passed into protected client modules.
  localStorage.setItem(WAIT_KEY,token);
  for (const key of LEGACY_KEYS) localStorage.removeItem(key);
}

export function useCustomerRegistrationWait(enabled:boolean) {
  const [token,setToken]=useState(()=>localStorage.getItem(WAIT_KEY)||"");
  useEffect(()=>{
    const sync=()=>setToken(localStorage.getItem(WAIT_KEY)||"");
    sync();
    window.addEventListener("storage",sync);
    return ()=>window.removeEventListener("storage",sync);
  },[]);
  const status=trpc.customerPassword.checkRegistrationWait.useQuery({token},{
    enabled:enabled&&!!token,staleTime:0,retry:1,
    refetchInterval:5000,refetchIntervalInBackground:false,refetchOnWindowFocus:true
  });
  const logout=trpc.customerPassword.logout.useMutation();
  useEffect(()=>{
    if (!enabled || !token || localStorage.getItem(WAIT_KEY)!==token || status.isError) return;
    if (status.data?.status==="approved") {
      localStorage.setItem("cp_token",token);
      localStorage.setItem("walk_client_phone",status.data.phone);
      localStorage.removeItem(WAIT_KEY);
      window.location.replace(status.data.profileUpdateRequired ? "/atualizarcadastro" : window.location.href);
    } else if(status.data?.status==="invalid") {
      localStorage.removeItem(WAIT_KEY);
      window.location.replace("/login");
    }
  },[enabled,token,status.data,status.isError]);
  if (!enabled || !token) return null;
  const leave=async()=>{
    try {
      await logout.mutateAsync({token});
      if(localStorage.getItem(WAIT_KEY)===token) localStorage.removeItem(WAIT_KEY);
      window.location.replace("/login");
    } catch { /* Keep the credential until logout is confirmed. */ }
  };
  return <main className="min-h-screen flex items-center justify-center bg-[#050b1b] p-5 text-white">
    <section className="w-full max-w-md space-y-5 rounded-3xl border border-amber-400/40 bg-slate-950 p-7 text-center">
      <ShieldCheck className="mx-auto h-12 w-12 text-emerald-400" aria-hidden="true"/>
      <p className="font-bold text-emerald-400">IDENTIDADE CONFIRMADA</p>
      <Clock3 className="mx-auto h-12 w-12 text-amber-400" aria-hidden="true"/>
      <h1 className="text-2xl font-black text-amber-300" role="status">{status.data?.status==="approved"?"CADASTRO APROVADO!":"CADASTRO EM ANÁLISE"}</h1>
      <p>Seu cadastro está aguardando aprovação do administrador. Assim que for liberado, o acesso será aberto automaticamente.</p>
      <p className="text-sm text-slate-300">Você não precisa solicitar outro código enquanto sua sessão estiver válida. O prazo definido pelo ADM continua valendo.</p>
      {status.isError?<div className="space-y-2"><p className="text-amber-300">Não foi possível consultar a aprovação. Sua sessão foi preservada.</p><button type="button" className="underline" onClick={()=>void status.refetch()}>Tentar novamente</button></div>:<p className="text-sm text-amber-300 animate-pulse">Verificando liberação automaticamente...</p>}
      <button type="button" disabled={logout.isPending} className="rounded-xl border border-slate-600 px-5 py-3 text-sm" onClick={()=>void leave()}>Sair da conta</button>
      {logout.isError&&<p className="text-sm text-red-300">Não foi possível sair. Tente novamente.</p>}
    </section>
  </main>;
}
