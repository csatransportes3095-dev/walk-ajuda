import { useEffect, useState } from "react";
import { ArrowRight, Car, KeyRound, ShieldCheck } from "lucide-react";
import { Link } from "wouter";
import { ChassiCoreAccount, ChassiCoreAdminAccounts, call } from "./ChassiCoreAccounts";
import { ChassiCoreAdminCatalog } from "./ChassiCoreAdminCatalog";
import { ChassiCoreReviewPanel, ChassiCoreMyRequests } from "./ChassiCoreReview";
import { ChassiCoreFinancePanel } from "./ChassiCoreFinance";

type CatalogItem = { code: string; name: string };

async function getCatalog(path: string, signal: AbortSignal): Promise<CatalogItem[]> {
  const response = await fetch("/api/fipe/catalog" + path, { credentials: "same-origin", signal });
  if (!response.ok) throw new Error("Não foi possível consultar a FIPE.");
  const data: unknown = await response.json();
  if (!Array.isArray(data) || !data.every(item => item && typeof item.code === "string" && typeof item.name === "string")) {
    throw new Error("Resposta FIPE indisponível.");
  }
  return data;
}

function useCatalog(path: string | null, retry: number) {
  const [items, setItems] = useState<CatalogItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    setItems([]);
    setError("");
    setLoading(Boolean(path));
    if (path) {
      getCatalog(path, controller.signal).then(data => {
        if (!controller.signal.aborted) setItems(data);
      }).catch(() => {
        if (!controller.signal.aborted) setError("Catálogo FIPE temporariamente indisponível.");
      }).finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    }
    return () => controller.abort();
  }, [path, retry]);
  return { items, loading, error };
}

const field = "mt-2 w-full rounded-xl border border-white/15 bg-[#191919] px-3 py-3 text-white disabled:opacity-50";
function VehicleCatalog({ admin = false }: { admin?: boolean }) {
  const [brand, setBrand] = useState("");
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const [manufacture, setManufacture] = useState(year);
  const [model, setModel] = useState("");
  const [retry, setRetry] = useState(0);
  const brands = useCatalog("/brands", retry);
  const years = Array.from({ length: new Date().getFullYear() + 2 - 1980 }, (_, index) => String(new Date().getFullYear() + 1 - index));
  const models = useCatalog(brand ? "/brands/" + encodeURIComponent(brand) + "/models?year=" + encodeURIComponent(year) : null, retry);
  const error = brands.error || models.error;
  const [enabled,setEnabled]=useState(false);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState("");
  const [configError,setConfigError]=useState("");
  useEffect(()=>{
    if(admin)return;
    let cancelled=false;
    setEnabled(false);
    call<{interestEnabled:boolean}>("/catalog/config").then(data=>{if(!cancelled){setEnabled(data.interestEnabled);setConfigError("");}}).catch(()=>{if(!cancelled)setConfigError("Configuração de atendimento indisponível.");});
    return ()=>{cancelled=true;};
  },[admin,retry]);
  useEffect(()=>{setNotice("");},[brand,model,year,manufacture]);
  const missing=model==="__missing__";
  async function interest(){
    if(!enabled||!brand||!model||models.loading||error)return;
    setBusy(true);setNotice("");
    try{await call("/catalog/interest",{brand,model:missing?null:model,year:Number(year),manufacture:Number(manufacture)});setNotice("Interesse registrado. Nenhuma compra ou cobrança foi realizada.");}
    catch(e){setNotice(e instanceof Error?e.message:"Não foi possível registrar.");}finally{setBusy(false);}
  }
  return (
    <section className="space-y-4 rounded-2xl border border-white/10 bg-[#111111] p-5 sm:p-6" aria-label="Catálogo FIPE">
      <h2 className="flex items-center gap-2 text-lg font-bold"><Car className="h-5 w-5 text-red-400" /> Catálogo FIPE</h2>
      <label className="block text-sm font-medium">Marca
        <select className={field} value={brand} disabled={brands.loading || Boolean(brands.error)} onChange={event => { setBrand(event.target.value); setModel(""); }}>
          <option value="">{brands.loading ? "Carregando marcas..." : "Selecione a marca"}</option>
          {brands.items.map(item => <option key={item.code} value={item.code}>{item.name}</option>)}
        </select>
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="block text-sm font-medium">Ano fabricação
          <select className={field} value={manufacture} onChange={event => setManufacture(event.target.value)}>
            {years.filter(value => Number(value) <= Number(year)).map(value => <option key={value}>{value}</option>)}
          </select>
        </label>
        <label className="block text-sm font-medium">Ano modelo
          <select className={field} value={year} onChange={event => { const next = event.target.value; setYear(next); if (Number(manufacture) > Number(next)) setManufacture(next); setModel(""); }}>
            {years.map(value => <option key={value}>{value}</option>)}
          </select>
        </label>
      </div>
      <label className="block text-sm font-medium">Modelo / versão
        <select className={field} value={model} disabled={!brand || models.loading || Boolean(models.error)} onChange={event => setModel(event.target.value)}>
          <option value="">{models.loading ? "Carregando modelos..." : "Selecione o modelo"}</option>
          {models.items.map(item => <option key={item.code} value={item.code}>{item.name}</option>)}
          {!admin && brand && !models.loading && !models.error && <option value="__missing__">Não encontrei o modelo</option>}
        </select>
      </label>
      {error && <div role="alert" className="rounded-xl border border-red-900 bg-red-950/30 p-3 text-sm">{error} <button type="button" className="underline" onClick={() => setRetry(value => value + 1)}>Tentar novamente</button></div>}
      {brand && !models.loading && !models.error && models.items.length === 0 && <p className="text-sm text-white/65">Nenhum modelo retornado para o ano selecionado.</p>}
      {model && <p role="status" className="rounded-xl border border-white/10 bg-black/30 p-3 text-sm">Veículo selecionado: {brands.items.find(item => item.code === brand)?.name} · {missing ? "Modelo não localizado" : models.items.find(item => item.code === model)?.name} · {manufacture}/{year}</p>}
      {!admin && <>
        {configError && <p role="alert" className="text-sm text-red-300">{configError} <button className="underline" onClick={()=>setRetry(value=>value+1)}>Tentar novamente</button></p>}
        {enabled && <button className="w-full rounded-xl bg-[#8B0000] px-4 py-3 font-bold text-white disabled:opacity-50" disabled={busy||!brand||!model||models.loading||Boolean(error)} onClick={()=>void interest()}>Registrar interesse em atendimento autorizado</button>}
        {notice && <p role="status" className="text-sm text-white/80">{notice}</p>}
      </>}
    </section>
  );
}

