import { TRPCError } from "@trpc/server";
import { sql, type SQL } from "drizzle-orm";
import { parse as parseCookieHeader } from "cookie";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { getDb } from "../db";
import { getAdminJwtSecret } from "../adminJwt";
import { adminProcedure, router } from "../_core/trpc";
import type { TrpcContext } from "../_core/context";

// Registros de veículos próprios ou previamente autorizados.
// A referência é interna e não é uma placa de trânsito.
const reference = z.string().trim().toUpperCase().regex(/^FROTA-[0-9]{1,12}$/, "Use o identificador interno FROTA seguido de números.");
const model = z.string().trim().min(1).max(140);
const year = z.number().int().min(1886).max(2100);
const status = z.enum(["pending", "reviewed"]);
const id = z.number().int().positive();
const listInput = z.object({
  reference: reference.optional(),
  model: z.string().trim().max(140).optional(),
  yearMin: year.optional(),
  yearMax: year.optional(),
  status: z.enum(["all", "pending", "reviewed"]).default("all"),
  page: z.number().int().min(1).max(100000).default(1),
}).refine(v => v.yearMin == null || v.yearMax == null || v.yearMin <= v.yearMax, {
  message: "O ano inicial não pode ser maior que o final.",
});

type Status = z.infer<typeof status>;
type VehicleRow = {
  id: number; reference: string; model: string; modelYear: number;
  basis: "own" | "authorized"; authorizationRef: string; status: Status;
  createdAt: Date | string; reviewedAt: Date | string | null; version: number;
};
type AuditRow = { id: number; action: "created" | "reviewed" | "reopened"; actor: string; createdAt: Date | string };

async function requireDb() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco de dados indisponível." });
  return db;
}
function adminActor(ctx: TrpcContext): string {
  const token = parseCookieHeader(ctx.req.headers.cookie || "").admin_token;
  const secret = getAdminJwtSecret();
  if (!token || !secret) throw new TRPCError({ code: "FORBIDDEN" });
  try {
    const claims = jwt.verify(token, secret);
    if (typeof claims === "string" || claims.role !== "admin") throw new Error("invalid role");
    return typeof claims.sub === "string" ? claims.sub.slice(0, 128) : "admin";
  } catch {
    throw new TRPCError({ code: "FORBIDDEN" });
  }
}
function rows<T>(result: unknown): T[] {
  return (result as [T[], unknown])[0];
}
function affected(result: unknown) {
  return Number((result as [{ affectedRows: number }, unknown])[0].affectedRows);
}
function duplicate(error: unknown): boolean {
  const e = error as { code?: string; cause?: { code?: string } } | undefined;
  return e?.code === "ER_DUP_ENTRY" || e?.cause?.code === "ER_DUP_ENTRY";
}

export const adminPlacaRouter = router({
  list: adminProcedure.input(listInput).query(async ({ input }) => {
    const db = await requireDb();
    const conditions: SQL[] = [];
    if (input.reference) conditions.push(sql`reference = ${input.reference}`);
    if (input.model) conditions.push(sql`LOCATE(UPPER(${input.model}), UPPER(model)) > 0`);
    if (input.yearMin !== undefined) conditions.push(sql`modelYear >= ${input.yearMin}`);
    if (input.yearMax !== undefined) conditions.push(sql`modelYear <= ${input.yearMax}`);
    if (input.status !== "all") conditions.push(sql`status = ${input.status}`);
    const where = conditions.length ? sql`WHERE ${sql.join(conditions, sql` AND `)}` : sql``;
    const pageSize = 24;
    const offset = (input.page - 1) * pageSize;
    const [itemsResult, filteredResult, countsResult] = await Promise.all([
      db.execute(sql`SELECT id, reference, model, modelYear, basis, authorizationRef, status, createdAt, reviewedAt, version FROM admin_vehicle_registry ${where} ORDER BY createdAt DESC, id DESC LIMIT ${pageSize} OFFSET ${offset}`),
      db.execute(sql`SELECT COUNT(*) AS total FROM admin_vehicle_registry ${where}`),
      db.execute(sql`SELECT COUNT(*) AS total, SUM(status='pending') AS pending, SUM(status='reviewed') AS reviewed FROM admin_vehicle_registry`),
    ]);
    const counts = rows<{ total: number; pending: number | null; reviewed: number | null }>(countsResult)[0];
    return {
      items: rows<VehicleRow>(itemsResult),
      filteredCount: Number(rows<{ total: number }>(filteredResult)[0]?.total || 0),
      counts: { total: Number(counts?.total || 0), pending: Number(counts?.pending || 0), reviewed: Number(counts?.reviewed || 0) },
      pageSize,
    };
  }),
  create: adminProcedure.input(z.object({
    reference, model, modelYear: year,
    basis: z.enum(["own", "authorized"]),
    authorizationRef: z.string().trim().min(3).max(100).regex(/^[\p{L}\p{N} /_.-]+$/u, "Informe uma referência documental interna."),
    confirmed: z.literal(true),
  })).mutation(async ({ input, ctx }) => {
    const db = await requireDb();
    const actor = adminActor(ctx);
    try {
      return await db.transaction(async tx => {
        const result = await tx.execute(sql`INSERT INTO admin_vehicle_registry (reference, model, modelYear, basis, authorizationRef) VALUES (${input.reference}, ${input.model}, ${input.modelYear}, ${input.basis}, ${input.authorizationRef})`);
        const entryId = Number((result as unknown as [{ insertId: number }, unknown])[0].insertId);
        if (!entryId) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível registrar o veículo." });
        await tx.execute(sql`INSERT INTO admin_vehicle_registry_audit (entryId, action, actor) VALUES (${entryId}, 'created', ${actor})`);
        return { id: entryId };
      });
    } catch (error) {
      if (duplicate(error)) throw new TRPCError({ code: "CONFLICT", message: "Esta referência interna já foi cadastrada." });
      throw error;
    }
  }),
  setStatus: adminProcedure.input(z.object({
    id, status, version: z.number().int().min(0),
  })).mutation(async ({ input, ctx }) => {
    const db = await requireDb();
    const actor = adminActor(ctx);
    return db.transaction(async tx => {
      const result = await tx.execute(sql`UPDATE admin_vehicle_registry SET status=${input.status}, reviewedAt=${input.status === "reviewed" ? sql`CURRENT_TIMESTAMP` : sql`NULL`}, version=version+1 WHERE id=${input.id} AND version=${input.version} AND status<>${input.status}`);
      if (affected(result) !== 1) throw new TRPCError({ code: "CONFLICT", message: "O registro mudou ou não existe. Atualize a lista." });
      const action = input.status === "reviewed" ? "reviewed" : "reopened";
      await tx.execute(sql`INSERT INTO admin_vehicle_registry_audit (entryId, action, actor) VALUES (${input.id}, ${action}, ${actor})`);
      return { success: true };
    });
  }),
  history: adminProcedure.input(z.object({ id })).query(async ({ input }) => {
    const db = await requireDb();
    return rows<AuditRow>(await db.execute(sql`SELECT id, action, actor, createdAt FROM admin_vehicle_registry_audit WHERE entryId=${input.id} ORDER BY id DESC LIMIT 50`));
  }),
});
