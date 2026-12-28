import assert from "node:assert/strict";
import {spawn,spawnSync} from "node:child_process";
import {writeFile,rm,mkdtemp} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import {chromium} from "playwright";
import {generateTotp} from "./totp-fixture.mjs";

// Local fixture only. Never connect to production or read actual credentials.
const root=process.cwd(),origin="http://127.0.0.1:4176";
const html=path.join(root,"client/order-auth-browser-fixture.html"),entry=path.join(root,"client/src/order-auth-browser-fixture.tsx");
const files=[];
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let server,browser,output;
try {
 await writeFile(html,'<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Autenticadores - teste sintético</title></head><body><div id="root"></div><script type="module" src="/src/order-auth-browser-fixture.tsx"></script></body></html>',{flag:"wx"});files.push(html);
 await writeFile(entry,`import {createRoot} from "react-dom/client";
import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {httpBatchLink} from "@trpc/client";
import superjson from "superjson";
import {trpc} from "./lib/trpc";
import "./index.css";
import {OrderAdditionalLoginsAdmin} from "./components/OrderAdditionalLoginsAdmin";
const queryClient=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}});
const client=trpc.createClient({links:[httpBatchLink({url:"/api/trpc",transformer:superjson})]});
createRoot(document.getElementById("root")!).render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><OrderAdditionalLoginsAdmin registrationId={701}/></QueryClientProvider></trpc.Provider>);`,{flag:"wx"});files.push(entry);
 // Exercise a compiled browser bundle, not a Vite dev page with injected
 // runtime/debug scripts. The error assertion remains strict.
 output=await mkdtemp(path.join(tmpdir(),"order-auth-preview-"));
 const config=path.join(root,"scripts/order-additional-authenticator-vite.config.ts");
 const env={...process.env,NODE_ENV:"production",ORDER_AUTH_FIXTURE_OUT:output};
 const build=spawnSync("pnpm",["exec","vite","build","--config",config],{cwd:root,env,stdio:"inherit",timeout:120000});
 if(build.error)throw build.error;
 assert.equal(build.status,0,"Compiled fixture build failed");
 server=spawn("pnpm",["exec","vite","preview","--config",config,"--host","127.0.0.1","--port","4176","--strictPort"],{cwd:root,env,stdio:"inherit",detached:true});
 let ready=false;
 for(let i=0;i<90;i++){if(server.exitCode!==null)throw Error("Fixture server stopped");try{if((await fetch(origin+"/order-auth-browser-fixture.html")).ok){ready=true;break;}}catch{}await sleep(1000);}
 assert(ready,"Fixture server not ready");
 browser=await chromium.launch({headless:true});
 for(const width of [1440,390]){
  const context=await browser.newContext({viewport:{width,height:900}});
  const page=await context.newPage(),errors=[],writes=[];
  page.on("pageerror",e=>errors.push(e.stack||e.message));
  const session=await context.newCDPSession(page);
  await session.send("Debugger.enable");
  session.on("Debugger.scriptFailedToParse",e=>errors.push("Script parse failure: "+(e.url||"(inline script)")+":"+e.startLine));
  const keyA="GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ",keyB="AAAAAAAAAAAAAAAA";
  const row=(id,displayOrder,authCode)=>({id,registrationId:701,displayOrder,label:"Login "+displayOrder,loginPhone:"",loginEmail:"",loginPassword:"",authCode,cnhCode:"",emailLink:"",loginNotes:"",loginGroupLink:"",hasAuthenticatorQr:false,reserveState:null,reserveRevision:0,reserveLabel:null,releasedToClient:0});
  const rows=[row(12,2,""),row(13,3,keyB)];
  // Fixed public test epoch away from the expiry boundary: avoid a random
  // initial 1-second window while mounting the two cards.
  let virtualNow=Date.UTC(2026,0,1,0,0,2);
  const skew=width===1440?300_000:-300_000;
  await page.clock.install({time:new Date(virtualNow+skew)});
  function handle(name,input){
   if(name==="loginData.listAdditional"){assert.equal(input.registrationId,701);return rows;}
   if(name==="loginData.getGlobalGroup")return {configured:false,groupLink:null,revision:0};
   assert.equal(input.registrationId,701);
   const selected=rows.find(r=>r.id===input.id);assert(selected,"Wrong login scope");
   if(name==="loginData.getAdditionalAuthenticatorCodeForAdmin")return selected.authCode?generateTotp(selected.authCode,virtualNow):null;
   if(name==="loginData.getAdditionalQrForAdmin")return null;
   if(name==="loginData.saveAdditional"){
    writes.push({...input});
    assert.equal(input.id,12,"Only Login 2 can be written");
    assert.deepEqual(Object.keys(input).filter(k=>!["registrationId","id","authCode","authenticatorQrAction","authenticatorQrData"].includes(k)),[]);
    if(input.authCode!==undefined)selected.authCode=input.authCode;
    if(input.authenticatorQrAction==="delete")selected.hasAuthenticatorQr=false;
    return {success:true};
   }
   throw Error("Unexpected fixture method "+name);
  }
  await page.route("**/*",async route=>{
   const url=new URL(route.request().url());
   if(url.origin!==origin)return route.abort();
   if(url.pathname==="/api/ping")return route.fulfill({status:200,contentType:"application/json",headers:{"cache-control":"no-store"},body:JSON.stringify({ok:true,ts:virtualNow})});
   if(!url.pathname.startsWith("/api/trpc/"))return route.continue();
   try{
    const names=decodeURIComponent(url.pathname.slice("/api/trpc/".length)).split(",");
    const body=route.request().method()==="POST"?JSON.parse(route.request().postData()||"{}"):JSON.parse(url.searchParams.get("input")||"{}");
    const values=names.map((name,i)=>({result:{data:{json:handle(name,(body[i]??body)?.json)}}}));
    return route.fulfill({status:200,contentType:"application/json",body:JSON.stringify(url.searchParams.has("batch")?values:values[0])});
   }catch(e){errors.push(String(e));return route.fulfill({status:500,body:"Fixture error"});}
  });
  const login2=page.locator('[data-additional-login="12"]'),login3=page.locator('[data-additional-login="13"]');
  await page.goto(origin+"/order-auth-browser-fixture.html");
  await login2.getByRole("button",{name:/Login 2.*Editar/}).click();
  await login3.getByRole("button",{name:/Login 3.*Editar/}).click();
  const auth2=login2.getByTestId("additional-login-authenticator"),auth3=login3.getByTestId("additional-login-authenticator");
  await auth3.getByRole("button",{name:"Copiar código temporário de Login 3"}).waitFor();
  assert(Math.abs(await page.evaluate(()=>Date.now())-virtualNow)>240_000,"Test must have a real wall-clock offset");
  await auth2.getByText("Nenhum autenticador vinculado a este login.").waitFor();
  const note=login2.locator("textarea");await note.fill("Rascunho sintético não salvo");
  // Password inputs have no implicit textbox role.
  const secretInput=auth2.getByLabel("Chave do autenticador de Login 2",{exact:true});
  await secretInput.fill("INVALID");
  assert(await auth2.getByRole("button",{name:"CRIAR E VINCULAR",exact:true}).isDisabled());
  await secretInput.fill(keyA);
  await auth2.getByRole("button",{name:"Mostrar chave",exact:true}).click();
  assert.equal(await secretInput.getAttribute("type"),"text");
  await auth2.getByRole("button",{name:"Ocultar chave",exact:true}).click();
  assert.equal(await secretInput.getAttribute("type"),"password");
  await auth2.getByRole("button",{name:"CRIAR E VINCULAR",exact:true}).click();
  const code2=auth2.getByRole("button",{name:"Copiar código temporário de Login 2"}),code3=auth3.getByRole("button",{name:"Copiar código temporário de Login 3"});
  await code2.waitFor();await code3.waitFor();
  assert.equal((await code2.innerText()).trim(),generateTotp(keyA,virtualNow).code);
  assert.equal((await code3.innerText()).trim(),generateTotp(keyB,virtualNow).code);
  assert.equal(await note.inputValue(),"Rascunho sintético não salvo");
  assert.equal(rows[0].loginNotes,"");assert.equal(rows[1].authCode,keyB);
  await auth2.locator('[aria-label="QR Code do autenticador gerado automaticamente"]').waitFor();
  await auth2.getByRole("button",{name:"Ampliar QR gerado"}).click();
  await auth2.getByRole("dialog",{name:"QR de Login 2"}).waitFor();
  await auth2.getByRole("button",{name:"Fechar QR"}).click();
  assert.equal(await auth2.getByRole("timer").count(),1);assert.equal(await auth3.getByRole("timer").count(),1);
  const oldCode=generateTotp(keyA,virtualNow).code;
  const nextTime=generateTotp(keyA,virtualNow).expiresAt+300;
  const advance=nextTime-virtualNow;virtualNow=nextTime;
  await page.clock.fastForward(advance+500);
  // The regular poll is a fallback if the virtual clock jumps over the boundary.
  await page.clock.fastForward(5100);
  await code2.waitFor();
  await page.waitForFunction(expected=>document.querySelector('[data-additional-login="12"] [data-testid="additional-login-live-code"] button[aria-label^="Copiar código"]')?.textContent?.trim()===expected,generateTotp(keyA,virtualNow).code);
  assert.notEqual(generateTotp(keyA,virtualNow).code,oldCode);
  assert.equal((await code2.innerText()).trim(),generateTotp(keyA,virtualNow).code);
  await page.reload();
  await login2.getByRole("button",{name:/Login 2.*Editar/}).click();
  await login3.getByRole("button",{name:/Login 3.*Editar/}).click();
  await code2.waitFor();await code3.waitFor();
  page.once("dialog",dialog=>dialog.accept());
  await auth2.getByRole("button",{name:"Excluir autenticador de Login 2"}).click();
  await auth2.getByText("Nenhum autenticador vinculado a este login.").waitFor();
  assert.equal(rows[0].authCode,"");assert.equal(rows[1].authCode,keyB);
  assert.equal(await code2.count(),0);await code3.waitFor();
  assert.equal(writes.length,2);assert.equal(writes[1].authenticatorQrAction,"delete");
  assert.deepEqual(errors,[]);
  console.log("PASS "+width+": server clock skew "+skew+"ms, link, live code, QR, rollover, reload and isolated delete; synthetic data only");
  await context.close();
 }
}finally{
 if(browser)await browser.close();
 if(server?.pid){try{process.kill(-server.pid,"SIGTERM");}catch{}}
 for(const file of files)await rm(file,{force:true});
 if(output)await rm(output,{recursive:true,force:true});
}
