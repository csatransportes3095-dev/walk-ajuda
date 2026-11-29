import { useCallback,useEffect,useRef,useState } from "react";
import { ArrowLeft, Coins, Gift, Info, Wallet, RotateCw, Minus, Plus, ShieldCheck } from "lucide-react";
import { trpc } from "@/lib/trpc";
import "./JacareDemo.css";

type Cost=10|20|50;
type View={cycleId:string;usedUnits:number;balance:number;remainingPlay:number;lastCost:number|null;lastReward:number|null;lastBonus:boolean;complete:boolean};
type Animal="croc"|"fish"|"duck"|"bonus";
const COSTS=[10,20,50] as const;
const label:Record<Animal,string>={croc:"Jacaré",fish:"Peixe",duck:"Pato",bonus:"Bônus do Jacaré"};
const count=(n:number)=>n.toLocaleString("pt-BR");
const sleep=(ms:number)=>new Promise<void>(resolve=>window.setTimeout(resolve,ms));
function readToken(){try{return localStorage.getItem("cp_token")||"";}catch{return "";}}
function reducedMotion(){return window.matchMedia("(prefers-reduced-motion: reduce)").matches;}
function Asset({kind}:{kind:Animal}){
  return <div className={"jd-animal jd-animal-"+kind} role="img" aria-label={label[kind]}>
    {kind==="bonus"&&<span className="jd-bonus-label"><Gift size={13}/> BÔNUS</span>}
    <span className="jd-animal-name">{kind==="bonus"?"JACARÉ":label[kind]}</span>
  </div>;
}
function board(view:View|null|undefined):Animal[][]{
  const n=view?.usedUnits??0;
  const kinds:Animal[]=["fish","duck","croc"];
  const reward=view?.lastReward??0;
  const winner:Animal=view?.lastBonus?"bonus":reward>0&&view?.lastCost&&reward>=view.lastCost?"fish":"duck";
  return [0,1,2].map(i=>[
    kinds[(i+n+1)%3],
    reward>0?winner:kinds[(i+n)%3],
    kinds[(i+n+2)%3]
  ]);
}
function Reels({result,pending,rolling,stopped}:{result:View|null|undefined;pending:View|null;rolling:boolean;stopped:number}){
  const final=board(pending??result);
  return <div className={"jd-reels"+(!rolling&&result?.lastReward?" jd-reels-win":"")} aria-label="Rolos de símbolos">
    {[0,1,2].map(col=>{
      const moving=rolling&&col>=stopped;
      const reel:Animal[]=["croc","fish","duck","fish","croc","duck"];
      return <div className={"jd-reel"+(moving?" jd-reel-moving":"")} key={col}>
        {moving?<div className="jd-reel-strip" aria-hidden="true">{[...reel,...reel].map((kind,i)=><Asset key={i} kind={kind}/>)}</div>
          :<div className="jd-reel-rest">{final[col].map((kind,i)=><div className={"jd-cell"+(i===1?" jd-payline":"")} key={i}><Asset kind={kind}/></div>)}</div>}
      </div>;
    })}
    <div className="jd-payline-marker" aria-hidden="true"/>
  </div>;
}
function Game({cpToken}:{cpToken:string}){
  const [result,setResult]=useState<View|null|undefined>(undefined);
  const [cost,setCost]=useState<Cost>(10);
  const [error,setError]=useState("");
  const [rolling,setRolling]=useState(false);
  const [pending,setPending]=useState<View|null>(null);
  const [stopped,setStopped]=useState(0);
  const [flash,setFlash]=useState(0);
  const [loading,setLoading]=useState(true);
  const live=useRef(true),busy=useRef(false);
  const status=trpc.jacareDemo.status.useMutation();
  const start=trpc.jacareDemo.start.useMutation();
  const spin=trpc.jacareDemo.spin.useMutation();
  const statusAsync=status.mutateAsync;
  const reload=useCallback(async()=>{
    if(busy.current)return;
    busy.current=true;setLoading(true);setError("");setFlash(0);
    try{const data=await statusAsync({cpToken});if(live.current)setResult(data);}
    catch{if(live.current)setError("Não foi possível consultar sua sessão. Confirme o login e tente novamente.");}
    finally{busy.current=false;if(live.current)setLoading(false);}
  },[cpToken,statusAsync]);
  useEffect(()=>{live.current=true;void reload();return()=>{live.current=false;};},[reload]);
  useEffect(()=>{
    if(result&&!result.complete&&cost>result.remainingPlay)setCost(10);
  },[result,cost]);
  async function begin(){
    if(busy.current)return;
    busy.current=true;setLoading(true);setError("");setFlash(0);
    try{
      const data=await start.mutateAsync({cpToken,finishedCycleId:result?.complete?result.cycleId:undefined});
      if(live.current){setResult(data);setCost(10);}
    }catch{if(live.current)setError("Não foi possível iniciar o ciclo. Consulte a sessão antes de tentar de novo.");}
    finally{busy.current=false;if(live.current)setLoading(false);}
  }
  async function play(){
    if(busy.current||!result||result.complete||cost>result.remainingPlay||cost>result.balance||error)return;
    busy.current=true;setError("");setFlash(0);setPending(null);setStopped(0);setRolling(true);
    const reduce=reducedMotion();
    try{
      const [data]=await Promise.all([spin.mutateAsync({cpToken,cycleId:result.cycleId,expectedUnits:result.usedUnits,cost}),sleep(reduce?0:1250)]);
      if(!live.current)return;
      setPending(data);
      for(let n=1;n<=3;n++){
        if(!live.current)return;
        setStopped(n);
        await sleep(reduce?0:320);
      }
      if(!live.current)return;
      setResult(data);setFlash(data.lastReward?Date.now():0);
    }catch{
      if(live.current)setError("Rodada não confirmada na tela. Consulte o saldo salvo antes de girar novamente.");
    }finally{
      busy.current=false;
      if(live.current){setRolling(false);setPending(null);setStopped(0);}
    }
  }
  const locked=loading||rolling||!!error;
  const amount=result?.balance??1000;
  const available=result?.remainingPlay??1000;
  const reward=result?.lastReward??0;
  const costIndex=COSTS.indexOf(cost);
  const bonus=!!result?.lastBonus&&reward>0;
  const validCost=cost<=available&&cost<=amount;
  const message=rolling?"Rolos em movimento…":result?.complete?"Ciclo concluído":result?.lastReward==null?"Escolha o valor da rodada":reward===0?"Rodada sem premiação":bonus?"Bônus do Jacaré":"Premiação fictícia";
  return <main className="jd-page">
    <div className="jd-shell">
      <header className="jd-top">
        <a href="/" className="jd-back"><ArrowLeft size={18}/> <span>Voltar</span></a>
        <span className="jd-demo">DEMONSTRAÇÃO · 18+</span>
        <span className="jd-account"><ShieldCheck size={16}/> Conectado</span>
      </header>
      <section className="jd-hero" aria-label="Jacaré Dourado">
        <div className="jd-hero-art"><div className="jd-hero-image"/></div>
        <div className="jd-hero-copy"><div className="jd-hero-kicker">TESOUROS DO JACARÉ</div><h1>JACARÉ <strong>DOURADO</strong></h1><span className="jd-hero-sub">A coleção dos animais dourados</span></div>
      </section>
      <section className="jd-machine" aria-label="Demonstração do jogo">
        <div className="jd-machine-top"><span><Gift size={16}/> BÔNUS DO JACARÉ</span><span className="jd-mini">CICLO DEMO</span></div>
        <div className="jd-stage">
          <Reels result={result} pending={pending} rolling={rolling} stopped={stopped}/>
          {flash>0&&!rolling&&reward>0&&<div key={flash} className={"jd-reward-fx"+(bonus?" jd-reward-bonus":"")} aria-hidden="true"><span><Coins size={23}/></span><span>+{count(reward)}</span></div>}
        </div>
        <div className={"jd-result"+(!rolling&&reward>0?" jd-result-win":"")} role="status" aria-live="polite">
          <span>{message}</span>
          {!rolling&&result?.lastReward!=null&&<strong>{reward>0?"+":""}{count(reward)} <small>créditos</small></strong>}
          {!rolling&&result?.lastCost!=null&&<small className="jd-net">Resultado líquido: {reward-result.lastCost>0?"+":""}{count(reward-result.lastCost)}</small>}
        </div>
        <div className="jd-console">
          <div className="jd-wallet"><div className="jd-icon"><Wallet size={24}/></div><div><span>SALDO FICTÍCIO</span><strong>{count(amount)}</strong></div><div className="jd-wallet-end"><Coins size={20}/></div></div>
          <div className="jd-controls">
            <div className="jd-stake"><span>VALOR DA RODADA</span><div className="jd-stake-select"><button type="button" aria-label="Diminuir valor" disabled={locked||costIndex===0} onClick={()=>setCost(COSTS[Math.max(0,costIndex-1)])}><Minus size={20}/></button><strong>{count(cost)}</strong><button type="button" aria-label="Aumentar valor" disabled={locked||costIndex===COSTS.length-1||COSTS[costIndex+1]>available} onClick={()=>setCost(COSTS[Math.min(COSTS.length-1,costIndex+1)])}><Plus size={20}/></button></div></div>
            <button type="button" className="jd-spin" disabled={locked||result===undefined||!!result&&!result.complete&&!validCost} onClick={()=>void(!result||result.complete?begin():play())}><RotateCw size={25} className={rolling?"jd-rotate":""}/><span>{rolling?"GIRANDO":loading?"CARREGANDO":!result?"INICIAR":result.complete?"NOVO CICLO":"GIRAR"}</span></button>
          </div>
          <div className="jd-limit"><span>Créditos de rodada restantes: {count(available)}</span><span>{result?.complete?"Finalizado":count(Math.round(100-available/10))+"%"}</span></div>
          <div className="jd-progress"><div style={{width:(100-available/10)+"%"}}/></div>
          {result?.complete&&<p className="jd-notice">Ciclo concluído. Seu saldo fictício fica guardado. Se iniciar um novo ciclo, receberá mais 1.000 créditos gratuitos, sem perder o acumulado.</p>}
          {error&&<div role="alert" className="jd-error"><p>{error}</p><button type="button" onClick={()=>void reload()}>Consultar sessão</button><a href="/login">Login principal</a></div>}
        </div>
      </section>
      <details className="jd-details"><summary><Info size={16}/> Como funciona a demonstração</summary><p>Cada novo ciclo acrescenta 1.000 créditos gratuitos ao saldo acumulado. As rodadas usam 10, 20 ou 50 créditos. Os prêmios, inclusive o bônus, são creditados no saldo fictício. O conjunto finito de prêmios é embaralhado no início do ciclo; os resultados não são sorteios independentes. O bônus faz parte do conjunto, não é uma premiação extra. O limite de rodadas por ciclo continua sendo 1.000 créditos. O saldo final é preservado e acumulado de um ciclo para o outro, sempre sem valor monetário. Não há depósitos, saques, compras de créditos ou conversão em dinheiro.</p></details>
      <footer className="jd-footer"><span>JACARÉ DOURADO</span><span>Créditos sem valor monetário</span></footer>
    </div>
  </main>;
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
  return <Game key={cpToken} cpToken={cpToken}/>;
}
