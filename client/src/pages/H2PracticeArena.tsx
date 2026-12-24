import {useCallback,useEffect,useRef,useState,type ReactNode,type CSSProperties,type PointerEvent as ReactPointerEvent} from "react";
import {trpc} from "@/lib/trpc";
import H2SharedDraw from "./H2SharedDraw";
import {ConnectionNotice,DecisionClock,RoomLobby,StakePanel,RoundNotice} from "./H2MultiplayerUX";
import {ArrowLeft,RotateCcw,Spade,ArrowDown,Layers,Plus,Shuffle,Volume2,VolumeX} from "lucide-react";
import {H2_GAMES,type H2GameId,type PracticeGameId} from "@shared/h2GameCatalog";
import {cardLabel,rankLabel,suitLabel,TRUCO_RANKS,startPoker,drawPoker,pokerScore,POKER_HANDS,startDomino,dominoAction,advanceDominoCpu,dominoSides,dominoTap,WHEEL,rouletteColor,spinWheel,type Card,type Tile,type TrucoVariant,type TrickResult} from "@shared/h2PracticeGames";
import {startTranca,trancaAction,advanceTrancaCpu,trancaScore,blackThree,validMeld,type TrancaAction} from "@shared/h2Tranca";
import "./H2PracticeArena.css";
import {useH2TableMotion,prefersReducedMotion} from "./useH2TableMotion";
import {usePracticeSave,useForegroundStep} from "./usePracticeSave";
import {PracticeAudio,usePracticeAudio,useTableAudio} from "./useH2PracticeAudio";
import {isTrucoSave,isPokerSave,isDominoSave,isTrancaSave,isWheelSave,type WheelSave} from "@shared/h2PracticeSave";
import {createTrucoMatch,advanceTrucoCpu,playMatchCard,offerRaise,acceptRaise,runTruco,nextRaise,nextTrucoHand,matchWinner,type TrucoMatch} from "@shared/h2TrucoMatch";
const strings=(v:unknown):v is string[]=>Array.isArray(v)&&v.length<=104&&v.every(x=>typeof x==="string"&&x.length<=80);
const nullableId=(v:unknown):v is string|null=>v===null||typeof v==="string"&&v.length<=80;
const optionalTarget=(v:unknown):v is number|null=>v===null||typeof v==="number"&&Number.isSafeInteger(v)&&v>0;
const sortMode=(v:unknown):v is "suit"|"rank"=>v==="suit"||v==="rank";
function SaveNotice({failed}:{failed:boolean}){return failed?<p role="alert" className="h2p-save-alert">Não foi possível salvar neste navegador. A partida pode se perder ao sair.</p>:null;}

