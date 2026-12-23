import {describe,it,expect} from "vitest";
import {begin,expireTurn,handValue,newSeat,outcome,payoutHalf,play,publicRoom,shuffledDeck,type Card,type Room} from "./blackjackDemo";
const card=(rank:Card["rank"],suit:Card["suit"]="spades"):Card=>({rank,suit});
function makeRoom():Room{return {id:"fixture",mode:"multiplayer",phase:"waiting",revision:0,seats:[newSeat(101,3),newSeat(202,50)],deck:[],dealer:[],turn:null,deadline:null};}
function fixtureDeck(prefix:Card[]){
  const keys=prefix.map(c=>c.rank+":"+c.suit);
  return [...prefix,...shuffledDeck(n=>n-1).filter(c=>!keys.includes(c.rank+":"+c.suit))];
}
describe("Blackjack demo fixed rules",()=>{
  it("shuffles all 52 unique cards and handles aces",()=>{
    const deck=shuffledDeck(()=>0);
    expect(new Set(deck.map(c=>c.rank+":"+c.suit)).size).toBe(52);
    expect(handValue([card("A"),card("A","clubs"),card("9")])).toBe(21);
    expect(handValue([card("K"),card("A"),card("5")])).toBe(16);
  });
  it("pays the disclosed gross multipliers, including exact half credits",()=>{
    expect(payoutHalf(3,"blackjack")).toBe(15);
    expect(payoutHalf(50,"win")).toBe(200);
    expect(payoutHalf(50,"push")).toBe(100);
    expect(payoutHalf(50,"loss")).toBe(0);
    expect(outcome([card("A"),card("K")],[card("A","hearts"),card("Q")])).toBe("push");
    expect(outcome([card("A"),card("K")],[card("7"),card("7","clubs"),card("7","hearts")])).toBe("blackjack");
    expect(outcome([card("10"),card("6"),card("7")],[card("K"),card("9")])).toBe("loss");
  });
  it("settles two actual players against the same dealer, with hidden hole card and turn enforcement",()=>{
    const room=makeRoom();
    begin(room,fixtureDeck([card("A"),card("10"),card("9"),card("K"),card("8"),card("8","clubs")]),100);
    expect(room.turn).toBe(1);
    const view=publicRoom(room,101);
    expect(view.dealer).toEqual([card("9"),null]);
    expect(view).not.toHaveProperty("deck");
    expect(view.seats[0]).not.toHaveProperty("customerId");
    expect(()=>play(room,101,"hit",200)).toThrow("not_your_turn");
    play(room,202,"stand",200);
    expect(room.phase).toBe("finished");
    expect(room.seats.map(s=>[s.outcome,s.payoutHalf])).toEqual([["blackjack",15],["win",200]]);
    expect(publicRoom(room,101).dealer).toHaveLength(2);
    expect(expireTurn(room,999999)).toBe(false);
  });
  it("keeps a solo hand resumable indefinitely and stands dealer on soft 17",()=>{
    const room=makeRoom();
    room.mode="solo";room.seats=[newSeat(101,5)];
    begin(room,fixtureDeck([card("10"),card("A"),card("7"),card("6")]),100);
    expect(expireTurn(room,1000)).toBe(false);
    expect(room.deadline).toBeNull();
    expect(expireTurn(room,100000)).toBe(false);
    expect(room.phase).toBe("playing");
    play(room,101,"stand",100001);
    expect(room.phase).toBe("finished");
    expect(room.dealer).toHaveLength(2);
    expect(room.seats[0].outcome).toBe("push");
  });
  it("retains a multiplayer timeout so one absent player cannot block the others",()=>{
    const room=makeRoom();
    begin(room,fixtureDeck([card("10"),card("8"),card("9"),card("7"),card("9","clubs"),card("7","clubs")]),100);
    expect(room.turn).toBe(0);
    expect(expireTurn(room,1000)).toBe(false);
    expect(expireTurn(room,100000)).toBe(true);
    expect(room.turn).toBe(1);
  });
});
