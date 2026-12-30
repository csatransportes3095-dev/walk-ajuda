import assert from "node:assert/strict";
import {createServer} from "node:http";
import {readFile,mkdir,writeFile} from "node:fs/promises";
import path from "node:path";
import {createRequire} from "node:module";

const require=createRequire(import.meta.url);
const {chromium}=require(process.env.LOAN_PIX_BROWSER);
const dist=path.resolve(process.env.LOAN_PIX_DIST);
const shots=path.resolve(process.env.LOAN_PIX_SCREENSHOTS);
await mkdir(shots,{recursive:true});
const mime={".html":"text/html; charset=utf-8",".js":"text/javascript; charset=utf-8",".css":"text/css; charset=utf-8",".svg":"image/svg+xml"};
const server=createServer(async(req,res)=>{
  try{
    const pathname=new URL(req.url,"http://127.0.0.1").pathname;
    const file=path.resolve(dist,"."+ (pathname==="/"?"/index.html":pathname));
    if(!file.startsWith(dist+path.sep))return res.writeHead(403).end();
    const body=await readFile(file);
    res.writeHead(200,{"content-type":mime[path.extname(file)]||"application/octet-stream"}).end(body);
  }catch{res.writeHead(404).end();}
});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
const origin="http://127.0.0.1:"+server.address().port;
const browser=await chromium.launch({headless:true});
const report=[];
const code="PIX-TESTE-SEM-VALOR-NAO-PAGAVEL-LOAN-VISUAL-0123456789";
const externalId="loan_"+"a".repeat(32);
const now=()=>new Date().toISOString();
function makeStatus(){return{mode:"automatic",serverNow:now(),installmentStatus:"pendente",settled:false,
  quotes:{full:15000,interest:3000},canResume:false,attempt:null};}