const outcomeLabel=(result:TrickResult)=>result==="player"?"Você venceu":result==="cpu"?"Computador venceu":"Empate";
type DropAction=(zone:string)=>void;
function usePieceGesture(onDrop?:DropAction){
 const drag=useRef<{id:number;x:number;y:number;moving:boolean}|null>(null);
 const suppress=useRef(false);
 function reset(el:HTMLElement){el.style.removeProperty("translate");delete el.dataset.dragging;}
 return {
  onPointerDown:(e:ReactPointerEvent<HTMLButtonElement>)=>{
   if(!onDrop||e.button!==0)return;
   suppress.current=false;drag.current={id:e.pointerId,x:e.clientX,y:e.clientY,moving:false};
   e.currentTarget.setPointerCapture(e.pointerId);
  },
  onPointerMove:(e:ReactPointerEvent<HTMLButtonElement>)=>{
   const d=drag.current;if(!d||d.id!==e.pointerId)return;
   const dx=e.clientX-d.x,dy=e.clientY-d.y;
   if(!d.moving&&Math.hypot(dx,dy)<9)return;
   d.moving=true;suppress.current=true;e.currentTarget.dataset.dragging="true";
   e.currentTarget.style.translate=dx+"px "+dy+"px";
  },
  onPointerUp:(e:ReactPointerEvent<HTMLButtonElement>)=>{
   const d=drag.current;if(!d||d.id!==e.pointerId)return;drag.current=null;
   const el=e.currentTarget;
   if(d.moving){
    el.style.pointerEvents="none";
    const zone=document.elementFromPoint(e.clientX,e.clientY)?.closest<HTMLElement>("[data-drop-zone]")?.dataset.dropZone;
    el.style.removeProperty("pointer-events");
    if(zone)onDrop?.(zone);
    reset(el);
   }
  },
  onPointerCancel:(e:ReactPointerEvent<HTMLButtonElement>)=>{drag.current=null;reset(e.currentTarget);},
  onLostPointerCapture:(e:ReactPointerEvent<HTMLButtonElement>)=>{drag.current=null;reset(e.currentTarget);},
  shouldClick:()=>{if(suppress.current){suppress.current=false;return false;}return true;}
 };
}
const PIP_LAYOUT:Record<number,number[][]>={
 2:[[50,27],[50,73]],3:[[50,25],[50,50],[50,75]],4:[[33,27],[67,27],[33,73],[67,73]],
 5:[[33,27],[67,27],[50,50],[33,73],[67,73]],6:[[33,26],[67,26],[33,50],[67,50],[33,74],[67,74]],
 7:[[33,25],[67,25],[33,50],[67,50],[50,38],[33,75],[67,75]],
 8:[[33,25],[67,25],[33,50],[67,50],[50,38],[50,62],[33,75],[67,75]],
 9:[[33,22],[67,22],[33,40],[67,40],[50,50],[33,60],[67,60],[33,78],[67,78]],
 10:[[33,22],[67,22],[33,40],[67,40],[50,31],[50,69],[33,60],[67,60],[33,78],[67,78]]
};
function CardFace({card,selected=false,onClick,onDrop}:{card:Card;selected?:boolean;onClick?:()=>void;onDrop?:DropAction}){
 const gesture=usePieceGesture(onDrop);
 const red=card.suit==="hearts"||card.suit==="diamonds",face=card.rank>=11&&card.rank<=13;
 const body=<><span className="h2p-card-rank">{rankLabel(card.rank)}<small>{suitLabel[card.suit]}</small></span>
 {PIP_LAYOUT[card.rank]?<span className="h2p-card-pips" aria-hidden="true">{PIP_LAYOUT[card.rank].map(([x,y],i)=><i key={i} style={{left:x+"%",top:y+"%"}}>{suitLabel[card.suit]}</i>)}</span>:face?<span className="h2p-court" aria-hidden="true"><b>{rankLabel(card.rank)}</b><strong>{suitLabel[card.suit]}</strong><b>{rankLabel(card.rank)}</b></span>:<strong aria-hidden="true">{suitLabel[card.suit]}</strong>}
 <span className="h2p-card-rank h2p-card-bottom" aria-hidden="true">{rankLabel(card.rank)}<small>{suitLabel[card.suit]}</small></span></>;
 const className="h2p-card"+(red?" h2p-card-red":"")+(selected?" h2p-selected":"")+(onDrop?" h2p-draggable":"");
 const props={"data-piece-id":card.id,"data-rank":card.rank,"data-suit":card.suit};
 return onClick?<button type="button" className={className} {...props} aria-label={cardLabel(card)} aria-pressed={selected} onPointerDown={gesture.onPointerDown} onPointerMove={gesture.onPointerMove} onPointerUp={gesture.onPointerUp} onPointerCancel={gesture.onPointerCancel} onLostPointerCapture={gesture.onLostPointerCapture} onClick={()=>{if(gesture.shouldClick())onClick();}}>{body}</button>:<div className={className} {...props} role="img" aria-label={cardLabel(card)}>{body}</div>;
}
function Hand({cards,selected=[],onSelect,onDrop,compact=false}:{cards:readonly Card[];selected?:readonly string[];onSelect?:(id:string)=>void;onDrop?:(id:string,zone:string)=>void;compact?:boolean}){
 const rows=Array.from({length:Math.ceil(cards.length/6)},(_,i)=>cards.slice(i*6,i*6+6));
 return <div className={"h2p-hand h2p-fan"+(compact?" h2p-fan-compact":"")}>{rows.map((row,i)=><div className="h2p-fan-row" key={i} style={{"--cards":row.length} as CSSProperties}>{row.map(card=><CardFace key={card.id} card={card} selected={selected.includes(card.id)} onClick={onSelect?()=>onSelect(card.id):undefined} onDrop={onDrop?zone=>onDrop(card.id,zone):undefined}/>)}</div>)}</div>;
}
function Backs({count,opponent="computador"}:{count:number;opponent?:string}){return <div className="h2p-backs" data-cpu-hand aria-label={count+" cartas do "+opponent}>{Array.from({length:Math.min(count,5)},(_,i)=><span key={i} className="h2p-card-back" aria-hidden="true"><Spade/><i>H2</i></span>)}<small>{count} cartas</small></div>;}
function Stock({label,count,onClick,disabled=false,kind="cards"}:{label:string;count:number;onClick:()=>void;disabled?:boolean;kind?:"cards"|"tiles"}){
 return <button className={"h2p-stock h2p-stock-"+kind} type="button" aria-label={label} disabled={disabled} onClick={onClick}><span className="h2p-stack" aria-hidden="true"><Spade/><b>H2</b></span><strong>{count}</strong><small>{label}</small></button>;
}
function Turn({children,busy=false}:{children:ReactNode;busy?:boolean}){return <div className="h2p-turn" role="status" data-busy={busy}><i aria-hidden="true"/><span>{children}</span></div>;}
function Result({result,children,title}:{result:TrickResult|null;children?:ReactNode;title?:string}){return result?<RoundNotice title={title??outcomeLabel(result)} tone={result}>{children}</RoundNotice>:null;}
const callName=(value:number,variant:TrucoVariant)=>value===(variant==="truco-paulista"?3:4)?"Truco":({6:"Seis",9:"Nove",10:"Dez",12:"Doze"} as Record<number,string>)[value]??String(value);
function Truco({variant}:{variant:TrucoVariant}){
 const [match,setMatch,saveFailed]=usePracticeSave<TrucoMatch>(variant,()=>createTrucoMatch(variant),(v):v is TrucoMatch=>isTrucoSave(v)&&v.variant===variant);
 const {tableRef,capture,deal}=useH2TableMotion();
 const audio=useTableAudio(),hand=match.hand,won=matchWinner(match);
 const cpuPending=!hand.winner&&!won&&(match.offer?.by==="player"||!match.offer&&match.turn==="cpu");
 const available=nextRaise(match,"player"),respond=match.offer?.by==="cpu";
 const canPlay=!hand.winner&&!won&&!match.offer&&match.turn==="player";
 function apply(next:TrucoMatch,kind:"card"|"none"="none"){
  if(next===match)return;
  capture(tableRef.current?.querySelector<HTMLElement>("[data-cpu-hand]"));
  const call=next.offer&&next.offer!==match.offer?callName(next.offer.value,variant)+"!":next.reason!==match.reason&&next.reason==="Pedido aceito"?"Aceito!":next.reason==="Computador correu"&&match.reason!==next.reason?"Corri.":next.reason==="Você correu"&&match.reason!==next.reason?"Corri.":next.hand.winner&&!match.hand.winner?(next.hand.winner==="player"?"Boa mão!":next.hand.winner==="cpu"?"Mão do computador.":"Empatou."):undefined;
  audio?.cue(kind,call);setMatch(next);
 }
 function play(id:string){if(canPlay)apply(playMatchCard(match,"player",id),"card");}
 function next(){
  const state=nextTrucoHand(match);if(state===match)return;
  deal(tableRef.current?.querySelector<HTMLElement>("[data-deal-source]"));audio?.cue("deal");setMatch(state);
 }
 useForegroundStep(cpuPending,420,()=>{
  const state=advanceTrucoCpu(match);apply(state,state.hand.cpu.length<hand.cpu.length?"card":"none");
 },match);
 useForegroundStep(!!hand.winner&&!won,2300,next,match);
 function reset(){if(!won&&!window.confirm("Encerrar a partida atual e começar outra?"))return;deal(tableRef.current?.querySelector<HTMLElement>("[data-deal-source]"));audio?.cue("deal");setMatch(createTrucoMatch(variant));}
 const played=match.playerCard||match.cpuCard?[match.playerCard,match.cpuCard]:hand.last??[null,null];
 return <>
 <SaveNotice failed={saveFailed}/>
 <section ref={tableRef} className="h2p-table h2p-truco" data-round={match.round} data-phase={hand.winner?"finished":cpuPending?"cpu":respond?"offer":"play"}>
 <div className="h2p-score" aria-label={"Placar: você "+match.score[0]+", computador "+match.score[1]}><div><small>VOCÊ</small><b>{match.score[0]}</b></div><span>ATÉ 12 · MÃO {match.round}</span><div><small>COMPUTADOR</small><b>{match.score[1]}</b></div></div>
  <div className="h2p-lane h2p-opponent"><span>COMPUTADOR</span><Backs count={hand.cpu.length}/></div>
  <div className="h2p-trick-center"><div className="h2p-truco-rule" data-deal-source><small>{hand.vira?"VIRA":"MANILHAS FIXAS"}</small>{hand.vira?<CardFace card={hand.vira}/>:<b>4♣ · 7♥<br/>A♠ · 7♦</b>}<span>{hand.vira?"Manilha "+rankLabel(TRUCO_RANKS[(TRUCO_RANKS.indexOf(hand.vira.rank)+1)%10]):"Maior → menor"}</span></div>
  <div className="h2p-played" data-drop-zone="trick">{played.some(Boolean)?played.map((c,i)=><div key={i}>{c?<CardFace card={c}/>:<span className="h2p-empty-card" aria-hidden="true"/>}</div>):<div className="h2p-empty-slot"><Spade size={26}/><span>Jogue uma carta aqui</span></div>}</div></div>
  <div className="h2p-tricks h2p-trick-lights" aria-label="Resultado das vazas">{[0,1,2].map(i=><span key={i} role="img" aria-label={hand.tricks[i]==="player"?"Vaza vencida":hand.tricks[i]==="cpu"?"Vaza perdida":hand.tricks[i]==="tie"?"Vaza empatada":"Vaza pendente"} data-winner={hand.tricks[i]??"pending"}/>)}</div>
  <Turn busy={cpuPending}>{hand.winner?(won?"Partida encerrada":"Preparando próxima mão…"):respond?callName(match.offer!.value,variant)+"! · Aceitar, aumentar ou correr":cpuPending?"Computador está jogando":match.reason||"Sua vez · toque ou arraste uma carta"}</Turn>
  <div className="h2p-lane h2p-player"><span>SUAS CARTAS · MÃO VALE {match.value}</span><Hand cards={hand.player} onSelect={canPlay?play:undefined} onDrop={canPlay?(id,zone)=>{if(zone==="trick")play(id)}:undefined}/></div>
  {!hand.winner&&!won&&<div className="h2p-truco-controls" aria-label="Decisões da mão">
    {respond&&<button type="button" onClick={()=>apply(acceptRaise(match,"player"))}>Aceitar {match.offer!.value}</button>}
    <button type="button" disabled={available===null} onClick={()=>apply(offerRaise(match,"player"))}>{available===null?"Aumentar":callName(available,variant)}</button>
    <button type="button" className="h2p-run" disabled={!canPlay&&!respond} onClick={()=>apply(runTruco(match,"player"))}>Correr</button>
  </div>}
 <Result result={won??hand.winner} title={won?undefined:hand.winner==="player"?"Mão vencida":hand.winner==="cpu"?"Mão perdida":"Mão empatada"}><span>{won?"Partida concluída.":match.reason+" · "+match.value+" ponto(s)."}</span></Result>
 </section>
 <div className="h2p-actions"><button type="button" className="h2p-secondary" onClick={reset}><RotateCcw size={16}/> Nova partida</button></div>
 <details className="h2p-help"><summary>Regras do treino</summary><p>Treino individual até 12 pontos. {variant==="truco-paulista"?"Manilha após a vira. Mão vale 1, com aumentos para 3, 6, 9 e 12.":"Manilhas fixas (4♣, 7♥, A♠, 7♦). Mão vale 2, com aumentos para 4, 6, 10 e 12."} Aceitar confirma os pontos; correr concede os pontos anteriormente aceitos ao adversário. Não há troca livre de cartas, duplas, mãos especiais ou dinheiro. A próxima mão começa automaticamente; a partida termina ao atingir 12 pontos.</p></details>
 </>;
}
function Poker(){
 const [hand,setHand,saveFailed]=usePracticeSave("poker",startPoker,isPokerSave),[selected,setSelected]=usePracticeSave<string[]>("poker-selection",()=>[],strings);
 const audio=useTableAudio();
 const {tableRef,capture}=useH2TableMotion();
 const stockRef=useRef<HTMLDivElement>(null);
 const toggle=(id:string)=>setSelected(old=>old.includes(id)?old.filter(x=>x!==id):[...old,id]);
 function exchange(ids=selected){if(hand.winner)return;capture(stockRef.current);audio?.cue("deal");setHand(drawPoker(hand,ids));setSelected([]);}
 function reset(){capture(stockRef.current);audio?.cue("deal");setHand(startPoker());setSelected([]);}
 return <>
 <SaveNotice failed={saveFailed}/>
 <section ref={tableRef} className="h2p-table h2p-poker">
  <div className="h2p-lane h2p-opponent"><span>COMPUTADOR</span>{hand.winner?<><Hand cards={hand.cpu}/><b>{POKER_HANDS[pokerScore(hand.cpu)[0]]}</b></>:<Backs count={5}/>}</div>
  <div className="h2p-poker-center"><div ref={stockRef} data-deal-source data-drop-zone="exchange"><Stock count={hand.stock.length} label={hand.winner?"Baralho encerrado":selected.length?"Trocar cartas":"Manter e revelar"} disabled={!!hand.winner} onClick={()=>exchange()}/></div><div className="h2p-table-emblem"><Spade size={32}/><span>FIVE-CARD DRAW</span><small>{hand.winner?"Rodada concluída":selected.length?selected.length+" selecionada(s)":"Selecione cartas para trocar"}</small></div></div>
  <Turn>{hand.winner?"Mãos reveladas":"Toque nas cartas e depois no baralho"}</Turn>
  <div className="h2p-lane h2p-player"><span>SUAS CARTAS</span><Hand cards={hand.player} selected={selected} onSelect={hand.winner?undefined:toggle} onDrop={hand.winner?undefined:(id,zone)=>{if(zone==="exchange")exchange([...new Set([...selected,id])]);}}/><b>{POKER_HANDS[pokerScore(hand.player)[0]]}</b></div>
 <Result result={hand.winner}/>
 </section>
 <div className="h2p-actions">{hand.winner?<button type="button" onClick={reset}>Nova mão</button>:<button type="button" onClick={()=>exchange([])}>Manter e revelar mão</button>}</div>
 <details className="h2p-help"><summary>Classificação das mãos</summary><p>Da mais forte à mais fraca: { [...POKER_HANDS].reverse().join(" · ") }. Empates são resolvidos pelas cartas de desempate. Treino individual, sem fichas ou apostas.</p></details>
 </>;
}
const dots:Record<number,number[]>={0:[],1:[4],2:[0,8],3:[0,4,8],4:[0,2,6,8],5:[0,2,4,6,8],6:[0,2,3,5,6,8]};
function Pips({n}:{n:number}){return <span className="h2p-pips" aria-hidden="true">{Array.from({length:9},(_,i)=><i key={i} data-dot={dots[n].includes(i)}/>)}</span>}
function TileFace({tile,selected=false,onClick,onDrop,playable}:{tile:Tile;selected?:boolean;onClick?:()=>void;onDrop?:DropAction;playable?:boolean}){
 const gesture=usePieceGesture(onDrop);
 const body=<><Pips n={tile.a}/><Pips n={tile.b}/></>,label=tile.a+"-"+tile.b;
 return onClick?<button className={"h2p-tile"+(selected?" h2p-selected":"")+(onDrop?" h2p-draggable":"")} data-piece-id={tile.id} data-double={tile.a===tile.b} data-playable={playable} type="button" disabled={playable===false} aria-label={label} aria-pressed={selected} onPointerDown={gesture.onPointerDown} onPointerMove={gesture.onPointerMove} onPointerUp={gesture.onPointerUp} onPointerCancel={gesture.onPointerCancel} onLostPointerCapture={gesture.onLostPointerCapture} onClick={()=>{if(gesture.shouldClick())onClick();}}>{body}</button>:<div className="h2p-tile" data-piece-id={tile.id} data-double={tile.a===tile.b} role="img" aria-label={label}>{body}</div>;
}
type DominoEnd="left"|"right";
/** Both touch targets lie directly on the exposed end of the actual chain.
 *  No separate left/right action panel. Inactive targets still accept a
 *  dragged playable tile via the existing drop-zone gesture. */
