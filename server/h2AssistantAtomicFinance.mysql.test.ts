import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createPool, type Pool } from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { executeAtomicFinanceAction, cancelAtomicFinanceAction } from "./h2-assistant/atomic-finance";
import { requireInnoDBTables, upsertSpreadsheetGoalInTransaction, upsertSpreadsheetGoal } from "./spreadsheet-goal-store";
import { getDb } from "./db";
import { restoreSpreadsheetClientBackup } from "./spreadsheetClientBackup";

// Exercise the real restore entry point without access to the application database.
vi.mock("./db", () => ({ getDb: vi.fn() }));

const fixtureUrl = "mysql://root:isolated-h2-driver@127.0.0.1:3306/h2_driver_atomic_test";
let pool: Pool;
let db: any;
let sequence = 0;
const client = { id: 101, name: null, phone: null, cpf: null };
const ctx = (userId = 101, executor = db) => ({ db: executor, userId, client: { ...client, id: userId } });
async function sql(statement: string, args: any[] = []) { return (await pool.execute(statement, args))[0] as any; }
async function action(kind: "earning" | "expense" | "goal", data: any, options: { userId?: number; status?: string; expired?: boolean } = {}) {
  const key = "synthetic-" + ++sequence;
  const result = await sql("INSERT INTO h2AssistantActions (userId, actionType, toolName, status, summary, payloadJson, idempotencyKey, expiresAt) VALUES (?,?,?,?,?,?,?,?)",
    [options.userId ?? 101, "CREATE_" + kind.toUpperCase(), "test", options.status ?? "PENDENTE", "synthetic", JSON.stringify({ kind, data }), key, new Date(Date.now() + (options.expired ? -60000 : 600000))]);
  return Number(result.insertId);
}
const earning = (amount: number) => ({ date: "2026-12-27", field: "uber", amount });
const expense = (amount: number) => ({ date: "2026-12-27", field: "fuel", amount });
async function state(id: number) { return (await sql("SELECT status FROM h2AssistantActions WHERE id=?", [id]))[0].status; }
async function count(table: "spreadsheetEarnings" | "spreadsheetExpenses" | "spreadsheetGoals", userId = 101) { return Number((await sql("SELECT COUNT(*) AS n FROM " + table + " WHERE userId=?", [userId]))[0].n); }

