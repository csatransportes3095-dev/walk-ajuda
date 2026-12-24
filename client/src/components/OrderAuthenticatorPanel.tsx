import React, { type ReactNode } from "react";
import { ChevronDown } from "lucide-react";

/** Shared visual shell only. No authentication, data access or mutations. */
export function OrderAuthenticatorPanel({ title, children, initialOpen = false }: { title: string; children: ReactNode; initialOpen?: boolean }) {
  return (
    <details open={initialOpen || undefined} className="order-login-full group overflow-hidden rounded-2xl border-2 border-[#ad1717] bg-[#14090b] shadow-[0_0_20px_rgba(120,0,0,0.25)]">
  <summary className="flex cursor-pointer list-none items-center justify-between gap-3 bg-gradient-to-r from-[#520000] via-[#790606] to-[#480000] px-4 py-3.5 text-white transition-colors hover:from-[#790000] hover:via-[#990c0c] hover:to-[#620000] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-white [&::-webkit-details-marker]:hidden">
    <span className="flex min-w-0 items-center gap-2.5">
      <span className="rounded-lg border border-red-300/35 bg-red-950/70 px-2 py-1 text-lg leading-none" aria-hidden="true">🔐</span>
      <span className="min-w-0">
        <span className="block text-sm font-black uppercase tracking-wide text-white sm:text-base">{title}</span>
        <span className="block text-[10px] font-bold uppercase tracking-[0.16em] text-red-100/90">ACESSO PRIVADO DO ADM</span>
      </span>
    </span>
    <span className="flex shrink-0 items-center gap-1.5 rounded-lg border border-red-200/60 bg-[#250000]/75 px-3 py-2 text-[11px] font-black uppercase tracking-wide text-white shadow-sm sm:text-xs">
      <span className="group-open:hidden">ABRIR</span>
      <span className="hidden group-open:inline">RECOLHER</span>
      <ChevronDown className="h-4 w-4 transition-transform duration-200 group-open:rotate-180" />
    </span>
  </summary>
      <div className="p-3">{children}</div>
    </details>
  );
}
