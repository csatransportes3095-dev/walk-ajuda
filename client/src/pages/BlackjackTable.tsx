import type { CSSProperties } from "react";
import { handValue,type Card,type PublicRoom } from "@shared/blackjackDemo";
import "./BlackjackTable.css";

const suits={spades:"♠",hearts:"♥",clubs:"♣",diamonds:"♦"} as const;
type Suit=Card["suit"];
const red=(suit:Suit)=>suit==="hearts"||suit==="diamonds";
const cardKey=(card:Card|null)=>card?card.rank+"-"+card.suit:"hidden";
export type TableMotion={roomId:string;revision:number;dealing:boolean;reveal:boolean};
export function tableMotion(previous:PublicRoom|null|undefined,next:PublicRoom|null):TableMotion|null{
  if(!next||!previous)return null;
  if(next.phase!=="playing"&&next.phase!=="finished")return null;
  const newHand=previous.id!==next.id||previous.phase==="waiting";
  const oldSelf=previous.seats[previous.self]?.cards??[];
  const newSelf=next.seats[next.self]?.cards??[];
  const dealing=newHand||newSelf.length>oldSelf.length||next.dealer.length>previous.dealer.length||
    next.seats.some((seat,i)=>seat.cards.length>(previous.seats[i]?.cards.length??0));
  const reveal=next.phase==="finished"&&(previous.phase!=="finished"||newHand);
  if(!dealing&&!reveal)return null;
  return {roomId:next.id,revision:next.revision,dealing,reveal};
}

function DealerPortrait({dealing,version}:{dealing:boolean;version:string}){
  return <svg className={"bt-dealer-portrait"+(dealing?" bt-dealer-portrait-active":"")} viewBox="0 0 180 122" role="img" aria-label="Ilustração do dealer virtual">
    <defs>
      <linearGradient id="bt-jacket" x1="0" x2="1" y1="0" y2="1"><stop stopColor="#37413b"/><stop offset="1" stopColor="#111b18"/></linearGradient>
      <linearGradient id="bt-skin" x1="0" x2="1" y1="0" y2=".6"><stop stopColor="#edc7a8"/><stop offset=".65" stopColor="#d4a17d"/><stop offset="1" stopColor="#a9694b"/></linearGradient>
      <linearGradient id="bt-shirt" x1="0" x2=".6" y1="0" y2="1"><stop stopColor="#fff9e8"/><stop offset="1" stopColor="#b3c1b8"/></linearGradient>
      <radialGradient id="bt-halo"><stop stopColor="#c8ab75" stopOpacity=".27"/><stop offset="1" stopColor="#c8ab75" stopOpacity="0"/></radialGradient>
    </defs>
    <ellipse cx="90" cy="60" rx="64" ry="58" fill="url(#bt-halo)"/>
    <path d="M26 111Q29 82 53 77L73 72H107L126 78Q151 83 154 111Z" fill="url(#bt-jacket)" stroke="#89938a" strokeWidth=".7"/>
    <path d="M73 72L89 114 108 72 98 63H81Z" fill="url(#bt-shirt)"/>
    <path d="M77 68L90 81 103 68 107 78 90 93 72 78Z" fill="#faf3df"/>
    <path d="M72 73L59 82 76 99 90 114 80 81Z M108 73L121 82 104 99 90 114 101 81Z" fill="#26382e" stroke="#56675a" strokeWidth=".7"/>
    <path d="M79 60L80 69Q90 78 100 69L101 60Z" fill="url(#bt-skin)"/>
    <path d="M79 81L90 86 101 81V92L90 88 79 92Z" fill="#17201e" stroke="#c4a26c" strokeWidth=".5"/>
    <circle cx="90" cy="98" r="1.5" fill="#c6a66d"/><circle cx="90" cy="106" r="1.5" fill="#c6a66d"/>
    <path d="M66 36Q65 12 87 8 112 6 115 31L111 49H69Z" fill="#211d1a"/>
    <path d="M70 32Q78 33 84 24 100 24 110 31L108 52Q105 64 90 69 76 65 72 53Z" fill="url(#bt-skin)" stroke="#986449" strokeWidth=".65"/>
    <path d="M68 40Q61 35 65 47 67 53 72 51M111 40Q119 35 115 47 113 53 109 51" fill="url(#bt-skin)" stroke="#b2795b" strokeWidth=".6"/>
    <path d="M69 35Q67 20 78 14 97 3 110 18L114 34Q109 25 101 22 83 32 69 35Z" fill="#292520"/>
    <path d="M74 38Q80 35 85 38M96 38Q101 35 106 38" fill="none" stroke="#634332" strokeWidth="1.4" strokeLinecap="round"/>
    <path d="M75 42Q80 39 84 42M97 42Q102 39 106 42" fill="none" stroke="#3e3026" strokeWidth="1.2" strokeLinecap="round"/>
    <circle cx="80" cy="42" r="1.3" fill="#27251f"/><circle cx="102" cy="42" r="1.3" fill="#27251f"/>
    <path d="M91 41L88 49Q90 51 93 49M84 56Q91 59 98 56" fill="none" stroke="#8c5942" strokeWidth="1.1" strokeLinecap="round"/>
    <path d="M35 108L51 88 62 95 54 108 73 111 72 118 46 117Q37 116 35 108Z" fill="#34433a" stroke="#64756b" strokeWidth=".8"/>
    <path d="M66 108L76 108 82 113 74 119 64 117Z" fill="url(#bt-shirt)"/>
    <path d="M77 109Q83 106 94 111L99 114Q96 119 86 118L77 117Z" fill="url(#bt-skin)"/>
    <g key={version} className={dealing?"bt-dealer-arm bt-dealer-arm-moving":"bt-dealer-arm"}>
      <path d="M143 108L129 88 117 95 126 108 108 111 109 118 135 117Q143 116 143 108Z" fill="#34433a" stroke="#64756b" strokeWidth=".8"/>
      <path d="M114 108L105 108 100 113 107 119 117 117Z" fill="url(#bt-shirt)"/>
      <path d="M105 109Q99 106 88 111L83 114Q86 119 96 118L105 117Z" fill="url(#bt-skin)"/>
    </g>
    <path d="M18 120Q90 113 162 120" fill="none" stroke="#c6a66d" strokeWidth="1.5" opacity=".75"/>
  </svg>;
}

