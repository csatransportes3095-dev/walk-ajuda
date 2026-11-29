import { useRef,useState } from "react";
import { trpc } from "@/lib/trpc";
import "./JacareDemo.css";
const STORAGE="jacare_demo_session_v1";
const names=["Jade","Coroa","Rubi","Moeda","Jacaré"];
const count=(n:number)=>n.toLocaleString("pt-BR");
function initialToken(){
  try{const value=sessionStorage.getItem(STORAGE);return value&&/^[a-f0-9]{64}$/.test(value)?value:null;}catch{return null;}
}
function SymbolArt({kind}:{kind:number}){
  return <svg viewBox="0 0 100 100" className="jd-symbol" role="img" aria-label={names[kind]}>
    <g stroke="#e2bb6c" strokeWidth="2" strokeLinejoin="round">
    {kind===0&&<><path fill="#145a42" d="M28 15H72L92 46 50 90 8 46Z"/><path fill="#44bb83" d="M28 15L37 46H8ZM72 15L63 46H92Z"/><path fill="#9be5b1" d="M28 15H72L63 46H37Z"/><path fill="#206e52" d="M37 46H63L50 90Z"/><path fill="#2e9d71" d="M8 46H37L50 90ZM92 46H63L50 90Z"/></>}
    {kind===1&&<><path fill="#8d5b18" d="M14 30L32 50 50 15 68 50 86 30 76 79H24Z"/><path fill="#e7b856" d="M14 30L32 50 50 15 68 50 86 30 75 65H25Z"/><path fill="#f8e0a4" d="M14 30L32 50 50 15 38 61 25 65Z"/><path fill="#efc974" d="M24 70H76V83H24Z"/><path fill="#13593b" d="M50 43L60 57 50 68 40 57Z"/></>}
    {kind===2&&<><path fill="#8a1b30" d="M28 15H72L90 34 78 70 50 88 22 70 10 34Z"/><path fill="#e14b60" d="M28 15H72L64 35H36Z"/><path fill="#fa9d9d" d="M10 34L28 15 36 35 25 58Z"/><path fill="#a72540" d="M90 34L72 15 64 35 75 58Z"/><path fill="#c92f4e" d="M36 35H64L75 58 50 88 25 58Z"/></>}
    {kind===3&&<><circle fill="#8f621e" cx="50" cy="50" r="40"/><circle fill="#e2b85b" cx="50" cy="48" r="35"/><circle fill="#b9802d" cx="50" cy="48" r="27"/><path fill="#f7dfa0" d="M50 25L60 38 73 48 60 58 50 71 40 58 27 48 40 38Z"/><path fill="#77521b" d="M44 42H56V54H44Z"/></>}
    {kind===4&&<><path fill="#163f2c" d="M10 67L21 36 45 15 72 20 92 44 75 61 41 75 27 87Z"/><path fill="#b38a35" d="M21 36L35 22 45 15 72 20 62 30 50 28 43 39 32 42Z"/><path fill="#3e8e56" d="M20 60L33 42 50 28 62 30 86 45 72 53 43 58Z"/><path fill="#78be73" d="M24 63L47 52 87 45 81 58 42 70Z"/><path fill="#19281b" d="M38 62L80 52 72 64 43 74Z"/><path fill="#f9e4ab" d="M50 60L55 67 60 57 65 63 70 55 75 59 79 53Z"/><path fill="#f9db80" d="M50 38L64 34 61 44 51 44Z"/><path stroke="#111e14" strokeWidth="3" d="M57 37V43"/><circle fill="#102317" cx="77" cy="44" r="2"/></>}
    </g>
  </svg>;
}
function tiles(round:number,last:number|null){
  const middle=last!==null&&last>0?[last>=100?4:last>=25?1:0,last>=100?4:last>=25?1:0,last>=100?4:last>=25?1:0]:[round%5,(round+2)%5,(round+4)%5];
  return [...[0,1,2].map(i=>(round+i*2+1)%5),...middle,...[0,1,2].map(i=>(round+i*3+3)%5)];
}
export default function JacareDemo(){
  const [token,setToken]=useState<string|null>(initialToken);
  const [error,setError]=useState("");
  const busyRef=useRef(false);
  const utils=trpc.useUtils();
  const status=trpc.jacareDemo.status.useQuery({token:token??""},{enabled:!!token,retry:false,staleTime:Infinity,refetchOnWindowFocus:false,refetchOnReconnect:false});
  const start=trpc.jacareDemo.start.useMutation();
  const spin=trpc.jacareDemo.spin.useMutation();
  const result=status.data;
  const busy=start.isPending||spin.isPending||status.isFetching;
  const finish=(next:string|null)=>{
    setToken(next);setError("");
    try{if(next)sessionStorage.setItem(STORAGE,next);else sessionStorage.removeItem(STORAGE);}catch{}
  };
  async function begin(){
    if(busyRef.current||token)return;busyRef.current=true;setError("");
    try{const {token:next,...data}=await start.mutateAsync();utils.jacareDemo.status.setData({token:next},data);finish(next);}
    catch{setError("Não foi possível iniciar a sessão. Tente novamente.");}finally{busyRef.current=false;}
  }
  async function play(){
    if(!token||!result||result.complete||busyRef.current||busy)return;
    busyRef.current=true;setError("");
    try{const data=await spin.mutateAsync({token,expectedRound:result.round});utils.jacareDemo.status.setData({token},data);}
    catch{setError("Não foi possível confirmar a rodada. Atualize a sessão antes de tentar novamente.");await status.refetch();}
    finally{busyRef.current=false;}
  }
  const board=tiles(result?.round??0,result?.last??null);
  const win=!!result?.last;
  return <main className="jd-page">
    <header className="jd-top"><a href="/" className="jd-back" aria-label="Voltar ao site">← <span>Voltar</span></a><span className="jd-demo">DEMONSTRAÇÃO · 18+</span><span className="jd-edition">EDIÇÃO I</span></header>
    <div className="jd-layout">
      <aside className="jd-brand">
        <div className="jd-emblem"><SymbolArt kind={4}/></div>
        <div className="jd-kicker">A coleção esmeralda</div>
        <h1>JACARÉ <span>DOURADO</span></h1>
        <p>Um salão de tesouros virtuais, inspirado no ouro e na jade.</p>
        <div className="jd-rule"><span/> JOGO RECREATIVO <span/></div>
        <p className="jd-small">Créditos gratuitos, sem valor monetário. Sem depósitos, saques ou prêmios reais.</p>
      </aside>
      <section className="jd-machine" aria-label="Jogo Jacaré Dourado">
        <div className="jd-machine-head"><span>TESOUROS DA JADE</span><span className="jd-round">RODADA {result?.round??0} / 100</span></div>
        <div className="jd-stats">
          <div><span>CRÉDITOS DISPONÍVEIS</span><strong>{count(result?.remaining??1000)}</strong></div>
          <div><span>PONTOS COLETADOS</span><strong>{count(result?.score??0)}</strong></div>
        </div>
        <div className={"jd-board"+(spin.isPending?" jd-spinning":"")+(win&&!spin.isPending?" jd-win":"")}>
          {board.map((kind,i)=><div className={"jd-tile"+(i>=3&&i<6?" jd-center":"")} key={i}><SymbolArt kind={kind}/></div>)}
        </div>
        <div className="jd-result" role="status" aria-live="polite">{spin.isPending?"Sorteando…":result?.complete?"Ciclo concluído":result?.last!=null?(result.last>0?"+"+count(result.last)+" pontos fictícios":"Rodada sem pontos"):token?"Preparando sessão":"Uma sessão gratuita de 100 rodadas"}</div>
        <div className="jd-progress" aria-label="Progresso do ciclo"><div style={{width:(result?.round??0)+"%"}}/></div>
        <div className="jd-actions">
          <div className="jd-cost"><span>CUSTO POR RODADA</span><strong>10 créditos</strong></div>
          {!token?<button className="jd-play" disabled={busy} onClick={()=>void begin()}>{start.isPending?"INICIANDO…":"INICIAR DEMO"}</button>:<button className="jd-play" disabled={busy||!result||result.complete||!!error} onClick={()=>void play()}>{spin.isPending?"GIRANDO…":result?.complete?"CONCLUÍDO":"GIRAR"}</button>}
        </div>
        {error&&<div className="jd-error" role="alert">{error}{token&&<button onClick={async()=>{const next=await status.refetch();if(next.isSuccess)setError("");}}>Atualizar sessão</button>}</div>}
        {status.isError&&<div className="jd-error" role="alert">Sessão indisponível. <button disabled={busy} onClick={()=>void status.refetch()}>Consultar novamente</button></div>}
        {token&&(result?.complete||status.isError)&&<button className="jd-end" disabled={busy} onClick={()=>finish(null)}>Encerrar sessão</button>}
        <details className="jd-details"><summary>Como funciona</summary><p>As rodadas consomem créditos gratuitos. Os resultados são retirados de um conjunto finito de premiações virtuais embaralhado no início da sessão; não são sorteios independentes. Os símbolos representam o resultado. Os pontos coletados não compram novas rodadas e não podem ser resgatados. Cada sessão expira em 24 horas.</p></details>
      </section>
    </div>
    <footer className="jd-footer"><span>JACARÉ DOURADO</span><span>Experiência fictícia • Jogue por diversão.</span></footer>
  </main>;
}
