import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { drizzle } from "drizzle-orm/mysql2";
import { sql } from "drizzle-orm";
import { withLoanPaymentTransaction } from "./paymentSettlement";
import { isSettledLoanInstallment } from "./paymentQuote";

// This suite is intentionally tied to a disposable, local CI database.
// Never read DATABASE_URL or accept a remote host.
const enabled = process.env.LOAN_SETTLEMENT_TEST === "1";
const db = enabled ? drizzle("mysql://loan_ci:loan_ci_only@127.0.0.1:3306/loan_ci") : null;
// Only the literal localhost CI database above is used. Reset this suite's
// fixture schema so another suite cannot leave incompatible mock columns.
const dropFixtures=async()=>{
  await db!.execute(sql`DROP TABLE IF EXISTS loan_ci_receipts, loanInstallments, loans`);
};
describe.runIf(enabled)("loan settlement with real MySQL row locks", () => {
  beforeAll(async () => {
    if (!db) throw new Error("Disposable database unavailable");
    await dropFixtures();
    await db.execute(sql`CREATE TABLE IF NOT EXISTS loans (id INT PRIMARY KEY, status VARCHAR(32), renewals INT NOT NULL DEFAULT 0) ENGINE=InnoDB`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS loanInstallments (id INT AUTO_INCREMENT PRIMARY KEY, loanId INT NOT NULL, status VARCHAR(32), amount DECIMAL(10,2), INDEX(loanId)) ENGINE=InnoDB`);
    await db.execute(sql`CREATE TABLE IF NOT EXISTS loan_ci_receipts (installmentId INT NOT NULL PRIMARY KEY) ENGINE=InnoDB`);
  });
  beforeEach(async () => {
    await db!.execute(sql`DELETE FROM loan_ci_receipts`);
    await db!.execute(sql`DELETE FROM loanInstallments`);
    await db!.execute(sql`DELETE FROM loans`);
    await db!.execute(sql`INSERT INTO loans (id,status) VALUES (1,'aprovado')`);
    await db!.execute(sql`INSERT INTO loanInstallments (id,loanId,status,amount) VALUES (1,1,'pendente',1200),(2,1,'pago',100)`);
  });
  afterAll(async () => { if (db) { try { await dropFixtures(); } finally { await db.$client.end(); } } });
  async function pay(kind: "pago" | "pago_juros", fail = false) {
    return withLoanPaymentTransaction(db, 1, async (tx, { installment }) => {
      if (isSettledLoanInstallment(installment.status)) return false;
      await tx.execute(sql`UPDATE loanInstallments SET status=${kind} WHERE id=1`);
      await tx.execute(sql`INSERT INTO loan_ci_receipts (installmentId) VALUES (1)`);
      if (kind === "pago_juros") {
        await tx.execute(sql`INSERT INTO loanInstallments (loanId,status,amount) VALUES (1,'pendente',1200)`);
        await tx.execute(sql`UPDATE loans SET renewals=renewals+1 WHERE id=1`);
      }
      if (fail) throw new Error("simulated failure");
      return true;
    });
  }
  async function snapshot() {
    const [rows] = await db!.execute(sql`SELECT id,status FROM loanInstallments ORDER BY id`);
    const [receipts] = await db!.execute(sql`SELECT COUNT(*) AS n FROM loan_ci_receipts`);
    const [loans] = await db!.execute(sql`SELECT renewals FROM loans WHERE id=1`);
    return { rows: rows as any[], receipts: Number((receipts as any[])[0].n), renewals: Number((loans as any[])[0].renewals) };
  }
  it("allows only one integral settlement across concurrent requests", async () => {
    expect((await Promise.all([pay("pago"),pay("pago")])).filter(Boolean)).toHaveLength(1);
    const state = await snapshot();
    expect(state.receipts).toBe(1);
    expect(state.rows.map(r => r.status)).toEqual(["pago","pago"]);
    expect(state.renewals).toBe(0);
  });
  it("allows only one rollover when concurrent requests pay interest", async () => {
    expect((await Promise.all([pay("pago_juros"),pay("pago_juros")])).filter(Boolean)).toHaveLength(1);
    const state = await snapshot();
    expect(state.receipts).toBe(1);
    expect(state.renewals).toBe(1);
    expect(state.rows.map(r => r.status)).toEqual(["pago_juros","pago","pendente"]);
  });
  it("does not allow simultaneous full and interest-only settlement", async () => {
    expect((await Promise.all([pay("pago"),pay("pago_juros")])).filter(Boolean)).toHaveLength(1);
    const state = await snapshot();
    expect(state.receipts).toBe(1);
    expect(state.rows[1].status).toBe("pago");
    expect(state.rows.length).toBe(2+state.renewals);
  });
  it("rolls back every financial write if the operation fails", async () => {
    await expect(pay("pago_juros", true)).rejects.toThrow("simulated failure");
    const state = await snapshot();
    expect(state.receipts).toBe(0);
    expect(state.renewals).toBe(0);
    expect(state.rows.map(r => r.status)).toEqual(["pendente","pago"]);
    expect(await pay("pago_juros")).toBe(true);
  });
});
