import { sql } from "drizzle-orm";
import { getDb } from "./db";
import {
  ValidraApiError,
  ValidraPayClient,
  validraAmount,
  validraApiConfigured,
  validraChargeIsPaid,
  type ValidraCharge,
} from "./validraPay";
import { ZodError } from "zod";
import { ensureChassiCoreWallet, syncChassiCoreWalletTopup } from "./chassiCoreWallet";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type PaymentStatus = "pending" | "approved" | "refused" | "expired" | "cancelled" | "refunded";
type Transaction = Parameters<Parameters<Db["transaction"]>[0]>[0];
type PaymentAttempt = {
  id: number | string;
  order_id: number | string;
  external_id: string;
  provider_charge_id: string | null;
  amount_cents: number | string;
  status: PaymentStatus;
};

export type ChassiCoreValidraClient = Pick<
  ValidraPayClient,
  "checkReadiness" | "createCharge" | "getCharge" | "getChargeByExternalId"
>;
export type ChassiCorePaymentRuntime = {
  chargesEnabled?: () => boolean;
  createClient?: () => ChassiCoreValidraClient;
};

const externalIdPattern = /^cc_[a-f0-9]{32}$/;
let reconciliationReady: Promise<void> | undefined;
let webhookQueueReady: Promise<void> | undefined;

export function chassiCoreChargesEnabled(env = process.env) {
  return env.NODE_ENV === "production"
    && env.CHASSICORE_VALIDRAPAY_CHARGES_ENABLED === "true"
    && chassiCoreReconciliationEnabled(env);
}

function chassiCoreReconciliationEnabled(env = process.env) {
  return env.NODE_ENV === "production"
    && env.CHASSICORE_VALIDRAPAY_RECONCILIATION_ENABLED === "true"
    && validraApiConfigured(env);
}

export function resolveChassiCorePaymentRuntime(runtime: ChassiCorePaymentRuntime = {}) {
  return {
    chargesEnabled: runtime.chargesEnabled ?? (() => chassiCoreChargesEnabled()),
    createClient: runtime.createClient ?? (() => new ValidraPayClient()),
  };
}

export async function readyChassiCorePaymentClient(runtime: ChassiCorePaymentRuntime) {
  if (!runtime.chargesEnabled?.()) return null;
  const client = runtime.createClient?.() ?? new ValidraPayClient();
  let readiness: Awaited<ReturnType<ChassiCoreValidraClient["checkReadiness"]>>;
  try {
    readiness = await client.checkReadiness();
  } catch (error) {
    if (error instanceof ValidraApiError) throw error;
    if (error instanceof ZodError || (error instanceof Error && error.message === "validra_api_key_missing_or_invalid")) {
      throw new ValidraApiError(503, "readiness_failed", null, null);
    }
    throw error;
  }
  return readiness.ready ? client : null;
}

export async function ensureChassiCorePaymentSupport(db: Db) {
  if (!reconciliationReady) {
    reconciliationReady = (async () => {
      await db.execute(sql`CREATE TABLE IF NOT EXISTS chassicore_payment_reconciliation(
        attempt_id BIGINT UNSIGNED PRIMARY KEY,
        state ENUM('pending','complete','review') NOT NULL DEFAULT 'pending',
        next_check_at DATETIME(3) NOT NULL,
        attempts SMALLINT UNSIGNED NOT NULL DEFAULT 0,
        refunded_cents INT UNSIGNED NOT NULL DEFAULT 0,
        last_error VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_chassicore_payment_reconcile_due(state,next_check_at,attempt_id),
        FOREIGN KEY(attempt_id) REFERENCES chassicore_payment_attempts(id) ON DELETE RESTRICT
      ) ENGINE=InnoDB`);
    })().catch(error => {
      reconciliationReady = undefined;
      throw error;
    });
  }
  await reconciliationReady;
}

async function ensureChassiCoreWebhookQueue(db: Db) {
  if (!webhookQueueReady) {
    webhookQueueReady = (async () => {
      await db.execute(sql`CREATE TABLE IF NOT EXISTS chassicore_payment_webhook_events(
        event_id VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
        external_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        event_type VARCHAR(100) NOT NULL,
        state ENUM('pending','processing','retry','processed','review') NOT NULL DEFAULT 'pending',
        attempts SMALLINT UNSIGNED NOT NULL DEFAULT 0,
        next_attempt_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        last_error VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_chassicore_payment_webhook_due(state,next_attempt_at,event_id)
      ) ENGINE=InnoDB`);
    })().catch(error => {
      webhookQueueReady = undefined;
      throw error;
    });
  }
  await webhookQueueReady;
}

