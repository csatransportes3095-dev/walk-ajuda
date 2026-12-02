import express from "express";
import { createRequire } from "node:module";
import path from "node:path";
import fs from "node:fs/promises";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { registerChassiCoreDocument } from "../server/chassiCoreDocument";
import { DEFAULT_MAINTENANCE_MANIFEST } from "../shared/maintenanceManifest";

const requireBrowser=createRequire("/tmp/chassicore-browser/package.json");
const {chromium}=requireBrowser("playwright");
const app=express();
const dist=path.resolve("dist/public");
app.use(express.json());
let adminAuthorized=true,customerPhone:null|string=null,maintenance=false;
let cents:number|null=null,revision=0;
let serviceProducts:any[]=[];
let serviceHistory:any[]=[];
let serviceInterest=false;
let capacityRemaining=0;
let capacityEvents:any[]=[];
const brand={code:"11111111-1111-4111-8111-111111111111",name:"Citroën"};
const other={code:"22222222-2222-4222-8222-222222222222",name:"BYD"};
const model={code:"33333333-3333-4333-8333-333333333333",name:"Song Pro GS Híbrido"};
app.get("/api/chassicore/access",(_req,res)=>res.json({maintenance,title:"Manutenção",message:"Teste isolado"}));
app.get("/api/chassicore/admin/access",(_req,res)=>adminAuthorized?res.json({authorized:true}):res.status(403).json({error:"Acesso administrativo necessário."}));
app.get("/api/chassicore/session",(_req,res)=>res.json({phone:customerPhone}));
app.post("/api/chassicore/login",(req,res)=>{assert.equal(req.body.phone,"11900000000");customerPhone=req.body.phone;res.json({phone:customerPhone});});
app.post("/api/chassicore/logout",(_req,res)=>{customerPhone=null;res.json({success:true});});
app.get("/api/chassicore/catalog/config",(_req,res)=>res.json({interestEnabled:false,salesEnabled:false}));
app.get("/api/chassicore/service/requests",(_req,res)=>res.json({requests:[]}));
app.get("/api/fipe/catalog/brands",(_req,res)=>res.json([brand,other]));
app.get("/api/fipe/catalog/brands/:brand/models",(req,res)=>{assert.equal(req.params.brand,other.code);assert.ok(req.query.year);res.json([model]);});
app.get("/api/chassicore/catalog/product",(_req,res)=>res.json({product:null,appointment:null,chargesEnabled:false}));
app.get("/api/chassicore/appointments",(_req,res)=>res.json({orders:[]}));
app.get("/api/chassicore/admin/operations/capacity",(_req,res)=>res.json({items:serviceProducts.map(p=>({productId:p.id,brandName:p.brandName,modelName:p.modelName,year:p.year,manufacture:p.manufacture,availability:p.availability,remaining:capacityRemaining})),next:null}));
app.get("/api/chassicore/admin/operations/movements",(_req,res)=>res.json({entries:capacityEvents}));
app.post("/api/chassicore/admin/operations/replenish",(req,res)=>{assert.deepEqual(req.body,{items:[{productId:1,quantity:10}]});capacityRemaining+=10;capacityEvents=[{id:1,productId:1,brandName:other.name,modelName:model.name,delta:10,reason:"replenish",orderId:null,createdAt:new Date().toISOString()}];res.json({success:true,items:1});});
app.get("/api/chassicore/admin/operations/orders",(_req,res)=>res.json({orders:[],next:null}));
app.get("/api/chassicore/admin/operations/finance",(_req,res)=>res.json({summary:{completed:0,receivedCount:0,receivedCents:0,outstandingCents:0},receipts:[],automaticCharges:false}));
app.get("/api/chassicore/admin/products/settings",(_req,res)=>res.json({interestEnabled:serviceInterest}));
app.post("/api/chassicore/admin/products/settings",(req,res)=>{serviceInterest=req.body.interestEnabled;res.json({interestEnabled:serviceInterest});});
app.get("/api/chassicore/admin/products",(_req,res)=>res.json({products:serviceProducts,next:null}));
app.post("/api/chassicore/admin/products",(req,res)=>{
  const {vehicle,details}=req.body;
  assert.equal(vehicle.brand,other.code);assert.equal(vehicle.model,model.code);assert.equal(details.priceCents,2500);
  const product={...vehicle,...details,id:1,brandName:other.name,modelName:model.name,revision:1,updatedAt:new Date().toISOString()};
  serviceProducts=[product];serviceHistory=[{...details,revision:1,changedAt:product.updatedAt}];res.status(201).json({product});
});
app.post("/api/chassicore/admin/products/:id",(req,res)=>{
  assert.equal(req.body.expectedRevision,1);assert.equal(req.body.details.priceCents,3500);
  const product={...serviceProducts[0],...req.body.details,revision:2,updatedAt:new Date().toISOString()};
  serviceProducts=[product];serviceHistory.unshift({...req.body.details,revision:2,changedAt:product.updatedAt});res.json({product});
});
app.get("/api/chassicore/admin/products/:id/history",(_req,res)=>res.json({entries:serviceHistory}));
app.get("/api/chassicore/admin/catalog/config",(_req,res)=>res.json({productId:null,interestEnabled:false,drafts:[],options:[],invalidReference:false}));
app.get("/api/chassicore/admin/finance/config",(_req,res)=>res.json({consultationEstimateCents:cents,revision,provider:"manual",providerConfigurationReady:true,chargesEnabled:false,paymentIntegration:"not_connected"}));
app.get("/api/chassicore/admin/finance/history",(_req,res)=>res.json({entries:[],chargesEnabled:false}));
app.post("/api/chassicore/admin/finance/config",(req,res)=>{assert.equal(req.body.expectedRevision,revision);cents=req.body.consultationEstimateCents;revision++;res.json({chargesEnabled:false});});
app.get("/api/chassicore/admin/accounts",(_req,res)=>res.json({accounts:[],next:null}));
app.get("/api/chassicore/admin/service/requests",(_req,res)=>res.json({requests:[]}));
app.get("/api/chassicore/admin/catalog/demand",(_req,res)=>res.json({demand:[]}));
app.get("/api/site-access/session",(_req,res)=>res.json({required:false,authorized:true}));
// Minimal H2 startup fixtures, not business-operation tests.
app.all("/api/trpc/:procedures",(req,res)=>{
  const response=req.params.procedures.split(",").map(name=>{
    const data=name==="maintenanceManifest.get"?DEFAULT_MAINTENANCE_MANIFEST:name==="settings.getAll"?{}:name==="adminAuth.check"?{isAdmin:false}:name==="homeButtons.listPublic"?[]:name==="customerPassword.authMode"?{passwordless:false}:null;
    return {result:{data:{json:data}}};
  });
  res.json(req.query.batch==="1"?response:response[0]);
});
app.use("/api",(_req,res)=>res.status(404).json({error:"Fixture not defined"}));
registerChassiCoreDocument(app,dist);
app.use(express.static(dist,{index:false}));
app.get("*",(_req,res)=>res.sendFile(path.join(dist,"index.html")));
let server:Server;
await new Promise<void>((resolve,reject)=>{server=app.listen(0,"127.0.0.1",resolve);server.once("error",reject);});
const address=server!.address();
if(!address||typeof address==="string")throw Error("Local browser fixture failed");
const origin="http://127.0.0.1:"+address.port;
let browser:any;
let diagnosticPage:any;
let stage="startup";
try{
  browser=await chromium.launch({headless:true});
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:"block"});
  const page=await context.newPage();
  diagnosticPage=page;
  page.setDefaultTimeout(15000);
  const errors:string[]=[];
  page.on("pageerror",(error:Error)=>{errors.push(error.message);console.error("[browser pageerror]",error.stack||error.message);});
  page.on("console",(message:any)=>{if(message.type()==="error"||message.type()==="warning")console.log("[browser "+message.type()+"]",message.text());});
  page.on("requestfailed",(request:any)=>{console.error("[browser requestfailed]",new URL(request.url()).pathname,request.failure()?.errorText);});
  page.on("response",(response:any)=>{const url=new URL(response.url());if(url.origin===origin&&(url.pathname.startsWith("/api/chassicore")||url.pathname.startsWith("/assets/chassicore")||response.status()>=400)){console.log("[browser HTTP]",response.status(),url.pathname,response.headers()["content-type"]||"");}});
  const external:string[]=[];
  await context.route("**/*",async(route:any)=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin){external.push(url.origin);await route.abort();return;}
    await route.continue();
  });
  async function open(pathname:string){
    stage="document "+pathname;
    const document=await fetch(origin+pathname);
    const html=await document.text();
    assert.equal(document.status,200,"HTTP document error");
    assert.ok(html.includes('id="chassicore-app"'),"Wrong HTML served at "+pathname);
    assert.ok(!html.includes("route-fallback-guard"),"H2 route script loaded in ChassiCore HTML");
    const scripts=[...html.matchAll(/<script[^>]+src="([^"]+)"[^>]*>/g)].map(m=>m[1]);
    assert.ok(scripts.some(src=>src.startsWith("/assets/chassicore-")),"Compiled ChassiCore JS missing");
    for(const src of scripts){
      const asset=await fetch(new URL(src,origin));
      assert.equal(asset.status,200,"Missing JS "+src);
      assert.match(asset.headers.get("content-type")||"",/javascript/,"Wrong JS MIME "+src);
    }
    const response=await page.goto(origin+pathname,{waitUntil:"domcontentloaded"});
    assert.ok(response?.ok(),"HTTP error on "+pathname);
    console.log("[document]",pathname,await page.title(),scripts.join(","));
  }
  async function core(){
    stage="React mount "+new URL(page.url()).pathname;
    await page.locator('[data-chassicore-root], [data-chassicore-boot="error"], [data-chassicore-boot="render-error"], [data-chassicore-boot="invalid-route"]').first().waitFor({state:"visible",timeout:15000});
    assert.equal(await page.locator("[data-chassicore-root]").count(),1,"React did not reach ready state");
    assert.deepEqual(errors,[],"JavaScript initialization errors");
    await page.locator("[data-chassicore-root]").waitFor({state:"visible",timeout:15000});
    assert.equal(await page.title(),"ChassiCore");
    assert.equal(await page.locator("#root").count(),0);
    assert.equal(await page.locator('script[src*="route-fallback-guard"]').count(),0);
  }
  await open("/chassicore");
  await core();
  stage="customer login";
  await page.getByRole("heading",{name:"Entrar",exact:true}).waitFor();
  assert.equal(new URL(page.url()).pathname,"/chassicore");
  await page.getByLabel("Telefone",{exact:true}).fill("11900000000");
  await page.getByLabel("Senha",{exact:true}).fill("Synthetic-password-only");
  await page.getByRole("button",{name:"ENTRAR",exact:true}).click();
  stage="customer FIPE search";
  await page.getByRole("combobox",{name:"Marca",exact:true}).fill("by");
  await page.getByRole("option",{name:"BYD",exact:true}).click();
  await page.getByRole("combobox",{name:"Modelo / versão",exact:true}).fill("gs hibrido");
  await page.getByRole("option",{name:model.name,exact:true}).click();
  await page.getByText("Veículo selecionado:",{exact:false}).waitFor();
  await page.reload({waitUntil:"domcontentloaded"});
  await core();
  assert.equal(new URL(page.url()).pathname,"/chassicore");
  await page.getByRole("button",{name:"Sair",exact:true}).click();
  await page.getByRole("heading",{name:"Entrar",exact:true}).waitFor();
  console.log("PASS customer direct route, login UI, searchable FIPE, reload, logout");
  maintenance=true;
  await open("/chassicore/");
  await page.getByText("Manutenção",{exact:true}).waitFor();
  assert.equal(await page.locator("[data-chassicore-root]").count(),0);
  maintenance=false;
  console.log("PASS standalone maintenance gate");
  await open("/adm/chassicore");
  await core();
  for(const name of ["Produtos e valores","Capacidade e lote","Pedidos presenciais","Catálogo FIPE","Gerenciar clientes","Atendimentos","Modelos procurados","Financeiro"]){
    stage="admin menu "+name;
    await page.getByRole("button",{name:new RegExp(name)}).click();
    if(name==="Produtos e valores"){
      await page.getByRole("heading",{name:"Cadastrar produto",exact:true}).waitFor();
      await page.getByRole("combobox",{name:"Marca",exact:true}).fill("byd");
      await page.getByRole("option",{name:"BYD",exact:true}).click();
      await page.getByRole("combobox",{name:"Modelo / versão",exact:true}).fill("song");
      await page.getByRole("option",{name:model.name,exact:true}).click();
      await page.getByLabel("Descrição do atendimento",{exact:true}).fill("Atendimento autorizado de teste");
      await page.getByLabel("Preço do atendimento (R$)",{exact:true}).fill("25,00");
      await page.getByLabel("Disponibilidade",{exact:true}).selectOption("available");
      await page.getByRole("button",{name:"Cadastrar produto",exact:true}).click();
      await page.getByText("Produto cadastrado.",{exact:true}).waitFor();
      await page.getByRole("button",{name:"Editar produto",exact:true}).click();
      await page.getByLabel("Preço do atendimento (R$)",{exact:true}).fill("35,00");
      await page.getByLabel("Disponibilidade",{exact:true}).selectOption("unavailable");
      await page.getByRole("button",{name:"Salvar alterações",exact:true}).click();
      await page.getByText("Produto atualizado.",{exact:true}).waitFor();
      await page.getByRole("button",{name:"Ver histórico",exact:true}).click();
      await page.getByRole("heading",{name:"Histórico do produto",exact:true}).waitFor();
      assert.equal(serviceProducts[0].priceCents,3500);
      assert.equal(serviceHistory.length,2);
      console.log("PASS independent product create, edit, availability, history");
    }
    if(name==="Capacidade e lote"){
      await page.getByRole("heading",{name:"Adicionar vagas de atendimento"}).waitFor();
      await page.getByLabel("Produto 1",{exact:true}).selectOption("1");
      await page.getByRole("button",{name:"Salvar lote de vagas"}).click();
      await page.getByText("Vagas adicionadas.",{exact:true}).waitFor();
      await page.getByText("10 vagas restantes",{exact:true}).waitFor();
      console.log("PASS bulk appointment capacity UI and movement history");
    }
    if(name==="Pedidos presenciais")await page.getByRole("heading",{name:"Pedidos e conferência presencial"}).waitFor();
    if(name==="Financeiro")await page.getByRole("heading",{name:"Financeiro dos atendimentos"}).waitFor();
    if(name==="Catálogo FIPE"){
      await page.getByRole("combobox",{name:"Marca",exact:true}).fill("citroen");
      await page.getByRole("option",{name:"Citroën",exact:true}).waitFor();
      await page.getByRole("combobox",{name:"Marca",exact:true}).fill("byd");
      await page.getByRole("option",{name:"BYD",exact:true}).click();
      await page.getByRole("combobox",{name:"Modelo / versão",exact:true}).fill("song");
      await page.getByRole("option",{name:model.name,exact:true}).click();
    }
    await page.getByRole("button",{name:"Voltar aos menus",exact:true}).click();
  }
  assert.deepEqual(errors,[],"Browser runtime errors in standalone ChassiCore");
  assert.deepEqual(external,[],"Standalone module should not request external resources");
  console.log("PASS admin menus, product registration and mobile FIPE search");
  adminAuthorized=false;
  await open("/adm/chassicore/");
  await page.waitForURL(origin+"/admin/login",{timeout:15000});
  console.log("PASS denied standalone admin redirects to existing login");
  // Separate page with fresh browser state, only the existing H2 landing boot.
  stage="H2 home boot";
  const home=await context.newPage();
  diagnosticPage=home;
  const homeErrors:string[]=[];
  home.on("pageerror",(e:Error)=>{homeErrors.push(e.message);console.error("[H2 pageerror]",e.stack||e.message);});
  await home.goto(origin+"/",{waitUntil:"domcontentloaded"});
  await home.locator('nav[aria-label="Rotas do H2 Colombiano"]').waitFor({state:"attached",timeout:20000});
  assert.equal(await home.locator("#chassicore-app").count(),0);
  assert.equal(new URL(home.url()).pathname,"/");
  assert.deepEqual(homeErrors,[],"H2 startup JavaScript errors");
  console.log("PASS H2 home boot and route separation");
}catch(error){
  console.error("[smoke failure stage]",stage,error);
  if(diagnosticPage){
    console.error("[smoke URL]",diagnosticPage.url());
    console.error("[smoke body]",(await diagnosticPage.locator("body").innerText({timeout:2000}).catch(()=>"(unavailable)")).slice(0,1500));
    console.error("[smoke state]",await diagnosticPage.locator("[data-chassicore-boot]").first().getAttribute("data-chassicore-boot",{timeout:1000}).catch(()=>null));
    await fs.mkdir("chassicore-test-output",{recursive:true});
    await diagnosticPage.screenshot({path:"chassicore-test-output/failure.png",timeout:3000}).catch(()=>undefined);
  }
  throw error;
}finally{
  if(browser)await browser.close();
  server!.closeAllConnections();
  await new Promise<void>(resolve=>server!.close(()=>resolve()));
}