function DominoChain({chain,selected,enabled,onPlace}:{chain:readonly Tile[];selected?:Tile;enabled:boolean;onPlace:(side:DominoEnd)=>void}){
 const sides=enabled&&selected?dominoSides(selected,chain):[];
 const tip=(side:DominoEnd)=> <button type="button" className={"h2p-domino-tip h2p-domino-tip-"+side} data-drop-zone={side} data-open={sides.includes(side)} aria-label={side==="left"?"Encaixar na ponta esquerda":"Encaixar na ponta direita"} disabled={!sides.includes(side)} onClick={()=>onPlace(side)}>{sides.includes(side)&&<span aria-hidden="true">+</span>}</button>;
 return <div className="h2p-domino-chain" aria-label="Peças na mesa">
  {chain.length?chain.map((t,i)=><div className="h2p-chain-piece" key={t.id} data-first={i===0} data-last={i===chain.length-1}><TileFace tile={t}/>{i===0&&tip("left")}{i===chain.length-1&&tip("right")}</div>):<div className="h2p-empty-slot" data-drop-zone="right">Mesa vazia · toque em uma peça para jogar</div>}
 </div>;
}
function Domino(){
 const [state,setState,saveFailed]=usePracticeSave("domino",startDomino,isDominoSave),[selected,setSelected]=usePracticeSave<string|null>("domino-selection",()=>null,nullableId);
 const audio=useTableAudio();
 const {tableRef,capture}=useH2TableMotion();
 const stockRef=useRef<HTMLDivElement>(null),opponentRef=useRef<HTMLDivElement>(null);
 const tile=state.player.find(t=>t.id===selected);
 const hasMove=state.player.some(t=>dominoSides(t,state.chain).length),locked=!!state.winner||!!state.cpuPending;
 function act(action:Parameters<typeof dominoAction>[1]){
  if(locked)return;
  const next=dominoAction(state,action,!prefersReducedMotion());if(next===state)return;
  capture(action.type==="draw"?stockRef.current:opponentRef.current);audio?.cue("tile");setState(next);setSelected(null);
 }
 useForegroundStep(!!state.cpuPending,360,()=>{capture(opponentRef.current);audio?.cue("tile");setState(advanceDominoCpu(state));},state);
 function place(side:"left"|"right",id=selected){if(id)act({type:"place",id,side});}
 function choose(t:Tile){if(locked)return;const decision=dominoTap(t,state.chain);if(decision==="choose")setSelected(old=>old===t.id?null:t.id);else if(decision)place(decision,t.id); }
 return <>
 <SaveNotice failed={saveFailed}/>
 <section ref={tableRef} className="h2p-table h2p-domino" data-phase={state.cpuPending?"cpu":state.winner?"finished":"play"}>
 <div className="h2p-score"><div><small>SUAS PEÇAS</small><b>{state.player.length}</b></div><span>DUPLO-SEIS</span><div><small>COMPUTADOR</small><b>{state.cpu.length}</b></div></div>
 <div className="h2p-domino-opponent" ref={opponentRef}><span>COMPUTADOR</span><div aria-hidden="true">{Array.from({length:Math.min(state.cpu.length,7)},(_,i)=><i key={i}/>)}</div><small>{state.cpu.length} peças</small></div>
 <div className="h2p-domino-board"><DominoChain chain={state.chain} selected={tile} enabled={!locked} onPlace={place}/>
 <div className="h2p-domino-tools" ref={stockRef} data-deal-source><Stock kind="tiles" count={state.stock.length} label="Comprar peça" disabled={locked||hasMove||!state.stock.length} onClick={()=>act({type:"draw"})}/></div></div>
 <Turn busy={!!state.cpuPending}>{tile&&dominoTap(tile,state.chain)==="choose"&&!locked?"Toque na ponta destacada da mesa":state.note}</Turn>
 <div className="h2p-lane h2p-player"><span>{state.winner?"SUAS PEÇAS · partida concluída":state.cpuPending?"SUAS PEÇAS · aguarde":"SUAS PEÇAS · toque para selecionar"}</span><div className="h2p-hand h2p-domino-hand">{state.player.map(t=><TileFace key={t.id} tile={t} selected={t.id===selected} playable={!locked&&dominoSides(t,state.chain).length>0} onClick={locked?undefined:()=>choose(t)} onDrop={locked||!dominoSides(t,state.chain).length?undefined:zone=>{if(zone==="left"||zone==="right")place(zone,t.id)}}/>)}</div></div>
 <Result result={state.winner}><span>{state.note}</span></Result>
 </section>
 <div className="h2p-actions">{!locked&&!hasMove&&!state.stock.length&&<button type="button" onClick={()=>act({type:"pass"})}>Passar</button>}<button type="button" className="h2p-secondary" disabled={!!state.cpuPending} onClick={()=>{capture(stockRef.current);setState(startDomino());setSelected(null)}}>Nova partida</button></div>
 <details className="h2p-help"><summary>Regras do treino</summary><p>Dominó duplo-seis com 28 peças. Toque na peça: se houver uma única ponta válida, ela encaixa automaticamente. Com duas pontas possíveis, toque diretamente na ponta destacada. Também é possível arrastar a peça. Compre se não houver jogada e passe quando o monte acabar. Vence quem termina as peças ou, no bloqueio, quem soma menos pontos nas peças restantes.</p></details>
 </>;
}
const wheelSectors="conic-gradient(from -4.864864deg,"+WHEEL.map((n,i)=>{const color=rouletteColor(n)==="red"?"#a72c41":rouletteColor(n)==="green"?"#217b53":"#151b25";return color+" "+(i*360/37)+"deg "+((i+1)*360/37)+"deg";}).join(",")+")";
function Roulette(){
 const [wheel,setWheel,saveFailed]=usePracticeSave<WheelSave>("roulette",()=>({number:null,prediction:null,rotation:0,pending:null}),isWheelSave);
 const {number,prediction,rotation,pending}=wheel;const audio=useTableAudio();
 function draw(){if(pending!==null)return;const result=spinWheel();
  const angle=360-WHEEL.indexOf(result as typeof WHEEL[number])*360/37;
  audio?.cue("wheel");
  if(prefersReducedMotion()){setWheel({...wheel,rotation:angle,number:result,pending:null});return;}
  setWheel({...wheel,rotation:Math.ceil(rotation/360)*360+360+angle,pending:result,number:null});
 }
 useForegroundStep(pending!==null,640,()=>setWheel({...wheel,number:pending,pending:null}),wheel);
 const colors={red:"Vermelho",black:"Preto",green:"Zero"};
 return <>
 <SaveNotice failed={saveFailed}/>
 <section className="h2p-table h2p-roulette">
 <div className="h2p-wheel" role="img" aria-label={number===null?"Roleta europeia de 37 casas":"Roleta europeia · "+number+" · "+colors[rouletteColor(number)]}>
 <div className="h2p-wheel-viewport"><div className="h2p-wheel-ring" style={{transform:"rotate("+rotation+"deg)","--wheel-sectors":wheelSectors} as CSSProperties}>{WHEEL.map((n,i)=><span key={n} className={"h2p-wheel-pocket h2p-pocket-"+rouletteColor(n)} style={{"--i":i} as CSSProperties} data-current={number===n}>{n}</span>)}</div></div><span className="h2p-wheel-marker" aria-hidden="true"/>
 <div className="h2p-wheel-center"><small>RESULTADO</small><b>{number??"—"}</b><span>{number===null?"0–36":colors[rouletteColor(number)]}</span></div></div>
 <div className="h2p-wheel-status" role="status">{pending!==null?"Sorteando…":number===null?"Escolha uma cor ou sorteie":prediction?(rouletteColor(number)===prediction?"Previsão correta":"Previsão diferente do resultado"):number+" · "+colors[rouletteColor(number)]}</div>
 {number!==null&&pending===null&&<RoundNotice title={number+" · "+colors[rouletteColor(number)]} tone={prediction?(rouletteColor(number)===prediction?"player":"cpu"):"neutral"} eventKey={String(rotation)} inline={false}/>}
 </section>
 <div className="h2p-actions h2p-predictions">{(["red","black","green"] as const).map(c=><button key={c} type="button" className="h2p-secondary" aria-pressed={prediction===c} disabled={pending!==null} onClick={()=>setWheel({...wheel,prediction:c,number:null})}>{colors[c]}</button>)}</div>
 <div className="h2p-actions"><button type="button" disabled={pending!==null} onClick={draw}>Sortear número</button></div>
 <details className="h2p-help"><summary>Probabilidades</summary><p>18 vermelhos, 18 pretos e um zero. Cada sorteio é independente. Escolher uma cor serve apenas como exercício de previsão; não muda o resultado nem movimenta créditos.</p></details>
 </>;
}
const suitOrder=["clubs","diamonds","spades","hearts"];
function sortedHand(cards:Card[],by:"suit"|"rank"){return [...cards].sort((a,b)=>by==="suit"?suitOrder.indexOf(a.suit)-suitOrder.indexOf(b.suit)||a.rank-b.rank||a.id.localeCompare(b.id):a.rank-b.rank||suitOrder.indexOf(a.suit)-suitOrder.indexOf(b.suit)||a.id.localeCompare(b.id));}
function orderedMeld(cards:Card[]){
 const natural=cards.filter(c=>c.rank!==2).sort((a,b)=>a.rank-b.rank||suitOrder.indexOf(a.suit)-suitOrder.indexOf(b.suit));
 const wild=cards.find(c=>c.rank===2);
 if(!wild||natural.every(c=>c.rank===natural[0].rank))return wild?[...natural,wild]:natural;
 const gap=natural.findIndex((c,i)=>i>0&&c.rank-natural[i-1].rank>1);
 if(gap>=0)return [...natural.slice(0,gap),wild,...natural.slice(gap)];
 return natural[0].rank>4?[wild,...natural]:[...natural,wild];
}
function Tranca(){
 const [state,setState,saveFailed]=usePracticeSave("tranca",startTranca,isTrancaSave),[selected,setSelected]=usePracticeSave<string[]>("tranca-selection",()=>[],strings),[savedTarget,saveTarget]=usePracticeSave<number|null>("tranca-target",()=>null,optionalTarget),[sort,setSort]=usePracticeSave<"suit"|"rank">("tranca-sort",()=>"suit",sortMode);
 const target=savedTarget??undefined;const setTarget=(value:number|undefined|((old:number|undefined)=>number|undefined))=>saveTarget(old=>(typeof value==="function"?value(old??undefined):value)??null);
 const audio=useTableAudio();
 const {tableRef,capture}=useH2TableMotion();
 const stockRef=useRef<HTMLDivElement>(null),pileRef=useRef<HTMLDivElement>(null),cpuRef=useRef<HTMLDivElement>(null);
 const top=state.discard.at(-1),finished=state.phase==="finished",locked=finished||state.phase==="cpu";
 const selection=state.player.hand.filter(c=>selected.includes(c.id));
 const canLower=state.phase==="play"&&!!selection.length&&validMeld(selection);
 function toggle(id:string){if(locked)return;setSelected(old=>old.includes(id)?old.filter(x=>x!==id):[...old,id]);}
 function act(action:TrancaAction){
  if(locked)return;
  const next=trancaAction(state,action,!prefersReducedMotion());
  const changed=next.phase!==state.phase||next.player.hand.map(c=>c.id).join()!==state.player.hand.map(c=>c.id).join()||next.discard.map(c=>c.id).join()!==state.discard.map(c=>c.id).join();
  if(changed){
   capture(action.type==="draw"?stockRef.current:action.type==="pile"?pileRef.current:cpuRef.current);audio?.cue("card");
   setSelected([]);setTarget(undefined);
  }
  setState(next);
 }
 useForegroundStep(state.phase==="cpu",380,()=>{capture(cpuRef.current);audio?.cue("card");setState(advanceTrancaCpu(state));},state);
 function pileAction(ids=selected){
  if(state.phase==="draw")act({type:"pile",ids,target});
  else if(state.phase==="play"&&ids.length===1)act({type:"discard",id:ids[0]});
 }
 function drop(id:string,zone:string){
  if(locked)return;
  const ids=[...new Set([...selected,id])];
  if(zone==="discard"){
   if(state.phase==="play")act({type:"discard",id});
   else pileAction(ids);
  }else if(zone==="meld:new")act({type:"meld",ids});
  else if(zone.startsWith("meld:"))act({type:"meld",ids,target:Number(zone.slice(5))});
 }
 function groups(seat:typeof state.player,interactive:boolean){return <div className="h2p-melds">{seat.melds.map(m=><div className="h2p-meld" key={m.id} data-drop-zone={interactive?"meld:"+m.id:undefined} data-selected={interactive&&target===m.id}><button type="button" className="h2p-meld-title" disabled={!interactive||locked} aria-pressed={interactive&&target===m.id} onClick={()=>{if(state.phase==="play"&&selected.length)act({type:"meld",ids:selected,target:m.id});else setTarget(old=>old===m.id?undefined:m.id)}}>{m.cards.length>=7?(m.cards.some(c=>c.rank===2)?"Canastra suja":"Canastra limpa"):"Jogo "+m.id} · {m.cards.length}</button><Hand cards={orderedMeld(m.cards)} compact/></div>)}</div>}
 function reset(){capture(stockRef.current);setState(startTranca());setSelected([]);setTarget(undefined);}
 return <>
 <SaveNotice failed={saveFailed}/>
 <section ref={tableRef} className="h2p-table h2p-tranca" data-phase={state.phase}>
 <div className="h2p-score"><div><small>VOCÊ</small><b>{trancaScore(state.player,state.wentOut==="player")}</b></div><span>PONTUAÇÃO</span><div><small>COMPUTADOR</small><b>{trancaScore(state.cpu,state.wentOut==="cpu")}</b></div></div>
 <div className="h2p-lane h2p-opponent" ref={cpuRef}><span>COMPUTADOR · {state.cpu.hand.length} CARTAS</span><Backs count={state.cpu.hand.length}/>{state.cpu.melds.length>0&&groups(state.cpu,false)}{state.cpu.redThrees.length>0&&<small>{state.cpu.redThrees.length} três vermelhos</small>}</div>
 <div className="h2p-tranca-piles">
 <div ref={stockRef} data-deal-source><Stock count={state.stock.length} label="Comprar monte" disabled={state.phase!=="draw"} onClick={()=>act({type:"draw"})}/></div>
 <div ref={pileRef} data-drop-zone="discard"><button type="button" className="h2p-discard-target" disabled={locked||(state.phase==="draw"?(!top||blackThree(top)):selection.length!==1)} aria-label={state.phase==="play"?"Descartar":"Comprar lixo e baixar"} onClick={()=>pileAction()}>{top?<CardFace card={top}/>:<span className="h2p-empty-card"><ArrowDown/></span>}<b>{state.discard.length}</b><small>{state.phase==="play"?"Lixo · descartar":top&&blackThree(top)?"Lixo trancado":"Lixo · comprar"}</small></button></div>
 <div className="h2p-dead"><span className="h2p-stack" aria-hidden="true"><Layers/><b>H2</b></span><b>{state.player.dead.length}</b><small>Morto</small></div>
 </div>
 <div className="h2p-lane h2p-meld-zone"><span>SEUS JOGOS · {state.player.redThrees.length} TRÊS VERMELHOS</span>{groups(state.player,true)}
 <button type="button" className="h2p-drop-meld" data-drop-zone="meld:new" disabled={!canLower||target!==undefined||locked} onClick={()=>act({type:"meld",ids:selected})}><Plus size={18}/> Baixar novo jogo</button>
 {target!==undefined&&<small>Jogo {target} selecionado · toque no jogo para acrescentar</small>}</div>
 <Turn busy={state.phase==="cpu"}>{state.phase==="draw"?"Sua vez · toque no monte ou no lixo":state.phase==="play"?"Selecione cartas e toque no jogo ou descarte":state.phase==="cpu"?"Computador está jogando":"Partida concluída"}</Turn>
 <div className="h2p-lane h2p-player"><div className="h2p-hand-caption"><span>SUAS CARTAS · {state.player.hand.length}</span><button type="button" aria-label="Ordenar cartas" onClick={()=>{capture();setSort(old=>old==="suit"?"rank":"suit")}}><Shuffle size={14}/> {sort==="suit"?"Naipes":"Valores"}</button></div><Hand cards={sortedHand(state.player.hand,sort)} selected={selected} onSelect={locked?undefined:toggle} onDrop={locked?undefined:drop}/><small>{finished?"Partida concluída":locked?"Aguarde o computador":selection.length?selection.length+" selecionada(s)":"Toque para selecionar · arraste para jogar"}</small></div>
 <Result result={state.winner}><span>{state.note}</span></Result>
 </section>
 <div className="h2p-actions"><button type="button" className="h2p-secondary" disabled={state.phase==="cpu"} onClick={reset}><RotateCcw size={16}/> Nova partida</button></div>
 <details className="h2p-help"><summary>Regras do treino</summary><p>Duas pessoas, dois baralhos, 11 cartas e um morto de 11 cartas por jogador. Baixe trincas ou sequências do mesmo naipe, com até um dois como curinga. Três vermelhos são baixados automaticamente; três pretos trancam o lixo. Sete ou mais cartas formam canastra. Para comprar o lixo, selecione as cartas e, opcionalmente, um jogo existente que use a carta do topo. Para bater depois do morto, é necessária uma canastra. O computador compra do monte e usa uma estratégia simples. É uma variante individual de treino, sem duplas ou série de partidas.</p></details>
 </>;
}
// Decorative catalog previews use the same live card and tile styling as
// the table. They are not game outcomes or a generated screenshot.
export function H2PracticePreview({game}:{game:H2GameId}){
 if(game==="domino"){
  const tiles=[{id:"preview-a",a:6,b:4},{id:"preview-b",a:4,b:3},{id:"preview-c",a:3,b:3}];
  return <div className="h2p-preview h2p-preview-domino" aria-hidden="true">{tiles.map(t=><TileFace key={t.id} tile={t}/>)}</div>;
 }
 if(game==="roulette"){
  const colors={green:"#32664a",red:"#883a40",black:"#1e2722"};
  const ring=WHEEL.map((n,i)=>colors[rouletteColor(n)]+" "+(i*100/37)+"% "+((i+1)*100/37)+"%").join(",");
  return <div className="h2p-preview h2p-preview-wheel" aria-hidden="true"><div style={{background:"conic-gradient("+ring+")"}}><span>H2</span></div></div>;
 }
 const cards:Card[]=game==="tranca"?[{id:"a",rank:8,suit:"hearts"},{id:"b",rank:9,suit:"hearts"},{id:"c",rank:10,suit:"hearts"}]:game==="truco-mineiro"?[{id:"a",rank:7,suit:"diamonds"},{id:"b",rank:14,suit:"spades"},{id:"c",rank:4,suit:"clubs"}]:game==="truco-paulista"?[{id:"a",rank:3,suit:"hearts"},{id:"b",rank:7,suit:"diamonds"},{id:"c",rank:12,suit:"clubs"}]:[{id:"a",rank:12,suit:"hearts"},{id:"b",rank:13,suit:"clubs"},{id:"c",rank:14,suit:"spades"}];
 return <div className="h2p-preview h2p-preview-cards" aria-hidden="true">{cards.map(card=><CardFace key={card.id} card={card}/>)}</div>;
}
// The server is authoritative; no hidden cards or locally generated opponent moves.
function HumanTruco({variant,cpToken,solo=false}:{variant:TrucoVariant;cpToken:string;solo?:boolean}){
 const mutation=trpc.jacareDemo.humanTruco.useMutation(),mutate=mutation.mutateAsync;
 type Response=Awaited<ReturnType<typeof mutate>>;
 type Command=Parameters<typeof mutate>[0]["command"];
 const [view,setView]=useState<Response|null>(null),[error,setError]=useState(""),[busy,setBusy]=useState(false);
 const alive=useRef(false),polling=useRef(false),commandBusy=useRef(false),generation=useRef(0),pendingJoin=useRef<{id:string;stake:number}|null>(null);
 const [stake,setStake]=useState(solo?1:0);
 const {tableRef,capture}=useH2TableMotion(),audio=useTableAudio();
 const poll=useCallback(async()=>{
   if(polling.current||commandBusy.current)return;
   const epoch=generation.current;polling.current=true;
   try{
     const next=await mutate({cpToken,game:variant,mode:solo?"solo":"multiplayer",command:{kind:"status"}});
     if(alive.current&&generation.current===epoch){setView(next);setError("");}
   }catch{if(alive.current&&generation.current===epoch)setError("Conexão interrompida. Aguardando nova consulta à mesa.");}
   finally{polling.current=false;}
 },[mutate,cpToken,variant,solo]);
 useEffect(()=>{
   alive.current=true;void poll();
   const timer=window.setInterval(()=>{if(document.visibilityState==="visible")void poll();},2500);
   const focus=()=>void poll();
   window.addEventListener("focus",focus);document.addEventListener("visibilitychange",focus);
   return()=>{alive.current=false;generation.current++;clearInterval(timer);window.removeEventListener("focus",focus);document.removeEventListener("visibilitychange",focus);};
 },[poll]);
 async function send(command:Command){
   if(commandBusy.current)return;
   commandBusy.current=true;generation.current++;setBusy(true);
   try{
     capture();
     const next=await mutate({cpToken,game:variant,mode:solo?"solo":"multiplayer",command});
     if(alive.current){
       setView(next);setError("");
       if(command.kind==="join")pendingJoin.current=null;
       if(command.kind==="act"&&command.action.type==="card")audio?.cue("card");
     }
   }catch(e){if(alive.current)setError(e instanceof Error?e.message:"Não foi possível confirmar a jogada. Consulte a mesa.");}
   finally{commandBusy.current=false;if(alive.current)setBusy(false);}
 }
 const room=view?.room,state=room?.state,disabled=busy||!view||!!error;
 const join=()=>{if(disabled)return;pendingJoin.current??={id:crypto.randomUUID(),stake};void send({kind:"join",requestId:pendingJoin.current.id,stake:pendingJoin.current.stake});};
 function action(type:"start"|"leave"){if(room&&!disabled)void send({kind:type,roomId:room.id,revision:room.revision});}
 function act(value:Extract<Command,{kind:"act"}>["action"]){if(room&&!disabled)void send({kind:"act",roomId:room.id,revision:room.revision,action:value});}
 const self=room?.self??0,opponent=1-self,respond=!!state?.offer&&state.offer.seat!==self;
 const canPlay=!disabled&&room?.phase==="playing"&&state?.turn===self&&!state.offer;
 const canRun=!disabled&&room?.phase==="playing"&&(canPlay||respond);
 const played=state&&(state.played.some(Boolean)?state.played:state.last??[null,null]);
 return <>
 <StakePanel cpToken={cpToken} room={room} selected={stake} onSelect={setStake} disabled={disabled||pendingJoin.current!==null} solo={solo}/>
 <p className="h2p-demo-note">{solo?"Solo · servidor · créditos fictícios":"Multiplayer · clientes reais · créditos fictícios"}</p>
 <ConnectionNotice busy={busy} error={error} onRetry={()=>void poll()}/>
 {!view?<p className="h2p-loading" role="status">Consultando sua mesa…</p>:!room||room.phase==="cancelled"?<section className="h2p-result"><strong>{solo?"Jogue contra o computador":"Mesa para dois jogadores"}</strong><span>{solo?"Escolha o valor e inicie. A partida é salva no servidor.":"Encontre outro cliente cadastrado. Nenhum computador ocupa as vagas."}</span><div className="h2p-actions"><button type="button" disabled={disabled} onClick={join}>{solo?"Iniciar rodada solo":"Entrar na mesa multiplayer"}</button></div></section>:
 room.phase==="waiting"?<RoomLobby players={room.players} self={room.self} disabled={disabled} deadline={view.deadline} serverNow={view.serverNow} onStart={()=>action("start")} onLeave={()=>action("leave")}/>:
 state&&<>
 <section ref={tableRef} className="h2p-table h2p-truco h2p-human-truco" data-turn={room.phase==="finished"?"finished":state.handWinner!==null?"between":state.turn===self||respond?"self":"other"} data-round={state.round} data-revision={room.revision}>
 <div className="h2p-score"><div><small>VOCÊ</small><b>{state.score[self]}</b></div><span>ATÉ 12 · MÃO {state.round}</span><div><small>ADVERSÁRIO</small><b>{state.score[opponent]}</b></div></div>
   <div className="h2p-lane h2p-opponent"><span>{solo?"COMPUTADOR":"ADVERSÁRIO REAL"}</span><Backs count={state.opponentCount} opponent="adversário"/></div>
   <div className="h2p-trick-center"><div className="h2p-truco-rule"><small>{state.vira?"VIRA":"MANILHAS FIXAS"}</small>{state.vira?<CardFace card={state.vira}/>:<b>4♣ · 7♥<br/>A♠ · 7♦</b>}<span>{state.vira?"Manilha "+rankLabel(TRUCO_RANKS[(TRUCO_RANKS.indexOf(state.vira.rank)+1)%10]):"Maior → menor"}</span></div>
   <div className="h2p-played" data-drop-zone="trick">{played?.some(Boolean)?played.map((card,i)=><div key={i}>{card?<><small>{i===self?"Você":"Adversário"}</small><CardFace card={card}/></>:<span className="h2p-empty-card" aria-hidden="true"/>}</div>):<span className="h2p-empty-slot">Aguardando cartas</span>}</div></div>
   <div className="h2p-tricks h2p-trick-lights" aria-label="Resultado das vazas">{[0,1,2].map(i=>{const trick=state.tricks[i],value=trick===self?"player":trick===opponent?"cpu":trick==="tie"?"tie":"pending";return <span key={i} role="img" data-winner={value} aria-label={value==="player"?"Vaza vencida":value==="cpu"?"Vaza perdida":value==="tie"?"Vaza empatada":"Vaza pendente"}/>;})}</div>
   <Turn busy={busy}>{room.phase==="finished"?(state.winner===self?"Você venceu":"Partida encerrada"):state.handWinner!==null?"Mão concluída":respond?"Pedido de "+state.offer?.value+" pontos · responda":state.turn===self?"Sua vez":"Aguardando adversário"}</Turn>
   {view.deadline!==null&&room.phase==="playing"&&<DecisionClock deadline={view.deadline} serverNow={view.serverNow}/>}
   <div className="h2p-lane h2p-player"><span>SUAS CARTAS · MÃO VALE {state.value}</span><Hand cards={state.hand} onSelect={canPlay?id=>act({type:"card",cardId:id}):undefined} onDrop={canPlay?(id,zone)=>{if(zone==="trick")act({type:"card",cardId:id});}:undefined}/></div>
   {room.phase==="playing"&&!state.canNext&&<div className="h2p-truco-controls">{respond&&<button type="button" disabled={disabled} onClick={()=>act({type:"accept"})}>Aceitar {state.offer?.value}</button>}<button type="button" disabled={disabled||state.canRaise===null} onClick={()=>act({type:"raise"})}>{state.canRaise===null?"Aumentar":callName(state.canRaise,variant)}</button><button type="button" className="h2p-run" disabled={!canRun} onClick={()=>act({type:"run"})}>Correr</button></div>}
 {room.refunded?<RoundNotice title="Partida encerrada · devolução" tone="tie"/>:room.phase==="finished"&&state.winner!==null?<RoundNotice title={state.winner==="tie"?"Empate":state.winner===self?"Você venceu":solo?"Computador venceu":"Adversário venceu"} tone={state.winner==="tie"?"tie":state.winner===self?"player":"cpu"}/>:state.handWinner!==null&&room.phase==="playing"?<RoundNotice title={state.handWinner==="tie"?"Mão empatada":state.handWinner===self?"Mão vencida":"Mão perdida"} tone={state.handWinner==="tie"?"tie":state.handWinner===self?"player":"cpu"} eventKey={room.id+"-"+state.round}/>:null}
 </section>
 <div className="h2p-actions">
 {room.phase==="playing"&&state.canNext&&<button type="button" disabled={disabled} onClick={()=>act({type:"next"})}>Próxima mão</button>}
 {room.phase==="finished"?<button type="button" disabled={disabled} onClick={join}>{solo?"Nova rodada solo":"Nova mesa multiplayer"}</button>:<button type="button" className="h2p-secondary" disabled={disabled} onClick={()=>{if(window.confirm(solo?"Desistir desta rodada? O valor fictício utilizado não será devolvido.":"Desistir desta partida multiplayer?"))act({type:"forfeit"});}}>Desistir da partida</button>}
 </div>
 </>}
 <details className="h2p-help"><summary>{solo?"Regras do modo solo":"Regras da mesa multiplayer"}</summary><p>{solo?"Partida contra o computador até 12 pontos. Sem limite de tempo; você pode retomar depois.":"Dois clientes reais, partida até 12 pontos. Prazo de 90 segundos por decisão; a falta de resposta encerra a partida por desistência quando consultada."} O servidor distribui as cartas, verifica turnos e pedidos e conserva a partida ao sair. Os pontos da mão não são créditos. A contribuição fictícia da mesa é fixa até o fim; empate ou expiração entre mãos devolve os créditos.</p></details>
 </>;
}

