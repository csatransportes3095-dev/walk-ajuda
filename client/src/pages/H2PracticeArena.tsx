import {useState,type ReactNode,type CSSProperties} from "react";
import {ArrowLeft,RotateCcw,Info,Spade} from "lucide-react";
import {H2_GAMES,type PracticeGameId} from "@shared/h2GameCatalog";
import {cardLabel,rankLabel,suitLabel,startTruco,playTruco,trucoStrength,TRUCO_RANKS,startPoker,drawPoker,pokerScore,POKER_HANDS,startDomino,dominoAction,dominoSides,WHEEL,rouletteColor,spinWheel,type Card,type Tile,type TrucoVariant,type TrickResult} from "@shared/h2PracticeGames";
import {startTranca,trancaAction,trancaScore,blackThree,type TrancaAction} from "@shared/h2Tranca";
import "./H2PracticeArena.css";

const outcomeLabel=(result:TrickResult|null)=>result==="player"?"Você venceu":result==="cpu"?"Computador venceu":result==="tie"?"Empate":"Em andamento";
function CardFace({card,selected=false,onClick}:{card:Card;selected?:boolean;onClick?:()=>void}){
 const red=card.suit==="hearts"||card.suit==="diamonds";
 const body=<><span className="h2p-card-rank">{rankLabel(card.rank)}<small>{suitLabel[card.suit]}</small></span><strong aria-hidden="true">{suitLabel[card.suit]}</strong><span className="h2p-card-rank h2p-card-bottom" aria-hidden="true">{rankLabel(card.rank)}<small>{suitLabel[card.suit]}</small></span></>;
 const className="h2p-card"+(red?" h2p-card-red":"")+(selected?" h2p-selected":"");
 return onClick?<button type="button" className={className} aria-label={cardLabel(card)} aria-pressed={selected} onClick={onClick}>{body}</button>:<div className={className} role="img" aria-label={cardLabel(card)}>{body}</div>;
}
function Backs({count}:{count:number}){return <div className="h2p-backs" aria-label={count+" cartas do computador"}>{Array.from({length:Math.min(count,5)},(_,i)=><span key={i} className="h2p-card-back" aria-hidden="true"><Spade/></span>)}<small>{count} cartas</small></div>;}
function Result({result,children}:{result:TrickResult|null;children?:ReactNode}){return <section className="h2p-result" role="status" aria-live="polite" data-outcome={result??"idle"}><strong>{outcomeLabel(result)}</strong>{children}</section>}
function Truco({variant}:{variant:TrucoVariant}){
 const [hand,setHand]=useState(()=>startTruco(variant));
 const [score,setScore]=useState<[number,number]>([0,0]);
 const match=score[0]>=12?"player":score[1]>=12?"cpu":null;
 const value=variant==="truco-paulista"?1:2;
 function play(id:string){
   if(hand.winner||match)return;
   const next=playTruco(hand,id,variant);
   setHand(next);
   if(next.winner==="player"||next.winner==="cpu")setScore(old=>[old[0]+(next.winner==="player"?value:0),old[1]+(next.winner==="cpu"?value:0)]);
 }
 function reset(){setScore([0,0]);setHand(startTruco(variant));}
 return <>
 <div className="h2p-score"><div><small>VOCÊ</small><b>{score[0]}</b></div><span>ATÉ 12 PONTOS</span><div><small>COMPUTADOR</small><b>{score[1]}</b></div></div>
 <section className="h2p-table h2p-truco">
   <div className="h2p-lane"><span>COMPUTADOR</span><Backs count={hand.cpu.length}/></div>
   <div className="h2p-trick-center"><div className="h2p-truco-rule"><small>{hand.vira?"VIRA":"MANILHAS FIXAS"}</small>{hand.vira?<CardFace card={hand.vira}/>:<b>4♣ · 7♥ · A♠ · 7♦</b>}<span>{hand.vira?"Manilha "+rankLabel(TRUCO_RANKS[(TRUCO_RANKS.indexOf(hand.vira.rank)+1)%10]):"Da maior para a menor"}</span></div>
   <div className="h2p-played">{hand.last?<>{hand.last.map((c,i)=><div key={c.id}><small>{i===0?"Você":"CPU"}</small><CardFace card={c}/><small>Força {trucoStrength(c,variant,hand.vira)}</small></div>)}</>:<span>Escolha uma carta para a primeira vaza.</span>}</div></div>
   <div className="h2p-tricks" aria-label="Resultado das vazas">{[0,1,2].map(i=><span key={i} data-winner={hand.tricks[i]??"pending"}>{i+1} · {hand.tricks[i]==="player"?"Você":hand.tricks[i]==="cpu"?"CPU":hand.tricks[i]==="tie"?"Empate":"—"}</span>)}</div>
   <div className="h2p-lane"><span>SUAS CARTAS</span><div className="h2p-hand">{hand.player.map(c=><CardFace key={c.id} card={c} onClick={!hand.winner&&!match?()=>play(c.id):undefined}/>)}</div></div>
 </section>
 <Result result={match??hand.winner}>{match?<span>Partida concluída.</span>:hand.winner?<span>Mão encerrada · {value} ponto(s) em disputa.</span>:<span>Mão de até três vazas · {value} ponto(s).</span>}</Result>
 <div className="h2p-actions">{hand.winner&&!match&&<button type="button" onClick={()=>setHand(startTruco(variant))}>Nova mão</button>}<button type="button" className="h2p-secondary" onClick={reset}><RotateCcw size={16}/> Nova partida</button></div>
 <details className="h2p-help"><summary>Regras do treino</summary><p>Treino individual de vazas, com baralho de 40 cartas e pontuação até 12. {variant==="truco-paulista"?"A manilha é o valor seguinte ao da vira, na ordem do Truco.":"As manilhas são fixas: 4 de paus, 7 de copas, ás de espadas e 7 de ouros."} Empates seguem a prioridade da primeira vaza não empatada. Nesta modalidade de treino não há pedidos de truco, mão especial, jogo em duplas ou mão de ferro.</p></details>
 </>;
}
function Poker(){
 const [hand,setHand]=useState(()=>startPoker()),[selected,setSelected]=useState<string[]>([]);
 const toggle=(id:string)=>setSelected(old=>old.includes(id)?old.filter(x=>x!==id):[...old,id]);
 return <>
 <section className="h2p-table">
  <div className="h2p-lane"><span>COMPUTADOR</span>{hand.winner?<><div className="h2p-hand">{hand.cpu.map(c=><CardFace key={c.id} card={c}/>)}</div><b>{POKER_HANDS[pokerScore(hand.cpu)[0]]}</b></>:<Backs count={5}/>}</div>
  <div className="h2p-table-emblem"><Spade size={38}/><span>FIVE-CARD DRAW</span></div>
  <div className="h2p-lane"><span>SUAS CARTAS · {selected.length} PARA TROCAR</span><div className="h2p-hand">{hand.player.map(c=><CardFace key={c.id} card={c} selected={selected.includes(c.id)} onClick={hand.winner?undefined:()=>toggle(c.id)}/>)}</div><b>{POKER_HANDS[pokerScore(hand.player)[0]]}</b></div>
 </section>
 <Result result={hand.winner}><span>{hand.winner?"Comparação de cinco cartas, sem apostas.":"Selecione as cartas que deseja trocar ou mantenha sua mão."}</span></Result>
 <div className="h2p-actions">{hand.winner?<button type="button" onClick={()=>{setHand(startPoker());setSelected([])}}>Nova mão</button>:<button type="button" onClick={()=>{setHand(drawPoker(hand,selected));setSelected([])}}>{selected.length?"Trocar e revelar":"Manter e revelar"}</button>}</div>
 <details className="h2p-help"><summary>Classificação das mãos</summary><p>Da mais forte à mais fraca: { [...POKER_HANDS].reverse().join(" · ") }. Empates são resolvidos pelas cartas de desempate. Treino individual, sem fichas ou apostas.</p></details>
 </>;
}
const dots:Record<number,number[]>={0:[],1:[4],2:[0,8],3:[0,4,8],4:[0,2,6,8],5:[0,2,4,6,8],6:[0,2,3,5,6,8]};
function Pips({n}:{n:number}){return <span className="h2p-pips" aria-hidden="true">{Array.from({length:9},(_,i)=><i key={i} data-dot={dots[n].includes(i)}/>)}</span>}
function TileFace({tile,selected=false,onClick}:{tile:Tile;selected?:boolean;onClick?:()=>void}){
 const body=<><Pips n={tile.a}/><Pips n={tile.b}/></>,label=tile.a+"-"+tile.b;
 return onClick?<button className={"h2p-tile"+(selected?" h2p-selected":"")} type="button" aria-label={label} aria-pressed={selected} onClick={onClick}>{body}</button>:<div className="h2p-tile" role="img" aria-label={label}>{body}</div>;
}
function Domino(){
 const [state,setState]=useState(()=>startDomino()),[selected,setSelected]=useState<string|null>(null);
 const tile=state.player.find(t=>t.id===selected),sides=tile?dominoSides(tile,state.chain):[];
 const hasMove=state.player.some(t=>dominoSides(t,state.chain).length);
 function act(action:Parameters<typeof dominoAction>[1]){setState(s=>dominoAction(s,action));setSelected(null);}
 return <>
 <div className="h2p-score"><div><small>SUAS PEÇAS</small><b>{state.player.length}</b></div><span>MONTE · {state.stock.length}</span><div><small>COMPUTADOR</small><b>{state.cpu.length}</b></div></div>
 <section className="h2p-table h2p-domino"><div className="h2p-domino-chain" aria-label="Peças na mesa">{state.chain.length?state.chain.map(t=><TileFace key={t.id} tile={t}/>):<span>A mesa está vazia.</span>}</div><div className="h2p-lane"><span>SUAS PEÇAS</span><div className="h2p-hand">{state.player.map(t=><TileFace key={t.id} tile={t} selected={t.id===selected} onClick={state.winner?undefined:()=>setSelected(t.id)}/>)}</div></div></section>
 <Result result={state.winner}><span>{state.note}</span></Result>
 <div className="h2p-actions">{!state.winner&&<><button type="button" disabled={!sides.includes("left")} onClick={()=>tile&&act({type:"place",id:tile.id,side:"left"})}>Jogar à esquerda</button><button type="button" disabled={!sides.includes("right")} onClick={()=>tile&&act({type:"place",id:tile.id,side:"right"})}>Jogar à direita</button><button type="button" disabled={hasMove||!state.stock.length} onClick={()=>act({type:"draw"})}>Comprar</button><button type="button" disabled={hasMove||!!state.stock.length} onClick={()=>act({type:"pass"})}>Passar</button></>}<button type="button" className="h2p-secondary" onClick={()=>{setState(startDomino());setSelected(null)}}>Nova partida</button></div>
 <details className="h2p-help"><summary>Regras do treino</summary><p>Dominó duplo-seis com 28 peças. Jogue uma peça que combine com uma das extremidades da mesa. Compre se não houver jogada e passe quando o monte acabar. Vence quem termina as peças ou, no bloqueio, quem soma menos pontos nas peças restantes.</p></details>
 </>;
}
function Roulette(){
 const [number,setNumber]=useState<number|null>(null);
 const [prediction,setPrediction]=useState<"red"|"black"|"green"|null>(null);
 const colors={red:"Vermelho",black:"Preto",green:"Zero"};
 return <>
 <section className="h2p-table h2p-roulette">
 <div className="h2p-wheel" role="img" aria-label="Roleta europeia de 37 casas">
 {WHEEL.map((n,i)=><span key={n} className={"h2p-wheel-pocket h2p-pocket-"+rouletteColor(n)} style={{"--i":i} as CSSProperties} data-current={number===n}>{n}</span>)}
 <div className="h2p-wheel-center"><small>RESULTADO</small><b>{number??"—"}</b><span>{number===null?"0–36":colors[rouletteColor(number)]}</span></div></div>
 <p>37 casas · cada número tem a mesma chance (1/37).</p>
 </section>
 <div className="h2p-result" role="status"><strong>{number===null?"Nenhum sorteio":number+" · "+colors[rouletteColor(number)]}</strong><span>{number!==null&&prediction?(rouletteColor(number)===prediction?"Previsão correta.":"Previsão diferente do resultado."):"Sorteio demonstrativo, sem apostas ou prêmios."}</span></div>
 <div className="h2p-actions h2p-predictions">{(["red","black","green"] as const).map(c=><button key={c} type="button" className="h2p-secondary" aria-pressed={prediction===c} onClick={()=>{setPrediction(c);setNumber(null)}}>{colors[c]}</button>)}</div>
 <div className="h2p-actions"><button type="button" onClick={()=>setNumber(spinWheel())}>Sortear número</button></div>
 <details className="h2p-help"><summary>Probabilidades</summary><p>18 vermelhos, 18 pretos e um zero. Cada sorteio é independente. Escolher uma cor serve apenas como exercício de previsão; não muda o resultado nem movimenta créditos.</p></details>
 </>;
}
function Tranca(){
 const [state,setState]=useState(()=>startTranca()),[selected,setSelected]=useState<string[]>([]),[target,setTarget]=useState<number|undefined>(undefined);
 const top=state.discard.at(-1),finished=state.phase==="finished";
 function toggle(id:string){setSelected(old=>old.includes(id)?old.filter(x=>x!==id):[...old,id]);}
 function act(action:TrancaAction){setState(s=>trancaAction(s,action));setSelected([]);setTarget(undefined);}
 function groups(seat:typeof state.player,interactive:boolean){return <div className="h2p-melds">{seat.melds.map(m=><div className="h2p-meld" key={m.id}><button type="button" className="h2p-secondary" disabled={!interactive||finished} aria-pressed={interactive&&target===m.id} onClick={()=>setTarget(old=>old===m.id?undefined:m.id)}>{m.cards.length>=7?(m.cards.some(c=>c.rank===2)?"Canastra suja":"Canastra limpa"):"Jogo "+m.id} · {m.cards.length}</button><div className="h2p-hand">{m.cards.map(c=><CardFace key={c.id} card={c}/>)}</div></div>)}</div>}
 return <>
 <div className="h2p-score"><div><small>VOCÊ</small><b>{trancaScore(state.player,state.wentOut==="player")}</b></div><span>PONTOS</span><div><small>COMPUTADOR</small><b>{trancaScore(state.cpu,state.wentOut==="cpu")}</b></div></div>
 <section className="h2p-table h2p-tranca"><div className="h2p-lane"><span>COMPUTADOR · {state.cpu.hand.length} CARTAS · {state.cpu.redThrees.length} TRÊS VERMELHOS</span>{groups(state.cpu,false)}</div>
 <div className="h2p-tranca-piles"><div><span>MONTE · {state.stock.length}</span><div className="h2p-card-back"><Spade/></div></div><div><span>LIXO · {state.discard.length}</span>{top?<CardFace card={top}/>:<small>Vazio</small>}{top&&blackThree(top)&&<small>Trancado</small>}</div><div><span>MORTO</span><b>{state.player.dead.length?"Disponível":"Indisponível"}</b></div></div>
 <div className="h2p-lane"><span>SEUS JOGOS · {state.player.redThrees.length} TRÊS VERMELHOS</span>{groups(state.player,true)}{target!==undefined&&<small>Acrescentando ao jogo {target}</small>}</div>
 <div className="h2p-lane"><span>SUAS CARTAS · {selected.length} SELECIONADAS</span><div className="h2p-hand h2p-tranca-hand">{state.player.hand.map(c=><CardFace key={c.id} card={c} selected={selected.includes(c.id)} onClick={finished?undefined:()=>toggle(c.id)}/>)}</div></div></section>
 <Result result={state.winner}><span>{state.note}</span></Result>
 <div className="h2p-actions">{!finished&&<><button type="button" disabled={state.phase!=="draw"} onClick={()=>act({type:"draw"})}>Comprar monte</button><button type="button" disabled={state.phase!=="draw"||!top||blackThree(top)} onClick={()=>act({type:"pile",ids:selected,target})}>Comprar lixo e baixar</button><button type="button" disabled={state.phase!=="play"||!selected.length} onClick={()=>act({type:"meld",ids:selected,target})}>Baixar jogo</button><button type="button" disabled={state.phase!=="play"||selected.length!==1} onClick={()=>act({type:"discard",id:selected[0]})}>Descartar</button></>}<button type="button" className="h2p-secondary" onClick={()=>{setState(startTranca());setSelected([]);setTarget(undefined)}}>Nova partida</button></div>
 <details className="h2p-help"><summary>Regras do treino</summary><p>Duas pessoas, dois baralhos, 11 cartas e um morto de 11 cartas por jogador. Baixe trincas ou sequências do mesmo naipe, com até um dois como curinga. Três vermelhos são baixados automaticamente; três pretos trancam o lixo. Sete ou mais cartas formam canastra. Para comprar o lixo, selecione as cartas e, opcionalmente, um jogo existente que use a carta do topo. Para bater depois do morto, é necessária uma canastra. O computador compra do monte e usa uma estratégia simples. É uma variante individual de treino, sem duplas ou série de partidas.</p></details>
 </>;
}
export default function H2PracticeArena({game,onBack}:{game:PracticeGameId;onBack:()=>void}){
 const info=H2_GAMES.find(item=>item.id===game)!;
 return <main className="h2g-skin h2p-page" data-game={game}><div className="h2p-shell">
 <header className="h2p-head"><button type="button" aria-label="Voltar aos jogos" onClick={onBack}><ArrowLeft/></button><div><small>H2 GAMES · TREINO</small><h1>{info.label}</h1></div><Info aria-hidden="true"/></header>
 <p className="h2p-demo-note">Demonstração local · sem apostas, prêmios ou movimentação da carteira</p>
 {game==="truco-paulista"||game==="truco-mineiro"?<Truco variant={game}/>:game==="poker"?<Poker/>:game==="domino"?<Domino/>:game==="roulette"?<Roulette/>:<Tranca/>}
 </div></main>;
}
