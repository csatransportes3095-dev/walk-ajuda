import { ArrowDownLeft, ArrowUpRight, Gauge, Target, ChartNoAxesCombined, HandCoins, CarFront, Route, CreditCard } from "lucide-react";
import { TabsList, TabsTrigger } from "@/components/ui/tabs";
const modules=[
  {value:"ganhos",label:"Ganhos",Icon:ArrowDownLeft},
  {value:"gastos",label:"Gastos",Icon:ArrowUpRight},
  {value:"operacional",label:"Operacional",Icon:Gauge},
  {value:"metas",label:"Metas",Icon:Target},
  {value:"analisador",label:"Analisar corrida",Icon:Route},
  {value:"graficos",label:"Gráficos",Icon:ChartNoAxesCombined},
  {value:"particular",label:"Particular",Icon:CarFront},
  {value:"emprestimos",label:"Empréstimos",Icon:HandCoins}
] as const;
export function H2DriverModuleNav(){
  return <nav aria-label="Serviços da planilha" className="mb-3 rounded-2xl border border-slate-700/70 bg-[#101b29] p-3 sm:p-4">
    <h2 className="mb-3 text-sm font-semibold text-white">O que você quer fazer?</h2>
    <div className="space-y-2">
      <TabsList aria-label="Módulos H2 Driver" className="!grid !h-auto !w-full grid-cols-2 sm:grid-cols-4 gap-2 !bg-transparent !p-0">
        {modules.map(({value,label,Icon})=><TabsTrigger key={value} value={value} aria-label={"Abrir módulo "+label} className="!flex !h-auto min-h-[68px] !w-full min-w-0 flex-col !gap-1.5 rounded-xl border border-slate-700 !bg-[#0a1320] px-1 py-2.5 !text-slate-200 !whitespace-normal text-center text-xs font-medium data-[state=active]:!border-cyan-300 data-[state=active]:!bg-cyan-300/10 data-[state=active]:!text-cyan-200">
          <Icon aria-hidden="true" className="size-5"/><span className="leading-tight break-words">{label}</span>
        </TabsTrigger>)}
      </TabsList>
      <a href="/cartoes" aria-label="Abrir módulo Cartões" className="flex min-h-11 min-w-0 items-center justify-center gap-2 rounded-xl border border-slate-700 bg-[#0a1320] px-3 py-2.5 text-center text-sm font-medium text-slate-200 hover:border-cyan-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300"><CreditCard aria-hidden="true" className="size-5"/><span>Cartões</span></a>
    </div>
  </nav>;
}
