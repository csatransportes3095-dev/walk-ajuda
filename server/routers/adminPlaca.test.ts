import { beforeEach, describe, expect, it, vi } from "vitest";
import { type SQL } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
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

function compileSql(query: SQL): string {
  return new MySqlDialect().sqlToQuery(query).sql;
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
      () => caller.updateSettings({ extensionEnabled: true, autoStoreAuthorizedRecords: false, defaultLotId: null }),
      () => caller.queueStatus({ lotId: 1, source: "extension" }),
      () => caller.enqueueExtensionCandidate({ lotId: 1, plate: "ABC1D23", model: "Corolla", year: 2022 }),
      () => caller.claimNext({ lotId: 1, source: "extension" }),
      () => caller.completeQueueItem({
        id: 1,
        leaseToken: "00000000-0000-4000-8000-000000000001",
        resultStatus: "matched",
      }),
      () => caller.processQueueItem({
        id: 1,
        leaseToken: "00000000-0000-4000-8000-000000000001",
      }),
      () => caller.submitCandidate({ lotId: 1, plate: "ABC1D23", model: "Corolla", year: 2022, source: "manual" }),
      () => caller.pendingCandidates({ page: 1, pageSize: 10 }),
      () => caller.confirmCandidate({ recordId: 1, authorizationConfirmed: true }),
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

  it("records explicit server-side authorization for automatic storage", async () => {
    const tx = {
      execute: vi.fn()
        .mockResolvedValueOnce(rows({ id: 1 }))
        .mockResolvedValue(header({ affectedRows: 1 })),
    };
    getDbMock.mockResolvedValue(transactionDb(tx));

    await expect(createCaller(adminCookie()).updateSettings({
      extensionEnabled: true,
      autoStoreAuthorizedRecords: true,
      defaultLotId: null,
    })).resolves.toEqual({ success: true });

    const update = tx.execute.mock.calls
      .map(([query]) => compileSql(query))
      .find((query) => query.includes("UPDATE admin_placa_config"));
    expect(update).toContain("autoStoreAuthorizedRecords");
    expect(tx.execute).toHaveBeenCalledTimes(4);
  });

  it("uses a TiDB-compatible alias for the stored counter", async () => {
    const execute = vi.fn()
      .mockResolvedValueOnce(rows({ storedTotal: 7 }))
      .mockResolvedValueOnce(rows())
      .mockResolvedValueOnce(rows());
    getDbMock.mockResolvedValue({ execute });

    const result = await createCaller(adminCookie()).dashboard();

    expect(result.stored).toBe(7);
    expect(compileSql(execute.mock.calls[0][0])).toContain("AS storedTotal");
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

  it("requires an explicit operator authorization attestation before storage", async () => {
    const caller = createCaller(adminCookie());
    const attempts = [
      Reflect.apply(caller.confirmCandidate, caller, [{ recordId: 9 }]),
      Reflect.apply(caller.confirmCandidate, caller, [{ recordId: 9, authorizationConfirmed: false }]),
    ];

    const results = await Promise.allSettled(attempts);

    expect(results.every((result) => result.status === "rejected" && result.reason.code === "BAD_REQUEST")).toBe(true);
    expect(getDbMock).not.toHaveBeenCalled();
  });

  it("confirms an authorized matched record into the vault and updates its lot in one transaction", async () => {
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

    const result = await createCaller(adminCookie()).confirmCandidate({
      recordId: 9,
      authorizationConfirmed: true,
    });

    expect(result).toEqual({ success: true, vaultId: 55, plate: "ABC1D23" });
    expect(db.transaction).toHaveBeenCalledOnce();
    expect(tx.execute).toHaveBeenCalledTimes(7);
    const statements = tx.execute.mock.calls.map(([query]) => new MySqlDialect().sqlToQuery(query));
    const recordUpdate = statements.find(({ sql: query }) => query.includes("UPDATE admin_placa_records"));
    const historyInsert = statements.find(({ sql: query }) => query.includes("INSERT INTO admin_placa_history"));
    expect(recordUpdate?.sql).toContain("authorizationConfirmedAt");
    expect(recordUpdate?.sql).toContain("authorizationConfirmedBy");
    expect(historyInsert?.params).toContain(JSON.stringify({
      recordId: 9,
      authorizationConfirmed: true,
      authorizationConfirmedBy: "placa-test-operator",
    }));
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
    const queries = execute.mock.calls.map(([query]) => compileSql(query));
    expect(queries.every((query) => query.includes("JOIN admin_placa_records r ON r.id=v.recordId"))).toBe(true);
    expect(queries.every((query) => query.includes("r.authorizationConfirmedAt IS NOT NULL"))).toBe(true);
  });

  it("requires a matrix for comparison searches and applies standalone sequential filtering", async () => {
    const execute = vi.fn()
      .mockResolvedValueOnce(rows())
      .mockResolvedValueOnce(rows({ total: 0 }));
    getDbMock.mockResolvedValue({ execute });
    const caller = createCaller(adminCookie());
    const filters = { page: 1, pageSize: 24, usageStatus: "all" as const };

    await expect(caller.searchVault({ ...filters, plateMatch: "exact" }))
      .rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(execute).not.toHaveBeenCalled();

    const result = await caller.searchVault({ ...filters, plateMatch: "sequential" });
    expect(result.total).toBe(0);
    const query = compileSql(execute.mock.calls[0][0]);
    const where = query.slice(query.indexOf("WHERE"), query.indexOf("ORDER BY"));
    expect(where).toContain("ABS(CAST(SUBSTRING(v.plateNormalized");
    expect(where).toContain("AS UNSIGNED) -");
    expect(where).not.toContain(" OR ");
  });

  it("limits one- and two-character filters to their selected difference count", async () => {
    for (const [plateMatch, differenceCount] of [["one", 1], ["two", 2]] as const) {
      const execute = vi.fn()
        .mockResolvedValueOnce(rows())
        .mockResolvedValueOnce(rows({ total: 0 }));
      getDbMock.mockResolvedValue({ execute });

      await createCaller(adminCookie()).searchVault({
        page: 1,
        pageSize: 24,
        plate: "ABC1D23",
        plateMatch,
      });

      const query = compileSql(execute.mock.calls[0][0]);
      const where = query.slice(query.indexOf("WHERE"), query.indexOf("ORDER BY"));
      expect(where).not.toContain(" OR ");
      expect(where).not.toContain("v.plateNormalized = ?");
      expect(where.trimEnd().endsWith(`)=${differenceCount}`)).toBe(true);
    }
  });

  it("does not include the exact matrix as an exception in sequential searches", async () => {
    const execute = vi.fn()
      .mockResolvedValueOnce(rows())
      .mockResolvedValueOnce(rows({ total: 0 }));
    getDbMock.mockResolvedValue({ execute });

    await createCaller(adminCookie()).searchVault({
      page: 1,
      pageSize: 24,
      plate: "ABC1D23",
      plateMatch: "sequential",
    });

    const query = compileSql(execute.mock.calls[0][0]);
    const where = query.slice(query.indexOf("WHERE"), query.indexOf("ORDER BY"));
    expect(where).toContain("ABS(CAST(SUBSTRING(v.plateNormalized");
    expect(where).not.toContain(" OR ");
  });

  it("rejects a non-empty model filter that cannot be normalized", async () => {
    const execute = vi.fn();
    getDbMock.mockResolvedValue({ execute });

    await expect(createCaller(adminCookie()).searchVault({
      page: 1,
      pageSize: 24,
      plateMatch: "all",
      model: "!!!",
    })).rejects.toMatchObject({ code: "BAD_REQUEST" });

    expect(execute).not.toHaveBeenCalled();
  });

  it("orders plate matches by difference count before recency", async () => {
    const execute = vi.fn()
      .mockResolvedValueOnce(rows())
      .mockResolvedValueOnce(rows({ total: 0 }));
    getDbMock.mockResolvedValue({ execute });

    await createCaller(adminCookie()).searchVault({
      page: 1,
      pageSize: 24,
      plate: "ABC1D23",
      plateMatch: "similar",
    });

    const query = compileSql(execute.mock.calls[0][0]);
    const orderBy = query.slice(query.lastIndexOf("ORDER BY"));
    const distancePosition = orderBy.indexOf("SUBSTRING(v.plateNormalized");
    const recencyPosition = orderBy.indexOf("v.storedAt DESC");
    expect(distancePosition).toBeGreaterThanOrEqual(0);
    expect(recencyPosition).toBeGreaterThan(distancePosition);
    expect(orderBy.indexOf("v.id DESC")).toBeGreaterThan(recencyPosition);
  });

  it("keeps vault status, lot counters and audit history in one transaction", async () => {
    const tx = {
      execute: vi.fn()
        .mockResolvedValueOnce(rows({ id: 7 }))
        .mockResolvedValueOnce(rows({ status: "available", version: 3 }))
        .mockResolvedValueOnce(header({ affectedRows: 1 }))
        .mockResolvedValueOnce(header({ affectedRows: 1 }))
        .mockResolvedValueOnce(header({ affectedRows: 1 }))
        .mockResolvedValueOnce(header({ affectedRows: 1 })),
    };
    const initialQuery = vi.fn().mockResolvedValue(rows({ lotId: 7 }));
    const db = transactionDb(tx, initialQuery);
    getDbMock.mockResolvedValue(db);

    await expect(createCaller(adminCookie()).setVaultStatus({
      id: 12,
      status: "used",
      version: 3,
    })).resolves.toEqual({ success: true });

    expect(db.transaction).toHaveBeenCalledOnce();
    expect(tx.execute).toHaveBeenCalledTimes(6);
    const queries = tx.execute.mock.calls.map(([query]) => compileSql(query));
    expect(compileSql(initialQuery.mock.calls[0][0])).toContain("r.authorizationConfirmedAt IS NOT NULL");
    expect(queries[1]).toContain("r.authorizationConfirmedAt IS NOT NULL");
    expect(queries.some((query) => query.includes("UPDATE admin_placa_vault"))).toBe(true);
    expect(queries.some((query) => query.includes("UPDATE admin_placa_lots"))).toBe(true);
    expect(queries.some((query) => query.includes("INSERT INTO admin_placa_history"))).toBe(true);
    expect(queries.some((query) => query.includes("INSERT INTO admin_placa_audit"))).toBe(true);
  });

  it("maps a concurrent duplicate vault insert to a conflict", async () => {
    const duplicateError = Object.assign(new Error("duplicate plate"), { code: "ER_DUP_ENTRY" });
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
        .mockRejectedValueOnce(duplicateError),
    };
    const db = transactionDb(tx, vi.fn().mockResolvedValue(rows({ lotId: 7 })));
    getDbMock.mockResolvedValue(db);

    await expect(createCaller(adminCookie()).confirmCandidate({
      recordId: 9,
      authorizationConfirmed: true,
    }))
      .rejects.toMatchObject({ code: "CONFLICT" });
    expect(tx.execute).toHaveBeenCalledTimes(3);
  });

  it("keeps generated simulation variants isolated from authorized records and the vault", async () => {
    const tx = { execute: vi.fn().mockResolvedValue(header({ affectedRows: 1 })) };
    getDbMock.mockResolvedValue(transactionDb(tx));

    const result = await createCaller(adminCookie()).simulate({
      referencePlate: "ABC1D23",
      mode: "one",
    });

    expect(result.items).toHaveLength(111);
    expect(result.items[0]).toMatchObject({ testId: "SIM-1", simulationOnly: true });
    expect(result.items.every((item) => item.simulationOnly)).toBe(true);
    const queries = tx.execute.mock.calls.map(([query]) => compileSql(query));
    expect(queries.some((query) => query.includes("INSERT INTO admin_placa_simulations"))).toBe(true);
    expect(queries.some((query) => /admin_placa_(records|vault)/.test(query))).toBe(false);
  });

  it("never processes fixture queue items into authorized records", async () => {
    const tx = {
      execute: vi.fn()
        .mockResolvedValueOnce(rows({ extensionEnabled: 1, autoStoreAuthorizedRecords: 1 }))
        .mockResolvedValueOnce(rows({ status: "running" }))
        .mockResolvedValueOnce(rows({
          id: 5,
          lotId: 7,
          plate: "ABC1D23",
          model: "Toyota Corolla",
          modelYear: 2022,
          source: "fixture",
          status: "claimed",
          leaseValid: 1,
        })),
    };
    const db = transactionDb(tx, vi.fn().mockResolvedValue(rows({ lotId: 7 })));
    getDbMock.mockResolvedValue(db);

    await expect(createCaller(adminCookie()).processQueueItem({
      id: 5,
      leaseToken: "00000000-0000-4000-8000-000000000001",
    })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });

    const queries = tx.execute.mock.calls.map(([query]) => compileSql(query));
    expect(queries.some((query) => query.includes("INSERT INTO admin_placa_records"))).toBe(false);
    expect(queries.some((query) => query.includes("INSERT INTO admin_placa_vault"))).toBe(false);
  });

  it("enqueues only a validated manual extension candidate for a running lot", async () => {
    const tx = {
      execute: vi.fn()
        .mockResolvedValueOnce(rows({ extensionEnabled: 1 }))
        .mockResolvedValueOnce(rows({ status: "running" }))
        .mockResolvedValueOnce(header({ insertId: 12 }))
        .mockResolvedValue(header({ affectedRows: 1 })),
    };
    getDbMock.mockResolvedValue(transactionDb(tx));

    const result = await createCaller(adminCookie()).enqueueExtensionCandidate({
      lotId: 7,
      plate: "abc-1d23",
      model: "Toyota Corolla",
      year: 2022,
    });

    expect(result).toEqual({ inserted: true, queueId: 12, source: "extension" });
    const queries = tx.execute.mock.calls.map(([query]) => compileSql(query));
    expect(queries.some((query) => query.includes("INSERT INTO admin_placa_queue"))).toBe(true);
    expect(queries.some((query) => /admin_placa_(records|vault)/.test(query))).toBe(false);
  });

  it("rejects manual extension queue entries while the extension is disabled", async () => {
    const tx = { execute: vi.fn().mockResolvedValueOnce(rows({ extensionEnabled: 0 })) };
    getDbMock.mockResolvedValue(transactionDb(tx));

    await expect(createCaller(adminCookie()).enqueueExtensionCandidate({
      lotId: 7,
      plate: "ABC1D23",
      model: "Toyota Corolla",
      year: 2022,
    })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });

    expect(tx.execute).toHaveBeenCalledOnce();
    expect(compileSql(tx.execute.mock.calls[0][0])).toContain("SELECT extensionEnabled");
  });

  it("processes a claimed manual extension item and auto-stores only when the server setting permits it", async () => {
    const tx = {
      execute: vi.fn().mockImplementation(async (query: SQL) => {
        const compiled = compileSql(query);
        if (compiled.includes("SELECT extensionEnabled, autoStoreAuthorizedRecords")) {
          return rows({ extensionEnabled: 1, autoStoreAuthorizedRecords: 1 });
        }
        if (compiled.includes("SELECT status FROM admin_placa_lots")) return rows({ status: "running" });
        if (compiled.includes("AS leaseValid")) {
          return rows({
            id: 5,
            lotId: 7,
            plate: "ABC1D23",
            model: "Toyota Corolla",
            modelYear: 2022,
            source: "extension",
            status: "claimed",
            leaseValid: 1,
          });
        }
        if (compiled.includes("SELECT extensionEnabled FROM admin_placa_config")) return rows({ extensionEnabled: 1 });
        if (compiled.includes("desiredModel, yearMode")) {
          return rows({
            id: 7,
            status: "running",
            desiredModel: "Toyota Corolla",
            yearMode: "any",
            yearFrom: null,
            yearTo: null,
          });
        }
        if (compiled.includes("FROM admin_placa_records")) return rows();
        if (compiled.includes("INSERT INTO admin_placa_records")) return header({ insertId: 33 });
        if (compiled.includes("INSERT INTO admin_placa_vault")) return header({ insertId: 44 });
        return header({ affectedRows: 1 });
      }),
    };
    const db = transactionDb(tx, vi.fn().mockResolvedValue(rows({ lotId: 7 })));
    getDbMock.mockResolvedValue(db);

    const result = await createCaller(adminCookie()).processQueueItem({
      id: 5,
      leaseToken: "00000000-0000-4000-8000-000000000001",
    });

    expect(result).toMatchObject({
      processed: true,
      status: "matched",
      stored: true,
      recordId: 33,
      vaultId: 44,
    });
    const queries = tx.execute.mock.calls.map(([query]) => compileSql(query));
    expect(queries.some((query) => query.includes("INSERT INTO admin_placa_vault"))).toBe(true);
    expect(queries.some((query) => query.includes("authorizationConfirmedAt=CURRENT_TIMESTAMP"))).toBe(true);
    expect(queries.some((query) => query.includes("UPDATE admin_placa_queue"))).toBe(true);
  });

  it("leaves a matched manual extension record pending when auto-storage is disabled", async () => {
    const tx = {
      execute: vi.fn()
        .mockResolvedValueOnce(rows({ extensionEnabled: 1, autoStoreAuthorizedRecords: 0 }))
        .mockResolvedValueOnce(rows({ status: "running" }))
        .mockResolvedValueOnce(rows({
          id: 6,
          lotId: 7,
          plate: "ABC1D24",
          model: "Toyota Corolla",
          modelYear: 2022,
          source: "extension",
          status: "claimed",
          leaseValid: 1,
        }))
        .mockResolvedValueOnce(rows({ extensionEnabled: 1 }))
        .mockResolvedValueOnce(rows({
          id: 7,
          status: "running",
          desiredModel: "Toyota Corolla",
          yearMode: "any",
          yearFrom: null,
          yearTo: null,
        }))
        .mockResolvedValueOnce(rows())
        .mockResolvedValueOnce(header({ insertId: 34 }))
        .mockResolvedValue(header({ affectedRows: 1 })),
    };
    const db = transactionDb(tx, vi.fn().mockResolvedValue(rows({ lotId: 7 })));
    getDbMock.mockResolvedValue(db);

    const result = await createCaller(adminCookie()).processQueueItem({
      id: 6,
      leaseToken: "00000000-0000-4000-8000-000000000002",
    });

    expect(result).toMatchObject({ processed: true, status: "matched", stored: false, recordId: 34 });
    const queries = tx.execute.mock.calls.map(([query]) => compileSql(query));
    expect(queries.some((query) => query.includes("INSERT INTO admin_placa_records"))).toBe(true);
    expect(queries.some((query) => query.includes("INSERT INTO admin_placa_vault"))).toBe(false);
  });
});
