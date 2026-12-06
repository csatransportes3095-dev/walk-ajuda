import express from "express";
import { createRequire } from "node:module";
import path from "node:path";
import fs from "node:fs/promises";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { registerChassiCoreDocument } from "../server/chassiCoreDocument";
import { DEFAULT_MAINTENANCE_MANIFEST } from "../shared/maintenanceManifest";

const requireBrowser=createRequire(path.resolve(process.env.CHASSICORE_BROWSER_PACKAGE||"node_modules/playwright/package.json"));
const {chromium}=requireBrowser("playwright");
const app=express();
const dist=path.resolve("dist/public");
app.use(express.json());
let adminAuthorized=true,customerPhone:null|string=null,maintenance=false;
let interestEnabled=true,supplierChannelUrl="https://supplier.example",settingsRevision=1;
let professionalStatus:null|"pending"|"approved"|"rejected"=null;
let vehicleCases:any[]=[];
let references:any[]=[];
let movements:any[]=[];
let orders:any[]=[];
const brand={code:"11111111-1111-4111-8111-111111111111",name:"Citroën"};
const other={code:"22222222-2222-4222-8222-222222222222",name:"BYD"};
const model={code:"33333333-3333-4333-8333-333333333333",name:"Song Pro GS Híbrido"};
let nextProductId=2;
function makeProduct(id:number,overrides:Record<string,unknown>={}){
  return {
    id,brand:other.code,model:model.code,brandName:other.name,modelName:model.name,year:2026,manufacture:2025,
    version:"Versão protegida smoke",description:"Produto comercial sintético para teste visual.",
    priceCents:2500,status:"active",supplierId:"Fornecedor de teste",supplierReference:"REF-PRINCIPAL",
    protectedSupply:true,stockQuantity:3,reservedQuantity:0,availableQuantity:3,revision:1,stockRevision:1,
    ...overrides,
  };
}
let products:any[]=[makeProduct(1)];
let productHistory:any[]=[{productId:1,revision:1,version:products[0].version,priceCents:2500,status:"active",changedAt:new Date().toISOString()}];
app.get("/api/chassicore/access",(_req,res)=>res.json({maintenance,title:"Manutenção",message:"Teste isolado"}));
app.get("/api/chassicore/admin/access",(_req,res)=>adminAuthorized?res.json({authorized:true}):res.status(403).json({error:"Acesso administrativo necessário."}));
app.get("/api/chassicore/session",(_req,res)=>res.json({phone:customerPhone}));
app.post("/api/chassicore/login",(req,res)=>{assert.equal(req.body.phone,"11900000000");customerPhone=req.body.phone;res.json({phone:customerPhone});});
app.post("/api/chassicore/logout",(_req,res)=>{customerPhone=null;res.json({success:true});});
app.get("/api/chassicore/catalog/config",(_req,res)=>res.json({interestEnabled,salesEnabled:false}));
app.post("/api/chassicore/catalog/interest",(_req,res)=>res.json({success:true,salesEnabled:false}));
app.get("/api/fipe/catalog/brands",(_req,res)=>res.json([brand,other]));
app.get("/api/fipe/catalog/brands/:brand/models",(req,res)=>{assert.equal(req.params.brand,other.code);assert.ok(req.query.year);res.json([model]);});
app.get("/api/chassicore/catalog/commercial",(req,res)=>{
  if(!customerPhone)return res.status(401).json({error:"Entre novamente na sua conta."});
  res.json({products:products.filter(item=>item.status!=="inactive").map(({supplierId,supplierReference,...item})=>{
    const vehicleAuthorization=vehicleCases.find(entry=>entry.productId===item.id)||null;
    const supplierAccessAuthorized=!item.protectedSupply||
      (professionalStatus==="approved"&&vehicleAuthorization?.status==="approved");
    return {
      ...item,professionalAuthorizationStatus:professionalStatus||"pending",
      vehicleAuthorization,supplierChannelUrl:supplierAccessAuthorized?supplierChannelUrl||null:null,
    };
  }),chargesEnabled:false});
});
app.get("/api/chassicore/authorization/status",(_req,res)=>res.json({
  professional:professionalStatus?{id:1,status:professionalStatus,revision:professionalStatus==="pending"?1:2}:null,
  vehicles:vehicleCases,
}));
app.post("/api/chassicore/authorization/professional",(req,res)=>{
  assert.ok(req.body.evidenceReference);professionalStatus="pending";
  res.status(201).json({id:1,status:"pending",revision:1});
});
app.post("/api/chassicore/authorization/vehicle",(req,res)=>{
  if(professionalStatus!=="approved")return res.status(409).json({error:"A autorização profissional precisa ser aprovada."});
  const item={id:1,productId:req.body.productId,status:"pending",revision:1};vehicleCases=[item];
  res.status(201).json(item);
});
app.get("/api/chassicore/wallet",(_req,res)=>customerPhone
  ?res.json({balanceCents:0,ledger:[],chargesEnabled:false})
  :res.status(401).json({error:"Entre novamente na sua conta."}));