function Shell({ admin = false }: { admin?: boolean }) {
  return (
    <main className="min-h-screen bg-[#090909] px-4 py-6 text-white">
      <div className="mx-auto max-w-2xl space-y-5">
        <header className="rounded-2xl bg-[#8B0000] p-6">
          <KeyRound className="mb-3 h-8 w-8" aria-hidden="true" />
          <h1 className="text-3xl font-black tracking-tight">CHASSICORE</h1>
          <p className="mt-1 text-sm text-white/85">{admin ? "Administração exclusiva" : "Catálogo automotivo"}</p>
        </header>
        {admin && <Link href="/admin/codes" className="inline-block text-sm text-white/70 underline">Voltar ao painel ADM</Link>}
        {admin ? <><ChassiCoreAdminCatalog /><ChassiCoreFinancePanel /><ChassiCoreReviewPanel /><ChassiCoreAdminAccounts /><VehicleCatalog admin /></> : <ChassiCoreAccount><VehicleCatalog /><ChassiCoreMyRequests /></ChassiCoreAccount>}
        <section className="rounded-2xl border border-white/10 bg-[#111111] p-5">
          <h2 className="flex items-center gap-2 font-bold"><ShieldCheck className="h-5 w-5 text-red-400" /> {admin ? "Disponibilidade do módulo" : "ChassiCore"}</h2>
          <p className="mt-2 text-sm leading-relaxed text-white/70">{admin ? "Cadastro e gestão de clientes independentes. A contratação e a entrega de códigos permanecem desabilitadas." : "Crie sua conta para acessar o catálogo. A contratação de serviços ainda não está habilitada."}</p>
        </section>
      </div>
    </main>
  );
}

export function ChassiCorePage() { return <Shell />; }
export function AdminChassiCorePage() { return <Shell admin />; }

export function ChassiCoreAdminCard() {
  return (
    <div className="mx-auto max-w-4xl px-4 pt-4">
      <Link href="/adm/chassicore" className="flex items-center gap-3 rounded-2xl border border-red-800/70 bg-[#240909] p-4 text-white hover:bg-[#340d0d]">
        <KeyRound className="h-6 w-6 shrink-0 text-red-300" aria-hidden="true" />
        <span className="min-w-0 flex-1"><strong className="block">CHASSICORE</strong><span className="text-xs text-white/70">Administração exclusiva</span></span>
        <ArrowRight className="h-5 w-5 shrink-0" aria-hidden="true" />
      </Link>
    </div>
  );
}
