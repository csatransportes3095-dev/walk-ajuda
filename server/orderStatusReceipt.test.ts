import { beforeEach, describe, expect, it, vi } from "vitest";
import { orderStatusReceiptPath, parseReceiptOrderNumber, selectOrderStatusReceipt, type ReceiptHistoryRow } from "../shared/orderStatusReceipt";

const mocks = vi.hoisted(() => ({
  getDb: vi.fn(),
  requireCustomerSession: vi.fn(),
  hasRouteAccess: vi.fn(),
}));
vi.mock("./db", () => ({ getDb: mocks.getDb }));
vi.mock("./customerSession", () => ({ requireCustomerSession: mocks.requireCustomerSession }));
vi.mock("./customerAccess", () => ({ hasRouteAccess: mocks.hasRouteAccess }));
import { readOrderStatusReceipt } from "./orderStatusReceipt";

const owner = "11900000001";
const other = "11900000002";
const row = (id: number, status: string, orderNumber: number | null = 123, customerPhone = owner): ReceiptHistoryRow => ({
  id, status, orderNumber, customerPhone, approval: "approved", createdAt: new Date(id * 1000),
});
const history = [row(1, "recebido"), row(2, "pedido_entregue")];
const read = (rows = history, sessionPhone = owner, hiddenIndexes: number[] = []) =>
  selectOrderStatusReceipt({ history: rows, sessionPhone, hiddenIndexes, initialStatus: "recebido", orderNumber: 123 });

describe("status receipt locator and privacy", () => {
  it("uses a number as a locator, not an authentication token", () => {
    expect(orderStatusReceiptPath(123)).toBe("/pedido-status/123");
    expect(orderStatusReceiptPath(undefined)).toBe("/pedido-status");
    for (const value of [0, -1, 1.5, "001", "123?token=x", "2147483648", "x"]) {
      expect(parseReceiptOrderNumber(value)).toBeNull();
      expect(orderStatusReceiptPath(value)).toBe("/pedido-status");
    }
  });
  it("returns only the explicit public receipt projection, using the current status", () => {
    const withPrivate = [...history, { ...row(3, "cancelado"), note: "PRIVATE_NOTE", password: "PRIVATE_PASSWORD", authCode: "PRIVATE_AUTH" }];
    const result = read(withPrivate);
    expect(result).toEqual({ orderNumber: 123, status: "Pedido cancelado", updatedAt: new Date(3000).toISOString() });
    expect(JSON.stringify(result)).not.toContain("PRIVATE");
  });
  it("rejects another account and does not accept an ambiguous phone match", () => {
    expect(read(history, other)).toBeNull();
    expect(read([...history, row(3, "entregue", 123, other)])).toBeNull();
    expect(read(history, "1190000001")).toBeNull();
    expect(read(history, "55" + owner)?.status).toBe("Pedido entregue");
  });
  it("rejects hidden, unapproved, ambiguous and internal-only orders", () => {
    expect(read(history, owner, [0])).toBeNull();
    expect(read([history[0], { ...history[1], approval: "pending" }])).toBeNull();
    expect(read([...history, row(3, "recebido"), row(4, "entregue")])).toBeNull();
    expect(read([...history, row(3, "login_de_acesso")])).toBeNull();
  });
  it("does not reveal a free-form status or a sibling order", () => {
    expect(read([...history, row(3, "PRIVATE_STATUS")])?.status).toBe("Status atualizado");
    const siblings = [...history, row(3, "recebido", 456), row(4, "entregue", 456)];
    expect(read(siblings, owner, [0])?.orderNumber).toBe(123);
    expect(read(siblings, owner, [1])).toBeNull();
  });
});

function query(rows: unknown[]) {
  const limited = Promise.resolve(rows);
  const ordered = Object.assign(Promise.resolve(rows), { limit: () => limited });
  const result = Object.assign(Promise.resolve(rows), { limit: () => limited, orderBy: () => ordered });
  return { from: () => ({ where: () => result }) };
}

function fakeDb({ owners = [{ id: 1, blocked: 0, deletedAt: null }], registrations = [{ registrationId: 99 }], rows = history, hidden = [] as { index: number }[] } = {}) {
  return {
    select: vi.fn()
      .mockReturnValueOnce(query(owners))
      .mockReturnValueOnce(query(rows))
      .mockReturnValueOnce(query(hidden))
      .mockReturnValueOnce(query([{ key: "recebido" }])),
    selectDistinct: vi.fn().mockReturnValue(query(registrations)),
  };
}

describe("authenticated receipt service", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireCustomerSession.mockResolvedValue({ phone: owner });
    mocks.hasRouteAccess.mockResolvedValue({ allowed: true });
  });
  it("rejects missing or invalid authentication before any order lookup", async () => {
    mocks.requireCustomerSession.mockRejectedValue(new Error("unauthorized"));
    await expect(readOrderStatusReceipt("", 123)).rejects.toThrow("unauthorized");
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it("rejects restricted routes and duplicate identities before querying orders", async () => {
    const db = fakeDb();
    mocks.getDb.mockResolvedValue(db);
    mocks.hasRouteAccess.mockResolvedValue({ allowed: false });
    expect(await readOrderStatusReceipt("session", 123)).toBeNull();
    expect(db.selectDistinct).not.toHaveBeenCalled();

    const duplicate = fakeDb({ owners: [{ id: 1, blocked: 0, deletedAt: null }, { id: 2, blocked: 0, deletedAt: null }] });
    mocks.getDb.mockResolvedValue(duplicate);
    expect(await readOrderStatusReceipt("session", 123)).toBeNull();
    expect(duplicate.selectDistinct).not.toHaveBeenCalled();
  });
  it("reads only selected metadata and returns the current authorized status", async () => {
    const db = fakeDb();
    mocks.getDb.mockResolvedValue(db);
    expect(await readOrderStatusReceipt("session", 123)).toEqual({
      orderNumber: 123, status: "Pedido entregue", updatedAt: new Date(2000).toISOString(),
    });
    expect(mocks.requireCustomerSession).toHaveBeenCalledWith("session");
    expect(mocks.hasRouteAccess).toHaveBeenCalledWith(1, "acompanhar", db);
    expect(Object.keys(db.select.mock.calls[1][0]).sort()).toEqual(
      ["approval", "createdAt", "customerPhone", "id", "orderNumber", "status"].sort(),
    );
  });
  it("rejects wrong ownership, hidden orders and duplicate order registrations", async () => {
    mocks.getDb.mockResolvedValue(fakeDb({ rows: [row(1, "recebido", 123, other), row(2, "entregue", 123, other)] }));
    expect(await readOrderStatusReceipt("session", 123)).toBeNull();
    mocks.getDb.mockResolvedValue(fakeDb({ hidden: [{ index: 0 }] }));
    expect(await readOrderStatusReceipt("session", 123)).toBeNull();
    mocks.getDb.mockResolvedValue(fakeDb({ registrations: [{ registrationId: 99 }, { registrationId: 100 }] }));
    expect(await readOrderStatusReceipt("session", 123)).toBeNull();
  });
});
