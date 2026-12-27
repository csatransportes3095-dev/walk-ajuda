import {useMemo,useState} from "react";
import {useLocation} from "wouter";
import {trpc} from "@/lib/trpc";
import {toast} from "sonner";
import {Plus,LogOut,AlertTriangle,ChevronRight,Wallet,ShoppingCart,CreditCard,Eye,EyeOff,Search,ChartPie,CalendarDays,BrainCircuit,BarChart3,RefreshCw} from "lucide-react";
import {BandeiraLogoPequena} from "@/components/BandeiraLogo";
import CardsSmartPanel,{type SmartTab} from "@/components/cartoes/CardsSmartPanel";
import {normalizeCard,overdue,summarize,type Card} from "@shared/cardPlanning";

const GRADIENTS: Record<string, string> = {
  purple: "linear-gradient(135deg, #5b21b6 0%, #7c3aed 45%, #a855f7 100%)",
  blue:   "linear-gradient(135deg, #1e3a8a 0%, #1d4ed8 45%, #3b82f6 100%)",
  red:    "linear-gradient(135deg, #991b1b 0%, #dc2626 45%, #f43f5e 100%)",
  green:  "linear-gradient(135deg, #064e3b 0%, #15803d 45%, #10b981 100%)",
  orange: "linear-gradient(135deg, #7c2d12 0%, #c2410c 45%, #f97316 100%)",
  pink:   "linear-gradient(135deg, #831843 0%, #be185d 45%, #ec4899 100%)",
  teal:   "linear-gradient(135deg, #134e4a 0%, #0f766e 45%, #06b6d4 100%)",
  indigo: "linear-gradient(135deg, #1e1b4b 0%, #3730a3 45%, #6366f1 100%)",
};

const SHADOWS: Record<string, string> = {
  purple: "0 12px 40px rgba(124,58,237,0.5)",
  blue:   "0 12px 40px rgba(29,78,216,0.5)",
  red:    "0 12px 40px rgba(220,38,38,0.5)",
  green:  "0 12px 40px rgba(21,128,61,0.5)",
  orange: "0 12px 40px rgba(194,65,12,0.5)",
  pink:   "0 12px 40px rgba(190,24,93,0.5)",
  teal:   "0 12px 40px rgba(15,118,110,0.5)",
  indigo: "0 12px 40px rgba(55,48,163,0.5)",
};

const CORES = [
  { id: "purple", bg: "linear-gradient(135deg,#7c3aed,#a855f7)" },
  { id: "blue",   bg: "linear-gradient(135deg,#1d4ed8,#3b82f6)" },
  { id: "red",    bg: "linear-gradient(135deg,#dc2626,#f43f5e)" },
  { id: "green",  bg: "linear-gradient(135deg,#15803d,#10b981)" },
  { id: "orange", bg: "linear-gradient(135deg,#c2410c,#f97316)" },
  { id: "pink",   bg: "linear-gradient(135deg,#be185d,#ec4899)" },
  { id: "teal",   bg: "linear-gradient(135deg,#0f766e,#06b6d4)" },
  { id: "indigo", bg: "linear-gradient(135deg,#3730a3,#6366f1)" },
];