function response(data){return JSON.stringify({result:{data:{json:data}}});}
async function scenario(name,width,height,{purpose="full",ttl=300000,transition="settled",clipboard=false,delayed=false,reopen=false}={}){
  const context=await browser.newContext({viewport:{width,height},locale:"pt-BR",deviceScaleFactor:1});
  if(clipboard)await context.grantPermissions(["clipboard-read","clipboard-write"],{origin});
  const page=await context.newPage();
  const errors=[];
  page.on("pageerror",error=>errors.push(error.message));
  let status=makeStatus();
  let postCount=0,recoveryCount=0,queryCount=0,expiresAt=null;
  await context.route("**/*",async route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin)return route.abort(); // no real server, provider, or external network
    if(!url.pathname.startsWith("/mock-trpc/"))return route.continue();
    if(url.pathname.endsWith("loans.getLoanPixStatus")){
      queryCount++;
      return route.fulfill({contentType:"application/json",body:response({...status,serverNow:now()})});
    }
    if(url.pathname.endsWith("loans.createLoanPix")){
      const payload=JSON.parse(route.request().postData()||"{}").json;
      assert.equal(payload.installmentId,1);
      assert.equal(payload.token,"visual-test-token");
      assert.equal(payload.purpose,purpose);
      if(payload.resumeOnly){
        assert.equal(postCount,1,"recovery must follow the original emission");
        assert.equal(payload.resumeExternalId,externalId,"recovery must reuse the same attempt");
        recoveryCount++;
        // Make the expired read visibly asynchronous, like a real bank GET.
        // The UI must not restart the previous QR's timer while this is pending.
        if(expiresAt&&Date.parse(expiresAt)<=Date.now())await new Promise(resolve=>setTimeout(resolve,800));
        // GET-like recovery cannot revert a bank transition or revive an
        // expired code. The simulated bank remains authoritative across polls.
        if(status.attempt&&(!status.attempt.active||status.settled||status.mode!=="automatic"||!status.canResume)){
          return route.fulfill({contentType:"application/json",body:response({externalId,purpose,status:status.attempt.state,
            amountCents:status.attempt.amountCents,pixCopyPaste:null,qrCode:null,expiresAt:null,serverNow:now()})});
        }
      }else{assert.equal(postCount,0,"only one emission is allowed");postCount++;}
      expiresAt??=new Date(Date.now()+ttl).toISOString();
      const amountCents=purpose==="interest"?3000:15000;
      const waiting=delayed&&recoveryCount===0;
      const state=waiting?"posting":"pending";
      status={...status,quotes:{full:null,interest:null},canResume:true,
        attempt:{externalId,purpose,amountCents,state,active:true}};
      return route.fulfill({contentType:"application/json",body:response({externalId,purpose,status:state,
        amountCents,pixCopyPaste:waiting||Date.parse(expiresAt)<=Date.now()?null:code,qrCode:null,expiresAt,serverNow:now()})});
    }
    return route.fulfill({status:404,body:"Unexpected mock procedure"});
  });
  const dialog=page.getByRole("dialog");
  async function geometry(){
    const box=await dialog.boundingBox();
    assert.ok(box&&box.x>=-1&&box.y>=-1&&box.x+box.width<=width+1&&box.y+box.height<=height+1,
      "dialog outside viewport: "+JSON.stringify(box));
    const dimensions=await dialog.evaluate(el=>({scroll:el.scrollWidth,client:el.clientWidth}));
    assert.ok(dimensions.scroll<=dimensions.client+1,"horizontal overflow: "+JSON.stringify(dimensions));
  }
  async function shot(suffix){await page.screenshot({path:path.join(shots,name+"-"+suffix+".png"),animations:"disabled"});}
  try{
    await page.goto(origin);
    const full=page.getByRole("button",{name:/Gerar (?:novo )?PIX integral/});
    const interest=page.getByRole("button",{name:/Pagar somente juros/});
    await full.waitFor();
    await interest.waitFor();
    await page.waitForTimeout(250);
    await geometry();
    await shot("01-escolha");
    await (purpose==="interest"?interest:full).click();
    const pix=page.getByRole("textbox",{name:"Código PIX copia e cola"});
    await pix.waitFor();
    assert.equal(await pix.inputValue(),code);
    const qr=page.locator("svg").filter({has:page.locator("title",{hasText:"QR Code PIX da parcela"})});
    await qr.waitFor();
    if(delayed)assert.ok(recoveryCount>=1,"first emission must recover delayed QR without a click");
    if(reopen){
      const readsBefore=recoveryCount;
      await page.getByRole("button",{name:"Fechar",exact:true}).click();
      await page.getByRole("button",{name:"Abrir PIX simulado"}).click();
      await pix.waitFor();
      await qr.waitFor();
      assert.ok(recoveryCount>readsBefore,"reopened dialog must recover automatically");
      const originalExpiry=expiresAt;
      const beforeReload=recoveryCount;
      await page.reload();
      await pix.waitFor();await qr.waitFor();
      assert.equal(await pix.inputValue(),code);
      assert.equal(expiresAt,originalExpiry);
      assert.equal(postCount,1);
      assert.ok(recoveryCount>beforeReload,"full page reload must recover the same bank reference");
    }
    const qrBox=await qr.boundingBox();
    assert.ok(qrBox&&qrBox.width>120&&qrBox.width<=232&&Math.abs(qrBox.height-qrBox.width)<2,"QR geometry invalid");
    await geometry();
    await shot("02-pix");
    const copy=page.getByRole("button",{name:"Copiar PIX"});
    await copy.scrollIntoViewIfNeeded();
    await shot("03-copia-e-cola");
    if(clipboard){
      await copy.click();
      assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),code);
    }
    if(transition==="expired"){
      await page.getByText(/Validade encerrada/).waitFor({timeout:15000});
      await pix.waitFor({state:"hidden"});
      assert.equal(await full.count(),0,"must not issue before bank release");
      await shot("04-expirado");
      const readsBefore=recoveryCount;
      for(let i=0;i<10;i++){
        await page.waitForTimeout(400);
        assert.equal(await pix.count(),0,"expired QR must stay hidden throughout a new bank read");
      }
      assert.ok(recoveryCount>readsBefore,"expired code must trigger read-only bank recovery while blocked");
      assert.equal(postCount,1);assert.equal(await full.count(),0);
      status={...status,canResume:false,attempt:{...status.attempt,state:"released",active:false},
        quotes:{full:15000,interest:3000}};
      await full.waitFor({timeout:12000});
      await shot("05-liberado");
    }else if(transition==="manual"){
      status={...status,mode:"manual",canResume:false};
      await pix.waitFor({state:"hidden",timeout:12000});
      assert.equal(await full.count(),0);
      assert.equal(await copy.count(),0);
      await shot("04-modo-manual");
    }else if(transition==="review"){
      status={...status,canResume:false,attempt:{...status.attempt,state:"review"}};
      await page.getByText("Recebimento em análise financeira").waitFor({timeout:12000});
      await pix.waitFor({state:"hidden"});
      assert.equal(await full.count(),0);
      await shot("04-analise");
    }else{
      status={...status,settled:true,installmentStatus:purpose==="interest"?"pago_juros":"pago",
        canResume:false,attempt:{...status.attempt,state:"settled",active:false}};
      await page.getByText("Pagamento confirmado pelo banco").waitFor({timeout:12000});
      await pix.waitFor({state:"hidden"});
      assert.equal(await page.getByTestId("refresh-count").textContent(),"1");
      await shot("04-confirmado");
    }
    assert.equal(postCount,1,"polling must not generate new charges");
    assert.ok(queryCount>=2,"status was not rechecked");
    assert.deepEqual(errors,[]);
    report.push({name,width,height,purpose,transition,status:"passed",postCount,recoveryCount,queryCount});
  }catch(error){
    await shot("falha").catch(()=>{});
    report.push({name,width,height,purpose,transition,status:"failed",error:String(error)});
    throw error;
  }finally{await context.close();}
}

