// Pure, local practice rules. No shared wallet or external service.
export type Suit="clubs"|"hearts"|"spades"|"diamonds";
export type Card={id:string;rank:number;suit:Suit};
export type RNG=(max:number)=>number;
const SUITS:Suit[]=["clubs","hearts","spades","diamonds"];
export const randomInt:RNG=(max)=>{
 if(!Number.isSafeInteger(max)||max<1||max>0x100000000)throw Error("Invalid random range");
 const ceiling=Math.floor(0x100000000/max)*max,buffer=new Uint32Array(1);
 do{globalThis.crypto.getRandomValues(buffer);}while(buffer[0]>=ceiling);
 return buffer[0]%max;
};
export function shuffle<T>(items:readonly T[],rng:RNG=randomInt):T[]{
 const out=[...items];for(let i=out.length-1;i>0;i--){const j=rng(i+1);if(!Number.isInteger(j)||j<0||j>i)throw Error("Invalid RNG");[out[i],out[j]]=[out[j],out[i]];}return out;
}
export function deck(copies=1,ranks=Array.from({length:13},(_,i)=>i+2)):Card[]{
 return Array.from({length:copies},(_,copy)=>SUITS.flatMap(suit=>ranks.map(rank=>({id:copy+"-"+suit+"-"+rank,suit,rank})))).flat();
}
export const rankLabel=(rank:number)=>(({11:"J",12:"Q",13:"K",14:"A"} as Record<number,string>)[rank]??String(rank));
export const suitLabel:Record<Suit,string>={clubs:"♣",diamonds:"♦",hearts:"♥",spades:"♠"};
export const cardLabel=(c:Card)=>rankLabel(c.rank)+suitLabel[c.suit];

// Truco: individual practice of three-trick hands. No challenges/iron hands.
export type TrucoVariant="truco-paulista"|"truco-mineiro";
export const TRUCO_RANKS=[4,5,6,7,12,11,13,14,2,3];
export function trucoStrength(c:Card,variant:TrucoVariant,vira:Card|null):number{
 if(variant==="truco-paulista"&&vira&&c.rank===TRUCO_RANKS[(TRUCO_RANKS.indexOf(vira.rank)+1)%10]){
  return 10+["diamonds","spades","hearts","clubs"].indexOf(c.suit);
 }
 if(variant==="truco-mineiro"){
  const fixed=["7-diamonds","14-spades","7-hearts","4-clubs"].indexOf(c.rank+"-"+c.suit);
  if(fixed>=0)return 10+fixed;
 }
 return TRUCO_RANKS.indexOf(c.rank);
}
export type TrickResult="player"|"cpu"|"tie";
export function trucoWinner(tricks:readonly TrickResult[]):TrickResult|null{
 const p=tricks.filter(x=>x==="player").length,c=tricks.filter(x=>x==="cpu").length;
 if(p>=2)return "player";if(c>=2)return "cpu";
 if(tricks.length===2&&tricks.includes("tie")&&(p+c===1))return p?"player":"cpu";
 if(tricks.length<3)return null;
 if(p!==c)return p>c?"player":"cpu";
 return tricks.find(x=>x!=="tie")??"tie";
}
export type TrucoHand={player:Card[];cpu:Card[];vira:Card|null;tricks:TrickResult[];last:[Card,Card]|null;winner:TrickResult|null};
export function startTruco(variant:TrucoVariant,rng:RNG=randomInt):TrucoHand{
 const cards=shuffle(deck(1,TRUCO_RANKS),rng);
 return {player:cards.slice(0,3),cpu:cards.slice(3,6),vira:variant==="truco-paulista"?cards[6]:null,tricks:[],last:null,winner:null};
}
export function playTruco(hand:TrucoHand,id:string,variant:TrucoVariant,rng:RNG=randomInt):TrucoHand{
 if(hand.winner||!hand.cpu.length)return hand;
 const chosen=hand.player.find(c=>c.id===id);if(!chosen)return hand;
 const rival=hand.cpu[rng(hand.cpu.length)]; // opponent chooses without seeing the player's selection
 const a=trucoStrength(chosen,variant,hand.vira),b=trucoStrength(rival,variant,hand.vira);
 const tricks:TrickResult[]=[...hand.tricks,a===b?"tie":a>b?"player":"cpu"];
 return {...hand,player:hand.player.filter(c=>c.id!==id),cpu:hand.cpu.filter(c=>c.id!==rival.id),tricks,last:[chosen,rival],winner:trucoWinner(tricks)};
}

