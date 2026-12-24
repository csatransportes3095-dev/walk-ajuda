import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {mkdir,writeFile,rm,access} from "node:fs/promises";
import path from "node:path";
import {chromium} from "playwright";
import {randomUUID,randomInt} from "node:crypto";
import {createWaitingRoom,joinWaitingRoom,leaveWaitingRoom,beginMultiplayer,actMultiplayer,multiplayerView,humanTrucoRules,humanTableRules,dominoSides,sharedDrawRules,soloRouletteRules} from "./multiplayer-fixture.mjs";
// Independent expectations for BRL-only presentation; fixture balances remain credits.
const brl=n=>new Intl.NumberFormat("pt-BR",{style:"currency",currency:"BRL"}).format(n).replace(/\u00a0/g," ");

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
import {GamesVisibilityControl} from "./components/JacareDemoSettings";
const queryClient=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}});
const client=trpc.createClient({links:[httpBatchLink({url:"/api/trpc",transformer:superjson})]});
createRoot(document.getElementById("root")!).render(
  <trpc.Provider client={client} queryClient={queryClient}><QueryClientProvider client={queryClient}>{new URLSearchParams(location.search).has("admin")?<GamesVisibilityControl/>:<JacareDemo/>}</QueryClientProvider></trpc.Provider>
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
  for(const [label,width,height] of [["desktop",1440,900],["mobile",390,844],["mobile-browser",390,650],["short-browser",360,600],["small",320,640]]){
    const context=await browser.newContext({viewport:{width,height},reducedMotion:label==="mobile"?"no-preference":"reduce",deviceScaleFactor:width<=640?2:1,isMobile:width<=640,hasTouch:width<=640});
    const page=await context.newPage();
    const errors=[],videoRequests=[];
    let balance=12345678,sequence=1,last=null,spinCount=0;
    let bjRoom=null,visibleGames=["jacare","blackjack"];
    const allGames=["jacare","blackjack","truco-paulista","truco-mineiro","poker","domino","roulette","tranca"];
    page.on("pageerror",error=>errors.push(error.message));
    await page.addInitScript(()=>localStorage.setItem("cp_token","visual-fixture-not-a-real-session"));
    const humanRooms=new Map();
    const humanRules=new Map(["truco-paulista","truco-mineiro"].map(game=>[game,humanTrucoRules(game,randomInt)]));
    for(const game of ["poker","domino","tranca"])humanRules.set(game,humanTableRules(game,randomInt));
    for(const game of ["roulette","jacare"])humanRules.set(game,sharedDrawRules(game,randomInt));
    function humanFixture(input){
      const id=input.cpToken==="visual-fixture-not-a-real-session"?101:input.cpToken==="visual-fixture-second-not-a-real-session"?202:null;
      assert(id!==null,"Fixture only accepts two synthetic sessions");
      const {game,command}=input,solo=input.mode==="solo",key=solo?"solo:"+game:game;
      const rules=solo&&game==="roulette"?soloRouletteRules(randomInt):humanRules.get(game);
      assert(rules,"Unknown multiplayer fixture game");
      let room=humanRooms.get(key);
      // Only the primary synthetic account uses a paid solo room in this fixture.
      // The actual MySQL integration independently verifies the accounting rules.
      if(solo)assert.equal(id,101);
      const member=()=>room?.customers.includes(id);
      if(command.kind==="join"){
        if(!room||room.phase==="finished"||room.phase==="cancelled"){
          room=createWaitingRoom(randomUUID(),id,rules,command.stake??0);
          if(solo){room=beginMultiplayer({...room,mode:"solo",customers:[id,0]},id,room.revision,rules);balance-=room.stake;}
        }else if(!member())room=joinWaitingRoom(room,id,rules);
      }else if(command.kind!=="status"&&member()&&room.id===command.roomId&&room.revision===command.revision){
        if(command.kind==="start")room=beginMultiplayer(room,id,command.revision,rules);
        else if(command.kind==="leave")room=leaveWaitingRoom(room,id,command.revision);
        else room=actMultiplayer(room,id,command.revision,command.action,rules);
      }
      if(solo&&room?.phase==="playing"){
        let state=room.state;
        for(let i=0;i<12&&!rules.finished(state)&&rules.project(state,0).turn===1;i++)state=rules.computer(state);
        room={...room,state,phase:rules.finished(state)?"finished":"playing"};
      }
      if(solo&&room?.phase==="finished"&&!room.payouts){
        const winner=rules.project(room.state,0).winner;
        const payout=winner==="tie"?room.stake:winner===0?room.stake*(rules.soloWinMultiplier?.(room.state)??2):0;
        room={...room,payouts:[payout,0]};balance+=payout;
      }
      if(room)humanRooms.set(key,room);
      const serverNow=Date.now();
      return {serverNow,deadline:!solo&&member()&&room.phase==="playing"?serverNow+90000:null,
        room:member()&&room.phase!=="cancelled"?multiplayerView(room,id,rules):null};
    }
    const routeFixture=async route=>{
      const url=new URL(route.request().url());
      if(url.origin!==origin)return route.abort();
      if(/\.(webm|mp4)$/i.test(url.pathname))videoRequests.push(url.pathname);
      if(!url.pathname.startsWith("/api/trpc/"))return route.continue();
      const now=Date.now();
      const status={balance,nextGrantAt:now+86400000,serverNow:now,sequence,granted:0,last,housePercent:40,fund:10000000};
      function spinFixture(input){
        const index=spinCount++;
        assert(index<3,"Unexpected extra round");
        const symbol=index===0?"fish":index===1?"duck":null;
        const reward=[1,3,0][index];
        const board=[["fish","duck","turtle"],["duck","turtle","croc"],["turtle","croc","fish"],["croc","fish","duck"]];
        const paylines=[[0,0,0,0],[1,1,1,1],[2,2,2,2],[0,1,1,0],[2,1,1,2]],selectedLine=input.selectedLine??1;
        assert(input.terms.startsWith("v3:"+selectedLine+":")||input.selectedLine===undefined);
        if(symbol)board.forEach((col,i)=>col[paylines[selectedLine][i]]=symbol);
        last={cost:1,reward,symbol,line:symbol?selectedLine:null,board,awards:symbol?[{kind:symbol,count:1,reward}]:[]};
        balance+=reward-1;sequence++;
        return {...status,balance,sequence,last};
      }
      function bjView(){return {balance,nextGrantAt:status.nextGrantAt,serverNow:now,room:bjRoom};}
      function joinFixture(input){
        const cost=input.cost;
        balance-=cost;
        const multiplayer=input.mode==="multiplayer";
        bjRoom={id:multiplayer?"fixture-multi":"fixture-room",mode:input.mode,phase:multiplayer?"waiting":"playing",
          revision:1,turn:multiplayer?null:0,deadline:multiplayer?null:now+90000,self:0,
          dealer:multiplayer?[]:[{rank:"6",suit:"hearts"},null],
          seats:[{label:"Você",cost,cards:multiplayer?[]:[{rank:"8",suit:"spades"},{rank:"A",suit:"hearts"}],done:false,outcome:null,payoutHalf:0}]};
        if(multiplayer)for(let n=2;n<=5;n++)bjRoom.seats.push({label:"Jogador "+n,cost,cards:[],done:false,outcome:null,payoutHalf:0});
        return bjView();
      }
      function actionFixture(input){
        assert.equal(input.roomId,bjRoom.id);
        assert.equal(input.revision,bjRoom.revision);
        bjRoom={...bjRoom,revision:bjRoom.revision+1,seats:bjRoom.seats.map(seat=>({...seat,cards:[...seat.cards]}))};
        if(input.action==="hit"){
          assert.equal(bjRoom.phase,"playing");
          bjRoom.seats[0].cards.push({rank:"J",suit:"hearts"});
        }else if(input.action==="stand"){
          assert.equal(bjRoom.phase,"playing");
          bjRoom.phase="finished";bjRoom.turn=null;bjRoom.deadline=null;
          bjRoom.dealer=[{rank:"6",suit:"hearts"},{rank:"A",suit:"diamonds"}];
          Object.assign(bjRoom.seats[0],{done:true,outcome:"win",payoutHalf:bjRoom.seats[0].cost*4});
          balance+=bjRoom.seats[0].payoutHalf/2;
        }else if(input.action==="leave"){
          assert.equal(bjRoom.phase,"waiting");
          balance+=bjRoom.seats[0].cost;bjRoom=null;
        }else throw Error("Unexpected fixture action: "+input.action);
        return bjView();
      }
      const requestBody=route.request().method()==="POST"?route.request().postDataJSON():null;
      const result=decodeURIComponent(url.pathname.slice("/api/trpc/".length)).split(",").map((name,index)=>{
        const input=(url.searchParams.get("batch")==="1"?requestBody?.[String(index)]:requestBody)?.json;
        const data=name==="jacareDemo.status"?status:
          name==="jacareDemo.spin"?spinFixture(input):
          name==="jacareDemo.blackjackStatus"?bjView():
          name==="jacareDemo.blackjackJoin"?joinFixture(input):
          name==="jacareDemo.blackjackAction"?actionFixture(input):
          (name==="jacareDemo.humanTruco"||name==="jacareDemo.humanTable"||name==="jacareDemo.sharedDraw")?humanFixture(input):
          name==="jacareDemo.gamePresence"?{success:true}:
          name==="jacareDemo.lobbyVisibility"?{games:[...visibleGames]}:
          name==="jacareDemo.setLobbyVisibility"?(visibleGames=allGames.filter(id=>input.games.includes(id)),{games:[...visibleGames]}):null;
        assert(data!==null,"Unexpected fixture procedure: "+name);
        return {result:{data:{json:data}}};
      });
      return route.fulfill({status:200,contentType:"application/json",body:JSON.stringify(url.searchParams.get("batch")==="1"?result:result[0])});
    };
    await context.route("**/*",routeFixture);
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
    await page.getByText(brl(balance),{exact:true}).waitFor({state:"visible"});
    assert.equal(await page.locator(".h2g-lobby-wallet small").innerText(),"CARTEIRA FICTÍCIA");
    assert.match(await page.locator(".h2g-lobby-wallet").innerText(),/sem valor monetário/);
    assert.equal(await page.locator(".h2g-game-card").count(),2);
    const cols=await page.locator(".bj-game-grid").evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(" ").length);
    assert.equal(cols,width>640?2:1);
    assert.equal(await page.locator(".h2g-premium-hero").count(),1);
    assert.equal(await page.locator(".h2g-game-card").count(),2,"Only existing playable demonstrations are listed");
    await page.waitForFunction(()=>[...document.querySelectorAll(".h2g-game-card img")].every(i=>i.complete&&i.naturalWidth>0));
    assert.equal(await page.locator(".h2g-cover--croc img").getAttribute("src"),"/jacare-media/h2-approved-croc-cover.svg");
    assert.equal(await page.locator(".h2g-cover--cards img").getAttribute("src"),"/jacare-media/h2-approved-blackjack-cover.svg");
    await layout("lobby");
    await page.getByRole("button",{name:/Jacaré Dourado/i}).click();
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
    await page.getByRole("combobox",{name:"Linha da rodada"}).selectOption("3");
    assert.equal(await page.getByRole("combobox",{name:"Linha da rodada"}).inputValue(),"3");
    await page.locator('.jd-cabinet-screen .jd-line-svg[data-line-kind="selection"][data-line="3"]').waitFor({state:"visible"});
    assert.equal(await page.locator(".jd-cabinet-screen .jd-winning-cell").count(),0);
    await page.getByRole("button",{name:"Tabela e chances"}).click();
    await page.locator("dialog.jd-guide[open]").waitFor({state:"visible"});
    assert.equal(await page.locator("dialog.jd-guide tbody tr").count(),5);
    await page.locator("dialog.jd-guide .jd-line-options button").nth(4).click();
    await page.getByRole("button",{name:"Fechar tabela"}).click();
    assert.equal(await page.getByRole("combobox",{name:"Linha da rodada"}).inputValue(),"4");
    await page.evaluate(()=>window.scrollTo({top:0,behavior:"instant"}));
    await layout("jacare");
    for(const [outcome,net,labelText] of [["refund",brl(0),"Devolução integral"],["profit","+"+brl(2),"Ganho líquido"],["loss",brl(-1),"Sem prêmio"]]){
      await page.getByRole("button",{name:"GIRAR",exact:true}).click();
      if(label==="mobile")await page.locator('.jd-reel[data-reel-state="moving"]').first().waitFor({state:"visible"});
      const receipt=page.locator(".h2g-result[data-outcome="+outcome+"]");
      await receipt.waitFor({state:"visible"});
      assert.equal(await receipt.locator(".jd-receipt-total b").innerText(),net);
      assert.equal(await receipt.locator(".jd-receipt-copy strong").innerText(),labelText);
      if(outcome==="loss"){
        assert.equal(await page.locator(".jd-cabinet-screen .jd-winning-cell").count(),0);
        await page.locator('.jd-cabinet-screen .jd-line-svg[data-line-kind="selection"][data-line="4"]').waitFor({state:"visible"});
      }else{
        assert.equal(await page.locator(".jd-cabinet-screen .jd-winning-cell").count(),4);
        await page.locator('.jd-cabinet-screen .jd-line-svg[data-line-kind="result"][data-line="4"]').waitFor({state:"visible"});
      }
      assert.equal(await page.locator(".jd-wallet strong").innerText(),brl(balance));
      assert.equal(await page.locator(".jd-cabinet-screen .jd-cell").count(),12);
      await primaryViewport();
      await layout("jacare-"+outcome);
    }
    await page.getByRole("button",{name:"Fechar jogo"}).click();
    await page.getByRole("button",{name:/Blackjack 21/i}).click();
    await page.locator(".h2g-blackjack .bt-scene").waitFor({state:"visible"});
    await page.locator(".h2g-blackjack .bj-wallet strong").getByText(brl(balance),{exact:false}).waitFor({state:"visible"});
    assert.equal(await page.locator(".bt-scene-static .bt-felt").count(),1);
    assert.equal(await page.locator(".bt-stage video,.bt-scene-poster").count(),0,"Demo must not mount background video or poster");
    assert.deepEqual(videoRequests,[],"Demo must not download background videos");
    assert(await page.getByRole("button",{name:/Iniciar mão/}).isEnabled());
    async function blackjackViewport(phase){
      if(width>640)return;
      const elements=await page.evaluate(phase=>{
        const selectors=[".bj-head",".bj-wallet",".bt-scene-static",".bj-round-status",...(phase==="setup"?[".bj-setup",".bj-stake-menu select",".bj-controls-dock > .bj-primary"]:[".bj-actions"])];
        const seats=document.querySelector(".bt-seats");if(seats?.children.length)selectors.push(".bt-seats");
        const viewport=window.visualViewport;
        return selectors.map(selector=>{
          const el=document.querySelector(selector),r=el.getBoundingClientRect();
          return {selector,top:Math.round(r.top),bottom:Math.round(r.bottom),height:Math.round(viewport?.height??innerHeight),scrollY:window.scrollY,visible:r.top>=(viewport?.offsetTop??0)-1&&r.bottom<=(viewport?.offsetTop??0)+(viewport?.height??innerHeight)+1&&r.left>=-1&&r.right<=innerWidth+1};
        });
      },phase);
      assert(elements.every(e=>e.visible&&Math.abs(e.scrollY)<=1),"Blackjack "+phase+" must fit the visible browser viewport: "+JSON.stringify(elements));
      // The rules dialog also has .bj-primary, but is closed during this check.
      // Measure only the actual round controls, not a hidden dialog button.
      const actions=page.locator(phase==="setup"?".bj-controls-dock > .bj-primary":".bj-controls-dock .bj-actions button");
      assert.equal(await actions.count(),phase==="setup"?1:2,"Expected round controls must be present");
      const touchTargets=await actions.evaluateAll(buttons=>buttons.map(b=>{
        const r=b.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
        return {label:b.textContent,width:r.width,height:r.height,hit:hit?.tagName,hitClass:hit?.className,uncovered:!!hit&&b.contains(hit)};
      }));
      assert(touchTargets.every(b=>b.height>=44&&b.width>=44&&b.uncovered),"Primary controls must be tappable, not covered: "+JSON.stringify(touchTargets));
    }
    await blackjackViewport("setup");
    const picker=page.getByRole("combobox",{name:"Valor da rodada"});
    assert.deepEqual(await picker.locator("option").evaluateAll(o=>o.map(x=>Number(x.value))),[1,5,10,15,20,50]);
    assert.equal(await page.locator(".bj-quick").count(),0);
    await picker.selectOption("15");assert.equal(await picker.inputValue(),"15");await picker.selectOption("10");
    await page.getByRole("button",{name:"Regras e pagamentos"}).click();
    await page.locator("dialog.bj-rules-dialog[open]").waitFor({state:"visible"});
    assert.equal(await page.locator("dialog .bj-preferences button").count(),1,"Ambient sound setting remains available");
    await page.getByRole("button",{name:"Fechar regras"}).click();
    await layout("blackjack");
    await page.getByRole("button",{name:/Iniciar mão/}).click();
    await page.getByRole("button",{name:"Pedir carta"}).waitFor({state:"visible"});
    await page.locator(".bt-seat-summary").getByText("19 pts",{exact:true}).waitFor({state:"visible"});
    assert.equal(await page.locator(".bt-seats-single").count(),1,"Solo score must be inside the table");
    await blackjackViewport("playing");
    await page.waitForFunction(()=>{
      const canvas=document.querySelector(".bt-cards-canvas");
      if(!canvas||!canvas.width||!canvas.height)return false;
      const pixels=canvas.getContext("2d").getImageData(0,0,canvas.width,canvas.height).data;
      for(let i=3;i<pixels.length;i+=4)if(pixels[i]>0)return true;
      return false;
    });
    assert.equal(await page.locator(".bt-stage video").count(),0);
    assert.deepEqual(videoRequests,[]);
    await page.waitForFunction(()=>!document.querySelector(".bt-physical-deck")?.disabled);
    await layout("blackjack-hand");
    const beforeRound=balance;
    await page.getByRole("button",{name:"Comprar carta do baralho"}).click();
    await page.waitForFunction(()=>document.querySelector(".bt-sr-only[aria-live]")?.textContent.includes("J de copas"));
    if(label==="mobile"){
      const savedRoom=bjRoom.id,savedRevision=bjRoom.revision,savedBalance=balance;
      await page.reload();
      await page.waitForFunction(()=>document.querySelector(".bt-sr-only[aria-live]")?.textContent.includes("J de copas"));
      assert.equal(bjRoom.id,savedRoom);assert.equal(bjRoom.revision,savedRevision);assert.equal(balance,savedBalance);
      await page.waitForFunction(()=>!document.querySelector(".bt-physical-deck")?.disabled);
    }
    await blackjackViewport("playing");
    await page.getByRole("button",{name:"Parar",exact:true}).click();
    await page.locator(".bj-round-status[data-outcome=profit]").waitFor({state:"visible"});
    assert.equal(await page.locator(".bj-round-status strong").innerText(),"Vitória");
    assert.equal((await page.locator(".bj-net-value").innerText()).replace(/\s+/g," "),"+"+brl(10)+" líquido fictício");
    assert.equal(balance,beforeRound+20);
    await page.locator(".bj-wallet strong").getByText(brl(balance),{exact:false}).waitFor({state:"visible"});
    await blackjackViewport("setup");
    await layout("blackjack-finished");
    // Check that the actual card canvas has a safety margin at its edges once the hand is settled.
    const edge=await page.locator(".bt-cards-canvas").evaluate(canvas=>{
      const {width:w,height:h}=canvas,ctx=canvas.getContext("2d");
      const edge=[ctx.getImageData(0,0,w,1).data,ctx.getImageData(0,h-1,w,1).data,ctx.getImageData(0,0,1,h).data,ctx.getImageData(w-1,0,1,h).data];
      return edge.every(data=>{for(let i=3;i<data.length;i+=4)if(data[i]>80)return false;return true;});
    });
    assert(edge,"Card faces must not be cut off at the canvas edges");
    await page.getByRole("button",{name:"Multiplayer",exact:true}).click();
    await page.getByRole("button",{name:/Entrar na mesa/}).click();
    await page.getByRole("button",{name:"Iniciar rodada"}).waitFor({state:"visible"});
    assert.equal(await page.locator(".bt-seats .bt-seat").count(),5);
    assert.equal(await page.locator(".bj-seat-count").innerText(),"5/5");
    assert.equal(await page.locator(".bj-round-status strong").innerText(),"Mesa completa");
    assert(await page.getByRole("button",{name:"Iniciar rodada",exact:true}).isEnabled());
    assert(await page.locator(".bj-seat-count").evaluate(el=>getComputedStyle(el).whiteSpace==="nowrap"&&el.scrollWidth<=el.clientWidth+1),"Occupancy must remain on one line");
    assert(await page.locator(".bt-seats-multiplayer .bt-seat-summary").evaluateAll(els=>els.every(el=>el.textContent==="Na mesa"&&el.scrollWidth<=el.clientWidth+1&&getComputedStyle(el).overflowWrap==="normal")),"Waiting labels must be readable");
    await blackjackViewport("waiting");
    await layout("blackjack-multiplayer-waiting");
    await page.getByRole("button",{name:"Sair e devolver"}).click();
    await page.getByRole("button",{name:/Entrar na mesa/}).waitFor({state:"visible"});
    await blackjackViewport("setup");
    await page.getByRole("button",{name:"Voltar aos jogos"}).click();
    await page.locator(".h2g-game-card").first().waitFor({state:"visible"});
    // Exercise the real admin component against the same synthetic API.
    const savedBalance=balance;
    await page.goto(origin+"/h2-games-visual-fixture.html?admin=1");
    const switches=page.getByRole("switch");
    await switches.first().waitFor({state:"visible"});
    assert.equal(await switches.count(),8);
    assert.equal(await page.getByRole("switch",{name:"Truco Paulista"}).getAttribute("aria-checked"),"false");
    await page.getByRole("button",{name:"Mostrar todos"}).click();
    await page.getByRole("button",{name:"Salvar jogos visíveis"}).click();
    await page.getByText("8 de 8 jogos visíveis na configuração salva.").waitFor({state:"visible"});
    assert.deepEqual(visibleGames,allGames);
    await page.goto(origin+"/h2-games-visual-fixture.html");
    await page.locator('.h2g-practice-tile[data-game="tranca"]').waitFor({state:"visible"});
    assert.equal(await page.locator(".h2g-game-card").count(),8);
    await layout("lobby-eight");
    // The regular regression checks use reduced motion. Also exercise the
    // actual transfer animations and touch gestures on the main mobile size.
    const motionEnabled=label==="mobile";
    await page.emulateMedia({reducedMotion:motionEnabled?"no-preference":"reduce"});
    await page.evaluate(()=>{
      window.__h2Motion=[];
      const animate=Element.prototype.animate;
      Element.prototype.animate=function(keyframes,options){
        const result=animate.call(this,keyframes,options);
        if(this instanceof HTMLElement&&this.dataset.pieceId){
          window.__h2Motion.push({id:this.dataset.pieceId,keyframes,zone:this.closest("[data-drop-zone]")?.getAttribute("data-drop-zone"),player:!!this.closest(".h2p-player")});
        }
        return result;
      };
    });
    const settleMotion=()=>page.waitForFunction(()=>!document.querySelector(".h2p-page [data-moving=true]"),{},{timeout:4000});
    const clearMotion=()=>page.evaluate(()=>{window.__h2Motion=[];});
    for(const id of allGames.slice(2)){
      await page.locator('.h2g-practice-tile[data-game="'+id+'"]').click();
      const arena=page.locator('.h2p-page[data-game="'+id+'"]');
      await arena.waitFor({state:"visible"});
      await settleMotion();
      if(["domino","truco-paulista","truco-mineiro","tranca"].includes(id))assert.equal(await arena.locator(".h2p-table > .h2p-score").count(),1,"Score belongs inside table");
      assert.equal(await arena.getByText("Em andamento",{exact:true}).count(),0,"No redundant ongoing-result panel");
      await layout(id+"-start");
      await clearMotion();
      if(id.startsWith("truco-")){

        const table=arena.locator(".h2p-truco");
        assert.equal(await table.getAttribute("data-round"),"1");
        assert.equal(await table.locator(".h2p-trick-lights span").count(),3);
        assert.equal((await table.locator(".h2p-trick-lights").innerText()).trim(),"","No numbered trick labels");
        const raise=arena.getByRole("button",{name:"Truco",exact:true});
        assert(await raise.isEnabled());assert(await arena.getByRole("button",{name:"Correr",exact:true}).isEnabled());
        if(motionEnabled){
          await page.evaluate(()=>{window.__h2Speech=[];if("speechSynthesis" in window)window.speechSynthesis.speak=u=>window.__h2Speech.push(u.text);});
          await arena.getByRole("button",{name:"Configurações de áudio"}).click();
          await arena.getByLabel("Efeitos sonoros").check();
          await arena.getByRole("button",{name:"Configurações de áudio"}).click();
        }
        await raise.click();
        if(motionEnabled&&await page.evaluate(()=>"speechSynthesis" in window)){
          assert(await page.evaluate(()=>window.__h2Speech.includes("Truco!")),"A confirmed raise must trigger the Portuguese utterance");
        }
        // Interrupt a match; the stored hand, including a pending call, must remain.
        const key=await page.evaluate(id=>Object.keys(localStorage).find(k=>k.startsWith("h2.practice.v4.")&&k.endsWith("."+id)),id);
        assert(key);
        const saved=await page.evaluate(k=>JSON.parse(localStorage.getItem(k)),key);
        await arena.getByRole("button",{name:"Voltar aos jogos"}).click();
        await page.locator('.h2g-practice-tile[data-game="'+id+'"]').click();
        await table.waitFor({state:"visible"});
        const restored=await page.evaluate(k=>JSON.parse(localStorage.getItem(k)),key);
        assert.equal(restored.round,saved.round);assert.deepEqual(restored.hand.player,saved.hand.player);
        await settleMotion();
        for(let i=0;i<22;i++){
          const phase=await table.getAttribute("data-phase");
          if(phase==="finished"||Number(await table.getAttribute("data-round"))>1)break;
          if(phase==="cpu"){await page.waitForFunction(()=>document.querySelector(".h2p-truco")?.dataset.phase!=="cpu");continue;}
          if(phase==="offer"){await arena.getByRole("button",{name:/^Aceitar /}).click();continue;}
          const cards=arena.locator(".h2p-player button.h2p-card");
          if(await cards.count())await cards.first().click({position:{x:8,y:12}});
          await settleMotion();
        }
        const ended=await page.evaluate(k=>JSON.parse(localStorage.getItem(k)),key);
        assert(ended.hand.winner||ended.round>1,"First hand must finish");
        const completed=ended.score.some(n=>n>=12);
        if(!completed&&ended.round===1){
          await page.waitForFunction(()=>Number(document.querySelector(".h2p-truco")?.dataset.round)>1,{},{timeout:8000});
          const next=await page.evaluate(k=>JSON.parse(localStorage.getItem(k)),key);
          assert.deepEqual(next.score,ended.score,"Automatic hand must preserve the match score");
        }
        assert.equal(await arena.getByRole("button",{name:"Nova mão",exact:true}).count(),0);
        await settleMotion();
        if(motionEnabled&&id==="truco-paulista"){
          // Verify reload retains the active arena and current hand.
          const snapshot=await page.evaluate(k=>JSON.parse(localStorage.getItem(k)),key);
          await page.reload();
          await table.waitFor({state:"visible"});
          const recovered=await page.evaluate(k=>JSON.parse(localStorage.getItem(k)),key);
          assert.equal(recovered.round,snapshot.round);assert.deepEqual(recovered.hand.player,snapshot.hand.player);
          await settleMotion();
          await page.evaluate(()=>{
            window.__h2Motion=[];const animate=Element.prototype.animate;
            Element.prototype.animate=function(keyframes,options){
              const result=animate.call(this,keyframes,options);
              if(this instanceof HTMLElement&&this.dataset.pieceId)window.__h2Motion.push({id:this.dataset.pieceId,keyframes,zone:this.closest("[data-drop-zone]")?.getAttribute("data-drop-zone"),player:!!this.closest(".h2p-player")});
              return result;
            };
          });
        }
      }else if(id==="poker"){
        const first=arena.locator(".h2p-player button.h2p-card").first(),oldId=await first.getAttribute("data-piece-id");
        await first.click({position:{x:8,y:12}});
        assert.equal(await first.getAttribute("aria-pressed"),"true");
        await arena.getByRole("button",{name:"Trocar cartas",exact:true}).click();
        const banner=page.locator(".h2p-round-banner");await banner.waitFor({state:"visible"});
        const manifest=await banner.evaluate(el=>{const r=el.firstElementChild.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,w:innerWidth,h:innerHeight,pointer:getComputedStyle(el).pointerEvents};});
        assert(Math.abs(manifest.x-manifest.w/2)<2&&Math.abs(manifest.y-manifest.h/2)<2&&manifest.pointer==="none","Result notice must be centered and non-blocking: "+JSON.stringify(manifest));
        await settleMotion();
        assert.equal(await arena.locator('.h2p-player [data-piece-id="'+oldId+'"]').count(),0);
        assert.notEqual(await arena.locator(".h2p-round-summary").getAttribute("data-outcome"),"idle");
        assert(await arena.getByRole("button",{name:"Baralho encerrado",exact:true}).isDisabled());
        assert.equal(await arena.locator(".h2p-table-emblem small").innerText(),"Rodada concluída");
        if(motionEnabled)assert(await page.evaluate(()=>window.__h2Motion.some(m=>m.player)),"Poker must animate the actual replacement into the player's hand");
      }else if(id==="domino"){
        const upright=await arena.locator(".h2p-domino-hand button.h2p-tile").evaluateAll(els=>els.every(el=>{const r=el.getBoundingClientRect();return r.height>r.width*1.5&&getComputedStyle(el).flexDirection==="column";}));
         assert(upright,"Domino hand must use upright tiles");
        const first=arena.locator(".h2p-domino-hand button.h2p-tile").first(),chosen=await first.getAttribute("data-piece-id");
        assert.equal(await arena.locator(".h2p-chain-ends").count(),0);
        assert.equal(await arena.locator(".h2p-table > .h2p-score").count(),1);
        await first.click(); // Empty board has one legal side, no second action.
        await page.waitForFunction(()=>document.querySelector(".h2p-domino")?.dataset.phase!=="cpu");
        await settleMotion();
        assert.equal(await arena.locator('.h2p-domino-chain [data-piece-id="'+chosen+'"]').count(),1);
        if(motionEnabled)assert(await page.evaluate(id=>window.__h2Motion.some(m=>m.id===id&&!m.player),chosen),"Played tile must transfer to the actual chain");
      }else if(id==="roulette"){
        if(width<=640){await page.evaluate(()=>window.scrollTo(0,0));const action=await arena.getByRole("button",{name:"Sortear número"}).boundingBox();assert(action&&action.y>=0&&action.y+action.height<=height+12,"Roulette primary action should fit the compact viewport: "+JSON.stringify(action));}
        await arena.getByRole("button",{name:"Sortear número"}).click();
        await arena.locator(".h2p-wheel-pocket[data-current=true]").waitFor({state:"visible"});
        assert.equal(await arena.locator(".h2p-wheel-pocket[data-current=true]").count(),1);
        assert.match(await arena.locator(".h2p-wheel").getAttribute("aria-label"),/Roleta europeia · \d+ · (Vermelho|Preto|Zero)/);
        const aligned=await page.evaluate(()=>{
          const p=document.querySelector(".h2p-wheel-pocket[data-current=true]").getBoundingClientRect(),w=document.querySelector(".h2p-wheel").getBoundingClientRect();
          return Math.abs((p.x+p.width/2)-(w.x+w.width/2))<2&&p.y<w.y+w.height*.2;
        });
        assert(aligned,"Actual roulette result must align with the physical marker");
        // Check every possible stationary orientation, not only the random result.
        // This probes geometry only; restore the real transform without changing game state.
        const geometry=await page.evaluate(()=>{
          const ring=document.querySelector(".h2p-wheel-ring"),viewport=document.querySelector(".h2p-wheel-viewport");
          const originalStyle=ring.getAttribute("style"),bounds=viewport.getBoundingClientRect();
          const cx=bounds.x+bounds.width/2,cy=bounds.y+bounds.height/2,radius=Math.min(bounds.width,bounds.height)/2;
          const pockets=[...ring.querySelectorAll(".h2p-wheel-pocket")];
          let maxOverflow=0,maxRadius=0;
          try{
            ring.style.transition="none";
            for(let n=0;n<37;n++){
              ring.style.transform="rotate("+(n*360/37)+"deg)";
              maxOverflow=Math.max(maxOverflow,document.documentElement.scrollWidth-document.documentElement.clientWidth);
              for(const p of pockets){
                const r=p.getBoundingClientRect();
                // The axis-aligned bounding box contains empty corners after rotation. Use the actual square\'s circumscribed radius, plus the result outline.
                maxRadius=Math.max(maxRadius,Math.hypot(r.x+r.width/2-cx,r.y+r.height/2-cy)+Math.hypot(p.offsetWidth,p.offsetHeight)/2+(p.dataset.current==="true"?3:0));
              }
            }
          }finally{
            ring.setAttribute("style",originalStyle??"");
          }
          return {maxOverflow,maxRadius,radius,pockets:pockets.length};
        });
        assert.equal(geometry.pockets,37);
        assert(geometry.maxOverflow<=1,"Wheel creates horizontal overflow in some orientation: "+JSON.stringify(geometry));
        assert(geometry.maxRadius<=geometry.radius+1,"Wheel labels exceed the physical circular viewport: "+JSON.stringify(geometry));
      }else{
        const hand=arena.locator(".h2p-player .h2p-card");
        const before=await hand.evaluateAll(cards=>cards.map(c=>c.dataset.pieceId));
        const stock=arena.getByRole("button",{name:"Comprar monte",exact:true});
        await stock.click();
        await settleMotion();
        const after=await hand.evaluateAll(cards=>cards.map(c=>c.dataset.pieceId));
        const bought=after.filter(id=>!before.includes(id));
        assert.equal(after.length,before.length+1,"Clicking the physical stock must add exactly one actual card");
        assert.equal(bought.length,1);
        if(width<=640){
          const dimensions=await arena.locator(".h2p-tranca-piles").evaluate(el=>({height:el.getBoundingClientRect().height,buttons:[...el.querySelectorAll("button")].map(b=>b.getBoundingClientRect().height)}));
          assert(dimensions.height<=84&&dimensions.buttons.every(h=>h>=44),"Compact piles must preserve touch targets: "+JSON.stringify(dimensions));
          const sortButton=await arena.getByRole("button",{name:"Ordenar cartas",exact:true}).boundingBox();
          assert(sortButton&&sortButton.height>=44&&sortButton.width>=44,"Sort must have a 44px touch target");
        }
        if(motionEnabled)assert(await page.evaluate(id=>window.__h2Motion.some(m=>m.id===id&&m.player),bought[0]),"Bought card must move from the stock into the real hand");
        const card=arena.locator(".h2p-player button.h2p-card").first(),chosen=await card.getAttribute("data-piece-id");
        if(motionEnabled){
          // Real Chromium touch pointer events, not synthetic click handlers.
          await card.scrollIntoViewIfNeeded();
          const a=await card.boundingBox(),target=await arena.getByRole("button",{name:"Descartar",exact:true}).boundingBox();
          const cdp=await context.newCDPSession(page),x=a.x+8,y=a.y+12,tx=target.x+target.width/2,ty=target.y+target.height/2;
          assert(y>=0&&y<height&&ty>=0&&ty<height,"Hand and discard target must be reachable together on mobile");
          await cdp.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x,y}]});
          for(let i=1;i<=6;i++)await cdp.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x:x+(tx-x)*i/6,y:y+(ty-y)*i/6}]});
          await cdp.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
          await cdp.detach();
          await page.waitForFunction(id=>window.__h2Motion.some(m=>m.id===id&&m.zone==="discard"),chosen,{timeout:4000});
        }else{
          await card.click({position:{x:8,y:12}});
          assert.equal(await card.getAttribute("aria-pressed"),"true");
          await arena.getByRole("button",{name:"Descartar",exact:true}).click();
        }
        await page.waitForFunction(()=>document.querySelector(".h2p-tranca")?.dataset.phase==="draw");
        await settleMotion();
        assert.equal(await arena.locator('.h2p-player [data-piece-id="'+chosen+'"]').count(),0);
        assert(await stock.isEnabled());
        const orderBefore=await hand.evaluateAll(cards=>cards.map(c=>c.dataset.pieceId));
        await arena.getByRole("button",{name:"Ordenar cartas"}).click();
        await settleMotion();
        const orderAfter=await hand.evaluateAll(cards=>cards.map(c=>c.dataset.pieceId));
        assert.deepEqual([...orderBefore].sort(),[...orderAfter].sort(),"Sorting must not change the hand");
        assert(await hand.evaluateAll(cards=>cards.every((c,i)=>i===0||Number(cards[i-1].dataset.rank)<=Number(c.dataset.rank))),"Sort by rank must actually reorder the hand");
      }
      if(!motionEnabled)assert.equal(await page.evaluate(()=>window.__h2Motion.length),0,"Reduced-motion mode must not animate piece transfers");
      await layout(id+"-played");
      if(!id.startsWith("truco-")){
        const key=await page.evaluate(id=>Object.keys(localStorage).find(k=>k.startsWith("h2.practice.v4.")&&k.endsWith("."+id)),id);
        assert(key);
        const previous=await page.evaluate(k=>localStorage.getItem(k),key);
        await arena.getByRole("button",{name:"Voltar aos jogos"}).click();
        await page.locator('.h2g-practice-tile[data-game="'+id+'"]').click();
        await arena.waitFor({state:"visible"});await settleMotion();
        assert.equal(await page.evaluate(k=>localStorage.getItem(k),key),previous,"Resume must not reset "+id);
      }
      assert.equal(balance,savedBalance,"Local practice cannot change the shared wallet");
      await arena.getByRole("button",{name:"Voltar aos jogos"}).click();
      await page.locator('.h2g-practice-tile[data-game="tranca"]').waitFor({state:"visible"});
    }
    // Exercise two independent storage partitions using the actual room rules.
    // Only transport/persistence is simulated, not the game transitions.
    if(label==="desktop"){
      const otherContext=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion:"reduce",deviceScaleFactor:2});
      const other=await otherContext.newPage();
      const otherErrors=[];other.on("pageerror",error=>otherErrors.push(error.message));
      await other.addInitScript(()=>localStorage.setItem("cp_token","visual-fixture-second-not-a-real-session"));
      await otherContext.route("**/*",routeFixture);
      try{
        await other.goto(origin+"/h2-games-visual-fixture.html");
        for(const game of ["truco-paulista","truco-mineiro"]){
          for(const participant of [page,other]){
            await participant.bringToFront();
            await participant.locator('.h2g-practice-tile[data-game="'+game+'"]').click();
            await participant.getByRole("button",{name:"Multiplayer",exact:true}).click();
            await participant.getByRole("button",{name:"Entrar na mesa multiplayer",exact:true}).click();
            await participant.getByText("Aguardando jogadores reais",{exact:true}).waitFor({state:"visible"});
          }
          await page.bringToFront();
          await page.getByText("2/2 jogadores",{exact:true}).waitFor({state:"visible"});
          assert.equal(await page.locator(".h2p-room-seat[data-occupied=true]").count(),2);
          assert.equal(await page.locator(".h2p-room-seat[data-self=true]").count(),1);
          assert.equal(await page.locator(".h2p-room-lobby").getAttribute("data-ready"),"true");
          await page.getByRole("button",{name:"Iniciar partida",exact:true}).click();
          const table=page.locator(".h2p-human-truco"),otherTable=other.locator(".h2p-human-truco");
          await table.waitFor({state:"visible"});
          assert.equal(await table.getAttribute("data-turn"),"self");
          const clock=page.locator(".h2p-decision-clock");
          if(await clock.count()){
            const first=Number(await clock.getAttribute("data-remaining"));
            assert(first>0&&first<=90);
            // The visual clock advances locally; no new command is sent.
            await page.waitForFunction(first=>Number(document.querySelector(".h2p-decision-clock")?.getAttribute("data-remaining"))<first,first,{timeout:2000});
          }
          await other.bringToFront();await otherTable.waitFor({state:"visible"});
          assert.equal(await otherTable.getAttribute("data-turn"),"other");
          const a=humanRooms.get(game),firstHand=a.state.hand.player.map(c=>c.id),secondHand=a.state.hand.cpu.map(c=>c.id);
          assert(firstHand.every(id=>!secondHand.includes(id)));
          assert.deepEqual(await table.locator(".h2p-player [data-piece-id]").evaluateAll(els=>els.map(el=>el.dataset.pieceId)),firstHand);
          assert.deepEqual(await otherTable.locator(".h2p-player [data-piece-id]").evaluateAll(els=>els.map(el=>el.dataset.pieceId)),secondHand);
          for(const id of secondHand)assert.equal(await table.locator('[data-piece-id="'+id+'"]').count(),0,"Other player's private hand must not be in the DOM");
          assert.equal(await otherTable.locator(".h2p-player button.h2p-card").count(),0,"Second client cannot play out of turn");
          await page.bringToFront();await page.getByRole("button",{name:"Truco",exact:true}).click();
          await other.bringToFront();await other.getByRole("button",{name:/^Aceitar /}).click();
          await page.bringToFront();
          await table.locator(".h2p-player button.h2p-card").first().click({position:{x:8,y:12}});
          await other.bringToFront();
          await otherTable.locator('.h2p-played [data-piece-id="'+firstHand[0]+'"]').waitFor({state:"visible"});
          await otherTable.locator(".h2p-player button.h2p-card").first().click({position:{x:8,y:12}});
          await otherTable.locator('.h2p-played [data-piece-id="'+secondHand[0]+'"]').waitFor({state:"visible"});
          await page.bringToFront();await page.reload();
          await table.waitFor({state:"visible"});
          assert.deepEqual(await table.locator(".h2p-player [data-piece-id]").evaluateAll(els=>els.map(el=>el.dataset.pieceId)),firstHand.slice(1),"Reload must preserve the same private hand");
          assert.equal(humanRooms.get(game).state.hand.tricks.length,1);
          await layout(game+"-multiplayer");
          await other.screenshot({path:path.join(output,"second-client-"+game+"-multiplayer.png"),fullPage:true,animations:"disabled"});
          page.once("dialog",dialog=>dialog.accept());
          await page.getByRole("button",{name:"Desistir da partida",exact:true}).click();
          await page.getByRole("button",{name:"Nova mesa multiplayer",exact:true}).waitFor({state:"visible"});
          await other.bringToFront();
          await other.getByRole("button",{name:"Nova mesa multiplayer",exact:true}).waitFor({state:"visible"});
          for(const participant of [page,other]){
            await participant.bringToFront();
            await participant.getByRole("button",{name:game==="jacare"?"Solo":"Treino grátis",exact:true}).click();
            await participant.getByRole("button",{name:"Voltar aos jogos",exact:true}).click();
            await participant.locator('.h2g-practice-tile[data-game="tranca"]').waitFor({state:"visible"});
          }
          assert.equal(balance,savedBalance,"Human matches cannot alter the credit wallet");
          console.log("PASS two independent synthetic client sessions "+game);
        }
        // New human table variants, with distinct browser sessions and real rule adapters.
        for(const game of ["poker","domino","tranca"]){
          for(const participant of [page,other]){
            await participant.bringToFront();
            await participant.locator('.h2g-practice-tile[data-game="'+game+'"]').click();
            await participant.getByRole("button",{name:"Multiplayer",exact:true}).click();
            await participant.getByRole("button",{name:"Entrar na mesa multiplayer",exact:true}).click();
            await participant.getByText("Aguardando jogadores reais",{exact:true}).waitFor({state:"visible"});
          }
          await page.bringToFront();
          await page.getByText("2/2 jogadores",{exact:true}).waitFor({state:"visible"});
          assert.equal(await page.locator(".h2p-room-seat[data-occupied=true]").count(),2);
          assert.equal(await page.locator(".h2p-room-seat[data-self=true]").count(),1);
          assert.equal(await page.locator(".h2p-room-lobby").getAttribute("data-ready"),"true");
          await page.getByRole("button",{name:"Iniciar partida",exact:true}).click();
          const selector=".h2p-human-"+game,table=page.locator(selector),otherTable=other.locator(selector),rules=humanRules.get(game);
          await table.waitFor({state:"visible"});
          assert.equal(await table.getAttribute("data-turn"),"self");
          const clock=page.locator(".h2p-decision-clock");
          if(await clock.count()){
            const first=Number(await clock.getAttribute("data-remaining"));
            assert(first>0&&first<=90);
            // The visual clock advances locally; no new command is sent.
            await page.waitForFunction(first=>Number(document.querySelector(".h2p-decision-clock")?.getAttribute("data-remaining"))<first,first,{timeout:2000});
          }
          await other.bringToFront();await otherTable.waitFor({state:"visible"});
          assert.equal(await otherTable.getAttribute("data-turn"),"other");
          const privateView=id=>multiplayerView(humanRooms.get(game),id,rules).state;
          const first=privateView(101),second=privateView(202);
          const ids=v=>v.hand.map(c=>c.id).sort();
          const handIds=async t=>(await t.locator(".h2p-player [data-piece-id]").evaluateAll(els=>els.map(el=>el.dataset.pieceId))).sort();
          const rev=()=>humanRooms.get(game).revision;
          const sync=async(participant,n)=>{await participant.bringToFront();await participant.waitForFunction(({selector,n})=>Number(document.querySelector(selector)?.dataset.revision)===n,{selector,n});};
          assert.deepEqual(await handIds(table),ids(first));
          assert.deepEqual(await handIds(otherTable),ids(second));
          for(const id of ids(second))assert.equal(await table.locator('[data-piece-id="'+id+'"]').count(),0,"Other player's hidden hand must not be in the DOM");
          assert.equal(await otherTable.locator(".h2p-player button[data-piece-id]").count(),0,"No actions before turn");
          await page.bringToFront();
          if(game==="poker"){
            const card=table.locator(".h2p-player button.h2p-card").first(),id=await card.getAttribute("data-piece-id");
            await card.click({position:{x:8,y:12}});
            await table.getByRole("button",{name:"Trocar cartas",exact:true}).click();
            await page.waitForFunction(()=>Number(document.querySelector(".h2p-human-poker")?.dataset.revision)===3);
            assert.equal(privateView(101).opponentHand,null);
            assert.equal(await table.locator('.h2p-player [data-piece-id="'+id+'"]').count(),0);
            await sync(other,3);
            assert.equal(privateView(202).opponentHand,null);
            await otherTable.locator(".h2p-actions button").click();
            await other.getByRole("button",{name:"Nova mesa multiplayer",exact:true}).waitFor({state:"visible"});
            await sync(page,4);
            assert.equal(await table.locator(".h2p-opponent [data-piece-id]").count(),5);
            assert.equal(humanRooms.get(game).phase,"finished");
          }else if(game==="domino"){
            const tile=first.hand.find(t=>second.hand.some(x=>x.a===t.a||x.b===t.a||x.a===t.b||x.b===t.b))??first.hand[0];
            await table.locator('.h2p-player button[data-piece-id="'+tile.id+'"]').click();
            await sync(other,3); // First tile auto-places.
            assert.equal(await otherTable.locator('.h2p-domino-chain [data-piece-id="'+tile.id+'"]').count(),1);
            let n=3;
            while(humanRooms.get(game).phase==="playing"&&privateView(202).turn===1&&!privateView(202).hasMove&&privateView(202).stockCount){
              await otherTable.getByRole("button",{name:"Comprar peça",exact:true}).click();await sync(other,++n);
            }
            const v=privateView(202),next=v.hand.find(t=>dominoSides(t,v.chain).length===2)??v.hand.find(t=>dominoSides(t,v.chain).length);
            if(next){
              const sides=dominoSides(next,v.chain);
              await otherTable.locator('.h2p-player button[data-piece-id="'+next.id+'"]').click();
              if(sides.length===2){
                assert.equal(await otherTable.locator(".h2p-domino-tip[data-open=true]").count(),2);
                await otherTable.getByRole("button",{name:"Encaixar na ponta esquerda",exact:true}).click();
              }
            }else await otherTable.getByRole("button",{name:"Passar",exact:true}).click();
            await sync(page,n+1);
            assert.equal(privateView(101).turn,0);
          }else{
            await table.getByRole("button",{name:"Comprar monte",exact:true}).click();await sync(page,3);
            assert.equal(privateView(101).phase,"play");
            const card=table.locator(".h2p-player button.h2p-card").first(),id=await card.getAttribute("data-piece-id");
            await card.click({position:{x:8,y:12}});
            await table.getByRole("button",{name:"Descartar",exact:true}).click();
            await sync(other,4);
            assert.equal(privateView(202).top.id,id);
            await otherTable.getByRole("button",{name:"Comprar monte",exact:true}).click();await sync(other,5);
            const rival=otherTable.locator(".h2p-player button.h2p-card").first(),rivalId=await rival.getAttribute("data-piece-id");
            await rival.click({position:{x:8,y:12}});
            await otherTable.getByRole("button",{name:"Descartar",exact:true}).click();
            await sync(page,6);
            assert.equal(privateView(101).top.id,rivalId);
          }
          const before=ids(privateView(101)),beforeRevision=rev();
          await page.bringToFront();await page.reload();await table.waitFor({state:"visible"});
          assert.deepEqual(await handIds(table),before,"Reload preserves the same private cards or tiles");
          assert.equal(rev(),beforeRevision);
          await layout(game+"-multiplayer");
          await other.bringToFront();
          const otherSize=await other.evaluate(()=>({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));
          assert(otherSize.scroll<=otherSize.width+1,game+" mobile overflow "+JSON.stringify(otherSize));
          await other.screenshot({path:path.join(output,"second-client-"+game+"-multiplayer.png"),fullPage:true,animations:"disabled"});
          if(humanRooms.get(game).phase==="playing"){
            await page.bringToFront();page.once("dialog",dialog=>dialog.accept());
            await page.getByRole("button",{name:"Desistir da partida",exact:true}).click();
            await page.getByRole("button",{name:"Nova mesa multiplayer",exact:true}).waitFor({state:"visible"});
            await other.bringToFront();await other.getByRole("button",{name:"Nova mesa multiplayer",exact:true}).waitFor({state:"visible"});
          }
          for(const participant of [page,other]){
            await participant.bringToFront();
            await participant.getByRole("button",{name:game==="jacare"?"Solo":"Treino grátis",exact:true}).click();
            await participant.getByRole("button",{name:"Voltar aos jogos",exact:true}).click();
            await participant.locator('.h2g-practice-tile[data-game="tranca"]').waitFor({state:"visible"});
          }
          assert.equal(balance,savedBalance,"Human table matches cannot alter the credit wallet");
          console.log("PASS two independent synthetic client sessions "+game);
        }
        for(const game of ["roulette","jacare"]){
          for(const participant of [page,other]){
            await participant.bringToFront();
            if(game==="jacare")await participant.getByRole("button",{name:/Jacaré Dourado/i}).click();
            else await participant.locator('.h2g-practice-tile[data-game="roulette"]').click();
            await participant.getByRole("button",{name:"Multiplayer",exact:true}).click();
            await participant.getByRole("button",{name:"Entrar na mesa multiplayer",exact:true}).click();
            await participant.getByText("Aguardando jogadores reais",{exact:true}).waitFor({state:"visible"});
          }
          await page.bringToFront();
          await page.getByText("2/2 jogadores",{exact:true}).waitFor({state:"visible"});
          assert.equal(await page.locator(".h2p-room-seat[data-occupied=true]").count(),2);
          assert.equal(await page.locator(".h2p-room-seat[data-self=true]").count(),1);
          assert.equal(await page.locator(".h2p-room-lobby").getAttribute("data-ready"),"true");
          await page.getByRole("button",{name:"Iniciar partida",exact:true}).click();
          const selector=".h2p-human-"+game,table=page.locator(selector),otherTable=other.locator(selector),rules=humanRules.get(game);
          await table.waitFor({state:"visible"});
          assert.equal(await table.getAttribute("data-turn"),"self");
          const clock=page.locator(".h2p-decision-clock");
          if(await clock.count()){
            const first=Number(await clock.getAttribute("data-remaining"));
            assert(first>0&&first<=90);
            // The visual clock advances locally; no new command is sent.
            await page.waitForFunction(first=>Number(document.querySelector(".h2p-decision-clock")?.getAttribute("data-remaining"))<first,first,{timeout:2000});
          }
          await other.bringToFront();await otherTable.waitFor({state:"visible"});
          assert.equal(await otherTable.getAttribute("data-turn"),"other");
          const privateView=id=>multiplayerView(humanRooms.get(game),id,rules).state;
          const sync=async(participant,n)=>{await participant.bringToFront();await participant.waitForFunction(({selector,n})=>Number(document.querySelector(selector)?.dataset.revision)===n,{selector,n});};
          const first=game==="roulette"?"Vermelho":"Jacaré",second=game==="roulette"?"Preto":"Peixe";
          assert.equal(privateView(202).result,null);
          assert(await other.getByRole("button",{name:second,exact:true}).isDisabled());
          await page.bringToFront();
          await page.getByRole("button",{name:first,exact:true}).click();
          await page.getByRole("button",{name:"Confirmar previsão",exact:true}).click();
          await sync(page,3);await sync(other,3);
          assert.equal(privateView(202).opponentReady,true);
          assert.equal(privateView(202).opponentChoice,null);
          assert.equal(privateView(202).result,null);
          assert.equal(await other.getByTestId("h2-shared-result").innerText(),"Aguardando resultado");
          assert(await otherTable.getByText("Sua previsão: — · Adversário: Confirmada",{exact:true}).isVisible());
          await page.bringToFront();await page.reload();await sync(page,3);
          assert(await table.getByText("Sua previsão: "+first+" · Adversário: —",{exact:true}).isVisible(),"The locked prediction survives reload");
          await other.bringToFront();
          await other.getByRole("button",{name:second,exact:true}).click();
          await other.getByRole("button",{name:"Confirmar previsão",exact:true}).click();
          await other.getByRole("button",{name:"Nova mesa multiplayer",exact:true}).waitFor({state:"visible"});
          await sync(page,4);
          assert.equal(humanRooms.get(game).phase,"finished");
          assert.deepEqual(privateView(101).result,privateView(202).result);
          assert.equal(await page.getByTestId("h2-shared-result").innerText(),await other.getByTestId("h2-shared-result").innerText());
          if(game==="roulette"){
            const n=String(privateView(101).result.number);
            assert.equal(await table.locator(".h2p-wheel-pocket[data-current=true]").innerText(),n);
            assert.equal(await otherTable.locator(".h2p-wheel-pocket[data-current=true]").innerText(),n);
          }else{
            const board=async t=>t.locator(".jd-cell .jd-animal").evaluateAll(els=>els.map(el=>el.getAttribute("aria-label")));
            assert.equal((await board(table)).length,12);
            assert.deepEqual(await board(table),await board(otherTable));
            assert.equal(await table.locator(".jd-reel:nth-child(2) .jd-cell:nth-child(2) .jd-animal").getAttribute("aria-label"),await page.getByTestId("h2-shared-result").innerText());
          }
          const final=await page.getByTestId("h2-shared-result").innerText();
          await page.reload();await sync(page,4);
          assert.equal(await page.getByTestId("h2-shared-result").innerText(),final,"Reload cannot redraw the result");
          await layout(game+"-multiplayer");
          await other.bringToFront();
          const size=await other.evaluate(()=>({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));
          assert(size.scroll<=size.width+1,game+" shared mobile overflow "+JSON.stringify(size));
          await other.screenshot({path:path.join(output,"second-client-"+game+"-multiplayer.png"),fullPage:true,animations:"disabled"});
          for(const participant of [page,other]){
            await participant.bringToFront();
            await participant.getByRole("button",{name:game==="jacare"?"Solo":"Treino grátis",exact:true}).click();
            if(game==="jacare"){
              await participant.locator(".h2g-odds-summary").waitFor({state:"visible"});
              assert.equal(await participant.locator(".jd-wallet strong").innerText(),brl(balance));
              await participant.getByRole("button",{name:"Fechar jogo",exact:true}).click();
            }else await participant.getByRole("button",{name:"Voltar aos jogos",exact:true}).click();
            await participant.locator('.h2g-practice-tile[data-game="tranca"]').waitFor({state:"visible"});
          }
          assert.equal(balance,savedBalance,"Shared draw cannot alter the wallet");
          console.log("PASS two independent synthetic client sessions "+game);
        }
        assert.deepEqual(otherErrors,[],"Second client must have no page errors");
      }finally{await otherContext.close();}
    }
    // Exercise the actual paid-solo screens, separate from free practice and
    // the existing two-human tests. Check browser resume and the visible wallet.
    if(label==="desktop"||width<=640){
      for(const game of label==="desktop"||label==="mobile"?allGames.slice(2):["roulette"]){
        const before=balance,key="solo:"+game;
        await page.locator('.h2g-practice-tile[data-game="'+game+'"]').click();
        await page.getByRole("button",{name:"Solo com fichas",exact:true}).click();
        const stakePanel=page.locator(".h2p-stakes"),walletText=stakePanel.locator(".h2p-stake-top>div:first-child b");
        await walletText.getByText(brl(before),{exact:true}).waitFor({state:"visible"});
        await page.getByRole("combobox",{name:"Valor fictício da mesa"}).selectOption("5");
        await page.getByRole("button",{name:"Iniciar rodada solo",exact:true}).click();
        await page.locator(".h2p-human-"+(game.startsWith("truco-")?"truco":game)).waitFor({state:"visible"});
        await walletText.getByText(brl(before-5),{exact:true}).waitFor({state:"visible"});
        const room=humanRooms.get(key);
        assert.equal(room.stake,5);assert.equal(room.mode,"solo");assert.equal(balance,before-5);
        assert.equal(await page.locator(".h2p-decision-clock").count(),0);
        if(game==="roulette"&&width<=640){await page.evaluate(()=>window.scrollTo(0,0));const action=await page.getByRole("button",{name:"Confirmar previsão",exact:true}).boundingBox();assert(action&&action.y>=0&&action.y+action.height<=height+12,"Paid solo roulette must keep the decision in view: "+JSON.stringify(action));}
        await layout(game+"-solo-fichas");
        await page.getByRole("button",{name:"Voltar aos jogos",exact:true}).click();
        await page.locator('.h2g-practice-tile[data-game="'+game+'"]').click();
        await page.locator(".h2p-human-"+(game.startsWith("truco-")?"truco":game)).waitFor({state:"visible"});
        assert.equal(humanRooms.get(key).id,room.id);assert.equal(balance,before-5);
        if(game==="roulette"){
          await page.getByRole("button",{name:"Vermelho",exact:true}).click();
          await page.getByRole("button",{name:"Confirmar previsão",exact:true}).click();
        }else if(game==="poker"){
          assert.equal(await page.getByRole("button",{name:"Manter mão",exact:true}).count(),1,"The explicit keep-hand action must have a distinct accessible name");
          assert(await page.getByRole("button",{name:"Confirmar pelo baralho",exact:true}).isEnabled());
          await page.getByRole("button",{name:"Manter mão",exact:true}).click();
        }else{
          page.once("dialog",dialog=>dialog.accept());
          await page.getByRole("button",{name:"Desistir da partida",exact:true}).click();
        }
        await page.getByRole("button",{name:"Nova rodada solo",exact:true}).waitFor({state:"visible"});
        const settled=humanRooms.get(key);
        assert.equal(settled.phase,"finished");assert.equal(balance,before-5+settled.payouts[0]);
        await walletText.getByText(brl(balance),{exact:true}).waitFor({state:"visible"});
        await stakePanel.locator(".h2p-stake-result").waitFor({state:"visible"});
        await layout(game+"-solo-fichas-resultado");
        await page.getByRole("button",{name:"Treino grátis",exact:true}).click();
        await page.getByRole("button",{name:"Voltar aos jogos",exact:true}).click();
        await page.locator('.h2g-practice-tile[data-game="tranca"]').waitFor({state:"visible"});
      }
    }
    await page.emulateMedia({reducedMotion:"reduce"});
    await page.goto(origin+"/h2-games-visual-fixture.html?admin=1");
    await page.getByText("8 de 8 jogos visíveis na configuração salva.").waitFor({state:"visible"});
    await page.getByRole("button",{name:"Ocultar todos"}).click();
    await page.getByRole("switch",{name:"Tranca",exact:true}).click();
    await page.getByRole("button",{name:"Salvar jogos visíveis"}).click();
    await page.getByText("1 de 8 jogos visíveis na configuração salva.").waitFor({state:"visible"});
    await page.goto(origin+"/h2-games-visual-fixture.html");
    await page.locator('.h2g-practice-tile[data-game="tranca"]').waitFor({state:"visible"});
    assert.equal(await page.locator(".h2g-game-card").count(),1);
    assert.deepEqual(visibleGames,["tranca"]);
    await layout("lobby-only-tranca");
    await page.goto(origin+"/h2-games-visual-fixture.html?admin=1");
    await page.getByText("1 de 8 jogos visíveis na configuração salva.").waitFor({state:"visible"});
    await page.getByRole("button",{name:"Ocultar todos"}).click();
    await page.getByRole("button",{name:"Salvar jogos visíveis"}).click();
    await page.getByText("0 de 8 jogos visíveis na configuração salva.").waitFor({state:"visible"});
    await page.goto(origin+"/h2-games-visual-fixture.html");
    await page.getByText("Nenhum jogo está disponível no momento.").waitFor({state:"visible"});
    assert.equal(await page.locator(".h2g-game-card").count(),0);
    await layout("lobby-empty");
    await context.close();
  }
}finally{
  if(browser)await browser.close();
  if(server?.pid){try{process.kill(-server.pid,"SIGTERM");}catch{}}
  await rm(html,{force:true});await rm(entry,{force:true});
}
