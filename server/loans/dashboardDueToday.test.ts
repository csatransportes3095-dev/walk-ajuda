import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { createConnection, type Connection, type RowDataPacket } from "mysql2/promise";
import { summarizeLoanDashboard, type LoanDashboardLedgerRow } from "./dashboardAccounting";

// Exercise the EXACT SELECT used by the admin dashboard. Fail if extraction
// becomes ambiguous, gains any unsupported interpolation or is no longer read-only.
const router = readFileSync("server/routers/loans.ts", "utf8");
const dashboard = router.slice(router.indexOf("  getDashboard: adminProcedure"), router.indexOf("  getPendingCount: adminProcedure"));
const match = [...dashboard.matchAll(/const dueToday = await qRows\(db, drizzleSql`([\s\S]*?)`\);/g)];
if (match.length !== 1) throw new Error("Expected exactly one dashboard due-today query");
const dueQuery = match[0][1].replace("\${today}", "?");
if (!/^\s*SELECT\b/i.test(dueQuery) || /\$\{|;|\b(?:UPDATE|INSERT|DELETE|DROP|ALTER|REPLACE)\b/i.test(dueQuery) || (dueQuery.match(/\?/g) || []).length !== 1) {
  throw new Error("Unexpected dashboard due-today SQL");
}
const day = "2026-12-29";
const nextDay = "2026-12-30";
const client = readFileSync("client/src/pages/AdminLoans.tsx", "utf8");

describe("ADM Vence Hoje wiring", () => {
  it("excludes both kinds of settled cycle without changing the original date or loan scope", () => {
    expect(dueQuery).toContain("WHERE li.dueDate = ?");
    expect(dueQuery).toContain("li.status NOT IN ('pago','pago_juros')");
    expect(dueQuery).toContain("l.status NOT IN ('cancelado','reprovado')");
    expect(dashboard).toContain("const today = getBrazilToday()");
    expect(dashboard).toContain("totalDueToday,");
  });
  it("refreshes the same dashboard used by both cards after confirmed interest or its reversal", () => {
    const start = client.indexOf("const payInterestOnlyMut = trpc.loans.payInterestOnly.useMutation(");
    const stop = client.indexOf("// Estado do modal de pagamento manual", start);
    expect(start).toBeGreaterThan(-1);
    expect(stop).toBeGreaterThan(start);
    expect(client.slice(start, stop)).toContain("utils.loans.getDashboard.invalidate()");
    const reversal = client.split("\n").find(line => line.includes("Cobrança de juros desfeita!"));
    expect(reversal).toContain("utils.loans.getDashboard.invalidate()");
    expect((client.match(/fmt\(data\.totalDueToday \?\? 0\)/g) || []).length).toBe(2);
  });
  it("keeps a rolled principal in the open receivable, not a second historical debt", () => {
    const row: LoanDashboardLedgerRow = {
      loanId: 1, loanStatus: "aguardando_pagamento", loanPrincipal: "500.00",
      loanTotal: "700.00", pixSentAt: "2026-12-01T12:00:00Z", installmentId: 1,
      installmentAmount: "700.00", installmentStatus: "pago_juros", installmentFee: null,
      installmentOriginalAmount: null,
    };
    const result = summarizeLoanDashboard([row, {...row, installmentId: 2, installmentStatus: "pendente"}]);
    expect([result.valorEmAberto, result.capitalAReceber, result.lucroAReceber]).toEqual([700, 500, 200]);
  });
});

// Only a dedicated localhost CI database, never DATABASE_URL or remote data.
// Temporary tables exist solely in this connection and are dropped on close.
const enabled = process.env.LOAN_SETTLEMENT_TEST === "1";
describe.runIf(enabled)("due-today SQL on isolated MySQL", () => {
  let db: Connection;
  beforeAll(async () => {
    db = await createConnection("mysql://loan_ci:loan_ci_only@127.0.0.1:3306/loan_ci");
    await db.execute("CREATE TEMPORARY TABLE loans(id INT PRIMARY KEY, status VARCHAR(32))");
    await db.execute("CREATE TEMPORARY TABLE loanInstallments(id INT PRIMARY KEY, loanId INT NOT NULL, dueDate DATE NOT NULL, amount DECIMAL(12,2) NOT NULL, status VARCHAR(32) NOT NULL, paidAmount DECIMAL(12,2))");
  });
  beforeEach(async () => {
    await db.execute("DELETE FROM loanInstallments");
    await db.execute("DELETE FROM loans");
    await db.execute("INSERT INTO loans VALUES(1,'aprovado'),(2,'aguardando_pagamento'),(3,'cancelado'),(4,'reprovado')");
  });
  afterAll(async () => { if (db) await db.end(); });
  const add = (id: number, loanId: number, date: string, amount: string, status: string, paid: string | null = null) =>
    db.execute("INSERT INTO loanInstallments VALUES(?,?,?,?,?,?)", [id, loanId, date, amount, status, paid]);
  async function total(date = day, query = dueQuery) {
    const [rows] = await db.execute<RowDataPacket[]>(query, [date]);
    return Number(rows[0].totalDueToday);
  }
  async function snapshot() {
    const [rows] = await db.execute<RowDataPacket[]>("SELECT * FROM loanInstallments ORDER BY id");
    return rows;
  }
  it("removes the whole original cycle immediately after interest-only confirmation, not just tomorrow", async () => {
    await add(1, 1, day, "700.00", "pendente");
    await add(2, 2, day, "180.20", "pendente");
    expect(await total()).toBe(880.20);
    await db.beginTransaction();
    await db.execute("UPDATE loanInstallments SET status='pago_juros',paidAmount=200 WHERE id=1");
    await add(3, 1, nextDay, "700.00", "pendente");
    await db.commit();
    const before = await snapshot();
    // The old production predicate reproduces the reported stale amount.
    expect(await total(day, dueQuery.replace("NOT IN ('pago','pago_juros')", "NOT IN ('pago')"))).toBe(880.20);
    expect(await total(day)).toBe(180.20);
    expect(await total(nextDay)).toBe(700);
    expect(await snapshot()).toEqual(before);
    expect(Number(before[0].paidAmount)).toBe(200);
    expect(Number(before[2].amount)).toBe(700);
  });
  it("excludes full payment and historical interest, retains unconfirmed proofs and existing pending scope", async () => {
    await add(1, 1, day, "700.00", "pago_juros", "200.00");
    await add(2, 1, day, "100.00", "pago", "100.00");
    await add(3, 2, day, "80.15", "em_analise");
    await add(4, 2, day, "20.05", "pendente");
    await add(5, 2, day, "10.10", "aguardando_confirmacao");
    await add(6, 2, day, "5.05", "atrasado");
    await add(7, 3, day, "1000.00", "pendente");
    await add(8, 4, day, "2000.00", "pendente");
    await add(9, 2, "2026-12-28", "90.00", "pendente");
    await add(10, 2, nextDay, "60.00", "pendente");
    expect(await total()).toBe(115.35);
    expect(await total(nextDay)).toBe(60);
  });
  it("keeps other collectible installments of the SAME loan, even a successor due today", async () => {
    await add(1, 1, day, "700.00", "pago_juros", "200.00");
    await add(2, 1, day, "30.25", "pendente");
    await add(3, 1, day, "700.00", "pendente");
    expect(await total()).toBe(730.25);
  });
  it("restores today's collectible amount only when a reversal restores the pending cycle", async () => {
    await add(1, 1, day, "700.00", "pago_juros", "200.00");
    await add(2, 1, nextDay, "700.00", "pendente");
    expect(await total()).toBe(0);
    await db.beginTransaction();
    await db.execute("DELETE FROM loanInstallments WHERE id=2");
    await db.execute("UPDATE loanInstallments SET status='pendente',paidAmount=NULL WHERE id=1");
    await db.commit();
    expect(await total()).toBe(700);
    expect(await total(nextDay)).toBe(0);
  });
});
