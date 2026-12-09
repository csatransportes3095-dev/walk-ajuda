import { beforeEach, describe, expect, it, vi } from "vitest";
import jwt from "jsonwebtoken";

const { getDbMock } = vi.hoisted(() => ({ getDbMock: vi.fn() }));

vi.mock("../db", () => ({ getDb: getDbMock }));
vi.mock("../adminJwt", () => ({ getAdminJwtSecret: () => "admin-placa-test-secret" }));

import { adminPlacaRouter } from "./adminPlaca";

const JWT_SECRET = "admin-placa-test-secret";

function createCaller(cookie = "") {
  return adminPlacaRouter.createCaller({
    user: null,
    req: { headers: { cookie }, socket: { remoteAddress: "127.0.0.1" } },
    res: { clearCookie: vi.fn(), cookie: vi.fn() },
  } as never);
}

function adminCookie() {
  const token = jwt.sign({ sub: "placa-test-operator", role: "admin" }, JWT_SECRET);
  return `admin_token=${token}`;
}

function rows(...values: Array<Record<string, unknown>>) {
  return [values, []] as const;
}

function header(value: Record<string, number>) {
  return [value, []] as const;
}

function transactionDb(tx: { execute: ReturnType<typeof vi.fn> }, execute = vi.fn()) {
  return {
    execute,
    transaction: vi.fn(async (work: (executor: typeof tx) => Promise<unknown>) => work(tx)),
  };
}

