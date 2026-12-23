// First persistent multiplayer adapter: two authenticated humans, no wallet access.
// All writes are transactional; a per-game row lock serializes matchmaking,
// commands, and expiry. No table is created until the new API is called.
import {randomUUID,randomInt} from "node:crypto";
import {sql} from "drizzle-orm";
import {TRPCError} from "@trpc/server";
import {getDb} from "./db";
import {createWaitingRoom,joinWaitingRoom,leaveWaitingRoom,beginMultiplayer,actMultiplayer,multiplayerView,type MultiplayerRoom} from "./h2MultiplayerRoom";
import {humanTrucoRules,type HumanTrucoAction} from "./h2MultiplayerTruco";
import type {TrucoMatch} from "../shared/h2TrucoMatch";
import type {TrucoVariant} from "../shared/h2PracticeGames";

export type HumanTrucoCommand={kind:"status"}|{kind:"join";requestId:string}|
 {kind:"start"|"leave";roomId:string;revision:number}|
 {kind:"act";roomId:string;revision:number;action:HumanTrucoAction};
type Room=MultiplayerRoom<TrucoMatch>;
type RoomRow={state_json:string;expires_at_ms:number|string|null};
type Tx=Parameters<Parameters<NonNullable<Awaited<ReturnType<typeof getDb>>>["transaction"]>[0]>[0];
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
   await db.execute(sql`INSERT IGNORE INTO h2_multiplayer_match_v1(game) VALUES('truco-paulista'),('truco-mineiro')`);
 })().catch(e=>{ready=undefined;throw e;});
 await ready;return db;
}
async function save(tx:Tx,room:Room,expires:number|null){
 await tx.execute(sql`UPDATE h2_multiplayer_rooms_v1 SET phase=${room.phase},player_count=${room.customers.length},
   state_json=${JSON.stringify(room)},expires_at_ms=${expires} WHERE id=${room.id} AND game=${room.game}`);
}
function result(room:Room|null,customer:number,game:TrucoVariant,expires:number|null,now:number){
 return {serverNow:now,deadline:expires,room:room&&room.phase!=="cancelled"?multiplayerView(room,customer,humanTrucoRules(game,randomInt)):null};
}
function nextDeadline(room:Room,now:number){
 return room.phase==="waiting"?now+WAIT_MS:room.phase==="playing"&&!room.state?.hand.winner?now+TURN_MS:null;
}
const knownErrors=new Set(["illegal_action","room_not_waiting","room_not_playing","invalid_player_count","room_full"]);
export async function humanTruco(customer:number,game:TrucoVariant,command:HumanTrucoCommand,visible:boolean){
 const db=await storage(),rules=humanTrucoRules(game,randomInt);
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
     }else if(room.phase==="playing"&&room.state&&!room.state.hand.winner){
       const turn=multiplayerView(room,customer,rules).state?.turn;
       if(turn===0||turn===1){
         room=actMultiplayer(room,room.customers[turn],room.revision,{type:"forfeit"},rules);
         expires=null;await save(tx,room,expires);
       }
     }
   }
   if(room?.phase==="cancelled"){room=null;expires=null;}
   const current=()=>result(room,customer,game,expires,now);
   if(command.kind==="status")return current();
   if(command.kind==="join"){
     // Returning an existing room is safe even if admin has hidden the game.
     if(room&&(room.phase==="waiting"||room.phase==="playing"))return current();
     if(!visible)throw new TRPCError({code:"FORBIDDEN",message:"Jogo indisponível para novas partidas."});
     const [seen]=await tx.execute(sql`SELECT request_id FROM h2_multiplayer_requests_v1 WHERE game=${game} AND customer_id=${customer} AND request_id=${command.requestId}`);
     if((seen as unknown[]).length)return current();
     const [open]=await tx.execute(sql`SELECT state_json,expires_at_ms FROM h2_multiplayer_rooms_v1 WHERE game=${game}
       AND phase='waiting' AND player_count<2 AND expires_at_ms>${now} ORDER BY created_at,id LIMIT 1 FOR UPDATE`);
     const candidate=(open as unknown as RoomRow[])[0];
     if(candidate){
       room=joinWaitingRoom(JSON.parse(candidate.state_json) as Room,customer,rules);
       expires=Number(candidate.expires_at_ms);await save(tx,room,expires);
     }else{
       room=createWaitingRoom(randomUUID(),customer,rules);expires=now+WAIT_MS;
       await tx.execute(sql`INSERT INTO h2_multiplayer_rooms_v1(id,game,phase,player_count,state_json,expires_at_ms)
        VALUES(${room.id},${game},'waiting',1,${JSON.stringify(room)},${expires})`);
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
     }else if(command.kind==="act"){
       room=actMultiplayer(room,customer,command.revision,command.action,rules);
     }
   }catch(e){
     if(e instanceof Error&&knownErrors.has(e.message))throw new TRPCError({code:"BAD_REQUEST",message:"Jogada indisponível. Confira a situação da mesa."});
     throw e;
   }
   expires=nextDeadline(room,now);await save(tx,room,expires);return current();
 },{isolationLevel:"read committed"});
}
