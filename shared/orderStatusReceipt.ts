/**
 * A receipt URL identifies an order; it never authenticates a customer.
 * Only fixed, non-sensitive status labels may cross the receipt boundary.
 */
export function parseReceiptOrderNumber(value: unknown): number | null {
  const text = typeof value === "number" || typeof value === "string" ? String(value) : "";
  if (!/^[1-9]\d{0,9}$/.test(text)) return null;
  const number = Number(text);
  return Number.isSafeInteger(number) && number <= 2147483647 ? number : null;
}

export function orderStatusReceiptPath(value: unknown): string {
  const number = parseReceiptOrderNumber(value);
  return number === null ? "/pedido-status" : "/pedido-status/" + number;
}

export function receiptPhone(value: unknown): string {
  let digits = String(value ?? "").replace(/\D/g, "");
  if ((digits.length === 12 || digits.length === 13) && digits.startsWith("55")) digits = digits.slice(2);
  return /^\d{10,11}$/.test(digits) ? digits : "";
}

export type ReceiptHistoryRow = {
  id: number;
  orderNumber: number | null;
  customerPhone: string;
  status: string;
  approval: string;
  createdAt: Date;
};

export type OrderStatusReceipt = {
  orderNumber: number;
  status: string;
  updatedAt: string;
};

const safeLabels = new Map([
  ["recebido", "Pedido recebido"],
  ["em_analise", "Em análise"],
  ["em_andamento", "Em andamento"],
  ["entregue", "Pedido entregue"],
  ["pedido_entregue", "Pedido entregue"],
  ["cancelado", "Pedido cancelado"],
  ["reembolsado", "Pedido reembolsado"],
]);

/** Match the existing newest-first sub-order convention; fail closed on ambiguity. */
export function selectOrderStatusReceipt(input: {
  orderNumber: number;
  sessionPhone: string;
  history: ReceiptHistoryRow[];
  hiddenIndexes: number[];
  initialStatus: string;
}): OrderStatusReceipt | null {
  const owner = receiptPhone(input.sessionPhone);
  if (!owner || parseReceiptOrderNumber(input.orderNumber) === null) return null;
  if (input.history.some(row => !Number.isFinite(row.createdAt.getTime()))) return null;
  const rows = [...input.history].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id - b.id);
  const groups: ReceiptHistoryRow[][] = [];
  for (const row of rows) {
    if (!groups.length || row.status === input.initialStatus || row.status === "recebido") groups.push([]);
    groups[groups.length - 1].push(row);
  }
  groups.reverse();
  const matches = groups.map((rows, index) => ({ rows, index }))
    .filter(group => group.rows.some(row => row.orderNumber === input.orderNumber));
  if (matches.length !== 1) return null;
  const group = matches[0];
  if (input.hiddenIndexes.includes(group.index)) return null;
  if (group.rows.some(row => receiptPhone(row.customerPhone) !== owner ||
      row.approval !== "approved" ||
      (row.orderNumber !== null && row.orderNumber !== input.orderNumber))) return null;
  const latest = group.rows[group.rows.length - 1];
  if (latest.status === "login_de_acesso") return null;
  return {
    orderNumber: input.orderNumber,
    status: safeLabels.get(latest.status) ?? "Status atualizado",
    updatedAt: latest.createdAt.toISOString(),
  };
}
