import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {mkdir,writeFile,rm} from "node:fs/promises";
import path from "node:path";
import {chromium} from "playwright";

// Actual dashboard, actual application CSS and actual tRPC client. Synthetic
// responses only. No login, production requests, financial writes or database.
const root=process.cwd(),origin="http://127.0.0.1:4176";
const html=path.join(root,"client","h2-cards-visual-fixture.html");
const entry=path.join(root,"client","src","h2-cards-visual-fixture.tsx");
const output=path.join(root,"h2-cards-visual-artifacts");
const entrySource='import {createRoot} from "react-dom/client";\nimport {QueryClient,QueryClientProvider} from "@tanstack/react-query";\nimport {httpBatchLink} from "@trpc/client";\nimport superjson from "superjson";\nimport {trpc} from "./lib/trpc";\nimport "./index.css";\nimport Dashboard from "./pages/CartaoDashboardPage";\nconst queryClient=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}});\nconst client=trpc.createClient({links:[httpBatchLink({url:"/api/trpc",transformer:superjson})]});\ncreateRoot(document.getElementById("root")!).render(<trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><Dashboard/></QueryClientProvider></trpc.Provider>);\n';
const current={id:11,competencia:"2026-12",closingDate:"2026-12-28",dueDate:"2027-01-05",remainingAmount:400,status:"ABERTA"};
const next={id:12,competencia:"2027-01",closingDate:"2027-01-28",dueDate:"2027-02-05",remainingAmount:200,status:"ABERTA"};
const past={id:10,competencia:"2026-11",closingDate:"2026-11-28",dueDate:"2026-12-05",remainingAmount:400,paidAmount:600,status:"VENCIDA"};
const legacy={id:21,competencia:"2026-12",closingDate:"2026-12-25",dueDate:"2027-01-10",remainingAmount:0,legacyPaidAmount:800,status:"PAGA",requiresReview:1};
const cards=[
 {id:1,nome:"Cartão A",banco:"Banco de teste",bandeira:"visa",corCartao:"purple",limiteTotal:5000,limiteDisponivel:3000,fechamentoDia:28,vencimentoDia:5,invoices:[current,next],faturaAtualInvoice:current,proximaFaturaInvoice:next,faturasVencidas:[]},
 {id:2,nome:"Cartão B com histórico",corCartao:"blue",limiteTotal:3000,limiteDisponivel:2200,fechamentoDia:25,vencimentoDia:10,invoices:[{...past,id:20},legacy],faturaAtualInvoice:legacy,proximaFaturaInvoice:null,faturasVencidas:[{...past,id:20}]},
 {id:3,nome:"CartãoMuitoLongoSemEspaco".repeat(4),corCartao:"green",limiteTotal:99999999.99,limiteDisponivel:10,fechamentoDia:28,vencimentoDia:5,invoices:[{...current,id:31,remainingAmount:99999989.99}],faturaAtualInvoice:{...current,id:31,remainingAmount:99999989.99},proximaFaturaInvoice:null,faturasVencidas:[]}
];
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let server,browser;const created=[];
async function noOverflow(page,label){
 const size=await page.evaluate(()=>({scroll:Math.max(document.documentElement.scrollWidth,document.body.scrollWidth),width:innerWidth}));
 assert(size.scroll<=size.width+2,label+" horizontal overflow: "+JSON.stringify(size));
}
try{
 await writeFile(html,'<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>H2 Cartões fixture</title></head><body><div id="root"></div><script type="module" src="/src/h2-cards-visual-fixture.tsx"></script></body></html>',{flag:"wx"});created.push(html);
 await writeFile(entry,entrySource,{flag:"wx"});created.push(entry);
 await mkdir(output,{recursive:true});
 server=spawn("pnpm",["exec","vite","--host","127.0.0.1","--port","4176","--strictPort"],{cwd:root,env:{...process.env,NODE_ENV:"production"},stdio:"inherit",detached:true});
 let ready=false;
 for(let i=0;i<90;i++){if(server.exitCode!==null)throw Error("Fixture exited");try{if((await fetch(origin+"/h2-cards-visual-fixture.html")).ok){ready=true;break;}}catch{}await delay(1000);}
 assert(ready,"Vite not ready");
 browser=await chromium.launch({headless:true});
 for(const [width,height] of [[320,640],[360,740],[390,844],[768,1024],[1280,800]]){
  const context=await browser.newContext({viewport:{width,height},deviceScaleFactor:1,timezoneId:"America/Sao_Paulo",reducedMotion:"reduce"});
  const page=await context.newPage(),errors=[],unexpected=[];
  page.on("pageerror",e=>errors.push(e.message));
  await page.clock.setFixedTime(new Date("2026-12-27T15:00:00Z"));
  let mode="cards", releaseList; const listGate=new Promise(resolve=>{releaseList=resolve});
  await context.route("**/*",async route=>{
   const url=new URL(route.request().url());
   if(url.origin!==origin)return route.abort();
   if(!url.pathname.startsWith("/api/trpc/"))return route.continue();
   const names=url.pathname.slice("/api/trpc/".length).split(",");
   if(route.request().method()!=="GET"||names.some(n=>!["cartoes.auth.me","cartoes.cartoes.catalog","cartoes.cartoes.list"].includes(n))){
    unexpected.push(route.request().method()+" "+names.join(","));return route.abort();
   }
   if(mode==="error"&&names.includes("cartoes.cartoes.list"))return route.fulfill({status:503,contentType:"application/json",body:JSON.stringify({error:{message:"Fixture offline",code:-32603,data:{code:"INTERNAL_SERVER_ERROR",httpStatus:503}}})});
   if(mode==="cards"&&names.includes("cartoes.cartoes.list")) await listGate;
   const results=names.map(n=>({result:{data:{json:n==="cartoes.auth.me"?{id:1,name:"Cliente de teste"}:mode==="empty"?[]:n==="cartoes.cartoes.catalog"?cards.map(({id,nome,banco,corCartao,bandeira})=>({id,nome,banco,corCartao,bandeira})):cards}}}));
   return route.fulfill({status:200,contentType:"application/json",body:JSON.stringify(url.searchParams.get("batch")==="1"?results:results[0])});
  });
  const start=()=>page.goto(origin+"/h2-cards-visual-fixture.html");
  await start();
  const summary=page.getByRole("region",{name:"Resumo financeiro dos cartões"});
  await page.getByText("Saldos não confirmados",{exact:true}).first().waitFor();
  assert.equal(await summary.count(),0,"Do not display invented balances before full data");
  await noOverflow(page,width+" progressive catalog");
  releaseList();
  await summary.waitFor();
  await page.getByRole("region",{name:"Faturas vencidas"}).waitFor();
  assert.match(await summary.innerText(),/Baixas históricas a conferir/);
  await noOverflow(page,width+" dashboard");
  await page.screenshot({path:path.join(output,width+"-dashboard.png"),fullPage:true});
  await page.getByRole("button",{name:"Ocultar valores financeiros"}).click();
  assert(!(await summary.innerText()).includes("R$"),"privacy summary leaked currency");
  assert.equal(await page.getByRole("region",{name:"Inteligência de cartões"}).count(),0);
  await page.getByRole("button",{name:"Mostrar valores financeiros"}).click();
  const search=page.getByRole("textbox",{name:"Pesquisar cartões"});
  await search.fill("inexistente");
  await page.getByText("Nenhum cartão encontrado.",{exact:true}).waitFor();
  await search.fill("");
  await page.getByRole("button",{name:"Simular compra",exact:true}).click();
  await page.getByLabel("Valor total da compra (R$)",{exact:true}).fill("1500");
  await page.getByRole("combobox",{name:"Parcelamento",exact:true}).selectOption("6");
  assert.equal(await page.getByRole("combobox",{name:"Parcelamento",exact:true}).inputValue(),"6");
  await page.getByText("Maior prazo entre opções elegíveis",{exact:true}).waitFor();
  await page.getByText("Impacto simulado · Cartão A",{exact:true}).waitFor();
  assert.match(await page.getByRole("region",{name:"Inteligência de cartões"}).innerText(),/Limite insuficiente/);
  await noOverflow(page,width+" smart");
  await page.screenshot({path:path.join(output,width+"-smart.png"),fullPage:true});
  const tools=page.getByRole("region",{name:"Inteligência de cartões"});
  await tools.getByRole("button",{name:"Agenda",exact:true}).click();
  await tools.getByText("Próximos 60 dias",{exact:true}).waitFor();
  await noOverflow(page,width+" agenda");
  await tools.getByRole("button",{name:"12 meses",exact:true}).click();
  await tools.getByText("Compromissos por vencimento",{exact:true}).waitFor();
  await noOverflow(page,width+" projection");
  await page.getByRole("button",{name:"Novo cartão",exact:true}).click();
  await page.getByText("Novo Cartão",{exact:true}).waitFor();
  await noOverflow(page,width+" create sheet");
  await page.getByRole("button",{name:"✕",exact:true}).click();
  // The dashboard uses existing route links; don't mount another module here.
  await page.getByRole("navigation",{name:"Navegação de cartões"}).getByRole("button",{name:"Despesas",exact:true}).click();
  assert.equal(new URL(page.url()).pathname,"/cartoes/despesas");
  mode="empty";await start();await page.getByText("Nenhum cartão cadastrado",{exact:true}).waitFor();await noOverflow(page,width+" empty");
  mode="error";await start();await page.getByRole("button",{name:"Tentar novamente",exact:true}).waitFor();await noOverflow(page,width+" error");
  assert.deepEqual(unexpected,[],"Unexpected API requests");assert.deepEqual(errors,[],"Browser errors");
  console.log("PASS viewport "+width+"x"+height+" — dashboard, privacy, search, smart, agenda, projection, create sheet, navigation, empty and error");
  await context.close();
 }
}finally{
 if(browser)await browser.close();
 if(server?.pid){try{process.kill(-server.pid,"SIGTERM")}catch{}}
 for(const file of created)await rm(file,{force:true});
}
