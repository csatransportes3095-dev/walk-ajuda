import { TRPCError } from "@trpc/server";
import { and, asc, eq, sql } from "drizzle-orm";
import { customers, hiddenSubOrders, orderStatusHistory, orderStatusTypes } from "../drizzle/schema";
import { getDb } from "./db";
import { requireCustomerSession } from "./customerSession";
import { hasRouteAccess } from "./customerAccess";
import { receiptPhone, selectOrderStatusReceipt, type OrderStatusReceipt } from "../shared/orderStatusReceipt";

/** Read-only, session-scoped endpoint. No order credentials, notes or attachments are queried. */
export async function readOrderStatusReceipt(cpToken: string, orderNumber: number): Promise<OrderStatusReceipt | null> {
  const identity = await requireCustomerSession(cpToken);
  const phone = receiptPhone(identity.phone);
  if (!phone) return null;
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Consulta indisponível." });

  // Resolve only exact canonical phone matches (with optional Brazilian DDI).
  // A duplicate identity is ambiguous and must not grant access.
  const owners = await db.select({ id: customers.id, blocked: customers.blocked, deletedAt: customers.deletedAt })
    .from(customers)
    .where(sql`REGEXP_REPLACE(${customers.phone}, '[^0-9]', '') IN (${phone}, ${"55" + phone})`)
    .limit(2);
  if (owners.length !== 1 || owners[0].blocked !== 0 || owners[0].deletedAt) return null;
  if (!(await hasRouteAccess(owners[0].id, "acompanhar", db)).allowed) return null;

  const registrations = await db.selectDistinct({ registrationId: orderStatusHistory.registrationId })
    .from(orderStatusHistory).where(eq(orderStatusHistory.orderNumber, orderNumber)).limit(2);
  if (registrations.length !== 1) return null;
  const registrationId = registrations[0].registrationId;
  const [history, hidden, initial] = await Promise.all([
    db.select({
      id: orderStatusHistory.id, orderNumber: orderStatusHistory.orderNumber,
      customerPhone: orderStatusHistory.customerPhone, status: orderStatusHistory.status,
      approval: orderStatusHistory.approval, createdAt: orderStatusHistory.createdAt,
    }).from(orderStatusHistory).where(eq(orderStatusHistory.registrationId, registrationId))
      .orderBy(asc(orderStatusHistory.createdAt), asc(orderStatusHistory.id)),
    db.select({ index: hiddenSubOrders.subOrderIndex }).from(hiddenSubOrders)
      .where(eq(hiddenSubOrders.registrationId, registrationId)),
    db.select({ key: orderStatusTypes.key }).from(orderStatusTypes)
      .where(and(eq(orderStatusTypes.isActive, 1), eq(orderStatusTypes.isGlobal, 1)))
      .orderBy(asc(orderStatusTypes.sortOrder), asc(orderStatusTypes.id)).limit(1),
  ]);
  return selectOrderStatusReceipt({
    orderNumber, sessionPhone: phone, history, hiddenIndexes: hidden.map(row => row.index),
    initialStatus: initial[0]?.key ?? "recebido",
  });
}
