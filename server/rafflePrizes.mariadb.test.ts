import { beforeAll, beforeEach, afterAll, describe, it, expect, vi } from "vitest";
import { createPool, type Pool, type RowDataPacket } from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";

const { getDbMock } = vi.hoisted(() => ({ getDbMock: vi.fn() }));
vi.mock("./db", () => ({ getDb: getDbMock, getSetting: vi.fn(async () => null) }));
import { ensureRaffleAutomationInfrastructure, performRaffleDraw, updateRafflePrizeStatus } from "./raffleAutomation";
import { readPrizeWinners } from "../shared/rafflePrizes";

const url = process.env.RAFFLE_TEST_DATABASE_URL;
describe.skipIf(!url)("sorteios com vários prêmios em MariaDB isolado", () => {
  let pool: Pool;
  beforeAll(async () => {
    const target = new URL(url!);
    if (target.protocol !== "mysql:" || !["127.0.0.1", "localhost"].includes(target.hostname) || target.pathname !== "/raffle_ci") {
      throw new Error("A integração só pode usar MariaDB local e descartável raffle_ci.");
    }
    vi.stubEnv("SMTP_PASS", "");
    vi.stubEnv("ZOHO_EMAIL_PASSWORD", "");
    pool = createPool(url!);
    getDbMock.mockResolvedValue(drizzle(pool));
    await pool.query(`CREATE TABLE IF NOT EXISTS raffles (
      id INT PRIMARY KEY AUTO_INCREMENT, title VARCHAR(256) NOT NULL, description TEXT NULL,
      status ENUM('open','closed','drawn') NOT NULL DEFAULT 'open',
      maxNumbersPerPerson INT NOT NULL DEFAULT 1,
      winnerNumber INT NULL, winnerName VARCHAR(128) NULL, winnerPhone VARCHAR(32) NULL,
      winnerProfilePhotoUrl TEXT NULL, drawnAt TIMESTAMP NULL, createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB`);
    await pool.query(`CREATE TABLE IF NOT EXISTS raffleEntries (
      id INT PRIMARY KEY AUTO_INCREMENT, raffleId INT NOT NULL, number INT NOT NULL,
      customerName VARCHAR(128) NOT NULL, customerPhone VARCHAR(32) NOT NULL,
      paymentStatus ENUM('pending','paid') DEFAULT 'pending',
      createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP, INDEX idx_raffle (raffleId)
    ) ENGINE=InnoDB`);
    await pool.query(`CREATE TABLE IF NOT EXISTS customers (
      id INT PRIMARY KEY AUTO_INCREMENT, phone VARCHAR(32), email VARCHAR(320), profilePhotoUrl TEXT
    ) ENGINE=InnoDB`);
    await ensureRaffleAutomationInfrastructure();
  }, 30000);

  beforeEach(async () => {
    await pool.query("DELETE FROM raffleEntries");
    await pool.query("DELETE FROM raffles");
    await pool.query("DELETE FROM customers");
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await pool?.end();
  });

  async function createFixture(prizes: string[] | null, paid: number, pending: number, automatic = false) {
    const [result] = await pool.execute("INSERT INTO raffles (title, prizeDescriptionsJson, drawMode, scheduledDrawAt, drawEligibility, autoDrawState) VALUES (?, ?, ?, ?, 'paid', ?)", [
      "Sorteio fictício", prizes ? JSON.stringify(prizes) : null, automatic ? "automatic" : "manual",
      automatic ? new Date(Date.now() - 60000) : null, automatic ? "scheduled" : "idle",
    ]);
    const id = (result as { insertId: number }).insertId;
    for (let n = 1; n <= paid + pending; n++) {
      await pool.execute("INSERT INTO raffleEntries (raffleId, number, customerName, customerPhone, paymentStatus) VALUES (?, ?, ?, ?, ?)",
        [id, n, "Participante fictício " + n, "000000000" + String(n).padStart(2, "0"), n <= paid ? "paid" : "pending"]);
    }
    return id;
  }
  async function load(id: number) {
    const [rows] = await pool.execute<RowDataPacket[]>("SELECT * FROM raffles WHERE id = ?", [id]);
    return rows[0];
  }

  it("grava três resultados únicos e não sorteia novamente em chamadas concorrentes", async () => {
    const id = await createFixture(["A", "B", "C"], 5, 0);
    const results = await Promise.all([performRaffleDraw(id, "manual"), performRaffleDraw(id, "manual")]);
    expect(results.every(result => result.success)).toBe(true);
    const first = results[0].winners!;
    expect(first.map(w => w.description)).toEqual(["A", "B", "C"]);
    expect(new Set(first.map(w => w.number)).size).toBe(3);
    expect(results[1].winners).toEqual(first);
    const saved = await load(id);
    expect(saved.status).toBe("drawn");
    expect(Number(saved.winnerNumber)).toBe(first[0].number);
    expect(readPrizeWinners(saved)).toEqual(first);
  });

  it("mantém elegibilidade do automático e não finaliza com números pagos insuficientes", async () => {
    const id = await createFixture(["A", "B", "C"], 2, 3, true);
    const result = await performRaffleDraw(id, "automatic");
    expect(result.success).toBe(false);
    const saved = await load(id);
    expect(saved.status).toBe("open");
    expect(saved.autoDrawState).toBe("failed");
    expect(saved.prizeWinnersJson).toBeNull();
  });

  it("seleciona apenas números pagos no automático quando essa regra está configurada", async () => {
    const id = await createFixture(["A", "B", "C"], 3, 4, true);
    const result = await performRaffleDraw(id, "automatic");
    expect(result.success).toBe(true);
    expect(result.winners!.map(w => w.number).sort((a,b) => a-b)).toEqual([1,2,3]);
  });

  it("status de pagamento do segundo prêmio não altera o primeiro", async () => {
    const id = await createFixture(["A", "B", "C"], 3, 0);
    expect((await performRaffleDraw(id, "manual")).success).toBe(true);
    await updateRafflePrizeStatus(id, "pix_requested", 2);
    await updateRafflePrizeStatus(id, "paid", 2);
    let saved = await load(id);
    expect(saved.prizeStatus).toBe("awaiting_contact");
    expect(readPrizeWinners(saved).map(w => w.status)).toEqual(["awaiting_contact", "paid", "awaiting_contact"]);
    await updateRafflePrizeStatus(id, "paid", 1);
    saved = await load(id);
    expect(saved.prizeStatus).toBe("paid");
    expect(readPrizeWinners(saved).map(w => w.status)).toEqual(["paid", "paid", "awaiting_contact"]);
  });

  it("preserva sorteios legados de prêmio único", async () => {
    const id = await createFixture(null, 1, 0);
    const result = await performRaffleDraw(id, "manual");
    expect(result.success).toBe(true);
    expect(result.winners).toHaveLength(1);
    expect((await load(id)).winnerNumber).toBe(1);
  });
});
