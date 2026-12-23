// Local individual Truco match. All raises are match points, never credits.
import {startTruco,trucoStrength,trucoWinner,randomInt,type Card,type TrucoVariant,type TrucoHand,type RNG} from "./h2PracticeGames";
export type Side="player"|"cpu";
type Offer={by:Side;value:number};
export type TrucoMatch={
 variant:TrucoVariant;hand:TrucoHand;score:[number,number];round:number;
 value:number;lastRaise:Side|null;offer:Offer|null;lead:Side;turn:Side;
 cpuCard:Card|null;playerCard:Card|null;reason:string;
};
export const raiseLevels=(v:TrucoVariant)=>v==="truco-paulista"?[1,3,6,9,12]:[2,4,6,10,12];
export const other=(s:Side):Side=>s==="player"?"cpu":"player";
export const matchWinner=(s:TrucoMatch):Side|null=>s.score[0]>=12?"player":s.score[1]>=12?"cpu":null;
export function createTrucoMatch(variant:TrucoVariant,score:[number,number]=[0,0],round=1,rng:RNG=randomInt):TrucoMatch{
 const lead=round%2===1?"player":"cpu";
 return {variant,hand:startTruco(variant,rng),score,round,value:raiseLevels(variant)[0],lastRaise:null,offer:null,lead,turn:lead,cpuCard:null,playerCard:null,reason:""};
}
export function nextRaise(s:TrucoMatch,side:Side):number|null{
 if(s.hand.winner||matchWinner(s)||s.offer?.by===side)return null;
 if(!s.offer&&(s.turn!==side||s.lastRaise===side))return null;
 const levels=raiseLevels(s.variant);
 return levels[levels.indexOf(s.offer?.value??s.value)+1]??null;
}
export function offerRaise(s:TrucoMatch,side:Side):TrucoMatch{
 const value=nextRaise(s,side);if(value===null)return s;
 return {...s,value:s.offer?.value??s.value,offer:{by:side,value},lastRaise:s.offer?.by??s.lastRaise,reason:""};
}
function finish(s:TrucoMatch,winner:"player"|"cpu"|"tie",reason:string):TrucoMatch{
 const score:[number,number]=[...s.score];
 if(winner!=="tie"){const index=winner==="player"?0:1;score[index]=Math.min(12,score[index]+s.value);}
 return {...s,score,offer:null,hand:{...s.hand,winner},reason};
}
export function acceptRaise(s:TrucoMatch,side:Side):TrucoMatch{
 if(!s.offer||s.offer.by===side||s.hand.winner)return s;
 return {...s,value:s.offer.value,lastRaise:s.offer.by,offer:null,reason:"Pedido aceito"};
}
export function runTruco(s:TrucoMatch,side:Side):TrucoMatch{
 if(s.hand.winner||matchWinner(s)||s.offer?.by===side||(!s.offer&&s.turn!==side))return s;
 return finish(s,other(side),side==="player"?"Você correu":"Computador correu");
}
export function playMatchCard(s:TrucoMatch,side:Side,id:string):TrucoMatch{
 if(s.hand.winner||s.offer||s.turn!==side||matchWinner(s))return s;
 const card=s.hand[side].find(c=>c.id===id);if(!card)return s;
 const hand={...s.hand,[side]:s.hand[side].filter(c=>c.id!==id)};
 const next={...s,hand,playerCard:side==="player"?card:s.playerCard,cpuCard:side==="cpu"?card:s.cpuCard,reason:""};
 if(!next.playerCard||!next.cpuCard)return {...next,turn:other(side)};
 const a=trucoStrength(next.playerCard,s.variant,hand.vira),b=trucoStrength(next.cpuCard,s.variant,hand.vira);
 const result=a===b?"tie":a>b?"player":"cpu";
 const tricks=[...hand.tricks,result] as TrucoHand["tricks"];
 const winner=trucoWinner(tricks),lead=result==="tie"?s.lead:result;
 const resolved={...next,lead,turn:lead,hand:{...hand,tricks,last:[next.playerCard,next.cpuCard] as [Card,Card]},playerCard:null,cpuCard:null};
 return winner?finish(resolved,winner,"Mão encerrada"):resolved;
}
// Computer evaluates its own remaining hand, not hidden player cards.
export function advanceTrucoCpu(s:TrucoMatch,rng:RNG=randomInt):TrucoMatch{
 if(s.hand.winner||matchWinner(s))return s;
 const strength=s.hand.cpu.reduce((sum,c)=>sum+trucoStrength(c,s.variant,s.hand.vira),0)/Math.max(1,s.hand.cpu.length);
 if(s.offer?.by==="player"){
   if(nextRaise(s,"cpu")!==null&&strength>=9&&rng(4)===0)return offerRaise(s,"cpu");
   return strength<3&&rng(3)===0?runTruco(s,"cpu"):acceptRaise(s,"cpu");
 }
 if(s.offer||s.turn!=="cpu")return s;
 if(nextRaise(s,"cpu")!==null&&strength>=8&&rng(5)===0)return offerRaise(s,"cpu");
 const chosen=s.hand.cpu[rng(s.hand.cpu.length)];
 return chosen?playMatchCard(s,"cpu",chosen.id):s;
}
export function nextTrucoHand(s:TrucoMatch,rng:RNG=randomInt):TrucoMatch{
 return s.hand.winner&&!matchWinner(s)?createTrucoMatch(s.variant,s.score,s.round+1,rng):s;
}