export async function enqueueChassiCoreValidraEvent(
  db: Db,
  event: { eventId: string; eventType: string; externalId: string | null },
) {
  if (!event.externalId || !externalIdPattern.test(event.externalId)) return;
  await ensureChassiCoreWebhookQueue(db);
  await db.execute(sql`INSERT INTO chassicore_payment_webhook_events(event_id,external_id,event_type)
    VALUES(${event.eventId},${event.externalId},${event.eventType})
    ON DUPLICATE KEY UPDATE event_id=event_id`);
}

export async function scheduleChassiCorePaymentReconciliation(db: Db, attemptId: number) {
  await ensureChassiCorePaymentSupport(db);
  await db.execute(sql`INSERT IGNORE INTO chassicore_payment_reconciliation(attempt_id,state,next_check_at)
    VALUES(${attemptId},'pending',CURRENT_TIMESTAMP(3)+INTERVAL 15 SECOND)`);
}

function first<T>(result: unknown): T | undefined {
  return (result as [T[]])[0]?.[0];
}

function affected(result: unknown) {
  return Number((result as { affectedRows?: number }).affectedRows || 0);
}

function amountToCents(value: string) {
  if (!/^\d{1,12}\.\d{2}$/.test(value)) throw new Error("validra_invalid_amount");
  const [whole, fraction] = value.split(".");
  const cents = Number(whole) * 100 + Number(fraction);
  if (!Number.isSafeInteger(cents)) throw new Error("validra_invalid_amount");
  return cents;
}

function safeErrorCode(error: unknown) {
  if (error instanceof ValidraApiError) return error.code;
  if (error instanceof Error && /^[a-z0-9_]{1,64}$/.test(error.message)) return error.message;
  return "reconciliation_failed";
}

export async function bindChassiCorePaymentCharge(db: Db, attemptId: number, charge: ValidraCharge) {
  await db.transaction(async tx => {
    const attempt = first<{
      external_id: string;
      amount_cents: number | string;
      provider_charge_id: string | null;
    }>(await tx.execute(sql`SELECT external_id,amount_cents,provider_charge_id
      FROM chassicore_payment_attempts WHERE id=${attemptId} FOR UPDATE`));
    if (!attempt) throw new Error("chassicore_payment_attempt_not_found");
    const expected = { externalId: attempt.external_id, amountCents: Number(attempt.amount_cents) };
    if (charge.external_id !== expected.externalId || charge.amount !== validraAmount(expected.amountCents)) {
      throw new Error("validra_charge_mismatch");
    }
    if (attempt.provider_charge_id && attempt.provider_charge_id !== charge.id) {
      throw new Error("chassicore_provider_charge_conflict");
    }
    await tx.execute(sql`UPDATE chassicore_payment_attempts SET provider_charge_id=${charge.id}
      WHERE id=${attemptId} AND (provider_charge_id IS NULL OR provider_charge_id=${charge.id})`);
  });
}

async function loadAttempt(db: Db, attemptId: number) {
  return first<PaymentAttempt>(await db.execute(sql`SELECT id,order_id,external_id,provider_charge_id,amount_cents,status
    FROM chassicore_payment_attempts WHERE id=${attemptId}`));
}

