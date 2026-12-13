import React, { Component, useEffect, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { ChassiCorePage, AdminChassiCorePage } from "./pages/ChassiCore";
import { isChassiCoreAdminPath, isChassiCoreCustomerPath } from "@shared/chassiCoreRoute";
import "./chassicore.css";

type View={kind:"checking"|"ready"|"error"|"maintenance";title?:string;message?:string};
class BootBoundary extends Component<{children:ReactNode},{failed:boolean}>{
  state={failed:false};
  static getDerivedStateFromError(){return {failed:true};}
  componentDidCatch(error:Error){console.error("[ChassiCore] Render failure:",error.message);}
  render(){
    if(!this.state.failed)return this.props.children;
    return <main data-chassicore-boot="render-error" className="flex min-h-screen items-center justify-center p-6"><section className="max-w-md space-y-3 rounded-xl border border-white/15 bg-[#151515] p-6 text-center"><h1 className="text-xl font-bold">CHASSICORE</h1><p role="alert">Não foi possível iniciar a página.</p><button className="rounded-lg bg-[#8B0000] px-4 py-3" onClick={()=>window.location.reload()}>Recarregar</button></section></main>;
  }
}
const admin=isChassiCoreAdminPath(window.location.pathname);
const customer=isChassiCoreCustomerPath(window.location.pathname);
function Gate(){
  const [view,setView]=useState<View>({kind:"checking"});
  const [retry,setRetry]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    let pending=false;
    async function verify(){
      if(pending||controller.signal.aborted)return;
      pending=true;
      try{
        const signal=new AbortController();
        const cancel=()=>signal.abort();
        const timeout=setTimeout(cancel,12000);
        controller.signal.addEventListener("abort",cancel,{once:true});
        let response:Response;
        try{response=await fetch(admin?"/api/chassicore/admin/access":"/api/chassicore/access",{cache:"no-store",credentials:"same-origin",signal:signal.signal});}
        finally{clearTimeout(timeout);controller.signal.removeEventListener("abort",cancel);}
        if(controller.signal.aborted)return;
        if(admin&&(response.status===401||response.status===403)){window.location.replace("/admin/login");return;}
        if(!admin&&response.status===403){
          const body=await response.json().catch(()=>null);
          if(body?.error==="SITE_RESTRICTED"){window.location.replace("/site-access?next="+encodeURIComponent(window.location.pathname+window.location.search));return;}
          throw Error("Acesso indisponível");
        }
        if(!response.ok)throw Error("Falha de acesso: HTTP "+response.status);
        if(!(response.headers.get("content-type")||"").includes("application/json"))throw Error("Resposta de acesso não é JSON");
        const data=await response.json();
        if(controller.signal.aborted)return;
        if(admin?data.authorized!==true:typeof data.maintenance!=="boolean")throw Error("Resposta inválida");
        setView(!admin&&data.maintenance?{kind:"maintenance",title:data.title,message:data.message}:{kind:"ready"});
      }catch(error){if(!controller.signal.aborted){console.error("[ChassiCore] Access check failed:",error instanceof Error?error.message:"Erro inesperado");setView({kind:"error"});}}
      finally{pending=false;}
    }
    void verify();
    const timer=setInterval(verify,30000);
    window.addEventListener("focus",verify);
    return()=>{controller.abort();clearInterval(timer);window.removeEventListener("focus",verify);};
  },[retry]);
  if(view.kind==="ready")return admin?<AdminChassiCorePage/>:<ChassiCorePage/>;
  return <main data-chassicore-boot={view.kind} className="flex min-h-screen items-center justify-center p-6"><section className="w-full max-w-md space-y-3 rounded-xl border border-white/15 bg-[#151515] p-6 text-center"><h1 className="text-xl font-bold">CHASSICORE</h1><p>{view.kind==="checking"?"Verificando acesso...":view.kind==="maintenance"?view.title:"Não foi possível confirmar o acesso."}</p>{view.kind==="maintenance"&&<p className="text-sm text-white/70">{view.message}</p>}{view.kind==="error"&&<button className="rounded-lg bg-[#8B0000] px-4 py-3" onClick={()=>{setView({kind:"checking"});setRetry(v=>v+1);}}>Tentar novamente</button>}</section></main>;
}
const root=document.getElementById("chassicore-app");
if(!root)throw Error("ChassiCore mount missing");
createRoot(root).render(<BootBoundary>{admin||customer?<Gate/>:<main data-chassicore-boot="invalid-route" className="p-6"><h1>ChassiCore</h1><a href="/chassicore">Abrir ChassiCore</a></main>}</BootBoundary>);
