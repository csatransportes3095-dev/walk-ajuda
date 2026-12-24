import {describe,it,expect} from "vitest";
import {H2_GAME_IDS,normalizeGameVisibility} from "./h2GameCatalog";
import {deck,shuffle,trucoStrength,trucoWinner,startTruco,playTruco,pokerScore,comparePoker,startPoker,drawPoker,dominoSet,startDomino,dominoSides,dominoTap,dominoAction,advanceDominoCpu,WHEEL,rouletteColor,spinWheel,type RNG,type Card,type Suit} from "./h2PracticeGames";
import {startTranca,trancaAction,advanceTrancaCpu,validMeld,trancaScore,redThree,blackThree,type TrancaState} from "./h2Tranca";
const card=(rank:number,suit:Suit,copy=0):Card=>({rank,suit,id:copy+"-"+suit+"-"+rank});
function rng(seed:number):RNG{return max=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%max;};}
describe("H2 catalog",()=>{
 it("preserves existing visibility and accepts all eight individual games",()=>{
  expect(normalizeGameVisibility(undefined)).toEqual(["jacare","blackjack"]);
  expect(normalizeGameVisibility("both")).toEqual(["jacare","blackjack"]);
  expect(normalizeGameVisibility("jacare")).toEqual(["jacare"]);
  expect(normalizeGameVisibility("none")).toEqual([]);
  expect(normalizeGameVisibility(null)).toEqual([]);
  expect(normalizeGameVisibility(JSON.stringify([...H2_GAME_IDS].reverse()))).toEqual([...H2_GAME_IDS]);
  expect(normalizeGameVisibility('["poker","poker"]')).toEqual(["poker"]);
  expect(normalizeGameVisibility('["poker","unknown"]')).toEqual([]);
  expect(normalizeGameVisibility("invalid")).toEqual([]);
 });
});
describe("Cards and Truco",()=>{
 it("makes unique decks and does not mutate the input on shuffle",()=>{
  const d=deck(2);expect(d).toHaveLength(104);expect(new Set(d.map(c=>c.id)).size).toBe(104);
  const out=shuffle(d,rng(21));expect(out).toHaveLength(104);expect(out).not.toEqual(d);expect(d[0]).toEqual(card(2,"clubs"));
 });
 it("Paulista uses the rank after the vira, wrapping from three to four",()=>{
  const vira=card(3,"clubs");
  expect(trucoStrength(card(4,"clubs"),"truco-paulista",vira)).toBeGreaterThan(trucoStrength(card(4,"hearts"),"truco-paulista",vira));
  expect(trucoStrength(card(4,"diamonds"),"truco-paulista",vira)).toBeGreaterThan(trucoStrength(card(3,"hearts"),"truco-paulista",vira));
  expect(trucoStrength(card(12,"clubs"),"truco-paulista",card(7,"spades"))).toBe(13);
 });
 it("Mineiro uses fixed zap, copeta, espadilha and ouros",()=>{
  expect([card(4,"clubs"),card(7,"hearts"),card(14,"spades"),card(7,"diamonds"),card(3,"clubs")].map(c=>trucoStrength(c,"truco-mineiro",null))).toEqual([13,12,11,10,9]);
  expect(trucoStrength(card(7,"spades"),"truco-mineiro",null)).toBe(3);
 });
 it("resolves tie and early hand cases",()=>{
  expect(trucoWinner(["tie","cpu"])).toBe("cpu");
  expect(trucoWinner(["player","tie"])).toBe("player");
  expect(trucoWinner(["player","cpu"])).toBeNull();
  expect(trucoWinner(["player","cpu","tie"])).toBe("player");
  expect(trucoWinner(["tie","tie","tie"])).toBe("tie");
 });
 for(const variant of ["truco-paulista","truco-mineiro"] as const){
  it("finishes complete individual practice hands in "+variant,()=>{
   for(let i=1;i<=20;i++){
    const random=rng(i);let h=startTruco(variant,random);
    expect(h.player.length+h.cpu.length).toBe(6);
    expect(h.vira!==null).toBe(variant==="truco-paulista");
    const ids=[...h.player,...h.cpu,...(h.vira?[h.vira]:[])].map(c=>c.id);expect(new Set(ids).size).toBe(ids.length);
    expect(playTruco(h,"missing",variant,random)).toBe(h);
    for(let n=0;n<3&&!h.winner;n++)h=playTruco(h,h.player[0].id,variant,random);
    expect(h.winner).not.toBeNull();
    expect(playTruco(h,h.player[0]?.id??"",variant,random)).toBe(h);
   }
  });
 }
});
describe("Five-card draw",()=>{
 it("recognizes straight flush, four of a kind, full house, and flush",()=>{
  expect(pokerScore([2,3,4,5,6].map(n=>card(n,"clubs")))).toEqual([8,6]);
  expect(pokerScore([card(9,"clubs"),card(9,"hearts"),card(9,"spades"),card(9,"diamonds"),card(14,"clubs")])).toEqual([7,9,14]);
  expect(pokerScore([card(9,"clubs"),card(9,"hearts"),card(9,"spades"),card(8,"diamonds"),card(8,"clubs")])).toEqual([6,9,8]);
  expect(pokerScore([2,5,8,10,14].map(n=>card(n,"clubs")))).toEqual([5,14,10,8,5,2]);
 });
 it("recognizes ace-low straight and compares kickers",()=>{
  expect(pokerScore([card(14,"clubs"),card(2,"hearts"),card(3,"spades"),card(4,"diamonds"),card(5,"clubs")])).toEqual([4,5]);
  const a=[card(9,"clubs"),card(9,"hearts"),card(14,"spades"),card(7,"diamonds"),card(2,"clubs")];
  const b=[card(9,"spades"),card(9,"diamonds"),card(13,"spades"),card(7,"hearts"),card(2,"spades")];
  expect(comparePoker(a,b)).toBe("player");expect(comparePoker(a,a)).toBe("tie");
 });
 it("exchanges chosen cards without duplicates or replaying settlement",()=>{
  for(let seed=1;seed<=20;seed++){
   const h=startPoker(rng(seed)),next=drawPoker(h,h.player.slice(0,3).map(c=>c.id));
   expect(next.player).toHaveLength(5);expect(next.cpu).toHaveLength(5);
   expect(next.player.slice(3)).toEqual(h.player.slice(3));
   const ids=[...next.player,...next.cpu,...next.stock].map(c=>c.id);
   expect(new Set(ids).size).toBe(ids.length);expect(next.winner).not.toBeNull();
   expect(drawPoker(next,[])).toBe(next);
  }
 });
});
describe("Domino",()=>{
 it("creates all 28 unique pieces and checks chain ends",()=>{
  expect(dominoSet()).toHaveLength(28);
  expect(dominoSides({id:"1-3",a:1,b:3},[{id:"1-2",a:1,b:2}])).toEqual(["left"]);
  expect(dominoSides({id:"0-0",a:0,b:0},[{id:"1-2",a:1,b:2}])).toEqual([]);
 });
 it("conserves all pieces and terminates 30 deterministic matches",()=>{
  for(let seed=1;seed<=30;seed++){
   let s=startDomino(rng(seed));
   for(let n=0;n<120&&!s.winner;n++){
    const tile=s.player.find(t=>dominoSides(t,s.chain).length);
    s=dominoAction(s,tile?{type:"place",id:tile.id,side:dominoSides(tile,s.chain)[0]}:s.stock.length?{type:"draw"}:{type:"pass"});
    const all=[...s.player,...s.cpu,...s.stock,...s.chain];expect(all).toHaveLength(28);expect(new Set(all.map(t=>t.id)).size).toBe(28);
    for(let i=1;i<s.chain.length;i++)expect(s.chain[i-1].b).toBe(s.chain[i].a);
   }
   expect(s.winner).not.toBeNull();
  }
 });
});
describe("European roulette demonstration",()=>{
 it("contains every number once and has correct colors",()=>{
  expect([...WHEEL].sort((a,b)=>a-b)).toEqual(Array.from({length:37},(_,i)=>i));
  expect(WHEEL.filter(n=>rouletteColor(n)==="red")).toHaveLength(18);
  expect(WHEEL.filter(n=>rouletteColor(n)==="black")).toHaveLength(18);
  expect(rouletteColor(0)).toBe("green");expect(spinWheel(()=>0)).toBe(0);
  expect(spinWheel(max=>max-1)).toBe(WHEEL.at(-1));
 });
});
describe("Tranca",()=>{
 const all=(s:TrancaState)=>[...s.stock,...s.discard,...[s.player,s.cpu].flatMap(p=>[...p.hand,...p.dead,...p.redThrees,...p.melds.flatMap(m=>m.cards)])];
 it("validates trincas, suited runs, wilds and forbidden threes",()=>{
  expect(validMeld([card(8,"clubs"),card(8,"hearts"),card(8,"spades")])).toBe(true);
  expect(validMeld([card(4,"clubs"),card(6,"clubs"),card(2,"hearts")])).toBe(true);
  expect(validMeld([card(12,"clubs"),card(13,"clubs"),card(14,"clubs")])).toBe(true);
  expect(validMeld([card(4,"clubs"),card(5,"hearts"),card(6,"clubs")])).toBe(false);
  expect(validMeld([card(3,"clubs"),card(4,"clubs"),card(5,"clubs")])).toBe(false);
  expect(validMeld([card(2,"clubs"),card(2,"hearts"),card(6,"clubs")])).toBe(false);
  expect(redThree(card(3,"hearts"))).toBe(true);expect(blackThree(card(3,"clubs"))).toBe(true);
 });
 it("does not permit discard or meld before drawing",()=>{
  const s=startTranca(rng(3));const ids=all(s).map(c=>c.id);
  const next=trancaAction(s,{type:"discard",id:s.player.hand[0].id});
  expect(next.phase).toBe("draw");expect(all(next).map(c=>c.id)).toEqual(ids);
  expect(trancaAction(s,{type:"meld",ids:s.player.hand.slice(0,3).map(c=>c.id)}).phase).toBe("draw");
 });
 it("prevents buying a pile locked by a black three",()=>{
  const s=startTranca(rng(9));s.discard.push(card(3,"clubs",9));
  const next=trancaAction(s,{type:"pile",ids:[]});
  expect(next.phase).toBe("draw");expect(next.discard).toEqual(s.discard);
 });
 it("conserves cards and finishes hands even with a passive player",()=>{
  for(let seed=1;seed<=16;seed++){
   let s=startTranca(rng(seed));
   for(let n=0;n<160&&s.phase!=="finished";n++){
    const before=s;
    s=trancaAction(s,s.phase==="draw"?{type:"draw"}:{type:"discard",id:s.player.hand.find(blackThree)?.id??s.player.hand[0].id});
    const cards=all(s);expect(cards).toHaveLength(104);expect(new Set(cards.map(c=>c.id)).size).toBe(104);
    expect(s.player.hand.some(redThree)).toBe(false);expect(s.cpu.hand.some(redThree)).toBe(false);
    expect(s.player.melds.every(m=>validMeld(m.cards))).toBe(true);expect(s.cpu.melds.every(m=>validMeld(m.cards))).toBe(true);
    expect(Number.isFinite(trancaScore(s.player,s.wentOut==="player"))).toBe(true);
    if(s.phase==="finished")break;
    expect(s.phase).not.toBe(before.phase);
   }
   expect(s.phase).toBe("finished");expect(s.winner).not.toBeNull();
  }
 });
});

