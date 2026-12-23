import { useCallback,useEffect,useRef,useState } from "react";
import { ArrowLeft, Coins, Gift, Info, Wallet, RotateCw, Minus, Plus, ShieldCheck, Clock, List, X, Volume2, VolumeX } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { PAYLINES,ODDS_SCALE,quoteRound,type Animal,type DemoResult } from "@shared/jacareDaily";
import "./JacareDemo.css";
import "./GameRoom.css";
import "./JacareReelSprite.css";
import {useJacareReelSprite} from "./useJacareReelSprite";
import BlackjackDemo from "./BlackjackDemo";
import {useGameActivity} from "./useGameActivity";
import "./H2GamesVisual.css";
type View={balance:number;nextGrantAt:number;serverNow:number;sequence:number;granted:number;last:DemoResult|null;housePercent:number;fund:number};
const chance=(weight:number)=>(weight*100/ODDS_SCALE).toLocaleString("pt-BR",{maximumFractionDigits:4})+"%";
const labels:Record<Animal,string>={croc:"Jacaré",fish:"Peixe",duck:"Pato",turtle:"Tartaruga",bonus:"Bônus"};
const lineNames=["Superior","Central","Inferior","Em V","Em V invertido"];
const count=(n:number)=>n.toLocaleString("pt-BR");
const sleep=(ms:number)=>new Promise<void>(resolve=>window.setTimeout(resolve,ms));
function readToken(){try{return localStorage.getItem("cp_token")||"";}catch{return "";}}
function reducedMotion(){return window.matchMedia("(prefers-reduced-motion: reduce)").matches;}
function clock(ms:number){const seconds=Math.max(0,Math.ceil(ms/1000));return [Math.floor(seconds/3600),Math.floor(seconds%3600/60),seconds%60].map(n=>String(n).padStart(2,"0")).join(":");}
function Asset({kind}:{kind:Animal}){
  return <div className={"jd-animal jd-animal-"+kind} role="img" aria-label={labels[kind]}>
    {kind==="turtle"&&<svg className="jd-turtle" viewBox="0 0 120 85" aria-hidden="true">
      <defs><radialGradient id="jd-shell-grad"><stop stopColor="#f4b561"/><stop offset=".6" stopColor="#9a502b"/><stop offset="1" stopColor="#522620"/></radialGradient><linearGradient id="jd-skin-grad" x2=".3" y2="1"><stop stopColor="#cbdb8b"/><stop offset="1" stopColor="#31533c"/></linearGradient></defs>
      <ellipse cx="56" cy="72" rx="48" ry="6" fill="#100710" opacity=".55"/>
      <path d="M17 55 5 62 20 63M35 59 26 75 42 74 49 62M66 63 61 76 78 73 83 60" fill="url(#jd-skin-grad)" stroke="#493e29" strokeWidth="2"/>
      <path d="M83 46Q91 22 103 25Q119 27 114 43Q110 54 91 54L85 63Z" fill="url(#jd-skin-grad)" stroke="#634f2e" strokeWidth="2"/>
      <path d="M10 56Q11 11 52 8Q87 7 94 53Q80 67 51 67Q18 65 10 56Z" fill="url(#jd-shell-grad)" stroke="#e6b477" strokeWidth="2"/>
      <path d="M42 10 31 28 47 44 69 37 77 18M31 28 13 34M47 44 44 66M69 37 91 50M25 61 32 47 47 44M76 61 69 37" stroke="#562a24" strokeWidth="3" fill="none"/>
      <path d="M16 53Q44 66 88 53" fill="none" stroke="#ffcc88" strokeWidth="2"/>
      <circle cx="105" cy="33" r="4" fill="#19170d"/><circle cx="106" cy="32" r="1.2" fill="white"/>
      <path d="M103 45Q109 46 112 42" fill="none" stroke="#33472a"/>
    </svg>}
    {kind==="bonus"&&<span className="jd-bonus-label"><Gift size={12}/> BÔNUS</span>}
    <span className="jd-animal-name">{labels[kind]}</span>
  </div>;
}
const idleBoard:Animal[][]=[["fish","duck","turtle"],["duck","turtle","croc"],["turtle","croc","fish"],["croc","fish","duck"]];
function LineOverlay({line}:{line:number}){
  return <svg className="jd-line-svg" viewBox="0 0 400 300" preserveAspectRatio="none" aria-hidden="true">
    <polyline points={PAYLINES[line].map((r,c)=>(50+c*100)+","+(50+r*100)).join(" ")} fill="none" stroke="#ffe9a3" strokeWidth="5" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke"/>
    {PAYLINES[line].map((r,c)=><circle key={c} cx={50+c*100} cy={50+r*100} r="10" fill="#fff0b4" stroke="#965b15" strokeWidth="2"/>)}
  </svg>;
}
function Reels({result,pending,rolling,stopped,animate}:{result:DemoResult|null|undefined;pending:DemoResult|null;rolling:boolean;stopped:number;animate:boolean}){
  const sprite=useJacareReelSprite();
  const final=pending??result;
  const board=final?.board??idleBoard;
  const line=!rolling&&result?.line!=null?result.line:null;
  return <div className="jd-reels" aria-label="Quatro colunas e três linhas">
    {[0,1,2,3].map(col=>{
      const moving=animate&&rolling&&col>=stopped;
      const strip:Animal[]=["croc","fish","duck","turtle","fish","duck"];
      return <div className={"jd-reel"+(moving?" jd-reel-moving":"")} key={col}>
        {moving?(sprite?<img className="jd-sprite-belt" src={sprite} alt="" aria-hidden="true" draggable={false}/>:<div className="jd-reel-strip jd-live-strip" aria-hidden="true">{[...strip,...strip].map((kind,i)=><Asset key={i} kind={kind}/>)}</div>):
          <div className="jd-reel-rest">{board[col].map((kind,i)=><div className={"jd-cell"+(line!==null&&PAYLINES[line][col]===i?" jd-winning-cell":"")} key={i}><Asset kind={kind}/></div>)}</div>}
      </div>;
    })}
    {line!==null&&<LineOverlay line={line}/>}
  </div>;
}
function LineGuide({result,cost,onClose}:{result:View;cost:number;onClose:()=>void}){
  const quote=quoteRound(result.fund,result.housePercent,cost);
  const [line,setLine]=useState(1);
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const node=dialog.current;if(node&&!node.open)node.showModal();return()=>{if(node?.open)node.close();};},[]);
  return <dialog ref={dialog} className="jd-guide" onCancel={e=>{e.preventDefault();onClose();}}>
    <div className="jd-guide-head"><h2>Tabela, chances e linhas</h2><button type="button" aria-label="Fechar tabela" onClick={onClose}><X size={22}/></button></div>
    <p>Uma combinação de quatro figuras iguais em uma das cinco linhas representa o único prêmio da rodada. Todas as linhas têm o mesmo multiplicador para a mesma figura.</p>
    <div className="jd-line-options">{lineNames.map((name,i)=><button type="button" key={name} aria-pressed={line===i} onClick={()=>setLine(i)}>{i+1} · {name}</button>)}</div>
    <div className="jd-reels jd-guide-grid">{[0,1,2,3].map(c=><div key={c}>{[0,1,2].map(r=><div key={r} className={"jd-guide-cell"+(PAYLINES[line][c]===r?" jd-guide-on":"")}>{PAYLINES[line][c]===r?"✓":"·"}</div>)}</div>)}<LineOverlay line={line}/></div>
    <h3>Rodada de {cost} créditos — multiplicadores</h3>
    <p>A distribuição atual tem mais devoluções e pequenos prêmios, com prêmios maiores mais raros. Devolução integral não é ganho líquido. Não há garantia de prêmio em uma sequência de giros.</p>
    <table><thead><tr><th>Símbolo</th><th>Multiplicador</th><th>Prêmio</th><th>Chance</th></tr></thead><tbody>{quote.table.map(t=><tr key={t.kind}><td>{labels[t.kind]}</td><td>{t.multiplier}×</td><td>{count(t.payout)}</td><td>{chance(t.activeWeight)}</td></tr>)}</tbody></table>
    <p>Chance de receber algum prêmio: {chance(quote.winWeight)}. Chance de ganho líquido: {chance(quote.table.filter(t=>t.multiplier>1).reduce((sum,t)=>sum+t.activeWeight,0))}. Chance sem prêmio: {chance(ODDS_SCALE-quote.winWeight)}. Reserva virtual: {result.housePercent}%. O fundo compartilhado recebe {100-result.housePercent}% de cada rodada. Prêmios maiores que o fundo disponível têm chance zero. O fundo e as chances podem mudar com outras rodadas ou alterações do ADM. Se as chances mudarem antes da confirmação, a rodada não será debitada. Os resultados não usam histórico individual de perdas ou ganhos.</p>
    <p>O percentual destinado ao fundo é um limite acumulado, não uma promessa de distribuir todo o valor a cada 1.000 créditos. Valores exclusivamente fictícios.</p>
    <button type="button" className="jd-guide-close" onClick={onClose}>Fechar</button>
  </dialog>;
}
function playTone(ctx:AudioContext,animal:Animal){
  // Short synthetic sound, not a recording of an animal.
  if(ctx.state!=="running")return;
  const t=ctx.currentTime,osc=ctx.createOscillator(),gain=ctx.createGain(),filter=ctx.createBiquadFilter();
  osc.type=animal==="croc"||animal==="bonus"?"triangle":"sine";
  osc.frequency.setValueAtTime(animal==="croc"||animal==="bonus"?98:440,t);
  osc.frequency.exponentialRampToValueAtTime(animal==="croc"||animal==="bonus"?47:550,t+.32);
  filter.type="lowpass";filter.frequency.value=animal==="croc"||animal==="bonus"?240:900;
  gain.gain.setValueAtTime(.001,t);gain.gain.exponentialRampToValueAtTime(.065,t+.06);gain.gain.exponentialRampToValueAtTime(.001,t+.43);
  osc.connect(filter);filter.connect(gain);gain.connect(ctx.destination);osc.start(t);osc.stop(t+.45);
}
function Game({cpToken,onBack,embedded=false}:{cpToken:string;onBack:()=>void;embedded?:boolean}){
  const [result,setResult]=useState<View|null>(null),[cost,setCost]=useState(1),[error,setError]=useState("");
  const [rolling,setRolling]=useState(false),[pending,setPending]=useState<DemoResult|null>(null),[stopped,setStopped]=useState(0);
  const [loading,setLoading]=useState(true),[guide,setGuide]=useState(false),[sound,setSound]=useState(false);
  const [motion,setMotion]=useState(()=>!reducedMotion()),[systemReduce,setSystemReduce]=useState(reducedMotion);
  const animate=motion&&!systemReduce;
  useEffect(()=>{const media=window.matchMedia("(prefers-reduced-motion: reduce)");const sync=()=>setSystemReduce(media.matches);media.addEventListener("change",sync);return()=>media.removeEventListener("change",sync);},[]);
  const [tick,setTick]=useState(Date.now()),[offset,setOffset]=useState(0);
  const live=useRef(true),busy=useRef(false),audio=useRef<AudioContext|null>(null);
  const status=trpc.jacareDemo.status.useMutation(),spin=trpc.jacareDemo.spin.useMutation();
  const statusAsync=status.mutateAsync;
  const syncView=useCallback((data:View)=>{setResult(data);setOffset(data.serverNow-Date.now());setTick(Date.now());},[]);
  const reload=useCallback(async()=>{
    if(busy.current)return;
    busy.current=true;setLoading(true);setError("");
    try{const data=await statusAsync({cpToken});if(live.current)syncView(data);}
    catch{if(live.current)setError("Não foi possível consultar o saldo. Confirme o login e tente novamente.");}
    finally{busy.current=false;if(live.current)setLoading(false);}
  },[cpToken,statusAsync,syncView]);
  useEffect(()=>{live.current=true;void reload();const timer=window.setInterval(()=>setTick(Date.now()),1000);
    const focus=()=>void reload();window.addEventListener("focus",focus);
    return()=>{live.current=false;clearInterval(timer);window.removeEventListener("focus",focus);};
  },[reload]);
  useEffect(()=>()=>{if(audio.current)void audio.current.close().catch(()=>{});},[]);
  const remaining=result?Math.max(0,result.nextGrantAt-tick-offset):0;
  useEffect(()=>{if(result&&remaining===0&&!loading&&!rolling&&!error)void reload();},[result,remaining,loading,rolling,error,reload]);
  async function toggleSound(){
    if(sound){setSound(false);return;}
    try{const ctx=audio.current??new AudioContext();audio.current=ctx;await ctx.resume();setSound(ctx.state==="running");}
    catch{setSound(false);}
  }
  async function play(){
    if(busy.current||!result||cost>result.balance||error||cost<1||cost>50)return;
    busy.current=true;setError("");setPending(null);setStopped(0);setRolling(true);
    const reduce=!animate||reducedMotion();
    try{
      const [data]=await Promise.all([spin.mutateAsync({cpToken,sequence:result.sequence,cost,terms:quoteRound(result.fund,result.housePercent,cost).terms}),sleep(reduce?0:650)]);
      if(!live.current)return;
      setPending(data.last);
      if(!reduce){for(let n=1;n<=4;n++){if(!live.current)return;setStopped(n);if(n<4)await sleep(90);}}
      if(!live.current)return;
      syncView(data);
      if(sound&&audio.current&&data.last?.symbol&&data.last.reward>data.last.cost)playTone(audio.current,data.last.symbol);
    }catch(e){if(live.current)setError(e instanceof Error?e.message:"Não foi possível confirmar a rodada. Consulte o saldo antes de tentar novamente.");}
    finally{busy.current=false;if(live.current){setRolling(false);setPending(null);setStopped(0);}}
  }
  const last=result?.last,locked=loading||rolling||!!error||!result;
  const reward=last?.reward??0,net=reward-(last?.cost??0);
  const currentQuote=result?quoteRound(result.fund,result.housePercent,cost):null;
  const Root=embedded?"section":"main";
  return <Root className={"jd-page jd-readable gr-page gr-slot jd-sprite-screen h2g-skin h2g-jacare"+(embedded?" jd-embedded-game":"")} aria-label="Jacaré Dourado — demonstração"><div className="jd-shell">
    <header className="jd-top">
      <button type="button" className="jd-back" disabled={rolling} onClick={onBack}><ArrowLeft size={18}/> {embedded?"Fechar jogo":"Jogos"}</button>
      <h1>JACARÉ DOURADO</h1>
      <button className="jd-sound" type="button" aria-label={sound?"Desativar som":"Ativar som"} aria-pressed={sound} onClick={()=>void toggleSound()}>{sound?<Volume2 size={20}/>:<VolumeX size={20}/>}</button>
    </header>
    <div className="jd-wallet-row">
      <div className="jd-wallet"><Wallet size={24}/><div><span>SALDO FICTÍCIO</span><strong>{result?count(result.balance):"—"}</strong></div></div>
      <div className="jd-daily"><Clock size={18}/><div><b>+1.000 / 24h</b><span>{result?clock(remaining):"Consultando"}</span></div></div>
    </div>
    <section className="jd-machine gr-cabinet jd-cinema">
      <div className="jd-machine-top"><div className="jd-cabinet-brand"><span>H2</span><strong>JACARÉ</strong><small>4 × 3 FIGURAS · 5 LINHAS DE PREMIAÇÃO</small></div><button type="button" className="jd-rules-link" disabled={!result||rolling} onClick={()=>setGuide(true)}><List size={18}/> Tabela e chances</button></div>
      <div className="h2g-board-region">
        <div className="jd-cabinet-screen"><div className="jd-stage"><Reels result={last} pending={pending} rolling={rolling} stopped={stopped} animate={animate}/></div></div>
        <div className="h2g-board-caption"><span>4 colunas · 3 linhas visuais</span><span>5 combinações de premiação</span></div>
      </div>
      <div className="jd-prize-card" role="status" aria-live="polite">
        <div className="jd-receipt-copy"><strong>{rolling?"Rodada em andamento":!last?"Resultado da rodada":last.symbol&&last.line!==null?(net===0?"Devolução integral":net>0?"Ganho líquido":"Prêmio parcial")+" · "+labels[last.symbol]:"Sem premiação"}</strong>
        {!rolling&&last&&<span>Usado: {count(last.cost)} · Líquido: {net>0?"+":""}{count(net)}</span>}</div>
        <div className="jd-receipt-total"><small>Prêmio fictício</small><b>{rolling||!last?"—":count(reward)}</b></div>
      </div>
      <div className="jd-console">
        <h2 className="h2g-panel-heading">Controles da rodada</h2>
        <div className="jd-display-options"><button type="button" aria-pressed={animate} disabled={rolling||systemReduce} onClick={()=>setMotion(v=>!v)}>Movimento: {animate?"ligado":"reduzido"}</button>{systemReduce&&<span>Preferência do dispositivo</span>}</div>
        <div className="jd-controls">
          <div className="jd-stake"><span>VALOR DA RODADA</span><div className="jd-stake-select"><button type="button" aria-label="Diminuir valor" disabled={locked||cost<=1} onClick={()=>setCost(n=>Math.max(1,n-1))}><Minus size={20}/></button><strong>{cost}</strong><button type="button" aria-label="Aumentar valor" disabled={locked||cost>=50} onClick={()=>setCost(n=>Math.min(50,n+1))}><Plus size={20}/></button></div></div>
          <button type="button" className="jd-spin" disabled={locked||cost>(result?.balance??0)} onClick={()=>void play()}><RotateCw size={22} className={rolling?"jd-rotate":""}/><span>{rolling?"GIRANDO":loading?"CARREGANDO":"GIRAR"}</span></button>
        </div>
        <div className="jd-quick">{[1,5,10,20,50].map(n=><button type="button" key={n} disabled={locked} aria-pressed={n===cost} onClick={()=>setCost(n)}>{n}</button>)}</div>
        {currentQuote&&<div className="h2g-odds-summary" aria-label="Chances da rodada">
          <div><span>Com prêmio</span><b>{chance(currentQuote.winWeight)}</b></div>
          <div><span>Sem prêmio</span><b>{chance(ODDS_SCALE-currentQuote.winWeight)}</b></div>
          <div><span>Ganho líquido</span><b>{chance(currentQuote.table.filter(t=>t.multiplier>1).reduce((sum,t)=>sum+t.activeWeight,0))}</b></div>
        </div>}
        {currentQuote&&<div className="jd-odds-row"><button type="button" disabled={locked} onClick={()=>setGuide(true)}>Consultar chances e prêmios</button><button type="button" disabled={locked} onClick={()=>void reload()}>Atualizar</button></div>}
        {currentQuote?.winWeight===0&&<p className="jd-notice" role="status">Chance de prêmio: zero nas condições atuais. O giro consumirá créditos fictícios sem possibilidade de prêmio. Confira a tabela antes de continuar.</p>}
        {result&&cost>result.balance&&<p className="jd-notice">Saldo insuficiente para {cost} créditos. Recarga gratuita a cada 24h.</p>}
        {error&&<div role="alert" className="jd-error"><p>{error}</p><button type="button" onClick={()=>void reload()}>Consultar sessão</button><a href="/login">Login principal</a></div>}
      </div>
    </section>
    {guide&&result&&<LineGuide result={result} cost={cost} onClose={()=>setGuide(false)}/>}
    <details className="jd-details"><summary><Info size={18}/> Como funciona</summary><p>O saldo é individual, acumulativo e sem valor monetário. A conta recebe 1.000 créditos gratuitos a cada 24 horas desde o primeiro acesso à nova versão; recargas vencidas são somadas quando você retorna. Cada rodada utiliza de 1 a 50 créditos. As premiações retornam ao saldo fictício. O prêmio é o multiplicador da figura vezes o custo da rodada, sujeito ao fundo coletivo. As chances e a disponibilidade estão na tabela. Não há dinheiro real, depósitos, saques, compra de créditos ou conversão em dinheiro.</p></details>
    <footer className="jd-footer"><span>DEMO · 18+</span><span>Créditos sem valor monetário</span></footer>
  </div></Root>;
}