function classifyCharge(charge: ValidraCharge, attempt: Pick<PaymentAttempt, "external_id" | "amount_cents">) {
  const amountCents = Number(attempt.amount_cents);
  if (!Number.isSafeInteger(amountCents) || charge.external_id !== attempt.external_id
    || charge.amount !== validraAmount(amountCents)) {
    return { kind: "review" as const, error: "charge_binding_mismatch" };
  }

  const refundedCents = amountToCents(charge.amount_refunded);
  if (refundedCents > amountCents) return { kind: "review" as const, error: "refund_amount_mismatch" };

  const paymentMatches = charge.payment !== null
    && charge.payment.amount === charge.amount
    && !charge.paid_after_expiration
    && !charge.paid_after_cancellation;
  const paidAt = charge.payment ? new Date(charge.payment.paid_at) : null;
  if (paidAt && !Number.isFinite(paidAt.getTime())) return { kind: "review" as const, error: "invalid_paid_at" };

  if (refundedCents > 0) {
    if (!paymentMatches || !paidAt || !["paid", "refunded"].includes(charge.status)) {
      return { kind: "review" as const, error: "refund_requires_review" };
    }
    if (refundedCents === amountCents) {
      return { kind: "status" as const, status: "refunded" as const, refundedCents, paidAt };
    }
    if (charge.status === "refunded") return { kind: "review" as const, error: "partial_refund_status_mismatch" };
    return { kind: "status" as const, status: "approved" as const, refundedCents, paidAt };
  }

  if (charge.status === "paid") {
    if (validraChargeIsPaid(charge, { externalId: attempt.external_id, amountCents }) && paidAt) {
      return { kind: "status" as const, status: "approved" as const, refundedCents: 0, paidAt };
    }
    return { kind: "review" as const, error: "paid_charge_requires_review" };
  }

  if (["active", "processing"].includes(charge.status) && charge.payment === null
    && !charge.paid_after_expiration && !charge.paid_after_cancellation) {
    return { kind: "pending" as const };
  }

  if (["expired", "cancelled", "refused"].includes(charge.status) && charge.payment === null
    && !charge.paid_after_expiration && !charge.paid_after_cancellation) {
    return { kind: "status" as const, status: charge.status as "expired" | "cancelled" | "refused", refundedCents: 0, paidAt: null };
  }

  return { kind: "review" as const, error: "unsupported_or_inconsistent_charge_status" };
}

async function addHistory(
  tx: Transaction,
  order: { id: number | string; revision: number | string; authorization_status: string; supply_status: string },
  action: string,
  paymentStatus: PaymentStatus,
) {
  const revision = Number(order.revision) + 1;
  await tx.execute(sql`UPDATE chassicore_commercial_orders SET revision=${revision} WHERE id=${order.id}`);
  await tx.execute(sql`INSERT INTO chassicore_commercial_order_history
    (order_id,revision,action,actor_role,payment_status,authorization_status,supply_status)
    VALUES(${order.id},${revision},${action},'provider',${paymentStatus},${order.authorization_status},${order.supply_status})`);
  return revision;
}

async function markForReview(
  tx: Transaction,
  row: {
    attempt_id: number | string;
    order_id: number | string;
    order_revision: number | string;
    authorization_status: string;
    supply_status: string;
    payment_status: PaymentStatus;
    reconciliation_state: string;
  },
  error: string,
) {
  if (row.reconciliation_state !== "review") {
    await addHistory(tx, {
      id: row.order_id,
      revision: row.order_revision,
      authorization_status: row.authorization_status,
      supply_status: row.supply_status,
    }, "payment_review", row.payment_status);
  }
  await tx.execute(sql`UPDATE chassicore_payment_reconciliation
    SET state='review',last_error=${error},next_check_at=CURRENT_TIMESTAMP(3)
    WHERE attempt_id=${row.attempt_id}`);
  return "review" as const;
}

export class ChassiCorePaymentReviewError extends Error {
  constructor(public readonly code: string) {
    super("ChassiCore payment requires review: " + code);
    this.name = "ChassiCorePaymentReviewError";
  }
}

async function markAttemptForReview(db: Db, attemptId: number, error: string) {
  await ensureChassiCorePaymentSupport(db);
  const safeCode = /^[a-z0-9_]{1,64}$/.test(error) ? error : "reconciliation_failed";
  await db.transaction(async tx => {
    const row = first<{
      attempt_id: number | string;
      order_id: number | string;
      order_revision: number | string;
      authorization_status: string;
      supply_status: string;
      payment_status: PaymentStatus;
      reconciliation_state: string;
    }>(await tx.execute(sql`SELECT a.id AS attempt_id,a.order_id,o.revision AS order_revision,
      o.authorization_status,o.supply_status,o.payment_status,r.state AS reconciliation_state
      FROM chassicore_payment_attempts a
      JOIN chassicore_commercial_orders o ON o.id=a.order_id
      JOIN chassicore_payment_reconciliation r ON r.attempt_id=a.id
      WHERE a.id=${attemptId} FOR UPDATE`));
    if (!row) throw new Error("chassicore_payment_attempt_not_found");
    await markForReview(tx, row, safeCode);
  }, { isolationLevel: "read committed" });
}

