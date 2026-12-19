import jwt from "jsonwebtoken";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Connection } from "mysql2/promise";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const database = vi.hoisted(() => ({
  insert: vi.fn(), update: vi.fn(), select: vi.fn(), transaction: vi.fn(),
}));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: () => database }));

import { products, productOptions } from "../drizzle/schema";
import { migrateStorefrontCardBackground } from "../scripts/apply-storefront-card-background-migration";
import { cloneProductComplete } from "./db";
import { appRouter } from "./routers";

const adminSecret = "storefront-background-unit-test-secret-only";
const writes: Array<{ kind: "insert" | "update"; table: unknown; values: Record<string, unknown> }> = [];
const readResults: unknown[][] = [];

function caller(authenticated = true) {
  const token = jwt.sign({ sub: "background-test", role: "admin" }, adminSecret);
  return appRouter.createCaller({
    user: null,
    req: { headers: { cookie: authenticated ? `admin_token=${token}` : "" } } as any,
    res: {} as any,
  });
}

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "mysql://unit:unit@127.0.0.1:1/storefront_background_unit");
  vi.stubEnv("JWT_SECRET", adminSecret);
  writes.length = 0;
  readResults.length = 0;
  vi.clearAllMocks();
  database.insert.mockImplementation(table => ({
    values: async (values: Record<string, unknown>) => {
      writes.push({ kind: "insert", table, values });
      return [{ insertId: 100 + writes.length }];
    },
  }));
  database.update.mockImplementation(table => ({
    set: (values: Record<string, unknown>) => ({
      where: async () => { writes.push({ kind: "update", table, values }); },
    }),
  }));
  database.select.mockImplementation(() => {
    const result = Promise.resolve(readResults.shift() ?? []);
    const query = Object.assign(result, {
      where: () => query, orderBy: () => query, limit: () => query,
    });
    return { from: () => query };
  });
  database.transaction.mockImplementation(action => action(database));
});

afterEach(() => vi.unstubAllEnvs());

describe("storefront background administrative persistence", () => {
  it("persists a product background while creating the product", async () => {
    readResults.push([{ id: 101, name: "Produto de teste" }]);
    const result = await caller().products.create({
      name: "Produto de teste", cardBackgroundImageUrl: "https://example.com/background.webp", cardBackgroundOpacity: 20,
    });
    expect(result.success).toBe(true);
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ table: products, values: {
      cardBackgroundImageUrl: "https://example.com/background.webp", cardBackgroundOpacity: 20,
    } });
  });

  it("preserves explicit image removal and zero opacity when creating an option", async () => {
    readResults.push([{ id: 101 }]);
    const result = await caller().productOptions.create({
      productId: 1, label: "Opção de teste", price: "600,00", cardBackgroundImageUrl: "", cardBackgroundOpacity: 0,
    });
    expect(result.success).toBe(true);
    expect(writes[0]).toMatchObject({ table: productOptions, values: {
      cardBackgroundImageUrl: "", cardBackgroundOpacity: 0,
    } });
  });

  it("keeps legacy product creation without a background", async () => {
    readResults.push([{ id: 101 }]);
    await caller().products.create({ name: "Produto sem fundo" });
    expect(writes[0].values).toMatchObject({ cardBackgroundImageUrl: null, cardBackgroundOpacity: null });
  });

  it("clears product fields and restores option inheritance using null", async () => {
    await caller().products.update({ id: 1, cardBackgroundImageUrl: null, cardBackgroundOpacity: null });
    await caller().productOptions.update({ id: 2, cardBackgroundImageUrl: null, cardBackgroundOpacity: null });
    expect(writes.map(write => write.values)).toEqual([
      { cardBackgroundImageUrl: null, cardBackgroundOpacity: null },
      { cardBackgroundImageUrl: null, cardBackgroundOpacity: null },
    ]);
  });

  it("preserves explicit empty URL and zero opacity on update", async () => {
    await caller().productOptions.update({ id: 2, cardBackgroundImageUrl: "", cardBackgroundOpacity: 0 });
    expect(writes[0].values).toEqual({ cardBackgroundImageUrl: "", cardBackgroundOpacity: 0 });
  });

  it("does not reset background settings when unrelated fields are updated", async () => {
    await caller().products.update({ id: 1, description: "Texto revisado" });
    await caller().productOptions.update({ id: 2, price: "700,00" });
    expect(writes.map(write => write.values)).toEqual([{ description: "Texto revisado" }, { price: "700,00" }]);
  });

  for (const [route, input] of [
    ["products.create", { name: "Produto" }],
    ["products.update", { id: 1 }],
    ["productOptions.create", { productId: 1, label: "Opção", price: "10,00" }],
    ["productOptions.update", { id: 2 }],
  ] as const) {
    it(`validates image URL and opacity before writes through ${route}`, async () => {
      const [resource, method] = route.split(".");
      const invoke = (fields: Record<string, unknown>) => (caller() as any)[resource][method]({ ...input, ...fields });
      for (const fields of [
        { cardBackgroundImageUrl: "javascript:alert(1)" },
        { cardBackgroundImageUrl: "https://user:secret@example.com/image.png" },
        { cardBackgroundImageUrl: "/" + "a".repeat(2048) },
        { cardBackgroundOpacity: -1 },
        { cardBackgroundOpacity: 101 },
        { cardBackgroundOpacity: 1.5 },
      ]) await expect(invoke(fields)).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect(writes).toEqual([]);
    });
  }

  it("keeps background changes behind administrator authentication", async () => {
    await expect(caller(false).products.update({ id: 1, cardBackgroundImageUrl: "/image.png", cardBackgroundOpacity: 50 }))
      .rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(writes).toEqual([]);
  });

  it("copies product and option backgrounds when cloning without losing overrides", async () => {
    const source = { id: 1, name: "Fonte", sortOrder: 0, cardBackgroundImageUrl: "/wallpaper.webp", cardBackgroundOpacity: 35 };
    const option = { id: 2, productId: 1, label: "Opção", price: "600,00", cardBackgroundImageUrl: "", cardBackgroundOpacity: 0 };
    readResults.push([source], [{ name: "Fonte", sortOrder: 0 }], [option], [], [], [], [{ ...source, id: 101 }]);
    await cloneProductComplete(1);
    expect(writes).toHaveLength(2);
    expect(writes[0]).toMatchObject({ table: products, values: { cardBackgroundImageUrl: "/wallpaper.webp", cardBackgroundOpacity: 35, isActive: 0 } });
    expect(writes[1]).toMatchObject({ table: productOptions, values: { cardBackgroundImageUrl: "", cardBackgroundOpacity: 0 } });
  });
});