// Five-card draw: exact five-card comparison including the ace-low straight.
export const POKER_HANDS=["Carta alta","Um par","Dois pares","Trinca","Sequência","Flush","Full house","Quadra","Straight flush"] as const;
export function pokerScore(cards:readonly Card[]):number[]{
 if(cards.length!==5)throw Error("Five cards required");
 const ranks=cards.map(c=>c.rank).sort((a,b)=>b-a),flush=cards.every(c=>c.suit===cards[0].suit);
 const counts=new Map<number,number>();for(const r of ranks)counts.set(r,(counts.get(r)??0)+1);
 const groups=[...counts.entries()].sort((a,b)=>b[1]-a[1]||b[0]-a[0]);
 const straight=counts.size===5?(ranks[0]-ranks[4]===4?ranks[0]:ranks.join(",")==="14,5,4,3,2"?5:0):0;
 if(flush&&straight)return [8,straight];if(groups[0][1]===4)return [7,groups[0][0],groups[1][0]];
 if(groups[0][1]===3&&groups[1][1]===2)return [6,groups[0][0],groups[1][0]];
 if(flush)return [5,...ranks];if(straight)return [4,straight];
 if(groups[0][1]===3)return [3,...groups.map(g=>g[0])];
 if(groups[0][1]===2&&groups[1][1]===2)return [2,...groups.map(g=>g[0])];
 if(groups[0][1]===2)return [1,...groups.map(g=>g[0])];return [0,...ranks];
}
export function comparePoker(a:readonly Card[],b:readonly Card[]):TrickResult{
 const x=pokerScore(a),y=pokerScore(b);for(let i=0;i<Math.max(x.length,y.length);i++){const d=(x[i]??0)-(y[i]??0);if(d)return d>0?"player":"cpu";}return "tie";
}
export type PokerHand={player:Card[];cpu:Card[];stock:Card[];winner:TrickResult|null};
export function startPoker(rng:RNG=randomInt):PokerHand{
 const d=shuffle(deck(),rng);return {player:d.slice(0,5),cpu:d.slice(5,10),stock:d.slice(10),winner:null};
}
export function drawPoker(hand:PokerHand,selected:readonly string[]):PokerHand{
 if(hand.winner)return hand;
 const stock=[...hand.stock],player=hand.player.map(c=>selected.includes(c.id)?stock.shift()!:c);
 const score=pokerScore(hand.cpu),count=new Map<number,number>();
 for(const c of hand.cpu)count.set(c.rank,(count.get(c.rank)??0)+1);
 const cpu=score[0]>=4?hand.cpu:hand.cpu.map((c,i)=>(count.get(c.rank)??0)>1||(!score[0]&&i===hand.cpu.findIndex(x=>x.rank===score[1]))?c:stock.shift()!);
 return {player,cpu,stock,winner:comparePoker(player,cpu)};
}

