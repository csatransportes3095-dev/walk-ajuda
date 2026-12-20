import assert from "node:assert/strict";
import {createServer} from "node:http";
import {readFile,mkdir,writeFile} from "node:fs/promises";
import {createRequire} from "node:module";
import path from "node:path";
const {chromium}=createRequire(import.meta.url)(process.env.LOAN_BROWSER);
const dist=path.resolve("tmp/loan-center-premium-dist"),shots=path.resolve("artifacts/loan-center-premium");
await mkdir(shots,{recursive:true});
const mime={".html":"text/html; charset=utf-8",".js":"text/javascript",".css":"text/css",".webp":"image/webp",".woff2":"font/woff2"};
const server=createServer(async(req,res)=>{try{const pathname=new URL(req.url,"http://127.0.0.1").pathname;const file=path.resolve(dist,"."+(pathname==="/"?"/index.html":pathname));if(!file.startsWith(dist+path.sep))return res.writeHead(403).end();res.writeHead(200,{"content-type":mime[path.extname(file)]||"application/octet-stream"}).end(await readFile(file));}catch{res.writeHead(404).end();}});
await new Promise(r=>server.listen(0,"127.0.0.1",r));
const origin="http://127.0.0.1:"+server.address().port;
const browser=await chromium.launch({headless:true});
const results=[];
const client={id:1,creditLimit:1500,allowedPaymentTypes:"diario,semanal,parcelado",client_pix_key:"CHAVE-FICTICIA",client_pix_name:"Cliente fictício",client_pix_bank:"Banco fictício"};
const active={id:7,status:"aprovado",amount:1000,totalAmount:1200,totalInstallments:4,paidInstallments:1,paymentType:"diario",workDays:"seg_sab",releaseDate:"2026-12-05",pixSentAt:"2026-12-05T06:00:00Z",dueDate:"2026-12-22"};
const history={...active,id:8,status:"pago",paidInstallments:4};
const monthly={...active,amount:750,totalAmount:1012.5,totalInstallments:1,paidInstallments:0,paymentType:"mensal",interestOnlyEnabled:1,interestRate:35,dueDate:"2026-12-19"};
const interestInstallments=[{id:5,loanId:7,installmentNumber:1,dueDate:"2026-12-19",status:"pendente",amount:1012.5,interestOfferCents:26250}];
const installments=[{id:1,loanId:7,installmentNumber:1,dueDate:"2026-12-17",status:"pago",amount:300,paidAmount:300,paidAt:"2026-12-17T10:00:00Z"},{id:2,loanId:7,installmentNumber:2,dueDate:"2026-12-19",status:"pendente",amount:320,originalAmount:300,feeApplied:20},{id:3,loanId:7,installmentNumber:3,dueDate:"2026-12-20",status:"pendente",amount:300},{id:4,loanId:7,installmentNumber:4,dueDate:"2026-12-22",status:"pendente",amount:300}];
for(const width of [320,360,390,430,1280]){
  for(const state of ["active","pending","empty","interest-automatic","interest-manual"]){
    const interestScenario=state.startsWith("interest-"),manual=state==="interest-manual";
    const name=state+"-"+width;
    const ctx=await browser.newContext({viewport:{width,height:width<500?800:900},locale:"pt-BR",timezoneId:"America/Sao_Paulo"});
    const page=await ctx.newPage(),errors=[],unexpected=[],writes=[];
    page.on("pageerror",e=>errors.push(e.message));
    await page.clock.setFixedTime(new Date("2026-12-19T15:00:00Z"));
    const loans=interestScenario?[monthly]:state==="active"?[active,history]:state==="pending"?[{...active,status:"pendente",pixSentAt:null}]:[];
    await ctx.route("**/*",async route=>{
      const url=new URL(route.request().url());if(url.origin!==origin)return route.abort();
      if(!url.pathname.startsWith("/mock-trpc/"))return route.continue();
      const proc=url.pathname.split("/").pop();
      const reply=data=>route.fulfill({contentType:"application/json",body:JSON.stringify({result:{data:{json:data}}})});
      if(route.request().method()==="POST"){writes.push(proc);return route.fulfill({status:400,body:"Writes disabled in fixture"});}
      if(proc==="loans.getClientLoanInfo")return reply({enabled:true,client,loans,receiptPaymentMode:manual?"manual":"automatic",automaticReady:!manual,pixConfig:manual?{pixKey:"CHAVE-PIX-FICTICIA",pixName:"Titular fictício"}:null});
      if(proc==="loans.getLateFeeConfig")return reply({enabled:true,fee_after_18h:10,fee_after_20h:10,fee_after_midnight_pct:100});
      if(proc==="loans.getClientInstallments")return reply(interestScenario?{loan:monthly,installments:interestInstallments}:{loan:active,installments});
      if(proc==="loans.simulateLoan"){const x=JSON.parse(url.searchParams.get("input")||"{}").json;return reply({installments:20,perInstallment:x.amount*1.2/20,totalAmount:x.amount*1.2,dueDate:"2027-01-31"});}
      if(proc==="loans.simulateParcelado"){const x=JSON.parse(url.searchParams.get("input")||"{}").json;return reply({opcoes:[{parcelas:2,valorParcela:x.amount*.6,valorTotal:x.amount*1.2}]});}
      unexpected.push(proc);return route.fulfill({status:404,body:"Unexpected fixture procedure"});
    });
    try{
      await page.goto(origin);
      await page.getByTestId("loan-center-content").waitFor();
      const bg=page.getByTestId("loan-wallpaper");
      assert.equal(await bg.evaluate(el=>getComputedStyle(el).opacity),"0.2");
      assert.equal(await page.getByTestId("loan-center-content").evaluate(el=>getComputedStyle(el).opacity),"1");
      assert.ok((await page.request.get(origin+"/loan-wallpaper.webp")).ok());
      const geometry=await page.evaluate(()=>({w:document.documentElement.scrollWidth,v:innerWidth}));
      assert.ok(geometry.w<=geometry.v+1,"Page overflow "+JSON.stringify(geometry));
      if(interestScenario){
        const panel=page.getByTestId("loan-interest-card");
        await panel.waitFor();
        assert.equal(await panel.count(),1);
        const action=panel.getByRole("button",{name:/Pagar somente juros.*262,50/});
        assert.ok(await action.isVisible());
        assert.ok(await action.isEnabled());
        assert.match(await panel.innerText(),/SOMENTE JUROS/);
        assert.match(await panel.innerText(),/O principal permanece em aberto. A dívida será renovada após confirmação./);
        const styles=await action.evaluate(el=>({bg:getComputedStyle(el).backgroundImage,color:getComputedStyle(el).color,width:el.clientWidth,scroll:el.scrollWidth,height:el.getBoundingClientRect().height}));
        assert.match(styles.bg,/linear-gradient/);
        assert.equal(styles.color,"rgb(255, 255, 255)");
        assert.ok(styles.scroll<=styles.width+1,"Interest action overflow "+JSON.stringify(styles));
        assert.ok(styles.height>=44);
        const rect=await panel.boundingBox();
        assert.ok(rect&&rect.x>=0&&rect.x+rect.width<=width+1,"Interest panel exceeds viewport");
        await panel.screenshot({path:path.join(shots,name+"-card-juros.png"),animations:"disabled"});
        if(manual){
          assert.equal(await page.getByRole("button",{name:"Pagar com PIX",exact:true}).count(),0);
          await action.click();
          const dialog=page.getByRole("dialog");
          await dialog.getByRole("heading",{name:"Pagamento somente dos juros"}).waitFor();
          assert.match(await dialog.innerText(),/262,50/);
          assert.match(await dialog.innerText(),/CHAVE-PIX-FICTICIA/);
          await page.keyboard.press("Escape");
          await dialog.waitFor({state:"hidden"});
        }else{
          assert.equal(await page.getByRole("button",{name:"Pagar com PIX",exact:true}).count(),1);
        }
        await page.getByRole("button",{name:"Ver todas as parcelas",exact:true}).click();
        await page.getByText("Datas do Empréstimo",{exact:true}).waitFor();
        assert.equal(await page.getByTestId("loan-interest-card").count(),2);
        await page.getByRole("button",{name:"Ocultar parcelas",exact:true}).click();
        assert.equal(await page.getByTestId("loan-interest-card").count(),1);
      } else if(state==="active"){
        const summary=page.getByTestId("loan-financial-summary");await summary.waitFor();
        assert.match(await summary.innerText(),/920,00/);
        assert.equal(await page.getByTestId("loan-interest-card").count(),0);
        assert.match(await summary.innerText(),/300,00/);
        assert.equal(await page.getByTestId("loan-current-card").count(),1);
        assert.equal(await page.getByTestId("loan-history-card").count(),0);
        await page.getByRole("button",{name:"Histórico de empréstimos",exact:true}).click();
        await page.getByTestId("loan-history-card").waitFor();
        await page.getByRole("button",{name:"Histórico de empréstimos",exact:true}).click();
        await page.getByRole("button",{name:"Ver todas as parcelas",exact:true}).click();
        await page.getByText("Datas do Empréstimo",{exact:true}).waitFor();
        await page.getByRole("button",{name:"Ocultar parcelas",exact:true}).click();
      } else if(state==="pending"){
        await page.getByText("Solicitação em análise — aguardando aprovação.",{exact:true}).waitFor();
        assert.equal(await page.getByTestId("loan-financial-summary").count(),0);
        assert.equal(await page.getByTestId("loan-interest-card").count(),0);
        assert.equal(await page.getByRole("button",{name:"Pagar com PIX",exact:true}).count(),0);
      } else {
        await page.getByRole("button",{name:"SIMULAR EMPRÉSTIMO",exact:true}).click();
        const dialog=page.getByRole("dialog"), confirm=dialog.getByRole("button",{name:"Confirmar solicitação",exact:true});
        assert.ok(await confirm.isDisabled());
        const input=dialog.getByRole("spinbutton",{name:"Valor que deseja solicitar"});
        await input.fill("1000");
        const accept=dialog.getByRole("checkbox",{name:"Revisei o valor, o número de parcelas e o total a pagar."});
        await accept.waitFor();
        assert.ok(await confirm.isDisabled());await accept.check();assert.ok(await confirm.isEnabled());
        await input.fill("900");assert.ok(await confirm.isDisabled());
        await accept.waitFor();assert.ok(!(await accept.isChecked()));await accept.check();assert.ok(await confirm.isEnabled());
        await dialog.getByRole("button",{name:"Parcelado",exact:true}).click();
        await dialog.getByRole("button",{name:/2x de/}).click();
        await dialog.getByRole("button",{name:"Ver resumo da solicitação"}).click();
        const parcelado=dialog.getByRole("button",{name:"Confirmar Solicitação",exact:true});
        assert.ok(await parcelado.isDisabled());await accept.check();assert.ok(await parcelado.isEnabled());
        await page.screenshot({path:path.join(shots,name+"-simulacao.png"),animations:"disabled"});
        await dialog.getByRole("button",{name:"Cancelar",exact:true}).click();
      }
      assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
      await page.screenshot({path:path.join(shots,name+".png"),fullPage:true,animations:"disabled"});
      results.push({name,status:"passed"});
    }catch(error){results.push({name,status:"failed",error:String(error)});await page.screenshot({path:path.join(shots,name+"-falha.png"),fullPage:true}).catch(()=>{});}
    finally{await ctx.close();}
  }
}
await browser.close();await new Promise(r=>server.close(r));
await writeFile(path.join(shots,"resultados.json"),JSON.stringify(results,null,2));
console.log(JSON.stringify(results,null,2));if(results.some(r=>r.status==="failed"))process.exitCode=1;
