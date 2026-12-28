import fs from "node:fs/promises";
import path from "node:path";
import http from "node:http";
import assert from "node:assert/strict";
import {pathToFileURL} from "node:url";
import {build} from "esbuild";
const root=process.cwd(),out=path.join(root,"artifacts/h2-reserve");
await fs.mkdir(out,{recursive:true});
const {chromium}=await import(pathToFileURL(path.join(process.env.H2_RESERVE_BROWSER,"node_modules/playwright/index.mjs")).href);
const mock=`
import {useState,useSyncExternalStore} from "react";
import {nextReserveState,reserveWhatsapp} from "./shared/orderReserve";
let records=[{id:1,registrationId:101,displayOrder:2,label:"Login reserva 2",state:"available",revision:1,orderNumber:1001,orderStatus:"pedido_entregue",customerName:"Cliente demonstrativo",canNotify:true},{id:2,registrationId:101,displayOrder:3,label:"Login reserva legado",state:null,revision:0,orderNumber:1001,orderStatus:"pedido_entregue",customerName:"Cliente demonstrativo",canNotify:true}];
if(new URLSearchParams(location.search).has("pre-delivery"))for(const r of records)r.orderStatus="recebido";
let listeners=new Set(),version=0;
function publish(){version++;for(const fn of listeners)fn();}
function subscribe(fn){listeners.add(fn);return()=>listeners.delete(fn);}
function useVersion(){return useSyncExternalStore(subscribe,()=>version,()=>version);}
const refresh=async()=>publish();
const invalidate={invalidate:refresh};
const query=(data)=>({data,isSuccess:true,isLoading:false,isError:false,isFetching:false,isPlaceholderData:false,refetch:refresh});
function mutate(opts){
 const [pending,setPending]=useState(false);
 return {isPending:pending,mutateAsync:async input=>{
   setPending(true);try{
    const row=records.find(r=>r.id===input.id&&r.registrationId===input.registrationId);
    if(!row||row.revision!==input.expectedRevision)throw Error("Stale fixture");
    const state=nextReserveState(row.state,input.action);if(!state)throw Error("Invalid fixture transition");
    Object.assign(row,{state,revision:row.revision+1,label:input.label||row.label||"Login reserva "+row.displayOrder});
    window.fixtureChanges=[...(window.fixtureChanges||[]),input];publish();
    await opts.onSuccess?.({state,revision:row.revision},input);return{state,revision:row.revision};
   }catch(e){opts.onError?.(e);throw e;}finally{setPending(false);}
 }};
}
export const trpc={useUtils:()=>({loginData:{listAdditional:invalidate,reserveList:invalidate,getDeliverySelection:invalidate,reserveHistory:invalidate,reserveNotice:{fetch:async input=>{window.fixtureNotice=input;const row=records.find(r=>r.id===input.id&&r.registrationId===input.registrationId);if(!row||row.revision!==input.expectedRevision)throw Error("Stale fixture");return{url:reserveWhatsapp("11999990001",row.state)};}}}}),loginData:{
 reserveList:{useQuery:input=>{useVersion();const counts={};for(const r of records)if(r.state)counts[r.state]=(counts[r.state]||0)+1;return query({counts,nextCursor:null,rows:records.filter(r=>(input.state==="candidates"?r.state===null:r.state===input.state)&&(!input.search||r.customerName.includes(input.search)||String(r.orderNumber).includes(input.search)||(input.state==="candidates"&&r.label?.toLowerCase().includes(input.search.toLowerCase()))))})}},
 reserveChange:{useMutation:mutate},reserveHistory:{useQuery:()=>query([{action:"classify",revision:1,actor:"fixture-admin",createdAt:"2026-12-28T12:00:00Z"}])}
}};
`;
const entry=`
import React from "react";
import {createRoot} from "react-dom/client";
import {OrderReserveAdmin,ReserveClassification} from "./client/src/components/OrderReserveAdmin";
import {OrderReserveCustomer} from "./client/src/components/OrderReserveCustomer";
import {OrderReservePage} from "./client/src/components/OrderReservePage";
const query=new URLSearchParams(location.search);
function App(){if(location.pathname==="/admin/reservas")return <OrderReservePage/>;return <main className="mx-auto max-w-5xl p-3">{query.has("customer")?<OrderReserveCustomer summary={query.has("authorized")?{available:0,authorized:1}:query.has("empty")?null:{available:1,authorized:0}}/>:query.has("card")?<ReserveClassification record={{id:2,registrationId:101,displayOrder:3,state:null,revision:0}} released={query.has("released")?1:0}/>:<OrderReserveAdmin/>}</main>}
createRoot(document.getElementById("root")).render(<App/>);
`;
const result=await build({stdin:{contents:entry,loader:"tsx",resolveDir:root,sourcefile:"reserve-fixture.tsx"},bundle:true,write:false,format:"iife",platform:"browser",jsx:"automatic",tsconfig:"tsconfig.json",define:{"process.env.NODE_ENV":'"production"'},loader:{".css":"empty"},plugins:[{name:"isolated-reserve-transport",setup(b){
 b.onResolve({filter:/^@\/lib\/trpc$/},()=>({path:"trpc",namespace:"reserve-fixture"}));
 b.onResolve({filter:/^sonner$/},()=>({path:"toast",namespace:"reserve-fixture"}));
 b.onLoad({filter:/^trpc$/,namespace:"reserve-fixture"},()=>({contents:mock,loader:"js",resolveDir:root}));
 b.onLoad({filter:/^toast$/,namespace:"reserve-fixture"},()=>({contents:"export const toast={success:()=>{},error:()=>{}}",loader:"js"}));
}}]});
const html=await fs.readFile("dist/public/index.html","utf8");
const link=[...html.matchAll(/<link\b(?=[^>]*\brel=["']stylesheet["'])[^>]*\bhref=["'](\/assets\/[^"']+\.css)["'][^>]*>/g)][0];
assert(link,"Production CSS not found");
const css=await fs.readFile(path.join(root,"dist/public",link[1]),"utf8");
const server=http.createServer((req,res)=>{
 if(req.url==="/test.js"){res.setHeader("Content-Type","application/javascript");return res.end(result.outputFiles[0].text);}
 if(req.url==="/test.css"){res.setHeader("Content-Type","text/css");return res.end(css);}
 res.setHeader("Content-Type","text/html; charset=utf-8");res.end('<!doctype html><html lang="pt-BR" class="dark"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/test.css"><body style="margin:0;background:#0c111c"><div id="root"></div><script src="/test.js"></script></body></html>');
});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
const origin="http://127.0.0.1:"+server.address().port,browser=await chromium.launch({headless:true});
let passed=0;
async function test(name,fn,width=390){
 const context=await browser.newContext({viewport:{width,height:850}}),page=await context.newPage();
 page.setDefaultTimeout(8000);
 const errors=[];page.on("pageerror",e=>errors.push(e.message));
 try{await fn(page,context);assert.deepEqual(errors,[]);console.log("PASS "+name);passed++;}
 catch(e){await page.screenshot({path:path.join(out,"failure-"+passed+".png"),fullPage:true}).catch(()=>{});throw e;}
 finally{await context.close();}
}
const open=async(page,q="")=>{await page.goto(origin+"/"+q);};
const fit=async page=>assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
try{
 for(const width of [320,390,1280])await test("responsive admin "+width+"px",async page=>{
  await open(page);await page.getByRole("heading",{name:"H2 Reserva Pro"}).waitFor();
  await page.getByRole("button",{name:"Avisar pelo WhatsApp"}).waitFor();await fit(page);
  await page.screenshot({path:path.join(out,"admin-"+width+".png"),fullPage:true});
 },width);
 await test("direct reserve page opens independently of orders on mobile and reload",async page=>{
  await open(page,"admin/reservas");
  await page.getByRole("heading",{name:"H2 Reserva Pro"}).waitFor();
  await page.getByText("Cliente demonstrativo",{exact:true}).waitFor();
  assert.equal(new URL(page.url()).pathname,"/admin/reservas");
  assert.equal(await page.getByRole("link",{name:"Painel administrativo"}).getAttribute("href"),"/admin/codes");
  assert.equal(await page.getByRole("link",{name:"Pedidos",exact:true}).getAttribute("href"),"/admin/orders");
  await fit(page);await page.reload();await page.getByRole("heading",{name:"H2 Reserva Pro"}).waitFor();await fit(page);
  await page.screenshot({path:path.join(out,"rota-direta-reservas.png"),fullPage:true});
 },320);
 await test("explicit classification, no action for already released record",async page=>{
  await open(page,"?card&released");assert.equal(await page.getByRole("button",{name:"Definir como login reserva"}).count(),0);
  await open(page,"?card");const btn=page.getByRole("button",{name:"Definir como login reserva"});await btn.waitFor();
  page.once("dialog",d=>d.dismiss());await btn.click();assert.equal(await page.evaluate(()=>window.fixtureChanges?.length||0),0);
  page.once("dialog",d=>d.accept());await btn.click();await page.waitForFunction(()=>window.fixtureChanges?.length===1);
  assert.equal(await page.evaluate(()=>window.fixtureChanges[0].action),"classify");
 });
 await test("authorized then used records leave the available folder",async page=>{
  await open(page);page.once("dialog",d=>d.accept());await page.getByRole("button",{name:"Autorizar garantia",exact:true}).click();
  await page.getByText("Nenhum registro neste filtro.").waitFor();
  await page.getByRole("button",{name:/Autorizadas/}).click();
  await page.getByRole("button",{name:"Marcar utilizada",exact:true}).waitFor();
  page.once("dialog",d=>d.accept());await page.getByRole("button",{name:"Marcar utilizada",exact:true}).click();
  await page.getByText("Nenhum registro neste filtro.").waitFor();
  await page.getByRole("button",{name:/Utilizadas/}).click();await page.getByRole("button",{name:"Histórico",exact:true}).click();
  await page.getByText(/Reserva registrada/).waitFor();assert.equal(await page.getByRole("button",{name:"Avisar pelo WhatsApp"}).count(),0);
  assert.deepEqual(await page.evaluate(()=>window.fixtureChanges.map(x=>x.action)),["authorize","use"]);
 });
 await test("legacy named reserve is discoverable without automatic classification",async page=>{
  await open(page,"admin/reservas");await page.getByRole("button",{name:"+ Adicionar reserva existente",exact:true}).click();
  await page.getByRole("textbox",{name:"Buscar cliente, telefone ou pedido"}).fill("reserva legado");
  await page.getByRole("button",{name:"Buscar",exact:true}).click();
  await page.getByText("Login reserva legado",{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>window.fixtureChanges?.length||0),0);
  page.once("dialog",d=>d.accept());await page.getByRole("button",{name:"Definir como reserva",exact:true}).click();
  await page.waitForFunction(()=>window.fixtureChanges?.length===1);
  assert.equal(await page.evaluate(()=>window.fixtureChanges[0].label),"Login reserva legado");
  await page.getByRole("button",{name:/Disponíveis/}).click();
  await page.getByText("Login reserva legado",{exact:true}).waitFor();
 });
 await test("pre-delivery inventory permits classification but hides notice and disables authorization",async page=>{
  await open(page,"?pre-delivery");await page.getByText("Cliente demonstrativo",{exact:true}).waitFor();
  assert.equal(await page.getByRole("button",{name:"Avisar pelo WhatsApp"}).count(),0);
  assert.equal(await page.getByRole("button",{name:"Autorizar garantia",exact:true}).isDisabled(),true);
  await page.getByRole("button",{name:"+ Adicionar reserva existente",exact:true}).click();
  await page.getByRole("button",{name:"Definir como reserva",exact:true}).waitFor();
  assert.equal(await page.getByRole("button",{name:"Definir como reserva",exact:true}).isEnabled(),true);
 });
 await test("WhatsApp opens only after explicit click with fresh metadata, no external send",async(page,context)=>{
  await context.route(url=>url.hostname==="api.whatsapp.com",route=>route.fulfill({contentType:"text/plain",body:"Synthetic intercepted destination"}));
  await open(page);await page.getByRole("button",{name:"Avisar pelo WhatsApp"}).waitFor();
  assert.equal(await page.evaluate(()=>window.fixtureNotice??null),null);
  const popupPromise=context.waitForEvent("page");
  await page.getByRole("button",{name:"Avisar pelo WhatsApp"}).click();const popup=await popupPromise;
  await popup.waitForURL(url=>url.hostname==="api.whatsapp.com");
  const url=new URL(popup.url());assert.equal(url.searchParams.get("phone"),"5511999990001");
  assert(url.searchParams.get("text").includes("garantia"));assert(!url.searchParams.get("text").includes("token="));
  assert.deepEqual(await page.evaluate(()=>window.fixtureNotice),{registrationId:101,id:1,expectedRevision:1});await popup.close();
 });
 await test("customer sees status only, responsive, no controls or secrets",async page=>{
  for(const mode of ["customer","customer&authorized"]){
   await open(page,"?"+mode);await page.getByRole("heading",{name:"Sua garantia H2"}).waitFor();await fit(page);
   assert.equal(await page.getByRole("button").count(),0);assert.equal(await page.locator("input").count(),0);
   await page.screenshot({path:path.join(out,mode.includes("authorized")?"cliente-autorizado.png":"cliente-protegido.png"),fullPage:true});
  }
  await open(page,"?customer&empty");await page.locator("#root main").waitFor();assert.equal(await page.getByRole("heading",{name:"Sua garantia H2"}).count(),0);
 });
 console.log("H2_RESERVE_BROWSER_PASSED "+passed);
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
