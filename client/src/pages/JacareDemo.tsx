import { useCallback,useEffect,useLayoutEffect,useRef,useState } from "react";
import { ArrowLeft, Coins, Gift, Info, Wallet, RotateCw, Minus, Plus, ShieldCheck, Clock, List, X, Volume2, VolumeX, Crown, ChevronRight } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { PAYLINES,ODDS_SCALE,quoteRound,type Animal,type DemoResult } from "@shared/jacareDaily";
import {formatDemoBRL,formatDemoWholeBRL} from "@shared/h2DemoMoney";
import "./JacareDemo.css";
import "./GameRoom.css";
import "./JacareReelSprite.css";
import {useJacareReelSprite} from "./useJacareReelSprite";
import BlackjackDemo from "./BlackjackDemo";
import {useGameActivity} from "./useGameActivity";
import "./H2GamesVisual.css";
import "./H2GamesReference.css";
import {H2_GAMES,H2_GAME_IDS,type H2GameId} from "@shared/h2GameCatalog";
import {PracticeScope,sessionScope,usePracticeSave} from "./usePracticeSave";
import H2PracticeArena,{H2PracticePreview} from "./H2PracticeArena";
import H2SharedDraw from "./H2SharedDraw";
import {RoundNotice} from "./H2MultiplayerUX";
type View={balance:number;nextGrantAt:number;serverNow:number;sequence:number;granted:number;last:DemoResult|null;housePercent:number;fund:number};
const chance=(weight:number)=>(weight*100/ODDS_SCALE).toLocaleString("pt-BR",{maximumFractionDigits:4})+"%";
const labels:Record<Animal,string>={croc:"Jacaré",fish:"Peixe",duck:"Pato",turtle:"Tartaruga",bonus:"Bônus"};
const lineNames=["Superior","Central","Inferior","Em V","Em V invertido"];

