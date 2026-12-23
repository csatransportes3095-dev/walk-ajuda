import {describe,it,expect} from "vitest";
import {newSeat,publicRoom,type Room,type Card} from "./blackjackDemo";
import {
  dealerClipState,
  tableMotion,
  tableMotionAnimationDuration,
  TABLE_CARD_DEAL_DURATION_MS,
  TABLE_CARD_FLIP_DURATION_MS,
} from "./blackjackPresentation";
const card=(rank:Card["rank"],suit:Card["suit"]="spades"):Card=>({rank,suit});
const room:Room={id:"round",mode:"solo",phase:"playing",revision:1,seats:[{...newSeat(101,5),cards:[card("A"),card("7")]}],deck:[],dealer:[card("8"),card("9")],turn:0,deadline:1000};
describe("Blackjack presentation never invents/repeats cards",()=>{
  it("does not animate old restored state, animates each actual card on a new round",()=>{
    const next=publicRoom(room,101);
    expect(tableMotion(undefined,next)).toBeNull();
    const m=tableMotion(null,next)!;
    expect(m.cards.map(c=>[c.kind,c.index,c.flip])).toEqual([["player",0,false],["dealer",0,false],["player",1,false],["dealer",1,false]]);
    expect(tableMotion(next,next)).toBeNull();
  });
  it("only deals the new card and reveals the actual hidden dealer card",()=>{
    const first=publicRoom(room,101);
    const second=publicRoom({...room,revision:2,seats:[{...room.seats[0],cards:[...room.seats[0].cards,card("2")]}]},101);
    expect(tableMotion(first,second)?.cards).toEqual([{kind:"player",index:2,flip:false,delay:0}]);
    const final=publicRoom({...room,revision:3,phase:"finished",turn:null,deadline:null,seats:[{...room.seats[0],cards:[...room.seats[0].cards,card("2")],done:true,outcome:"win",payoutHalf:20}]},101);
    expect(tableMotion(second,final)).toMatchObject({cards:[{kind:"dealer",index:1,flip:true,delay:0,inPlace:true}],settled:true,outcome:"win"});
    expect(tableMotion(final,final)).toBeNull();
  });
  it("waits for the hidden card flip before animating dealer draws and settling",()=>{
    const first=publicRoom(room,101);
    const final=publicRoom({
      ...room,
      revision:2,
      phase:"finished",
      dealer:[card("8"),card("9"),card("2"),card("3")],
      turn:null,
      deadline:null,
      seats:[{...room.seats[0],done:true,outcome:"win",payoutHalf:20}],
    },101);
    const motion=tableMotion(first,final)!;
    expect(motion.cards.filter(cue=>cue.kind==="dealer")).toEqual([
      {kind:"dealer",index:1,flip:true,delay:0,inPlace:true},
      {kind:"dealer",index:2,flip:false,delay:TABLE_CARD_FLIP_DURATION_MS},
      {kind:"dealer",index:3,flip:false,delay:TABLE_CARD_FLIP_DURATION_MS+TABLE_CARD_DEAL_DURATION_MS},
    ]);
    expect(tableMotionAnimationDuration(motion)).toBe(
      TABLE_CARD_FLIP_DURATION_MS + 2 * TABLE_CARD_DEAL_DURATION_MS + 40,
    );
  });
  it("flips the hole card when a new room is already finished",()=>{
    const waiting=publicRoom({
      ...room,
      revision:0,
      phase:"waiting",
      seats:[{...room.seats[0],cards:[],done:false,outcome:null,payoutHalf:0}],
      dealer:[],
      turn:null,
      deadline:null,
    },101);
    const final=publicRoom({
      ...room,
      revision:1,
      phase:"finished",
      dealer:[card("A"),card("K")],
      turn:null,
      deadline:null,
      seats:[{...room.seats[0],done:true,outcome:"blackjack",payoutHalf:25}],
    },101);
    expect(tableMotion(waiting,final)?.cards).toContainEqual({
      kind:"dealer",
      index:1,
      flip:true,
      delay:135,
    });
  });
  it("maps confirmed room transitions to stable dealer clip states",()=>{
    const active=publicRoom(room,101);
    const initialDeal=tableMotion(null,active)!;
    expect(dealerClipState(null,null)).toBe("idle");
    expect(dealerClipState({...active,phase:"waiting"},null)).toBe("idle");
    expect(dealerClipState(active,initialDeal)).toBe("preparing");
    expect(dealerClipState(active,{...initialDeal,dealing:false,reveal:true})).toBe("revealing");
    expect(dealerClipState({...active,phase:"finished"},{...initialDeal,dealing:false,reveal:false,settled:true})).toBe("ending");
    expect(dealerClipState(active,{...initialDeal,roomId:"another-room"})).toBe("idle");
  });
});