async function releaseReservation(
  tx: Transaction,
  row: {
    order_id: number | string;
    product_id: number | string;
    quantity: number | string;
    stock_quantity: number | string;
    reserved_quantity: number | string;
  },
) {
  const quantity = Number(row.quantity);
  const reserved = Number(row.reserved_quantity);
  if (!Number.isSafeInteger(quantity) || quantity <= 0 || reserved < quantity) return false;
  const nextReserved = reserved - quantity;
  await tx.execute(sql`UPDATE chassicore_commercial_products
    SET reserved_quantity=${nextReserved},stock_revision=stock_revision+1 WHERE id=${row.product_id}`);
  await tx.execute(sql`INSERT INTO chassicore_stock_movements
    (product_id,quantity_delta,stock_quantity_after,reserved_quantity_after,reason,order_id)
    VALUES(${row.product_id},0,${Number(row.stock_quantity)},${nextReserved},'release',${row.order_id})`);
  return true;
}

async function lockVinReservation(tx: Transaction, orderId: number | string) {
  return first<{ id: number | string; status: string }>(await tx.execute(sql`SELECT id,status
    FROM chassicore_commercial_vin_units WHERE current_order_id=${orderId} FOR UPDATE`));
}

async function releaseVinReservation(
  tx: Transaction,
  orderId: number | string,
  unit: { id: number | string },
  actor: "provider" | "system",
) {
  const [updated] = await tx.execute(sql`UPDATE chassicore_commercial_vin_units
    SET status='available',current_order_id=NULL
    WHERE id=${unit.id} AND current_order_id=${orderId} AND status='reserved'`);
  if (affected(updated) !== 1) throw new Error("chassicore_vin_release_conflict");
  await tx.execute(sql`INSERT INTO chassicore_commercial_vin_events(unit_id,order_id,action,actor_role)
    VALUES(${unit.id},${orderId},'released',${actor})`);
}

async function protectedVinAuthorizationIsCurrent(
  tx: Transaction,
  row: {
    protected_supply: number | string | boolean;
    authorization_status: string;
    account_id: number | string;
    product_id: number | string;
    vehicle_authorization_id: number | string | null;
  },
) {
  if (!Number(row.protected_supply)) return true;
  if (row.authorization_status !== "approved" || row.vehicle_authorization_id === null) return false;
  const professional = first<{ status: string }>(await tx.execute(sql`SELECT status
    FROM chassicore_professional_authorizations WHERE account_id=${row.account_id}`));
  const vehicle = first<{ status: string }>(await tx.execute(sql`SELECT status
    FROM chassicore_vehicle_access_authorizations
    WHERE id=${row.vehicle_authorization_id} AND account_id=${row.account_id} AND product_id=${row.product_id}`));
  return professional?.status === "approved" && vehicle?.status === "approved";
}

