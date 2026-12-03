import React, { useEffect, useState, type ComponentType, type FormEvent } from "react";
import { call, ChassiCoreRequestError } from "./ChassiCoreAccounts";
import type { VehiclePickerProps } from "./ChassiCoreProducts";
import { ChassiCoreAdminAccounts } from "./ChassiCoreAccounts";
import { ChassiCoreAdminCatalog } from "./ChassiCoreAdminCatalog";

type Vehicle = { brand: string; model: string; year: number; manufacture: number };
type ProductStatus = "active" | "inactive" | "unavailable";
type ReferenceStatus = "available" | "unavailable" | "replenishment";
type Product = Vehicle & {
  id: number;
  brandName: string;
  modelName: string;
  version: string;
  description: string;
  priceCents: number;
  status: ProductStatus;
  supplierId: string;
  supplierReference: string;
  protectedSupply: boolean;
  stockQuantity: number;
  reservedQuantity: number;
  availableQuantity: number;
  vinInventory: boolean;
  revision: number;
  stockRevision: number;
};
type PublicProduct = Vehicle & Pick<Product, "id" | "brandName" | "modelName" | "version" | "description" | "priceCents" | "status" | "protectedSupply" | "availableQuantity"> & {
  availability: "available" | "replenishment" | "inactive";
  vinInventory: boolean;
  maskedVin: string | null;
  vinUnitId: number | null;
  professionalAuthorizationStatus: "pending" | "approved" | "rejected";
  vehicleAuthorization: { id: number; status: "pending" | "approved" | "rejected" } | null;
  supplierChannelUrl: string | null;
};
type Order = {
  id: number;
  orderNumber: string;
  phone?: string;
  brandName: string;
  modelName: string;
  version: string;
  year: number;
  manufacture: number;
  quantity: number;
  unitPriceCents: number;
  totalCents: number;
  paymentStatus: "pending" | "approved" | "refused" | "expired" | "cancelled" | "refunded";
  authorizationStatus: "not_required" | "pending" | "approved" | "rejected";
  supplyStatus: "pending" | "ready" | "replenishment" | "fulfilled" | "cancelled";
  revision: number;
  createdAt: string;
  paidAt: string | null;
  protectedSupply?: boolean;
  hasPaymentAttempt?: boolean;
  refundedCents?: number;
  paymentReview?: boolean;
  vinUnitAssigned?: boolean;
  vinInventoryUnit?: boolean;
  vinUnitStatus?: "available" | "reserved" | "held" | "sold";
  vehicleIdentificationNumber?: string | null;
};
type PixPayment = {
  amount: string;
  expiresAt: string | null;
  pixCopyPaste: string | null;
  qrCodePngBase64: string | null;
};
type PaymentResult = {
  orderId: number;
  orderNumber: string;
  paymentStatus: Order["paymentStatus"];
  payment: PixPayment | null;
  paymentReview?: boolean;
  refundedCents?: number;
};
type WalletState = {
  balanceCents: number;
  ledger: Array<{
    id: number;
    entryType: string;
    referenceType: string;
    referenceId: string;
    amountCents: number;
    balanceAfterCents: number;
    createdAt: string;
  }>;
  chargesEnabled: boolean;
};
type AuthorizationEntry = {
  id: number;
  accountId: number;
  phone: string;
  productId?: number;
  brandName?: string;
  modelName?: string;
  version?: string;
  status: "pending" | "approved" | "rejected";
  revision: number;
  evidenceReference: string;
  createdAt: string;
  reviewedAt: string | null;
};
type AdminMenu =
  | "dashboard" | "createProduct" | "manageProducts" | "protectedSupply" | "bulkReferences" | "vinInventory"
  | "availability" | "orders" | "customers" | "authorizations" | "finance" | "demand" | "movements" | "settings";

const panel = "space-y-4 rounded-2xl border border-white/10 bg-[#111111] p-5";
const field = "mt-2 w-full rounded-xl border border-white/15 bg-[#191919] px-3 py-3 text-white disabled:opacity-50";
const button = "rounded-xl bg-[#8B0000] px-4 py-3 font-bold text-white disabled:opacity-50";
const secondary = "rounded-lg border border-white/20 px-3 py-2 text-sm disabled:opacity-50";
const errorText = (error: unknown) => error instanceof Error ? error.message : "Não foi possível concluir.";
const money = (cents: number) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const productStatusLabel: Record<ProductStatus, string> = { active: "Ativo", inactive: "Inativo", unavailable: "Indisponível" };
const availabilityLabel = { available: "Disponível", replenishment: "PRODUTO EM ABASTECIMENTO", inactive: "Inativo" } as const;
const paymentLabel = { pending: "Pendente", approved: "Aprovado", refused: "Recusado", expired: "Expirado", cancelled: "Cancelado", refunded: "Reembolsado" } as const;
const authorizationLabel = { not_required: "Não exigida", pending: "Pendente", approved: "Aprovada", rejected: "Reprovada" } as const;
const supplyLabel = { pending: "Pendente", ready: "Pronto", replenishment: "Em abastecimento", fulfilled: "Fornecido", cancelled: "Cancelado" } as const;

function PixPaymentDetails({ payment }: { payment: PixPayment }) {
  const [copyMessage, setCopyMessage] = useState("");
  async function copyPixCode() {
    if (!payment.pixCopyPaste) return;
    try {
      await navigator.clipboard.writeText(payment.pixCopyPaste);
      setCopyMessage("Código Pix copiado.");
    } catch {
      setCopyMessage("Não foi possível copiar. Selecione e copie o código manualmente.");
    }
  }
  const expiration = payment.expiresAt ? new Date(payment.expiresAt) : null;
  return <div className="space-y-2 rounded-lg border border-emerald-500/30 bg-emerald-950/20 p-3 text-sm">
    <p className="font-bold text-emerald-200">Pagamento Pix · R$ {payment.amount}</p>
    {expiration && Number.isFinite(expiration.getTime()) && <p className="text-xs text-white/65">Válido até {expiration.toLocaleString("pt-BR")}</p>}
    {payment.qrCodePngBase64 && <img className="mx-auto max-h-56 w-auto rounded-lg bg-white p-2" src={"data:image/png;base64," + payment.qrCodePngBase64} alt="QR Code Pix" />}
    {payment.pixCopyPaste && <>
      <label className="block text-xs">Pix copia e cola
        <textarea className={field + " min-h-24 break-all font-mono"} readOnly value={payment.pixCopyPaste} />
      </label>
      <button type="button" className={secondary} onClick={() => void copyPixCode()}>Copiar código Pix</button>
      {copyMessage && <p role="status" className="text-xs text-white/70">{copyMessage}</p>}
    </>}
    {!payment.pixCopyPaste && !payment.qrCodePngBase64 && <p className="text-xs text-white/70">A cobrança está sendo processada. Atualize o status antes de tentar novamente.</p>}
  </div>;
}

function ChassiCodeCopy({ code }: { code: string }) {
  const [copyMessage, setCopyMessage] = useState("");
  async function copyCode() {
    try {
      await navigator.clipboard.writeText(code);
      setCopyMessage("Código copiado.");
    } catch {
      setCopyMessage("Não foi possível copiar. Selecione e copie o código.");
    }
  }
  return <div className="space-y-2">
    <p className="break-all font-bold text-green-300">Código do chassi: <code>{code}</code></p>
    <button type="button" className={secondary} onClick={() => void copyCode()}>Copiar código</button>
    {copyMessage && <p role="status" className="text-xs text-white/70">{copyMessage}</p>}
  </div>;
}

