import {describe,it,expect} from "vitest";
import {newSeat,publicRoom,type Room,type Card} from "./blackjackDemo";
import {tableMotion} from "./blackjackPresentation";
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
    expect(tableMotion(second,final)).toMatchObject({cards:[{kind:"dealer",index:1,flip:true,delay:0}],settled:true,outcome:"win"});
    expect(tableMotion(final,final)).toBeNull();
  });
});
