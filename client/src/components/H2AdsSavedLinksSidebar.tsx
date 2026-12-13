import { useMemo } from "react";
import { ExternalLink, Link2 } from "lucide-react";
import { trpc } from "@/lib/trpc";
import type { H2AdsOrderLinkLike } from "@shared/h2adsSchedule";

type SavedLink = H2AdsOrderLinkLike;
type H2AdsInstance = { id: number; name: string; status: "draft" | "paused" | "archived" };
type AdminOrder = {
  id: number;
  subOrderIndex?: number;
  customerNumber?: number | null;
  customerName?: string | null;
  customerProfilePhotoUrl?: string | null;
  orderNumber?: number | null;
  latestStatus?: string | null;
};

const customerInitial = (name?: string | null) => (name || "C").trim().charAt(0).toUpperCase() || "C";
const statusLabel = (status?: string | null) => status ? status.replace(/_/g, " ") : "Sem status";

export default function H2AdsSavedLinksSidebar({ links, instances }: { links: SavedLink[]; instances: H2AdsInstance[] }) {
  const ordersQuery = trpc.orderStatus.listOrders.useQuery(undefined, {
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });
  const orders = (ordersQuery.data ?? []) as unknown as AdminOrder[];
  const instanceById = useMemo(() => new Map(instances.map(instance => [instance.id, instance])), [instances]);
  const orderByKey = useMemo(() => new Map(orders.map(order => [`${order.id}:${order.subOrderIndex ?? 0}`, order])), [orders]);

  return <aside className="sticky top-4 rounded-2xl border border-[#F5B800]/25 bg-[#0D1016]/95 p-3 shadow-[0_18px_45px_rgba(0,0,0,0.25)]" aria-label="Links H2ADS guardados">
    <div className="flex items-start justify-between gap-3 border-b border-white/10 pb-3">
      <div>
        <div className="flex items-center gap-2"><Link2 className="h-4 w-4 text-[#F5B800]" /><p className="text-xs font-black uppercase tracking-[0.14em] text-[#FFE37A]">Links guardados</p></div>
        <p className="mt-1 text-[11px] leading-4 text-slate-500">Acesso rápido às instâncias ligadas a clientes.</p>
      </div>
      <span className="rounded-full border border-[#F5B800]/30 bg-[#F5B800]/10 px-2 py-1 text-[10px] font-black text-[#FFE37A]">{links.length}</span>
    </div>

    {ordersQuery.isLoading && <p className="px-1 py-4 text-xs text-slate-500">A carregar clientes vinculados...</p>}
    {ordersQuery.isError && <p className="px-1 py-4 text-xs text-rose-300">Não foi possível carregar os dados dos clientes.</p>}
    {!ordersQuery.isLoading && !ordersQuery.isError && links.length === 0 && <div className="px-1 py-5 text-center"><Link2 className="mx-auto h-6 w-6 text-slate-600" /><p className="mt-2 text-xs font-bold text-slate-400">Nenhum link guardado.</p><p className="mt-1 text-[10px] text-slate-600">Vincule um pedido numa instância para o guardar aqui.</p></div>}

    <div className="mt-3 max-h-[min(65vh,620px)] space-y-2 overflow-y-auto pr-1">
      {links.map(link => {
        const order = orderByKey.get(`${link.registrationId}:${link.subOrderIndex}`);
        const instance = instanceById.get(link.instanceId);
        const targetId = `h2ads-instance-${link.instanceId}`;
        return <article key={`${link.instanceId}:${link.registrationId}:${link.subOrderIndex}`} className="rounded-xl border border-white/10 bg-black/25 p-2.5">
          <div className="flex items-center gap-2.5">
            <div className="h-11 w-11 shrink-0 overflow-hidden rounded-full border border-[#F5B800]/35 bg-[#F5B800]/10">
              {order?.customerProfilePhotoUrl ? <img src={order.customerProfilePhotoUrl} alt={order.customerName || "Foto do cliente vinculado"} className="h-full w-full object-cover" /> : <div className="grid h-full w-full place-items-center text-sm font-black text-[#FFE37A]">{customerInitial(order?.customerName)}</div>}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-black text-white">{order?.customerName || "Cliente sem nome"}</p>
              <p className="mt-0.5 text-[11px] font-black text-[#FFE37A]">{order?.customerNumber ? `*${order.customerNumber}` : `#${order?.orderNumber ?? link.registrationId}`}</p>
              <p className="mt-0.5 truncate text-[10px] text-slate-500">{instance?.name || `Instância ${link.instanceId}`}</p>
            </div>
          </div>
          <div className="mt-2 flex items-center justify-between gap-2">
            <span className="truncate text-[9px] font-bold uppercase text-slate-500">{statusLabel(order?.latestStatus)}</span>
            <button type="button" onClick={() => document.getElementById(targetId)?.scrollIntoView({ behavior: "smooth", block: "center" })} className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#F5B800] px-2.5 py-1.5 text-[10px] font-black text-[#171003] transition hover:brightness-110" aria-label={`Abrir instância ${instance?.name || link.instanceId}`}>
              <ExternalLink className="h-3 w-3" /> Abrir
            </button>
          </div>
        </article>;
      })}
    </div>
  </aside>;
}
