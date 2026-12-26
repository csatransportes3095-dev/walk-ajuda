import { createHash } from "node:crypto";
import { createPool, type PoolConnection, type RowDataPacket } from "mysql2/promise";
import { classifyPayoutFixture, parseOfficialPreview, planSimulation, type SimulationPlan } from "./validraFinancePayoutSimulation";

/**
 * Persistent simulation journal. It can ONLY connect to the disposable MySQL
 * fixture, under NODE_ENV=test. No production db import or environment fallback.
 */
type State = "reserved" | "simulated_settled" | "review";
type Order = RowDataPacket & {
  order_id: string; intent_hash: string; preview_id: string; order_key: string;
  state: State; amount_cents: number; fee_cents: number; total_cents: number;
  created_ms: number; recipient_json: string; provider_id: string | null;
  observed_created_ms: number | null; last_observed_ms: number | null;
  observation_hash: string | null; settlement_id: string | null;
};
type Gate = RowDataPacket & { id: number };
const LAB_DATABASE = "h2_validra_payout_test";
const LAB_DAY_CAP_CENTS = 100_000; // Local simulation cap; not a provider limit.
const digest = (p: SimulationPlan) => createHash("sha256").update(JSON.stringify([
  p.orderId, p.previewId, p.confirmationHash, p.amountCents, p.feeCents, p.totalCents, p.expiresMs,
])).digest("hex");

