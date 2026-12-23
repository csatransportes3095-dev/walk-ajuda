import {describe,it,expect} from "vitest";
import {createTrucoMatch,offerRaise,acceptRaise,runTruco,nextRaise,nextTrucoHand,matchWinner,playMatchCard,advanceTrucoCpu,raiseLevels} from "./h2TrucoMatch";
import {isTrucoSave,isPokerSave,isDominoSave,isTrancaSave,isWheelSave} from "./h2PracticeSave";
import {startPoker,startDomino,type RNG} from "./h2PracticeGames";
import {startTranca} from "./h2Tranca";
function rng(seed:number):RNG{return max=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%max;};}
describe("Truco match progression",()=>{
 it("raises Paulista 1 → 3 → 6 → 9 → 12 and gives accepted value on running",()=>{
  let s=createTrucoMatch("truco-paulista",[0,0],1,rng(1));
  s=offerRaise(s,"player");expect(s.offer).toEqual({by:"player",value:3});
  expect(s.value).toBe(1);expect(playMatchCard(s,"player",s.hand.player[0].id)).toBe(s);
  s=offerRaise(s,"cpu");expect(s.value).toBe(3);expect(s.offer?.value).toBe(6);
  s=offerRaise(s,"player");expect(s.value).toBe(6);expect(s.offer?.value).toBe(9);
  s=offerRaise(s,"cpu");expect(s.value).toBe(9);expect(s.offer?.value).toBe(12);
  expect(nextRaise(s,"player")).toBeNull();
  const ran=runTruco(s,"player");expect(ran.score).toEqual([0,9]);expect(ran.hand.winner).toBe("cpu");
  const accepted=acceptRaise(s,"player");expect(accepted.value).toBe(12);expect(accepted.offer).toBeNull();
  expect(runTruco(accepted,"player").score).toEqual([0,12]);
 });
 it("uses Mineiro point scale and retains the match score in the next hand",()=>{
  let s=createTrucoMatch("truco-mineiro",[4,0],1,rng(3));
  expect(raiseLevels(s.variant)).toEqual([2,4,6,10,12]);expect(nextRaise(s,"player")).toBe(4);
  s=acceptRaise(offerRaise(s,"player"),"cpu");expect(s.value).toBe(4);
  const ended=runTruco(s,"player");expect(ended.score).toEqual([4,4]);
  const next=nextTrucoHand(ended,rng(4));expect(next.score).toEqual([4,4]);expect(next.round).toBe(2);expect(next.turn).toBe("cpu");expect(next.value).toBe(2);
  expect(next.hand.player).toHaveLength(3);expect(next.hand.cpu).toHaveLength(3);
 });
 it("does not start another hand after a completed match",()=>{
  const s=runTruco(createTrucoMatch("truco-paulista",[0,11],1,rng(5)),"player");
  expect(matchWinner(s)).toBe("cpu");expect(nextTrucoHand(s,rng(6))).toBe(s);
 });
 it("restores pending calls and card positions without re-dealing",()=>{
  let s=createTrucoMatch("truco-paulista",[0,0],1,rng(7));
  const card=s.hand.player[0];s=playMatchCard(s,"player",card.id);expect(s.playerCard).toEqual(card);
  const restored=JSON.parse(JSON.stringify(s));expect(isTrucoSave(restored)).toBe(true);expect(restored).toEqual(s);
  const next=advanceTrucoCpu(restored,()=>0);
  expect(next!==restored).toBe(true);expect(next.hand.player).toEqual(s.hand.player);
  const offer=offerRaise(createTrucoMatch("truco-mineiro",[0,0],1,rng(8)),"player");
  expect(isTrucoSave(JSON.parse(JSON.stringify(offer)))).toBe(true);
 });
 it("can resolve deterministic hands in each variant, respecting whose turn it is",()=>{
  for(const variant of ["truco-paulista","truco-mineiro"] as const)for(let seed=1;seed<=40;seed++){
    const random=rng(seed);let s=createTrucoMatch(variant,[0,0],1,random);
    for(let step=0;step<24&&!s.hand.winner;step++){
      if(s.offer?.by==="cpu")s=acceptRaise(s,"player");
      else if(s.offer?.by==="player"||s.turn==="cpu")s=advanceTrucoCpu(s,random);
      else{s=playMatchCard(s,"player",s.hand.player[0].id);}
    }
    expect(s.hand.winner).not.toBeNull();
    expect(s.hand.tricks.length).toBeLessThanOrEqual(3);
    expect(s.score.every(n=>n>=0&&n<=12)).toBe(true);
  }
 });
});
describe("Practice restore validation",()=>{
 it("accepts serialized actual game states and rejects incompatible records",()=>{
  expect(isPokerSave(JSON.parse(JSON.stringify(startPoker(rng(1)))))).toBe(true);
  expect(isDominoSave(JSON.parse(JSON.stringify(startDomino(rng(2)))))).toBe(true);
  expect(isTrancaSave(JSON.parse(JSON.stringify(startTranca(rng(3)))))).toBe(true);
  expect(isWheelSave({number:0,prediction:null,rotation:0,pending:null})).toBe(true);
  expect(isWheelSave({number:99,prediction:null,rotation:0,pending:null})).toBe(false);
  expect(isTrucoSave({hand:{}})).toBe(false);expect(isPokerSave({player:[]})).toBe(false);
  expect(isDominoSave({chain:[]})).toBe(false);expect(isTrancaSave(null)).toBe(false);
 });
});