describe("adminPlacaRouter", () => {
  beforeEach(() => {
    getDbMock.mockReset();
  });

  it("protects every endpoint with the independent admin session", async () => {
    const caller = createCaller();
    const attempts: Array<() => Promise<unknown>> = [
      () => caller.dashboard(),
      () => caller.listLots({ page: 1, pageSize: 10 }),
      () => caller.createLot({
        name: "Lote teste",
        referencePlate: "ABC1D23",
        desiredModel: "Corolla",
        yearMode: "any",
        yearFrom: null,
        yearTo: null,
        targetCount: 100,
      }),
      () => caller.setLotStatus({ id: 1, status: "running", version: 0 }),
      () => caller.settings(),
      () => caller.updateSettings({ extensionEnabled: true, defaultLotId: null }),
      () => caller.submitCandidate({ lotId: 1, plate: "ABC1D23", model: "Corolla", year: 2022, source: "manual" }),
      () => caller.pendingCandidates({ page: 1, pageSize: 10 }),
      () => caller.confirmCandidate({ recordId: 1 }),
      () => caller.searchVault({ page: 1, pageSize: 10, plateMatch: "all", usageStatus: "all" }),
      () => caller.setVaultStatus({ id: 1, status: "used", version: 0 }),
      () => caller.history({ page: 1, pageSize: 10 }),
      () => caller.simulate({ referencePlate: "ABC1D23", mode: "one" }),
      () => caller.reviewSimulation({
        runId: "00000000-0000-4000-8000-000000000001",
        testId: "SIM-1",
        plate: "ABC1D24",
        outcome: "found",
      }),
      () => caller.simulationHistory({ page: 1, pageSize: 10 }),
    ];

    const results = await Promise.allSettled(attempts.map((attempt) => attempt()));

    expect(results).toHaveLength(attempts.length);
    expect(results.every((result) => result.status === "rejected" && result.reason.code === "FORBIDDEN")).toBe(true);
    expect(getDbMock).not.toHaveBeenCalled();
  });

  it("allows a valid admin session through the guard before reporting database unavailability", async () => {
    getDbMock.mockResolvedValue(null);

    await expect(createCaller(adminCookie()).dashboard()).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" });

    expect(getDbMock).toHaveBeenCalledOnce();
  });

  it("creates a lot and records the change in the same transaction", async () => {
    const tx = {
      execute: vi.fn()
        .mockResolvedValueOnce(header({ insertId: 21 }))
        .mockResolvedValue(header({ affectedRows: 1 })),
    };
    const db = transactionDb(tx);
    getDbMock.mockResolvedValue(db);

    const result = await createCaller(adminCookie()).createLot({
      name: "Corolla 2020-2024",
      referencePlate: "ABC1D23",
      desiredModel: "Toyota Corolla",
      yearMode: "range",
      yearFrom: 2020,
      yearTo: 2024,
      targetCount: 500,
    });

    expect(result).toEqual({ id: 21 });
    expect(db.transaction).toHaveBeenCalledOnce();
    expect(tx.execute).toHaveBeenCalledTimes(3);
  });

  it("rejects a stale lot version before changing its status", async () => {
    const tx = { execute: vi.fn().mockResolvedValueOnce(rows({ status: "running", version: 3 })) };
    getDbMock.mockResolvedValue(transactionDb(tx));

    await expect(createCaller(adminCookie()).setLotStatus({
      id: 7,
      status: "paused",
      version: 2,
    })).rejects.toMatchObject({ code: "CONFLICT" });

    expect(tx.execute).toHaveBeenCalledOnce();
  });

  it("detects an already registered plate and updates the duplicate counters transactionally", async () => {
    const tx = {
      execute: vi.fn()
        .mockResolvedValueOnce(rows({
          id: 7, status: "running", desiredModel: "Corolla",
          yearMode: "any", yearFrom: null, yearTo: null,
        }))
        .mockResolvedValueOnce(rows({ id: 42, status: "stored" }))
        .mockResolvedValue(header({ affectedRows: 1 })),
    };
    getDbMock.mockResolvedValue(transactionDb(tx));

    const result = await createCaller(adminCookie()).submitCandidate({
      lotId: 7,
      plate: "ABC1D23",
      model: "Toyota Corolla",
      year: 2022,
      source: "manual",
    });

    expect(result).toMatchObject({ status: "duplicate", recordId: 42 });
    expect(tx.execute).toHaveBeenCalledTimes(5);
  });

  it("confirms a matched record into the vault and updates its lot in one transaction", async () => {
    const tx = {
      execute: vi.fn()
        .mockResolvedValueOnce(rows({ status: "running" }))
        .mockResolvedValueOnce(rows({
          id: 9,
          lotId: 7,
          plate: "ABC1D23",
          plateNormalized: "ABC1D23",
          model: "Toyota Corolla",
          modelNormalized: "TOYOTA COROLLA",
          modelYear: 2022,
          matchStatus: "matched",
          status: "pending",
        }))
        .mockResolvedValueOnce(header({ insertId: 55 }))
        .mockResolvedValueOnce(header({ affectedRows: 1 }))
        .mockResolvedValue(header({ affectedRows: 1 })),
    };
    const db = transactionDb(tx, vi.fn().mockResolvedValue(rows({ lotId: 7 })));
    getDbMock.mockResolvedValue(db);

    const result = await createCaller(adminCookie()).confirmCandidate({ recordId: 9 });

    expect(result).toEqual({ success: true, vaultId: 55, plate: "ABC1D23" });
    expect(db.transaction).toHaveBeenCalledOnce();
    expect(tx.execute).toHaveBeenCalledTimes(7);
  });

  it("returns paginated vault rows with a deterministic plate distance", async () => {
    const execute = vi.fn()
      .mockResolvedValueOnce(rows({
        id: 1,
        recordId: 2,
        lotId: 3,
        lotName: "Corolla 2022",
        plate: "ABC1D24",
        model: "Toyota Corolla",
        modelYear: 2022,
        status: "available",
        storedAt: "2025-01-01 10:00:00",
        lastUsedAt: null,
        version: 0,
      }))
      .mockResolvedValueOnce(rows({ total: 1 }));
    getDbMock.mockResolvedValue({ execute });

    const result = await createCaller(adminCookie()).searchVault({
      page: 1,
      pageSize: 24,
      plate: "ABC1D23",
      plateMatch: "similar",
      usageStatus: "available",
    });

    expect(result.total).toBe(1);
    expect(result.items[0]).toMatchObject({ plate: "ABC1D24", plateDifference: 1, status: "available" });
    expect(execute).toHaveBeenCalledTimes(2);
  });
});
