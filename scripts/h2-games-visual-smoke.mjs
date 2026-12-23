import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {mkdir,writeFile,rm,access} from "node:fs/promises";
import path from "node:path";
import {chromium} from "playwright";

// Run from the repository root with Playwright installed outside the project.
// Only the actual React game components and styles are mounted. All API responses
// are synthetic, no real session, production requests, or database is used.
const root=process.cwd();
const origin="http://127.0.0.1:4175";
const html=path.join(root,"client","h2-games-visual-fixture.html");
const entry=path.join(root,"client","src","h2-games-visual-fixture.tsx");
const output=path.join(root,"h2-games-visual-artifacts");
const fixtureHtml='<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>H2 Games — fixture</title></head><body><div id="root"></div><script type="module" src="/src/h2-games-visual-fixture.tsx"></script></body></html>';
const fixtureEntry=`import {createRoot} from "react-dom/client";
import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {httpBatchLink} from "@trpc/client";
import superjson from "superjson";
import {trpc} from "./lib/trpc";
import "./index.css";
import JacareDemo from "./pages/JacareDemo";
const queryClient=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}});
const client=trpc.createClient({links:[httpBatchLink({url:"/api/trpc",transformer:superjson})]});
createRoot(document.getElementById("root")!).render(
  <trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}><JacareDemo/></QueryClientProvider></trpc.Provider>
);
`;
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
for(const file of [html,entry]){
  let exists=false;
  try{await access(file);exists=true;}catch(error){if(error.code!=="ENOENT")throw error;}
  assert(!exists,"Refusing to overwrite fixture: "+file);
}
let server,browser;
try{
  await writeFile(html,fixtureHtml,{flag:"wx"});
  await writeFile(entry,fixtureEntry,{flag:"wx"});
  await mkdir(output,{recursive:true});
  server=spawn("pnpm",["exec","vite","--host","127.0.0.1","--port","4175","--strictPort"],{
    cwd:root,env:{...process.env,NODE_ENV:"production"},stdio:"inherit",detached:true
  });
  let ready=false;
  for(let i=0;i<90;i++){
    if(server.exitCode!==null)throw Error("Vite exited before the fixture was ready");
    try{if((await fetch(origin+"/h2-games-visual-fixture.html")).ok){ready=true;break;}}catch{}
    await delay(1000);
  }
  assert(ready,"Local fixture did not start");
  browser=await chromium.launch({headless:true});
  for(const [label,width,height] of [["desktop",1440,900],["mobile",390,844],["small",320,640]]){
    const context=await browser.newContext({viewport:{width,height},reducedMotion:"reduce",deviceScaleFactor:1});
    const page=await context.newPage();
    const errors=[];
    page.on("pageerror",error=>errors.push(error.message));
    await page.addInitScript(()=>localStorage.setItem("cp_token","visual-fixture-not-a-real-session"));
    await context.route("**/*",async route=>{
      const url=new URL(route.request().url());
      if(url.origin!==origin)return route.abort();
      if(!url.pathname.startsWith("/api/trpc/"))return route.continue();
      const now=Date.now();
      const status={balance:12345678,nextGrantAt:now+86400000,serverNow:now,sequence:1,granted:0,last:null,housePercent:40,fund:10000000};
      const result=decodeURIComponent(url.pathname.slice("/api/trpc/".length)).split(",").map(name=>{
        const data=name==="jacareDemo.status"?status:
          name==="jacareDemo.blackjackStatus"?{balance:status.balance,nextGrantAt:status.nextGrantAt,serverNow:now,room:null}:
          name==="jacareDemo.gamePresence"?{success:true}:null;
        assert(data!==null,"Unexpected fixture procedure: "+name);
        return {result:{data:{json:data}}};
      });
      return route.fulfill({status:200,contentType:"application/json",body:JSON.stringify(url.searchParams.get("batch")==="1"?result:result[0])});
    });
    async function layout(screen){
      await page.locator(".h2g-skin").first().waitFor({state:"visible"});
      await page.evaluate(()=>document.fonts.ready);
      const sizes=await page.evaluate(()=>({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));
      assert(sizes.scroll<=sizes.width+1,screen+" has horizontal overflow: "+JSON.stringify(sizes));
      assert.equal(errors.length,0,screen+" page errors: "+errors.join("; "));
      await page.screenshot({path:path.join(output,label+"-"+screen+".png"),fullPage:true,animations:"disabled"});
      console.log("PASS "+label+" "+screen+" at "+width+"x"+height);
    }
    await page.goto(origin+"/h2-games-visual-fixture.html");
    const croc=page.locator(".h2g-cover--croc img");
    await croc.waitFor({state:"visible"});
    await page.waitForFunction(()=>{const image=document.querySelector(".h2g-cover--croc img");return image?.complete&&image.naturalWidth>0;});
    await page.getByText("12.345.678",{exact:true}).waitFor({state:"visible"});
    assert.equal(await page.locator(".h2g-game-card").count(),2);
    const cols=await page.locator(".bj-game-grid").evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(" ").length);
    assert.equal(cols,width>640?2:1);
    await layout("lobby");
    await page.getByRole("button",{name:/Jacaré Dourado/}).click();
    await page.locator(".h2g-odds-summary").waitFor({state:"visible"});
    assert.equal(await page.locator(".jd-cabinet-screen .jd-reel").count(),4);
    assert.equal(await page.locator(".jd-cabinet-screen .jd-cell").count(),12);
    const clippedLabels=await page.locator(".jd-cabinet-screen .jd-animal-name").evaluateAll(labels=>labels.flatMap(el=>{
      const range=document.createRange();
      range.selectNodeContents(el);
      return range.getBoundingClientRect().width>el.clientWidth+0.5?[el.textContent]:[];
    }));
    assert.deepEqual(clippedLabels,[],"Symbol labels must fit their cells");
    assert.equal(await page.locator(".h2g-odds-summary > div").count(),3);
    assert(await page.getByRole("button",{name:"GIRAR",exact:true}).isEnabled());
    await page.getByRole("button",{name:"Tabela e chances"}).click();
    await page.locator("dialog.jd-guide[open]").waitFor({state:"visible"});
    assert.equal(await page.locator("dialog.jd-guide tbody tr").count(),5);
    await page.getByRole("button",{name:"Fechar tabela"}).click();
    await layout("jacare");
    await page.getByRole("button",{name:"Fechar jogo"}).click();
    await page.getByRole("button",{name:/Blackjack 21/}).click();
    await page.locator(".h2g-blackjack .bt-scene").waitFor({state:"visible"});
    await page.locator(".h2g-blackjack .bj-wallet").getByText(/12\.345\.678/).waitFor({state:"visible"});
    await page.waitForFunction(()=>{const image=document.querySelector(".bt-scene-poster");return image?.complete&&image.naturalWidth>0;});
    assert(await page.getByRole("button",{name:/Distribuir cartas/}).isEnabled());
    await page.getByRole("button",{name:"Regras e pagamentos"}).click();
    await page.locator("dialog.bj-rules-dialog[open]").waitFor({state:"visible"});
    await page.getByRole("button",{name:"Fechar regras"}).click();
    await layout("blackjack");
    await page.getByRole("button",{name:"Voltar aos jogos"}).click();
    await page.locator(".h2g-game-card").first().waitFor({state:"visible"});
    await context.close();
  }
}finally{
  if(browser)await browser.close();
  if(server?.pid){try{process.kill(-server.pid,"SIGTERM");}catch{}}
  await rm(html,{force:true});await rm(entry,{force:true});
}