// The same card and tile components as Solo; all multiplayer changes come from
// the authenticated server. Never reconstruct an opponent's hidden hand locally.
function HumanTable({game,cpToken,solo=false}:{game:"poker"|"domino"|"tranca";cpToken:string;solo?:boolean}){
 const mutation=trpc.jacareDemo.humanTable.useMutation(),mutate=mutation.mutateAsync;
 type Response=Awaited<ReturnType<typeof mutate>>;
 type Command=Parameters<typeof mutate>[0]["command"];
 type Action=Extract<Command,{kind:"act"}>["action"];
 const [view,setView]=useState<Response|null>(null),[error,setError]=useState(""),[busy,setBusy]=useState(false);
 const [selected,setSelected]=useState<string[]>([]),[target,setTarget]=useState<number|undefined>(),[sort,setSort]=useState<"suit"|"rank">("suit");
 const alive=useRef(false),polling=useRef(false),commandBusy=useRef(false),generation=useRef(0),pendingJoin=useRef<{id:string;stake:number}|null>(null);
 const [stake,setStake]=useState(solo?1:0);
 const {tableRef,capture}=useH2TableMotion(),audio=useTableAudio();
 const poll=useCallback(async()=>{
   if(polling.current||commandBusy.current)return;
   const epoch=generation.current;polling.current=true;
   try{
     const next=await mutate({cpToken,game,mode:solo?"solo":"multiplayer",command:{kind:"status"}});
     if(alive.current&&generation.current===epoch){setView(next);setError("");}
   }catch{if(alive.current&&generation.current===epoch)setError("Conexão interrompida. Aguardando nova consulta à mesa.");}
   finally{polling.current=false;}
 },[mutate,cpToken,game,solo]);
 useEffect(()=>{
   alive.current=true;void poll();
   const timer=window.setInterval(()=>{if(document.visibilityState==="visible")void poll();},2500);
   const focus=()=>void poll();window.addEventListener("focus",focus);document.addEventListener("visibilitychange",focus);
   return()=>{alive.current=false;generation.current++;clearInterval(timer);window.removeEventListener("focus",focus);document.removeEventListener("visibilitychange",focus);};
 },[poll]);
 async function send(command:Command){
   if(commandBusy.current)return;
   commandBusy.current=true;generation.current++;setBusy(true);
   try{
     capture();
     const next=await mutate({cpToken,game,mode:solo?"solo":"multiplayer",command});
     if(alive.current){
       setView(next);setError("");
       if(command.kind==="join")pendingJoin.current=null;
       if(command.kind==="act"&&command.action.type!=="forfeit")audio?.cue(game==="domino"?"tile":"card");
     }
   }catch(e){if(alive.current)setError(e instanceof Error?e.message:"Não foi possível confirmar a jogada.");}
   finally{commandBusy.current=false;if(alive.current)setBusy(false);}
 }
 const room=view?.room,state=room?.state,self=room?.self??0,disabled=busy||!view||!!error;
 const canPlay=!disabled&&room?.phase==="playing"&&state?.turn===self;
 const finished=room?.phase==="finished";
 useEffect(()=>{setSelected([]);setTarget(undefined);},[room?.id,room?.revision]);
 const join=()=>{if(disabled)return;pendingJoin.current??={id:crypto.randomUUID(),stake};void send({kind:"join",requestId:pendingJoin.current.id,stake:pendingJoin.current.stake});};
 function action(type:"start"|"leave"){if(room&&!disabled)void send({kind:type,roomId:room.id,revision:room.revision});}
 function act(value:Action){if(room&&!disabled)void send({kind:"act",roomId:room.id,revision:room.revision,action:value});}
 const toggle=(id:string)=>{if(canPlay)setSelected(old=>old.includes(id)?old.filter(x=>x!==id):[...old,id]);};
 const turnLabel=finished?"Partida concluída":state?.turn===self?"Sua vez":"Aguardando adversário";
 const result:TrickResult|null=state?.winner===null||state?.winner===undefined?null:state.winner==="tie"?"tie":state.winner===self?"player":"cpu";
 function groups(melds:{id:number;cards:Card[]}[],interactive:boolean){
   return <div className="h2p-melds">{melds.map(m=><div className="h2p-meld" key={m.id} data-drop-zone={interactive?"meld:"+m.id:undefined} data-selected={interactive&&target===m.id}>
    <button type="button" className="h2p-meld-title" disabled={!interactive||!canPlay} aria-pressed={interactive&&target===m.id} onClick={()=>{
     if(state?.game==="tranca"&&state.phase==="play"&&selected.length)act({type:"tranca-meld",ids:selected,target:m.id});
     else setTarget(old=>old===m.id?undefined:m.id);
    }}>{m.cards.length>=7?(m.cards.some(c=>c.rank===2)?"Canastra suja":"Canastra limpa"):"Jogo "+m.id} · {m.cards.length}</button><Hand cards={orderedMeld(m.cards)} compact/></div>)}</div>;
 }
 return <>
 <StakePanel cpToken={cpToken} room={room} selected={stake} onSelect={setStake} disabled={disabled||pendingJoin.current!==null} solo={solo}/>
 <p className="h2p-demo-note">{solo?"Solo · servidor · créditos fictícios":"Multiplayer · clientes reais · créditos fictícios"}</p>
 <ConnectionNotice busy={busy} error={error} onRetry={()=>void poll()}/>
 {!view?<p className="h2p-loading" role="status">Consultando sua mesa…</p>:!room||room.phase==="cancelled"?<section className="h2p-result"><strong>{solo?"Jogue contra o computador":"Mesa para dois jogadores"}</strong><span>{solo?"Escolha o valor e inicie. A partida é salva no servidor.":"Encontre outro cliente cadastrado. Nenhum computador ocupa as vagas."}</span><div className="h2p-actions"><button type="button" disabled={disabled} onClick={join}>{solo?"Iniciar rodada solo":"Entrar na mesa multiplayer"}</button></div></section>:
 room.phase==="waiting"?<RoomLobby players={room.players} self={room.self} disabled={disabled} deadline={view.deadline} serverNow={view.serverNow} onStart={()=>action("start")} onLeave={()=>action("leave")}/>:
 state&&<>
 {state.game==="poker"&&<section ref={tableRef} className="h2p-table h2p-poker h2p-human-poker" data-turn={finished?"finished":state.turn===self?"self":"other"} data-revision={room.revision}>
  <div className="h2p-lane h2p-opponent"><span>{solo?"COMPUTADOR":"ADVERSÁRIO REAL"}</span>{state.opponentHand?<><Hand cards={state.opponentHand}/><b>{state.opponentRank!==null?POKER_HANDS[state.opponentRank]:""}</b></>:<Backs count={state.opponentCount} opponent="adversário"/>}</div>
  <div className="h2p-poker-center"><div data-deal-source data-drop-zone="exchange"><Stock count={state.stockCount} label={finished?"Baralho encerrado":selected.length?"Trocar cartas":"Confirmar pelo baralho"} disabled={!canPlay} onClick={()=>act({type:"poker-draw",ids:selected})}/></div><div className="h2p-table-emblem"><Spade size={32}/><span>FIVE-CARD DRAW</span><small>{finished?"Rodada concluída":state.exchanged[self]?"Troca confirmada":canPlay?"Selecione cartas para trocar":"Aguarde sua vez"}</small></div></div>
  <Turn busy={busy}>{turnLabel}</Turn>
  <div className="h2p-lane h2p-player"><span>SUAS CARTAS</span><Hand cards={state.hand} selected={selected} onSelect={canPlay?toggle:undefined} onDrop={canPlay?(id,zone)=>{if(zone==="exchange")act({type:"poker-draw",ids:[...new Set([...selected,id])]});}:undefined}/><b>{POKER_HANDS[state.handRank]}</b></div>
  <div className="h2p-actions"><button type="button" disabled={!canPlay} onClick={()=>act({type:"poker-draw",ids:[]})}>Manter mão</button></div>
 </section>}
 {state.game==="domino"&&<><section ref={tableRef} className="h2p-table h2p-domino h2p-human-domino" data-turn={finished?"finished":state.turn===self?"self":"other"} data-revision={room.revision}>
 <div className="h2p-score"><div><small>SUAS PEÇAS</small><b>{state.hand.length}</b></div><span>DUPLO-SEIS</span><div><small>ADVERSÁRIO</small><b>{state.opponentCount}</b></div></div>
 <div className="h2p-domino-opponent"><span>{solo?"COMPUTADOR":"ADVERSÁRIO REAL"}</span><div aria-hidden="true">{Array.from({length:Math.min(state.opponentCount,7)},(_,i)=><i key={i}/>)}</div><small>{state.opponentCount} peças</small></div>
 <div className="h2p-domino-board"><DominoChain chain={state.chain} selected={state.hand.find(t=>t.id===selected[0])} enabled={canPlay} onPlace={side=>{if(selected[0])act({type:"domino-place",id:selected[0],side});}}/>
 <div className="h2p-domino-tools" data-deal-source><Stock kind="tiles" count={state.stockCount} label="Comprar peça" disabled={!canPlay||state.hasMove||!state.stockCount} onClick={()=>act({type:"domino-draw"})}/></div></div>
 <Turn busy={busy}>{canPlay&&state.hand.some(t=>t.id===selected[0]&&dominoTap(t,state.chain)==="choose")?"Toque na ponta destacada da mesa":turnLabel}</Turn>
 <div className="h2p-lane h2p-player"><span>SUAS PEÇAS</span><div className="h2p-hand h2p-domino-hand">{state.hand.map(t=><TileFace key={t.id} tile={t} selected={t.id===selected[0]} playable={canPlay&&dominoSides(t,state.chain).length>0} onClick={canPlay?()=>{const decision=dominoTap(t,state.chain);if(decision==="choose")setSelected(old=>old[0]===t.id?[]:[t.id]);else if(decision)act({type:"domino-place",id:t.id,side:decision});}:undefined} onDrop={canPlay&&dominoSides(t,state.chain).length?zone=>{if((zone==="left"||zone==="right")&&dominoSides(t,state.chain).includes(zone))act({type:"domino-place",id:t.id,side:zone});}:undefined}/>)}</div></div>
 {!finished&&<div className="h2p-actions"><button type="button" disabled={!canPlay||state.hasMove||!!state.stockCount} onClick={()=>act({type:"domino-pass"})}>Passar</button></div>}
 </section></>}
 {state.game==="tranca"&&<><section ref={tableRef} className="h2p-table h2p-tranca h2p-human-tranca" data-turn={finished?"finished":state.turn===self?"self":"other"} data-revision={room.revision} data-phase={state.phase}>
 <div className="h2p-score"><div><small>VOCÊ</small><b>{state.me.score}</b></div><span>PONTUAÇÃO</span><div><small>ADVERSÁRIO</small><b>{state.opponent.score}</b></div></div>
  <div className="h2p-lane h2p-opponent"><span>{solo?"COMPUTADOR":"ADVERSÁRIO REAL"} · {state.opponent.handCount} CARTAS</span><Backs count={state.opponent.handCount} opponent="adversário"/>{groups(state.opponent.melds,false)}<small>{state.opponent.redThrees.length} três vermelhos</small></div>
  <div className="h2p-tranca-piles"><div data-deal-source><Stock count={state.stockCount} label="Comprar monte" disabled={!canPlay||state.phase!=="draw"} onClick={()=>act({type:"tranca-draw"})}/></div>
  <div data-drop-zone="discard"><button type="button" className="h2p-discard-target" disabled={!canPlay||(state.phase==="draw"?state.pileLocked:state.phase!=="play"||selected.length!==1)} aria-label={state.phase==="play"?"Descartar":"Comprar lixo e baixar"} onClick={()=>state.phase==="draw"?act({type:"tranca-pile",ids:selected,target}):act({type:"tranca-discard",id:selected[0]})}>{state.top?<CardFace card={state.top}/>:<span className="h2p-empty-card"><ArrowDown/></span>}<b>{state.discardCount}</b><small>{state.phase==="play"?"Lixo · descartar":state.pileLocked?"Lixo trancado":"Lixo · comprar"}</small></button></div>
  <div className="h2p-dead"><span className="h2p-stack" aria-hidden="true"><Layers/><b>H2</b></span><b>{state.me.deadCount}</b><small>Morto</small></div></div>
  <div className="h2p-lane h2p-meld-zone"><span>SEUS JOGOS · {state.me.redThrees.length} TRÊS VERMELHOS</span>{groups(state.me.melds,true)}
   <button type="button" className="h2p-drop-meld" data-drop-zone="meld:new" disabled={!canPlay||state.phase!=="play"||!validMeld(state.hand.filter(c=>selected.includes(c.id)))} onClick={()=>act({type:"tranca-meld",ids:selected})}><Plus size={18}/> Baixar novo jogo</button>
   {target!==undefined&&<small>Jogo {target} selecionado</small>}</div>
  <Turn busy={busy}>{finished?turnLabel:state.turn!==self?"Aguardando adversário":state.phase==="draw"?"Sua vez · compre do monte ou do lixo":"Sua vez · baixe jogos ou descarte"}</Turn>
  <div className="h2p-lane h2p-player"><div className="h2p-hand-caption"><span>SUAS CARTAS · {state.hand.length}</span><button type="button" aria-label="Ordenar cartas" onClick={()=>{capture();setSort(old=>old==="suit"?"rank":"suit");}}><Shuffle size={14}/> {sort==="suit"?"Naipes":"Valores"}</button></div><Hand cards={sortedHand(state.hand,sort)} selected={selected} onSelect={canPlay?toggle:undefined} onDrop={canPlay?(id,zone)=>{
   const ids=[...new Set([...selected,id])];
   if(zone==="discard"){if(state.phase==="draw"&&!state.pileLocked)act({type:"tranca-pile",ids,target});else if(state.phase==="play")act({type:"tranca-discard",id});}
   else if(state.phase==="play"&&zone==="meld:new")act({type:"tranca-meld",ids});
   else if(state.phase==="play"&&zone.startsWith("meld:"))act({type:"tranca-meld",ids,target:Number(zone.slice(5))});
  }:undefined}/>{canPlay&&<small>{selected.length?selected.length+" selecionada(s)":"Toque para selecionar · arraste para jogar"}</small>}</div>
 </section></>}
 {view.deadline!==null&&!finished&&<DecisionClock deadline={view.deadline} serverNow={view.serverNow}/>}
 {finished&&result&&<RoundNotice title={result==="player"?"Você venceu":result==="cpu"?(solo?"Computador venceu":"Adversário venceu"):"Empate"} tone={result} eventKey={room.id}><span>{state.forfeited?"Partida encerrada por desistência ou prazo.":"Confira a carteira fictícia."}</span></RoundNotice>}
 <div className="h2p-actions">{finished?<button type="button" disabled={disabled} onClick={join}>{solo?"Nova rodada solo":"Nova mesa multiplayer"}</button>:<button type="button" className="h2p-secondary" disabled={disabled} onClick={()=>{if(window.confirm(solo?"Desistir desta rodada? O valor fictício utilizado não será devolvido.":"Desistir desta partida multiplayer?"))act({type:"forfeit"});}}>Desistir da partida</button>}</div>
 </>}
 <details className="h2p-help"><summary>{solo?"Regras do modo solo":"Regras da mesa multiplayer"}</summary><p>{game==="poker"?"Cinco cartas por cliente. Cada jogador pode trocar uma vez ou manter a mão. As duas mãos são reveladas apenas depois das duas decisões.":game==="domino"?"Duplo-seis com 28 peças. Jogue nas extremidades, compre se não houver jogada e passe se o monte estiver vazio. Vence quem termina as peças ou tem menos pontos no bloqueio.":"Tranca de dois jogadores, dois baralhos e um morto por pessoa. Baixe trincas ou sequências, com até um curinga. Três pretos trancam o lixo; três vermelhos são expostos. Para bater após o morto, é necessária uma canastra."} {solo?"Sem limite de tempo no Solo.":"Prazo de 90 segundos por decisão; a falta de resposta encerra a partida quando consultada."} Nas mesas com valor, o servidor usa os créditos fictícios ao iniciar e liquida uma única vez ao encerrar.</p></details>
 </>;
}

