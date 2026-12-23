import {deck,shuffle,randomInt,type Card,type RNG,type TrickResult} from "./h2PracticeGames";

// Tranca practice variant: two players, two decks, 11 cards and 11-card
// reserves ("mortos"), black threes lock the discard pile, red threes
// are exposed. All scoring is local and has no relation to the H2 wallet.
export type Meld={id:number;cards:Card[]};
export type TrancaSeat={hand:Card[];melds:Meld[];redThrees:Card[];dead:Card[];tookDead:boolean};
export type TrancaState={player:TrancaSeat;cpu:TrancaSeat;stock:Card[];discard:Card[];phase:"draw"|"play"|"cpu"|"finished";winner:TrickResult|null;wentOut:"player"|"cpu"|null;note:string;nextMeld:number};
export const redThree=(c:Card)=>c.rank===3&&(c.suit==="hearts"||c.suit==="diamonds");
export const blackThree=(c:Card)=>c.rank===3&&!redThree(c);
export function validMeld(cards:readonly Card[]):boolean{
 if(cards.length<3||cards.some(c=>c.rank===3)||new Set(cards.map(c=>c.id)).size!==cards.length)return false;
 const wild=cards.filter(c=>c.rank===2).length;
 const natural=cards.filter(c=>c.rank!==2);
 if(wild>1||natural.length<2)return false;
 if(natural.every(c=>c.rank===natural[0].rank))return true;
 if(!natural.every(c=>c.suit===natural[0].suit)||new Set(natural.map(c=>c.rank)).size!==natural.length)return false;
 const ranks=natural.map(c=>c.rank).sort((a,b)=>a-b);
 // A high; sequences cannot use threes. One two may fill one gap.
 if(cards.length>11)return false;
 for(let start=4;start+cards.length-1<=14;start++){
   if(ranks.every(r=>r>=start&&r<start+cards.length))return true;
 }
 return false;
}
const isFinished=(state:TrancaState)=>state.phase==="finished";
export const canastra=(seat:TrancaSeat)=>seat.melds.some(m=>m.cards.length>=7);
export function trancaScore(seat:TrancaSeat,wentOut:boolean):number{
 const meldPoints=seat.melds.reduce((sum,m)=>sum+m.cards.length*10+(m.cards.length>=7?(m.cards.some(c=>c.rank===2)?100:200):0),0);
 return meldPoints+seat.redThrees.length*(canastra(seat)?100:-100)-seat.hand.length*10+(wentOut?100:0)-(seat.tookDead?0:100);
}
function finish(s:TrancaState,who:"player"|"cpu"|null,note:string){
 s.phase="finished";s.wentOut=who;
 const a=trancaScore(s.player,who==="player"),b=trancaScore(s.cpu,who==="cpu");
 s.winner=a===b?"tie":a>b?"player":"cpu";s.note=note;return s;
}
function stockCard(s:TrancaState){
 if(!s.stock.length){for(const seat of [s.player,s.cpu]){if(seat.dead.length){s.stock=seat.dead;seat.dead=[];break;}}}
 return s.stock.shift();
}
function revealRed(s:TrancaState,seat:TrancaSeat){
 const red=seat.hand.filter(redThree);
 seat.hand=seat.hand.filter(c=>!redThree(c));
 for(const card of red){seat.redThrees.push(card);const next=stockCard(s);if(next)seat.hand.push(next);}
 if(seat.hand.some(redThree))revealRed(s,seat);
}
function afterEmpty(s:TrancaState,who:"player"|"cpu"){
 const seat=s[who];if(seat.hand.length)return;
 if(seat.dead.length&&!seat.tookDead){seat.hand=seat.dead;seat.dead=[];seat.tookDead=true;revealRed(s,seat);}
 if(!seat.hand.length)finish(s,who,"Batida: mão encerrada. Confira a pontuação.");
}
export function startTranca(rng:RNG=randomInt):TrancaState{
 const d=shuffle(deck(2),rng);
 const seat=(hand:Card[],dead:Card[]):TrancaSeat=>({hand,dead,tookDead:false,melds:[],redThrees:[]});
 const s:TrancaState={player:seat(d.slice(0,11),d.slice(22,33)),cpu:seat(d.slice(11,22),d.slice(33,44)),stock:d.slice(44),discard:[],phase:"draw",winner:null,wentOut:null,note:"Compre uma carta do monte para começar.",nextMeld:1};
 revealRed(s,s.player);revealRed(s,s.cpu);
 const first=s.stock.findIndex(c=>c.rank!==3);
 if(first>=0)s.discard.push(s.stock.splice(first,1)[0]);
 return s;
}
function chosen(seat:TrancaSeat,ids:readonly string[]){
 const unique=new Set(ids),cards=seat.hand.filter(c=>unique.has(c.id));
 return unique.size===ids.length&&cards.length===ids.length?cards:null;
}
function meldAllowed(seat:TrancaSeat,cards:Card[],target:Meld|undefined,top?:Card,extraCards=0){
 const next=[...(target?.cards??[]),...cards,...(top?[top]:[])];
 return validMeld(next)&&(seat.hand.length-cards.length+extraCards>=2||seat.dead.length>0||canastra(seat)||next.length>=7);
}
function lower(s:TrancaState,who:"player"|"cpu",cards:Card[],target:Meld|undefined,top?:Card){
 const seat=s[who],next=[...(target?.cards??[]),...cards,...(top?[top]:[])];
 seat.hand=seat.hand.filter(c=>!cards.some(x=>x.id===c.id));
 if(target)target.cards=next;
 else seat.melds.push({id:s.nextMeld++,cards:next});
}
function autoMeld(s:TrancaState,who:"cpu"){
 const seat=s[who];
 for(let round=0;round<52&&seat.hand.length&&!isFinished(s);round++){
  let moved=false;
  for(const target of seat.melds){
   const card=seat.hand.find(c=>meldAllowed(seat,[c],target));
   if(card){lower(s,who,[card],target);moved=true;break;}
  }
  if(!moved){
   const h=seat.hand;
   outer:for(let i=0;i<h.length-2;i++)for(let j=i+1;j<h.length-1;j++)for(let k=j+1;k<h.length;k++){
    const cards=[h[i],h[j],h[k]];
    if(meldAllowed(seat,cards,undefined)){lower(s,who,cards,undefined);moved=true;break outer;}
   }
  }
  if(!moved)return;afterEmpty(s,who);
 }
}
function cpuTurn(s:TrancaState){
 const card=stockCard(s);if(!card)return finish(s,null,"Monte esgotado. Pontuação final.");
 s.cpu.hand.push(card);revealRed(s,s.cpu);autoMeld(s,"cpu");if(isFinished(s))return s;
 if(s.cpu.hand.length>1||s.cpu.dead.length||canastra(s.cpu)){
  const discard=s.cpu.hand.find(blackThree)??s.cpu.hand.find(c=>c.rank!==2)??s.cpu.hand[0];
  if(discard){s.cpu.hand=s.cpu.hand.filter(c=>c.id!==discard.id);s.discard.push(discard);afterEmpty(s,"cpu");}
 }
 if(!isFinished(s)){s.phase="draw";s.note="Computador encerrou a vez. Compre do monte ou do lixo.";}
 return s;
}
export type TrancaAction={type:"draw"}|{type:"pile"|"meld";ids:string[];target?:number}|{type:"discard";id:string};
export function advanceTrancaCpu(state:TrancaState):TrancaState{
 return state.phase==="cpu"?cpuTurn(structuredClone(state)):state;
}
export function trancaAction(state:TrancaState,action:TrancaAction,deferCpu=false,who:"player"|"cpu"="player",strict=false):TrancaState{
 if(state.phase==="finished"||state.phase==="cpu")return state;
 const s=structuredClone(state),seat=s[who];
 const fail=(note:string)=>strict?state:{...state,note};
 if(action.type==="draw"){
  if(s.phase!=="draw")return fail("Você já comprou nesta vez.");
  const card=stockCard(s);if(!card)return finish(s,null,"Monte esgotado. Pontuação final.");
  seat.hand.push(card);revealRed(s,seat);s.phase="play";s.note="Baixe jogos válidos ou descarte uma carta.";return s;
 }
 if(action.type==="pile"||action.type==="meld"){
  const pile=action.type==="pile";if(s.phase!==(pile?"draw":"play"))return fail(pile?"Compre o lixo antes de jogar.":"Compre uma carta antes de baixar.");
  const cards=chosen(seat,action.ids);
  const target=action.target===undefined?undefined:seat.melds.find(m=>m.id===action.target);
  if(action.target!==undefined&&!target)return fail("Jogo selecionado não existe.");
  const top=pile?s.discard.at(-1):undefined;
  if(pile&&(!top||top.rank===3))return fail("Lixo indisponível ou trancado por um três.");
  if(!cards||(!pile&&!cards.length)||!meldAllowed(seat,cards,target,top,pile?s.discard.length-1:0))return fail("Selecione uma trinca ou sequência válida; no máximo um curinga. Para bater, forme uma canastra.");
  if(pile){s.discard.pop();seat.hand.push(...s.discard);s.discard=[];s.phase="play";}
  lower(s,who,cards,target,top);revealRed(s,seat);afterEmpty(s,who);
  if(!isFinished(s))s.note="Jogo baixado. Continue ou descarte uma carta.";return s;
 }
 if(action.type==="discard"){
  if(s.phase!=="play")return fail("Compre antes de descartar.");
  const card=seat.hand.find(c=>c.id===action.id);if(!card)return fail("Selecione uma carta.");
  if(seat.hand.length===1&&!seat.dead.length&&!canastra(seat))return fail("Você precisa de uma canastra antes de bater.");
  seat.hand=seat.hand.filter(c=>c.id!==card.id);s.discard.push(card);afterEmpty(s,who);
  if(isFinished(s))return s;
  if(deferCpu||strict){s.phase="cpu";s.note=strict?"Próximo jogador.":"Computador está jogando.";return s;}
  return cpuTurn(s);
 }
 return state;
}