const sleep=(ms:number)=>new Promise<void>(resolve=>window.setTimeout(resolve,ms));
function readToken(){try{return localStorage.getItem("cp_token")||"";}catch{return "";}}
function reducedMotion(){return window.matchMedia("(prefers-reduced-motion: reduce)").matches;}
function clock(ms:number){const seconds=Math.max(0,Math.ceil(ms/1000));return [Math.floor(seconds/3600),Math.floor(seconds%3600/60),seconds%60].map(n=>String(n).padStart(2,"0")).join(":");}
function Asset({kind}:{kind:Animal}){
  return <div className={"jd-animal jd-animal-"+kind} role="img" aria-label={labels[kind]}>
    <span className="jd-animal-name">{labels[kind]}</span>
  </div>;
}
const idleBoard:Animal[][]=[["fish","duck","turtle"],["duck","turtle","croc"],["turtle","croc","fish"],["croc","fish","duck"]];
function LineOverlay({line,preview=false}:{line:number;preview?:boolean}){
  return <svg className="jd-line-svg" data-line={line} data-line-kind={preview?"selection":"result"} viewBox="0 0 400 300" preserveAspectRatio="none" aria-hidden="true">
    <polyline points={PAYLINES[line].map((r,c)=>(50+c*100)+","+(50+r*100)).join(" ")} fill="none" stroke={preview?"#9be6f2":"#e9d49b"} strokeOpacity={preview?.9:.82} strokeDasharray={preview?"6 5":undefined} strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke"/>
    {PAYLINES[line].map((r,c)=><circle key={c} cx={50+c*100} cy={50+r*100} r={preview?4:5} fill={preview?"#163344":"#fff0b4"} stroke={preview?"#9be6f2":"#805d2d"} strokeWidth="1.5"/>)}
  </svg>;
}
function Reels({result,pending,rolling,stopped,animate,selectedLine}:{result:Pick<DemoResult,"board"|"line">|null|undefined;pending:Pick<DemoResult,"board"|"line">|null;rolling:boolean;stopped:number;animate:boolean;selectedLine?:number}){
  const sprite=useJacareReelSprite();
  const final=pending??result;
  const board=final?.board??idleBoard;
  const resultLine=!rolling&&result?.line!=null?result.line:null;
  const previewLine=!rolling&&selectedLine!==undefined&&selectedLine!==resultLine?selectedLine:null;
  const line=previewLine===null?resultLine:null;
  return <div className="jd-reels" aria-label={"Quatro colunas e três linhas"+(previewLine!==null?" · Linha selecionada "+(previewLine+1)+", sem indicação de prêmio":line!==null?" · Linha premiada "+(line+1):"")}>
    {[0,1,2,3].map(col=>{
      const moving=animate&&rolling&&col>=stopped;
      const strip:Animal[]=["croc","fish","duck","turtle","fish","duck"];
      return <div className={"jd-reel"+(moving?" jd-reel-moving":"")} data-reel-state={moving?"moving":"settled"} key={col}>
        {moving?(sprite?<img className="jd-sprite-belt" src={sprite} alt="" aria-hidden="true" draggable={false}/>:<div className="jd-reel-strip jd-live-strip" aria-hidden="true">{[...strip,...strip].map((kind,i)=><Asset key={i} kind={kind}/>)}</div>):
          <div className={"jd-reel-rest"+(animate&&(rolling||!!result)?" jd-reel-rest-motion":"")}>{board[col].map((kind,i)=><div className={"jd-cell"+(line!==null&&PAYLINES[line][col]===i?" jd-winning-cell":"")} key={i}><Asset kind={kind}/></div>)}</div>}
      </div>;
    })}
    {line!==null&&<LineOverlay line={line}/>}
    {previewLine!==null&&<LineOverlay line={previewLine} preview/>}
  </div>;
}
function LineGuide({result,cost,line,onSelect,onClose}:{result:View;cost:number;line:number;onSelect:(line:number)=>void;onClose:()=>void}){
  const quote=quoteRound(result.fund,result.housePercent,cost,line);
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const node=dialog.current;if(node&&!node.open)node.showModal();return()=>{if(node?.open)node.close();};},[]);
  return <dialog ref={dialog} className="jd-guide" onCancel={e=>{e.preventDefault();onClose();}}>
    <div className="jd-guide-head"><h2>Tabela, chances e linhas</h2><button type="button" aria-label="Fechar tabela" onClick={onClose}><X size={22}/></button></div>
    <p>Escolha uma das cinco linhas antes de girar. O valor escolhido vale para essa linha, e somente ela pode pagar na rodada. Todas as linhas têm o mesmo multiplicador e a mesma chance para a mesma figura. Não são cinco apostas simultâneas.</p>
    <div className="jd-line-options">{lineNames.map((name,i)=><button type="button" key={name} aria-pressed={line===i} onClick={()=>onSelect(i)}>{i+1} · {name}</button>)}</div>
    <div className="jd-reels jd-guide-grid">{[0,1,2,3].map(c=><div key={c}>{[0,1,2].map(r=><div key={r} className={"jd-guide-cell"+(PAYLINES[line][c]===r?" jd-guide-on":"")}>{PAYLINES[line][c]===r?"✓":"·"}</div>)}</div>)}<LineOverlay line={line} preview/></div>
    <p>A linha escolhida neste painel também será usada na próxima rodada.</p>
    <h3>Rodada de {formatDemoBRL(cost)} fictícios — multiplicadores</h3>
    <p>A distribuição atual tem mais devoluções e pequenos prêmios, com prêmios maiores mais raros. Devolução integral não é ganho líquido. Não há garantia de prêmio em uma sequência de giros.</p>
    <table><thead><tr><th>Símbolo</th><th>Multiplicador</th><th>Prêmio</th><th>Chance</th></tr></thead><tbody>{quote.table.map(t=><tr key={t.kind}><td><div className="h2g-guide-symbol"><Asset kind={t.kind}/><span>{labels[t.kind]}</span></div></td><td>{t.multiplier}×</td><td>{formatDemoBRL(t.payout)}</td><td>{chance(t.activeWeight)}</td></tr>)}</tbody></table>
    <p>Chance de receber algum prêmio: {chance(quote.winWeight)}. Chance de ganho líquido: {chance(quote.table.filter(t=>t.multiplier>1).reduce((sum,t)=>sum+t.activeWeight,0))}. Chance sem prêmio: {chance(ODDS_SCALE-quote.winWeight)}. Reserva virtual: {result.housePercent}%. O fundo compartilhado recebe {100-result.housePercent}% de cada rodada. Prêmios maiores que o fundo disponível têm chance zero. O fundo e as chances podem mudar com outras rodadas ou alterações do ADM. Se as chances mudarem antes da confirmação, a rodada não será debitada. Os resultados não usam histórico individual de perdas ou ganhos.</p>
    <p>O percentual destinado ao fundo é um limite acumulado, não uma promessa de distribuir todo o valor a cada 1.000 créditos. Valores exclusivamente fictícios.</p>
    <button type="button" className="jd-guide-close" onClick={onClose}>Fechar</button>
  </dialog>;
}
function playTone(ctx:AudioContext,animal:Animal,volume:number){
  // Short synthetic sound, not a recording of an animal.
  if(ctx.state!=="running"||document.hidden||!volume)return;
  const t=ctx.currentTime,osc=ctx.createOscillator(),gain=ctx.createGain(),filter=ctx.createBiquadFilter();
  osc.type=animal==="croc"||animal==="bonus"?"triangle":"sine";
  osc.frequency.setValueAtTime(animal==="croc"||animal==="bonus"?98:440,t);
  osc.frequency.exponentialRampToValueAtTime(animal==="croc"||animal==="bonus"?47:550,t+.32);
  filter.type="lowpass";filter.frequency.value=animal==="croc"||animal==="bonus"?240:900;
  gain.gain.setValueAtTime(.001,t);gain.gain.exponentialRampToValueAtTime(Math.max(.001,.065*volume),t+.06);gain.gain.exponentialRampToValueAtTime(.001,t+.43);
  osc.connect(filter);filter.connect(gain);gain.connect(ctx.destination);osc.start(t);osc.stop(t+.45);
}
function Game({cpToken,onBack,onMulti}:{cpToken:string;onBack:()=>void;onMulti:()=>void}){
  const [result,setResult]=useState<View|null>(null),[error,setError]=useState("");
  const [cost,setCost]=usePracticeSave("jacare-cost",()=>1,(v):v is number=>typeof v==="number"&&Number.isInteger(v)&&v>=1&&v<=50);
  const [selectedLine,setSelectedLine]=usePracticeSave("jacare-active-line",()=>1,(v):v is number=>typeof v==="number"&&Number.isInteger(v)&&v>=0&&v<5);
  const [rolling,setRolling]=useState(false),[pending,setPending]=useState<DemoResult|null>(null),[stopped,setStopped]=useState(0);
  const [loading,setLoading]=useState(true),[guide,setGuide]=useState(false),[sound,setSound]=useState(false);
  const [volume,setVolume]=usePracticeSave("jacare-volume",()=>.7,(v):v is number=>typeof v==="number"&&Number.isFinite(v)&&v>=0&&v<=1);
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
      const [data]=await Promise.all([spin.mutateAsync({cpToken,sequence:result.sequence,cost,selectedLine,terms:quoteRound(result.fund,result.housePercent,cost,selectedLine).terms}),sleep(reduce?0:650)]);
      if(!live.current)return;
      setPending(data.last);
      if(!reduce){for(let n=1;n<=4;n++){if(!live.current)return;setStopped(n);if(n<4)await sleep(90);}}
      if(!live.current)return;
      syncView(data);
      if(sound&&audio.current&&data.last?.symbol&&data.last.reward>data.last.cost)playTone(audio.current,data.last.symbol,volume);
    }catch(e){if(live.current)setError(e instanceof Error?e.message:"Não foi possível confirmar a rodada. Consulte o saldo antes de tentar novamente.");}
    finally{busy.current=false;if(live.current){setRolling(false);setPending(null);setStopped(0);}}
  }
  const last=result?.last,locked=loading||rolling||!!error||!result;
  const reward=last?.reward??0,net=reward-(last?.cost??0);
  const currentQuote=result?quoteRound(result.fund,result.housePercent,cost,selectedLine):null;
  const outcome=rolling?"pending":!last?"idle":net>0?"profit":net===0?"refund":reward>0?"partial":"loss";
  return <main className="jd-page jd-readable gr-page gr-slot jd-sprite-screen h2g-skin h2g-jacare h2g-stage-v2 h2g-premium h2g-reference" aria-label="Jacaré Dourado — demonstração"><div className="jd-shell">
    <header className="jd-top">
      <button type="button" className="jd-back" aria-label="Fechar jogo" disabled={rolling} onClick={onBack}><ArrowLeft size={18}/> <span>Fechar jogo</span></button>
      <h1><span><Crown size={15} aria-hidden="true"/> H2 GAMES</span>JACARÉ DOURADO</h1>
      <button className="jd-sound" type="button" aria-label={sound?"Desativar som":"Ativar som"} aria-pressed={sound} onClick={()=>void toggleSound()}>{sound?<Volume2 size={20}/>:<VolumeX size={20}/>}</button>
    </header>
    <div className="jd-wallet-row">
      <div className="jd-wallet"><Wallet size={18}/><div><span>SALDO FICTÍCIO</span><strong>{result?formatDemoBRL(result.balance):"—"}</strong></div></div>
      <div className="jd-daily"><Gift size={19}/><div><b>Recarga gratuita</b><span>+{formatDemoWholeBRL(1000)} / 24h · {result?clock(remaining):"—"}</span></div></div>
    </div>
    <section className="jd-machine gr-cabinet jd-cinema">
      <div className="jd-machine-top"><button type="button" className="jd-rules-link" disabled={rolling||loading} title="Modo solo · abrir sala compartilhada" onClick={onMulti}>Multiplayer</button><div className="jd-active-line"><label htmlFor="jd-active-line">LINHA ATIVA</label><select id="jd-active-line" aria-label="Linha da rodada" disabled={locked} value={selectedLine} onChange={e=>setSelectedLine(Number(e.target.value))}>{lineNames.map((name,i)=><option key={i} value={i}>{i+1} · {name}</option>)}</select></div><button type="button" className="jd-rules-link" disabled={!result||rolling} onClick={()=>setGuide(true)}><List size={16}/> Tabela e chances</button></div>
      <div className="h2g-board-region">
        <div className="jd-cabinet-screen"><div className="jd-stage"><Reels result={last} pending={pending} rolling={rolling} stopped={stopped} animate={animate} selectedLine={selectedLine}/></div></div>
      </div>
      <div className="jd-prize-card h2g-result" data-outcome={outcome} role="status" aria-live="polite" aria-atomic="true">
        <div className="jd-receipt-copy">
          <span className="h2g-result-label">{rolling?"CONFIRMANDO RODADA":last?"ÚLTIMA RODADA":"RESULTADO"}</span>
          <strong>{rolling?"Aguardando resultado":!last?"Nenhuma rodada":net>0?"Ganho líquido":net===0?"Devolução integral":reward>0?"Devolução parcial":"Sem prêmio"}</strong>

        </div>
        <div className="jd-receipt-total"><b>{rolling||!last?"—":(net>0?"+":"")+formatDemoBRL(net)}</b><small>líquido fictício</small></div>
        {!rolling&&last&&<div className="h2g-receipt-metrics"><div><span>Usado</span><b>{formatDemoBRL(last.cost)}</b></div><div><span>Combinação / linha</span><b>{last.symbol?labels[last.symbol]+(last.line===null?"":" · L"+(last.line+1)):"—"}</b></div><div><span>Retorno</span><b>{formatDemoBRL(reward)}</b></div><div><span>Multiplicador</span><b>{last.cost>0?(reward/last.cost).toLocaleString("pt-BR",{maximumFractionDigits:2})+"×":"—"}</b></div></div>}
      </div>
      {!rolling&&last&&result&&<RoundNotice title={net>0?"Ganho líquido":net===0?"Devolução integral":reward>0?"Devolução parcial":"Sem prêmio"} tone={net>0?"player":net===0?"tie":"cpu"} eventKey={String(result.sequence)} inline={false} motion={animate}/>}
      <div className="jd-console">
        <div className="jd-controls">
          <div className="jd-stake"><span>VALOR FICTÍCIO</span><div className="jd-stake-select"><button type="button" aria-label="Diminuir valor" disabled={locked||cost<=1} onClick={()=>setCost(n=>Math.max(1,n-1))}><Minus size={20}/></button><strong aria-live="polite" aria-atomic="true">{formatDemoBRL(cost)}</strong><button type="button" aria-label="Aumentar valor" disabled={locked||cost>=50} onClick={()=>setCost(n=>Math.min(50,n+1))}><Plus size={20}/></button></div></div>
          <div className="jd-quick">{[1,5,10,20,50].map(n=><button type="button" key={n} disabled={locked} aria-pressed={n===cost} onClick={()=>setCost(n)}>{formatDemoWholeBRL(n)}</button>)}</div>
        </div>
        <button type="button" className="jd-spin" disabled={locked||cost>(result?.balance??0)} onClick={()=>void play()}><RotateCw size={22} className={rolling?"jd-rotate":""}/><span>{rolling?"GIRANDO":loading?"CARREGANDO":"GIRAR"}</span></button>
        {currentQuote&&<div className="h2g-odds-summary" aria-label="Chances da rodada">
          <div><span>Com retorno</span><b>{chance(currentQuote.winWeight)}</b></div>
          <div><span>Sem retorno</span><b>{chance(ODDS_SCALE-currentQuote.winWeight)}</b></div>
          <div><span>Ganho líquido</span><b>{chance(currentQuote.table.filter(t=>t.multiplier>1).reduce((sum,t)=>sum+t.activeWeight,0))}</b></div>
        </div>}
        {currentQuote&&<div className="jd-odds-row"><button type="button" disabled={locked} onClick={()=>setGuide(true)}>Chances e prêmios</button><button type="button" disabled={locked} onClick={()=>void reload()}>Atualizar</button></div>}
        {currentQuote?.winWeight===0&&<p className="jd-notice" role="status">Chance de prêmio: zero nas condições atuais. O giro consumirá créditos fictícios sem possibilidade de prêmio. Confira a tabela antes de continuar.</p>}
        {result&&cost>result.balance&&<p className="jd-notice" role="status">Saldo fictício insuficiente para {formatDemoBRL(cost)}. Recarga gratuita a cada 24h.</p>}
        {error&&<div role="alert" className="jd-error"><p>{error}</p><button type="button" onClick={()=>void reload()}>Consultar sessão</button><a href="/login">Login principal</a></div>}
      </div>
    </section>
    {guide&&result&&<LineGuide result={result} cost={cost} line={selectedLine} onSelect={setSelectedLine} onClose={()=>setGuide(false)}/>}
    <details className="jd-details"><summary><Info size={18}/> Preferências e regras</summary><div className="jd-display-options"><label className="bj-volume-control">Volume <input type="range" aria-label="Volume do Jacaré" min={0} max={1} step={.05} value={volume} onChange={e=>setVolume(Number(e.target.value))}/></label><button type="button" aria-pressed={animate} disabled={rolling||systemReduce} onClick={()=>setMotion(v=>!v)}>Movimento: {animate?"ligado":"reduzido"}</button>{systemReduce&&<span>Preferência do dispositivo</span>}</div><p>O saldo é individual, acumulativo e sem valor monetário. A indicação em R$ é apenas visual: 1 crédito representa R$ 1,00 fictício, sem direito a conversão. A conta recebe 1.000 créditos gratuitos a cada 24 horas desde o primeiro acesso à nova versão; recargas vencidas são somadas quando você retorna. Cada rodada utiliza de 1 a 50 créditos. As premiações retornam ao saldo fictício. O prêmio é o multiplicador da figura vezes o custo da rodada, sujeito ao fundo coletivo. As chances e a disponibilidade estão na tabela. Não há dinheiro real, depósitos, saques, compra de créditos ou conversão em dinheiro.</p></details>
    <footer className="jd-footer"><span>DEMO · 18+</span><span>R$ fictícios · sem valor monetário</span></footer>
  </div></main>;
}

