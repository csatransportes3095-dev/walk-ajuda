import { useCallback,useEffect,useRef,useState } from "react";
import { ArrowLeft, Wallet, ShieldCheck, Info } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { handValue,type Card,type Mode,type PublicRoom } from "@shared/blackjackDemo";
import "./BlackjackDemo.css";
type View={balance:number;nextGrantAt:number;serverNow:number;room:PublicRoom|null};
const fmt=(n:number)=>n.toLocaleString("pt-BR",{maximumFractionDigits:1});
const suits={spades:"♠",hearts:"♥",clubs:"♣",diamonds:"♦"} as const;
const outcomes={win:"Vitória",blackjack:"Blackjack natural",push:"Empate",loss:"Derrota"} as const;
function CardFace({card}:{card:Card|null}){
  if(!card)return <span className="bj-card bj-back-card" role="img" aria-label="Carta oculta">◆</span>;
  return <span className={"bj-card"+(card.suit==="hearts"||card.suit==="diamonds"?" bj-red":"")} role="img" aria-label={card.rank+" "+suits[card.suit]}><b>{card.rank}</b><strong>{suits[card.suit]}</strong><small>{card.rank}</small></span>;
}
function Cards({cards}:{cards:(Card|null)[]}){
  return <div className="bj-cards">{cards.map((card,i)=><CardFace card={card} key={i}/>)}</div>;
}
export default function BlackjackDemo({cpToken,onBack}:{cpToken:string;onBack:()=>void}){
  const [data,setData]=useState<View|null>(null),[mode,setMode]=useState<Mode>("solo"),[cost,setCost]=useState(10);
  const [busy,setBusy]=useState(false),[error,setError]=useState("");
  const running=useRef(false),live=useRef(false),pendingJoin=useRef<{requestId:string;mode:Mode;cost:number}|null>(null);
  const status=trpc.jacareDemo.blackjackStatus.useMutation(),join=trpc.jacareDemo.blackjackJoin.useMutation(),action=trpc.jacareDemo.blackjackAction.useMutation();
  const statusAsync=status.mutateAsync,joinAsync=join.mutateAsync,actionAsync=action.mutateAsync;
  const run=useCallback(async(fn:()=>Promise<View>,interactive=false)=>{
    if(running.current)return;
    running.current=true;
    if(interactive)setBusy(true);
    try{const next=await fn();if(live.current){if(next.room?.phase==="waiting"||next.room?.phase==="playing")pendingJoin.current=null;setData(next);setError("");}return next;}
    catch(e){if(live.current)setError(e instanceof Error?e.message:"Não foi possível confirmar a rodada.");}
    finally{running.current=false;if(live.current&&interactive)setBusy(false);}
  },[]);
  const reload=useCallback(()=>run(()=>statusAsync({cpToken})),[run,statusAsync,cpToken]);
  const room=data?.room,self=room?.seats[room.self],active=room?.phase==="waiting"||room?.phase==="playing";
  useEffect(()=>{
    live.current=true;void reload();
    const focus=()=>void reload();
    window.addEventListener("focus",focus);
    return()=>{live.current=false;window.removeEventListener("focus",focus);};
  },[reload]);
  useEffect(()=>{
    if(!active)return;
    const poll=window.setInterval(()=>void reload(),2200);
    return()=>{clearInterval(poll);};
  },[active,reload]);
  async function enter(){
    if(!data||active||busy||running.current||cost>data.balance&&!pendingJoin.current)return;
    const req=pendingJoin.current??{requestId:crypto.randomUUID(),mode,cost};
    pendingJoin.current=req;
    const next=await run(()=>joinAsync({cpToken,...req}),true);
    if(next){pendingJoin.current=null;}
  }
  async function command(value:"start"|"hit"|"stand"|"leave"){
    if(!room)return;
    await run(()=>actionAsync({cpToken,roomId:room.id,revision:room.revision,action:value}),true);
  }
  const yours=room?.phase==="playing"&&room.turn===room.self;
  return <main className="bj-page"><div className="bj-shell">
    <header className="bj-head"><button type="button" onClick={onBack} disabled={busy}><ArrowLeft size={18}/> Jogos</button><h1>BLACKJACK <em>21</em></h1><span>DEMO · 18+</span></header>
    <section className="bj-wallet"><Wallet size={25}/><div><small>SALDO FICTÍCIO COMPARTILHADO</small><strong>{data?fmt(data.balance):"—"} <small>créditos</small></strong></div>{self&&active&&<div className="bj-cost"><small>RODADA</small><b>{fmt(self.cost)}</b></div>}</section>
    <section className="bj-table" aria-label="Mesa de Blackjack">
      <div className="bj-dealer"><h2>DEALER · CASA</h2><Cards cards={room?.dealer.length?room.dealer:[null,null]}/><span>{room?.phase==="finished"?handValue(room.dealer.filter((c):c is Card=>c!==null))+" pontos":room?.phase==="playing"?"Uma carta oculta":"Aguardando rodada"}</span></div>
      <div className="bj-brand"><strong>BLACKJACK</strong><span>DEALER PARA EM 17</span></div>
      <div className="bj-other-seats">{Array.from({length:4},(_,i)=>{
        const others=room?.seats.filter((_,n)=>n!==room.self)??[],s=others[i];
        return <div className={"bj-seat"+(s?" bj-seat-occupied":"")} key={i}><span>{s?.label??"Lugar livre"}</span>{s?<><Cards cards={s.cards}/><small>{s.cards.length?handValue(s.cards)+" pontos":"Aguardando"}</small>{s.outcome&&<small>{outcomes[s.outcome]}</small>}</>:<span className="bj-empty-seat">+</span>}</div>;
      })}</div>
      <div className="bj-self"><Cards cards={self?.cards.length?self.cards:[null,null]}/><b>VOCÊ{self?.cards.length?" · "+handValue(self.cards):""}</b></div>
    </section>
    {room?.phase==="waiting"&&<div className="bj-panel"><h2>Aguardando clientes reais</h2><p>{room.seats.length} de 5 lugares ocupados. A rodada pode começar com dois ou mais jogadores.</p><div className="bj-actions"><button disabled={busy||room.seats.length<2} onClick={()=>void command("start")}>Iniciar rodada</button><button disabled={busy} onClick={()=>void command("leave")}>Sair e devolver créditos</button></div></div>}
    {room?.phase==="playing"&&<div className="bj-panel"><h2>{yours?"Sua vez de jogar":(room.turn!==null?room.seats[room.turn].label:"Dealer")+" está jogando"}</h2><p>Após 90 segundos sem ação, a mão fica parada automaticamente.</p><div className="bj-actions"><button disabled={!yours||busy} onClick={()=>void command("hit")}>Pedir carta</button><button disabled={!yours||busy} onClick={()=>void command("stand")}>Parar</button></div></div>}
    {room?.phase==="finished"&&self?.outcome&&<div className="bj-panel bj-result" role="status"><small>RESULTADO DA RODADA</small><h2>{outcomes[self.outcome]}</h2><strong>{fmt(self.payoutHalf/2)} créditos devolvidos</strong><p>Valor usado: {fmt(self.cost)} · Resultado líquido: {self.payoutHalf/2-self.cost>0?"+":""}{fmt(self.payoutHalf/2-self.cost)}</p></div>}
    {!active&&<div className="bj-panel"><h2>Escolher mesa</h2><div className="bj-actions"><button aria-pressed={mode==="solo"} disabled={busy||!!pendingJoin.current} onClick={()=>setMode("solo")}>Só contra o dealer</button><button aria-pressed={mode==="multiplayer"} disabled={busy||!!pendingJoin.current} onClick={()=>setMode("multiplayer")}>Mesa multiplayer</button></div><label className="bj-stake">Valor da rodada <input type="number" min={1} max={50} step={1} value={cost} disabled={busy||!!pendingJoin.current} onChange={e=>setCost(Number(e.target.value))}/></label><div className="bj-quick">{[1,5,10,20,50].map(n=><button key={n} disabled={busy||!!pendingJoin.current} aria-pressed={n===cost} onClick={()=>setCost(n)}>{n}</button>)}</div><button className="bj-primary" disabled={busy||!data||(!pendingJoin.current&&(!Number.isInteger(cost)||cost<1||cost>50||cost>data.balance))} onClick={()=>void enter()}>{pendingJoin.current?"Confirmar solicitação anterior":mode==="solo"?"Distribuir cartas":"Entrar na mesa"}</button></div>}
    {error&&<div className="bj-error" role="alert">{error} <button disabled={busy} onClick={()=>void reload()}>Consultar novamente</button>{pendingJoin.current&&!active&&<button disabled={busy} onClick={()=>{pendingJoin.current=null;void reload();}}>Voltar à seleção</button>}</div>}
    <details className="bj-rules"><summary><Info size={16}/> Regras e pagamentos</summary><p>Objetivo: aproximar-se de 21 sem ultrapassar e superar o dealer. Ás vale 1 ou 11; figuras valem 10. Um baralho de 52 cartas é embaralhado no servidor a cada rodada. O dealer compra até atingir 17 e para também em 17 suave. Não há divisão de mão, dobra ou seguro. Empate devolve 1×, vitória comum devolve 2× e Blackjack natural devolve 2,5× o valor utilizado; derrota não devolve créditos. Cada cliente usa de 1 a 50 créditos fictícios. Em mesas multiplayer, cada mão disputa contra o mesmo dealer. Após 90 segundos sem ação, o sistema para a mão quando a mesa é consultada. Uma mesa em espera pode ser cancelada pelo cliente com devolução integral. Sem bots, depósitos, saques, compras ou conversão em dinheiro.</p></details>
    <footer className="bj-footer"><ShieldCheck size={16}/> Demonstração gratuita · créditos sem valor monetário</footer>
  </div></main>;
}
