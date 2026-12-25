import { describe, expect, it, vi } from "vitest";
import { withCommissionWriteLock } from "./referralCommissionBatch";
type Db = Parameters<typeof withCommissionWriteLock>[0];

function connection(result: number | null = 1) {
  return { query: vi.fn().mockResolvedValueOnce([[{acquired: result}], []])
    .mockResolvedValueOnce([[{released: 1}], []]), release: vi.fn(), destroy: vi.fn() };
}
function database(pool: unknown) { return {$client: pool} as Db; }

describe("commission lock pool compatibility", () => {
  it("never invokes callback-style getConnection directly", async () => {
    const conn = connection();
    const promisePool = {getConnection: vi.fn().mockResolvedValue(conn)};
    const rawPool = {getConnection: vi.fn(() => { throw new Error("callback required"); }),
      promise: vi.fn(() => promisePool)};
    const operation = vi.fn().mockResolvedValue("ok");
    await expect(withCommissionWriteLock(database(rawPool),operation)).resolves.toBe("ok");
    expect(rawPool.getConnection).not.toHaveBeenCalled();
    expect(rawPool.promise).toHaveBeenCalledOnce();
    expect(operation).toHaveBeenCalledOnce();
    expect(conn.query).toHaveBeenCalledTimes(2);
    expect(conn.release).toHaveBeenCalledOnce();
    expect(conn.destroy).not.toHaveBeenCalled();
  });
  it("fails closed if the connection is undefined without masking the failure", async () => {
    const operation = vi.fn();
    await expect(withCommissionWriteLock(database({getConnection:vi.fn().mockResolvedValue(undefined)}),operation))
      .rejects.toThrow("Conexão de bloqueio financeiro indisponível");
    expect(operation).not.toHaveBeenCalled();
  });
  it("releases a connection without running writes if the lock times out", async () => {
    const conn = connection(0);
    const operation = vi.fn();
    await expect(withCommissionWriteLock(database({getConnection:vi.fn().mockResolvedValue(conn)}),operation)).rejects.toThrow();
    expect(operation).not.toHaveBeenCalled();
    expect(conn.release).toHaveBeenCalledOnce();
  });
  it("discards a connection if lock acquisition returns null or fails", async () => {
    const bad = connection(null);
    const operation = vi.fn();
    await expect(withCommissionWriteLock(database({getConnection:vi.fn().mockResolvedValue(bad)}),operation)).rejects.toThrow();
    expect(operation).not.toHaveBeenCalled();
    expect(bad.destroy).toHaveBeenCalledOnce();
    const broken = connection();
    broken.query.mockReset().mockRejectedValue(new Error("connection lost"));
    await expect(withCommissionWriteLock(database({getConnection:vi.fn().mockResolvedValue(broken)}),operation)).rejects.toThrow("connection lost");
    expect(broken.destroy).toHaveBeenCalledOnce();
    expect(operation).not.toHaveBeenCalled();
  });
  it("unlocks on operation failure and discards the connection if unlocking fails", async () => {
    const conn = connection();
    await expect(withCommissionWriteLock(database({getConnection:vi.fn().mockResolvedValue(conn)}),async()=>{throw Error("rollback");})).rejects.toThrow("rollback");
    expect(conn.query).toHaveBeenCalledTimes(2);
    expect(conn.release).toHaveBeenCalledOnce();
    const broken = connection();
    broken.query.mockReset().mockResolvedValueOnce([[{acquired:1}],[]]).mockRejectedValueOnce(new Error("unlock failed"));
    await expect(withCommissionWriteLock(database({getConnection:vi.fn().mockResolvedValue(broken)}),async()=>42)).resolves.toBe(42);
    expect(broken.destroy).toHaveBeenCalledOnce();
  });
});
