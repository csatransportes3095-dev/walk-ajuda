// Authoritative room state. The authenticated storage layer owns atomic
// settlement in non-redeemable demo credits; the engine never accepts a payout.
import {H2_GAME_IDS,type H2GameId} from "../shared/h2GameCatalog";

export type MultiplayerPhase="waiting"|"playing"|"finished"|"cancelled";
export type MultiplayerRoom<S>={
  id:string; game:H2GameId; phase:MultiplayerPhase; revision:number;
  customers:number[]; state:S|null;
  stake?:number; payouts?:number[]; refunded?:boolean; mode?:"solo";
};
export type MultiplayerRules<S,A,V>={
  game:H2GameId; minPlayers:number; maxPlayers:number;
  initial:(count:number)=>S;
  apply:(state:S,seat:number,action:A)=>S;
  finished:(state:S)=>boolean;
  project:(state:S,seat:number)=>V;
  computer?:(state:S)=>S;
  soloWinMultiplier?:(state:S)=>number;
};
function requireCustomer(id:number){
  if(!Number.isSafeInteger(id)||id<=0)throw Error("invalid_customer");
}
function checkRules<S,A,V>(rules:MultiplayerRules<S,A,V>){
  if(!H2_GAME_IDS.includes(rules.game)||!Number.isSafeInteger(rules.minPlayers)||
    !Number.isSafeInteger(rules.maxPlayers)||rules.minPlayers<2||
    rules.maxPlayers<rules.minPlayers||rules.maxPlayers>8)throw Error("invalid_room_rules");
}
function requireRules<S,A,V>(room:MultiplayerRoom<S>,rules:MultiplayerRules<S,A,V>){
  checkRules(rules);
  if(room.game!==rules.game)throw Error("wrong_game");
}
function requireMember<S>(room:MultiplayerRoom<S>,customer:number){
  requireCustomer(customer);
  const index=room.customers.indexOf(customer);
  if(index<0)throw Error("not_room_member");
  return index;
}
function requireRevision<S>(room:MultiplayerRoom<S>,revision:number){
  if(!Number.isSafeInteger(revision)||room.revision!==revision)throw Error("stale_revision");
}
export function createWaitingRoom<S,A,V>(id:string,customer:number,rules:MultiplayerRules<S,A,V>,stake=0):MultiplayerRoom<S>{
  requireCustomer(customer);checkRules(rules);
  if(!id||id.length>128)throw Error("invalid_room_id");
  if(!Number.isInteger(stake)||stake<0||stake>50)throw Error("invalid_stake");
  return {id,game:rules.game,phase:"waiting",revision:0,customers:[customer],state:null,stake};
}
export function joinWaitingRoom<S,A,V>(room:MultiplayerRoom<S>,customer:number,rules:MultiplayerRules<S,A,V>):MultiplayerRoom<S>{
  requireCustomer(customer);requireRules(room,rules);
  if(room.customers.includes(customer))return room;
  if(room.phase!=="waiting")throw Error("room_not_waiting");
  if(room.customers.length>=rules.maxPlayers)throw Error("room_full");
  return {...room,customers:[...room.customers,customer],revision:room.revision+1};
}
export function leaveWaitingRoom<S>(room:MultiplayerRoom<S>,customer:number,revision:number):MultiplayerRoom<S>{
  requireMember(room,customer);requireRevision(room,revision);
  if(room.phase!=="waiting")throw Error("room_not_waiting");
  const customers=room.customers.filter(id=>id!==customer);
  return {...room,customers,phase:customers.length?"waiting":"cancelled",revision:room.revision+1};
}
export function beginMultiplayer<S,A,V>(room:MultiplayerRoom<S>,customer:number,revision:number,rules:MultiplayerRules<S,A,V>):MultiplayerRoom<S>{
  requireRules(room,rules);requireMember(room,customer);requireRevision(room,revision);
  if(room.phase!=="waiting"||room.state!==null)throw Error("room_not_waiting");
  if(room.customers.length<rules.minPlayers||room.customers.length>rules.maxPlayers)throw Error("invalid_player_count");
  const state=rules.initial(room.customers.length);
  return {...room,state,phase:rules.finished(state)?"finished":"playing",revision:room.revision+1};
}
export function actMultiplayer<S,A,V>(room:MultiplayerRoom<S>,customer:number,revision:number,action:A,rules:MultiplayerRules<S,A,V>):MultiplayerRoom<S>{
  requireRules(room,rules);const seat=requireMember(room,customer);requireRevision(room,revision);
  if(room.phase!=="playing"||room.state===null)throw Error("room_not_playing");
  // Adapters use pure transitions; clone to protect the stored snapshot.
  const snapshot=structuredClone(room.state);
  const state=rules.apply(snapshot,seat,action);
  if(state===snapshot)throw Error("illegal_action");
  return {...room,state,phase:rules.finished(state)?"finished":"playing",revision:room.revision+1};
}
export function multiplayerView<S,A,V>(room:MultiplayerRoom<S>,customer:number,rules:MultiplayerRules<S,A,V>){
  requireRules(room,rules);const self=requireMember(room,customer);
  // Whitelist metadata and use the adapter's per-seat projection, never send raw room state.
  return {id:room.id,game:room.game,phase:room.phase,revision:room.revision,self,mode:room.mode??"multiplayer",stake:room.stake??0,payout:room.payouts?.[self]??null,refunded:!!room.refunded,
    players:room.customers.map((id,i)=>({seat:i,label:id===customer?"Você":id===0&&room.mode==="solo"?"Computador":"Jogador "+(i+1)})),
    state:room.state===null?null:rules.project(structuredClone(room.state),self)};
}