app.get("/api/chassicore/consultations",(_req,res)=>customerPhone
  ?res.json({consultations:[]})
  :res.status(401).json({error:"Entre novamente na sua conta."}));
app.get("/api/chassicore/orders",(_req,res)=>res.json({orders}));
app.post("/api/chassicore/orders",(_req,res)=>res.status(503).json({error:"Checkout indisponível. Nenhuma cobrança ou pedido foi criado."}));
app.get("/api/chassicore/admin/commerce/dashboard",(_req,res)=>res.json({
  products:{total:products.length,active:products.length,available:products.length,replenishment:0},
  orders:{total:orders.length,pending:0,approved:0,other:0},payments:{provider:"not_connected",chargesEnabled:false},
}));
app.get("/api/chassicore/admin/commerce/products",(req,res)=>{
  const protectedOnly=req.query.protected==="true";
  const search=String(req.query.search||"").toLowerCase();
  const matches=products.filter(item=>(!protectedOnly||item.protectedSupply)&&
    (!search||`${item.brandName} ${item.modelName} ${item.version} ${item.description}`.toLowerCase().includes(search)));
  res.json({products:matches,next:null});
});
app.post("/api/chassicore/admin/commerce/products",(req,res)=>{
  const {vehicle,details}=req.body;
  assert.equal(vehicle.brand,other.code);assert.equal(vehicle.model,model.code);assert.equal(details.priceCents,2500);
  const {initialStock=0,...commercial}=details;
  const product=makeProduct(nextProductId++,{
    ...vehicle,...commercial,stockQuantity:initialStock,reservedQuantity:0,availableQuantity:initialStock,
    revision:1,stockRevision:1,
  });
  products.push(product);productHistory.push({productId:product.id,revision:1,version:product.version,priceCents:product.priceCents,status:product.status,changedAt:new Date().toISOString()});
  res.status(201).json({product});
});
app.post("/api/chassicore/admin/commerce/products/:id",(req,res)=>{
  const id=Number(req.params.id),index=products.findIndex(item=>item.id===id);
  if(index<0)return res.status(404).json({error:"Produto não encontrado."});
  const product={...products[index],...req.body.details,revision:products[index].revision+1};
  products[index]=product;productHistory.unshift({productId:id,revision:product.revision,version:product.version,priceCents:product.priceCents,status:product.status,changedAt:new Date().toISOString()});
  res.json({product});
});
app.get("/api/chassicore/admin/commerce/products/:id/history",(req,res)=>res.json({entries:productHistory.filter(item=>item.productId===Number(req.params.id))}));
app.get("/api/chassicore/admin/commerce/availability",(_req,res)=>res.json({items:products.map(item=>({...item,availability:item.availableQuantity>0?"available":"replenishment"}))}));
app.post("/api/chassicore/admin/commerce/products/:id/stock",(req,res)=>{
  const product=products.find(item=>item.id===Number(req.params.id));
  if(!product)return res.status(404).json({error:"Produto não encontrado."});
  if(product.stockRevision!==req.body.expectedStockRevision)return res.status(409).json({error:"Estoque alterado."});
  product.stockQuantity+=req.body.delta;product.availableQuantity=product.stockQuantity-product.reservedQuantity;product.stockRevision++;
  movements.unshift({type:"stock",action:req.body.reason,brandName:product.brandName,modelName:product.modelName,delta:req.body.delta,stockQuantity:product.stockQuantity,reservedQuantity:product.reservedQuantity,createdAt:new Date().toISOString()});
  res.json({stockQuantity:product.stockQuantity,stockRevision:product.stockRevision});
});
app.get("/api/chassicore/admin/commerce/references",(req,res)=>res.json({entries:references.filter(item=>!req.query.productId||item.productId===Number(req.query.productId))}));
app.post("/api/chassicore/admin/commerce/references/import",(req,res)=>{
  const incoming=req.body.rows as Array<{productId:number;referenceCode:string;status:string}>;
  const seen=new Set<string>();
  for(const item of incoming){if(seen.has(item.referenceCode)||references.some(saved=>saved.referenceCode===item.referenceCode))return res.status(409).json({error:"Referência duplicada."});seen.add(item.referenceCode);}
  for(const item of incoming)references.unshift({...item,id:references.length+1,createdAt:new Date().toISOString()});
  res.status(201).json({batchId:"92a26e9e-4e84-4b6f-8db9-f21dfdc64f7e",imported:incoming.length});
});
app.get("/api/chassicore/admin/commerce/orders",(_req,res)=>res.json({orders,next:null,chargesEnabled:false}));
app.get("/api/chassicore/admin/commerce/authorizations",(_req,res)=>res.json({professionals:[],vehicles:[]}));
app.get("/api/chassicore/admin/commerce/finance",(_req,res)=>res.json({
  dailyCents:0,weeklyCents:0,monthlyCents:0,totalCents:0,approvedCount:0,pendingCount:0,
  refundedCents:0,refusedCount:0,expiredCount:0,cancelledCount:0,refundedCount:0,partialRefundCount:0,
  paymentReviewCount:0,paymentReviewCents:0,popular:[],bestSelling:[],chargesEnabled:false,
}));
app.get("/api/chassicore/admin/commerce/movements",(_req,res)=>res.json({entries:movements}));
app.get("/api/chassicore/admin/commerce/settings",(_req,res)=>res.json({
  supplierChannelUrl:supplierChannelUrl||"",revision:settingsRevision,
  checkoutMessage:"A integração ValidraPay está preparada; cobranças reais permanecem desativadas por configuração.",
}));
app.post("/api/chassicore/admin/commerce/settings",(req,res)=>{
  supplierChannelUrl=req.body.supplierChannelUrl;settingsRevision++;
  res.json({revision:settingsRevision});
});
app.get("/api/chassicore/admin/catalog/interest-settings",(_req,res)=>res.json({interestEnabled}));
app.post("/api/chassicore/admin/catalog/interest-settings",(req,res)=>{interestEnabled=req.body.interestEnabled;res.json({interestEnabled});});
app.get("/api/chassicore/admin/catalog/demand",(_req,res)=>res.json({demand:[]}));
app.post("/api/chassicore/admin/commerce/authorizations/professional/:id",(req,res)=>{
  professionalStatus=req.body.status;res.json({status:professionalStatus});
});
app.get("/api/chassicore/admin/accounts",(_req,res)=>res.json({accounts:[],next:null}));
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
  await page.getByText("Recargas reais desativadas por configuração. Nenhuma cobrança foi iniciada.",{exact:true}).waitFor();
  assert.equal(await page.getByRole("button",{name:"Recarregar carteira",exact:true}).isDisabled(),true);
  assert.equal(await page.getByRole("link",{name:"Abrir canal autorizado do fornecedor"}).count(),0);
  await page.getByLabel("Referência opaca do caso de autorização profissional").fill("SMOKE-PROFESSIONAL-CASE");
  await page.getByRole("button",{name:"Solicitar autorização profissional",exact:true}).click();
  await page.getByText("Solicitação profissional enviada para conferência externa.",{exact:true}).waitFor();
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
  const menus=[
    ["Dashboard","Dashboard"],["Cadastrar produtos","Cadastrar produto"],["Gerenciar produtos","Gerenciar produtos"],
    ["Fornecimento protegido","Fornecimento protegido"],["Importação em lote","Importar referências comerciais"],
    ["Disponibilidade","Disponibilidade de produtos"],["Pedidos e vendas","Pedidos e vendas"],
    ["Gerenciar clientes","Gerenciar clientes"],["Autorizações profissionais","Autorizações profissionais"],
    ["Financeiro","Financeiro"],["Modelos procurados","Demanda por veículo"],
    ["Histórico de movimentações","Histórico de movimentações"],["Configurações gerais","Configurações gerais"],
  ];
  for(const [name,heading] of menus){
    stage="admin menu "+name;
    await page.getByRole("button",{name:new RegExp("^"+name,"i")}).click();
    await page.getByText(new RegExp(heading,"i")).first().waitFor();
    if(name==="Cadastrar produtos"){
      await page.getByRole("combobox",{name:"Marca",exact:true}).fill("byd");
      await page.getByRole("option",{name:"BYD",exact:true}).click();
      await page.getByRole("combobox",{name:"Modelo / versão",exact:true}).fill("song");
      await page.getByRole("option",{name:model.name,exact:true}).click();
      await page.getByLabel("Versão comercial",{exact:true}).fill("Versão smoke do painel");
      await page.getByLabel("Descrição comercial",{exact:true}).fill("Produto comercial sintético para validação.");
      await page.getByLabel("Preço unitário (R$)",{exact:true}).fill("25,00");
      await page.getByLabel("Fornecedor",{exact:true}).fill("Fornecedor smoke");
      await page.getByLabel("Referência do fornecedor",{exact:true}).fill("SMOKE-PRIMARY-REF");
      await page.getByRole("checkbox").check();
      await page.getByRole("button",{name:"Cadastrar produto",exact:true}).click();
      await page.getByText("Produto cadastrado.",{exact:true}).waitFor();
      assert.equal(products.length,2);
      console.log("PASS FIPE product creation with protected supply");
    }
    if(name==="Gerenciar produtos"){
      await page.getByLabel("Pesquisar marca, modelo ou versão",{exact:true}).fill("Versão smoke do painel");
      await page.getByRole("button",{name:"Buscar",exact:true}).click();
      await page.getByText("Versão smoke do painel").waitFor();
      const productRow=page.locator("article").filter({hasText:"Versão smoke do painel"}).first();
      await productRow.getByRole("button",{name:"Editar",exact:true}).click();
      await page.getByLabel("Preço unitário (R$)",{exact:true}).fill("35,00");
      await page.getByRole("button",{name:"Salvar alterações",exact:true}).click();
      await page.getByText(/R\$\s*35,00/).waitFor();
      assert.equal(products.find(item=>item.version==="Versão smoke do painel")?.priceCents,3500);
    }
    if(name==="Fornecimento protegido"){
      await page.getByLabel("Referência",{exact:true}).fill("SMOKE-PROTECTED-REF");
      await page.getByRole("button",{name:"Adicionar referência",exact:true}).click();
      await page.getByText("1 referência cadastrada.",{exact:true}).waitFor();
    }
    if(name==="Importação em lote"){
      await page.locator("textarea").fill(`${products[1].id};SMOKE-BULK-REF;available`);
      await page.getByRole("button",{name:"Validar e importar",exact:true}).click();
      await page.getByText(/1 referência\(s\) importada/).waitFor();
    }
    if(name==="Disponibilidade"){
      const productRow=page.locator("article").filter({hasText:"Versão smoke do painel"}).first();
      await productRow.getByLabel("Ajuste de estoque",{exact:true}).fill("3");
      await productRow.getByRole("button",{name:"Registrar",exact:true}).click();
      await page.getByText("Estoque atualizado e movimentação registrada.",{exact:true}).waitFor();
      assert.equal(products.find(item=>item.version==="Versão smoke do painel")?.availableQuantity,3);
    }
    if(name==="Pedidos e vendas")await page.getByText("Nenhum pedido comercial registrado no banco.",{exact:true}).waitFor();
    if(name==="Configurações gerais"){
      await page.getByLabel("URL HTTPS do canal autorizado do fornecedor",{exact:true}).fill("https://supplier.example");
      await page.getByRole("button",{name:"Salvar configuração",exact:true}).click();
      await page.getByText("Canal autorizado atualizado e auditado.",{exact:true}).waitFor();
      await page.getByLabel("Permitir que clientes registrem interesse em modelos indisponíveis").uncheck();
      await page.getByRole("button",{name:"Salvar configuração de interesse",exact:true}).click();
      await page.getByText("Recebimento de interesse atualizado.",{exact:true}).waitFor();
    }
    await page.getByRole("button",{name:"Voltar aos menus",exact:true}).click();
  }
  assert.deepEqual(errors,[],"Browser runtime errors in standalone ChassiCore");
  assert.deepEqual(external,[],"Standalone module should not request external resources");
  console.log("PASS 13 commercial admin menus, product workflow, bulk references, availability and mobile layout");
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
