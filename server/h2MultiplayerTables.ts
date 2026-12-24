// Authoritative two-human variants of the existing practice games.
// Private hands, reserve cards and stock order never appear in the public view.
import {startPoker,comparePoker,pokerScore,startDomino,advanceDominoCpu,dominoAction,dominoSides,randomInt,type RNG,type PokerHand,type DominoState,type TrickResult} from "../shared/h2PracticeGames";
import {startTranca,advanceTrancaCpu,trancaAction,trancaScore,blackThree,validMeld,type TrancaState,type TrancaSeat} from "../shared/h2Tranca";
import type {MultiplayerRules} from "./h2MultiplayerRoom";

export type HumanTableGame="poker"|"domino"|"tranca";
type Seat=0|1;
type Winner=Seat|"tie"|null;
type Common={turn:Seat;forfeitWinner:Seat|null};
export type HumanTableState=Common&(
 {game:"poker";hand:PokerHand;exchanged:[boolean,boolean]}|
 {game:"domino";board:DominoState}|
 {game:"tranca";table:TrancaState});
export type HumanTableAction=
 {type:"poker-draw";ids:string[]}|
 {type:"domino-place";id:string;side:"left"|"right"}|
 {type:"domino-draw"|"domino-pass"}|
 {type:"tranca-draw"}|
 {type:"tranca-pile"|"tranca-meld";ids:string[];target?:number}|
 {type:"tranca-discard";id:string}|
 {type:"forfeit"};
