// Only free, nonredeemable demonstration credits. Dealer and bots follow fixed rules.
export const SUITS=["spades","hearts","clubs","diamonds"] as const;
export const RANKS=["A","2","3","4","5","6","7","8","9","10","J","Q","K"] as const;
export type Card={suit:typeof SUITS[number];rank:typeof RANKS[number]};
export type Mode="solo"|"bots"|"multiplayer";
export type Outcome="blackjack"|"win"|"push"|"loss";
export type Seat={customerId:number|null;cost:number;cards:Card[];done:boolean;outcome:Outcome|null;payoutHalf:number};
export type Room={id:string;mode:Mode;phase:"waiting"|"playing"|"finished"|"cancelled";revision:number;seats:Seat[];deck:Card[];dealer:Card[];turn:number|null;deadline:number|null};
export const TURN_MS=90000;
export const newSeat=(customerId:number|null,cost:number):Seat=>({customerId,cost,cards:[],done:false,outcome:null,payoutHalf:0});
export function handValue(cards:Card[]){
  let total=0,aces=0;
  for(const c of cards){
    if(c.rank==="A"){total+=11;aces++;}
    else if(c.rank==="J"||c.rank==="Q"||c.rank==="K")total+=10;
    else total+=Number(c.rank);
  }
  while(total>21&&aces){total-=10;aces--;}
  return total;
}
export const natural=(cards:Card[])=>cards.length===2&&handValue(cards)===21;
export function shuffledDeck(random:(upper:number)=>number):Card[]{
  const deck=SUITS.flatMap(suit=>RANKS.map(rank=>({suit,rank})));
  for(let i=deck.length-1;i>0;i--){
    const j=random(i+1);
    if(!Number.isInteger(j)||j<0||j>i)throw Error("invalid_random");
    [deck[i],deck[j]]=[deck[j],deck[i]];
  }
  return deck;
}
function take(room:Room,cards:Card[]){
  const card=room.deck.shift();
  if(!card)throw Error("demo_deck_exhausted");
  cards.push(card);
}
export function outcome(player:Card[],dealer:Card[]):Outcome{
  const p=handValue(player),d=handValue(dealer);
  if(p>21)return "loss";
  if(natural(dealer))return natural(player)?"push":"loss";
  if(natural(player))return "blackjack";
  if(d>21||p>d)return "win";
  return p===d?"push":"loss";
}
// Half-credit integer units, so a natural pays exactly 2.5 times the cost.
export function payoutHalf(cost:number,result:Outcome){return cost*({loss:0,push:2,win:4,blackjack:5}[result]);}
function finish(room:Room){
  if(!natural(room.dealer)&&room.seats.some(s=>handValue(s.cards)<=21&&!natural(s.cards))){
    while(handValue(room.dealer)<17)take(room,room.dealer);
  }
  for(const s of room.seats){
    s.done=true;s.outcome=outcome(s.cards,room.dealer);
    s.payoutHalf=payoutHalf(s.cost,s.outcome);
  }
  room.phase="finished";room.turn=null;room.deadline=null;
}
function advance(room:Room,now:number){
  if(natural(room.dealer)){finish(room);return;}
  for(let i=0;i<room.seats.length;i++){
    const s=room.seats[i];
    if(s.done)continue;
    if(handValue(s.cards)>=21){s.done=true;continue;}
    if(s.customerId===null){
      while(handValue(s.cards)<17)take(room,s.cards);
      s.done=true;continue;
    }
    room.turn=i;room.deadline=now+TURN_MS;return;
  }
  finish(room);
}
export function begin(room:Room,deck:Card[],now:number){
  if(room.phase!=="waiting"||room.seats.length<1||room.seats.length>5||deck.length!==52)throw Error("invalid_demo_start");
  room.deck=[...deck];room.dealer=[];
  for(let i=0;i<2;i++){for(const s of room.seats)take(room,s.cards);take(room,room.dealer);}
  room.phase="playing";room.revision++;
  advance(room,now);
}
export function play(room:Room,customerId:number,action:"hit"|"stand",now:number){
  if(room.phase!=="playing"||room.turn===null||room.seats[room.turn].customerId!==customerId)throw Error("not_your_turn");
  const s=room.seats[room.turn];
  if(action==="hit")take(room,s.cards);
  if(action==="stand"||handValue(s.cards)>=21)s.done=true;
  room.revision++;
  advance(room,now);
}
export function expireTurn(room:Room,now:number){
  if(room.phase!=="playing"||room.deadline===null||now<room.deadline||room.turn===null)return false;
  const seat=room.seats[room.turn];
  if(seat.customerId===null)throw Error("invalid_demo_turn");
  play(room,seat.customerId,"stand",now);
  return true;
}
export function publicRoom(room:Room,id:number){
  const self=room.seats.findIndex(s=>s.customerId===id);
  if(self<0)throw Error("not_your_room");
  return {id:room.id,mode:room.mode,phase:room.phase,revision:room.revision,turn:room.turn,deadline:room.deadline,self,
    dealer:room.dealer.map((c,i)=>room.phase!=="finished"&&i>0?null:c),
    seats:room.seats.map((s,i)=>({label:s.customerId===null?"Bot "+(i+1):s.customerId===id?"Você":"Jogador "+(i+1),bot:s.customerId===null,cost:s.cost,cards:s.cards,done:s.done,outcome:room.phase==="finished"?s.outcome:null,payoutHalf:room.phase==="finished"?s.payoutHalf:0}))};
}
export type PublicRoom=ReturnType<typeof publicRoom>;
