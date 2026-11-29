import { useCallback,useEffect,useRef,useState } from "react";
import { ArrowLeft, Coins, Gift, Info, Wallet, RotateCw, Minus, Plus, ShieldCheck, Clock, List, X, Volume2, VolumeX } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { PAYLINES,ODDS_SCALE,quoteRound,type Animal,type DemoResult } from "@shared/jacareDaily";
import "./JacareDemo.css";
import BlackjackDemo from "./BlackjackDemo";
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
function Reels({result,pending,rolling,stopped}:{result:DemoResult|null|undefined;pending:DemoResult|null;rolling:boolean;stopped:number}){
  const final=pending??result;
  const board=final?.board??idleBoard;
  const line=!rolling&&result?.line!=null?result.line:null;
  return <div className="jd-reels" aria-label="Quatro colunas e três linhas">
    {[0,1,2,3].map(col=>{
      const moving=rolling&&col>=stopped;
      const strip:Animal[]=["croc","fish","duck","turtle","fish","duck"];
      return <div className={"jd-reel"+(moving?" jd-reel-moving":"")} key={col}>
        {moving?<div className="jd-reel-strip" aria-hidden="true">{[...strip,...strip].map((kind,i)=><Asset key={i} kind={kind}/>)}</div>:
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
    <div className="jd-guide-head"><h2>Tabela e linhas</h2><button type="button" aria-label="Fechar tabela" onClick={onClose}><X size={22}/></button></div>
    <p>Uma combinação de quatro figuras iguais em uma das cinco linhas representa o único prêmio da rodada. Todas as linhas têm o mesmo multiplicador para a mesma figura.</p>
    <div className="jd-line-options">{lineNames.map((name,i)=><button type="button" key={name} aria-pressed={line===i} onClick={()=>setLine(i)}>{i+1} · {name}</button>)}</div>
    <div className="jd-reels jd-guide-grid">{[0,1,2,3].map(c=><div key={c}>{[0,1,2].map(r=><div key={r} className={"jd-guide-cell"+(PAYLINES[line][c]===r?" jd-guide-on":"")}>{PAYLINES[line][c]===r?"✓":"·"}</div>)}</div>)}<LineOverlay line={line}/></div>
    <h3>Rodada de {cost} créditos — multiplicadores</h3>
    <table><thead><tr><th>Símbolo</th><th>Multiplicador</th><th>Prêmio</th><th>Chance</th></tr></thead><tbody>{quote.table.map(t=><tr key={t.kind}><td>{labels[t.kind]}</td><td>{t.multiplier}×</td><td>{count(t.payout)}</td><td>{chance(t.activeWeight)}</td></tr>)}</tbody></table>
    <p>Chance sem prêmio: {chance(ODDS_SCALE-quote.winWeight)}. Reserva virtual: {result.housePercent}%. O fundo compartilhado recebe {100-result.housePercent}% de cada rodada. Prêmios maiores que o fundo disponível têm chance zero. O fundo e as chances podem mudar com outras rodadas ou alterações do ADM. Se as chances mudarem antes da confirmação, a rodada não será debitada. Os resultados não usam histórico individual de perdas ou ganhos.</p>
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
function Game({cpToken,onBack}:{cpToken:string;onBack:()=>void}){
  const [result,setResult]=useState<View|null>(null),[cost,setCost]=useState(1),[error,setError]=useState("");
  const [rolling,setRolling]=useState(false),[pending,setPending]=useState<DemoResult|null>(null),[stopped,setStopped]=useState(0);
  const [loading,setLoading]=useState(true),[guide,setGuide]=useState(false),[sound,setSound]=useState(false);
  const [tick,setTick]=useState(Date.now()),[offset,setOffset]=useState(0),[receipt,setReceipt]=useState(0);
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
    busy.current=true;setError("");setReceipt(0);setPending(null);setStopped(0);setRolling(true);
    const reduce=reducedMotion();
    try{
      const [data]=await Promise.all([spin.mutateAsync({cpToken,sequence:result.sequence,cost,terms:quoteRound(result.fund,result.housePercent,cost).terms}),sleep(reduce?0:1200)]);
      if(!live.current)return;
      setPending(data.last);
      for(let n=1;n<=4;n++){if(!live.current)return;setStopped(n);await sleep(reduce?0:240);}
      if(!live.current)return;
      syncView(data);setReceipt(Date.now());
      if(sound&&audio.current&&data.last?.symbol&&data.last.reward>data.last.cost)playTone(audio.current,data.last.symbol);
    }catch(e){if(live.current)setError(e instanceof Error?e.message:"Não foi possível confirmar a rodada. Consulte o saldo antes de tentar novamente.");}
    finally{busy.current=false;if(live.current){setRolling(false);setPending(null);setStopped(0);}}
  }
  const last=result?.last,locked=loading||rolling||!!error||!result;
  const reward=last?.reward??0,net=reward-(last?.cost??0);
  return <main className="jd-page"><div className="jd-shell">
    <header className="jd-top"><button type="button" className="jd-back" disabled={rolling} onClick={onBack}><ArrowLeft size={18}/> Jogos</button><span className="jd-demo">DEMONSTRAÇÃO · 18+</span><span className="jd-account"><ShieldCheck size={16}/> Conectado</span></header>
    <section className="jd-hero" aria-label="Jacaré Dourado"><div className="jd-hero-art"><div className="jd-hero-image"/></div><div className="jd-hero-copy"><div className="jd-hero-kicker">TESOUROS DO JACARÉ</div><h1>JACARÉ <strong>DOURADO</strong></h1><span className="jd-hero-sub">Coleção dos animais dourados</span></div></section>
    <section className="jd-machine">
      <div className="jd-machine-top"><span><Gift size={16}/> 4 COLUNAS · 5 LINHAS</span><button className="jd-sound" type="button" aria-label={sound?"Desativar som":"Ativar som"} aria-pressed={sound} onClick={()=>void toggleSound()}>{sound?<Volume2 size={18}/>:<VolumeX size={18}/>}</button></div>
      <div className="jd-stage"><Reels result={last} pending={pending} rolling={rolling} stopped={stopped}/></div>
      <div key={receipt} className={"jd-prize-card"+(!rolling&&last&&net>0&&receipt?" jd-prize-positive":"")} role="status" aria-live="polite">
        <div className="jd-prize-title"><Coins size={18}/> {rolling?"RODADA EM ANDAMENTO":"PRÊMIO FICTÍCIO DA RODADA"}</div>
        <strong>{rolling||!last?"—":count(reward)} <small>créditos</small></strong>
        {!rolling&&last&&<><span>{last.symbol&&last.line!==null?labels[last.symbol]+" · Linha "+(last.line+1)+" ("+lineNames[last.line]+")":"Sem premiação"}</span>
          <span className={net>0?"jd-net-positive":"jd-net"}>Custo: {count(last.cost)} · Resultado líquido: {net>0?"+":""}{count(net)}</span>
          {last.symbol&&<span>{count(last.cost)} × {last.reward/last.cost} = {count(last.reward)} créditos</span>}</>}
      </div>
      <div className="jd-console">
        <div className="jd-wallet"><div className="jd-icon"><Wallet size={23}/></div><div><span>SALDO FICTÍCIO ACUMULADO</span><strong>{result?count(result.balance):"—"}</strong></div><Coins size={20} className="jd-wallet-end"/></div>
        <div className="jd-daily"><Clock size={17}/><div><b>+1.000 créditos a cada 24h</b><span>{result?"Próxima recarga: "+clock(remaining):"Consultando recarga"}</span></div></div>
        <div className="jd-controls">
          <div className="jd-stake"><span>VALOR DA RODADA</span><div className="jd-stake-select"><button type="button" aria-label="Diminuir valor" disabled={locked||cost<=1} onClick={()=>setCost(n=>Math.max(1,n-1))}><Minus size={20}/></button><strong>{cost}</strong><button type="button" aria-label="Aumentar valor" disabled={locked||cost>=50} onClick={()=>setCost(n=>Math.min(50,n+1))}><Plus size={20}/></button></div></div>
          <button type="button" className="jd-spin" disabled={locked||cost>(result?.balance??0)} onClick={()=>void play()}><RotateCw size={24} className={rolling?"jd-rotate":""}/><span>{rolling?"GIRANDO":loading?"CARREGANDO":"GIRAR"}</span></button>
        </div>
        <div className="jd-quick">{[1,5,10,20,50].map(n=><button type="button" key={n} disabled={locked} aria-pressed={n===cost} onClick={()=>setCost(n)}>{n}</button>)}</div>
        {result&&<p className="jd-notice">Chance de prêmio na última consulta: {chance(quoteRound(result.fund,result.housePercent,cost).winWeight)}. Consulte a tabela para detalhes. <button type="button" disabled={locked} onClick={()=>void reload()}>Atualizar</button></p>}
        <button className="jd-table-button" type="button" disabled={!result||rolling} onClick={()=>setGuide(true)}><List size={17}/> Tabela e simulação das linhas</button>
        {result&&cost>result.balance&&<p className="jd-notice">Saldo insuficiente para esse valor. Você pode selecionar um valor menor ou aguardar a recarga gratuita.</p>}
        {error&&<div role="alert" className="jd-error"><p>{error}</p><button type="button" onClick={()=>void reload()}>Consultar sessão</button><a href="/login">Login principal</a></div>}
      </div>
    </section>
    {guide&&result&&<LineGuide result={result} cost={cost} onClose={()=>setGuide(false)}/>}
    <details className="jd-details"><summary><Info size={16}/> Como funciona</summary><p>O saldo é individual, acumulativo e sem valor monetário. A conta recebe 1.000 créditos gratuitos a cada 24 horas desde o primeiro acesso à nova versão; recargas vencidas são somadas quando você retorna. Cada rodada utiliza de 1 a 50 créditos. As premiações retornam ao saldo fictício. O prêmio é o multiplicador da figura vezes o custo da rodada, sujeito ao fundo coletivo. As chances e a disponibilidade estão na tabela. Não há dinheiro real, depósitos, saques, compra de créditos ou conversão em dinheiro.</p></details>
    <footer className="jd-footer"><span>JACARÉ DOURADO</span><span>Créditos sem valor monetário</span></footer>
  </div></main>;
}
function Hub({cpToken}:{cpToken:string}){
  const [game,setGame]=useState<"hub"|"jacare"|"blackjack">("hub"),[balance,setBalance]=useState<number|null>(null),[error,setError]=useState("");
  const status=trpc.jacareDemo.status.useMutation();
  const statusAsync=status.mutateAsync;
  useEffect(()=>{
    if(game!=="hub")return;
    let live=true;
    setBalance(null);setError("");
    statusAsync({cpToken}).then(v=>{if(live)setBalance(v.balance);}).catch(()=>{if(live)setError("Não foi possível consultar o saldo. Confira seu login.");});
    return()=>{live=false;};
  },[game,cpToken,statusAsync]);
  if(game==="jacare")return <Game cpToken={cpToken} onBack={()=>setGame("hub")}/>;
  if(game==="blackjack")return <BlackjackDemo cpToken={cpToken} onBack={()=>setGame("hub")}/>;
  return <main className="bj-hub"><div className="bj-hub-shell">
    <header className="bj-hub-head"><a href="/"><ArrowLeft size={18}/> Voltar</a><h1>H2 GAMES</h1><small>DEMO · 18+</small></header>
    <div className="bj-wallet"><Wallet size={26}/><div><small>CARTEIRA COMPARTILHADA</small><strong>{balance===null?"—":count(balance)} <small>créditos fictícios</small></strong></div></div>
    {error&&<p role="alert">{error} <a href="/login">Entrar</a></p>}
    <div className="bj-game-grid">
      <button type="button" className="bj-game-card" onClick={()=>setGame("jacare")}><div className="bj-game-art"><Asset kind="croc"/></div><h2>JACARÉ DOURADO</h2><p>Quatro colunas, cinco linhas.</p><strong>ABRIR JOGO</strong></button>
      <button type="button" className="bj-game-card" onClick={()=>setGame("blackjack")}><div className="bj-game-art"><span className="bj-card"><b>A</b><strong>♠</strong><small>A</small></span><span className="bj-card bj-red"><b>K</b><strong>♥</strong><small>K</small></span></div><h2>BLACKJACK 21</h2><p>Dealer e clientes reais.</p><strong>ABRIR JOGO</strong></button>
    </div><p className="bj-hub-note">1.000 créditos gratuitos a cada 24h · sem valor monetário</p>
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
