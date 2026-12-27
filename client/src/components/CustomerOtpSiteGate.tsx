import { useEffect, useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import { beginCustomerActivityRenewal, finishCustomerActivityRenewal, type CustomerActivityRenewal } from "@/lib/customerSessionActivity";
import { useLocation } from "wouter";
import { CustomerOtpLogin, type CustomerOtpResult } from "./CustomerOtpLogin";

export function CustomerOtpSiteGate({ children }: { children: React.ReactNode }) {
  const [token, setToken] = useState(() => localStorage.getItem("cp_token") || "");
  const [confirmedToken,setConfirmedToken] = useState("");
  const [, navigate] = useLocation();
  const lastActivityCheck=useRef<CustomerActivityRenewal|null>(null);
  const utils=trpc.useUtils();
  const session = trpc.customerPassword.checkSession.useQuery(
    { token, renew: false },
    { enabled: !!token, retry: 1, refetchOnWindowFocus: true, staleTime: 0 },
  );
  const route = trpc.spreadsheet.checkRouteAccess.useQuery(
    { token, route: "site" },
    { enabled: !!token && session.data?.valid === true, retry: 1 },
  );

  useEffect(() => {
    // Same-origin tabs and browser back/forward use the current credential.
    const sync = () => {
      const current=localStorage.getItem("cp_token")||"";
      setToken(previous=>previous===current?previous:current);
      setConfirmedToken(previous=>previous===current?previous:"");
    };
    const onStorage=(event:StorageEvent)=>{if(event.key==="cp_token"||event.key===null)sync();};
    window.addEventListener("storage",onStorage);
    window.addEventListener("pageshow",sync);
    window.addEventListener("focus",sync);
    return ()=>{
      window.removeEventListener("storage",onStorage);
      window.removeEventListener("pageshow",sync);
      window.removeEventListener("focus",sync);
    };
  }, []);

  useEffect(() => {
    if (!session.data || session.data.valid !== false) return;
    // A delayed invalid response for an old token cannot erase a newer login.
    const current=localStorage.getItem("cp_token")||"";
    if(current!==token){setConfirmedToken("");setToken(current);return;}
    localStorage.removeItem("cp_token");
    localStorage.removeItem("walk_client_phone");
    setConfirmedToken("");
    setToken("");
  }, [session.data,token]);

  // A valid OTP session is the only source for the phone passed to the site.
  // Do not mount Home.tsx until its legacy read-only phone hint is synchronized.
  useEffect(() => {
    if (!session.data?.valid || !session.data.phone || !token || localStorage.getItem("cp_token")!==token) return;
    localStorage.setItem("walk_client_phone",session.data.phone);
    setConfirmedToken(token);
  }, [session.data,token]);

  useEffect(() => {
    if (!session.data?.valid || !session.data.profileUpdateRequired || localStorage.getItem("cp_token")!==token) return;
    localStorage.setItem("customer_update_token", token);
    localStorage.setItem("customer_update_phone_hint", session.data.phone);
    if (window.location.pathname === "/bot") sessionStorage.setItem("h2_customer_return_to", "/bot");
    if (window.location.pathname !== "/atualizarcadastro") navigate("/atualizarcadastro");
  }, [session.data, token, navigate]);

  // Renew through the existing checkSession only on actual visible
  // interaction, throttled to one request per five minutes.
  useEffect(()=>{
    if(!token||session.data?.valid!==true||confirmedToken!==token)return;
    const onActivity=(event:Event)=>{
      if(!event.isTrusted||document.visibilityState!=="visible"||localStorage.getItem("cp_token")!==token)return;
      const attempt=beginCustomerActivityRenewal(lastActivityCheck.current,token,Date.now());
      if(!attempt)return;
      lastActivityCheck.current=attempt;
      // Use a separate query key for explicit renewal; focus, mount, retry
      // and reconnect of the passive query remain read-only.
      void utils.customerPassword.checkSession.fetch({token,renew:true},{staleTime:0})
        .then(result=>{
          lastActivityCheck.current=finishCustomerActivityRenewal(lastActivityCheck.current,attempt,result.valid===true,Date.now());
          if(localStorage.getItem("cp_token")===token)void session.refetch();
        })
        .catch(()=>{
          // Retry on subsequent trusted activity after a short backoff,
          // not the full success cooldown. Never clear the customer here.
          lastActivityCheck.current=finishCustomerActivityRenewal(lastActivityCheck.current,attempt,false,Date.now());
        });
    };
    window.addEventListener("pointerdown",onActivity,{passive:true});
    window.addEventListener("keydown",onActivity);
    return ()=>{
      window.removeEventListener("pointerdown",onActivity);
      window.removeEventListener("keydown",onActivity);
    };
  },[token,confirmedToken,session.data?.valid,session.refetch,utils]);

  async function authenticated(value: CustomerOtpResult) {
    localStorage.setItem("walk_client_phone",value.phone);
    setConfirmedToken("");
    setToken(value.token);
    if (value.profileUpdateRequired) {
      if (window.location.pathname === "/bot") sessionStorage.setItem("h2_customer_return_to", "/bot");
      localStorage.setItem("customer_update_token", value.token);
      localStorage.setItem("customer_update_phone_hint", value.phone);
      navigate("/atualizarcadastro");
    }
  }

  if (!token || session.data?.valid === false) {
    return <CustomerOtpLogin title="H2 COLOMBIANO 🇨🇴" onAuthenticated={authenticated}
      onRegister={() => navigate("/cadastro")} />;
  }

  if (session.isError || route.isError) {
    return <div className="min-h-screen flex flex-col items-center justify-center gap-4 bg-slate-950 text-white p-6">
      <p>Não foi possível verificar seu acesso com segurança.</p>
      <button className="rounded-lg bg-cyan-500 px-5 py-3 font-bold text-black"
        onClick={() => { void session.refetch(); void route.refetch(); }}>Tentar novamente</button>
    </div>;
  }
  if (!session.data?.valid || confirmedToken!==token || route.isLoading || session.isLoading || (session.data.profileUpdateRequired)) {
    return <div className="min-h-screen flex items-center justify-center bg-slate-950 text-white">
      Verificando sua autorização...
    </div>;
  }
  if (route.data?.allowed !== true) {
    return <div className="min-h-screen flex flex-col items-center justify-center gap-4 bg-slate-950 text-center text-white p-6">
      <p className="text-lg font-semibold">Sua conta não está autorizada para esta área.</p>
      <p>Confira suas permissões com o atendimento.</p>
      <a href="https://h2colombiano.com/" className="flex min-h-11 w-full max-w-sm items-center justify-center rounded-xl border border-cyan-400/40 bg-cyan-400/10 px-4 py-3 text-sm font-bold text-cyan-200 transition-colors hover:bg-cyan-400/20">
        ← VOLTAR AO SITE
      </a>
    </div>;
  }
  return <>{children}</>;
}
