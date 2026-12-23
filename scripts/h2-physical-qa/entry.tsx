// Test-only entry: never imported by the production app.
import {useState} from "react";
import {createRoot} from "react-dom/client";
import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {httpBatchLink} from "@trpc/client";
import superjson from "superjson";
import {trpc} from "../../client/src/lib/trpc";
import "../../client/src/index.css";
import JacareDemo from "../../client/src/pages/JacareDemo";
const queryClient=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}});
const client=trpc.createClient({links:[httpBatchLink({url:"/api/trpc",transformer:superjson})]});
function QA(){
 const [ready,setReady]=useState(()=>!!localStorage.getItem("cp_token"));
 const [code,setCode]=useState(""),[error,setError]=useState(""),[busy,setBusy]=useState(false);
 async function enter(){
  if(busy||!code.trim())return;
  if(!window.isSecureContext){setError("Use HTTPS confiável ou o endereço loopback do aparelho.");return;}
  setBusy(true);setError("");
  try{
   const r=await fetch("/qa/session",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({code:code.trim()})});
   if(!r.ok)throw Error("Código de teste inválido ou já utilizado.");
   const {token}=await r.json();if(typeof token!=="string")throw Error("Sessão não confirmada.");
   localStorage.setItem("cp_token",token);setCode("");setReady(true);
  }catch(e){setError(e instanceof Error?e.message:"Falha na sessão de teste.");}
  finally{setBusy(false);}
 }
 return <><div style={{padding:8,background:"#263b30",color:"#f5e5b9",textAlign:"center",fontSize:12}}>HOMOLOGAÇÃO LOCAL · CLIENTES SINTÉTICOS · SEM PRODUÇÃO</div>
 {ready?<><JacareDemo/><div style={{textAlign:"center",padding:12}}><button type="button" onClick={()=>{localStorage.removeItem("cp_token");window.location.reload();}}>Encerrar sessão de teste</button></div></>:<main style={{maxWidth:480,margin:"32px auto",padding:16,display:"grid",gap:12}}>
  <h1>H2 Games — entrar para testar</h1><p>Use um código diferente do terminal em cada aparelho. Não informe CPF, e-mail, senha nem dados reais.</p>
  <form onSubmit={e=>{e.preventDefault();void enter();}} style={{display:"grid",gap:12}}>
   <label htmlFor="qa-code">Código individual de teste</label><input id="qa-code" autoComplete="off" value={code} onChange={e=>setCode(e.target.value)} style={{border:"1px solid #888",padding:12}}/>
   <button type="submit" disabled={busy||!code.trim()} style={{minHeight:44,background:"#244b3a",color:"#fff",borderRadius:8}}>Entrar na homologação</button>
  </form>{error&&<p role="alert">{error}</p>}
 </main>}</>;
}
createRoot(document.getElementById("root")!).render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><QA/></QueryClientProvider></trpc.Provider>);
