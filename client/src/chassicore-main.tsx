import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { ChassiCorePage, AdminChassiCorePage } from "./pages/ChassiCore";
import { isChassiCoreAdminPath, isChassiCoreCustomerPath } from "@shared/chassiCoreRoute";
import "./chassicore.css";

type View={kind:"checking"|"ready"|"error"|"maintenance";title?:string;message?:string};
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
        const response=await fetch(admin?"/api/chassicore/admin/access":"/api/chassicore/access",{cache:"no-store",credentials:"same-origin",signal:AbortSignal.any([controller.signal,AbortSignal.timeout(12000)])});
        if(controller.signal.aborted)return;
        if(admin&&(response.status===401||response.status===403)){window.location.replace("/admin/login");return;}
        if(!admin&&response.status===403){
          const body=await response.json().catch(()=>null);
          if(body?.error==="SITE_RESTRICTED"){window.location.replace("/site-access?next="+encodeURIComponent(window.location.pathname+window.location.search));return;}
          throw Error("Acesso indisponível");
        }
        if(!response.ok)throw Error("Falha de acesso");
        const data=await response.json();
        if(controller.signal.aborted)return;
        if(admin?data.authorized!==true:typeof data.maintenance!=="boolean")throw Error("Resposta inválida");
        setView(!admin&&data.maintenance?{kind:"maintenance",title:data.title,message:data.message}:{kind:"ready"});
      }catch{if(!controller.signal.aborted)setView({kind:"error"});}
      finally{pending=false;}
    }
    void verify();
    const timer=setInterval(verify,30000);
    window.addEventListener("focus",verify);
    return()=>{controller.abort();clearInterval(timer);window.removeEventListener("focus",verify);};
  },[retry]);
  if(view.kind==="ready")return admin?<AdminChassiCorePage/>:<ChassiCorePage/>;
  return <main className="flex min-h-screen items-center justify-center p-6"><section className="w-full max-w-md space-y-3 rounded-xl border border-white/15 bg-[#151515] p-6 text-center"><h1 className="text-xl font-bold">CHASSICORE</h1><p>{view.kind==="checking"?"Verificando acesso...":view.kind==="maintenance"?view.title:"Não foi possível confirmar o acesso."}</p>{view.kind==="maintenance"&&<p className="text-sm text-white/70">{view.message}</p>}{view.kind==="error"&&<button className="rounded-lg bg-[#8B0000] px-4 py-3" onClick={()=>{setView({kind:"checking"});setRetry(v=>v+1);}}>Tentar novamente</button>}</section></main>;
}
const root=document.getElementById("chassicore-app");
if(!root)throw Error("ChassiCore mount missing");
createRoot(root).render(admin||customer?<Gate/>:<main className="p-6"><h1>ChassiCore</h1><a href="/chassicore">Abrir ChassiCore</a></main>);
