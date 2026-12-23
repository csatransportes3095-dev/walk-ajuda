// Loopback HTTP + real router/authentication + disposable MySQL. No production URL.
// Separate synthetic sessions, no mocked game rules or wallets, no external services.
import assert from "node:assert/strict";
import {randomBytes,randomUUID,createHmac} from "node:crypto";
import {performance,monitorEventLoopDelay} from "node:perf_hooks";
import {writeFile,mkdir} from "node:fs/promises";
import {setTimeout as sleep} from "node:timers/promises";
import type {Connection} from "mysql2/promise";
import express from "express";
import {createExpressMiddleware} from "@trpc/server/adapters/express";
import {createTRPCProxyClient,httpLink} from "@trpc/client";
import superjson from "superjson";
import {dominoSides} from "../shared/h2PracticeGames";
import type {jacareDemoRouter as Router} from "../server/routers/jacareDemo";
type Game="truco-paulista"|"truco-mineiro"|"poker"|"domino"|"tranca"|"roulette"|"jacare"|"blackjack";
const games:Game[]=["truco-paulista","truco-mineiro","poker","domino","tranca","roulette","jacare","blackjack"];
type Client={id:number;token:string;game:Game};
type Sample={ms:number;ok:boolean};
type Metric={phase:string;requests:number;errors:number;durationMs:number;rps:number;p50:number;p95:number;p99:number;max:number};
type Wave={clients:number;game:Game|"mixed";rooms:number;metrics:Metric[];rssPeakMiB:number;eventLoopP99Ms:number;cpuMs:number;integrity:string};
const levels=[10,50,100,200];
const round=(n:number)=>Math.round(n*100)/100;
const percentile=(ns:number[],p:number)=>ns.slice().sort((a,b)=>a-b)[Math.max(0,Math.ceil(ns.length*p)-1)]??0;
const digest=(scope:string,value:string)=>createHmac("sha256",process.env.H2_SITE_ACCESS_SECRET!).update("customer-otp-v2:"+scope+":"+value).digest("hex");
export async function runLoad(conn:Connection){
 const url=new URL(process.env.DATABASE_URL??"");
 assert(process.env.CI==="true"&&process.env.H2_MULTIPLAYER_DB_CI==="1"&&process.env.H2_MULTIPLAYER_LOAD_CI==="1"&&process.env.NODE_ENV==="test");
 assert(url.protocol==="mysql:"&&url.hostname==="127.0.0.1"&&url.username==="h2_ci"&&url.password==="h2-ci-fixture-only"&&url.pathname==="/h2_multiplayer_ci");
 assert.equal(process.env.H2_CUSTOMER_OTP_V2_ENABLED,"true","Load uses the real OTP session verifier");
 const {jacareDemoRouter}=await import("../server/routers/jacareDemo");
 const app=express();app.use("/api/trpc",createExpressMiddleware({router:jacareDemoRouter,createContext:({req,res})=>({req,res,user:null})}));
 const server=app.listen(0,"127.0.0.1");
 await new Promise<void>((resolve,reject)=>{server.once("listening",resolve);server.once("error",reject);});
 const address=server.address();assert(address&&typeof address!=="string");
 const endpoint="http://127.0.0.1:"+address.port+"/api/trpc";
 const proxy=()=>createTRPCProxyClient<typeof Router>({links:[httpLink({url:endpoint,transformer:superjson,fetch:(input,init)=>globalThis.fetch(input,{...init,signal:AbortSignal.timeout(20000)})})]});
 const report:Wave[]=[], failures:string[]=[];
 let metrics:Metric[]=[],waveSamples:Sample[]=[],rssPeak=0;
 const output="h2-games-load-artifacts";
 await mkdir(output,{recursive:true});
 const monitor=monitorEventLoopDelay({resolution:10});monitor.enable();
 const rssTimer=setInterval(()=>{rssPeak=Math.max(rssPeak,process.memoryUsage().rss/1048576);},50);rssTimer.unref();
 const api=async(c:Client,command:any)=>{
   const p=proxy(),cpToken=c.token,game=c.game;
   if(game==="blackjack"){
     if(command.kind==="status")return p.blackjackStatus.mutate({cpToken});
     if(command.kind==="join")return p.blackjackJoin.mutate({cpToken,requestId:command.requestId,mode:"multiplayer",cost:1});
     return p.blackjackAction.mutate({cpToken,roomId:command.roomId,revision:command.revision,action:command.kind==="act"?command.action.type:command.kind});
   }
   const input={cpToken,game,command};
   return game.startsWith("truco")?p.humanTruco.mutate(input as any):game==="jacare"||game==="roulette"?p.sharedDraw.mutate(input as any):p.humanTable.mutate(input as any);
 };
 const status=(c:Client)=>api(c,{kind:"status"});
 const action=(c:Client,room:any,value:any)=>api(c,{kind:"act",roomId:room.id,revision:room.revision,action:value});
 const viewRoom=(r:any)=>{assert(r.room,"Expected a room");return r.room;};
 const phase=async<T>(name:string,tasks:(()=>Promise<T>)[])=>{
   if(!tasks.length)return [] as T[];
   const t=performance.now(),samples:Sample[]=[];
   const results=await Promise.allSettled(tasks.map(async task=>{const start=performance.now();try{const result=await task();samples.push({ms:performance.now()-start,ok:true});return result;}catch(e){samples.push({ms:performance.now()-start,ok:false});throw e;}}));
   const duration=performance.now()-t,ns=samples.map(x=>x.ms),errors=samples.filter(x=>!x.ok).length;
   const m={phase:name,requests:samples.length,errors,durationMs:round(duration),rps:round(samples.length/(duration/1000)),p50:round(percentile(ns,.5)),p95:round(percentile(ns,.95)),p99:round(percentile(ns,.99)),max:round(Math.max(...ns))};
   metrics.push(m);waveSamples.push(...samples);
   if(errors){const first=results.find(x=>x.status==="rejected") as PromiseRejectedResult;throw Error(name+" "+errors+" failed: "+String(first.reason));}
   return results.map(x=>(x as PromiseFulfilledResult<T>).value);
 };
 async function seed(n:number):Promise<Client[]>{
   const list:Client[]=[];
   // Fresh accounts per concurrency level. Session fixtures are bound by the actual OTP digest.
   for(let i=0;i<n;i++){
     const id=10000+n*100+i,phone=String(id).padStart(11,"0"),email="load-"+id+"@example.invalid",token="h2otp_"+randomBytes(32).toString("hex");
     await conn.execute("INSERT INTO customers(id,phone,email,name) VALUES(?,?,?,?)",[id,phone,email,"Load fixture "+id]);
     await conn.execute("INSERT INTO customerPasswordSessions(phone,token,expiresAt) VALUES(?,?,DATE_ADD(NOW(),INTERVAL 1 HOUR))",[phone,token]);
     await conn.execute("INSERT INTO customerOtpSessions(tokenHash,customerId,phoneKey,emailKey,expiresAt) VALUES(?,?,?,?,?)",[digest("session",token),id,digest("phone",phone),digest("email",email),Date.now()+3600000]);
     list.push({id,token,game:"poker"});
   }
   return list;
 }
 function groups(clients:Client[],responses:any[]){
   const map=new Map<string,{client:Client;room:any}[]>();
   for(let i=0;i<clients.length;i++){
     const room=viewRoom(responses[i]),key=clients[i].game+":"+room.id;
     if(!map.has(key))map.set(key,[]);
     map.get(key)!.push({client:clients[i],room});
   }
   for(const seats of map.values()){
     const game=seats[0].client.game,count=game==="blackjack"?seats[0].room.seats.length:seats[0].room.players.length;
     assert.equal(count,seats.length);assert(seats.length>=2&&seats.length<=(game==="blackjack"?5:2));
     assert.equal(new Set(seats.map(s=>s.room.self)).size,seats.length);
     assert.equal(new Set(seats.map(s=>s.room.revision)).size,1);
   }
   return [...map.values()];
 }
 function nextMove(game:Game,room:any,step:number){
   if(game==="blackjack")return {type:"stand"};
   const v=room.state;
   if(game.startsWith("truco"))return step===0?{type:"card",cardId:v.hand[0].id}:{type:"forfeit"};
   if(game==="poker")return {type:"poker-draw",ids:[]};
   if(game==="roulette"||game==="jacare")return {type:"predict",choice:game==="roulette"?(room.self===0?"red":"black"):(room.self===0?"fish":"croc")};
   if(game==="domino"){
     if(step>0)return {type:"forfeit"};
     const tile=v.hand.find((t:any)=>dominoSides(t,v.chain).length);
     return tile?{type:"domino-place",id:tile.id,side:dominoSides(tile,v.chain)[0]}:{type:"forfeit"};
   }
   return step===0?{type:"tranca-draw"}:step===1?{type:"tranca-discard",id:v.hand[0].id}:{type:"forfeit"};
 }
 async function wave(clients:Client[],label:Game|"mixed",sustained=false){
   metrics=[];waveSamples=[];rssPeak=process.memoryUsage().rss/1048576;monitor.reset();
   const cpu=process.cpuUsage(),n=clients.length,t=performance.now();
   const before=await phase("wallet_before",clients.map(c=>()=>proxy().status.mutate({cpToken:c.token})));
   const reqIds=clients.map(()=>randomUUID());
   await phase("join",clients.map((c,i)=>()=>api(c,{kind:"join",requestId:reqIds[i]})));
   let views=await phase("status_waiting",clients.map(c=>()=>status(c))),rooms=groups(clients,views);
   const roomIds=new Set(rooms.map(s=>s[0].room.id));
   const expected=label==="blackjack"?n/5:label==="mixed"?rooms.length:n/2;
   assert.equal(rooms.length,expected);assert.equal(rooms.flat().length,n);
   await phase("start",rooms.map(seats=>()=>api(seats[0].client,{kind:"start",roomId:seats[0].room.id,revision:seats[0].room.revision})));
   // Poll all sessions together; bursts deliberately stress the shared locks.
   for(let k=0;k<(sustained?8:3);k++){
     const tick=performance.now();views=await phase("poll_"+(k+1),clients.map(c=>()=>status(c)));
     assert.deepEqual(new Set(views.map(v=>viewRoom(v).id)),roomIds);
     if(sustained&&k<7)await sleep(Math.max(0,2500-(performance.now()-tick)));
   }
   for(let step=0;step<7;step++){
     views=await phase("reconnect_"+step,clients.map(c=>()=>status(c)));rooms=groups(clients,views);
     const tasks:(()=>Promise<any>)[]=[];
     for(const seats of rooms){
       const first=seats[0].room,game=seats[0].client.game;
       if(first.phase==="finished")continue;
       assert.equal(first.phase,"playing");
       const turn=game==="blackjack"?first.turn:first.state.turn;
       const seat=seats.find(s=>s.room.self===turn)??seats[0];
       const move=nextMove(game,seat.room,step);
       tasks.push(()=>action(seat.client,seat.room,move),()=>action(seat.client,seat.room,move));
     }
     if(!tasks.length)break;
     // Each command is deliberately sent twice at the same revision.
     const results=await phase("duplicate_action_"+step,tasks);
     for(let i=0;i<results.length;i+=2){const a=viewRoom(results[i]),b=viewRoom(results[i+1]);assert.equal(a.id,b.id);assert.equal(a.revision,b.revision,"One revision per duplicated action");}
   }
   const final=await phase("final_status",clients.map(c=>()=>status(c)));
   const finalRooms=groups(clients,final);assert(finalRooms.every(seats=>seats.every(s=>s.room.phase==="finished")),"All rooms must finish");
   for(const seats of finalRooms){
     if(seats[0].client.game==="roulette"||seats[0].client.game==="jacare")assert.deepEqual(seats[0].room.state.result,seats[1].room.state.result);
   }
   const retried=await phase("retry_join",clients.map((c,i)=>()=>api(c,{kind:"join",requestId:reqIds[i]})));
   for(let i=0;i<n;i++)assert.equal(viewRoom(retried[i]).id,viewRoom(final[i]).id,"No extra rooms after replay");
   const after=await phase("wallet_after",clients.map(c=>()=>proxy().status.mutate({cpToken:c.token})));
   for(let i=0;i<n;i++){
     const c=clients[i];
     if(c.game==="blackjack"){
       const room=viewRoom(final[i]),seat=room.seats[room.self];
       assert.equal(after[i].balance,before[i].balance-1+seat.payoutHalf/2);
     }else assert.equal(after[i].balance,before[i].balance);
   }
   for(const seats of finalRooms.filter(s=>s[0].client.game==="blackjack")){
     const [rows]=await conn.execute("SELECT customer_id,cost,payout_half FROM jacare_blackjack_ledger_v1 WHERE room_id=?",[seats[0].room.id]);
     assert.equal((rows as any[]).length,seats.length);
     assert.equal(new Set((rows as any[]).map(r=>r.customer_id)).size,seats.length);
   }
   const elapsed=performance.now()-t,c=process.cpuUsage(cpu);
   const record:Wave={clients:n,game:label,rooms:rooms.length,metrics:[...metrics],rssPeakMiB:round(rssPeak),eventLoopP99Ms:round(monitor.percentile(99)/1e6),cpuMs:round((c.user+c.system)/1000),integrity:"pass"};
   report.push(record);
   const poll=metrics.filter(m=>m.phase.startsWith("poll_")),join=metrics.find(m=>m.phase==="join")!;
   const summary={clients:n,game:label,rooms:rooms.length,requests:waveSamples.length,errors:waveSamples.filter(s=>!s.ok).length,joinP95:join.p95,pollP95Worst:Math.max(...poll.map(m=>m.p95)),pollP99Worst:Math.max(...poll.map(m=>m.p99)),pollRpsMin:Math.min(...poll.map(m=>m.rps)),peakRssMiB:record.rssPeakMiB,eventLoopP99Ms:record.eventLoopP99Ms,durationMs:round(elapsed)};
   console.log("LOAD_RESULT "+JSON.stringify(summary));
   // Provisional CI acceptance gates, not a production SLA. Record violations
   // but finish the remaining levels so diagnosis has a complete data set.
   for(const m of metrics){if(m.p95>2500||m.max>10000)failures.push(n+" "+label+" "+m.phase+" p95="+m.p95+" max="+m.max);}
 }
 try{
   for(const n of levels){
     const clients=await seed(n);
     for(const game of games)await wave(clients.map(c=>({...c,game})),game);
   }
   // Fresh 200 sessions, divided among all eight games. 30 Blackjack clients
   // (6 rooms) and 170 clients in pairs (85 rooms); total 91 independent rooms.
   const clients=await seed(202);const mixed=clients.slice(0,200).map((c,i)=>({...c,game:i<30?"blackjack":games[Math.floor((i-30)/2)%7]} as Client));
   await wave(mixed,"mixed",true);
   console.log("LOAD_COMPLETE "+JSON.stringify({waves:report.length,failures,requests:report.flatMap(r=>r.metrics).reduce((a,m)=>a+m.requests,0)}));
 }finally{
   clearInterval(rssTimer);monitor.disable();
   await writeFile(output+"/results.json",JSON.stringify({levels,method:"Loopback HTTP, OTP sessions, real router, disposable MySQL; not production",gates:{p95Ms:2500,maxMs:10000},waves:report,failures},null,2));
   server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));
 }
 assert.equal(failures.length,0,"Latency gates: "+failures.join("; "));
}
