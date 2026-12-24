// Free shared prediction rounds. The solo wallet/paytable is deliberately not
// used here: one random result, two human decisions, no stakes or payouts.
import {spinWheel,rouletteColor,randomInt,type RNG} from "../shared/h2PracticeGames";
import {ANIMALS,type Animal} from "../shared/jacareDaily";
import type {MultiplayerRules} from "./h2MultiplayerRoom";

export type SharedDrawGame="roulette"|"jacare";
export type DrawColor="red"|"black"|"green";
export type Prediction=DrawColor|Animal;
type Seat=0|1;
type Winner=Seat|"tie"|null;
export type SharedDrawAction={type:"predict";choice:Prediction}|{type:"forfeit"};
type DrawResult={game:"roulette";number:number;color:DrawColor}|{game:"jacare";board:Animal[][];symbol:Animal};
export type SharedDrawState={game:SharedDrawGame;turn:Seat|null;choices:[Prediction|null,Prediction|null];result:DrawResult|null;winner:Winner;forfeited:boolean};
function draw(game:SharedDrawGame,rng:RNG):DrawResult{
 if(game==="roulette"){const number=spinWheel(rng);return {game,number,color:rouletteColor(number)};}
 // Independent free prediction variant, not the original funded paytable.
 // Column 2, row 2 is the single marked prediction cell (1-based).
 const board=Array.from({length:4},()=>Array.from({length:3},()=>{
   const i=rng(ANIMALS.length);
   if(!Number.isInteger(i)||i<0||i>=ANIMALS.length)throw Error("invalid_random");
   return ANIMALS[i];
 }));
 return {game,board,symbol:board[1][1]};
}
function apply(s:SharedDrawState,seatNumber:number,action:SharedDrawAction,rng:RNG):SharedDrawState{
 if((seatNumber!==0&&seatNumber!==1)||s.winner!==null||s.turn===null)return s;
 const seat=seatNumber;
 if(action.type==="forfeit")return {...s,winner:seat===0?1:0,turn:null,forfeited:true};
 if(action.type!=="predict"||s.turn!==seat||s.choices[seat]!==null)return s;
 const valid=s.game==="roulette"?["red","black","green"].includes(action.choice):ANIMALS.some(a=>a===action.choice);
 if(!valid)return s;
 const choices:[Prediction|null,Prediction|null]=[...s.choices];choices[seat]=action.choice;
 if(choices.some(c=>c===null))return {...s,choices,turn:seat===0?1:0};
 const result=draw(s.game,rng),answer=result.game==="roulette"?result.color:result.symbol;
 const a=choices[0]===answer,b=choices[1]===answer;
 return {...s,choices,result,turn:null,winner:a===b?"tie":a?0:1};
}
function project(s:SharedDrawState,seat:number){
 const self=seat===0?0:1,opponent=1-self;
 return {game:s.game,turn:s.turn,ownChoice:s.choices[self],opponentReady:s.choices[opponent]!==null,
   opponentChoice:s.result!==null?s.choices[opponent]:null,result:s.result,winner:s.winner,forfeited:s.forfeited};
}
export type SharedDrawView=ReturnType<typeof project>;
export function sharedDrawRules(game:SharedDrawGame,rng:RNG=randomInt):MultiplayerRules<SharedDrawState,SharedDrawAction,SharedDrawView>{
 return {game,minPlayers:2,maxPlayers:2,
   initial:()=>({game,turn:0,choices:[null,null],result:null,winner:null,forfeited:false}),
   apply:(s,seat,action)=>apply(s,seat,action,rng),finished:s=>s.winner!==null,project};
}

/** The solo wheel uses the same 37 equally likely numbers. No fake human
 *  opponent, and no client-provided result or payout. */
export function soloRouletteRules(rng:RNG=randomInt):MultiplayerRules<SharedDrawState,SharedDrawAction,SharedDrawView>{
 return {game:"roulette",minPlayers:2,maxPlayers:2,
  initial:()=>({game:"roulette",turn:0,choices:[null,null],result:null,winner:null,forfeited:false}),
  apply:(s,seat,a)=>{
   if(seat!==0||s.turn!==0||s.winner!==null)return s;
   if(a.type==="forfeit")return {...s,winner:1,turn:null,forfeited:true};
   if(a.type!=="predict"||!["red","black","green"].includes(a.choice))return s;
   const result=draw("roulette",rng);
   if(result.game!=="roulette")throw Error("invalid_roulette");
   return {...s,choices:[a.choice,null],result,winner:result.color===a.choice?0:1,turn:null};
  },finished:s=>s.winner!==null,project,
  soloWinMultiplier:s=>s.choices[0]==="green"?36:2};
}