// The actual ADM reconciliation component is mounted in the same isolated
// Vite harness. Every tRPC request is intercepted. No real network or money.
async function adminScenario(name,width,height,{ready=true,empty=false,failure=false,direct=false}={}){
  const context=await browser.newContext({viewport:{width,height},locale:"pt-BR",deviceScaleFactor:1});
  const page=await context.newPage();
  const errors=[],unexpected=[],requests=[],writes=[];
  page.on("pageerror",error=>errors.push(error.message));
  const sample=[
    {category:"settled",state:"settled",purpose:"full",amountCents:15000,currentClientName:"Cliente Simulado Integral"},
    {category:"pending",state:"pending",purpose:"interest",amountCents:3000,currentClientName:"Cliente Simulado Juros"},
    {category:"review",state:"review",purpose:"full",amountCents:12500,currentClientName:"Cliente Simulado Divergência"},
    {category:"released",state:"released",purpose:"full",amountCents:8000,currentClientName:"Cliente Simulado Encerrado"},
  ].map((r,i)=>({...r,externalId:"loan_"+String(i+1).padStart(32,"0"),loanId:101+i,installmentId:201+i,installmentNumber:1,customerId:301+i,
    installmentStatus:r.category==="settled"?"pago":"pendente",active:["pending","review"].includes(r.category),chargeId:"chg_"+String(i+1).padStart(32,"0"),
    endToEndId:r.category==="settled"?"E_SIMULADO_012345678901234567890123456789":null,
    providerPaidAt:r.category==="settled"?"2026-12-04T18:00:00Z":null,
    reviewReason:r.category==="review"?"financial_quote_changed":null,reservedAt:"2026-12-04T17:55:00Z",
    validUntil:"2026-12-04T18:05:00Z",updatedAt:"2026-12-04T18:00:00Z",recoveryFailures:r.category==="review"?2:0,
    nextCheckAt:r.category==="pending"?"2026-12-04T18:05:00Z":null}));
  // A second page is available on desktop, without changing fixture categories.
  const all=empty?[]:width>=1000?[...sample,...Array.from({length:17},(_,i)=>({...sample[3],
    externalId:"loan_"+String(100+i).padStart(32,"0"),loanId:500+i,installmentId:600+i,customerId:700+i,
    currentClientName:"Cliente Histórico "+(i+1),amountCents:8000}))]:sample;
  const summary=Object.fromEntries(["settled","pending","review","released"].map(category=>{
    const subset=all.filter(a=>a.category===category);
    return [category,{count:subset.length,amountCents:subset.reduce((sum,a)=>sum+a.amountCents,0)}];
  }));
  const mockPassword="senha-ficticia-visual";
  let readinessChecks=0;
  const mockError=(message,code="FORBIDDEN",httpStatus=403)=>JSON.stringify({error:{json:{message,code:-32003,data:{code,httpStatus}}}});
  await context.route("**/*",async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin!==origin){unexpected.push("external request");return route.abort();}
    if(!url.pathname.startsWith("/mock-trpc/"))return route.continue();
    const method=url.pathname.split("/").pop();
    let input;
    try{input=JSON.parse(req.method()==="GET"?url.searchParams.get("input")||"{}":req.postData()||"{}").json||{};}
    catch{unexpected.push("invalid request format");return route.abort();}
    // Deliberately do not log or capture password values.
    requests.push(method);
    const ok=data=>route.fulfill({contentType:"application/json",body:response(data)});
    if(method==="loans.listAdminLoanPix"&&req.method()==="GET"){
      if(failure)return route.fulfill({status:503,contentType:"application/json",body:mockError("Consulta fictícia indisponível","INTERNAL_SERVER_ERROR",503)});
      const filtered=all.filter(a=>(input.filter==="all"||a.category===input.filter)
        &&(input.purpose==="all"||a.purpose===input.purpose)
        &&(!input.search||String(a.loanId)===input.search||a.externalId===input.search||a.currentClientName.includes(input.search)));
      return ok({summary,total:filtered.length,items:filtered.slice((input.page-1)*input.pageSize,input.page*input.pageSize),
        page:input.page,pageSize:input.pageSize,automaticReady:ready,mode:"manual"});
    }
    if(method==="loans.getAdminLoanPixDetail"&&req.method()==="GET"){
      const attempt=all.find(a=>a.externalId===input.externalId);
      if(!attempt)return route.fulfill({status:404,contentType:"application/json",body:mockError("Registro fictício não encontrado","NOT_FOUND",404)});
      return ok({attempt,events:[{id:"evt_simulado",type:"charge.paid",receivedAt:"2026-12-04T18:00:00Z"}],
        notices:[{kind:"admin_review",state:"accepted",attempts:1,nextAttemptAt:null,acceptedAt:"2026-12-04T18:00:00Z"}]});
    }
    if(["loans.checkLoanPixReadiness","loans.inspectAdminLoanPixBank","loans.requestAdminLoanPixRecheck"].includes(method)&&req.method()==="POST"){
      writes.push({method,externalId:input.externalId??null,authorized:input.editPassword===mockPassword});
      if(input.editPassword!==mockPassword)return route.fulfill({status:403,contentType:"application/json",body:mockError("Senha interna inválida.")});
      if(method==="loans.checkLoanPixReadiness"){
        readinessChecks++;
        const approved=readinessChecks===1;
        return ok({ready:approved,chargesEnabled:true,validScopes:true,webhookConfigured:approved,checkedAt:now()});
      }
      if(!ready||input.externalId!==sample[2].externalId){unexpected.push("unauthorized or wrong reference");return route.fulfill({status:403,contentType:"application/json",body:mockError("Bloqueado")});}
      if(method==="loans.inspectAdminLoanPixBank")return ok({status:"paid",paymentAmount:"125.00",amount:"125.00",refundedAmount:"0.00",assessment:"review",reason:"financial_quote_changed",checkedAt:now()});
      return ok({queued:true,reason:"queued"});
    }
    unexpected.push(method);
    return route.fulfill({status:404,body:"Unexpected ADM mock procedure"});
  });
  const heading=page.getByRole("heading",{name:"Conciliação bancária PIX"});
  const details=page.getByRole("dialog",{name:"Detalhes da conciliação"});
  const auth=page.getByRole("dialog",{name:"Autorizar conferência bancária"});
  const client=(i)=>page.getByText(sample[i].currentClientName,{exact:true});
  async function geometry(dialog){
    await page.waitForTimeout(250);
    const doc=await page.evaluate(()=>({w:document.documentElement.scrollWidth,v:innerWidth}));
    assert.ok(doc.w<=doc.v+1,"ADM page horizontal overflow: "+JSON.stringify(doc));
    if(dialog){
      const box=await dialog.boundingBox();
      assert.ok(box&&box.x>=-1&&box.y>=-1&&box.x+box.width<=width+1&&box.y+box.height<=height+1,"ADM dialog outside viewport "+JSON.stringify(box));
      const sizes=await dialog.evaluate(el=>({scroll:el.scrollWidth,client:el.clientWidth}));
      assert.ok(sizes.scroll<=sizes.client+1,"ADM dialog horizontal overflow "+JSON.stringify(sizes));
    }
  }
  async function shot(suffix){await page.screenshot({path:path.join(shots,name+"-"+suffix+".png"),animations:"disabled"});}
  async function authorize(value=mockPassword){
    await auth.waitFor();await geometry(auth);
    await auth.getByLabel("Senha interna").fill(value);
    await auth.getByRole("button",{name:"Continuar",exact:true}).click();
    await auth.waitFor({state:"hidden"});
  }
  async function openReview(){
    await page.getByRole("button",{name:"Em análise",exact:true}).click();
    await client(2).waitFor();
    await page.getByRole("button",{name:"Detalhes",exact:true}).click();
    await details.getByText("End-to-End",{exact:true}).waitFor();
    await geometry(details);
  }
  try{
    await page.goto(origin+"/?view=admin"+(direct?"&reference="+sample[2].externalId:""));
    // Direct entry intentionally opens a modal on mount. Radix hides the
    // background from the accessibility tree until the dialog closes.
    if(direct){
      await details.waitFor();
      await details.getByText("End-to-End",{exact:true}).waitFor();
      await details.getByText(sample[2].externalId,{exact:true}).waitFor();
      await geometry(details);
      assert.equal(writes.length,0,"opening an exact ADM reference must never write");
      await details.getByRole("button",{name:"Close",exact:true}).click();await details.waitFor({state:"hidden"});
      await heading.waitFor();
      const directSearch=page.getByRole("textbox",{name:"Buscar cobrança"});
      assert.equal(await directSearch.inputValue(),sample[2].externalId);
      await client(2).waitFor();
      await client(0).waitFor({state:"hidden"});
      assert.equal(writes.length,0,"opening and closing the exact reference must never write");
      await directSearch.fill("");
      await page.getByRole("button",{name:"Buscar",exact:true}).click();
    }else{
      await heading.waitFor();
    }
    if(failure){
      await page.getByRole("alert").waitFor();
      assert.equal(await page.getByText("Valor liquidado registrado",{exact:true}).count(),0);
      assert.equal(await page.getByText("Valor previsto, não receita",{exact:true}).count(),0);
      await geometry();await shot("01-erro");
    }else if(empty){
      await page.getByText("Nenhuma cobrança encontrada.",{exact:true}).waitFor();
      assert.equal(await page.getByRole("button",{name:"Detalhes",exact:true}).count(),0);
      await geometry();await shot("01-vazio");
    }else{
      await client(0).waitFor();await client(3).waitFor();
      assert.equal(await page.getByText("Valor liquidado registrado",{exact:true}).count(),1);
      assert.equal(await page.getByText("Valor previsto, não receita",{exact:true}).count(),3);
      await geometry();await shot("01-resumo");
      if(width>=1000){
        await page.getByRole("button",{name:"Próxima",exact:true}).click();
        await page.getByText("Cliente Histórico 17",{exact:true}).waitFor();
        await page.getByRole("button",{name:"Anterior",exact:true}).click();
        await client(0).waitFor();
      }
      await page.getByLabel("Tipo de pagamento").selectOption("interest");
      await client(1).waitFor();await client(0).waitFor({state:"hidden"});
      await page.getByLabel("Tipo de pagamento").selectOption("all");
      await client(0).waitFor();
      const search=page.getByRole("textbox",{name:"Buscar cobrança"});
      await search.fill("103");await page.getByRole("button",{name:"Buscar",exact:true}).click();
      await client(2).waitFor();await client(0).waitFor({state:"hidden"});
      await search.fill("");await page.getByRole("button",{name:"Buscar",exact:true}).click();
      await client(0).waitFor();
      await openReview();
      await shot("02-divergencia");
      assert.equal(await details.getByText(/charge.paid/).count(),1);
      assert.equal(await details.getByText(/admin_review/).count(),1);
      const inspectButton=details.getByRole("button",{name:"Consultar banco",exact:true});
      const queueButton=details.getByRole("button",{name:"Solicitar nova conferência",exact:true});
      if(!ready){
        assert.ok(await inspectButton.isDisabled());assert.ok(await queueButton.isDisabled());
        await details.getByRole("button",{name:"Close",exact:true}).click();
        await details.waitFor({state:"hidden"});
        await page.getByText(/Ativação automática bloqueada/).waitFor();
      }else{
        await inspectButton.click();await auth.waitFor();await geometry(auth);await shot("03-autorizacao");
        assert.ok(await auth.getByRole("button",{name:"Continuar",exact:true}).isDisabled());
        await auth.getByRole("button",{name:"Cancelar",exact:true}).click();
        await auth.waitFor({state:"hidden"});await details.waitFor();
        assert.equal(writes.length,0,"cancel must not issue requests");
        await inspectButton.click();await authorize();
        await details.getByText("Última consulta bancária",{exact:true}).waitFor();
        await details.getByText("Consulta não altera a baixa.",{exact:true}).scrollIntoViewIfNeeded();
        await geometry(details);await shot("04-consulta");
        await queueButton.click();await authorize();
        await page.getByText("Conferência solicitada. Aguarde a conciliação.",{exact:true}).waitFor();
        assert.equal(writes.filter(x=>x.method==="loans.requestAdminLoanPixRecheck").length,1);
        await details.getByRole("button",{name:"Close",exact:true}).click();await details.waitFor({state:"hidden"});
      }
      const check=page.getByRole("button",{name:"Verificar conexão ValidraPay",exact:true});
      await check.click();await authorize("senha-incorreta-ficticia");
      await page.getByText("Senha interna inválida.",{exact:true}).waitFor();
      assert.equal(await page.getByText("Conexão bancária aprovada",{exact:true}).count(),0);
      await check.click();await authorize();
      await page.getByText("Conexão bancária aprovada",{exact:true}).waitFor();
      await page.getByText("Conexão bancária aprovada",{exact:true}).scrollIntoViewIfNeeded();
      await geometry();await shot("05-conexao-aprovada-simulada");
      await check.click();await authorize();
      await page.getByText("Conexão bancária não aprovada",{exact:true}).waitFor();
      await geometry();await shot("06-conexao-reprovada-simulada");
      assert.equal(readinessChecks,2);
      assert.equal(writes.filter(x=>!x.authorized).length,1);
    }
    assert.deepEqual(unexpected,[]);
    assert.deepEqual(errors,[]);
    report.push({name,width,height,scope:"ADM",ready,empty,failure,status:"passed",queries:requests.filter(x=>x==="loans.listAdminLoanPix").length,
      simulatedChecks:writes.length,unauthorizedRejected:writes.filter(x=>!x.authorized).length});
  }catch(error){
    // Clear password fields before saving a diagnostic image.
    await page.locator('input[type="password"]').evaluateAll(elements=>elements.forEach(el=>{el.value="";})).catch(()=>{});
    await shot("falha").catch(()=>{});
    report.push({name,width,height,scope:"ADM",status:"failed",error:String(error)});
    throw error;
  }finally{await context.close();}
}