export function ChassiCoreWallet() {
  const [wallet, setWallet] = useState<WalletState | null>(null);
  const [amount, setAmount] = useState("20,00");
  const [payment, setPayment] = useState<PixPayment | null>(null);
  const [topupId, setTopupId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [key, setKey] = useState<string>();
  async function refresh() {
    try { setWallet(await call<WalletState>("/wallet")); setError(""); }
    catch (cause) { setWallet(null); setError(errorText(cause)); }
  }
  useEffect(() => {
    const refreshAfterWalletUpdate = () => { void refresh(); };
    window.addEventListener("chassicore-wallet-updated", refreshAfterWalletUpdate);
    void refresh();
    return () => window.removeEventListener("chassicore-wallet-updated", refreshAfterWalletUpdate);
  }, []);
  useEffect(() => {
    if (!payment || topupId === null) return;
    let active = true;
    let inFlight = false;
    async function pollTopup() {
      if (inFlight) return;
      inFlight = true;
      try {
        const current = await call<WalletState>("/wallet");
        if (!active) return;
        setWallet(current);
        setError("");
        const credited = current.ledger.some(entry =>
          entry.entryType === "topup" &&
          entry.referenceType === "wallet_topup" &&
          entry.referenceId === String(topupId),
        );
        if (credited) {
          setPayment(null);
          setTopupId(null);
          setKey(undefined);
          setNotice("Recarga confirmada e saldo atualizado.");
          window.dispatchEvent(new Event("chassicore-wallet-updated"));
        }
      } catch (cause) {
        if (active) setError(errorText(cause));
      } finally {
        inFlight = false;
      }
    }
    void pollTopup();
    const interval = window.setInterval(() => void pollTopup(), 5000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [payment, topupId]);
  async function topup(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError(""); setNotice("");
    setPayment(null); setTopupId(null);
    const normalizedAmount = amount.trim().replace(/\s/g, "");
    const amountCents = Math.round(Number(
      normalizedAmount.includes(",")
        ? normalizedAmount.replace(/\./g, "").replace(",", ".")
        : normalizedAmount,
    ) * 100);
    const idempotencyKey = key || crypto.randomUUID(); if (!key) setKey(idempotencyKey);
    try {
      const result = await call<{ topupId: number; status: string; payment: PixPayment | null }>("/wallet/topups", { amountCents, idempotencyKey });
      setPayment(result.payment);
      setTopupId(result.status === "pending" && result.payment ? result.topupId : null);
      setNotice(result.status === "approved"
        ? "Recarga confirmada e saldo atualizado."
        : result.status === "review"
          ? "Recarga em análise. O saldo não será creditado até a conferência."
          : "Recarga criada. O saldo será creditado automaticamente após a confirmação do pagamento.");
      if (result.status !== "pending") setKey(undefined);
      await refresh();
      if (result.status === "approved") window.dispatchEvent(new Event("chassicore-wallet-updated"));
    } catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  }
  return <section id="chassicore-wallet" className={panel} aria-label="Carteira ChassiCore">
    <div className="flex items-center justify-between gap-3"><div><h2 className="text-lg font-bold">Carteira</h2><p className="text-xs text-white/60">Saldo pré-pago para comprar códigos disponíveis.</p></div><button type="button" className={secondary} disabled={busy} onClick={() => void refresh()}>Atualizar</button></div>
    <p className="rounded-xl border border-emerald-500/30 bg-emerald-950/20 p-4 text-2xl font-black text-emerald-200">{money(wallet?.balanceCents || 0)}</p>
    <form className="space-y-2" onSubmit={event => void topup(event)}><label className="block text-sm">Valor da recarga (mínimo R$ 20,00)<input className={field} inputMode="decimal" value={amount} disabled={busy} onChange={event => setAmount(event.target.value)} /></label><button className={button} disabled={busy || !wallet?.chargesEnabled}>{busy ? "Preparando Pix..." : "Recarregar carteira"}</button></form>
    {wallet && !wallet.chargesEnabled && <p className="text-xs text-amber-200">Recargas reais desativadas por configuração. Nenhuma cobrança foi iniciada.</p>}
    {payment && <PixPaymentDetails payment={payment} />}
    {notice && <p role="status" className="text-sm text-green-300">{notice}</p>}{error && <p role="alert" className="text-sm text-red-300">{error}</p>}
    {wallet?.ledger.length ? <div className="space-y-1 text-xs text-white/70"><h3 className="font-bold text-white">Movimentos recentes</h3>{wallet.ledger.slice(0, 5).map(entry => <p key={entry.id}>{entry.entryType === "debit" ? "Débito" : "Crédito"} · {money(Math.abs(entry.amountCents))} · saldo {money(entry.balanceAfterCents)}</p>)}</div> : null}
  </section>;
}

export function ChassiCoreCommercialAvailability({ vehicle, onAvailabilityChange }: {
  vehicle: Vehicle;
  onAvailabilityChange?: (hasAvailableStock: boolean | null) => void;
}) {
  const [products, setProducts] = useState<PublicProduct[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [needsTopup, setNeedsTopup] = useState(false);
  const [checkoutKeys, setCheckoutKeys] = useState<Record<number, string>>({});
  const [lastPurchase, setLastPurchase] = useState<{ productId: number; vin: string } | null>(null);
  const [professionalReference, setProfessionalReference] = useState("");
  const [vehicleReferences, setVehicleReferences] = useState<Record<number, string>>({});
  const key = new URLSearchParams({
    brand: vehicle.brand, model: vehicle.model, year: String(vehicle.year), manufacture: String(vehicle.manufacture),
  }).toString();

  async function refresh() {
    setLoading(true);
    setError("");
    setProducts([]);
    setNeedsTopup(false);
    onAvailabilityChange?.(null);
    try {
      const data = await call<{ products: PublicProduct[] }>("/catalog/commercial?" + key);
      setProducts(data.products);
      onAvailabilityChange?.(data.products.some(product => product.availability === "available"));
    } catch (cause) {
      setError(errorText(cause));
      onAvailabilityChange?.(null);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    setLastPurchase(null);
    setNotice("");
    void refresh();
  }, [key]);
  useEffect(() => {
    const clearTopupNotice = () => setNeedsTopup(false);
    window.addEventListener("chassicore-wallet-updated", clearTopupNotice);
    return () => window.removeEventListener("chassicore-wallet-updated", clearTopupNotice);
  }, []);

  async function submitProfessional(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError(""); setNotice("");
    try {
      await call("/authorization/professional", { evidenceReference: professionalReference.trim() });
      setProfessionalReference("");
      setNotice("Solicitação profissional enviada para conferência externa.");
      await refresh();
    } catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  }
  async function submitVehicle(productId: number) {
    const evidenceReference = vehicleReferences[productId]?.trim() || "";
    setBusy(true); setError(""); setNotice("");
    try {
      await call("/authorization/vehicle", { productId, evidenceReference });
      setVehicleReferences(current => ({ ...current, [productId]: "" }));
      setNotice("Comprovação enviada para análise do fornecedor.");
      await refresh();
    } catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  }
  async function buyCode(product: PublicProduct) {
    setBusy(true); setError(""); setNotice("");
    setNeedsTopup(false);
    setLastPurchase(null);
    const idempotencyKey = checkoutKeys[product.id] || crypto.randomUUID();
    if (!checkoutKeys[product.id]) setCheckoutKeys(current => ({ ...current, [product.id]: idempotencyKey }));
    try {
      const vehicleAuthorizationId = product.protectedSupply ? product.vehicleAuthorization?.id : undefined;
      const result = await call<{ purchase: { result: { vin: string | null } }; charged: boolean }>("/purchases", {
        productId: product.id,
        idempotencyKey,
        ...(vehicleAuthorizationId === undefined ? {} : { vehicleAuthorizationId }),
        ...(product.vinUnitId === null ? {} : { vinUnitId: product.vinUnitId }),
      });
      const vin = result.purchase.result.vin;
      if (!vin) throw new Error("A compra foi confirmada sem retornar o código. Atualize o histórico de compras.");
      setCheckoutKeys(current => { const next = { ...current }; delete next[product.id]; return next; });
      setLastPurchase({ productId: product.id, vin });
      setNotice(result.charged ? "Compra concluída. O código está disponível abaixo e no histórico." : "Compra localizada; nenhum novo débito.");
      await refresh();
      window.dispatchEvent(new Event("chassicore-wallet-updated"));
    } catch (cause) {
      if (cause instanceof ChassiCoreRequestError && cause.status === 402) setNeedsTopup(true);
      setError(errorText(cause));
    } finally { setBusy(false); }
  }
  if (loading) return <p className="text-sm text-white/65">Carregando produtos comerciais...</p>;
  if (error && !products.length) return <p role="alert" className="text-sm text-red-300">{error} <button type="button" className="underline" onClick={() => void refresh()}>Tentar novamente</button></p>;
  if (!products.length) return <p className="rounded-xl border border-white/10 p-3 text-sm">Nenhum produto comercial ativo disponível para este modelo no momento.</p>;

  return <section className="space-y-3" aria-label="Produtos comerciais">
    {products.map(product => {
      const protectedReady = !product.protectedSupply ||
        (product.professionalAuthorizationStatus === "approved" && product.vehicleAuthorization?.status === "approved");
      const productAvailability = product.availability === "replenishment" && !product.vinInventory
        ? "Códigos não cadastrados"
        : availabilityLabel[product.availability];
      return <article key={product.id} className="space-y-3 rounded-xl border border-white/15 bg-black/20 p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div><h3 className="font-bold">{product.brandName} · {product.modelName}</h3><p className="text-sm text-white/65">{product.version} · {product.manufacture}/{product.year}</p></div>
          <span className="rounded-lg border border-white/15 px-2 py-1 text-xs">{productAvailability}</span>
        </div>
        <p className="break-words text-sm">{product.description}</p>
        <p className="text-lg font-bold text-amber-300">{money(product.priceCents)}</p>
        {product.maskedVin && <div role="group" aria-label="Prévia mascarada do chassi" className="rounded-xl border border-amber-300/40 bg-amber-400/10 px-4 py-3 text-center shadow-inner shadow-amber-300/5">
          <code className="block break-all font-mono text-base font-bold tracking-widest text-amber-100 sm:text-lg">{product.maskedVin}</code>
        </div>}
        {product.vinInventory
          ? <p className="text-sm text-white/70">Cada código corresponde a uma unidade. Após a compra, o código completo fica disponível para copiar e no histórico de compras.</p>
          : <p className="text-sm text-amber-200">A venda exige códigos individuais cadastrados em Estoque por chassi. Nenhuma cobrança será feita enquanto não houver código disponível.</p>}
        {product.protectedSupply && <div className="space-y-3 rounded-lg border border-amber-500/30 p-3">
          <p className="text-sm font-bold text-amber-200">Fornecimento protegido</p>
          <p className="text-xs text-white/70">O débito da carteira é confirmado no servidor. A autorização profissional e o acesso ao veículo são verificados separadamente; nenhum código será liberado enquanto qualquer autorização exigida estiver pendente ou reprovada.</p>
          {product.supplierChannelUrl && <a className="inline-block text-sm underline" href={product.supplierChannelUrl} target="_blank" rel="noopener noreferrer">Abrir canal autorizado do fornecedor</a>}
          {product.professionalAuthorizationStatus !== "approved"
            ? <form className="space-y-2" onSubmit={submitProfessional}>
              <label className="block text-xs">Referência opaca do caso de autorização profissional
                <input className={field} required minLength={3} maxLength={120} value={professionalReference} disabled={busy} onChange={event => setProfessionalReference(event.target.value)} />
              </label>
              <p className="text-xs text-white/55">Não envie documentos, credenciais ou códigos de segurança. A referência será verificada no canal do fornecedor.</p>
              <button className={secondary} disabled={busy}>Solicitar autorização profissional</button>
            </form>
            : product.vehicleAuthorization?.status !== "approved"
              ? product.vehicleAuthorization?.status === "pending"
                ? <p className="text-sm text-amber-200">Comprovação de acesso ao veículo em análise.</p>
                : <div className="space-y-2">
                  <label className="block text-xs">Referência opaca do caso de acesso ao veículo
                    <input className={field} required minLength={3} maxLength={120} value={vehicleReferences[product.id] || ""} disabled={busy} onChange={event => setVehicleReferences(current => ({ ...current, [product.id]: event.target.value }))} />
                  </label>
                  <button className={secondary} disabled={busy || !(vehicleReferences[product.id] || "").trim()} onClick={() => void submitVehicle(product.id)}>Enviar comprovação para análise</button>
                </div>
              : <p className="text-sm text-green-300">Autorização profissional e acesso ao veículo aprovados.</p>}
        </div>}
        <button type="button" className={button + " w-full"} disabled={busy || product.availability !== "available" || !product.vinInventory || !protectedReady} onClick={() => void buyCode(product)}>
          {product.availability !== "available" ? "Sem códigos disponíveis" : !product.vinInventory ? "Código não cadastrado" : !protectedReady ? "Aguardando autorização" : busy ? "Processando compra..." : "Comprar código com saldo"}
        </button>
        {lastPurchase?.productId === product.id && <div role="status" className="space-y-2 rounded-lg border border-green-500/30 bg-green-950/20 p-3">
          <p className="font-bold text-green-300">Compra confirmada. Código liberado:</p>
          <ChassiCodeCopy code={lastPurchase.vin} />
        </div>}
        <p className="text-xs text-white/55">O saldo é debitado uma única vez. Compras anteriores podem ser abertas novamente sem novo débito.</p>
      </article>;
    })}
    {notice && <p role="status" className="text-sm text-green-300">{notice}</p>}
    {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
    {needsTopup && <p role="status" className="rounded-xl border border-amber-500/30 p-3 text-sm text-amber-100">
      Saldo insuficiente para comprar este código. <a className="font-bold underline" href="#chassicore-wallet">Ir para recarga da carteira</a>
    </p>}
  </section>;
}

export function ChassiCoreMyOrders() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [payments, setPayments] = useState<Record<number, PaymentResult>>({});
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [paymentBusyId, setPaymentBusyId] = useState<number | null>(null);
  async function refresh() {
    setLoading(true); setError("");
    try { setOrders((await call<{ orders: Order[] }>("/orders")).orders); }
    catch (cause) { setError(errorText(cause)); }
    finally { setLoading(false); }
  }
  async function refreshPayment(order: Order) {
    setPaymentBusyId(order.id); setError("");
    try {
      const result = await call<PaymentResult>("/orders/" + order.id + "/payment", {});
      setPayments(current => ({ ...current, [order.id]: result }));
      await refresh();
    } catch (cause) { setError(errorText(cause)); }
    finally { setPaymentBusyId(null); }
  }
  useEffect(() => { void refresh(); }, []);
  return <section className={panel}>
    <div className="flex items-center justify-between gap-3"><h2 className="text-lg font-bold">Pedidos</h2><button className={secondary} disabled={loading} onClick={() => void refresh()}>Atualizar</button></div>
    {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
    {loading ? <p className="text-sm text-white/60">Carregando...</p> : orders.length === 0
      ? <p className="text-sm text-white/60">Nenhum pedido registrado.</p>
      : orders.map(order => {
        const payment = payments[order.id];
        const paymentReview = order.paymentReview || payment?.paymentReview;
        return <article key={order.id} className="space-y-2 rounded-xl border border-white/10 p-3 text-sm">
        <p className="font-bold">Pedido {order.orderNumber}</p>
        <p>{order.brandName} · {order.modelName} · {order.version} · {order.manufacture}/{order.year}</p>
        <p>{order.quantity} un. · {money(order.totalCents)}</p>
        <p>Pagamento: {paymentLabel[order.paymentStatus]} · Autorização: {authorizationLabel[order.authorizationStatus]} · Entrega: {supplyLabel[order.supplyStatus]}</p>
        {order.vehicleIdentificationNumber && <ChassiCodeCopy code={order.vehicleIdentificationNumber} />}
        {order.vinUnitAssigned && !order.vehicleIdentificationNumber && <p className="text-xs text-white/65">Chassi após confirmação do pagamento e das autorizações.</p>}
        {paymentReview && <p role="status" className="text-amber-200">Pagamento em revisão. Não faça outro pagamento.</p>}
        {order.refundedCents ? <p>Reembolsado: {money(order.refundedCents)}</p> : null}
        {order.paymentStatus === "pending" && order.hasPaymentAttempt !== false && <button className={secondary} disabled={loading || paymentBusyId === order.id} onClick={() => void refreshPayment(order)}>
          {paymentBusyId === order.id ? "Consultando..." : payment ? "Atualizar Pix" : "Consultar Pix"}
        </button>}
        {payment?.paymentStatus === "pending" && !payment.paymentReview && payment.payment && <PixPaymentDetails payment={payment.payment} />}
        <p className="text-xs text-white/55">{new Date(order.createdAt).toLocaleString("pt-BR")}</p>
      </article>;
      })}
  </section>;
}

export function ChassiCoreMyPurchases() {
  const [items, setItems] = useState<Array<{
    id: number;
    brandName: string;
    modelName: string;
    version: string;
    amountCents: number;
    result: { vin: string | null; description: string };
    createdAt: string;
  }>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  async function refresh() {
    setLoading(true); setError("");
    try { setItems((await call<{ purchases: typeof items }>("/purchases")).purchases); }
    catch (cause) { setError(errorText(cause)); }
    finally { setLoading(false); }
  }
  useEffect(() => {
    const refreshAfterWalletUpdate = () => { void refresh(); };
    window.addEventListener("chassicore-wallet-updated", refreshAfterWalletUpdate);
    void refresh();
    return () => window.removeEventListener("chassicore-wallet-updated", refreshAfterWalletUpdate);
  }, []);
  return <section className={panel}>
    <div className="flex items-center justify-between gap-3"><h2 className="text-lg font-bold">Compras</h2><button type="button" className={secondary} disabled={loading} onClick={() => void refresh()}>Atualizar</button></div>
    {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
    {loading ? <p className="text-sm text-white/60">Carregando...</p> : !items.length
      ? <p className="text-sm text-white/60">Nenhuma compra registrada.</p>
      : items.map(item => <article key={item.id} className="space-y-2 rounded-xl border border-white/10 p-3 text-sm">
        <p className="font-bold">{item.brandName} · {item.modelName} · {item.version}</p>
        <p className="text-xs text-white/60">{money(item.amountCents)} · {new Date(item.createdAt).toLocaleString("pt-BR")}</p>
        {item.result.vin && <ChassiCodeCopy code={item.result.vin} />}
        <p className="text-white/70">{item.result.description}</p>
      </article>)}
  </section>;
}

function ProductEditor({ Picker, product, onSaved }: {
  Picker: ComponentType<VehiclePickerProps>;
  product?: Product;
  onSaved: () => void;
}) {
  const freshVehicle = (): Vehicle => product
    ? { brand: product.brand, model: product.model, year: product.year, manufacture: product.manufacture }
    : { brand: "", model: "", year: new Date().getFullYear(), manufacture: new Date().getFullYear() };
  const [vehicle, setVehicle] = useState<Vehicle>(freshVehicle);
  const [version, setVersion] = useState(product?.version || "");
  const [description, setDescription] = useState(product?.description || "");
  const [price, setPrice] = useState(product ? (product.priceCents / 100).toFixed(2).replace(".", ",") : "");
  const [status, setStatus] = useState<ProductStatus>(product?.status || "active");
  const [supplier, setSupplier] = useState(product?.supplierId || "");
  const [reference, setReference] = useState(product?.supplierReference || "");
  const [protectedSupply, setProtectedSupply] = useState(product?.protectedSupply || false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function save(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError(""); setNotice("");
    const centsInput = price.trim();
    if (!/^\d{1,7}([,.]\d{1,2})?$/.test(centsInput)) {
      setBusy(false); setError("Informe o preço em reais com até duas casas decimais."); return;
    }
    const [whole, fraction = ""] = centsInput.replace(",", ".").split(".");
    const priceCents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
    if (!Number.isSafeInteger(priceCents) || priceCents < 1 || priceCents > 100000000) {
      setBusy(false); setError("Preço fora do limite permitido."); return;
    }
    const details = {
      version: version.trim(), description: description.trim(), priceCents, status: product ? status : "active",
      supplierId: supplier.trim(), supplierReference: reference.trim(), protectedSupply,
    };
    try {
      if (product) {
        await call("/admin/commerce/products/" + product.id, { details, expectedRevision: product.revision });
        setNotice("Produto atualizado e auditado.");
      } else {
        await call("/admin/commerce/products", {
          vehicle, details: { ...details, initialStock: 0 },
        });
        setNotice("Produto cadastrado.");
      }
      onSaved();
    } catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  }
  return <form className={panel} onSubmit={event => void save(event)}>
    {product && <h2 className="text-xl font-bold">Editar produto</h2>}
    {!product && <Picker value={vehicle} onChange={setVehicle} disabled={busy} />}
    {product && <p className="rounded-lg border border-white/10 p-3 text-sm">{product.brandName} · {product.modelName} · {product.manufacture}/{product.year}</p>}
    <label className="block text-sm">Versão comercial<input className={field} required maxLength={160} value={version} disabled={busy} onChange={event => setVersion(event.target.value)} /></label>
    <label className="block text-sm">Descrição comercial<textarea className={field} required minLength={3} maxLength={500} rows={3} value={description} disabled={busy} onChange={event => setDescription(event.target.value)} /></label>
    <label className="block text-sm">Preço unitário (R$)<input className={field} required inputMode="decimal" maxLength={10} value={price} disabled={busy} onChange={event => setPrice(event.target.value)} /></label>
    <label className="block text-sm">Fornecedor<input className={field} required minLength={2} maxLength={120} value={supplier} disabled={busy} onChange={event => setSupplier(event.target.value)} /></label>
    <label className="block text-sm">Referência do fornecedor<input className={field} required minLength={2} maxLength={120} value={reference} disabled={busy} onChange={event => setReference(event.target.value)} /></label>
    {product && <label className="block text-sm">Situação<select className={field} value={status} disabled={busy} onChange={event => setStatus(event.target.value as ProductStatus)}>{Object.entries(productStatusLabel).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>}
    <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={protectedSupply} disabled={busy} onChange={event => setProtectedSupply(event.target.checked)} /><span>Fornecimento protegido (exige aprovação profissional e comprovação externa do veículo)</span></label>
    <p className="text-xs text-white/60">Use dados FIPE e referências não sensíveis. Não insira credenciais automotivas.</p>
    <div className="flex flex-wrap gap-2"><button className={button} disabled={busy}>{busy ? "Salvando..." : product ? "Salvar alterações" : "Cadastrar produto"}</button>{product && <button className={secondary} type="button" disabled={busy} onClick={onSaved}>Cancelar</button>}</div>
    {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
    {notice && <p role="status" className="text-sm text-green-300">{notice}</p>}
  </form>;
}

function ProductList({ Picker, protectedOnly = false }: { Picker: ComponentType<VehiclePickerProps>; protectedOnly?: boolean }) {
  const [products, setProducts] = useState<Product[]>([]);
  const [editing, setEditing] = useState<Product>();
  const [history, setHistory] = useState<{ id: number; entries: Record<string, unknown>[] }>();
  const [deleteTarget, setDeleteTarget] = useState<Product>();
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [next, setNext] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function refresh(after = 0, append = false) {
    setBusy(true); setError("");
    try {
      const params = new URLSearchParams({
        protected: protectedOnly ? "true" : "all", search: search.trim(), after: String(after),
      });
      const data = await call<{ products: Product[]; next: number | null }>("/admin/commerce/products?" + params);
      setProducts(current => append ? [...current, ...data.products] : data.products);
      setNext(data.next);
    } catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  }
  useEffect(() => {
    setEditing(undefined); setHistory(undefined); setDeleteTarget(undefined);
    void refresh();
  }, [protectedOnly]);
  async function confirmDelete(product: Product) {
    if (busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await call<{ deleted: true; productId: number }>("/admin/commerce/products/" + product.id + "/delete", {
        expectedRevision: product.revision, expectedStockRevision: product.stockRevision,
      });
      setProducts(current => current.filter(item => item.id !== product.id));
      if (editing?.id === product.id) setEditing(undefined);
      if (history?.id === product.id) setHistory(undefined);
      setDeleteTarget(undefined);
      setNotice("Produto removido do catálogo. Os registros financeiros vinculados foram preservados.");
      await refresh();
    } catch (cause) { setDeleteTarget(undefined); setError(errorText(cause)); }
    finally { setBusy(false); }
  }
  return <div className="space-y-4">
    {editing && <ProductEditor key={editing.id} Picker={Picker} product={editing} onSaved={() => { setEditing(undefined); void refresh(); }} />}
    <section className={panel}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-bold">{protectedOnly ? "Produtos protegidos" : "Produtos"}</h2>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={secondary} disabled={busy} onClick={() => void refresh()}>Atualizar</button>
        </div>
      </div>
      <form className="flex items-end gap-2" onSubmit={event => { event.preventDefault(); void refresh(); }}>
        <label className="min-w-0 flex-1 text-sm">Pesquisar marca, modelo ou versão<input className={field} maxLength={120} value={search} disabled={busy} onChange={event => setSearch(event.target.value)} /></label>
        <button className={secondary} disabled={busy}>Buscar</button>
      </form>
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      {notice && <p role="status" className="text-sm text-green-300">{notice}</p>}
      {!products.length && !busy && <p className="text-sm text-white/60">Nenhum produto cadastrado.</p>}
      {products.map(product => <article key={product.id} className="space-y-2 rounded-xl border border-white/10 p-3">
        <p className="font-bold">{product.brandName} · {product.modelName} · {product.version}</p>
        <p className="text-sm text-white/70">{product.manufacture}/{product.year} · {productStatusLabel[product.status]} · {product.protectedSupply ? "Protegido" : "Comercial"}</p>
        <p className="text-sm">{product.description}</p>
        <p className="text-sm">{money(product.priceCents)} · estoque {product.stockQuantity} · reservado {product.reservedQuantity}</p>
        <p className="break-all text-xs text-white/55">Fornecedor {product.supplierId} · Ref. {product.supplierReference}</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={secondary} disabled={busy} onClick={() => setEditing(product)}>Editar</button>
          <button className={secondary} disabled={busy} onClick={async () => {
            setError("");
            try {
              const data = await call<{ entries: Record<string, unknown>[] }>("/admin/commerce/products/" + product.id + "/history");
              setHistory(history?.id === product.id ? undefined : { id: product.id, entries: data.entries });
            } catch (cause) { setError(errorText(cause)); }
          }}>{history?.id === product.id ? "Ocultar histórico" : "Histórico"}</button>
          <button type="button" className={secondary + " border-red-500/50 text-red-300 hover:bg-red-500/10"} disabled={busy} onClick={() => setDeleteTarget(product)}>Remover do catálogo</button>
        </div>
        {history?.id === product.id && <div className="space-y-2 border-t border-white/10 pt-2 text-xs">
          {history.entries.map((entry, index) => <p key={index}>Rev. {String(entry.revision)} · {String(entry.version)} · {money(Number(entry.priceCents))} · {productStatusLabel[entry.status as ProductStatus]} · {new Date(String(entry.changedAt)).toLocaleString("pt-BR")}</p>)}
        </div>}
      </article>)}
      {next !== null && <button className={secondary} disabled={busy} onClick={() => void refresh(next, true)}>Carregar mais</button>}
    </section>
    {deleteTarget && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4" role="dialog" aria-modal="true" aria-labelledby="chassicore-delete-title">
      <div className={panel + " w-full max-w-md"}>
        <h2 id="chassicore-delete-title" className="text-xl font-bold">Remover do catálogo?</h2>
        <p className="break-words font-medium">{deleteTarget.brandName} · {deleteTarget.modelName} · {deleteTarget.version} ({deleteTarget.manufacture}/{deleteTarget.year})</p>
        <p className="text-sm text-white/70">O produto sairá do catálogo. Pedidos, pagamentos e comprovantes financeiros vinculados serão preservados.</p>
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={secondary} disabled={busy} onClick={() => setDeleteTarget(undefined)}>Cancelar</button>
          <button type="button" className={button} disabled={busy} onClick={() => void confirmDelete(deleteTarget)}>{busy ? "Processando..." : "Remover"}</button>
        </div>
      </div>
    </div>}
  </div>;
}

function Dashboard() {
  const [data, setData] = useState<{ products: Record<string, number>; orders: Record<string, number>; payments: { provider: string; chargesEnabled: boolean } }>();
  const [error, setError] = useState("");
  async function refresh() {
    setError("");
    try { setData(await call<typeof data>("/admin/commerce/dashboard")); }
    catch (cause) { setError(errorText(cause)); }
  }
  useEffect(() => { void refresh(); }, []);
  if (!data) return <section className={panel}>{error ? <p role="alert">{error}</p> : "Carregando indicadores reais..."}</section>;
  const cards = [
    ["Produtos", data.products.total], ["Disponíveis", data.products.available], ["Em abastecimento", data.products.replenishment],
    ["Pedidos", data.orders.total], ["Pagamentos pendentes", data.orders.pending], ["Pagamentos aprovados", data.orders.approved],
  ];
  return <section className={panel}>
    <div className="flex items-center justify-between"><h2 className="text-xl font-bold">Dashboard</h2><button className={secondary} onClick={() => void refresh()}>Atualizar</button></div>
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{cards.map(([label, value]) => <div key={String(label)} className="rounded-xl border border-white/10 p-3"><p className="text-xs text-white/60">{label}</p><p className="text-2xl font-bold">{value}</p></div>)}</div>
    <p className="rounded-lg border border-amber-500/20 p-3 text-sm text-amber-200">Checkout: {data.payments.chargesEnabled ? "habilitado por configuração; a prontidão ValidraPay é conferida a cada cobrança" : "desativado por configuração"}. Indicadores consultados no banco; não há valores simulados.</p>
    {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
  </section>;
}

function BulkReferences() {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError(""); setNotice("");
    try {
      const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
      const content = lines[0]?.toLowerCase().startsWith("productid;") ? lines.slice(1) : lines;
      const parsed = content.map((line, index) => {
        const fields = line.split(";").map(value => value.trim());
        if (fields.length !== 3 || !/^[1-9]\d*$/.test(fields[0])) throw new Error(`Linha ${index + 1}: use id_produto;referência;status.`);
        const status = fields[2].toLowerCase();
        if (!["available", "unavailable", "replenishment"].includes(status)) throw new Error(`Linha ${index + 1}: status deve ser available, unavailable ou replenishment.`);
        return { productId: Number(fields[0]), referenceCode: fields[1], status: status as ReferenceStatus };
      });
      const result = await call<{ imported: number; batchId: string }>("/admin/commerce/references/import", { rows: parsed });
      setNotice(`${result.imported} referência(s) importada(s) no lote ${result.batchId}.`);
      setText("");
    } catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  }
  return <form className={panel} onSubmit={event => void submit(event)}>
    <h2 className="text-xl font-bold">Importar referências comerciais</h2>
    <p className="text-sm text-white/65">Uma linha por referência comercial: <code>id_produto;referência;status</code>. Este cadastro não representa unidades vendáveis. Para estoque individualizado, use Estoque por chassi. Até 200 linhas; o lote inteiro é rejeitado se houver duplicidade.</p>
    <textarea className={field} rows={8} required value={text} disabled={busy} placeholder={"12;REF-COMERCIAL-001;available\n12;REF-COMERCIAL-002;replenishment"} onChange={event => setText(event.target.value)} />
    <button className={button} disabled={busy}>{busy ? "Validando lote..." : "Validar e importar"}</button>
    {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
    {notice && <p role="status" className="text-sm text-green-300">{notice}</p>}
  </form>;
}

function VinInventory() {
  const [products, setProducts] = useState<Product[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [text, setText] = useState("");
  const [entries, setEntries] = useState<Array<Record<string, unknown>>>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function refreshProducts() {
    setError("");
    try {
      const data = await call<{ products: Product[] }>("/admin/commerce/products?status=all");
      setProducts(data.products);
      if (!selectedId && data.products[0]) setSelectedId(String(data.products[0].id));
    } catch (cause) { setError(errorText(cause)); }
  }
  async function loadUnits(productId: string) {
    if (!productId) { setEntries([]); return; }
    try {
      const data = await call<{ entries: Array<Record<string, unknown>> }>("/admin/commerce/vin-inventory?productId=" + productId);
      setEntries(data.entries);
    } catch (cause) { setError(errorText(cause)); }
  }
  useEffect(() => { void refreshProducts(); }, []);
  useEffect(() => { void loadUnits(selectedId); }, [selectedId]);

  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError(""); setNotice("");
    try {
      const vins = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
      const result = await call<{ imported: number; availableQuantity: number }>("/admin/commerce/vin-inventory/import", {
        productId: Number(selectedId), vins,
      });
      setNotice(`${result.imported} chassi(s) importado(s). Unidades disponíveis: ${result.availableQuantity}.`);
      setText("");
      await Promise.all([loadUnits(selectedId), refreshProducts()]);
    } catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  }
  const selected = products.find(product => String(product.id) === selectedId);
  const statusLabel: Record<string, string> = {
    available: "Disponível",
    reserved: "Reservado aguardando pagamento",
    held: "Pago; aguardando autorização",
    sold: "Vendido e liberado",
  };
  return <section className={panel}>
    <h2 className="text-xl font-bold">Estoque por chassi (VIN)</h2>
    <p className="text-sm text-white/65">Cada VIN é uma unidade vendável, cadastrada em uma linha. Antes da compra, o cliente vê uma prévia mascarada (ex.: <code>9B*B29***K***84**</code>); o código completo só é liberado após a confirmação do pagamento e das autorizações aplicáveis. A unidade vendida sai do estoque disponível, mas permanece no histórico de auditoria.</p>
    {!products.length && <p className="text-sm text-white/60">Cadastre um produto antes de importar unidades.</p>}
    {products.length > 0 && <>
      <label className="block text-sm">Modelo/produto<select className={field} value={selectedId} disabled={busy} onChange={event => setSelectedId(event.target.value)}>
        {products.map(product => <option key={product.id} value={product.id}>{product.brandName} · {product.modelName} · {product.version}</option>)}
      </select></label>
      {selected && <p className="text-xs text-white/60">Estoque {selected.stockQuantity} · reservado {selected.reservedQuantity} · VINs disponíveis {selected.availableQuantity}</p>}
      <form className="space-y-3" onSubmit={event => void submit(event)}>
        <label className="block text-sm">Um VIN de 17 caracteres por linha<textarea className={field} rows={8} required value={text} disabled={busy || !selectedId} onChange={event => setText(event.target.value)} placeholder={"VIN_1\nVIN_2"} /></label>
        <p className="text-xs text-white/55">Até 200 unidades por importação. Códigos duplicados ou inconsistentes rejeitam o lote inteiro. Não cole credenciais ou códigos de segurança.</p>
        <button className={button} disabled={busy || !selectedId}>{busy ? "Validando lote..." : "Importar unidades"}</button>
      </form>
      <div className="space-y-2">
        {!entries.length && <p className="text-sm text-white/60">Nenhuma unidade individual cadastrada para este produto.</p>}
        {entries.map(entry => <article key={String(entry.id)} className="rounded-lg border border-white/10 p-3 text-sm">
          <p className="font-bold"><code>{String(entry.vin)}</code> · {statusLabel[String(entry.status)] || String(entry.status)}</p>
          {typeof entry.orderNumber === "string" && <p>Pedido {entry.orderNumber}</p>}
          <p className="text-xs text-white/55">{new Date(String(entry.createdAt)).toLocaleString("pt-BR")}</p>
        </article>)}
      </div>
    </>}
    {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
    {notice && <p role="status" className="text-sm text-green-300">{notice}</p>}
  </section>;
}

function ProtectedSupply() {
  const [products, setProducts] = useState<Product[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [entries, setEntries] = useState<Record<string, unknown>[]>([]);
  const [referenceCode, setReferenceCode] = useState("");
  const [status, setStatus] = useState<ReferenceStatus>("available");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  async function refresh() {
    setBusy(true); setError("");
    try {
      const data = await call<{ products: Product[] }>("/admin/commerce/products?protected=true");
      setProducts(data.products);
      if (!selectedId && data.products[0]) setSelectedId(String(data.products[0].id));
    } catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  }
  async function loadReferences(id: string) {
    if (!id) { setEntries([]); return; }
    try { setEntries((await call<{ entries: Record<string, unknown>[] }>("/admin/commerce/references?productId=" + id)).entries); }
    catch (cause) { setError(errorText(cause)); }
  }
  useEffect(() => { void refresh(); }, []);
  useEffect(() => { void loadReferences(selectedId); }, [selectedId]);
  async function add(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError(""); setNotice("");
    try {
      const data = await call<{ imported: number }>("/admin/commerce/references/import", {
        rows: [{ productId: Number(selectedId), referenceCode: referenceCode.trim(), status }],
      });
      setNotice(`${data.imported} referência cadastrada.`); setReferenceCode(""); await loadReferences(selectedId);
    } catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  }
  const selected = products.find(product => String(product.id) === selectedId);
  return <section className={panel}>
    <h2 className="text-xl font-bold">Fornecimento protegido</h2>
    <p className="text-sm text-white/65">Referências comerciais não representam unidades vendáveis. O fornecimento protegido exige análise profissional e de acesso ao veículo no canal externo autorizado. Para cadastrar cada veículo como estoque, use Estoque por chassi.</p>
    {!products.length && !busy && <p className="text-sm text-white/60">Nenhum produto protegido cadastrado.</p>}
    {products.length > 0 && <>
      <label className="block text-sm">Produto protegido<select className={field} value={selectedId} disabled={busy} onChange={event => setSelectedId(event.target.value)}>{products.map(product => <option key={product.id} value={product.id}>{product.brandName} · {product.modelName} · {product.version}</option>)}</select></label>
      {selected && <p className="text-xs text-white/60">Fornecedor: {selected.supplierId} · Referência principal: {selected.supplierReference}</p>}
      <form className="space-y-3 rounded-lg border border-white/10 p-3" onSubmit={event => void add(event)}>
        <h3 className="font-bold">Adicionar referência comercial</h3>
        <label className="block text-sm">Referência<input className={field} required minLength={2} maxLength={120} value={referenceCode} disabled={busy} onChange={event => setReferenceCode(event.target.value)} /></label>
        <label className="block text-sm">Disponibilidade<select className={field} value={status} disabled={busy} onChange={event => setStatus(event.target.value as ReferenceStatus)}><option value="available">Disponível</option><option value="unavailable">Indisponível</option><option value="replenishment">Em abastecimento</option></select></label>
        <button className={button} disabled={busy || !selectedId}>Adicionar referência</button>
      </form>
      <div className="space-y-2">{entries.map(entry => <p key={String(entry.id)} className="rounded-lg border border-white/10 p-3 text-sm">{String(entry.referenceCode)} · {String(entry.status)} · {new Date(String(entry.createdAt)).toLocaleString("pt-BR")}</p>)}</div>
    </>}
    {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
    {notice && <p role="status" className="text-sm text-green-300">{notice}</p>}
  </section>;
}

function Availability() {
  const [items, setItems] = useState<Product[]>([]);
  const [deltas, setDeltas] = useState<Record<number, string>>({});
  const [busyId, setBusyId] = useState<number>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  async function refresh() {
    setError("");
    try { setItems((await call<{ items: Product[] }>("/admin/commerce/availability")).items); }
    catch (cause) { setError(errorText(cause)); }
  }
  useEffect(() => { void refresh(); }, []);
  async function adjust(product: Product) {
    const delta = Number(deltas[product.id]);
    if (!Number.isSafeInteger(delta) || delta === 0) { setError("Informe um ajuste inteiro diferente de zero."); return; }
    setBusyId(product.id); setError(""); setNotice("");
    try {
      await call("/admin/commerce/products/" + product.id + "/stock", {
        delta, reason: delta > 0 ? "restock" : "adjustment", expectedStockRevision: product.stockRevision,
      });
      setNotice("Estoque atualizado e movimentação registrada."); setDeltas(current => ({ ...current, [product.id]: "" })); await refresh();
    } catch (cause) { setError(errorText(cause)); }
    finally { setBusyId(undefined); }
  }
  return <section className={panel}>
    <div className="flex items-center justify-between"><h2 className="text-xl font-bold">Disponibilidade de produtos</h2><button className={secondary} onClick={() => void refresh()}>Atualizar</button></div>
    {items.map(product => <article key={product.id} className="space-y-2 rounded-xl border border-white/10 p-3">
      <p className="font-bold">{product.brandName} · {product.modelName} · {product.version}</p>
      <p className="text-sm">{productStatusLabel[product.status]} · {product.vinInventory ? "unidades VIN" : "estoque"} {product.stockQuantity} · reservado {product.reservedQuantity} · disponível {product.availableQuantity}</p>
      {product.availableQuantity <= 0 && <p className="text-sm font-bold text-amber-200">PRODUTO EM ABASTECIMENTO</p>}
      {product.vinInventory
        ? <p className="text-xs text-white/60">Cadastre novas unidades na seção Estoque por chassi; o estoque agregado não pode ser alterado.</p>
        : <div className="flex items-end gap-2"><label className="min-w-0 flex-1 text-sm">Ajuste de estoque<input className={field} type="number" step={1} value={deltas[product.id] || ""} onChange={event => setDeltas(current => ({ ...current, [product.id]: event.target.value }))} /></label><button className={button} disabled={busyId === product.id} onClick={() => void adjust(product)}>{busyId === product.id ? "Salvando..." : "Registrar"}</button></div>}
    </article>)}
    {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
    {notice && <p role="status" className="text-sm text-green-300">{notice}</p>}
  </section>;
}

function Orders() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [chargesEnabled, setChargesEnabled] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function refresh() {
    setBusy(true); setError("");
    try {
      const data = await call<{ orders: Order[]; chargesEnabled: boolean }>("/admin/commerce/orders?status=all");
      setOrders(data.orders); setChargesEnabled(data.chargesEnabled);
    }
    catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  }
  useEffect(() => { void refresh(); }, []);
  async function cancel(order: Order) {
    if (!window.confirm("Cancelar apenas este pedido ainda não pago?")) return;
    setBusy(true); setError("");
    try { await call("/admin/commerce/orders/" + order.id + "/cancel", { expectedRevision: order.revision }); await refresh(); }
    catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  }
  async function changeSupply(order: Order, action: "ready" | "replenishment" | "fulfilled") {
    setBusy(true); setError("");
    try { await call("/admin/commerce/orders/" + order.id + "/supply", { action, expectedRevision: order.revision }); await refresh(); }
    catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  }
  return <section className={panel}>
    <div className="flex items-center justify-between"><h2 className="text-xl font-bold">Pedidos e vendas</h2><button className={secondary} disabled={busy} onClick={() => void refresh()}>Atualizar</button></div>
    <p className="rounded-lg border border-amber-500/20 p-3 text-sm text-amber-200">ValidraPay: cobranças {chargesEnabled ? "habilitadas por configuração" : "desativadas por configuração"}. A prontidão da conta é verificada antes de cada cobrança; autorização externa continua obrigatória para fornecimento protegido.</p>
    {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
    {!orders.length && !busy && <p className="text-sm text-white/60">Nenhum pedido comercial registrado no banco.</p>}
    {orders.map(order => <article key={order.id} className="space-y-2 rounded-xl border border-white/10 p-3 text-sm">
      <p className="font-bold">Pedido {order.orderNumber} · {order.phone}</p>
      <p>{order.brandName} · {order.modelName} · {order.version} · {order.manufacture}/{order.year}</p>
      <p>{order.quantity} un. · {money(order.totalCents)} · Pagamento: {paymentLabel[order.paymentStatus]}</p>
      {order.paymentReview && <p className="text-amber-200">Revisão de pagamento necessária. Não liberar o fornecimento.</p>}
      {order.refundedCents ? <p>Reembolsado: {money(order.refundedCents)}</p> : null}
      {order.vehicleIdentificationNumber && <p className="font-bold text-green-300">Chassi da unidade: <code>{order.vehicleIdentificationNumber}</code> · {order.vinUnitStatus}</p>}
      <p>Autorização: {authorizationLabel[order.authorizationStatus]} · Fornecimento: {supplyLabel[order.supplyStatus]}</p>
      <div className="flex flex-wrap gap-2">
        {order.paymentStatus === "pending" && !order.paymentReview && <button className={secondary} disabled={busy} onClick={() => void cancel(order)}>Cancelar pedido não pago</button>}
        {order.paymentStatus === "approved" && ["approved", "not_required"].includes(order.authorizationStatus) && (order.vinInventoryUnit
          ? order.vinUnitStatus !== "sold" && <button className={secondary} disabled={busy} onClick={() => void changeSupply(order, "fulfilled")}>Liberar após conferir autorização</button>
          : <>
            <button className={secondary} disabled={busy} onClick={() => void changeSupply(order, "ready")}>Marcar pronto</button>
            <button className={secondary} disabled={busy} onClick={() => void changeSupply(order, "replenishment")}>Em abastecimento</button>
            <button className={secondary} disabled={busy} onClick={() => void changeSupply(order, "fulfilled")}>Registrar fornecimento</button>
          </>)}
      </div>
    </article>)}
  </section>;
}

function Authorizations() {
  const [professionals, setProfessionals] = useState<AuthorizationEntry[]>([]);
  const [vehicles, setVehicles] = useState<AuthorizationEntry[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function refresh() {
    setError("");
    try {
      const data = await call<{ professionals: AuthorizationEntry[]; vehicles: AuthorizationEntry[] }>("/admin/commerce/authorizations");
      setProfessionals(data.professionals); setVehicles(data.vehicles);
    } catch (cause) { setError(errorText(cause)); }
  }
  useEffect(() => { void refresh(); }, []);
  async function review(item: AuthorizationEntry, kind: "professional" | "vehicle", status: "approved" | "rejected") {
    const message = status === "approved"
      ? "Confirma que conferiu a referência no portal do fornecedor e validou a autorização?"
      : "Confirma que conferiu a referência e está reprovando esta autorização?";
    if (!window.confirm(message)) return;
    setBusy(true); setError("");
    try {
      await call(`/admin/commerce/authorizations/${kind}/${item.id}`, {
        status, expectedRevision: item.revision, evidenceReviewedExternally: true,
      });
      await refresh();
    } catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  }
  function renderItem(item: AuthorizationEntry, kind: "professional" | "vehicle") {
    return <article key={item.id} className="space-y-2 rounded-xl border border-white/10 p-3 text-sm">
      <p className="font-bold">{item.phone}{item.brandName ? ` · ${item.brandName} ${item.modelName} ${item.version || ""}` : ""}</p>
      <p>Referência externa: <code>{item.evidenceReference}</code></p>
      <p>Status: {item.status} · revisão {item.revision}</p>
      <div className="flex flex-wrap gap-2">
        <button className={secondary} disabled={busy} onClick={() => void review(item, kind, "approved")}>Aprovar após conferência externa</button>
        <button className={secondary} disabled={busy} onClick={() => void review(item, kind, "rejected")}>Reprovar</button>
      </div>
    </article>;
  }
  return <section className={panel}>
    <div className="flex items-center justify-between"><h2 className="text-xl font-bold">Autorizações profissionais</h2><button className={secondary} disabled={busy} onClick={() => void refresh()}>Atualizar</button></div>
    <p className="text-sm text-white/65">A aprovação exige conferência real da referência no canal externo. O ChassiCore guarda apenas a referência opaca e o resultado da revisão; não armazena documentos nem credenciais automotivas.</p>
    {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
    <h3 className="font-bold">Profissionais</h3>
    {!professionals.length && <p className="text-sm text-white/60">Nenhuma solicitação profissional.</p>}
    {professionals.map(item => renderItem(item, "professional"))}
    <h3 className="border-t border-white/10 pt-3 font-bold">Acesso a veículos</h3>
    {!vehicles.length && <p className="text-sm text-white/60">Nenhuma comprovação de veículo.</p>}
    {vehicles.map(item => renderItem(item, "vehicle"))}
  </section>;
}

function Finance() {
  const [data, setData] = useState<Record<string, unknown>>();
  const [error, setError] = useState("");
  async function refresh() {
    setError("");
    try { setData(await call<Record<string, unknown>>("/admin/commerce/finance")); }
    catch (cause) { setError(errorText(cause)); }
  }
  useEffect(() => { void refresh(); }, []);
  if (!data) return <section className={panel}>{error ? <p role="alert">{error}</p> : "Carregando financeiro do banco..."}</section>;
  const cards = [
    ["Faturamento diário", Number(data.dailyCents)], ["Faturamento semanal", Number(data.weeklyCents)],
    ["Faturamento mensal", Number(data.monthlyCents)], ["Faturamento total", Number(data.totalCents)],
  ];
  return <section className={panel}>
    <div className="flex items-center justify-between"><h2 className="text-xl font-bold">Financeiro</h2><button className={secondary} onClick={() => void refresh()}>Atualizar</button></div>
    <div className="grid grid-cols-2 gap-3">{cards.map(([label, cents]) => <div key={String(label)} className="rounded-xl border border-white/10 p-3"><p className="text-xs text-white/60">{label}</p><p className="text-lg font-bold">{money(Number(cents))}</p></div>)}</div>
    <div className="grid grid-cols-2 gap-3 text-sm">
      {(["approvedCount", "pendingCount", "refusedCount", "expiredCount", "cancelledCount", "refundedCount"] as const).map(key => <p key={key} className="rounded-lg border border-white/10 p-3">{paymentLabel[key.replace("Count", "") as keyof typeof paymentLabel]}: {String(data[key])}</p>)}
    </div>
    <p className="text-sm">Reembolsos registrados: {money(Number(data.refundedCents))} · Reembolsos parciais: {String(data.partialRefundCount)} · Pagamentos em revisão: {String(data.paymentReviewCount)} ({money(Number(data.paymentReviewCents))})</p>
    <p className="text-xs text-white/60">Valores calculados dos pedidos e pagamentos registrados. Cobranças reais: {data.chargesEnabled ? "habilitadas por configuração, com validação da prontidão ValidraPay" : "desativadas por configuração"}.</p>
    {Array.isArray(data.popular) && <div className="space-y-2">
      <h3 className="font-bold">Modelos mais procurados · últimos 30 dias</h3>
      {!data.popular.length && <p className="text-sm text-white/60">Nenhum interesse registrado.</p>}
      {data.popular.map((item, index) => {
        const model = item as { brandName: string; modelName: string; year: number; manufacture: number; requests: number; customers: number };
        return <p key={index} className="rounded-lg border border-white/10 p-3 text-sm">{model.brandName} · {model.modelName} · {model.manufacture}/{model.year} · {model.requests} registros · {model.customers} clientes</p>;
      })}
    </div>}
    {Array.isArray(data.bestSelling) && <div className="space-y-2">
      <h3 className="font-bold">Produtos mais vendidos</h3>
      {!data.bestSelling.length && <p className="text-sm text-white/60">Nenhuma venda aprovada.</p>}
      {data.bestSelling.map((item, index) => {
        const product = item as { brandName: string; modelName: string; version: string; orders: number; sold: number };
        return <p key={index} className="rounded-lg border border-white/10 p-3 text-sm">{product.brandName} · {product.modelName} · {product.version} · {product.orders} pedidos aprovados · {product.sold} vendidos</p>;
      })}
    </div>}
  </section>;
}

function Movements() {
  const [entries, setEntries] = useState<Record<string, unknown>[]>([]);
  const [error, setError] = useState("");
  async function refresh() {
    setError("");
    try { setEntries((await call<{ entries: Record<string, unknown>[] }>("/admin/commerce/movements")).entries); }
    catch (cause) { setError(errorText(cause)); }
  }
  useEffect(() => { void refresh(); }, []);
  return <section className={panel}>
    <div className="flex items-center justify-between"><h2 className="text-xl font-bold">Histórico de movimentações</h2><button className={secondary} onClick={() => void refresh()}>Atualizar</button></div>
    {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
    {!entries.length && !error && <p className="text-sm text-white/60">Nenhuma movimentação comercial registrada.</p>}
    {entries.map((entry, index) => <article key={index} className="rounded-lg border border-white/10 p-3 text-sm">
      <p className="font-bold">{String(entry.type)} · {String(entry.action)}</p>
      {typeof entry.brandName === "string" && <p>{entry.brandName} · {String(entry.modelName)}</p>}
      {entry.delta !== undefined && <p>Variação {String(entry.delta)} · estoque {String(entry.stockQuantity)} · reservado {String(entry.reservedQuantity)}</p>}
      {entry.count !== undefined && <p>{String(entry.count)} referência(s) importada(s)</p>}
      <p className="text-xs text-white/55">{new Date(String(entry.createdAt)).toLocaleString("pt-BR")}</p>
    </article>)}
  </section>;
}

function Settings() {
  const [url, setUrl] = useState("");
  const [revision, setRevision] = useState(1);
  const [paymentMessage, setPaymentMessage] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  async function refresh() {
    setError("");
    try {
      const data = await call<{ supplierChannelUrl: string; revision: number; checkoutMessage: string }>("/admin/commerce/settings");
      setUrl(data.supplierChannelUrl); setRevision(data.revision); setPaymentMessage(data.checkoutMessage);
    } catch (cause) { setError(errorText(cause)); }
  }
  useEffect(() => { void refresh(); }, []);
  async function save(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError(""); setNotice("");
    try {
      const data = await call<{ revision: number }>("/admin/commerce/settings", { supplierChannelUrl: url.trim(), expectedRevision: revision });
      setRevision(data.revision); setNotice("Canal autorizado atualizado e auditado.");
    } catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  }
  return <>
    <form className={panel} onSubmit={event => void save(event)}>
      <h2 className="text-xl font-bold">Configurações gerais</h2>
      <label className="block text-sm">URL HTTPS do canal autorizado do fornecedor<input className={field} type="url" maxLength={2048} value={url} disabled={busy} onChange={event => setUrl(event.target.value)} placeholder="https://fornecedor.example" /></label>
      <p className="text-xs text-white/60">Não inclua usuário, senha, token ou informação de veículo na URL.</p>
      <button className={button} disabled={busy}>Salvar configuração</button>
      <p className="rounded-lg border border-amber-500/20 p-3 text-sm text-amber-200">Pagamentos: {paymentMessage}</p>
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      {notice && <p role="status" className="text-sm text-green-300">{notice}</p>}
    </form>
    <InterestSettings />
  </>;
}

function InterestSettings() {
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  async function refresh() {
    setError("");
    try {
      const data = await call<{ interestEnabled: boolean }>("/admin/catalog/interest-settings");
      setEnabled(data.interestEnabled);
    } catch (cause) { setError(errorText(cause)); }
  }
  useEffect(() => { void refresh(); }, []);
  async function save() {
    setBusy(true); setError(""); setNotice("");
    try {
      const data = await call<{ interestEnabled: boolean }>("/admin/catalog/interest-settings", { interestEnabled: enabled });
      setEnabled(data.interestEnabled); setNotice("Recebimento de interesse atualizado.");
    } catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  }
  return <section className={panel}>
    <h3 className="text-lg font-bold">Modelos procurados</h3>
    <label className="flex items-center gap-3 text-sm">
      <input type="checkbox" checked={enabled} disabled={busy} onChange={event => setEnabled(event.target.checked)} />
      Permitir que clientes registrem interesse em modelos indisponíveis
    </label>
    <button type="button" className={secondary} disabled={busy} onClick={() => void save()}>Salvar configuração de interesse</button>
    {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
    {notice && <p role="status" className="text-sm text-green-300">{notice}</p>}
  </section>;
}

export function ChassiCoreAdminCommerce({ menu, Picker }: { menu: AdminMenu; Picker: ComponentType<VehiclePickerProps> }) {
  if (menu === "dashboard") return <Dashboard />;
  if (menu === "createProduct") return <ProductEditor Picker={Picker} onSaved={() => undefined} />;
  if (menu === "manageProducts") return <ProductList Picker={Picker} />;
  if (menu === "protectedSupply") return <ProtectedSupply />;
  if (menu === "bulkReferences") return <BulkReferences />;
  if (menu === "vinInventory") return <VinInventory />;
  if (menu === "availability") return <Availability />;
  if (menu === "orders") return <Orders />;
  if (menu === "customers") return <ChassiCoreAdminAccounts />;
  if (menu === "authorizations") return <Authorizations />;
  if (menu === "finance") return <Finance />;
  if (menu === "demand") return <ChassiCoreAdminCatalog view="demand" />;
  if (menu === "movements") return <Movements />;
  return <Settings />;
}