function JacareModes({cpToken,onBack}:{cpToken:string;onBack:()=>void}){
 const [mode,setMode]=usePracticeSave<"solo"|"multiplayer">("mode-jacare",()=>"solo",(v):v is "solo"|"multiplayer"=>v==="solo"||v==="multiplayer");
 if(mode==="solo")return <Game cpToken={cpToken} onBack={onBack} onMulti={()=>setMode("multiplayer")}/>;
 return <main className="h2g-skin h2p-page h2p-casino h2g-jacare h2g-stage-v2 h2g-premium h2g-reference jd-readable jd-sprite-screen" data-game="jacare"><div className="h2p-shell">
  <header className="h2p-head"><button type="button" aria-label="Voltar aos jogos" onClick={onBack}><ArrowLeft/></button><div><small>H2 GAMES · MULTIPLAYER</small><h1>Jacaré Dourado</h1></div><Crown aria-hidden="true"/></header>
  <div className="h2p-actions h2p-mode-tabs" aria-label="Modo de jogo"><button type="button" aria-pressed={false} onClick={()=>setMode("solo")}>Solo</button><button type="button" aria-pressed={true} onClick={()=>setMode("multiplayer")}>Multiplayer</button></div>
  <H2SharedDraw game="jacare" cpToken={cpToken} renderJacare={board=><section className="h2p-table h2p-shared-jacare-board" data-result-ready={!!board}>
   <div className="jd-cabinet-screen"><div className="jd-stage">{board?<Reels result={{board,line:null}} pending={null} rolling={false} stopped={4} animate={false}/>:<div className="jd-reels" aria-label="Painel aguardando resultado">{Array.from({length:4},(_,col)=><div className="jd-reel" key={col}>{Array.from({length:3},(_,row)=><div className="jd-cell h2p-shared-placeholder" key={row}>?</div>)}</div>)}</div>}</div></div>
   <p className="h2p-demo-note">Preveja a figura na célula destacada · segunda coluna, segunda linha.</p>
  </section>}/>
 </div></main>;
}

