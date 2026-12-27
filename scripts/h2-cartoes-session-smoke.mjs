import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {writeFile,rm} from "node:fs/promises";
import path from "node:path";
import {chromium} from "playwright";

// Actual CartaoPage, actual OTP component, actual React Query/tRPC client.
// No production network, real login, database or customer data.
const root=process.cwd(),origin="http://127.0.0.1:4177";
const html=path.join(root,"client","h2-cards-session-fixture.html");
const entry=path.join(root,"client","src","h2-cards-session-fixture.tsx");
const source='import {StrictMode} from "react";\nimport {createRoot} from "react-dom/client";\nimport {QueryClient,QueryClientProvider} from "@tanstack/react-query";\nimport {httpBatchLink} from "@trpc/client";\nimport superjson from "superjson";\nimport {trpc} from "./lib/trpc";\nimport "./index.css";\nimport CartaoPage from "./pages/CartaoPage";\nconst queryClient=new QueryClient({defaultOptions:{queries:{retry:1,refetchOnWindowFocus:false},mutations:{retry:0}}});\nconst client=trpc.createClient({links:[httpBatchLink({url:"/api/trpc",transformer:superjson})]});\ncreateRoot(document.getElementById("root")!).render(<StrictMode><trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><CartaoPage/></QueryClientProvider></trpc.Provider></StrictMode>);';
const users={alpha:{id:1,name:"Alfa Teste",phone:"11900000001"},beta:{id:2,name:"Beta Teste",phone:"11900000002"}};
const created=[];let server,browser;
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function scenario(label,options,exercise){
 const context=await browser.newContext({viewport:{width:390,height:844},timezoneId:"America/Sao_Paulo"});
 const page=await context.newPage();
 const state={passwordless:true,valid:true,bridgeStatus:200,cookie:users.beta,bridges:0,checks:0,lists:0,logout:0,expected:"alpha",wrongCookie:false,unexpected:[],errors:[],...options};
 page.on("pageerror",e=>state.errors.push(e.message));
 await context.addInitScript(({token,signedOut})=>{
   if(!sessionStorage.getItem("fixture-seeded")){
    if(token)localStorage.setItem("cp_token",token);
    if(signedOut)localStorage.setItem("h2_cartoes_signed_out","1");
    localStorage.setItem("pwa-dismissed",String(Date.now()));
    sessionStorage.setItem("fixture-seeded","1");
   }
 },{token:state.token===undefined?"alpha":state.token,signedOut:!!state.signedOut});
 await context.route("**/*",async route=>{
  const req=route.request(),url=new URL(req.url());
  if(url.origin!==origin)return route.abort();
  const reply=(body,status=200)=>route.fulfill({status,contentType:"application/json",body:JSON.stringify(body)});
  if(url.pathname==="/api/customer-session/cartoes"){
   state.bridges++;
   const proof=(req.headers().authorization||"").replace(/^Bearer /,"");
   assert.equal(req.method(),"POST");assert.equal(proof,state.expected);
   assert(state.valid,"bridge attempted with invalid proof");
   if(state.bridgeStatus!==200)return reply({message:"Falha de acesso simulada"},state.bridgeStatus);
   const user=users[proof];assert(user);
   state.cookie=state.wrongCookie?users.beta:user;
   return reply({success:true,user});
  }
  if(!url.pathname.startsWith("/api/trpc/"))return route.continue();
  const names=url.pathname.slice("/api/trpc/".length).split(",");
  const input=JSON.parse(url.searchParams.get("input")||req.postData()||"null");
  const batch=url.searchParams.get("batch")==="1";
  const output=names.map((name,index)=>{
   const arg=(batch?input?.[String(index)]:input)?.json;
   let value;
   switch(name){
    case "customerPassword.authMode":value={passwordless:state.passwordless};break;
    case "customerPassword.checkSession":
     state.checks++;assert.equal(arg?.token,state.expected);
     value=state.valid?{valid:true,source:"customer",phone:users[state.expected].phone,profileUpdateRequired:false,profileUpdateFields:[]}:{valid:false,reason:"expired"};break;
    case "cartoes.auth.me":value=state.cookie;break;
    case "cartoes.cartoes.catalog":
    case "cartoes.cartoes.list":
     state.lists++;assert(state.cookie&&state.cookie.id===users[state.expected].id,"protected cards fetched for wrong identity");
     value=[];break;
    case "cartoes.auth.logout":
     state.logout++;state.cookie=null;value={success:true};break;
    case "customerPassword.h2AutoOtpAvailable":value={available:false};break;
    case "settings.getAll":value={login_show_image:"0"};break;
    default:state.unexpected.push(name);throw Error("Unexpected procedure "+name);
   }
   return {result:{data:{json:value}}};
  });
  return reply(batch?output:output[0]);
 });
 const start=()=>page.goto(origin+"/h2-cards-session-fixture.html");
 const dashboard=async()=>{await page.getByRole("heading",{name:"Cartões PRO",exact:true}).waitFor();await page.getByText("Nenhum cartão cadastrado",{exact:true}).waitFor()};
 const login=()=>page.getByLabel("Telefone com DDD",{exact:true}).waitFor();
 try{
  await start();
  await exercise({page,state,context,start,dashboard,login});
  assert.deepEqual(state.unexpected,[]);assert.deepEqual(state.errors,[]);
  assert.equal(await page.getByRole("button",{name:"Acessar meus cartões",exact:true}).count(),0);
  console.log("PASS session "+label);
 }finally{await context.close();}
}
try{
 await writeFile(html,'<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>H2 session fixture</title></head><body><div id="root"></div><script type="module" src="/src/h2-cards-session-fixture.tsx"></script></body></html>',{flag:"wx"});created.push(html);
 await writeFile(entry,source,{flag:"wx"});created.push(entry);
 server=spawn("pnpm",["exec","vite","--host","127.0.0.1","--port","4177","--strictPort"],{cwd:root,env:{...process.env,NODE_ENV:"production"},stdio:"inherit",detached:true});
 let ready=false;
 for(let i=0;i<90;i++){if(server.exitCode!==null)throw Error("Fixture exited");try{if((await fetch(origin+"/h2-cards-session-fixture.html")).ok){ready=true;break;}}catch{}await delay(1000);}
 assert(ready,"Vite not ready");
 browser=await chromium.launch({headless:true});
 await scenario("valid proof, StrictMode, reload and voluntary logout",{},async({page,state,dashboard,login})=>{
  await dashboard();assert.equal(state.bridges,1);assert(state.checks>=1);
  await page.getByText("Olá, Alfa · Sua central de crédito",{exact:true}).waitFor();
  await page.reload();await dashboard();assert.equal(state.bridges,2);
  page.once("dialog",dialog=>dialog.accept());
  await page.getByRole("button",{name:"Sair da conta",exact:true}).click();
  await login();assert.equal(state.logout,1);assert.equal(state.bridges,2);
  assert.equal(await page.evaluate(()=>localStorage.getItem("cp_token")),"alpha");
  assert.equal(await page.evaluate(()=>localStorage.getItem("h2_cartoes_signed_out")),"1");
  await page.reload();await login();assert.equal(state.bridges,2);
  assert.equal(await page.getByRole("heading",{name:"Cartões PRO",exact:true}).count(),0);
 });
 await scenario("expired central proof",{valid:false},async({page,state,login})=>{
  await login();assert.equal(state.bridges,0);assert.equal(state.lists,0);
 });
 await scenario("missing proof",{token:""},async({state,login})=>{
  await login();assert.equal(state.checks,0);assert.equal(state.bridges,0);assert.equal(state.lists,0);
 });
 await scenario("transient bridge failure and explicit retry",{bridgeStatus:503},async({page,state,dashboard})=>{
  const retry=page.getByRole("button",{name:"Tentar novamente",exact:true});
  await retry.waitFor();assert.equal(state.bridges,1);assert.equal(state.lists,0);
  assert.equal(await page.evaluate(()=>localStorage.getItem("cp_token")),"alpha");
  state.bridgeStatus=200;await retry.click();await dashboard();assert.equal(state.bridges,2);
 });
 await scenario("bridge rejects expired proof",{bridgeStatus:401},async({state,login})=>{
  await login();assert.equal(state.bridges,1);assert.equal(state.lists,0);
 });
 for(const status of [403,409])await scenario("bridge gate "+status,{bridgeStatus:status},async({page,state})=>{
  await page.getByRole("button",{name:"Tentar novamente",exact:true}).waitFor();
  assert.equal(state.bridges,1);assert.equal(state.lists,0);
 });
 await scenario("cookie belongs to a different account",{wrongCookie:true},async({page,state})=>{
  await page.getByRole("button",{name:"Tentar novamente",exact:true}).waitFor();
  assert.equal(state.bridges,1);assert.equal(state.lists,0);
 });
 await scenario("account switch in another tab",{},async({page,state,context,dashboard})=>{
  await dashboard();assert.equal(state.bridges,1);
  // Change actual shared storage from a separate same-origin document. No
  // dashboard in the second tab, so this does not generate a second login.
  const other=await context.newPage();
  await other.route(origin+"/storage-fixture",route=>route.fulfill({status:200,contentType:"text/html",body:"<html><body>storage fixture</body></html>"}));
  await other.goto(origin+"/storage-fixture");
  state.expected="beta";await other.evaluate(()=>localStorage.setItem("cp_token","beta"));
  await page.getByText("Olá, Beta · Sua central de crédito",{exact:true}).waitFor();
  // Wait for the actual second bridge, not merely the already-visible heading.
  for(let i=0;i<100&&state.bridges<2;i++)await delay(50);
  assert.equal(state.bridges,2);await dashboard();assert.equal(state.cookie.id,2);
  await other.close();
 });
 await scenario("legacy login mode unchanged",{passwordless:false,cookie:users.alpha},async({state,dashboard})=>{
  await dashboard();assert.equal(state.bridges,0);assert.equal(state.checks,0);
 });
}finally{
 if(browser)await browser.close();
 if(server?.pid){try{process.kill(-server.pid,"SIGTERM")}catch{}}
 for(const file of created)await rm(file,{force:true});
}