export async function applyChassiCorePaymentCharge(db: Db, attemptId: number, charge: ValidraCharge) {
  await ensureChassiCorePaymentSupport(db);
  return db.transaction(async tx => {
    const row = first<{
      attempt_id: number | string;
      order_id: number | string;
      external_id: string;
      amount_cents: number | string;
      attempt_status: PaymentStatus;
      payment_status: PaymentStatus;
      authorization_status: string;
      supply_status: string;
      order_revision: number | string;
      product_id: number | string;
      quantity: number | string;
      total_cents: number | string;
      stock_quantity: number | string;
      reserved_quantity: number | string;
      reconciliation_state: string;
      refunded_cents: number | string;
      account_id: number | string;
      vehicle_authorization_id: number | string | null;
      protected_supply: number | string | boolean;
      vin_inventory_product_id: number | string | null;
    }>(await tx.execute(sql`SELECT a.id AS attempt_id,a.order_id,a.external_id,a.amount_cents,
      a.status AS attempt_status,o.payment_status,o.authorization_status,o.supply_status,o.revision AS order_revision,
      o.account_id,o.vehicle_authorization_id,o.product_id,o.quantity,o.total_cents,
      p.protected_supply,vp.product_id AS vin_inventory_product_id,p.stock_quantity,p.reserved_quantity,
      r.state AS reconciliation_state,r.refunded_cents
      FROM chassicore_payment_attempts a
      JOIN chassicore_commercial_orders o ON o.id=a.order_id
      JOIN chassicore_commercial_products p ON p.id=o.product_id
      LEFT JOIN chassicore_commercial_vin_products vp ON vp.product_id=o.product_id
      JOIN chassicore_payment_reconciliation r ON r.attempt_id=a.id
      WHERE a.id=${attemptId} FOR UPDATE`));
    if (!row) throw new Error("chassicore_payment_attempt_not_found");

    if (row.reconciliation_state === "review") return "review" as const;
    if (row.attempt_status !== row.payment_status) return markForReview(tx, row, "payment_state_mismatch");
    const decision = classifyCharge(charge, row);
    if (decision.kind === "review") return markForReview(tx, row, decision.error);
    if (decision.kind === "pending") {
      if (row.payment_status !== "pending") return markForReview(tx, row, "pending_charge_order_state_mismatch");
      await tx.execute(sql`UPDATE chassicore_payment_reconciliation
        SET state='pending',next_check_at=CURRENT_TIMESTAMP(3)+INTERVAL 30 SECOND,last_error=NULL
        WHERE attempt_id=${attemptId}`);
      return "pending" as const;
    }

    const { status, refundedCents, paidAt } = decision;
    const order: {
      id: number | string;
      revision: number | string;
      authorization_status: string;
      supply_status: string;
    } = {
      id: row.order_id,
      revision: row.order_revision,
      authorization_status: row.authorization_status,
      supply_status: row.supply_status,
    };

    if (status === "approved") {
      if (row.payment_status === "pending") {
        const quantity = Number(row.quantity);
        const stock = Number(row.stock_quantity);
        const reserved = Number(row.reserved_quantity);
        const vinInventory = row.vin_inventory_product_id !== null;
        const vinUnit = vinInventory ? await lockVinReservation(tx, row.order_id) : undefined;
        if (vinInventory && (quantity !== 1 || !vinUnit || vinUnit.status !== "reserved")) {
          return markForReview(tx, row, "vin_reservation_conflict");
        }
        if (!Number.isSafeInteger(quantity) || quantity <= 0 || stock < quantity || reserved < quantity) {
          return markForReview(tx, row, "stock_reservation_conflict");
        }
        const nextStock = stock - quantity;
        const nextReserved = reserved - quantity;
        await tx.execute(sql`UPDATE chassicore_commercial_products
          SET stock_quantity=${nextStock},reserved_quantity=${nextReserved},stock_revision=stock_revision+1
          WHERE id=${row.product_id}`);
        await tx.execute(sql`INSERT INTO chassicore_stock_movements
          (product_id,quantity_delta,stock_quantity_after,reserved_quantity_after,reason,order_id)
          VALUES(${row.product_id},${-quantity},${nextStock},${nextReserved},'sale',${row.order_id})`);
        let nextSupplyStatus = row.supply_status;
        if (vinUnit) {
          const canRelease = await protectedVinAuthorizationIsCurrent(tx, row);
          const unitStatus = canRelease ? "sold" : "held";
          const eventAction = canRelease ? "sold" : "held";
          const [updatedUnit] = await tx.execute(sql`UPDATE chassicore_commercial_vin_units
            SET status=${unitStatus}
            WHERE id=${vinUnit.id} AND current_order_id=${row.order_id} AND status='reserved'`);
          if (affected(updatedUnit) !== 1) throw new Error("chassicore_vin_sale_conflict");
          await tx.execute(sql`INSERT INTO chassicore_commercial_vin_events(unit_id,order_id,action,actor_role)
            VALUES(${vinUnit.id},${row.order_id},${eventAction},'provider')`);
          if (canRelease) nextSupplyStatus = "fulfilled";
        }
        const revision = Number(row.order_revision) + 1;
        await tx.execute(sql`UPDATE chassicore_commercial_orders
          SET payment_status='approved',paid_at=${paidAt},supply_status=${nextSupplyStatus},revision=${revision}
          WHERE id=${row.order_id}`);
        await tx.execute(sql`INSERT INTO chassicore_commercial_order_history
          (order_id,revision,action,actor_role,payment_status,authorization_status,supply_status)
          VALUES(${row.order_id},${revision},'payment_approved','provider','approved',
          ${row.authorization_status},${nextSupplyStatus})`);
      } else if (row.payment_status !== "approved") {
        return markForReview(tx, row, "paid_charge_order_state_mismatch");
      }
      await tx.execute(sql`UPDATE chassicore_payment_attempts SET status='approved'
        WHERE id=${attemptId}`);
      await tx.execute(sql`UPDATE chassicore_payment_reconciliation
        SET state='complete',refunded_cents=${refundedCents},last_error=NULL
        WHERE attempt_id=${attemptId}`);
      return "complete" as const;
    }

    if (status === "refunded") {
      if (row.payment_status === "pending") {
        const vinInventory = row.vin_inventory_product_id !== null;
        const vinUnit = vinInventory ? await lockVinReservation(tx, row.order_id) : undefined;
        if (vinInventory && (!vinUnit || vinUnit.status !== "reserved")) {
          return markForReview(tx, row, "vin_reservation_conflict");
        }
        if (!(await releaseReservation(tx, {
          product_id: row.product_id,
          order_id: row.order_id,
          quantity: row.quantity,
          stock_quantity: row.stock_quantity,
          reserved_quantity: row.reserved_quantity,
        }))) {
          return markForReview(tx, row, "stock_reservation_conflict");
        }
        if (vinUnit) await releaseVinReservation(tx, row.order_id, vinUnit, "provider");
      }
      if (row.payment_status !== "refunded") {
        const revision = Number(row.order_revision) + 1;
        const supplyStatus = row.payment_status === "pending" && row.supply_status === "pending" ? "cancelled" : row.supply_status;
        await tx.execute(sql`UPDATE chassicore_commercial_orders SET payment_status='refunded',
          paid_at=COALESCE(paid_at,${paidAt}),supply_status=${supplyStatus},revision=${revision}
          WHERE id=${row.order_id}`);
        await tx.execute(sql`INSERT INTO chassicore_commercial_order_history
          (order_id,revision,action,actor_role,payment_status,authorization_status,supply_status)
          VALUES(${row.order_id},${revision},'payment_refunded','provider','refunded',
          ${row.authorization_status},${supplyStatus})`);
      }
      await tx.execute(sql`UPDATE chassicore_payment_attempts SET status='refunded'
        WHERE id=${attemptId}`);
      await tx.execute(sql`UPDATE chassicore_payment_reconciliation
        SET state='complete',refunded_cents=${refundedCents},last_error=NULL
        WHERE attempt_id=${attemptId}`);
      return "complete" as const;
    }

    if (row.payment_status === "pending") {
      const vinInventory = row.vin_inventory_product_id !== null;
      const vinUnit = vinInventory ? await lockVinReservation(tx, row.order_id) : undefined;
      if (vinInventory && (!vinUnit || vinUnit.status !== "reserved")) {
        return markForReview(tx, row, "vin_reservation_conflict");
      }
      if (!(await releaseReservation(tx, {
        product_id: row.product_id,
        order_id: row.order_id,
        quantity: row.quantity,
        stock_quantity: row.stock_quantity,
        reserved_quantity: row.reserved_quantity,
      }))) {
        return markForReview(tx, row, "stock_reservation_conflict");
      }
      if (vinUnit) await releaseVinReservation(tx, row.order_id, vinUnit, "provider");
      const revision = Number(row.order_revision) + 1;
      await tx.execute(sql`UPDATE chassicore_commercial_orders
        SET payment_status=${status},supply_status='cancelled',revision=${revision}
        WHERE id=${row.order_id}`);
      await tx.execute(sql`INSERT INTO chassicore_commercial_order_history
        (order_id,revision,action,actor_role,payment_status,authorization_status,supply_status)
        VALUES(${row.order_id},${revision},${status},'provider',${status},
        ${row.authorization_status},'cancelled')`);
    } else if (row.payment_status !== status) {
      return markForReview(tx, row, "terminal_charge_order_state_mismatch");
    }
    await tx.execute(sql`UPDATE chassicore_payment_attempts SET status=${status}
      WHERE id=${attemptId}`);
    await tx.execute(sql`UPDATE chassicore_payment_reconciliation
      SET state='complete',refunded_cents=0,last_error=NULL
      WHERE attempt_id=${attemptId}`);
    return "complete" as const;
  }, { isolationLevel: "read committed" });
}

