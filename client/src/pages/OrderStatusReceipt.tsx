import { useEffect, useState, type FormEvent } from "react";
import { useLocation, useRoute } from "wouter";
import { trpc } from "@/lib/trpc";
import { parseReceiptOrderNumber, orderStatusReceiptPath, type OrderStatusReceipt } from "@shared/orderStatusReceipt";

type ReceiptView = { kind: "loading" } | { kind: "auth" } | { kind: "unavailable" } | { kind: "ready"; receipt: OrderStatusReceipt };

function ReceiptDetails({ orderNumber }: { orderNumber: number }) {
  const [view, setView] = useState<ReceiptView>({ kind: "loading" });
  const [refresh, setRefresh] = useState(0);
  const { mutateAsync } = trpc.orderStatus.readReceipt.useMutation();

  useEffect(() => {
    let active = true;
    const token = localStorage.getItem("cp_token") ?? "";
    if (!token) {
      setView({ kind: "auth" });
      return;
    }
    setView({ kind: "loading" });
    // POST: neither the existing session token nor personal data is in the URL.
    void mutateAsync({ cpToken: token, orderNumber }).then(receipt => {
      if (active) setView(receipt ? { kind: "ready", receipt } : { kind: "unavailable" });
    }).catch((error: { data?: { code?: string } }) => {
      if (active) setView({ kind: error?.data?.code === "UNAUTHORIZED" ? "auth" : "unavailable" });
    });
    return () => { active = false; };
  }, [orderNumber, refresh, mutateAsync]);

  useEffect(() => {
    // Revalidate on a session change in another tab or a return to this page.
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === "cp_token") setRefresh(value => value + 1);
    };
    const onFocus = () => setRefresh(value => value + 1);
    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  const retry = () => setRefresh(value => value + 1);
  if (view.kind === "loading") return <p role="status">Validando sua sessão e seu pedido...</p>;
  if (view.kind === "auth") return (
    <section className="space-y-4">
      <p>Entre na sua conta H2 para confirmar sua identidade. O link do e-mail não concede acesso por si só.</p>
      <a className="block rounded-lg bg-violet-600 p-3 text-center font-semibold" href="/login" target="_blank" rel="noopener noreferrer">Entrar na conta H2</a>
      <button className="w-full rounded-lg border border-violet-500 p-3" onClick={retry}>Já entrei, consultar pedido</button>
    </section>
  );
  if (view.kind === "unavailable") return (
    <section className="space-y-4">
      <p role="status">Não foi possível consultar este pedido com a sessão atual. Confirme sua conta ou procure o suporte oficial.</p>
      <a className="block rounded-lg border border-violet-500 p-3 text-center" href="/login" target="_blank" rel="noopener noreferrer">Conferir minha conta H2</a>
      <button className="w-full rounded-lg border border-slate-600 p-3" onClick={retry}>Tentar novamente</button>
    </section>
  );
  return (
    <section className="space-y-5">
      <div className="rounded-xl border border-violet-500/40 bg-violet-950/30 p-4">
        <p className="text-sm text-slate-400">Pedido #{view.receipt.orderNumber}</p>
        <h2 className="mt-2 text-xl font-bold text-violet-200">{view.receipt.status}</h2>
        <p className="mt-2 text-sm text-slate-400">Atualizado em {new Date(view.receipt.updatedAt).toLocaleString("pt-BR")}</p>
      </div>
      <div className="rounded-xl border border-slate-700 p-4">
        <h2 className="font-semibold">Orientações de segurança</h2>
        <p className="mt-3 text-sm text-slate-300">Consulte somente seus próprios pedidos. Nunca compartilhe senhas ou códigos de autenticação. Use os canais oficiais dos serviços e entre em contato com o suporte em caso de divergência.</p>
        <p className="mt-3 text-sm text-slate-400">Esta consulta não libera credenciais, não altera o pedido e não substitui a confirmação de identidade.</p>
      </div>
      <button className="w-full rounded-lg border border-violet-500 p-3" onClick={retry}>Atualizar status</button>
    </section>
  );
}

export default function OrderStatusReceiptPage() {
  const [, params] = useRoute("/pedido-status/:orderNumber");
  const [, navigate] = useLocation();
  const [number, setNumber] = useState("");
  const orderNumber = parseReceiptOrderNumber(params?.orderNumber);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = parseReceiptOrderNumber(number.trim());
    if (parsed !== null) navigate(orderStatusReceiptPath(parsed));
  }
  return (
    <main className="min-h-screen bg-[#0d0d1a] px-4 py-12 text-white">
      <div className="mx-auto max-w-md space-y-6 rounded-2xl border border-violet-500/30 bg-[#151125] p-6">
        <header>
          <p className="text-sm font-bold tracking-widest text-violet-400">H2 COLOMBIANO</p>
          <h1 className="mt-2 text-2xl font-bold">Consulta segura do pedido</h1>
        </header>
        {orderNumber !== null ? <ReceiptDetails key={orderNumber} orderNumber={orderNumber} /> : (
          <form className="space-y-4" onSubmit={submit}>
            <label className="block" htmlFor="receipt-order-number">Número do pedido</label>
            <input id="receipt-order-number" className="w-full rounded-lg border border-slate-600 bg-slate-900 p-3" inputMode="numeric" value={number} onChange={event => setNumber(event.target.value)} pattern="[1-9][0-9]{0,9}" maxLength={10} required />
            <button className="w-full rounded-lg bg-violet-600 p-3 font-semibold disabled:opacity-50" disabled={parseReceiptOrderNumber(number) === null}>Consultar</button>
          </form>
        )}
      </div>
    </main>
  );
}