export async function openPayoutSimulationLedger(url: string) {
  const u = new URL(url);
  if (process.env.NODE_ENV !== "test" || u.protocol !== "mysql:" ||
      u.hostname !== "127.0.0.1" || u.port !== "3306" || u.pathname !== "/" + LAB_DATABASE ||
      u.username !== "root" || u.password !== "payout_fixture_only" || u.search || u.hash) {
    throw Error("isolated_fixture_required");
  }
  const pool = createPool(url);
  try {
    await pool.execute("CREATE TABLE IF NOT EXISTS validra_payout_simulation_gate (id INT PRIMARY KEY) ENGINE=InnoDB");
    await pool.execute("INSERT IGNORE INTO validra_payout_simulation_gate (id) VALUES (1)");
    await pool.execute("CREATE TABLE IF NOT EXISTS validra_payout_simulation_orders (" +
      "order_id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY," +
      "intent_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL," +
      "preview_id VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE," +
      "order_key VARCHAR(68) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE," +
      "preview_key VARCHAR(68) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE," +
      "amount_cents BIGINT NOT NULL,fee_cents BIGINT NOT NULL,total_cents BIGINT NOT NULL," +
      "created_ms BIGINT NOT NULL,state ENUM('reserved','simulated_settled','review') NOT NULL," +
      "recipient_json TEXT NOT NULL,provider_id VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin UNIQUE," +
      "observed_created_ms BIGINT NULL,last_observed_ms BIGINT NULL,observation_hash CHAR(64) NULL," +
      "settlement_id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin UNIQUE," +
      "KEY payout_sim_state(state),KEY payout_sim_day(created_ms)) ENGINE=InnoDB");
  } catch {
    await pool.end();
    throw Error("fixture_unavailable");
  }

  async function serial<T>(fn: (connection: PoolConnection) => Promise<T>): Promise<T> {
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      // One durable gate for this single-account simulation, including
      // different cycle IDs. No expiry that could release an uncertain order.
      const [gate] = await connection.execute<Gate[]>("SELECT id FROM validra_payout_simulation_gate WHERE id=1 FOR UPDATE");
      if (gate.length !== 1) throw Error("gate_missing");
      const result = await fn(connection);
      await connection.commit();
      return result;
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally { connection.release(); }
  }
  async function reserve(input: Parameters<typeof planSimulation>[0]) {
    const p = planSimulation(input);
    const intent = digest(p);
    const recipient = parseOfficialPreview(input.rawPreview, input.expectedAmountCents, input.nowMs).recipient;
    return serial(async connection => {
      const [existing] = await connection.execute<Order[]>(
        "SELECT * FROM validra_payout_simulation_orders WHERE order_id=? FOR UPDATE", [p.orderId]);
      if (existing[0]) {
        if (existing[0].intent_hash !== intent) throw Error("cycle_conflict");
        return { created: false, orderId: p.orderId, orderKey: p.orderKey, state: existing[0].state };
      }
      const [preview] = await connection.execute<Order[]>(
        "SELECT order_id FROM validra_payout_simulation_orders WHERE preview_id=?", [p.previewId]);
      if (preview.length) throw Error("preview_already_used");
      const [unresolved] = await connection.execute<Order[]>(
        "SELECT order_id FROM validra_payout_simulation_orders WHERE state IN ('reserved','review') LIMIT 1");
      if (unresolved.length) throw Error("unresolved_order");
      // Brasília UTC-03, persist the cap across restarts. Counts total debit.
      const day = Math.floor((p.createdMs - 3 * 3600_000) / 86400_000) * 86400_000 + 3 * 3600_000;
      const [totals] = await connection.execute<(RowDataPacket & { used: string | number })[]>(
        "SELECT COALESCE(SUM(total_cents),0) AS used FROM validra_payout_simulation_orders WHERE created_ms>=? AND created_ms<?",
        [day, day + 86400_000]);
      const used = Number(totals[0]?.used);
      if (!Number.isSafeInteger(used) || used < 0 || used + p.totalCents > LAB_DAY_CAP_CENTS) throw Error("local_day_limit");
      await connection.execute(
        "INSERT INTO validra_payout_simulation_orders (order_id,intent_hash,preview_id,order_key,preview_key,amount_cents,fee_cents,total_cents,created_ms,recipient_json,state) VALUES (?,?,?,?,?,?,?,?,?,?,'reserved')",
        [p.orderId, intent, p.previewId, p.orderKey, p.previewKey, p.amountCents, p.feeCents, p.totalCents, p.createdMs, JSON.stringify(recipient)]);
      return { created: true, orderId: p.orderId, orderKey: p.orderKey, state: "reserved" as const };
    });
  }

  async function lockedOrder(connection: PoolConnection, orderId: string) {
    if (!/^[0-9a-f]{64}$/.test(orderId)) throw Error("invalid_order");
    const [rows] = await connection.execute<Order[]>(
      "SELECT * FROM validra_payout_simulation_orders WHERE order_id=? FOR UPDATE", [orderId]);
    if (!rows[0]) throw Error("order_missing");
    return rows[0];
  }
  async function fence(connection: PoolConnection, orderId: string) {
    await connection.execute("UPDATE validra_payout_simulation_orders SET state='review' WHERE order_id=?", [orderId]);
    return "review" as const;
  }

  /** Explicit, synthetic acknowledgment only. This is NOT an authenticated
   * provider response. Bind the fixture ID before accepting observations. */
  async function acknowledgeFixture(orderId: string, fixtureProviderId: string) {
    return serial(async connection => {
      const row = await lockedOrder(connection, orderId);
      if (row.state === "review") return "review" as const;
      if (!/^pay_[0-9a-f]{32}$/.test(fixtureProviderId)) return fence(connection, orderId);
      if (row.provider_id !== null) {
        return row.provider_id === fixtureProviderId ? row.state : fence(connection, orderId);
      }
      if (row.state !== "reserved") return fence(connection, orderId);
      const [used] = await connection.execute<Order[]>(
        "SELECT order_id FROM validra_payout_simulation_orders WHERE provider_id=?", [fixtureProviderId]);
      if (used.length) return fence(connection, orderId);
      await connection.execute("UPDATE validra_payout_simulation_orders SET provider_id=? WHERE order_id=?", [fixtureProviderId, orderId]);
      return "reserved" as const;
    });
  }

  /** No caller-selected settlement. The fixture response must match the
   * persisted recipient, amount, fee and previously bound synthetic ID.
   * Uncertain, stale, contradictory or duplicate evidence fences all cycles. */
  async function recordObservation(orderId: string, raw: unknown, nowMs: number) {
    return serial(async connection => {
      const row = await lockedOrder(connection, orderId);
      if (row.state === "review") return "review" as const;
      if (!row.provider_id || !Number.isSafeInteger(nowMs) || nowMs < Number(row.created_ms)) return fence(connection, orderId);
      const expectedRecipient = JSON.parse(row.recipient_json) as Parameters<typeof classifyPayoutFixture>[1]["recipient"];
      const result = classifyPayoutFixture(raw, {
        providerId: row.provider_id, amountCents: Number(row.amount_cents), feeCents: Number(row.fee_cents),
        recipient: expectedRecipient, ownership: "own", lastObservedMs: Number(row.last_observed_ms ?? row.created_ms), nowMs,
      });
      if (result === "review") return fence(connection, orderId);
      // The classifier validated these fields. Only persist synthetic evidence.
      const observation = raw as { status: string; created_at: string; updated_at: string; end_to_end_id: string | null };
      const created = Date.parse(observation.created_at), updated = Date.parse(observation.updated_at);
      const observationHash = createHash("sha256").update(JSON.stringify([
        observation.status, created, updated, observation.end_to_end_id,
      ])).digest("hex");
      if (created < Number(row.created_ms) ||
          (row.observed_created_ms !== null && created !== Number(row.observed_created_ms)) ||
          (row.last_observed_ms !== null && updated === Number(row.last_observed_ms) && row.observation_hash !== observationHash) ||
          (row.state === "simulated_settled" && (result !== "simulated_settled" || row.settlement_id !== observation.end_to_end_id))) {
        return fence(connection, orderId);
      }
      if (result === "simulated_settled") {
        const [used] = await connection.execute<Order[]>(
          "SELECT order_id FROM validra_payout_simulation_orders WHERE settlement_id=? AND order_id<>?", [observation.end_to_end_id, orderId]);
        if (used.length) return fence(connection, orderId);
      }
      const state = result === "pending" ? "reserved" : "simulated_settled";
      await connection.execute(
        "UPDATE validra_payout_simulation_orders SET state=?,observed_created_ms=?,last_observed_ms=?,observation_hash=?,settlement_id=? WHERE order_id=?",
        [state, created, updated, observationHash, observation.end_to_end_id, orderId]);
      return state;
    });
  }
  /** A timeout or missing response cannot be used as proof of failure. */
  async function markReview(orderId: string) {
    return serial(async connection => {
      await lockedOrder(connection, orderId);
      return fence(connection, orderId);
    });
  }
  async function get(orderId: string) {
    if (!/^[0-9a-f]{64}$/.test(orderId)) throw Error("invalid_order");
    const [rows] = await pool.execute<Order[]>(
      "SELECT order_id,order_key,state,amount_cents,fee_cents,total_cents FROM validra_payout_simulation_orders WHERE order_id=?", [orderId]);
    return rows[0] ?? null;
  }
  return { reserve, acknowledgeFixture, recordObservation, markReview, get, close: () => pool.end() };
}
