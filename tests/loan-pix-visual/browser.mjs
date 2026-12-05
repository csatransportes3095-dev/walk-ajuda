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
async function scenario(name,width,height,{purpose="full",ttl=300000,transition="settled",clipboard=false}={}){
  const context=await browser.newContext({viewport:{width,height},locale:"pt-BR",deviceScaleFactor:1});
  if(clipboard)await context.grantPermissions(["clipboard-read","clipboard-write"],{origin});
  const page=await context.newPage();
  const errors=[];
  page.on("pageerror",error=>errors.push(error.message));
  let status=makeStatus();
  let postCount=0,queryCount=0,expiresAt=null;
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
      if(postCount>0)assert.equal(payload.resumeExternalId,externalId,"recovery must reuse the same attempt");
      postCount++;
      expiresAt??=new Date(Date.now()+ttl).toISOString();
      const amountCents=purpose==="interest"?3000:15000;
      status={...status,quotes:{full:null,interest:null},canResume:true,
        attempt:{externalId,purpose,amountCents,state:"pending",active:true}};
      return route.fulfill({contentType:"application/json",body:response({externalId,purpose,status:"pending",
        amountCents,pixCopyPaste:code,qrCode:null,expiresAt,serverNow:now()})});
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
    const full=page.getByRole("button",{name:/Gerar PIX integral/});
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
    report.push({name,width,height,purpose,transition,status:"passed",postCount,queryCount});
  }catch(error){
    await shot("falha").catch(()=>{});
    report.push({name,width,height,purpose,transition,status:"failed",error:String(error)});
    throw error;
  }finally{await context.close();}
}
try{
  await scenario("desktop-integral",1280,900,{clipboard:true});
  await scenario("celular-juros",390,844,{purpose:"interest"});
  await scenario("celular-estreito",320,640,{transition:"review"});
  await scenario("celular-expiracao",360,740,{ttl:10000,transition:"expired"});
  await scenario("celular-mudanca-modo",390,844,{transition:"manual"});
}finally{
  await writeFile(path.join(shots,"resultado.json"),JSON.stringify(report,null,2));
  console.log(JSON.stringify(report,null,2));
  await browser.close();
  await new Promise(resolve=>server.close(resolve));
}
