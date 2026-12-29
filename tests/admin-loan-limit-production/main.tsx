import React, {useState} from "react";
import {createRoot} from "react-dom/client";
import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {httpLink} from "@trpc/client";
import superjson from "superjson";
import {trpc} from "@/lib/trpc";
import {ClientsTab, AdminLoansNavigation} from "@/pages/AdminLoans";
import {Toaster} from "sonner";
import "@loan/production.css";
const qc=new QueryClient({defaultOptions:{queries:{retry:false,refetchOnWindowFocus:false},mutations:{retry:false}}});
const client=trpc.createClient({links:[httpLink({url:window.location.origin+"/mock-trpc",transformer:superjson})]});
function Fixture(){ const [tab,setTab]=useState<Parameters<typeof AdminLoansNavigation>[0]["tab"]>("clients"); return <main className="max-w-6xl mx-auto px-4 py-4"><AdminLoansNavigation tab={tab} onTabChange={setTab}/><ClientsTab/><Toaster/></main>; }
createRoot(document.getElementById("root")!).render(<trpc.Provider client={client} queryClient={qc}><QueryClientProvider client={qc}><Fixture/></QueryClientProvider></trpc.Provider>);
