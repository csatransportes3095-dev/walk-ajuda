import React from "react";
import { ArrowLeft, Package, ShieldCheck } from "lucide-react";
import { OrderReserveAdmin } from "./OrderReserveAdmin";

// Mounted only inside the existing AdminGuard. No dependency on AdminOrders queries.
export function OrderReservePage() {
  return (
    <main className="mx-auto w-full max-w-5xl space-y-4 px-3 py-4 sm:px-6">
      <nav aria-label="Navegação administrativa" className="flex flex-wrap items-center gap-2">
        <a href="/admin/codes" className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-slate-600 px-3 text-sm text-slate-200 hover:bg-slate-800">
          <ArrowLeft className="h-4 w-4 shrink-0" /> Painel administrativo
        </a>
        <a href="/admin/orders" className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-slate-600 px-3 text-sm text-slate-200 hover:bg-slate-800">
          <Package className="h-4 w-4 shrink-0" /> Pedidos
        </a>
        <span className="inline-flex items-center gap-1 text-xs text-violet-300"><ShieldCheck className="h-4 w-4" /> Reservas H2</span>
      </nav>
      <OrderReserveAdmin />
    </main>
  );
}
