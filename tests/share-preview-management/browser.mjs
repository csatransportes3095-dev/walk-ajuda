import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { build } from "esbuild";
import path from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PREVIEW_PLAYWRIGHT || "playwright");
const origin = "https://h2colombiano.com";
const ids = ["institutional","tracking","schedule","quote","receipt","video","tutorial","app"];
const profiles = Object.fromEntries(ids.map(id => [id, {id, label: id === "tracking" ? "Acompanhamento" : id === "institutional" ? "Institucional" : id, description:"", title:"Título "+id, summary:"Descrição "+id, imageUrl:"/h2-brand-512.png", imageVersion:"1"}]));
const mutations = [];
const mock = {
  name: "isolated-preview-trpc",
  setup(builder) {
    builder.onResolve({filter:/^@\/lib\/trpc$/}, () => ({path:"mock-trpc",namespace:"fixture"}));
    builder.onResolve({filter:/^@\/components\/ImageCropModal$/}, () => ({path:"mock-crop",namespace:"fixture"}));
    builder.onLoad({filter:/.*/,namespace:"fixture"}, args => args.path==="mock-crop"
      ? {contents:"export function ImageCropModal(){return null;}",loader:"js"}
      : {resolveDir:process.cwd(),loader:"tsx",contents:
        'import {useState,useSyncExternalStore} from "react"; let profiles='+JSON.stringify(profiles)+'; const listeners=new Set(); const subscribe=fn=>{listeners.add(fn);return()=>listeners.delete(fn)}; const get=()=>profiles; function mutation(kind){return {useMutation(options){const [isPending,setPending]=useState(false);return {isPending,async mutate(input){setPending(true);try{const response=await fetch("/api/mock-preview",{method:"POST",body:JSON.stringify({kind,input})});if(!response.ok)throw Error("mock");const updated=await response.json();profiles={...profiles,[updated.id]:updated};listeners.forEach(fn=>fn());await options.onSuccess?.(updated)}catch(error){options.onError?.(error)}finally{setPending(false)}}}}}} export const trpc={useUtils:()=>({sharePreview:{list:{invalidate:async()=>{}}}}),sharePreview:{list:{useQuery:()=>({data:useSyncExternalStore(subscribe,get),isLoading:false,isError:false,refetch:async()=>{}})},update:mutation("update"),useH2Shield:mutation("shield"),removeImage:mutation("remove"),uploadImage:mutation("upload")}};'});
  },
};
const bundle = await build({stdin:{resolveDir:process.cwd(),loader:"tsx",contents:'import React from "react";import {createRoot} from "react-dom/client";import {SharePreviewSettings} from "./client/src/components/SharePreviewSettings";createRoot(document.getElementById("root")).render(<SharePreviewSettings/>);'},alias:{"@":path.resolve("client/src"),"@shared":path.resolve("shared")},plugins:[mock],bundle:true,write:false,platform:"browser",format:"iife",jsx:"automatic",define:{"process.env.NODE_ENV":'"production"'}});
const png = readFileSync("client/public/h2-brand-512.png");
const escape = value=>String(value).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
let mode="ok";
const browser = await chromium.launch({headless:true});
try {
 const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:"block"});
 await page.route("**/*", async route=>{
  const req=route.request(),url=new URL(req.url());
  assert.equal(url.origin,origin,"fixture must never contact another host");
  if(url.pathname==="/admin/settings")return route.fulfill({contentType:"text/html",body:'<!doctype html><html><head></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>'});
  if(url.pathname==="/fixture.js")return route.fulfill({contentType:"application/javascript",body:bundle.outputFiles[0].text});
  if(url.pathname==="/api/mock-preview"){
   const {kind,input}=JSON.parse(req.postData());
   mutations.push({kind,input});
   const profile=profiles[input.profileId];
   if(kind==="update")Object.assign(profile,{title:input.title,summary:input.summary,...(input.imageUrl===undefined?{}:{imageUrl:input.imageUrl,imageVersion:"2"})});
   else if(kind==="remove")Object.assign(profile,{imageUrl:null,imageVersion:"3"});
   else throw Error("unexpected mutation");
   return route.fulfill({json:profile});
  }
  if(url.pathname==="/h2-brand-512.png"){
   if(req.headers()["x-h2-preview-check"]==="1"){
    assert.equal(req.headers()["cookie"],undefined);
    if(mode==="bad-image")return route.fulfill({contentType:"text/html",body:"not an image"});
   }
   return route.fulfill({contentType:"image/png",body:png});
  }
  if(url.pathname==="/video/demo")return route.fulfill({contentType:"video/mp4",body:"dummy video"});
  if(url.pathname==="/"||url.pathname==="/link/acompanhamento"||url.pathname==="/acompanhar"){
   assert.equal(req.headers()["x-h2-preview-check"],"1");
   assert.equal(req.headers()["cookie"],undefined);
   const p=profiles[url.pathname==="/"?"institutional":"tracking"];
   const tags=[["og:title",mode==="wrong"?"Old cached title":p.title],["og:description",p.summary],["og:url",origin+url.pathname],...(p.imageUrl?[["og:image",origin+p.imageUrl+"?v="+p.imageVersion],["og:image:width","512"],["og:image:height","512"]]:[])];
   return route.fulfill({contentType:"text/html",body:"<html><head>"+tags.map(([name,value])=>'<meta property="'+name+'" content="'+escape(value)+'">').join("")+"</head><body>fixture</body></html>"});
  }
  return route.fulfill({status:404,body:"not found"});
 });
 await page.goto(origin+"/admin/settings");
 const select=label=>page.getByRole("button",{name:new RegExp("^"+label)});
 const check=()=>page.getByRole("button",{name:"Testar miniatura publicada"}).click();
 const status=page.getByRole("status");
 const title=page.locator('input[maxlength="200"]');
 for(const label of ["Institucional","Acompanhamento","Agendamento","Orçamento","Recibo","Vídeos","Tutorial","App Android"])await select(label).waitFor();
 await check();
 await status.getByText("Metadados conferidos e imagem pública carregada com sucesso.").waitFor();
 await select("Acompanhamento").click();
 assert.equal(await title.inputValue(),"Título tracking");
 await page.getByText(origin+"/acompanhar",{exact:true}).waitFor();
 await page.getByText(origin+"/link/acompanhamento",{exact:true}).waitFor();
 await check();
 await status.getByText("Metadados conferidos e imagem pública carregada com sucesso.").waitFor();
 await status.getByText("Imagem: 512 × 512 px",{exact:true}).waitFor();
 mode="wrong";
 await check();
 await status.getByText(/metadados publicados não correspondem/).waitFor();
 mode="bad-image";
 await check();
 await status.getByText(/não retornou uma imagem válida/).waitFor();
 mode="ok";
 await title.fill('Meu acompanhamento & "H2"');
 await page.getByRole("button",{name:"Salvar Acompanhamento"}).click();
 await page.waitForFunction(()=>document.querySelector('input[maxlength="200"]').value==='Meu acompanhamento & "H2"');
 await page.getByRole("button",{name:"Salvar Acompanhamento"}).waitFor();
 await check();
 await status.getByText("Metadados conferidos e imagem pública carregada com sucesso.").waitFor();
 assert.equal(mutations.length,1);
 assert.equal(mutations[0].input.profileId,"tracking");
 await select("Institucional").click();
 assert.equal(await title.inputValue(),"Título institutional");
 await select("Acompanhamento").click();
 assert.equal(await title.inputValue(),'Meu acompanhamento & "H2"');
 await page.getByLabel("Link público real").fill("https://example.com/");
 assert.equal(await page.getByRole("button",{name:"Testar miniatura publicada"}).isDisabled(),true);
 await page.getByLabel("Link público real").fill("/acompanhar");
 await check();
 await status.getByText("Metadados conferidos e imagem pública carregada com sucesso.").waitFor();
 await page.getByRole("button",{name:"Remover",exact:true}).click();
 await page.getByText("Sem miniatura",{exact:true}).waitFor();
 await check();
 await status.getByText("Perfil conferido: sem miniatura, conforme a configuração salva.").waitFor();
 await select("Vídeos").click();
 await page.getByLabel("Link público real").fill("/video/demo");
 await check();
 await status.getByText(/arquivo direto, não uma página HTML/).waitFor();
 console.log("Preview ADM: oito perfis, links por perfil, alteração isolada, metadados reais simulados, imagem decodificada, imagem inválida, URL externa bloqueada, ausência de imagem e vídeo direto aprovados.");
} finally {await browser.close();}