async function highlightsScenario(name,width,height,mode,resume=false){
  const context=await browser.newContext({viewport:{width,height},locale:"pt-BR",deviceScaleFactor:1,timezoneId:"America/Sao_Paulo"});
  const page=await context.newPage(),errors=[],unexpected=[];
  page.on("pageerror",e=>errors.push(e.message));
  await page.clock.setFixedTime(new Date("2026-12-05T12:00:00Z"));
  const installments=[
    {id:1,loanId:7,installmentNumber:1,dueDate:"2026-12-07",status:"pago",amount:3.25,paidAmount:3.25,paidAt:"2026-12-05T06:24:00Z"},
    {id:2,loanId:7,installmentNumber:2,dueDate:"2026-12-08",status:"pendente",amount:3.25},
    {id:3,loanId:7,installmentNumber:3,dueDate:"2026-12-09",status:"pendente",amount:3.25,hasActivePixAttempt:true},
    {id:4,loanId:7,installmentNumber:4,dueDate:"2026-12-10",status:"pendente",amount:3.25},
  ];
  if(mode==="manual")installments.push({id:5,loanId:7,installmentNumber:5,dueDate:"2026-12-05",status:"pago",amount:3.25,paidAt:"2026-12-05T07:00:00Z"});
  let resumeReads=0;const resumeExpiry=new Date(Date.now()+300000).toISOString();
  const loan={id:7,status:"aprovado",amount:50,totalAmount:65,totalInstallments:20,paidInstallments:mode==="manual"?2:1,paymentType:"diario",workDays:"seg_sab",releaseDate:"2026-12-05",pixSentAt:"2026-12-05T06:00:00Z",dueDate:"2026-12-29"};
  await context.route("**/*",async route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin)return route.abort();
    if(!url.pathname.startsWith("/mock-trpc/"))return route.continue();
    const procedure=url.pathname.split("/").pop();
    const result=data=>route.fulfill({contentType:"application/json",body:response(data)});
    if(procedure==="loans.getClientLoanInfo")return result({enabled:true,client:{id:1,creditLimit:50,allowedPaymentTypes:"diario",client_pix_key:"CHAVE-FICTICIA",client_pix_name:"Cliente ficticio"},loans:[loan],receiptPaymentMode:mode,automaticReady:true,pixConfig:null,activePixTargets:resume?[{id:3,number:3,loanId:7,amountCents:325,purpose:"full",state:"pending"}]:[]});
    if(procedure==="loans.getLateFeeConfig")return result({enabled:true,fee_after_18h:10,fee_after_20h:10,fee_after_midnight_pct:100});
    if(procedure==="loans.getClientInstallments")return result({loan,installments});
    if(procedure==="loans.getLoanPixStatus"){
      const input=JSON.parse(url.searchParams.get("input")||"{}").json;
      if(resume&&input.installmentId===3)return result({...makeStatus(),canResume:true,quotes:{full:null,interest:null},attempt:{externalId,purpose:"full",amountCents:325,state:"pending",active:true}});
      assert.equal(input.installmentId,2);
      return result({...makeStatus(),quotes:{full:325,interest:null}});
    }
    if(resume&&procedure==="loans.createLoanPix"){
      const input=JSON.parse(route.request().postData()||"{}").json;
      assert.equal(input.installmentId,3);assert.equal(input.resumeExternalId,externalId);assert.equal(input.resumeOnly,true);
      resumeReads++;
      return result({externalId,purpose:"full",status:"pending",amountCents:325,pixCopyPaste:code,qrCode:null,expiresAt:resumeExpiry,serverNow:now()});
    }
    unexpected.push(procedure);return route.fulfill({status:404,body:"Unexpected mock procedure"});
  });
  try{
    await page.goto(origin+"?view=highlights");
    if(resume){
      const qrDialog=page.getByRole("dialog");
      const pix=qrDialog.getByRole("textbox",{name:"Código PIX copia e cola"});
      await qrDialog.getByRole("heading",{name:"PIX automático · Parcela #3",exact:true}).waitFor();
      await pix.waitFor();assert.equal(await pix.inputValue(),code);
      const reads=resumeReads;
      await page.reload();
      await pix.waitFor();assert.equal(await pix.inputValue(),code);assert.ok(resumeReads>reads);
      await qrDialog.getByRole("button",{name:"Fechar",exact:true}).click();
      await qrDialog.waitFor({state:"hidden"});
      const previous=page.getByTestId("loan-existing-pix");
      await previous.getByText("PIX gerado · Parcela #3",{exact:true}).waitFor();
      await previous.getByRole("button",{name:"Ver PIX desta parcela"}).click();
      await pix.waitFor();assert.equal(await pix.inputValue(),code);
      await qrDialog.getByRole("button",{name:"Fechar",exact:true}).click();
      await qrDialog.waitFor({state:"hidden"});
    }
    const group=page.getByRole("region",{name:"Parcelas em destaque"});
    await group.getByText(mode==="manual"?"Pago em 05/12/2026 às 04:00":"Pago em 05/12/2026 às 03:24",{exact:true}).waitFor();
    assert.equal(await group.locator('[data-tone="open"]').count(),2);
    assert.equal(await group.locator('[data-tone="paid"]').count(),1);
    if(mode==="automatic")await group.getByText("Nenhuma parcela vence hoje",{exact:true}).waitFor();
    assert.equal(await page.getByText("Datas do Empréstimo",{exact:true}).count(),0);
    const toggle=page.getByRole("button",{name:"Ver todas as parcelas",exact:true});
    const rules=page.getByText(/Regras de Atraso e Taxas/);
    await rules.waitFor();
    assert.ok(await rules.evaluate(el=>Boolean(document.querySelector('[aria-label="Parcelas em destaque"]').compareDocumentPosition(el)&Node.DOCUMENT_POSITION_FOLLOWING)));
    assert.ok(await rules.evaluate(el=>Boolean([...document.querySelectorAll("button")].find(b=>b.textContent.includes("Ver todas as parcelas")).compareDocumentPosition(el)&Node.DOCUMENT_POSITION_FOLLOWING)));
    await group.scrollIntoViewIfNeeded();
    const widthCheck=await group.evaluate(el=>({width:el.clientWidth,scroll:el.scrollWidth}));
    assert.ok(widthCheck.scroll<=widthCheck.width+1,"Highlights overflow");
    await page.screenshot({path:path.join(shots,name+"-01-recolhido.png"),fullPage:true,animations:"disabled"});
    if(mode==="automatic"){
      await group.getByRole("button",{name:"Pagar com PIX",exact:true}).click();
      await page.getByRole("dialog").getByRole("heading",{name:"PIX automático · Parcela #2",exact:true}).waitFor();
      await page.keyboard.press("Escape");
    }else{
      await group.getByRole("button",{name:"Enviar Comprovante",exact:true}).click();
      await page.getByRole("dialog").getByRole("heading",{name:"Enviar Comprovante",exact:true}).waitFor();
      await page.keyboard.press("Escape");
      assert.equal(await group.getByRole("button",{name:"Pagar com PIX",exact:true}).count(),0);
    }
    await toggle.click();
    await page.getByText("Datas do Empréstimo",{exact:true}).waitFor();
    await page.getByText("Parcelas",{exact:true}).last().waitFor();
    assert.ok(await rules.evaluate(el=>Boolean([...document.querySelectorAll("span")].find(b=>b.textContent==="Datas do Empréstimo").compareDocumentPosition(el)&Node.DOCUMENT_POSITION_FOLLOWING)));
    await page.screenshot({path:path.join(shots,name+"-02-expandido.png"),fullPage:true,animations:"disabled"});
    assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
    report.push({name,width,height,scope:"destaques",mode,status:"passed"});
  }catch(error){await page.screenshot({path:path.join(shots,name+"-falha.png"),fullPage:true}).catch(()=>{});report.push({name,status:"failed",error:String(error)});throw error;}
  finally{await context.close();}
}

