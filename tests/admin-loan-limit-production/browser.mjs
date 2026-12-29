import assert from "node:assert/strict";
import {createServer} from "node:http";
import {readFile,mkdir,writeFile} from "node:fs/promises";
import {createRequire} from "node:module";
import path from "node:path";
const {chromium,webkit}=createRequire(import.meta.url)(process.env.LOAN_BROWSER);
const dist=path.resolve("tmp/admin-loan-limit-production-dist"),shots=path.resolve("artifacts/admin-loan-limit-production");
await mkdir(shots,{recursive:true});
const mime={".html":"text/html; charset=utf-8",".js":"text/javascript",".css":"text/css",".woff2":"font/woff2",".svg":"image/svg+xml"};
// Read files before sending HTTP headers. Missing optional assets must
// receive a normal 404 instead of crashing the isolated test server.
const server=createServer(async(req,res)=>{
  try {
    const pathname=new URL(req.url,"http://127.0.0.1").pathname;
    const file=path.resolve(dist,"."+(pathname==="/"?"/index.html":decodeURIComponent(pathname)));
    if(!file.startsWith(dist+path.sep))return res.writeHead(403).end();
    const body=await readFile(file);
    res.writeHead(200,{"content-type":mime[path.extname(file)]||"application/octet-stream"}).end(body);
  } catch(error) {
    if(res.headersSent){res.destroy();return;}
    if(error?.code==="ENOENT"||error?.code==="EISDIR")return res.writeHead(404).end();
    console.error("Fixture server error:",error?.code||error?.message);
    res.writeHead(500).end();
  }
});
await new Promise(r=>server.listen(0,"127.0.0.1",r));
const origin="http://127.0.0.1:"+server.address().port;
const groups=[[0,2],[100,50],[150,1],[180,50],[275.5,1],[1000,1],[2750,1],[4000,2]];
const rows=[];
for(const [amount,count] of groups)for(let i=0;i<count;i++){const id=rows.length+1;rows.push({id,name:"Cliente fictício "+id,phone:"",cpf:"",status:"ativo",profileSlug:"bronze",creditLimit:amount.toFixed(2),creditLimitManual:id===3?1:0,interestRate:"10",maxDays:30,loanEnabled:id%2===0?0:1,openInstallmentCount:id===3?1:0});}
rows.push({id:rows.length+1,name:"Cliente fictício sem limite",status:"ativo",profileSlug:"bronze",creditLimit:null,interestRate:"10",maxDays:30,loanEnabled:0,openInstallmentCount:0});
// Synthetic identities and image assets. No production customer information.
const photoOrigin="https://midia.h2colombiano.com";
const photoUrl=key=>photoOrigin+"/profile-photos/"+key+".png";
const syntheticImage='<svg xmlns="http://www.w3.org/2000/svg" width="56" height="56" viewBox="0 0 56 56"><rect width="56" height="56" fill="#29345b"/><circle cx="28" cy="19" r="9" fill="#ddd6fe"/><path d="M9 53a19 19 0 0 1 38 0" fill="#ddd6fe"/></svg>';
for(let i=0;i<6;i++){
  rows[i].phone="1190000000"+(i+1);
  rows[i].cpf="0000000000"+(i+1);
  rows[i].profilePhotoUrl=photoUrl("unverified-loan-"+(i+1));
}
const primaryCustomers=[
 {id:101,phone:"+55 (11) 90000-0001",cpf:"000.000.000-01",profilePhotoUrl:photoUrl("fixture-correct"),hasOrder:false},
 {id:102,phone:rows[1].phone,cpf:rows[1].cpf,profilePhotoUrl:photoUrl("fixture-broken"),hasOrder:false},
 {id:103,phone:rows[2].phone,cpf:rows[2].cpf,profilePhotoUrl:photoUrl("fixture-protected"),hasOrder:false},
 {id:104,phone:rows[3].phone,cpf:"00000000099",profilePhotoUrl:photoUrl("fixture-conflict"),hasOrder:false},
 {id:105,phone:rows[4].phone,cpf:rows[4].cpf,profilePhotoUrl:photoUrl("fixture-duplicate-a"),hasOrder:false},
 {id:106,phone:"+55"+rows[4].phone,cpf:rows[4].cpf,profilePhotoUrl:photoUrl("fixture-duplicate-b"),hasOrder:false},
 {id:107,phone:rows[5].phone,cpf:rows[5].cpf,profilePhotoUrl:"https://example.invalid/profile-photos/fixture-external.png",hasOrder:false},
];
const results=[];
for(const [engine,type] of [["chromium",chromium],["webkit",webkit]]){
const browser=await type.launch({headless:true});
try{for(const width of [320,360,390,430,768,1280]){
const name=engine+"-"+width,ctx=await browser.newContext({viewport:{width,height:900},locale:"pt-BR"}),page=await ctx.newPage();
const errors=[],writes=[],unexpected=[],imageRequests=[];page.on("pageerror",e=>errors.push(e.message));
await ctx.route("**/*",async route=>{
 const url=new URL(route.request().url());
 if(url.origin!==origin){
   if(route.request().resourceType()==="image" && url.pathname.startsWith("/profile-photos/"))imageRequests.push(url.href);
   if([photoUrl("fixture-correct"),photoUrl("fixture-protected")].includes(url.href))return route.fulfill({status:200,contentType:"image/svg+xml",body:syntheticImage});
   if(url.href===photoUrl("fixture-broken"))return route.fulfill({status:404,body:"Missing fixture image"});
   return route.abort();
 }
 if(!url.pathname.startsWith("/mock-trpc/"))return route.continue();
 const proc=url.pathname.split("/").pop();
 const reply=data=>route.fulfill({contentType:"application/json",body:JSON.stringify({result:{data:{json:data}}})});
 if(route.request().method()!=="GET"){writes.push(proc);return route.fulfill({status:400,body:"Writes disabled"});}
 if(proc==="loans.listClients"){const x=JSON.parse(url.searchParams.get("input")||"{}").json||{};return reply(rows.filter(r=>!x.search||r.name.includes(x.search)));}
 if(proc==="customers.list")return reply(primaryCustomers);
 if(proc==="loans.listLoans")return reply([{id:7,clientId:3,status:"aprovado"}]);
 if(proc==="loans.listProfiles")return reply([]);
 unexpected.push(proc);return route.fulfill({status:404,body:"Unexpected fixture procedure"});
});
try{
 await page.goto(origin);
 const panel=page.getByTestId("admin-loan-limit-filter"),buttons=panel.getByTestId("admin-loan-limit-group"),sections=page.getByTestId("admin-loan-limit-section");
 await buttons.first().waitFor();
 const portraitFor=id=>page.getByText("Cliente fictício "+id,{exact:true}).locator("xpath=ancestor::div[contains(@class,'bg-card/60')][1]").getByTestId("admin-loan-client-portrait");
 const correct=portraitFor(1),broken=portraitFor(2),protectedPortrait=portraitFor(3);
 await correct.scrollIntoViewIfNeeded();
 await correct.getByTestId("admin-loan-client-photo").waitFor({state:"visible"});
 assert.equal(await correct.getByTestId("admin-loan-client-photo").getAttribute("src"),photoUrl("fixture-correct"));
 assert.equal(await correct.getByTestId("admin-loan-client-photo").getAttribute("loading"),"lazy");
 assert.equal(await correct.getByTestId("admin-loan-client-photo").getAttribute("referrerpolicy"),"no-referrer");
 await correct.getByTestId("admin-loan-client-photo").evaluate(img=>img.decode());
 assert.ok(await correct.getByTestId("admin-loan-client-photo").evaluate(img=>img.naturalWidth>0));
 await broken.scrollIntoViewIfNeeded();
 await broken.getByTestId("admin-loan-client-photo").waitFor({state:"attached"});
 await broken.getByTestId("admin-loan-client-photo").waitFor({state:"hidden"});
 assert.ok(await broken.getByRole("img",{name:"Foto indisponível"}).isVisible());
 await protectedPortrait.scrollIntoViewIfNeeded();
 assert.equal(await protectedPortrait.getByTestId("admin-loan-client-photo").getAttribute("src"),photoUrl("fixture-protected"));
 for(const id of [4,5,6,7]) {
   const avatar=portraitFor(id);
   assert.equal(await avatar.getByTestId("admin-loan-client-photo").count(),0);
   assert.ok(await avatar.getByRole("img",{name:"Foto indisponível"}).isVisible());
 }
 await correct.screenshot({path:path.join(shots,name+"-client-portrait.png"),animations:"disabled"});
 await page.evaluate(()=>window.scrollTo(0,0));
 const nav=page.getByTestId("admin-loan-premium-navigation");
 assert.equal(await nav.getByRole("button").count(),12);
 assert.equal(await nav.getByRole("button",{name:"Clientes",exact:true}).getAttribute("aria-current"),"page");
 await nav.getByRole("button",{name:"PIX",exact:true}).click();
 assert.equal(await nav.getByRole("button",{name:"PIX",exact:true}).getAttribute("aria-current"),"page");
 await nav.getByRole("button",{name:"Clientes",exact:true}).click();
 assert.equal(await buttons.count(),4);
 assert.equal(await sections.count(),groups.length+1);
 const summary=page.getByTestId("admin-loan-client-summary");
 assert.equal(await summary.getByTestId("admin-loan-kpi-clients").innerText(),String(rows.length));
 assert.equal(await summary.getByTestId("admin-loan-kpi-active").innerText(),"1");
 assert.equal(await summary.getByTestId("admin-loan-kpi-open").innerText(),"1");
 assert.equal((await summary.getByTestId("admin-loan-kpi-limit").innerText()).replace(/\s/g,""),groups.reduce((sum,[a,n])=>sum+a*n,0).toLocaleString("pt-BR",{style:"currency",currency:"BRL"}).replace(/\s/g,""));
 assert.match(await summary.innerText(),/1 não informado/);
 const select=panel.getByTestId("admin-loan-limit-select"), expand=panel.getByTestId("admin-loan-expand-limits");
 assert.equal(await select.locator("option").count(),groups.length+2);
 const docWidth=await page.evaluate(()=>({scroll:document.documentElement.scrollWidth,viewport:innerWidth}));
 assert.ok(docWidth.scroll<=docWidth.viewport+1,JSON.stringify(docWidth));
 const top=await page.evaluate(()=>{const y=id=>document.querySelector('[data-testid="'+id+'"]').getBoundingClientRect().top;return [y("admin-loan-premium-navigation"),y("admin-loan-client-summary"),y("admin-loan-existing-filters"),y("admin-loan-limit-filter"),y("admin-loan-bulk-actions")];});
 assert.deepEqual(top,[...top].sort((a,b)=>a-b));
 await page.screenshot({path:path.join(shots,name+"-premium.png"),animations:"disabled"});
 await select.selectOption("400000");
 assert.equal(await sections.count(),1);
 assert.equal(await buttons.count(),4);
 assert.equal(await buttons.filter({hasText:"4.000,00"}).getAttribute("aria-pressed"),"true");
 await panel.getByRole("button",{name:"Todos os limites",exact:true}).click();
 assert.equal(await sections.count(),groups.length+1);
 await expand.click();
 assert.equal(await buttons.count(),groups.length+1);
 const pick=amount=>buttons.filter({hasText:amount.toLocaleString("pt-BR",{style:"currency",currency:"BRL"})});
 assert.match(await pick(100).innerText(),/50 clientes/);
 assert.match(await pick(180).innerText(),/50 clientes/);
 assert.match(await pick(1000).innerText(),/1 cliente/);
 assert.match(await pick(4000).innerText(),/2 clientes/);
 assert.match(await pick(2750).innerText(),/1 cliente/);
 const geometry=async()=>{const r=await panel.evaluate(el=>({w:el.scrollWidth,c:el.clientWidth,left:el.getBoundingClientRect().left,right:el.getBoundingClientRect().right,v:innerWidth,children:[...el.querySelectorAll("button")].map(b=>({w:b.scrollWidth,c:b.clientWidth,h:b.getBoundingClientRect().height}))}));assert.ok(r.w<=r.c+1&&r.left>=-1&&r.right<=r.v+1,JSON.stringify(r));for(const b of r.children)assert.ok(b.w<=b.c+1&&b.h>=40,JSON.stringify(b));};
 await geometry();
 await panel.screenshot({path:path.join(shots,name+"-overview.png"),animations:"disabled"});
 await pick(4000).click();
 assert.equal(await sections.count(),1);
 assert.match(await sections.first().innerText(),/2 clientes/);
 assert.equal(await sections.first().getByRole("checkbox").count(),2);
 await page.getByRole("button",{name:/Selecionar tudo \(2\)/}).click();
 assert.ok(await page.getByText("2 selecionado(s)",{exact:true}).isVisible());
 await pick(100).click();
 assert.equal(await sections.count(),1);
 assert.equal(await sections.first().getByRole("checkbox").count(),50);
 assert.ok(await page.getByText("0 selecionado(s)",{exact:true}).isVisible());
 const protectedCard=sections.first().getByText("Cliente fictício 3",{exact:true}).locator("xpath=ancestor::div[contains(@class,'bg-card/60')][1]");
 // Existing access guard must remain intact for the client with open installments.
 assert.ok(await protectedCard.getByRole("switch").isDisabled());
 assert.ok(await page.getByRole("button",{name:/Desativar acesso/}).isDisabled());
 await page.getByRole("button",{name:"Todos os limites",exact:true}).click();
 assert.equal(await sections.count(),groups.length+1);
 const existing=page.getByTestId("admin-loan-existing-filters");
 assert.ok(await existing.getByRole("button",{name:/Com pedido H2/}).isVisible());
 assert.equal(await existing.getByRole("button",{name:/Parcelas abertas/}).count(),0);
 const more=page.getByTestId("admin-loan-more-filters");await more.click();
 assert.equal(await more.getAttribute("aria-expanded"),"true");
 assert.ok(await existing.getByRole("button",{name:/Parcelas abertas/}).isVisible());
 await existing.getByRole("button",{name:/Parcelas abertas/}).click();
 assert.equal(await sections.count(),1);
 assert.match(await sections.first().innerText(),/1 cliente/);
 assert.ok(await page.getByRole("button",{name:/Desativar acesso/}).isDisabled());
 await more.click();assert.ok(await page.getByText("Filtro ativo: Parcelas abertas",{exact:true}).isVisible());
 await existing.getByRole("button",{name:/Todos \(/}).click();
 assert.equal(await sections.count(),groups.length+1);
 await panel.getByTestId("admin-loan-expand-limits").click();assert.equal(await buttons.count(),4);
 assert.ok(await page.getByRole("button",{name:/Novo Cliente/}).isVisible());assert.ok(await page.getByRole("button",{name:/Sync Gastos/}).isVisible());
 assert.ok(imageRequests.includes(photoUrl("fixture-correct")));assert.ok(imageRequests.includes(photoUrl("fixture-broken")));assert.ok(imageRequests.every(url=>[photoUrl("fixture-correct"),photoUrl("fixture-protected"),photoUrl("fixture-broken")].includes(url)),JSON.stringify(imageRequests));
 assert.deepEqual(errors,[]);assert.deepEqual(writes,[]);assert.deepEqual(unexpected,[]);
 results.push({name,status:"passed"});console.log("PASS "+name);
}catch(error){results.push({name,status:"failed",error:String(error)});console.error("FAIL "+name+": "+error.message);await page.screenshot({path:path.join(shots,name+"-failure.png"),fullPage:false}).catch(()=>{});}
finally{await ctx.close();}
}}finally{await browser.close();}
}
await new Promise(r=>server.close(r));
await writeFile(path.join(shots,"report.json"),JSON.stringify(results,null,2));
console.log(results.filter(r=>r.status==="passed").length+"/"+results.length+" browser scenarios passed");
if(results.some(r=>r.status==="failed"))process.exitCode=1;