const other=(seat:Seat):Seat=>seat===0?1:0;
const side=(seat:Seat)=>seat===0?"player" as const:"cpu" as const;
const winnerSeat=(winner:TrickResult|null):Winner=>winner==="player"?0:winner==="cpu"?1:winner;
const flipWinner=(winner:TrickResult|null):TrickResult|null=>winner==="player"?"cpu":winner==="cpu"?"player":winner;
function winner(s:HumanTableState):Winner{
 return s.forfeitWinner??winnerSeat(s.game==="poker"?s.hand.winner:s.game==="domino"?s.board.winner:s.table.winner);
}
function init(game:HumanTableGame,rng:RNG):HumanTableState{
 const common:Common={turn:0,forfeitWinner:null};
 if(game==="poker")return {...common,game,hand:startPoker(rng),exchanged:[false,false]};
 if(game==="domino")return {...common,game,board:startDomino(rng)};
 return {...common,game,table:startTranca(rng)};
}
function apply(s:HumanTableState,seatNumber:number,a:HumanTableAction):HumanTableState{
 if(seatNumber!==0&&seatNumber!==1||winner(s)!==null)return s;
 const seat=seatNumber;
 if(a.type==="forfeit")return {...s,forfeitWinner:other(seat)};
 if(s.turn!==seat)return s;
 if(s.game==="poker"&&a.type==="poker-draw"){
   const key=side(seat),old=s.hand[key],ids=new Set(a.ids);
   if(s.exchanged[seat]||ids.size!==a.ids.length||ids.size>5||!a.ids.every(id=>old.some(card=>card.id===id))||s.hand.stock.length<ids.size)return s;
   const stock=[...s.hand.stock],cards=old.map(card=>ids.has(card.id)?stock.shift()!:card);
   const hand={...s.hand,[key]:cards,stock},exchanged:[boolean,boolean]=[...s.exchanged];
   exchanged[seat]=true;
   if(exchanged.every(Boolean))hand.winner=comparePoker(hand.player,hand.cpu);
   return {...s,hand,exchanged,turn:other(seat)};
 }
 if(s.game==="domino"&&(a.type==="domino-place"||a.type==="domino-draw"||a.type==="domino-pass")){
   // Reorient the existing pure rule engine to the acting human seat. Never
   // call the computer strategy; a deferred turn is handed to the other client.
   const original=s.board,oriented=seat===0?original:{...original,player:original.cpu,cpu:original.player};
   const action=a.type==="domino-place"?{type:"place" as const,id:a.id,side:a.side}:a.type==="domino-draw"?{type:"draw" as const}:{type:"pass" as const};
   const next=dominoAction(oriented,action,true);
   if(next===oriented)return s;
   const board=seat===0?{...next,cpuPending:false}:{...next,player:next.cpu,cpu:next.player,winner:flipWinner(next.winner),cpuPending:false};
   return {...s,board,turn:next.cpuPending?other(seat):seat};
 }
 if(s.game==="tranca"){
   const action=a.type==="tranca-draw"?{type:"draw" as const}:a.type==="tranca-pile"?{type:"pile" as const,ids:a.ids,target:a.target}:a.type==="tranca-meld"?{type:"meld" as const,ids:a.ids,target:a.target}:a.type==="tranca-discard"?{type:"discard" as const,id:a.id}:null;
   if(!action)return s;
   const next=trancaAction(s.table,action,true,side(seat),true);
   if(next===s.table)return s;
   return {...s,table:next.phase==="cpu"?{...next,phase:"draw",note:"Próximo jogador."}:next,turn:next.phase==="cpu"?other(seat):seat};
 }
 return s;
}
function seatPublic(seat:TrancaSeat,ended:boolean,wentOut:boolean){
 // Only exposed cards, counts and aggregate score, not the reserve or hand.
 return {melds:seat.melds,redThrees:seat.redThrees,handCount:seat.hand.length,deadCount:seat.dead.length,score:trancaScore(seat,ended&&wentOut)};
}
function project(s:HumanTableState,seatNumber:number){
 const self:Seat=seatNumber===0?0:1,opponent=other(self),key=side(self),rival=side(opponent),won=winner(s);
 const common={turn:won===null?s.turn:null,winner:won,forfeited:s.forfeitWinner!==null};
 if(s.game==="poker"){
   const hand=s.hand[key],revealed=s.hand.winner!==null;
   return {...common,game:s.game,hand,opponentCount:s.hand[rival].length,opponentHand:revealed?s.hand[rival]:null,stockCount:s.hand.stock.length,handRank:pokerScore(hand)[0],opponentRank:revealed?pokerScore(s.hand[rival])[0]:null,exchanged:[...s.exchanged]};
 }
 if(s.game==="domino"){
   const hand=s.board[key];
   return {...common,game:s.game,hand,opponentCount:s.board[rival].length,stockCount:s.board.stock.length,chain:s.board.chain,hasMove:hand.some(tile=>dominoSides(tile,s.board.chain).length)};
 }
 const me=s.table[key],them=s.table[rival],ended=s.table.phase==="finished",top=s.table.discard.at(-1)??null;
 return {...common,game:s.game,hand:me.hand,me:seatPublic(me,ended,s.table.wentOut===key),opponent:seatPublic(them,ended,s.table.wentOut===rival),
  stockCount:s.table.stock.length,discardCount:s.table.discard.length,top,phase:s.table.phase==="cpu"?"draw" as const:s.table.phase,
  pileLocked:!top||blackThree(top)||top.rank===3};
}
export type HumanTableView=ReturnType<typeof project>;
function computer(s:HumanTableState):HumanTableState{
 if(s.turn!==1||winner(s)!==null)return s;
 if(s.game==="domino")return {...s,turn:0,board:advanceDominoCpu({...s.board,cpuPending:true})};
 if(s.game==="tranca")return {...s,turn:0,table:advanceTrancaCpu({...s.table,phase:"cpu"})};
 const cards=s.hand.cpu,score=pokerScore(cards),counts=new Map<number,number>();
 for(const c of cards)counts.set(c.rank,(counts.get(c.rank)??0)+1);
 const keep=cards.find(c=>c.rank===score[1]);
 const ids=score[0]>=4?[]:cards.filter(c=>(counts.get(c.rank)??0)===1&&(score[0]!==0||c.id!==keep?.id)).map(c=>c.id);
 return apply(s,1,{type:"poker-draw",ids});
}
export function humanTableRules(game:HumanTableGame,rng:RNG=randomInt):MultiplayerRules<HumanTableState,HumanTableAction,HumanTableView>{
 return {game,minPlayers:2,maxPlayers:2,initial:()=>init(game,rng),apply,finished:s=>winner(s)!==null,project,computer};
}