function migrationConnection(options: { duplicateRace?: boolean; failAdd?: boolean; ignoreAdd?: boolean } = {}) {
  const columns = new Map<string, { Type: string; Null: string }>();
  const additions: string[] = [];
  const query = vi.fn(async (statement: string, parameters?: string[]) => {
    const show = statement.match(/^SHOW COLUMNS FROM `(products|productOptions)` LIKE \?$/);
    if (show) {
      const value = columns.get(`${show[1]}.${parameters?.[0]}`);
      return [value ? [value] : []];
    }
    const alter = statement.match(/^ALTER TABLE `(products|productOptions)` ADD COLUMN `(cardBackgroundImageUrl|cardBackgroundOpacity)` (TEXT|INT) NULL$/);
    if (!alter) throw new Error(`Unexpected SQL in additive migration: ${statement}`);
    if (options.failAdd) throw new Error("DDL permission denied");
    const key = `${alter[1]}.${alter[2]}`;
    additions.push(key);
    if (!options.ignoreAdd) columns.set(key, { Type: alter[3].toLowerCase(), Null: "YES" });
    if (options.duplicateRace) throw Object.assign(new Error("Concurrent column creation"), { code: "ER_DUP_FIELDNAME" });
    return [{ affectedRows: 0 }];
  });
  return { connection: { query } as unknown as Connection, columns, additions };
}

describe("storefront background additive migration", () => {
  it("adds four nullable columns and does nothing on a repeated run", async () => {
    const state = migrationConnection();
    await migrateStorefrontCardBackground(state.connection);
    expect(state.columns.size).toBe(4);
    expect(state.additions).toHaveLength(4);
    await migrateStorefrontCardBackground(state.connection);
    expect(state.additions).toHaveLength(4);
  });

  it("accepts a concurrent instance adding the same columns", async () => {
    const state = migrationConnection({ duplicateRace: true });
    await expect(migrateStorefrontCardBackground(state.connection)).resolves.toBeUndefined();
    expect(state.columns.size).toBe(4);
  });

  it("propagates DDL errors instead of allowing startup with missing columns", async () => {
    const state = migrationConnection({ failAdd: true });
    await expect(migrateStorefrontCardBackground(state.connection)).rejects.toThrow("DDL permission denied");
  });

  it("confirms columns exist after an apparently successful ALTER", async () => {
    const state = migrationConnection({ ignoreAdd: true });
    await expect(migrateStorefrontCardBackground(state.connection)).rejects.toThrow("products.cardBackgroundImageUrl ausente ou incompatível");
  });

  it("rejects incompatible existing columns without modifying them", async () => {
    const state = migrationConnection();
    state.columns.set("products.cardBackgroundImageUrl", { Type: "int", Null: "YES" });
    await expect(migrateStorefrontCardBackground(state.connection)).rejects.toThrow("ausente ou incompatível");
    expect(state.additions).toEqual([]);
  });
});

describe.skipIf(process.platform === "win32")("storefront background startup gate", () => {
  for (const migrationExit of [0, 9]) {
    it(`starts the server only after a successful migration (exit ${migrationExit})`, () => {
      const directory = mkdtempSync(path.join(tmpdir(), "storefront-background-boot-"));
      const marker = path.join(directory, "server-started");
      try {
        const pnpm = path.join(directory, "pnpm");
        const node = path.join(directory, "node");
        // Stub every boot operation: this test never runs migrations or connects to a database.
        writeFileSync(pnpm, '#!/bin/sh\ncase "$*" in *apply-storefront-card-background-migration.ts*) exit "$STOREFRONT_MIGRATION_EXIT";; esac\nexit 0\n');
        writeFileSync(node, '#!/bin/sh\nprintf started > "$STOREFRONT_SERVER_MARKER"\n');
        chmodSync(pnpm, 0o755);
        chmodSync(node, 0o755);
        const result = spawnSync("sh", [path.resolve(import.meta.dirname, "../scripts/render-start.sh")], {
          encoding: "utf8",
          env: { ...process.env, PATH: `${directory}${path.delimiter}${process.env.PATH || ""}`,
            STOREFRONT_MIGRATION_EXIT: String(migrationExit), STOREFRONT_SERVER_MARKER: marker },
        });
        expect(result.error).toBeUndefined();
        if (migrationExit === 0) {
          expect(result.status).toBe(0);
          expect(existsSync(marker)).toBe(true);
        } else {
          expect(result.status).toBe(1);
          expect(result.stderr).toContain("servidor não será iniciado com colunas ausentes");
          expect(existsSync(marker)).toBe(false);
        }
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    });
  }
});