function PlayingCard({card,index,kind,animate,reveal}:{card:Card|null;index:number;kind:"dealer"|"player";animate:boolean;reveal:boolean}){
  const style={"--bt-delay":Math.min(index*115,345)+"ms","--bt-index":index} as CSSProperties;
  return <div style={style} className={"bt-card-slot"+(animate?(reveal?" bt-reveal":" bt-deal-"+kind):"")}>
    {!card?<div className="bt-card bt-card-back" role="img" aria-label="Carta oculta"><span>H2</span></div>:
    <div className={"bt-card"+(red(card.suit)?" bt-card-red":"")} role="img" aria-label={card.rank+" "+suits[card.suit]}>
      <span className="bt-card-index"><b>{card.rank}</b><small>{suits[card.suit]}</small></span>
      <strong className="bt-card-pip">{suits[card.suit]}</strong>
      <span className="bt-card-index bt-card-index-bottom"><b>{card.rank}</b><small>{suits[card.suit]}</small></span>
    </div>}
  </div>;
}
function Hand({cards,roomId,kind,motion}:{cards:(Card|null)[];roomId:string;kind:"dealer"|"player";motion:TableMotion|null}){
  const animate=motion?.roomId===roomId;
  return <div className={"bt-hand"+(cards.length>4?" bt-hand-many":"")}>
    {cards.length?cards.map((card,i)=><PlayingCard key={roomId+":"+kind+":"+i+":"+cardKey(card)} card={card} index={i} kind={kind} animate={!!animate&&(!!motion?.dealing||!!motion?.reveal&&kind==="dealer"&&i===1)} reveal={kind==="dealer"&&i===1&&!!motion?.reveal}/>):<div className="bt-hand-empty" aria-label="Aguardando cartas"><span>♠</span><span>♣</span></div>}
  </div>;
}
export default function BlackjackTable({room,multiplayer,motion}:{room:PublicRoom|null|undefined;multiplayer:boolean;motion:TableMotion|null}){
  const self=room?.seats[room.self],otherSeats=room?.mode==="multiplayer"?room.seats.filter((_,i)=>i!==room.self):[];
  const dealer=room?.dealer??[],dealerVisible=dealer.filter((c):c is Card=>c!==null);
  const dealerPoints=dealerVisible.length?(room?.phase==="finished"?handValue(dealerVisible)+" pts":handValue(dealerVisible)+" + ?"):"—";
  const roundId=room?.id??"idle";
  const anim=motion?.roomId===roundId&&motion.dealing;
  const outcomes={win:"Vitória",blackjack:"Blackjack",push:"Empate",loss:"Derrota"} as const;
  return <section className={"bt-stage"+(anim?" bt-stage-dealing":"")+(motion?.reveal?" bt-stage-reveal":"")} aria-label="Mesa de Blackjack com dealer virtual">
    <div className="bt-table-rail"><div className="bt-felt">
      <div className="bt-dealer-zone">
        <div className="bt-dealer-side">
          <DealerPortrait dealing={!!anim} version={motion?motion.roomId+":"+motion.revision:"idle"}/>
          <div className="bt-dealer-name"><i/> DEALER VIRTUAL</div>
        </div>
        <div className="bt-dealer-hand">
          <div className="bt-hand-head"><span>CASA</span><b>{dealerPoints}</b></div>
          <Hand cards={dealer} roomId={roundId} kind="dealer" motion={motion}/>
        </div>
        <div className={"bt-deck"+(anim?" bt-deck-active":"")} aria-hidden="true"><i/><i/><i/><span>H2</span></div>
      </div>
      <div className="bt-felt-mark" aria-hidden="true"><span/><div><b>BLACKJACK 21</b><small>DEALER PARA EM 17</small></div><span/></div>
      {multiplayer&&<div className="bt-seats" aria-label="Outros jogadores">{Array.from({length:4},(_,i)=>{
        const s=otherSeats[i];
        const turn=room?.turn!==null&&room?.turn!==undefined&&room.seats[room.turn]===s;
        return <div key={i} className={"bt-seat"+(s?" bt-seat-active":"")+(turn?" bt-seat-turn":"")}>
          <span>{s?.label??"Livre"}</span>
          {s?<><div className="bt-mini-cards">{s.cards.map((c,j)=><span key={j} className={red(c.suit)?"bt-mini-red":""}>{c.rank}{suits[c.suit]}</span>)}</div><b>{s.cards.length?handValue(s.cards)+" pts":"Aguardando"}</b>{s.outcome&&<small>{outcomes[s.outcome]}</small>}</>:<i>+</i>}
        </div>;
      })}</div>}
      <div className="bt-player-zone">
        <div className="bt-hand-head"><span>SUAS CARTAS</span><b>{self?.cards.length?handValue(self.cards)+" pts":"—"}</b></div>
        <Hand cards={self?.cards??[]} roomId={roundId} kind="player" motion={motion}/>
      </div>
    </div></div>
  </section>;
}
