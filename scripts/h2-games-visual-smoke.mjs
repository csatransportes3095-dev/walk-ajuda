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
  for(const [label,width,height] of [["desktop",1440,900],["mobile",390,844],["mobile-browser",390,650],["small",320,640]]){
    const context=await browser.newContext({viewport:{width,height},reducedMotion:"reduce",deviceScaleFactor:1});
    const page=await context.newPage();
    const errors=[],videoRequests=[];
    let balance=12345678,sequence=1,last=null,spinCount=0;
    let bjRoom=null;
    page.on("pageerror",error=>errors.push(error.message));
    await page.addInitScript(()=>localStorage.setItem("cp_token","visual-fixture-not-a-real-session"));
    await context.route("**/*",async route=>{
      const url=new URL(route.request().url());
      if(url.origin!==origin)return route.abort();
      if(/\.(webm|mp4)$/i.test(url.pathname))videoRequests.push(url.pathname);
      if(!url.pathname.startsWith("/api/trpc/"))return route.continue();
      const now=Date.now();
      const status={balance,nextGrantAt:now+86400000,serverNow:now,sequence,granted:0,last,housePercent:40,fund:10000000};
      function spinFixture(){
        const index=spinCount++;
        assert(index<3,"Unexpected extra round");
        const symbol=index===0?"fish":index===1?"duck":null;
        const reward=[1,3,0][index];
        const board=[["fish","duck","turtle"],["duck","turtle","croc"],["turtle","croc","fish"],["croc","fish","duck"]];
        if(symbol)for(const col of board)col[1]=symbol;
        last={cost:1,reward,symbol,line:symbol?1:null,board,awards:symbol?[{kind:symbol,count:1,reward}]:[]};
        balance+=reward-1;sequence++;
        return {...status,balance,sequence,last};
      }
      function joinFixture(){
        bjRoom={id:"fixture-room",mode:"solo",phase:"playing",revision:1,turn:0,deadline:now+90000,self:0,
          dealer:[{rank:"8",suit:"clubs"},null],seats:[{label:"Você",cost:10,cards:[{rank:"A",suit:"spades"},{rank:"7",suit:"hearts"}],done:false,outcome:null,payoutHalf:0}]};
        return {balance:balance-10,nextGrantAt:status.nextGrantAt,serverNow:now,room:bjRoom};
      }
      const result=decodeURIComponent(url.pathname.slice("/api/trpc/".length)).split(",").map(name=>{
        const data=name==="jacareDemo.status"?status:
          name==="jacareDemo.spin"?spinFixture():
          name==="jacareDemo.blackjackStatus"?{balance:bjRoom?balance-10:balance,nextGrantAt:status.nextGrantAt,serverNow:now,room:bjRoom}:
          name==="jacareDemo.blackjackJoin"?joinFixture():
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
    assert.equal(await page.locator(".h2g-premium-hero").count(),1);
    assert.equal(await page.locator(".h2g-game-card").count(),2,"Only existing playable demonstrations are listed");
    await page.waitForFunction(()=>[...document.querySelectorAll(".h2g-game-card img")].every(i=>i.complete&&i.naturalWidth>0));
    assert.equal(await page.locator(".h2g-cover--croc img").getAttribute("src"),"/jacare-media/h2-approved-croc-cover.svg");
    assert.equal(await page.locator(".h2g-cover--cards img").getAttribute("src"),"/jacare-media/h2-approved-blackjack-cover.svg");
    await layout("lobby");
    await page.getByRole("button",{name:/Jacaré Dourado/}).click();
    await page.locator(".h2g-odds-summary").waitFor({state:"visible"});
    assert.equal(await page.locator(".bj-hub-head").count(),0,"Game must not be nested in the lobby");
    assert.equal(await page.locator("main").count(),1);
    const atlasLoaded=await page.evaluate(()=>new Promise(resolve=>{
      const image=new Image();image.onload=()=>resolve(image.naturalWidth===960&&image.naturalHeight===192);
      image.onerror=()=>resolve(false);image.src="/jacare-media/h2-approved-atlas.svg";
    }));
    assert(atlasLoaded,"Approved five-symbol atlas must load");
    assert.equal(await page.locator(".h2g-premium.h2g-jacare").count(),1);
    const renderedAtlas=await page.locator(".jd-cabinet-screen .jd-animal").first().evaluate(el=>getComputedStyle(el).backgroundImage);
    assert(renderedAtlas.includes("h2-approved-atlas.svg"),"The actual board must use the approved artwork");
    const samples=await page.evaluate(async()=>{
      const img=new Image();img.src="/jacare-media/h2-approved-atlas.svg";await img.decode();
      const canvas=document.createElement("canvas");canvas.width=960;canvas.height=192;
      const ctx=canvas.getContext("2d");ctx.drawImage(img,0,0);
      return [0,1,2,3,4].map(i=>{
        const pixels=ctx.getImageData(i*192,0,192,192).data;
        let opaque=0,bright=0;for(let n=0;n<pixels.length;n+=4){if(pixels[n+3]===255)opaque++;if(pixels[n]+pixels[n+1]+pixels[n+2]>260)bright++;}
        return {opaque,bright};
      });
    });
    assert(samples.every(v=>v.opaque>36000&&v.bright>300),"All five embedded artworks must render, not just load an empty SVG");
    async function primaryViewport(){
      if(width>640)return;
      const visible=await page.evaluate(()=>{
        return [".jd-wallet",".jd-cabinet-screen",".h2g-result",".jd-spin"].map(selector=>{
          const rect=document.querySelector(selector).getBoundingClientRect();
          return {selector,top:Math.round(rect.top),bottom:Math.round(rect.bottom),viewport:innerHeight,visible:rect.top>=-1&&rect.bottom<=innerHeight+1};
        });
      });
      assert(visible.every(el=>el.visible),"Wallet, board, result and controls must fit: "+JSON.stringify(visible));
    }
    await primaryViewport();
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
    await page.evaluate(()=>window.scrollTo({top:0,behavior:"instant"}));
    await layout("jacare");
    for(const [outcome,net,labelText] of [["refund","0","Devolução integral"],["profit","+2","Ganho líquido"],["loss","-1","Sem prêmio"]]){
      await page.getByRole("button",{name:"GIRAR",exact:true}).click();
      const receipt=page.locator(".h2g-result[data-outcome="+outcome+"]");
      await receipt.waitFor({state:"visible"});
      assert.equal(await receipt.locator(".jd-receipt-total b").innerText(),net);
      assert.equal(await receipt.locator(".jd-receipt-copy strong").innerText(),labelText);
      assert.equal(await page.locator(".jd-wallet strong").innerText(),balance.toLocaleString("pt-BR"));
      assert.equal(await page.locator(".jd-cabinet-screen .jd-cell").count(),12);
      await primaryViewport();
      await layout("jacare-"+outcome);
    }
    await page.getByRole("button",{name:"Fechar jogo"}).click();
    await page.getByRole("button",{name:/Blackjack 21/}).click();
    await page.locator(".h2g-blackjack .bt-scene").waitFor({state:"visible"});
    await page.locator(".h2g-blackjack .bj-wallet strong").getByText(balance.toLocaleString("pt-BR"),{exact:false}).waitFor({state:"visible"});
    assert.equal(await page.locator(".bt-scene-static .bt-felt").count(),1);
    assert.equal(await page.locator(".bt-stage video,.bt-scene-poster").count(),0,"Demo must not mount background video or poster");
    assert.deepEqual(videoRequests,[],"Demo must not download background videos");
    assert(await page.getByRole("button",{name:/Distribuir cartas/}).isEnabled());
    await page.getByRole("button",{name:"Regras e pagamentos"}).click();
    await page.locator("dialog.bj-rules-dialog[open]").waitFor({state:"visible"});
    await page.getByRole("button",{name:"Fechar regras"}).click();
    await layout("blackjack");
    await page.getByRole("button",{name:/Distribuir cartas/}).click();
    await page.getByRole("button",{name:"Pedir carta"}).waitFor({state:"visible"});
    await page.locator(".bt-seat-summary").getByText("18 pts").waitFor({state:"visible"});
    await page.waitForFunction(()=>{
      const canvas=document.querySelector(".bt-cards-canvas");
      if(!canvas||!canvas.width||!canvas.height)return false;
      const pixels=canvas.getContext("2d").getImageData(0,0,canvas.width,canvas.height).data;
      for(let i=3;i<pixels.length;i+=4)if(pixels[i]>0)return true;
      return false;
    });
    assert.equal(await page.locator(".bt-stage video").count(),0);
    assert.deepEqual(videoRequests,[]);
    await layout("blackjack-hand");
    await page.getByRole("button",{name:"Voltar aos jogos"}).click();
    await page.locator(".h2g-game-card").first().waitFor({state:"visible"});
    await context.close();
  }
}finally{
  if(browser)await browser.close();
  if(server?.pid){try{process.kill(-server.pid,"SIGTERM");}catch{}}
  await rm(html,{force:true});await rm(entry,{force:true});
}
