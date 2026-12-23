import {describe,it,expect} from "vitest";
import {createWaitingRoom,joinWaitingRoom,beginMultiplayer,actMultiplayer,multiplayerView} from "./h2MultiplayerRoom";
import {humanTableRules,type HumanTableGame,type HumanTableAction} from "./h2MultiplayerTables";
import {comparePoker,dominoSides,deck,type RNG} from "../shared/h2PracticeGames";
function rng(seed:number):RNG{return max=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%max;};}
function setup(game:HumanTableGame){
 const rules=humanTableRules(game,rng(23));
 const waiting=createWaitingRoom("test-"+game,101,rules);
 const room=beginMultiplayer(joinWaitingRoom(waiting,202,rules),101,1,rules);
 return {room,rules};
}
describe("Human table adapters",()=>{
 it("Poker gives each seat one independent draw, then compares both final hands",()=>{
  const {room,rules}=setup("poker");
  const a=multiplayerView(room,101,rules).state!,b=multiplayerView(room,202,rules).state!;
  if(a.game!=="poker"||b.game!=="poker")throw Error("wrong game");
  expect(a.hand).toHaveLength(5);expect(a.opponentHand).toBeNull();
  expect(a.hand.every(c=>!b.hand.some(d=>d.id===c.id))).toBe(true);
  expect(()=>actMultiplayer(room,202,2,{type:"poker-draw",ids:[]},rules)).toThrow("illegal_action");
  expect(()=>actMultiplayer(room,101,2,{type:"poker-draw",ids:[b.hand[0].id]},rules)).toThrow("illegal_action");
  expect(()=>actMultiplayer(room,101,2,{type:"poker-draw",ids:[a.hand[0].id,a.hand[0].id]},rules)).toThrow("illegal_action");
  const next=actMultiplayer(room,101,2,{type:"poker-draw",ids:[a.hand[0].id]},rules);
  const seen=multiplayerView(next,202,rules).state!;
  if(seen.game!=="poker")throw Error("wrong game");
  expect(seen.opponentHand).toBeNull();expect(seen.turn).toBe(1);
  const done=actMultiplayer(next,202,3,{type:"poker-draw",ids:[]},rules);
  expect(done.phase).toBe("finished");
  const final=multiplayerView(done,101,rules).state!;
  if(final.game!=="poker")throw Error("wrong game");
  expect(final.opponentHand).toEqual(b.hand);
  expect(final.hand[0].id).not.toBe(a.hand[0].id);
  const expected=comparePoker(final.hand,b.hand);
  expect(final.winner).toBe(expected==="player"?0:expected==="cpu"?1:"tie");
 });
 it("Poker forfeit never discloses an unrevealed hand",()=>{
  const {room,rules}=setup("poker");
  const done=actMultiplayer(room,202,2,{type:"forfeit"},rules);
  const view=multiplayerView(done,101,rules).state!;
  if(view.game!=="poker")throw Error("wrong game");
  expect(view.winner).toBe(0);expect(view.opponentHand).toBeNull();expect(view.turn).toBeNull();
 });
 it("Domino keeps pieces private, validates ends and advances only on play/pass",()=>{
  const {room,rules}=setup("domino");let r=room;
  const initial=multiplayerView(r,101,rules).state!;
  if(initial.game!=="domino")throw Error("wrong game");
  const other=multiplayerView(r,202,rules).state!;
  if(other.game!=="domino")throw Error("wrong game");
  expect(initial.hand.every(t=>!other.hand.some(x=>x.id===t.id))).toBe(true);
  expect(()=>actMultiplayer(r,101,2,{type:"domino-place",id:other.hand[0].id,side:"right"},rules)).toThrow("illegal_action");
  expect(()=>actMultiplayer(r,101,2,{type:"domino-draw"},rules)).toThrow("illegal_action");
  for(let step=0;step<80&&r.phase==="playing";step++){
   const first=multiplayerView(r,101,rules).state!,id=first.turn===0?101:202;
   const v=multiplayerView(r,id,rules).state!;
   if(v.game!=="domino")throw Error("wrong game");
   const tile=v.hand.find(t=>dominoSides(t,v.chain).length);
   const action:HumanTableAction=tile?{type:"domino-place",id:tile.id,side:dominoSides(tile,v.chain)[0]}:v.stockCount?{type:"domino-draw"}:{type:"domino-pass"};
   const prev=r;r=actMultiplayer(r,id,r.revision,action,rules);
   const after=multiplayerView(r,id,rules).state!;
   if(after.game!=="domino")throw Error("wrong game");
   if(action.type==="domino-place")expect(after.hand.length).toBe(v.hand.length-1);
   if(action.type==="domino-draw")expect(after.turn).toBe(v.turn);
   expect(r.revision).toBe(prev.revision+1);
   expect(after.chain.every((t,i)=>i===0||after.chain[i-1].b===t.a)).toBe(true);
  }
  expect(r.phase).toBe("finished");
 });
 it("Tranca accepts draw/discard from each human and rejects wrong turn or private cards",()=>{
  const {room,rules}=setup("tranca");let r=room;
  const a=multiplayerView(r,101,rules).state!,b=multiplayerView(r,202,rules).state!;
  if(a.game!=="tranca"||b.game!=="tranca")throw Error("wrong game");
  expect(a.hand.every(c=>!b.hand.some(d=>d.id===c.id))).toBe(true);
  expect(a).not.toHaveProperty("stock");expect(a.opponent).not.toHaveProperty("hand");expect(a.me).not.toHaveProperty("dead");
  expect(()=>actMultiplayer(r,202,2,{type:"tranca-draw"},rules)).toThrow("illegal_action");
  expect(()=>actMultiplayer(r,101,2,{type:"tranca-discard",id:a.hand[0].id},rules)).toThrow("illegal_action");
  for(let n=0;n<4;n++){
   const id=n%2===0?101:202;
   r=actMultiplayer(r,id,r.revision,{type:"tranca-draw"},rules);
   const v=multiplayerView(r,id,rules).state!;
   if(v.game!=="tranca")throw Error("wrong game");
   expect(v.phase).toBe("play");
   expect(()=>actMultiplayer(r,id,r.revision,{type:"tranca-draw"},rules)).toThrow("illegal_action");
   expect(()=>actMultiplayer(r,id,r.revision,{type:"tranca-meld",ids:[v.hand[0].id]},rules)).toThrow("illegal_action");
   r=actMultiplayer(r,id,r.revision,{type:"tranca-discard",id:v.hand[0].id},rules);
   const after=multiplayerView(r,id,rules).state!;
   expect(after.turn).toBe(n%2===0?1:0);
  }
  const restored=JSON.parse(JSON.stringify(r)) as typeof r;
  expect(multiplayerView(restored,101,rules)).toEqual(multiplayerView(r,101,rules));
 });
 it("Tranca validates melds, extends an exposed group and locks a black-three pile",()=>{
  const {room,rules}=setup("tranca");
  if(room.state?.game!=="tranca")throw Error("wrong game");
  const cards=deck(2),find=(rank:number)=>cards.find(c=>c.rank===rank&&c.suit==="hearts")!;
  // Construct a deterministic legal-turn fixture with disjoint known cards.
  const hand=[4,5,6,7,8,9].map(find);
  let r={...room,state:{...room.state,table:{...room.state.table,player:{...room.state.table.player,hand,melds:[]},phase:"play" as const}}};
  r=actMultiplayer(r,101,r.revision,{type:"tranca-meld",ids:hand.slice(0,3).map(c=>c.id)},rules) as typeof r;
  const v=multiplayerView(r,101,rules).state!;
  if(v.game!=="tranca")throw Error("wrong game");
  expect(v.me.melds[0].cards).toHaveLength(3);
  r=actMultiplayer(r,101,r.revision,{type:"tranca-meld",ids:[hand[3].id],target:v.me.melds[0].id},rules) as typeof r;
  const updated=multiplayerView(r,202,rules).state!;
  if(updated.game!=="tranca")throw Error("wrong game");
  expect(updated.opponent.melds[0].cards).toHaveLength(4);
  const black=cards.find(c=>c.rank===3&&c.suit==="spades")!;
  const locked={...r,state:{...r.state,table:{...r.state.table,phase:"draw" as const,discard:[black]}}};
  expect(()=>actMultiplayer(locked,101,locked.revision,{type:"tranca-pile",ids:[hand[4].id]},rules)).toThrow("illegal_action");
 });
 for(const game of ["poker","domino","tranca"] as const)it(game+" isolates members, stale commands and surrender",()=>{
  const {room,rules}=setup(game);
  expect(()=>multiplayerView(room,303,rules)).toThrow("not_room_member");
  expect(()=>actMultiplayer(room,101,1,{type:"forfeit"},rules)).toThrow("stale_revision");
  const done=actMultiplayer(room,101,2,{type:"forfeit"},rules);
  expect(done.phase).toBe("finished");
  expect(multiplayerView(done,202,rules).state?.winner).toBe(1);
 });
});
