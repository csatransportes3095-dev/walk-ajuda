import {describe,it,expect} from "vitest";
import {createWaitingRoom,joinWaitingRoom,beginMultiplayer,actMultiplayer,multiplayerView} from "./h2MultiplayerRoom";
import {sharedDrawRules,type SharedDrawGame,type Prediction} from "./h2MultiplayerDraw";
import {ANIMALS} from "../shared/jacareDaily";
function setup(game:SharedDrawGame){
 let calls=0;
 const rules=sharedDrawRules(game,()=>{calls++;return 0;});
 const room=beginMultiplayer(joinWaitingRoom(createWaitingRoom("room-"+game,101,rules),202,rules),101,1,rules);
 return {room,rules,calls:()=>calls};
}
describe("Free shared draws",()=>{
 for(const game of ["roulette","jacare"] as const){
  const correct:Prediction=game==="roulette"?"green":"fish",wrong:Prediction=game==="roulette"?"red":"croc";
  it(game+" locks both predictions before a single shared result",()=>{
   const {room,rules,calls}=setup(game);
   expect(calls()).toBe(0);
   expect(()=>actMultiplayer(room,202,2,{type:"predict",choice:correct},rules)).toThrow("illegal_action");
   expect(()=>actMultiplayer(room,101,2,{type:"predict",choice:game==="roulette"?"fish":"red"},rules)).toThrow("illegal_action");
   const pending=actMultiplayer(room,101,2,{type:"predict",choice:correct},rules);
   const a=multiplayerView(pending,101,rules).state!,b=multiplayerView(pending,202,rules).state!;
   expect(a.ownChoice).toBe(correct);expect(b.opponentReady).toBe(true);
   expect(b.opponentChoice).toBeNull();expect(b.result).toBeNull();expect(calls()).toBe(0);
   expect(()=>actMultiplayer(pending,101,3,{type:"predict",choice:wrong},rules)).toThrow("illegal_action");
   expect(()=>actMultiplayer(pending,202,2,{type:"predict",choice:wrong},rules)).toThrow("stale_revision");
   expect(()=>actMultiplayer(pending,303,3,{type:"predict",choice:wrong},rules)).toThrow("not_room_member");
   const recovered=JSON.parse(JSON.stringify(pending)) as typeof pending;
   const done=actMultiplayer(recovered,202,3,{type:"predict",choice:wrong},rules);
   expect(done.phase).toBe("finished");
   const one=multiplayerView(done,101,rules).state!,two=multiplayerView(done,202,rules).state!;
   expect(one.result).toEqual(two.result);expect(one.winner).toBe(0);expect(two.winner).toBe(0);
   expect(two.opponentChoice).toBe(correct);expect(one.opponentChoice).toBe(wrong);
   expect(calls()).toBe(game==="roulette"?1:12);
   expect(()=>actMultiplayer(done,202,4,{type:"predict",choice:correct},rules)).toThrow("room_not_playing");
   expect(calls()).toBe(game==="roulette"?1:12);
   expect(one).not.toHaveProperty("balance");expect(one).not.toHaveProperty("reward");
   if(one.result?.game==="roulette"){expect(one.result.number).toBe(0);expect(one.result.color).toBe("green");}
   else if(one.result?.game==="jacare"){expect(one.result.board).toHaveLength(4);expect(one.result.board.every(col=>col.length===3&&col.every(x=>ANIMALS.includes(x)))).toBe(true);expect(one.result.symbol).toBe(one.result.board[1][1]);}
  });
  it(game+" records ties without creating extra draws",()=>{
   const {room,rules}=setup(game);
   const next=actMultiplayer(room,101,2,{type:"predict",choice:correct},rules);
   const done=actMultiplayer(next,202,3,{type:"predict",choice:correct},rules);
   expect(multiplayerView(done,101,rules).state?.winner).toBe("tie");
  });
  it(game+" cancels by surrender without revealing a prediction or drawing",()=>{
   const {room,rules,calls}=setup(game);
   const next=actMultiplayer(room,101,2,{type:"predict",choice:correct},rules);
   const done=actMultiplayer(next,202,3,{type:"forfeit"},rules);
   const v=multiplayerView(done,202,rules).state!;
   expect(v.winner).toBe(0);expect(v.result).toBeNull();expect(v.opponentChoice).toBeNull();expect(v.forfeited).toBe(true);expect(calls()).toBe(0);
  });
 }
});
