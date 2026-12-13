import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { build } from "esbuild";
import path from "node:path";
import sharp from "sharp";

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
    builder.onLoad({filter:/.*/,namespace:"fixture"}, () => ({resolveDir:process.cwd(),loader:"tsx",contents:
        'import {useState,useSyncExternalStore} from "react"; let profiles='+JSON.stringify(profiles)+'; const listeners=new Set(); const subscribe=fn=>{listeners.add(fn);return()=>listeners.delete(fn)}; const get=()=>profiles; function mutation(kind){return {useMutation(options){const [isPending,setPending]=useState(false);return {isPending,async mutate(input){setPending(true);try{const response=await fetch("/api/mock-preview",{method:"POST",body:JSON.stringify({kind,input})});if(!response.ok)throw Error("mock");const updated=await response.json();profiles={...profiles,[updated.id]:updated};listeners.forEach(fn=>fn());await options.onSuccess?.(updated)}catch(error){options.onError?.(error)}finally{setPending(false)}}}}}} export const trpc={useUtils:()=>({sharePreview:{list:{invalidate:async()=>{}}}}),sharePreview:{list:{useQuery:()=>({data:useSyncExternalStore(subscribe,get),isLoading:false,isError:false,refetch:async()=>{}})},update:mutation("update"),useH2Shield:mutation("shield"),removeImage:mutation("remove"),uploadImage:mutation("upload")}};'}));
  },
};
const bundle = await build({stdin:{resolveDir:process.cwd(),loader:"tsx",contents:'import React from "react";import {createRoot} from "react-dom/client";import {SharePreviewSettings} from "./client/src/components/SharePreviewSettings";createRoot(document.getElementById("root")).render(<SharePreviewSettings/>);'},alias:{"@":path.resolve("client/src"),"@shared":path.resolve("shared")},plugins:[mock],loader:{".css":"empty"},bundle:true,write:false,platform:"browser",format:"iife",jsx:"automatic",define:{"process.env.NODE_ENV":'"production"'}});
const png = readFileSync("client/public/h2-brand-512.png");
const uploads=new Map();
const quadrantColors=[[255,0,0],[0,255,0],[0,0,255],[255,255,0]];
const raw=Buffer.alloc(512*512*3);
for(let y=0;y<512;y++)for(let x=0;x<512;x++)raw.set(quadrantColors[(y>=256?2:0)+(x>=256?1:0)],(y*512+x)*3);
const originalLogo=await sharp(raw,{raw:{width:512,height:512,channels:3}}).png().toBuffer();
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
   else if(kind==="upload"){
     const data=Buffer.from(input.imageBase64,"base64");
     const meta=await sharp(data).metadata();
     assert.equal(meta.format,"png");
     assert.ok((meta.width===1080&&meta.height===1080)||(meta.width===1200&&meta.height===630));
     uploads.set(input.profileId,data);
     Object.assign(profile,{imageUrl:origin+"/fixture-preview/"+input.profileId,imageVersion:"upload-"+mutations.length,imageWidth:meta.width,imageHeight:meta.height});
   }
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
  if(url.pathname.startsWith("/fixture-preview/")||url.pathname.startsWith("/share-preview/")){
   const data=uploads.get(url.pathname.split("/").pop());
   if(data)return route.fulfill({contentType:"image/png",body:data});
  }
  if(url.pathname==="/video/demo")return route.fulfill({contentType:"video/mp4",body:"dummy video"});
  if(url.pathname==="/"||url.pathname==="/link/acompanhamento"||url.pathname==="/acompanhar"){
   assert.equal(req.headers()["x-h2-preview-check"],"1");
   assert.equal(req.headers()["cookie"],undefined);
   const p=profiles[url.pathname==="/"?"institutional":"tracking"];
   const published=p.imageUrl?.startsWith("https:")?origin+"/share-preview/"+p.id:origin+p.imageUrl;
   const tags=[["og:title",mode==="wrong"?"Old cached title":p.title],["og:description",p.summary],["og:url",origin+url.pathname],...(p.imageUrl?[["og:image",published+"?v="+p.imageVersion],["og:image:width",String(p.imageWidth||512)],["og:image:height",String(p.imageHeight||512)]]:[])];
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
 await select("Institucional").click();
 const file=page.locator('input[type="file"]');
 const dialog=page.getByRole("dialog",{name:"Preparar miniatura"});
 const openEditor=async()=>{
   await file.setInputFiles({name:"logo-original.png",mimeType:"image/png",buffer:originalLogo});
   await dialog.getByRole("button",{name:"Publicar esta miniatura"}).waitFor();
   await page.waitForFunction(()=>!document.querySelector('[role="dialog"] button:disabled') || Array.from(document.querySelectorAll('[role="dialog"] button')).some(b=>b.textContent.includes("Publicar esta miniatura")&&!b.disabled));
 };
 const checkWhole=async(width,height)=>{
   await page.waitForFunction(({width,height})=>{const c=document.querySelector('canvas[aria-label="Imagem final"]');return c?.width===width&&c?.height===height;},{width,height});
   const samples=await dialog.getByLabel("Prévia quadrada compacta").evaluate(c=>{
     const ctx=c.getContext("2d");
     return [[26,26],[213,26],[26,213],[213,213]].map(([x,y])=>Array.from(ctx.getImageData(x,y,1,1).data).slice(0,3));
   });
   assert.deepEqual(samples,quadrantColors,"all four source corners survive the compact preview");
 };
 await openEditor();
 assert.equal(await dialog.getByRole("radio",{name:/Logo inteiro \/ quadrado/}).isChecked(),true);
 assert.equal(await dialog.getByRole("radio",{name:"Mostrar imagem inteira"}).isChecked(),true);
 await checkWhole(1080,1080);
 const squareExpected=await dialog.getByLabel("Imagem final",{exact:true}).evaluate(c=>c.toDataURL("image/png").split(",")[1]);
 await dialog.getByRole("button",{name:"Publicar esta miniatura"}).click();
 await dialog.waitFor({state:"hidden"});
 await page.getByText(/Medida publicada: 1080 × 1080 px/).waitFor();
 assert.equal(uploads.get("institutional").toString("base64"),squareExpected);
 assert.equal(mutations.at(-1).input.profileId,"institutional");
 await check();
 await status.getByText("Imagem: 1080 × 1080 px",{exact:true}).waitFor();
 await openEditor();
 await dialog.getByRole("radio",{name:/Banner horizontal/}).check();
 await checkWhole(1200,630);
 const wideExpected=await dialog.getByLabel("Imagem final",{exact:true}).evaluate(c=>c.toDataURL("image/png").split(",")[1]);
 await dialog.getByRole("radio",{name:"Recorte manual"}).check();
 await dialog.getByText(/Atenção: o recorte pode remover/).waitFor();
 await dialog.getByRole("radio",{name:"Mostrar imagem inteira"}).check();
 await checkWhole(1200,630);
 await dialog.getByRole("button",{name:"Publicar esta miniatura"}).click();
 await dialog.waitFor({state:"hidden"});
 await page.getByText(/Medida publicada: 1200 × 630 px/).waitFor();
 assert.equal(uploads.get("institutional").toString("base64"),wideExpected);
 await check();
 await status.getByText("Imagem: 1200 × 630 px",{exact:true}).waitFor();
 await select("Acompanhamento").click();
 await page.getByText("Sem miniatura",{exact:true}).waitFor();
 assert.equal(uploads.has("tracking"),false);
 console.log("Editor: formato quadrado padrão, medidas reais 1080x1080 e 1200x630, quatro cantos preservados na simulação compacta, arquivo enviado idêntico à prévia, recorte opcional e perfis isolados aprovados.");
} finally {await browser.close();}