export async function syncChassiCorePaymentAttempt(
  db: Db,
  attemptId: number,
  client: ChassiCoreValidraClient,
  allowCreate: boolean,
) {
  const attempt = await loadAttempt(db, attemptId);
  if (!attempt) throw new Error("chassicore_payment_attempt_not_found");
  const expected = { externalId: attempt.external_id, amountCents: Number(attempt.amount_cents) };
  try {
    const charge = attempt.provider_charge_id
      ? await client.getCharge({ ...expected, chargeId: attempt.provider_charge_id })
      : allowCreate
        ? await client.createCharge(expected)
        : await client.getChargeByExternalId(expected);
    await bindChassiCorePaymentCharge(db, attemptId, charge);
    const fresh = await client.getCharge({ ...expected, chargeId: charge.id });
    const reconciliation = await applyChassiCorePaymentCharge(db, attemptId, fresh);
    const current = first<{ payment_status: PaymentStatus; status: PaymentStatus; refunded_cents: number | string; state: string }>(
      await db.execute(sql`SELECT o.payment_status,a.status,r.refunded_cents,r.state
        FROM chassicore_payment_attempts a
        JOIN chassicore_commercial_orders o ON o.id=a.order_id
        JOIN chassicore_payment_reconciliation r ON r.attempt_id=a.id
        WHERE a.id=${attemptId}`),
    );
    if (!current) throw new Error("chassicore_payment_attempt_not_found");
    return { charge: fresh, reconciliation, paymentStatus: current.payment_status, refundedCents: Number(current.refunded_cents), review: current.state === "review" };
  } catch (error) {
    const code = safeErrorCode(error);
    if (code === "validra_charge_mismatch" || code === "chassicore_provider_charge_conflict") {
      await markAttemptForReview(db, attemptId, code);
      throw new ChassiCorePaymentReviewError(code);
    }
    throw error;
  }
}

