// Shared persistent multiplayer service: authenticated humans, optional fictitious stakes.
// All writes are transactional; a per-game row lock serializes matchmaking,
// commands, and expiry. Ordinary status reads use one committed snapshot.
// No table is created until the new API is called.
import {randomUUID,randomInt} from "node:crypto";
import {sql} from "drizzle-orm";
import {TRPCError} from "@trpc/server";
import {getDb} from "./db";
import {createWaitingRoom,joinWaitingRoom,leaveWaitingRoom,beginMultiplayer,actMultiplayer,multiplayerView,type MultiplayerRoom,type MultiplayerRules} from "./h2MultiplayerRoom";
import {humanTrucoRules,type HumanTrucoAction} from "./h2MultiplayerTruco";
import {humanTableRules,type HumanTableGame,type HumanTableAction} from "./h2MultiplayerTables";
import type {TrucoVariant} from "../shared/h2PracticeGames";
import {sharedDrawRules,soloRouletteRules,type SharedDrawGame,type SharedDrawAction} from "./h2MultiplayerDraw";

export type RoomCommand<A>={kind:"status"}|{kind:"join";requestId:string;stake?:number}|
 {kind:"start"|"leave";roomId:string;revision:number}|
 {kind:"act";roomId:string;revision:number;action:A};