describe.skipIf(!process.env.H2_DRIVER_ATOMIC_DB_URL)("H2 Driver: actual MySQL transaction with disposable synthetic data", () => {
  beforeAll(async () => {
    if (process.env.H2_DRIVER_ATOMIC_DB_URL !== fixtureUrl) throw Error("Disposable fixture database required");
    pool = createPool({ host: "127.0.0.1", port: 3306, user: "root", password: "isolated-h2-driver", database: "h2_driver_atomic_test", timezone: "Z", connectionLimit: 10 });
    db = drizzle(pool);
    vi.mocked(getDb).mockResolvedValue(db);
    await sql("CREATE TABLE spreadsheetClients (id INT PRIMARY KEY) ENGINE=InnoDB");
    await sql("INSERT INTO spreadsheetClients VALUES (101),(202)");
    await sql("CREATE TABLE spreadsheetEarnings (id INT AUTO_INCREMENT PRIMARY KEY, userId INT NOT NULL, date VARCHAR(10) NOT NULL, uber DECIMAL(10,2) DEFAULT 0, ninetynine DECIMAL(10,2) DEFAULT 0, indrive DECIMAL(10,2) DEFAULT 0, particular DECIMAL(10,2) DEFAULT 0, deliveries DECIMAL(10,2) DEFAULT 0, tips DECIMAL(10,2) DEFAULT 0, otherEarnings DECIMAL(10,2) DEFAULT 0, createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP, updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP) ENGINE=InnoDB");
    await sql("CREATE TABLE spreadsheetExpenses (id INT AUTO_INCREMENT PRIMARY KEY, userId INT NOT NULL, date VARCHAR(10) NOT NULL, fuel DECIMAL(10,2) DEFAULT 0, carRental DECIMAL(10,2) DEFAULT 0, maintenance DECIMAL(10,2) DEFAULT 0, oilChange DECIMAL(10,2) DEFAULT 0, washing DECIMAL(10,2) DEFAULT 0, insurance DECIMAL(10,2) DEFAULT 0, internetPhone DECIMAL(10,2) DEFAULT 0, food DECIMAL(10,2) DEFAULT 0, parking DECIMAL(10,2) DEFAULT 0, tolls DECIMAL(10,2) DEFAULT 0, financing DECIMAL(10,2) DEFAULT 0, fines DECIMAL(10,2) DEFAULT 0, accessories DECIMAL(10,2) DEFAULT 0, otherExpenses DECIMAL(10,2) DEFAULT 0, createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP, updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP) ENGINE=InnoDB");
    await sql("CREATE TABLE spreadsheetOperational (id INT AUTO_INCREMENT PRIMARY KEY, userId INT NOT NULL, date VARCHAR(10) NOT NULL, kmInitial DECIMAL(10,2) DEFAULT 0, kmFinal DECIMAL(10,2) DEFAULT 0, timeInitial VARCHAR(5), timeFinal VARCHAR(5), rideCount INT DEFAULT 0, ridesUber INT DEFAULT 0, rides99 INT DEFAULT 0, ridesIndrive INT DEFAULT 0, ridesParticular INT DEFAULT 0, ridesDeliveries INT DEFAULT 0, createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP, updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP) ENGINE=InnoDB");
    await sql("CREATE TABLE spreadsheetVehicleConfig (id INT AUTO_INCREMENT PRIMARY KEY, userId INT NOT NULL UNIQUE, vehicleName VARCHAR(100), kmPerLiter DECIMAL(8,2), fuelPricePerLiter DECIMAL(8,2), tankCapacityLiters DECIMAL(8,2), minRatePerKm DECIMAL(8,2), minRatePerMin DECIMAL(8,2), createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP, updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP) ENGINE=InnoDB");
    await sql("CREATE TABLE spreadsheetGoals (id INT AUTO_INCREMENT PRIMARY KEY, userId INT NOT NULL, month VARCHAR(7) NOT NULL, dailyGoal DECIMAL(10,2), weeklyGoal DECIMAL(10,2), monthlyGoal DECIMAL(10,2), createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP, updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP) ENGINE=InnoDB");
    await sql("CREATE TABLE h2AssistantActions (id INT AUTO_INCREMENT PRIMARY KEY, userId INT NOT NULL, conversationId INT NULL, actionType VARCHAR(40) NOT NULL, toolName VARCHAR(96) NOT NULL, riskLevel VARCHAR(24) DEFAULT 'NORMAL', status VARCHAR(24) NOT NULL, summary TEXT NOT NULL, payloadJson TEXT NOT NULL, resultJson TEXT NULL, idempotencyKey VARCHAR(96) NOT NULL UNIQUE, expiresAt TIMESTAMP NOT NULL, confirmedAt TIMESTAMP NULL, completedAt TIMESTAMP NULL, cancelledAt TIMESTAMP NULL, createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP, updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP) ENGINE=InnoDB");
    await sql("CREATE TABLE h2AssistantAudit (id INT AUTO_INCREMENT PRIMARY KEY, userId INT NOT NULL, conversationId INT NULL, actionId INT NULL, eventType VARCHAR(64) NOT NULL, toolName VARCHAR(96), correlationId VARCHAR(96) NOT NULL, detailJson TEXT, createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB");
  }, 60000);
  afterAll(async () => { await pool?.end(); });

  it("commits one earning and its audit even with 50 concurrent confirmations", async () => {
    const id = await action("earning", earning(80.01));
    const before = await count("spreadsheetEarnings");
    const outcomes = await Promise.all(Array.from({ length: 50 }, () => executeAtomicFinanceAction(ctx(), id)));
    expect(outcomes.filter(r => !r.alreadyCompleted)).toHaveLength(1);
    expect(outcomes.every(r => r.status === "CONCLUIDA")).toBe(true);
    expect(await count("spreadsheetEarnings")).toBe(before + 1);
    expect(await state(id)).toBe("CONCLUIDA");
    expect((await sql("SELECT uber FROM spreadsheetEarnings ORDER BY id DESC LIMIT 1"))[0].uber).toBe("80.01");
    expect(Number((await sql("SELECT COUNT(*) AS n FROM h2AssistantAudit WHERE actionId=?", [id]))[0].n)).toBe(1);
  }, 30000);

  it("preserves distinct legitimate expenses on the same date and category", async () => {
    const a = await action("expense", expense(7)), b = await action("expense", expense(10));
    await executeAtomicFinanceAction(ctx(), a); await executeAtomicFinanceAction(ctx(), b);
    await executeAtomicFinanceAction(ctx(), b);
    expect(await count("spreadsheetExpenses")).toBe(2);
    expect((await sql("SELECT SUM(fuel) AS total FROM spreadsheetExpenses WHERE userId=101"))[0].total).toBe("17.00");
  });

  it("rolls back expense, state and audit together when audit fails, then safely retries the same preview", async () => {
    const id = await action("expense", expense(13.37));
    const before = await count("spreadsheetExpenses");
    await pool.query("CREATE TRIGGER synthetic_audit_failure BEFORE INSERT ON h2AssistantAudit FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='fixture audit failure'");
    try { await expect(executeAtomicFinanceAction(ctx(), id)).rejects.toThrow("mesma prévia"); }
    finally { await pool.query("DROP TRIGGER synthetic_audit_failure"); }
    expect(await count("spreadsheetExpenses")).toBe(before);
    expect(await state(id)).toBe("PENDENTE");
    await executeAtomicFinanceAction(ctx(), id);
    expect(await count("spreadsheetExpenses")).toBe(before + 1);
    expect(await state(id)).toBe("CONCLUIDA");
  });

  it("recovers the persisted completion when the response after real COMMIT is lost", async () => {
    const id = await action("earning", earning(25));
    const before = await count("spreadsheetEarnings");
    const wrapper = { select: db.select.bind(db), transaction: async (fn: any, config: any) => { await db.transaction(fn, config); throw Error("fixture lost response"); } };
    const result = await executeAtomicFinanceAction(ctx(101, wrapper), id);
    expect(result.alreadyCompleted).toBe(true);
    expect(await count("spreadsheetEarnings")).toBe(before + 1);
    await executeAtomicFinanceAction(ctx(), id);
    expect(await count("spreadsheetEarnings")).toBe(before + 1);
  });

  it("rejects foreign, expired, cancelled and legacy uncertain actions without new records", async () => {
    const before = await count("spreadsheetEarnings");
    const foreign = await action("earning", earning(2), { userId: 202 });
    await expect(executeAtomicFinanceAction(ctx(), foreign)).rejects.toThrow("não encontrada");
    const expired = await action("earning", earning(2), { expired: true });
    await expect(executeAtomicFinanceAction(ctx(), expired)).rejects.toThrow("expirou");
    expect(await state(expired)).toBe("EXPIRADA");
    for (const status of ["CANCELADA", "PROCESSANDO", "FALHOU"]) {
      const id = await action("earning", earning(2), { status });
      await expect(executeAtomicFinanceAction(ctx(), id)).rejects.toThrow("não pode ser confirmada");
      expect(await state(id)).toBe(status);
    }
    expect(await count("spreadsheetEarnings")).toBe(before);
    expect(await count("spreadsheetEarnings", 202)).toBe(0);
  });

  it("rejects invalid date, category and sub-cent values without changing the preview", async () => {
    const before = await count("spreadsheetExpenses");
    for (const data of [{ ...expense(1), date: "2026-02-30" }, { ...expense(1), field: "userId" }, expense(0.001)]) {
      const id = await action("expense", data);
      await expect(executeAtomicFinanceAction(ctx(), id)).rejects.toThrow("inválid");
      expect(await state(id)).toBe("PENDENTE");
    }
    expect(await count("spreadsheetExpenses")).toBe(before);
  });

  it("updates goals with one confirmed row for the same month", async () => {
    const a = await action("goal", { month: "2026-12", dailyGoal: 0, weeklyGoal: 0, monthlyGoal: 1000 });
    const b = await action("goal", { month: "2026-12", dailyGoal: 0, weeklyGoal: 0, monthlyGoal: 1500 });
    await executeAtomicFinanceAction(ctx(), a);
    await executeAtomicFinanceAction(ctx(), b);
    expect(await count("spreadsheetGoals")).toBe(1);
    expect((await sql("SELECT monthlyGoal FROM spreadsheetGoals WHERE userId=101"))[0].monthlyGoal).toBe("1500.00");
  });

  it("serializes simultaneous confirmation and cancellation without inconsistent audit or records", async () => {
    for (let i = 0; i < 12; i++) {
      const id = await action("earning", earning(3.21));
      const before = await count("spreadsheetEarnings");
      const operations = i % 2 === 0
        ? [executeAtomicFinanceAction(ctx(), id), cancelAtomicFinanceAction(ctx(), id)]
        : [cancelAtomicFinanceAction(ctx(), id), executeAtomicFinanceAction(ctx(), id)];
      const outcomes = await Promise.allSettled(operations);
      expect(outcomes.filter(r => r.status === "fulfilled")).toHaveLength(1);
      const final = await state(id);
      expect(["CANCELADA", "CONCLUIDA"]).toContain(final);
      expect(await count("spreadsheetEarnings")).toBe(before + (final === "CONCLUIDA" ? 1 : 0));
      const audit = await sql("SELECT eventType FROM h2AssistantAudit WHERE actionId=?", [id]);
      expect(audit).toEqual([{ eventType: final === "CONCLUIDA" ? "ACAO_CONCLUIDA" : "PREVIA_CANCELADA" }]);
    }
  }, 30000);

  it("rolls back cancellation when its audit fails and allows a safe retry", async () => {
    const id = await action("expense", expense(4.12));
    await pool.query("CREATE TRIGGER synthetic_cancel_failure BEFORE INSERT ON h2AssistantAudit FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='fixture audit failure'");
    try {
      await expect(cancelAtomicFinanceAction(ctx(), id)).rejects.toThrow("mesma prévia");
    } finally { await pool.query("DROP TRIGGER synthetic_cancel_failure"); }
    expect(await state(id)).toBe("PENDENTE");
    await cancelAtomicFinanceAction(ctx(), id);
    await cancelAtomicFinanceAction(ctx(), id);
    expect(await state(id)).toBe("CANCELADA");
    expect((await sql("SELECT eventType FROM h2AssistantAudit WHERE actionId=?", [id]))).toEqual([{ eventType: "PREVIA_CANCELADA" }]);
  });

  it("serializes manual and assistant goal creation for the same new month", async () => {
    const input = { month: "2027-01", dailyGoal: 0, weeklyGoal: 0, monthlyGoal: 1200 };
    const id = await action("goal", input);
    await Promise.all([
      executeAtomicFinanceAction(ctx(), id),
      upsertSpreadsheetGoal(db, { userId: 101, month: input.month, dailyGoal: "0.00", weeklyGoal: "0.00", monthlyGoal: "1300.00" }),
    ]);
    const records = await sql("SELECT monthlyGoal FROM spreadsheetGoals WHERE userId=101 AND month=?", [input.month]);
    expect(records).toHaveLength(1);
    expect(["1200.00", "1300.00"]).toContain(records[0].monthlyGoal);
    expect(await state(id)).toBe("CONCLUIDA");
  });

  it("refuses a write to nontransactional storage without changing the preview", async () => {
    const id = await action("expense", expense(8.08));
    const before = await count("spreadsheetExpenses");
    await pool.query("ALTER TABLE spreadsheetExpenses ENGINE=MyISAM");
    try {
      await expect(executeAtomicFinanceAction(ctx(), id)).rejects.toThrow("gravação transacional segura");
      expect(await state(id)).toBe("PENDENTE");
      expect(await count("spreadsheetExpenses")).toBe(before);
      expect(await sql("SELECT eventType FROM h2AssistantAudit WHERE actionId=?", [id])).toEqual([]);
    } finally { await pool.query("ALTER TABLE spreadsheetExpenses ENGINE=InnoDB"); }
  });

  it("allows another account to create and update goals while the first account holds an uncommitted goal, without a user/month index", async () => {
    const index = await sql("SHOW INDEX FROM spreadsheetGoals");
    expect(index.map((row: any) => row.Key_name)).toEqual(["PRIMARY"]);
    const row = (userId: number, month: string, monthlyGoal: string) => ({
      userId, month, dailyGoal: "0.00", weeklyGoal: "0.00", monthlyGoal,
    });
    await upsertSpreadsheetGoal(db, row(202, "2027-02", "900.00"));
    // Hold an actual transaction open; another account must finish before we release it.
    let signalReady!: () => void;
    let release!: () => void;
    const ready = new Promise<void>(resolve => { signalReady = resolve; });
    const gate = new Promise<void>(resolve => { release = resolve; });
    const held = db.transaction(async (tx: any) => {
      await requireInnoDBTables(tx, ["spreadsheetClients", "spreadsheetGoals"]);
      await upsertSpreadsheetGoalInTransaction(tx, row(101, "2027-02", "1100.00"));
      signalReady();
      await gate;
    }, { isolationLevel: "read committed" });
    let timer: ReturnType<typeof setTimeout> | undefined;
    let other: Promise<unknown> | undefined;
    try {
      await Promise.race([ready, held.then(() => { throw Error("Held transaction ended before gate"); })]);
      const id = await action("goal", { month: "2027-02", dailyGoal: 0, weeklyGoal: 0, monthlyGoal: 1400 }, { userId: 202 });
      other = Promise.all([
        executeAtomicFinanceAction(ctx(202), id),
        upsertSpreadsheetGoal(db, row(202, "2027-03", "1500.00")),
      ]);
      await Promise.race([
        other,
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Error("An independent account was blocked by an unrelated goal transaction")), 3000); }),
      ]);
      expect(await state(id)).toBe("CONCLUIDA");
    } finally {
      if (timer) clearTimeout(timer);
      release();
      await Promise.allSettled([held, ...(other ? [other] : [])]);
    }
    const records = await sql("SELECT userId,month,monthlyGoal FROM spreadsheetGoals WHERE month IN ('2027-02','2027-03') ORDER BY userId,month");
    expect(records).toEqual([
      { userId: 101, month: "2027-02", monthlyGoal: "1100.00" },
      { userId: 202, month: "2027-02", monthlyGoal: "1400.00" },
      { userId: 202, month: "2027-03", monthlyGoal: "1500.00" },
    ]);
  }, 15000);

  it.each([false, true])("revalidates deleted goals before confirming (remaining legacy row: %s)", async (keepLegacyRow) => {
    const month = keepLegacyRow ? "2027-05" : "2027-04";
    const initial = { userId: 101, month, dailyGoal: "0.00", weeklyGoal: "0.00", monthlyGoal: "700.00" };
    await upsertSpreadsheetGoal(db, initial);
    const first = (await sql("SELECT id FROM spreadsheetGoals WHERE userId=? AND month=?", [101, month]))[0].id;
    if (keepLegacyRow) await sql("INSERT INTO spreadsheetGoals (userId,month,dailyGoal,weeklyGoal,monthlyGoal) VALUES (101,?,0,0,800)", [month]);
    const id = await action("goal", { month, dailyGoal: 0, weeklyGoal: 0, monthlyGoal: 1600 });
    // Commit deletion only after the separate confirmation is genuinely waiting on the PK.
    // Under READ COMMITTED the earlier plain SELECT still sees the last committed row.
    const conn = await pool.getConnection();
    let confirmation: Promise<any> | undefined;
    let committed = false;
    try {
      await conn.beginTransaction();
      await conn.execute("DELETE FROM spreadsheetGoals WHERE id=?", [first]);
      confirmation = executeAtomicFinanceAction(ctx(), id);
      // Attach a handler immediately: cleanup will still await and assert the original promise.
      confirmation.catch(() => {});
      const deadline = Date.now() + 5000;
      let waiting = false;
      while (Date.now() < deadline) {
        const locks = await sql("SELECT COUNT(*) AS n FROM performance_schema.data_locks WHERE OBJECT_SCHEMA=DATABASE() AND OBJECT_NAME='spreadsheetGoals' AND INDEX_NAME='PRIMARY' AND LOCK_STATUS='WAITING'");
        if (Number(locks[0].n) > 0) { waiting = true; break; }
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      expect(waiting).toBe(true);
      await conn.commit();
      committed = true;
      const result = await confirmation;
      expect(result.status).toBe("CONCLUIDA");
      expect(await state(id)).toBe("CONCLUIDA");
      const records = await sql("SELECT id,monthlyGoal FROM spreadsheetGoals WHERE userId=? AND month=?", [101, month]);
      expect(records).toHaveLength(1);
      expect(records[0].id).not.toBe(first);
      expect(records[0].monthlyGoal).toBe("1600.00");
      expect(await sql("SELECT eventType FROM h2AssistantAudit WHERE actionId=?", [id])).toEqual([{ eventType: "ACAO_CONCLUIDA" }]);
    } finally {
      if (!committed) await conn.rollback();
      conn.release();
      if (confirmation) await Promise.allSettled([confirmation]);
    }
  }, 15000);

  it("serializes real backup replacement before a concurrent assistant confirmation, with no duplicate month", async () => {
    // Only synthetic account 101 is restored. Account 202 must remain unchanged.
    const month = "2027-06";
    const oldGoal = { userId: 101, month, dailyGoal: "0.00", weeklyGoal: "0.00", monthlyGoal: "900.00" };
    await upsertSpreadsheetGoal(db, oldGoal);
    await upsertSpreadsheetGoal(db, { ...oldGoal, userId: 202, monthlyGoal: "777.00" });
    const payload = JSON.stringify({ format: "h2-spreadsheet-backup", version: 1, data: {
      earnings: [{ date: "2027-06-01", uber: "12.34" }],
      expenses: [{ date: "2027-06-01", fuel: "3.21" }],
      operational: [{ date: "2027-06-01", rideCount: 1 }],
      goals: [{ month, monthlyGoal: "1100.00" }],
      vehicleConfig: { vehicleName: "Synthetic", kmPerLiter: "10" },
    } });
    const actionId = await action("goal", { month, dailyGoal: 0, weeklyGoal: 0, monthlyGoal: 1700 });
    let signalReady!: () => void;
    let release!: () => void;
    const ready = new Promise<void>(resolve => { signalReady = resolve; });
    const gate = new Promise<void>(resolve => { release = resolve; });
    // Pause the genuine restore immediately before COMMIT, retaining its real locks.
    vi.mocked(getDb).mockResolvedValueOnce({
      transaction: (fn: any, config: any) => db.transaction(async (tx: any) => {
        const result = await fn(tx);
        signalReady();
        await gate;
        return result;
      }, config),
    } as any);
    const restore = restoreSpreadsheetClientBackup(101, payload);
    let confirmation: Promise<any> | undefined;
    try {
      await Promise.race([ready, restore.then(() => { throw Error("Restore committed before gate"); })]);
      confirmation = executeAtomicFinanceAction(ctx(), actionId);
      confirmation.catch(() => {});
      // The actual blocked record must be the account, not a stale goal ID.
      const deadline = Date.now() + 5000;
      let waiting = false;
      while (Date.now() < deadline) {
        const locks = await sql("SELECT COUNT(*) AS n FROM performance_schema.data_locks WHERE OBJECT_SCHEMA=DATABASE() AND OBJECT_NAME='spreadsheetClients' AND INDEX_NAME='PRIMARY' AND LOCK_STATUS='WAITING'");
        if (Number(locks[0].n) > 0) { waiting = true; break; }
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      expect(waiting).toBe(true);
      release();
      const restored = await restore;
      expect(restored.restored).toEqual({ earnings: 1, expenses: 1, operational: 1, goals: 1, vehicleConfig: 1 });
      expect((await confirmation).status).toBe("CONCLUIDA");
      expect(await state(actionId)).toBe("CONCLUIDA");
      expect(await sql("SELECT userId,monthlyGoal FROM spreadsheetGoals WHERE month=? ORDER BY userId", [month])).toEqual([
        { userId: 101, monthlyGoal: "1700.00" }, { userId: 202, monthlyGoal: "777.00" },
      ]);
      expect(await sql("SELECT uber FROM spreadsheetEarnings WHERE userId=101")).toEqual([{ uber: "12.34" }]);
      expect(await sql("SELECT fuel FROM spreadsheetExpenses WHERE userId=101")).toEqual([{ fuel: "3.21" }]);
      expect(await sql("SELECT eventType FROM h2AssistantAudit WHERE actionId=?", [actionId])).toEqual([{ eventType: "ACAO_CONCLUIDA" }]);
    } finally {
      release();
      await Promise.allSettled([restore, ...(confirmation ? [confirmation] : [])]);
    }
  }, 15000);
});