async function claimWebhookEvent(db: Db) {
  await ensureChassiCoreWebhookQueue(db);
  return db.transaction(async tx => {
    const event = first<{ event_id: string; external_id: string; attempts: number | string }>(
      await tx.execute(sql`SELECT event_id,external_id,attempts FROM chassicore_payment_webhook_events
        WHERE state IN ('pending','retry','processing') AND next_attempt_at<=CURRENT_TIMESTAMP(3)
        ORDER BY next_attempt_at,event_id LIMIT 1 FOR UPDATE SKIP LOCKED`),
    );
    if (!event) return null;
    await tx.execute(sql`UPDATE chassicore_payment_webhook_events
      SET state='processing',attempts=attempts+1,next_attempt_at=CURRENT_TIMESTAMP(3)+INTERVAL 60 SECOND
      WHERE event_id=${event.event_id}`);
    return event;
  }, { isolationLevel: "read committed" });
}

async function finishWebhookEvent(db: Db, eventId: string, outcome: "processed" | "review" | "retry", error: string | null) {
  const delaySeconds = outcome === "retry" ? 30 : 0;
  await db.execute(sql`UPDATE chassicore_payment_webhook_events SET state=${outcome},
    last_error=${error},next_attempt_at=CURRENT_TIMESTAMP(3)+INTERVAL ${delaySeconds} SECOND
    WHERE event_id=${eventId}`);
}