const fmt=(cents:number)=>new Intl.NumberFormat("pt-BR",{style:"currency",currency:"BRL"}).format(cents/100);
const date=(value:string|null)=>value?value.split("-").reverse().join("/"):"Não informado";
const surface="min-w-0 rounded-2xl border border-slate-700/80 bg-slate-900/80 p-4";
export default function DashboardPage({onLogout}:{onLogout?:()=>void}={}){
 const [,navigate]=useLocation();
 const [showAdd,setShowAdd]=useState(false),[hidden,setHidden]=useState(false),[search,setSearch]=useState(""),[sort,setSort]=useState("name");
 const [smartTab,setSmartTab]=useState<SmartTab>("smart");
 const jumpTo=(tab:SmartTab)=>{setSmartTab(tab);document.getElementById("h2-smart-tools")?.scrollIntoView({block:"start",behavior:"auto"})};
 const utils=trpc.useUtils();
 const {data:user}=trpc.cartoes.auth.me.useQuery(undefined,{retry:false});
 const catalog=trpc.cartoes.cartoes.catalog.useQuery(undefined,{staleTime:15000,refetchOnWindowFocus:true});
 // Separate metadata from the heavy query; simultaneous tRPC queries share a response.
 const query=trpc.cartoes.cartoes.list.useQuery(undefined,{enabled:catalog.isSuccess||catalog.isError,staleTime:15000,refetchOnWindowFocus:true});
 const waiting=catalog.isPending||query.isPending;
 const refresh=()=>{void catalog.refetch();void query.refetch()};
 const logout=trpc.cartoes.auth.logout.useMutation({onSuccess:()=>{if(onLogout)onLogout();else void utils.cartoes.auth.me.invalidate()},onError:e=>toast.error(e.message)});
 const cards=useMemo(()=>(query.data??[]).map(c=>normalizeCard(c)).filter((c):c is Card=>c!==null),[query.data]);
 const invalid=(query.data?.length??0)-cards.length;
 const summary=useMemo(()=>summarize(cards),[cards]);
 const alerts=cards.flatMap(card=>overdue(card).map(invoice=>({card,invoice})));
 const filtered=cards.filter(c=>(c.name+" "+c.bank+" "+c.brand).toLocaleLowerCase("pt-BR").includes(search.trim().toLocaleLowerCase("pt-BR"))).sort((a,b)=>sort==="limit"?(b.available??-Infinity)-(a.available??-Infinity)||a.id-b.id:sort==="due"?(a.current?.due??"9999").localeCompare(b.current?.due??"9999")||a.id-b.id:a.name.localeCompare(b.name,"pt-BR"));
 const money=(n:number|null)=>hidden?"••••":n===null?"Não informado":fmt(n);
 const openCard=(id:number)=>navigate("/cartoes/cartao/"+id);
 const name=String((user as {name?:string}|undefined)?.name??"").split(" ")[0];
 return <main className="min-h-[100dvh] bg-[#080e19] text-white" style={{paddingBottom:"calc(100px + env(safe-area-inset-bottom, 0px))"}}>
  <div className="mx-auto max-w-7xl px-3 pt-4 sm:px-6 sm:pt-6">
   <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
    <div className="flex min-w-0 items-center gap-3"><div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-emerald-950 text-emerald-300"><CreditCard size={25}/></div><div className="min-w-0 [overflow-wrap:anywhere]"><p className="text-xs font-semibold tracking-widest text-emerald-300">H2 COLOMBIANO</p><h1 className="text-2xl font-bold tracking-tight">Cartões PRO</h1><p className="text-sm text-slate-300">{name?"Olá, "+name+" · ":""}Sua central de crédito</p></div></div>
    <div className="flex flex-wrap items-center gap-2">
     <button type="button" aria-label={hidden?"Mostrar valores financeiros":"Ocultar valores financeiros"} aria-pressed={hidden} onClick={()=>{setHidden(!hidden);if(!hidden&&sort==="limit")setSort("name")}} className="flex h-11 w-11 items-center justify-center rounded-xl border border-slate-600 bg-slate-900 text-slate-200">{hidden?<EyeOff size={20}/>:<Eye size={20}/>}</button>
     <button type="button" aria-label="Atualizar cartões" disabled={catalog.isFetching||query.isFetching} onClick={refresh} className="flex h-11 w-11 items-center justify-center rounded-xl border border-slate-600 bg-slate-900 disabled:opacity-50"><RefreshCw size={19} className={query.isFetching?"animate-spin":""}/></button>
     <button type="button" onClick={()=>navigate("/gastos")} className="min-h-11 rounded-xl border border-slate-600 px-3 text-sm font-semibold text-slate-200">Planilha</button>
     <button type="button" aria-label="Sair da conta" disabled={logout.isPending} onClick={()=>{if(window.confirm("Sair da conta?"))logout.mutate()}} className="flex h-11 w-11 items-center justify-center rounded-xl border border-slate-600 bg-slate-900"><LogOut size={20}/></button>
    </div>
   </header>
   {query.isError||waiting?<div className="space-y-3">
     <div role={query.isError?"alert":"status"} className={surface+" space-y-2"}>
       <p className={query.isError?"text-amber-200":"text-slate-200"}>{query.isError?"Não foi possível atualizar seus cartões. Nenhum valor foi presumido.":"Atualizando saldos e faturas…"}</p>
       {query.isError?<button type="button" onClick={refresh} className="min-h-11 rounded-xl bg-emerald-700 px-4 font-semibold">Tentar novamente</button>:<div className="h-1.5 rounded-full bg-slate-700 overflow-hidden"><div className="h-full w-1/3 rounded-full bg-emerald-400 animate-pulse"/></div>}
     </div>
     {(catalog.data??[]).map(card=><button key={card.id} type="button" onClick={()=>openCard(card.id)} className={surface+" flex w-full items-center gap-3 text-left"}>
       <CreditCard size={26} className="shrink-0 text-emerald-300"/><span className="min-w-0 flex-1"><strong className="block [overflow-wrap:anywhere]">{card.nome}</strong><span className="block text-xs text-slate-300">{card.banco||"Cartão cadastrado"}</span><span className="text-xs text-slate-400">Saldos não confirmados</span></span><ChevronRight size={18} className="shrink-0"/>
     </button>)}
    </div>:<>
    {query.isFetching&&<p role="status" className="mb-3 text-xs text-slate-300">Atualizando valores · exibindo a última consulta desta sessão.</p>}
    {invalid>0&&<p className="mb-3 text-sm text-amber-200">Alguns registros não puderam ser interpretados. Confira antes de tomar decisões.</p>}
    {cards.length>0&&<>
     <section aria-label="Resumo financeiro dos cartões" className={surface+" mb-4 space-y-4 bg-gradient-to-br from-slate-900 to-[#102b34]"}>
      <div className="flex items-start justify-between gap-2"><div className="min-w-0"><p className="text-sm text-slate-300">Faturas atuais e vencidas</p><p className="break-words text-3xl font-bold tabular-nums sm:text-4xl">{money(summary.current+summary.due)}</p><p className="mt-1 text-xs text-slate-300">Valores registrados no H2 · {cards.length} cartão(ões)</p></div><Wallet className="shrink-0 text-emerald-300" size={26}/></div>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
       {[{label:"Limite total cadastrado",value:summary.unknown?null:summary.total},{label:"Limite disponível somado",value:summary.unknown?null:summary.available},{label:"Compromissos em faturas",value:summary.committed},{label:"Faturas vencidas",value:summary.due}].map((m,i)=><div key={m.label} className="min-w-0 rounded-xl border border-slate-600/70 bg-slate-950/60 p-3"><p className="text-xs leading-snug text-slate-300">{m.label}</p><p className={"mt-1 break-words text-base font-bold tabular-nums sm:text-xl "+(i===3&&summary.due>0?"text-rose-300":i===1?"text-emerald-300":"text-white")}>{money(m.value)}</p></div>)}
      </div>
      {!hidden&&summary.unknown===0&&summary.total>0&&<div><div className="mb-1 flex flex-wrap justify-between gap-1 text-sm text-slate-300"><span>Limite comprometido</span><strong>{((summary.total-summary.available)/summary.total*100).toFixed(1).replace(".",",")}%</strong></div><div className="h-2 overflow-hidden rounded-full bg-slate-700"><div className="h-2 rounded-full bg-emerald-400" style={{width:Math.max(0,Math.min(100,(summary.total-summary.available)/summary.total*100))+"%"}}/></div></div>}
      <p className="text-xs text-slate-300">Limites são dados cadastrados e não constituem saldo bancário nem garantia de aprovação. A soma não é um limite único utilizável.</p>
      {summary.review>0&&<p className="text-xs text-amber-200">{summary.review} cartão(ões) com dados ou baixas históricas a conferir.</p>}
      {summary.legacy>0&&<p className="rounded-lg border border-amber-700/60 bg-slate-950/60 p-2 text-sm text-amber-200">Baixas históricas a conferir: {money(summary.legacy)}. Valor separado do saldo registrado; não representa nova cobrança.</p>}
     </section>
     {!hidden&&<div className="mb-4 grid grid-cols-3 gap-2" aria-label="Acesso rápido à inteligência">{([{id:"smart",label:"Simular compra",icon:BrainCircuit},{id:"agenda",label:"Agenda",icon:CalendarDays},{id:"forecast",label:"Ver 12 meses",icon:BarChart3}] as const).map(({id,label,icon:Icon})=><button key={id} type="button" onClick={()=>jumpTo(id)} className="flex min-h-16 min-w-0 flex-col items-center justify-center gap-1 rounded-xl border border-slate-700 bg-slate-900 p-2 text-center text-xs font-semibold text-emerald-200 focus-visible:outline-2 focus-visible:outline-emerald-300"><Icon size={21}/>{label}</button>)}</div>}
     {alerts.length>0&&<section aria-label="Faturas vencidas" className="mb-4 space-y-2"><h2 className="text-base font-semibold text-rose-200">Faturas que precisam de atenção</h2>{alerts.map(({card,invoice})=><button type="button" key={card.id+":"+invoice.id} onClick={()=>openCard(card.id)} className="flex min-h-14 w-full items-center gap-3 rounded-xl border border-rose-800 bg-rose-950/40 p-3 text-left"><AlertTriangle size={22} className="shrink-0 text-rose-300"/><span className="min-w-0 flex-1"><span className="block break-words font-semibold">{card.name}</span><span className="block text-sm text-rose-200">Venceu em {date(invoice.due)}</span></span><span className="min-w-0 text-right font-semibold tabular-nums text-rose-200 [overflow-wrap:anywhere]">{money(invoice.remaining)}</span><ChevronRight className="shrink-0" size={16}/></button>)}</section>}
    </>}
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
     <section className="min-w-0 space-y-3" aria-label="Meus cartões">
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-xl font-bold">Meus cartões</h2><button type="button" onClick={()=>setShowAdd(true)} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-emerald-700 px-4 text-sm font-semibold"><Plus size={19}/> Novo cartão</button></div>
      {cards.length===0?<div className={surface+" space-y-3"}><CreditCard size={32} className="text-slate-300"/><p className="font-semibold">Nenhum cartão cadastrado</p><p className="text-sm text-slate-300">Cadastre um cartão para organizar suas faturas e simular compras.</p></div>:<>
       <div className="flex flex-wrap gap-2"><label className="flex min-h-11 min-w-[140px] flex-1 items-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-3"><Search size={17} className="shrink-0 text-slate-400"/><input aria-label="Pesquisar cartões" placeholder="Buscar cartão" value={search} onChange={e=>setSearch(e.target.value)} className="min-w-0 flex-1 bg-transparent py-2 text-base outline-none"/></label><select aria-label="Ordenar cartões" value={sort} onChange={e=>setSort(e.target.value)} className="min-h-11 max-w-full rounded-xl border border-slate-700 bg-slate-900 px-2 text-sm"><option value="name">Nome</option><option value="due">Vencimento</option>{!hidden&&<option value="limit">Limite disponível</option>}</select></div>
       {filtered.length===0&&<p className={surface+" text-sm text-slate-300"}>Nenhum cartão encontrado.</p>}
       {filtered.map(card=>{
        const past=overdue(card).reduce((s,i)=>s+i.remaining,0);
        const percent=card.total&&card.available!==null?(card.total-card.available)/card.total*100:null;
        const status=past>0?"Vencida":card.current?.review?"A conferir":card.current?.status==="PAGA"&&card.current.remaining===0?"Quitada no H2":card.current?.status==="VENCE_HOJE"?"Vence hoje":card.current?.status==="A_VENCER"?"A vencer":"Fatura atual";
        return <button type="button" key={card.id} onClick={()=>openCard(card.id)} className="block w-full min-w-0 rounded-2xl p-4 text-left text-white shadow-lg focus-visible:outline-2 focus-visible:outline-emerald-300" style={{background:GRADIENTS[card.color]??GRADIENTS.purple}}>
         <div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0 flex-1"><p className="text-xl font-bold [overflow-wrap:anywhere]">{card.name}</p><p className="break-words text-sm text-white/90">{card.bank||"Cartão cadastrado"}</p></div><span className="rounded-lg bg-black/35 px-2 py-1 text-xs font-semibold">{status}</span></div>
         <div className="my-3 grid grid-cols-2 gap-2">
          {[{label:past>0?"Total vencido":"Fatura atual",value:past>0?past:card.current?.remaining??null},{label:"Disponível",value:card.available},{label:"Próxima fatura",value:card.next?.remaining??null},{label:"Limite total",value:card.total}].map(m=><div key={m.label} className="min-w-0 rounded-xl bg-black/35 p-2.5"><p className="text-xs leading-snug text-white/95">{m.label}</p><p className="mt-1 text-base font-bold tabular-nums [overflow-wrap:anywhere]">{money(m.value)}</p></div>)}
         </div>
         {!hidden&&percent!==null&&<div className="mb-3"><p className="mb-1 text-xs text-white/95">{percent.toFixed(0)}% comprometido</p><div className="h-1.5 overflow-hidden rounded-full bg-black/35"><div className="h-full rounded-full bg-white" style={{width:Math.max(0,Math.min(100,percent))+"%"}}/></div></div>}
         {card.review&&<p className="mb-2 rounded-lg bg-black/35 p-2 text-xs">Dados ou baixas antigas a conferir{card.current&&card.current.legacy>0?" · Baixa da fatura atual: "+money(card.current.legacy):""}</p>}
         <div className="flex flex-wrap items-center justify-between gap-2 text-sm"><span>Vence: {date(card.current?.due??null)}</span><span className="inline-flex items-center gap-1 font-semibold">Ver detalhes <ChevronRight size={16}/></span>{card.brand&&<BandeiraLogoPequena bandeira={card.brand} style={{position:"static",display:"inline-flex"}}/>}</div>
        </button>;
       })}
      </>}
     </section>
     {cards.length>0&&(hidden?<section className={surface+" text-sm text-slate-300"}>Valores ocultos. Mostre os valores no cabeçalho para usar a inteligência de compras.</section>:<CardsSmartPanel cards={cards} onOpenCard={openCard} tab={smartTab} onTabChange={setSmartTab}/>)}
    </div>
   </>}
  </div>
  <nav aria-label="Navegação de cartões" className="fixed inset-x-0 bottom-0 z-50 border-t border-slate-700 bg-slate-950/95" style={{paddingBottom:"env(safe-area-inset-bottom, 0px)"}}>
   <div className="mx-auto grid max-w-xl grid-cols-4 gap-1 p-2">
    <button type="button" aria-current="page" className="flex min-h-12 flex-col items-center justify-center gap-1 rounded-xl bg-slate-800 text-xs font-semibold text-emerald-300" onClick={()=>window.scrollTo({top:0,behavior:"auto"})}><CreditCard size={21}/>Cartões</button>
    <button type="button" className="flex min-h-12 flex-col items-center justify-center gap-1 rounded-xl text-xs font-semibold text-slate-200" onClick={()=>navigate("/cartoes/despesas")}><ChartPie size={21}/>Despesas</button>
    <button type="button" className="flex min-h-12 flex-col items-center justify-center gap-1 rounded-xl text-xs font-semibold text-slate-200" onClick={()=>navigate("/cartoes/mercado")}><ShoppingCart size={21}/>Mercado</button>
    <button type="button" className="flex min-h-12 flex-col items-center justify-center gap-1 rounded-xl bg-emerald-700 text-xs font-semibold text-white" onClick={()=>setShowAdd(true)}><Plus size={21}/>Novo</button>
   </div>
  </nav>
  {showAdd&&<CartaoBottomSheet onClose={()=>setShowAdd(false)} onSuccess={()=>{setShowAdd(false);void utils.cartoes.cartoes.catalog.invalidate();void utils.cartoes.cartoes.list.invalidate();toast.success("Cartão adicionado!")}}/>}
 </main>;
}

