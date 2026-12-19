import type { ReactNode } from "react";
import { Wallet, ShieldCheck, LogOut } from "lucide-react";
import { LOAN_WALLPAPER_OPACITY } from "@shared/loanCustomerPresentation";
export function LoanPremiumShell({clientName,onLogout,children}:{clientName:string|null;onLogout:()=>void;children:ReactNode}){
  return (
    <div className="relative isolate min-h-screen bg-[#080d1b] text-white" data-testid="loan-premium-page">
      <div aria-hidden="true" data-testid="loan-wallpaper" className="pointer-events-none fixed inset-0 -z-10 bg-center bg-no-repeat bg-cover" style={{backgroundImage:"url('/loan-wallpaper.webp')",opacity:LOAN_WALLPAPER_OPACITY}} />
      <main className="mx-auto w-full max-w-2xl space-y-4 px-3 py-5 sm:px-5 sm:py-6">
        <header className="flex min-w-0 items-center gap-3">
          <div className="grid h-12 w-12 shrink-0 place-items-center rounded-xl border border-violet-400/40 bg-[#2c2050]"><Wallet aria-hidden="true" className="h-6 w-6 text-violet-200" /></div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold tracking-wide text-violet-300">H2 COLOMBIANO</p>
            <h1 className="break-words text-xl font-black leading-tight text-white sm:text-2xl">Central de Empréstimos</h1>
          </div>
          <button type="button" onClick={onLogout} className="flex min-h-11 shrink-0 items-center gap-1 rounded-lg px-2 text-sm text-slate-200 hover:bg-white/10" aria-label="Sair"><LogOut className="h-4 w-4" />Sair</button>
        </header>
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-slate-200">
          <p className="min-w-0 break-words">{clientName ? `Olá, ${clientName}` : "Olá!"}</p>
          <span className="flex items-center gap-1 text-xs text-emerald-300"><ShieldCheck className="h-4 w-4" />Área protegida</span>
        </div>
        {children}
      </main>
    </div>
  );
}