export async function processNextChassiCoreWebhookEvent(client: ChassiCoreValidraClient) {
  const db = await getDb();
  if (!db) throw new Error("chassicore_database_unavailable");
  const event = await claimWebhookEvent(db);
  if (!event) return false;
  try {
    const attempt = first<PaymentAttempt>(await db.execute(sql`SELECT id,order_id,external_id,provider_charge_id,amount_cents,status
      FROM chassicore_payment_attempts WHERE external_id=${event.external_id}`));
    if (!attempt) {
      await ensureChassiCoreWallet(db);
      const topup = first<{ id: number | string }>(await db.execute(sql`SELECT id FROM chassicore_wallet_topups WHERE external_id=${event.external_id}`));
      if (!topup) {
        await finishWebhookEvent(db, event.event_id, "review", "unknown_external_id");
        console.warn("[ChassiCore ValidraPay] Unknown webhook external ID moved to review", { eventId: event.event_id });
        return true;
      }
      const wallet = await syncChassiCoreWalletTopup(db, event.external_id, client);
      const state = wallet.status === "review" ? "review" : wallet.status === "pending" ? "retry" : "processed";
      const error = wallet.status === "review" ? "wallet_topup_requires_manual_review" : null;
      await finishWebhookEvent(db, event.event_id, state, error);
      if (state === "review") {
        console.warn("[ChassiCore ValidraPay] Wallet topup requires manual review", { eventId: event.event_id });
      }
      return true;
    }
    const synced = await syncChassiCorePaymentAttempt(db, Number(attempt.id), client, false);
    await finishWebhookEvent(db, event.event_id, synced.review ? "review" : "processed", synced.review ? "payment_requires_review" : null);
  } catch (error) {
    if (error instanceof ChassiCorePaymentReviewError) {
      await finishWebhookEvent(db, event.event_id, "review", error.code);
      return true;
    }
    const code = safeErrorCode(error);
    await finishWebhookEvent(db, event.event_id, "retry", code);
    console.error("[ChassiCore ValidraPay] Webhook reconciliation will retry", { eventId: event.event_id, code });
  }
  return true;
}

async function claimReconciliation(db: Db) {
  await ensureChassiCorePaymentSupport(db);
  return db.transaction(async tx => {
    const job = first<{ attempt_id: number | string; attempts: number | string }>(
      await tx.execute(sql`SELECT attempt_id,attempts FROM chassicore_payment_reconciliation
        WHERE state='pending' AND next_check_at<=CURRENT_TIMESTAMP(3)
        ORDER BY next_check_at,attempt_id LIMIT 1 FOR UPDATE SKIP LOCKED`),
    );
    if (!job) return null;
    await tx.execute(sql`UPDATE chassicore_payment_reconciliation
      SET next_check_at=CURRENT_TIMESTAMP(3)+INTERVAL 60 SECOND,attempts=attempts+1
      WHERE attempt_id=${job.attempt_id} AND state='pending'`);
    return job;
  }, { isolationLevel: "read committed" });
}

export async function processNextChassiCoreReconciliation(client: ChassiCoreValidraClient) {
  const db = await getDb();
  if (!db) throw new Error("chassicore_database_unavailable");
  const job = await claimReconciliation(db);
  if (!job) return false;
  try {
    const attempt = await loadAttempt(db, Number(job.attempt_id));
    if (!attempt) throw new Error("chassicore_payment_attempt_not_found");
    const result = await syncChassiCorePaymentAttempt(db, Number(job.attempt_id), client, false);
    if (result.reconciliation === "pending") {
      const seconds = Math.min(300, 15 * (2 ** Math.min(Number(job.attempts), 4)));
      await db.execute(sql`UPDATE chassicore_payment_reconciliation
        SET next_check_at=CURRENT_TIMESTAMP(3)+INTERVAL ${seconds} SECOND,last_error=NULL
        WHERE attempt_id=${job.attempt_id} AND state='pending'`);
    }
  } catch (error) {
    if (error instanceof ChassiCorePaymentReviewError) {
      console.error("[ChassiCore ValidraPay] Payment reconciliation requires review", { attemptId: Number(job.attempt_id), code: error.code });
      return true;
    }
    const code = safeErrorCode(error);
    const seconds = Math.min(300, 15 * (2 ** Math.min(Number(job.attempts), 4)));
    await db.execute(sql`UPDATE chassicore_payment_reconciliation
      SET next_check_at=CURRENT_TIMESTAMP(3)+INTERVAL ${seconds} SECOND,last_error=${code}
      WHERE attempt_id=${job.attempt_id} AND state='pending'`);
    console.error("[ChassiCore ValidraPay] Payment reconciliation will retry", { attemptId: Number(job.attempt_id), code });
  }
  return true;
}

export function startChassiCorePaymentWorker() {
  if (!chassiCoreReconciliationEnabled()) return;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const client = new ValidraPayClient();
      for (let index = 0; index < 5; index++) {
        if (!await processNextChassiCoreWebhookEvent(client)) break;
      }
      for (let index = 0; index < 5; index++) {
        if (!await processNextChassiCoreReconciliation(client)) break;
      }
    } catch (error) {
      console.error("[ChassiCore ValidraPay] Payment worker failed", { code: safeErrorCode(error) });
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void tick(), 15000);
  timer.unref();
  void tick();
}
