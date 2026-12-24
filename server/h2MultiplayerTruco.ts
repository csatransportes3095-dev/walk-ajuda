// Two human seats, using the same proven point rules as individual Truco.
// "player" and "cpu" are internal seat keys only; no computer moves are invoked.
import {createTrucoMatch,advanceTrucoCpu,playMatchCard,offerRaise,acceptRaise,runTruco,nextTrucoHand,nextRaise,matchWinner,type Side,type TrucoMatch} from "../shared/h2TrucoMatch";
import {randomInt,type RNG,type TrucoVariant} from "../shared/h2PracticeGames";
import type {MultiplayerRules} from "./h2MultiplayerRoom";

export type HumanTrucoAction={type:"card";cardId:string}|{type:"raise"|"accept"|"run"|"next"|"forfeit"};
const sideFor=(seat:number):Side=>seat===0?"player":"cpu";
const seatFor=(side:Side|null)=>side===null?null:side==="player"?0:1;
function view(s:TrucoMatch,seat:number){
  const side=sideFor(seat),opponent=side==="player"?"cpu":"player";
  const ended=!!s.hand.winner;
  return {round:s.round,score:[...s.score],value:s.value,
    turn:ended?null:seatFor(s.offer?(s.offer.by==="player"?"cpu":"player"):s.turn),
    offer:s.offer?{seat:seatFor(s.offer.by),value:s.offer.value}:null,
    hand:[...s.hand[side]],opponentCount:s.hand[opponent].length,
    vira:s.hand.vira,played:[s.playerCard,s.cpuCard],last:s.hand.last,
    tricks:s.hand.tricks.map(t=>t==="tie"?"tie":seatFor(t)),
    handWinner:s.hand.winner==="tie"?"tie":seatFor(s.hand.winner),
    winner:seatFor(matchWinner(s)),canRaise:nextRaise(s,side),canNext:ended&&!matchWinner(s)};
}
export function humanTrucoRules(game:TrucoVariant,rng:RNG=randomInt):MultiplayerRules<TrucoMatch,HumanTrucoAction,ReturnType<typeof view>>{
  return {game,minPlayers:2,maxPlayers:2,
    initial:()=>createTrucoMatch(game,[0,0],1,rng),
    finished:s=>matchWinner(s)!==null,
    computer:s=>advanceTrucoCpu(s,rng),
    project:view,
    apply:(s,seat,action)=>{
      const side=sideFor(seat);
      switch(action.type){
        case "card":return playMatchCard(s,side,action.cardId);
        case "raise":return offerRaise(s,side);
        case "accept":return acceptRaise(s,side);
        case "run":return runTruco(s,side);
        case "next":return nextTrucoHand(s,rng);
        case "forfeit":{
          if(matchWinner(s))return s;
          const other=side==="player"?"cpu":"player";
          const score:[number,number]=[...s.score];score[side==="player"?1:0]=12;
          return {...s,score,offer:null,hand:{...s.hand,winner:other},reason:"Partida encerrada por desistência ou prazo."};
        }
        default:return s;
      }
    }};
}