export default function H2PracticeArena({game,onBack,cpToken}:{game:PracticeGameId;onBack:()=>void;cpToken:string}){
 const info=H2_GAMES.find(item=>item.id===game)!;
 const audio=usePracticeAudio(),[settings,setSettings]=useState(false);
 const [mode,setMode]=usePracticeSave<"solo"|"credit-solo"|"multiplayer">("mode-"+game,()=>"solo",(v):v is "solo"|"credit-solo"|"multiplayer"=>v==="solo"||v==="credit-solo"||v==="multiplayer");
 const multi=mode==="multiplayer",creditSolo=mode==="credit-solo";
 return <PracticeAudio.Provider value={audio}><main onPointerDown={()=>{if(audio.prefs.enabled)audio.unlock()}} className="h2g-skin h2p-page h2p-casino" data-game={game}><div className="h2p-shell">
 <header className="h2p-head"><button type="button" aria-label="Voltar aos jogos" onClick={onBack}><ArrowLeft/></button><div><small>{multi?"H2 GAMES · MULTIPLAYER":creditSolo?"H2 GAMES · SOLO COM FICHAS":"H2 GAMES · TREINO"}</small><h1>{info.label}</h1></div><button type="button" aria-label="Configurações de áudio" aria-expanded={settings} onClick={()=>setSettings(v=>!v)}>{audio.prefs.enabled?<Volume2/>:<VolumeX/>}</button></header>
 {settings&&<section className="h2p-audio-panel"><label><input type="checkbox" checked={audio.prefs.enabled} onChange={e=>audio.update({...audio.prefs,enabled:e.target.checked})}/> Efeitos sonoros</label><label>Volume <input type="range" min={0} max={1} step={.05} value={audio.prefs.volume} aria-label="Volume" onChange={e=>audio.update({...audio.prefs,volume:Number(e.target.value)})}/></label><label><input type="checkbox" checked={audio.prefs.voice} onChange={e=>audio.update({...audio.prefs,voice:e.target.checked})}/> Voz em português</label></section>}
 <div className="h2p-actions h2p-mode-tabs" aria-label="Modo de jogo"><button type="button" aria-pressed={mode==="solo"} onClick={()=>setMode("solo")}>Treino grátis</button><button type="button" aria-pressed={creditSolo} onClick={()=>setMode("credit-solo")}>Solo com fichas</button><button type="button" aria-pressed={multi} onClick={()=>setMode("multiplayer")}>Multiplayer</button></div>
 {(multi||creditSolo)?(game==="roulette"?<H2SharedDraw key={mode} game={game} cpToken={cpToken} solo={creditSolo}/>:game==="truco-paulista"||game==="truco-mineiro"?<HumanTruco key={mode} variant={game} cpToken={cpToken} solo={creditSolo}/>:<HumanTable key={mode} game={game} cpToken={cpToken} solo={creditSolo}/>):<>
 <p className="h2p-demo-note">Demonstração local · sem apostas, prêmios ou movimentação da carteira</p>
 {game==="truco-paulista"||game==="truco-mineiro"?<Truco variant={game}/>:game==="poker"?<Poker/>:game==="domino"?<Domino/>:game==="roulette"?<Roulette/>:<Tranca/>}
 </>}
 </div></main></PracticeAudio.Provider>;
}