import {createWaitingRoom,joinWaitingRoom,leaveWaitingRoom,beginMultiplayer,actMultiplayer,multiplayerView} from "../server/h2MultiplayerRoom";
import {humanTrucoRules} from "../server/h2MultiplayerTruco";

describe("Server multiplayer foundation (two real seats, no wallet)",()=>{
 for(const game of ["truco-paulista","truco-mineiro"] as const){
  it(game+" guards membership, revisions and private cards",()=>{
   const rules=humanTrucoRules(game,rng(42));
   const waiting=createWaitingRoom("test-room",101,rules);
   expect(()=>beginMultiplayer(waiting,101,0,rules)).toThrow("invalid_player_count");
   expect(joinWaitingRoom(waiting,101,rules)).toBe(waiting);
   const joined=joinWaitingRoom(waiting,202,rules);
   expect(()=>joinWaitingRoom(joined,303,rules)).toThrow("room_full");
   expect(()=>beginMultiplayer(joined,303,1,rules)).toThrow("not_room_member");
   expect(()=>beginMultiplayer(joined,101,0,rules)).toThrow("stale_revision");
   const room=beginMultiplayer(joined,101,1,rules);
   const a=multiplayerView(room,101,rules),b=multiplayerView(room,202,rules);
   expect(a.state?.hand).toHaveLength(3);expect(b.state?.hand).toHaveLength(3);
   expect(a.state?.hand.every(c=>!b.state?.hand.some(d=>d.id===c.id))).toBe(true);
   expect(JSON.stringify(a)).not.toContain(b.state!.hand[0].id);
   expect(a).not.toHaveProperty("customers");expect(a.state).not.toHaveProperty("cpu");
   expect(()=>multiplayerView(room,303,rules)).toThrow("not_room_member");
   expect(()=>actMultiplayer(room,202,2,{type:"card",cardId:b.state!.hand[0].id},rules)).toThrow("illegal_action");
   expect(()=>actMultiplayer(room,101,2,{type:"card",cardId:b.state!.hand[0].id},rules)).toThrow("illegal_action");
   const played=actMultiplayer(room,101,2,{type:"card",cardId:a.state!.hand[0].id},rules);
   expect(multiplayerView(played,202,rules).state?.turn).toBe(1);
   expect(multiplayerView(played,202,rules).state?.played[0]).toEqual(a.state!.hand[0]);
   expect(multiplayerView(room,101,rules).state?.hand).toHaveLength(3);
   expect(()=>actMultiplayer(played,101,2,{type:"card",cardId:a.state!.hand[0].id},rules)).toThrow("stale_revision");
   const recovered=JSON.parse(JSON.stringify(played)) as typeof played;
   const resolved=actMultiplayer(recovered,202,3,{type:"card",cardId:b.state!.hand[0].id},rules);
   expect(multiplayerView(resolved,101,rules).state?.tricks).toHaveLength(1);
  });
  it(game+" supports human raises and a completed hand without CPU moves",()=>{
   const rules=humanTrucoRules(game,rng(43));
   let room=createWaitingRoom("raise-room",101,rules);
   room=joinWaitingRoom(room,202,rules);
   room=beginMultiplayer(room,101,room.revision,rules);
   room=actMultiplayer(room,101,room.revision,{type:"raise"},rules);
   expect(multiplayerView(room,202,rules).state?.turn).toBe(1);
   expect(()=>actMultiplayer(room,101,room.revision,{type:"accept"},rules)).toThrow("illegal_action");
   room=actMultiplayer(room,202,room.revision,{type:"accept"},rules);
   const value=game==="truco-paulista"?3:4;
   expect(multiplayerView(room,101,rules).state?.value).toBe(value);
   room=actMultiplayer(room,101,room.revision,{type:"run"},rules);
   expect(multiplayerView(room,202,rules).state?.score).toEqual([0,value]);
   room=actMultiplayer(room,202,room.revision,{type:"next"},rules);
   expect(multiplayerView(room,101,rules).state?.round).toBe(2);
   expect(multiplayerView(room,101,rules).state?.score).toEqual([0,value]);
   expect(multiplayerView(room,202,rules).state?.turn).toBe(1);
  });
 }
 it("cancels an empty waiting room and forbids joining it",()=>{
   const rules=humanTrucoRules("truco-paulista",rng(44));
   const room=createWaitingRoom("cancel-room",101,rules);
   const cancelled=leaveWaitingRoom(room,101,0);
   expect(cancelled.phase).toBe("cancelled");expect(cancelled.customers).toEqual([]);
   expect(()=>joinWaitingRoom(cancelled,202,rules)).toThrow("room_not_waiting");
 });
});

describe("Multiplayer explicit surrender",()=>{
 it("lets either authenticated participant concede even outside their turn, without exposing hands",()=>{
  const rules=humanTrucoRules("truco-paulista",rng(45));
  let room=createWaitingRoom("forfeit-room",101,rules);
  room=joinWaitingRoom(room,202,rules);room=beginMultiplayer(room,101,room.revision,rules);
  room=actMultiplayer(room,202,room.revision,{type:"forfeit"},rules);
  expect(room.phase).toBe("finished");expect(multiplayerView(room,101,rules).state?.winner).toBe(0);
  expect(multiplayerView(room,202,rules).state?.score).toEqual([12,0]);
  expect(()=>actMultiplayer(room,101,room.revision,{type:"next"},rules)).toThrow("room_not_playing");
 });
});