describe("Staged table turns",()=>{
 it("keeps the discarded card on the Tranca table before the computer plays",()=>{
   const initial=startTranca(rng(11)),drawn=trancaAction(initial,{type:"draw"});
   const discard=drawn.player.hand[0];
   const waiting=trancaAction(drawn,{type:"discard",id:discard.id},true);
   expect(waiting.phase).toBe("cpu");
   expect(waiting.discard.at(-1)?.id).toBe(discard.id);
   expect(waiting.cpu).toEqual(drawn.cpu);
   expect(trancaAction(waiting,{type:"draw"},true)).toBe(waiting);
   expect(advanceTrancaCpu(waiting)).toEqual(trancaAction(drawn,{type:"discard",id:discard.id}));
 });
 it("keeps the actual domino move separate from the computer reply",()=>{
   const initial=startDomino(rng(21)),tile=initial.player[0];
   const action={type:"place",id:tile.id,side:"right"} as const;
   const waiting=dominoAction(initial,action,true);
   expect(waiting.cpuPending).toBe(true);
   expect(waiting.chain.map(t=>t.id)).toEqual([tile.id]);
   expect(waiting.cpu).toEqual(initial.cpu);
   expect(dominoAction(waiting,{type:"draw"},true)).toBe(waiting);
   const next=advanceDominoCpu(waiting),normal=dominoAction(initial,action);
   expect(next.chain).toEqual(normal.chain);
   expect(next.player).toEqual(normal.player);
   expect(next.cpu).toEqual(normal.cpu);
   expect(next.stock).toEqual(normal.stock);
   expect(next.winner).toEqual(normal.winner);
   expect(next.cpuPending).toBe(false);
 });
});

describe("Direct domino interaction",()=>{
 it("auto-places the opening piece and unique matches, requires a tap on an end only for two matches",()=>{
  const tile={id:"1-3",a:1,b:3},chain=[{id:"1-2",a:1,b:2}];
  expect(dominoTap(tile,[])).toBe("right");
  expect(dominoTap(tile,chain)).toBe("left");
  expect(dominoTap({id:"2-4",a:2,b:4},chain)).toBe("right");
  expect(dominoTap({id:"1-2",a:1,b:2},[{id:"1-5",a:1,b:5},{id:"2-5",a:5,b:2}])).toBe("choose");
  expect(dominoTap({id:"4-5",a:4,b:5},chain)).toBeNull();
  expect(dominoTap(tile,[{id:"1-1",a:1,b:1}])).toBe("choose");
 });
});
