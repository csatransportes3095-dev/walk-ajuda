import { beforeAll, beforeEach, afterAll, describe, it, expect, vi } from "vitest";
import { createPool, type Pool, type RowDataPacket } from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";

const { getDbMock } = vi.hoisted(() => ({ getDbMock: vi.fn() }));
vi.mock("./db", () => ({ getDb: getDbMock, getSetting: vi.fn(async () => null) }));
import { ensureRaffleAutomationInfrastructure, performRaffleDraw, updateRafflePrizeStatus } from "./raffleAutomation";
import { readPrizeWinners } from "../shared/rafflePrizes";
vi.mock("./customerSession", () => ({ requireCustomerSession: vi.fn(async () => ({phone: "5511000000000"})) }));
import { submitRafflePaymentProof, updateManualRaffleEntryPayment, releaseRaffleEntrySafely, reviewManualRaffleProof, listManualRaffleProofReviews, listRaffleProofReplacementIds } from "./rafflePayments";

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
    await pool.query("DELETE FROM raffleManualProofReviewHistory");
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

  it("vincula um comprovante a dez números e confirma o grupo inteiro no MariaDB real", async () => {
    const id = await createFixture(["A"], 0, 0);
    await pool.execute("UPDATE raffles SET pricePerNumberCents=1200, paymentMethod='manual', maxNumbersPerPerson=10 WHERE id=?", [id]);
    const gid = "01234567-89ab-4cde-8fab-0123456789ab";
    for (let n=1; n<=10; n++) {
      await pool.execute("INSERT INTO raffleEntries (raffleId, number, customerName, customerPhone, paymentAmountCents, manualPaymentGroupId) VALUES (?, ?, 'Cliente ficticio', '5511000000000', 1200, ?)", [id,n,gid]);
    }
    const [rows] = await pool.execute<RowDataPacket[]>("SELECT id FROM raffleEntries WHERE raffleId=? ORDER BY number", [id]);
    const entryId = Number(rows[0].id);
    await expect(updateManualRaffleEntryPayment(entryId,"paid",gid)).rejects.toMatchObject({code:"CONFLICT"});
    await expect(releaseRaffleEntrySafely(id,entryId)).resolves.toEqual({status:"release_failed"});
    await submitRafflePaymentProof({entryId,cpToken:"c".repeat(32),phone:"11000000000",fileKey:"order-docs/5511000000000-raffle-proof-abcd1234.jpg",mimeType:"image/jpeg",manualGroupId:gid});
    await expect(releaseRaffleEntrySafely(id,entryId,gid)).resolves.toEqual({status:"payment_proof_pending"});
    await expect(updateManualRaffleEntryPayment(entryId,"paid")).rejects.toMatchObject({code:"CONFLICT"});
    await updateManualRaffleEntryPayment(entryId,"paid",gid);
    const [saved] = await pool.execute<RowDataPacket[]>("SELECT paymentStatus, paymentProofUrl, paymentAmountCents FROM raffleEntries WHERE raffleId=?", [id]);
    expect(saved).toHaveLength(10);
    expect(saved.every(row=>row.paymentStatus==="paid" && row.paymentProofUrl)).toBe(true);
    expect(new Set(saved.map(row=>row.paymentProofUrl)).size).toBe(1);
    expect(saved.reduce((sum,row)=>sum+Number(row.paymentAmountCents),0)).toBe(12000);
  });

  it("recusa o comprovante individual, mantém a reserva, permite reenvio e preserva o histórico", async () => {
    const id = await createFixture(["A"], 0, 0);
    await pool.execute("UPDATE raffles SET pricePerNumberCents=1200 WHERE id=?", [id]);
    await pool.execute("INSERT INTO raffleEntries (raffleId, number, customerName, customerPhone, paymentAmountCents) VALUES (?,71,'Cliente ficticio','5511000000000',1200)", [id]);
    const [rows] = await pool.execute<RowDataPacket[]>("SELECT id FROM raffleEntries WHERE raffleId=?", [id]);
    const entryId = Number(rows[0].id);
    const proof = {entryId, cpToken:"c".repeat(32), phone:"11000000000", fileKey:"order-docs/5511000000000-raffle-proof-abcd1234.jpg", mimeType:"image/jpeg"};
    await submitRafflePaymentProof(proof);
    const [original] = await pool.execute<RowDataPacket[]>("SELECT paymentProofUrl FROM raffleEntries WHERE id=?", [entryId]);
    const oldUrl = String(original[0].paymentProofUrl);
    const review = {raffleId:id, entryId, entryIds:[entryId], expectedProofUrl:oldUrl, expectedProofMimeType:"image/jpeg",
      action:"request_new" as const, reason:"Não localizado no extrato", bankChecked:true};
    await expect(reviewManualRaffleProof({...review, bankChecked:false}, "admin-ci")).rejects.toMatchObject({code:"CONFLICT"});
    await expect(reviewManualRaffleProof({...review, expectedProofUrl:"stale"}, "admin-ci")).rejects.toMatchObject({code:"CONFLICT"});
    expect(await listManualRaffleProofReviews(id)).toHaveLength(0);
    await expect(reviewManualRaffleProof(review, "admin-ci")).resolves.toMatchObject({success:true, numbers:[71], action:"request_new"});
    const [kept] = await pool.execute<RowDataPacket[]>("SELECT paymentStatus,paymentProofUrl,paymentProofMimeType FROM raffleEntries WHERE id=?", [entryId]);
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({paymentStatus:"pending",paymentProofUrl:null,paymentProofMimeType:null});
    expect(await listRaffleProofReplacementIds(id,[entryId])).toEqual([entryId]);
    expect(await listManualRaffleProofReviews(id)).toMatchObject([{entryId,number:71,proofUrl:oldUrl,reviewedBy:"admin-ci",action:"request_new"}]);
    await expect(submitRafflePaymentProof(proof)).rejects.toMatchObject({code:"CONFLICT"});
    await expect(submitRafflePaymentProof({...proof,fileKey:"order-docs/5511000000000-raffle-proof-efgh5678.jpg"})).resolves.toEqual({success:true});
    await expect(reviewManualRaffleProof(review,"admin-ci")).rejects.toMatchObject({code:"CONFLICT"});
    await updateManualRaffleEntryPayment(entryId,"paid");
    const [paid] = await pool.execute<RowDataPacket[]>("SELECT paymentStatus,paymentProofUrl FROM raffleEntries WHERE id=?", [entryId]);
    expect(paid[0].paymentStatus).toBe("paid");
    await expect(reviewManualRaffleProof({...review,expectedProofUrl:paid[0].paymentProofUrl,action:"release"},"admin-ci")).rejects.toMatchObject({code:"CONFLICT"});
    expect(await listManualRaffleProofReviews(id)).toHaveLength(1);
  });

  it("libera somente o conjunto recusado e registra todos os números atomicamente", async () => {
    const id = await createFixture(["A"],0,0);
    await pool.execute("UPDATE raffles SET pricePerNumberCents=1200,paymentMethod='manual',maxNumbersPerPerson=10 WHERE id=?", [id]);
    const gid="01234567-89ab-4cde-8fab-0123456789ab";
    for(const n of [75,95]) await pool.execute("INSERT INTO raffleEntries (raffleId,number,customerName,customerPhone,paymentAmountCents,manualPaymentGroupId) VALUES (?,?,'Cliente ficticio','5511000000000',1200,?)",[id,n,gid]);
    await pool.execute("INSERT INTO raffleEntries (raffleId,number,customerName,customerPhone,paymentAmountCents,paymentStatus) VALUES (?,71,'Cliente ficticio','5511000000000',1200,'paid')",[id]);
    const [rows] = await pool.execute<RowDataPacket[]>("SELECT id FROM raffleEntries WHERE raffleId=? AND manualPaymentGroupId=? ORDER BY number",[id,gid]);
    const entryIds=rows.map(r=>Number(r.id)), entryId=entryIds[0];
    await submitRafflePaymentProof({entryId,cpToken:"c".repeat(32),phone:"11000000000",fileKey:"order-docs/5511000000000-raffle-proof-abcd1234.jpg",mimeType:"image/jpeg",manualGroupId:gid});
    const [proofs]=await pool.execute<RowDataPacket[]>("SELECT paymentProofUrl FROM raffleEntries WHERE id=?",[entryId]);
    const review={raffleId:id,entryId,entryIds,manualGroupId:gid,expectedProofUrl:String(proofs[0].paymentProofUrl),expectedProofMimeType:"image/jpeg",action:"release" as const,reason:"Pagamento ausente",bankChecked:true};
    await expect(reviewManualRaffleProof({...review,entryIds:[entryId]},"admin-ci")).rejects.toMatchObject({code:"CONFLICT"});
    await pool.execute("UPDATE raffleEntries SET paymentChargeId='test-bank-charge' WHERE id=?",[entryIds[1]]);
    await expect(reviewManualRaffleProof(review,"admin-ci")).rejects.toMatchObject({code:"CONFLICT"});
    expect(await listManualRaffleProofReviews(id)).toHaveLength(0);
    await pool.execute("UPDATE raffleEntries SET paymentChargeId=NULL WHERE id=?",[entryIds[1]]);
    const results=await Promise.allSettled([reviewManualRaffleProof(review,"admin-ci"),reviewManualRaffleProof(review,"admin-ci")]);
    expect(results.filter(r=>r.status==="fulfilled")).toHaveLength(1);
    const [remaining]=await pool.execute<RowDataPacket[]>("SELECT number,paymentStatus FROM raffleEntries WHERE raffleId=?",[id]);
    expect(remaining).toMatchObject([{number:71,paymentStatus:"paid"}]);
    const history=await listManualRaffleProofReviews(id);
    expect(history).toHaveLength(2);
    expect(history.map(r=>r.number).sort((a,b)=>a-b)).toEqual([75,95]);
    expect(history.every(r=>r.action==="release" && r.proofUrl===review.expectedProofUrl)).toBe(true);
    expect(new Set(history.map(r=>r.eventId)).size).toBe(1);
    await pool.execute("INSERT INTO raffleEntries (raffleId,number,customerName,customerPhone,paymentAmountCents) VALUES (?,75,'Novo cliente ficticio','5511000000001',1200)",[id]);
    await expect(reviewManualRaffleProof(review,"admin-ci")).rejects.toMatchObject({code:"CONFLICT"});
    const [fresh]=await pool.execute<RowDataPacket[]>("SELECT paymentStatus,paymentProofUrl FROM raffleEntries WHERE raffleId=? AND number=75",[id]);
    expect(fresh).toMatchObject([{paymentStatus:"pending",paymentProofUrl:null}]);
  });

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
