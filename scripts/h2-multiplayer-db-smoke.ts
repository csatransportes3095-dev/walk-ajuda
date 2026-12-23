// CI only: use a disposable local MySQL container, never any deployment DB.
// This calls the actual tRPC router, customer session verification, room
// persistence and transaction locks. No mocked API, email or payment service.
import assert from "node:assert/strict";
import {randomUUID,randomBytes,createHmac} from "node:crypto";
import mysql from "mysql2/promise";

async function main(){
 const url=new URL(process.env.DATABASE_URL??"");
 assert(process.env.CI==="true"&&process.env.H2_MULTIPLAYER_DB_CI==="1"&&process.env.NODE_ENV==="test","CI-only test");
 assert(url.protocol==="mysql:"&&url.hostname==="127.0.0.1"&&url.username==="h2_ci"&&url.password==="h2-ci-fixture-only"&&url.pathname==="/h2_multiplayer_ci"&&!url.search&&!url.hash,"Must use disposable CI database");
 process.env.H2_CUSTOMER_OTP_V2_ENABLED="false";
 process.env.H2_SITE_ACCESS_SECRET=randomBytes(48).toString("hex");
 const conn=await mysql.createConnection(url.toString());
 try{
  const [existing]=await conn.query("SELECT TABLE_NAME FROM information_schema.tables WHERE table_schema=DATABASE()");
  assert.equal((existing as unknown[]).length,0,"Fixture database must be empty");
  await conn.query("CREATE TABLE customers(id INT PRIMARY KEY,phone VARCHAR(32) NOT NULL UNIQUE,email VARCHAR(320),name VARCHAR(128) NOT NULL,blocked INT NOT NULL DEFAULT 0,deletedAt TIMESTAMP NULL,createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,cpf VARCHAR(14),cep VARCHAR(9),street VARCHAR(255),addressNumber VARCHAR(30),neighborhood VARCHAR(150),city VARCHAR(128),uf VARCHAR(2),profilePhotoUrl TEXT)");
  await conn.query("CREATE TABLE customerPasswordSessions(id INT PRIMARY KEY AUTO_INCREMENT,phone VARCHAR(32) NOT NULL,token VARCHAR(255) NOT NULL UNIQUE,expiresAt TIMESTAMP NOT NULL,createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,lastAccessAt TIMESTAMP NULL)");
  await conn.query("CREATE TABLE siteSettings(id INT PRIMARY KEY AUTO_INCREMENT,settingKey VARCHAR(128) NOT NULL UNIQUE,settingValue TEXT,updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP)");
  const games=["truco-paulista","truco-mineiro","poker","domino","tranca","roulette","jacare","blackjack"] as const;
  await conn.execute("INSERT INTO siteSettings(settingKey,settingValue) VALUES('h2_games_lobby_visibility',?)",[JSON.stringify(games)]);
  const tokens=new Map<number,string>();
  for(const id of [101,202,303,404,505,606]){
    const phone=String(id).padStart(11,"0"),email="fixture-"+id+"@example.invalid",token=randomBytes(32).toString("hex");
    await conn.execute("INSERT INTO customers(id,phone,email,name) VALUES(?,?,?,?)",[id,phone,email,"Synthetic customer "+id]);
    await conn.execute("INSERT INTO customerPasswordSessions(phone,token,expiresAt) VALUES(?,?,DATE_ADD(NOW(),INTERVAL 1 HOUR))",[phone,token]);tokens.set(id,token);
  }
  const {jacareDemoRouter}=await import("../server/routers/jacareDemo");
  const caller=()=>jacareDemoRouter.createCaller({user:null,req:{headers:{}} as any,res:{} as any});
  const tok=(id:number)=>tokens.get(id)!;
  const api=(game:string,id:number,command:any,mode:"solo"|"multiplayer"="multiplayer")=>{
    const client=caller(),input={cpToken:tok(id),game,command,mode};
    return (game.startsWith("truco")?client.humanTruco(input as any):game==="roulette"||game==="jacare"?client.sharedDraw(input as any):client.humanTable(input as any)) as Promise<any>;
  };
  const status=(game:string,id:number)=>api(game,id,{kind:"status"});
  const join=(game:string,id:number,requestId=randomUUID())=>api(game,id,{kind:"join",requestId});
  const act=(game:string,id:number,room:any,action:any)=>api(game,id,{kind:"act",roomId:room.id,revision:room.revision,action});
  const visibility=(list:readonly string[])=>conn.execute("UPDATE siteSettings SET settingValue=? WHERE settingKey='h2_games_lobby_visibility'",[JSON.stringify(list)]);
  const wallet=async(id:number)=>(await caller().status({cpToken:tok(id)})).balance;
  const balance=[await wallet(101),await wallet(202)];
  assert.deepEqual(balance,[1000,1000]);
  await assert.rejects(caller().sharedDraw({cpToken:randomBytes(32).toString("hex"),game:"roulette",command:{kind:"status"}}),{code:"UNAUTHORIZED"});
  await conn.execute("UPDATE customers SET blocked=1 WHERE id=303");
  await assert.rejects(status("poker",303),{code:"FORBIDDEN"});
  await conn.execute("UPDATE customers SET blocked=0 WHERE id=303");
  await conn.execute("UPDATE customerPasswordSessions SET expiresAt=DATE_SUB(NOW(),INTERVAL 1 MINUTE) WHERE token=?",[tok(303)]);
  await assert.rejects(status("poker",303),{code:"UNAUTHORIZED"});
  await conn.execute("UPDATE customerPasswordSessions SET expiresAt=DATE_ADD(NOW(),INTERVAL 1 HOUR) WHERE token=?",[tok(303)]);
  await visibility(games.filter(g=>g!=="poker"));
  await assert.rejects(join("poker",101),{code:"FORBIDDEN"});
  await visibility(games);
  for(const game of games.filter(g=>g!=="blackjack")){
    // Simultaneous transactions (separate authenticated calls, same match lock).
    const requestId=randomUUID();
    const [a,b]=await Promise.all([join(game,101,requestId),join(game,202)]);
    assert.equal(a.room.id,b.room.id);
    const x=(await status(game,101)).room,y=(await status(game,202)).room;
    assert.equal(x.players.length,2);assert.equal(y.players.length,2);
    assert.notEqual(x.self,y.self);assert.equal(x.revision,y.revision);
    assert.equal((await status(game,303)).room,null);
    assert.equal((await api(game,303,{kind:"start",roomId:x.id,revision:x.revision})).room,null);
    const repeated=randomUUID();
    assert.equal((await join(game,101,repeated)).room.id,x.id);
    const cmd={kind:"start",roomId:x.id,revision:x.revision};
    const [first,second]=await Promise.all([api(game,101,cmd),api(game,202,cmd)]);
    assert.equal(first.room.phase,"playing");assert.equal(second.room.revision,first.room.revision);
    const firstId=first.room.self===0?101:202,secondId=firstId===101?202:101;
    let f=(await status(game,firstId)).room,s=(await status(game,secondId)).room;
    assert.equal(f.state.turn,0);assert.equal(s.state.turn,0);
    const originalRevision=f.revision;
    let move:any;
    if(game.startsWith("truco"))move={type:"card",cardId:f.state.hand[0].id};
    else if(game==="poker")move={type:"poker-draw",ids:[]};
    else if(game==="domino")move={type:"domino-place",id:f.state.hand[0].id,side:"right"};
    else if(game==="tranca")move={type:"tranca-draw"};
    else move={type:"predict",choice:game==="roulette"?"red":"croc"};
    // An attacker may know a room ID, but identity is derived from the session.
    assert.equal((await act(game,303,f,move)).room,null);
    await assert.rejects(act(game,secondId,s,move),{code:"BAD_REQUEST"});
    const [one,two]=await Promise.all([act(game,firstId,f,move),act(game,firstId,f,move)]);
    assert.equal(one.room.revision,originalRevision+1);assert.equal(two.room.revision,originalRevision+1);
    f=(await status(game,firstId)).room;s=(await status(game,secondId)).room;
    const [rows]=await conn.execute("SELECT state_json FROM h2_multiplayer_rooms_v1 WHERE id=?",[f.id]);
    const durable=JSON.parse((rows as any[])[0].state_json);
    assert.equal(durable.revision,f.revision);
    assert.equal(durable.customers.length,2);
    assert.deepEqual(f.state,(await status(game,firstId)).room.state);
    if(game==="roulette"||game==="jacare"){
      assert.equal(s.state.opponentChoice,null);assert.equal(s.state.result,null);
      const choice=game==="roulette"?"black":"fish";
      await act(game,secondId,s,{type:"predict",choice});
      const fa=(await status(game,firstId)).room,sa=(await status(game,secondId)).room;
      assert.equal(fa.phase,"finished");assert.deepEqual(fa.state.result,sa.state.result);
    }else{
      if(game==="tranca")await act(game,firstId,f,{type:"tranca-discard",id:f.state.hand[0].id});
      else if(game.startsWith("truco"))await act(game,secondId,s,{type:"card",cardId:s.state.hand[0].id});
      else if(game==="poker")await act(game,secondId,s,{type:"poker-draw",ids:[]});
      f=(await status(game,firstId)).room;
      if(f.phase==="playing")await act(game,firstId,f,{type:"forfeit"});
    }
    const ended=(await status(game,101)).room;assert.equal(ended.phase,"finished");
    // Neither the original nor a no-op join retry may create another room.
    for(const retry of [requestId,repeated]){
      const again=await join(game,101,retry);assert.equal(again.room.id,ended.id);assert.equal(again.room.phase,"finished");
    }
    console.log("PASS authenticated MySQL concurrent room "+game);
  }
  assert.deepEqual([await wallet(101),await wallet(202)],balance);
  // Paid matches are still exclusively fictitious. Verify every new adapter
  // uses the existing wallet, charges only at start, and settles exactly once.
  for(const game of games.filter(g=>g!=="blackjack")){
    const baseline=[await wallet(101),await wallet(202)];
    for(const loser of [101,202]){
      const [a,b]=await Promise.all([101,202].map(id=>api(game,id,{kind:"join",requestId:randomUUID(),stake:5})));
      assert.equal(a.room.id,b.room.id);assert.equal(a.room.stake,5);
      assert.deepEqual([await wallet(101),await wallet(202)],baseline.map((v,i)=>v+(loser===202?(i===0?-5:5):0)));
      const room=(await status(game,101)).room;
      const start={kind:"start",roomId:room.id,revision:room.revision};
      const [s1,s2]=await Promise.all([api(game,101,start),api(game,202,start)]);
      assert.equal(s1.room.revision,s2.room.revision);
      const charged=[await wallet(101),await wallet(202)];
      const expected=baseline.map((v,i)=>v-5+(loser===202?(i===0?-5:5):0));
      assert.deepEqual(charged,expected);
      const active=(await status(game,loser)).room;
      const [f1,f2]=await Promise.all([act(game,loser,active,{type:"forfeit"}),act(game,loser,active,{type:"forfeit"})]);
      assert.equal(f1.room.revision,f2.room.revision);
      assert.equal(f1.room.payout,0);
      const winner=loser===101?202:101;
      assert.equal((await status(game,winner)).room.payout,10);
      const [ledger]=await conn.execute("SELECT customer_id,stake,payout FROM h2_multiplayer_credit_ledger_v1 WHERE room_id=? ORDER BY customer_id",[room.id]);
      assert.deepEqual((ledger as any[]).map(l=>[Number(l.customer_id),Number(l.stake),Number(l.payout)]),[[101,5,loser===101?0:10],[202,5,loser===202?0:10]]);
    }
    assert.deepEqual([await wallet(101),await wallet(202)],baseline);
    console.log("PASS fictitious stake start, duplicate settlement and wallet "+game);
  }
  // Same predictions always tie; both contributions must return.
  const [t1,t2]=await Promise.all([101,202].map(id=>api("roulette",id,{kind:"join",requestId:randomUUID(),stake:10})));
  assert.equal(t1.room.id,t2.room.id);
  const tieWaiting=(await status("roulette",101)).room;
  await api("roulette",101,{kind:"start",roomId:tieWaiting.id,revision:tieWaiting.revision});
  let first=(await status("roulette",101)).room;
  const lead=first.self===0?101:202,follow=lead===101?202:101;
  first=(await status("roulette",lead)).room;
  await act("roulette",lead,first,{type:"predict",choice:"red"});
  await act("roulette",follow,(await status("roulette",follow)).room,{type:"predict",choice:"red"});
  assert.equal((await status("roulette",101)).room.payout,10);
  assert.equal((await status("roulette",202)).room.payout,10);
  assert.deepEqual([await wallet(101),await wallet(202)],balance);
  // Matching must distinguish the amount and waiting must not debit.
  const u=await api("poker",101,{kind:"join",requestId:randomUUID(),stake:5});
  const v=await api("poker",202,{kind:"join",requestId:randomUUID(),stake:10});
  assert.notEqual(u.room.id,v.room.id);
  for(const [id,r] of [[101,u.room],[202,v.room]] as const)await api("poker",id,{kind:"leave",roomId:r.id,revision:r.revision});
  assert.deepEqual([await wallet(101),await wallet(202)],balance);
  console.log("PASS distinct stake matchmaking, tie refund and free waiting");
  // Solo funds and computer strategy are also authoritative. Use customer
  // 303 to leave the original Blackjack baseline for 101/202 unchanged.
  for(const game of games.filter(g=>g!=="blackjack"&&g!=="jacare")){
    const id=303,before=await wallet(id),requestId=randomUUID();
    const joinCmd={kind:"join",requestId,stake:5};
    const [a,b]=await Promise.all([api(game,id,joinCmd,"solo"),api(game,id,joinCmd,"solo")]);
    assert.equal(a.room.id,b.room.id);assert.equal(a.room.mode,"solo");assert.equal(a.room.phase,"playing");
    assert.equal(a.room.players[1].label,"Computador");assert.equal(a.room.self,0);
    assert.equal(await wallet(id),before-5);
    assert.equal((await api(game,404,{kind:"status"},"solo")).room,null);
    let r=(await api(game,id,{kind:"status"},"solo")).room;
    const move=game.startsWith("truco")?{type:"card",cardId:r.state.hand[0].id}:game==="poker"?{type:"poker-draw",ids:[]}:game==="domino"?{type:"domino-place",id:r.state.hand[0].id,side:"right"}:game==="tranca"?{type:"tranca-draw"}:{type:"predict",choice:"red"};
    const cmd={kind:"act",roomId:r.id,revision:r.revision,action:move};
    const [one,two]=await Promise.all([api(game,id,cmd,"solo"),api(game,id,cmd,"solo")]);
    assert.equal(one.room.revision,two.room.revision);
    r=(await api(game,id,{kind:"status"},"solo")).room;
    if(r.phase==="playing"){
      assert(r.state.turn===0||r.state.turn===null,"Computer never leaves a turn unresolved");
      r=(await api(game,id,{kind:"act",roomId:r.id,revision:r.revision,action:{type:"forfeit"}},"solo")).room;
    }
    assert.equal(r.phase,"finished");assert.equal(await wallet(id),before-5+r.payout);
    const [ledger]=await conn.execute("SELECT customer_id,stake,payout FROM h2_multiplayer_credit_ledger_v1 WHERE room_id=?",[r.id]);
    assert.deepEqual((ledger as any[]).map(l=>[Number(l.customer_id),Number(l.stake),Number(l.payout)]),[[id,5,r.payout]]);
    const replay=await api(game,id,joinCmd,"solo");assert.equal(replay.room.id,r.id);
    console.log("PASS authoritative solo debit, computer and settlement "+game);
  }
  // Waiting expiry is a server decision; mutate only the isolated fixture.
  const waiting=await join("poker",303);
  await conn.execute("UPDATE h2_multiplayer_rooms_v1 SET expires_at_ms=1 WHERE id=?",[waiting.room.id]);
  assert.equal((await status("poker",303)).room,null);
  const q=await join("roulette",101),q2=await join("roulette",202);
  assert.equal(q.room.id,q2.room.id);
  const active=(await status("roulette",101)).room;
  await api("roulette",101,{kind:"start",roomId:active.id,revision:active.revision});
  await conn.execute("UPDATE h2_multiplayer_rooms_v1 SET expires_at_ms=1 WHERE id=?",[active.id]);
  const expired=(await status("roulette",202)).room;assert.equal(expired.phase,"finished");assert.equal(expired.state.forfeited,true);
  assert.equal(expired.state.result,null);
  console.log("PASS server-side waiting and turn expiry");
  const expiredAgain=await Promise.all([status("roulette",101),status("roulette",202)]);
  assert(expiredAgain.every(x=>x.room.phase==="finished"&&x.room.revision===expired.revision),"Expiry must settle only once");
  // Existing Blackjack wallet, including idempotent joins and exact refunds.
  const bjJoin=(id:number,requestId:string)=>caller().blackjackJoin({cpToken:tok(id),requestId,mode:"multiplayer",cost:1});
  const bjStatus=(id:number)=>caller().blackjackStatus({cpToken:tok(id)});
  const bjAct=(id:number,room:any,action:"start"|"hit"|"stand"|"leave")=>caller().blackjackAction({cpToken:tok(id),roomId:room.id,revision:room.revision,action});
  const bjRequest=randomUUID(),[ba,bb]=await Promise.all([bjJoin(101,bjRequest),bjJoin(202,randomUUID())]);
  assert.equal(ba.room!.id,bb.room!.id);
  const late=randomUUID();assert.equal((await bjJoin(101,late)).balance,999);
  await bjAct(101,(await bjStatus(101)).room,"leave");
  assert.equal((await bjStatus(101)).balance,1000);
  const retry=await bjJoin(101,late);assert.equal(retry.room,null);assert.equal(retry.balance,1000);
  await bjAct(202,(await bjStatus(202)).room,"leave");
  assert.deepEqual([await wallet(101),await wallet(202)],balance);
  await Promise.all([bjJoin(101,randomUUID()),bjJoin(202,randomUUID())]);
  const bjWaiting=(await bjStatus(101)).room!;
  await bjAct(101,bjWaiting,"start");
  for(let i=0;i<4;i++){
    const a=(await bjStatus(101)).room!,b=(await bjStatus(202)).room!;
    if(a.phase==="finished")break;
    assert.equal(a.dealer[1],null);
    const id=a.self===a.turn?101:202,view=id===101?a:b;
    await bjAct(id,view,"stand");
  }
  const bjFinished=(await bjStatus(101)).room!;
  assert.equal(bjFinished.phase,"finished");
  const [ledger]=await conn.execute("SELECT customer_id,cost,payout_half FROM jacare_blackjack_ledger_v1 WHERE room_id=? ORDER BY customer_id",[bjFinished.id]);
  assert.equal((ledger as any[]).length,2);
  for(const row of ledger as any[])assert.equal(await wallet(Number(row.customer_id)),1000-Number(row.cost)+Number(row.payout_half)/2);
  console.log("PASS authenticated MySQL concurrent room blackjack and wallet ledger");
  // A regular poll must not skip a due daily grant or expired multiplayer turn.
  const beforeGrant=await wallet(606);
  await conn.execute("UPDATE jacare_demo_daily_v3 SET next_grant_at=? WHERE customer_id=606",[Date.now()-100]);
  const grants=await Promise.all([bjStatus(606),bjStatus(606)]);
  assert(grants.every(x=>x.balance===beforeGrant+1000),"Exactly one daily grant across concurrent status calls");
  const [xa,xb]=await Promise.all([bjJoin(303,randomUUID()),bjJoin(606,randomUUID())]);
  assert.equal(xa.room!.id,xb.room!.id);
  await bjAct(303,(await bjStatus(303)).room,"start");
  const initial=(await bjStatus(303)).room!;
  if(initial.phase==="playing"){
    const [rows]=await conn.execute("SELECT state_json FROM jacare_blackjack_rooms_v1 WHERE id=?",[initial.id]);
    const durable=JSON.parse((rows as any[])[0].state_json);durable.deadline=1;
    await conn.execute("UPDATE jacare_blackjack_rooms_v1 SET state_json=? WHERE id=?",[JSON.stringify(durable),initial.id]);
    const updated=await Promise.all([bjStatus(303),bjStatus(606)]);
    assert(updated.every(x=>x.room!.revision===initial.revision+1),"Expired Blackjack turn must advance once");
    for(let i=0;i<4;i++){
      const a=(await bjStatus(303)).room!,b=(await bjStatus(606)).room!;
      if(a.phase==="finished")break;
      const id=a.self===a.turn?303:606;
      await bjAct(id,id===303?a:b,"stand");
    }
  }
  assert.equal((await bjStatus(303)).room!.phase,"finished");
  console.log("PASS read snapshot falls back for daily grants and expired Blackjack turns");
  // OTP mode: seed only synthetic session bindings using the production digest.
  // No email is sent and the real verifier checks customer status and binding.
  const {ensureCustomerOtpTables}=await import("../server/customerOtpAccess");
  const {getDb}=await import("../server/db");await ensureCustomerOtpTables(await getDb());
  const digest=(scope:string,value:string)=>createHmac("sha256",process.env.H2_SITE_ACCESS_SECRET!).update("customer-otp-v2:"+scope+":"+value).digest("hex");
  for(const id of [404,505]){
    const phone=String(id).padStart(11,"0"),email="fixture-"+id+"@example.invalid",token="h2otp_"+randomBytes(32).toString("hex");
    await conn.execute("INSERT INTO customerPasswordSessions(phone,token,expiresAt) VALUES(?,?,DATE_ADD(NOW(),INTERVAL 1 HOUR))",[phone,token]);
    await conn.execute("INSERT INTO customerOtpSessions(tokenHash,customerId,phoneKey,emailKey,expiresAt) VALUES(?,?,?,?,?)",[digest("session",token),id,digest("phone",phone),digest("email",email),Date.now()+3600000]);
    tokens.set(id,token);
  }
  process.env.H2_CUSTOMER_OTP_V2_ENABLED="true";
  await assert.rejects(status("jacare",606),{code:"UNAUTHORIZED"});
  const [oa,ob]=await Promise.all([join("jacare",404),join("jacare",505)]);
  assert.equal(oa.room.id,ob.room.id);
  const otpRoom=(await status("jacare",404)).room;
  await api("jacare",404,{kind:"start",roomId:otpRoom.id,revision:otpRoom.revision});
  await conn.execute("UPDATE customers SET email='changed@example.invalid' WHERE id=505");
  await assert.rejects(status("jacare",505),{code:"UNAUTHORIZED"});
  await conn.execute("UPDATE customers SET email='fixture-505@example.invalid' WHERE id=505");
  assert.equal((await status("jacare",505)).room.id,otpRoom.id);
  await conn.execute("DELETE FROM customerOtpSessions WHERE customerId=505");
  await assert.rejects(status("jacare",505),{code:"UNAUTHORIZED"});
  console.log("PASS real OTP verifier, changed identity and revoked session");
  console.log("PASS isolated authenticated MySQL integration");
  if(process.env.H2_MULTIPLAYER_LOAD_CI==="1"){
    const {runLoad}=await import("./h2-multiplayer-load");await runLoad(conn);
  }
 }finally{await conn.end();}
}
main().then(()=>process.exit(0),e=>{console.error(e);process.exit(1);});