// Double-six draw dominoes, oriented chain, legal moves and blocked-hand scoring.
export type Tile={id:string;a:number;b:number};
export type DominoState={player:Tile[];cpu:Tile[];stock:Tile[];chain:Tile[];passed:boolean;winner:TrickResult|null;note:string;cpuPending?:boolean};
export function dominoSet():Tile[]{
 const tiles:Tile[]=[];for(let a=0;a<=6;a++)for(let b=a;b<=6;b++)tiles.push({id:a+"-"+b,a,b});return tiles;
}
export function dominoSides(tile:Tile,chain:readonly Tile[]):("left"|"right")[]{
 if(!chain.length)return ["right"];
 const left=chain[0].a,right=chain[chain.length-1].b;
 return [...(tile.a===left||tile.b===left?["left" as const]:[]),...(tile.a===right||tile.b===right?["right" as const]:[])];
}
/** Tap a playable tile: auto-place if exactly one end is legal. */
export function dominoTap(tile:Tile,chain:readonly Tile[]):"left"|"right"|"choose"|null{
 const sides=dominoSides(tile,chain);
 return sides.length===1?sides[0]:sides.length===2?"choose":null;
}
function placeTile(tile:Tile,chain:Tile[],side:"left"|"right"){
 if(!dominoSides(tile,chain).includes(side))throw Error("Illegal tile");
 if(!chain.length){chain.push(tile);return;}
 const flip={...tile,a:tile.b,b:tile.a};
 if(side==="left")chain.unshift(tile.b===chain[0].a?tile:flip);
 else chain.push(tile.a===chain[chain.length-1].b?tile:flip);
}
export function startDomino(rng:RNG=randomInt):DominoState{
 const d=shuffle(dominoSet(),rng);return {player:d.slice(0,7),cpu:d.slice(7,14),stock:d.slice(14),chain:[],passed:false,winner:null,note:"Escolha a primeira peça."};
}
const pips=(tiles:readonly Tile[])=>tiles.reduce((sum,t)=>sum+t.a+t.b,0);
function dominoCpu(state:DominoState){
 let tile=state.cpu.find(t=>dominoSides(t,state.chain).length);
 while(!tile&&state.stock.length){state.cpu.push(state.stock.shift()!);tile=state.cpu.find(t=>dominoSides(t,state.chain).length);}
 if(tile){placeTile(tile,state.chain,dominoSides(tile,state.chain)[0]);state.cpu=state.cpu.filter(t=>t.id!==tile!.id);state.passed=false;state.note="Computador jogou. Sua vez.";if(!state.cpu.length){state.winner="cpu";state.note="Computador terminou as peças.";}}
 else if(state.passed){const a=pips(state.player),b=pips(state.cpu);state.winner=a===b?"tie":a<b?"player":"cpu";state.note="Jogo fechado: vence quem tem menos pontos nas peças.";}
 else{state.passed=true;state.note="Computador passou. Sua vez.";}
 return state;
}
export function advanceDominoCpu(state:DominoState):DominoState{
 if(!state.cpuPending||state.winner)return state;
 return dominoCpu({...structuredClone(state),cpuPending:false});
}
function nextDominoTurn(state:DominoState,deferCpu:boolean){
 if(!deferCpu)return dominoCpu(state);
 return {...state,cpuPending:true,note:"Computador está jogando."};
}
export function dominoAction(state:DominoState,action:{type:"place";id:string;side:"left"|"right"}|{type:"draw"}|{type:"pass"},deferCpu=false):DominoState{
 if(state.winner||state.cpuPending)return state;
 const s=structuredClone(state),hasMove=s.player.some(t=>dominoSides(t,s.chain).length);
 if(action.type==="draw"){if(hasMove||!s.stock.length)return state;s.player.push(s.stock.shift()!);s.note="Peça comprada.";return s;}
 if(action.type==="pass"){if(hasMove||s.stock.length)return state;if(s.passed){const a=pips(s.player),b=pips(s.cpu);s.winner=a===b?"tie":a<b?"player":"cpu";s.note="Jogo fechado.";return s;}s.passed=true;return nextDominoTurn(s,deferCpu);}
 const tile=s.player.find(t=>t.id===action.id);
 if(!tile||!dominoSides(tile,s.chain).includes(action.side))return state;
 placeTile(tile,s.chain,action.side);s.player=s.player.filter(t=>t.id!==tile.id);s.passed=false;
 if(!s.player.length){s.winner="player";s.note="Você terminou as peças." ;return s;}
 return nextDominoTurn(s,deferCpu);
}

// European wheel: equally likely 0–36. Practice predictions only; no bets.
export const WHEEL=[0,32,15,19,4,21,2,25,17,34,6,27,13,36,11,30,8,23,10,5,24,16,33,1,20,14,31,9,22,18,29,7,28,12,35,3,26] as const;
const RED=new Set([1,3,5,7,9,12,14,16,18,19,21,23,25,27,30,32,34,36]);
export function rouletteColor(n:number):"green"|"red"|"black"{if(!Number.isInteger(n)||n<0||n>36)throw Error("Invalid wheel number");return n===0?"green":RED.has(n)?"red":"black";}
export function spinWheel(rng:RNG=randomInt):number{return WHEEL[rng(WHEEL.length)];}