try{
  await scenario("desktop-integral",1280,900,{clipboard:true});
  await scenario("celular-qr-atrasado-e-reabertura",390,844,{delayed:true,reopen:true});
  await scenario("celular-juros",390,844,{purpose:"interest"});
  await scenario("celular-estreito",320,640,{transition:"review"});
  await scenario("celular-expiracao",360,740,{ttl:10000,transition:"expired"});
  await scenario("celular-mudanca-modo",390,844,{transition:"manual"});
  await adminScenario("adm-desktop",1280,900);
  await adminScenario("adm-celular",390,844);
  await adminScenario("adm-referencia-direta",390,844,{direct:true});
  await adminScenario("adm-celular-bloqueado",320,640,{ready:false});
  await adminScenario("adm-vazio",390,844,{empty:true,ready:false});
  await adminScenario("adm-falha-consulta",390,844,{failure:true,ready:false});
  await highlightsScenario("destaques-desktop",1280,900,"automatic");
  await highlightsScenario("destaques-celular",360,740,"manual");
  await highlightsScenario("destaques-pix-reabertura-pagina",390,844,"automatic",true);
}finally{
  await writeFile(path.join(shots,"resultado.json"),JSON.stringify(report,null,2));
  console.log(JSON.stringify(report,null,2));
  await browser.close();
  await new Promise(resolve=>server.close(resolve));
}
