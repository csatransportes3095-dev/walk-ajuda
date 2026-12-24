// Calendar month in Brasília (UTC-03), exclusive start of next month.
export function validraFinanceMonth(now: number) {
  const local = new Date(now - 3 * 3600_000);
  const year = local.getUTCFullYear(), month = local.getUTCMonth();
  const start = Date.UTC(year, month, 1, 3);
  const end = Date.UTC(year, month + 1, 1, 3);
  const previousStart = Date.UTC(year, month - 1, 1, 3);
  const localDate = (ms: number) => new Date(ms - 3 * 3600_000).toISOString().slice(0,10);
  return {start, end, previousStart, monthKey:localDate(start).slice(0,7),
    fromDate:localDate(start), toDate:localDate(end-1)};
}
export type MonthlyRevenue = {
  monthKey: string;
  fromDate: string;
  toDate: string;
  coverageFrom: string | null;
  checkedAt: string;
  grossCents: number | null;
  estimatedReceiptFeesCents: number | null;
  estimatedReceiptNetCents: number | null;
  paymentCount: number | null;
  daily?: { date:string; grossCents:number; paymentCount:number };
  issue: "not_configured" | "unauthorized" | "rate_limited" | "incomplete" | "unavailable" | null;
};
