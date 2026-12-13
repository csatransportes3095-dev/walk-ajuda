import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { h2AdsProxyPendingActivations, h2AdsProxyPool } from "../drizzle/schema";
const { getDb } = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock("./db", () => ({ getDb }));
import { isH2AdsProxyRejectionCategory, rejectH2AdsProxyActivation } from "./h2adsProxyActivation";

const input = { instanceId: 9, workerId: 7, poolId: 55, errorCategory: "proxy_connect_denied" };
function harness(candidate: unknown = { poolId: 55, status: "assigned", pendingInstanceId: 9, pendingPoolId: 55 }, instanceExists = true) {
  const dialect = new MySqlDialect();
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const deleted: unknown[] = [];
  const updates: Array<{ table: unknown; values: unknown }> = [];
  const tx = {
    execute: vi.fn(async statement => {
      queries.push(dialect.sqlToQuery(statement));
      return [queries.length === 1 ? instanceExists ? [{ id: 9 }] : [] : candidate ? [candidate] : []];
    }),
    delete: vi.fn(table => ({ where: vi.fn(async () => { deleted.push(table); }) })),
    update: vi.fn(table => ({ set: vi.fn(values => ({ where: vi.fn(async () => { updates.push({ table, values }); }) })) })),
  };
  getDb.mockResolvedValue({ transaction: vi.fn(fn => fn(tx)) });
  return { queries, tx, deleted, updates };
}

describe("H2ADS candidate rejection", () => {
  beforeEach(() => vi.clearAllMocks());
  it("discards only the pending candidate and preserves all current-route tables", async () => {
    const state = harness();
    expect(await rejectH2AdsProxyActivation(input)).toBe(true);
    expect(state.deleted).toEqual([h2AdsProxyPendingActivations]);
    expect(state.updates).toHaveLength(1);
    expect(state.updates[0].table).toBe(h2AdsProxyPool);
    expect(state.updates[0].values).toMatchObject({ status: "failed", lastErrorCategory: "proxy_connect_denied" });
    expect(state.queries[0].sql).toContain("FOR UPDATE");
    expect(state.queries[1].sql).toContain("assignment.workerId = ?");
    expect(state.queries[1].sql).toContain("run.workerId = assignment.workerId");
    expect(state.queries[1].sql).toContain("run.state = 'browser_open'");
    expect(state.queries[1].sql).toContain("pool.assignedInstanceId = ?");
    expect(state.queries[1].params).toEqual([55, 9, 7]);
  });
  it("does not discard an already promoted active proxy", async () => {
    const state = harness({ poolId: 55, status: "assigned", pendingInstanceId: null, pendingPoolId: null });
    expect(await rejectH2AdsProxyActivation(input)).toBe(false);
    expect(state.deleted).toEqual([]);
    expect(state.updates).toEqual([]);
  });
  it.each([
    { poolId: 55, status: "used", pendingInstanceId: 9, pendingPoolId: 55 },
    { poolId: 55, status: "available", pendingInstanceId: null, pendingPoolId: null },
    { poolId: 55, status: "assigned", pendingInstanceId: 10, pendingPoolId: 55 },
    { poolId: 55, status: "assigned", pendingInstanceId: 9, pendingPoolId: 56 },
  ])("does not mutate a stale or foreign candidate: %j", async candidate => {
    const state = harness(candidate);
    expect(await rejectH2AdsProxyActivation(input)).toBe(false);
    expect(state.deleted).toEqual([]);
    expect(state.updates).toEqual([]);
  });
  it("returns an idempotent ACK when the first rejection response was lost", async () => {
    const state = harness({ poolId: 55, status: "failed", pendingInstanceId: null, pendingPoolId: null });
    expect(await rejectH2AdsProxyActivation(input)).toBe(true);
    expect(state.deleted).toEqual([]);
    expect(state.updates).toEqual([]);
  });
  it("requires a matching assigned Worker with an open run", async () => {
    const state = harness(null);
    expect(await rejectH2AdsProxyActivation(input)).toBe(false);
    expect(state.tx.execute).toHaveBeenCalledTimes(2);
    expect(state.deleted).toEqual([]);
    expect(state.updates).toEqual([]);
  });
  it("does not mutate missing instances", async () => {
    const state = harness(undefined, false);
    expect(await rejectH2AdsProxyActivation(input)).toBe(false);
    expect(state.tx.execute).toHaveBeenCalledTimes(1);
    expect(state.updates).toEqual([]);
  });
  it("does not accept secrets or process/panel errors as proxy failures", async () => {
    expect(isH2AdsProxyRejectionCategory("verifier_unavailable")).toBe(true);
    for (const errorCategory of ["secret://user:password@proxy", "panel_http_503", "browser_session_closed", "browser_probe_busy", "browser_not_found", "proxy_google_challenge"]) {
      expect(isH2AdsProxyRejectionCategory(errorCategory)).toBe(false);
      expect(await rejectH2AdsProxyActivation({ ...input, errorCategory })).toBe(false);
    }
    expect(getDb).not.toHaveBeenCalled();
  });
  it.each([0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1])("rejects invalid identifiers before accessing the database: %s", async poolId => {
    expect(await rejectH2AdsProxyActivation({ ...input, poolId })).toBe(false);
    expect(getDb).not.toHaveBeenCalled();
  });
});
