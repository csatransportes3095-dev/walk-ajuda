import React,{useState} from "react";
import {createRoot} from "react-dom/client";
import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {httpLink} from "@trpc/client";
import superjson from "superjson";
import {Toaster} from "sonner";
import {trpc} from "@/lib/trpc";
import {LoanPixDialog} from "@/components/LoanPixDialog";
import "./visual.css";

const queryClient=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}});
const client=trpc.createClient({links:[httpLink({url:window.location.origin+"/mock-trpc",transformer:superjson})]});
function Harness(){
  const [open,setOpen]=useState(true);
  const [confirmed,setConfirmed]=useState(0);
  return <main className="mx-auto max-w-lg space-y-4 p-4">
    <h1 className="text-xl font-bold">Empréstimos — simulação visual</h1>
    <p>Dados fictícios. Este ambiente não emite PIX real.</p>
    <p data-testid="refresh-count">{confirmed}</p>
    <button onClick={()=>setOpen(true)}>Abrir PIX simulado</button>
    {open&&<LoanPixDialog token="visual-test-token" installmentId={1} installmentNumber={1}
      onClose={()=>setOpen(false)} onSettled={()=>setConfirmed(n=>n+1)}/>}
    <Toaster/>
  </main>;
}
createRoot(document.getElementById("root")!).render(<trpc.Provider client={client} queryClient={queryClient}>
  <QueryClientProvider client={queryClient}><Harness/></QueryClientProvider>
</trpc.Provider>);
