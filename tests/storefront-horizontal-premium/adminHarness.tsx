import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { httpLink } from "@trpc/client";
import superjson from "superjson";
import { Toaster } from "sonner";
import { trpc } from "@/lib/trpc";
import AdminProducts from "@/pages/AdminProducts";

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
const client = trpc.createClient({ links: [httpLink({ url: window.location.origin + "/mock-trpc", transformer: superjson })] });

/** Real ADM controls with browser-intercepted APIs only; no application server. */
export function AdminWallpaperHarness() {
  return <trpc.Provider client={client} queryClient={queryClient}>
    <QueryClientProvider client={queryClient}>
      <p className="p-3 text-xs text-slate-200">ADM EM TESTE · Dados fictícios. Uploads e gravações são simulados localmente.</p>
      <AdminProducts />
      <Toaster />
    </QueryClientProvider>
  </trpc.Provider>;
}
