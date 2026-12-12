import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {build} from "esbuild";
import path from "node:path";
import sharp from "sharp";
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PREVIEW_PLAYWRIGHT||"playwright");
const origin="https://h2colombiano.com";
const fixturePng=await sharp({create:{width:512,height:512,channels:4,background:"#116688"}}).png().toBuffer();
const invalidPng=await sharp({create:{width:256,height:256,channels:4,background:"#116688"}}).png().toBuffer();
const initial={favicon:"default",pwa:"default"};
let saved={...initial};
const requests=[];
const mock={
  name:"isolated-browser-identity",
  setup(builder){
    builder.onResolve({filter:/^@\/lib\/trpc$/},()=>({path:"mock-trpc",namespace:"fixture"}));
    builder.onLoad({filter:/.*/,namespace:"fixture"},()=>({
      resolveDir:process.cwd(),loader:"tsx",contents:
      'import {useState,useSyncExternalStore} from "react"; let data={favicon:"default",pwa:"default"}; const listeners=new Set();const subscribe=fn=>{listeners.add(fn);return()=>listeners.delete(fn)};const get=()=>data;const set=(_,value)=>{data=value;listeners.forEach(fn=>fn())};function mutation(action){return {useMutation(options){const [isPending,setPending]=useState(false);return {isPending,async mutate(input){setPending(true);try{const response=await fetch("/api/mock-identity",{method:"POST",body:JSON.stringify({action,input})});if(!response.ok)throw Error("mock failed");await options.onSuccess?.(await response.json())}catch(error){options.onError?.(error)}finally{setPending(false)}}}}}} export const trpc={useUtils:()=>({browserIdentity:{get:{setData:set,invalidate:async()=>{}}}}),browserIdentity:{get:{useQuery:()=>({data:useSyncExternalStore(subscribe,get),isLoading:false,isError:false,refetch:async()=>{}})},upload:mutation("upload"),restore:mutation("restore")}};'
    }));
  }
};
const bundle=await build({stdin:{resolveDir:process.cwd(),loader:"tsx",contents:'import React from "react";import {createRoot} from "react-dom/client";import {H2BrowserIdentitySettings} from "./client/src/components/H2BrowserIdentitySettings";createRoot(document.getElementById("root")).render(<H2BrowserIdentitySettings/>);'},alias:{"@":path.resolve("client/src"),"@shared":path.resolve("shared")},plugins:[mock],bundle:true,write:false,platform:"browser",format:"iife",jsx:"automatic",define:{"process.env.NODE_ENV":'"production"'}});
const browser=await chromium.launch({headless:true});
try{
 const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:"block"});
 await page.route("**/*",async route=>{
  const req=route.request(),url=new URL(req.url());
  assert.equal(url.origin,origin);
  if(url.pathname==="/admin/settings")return route.fulfill({contentType:"text/html",body:'<!doctype html><html><head></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>'});
  if(url.pathname==="/fixture.js")return route.fulfill({contentType:"application/javascript",body:bundle.outputFiles[0].text});
  if(url.pathname==="/api/mock-identity"){
   const {action,input}=JSON.parse(req.postData());
   requests.push({action,input});
   assert.ok(["favicon","pwa"].includes(input.kind));
   if(action==="upload"){
    assert.equal((await sharp(Buffer.from(input.imageBase64,"base64")).metadata()).width,512);
    saved={...saved,[input.kind]:(input.kind==="favicon"?"a":"b").repeat(32)};
   }else if(action==="restore")saved={...saved,[input.kind]:"default"};
   else throw Error("Unexpected mutation");
   return route.fulfill({json:saved});
  }
  if(url.pathname.startsWith("/h2-brand-")||url.pathname.startsWith("/h2-browser-identity/"))return route.fulfill({contentType:"image/png",body:fixturePng});
  return route.fulfill({status:404,body:"missing"});
 });
 await page.goto(origin+"/admin/settings");
 const fav=page.getByRole("region",{name:"Favicon do navegador",exact:true});
 const pwa=page.getByRole("region",{name:"Ícone do aplicativo (PWA)",exact:true});
 await fav.getByText("Escudo original",{exact:true}).waitFor();
 await pwa.getByText("Escudo original",{exact:true}).waitFor();
 const favFile=fav.locator('input[type="file"]'),pwaFile=pwa.locator('input[type="file"]');
 const file={name:"icone.png",mimeType:"image/png",buffer:fixturePng};
 await favFile.setInputFiles({...file,buffer:invalidPng});
 await fav.getByRole("alert").getByText(/512 × 512/).waitFor();
 assert.equal(await fav.getByRole("button",{name:"Publicar favicon"}).isDisabled(),true);
 await favFile.setInputFiles(file);
 await fav.getByText("Prévia — não publicada",{exact:true}).waitFor();
 assert.equal(requests.length,0,"preview must not publish");
 await fav.getByRole("button",{name:"Descartar prévia"}).click();
 await fav.getByText("Prévia atual",{exact:true}).waitFor();
 assert.equal(requests.length,0);
 await favFile.setInputFiles(file);
 await fav.getByText("Prévia — não publicada",{exact:true}).waitFor();
 await fav.getByRole("button",{name:"Publicar favicon"}).click();
 await fav.getByText("Identidade publicada com sucesso.",{exact:true}).waitFor();
 await fav.getByText("Personalizado",{exact:true}).waitFor();
 assert.equal(requests[0].input.kind,"favicon");
 assert.equal(saved.pwa,"default");
 await pwaFile.setInputFiles(file);
 await pwa.getByText("Prévia — não publicada",{exact:true}).waitFor();
 await pwa.getByRole("button",{name:"Publicar PWA"}).click();
 await pwa.getByText("Personalizado",{exact:true}).waitFor();
 assert.equal(requests[1].input.kind,"pwa");
 assert.equal(saved.favicon,"a".repeat(32));
 assert.equal(await fav.getByRole("img",{name:"Favicon do navegador publicado"}).getAttribute("src"),"/h2-browser-identity/favicon/"+"a".repeat(32)+"/32.png");
 page.once("dialog",dialog=>dialog.accept());
 await fav.getByRole("button",{name:"Restaurar escudo H2"}).click();
 await fav.getByText("Escudo original",{exact:true}).waitFor();
 assert.equal(saved.pwa,"b".repeat(32));
 await pwa.getByText("Personalizado",{exact:true}).waitFor();
 page.once("dialog",dialog=>dialog.accept());
 await pwa.getByRole("button",{name:"Restaurar escudo H2"}).click();
 await pwa.getByText("Escudo original",{exact:true}).waitFor();
 assert.deepEqual(saved,initial);
 assert.equal(requests.length,4);
 console.log("H2 browser identity: rejected invalid dimensions, local draft, discard, separate publish and restore for favicon and PWA passed.");
}finally{await browser.close();}