const validGame=(v:unknown):v is "hub"|H2GameId=>v==="hub"||H2_GAME_IDS.includes(v as H2GameId);
function Hub({cpToken}:{cpToken:string}){
  const [game,setGame]=usePracticeSave<"hub"|H2GameId>("active-game",()=>"hub",validGame),[balance,setBalance]=useState<number|null>(null),[error,setError]=useState("");
  const visibility=trpc.jacareDemo.lobbyVisibility.useQuery(undefined,{staleTime:0,refetchInterval:game==="hub"?15000:false,refetchOnWindowFocus:true,retry:1});
  const visibleGames=visibility.isError?[]:visibility.data?.games??[];
  const [restored,setRestored]=useState(false);
  useEffect(()=>{if(restored||visibility.isPending||visibility.isError)return;if(game!=="hub"&&!visibleGames.includes(game))setGame("hub");setRestored(true);},[restored,visibility.isPending,visibility.isError,visibility.data,game]);
  const showJacare=visibleGames.includes("jacare"),showBlackjack=visibleGames.includes("blackjack");
  const visibleCount=visibleGames.length;
  useGameActivity(cpToken,game==="jacare"||game==="blackjack"?game:"hub");
  useLayoutEffect(()=>{window.scrollTo({top:0,left:0,behavior:"instant"});},[game]);
  const status=trpc.jacareDemo.status.useMutation();
  const statusAsync=status.mutateAsync;
  useEffect(()=>{
    if(game!=="hub")return;
    let live=true;
    setBalance(null);setError("");
    statusAsync({cpToken}).then(v=>{if(live)setBalance(v.balance);}).catch(()=>{if(live)setError("Não foi possível consultar o saldo. Confira seu login.");});
    return()=>{live=false;};
  },[game,cpToken,statusAsync]);
  // Verify admin visibility before restoring a route after a page reload.
  // A game already open can finish; a hidden game cannot be reopened.
  if(game!=="hub"&&!restored)return <main className="jd-page">{visibility.isError?<><p role="alert">Não foi possível recuperar o jogo.</p><button onClick={()=>void visibility.refetch()}>Tentar novamente</button><button onClick={()=>setGame("hub")}>Voltar aos jogos</button></>:<p role="status">Recuperando partida…</p>}</main>;
  if(game==="blackjack")return <BlackjackDemo cpToken={cpToken} onBack={()=>setGame("hub")}/>;
  if(game==="jacare")return <JacareModes cpToken={cpToken} onBack={()=>setGame("hub")}/>;
  if(game!=="hub")return <H2PracticeArena key={game} game={game} cpToken={cpToken} onBack={()=>setGame("hub")}/>;
  return <main className="bj-hub gr-page gr-lobby h2g-skin h2g-lobby h2g-premium h2g-reference"><div className="bj-hub-shell">
    <header className="bj-hub-head"><a href="/" aria-label="Voltar ao site"><ArrowLeft size={20}/><span>Voltar ao site</span></a><h1><Crown size={23} aria-hidden="true"/><span>H2</span> GAMES</h1><small>DEMO · 18+</small></header>
    <section className="h2g-premium-hero" aria-label="H2 Games">
      <div className="h2g-hero-emblem" aria-hidden="true"><Crown/></div>
      <div className="h2g-hero-title" aria-hidden="true"><span>H2</span><span>GAMES</span></div>
      <p>SUA PLATAFORMA DE DEMONSTRAÇÕES</p>
      <span className="h2g-hero-edition">DEMONSTRAÇÕES GRATUITAS · 18+</span>
    </section>
    <div className="bj-wallet h2g-lobby-wallet"><Wallet size={26}/><div><small>CARTEIRA FICTÍCIA</small><strong>{balance===null?"—":formatDemoBRL(balance)}</strong><span>R$ simulados · sem valor monetário</span></div><span className="h2g-wallet-note">Saldo de Jacaré e Blackjack</span></div>
    {error&&<p role="alert">{error} <a href="/login">Entrar</a></p>}
    <section className="h2g-library" aria-labelledby="h2g-library-title"><div className="h2g-section-head"><div><h2 id="h2g-library-title">Escolha seu jogo</h2></div><span>{visibleCount} {visibleCount===1?"demonstração":"demonstrações"}</span></div>
    {visibility.isPending?<p role="status" className="h2g-library-notice">Consultando jogos disponíveis…</p>:visibility.isError?<p role="alert" className="h2g-library-notice">Não foi possível consultar os jogos. <button type="button" onClick={()=>void visibility.refetch()}>Tentar novamente</button></p>:visibleCount===0?<p role="status" className="h2g-library-notice">Nenhum jogo está disponível no momento.</p>:null}
    <div className="bj-game-grid" data-visible-games={visibleCount}>
      {showJacare&&<button type="button" className="bj-game-card h2g-game-card" onClick={()=>setGame("jacare")}>
        <div className="bj-game-art h2g-cover h2g-cover--croc" aria-hidden="true"><img src="/jacare-media/h2-approved-croc-cover.svg" alt="" draggable={false}/></div>
        <div className="h2g-card-copy"><h3>JACARÉ DOURADO</h3><span className="h2g-card-kicker">SOLO E MULTIPLAYER</span></div>
        <span className="h2g-game-action">Abrir jogo <ChevronRight size={18} aria-hidden="true"/></span>
      </button>}
      {showBlackjack&&<button type="button" className="bj-game-card h2g-game-card" onClick={()=>setGame("blackjack")}>
        <div className="bj-game-art h2g-cover h2g-cover--cards" aria-hidden="true"><img src="/jacare-media/h2-approved-blackjack-cover.svg" alt="" draggable={false}/></div>
        <div className="h2g-card-copy"><h3>BLACKJACK 21</h3><span className="h2g-card-kicker">SOLO E MULTIPLAYER</span></div>
        <span className="h2g-game-action">Abrir jogo <ChevronRight size={18} aria-hidden="true"/></span>
      </button>}
      {H2_GAMES.filter(item=>item.id!=="jacare"&&item.id!=="blackjack"&&visibleGames.includes(item.id)).map(item=>{
        return <button key={item.id} type="button" className="bj-game-card h2g-game-card h2g-practice-tile" data-game={item.id} onClick={()=>setGame(item.id)}>
          <div className="bj-game-art h2g-cover h2g-cover--practice" aria-hidden="true"><H2PracticePreview game={item.id}/></div>
          <div className="h2g-card-copy"><h3>{item.label}</h3><span className="h2g-card-kicker">{item.description}</span></div>
          <span className="h2g-game-action">Abrir jogo <ChevronRight size={18} aria-hidden="true"/></span>
        </button>;
      })}
    </div></section><p className="bj-hub-note">Jacaré e Blackjack: {formatDemoBRL(1000)} fictícios gratuitos a cada 24h (1.000 créditos).<br/>Truco, Poker, Dominó, Tranca e Roleta: solo ou multiplayer sem carteira. Jacaré multiplayer: previsão gratuita sem movimentar créditos. Presença aproximada registrada no Jacaré e Blackjack.</p>
  </div></main>;
}
function ScopedHub({cpToken}:{cpToken:string}){
  const [scope,setScope]=useState<string|null|undefined>(undefined);
  useEffect(()=>{let live=true;void sessionScope(cpToken).then(value=>{if(live)setScope(value)});return()=>{live=false};},[cpToken]);
  if(scope===undefined)return <main className="jd-page"><p role="status">Recuperando partida…</p></main>;
  return <PracticeScope.Provider value={scope}><Hub cpToken={cpToken}/></PracticeScope.Provider>;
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
  return <ScopedHub key={cpToken} cpToken={cpToken}/>;
}