function Hub({cpToken}:{cpToken:string}){
  const [game,setGame]=useState<"hub"|"jacare"|"blackjack">("hub"),[balance,setBalance]=useState<number|null>(null),[error,setError]=useState("");
  useGameActivity(cpToken,game);
  const status=trpc.jacareDemo.status.useMutation();
  const statusAsync=status.mutateAsync;
  useEffect(()=>{
    if(game!=="hub")return;
    let live=true;
    setBalance(null);setError("");
    statusAsync({cpToken}).then(v=>{if(live)setBalance(v.balance);}).catch(()=>{if(live)setError("Não foi possível consultar o saldo. Confira seu login.");});
    return()=>{live=false;};
  },[game,cpToken,statusAsync]);
  if(game==="blackjack")return <BlackjackDemo cpToken={cpToken} onBack={()=>setGame("hub")}/>;
  return <main className={"bj-hub gr-page gr-lobby h2g-skin h2g-lobby"+(game==="jacare"?" jd-card-hub":"")}><div className="bj-hub-shell">
    <header className="bj-hub-head"><a href="/"><ArrowLeft size={18}/> Voltar ao site</a><h1><span>H2</span> GAMES</h1><small>DEMO · 18+</small></header>
    {game==="hub"&&<div className="bj-wallet h2g-lobby-wallet"><Wallet size={26}/><div><small>CARTEIRA COMPARTILHADA</small><strong>{balance===null?"—":count(balance)}</strong><span>Créditos fictícios · sem valor monetário</span></div><span className="h2g-wallet-note">Saldo compartilhado pelos dois jogos</span></div>}
    {error&&<p role="alert">{error} <a href="/login">Entrar</a></p>}
    {game==="jacare"?<div className="jd-open-card"><Game cpToken={cpToken} onBack={()=>setGame("hub")} embedded/></div>:<section className="h2g-library" aria-labelledby="h2g-library-title"><div className="h2g-section-head"><div><p>H2 GAMES / BIBLIOTECA</p><h2 id="h2g-library-title">Escolha seu jogo</h2></div><span>2 demonstrações</span></div><div className="bj-game-grid">
      <button type="button" className="bj-game-card h2g-game-card" onClick={()=>setGame("jacare")}>
        <div className="bj-game-art h2g-cover h2g-cover--croc" aria-hidden="true"><span className="h2g-cover-mark">JD</span><img src="/jacare-media/h2-croc-cover.svg" alt="" draggable={false}/></div>
        <div className="h2g-card-copy"><span className="h2g-card-kicker">01 / COMBINAÇÕES</span><h3>Jacaré Dourado</h3><p>Quatro colunas, três linhas visuais e cinco linhas de premiação.</p></div>
        <span className="h2g-game-action">Abrir jogo <span aria-hidden="true">→</span></span>
      </button>
      <button type="button" className="bj-game-card h2g-game-card" onClick={()=>setGame("blackjack")}>
        <div className="bj-game-art h2g-cover h2g-cover--cards" aria-hidden="true"><span className="h2g-cover-mark">21</span><div className="h2g-card-art"><span className="bj-card"><b>A</b><strong>♠</strong><small>A</small></span><span className="bj-card bj-red"><b>K</b><strong>♥</strong><small>K</small></span></div></div>
        <div className="h2g-card-copy"><span className="h2g-card-kicker">02 / CARTAS</span><h3>Blackjack 21</h3><p>Dealer virtual. Jogue no modo solo ou em uma mesa com outros participantes.</p></div>
        <span className="h2g-game-action">Abrir jogo <span aria-hidden="true">→</span></span>
      </button>
    </div></section>}{game==="hub"&&<p className="bj-hub-note">1.000 créditos gratuitos a cada 24h · sem valor monetário<br/>Presença e duração aproximada de uso registradas para administração dos jogos.</p>}
  </div></main>;
}
export default function JacareDemo(){
  const [cpToken,setCpToken]=useState(readToken);
  useEffect(()=>{
    const sync=()=>setCpToken(old=>{const next=readToken();return old===next?old:next;});
    const timer=window.setInterval(sync,500);
    window.addEventListener("storage",sync);window.addEventListener("focus",sync);
    return()=>{clearInterval(timer);window.removeEventListener("storage",sync);window.removeEventListener("focus",sync);};
  },[]);
  if(!cpToken)return <main className="jd-page"><div className="jd-login"><ShieldCheck size={42}/><h1>Entre no site principal</h1><p>Use seu cadastro H2 para acessar a demonstração.</p><a href="/login">Entrar</a></div></main>;
  return <Hub key={cpToken} cpToken={cpToken}/>;
}