function CartaoBottomSheet({ onClose, onSuccess }: { onClose: () => void; onSuccess: () => void }) {
  const [nome, setNome] = useState("");
  const [dia, setDia] = useState("");
  const [fechamento, setFechamento] = useState("");
  const [limite, setLimite] = useState("");
  const [cor, setCor] = useState("purple");
  const [banco, setBanco] = useState("");
  const [bandeira, setBandeira] = useState("");
  const createMutation = trpc.cartoes.cartoes.create.useMutation({ onSuccess, onError: e => toast.error(e.message) });

  const submit = () => {
    const d = parseInt(dia);
    if (!nome.trim()) return toast.error("Nome obrigatório");
    if (!d || d < 1 || d > 31) return toast.error("Dia de vencimento inválido (1-31)");
    const l = parseFloat(limite.replace(",", "."));
    if (!l || l <= 0) return toast.error("Limite inválido");
    const f = fechamento ? parseInt(fechamento) : undefined;
    if (f && (f < 1 || f > 31)) return toast.error("Dia de fechamento inválido (1-31)");
    createMutation.mutate({ nome: nome.trim(), vencimentoDia: d, fechamentoDia: f ?? null, limiteTotal: l, corCartao: cor, banco: banco || null, bandeira: bandeira || null });
  };

  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 100, display: "flex", alignItems: "flex-end" }}
      onClick={e => e.target === e.currentTarget && onClose()}>
      <div style={{ position: "absolute", inset: 0, background: "rgba(0,0,0,0.7)", backdropFilter: "blur(4px)" }} onClick={onClose} />
      <div style={{ position: "relative", width: "100%", background: "#0f0f1a", borderRadius: "24px 24px 0 0", border: "1px solid rgba(255,255,255,0.08)", borderBottom: "none", maxHeight: "90dvh", overflowY: "auto", paddingBottom: "env(safe-area-inset-bottom, 0px)", animation: "slideUp 300ms ease" }}>
        <style>{`@keyframes slideUp{from{transform:translateY(100%)}to{transform:translateY(0)}}`}</style>
        <div style={{ width: 40, height: 4, borderRadius: 2, background: "rgba(255,255,255,0.2)", margin: "14px auto 0" }} />
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "16px 20px 8px" }}>
          <span style={{ fontSize: 20, fontWeight: 800, color: "#fff" }}>Novo Cartão</span>
          <button onClick={onClose} style={{ width: 36, height: 36, borderRadius: 12, background: "rgba(255,255,255,0.08)", border: "none", cursor: "pointer", fontSize: 16, color: "rgba(255,255,255,0.6)", display: "flex", alignItems: "center", justifyContent: "center" }}>✕</button>
        </div>
        <div style={{ padding: "8px 20px 32px", display: "flex", flexDirection: "column", gap: 16 }}>
          <DField label="NOME DO CARTÃO">
            <input value={nome} onChange={e => setNome(e.target.value)} placeholder="Ex: Nubank, Bradesco Gold" style={dInput} />
          </DField>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(120px, 100%), 1fr))", gap: 10 }}>
            <DField label="DIA VENCIMENTO">
              <input value={dia} onChange={e => setDia(e.target.value.replace(/\D/g, "").slice(0, 2))} placeholder="Ex: 15" inputMode="numeric" style={dInput} />
            </DField>
            <DField label="DIA FECHAMENTO">
              <input value={fechamento} onChange={e => setFechamento(e.target.value.replace(/\D/g, "").slice(0, 2))} placeholder="Ex: 10" inputMode="numeric" style={dInput} />
            </DField>
            <DField label="LIMITE (R$)">
              <input value={limite} onChange={e => setLimite(e.target.value.replace(/[^\d,.]/g, ""))} placeholder="Ex: 5000" inputMode="decimal" style={dInput} />
            </DField>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <DField label="BANCO">
              <input value={banco} onChange={e => setBanco(e.target.value)} placeholder="Ex: Nubank, Itaú" style={dInput} />
            </DField>
            <DField label="BANDEIRA">
              <select value={bandeira} onChange={e => setBandeira(e.target.value)} style={{ ...dInput, appearance: "none" as any }}>
                <option value="">Selecionar</option>
                <option value="visa">Visa</option>
                <option value="mastercard">Mastercard</option>
                <option value="elo">Elo</option>
                <option value="amex">Amex</option>
                <option value="hipercard">Hipercard</option>
              </select>
            </DField>
          </div>
          <DField label="COR DO CARTÃO">
            <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 8 }}>
              {CORES.map(c => (
                <button key={c.id} type="button" aria-label={"Cor " + c.id} aria-pressed={cor === c.id} onClick={() => setCor(c.id)} style={{ height: 36, borderRadius: 10, background: c.bg, border: cor === c.id ? "3px solid #fff" : "3px solid transparent", cursor: "pointer", transition: "transform 150ms", boxShadow: cor === c.id ? "0 0 12px rgba(255,255,255,0.3)" : "none" }} />
              ))}
            </div>
          </DField>
          {/* Preview */}
          <div style={{ background: GRADIENTS[cor] || GRADIENTS.purple, borderRadius: 20, padding: "20px", position: "relative", overflow: "hidden", boxShadow: SHADOWS[cor] || SHADOWS.purple }}>
            <div style={{ position: "absolute", top: -20, right: -20, width: 80, height: 80, borderRadius: 40, background: "rgba(255,255,255,0.12)" }} />
            <div style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, background: "linear-gradient(135deg, rgba(255,255,255,0.08) 0%, transparent 60%)", borderRadius: 20 }} />
            <div style={{ position: "relative" }}>
              <div style={{ fontSize: 10, color: "rgba(255,255,255,0.6)", textTransform: "uppercase", letterSpacing: 1.2, marginBottom: 6 }}>Cartão de Crédito</div>
              <div style={{ fontSize: 20, fontWeight: 800, color: "#fff", marginBottom: 12 }}>{nome || "Nome do Cartão"}</div>
              <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
                <div style={{ width: 28, height: 20, borderRadius: 4, background: "linear-gradient(135deg, rgba(255,215,0,0.8), rgba(255,165,0,0.6))" }} />
                <div style={{ fontSize: 12, color: "rgba(255,255,255,0.4)", letterSpacing: 2 }}>•••• ••••</div>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <div>
                  <div style={{ fontSize: 9, color: "rgba(255,255,255,0.5)", textTransform: "uppercase", letterSpacing: 0.8 }}>Limite</div>
                  <div style={{ fontSize: 16, fontWeight: 800, color: "#fff" }}>
                    {limite ? new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(parseFloat(limite.replace(",", ".")) || 0) : "R$ 0,00"}
                  </div>
                </div>
                <div style={{ textAlign: "right" }}>
                  <div style={{ fontSize: 9, color: "rgba(255,255,255,0.5)", textTransform: "uppercase", letterSpacing: 0.8 }}>Vence dia</div>
                  <div style={{ fontSize: 22, fontWeight: 800, color: "#fff" }}>{dia || "--"}</div>
                </div>
              </div>
            </div>
          </div>
          <button onClick={submit} disabled={createMutation.isPending}
            style={{ height: 52, borderRadius: 14, border: "none", background: createMutation.isPending ? "rgba(255,255,255,0.1)" : "linear-gradient(135deg, #7c3aed, #3b82f6)", color: createMutation.isPending ? "rgba(255,255,255,0.4)" : "#fff", fontSize: 16, fontWeight: 700, cursor: createMutation.isPending ? "not-allowed" : "pointer", fontFamily: "inherit", boxShadow: createMutation.isPending ? "none" : "0 8px 24px rgba(124,58,237,0.4)" }}>
            {createMutation.isPending ? "Salvando..." : "Adicionar Cartão"}
          </button>
        </div>
      </div>
    </div>
  );
}

function DField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label style={{ fontSize: 10, fontWeight: 700, color: "rgba(255,255,255,0.4)", display: "block", marginBottom: 8, letterSpacing: 1, textTransform: "uppercase" }}>{label}</label>
      {children}
    </div>
  );
}

const dInput: React.CSSProperties = {
  width: "100%", height: 50, padding: "0 14px", borderRadius: 12,
  border: "1px solid rgba(255,255,255,0.1)", background: "rgba(255,255,255,0.06)",
  fontSize: 15, color: "#fff", outline: "none",
  fontFamily: "inherit", boxSizing: "border-box",
  transition: "border-color 200ms",
};
