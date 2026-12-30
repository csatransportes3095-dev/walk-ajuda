import React from "react";
import {createRoot} from "react-dom/client";
import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {httpLink} from "@trpc/client";
import superjson from "superjson";
import {trpc} from "@/lib/trpc";
import {QuestionFlowEditor} from "@/pages/AdminProducts";
import {Toaster} from "sonner";
import "@studio/production.css";
const qc=new QueryClient({defaultOptions:{queries:{retry:false,refetchOnWindowFocus:false},mutations:{retry:false}}});
const client=trpc.createClient({links:[httpLink({url:window.location.origin+"/mock-trpc",transformer:superjson})]});
const q=(id:number,question:string,sortOrder:number,fieldType:string,options:string|null,parentQuestionId:number|null=null,triggerOption:string|null=null)=>({id,productId:10,optionId:20,question,sortOrder,fieldType,options,parentQuestionId,triggerOption,isRequired:1,helpText:null,audioMinDurationSeconds:1,audioMaxDurationSeconds:120,allowAudioRerecord:1,allowAudioFileUpload:1,questionPresentation:"text" as const,questionAudioUrl:null,questionAudioStorageKey:null,showQuestionTextWithAudio:0});
const rows=[q(1,"Pergunta inicial",0,"select",JSON.stringify([{label:"SIM",color:"#22c55e",blocking:false,custom:{keep:1}},{label:"NÃO",color:"#ef4444",blocking:false}])),q(2,"Detalhes adicionais",1,"select","A, B",1,"SIM"),q(3,"Destino compartilhado",2,"text",null),q(4,"Pergunta final",3,"select",JSON.stringify([{label:"OK"},{label:"BLOQUEAR",blocking:true}]))];
function Fixture(){return <QuestionFlowEditor question={rows[0]} questions={rows} save={async(id,options)=>{await client.productQuestions.update.mutate({id,options});}}/>;}
createRoot(document.getElementById("root")!).render(<trpc.Provider client={client} queryClient={qc}><QueryClientProvider client={qc}><Fixture/><Toaster/></QueryClientProvider></trpc.Provider>);
