import type { Express } from "express";
import { isAdminJwtValid } from "./_core/trpc";
import { createValidraFinanceReader } from "./validraFinanceRead";
import { createMonthlyRevenueReader } from "./validraFinanceReadMonthly";

export const readValidraFinanceSnapshot = createValidraFinanceReader();
export const readValidraFinanceMonthly = createMonthlyRevenueReader();
const read = readValidraFinanceSnapshot;
const monthly = readValidraFinanceMonthly;
/** Admin cookie is verified before any provider request. No public or write route. */
export function registerValidraFinanceReadRoute(app: Express, getSnapshot = read, getMonthly = monthly) {
  app.get("/api/admin/validra-finance/snapshot", async (req, res) => {
    res.set({ "Cache-Control": "private, no-store, max-age=0", Pragma: "no-cache" });
    if (!isAdminJwtValid(req)) { res.sendStatus(403); return; }
    try { res.json(await getSnapshot()); }
    catch { res.status(503).json({ error: "finance_unavailable" }); }
  });
  app.get("/api/admin/validra-finance/monthly", async (req,res) => {
    res.set({ "Cache-Control": "private, no-store, max-age=0", Pragma: "no-cache" });
    if (!isAdminJwtValid(req)) { res.sendStatus(403); return; }
    try {
      const snapshot=await getSnapshot();
      const since=snapshot.balance?.kind==="representative_allowance"?snapshot.balance.since:undefined;
      res.json(await getMonthly(since));
    } catch { res.status(503).json({error:"monthly_unavailable"}); }
  });
}