export type HumanTrucoCommand=RoomCommand<HumanTrucoAction>;
export type HumanTableCommand=RoomCommand<HumanTableAction>;
export type SharedDrawCommand=RoomCommand<SharedDrawAction>;
type RoomRow={state_json:string;expires_at_ms:number|string|null};
type Tx=Parameters<Parameters<NonNullable<Awaited<ReturnType<typeof getDb>>>["transaction"]>[0]>[0];
type WalletAdjust=(tx:Tx,id:number,deltaHalf:number)=>Promise<void>;
type OutcomeView={turn:number|null;winner:number|"tie"|null};
const WAIT_MS=600000,TURN_MS=90000;
let ready:Promise<void>|undefined;
async function storage(){
 const db=await getDb();
 if(!db)throw new TRPCError({code:"SERVICE_UNAVAILABLE"});
 if(!ready)ready=(async()=>{
   await db.execute(sql`CREATE TABLE IF NOT EXISTS h2_multiplayer_rooms_v1(
     id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,game VARCHAR(32) NOT NULL,
     phase VARCHAR(16) NOT NULL,player_count TINYINT UNSIGNED NOT NULL,state_json MEDIUMTEXT NOT NULL,
     expires_at_ms BIGINT UNSIGNED NULL,created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
     INDEX h2_multi_match(game,phase,created_at)
   ) ENGINE=InnoDB`);
   await db.execute(sql`CREATE TABLE IF NOT EXISTS h2_multiplayer_members_v1(
     game VARCHAR(32) NOT NULL,customer_id INT NOT NULL,room_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
     PRIMARY KEY(game,customer_id)
   ) ENGINE=InnoDB`);
   await db.execute(sql`CREATE TABLE IF NOT EXISTS h2_multiplayer_requests_v1(
     game VARCHAR(32) NOT NULL,customer_id INT NOT NULL,request_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
     PRIMARY KEY(game,customer_id,request_id)
   ) ENGINE=InnoDB`);
   await db.execute(sql`CREATE TABLE IF NOT EXISTS h2_multiplayer_match_v1(game VARCHAR(32) PRIMARY KEY) ENGINE=InnoDB`);
   await db.execute(sql`CREATE TABLE IF NOT EXISTS h2_multiplayer_credit_ledger_v1(
     room_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,customer_id INT NOT NULL,
     stake INT UNSIGNED NOT NULL,payout INT UNSIGNED NULL,PRIMARY KEY(room_id,customer_id)
   ) ENGINE=InnoDB`);
   await db.execute(sql`INSERT IGNORE INTO h2_multiplayer_match_v1(game) VALUES('truco-paulista'),('truco-mineiro'),('poker'),('domino'),('tranca'),('roulette'),('jacare'),('solo:truco-paulista'),('solo:truco-mineiro'),('solo:poker'),('solo:domino'),('solo:tranca'),('solo:roulette')`);
 })().catch(e=>{ready=undefined;throw e;});
 await ready;return db;
}
async function save<S>(tx:Tx,room:MultiplayerRoom<S>,expires:number|null){
 await tx.execute(sql`UPDATE h2_multiplayer_rooms_v1 SET phase=${room.phase},player_count=${room.customers.filter(id=>id>0).length},
   state_json=${JSON.stringify(room)},expires_at_ms=${expires} WHERE id=${room.id} AND game=${room.mode==="solo"?"solo:"+room.game:room.game}`);
}
// A waiting room is free to leave. Debit both customers in one transaction
// only on start. The same lock protects settlement, with a unique ledger per seat.
async function debitRoom<S>(tx:Tx,room:MultiplayerRoom<S>,adjust:WalletAdjust){
 const stake=room.stake??0;if(!stake)return;
 for(const id of room.customers.filter(id=>id>0).sort((a,b)=>a-b)){
   await adjust(tx,id,-2*stake);
   await tx.execute(sql`INSERT INTO h2_multiplayer_credit_ledger_v1(room_id,customer_id,stake,payout) VALUES(${room.id},${id},${stake},NULL)`);
 }
}
async function settleRoom<S,A,V extends OutcomeView>(tx:Tx,room:MultiplayerRoom<S>,rules:MultiplayerRules<S,A,V>,adjust:WalletAdjust,refund=false){
 const stake=room.stake??0;
 if(room.phase!=="finished"||!stake||room.payouts)return room;
 if(room.state===null||room.customers.length!==2)throw Error("invalid_paid_room");
 const winner=refund?"tie":rules.project(room.state,0).winner;
 if(winner!=="tie"&&winner!==0&&winner!==1)throw Error("invalid_paid_winner");
 const humans=room.customers.filter(id=>id>0);
 const multiplier=room.mode==="solo"?(rules.soloWinMultiplier?.(room.state)??2):2;
 if(!Number.isInteger(multiplier)||multiplier<1||multiplier>36)throw Error("invalid_solo_multiplier");
 const payouts=room.customers.map((id,seat)=>id===0?0:winner==="tie"?stake:seat===winner?stake*multiplier:0);
 const [rows]=await tx.execute(sql`SELECT customer_id,stake,payout FROM h2_multiplayer_credit_ledger_v1 WHERE room_id=${room.id} ORDER BY customer_id FOR UPDATE`);
 const ledger=rows as unknown as {customer_id:number;stake:number;payout:number|null}[];
 if(ledger.length!==humans.length||ledger.some(l=>!humans.includes(l.customer_id)||Number(l.stake)!==stake||l.payout!==null))throw Error("invalid_room_ledger");
 for(const id of room.customers.filter(id=>id>0).sort((a,b)=>a-b)){
   const payout=payouts[room.customers.indexOf(id)];
   if(payout)await adjust(tx,id,2*payout);
   await tx.execute(sql`UPDATE h2_multiplayer_credit_ledger_v1 SET payout=${payout} WHERE room_id=${room.id} AND customer_id=${id} AND payout IS NULL`);
 }
 return {...room,payouts,refunded:refund};
}
function result<S,A,V>(room:MultiplayerRoom<S>|null,customer:number,rules:MultiplayerRules<S,A,V>,expires:number|null,now:number){
 return {serverNow:now,deadline:expires,room:room&&room.phase!=="cancelled"?multiplayerView(room,customer,rules):null};
}
function nextDeadline<S,A,V extends {turn:number|null}>(room:MultiplayerRoom<S>,rules:MultiplayerRules<S,A,V>,now:number){
 if(room.mode==="solo")return null;
 return room.phase==="waiting"?now+WAIT_MS:room.phase==="playing"&&room.state!==null&&(rules.project(room.state,0).turn!==null||(room.stake??0)>0)?now+TURN_MS:null;
}
// Keep the computer as a server-owned seat, never a customer identity.
function advanceSolo<S,A,V extends OutcomeView>(room:MultiplayerRoom<S>,rules:MultiplayerRules<S,A,V>){
 if(room.mode!=="solo"||room.phase!=="playing"||room.state===null)return room;
 let state:S=room.state;
 for(let i=0;i<12&&!rules.finished(state)&&rules.project(state,0).turn===1;i++){
   if(!rules.computer)throw Error("missing_solo_computer");
   const next=rules.computer(state);
   if(next===state)throw Error("stalled_solo_computer");
   state=next;
 }
 if(!rules.finished(state)&&rules.project(state,0).turn===1)throw Error("solo_computer_limit");
 return {...room,state,phase:rules.finished(state)?"finished" as const:"playing" as const};
}
const knownErrors=new Set(["illegal_action","room_not_waiting","room_not_playing","invalid_player_count","room_full"]);
async function runRoom<S,A,V extends OutcomeView>(customer:number,rules:MultiplayerRules<S,A,V>,command:RoomCommand<A>,visible:boolean,forfeit:A,adjust:WalletAdjust,solo=false){
 const db=await storage(),game=solo?"solo:"+rules.game:rules.game;
 type Room=MultiplayerRoom<S>;
 // Polling is read-mostly (one request per visible client every 2.5 seconds).
 // A single autocommit SELECT sees membership + room at the same committed
 // snapshot. It must not queue behind unrelated matches or acquire write locks.
 // If an expiry is due, use the unchanged locked path, re-read and settle once.
 if(command.kind==="status"){
   const [rows]=await db.execute(sql`SELECT r.state_json,r.expires_at_ms
     FROM h2_multiplayer_members_v1 m
     INNER JOIN h2_multiplayer_rooms_v1 r ON r.id=m.room_id AND r.game=m.game
     WHERE m.game=${game} AND m.customer_id=${customer} LIMIT 1`);
   const row=(rows as unknown as RoomRow[])[0],now=Date.now();
   if(!row)return result(null,customer,rules,null,now);
   const room=JSON.parse(row.state_json) as Room;
   const expires=row.expires_at_ms===null?null:Number(row.expires_at_ms);
   if(!room.customers.includes(customer)||room.phase==="cancelled")return result(null,customer,rules,null,now);
   if(expires===null||(Number.isSafeInteger(expires)&&expires>now))return result(room,customer,rules,expires,now);
 }
 return db.transaction(async tx=>{
   await tx.execute(sql`SELECT game FROM h2_multiplayer_match_v1 WHERE game=${game} FOR UPDATE`);
   const now=Date.now();
   const [members]=await tx.execute(sql`SELECT room_id FROM h2_multiplayer_members_v1 WHERE game=${game} AND customer_id=${customer} FOR UPDATE`);
   const membership=(members as unknown as {room_id:string|null}[])[0];
   let room:Room|null=null,expires:number|null=null;
   if(membership?.room_id){
     const [rows]=await tx.execute(sql`SELECT state_json,expires_at_ms FROM h2_multiplayer_rooms_v1 WHERE id=${membership.room_id} AND game=${game} FOR UPDATE`);
     const row=(rows as unknown as RoomRow[])[0];
     if(row){
       room=JSON.parse(row.state_json) as Room;expires=row.expires_at_ms===null?null:Number(row.expires_at_ms);
       if(!room.customers.includes(customer))room=null;
     }
   }
   if(room&&expires!==null&&now>=expires){
     if(room.phase==="waiting"){
       room={...room,phase:"cancelled",revision:room.revision+1};expires=null;await save(tx,room,expires);
     }else if(room.phase==="playing"&&room.state!==null){
       const turn=multiplayerView(room,customer,rules).state?.turn;
       if(turn===0||turn===1){
         room=actMultiplayer(room,room.customers[turn],room.revision,forfeit,rules);
         room=await settleRoom(tx,room,rules,adjust);
         expires=null;await save(tx,room,expires);
       }else if((room.stake??0)>0){
         // Neither player is responsible between completed Truco hands.
         // If nobody resumes, return both contributions when expiry is consulted.
         room={...room,phase:"finished",revision:room.revision+1};
         room=await settleRoom(tx,room,rules,adjust,true);
         expires=null;await save(tx,room,expires);
       }
     }
   }
   if(room?.phase==="cancelled"){room=null;expires=null;}
   const current=()=>result(room,customer,rules,expires,now);
   if(command.kind==="status")return current();
   if(command.kind==="join"){
     const [seen]=await tx.execute(sql`SELECT request_id FROM h2_multiplayer_requests_v1 WHERE game=${game} AND customer_id=${customer} AND request_id=${command.requestId}`);
     if((seen as unknown[]).length)return current();
     // Record even a no-op join while already in a room. Otherwise a delayed
     // retransmission could allocate another room after this match finishes.
     if(room&&(room.phase==="waiting"||room.phase==="playing")){
       await tx.execute(sql`INSERT INTO h2_multiplayer_requests_v1(game,customer_id,request_id) VALUES(${game},${customer},${command.requestId})`);
       return current();
     }
     if(!visible)throw new TRPCError({code:"FORBIDDEN",message:"Jogo indisponível para novas partidas."});
     const stake=command.stake??0;
     if(!Number.isInteger(stake)||stake<0||stake>50)throw new TRPCError({code:"BAD_REQUEST",message:"Valor fictício inválido."});
     if(solo){
       room={...createWaitingRoom(randomUUID(),customer,rules,stake),mode:"solo",customers:[customer,0]};
       room=beginMultiplayer(room,customer,room.revision,rules);
       await debitRoom(tx,room,adjust);
       room=advanceSolo(room,rules);room=await settleRoom(tx,room,rules,adjust);
       expires=null;
       await tx.execute(sql`INSERT INTO h2_multiplayer_rooms_v1(id,game,phase,player_count,state_json,expires_at_ms)
         VALUES(${room.id},${game},${room.phase},1,${JSON.stringify(room)},NULL)`);
     }else{
     const [open]=await tx.execute(sql`SELECT state_json,expires_at_ms FROM h2_multiplayer_rooms_v1 WHERE game=${game}
       AND phase='waiting' AND player_count<${rules.maxPlayers} AND expires_at_ms>${now}
       AND CAST(COALESCE(JSON_UNQUOTE(JSON_EXTRACT(state_json,'$.stake')),'0') AS UNSIGNED)=${stake}
       ORDER BY created_at,id LIMIT 1 FOR UPDATE`);
     const candidate=(open as unknown as RoomRow[])[0];
     if(candidate){
       room=joinWaitingRoom(JSON.parse(candidate.state_json) as Room,customer,rules);
       expires=Number(candidate.expires_at_ms);await save(tx,room,expires);
     }else{
       room=createWaitingRoom(randomUUID(),customer,rules,stake);expires=now+WAIT_MS;
       await tx.execute(sql`INSERT INTO h2_multiplayer_rooms_v1(id,game,phase,player_count,state_json,expires_at_ms)
        VALUES(${room.id},${game},'waiting',1,${JSON.stringify(room)},${expires})`);
     }
     }
     await tx.execute(sql`INSERT INTO h2_multiplayer_requests_v1(game,customer_id,request_id) VALUES(${game},${customer},${command.requestId})`);
     await tx.execute(sql`INSERT INTO h2_multiplayer_members_v1(game,customer_id,room_id) VALUES(${game},${customer},${room.id})
        ON DUPLICATE KEY UPDATE room_id=${room.id}`);
     return current();
   }
   // A retransmitted or out-of-order command returns the current private view.
   if(!room||room.id!==command.roomId||room.revision!==command.revision)return current();
   try{
     if(command.kind==="leave"){
       room=leaveWaitingRoom(room,customer,command.revision);
       // Keep the other participant's existing waiting deadline.
       await save(tx,room,room.phase==="cancelled"?null:expires);
       await tx.execute(sql`UPDATE h2_multiplayer_members_v1 SET room_id=NULL WHERE game=${game} AND customer_id=${customer}`);
       room=null;expires=null;return current();
     }
     if(command.kind==="start"){
       if(!visible)throw new TRPCError({code:"FORBIDDEN",message:"Jogo indisponível para novas partidas."});
       room=beginMultiplayer(room,customer,command.revision,rules);
       await debitRoom(tx,room,adjust);
     }else if(command.kind==="act"){
       room=actMultiplayer(room,customer,command.revision,command.action,rules);
       room=advanceSolo(room,rules);
     }
   }catch(e){
     if(e instanceof Error&&knownErrors.has(e.message))throw new TRPCError({code:"BAD_REQUEST",message:"Jogada indisponível. Confira a situação da mesa."});
     throw e;
   }
   room=await settleRoom(tx,room,rules,adjust);
   expires=nextDeadline(room,rules,now);await save(tx,room,expires);return current();
 },{isolationLevel:"read committed"});
}

export function humanTruco(customer:number,game:TrucoVariant,command:HumanTrucoCommand,visible:boolean,adjust:WalletAdjust,solo=false){
 return runRoom(customer,humanTrucoRules(game,randomInt),command,visible,{type:"forfeit"},adjust,solo);
}
export function humanTable(customer:number,game:HumanTableGame,command:HumanTableCommand,visible:boolean,adjust:WalletAdjust,solo=false){
 return runRoom(customer,humanTableRules(game,randomInt),command,visible,{type:"forfeit"},adjust,solo);
}

export function sharedDraw(customer:number,game:SharedDrawGame,command:SharedDrawCommand,visible:boolean,adjust:WalletAdjust,solo=false){
 if(solo&&game!=="roulette")throw new TRPCError({code:"BAD_REQUEST",message:"Use o modo individual do Jacaré."});
 return runRoom(customer,solo?soloRouletteRules(randomInt):sharedDrawRules(game,randomInt),command,visible,{type:"forfeit"},adjust,solo);
}
