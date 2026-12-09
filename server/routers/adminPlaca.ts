import { randomUUID } from "node:crypto";
import { parse as parseCookieHeader } from "cookie";
import { TRPCError } from "@trpc/server";
import { sql, type SQL } from "drizzle-orm";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { getAdminJwtSecret } from "../adminJwt";
import { getDb } from "../db";
import type { TrpcContext } from "../_core/context";
import { adminProcedure, router } from "../_core/trpc";
import {
  generatePlateVariants,
  isValidMercosulPlate,
  matchesPlateLot,
  normalizePlate,
  normalizeVehicleModel,
  plateDifferenceCount,
  type PlateSimulationMode,
} from "../adminPlacaDomain";
import { QUEUE_LEASE_SECONDS, estimateQueueMinutes, isWithinRateLimit, queueProgress } from "../adminPlacaQueueDomain";

type SqlExecutor = { execute: (query: SQL) => Promise<unknown> };
type EntityType = "lot" | "record" | "vault" | "simulation" | "settings";

const idInput = z.number().int().positive();
const pageInput = z.object({
  page: z.number().int().min(1).max(100000).default(1),
  pageSize: z.number().int().min(1).max(100).default(24),
});
const yearInput = z.number().int().min(1886).max(2100);
const lotStatus = z.enum(["configured", "running", "paused", "closed"]);
const plateMode = z.enum(["one", "two", "one_then_two"]);
const createLotInput = z.object({
  name: z.string().trim().min(2).max(120),
  referencePlate: z.string().trim().min(1).max(20),
  desiredModel: z.string().trim().min(1).max(140),
  yearMode: z.enum(["any", "specific", "range"]),
  yearFrom: yearInput.nullable(),
  yearTo: yearInput.nullable(),
  targetCount: z.number().int().min(1).max(1_000_000).default(100),
}).superRefine((input, context) => {
  if (!isValidMercosulPlate(input.referencePlate)) {
    context.addIssue({ code: "custom", path: ["referencePlate"], message: "Use uma placa matriz Mercosul válida no formato LLLNLNN." });
  }
  if (!normalizeVehicleModel(input.desiredModel)) {
    context.addIssue({ code: "custom", path: ["desiredModel"], message: "Informe um modelo válido." });
  }
  if (input.yearMode === "any" && (input.yearFrom !== null || input.yearTo !== null)) {
    context.addIssue({ code: "custom", path: ["yearMode"], message: "Para qualquer ano, deixe o intervalo vazio." });
  }
  if (input.yearMode === "specific" &&
      (input.yearFrom === null || input.yearTo === null || input.yearFrom !== input.yearTo)) {
    context.addIssue({ code: "custom", path: ["yearFrom"], message: "Informe o mesmo ano inicial e final." });
  }
  if (input.yearMode === "range" &&
      (input.yearFrom === null || input.yearTo === null || input.yearFrom > input.yearTo)) {
    context.addIssue({ code: "custom", path: ["yearFrom"], message: "Informe um intervalo de anos válido." });
  }
});

function getRows<T>(result: unknown): T[] {
  const first = (result as [unknown, unknown])[0];
  return Array.isArray(first) ? first as T[] : [];
}

function getResultHeader(result: unknown): Record<string, unknown> {
  const first = (result as [unknown, unknown])[0];
  return typeof first === "object" && first !== null ? first as Record<string, unknown> : {};
}

function getInsertId(result: unknown): number {
  return Number(getResultHeader(result).insertId || 0);
}

function getAffectedRows(result: unknown): number {
  return Number(getResultHeader(result).affectedRows || 0);
}

function dbText(value: unknown): string {
  return value === null || value === undefined ? "" : String(value);
}

function dbDate(value: unknown): Date | string | null {
  if (value === null || value === undefined) return null;
  return value instanceof Date || typeof value === "string" ? value : String(value);
}

function isDuplicateEntry(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const value = error as { code?: unknown; cause?: { code?: unknown } };
  return value.code === "ER_DUP_ENTRY" || value.cause?.code === "ER_DUP_ENTRY";
}

function requireAdminActor(context: TrpcContext): string {
  const token = parseCookieHeader(context.req.headers.cookie || "").admin_token;
  const secret = getAdminJwtSecret();
  if (!token || !secret) throw new TRPCError({ code: "FORBIDDEN", message: "Acesso administrativo necessário." });
  try {
    const claims = jwt.verify(token, secret);
    if (typeof claims === "string" || claims.role !== "admin") throw new Error("invalid admin token");
    return typeof claims.sub === "string" ? claims.sub.slice(0, 128) : "admin";
  } catch {
    throw new TRPCError({ code: "FORBIDDEN", message: "Acesso administrativo necessário." });
  }
}

async function requireDb() {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Banco de dados indisponível." });
  return db;
}

async function writeActivity(
  executor: SqlExecutor,
  input: {
    actor: string;
    action: string;
    entityType: EntityType;
    entityId: number | string | null;
    lotId?: number | null;
    details?: Record<string, unknown>;
  },
) {
  const details = JSON.stringify(input.details ?? {});
  const entityId = input.entityId === null ? null : String(input.entityId);
  const lotId = input.lotId ?? null;
  await executor.execute(sql`
    INSERT INTO admin_placa_history (lotId, entityType, entityId, action, details, actor)
    VALUES (${lotId}, ${input.entityType}, ${entityId}, ${input.action}, ${details}, ${input.actor})
  `);
  await executor.execute(sql`
    INSERT INTO admin_placa_audit (actor, action, entityType, entityId, details)
    VALUES (${input.actor}, ${input.action}, ${input.entityType}, ${entityId}, ${details})
  `);
}

type CandidateSubmission = {
  lotId: number;
  plate: string;
  model: string;
  year: number;
  source: "extension" | "manual";
};
type CandidateResult = {
  status: "matched" | "discarded" | "duplicate" | "error";
  recordId: number | null;
  message: string;
};
type StoredCandidateRecord = {
  id: number;
  lotId: number;
  plate: string;
  plateNormalized: string;
  model: string;
  modelNormalized: string;
  modelYear: number;
};

async function markDuplicateCandidate(
  tx: SqlExecutor,
  actor: string,
  lotId: number,
  recordId: number | null,
  reason: string,
): Promise<CandidateResult> {
  await tx.execute(sql`
    UPDATE admin_placa_lots
    SET checkedCount=checkedCount+1, discardedCount=discardedCount+1, version=version+1
    WHERE id=${lotId}
  `);
  await writeActivity(tx, {
    actor,
    action: "candidate_duplicate",
    entityType: "lot",
    entityId: lotId,
    lotId,
    details: recordId === null ? { reason } : { existingRecordId: recordId },
  });
  return {
    status: "duplicate",
    recordId,
    message: recordId === null
      ? "Esta placa já foi registrada em outra consulta."
      : "Esta placa já existe no registro autorizado ou no cofre.",
  };
}

async function registerCandidate(
  tx: SqlExecutor,
  actor: string,
  input: CandidateSubmission,
): Promise<CandidateResult> {
  const plate = normalizePlate(input.plate);
  const modelNormalized = normalizeVehicleModel(input.model);
  if (input.source === "extension") {
    const config = getRows<{ extensionEnabled: number | string }>(
      await tx.execute(sql`SELECT extensionEnabled FROM admin_placa_config WHERE id=1 LIMIT 1 FOR UPDATE`),
    )[0];
    if (!config || Number(config.extensionEnabled) !== 1) {
      throw new TRPCError({ code: "PRECONDITION_FAILED", message: "A extensão está desativada nas configurações do módulo." });
    }
  }

  const lot = getRows<{
    id: number | string;
    status: z.infer<typeof lotStatus>;
    desiredModel: string;
    yearMode: "any" | "specific" | "range";
    yearFrom: number | string | null;
    yearTo: number | string | null;
  }>(
    await tx.execute(sql`
      SELECT id, status, desiredModel, yearMode, yearFrom, yearTo
      FROM admin_placa_lots WHERE id=${input.lotId} LIMIT 1 FOR UPDATE
    `),
  )[0];
  if (!lot) throw new TRPCError({ code: "NOT_FOUND", message: "Lote não encontrado." });
  if (lot.status !== "running") {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "O lote precisa estar em andamento para receber consultas individuais." });
  }

  const lotId = Number(lot.id);
  const validPlate = isValidMercosulPlate(plate);
  const invalid = !validPlate || !modelNormalized || input.year < 1886 || input.year > 2100;
  if (invalid) {
    await tx.execute(sql`
      UPDATE admin_placa_lots
      SET checkedCount=checkedCount+1, errorCount=errorCount+1, version=version+1
      WHERE id=${lotId}
    `);
    await writeActivity(tx, {
      actor,
      action: "candidate_validation_error",
      entityType: "lot",
      entityId: lotId,
      lotId,
      details: { source: input.source, reason: !validPlate ? "invalid_plate" : !modelNormalized ? "invalid_model" : "invalid_year" },
    });
    return { status: "error", recordId: null, message: "Placa, modelo ou ano inválido. Nenhuma consulta externa foi realizada." };
  }

  const duplicateRecord = getRows<{ id: number | string; status: string }>(
    await tx.execute(sql`
      SELECT id, status FROM admin_placa_records
      WHERE plateNormalized=${plate} LIMIT 1 FOR UPDATE
    `),
  )[0];
  if (duplicateRecord) {
    return markDuplicateCandidate(tx, actor, lotId, Number(duplicateRecord.id), "existing_record");
  }

  const matched = matchesPlateLot(
    { model: input.model, year: input.year },
    {
      desiredModel: lot.desiredModel,
      yearMode: lot.yearMode,
      yearFrom: lot.yearFrom === null ? null : Number(lot.yearFrom),
      yearTo: lot.yearTo === null ? null : Number(lot.yearTo),
    },
  );
  const matchStatus = matched ? "matched" : "discarded";
  const recordStatus = matched ? "pending" : "discarded";
  let inserted: unknown;
  try {
    inserted = await tx.execute(sql`
      INSERT INTO admin_placa_records
        (lotId, plate, plateNormalized, model, modelNormalized, modelYear,
         matchStatus, status, source, createdBy)
      VALUES
        (${lotId}, ${plate}, ${plate}, ${input.model.trim()}, ${modelNormalized}, ${input.year},
         ${matchStatus}, ${recordStatus}, ${input.source}, ${actor})
    `);
  } catch (error) {
    if (!isDuplicateEntry(error)) throw error;
    return markDuplicateCandidate(tx, actor, lotId, null, "unique_plate_constraint");
  }
  const recordId = getInsertId(inserted);
  if (!recordId) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível registrar a consulta." });

  await tx.execute(sql`
    UPDATE admin_placa_lots
    SET checkedCount=checkedCount+1,
      matchedCount=matchedCount+${matched ? 1 : 0},
      pendingCount=pendingCount+${matched ? 1 : 0},
      discardedCount=discardedCount+${matched ? 0 : 1},
      version=version+1
    WHERE id=${lotId}
  `);
  await writeActivity(tx, {
    actor,
    action: matched ? "candidate_matched" : "candidate_discarded",
    entityType: "record",
    entityId: recordId,
    lotId,
    details: { status: recordStatus, source: input.source, year: input.year },
  });
  return {
    status: matched ? "matched" : "discarded",
    recordId,
    message: matched
      ? "Modelo e ano correspondem ao lote. Confirme para armazenar no cofre."
      : "O modelo ou ano não corresponde aos filtros do lote; a consulta foi descartada.",
  };
}

async function storeCandidateInVault(
  tx: SqlExecutor,
  actor: string,
  record: StoredCandidateRecord,
  authorizationSource: "operator" | "authorized-setting",
): Promise<number> {
  const inserted = await tx.execute(sql`
    INSERT INTO admin_placa_vault
      (recordId, lotId, plate, plateNormalized, model, modelNormalized, modelYear)
    VALUES
      (${record.id}, ${record.lotId}, ${record.plate}, ${record.plateNormalized},
       ${record.model}, ${record.modelNormalized}, ${record.modelYear})
  `);
  const vaultId = getInsertId(inserted);
  if (!vaultId) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível guardar a placa." });
  const updated = await tx.execute(sql`
    UPDATE admin_placa_records
    SET status='stored', storedAt=CURRENT_TIMESTAMP,
      authorizationConfirmedAt=CURRENT_TIMESTAMP, authorizationConfirmedBy=${actor}
    WHERE id=${record.id} AND lotId=${record.lotId} AND status='pending'
      AND authorizationConfirmedAt IS NULL
  `);
  if (getAffectedRows(updated) !== 1) {
    throw new TRPCError({ code: "CONFLICT", message: "O registro mudou. Atualize a lista e tente novamente." });
  }
  await tx.execute(sql`
    UPDATE admin_placa_lots
    SET pendingCount=GREATEST(0,pendingCount-1),
      storedCount=storedCount+1, availableCount=availableCount+1, version=version+1
    WHERE id=${record.lotId}
  `);
  await writeActivity(tx, {
    actor,
    action: "record_stored",
    entityType: "vault",
    entityId: vaultId,
    lotId: record.lotId,
    details: authorizationSource === "operator"
      ? {
          recordId: record.id,
          authorizationConfirmed: true,
          authorizationConfirmedBy: actor,
        }
      : {
          recordId: record.id,
          authorizationConfirmed: true,
          authorizationConfirmedBy: actor,
          authorizationSource,
          autoStored: true,
        },
  });
  return vaultId;
}

export const adminPlacaRouter = router({
  dashboard: adminProcedure.query(async () => {
    const db = await requireDb();
    const [lotCounts, vaultCounts, simulationCounts] = await Promise.all([
      db.execute(sql`
        SELECT COALESCE(SUM(checkedCount),0) AS checked,
          COALESCE(SUM(matchedCount),0) AS matched,
          COALESCE(SUM(discardedCount),0) AS discarded,
          COALESCE(SUM(pendingCount),0) AS pending,
          COALESCE(SUM(errorCount),0) AS errors,
          COALESCE(SUM(storedCount),0) AS storedTotal,
          COUNT(*) AS lots,
          COALESCE(SUM(status='running'),0) AS runningLots
        FROM admin_placa_lots
      `),
      db.execute(sql`
        SELECT COUNT(*) AS total,
          COALESCE(SUM(v.status='available'),0) AS available,
          COALESCE(SUM(v.status='used'),0) AS used
        FROM admin_placa_vault v
        JOIN admin_placa_records r ON r.id=v.recordId
        WHERE r.authorizationConfirmedAt IS NOT NULL
      `),
      db.execute(sql`
        SELECT COALESCE(SUM(generatedCount),0) AS generated,
          COALESCE(SUM(checkedCount),0) AS checked,
          COALESCE(SUM(foundCount),0) AS found,
          COALESCE(SUM(discardedCount),0) AS discarded,
          COALESCE(SUM(pendingCount),0) AS pending,
          COALESCE(SUM(errorCount),0) AS errors
        FROM admin_placa_simulations
      `),
    ]);
    const lots = getRows<Record<string, number | string>>(lotCounts)[0] ?? {};
    const vault = getRows<Record<string, number | string>>(vaultCounts)[0] ?? {};
    const simulations = getRows<Record<string, number | string>>(simulationCounts)[0] ?? {};
    const numeric = (value: number | string | undefined) => Number(value || 0);
    return {
      lots: numeric(lots.lots),
      runningLots: numeric(lots.runningLots),
      checked: numeric(lots.checked),
      matched: numeric(lots.matched),
      discarded: numeric(lots.discarded),
      pending: numeric(lots.pending),
      errors: numeric(lots.errors),
      stored: numeric(lots.storedTotal),
      available: numeric(vault.available),
      used: numeric(vault.used),
      testGenerated: numeric(simulations.generated),
      testConsulted: numeric(simulations.checked),
      testFound: numeric(simulations.found),
      testDiscarded: numeric(simulations.discarded),
      testPending: numeric(simulations.pending),
      testErrors: numeric(simulations.errors),
    };
  }),

  listLots: adminProcedure.input(pageInput).query(async ({ input }) => {
    const db = await requireDb();
    const offset = (input.page - 1) * input.pageSize;
    const [lotResult, countResult] = await Promise.all([
      db.execute(sql`
        SELECT id, lotKey, name, referencePlate, desiredModel, desiredModelNormalized,
          yearMode, yearFrom, yearTo, targetCount, status, checkedCount, matchedCount,
          discardedCount, pendingCount, errorCount, storedCount, availableCount,
          usedCount, version, createdAt, updatedAt
        FROM admin_placa_lots
        ORDER BY createdAt DESC, id DESC
        LIMIT ${input.pageSize} OFFSET ${offset}
      `),
      db.execute(sql`SELECT COUNT(*) AS total FROM admin_placa_lots`),
    ]);
    return {
      items: getRows<Record<string, unknown>>(lotResult).map((row) => ({
        id: Number(row.id),
        lotKey: dbText(row.lotKey),
        name: dbText(row.name),
        referencePlate: dbText(row.referencePlate),
        desiredModel: dbText(row.desiredModel),
        desiredModelNormalized: dbText(row.desiredModelNormalized),
        yearMode: z.enum(["any", "specific", "range"]).parse(row.yearMode),
        yearFrom: row.yearFrom === null ? null : Number(row.yearFrom),
        yearTo: row.yearTo === null ? null : Number(row.yearTo),
        targetCount: Number(row.targetCount),
        status: lotStatus.parse(row.status),
        checkedCount: Number(row.checkedCount),
        matchedCount: Number(row.matchedCount),
        discardedCount: Number(row.discardedCount),
        pendingCount: Number(row.pendingCount),
        errorCount: Number(row.errorCount),
        storedCount: Number(row.storedCount),
        availableCount: Number(row.availableCount),
        usedCount: Number(row.usedCount),
        version: Number(row.version),
        createdAt: dbDate(row.createdAt),
        updatedAt: dbDate(row.updatedAt),
      })),
      total: Number(getRows<{ total: number | string }>(countResult)[0]?.total || 0),
      page: input.page,
      pageSize: input.pageSize,
    };
  }),

  createLot: adminProcedure.input(createLotInput).mutation(async ({ input, ctx }) => {
    const db = await requireDb();
    const actor = requireAdminActor(ctx);
    const referencePlate = normalizePlate(input.referencePlate);
    const desiredModelNormalized = normalizeVehicleModel(input.desiredModel);
    return db.transaction(async (tx) => {
      const result = await tx.execute(sql`
        INSERT INTO admin_placa_lots
          (lotKey, name, referencePlate, desiredModel, desiredModelNormalized, yearMode, yearFrom, yearTo, targetCount)
        VALUES
          (${randomUUID()}, ${input.name.trim()}, ${referencePlate}, ${input.desiredModel.trim()},
           ${desiredModelNormalized}, ${input.yearMode}, ${input.yearFrom}, ${input.yearTo}, ${input.targetCount})
      `);
      const lotId = getInsertId(result);
      if (!lotId) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Não foi possível criar o lote." });
      await writeActivity(tx, {
        actor,
        action: "lot_created",
        entityType: "lot",
        entityId: lotId,
        lotId,
        details: { name: input.name.trim(), yearMode: input.yearMode, targetCount: input.targetCount },
      });
      return { id: lotId };
    });
  }),

  setLotStatus: adminProcedure.input(z.object({
    id: idInput,
    status: lotStatus,
    version: z.number().int().min(0),
  })).mutation(async ({ input, ctx }) => {
    const db = await requireDb();
    const actor = requireAdminActor(ctx);
    return db.transaction(async (tx) => {
      const current = getRows<{ status: z.infer<typeof lotStatus>; version: number | string }>(
        await tx.execute(sql`SELECT status, version FROM admin_placa_lots WHERE id=${input.id} LIMIT 1 FOR UPDATE`),
      )[0];
      if (!current) throw new TRPCError({ code: "NOT_FOUND", message: "Lote não encontrado." });
      if (Number(current.version) !== input.version) {
        throw new TRPCError({ code: "CONFLICT", message: "O lote mudou. Atualize os dados e tente novamente." });
      }
      const allowed: Record<z.infer<typeof lotStatus>, Array<z.infer<typeof lotStatus>>> = {
        configured: ["running", "closed"],
        running: ["paused", "closed"],
        paused: ["running", "closed"],
        closed: [],
      };
      if (!allowed[current.status].includes(input.status)) {
        throw new TRPCError({ code: "CONFLICT", message: "Transição de status inválida para este lote." });
      }
      const result = await tx.execute(sql`
        UPDATE admin_placa_lots
        SET status=${input.status}, version=version+1
        WHERE id=${input.id} AND version=${input.version} AND status=${current.status}
      `);
      if (getAffectedRows(result) !== 1) {
        throw new TRPCError({ code: "CONFLICT", message: "O lote mudou. Atualize os dados e tente novamente." });
      }
      await writeActivity(tx, {
        actor,
        action: "lot_status_changed",
        entityType: "lot",
        entityId: input.id,
        lotId: input.id,
        details: { from: current.status, to: input.status },
      });
      return { success: true };
    });
  }),

  settings: adminProcedure.query(async () => {
    const db = await requireDb();
    const row = getRows<{
      extensionEnabled: number | string;
      autoStoreAuthorizedRecords: number | string;
      defaultLotId: number | string | null;
      updatedAt: Date | string;
    }>(
      await db.execute(sql`
        SELECT extensionEnabled, autoStoreAuthorizedRecords, defaultLotId, updatedAt
        FROM admin_placa_config WHERE id=1 LIMIT 1
      `),
    )[0];
    if (!row) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Execute a migração do módulo Central de Placas." });
    return {
      extensionEnabled: Number(row.extensionEnabled) === 1,
      autoStoreAuthorizedRecords: Number(row.autoStoreAuthorizedRecords) === 1,
      defaultLotId: row.defaultLotId === null ? null : Number(row.defaultLotId),
      updatedAt: row.updatedAt,
    };
  }),

  updateSettings: adminProcedure.input(z.object({
    extensionEnabled: z.boolean(),
    autoStoreAuthorizedRecords: z.boolean(),
    defaultLotId: idInput.nullable(),
  })).mutation(async ({ input, ctx }) => {
    const db = await requireDb();
    const actor = requireAdminActor(ctx);
    return db.transaction(async (tx) => {
      const current = getRows<{ id: number }>(
        await tx.execute(sql`SELECT id FROM admin_placa_config WHERE id=1 LIMIT 1 FOR UPDATE`),
      )[0];
      if (!current) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Execute a migração do módulo Central de Placas." });
      if (input.defaultLotId !== null) {
        const lot = getRows<{ id: number; status: string }>(
          await tx.execute(sql`SELECT id, status FROM admin_placa_lots WHERE id=${input.defaultLotId} LIMIT 1`),
        )[0];
        if (!lot || lot.status === "closed") {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Selecione um lote existente e não encerrado." });
        }
      }
      await tx.execute(sql`
        UPDATE admin_placa_config
        SET extensionEnabled=${input.extensionEnabled ? 1 : 0},
          autoStoreAuthorizedRecords=${input.autoStoreAuthorizedRecords ? 1 : 0},
          defaultLotId=${input.defaultLotId}, updatedBy=${actor}
        WHERE id=1
      `);
      await writeActivity(tx, {
        actor,
        action: "extension_settings_changed",
        entityType: "settings",
        entityId: 1,
        lotId: input.defaultLotId,
        details: {
          extensionEnabled: input.extensionEnabled,
          autoStoreAuthorizedRecords: input.autoStoreAuthorizedRecords,
          defaultLotId: input.defaultLotId,
        },
      });
      return { success: true };
    });
  }),

  queueStatus: adminProcedure.input(z.object({
    lotId: idInput,
    source: z.enum(["fixture", "extension"]).optional(),
  })).query(async ({ input }) => {
    const db = await requireDb();
    const sourceFilter = input.source ? sql`AND source=${input.source}` : sql``;
    const result = await db.execute(sql`
      SELECT COUNT(*) AS total,
        COALESCE(SUM(status='queued'),0) AS queued,
        COALESCE(SUM(status='claimed'),0) AS claimed,
        COALESCE(SUM(status='completed'),0) AS completed,
        COALESCE(SUM(status='failed'),0) AS failed,
        COALESCE(MAX(queriesPerMinute),30) AS queriesPerMinute,
        MAX(updatedAt) AS updatedAt
      FROM admin_placa_queue WHERE lotId=${input.lotId} ${sourceFilter}
    `);
    const row = getRows<Record<string, unknown>>(result)[0] ?? {};
    const total = Number(row.total || 0);
    const completed = Number(row.completed || 0);
    const failed = Number(row.failed || 0);
    const queriesPerMinute = Number(row.queriesPerMinute || 30);
    const progress = queueProgress({ total, completed, failed });
    return { total, queued: Number(row.queued || 0), claimed: Number(row.claimed || 0), completed, failed,
      queriesPerMinute, ...progress, etaMinutes: estimateQueueMinutes(progress.remaining, queriesPerMinute), updatedAt: dbDate(row.updatedAt) };
  }),

  enqueueFixture: adminProcedure.input(z.object({
    lotId: idInput,
    queriesPerMinute: z.number().int().min(1).max(60).default(30),
    items: z.array(z.object({ plate: z.string().trim().min(1).max(20), model: z.string().trim().min(1).max(140), year: yearInput })).min(1).max(500),
  })).mutation(async ({ input, ctx }) => {
    const db = await requireDb();
    const actor = requireAdminActor(ctx);
    return db.transaction(async (tx) => {
      const lot = getRows<{ status: string }>(await tx.execute(sql`SELECT status FROM admin_placa_lots WHERE id=${input.lotId} LIMIT 1 FOR UPDATE`))[0];
      if (!lot || lot.status === "closed") throw new TRPCError({ code: "BAD_REQUEST", message: "Escolha um lote não encerrado." });
      let inserted = 0;
      for (const item of input.items) {
        const plate = normalizePlate(item.plate);
        if (!isValidMercosulPlate(plate) || !normalizeVehicleModel(item.model)) continue;
        try {
          const result = await tx.execute(sql`
            INSERT INTO admin_placa_queue (lotId, plate, model, modelYear, source, queriesPerMinute, createdBy)
            VALUES (${input.lotId}, ${plate}, ${item.model.trim()}, ${item.year}, 'fixture', ${input.queriesPerMinute}, ${actor})
          `);
          inserted += getAffectedRows(result);
        } catch (error) {
          if (!isDuplicateEntry(error)) throw error;
        }
      }
      await writeActivity(tx, { actor, action: "queue_fixture_enqueued", entityType: "lot", entityId: input.lotId, lotId: input.lotId,
        details: { requested: input.items.length, inserted, queriesPerMinute: input.queriesPerMinute, source: "fixture" } });
      return { inserted, requested: input.items.length, source: "fixture" as const };
    });
  }),

  enqueueExtensionCandidate: adminProcedure.input(z.object({
    lotId: idInput,
    plate: z.string().trim().min(1).max(20),
    model: z.string().trim().min(1).max(140),
    year: yearInput,
  })).mutation(async ({ input, ctx }) => {
    const db = await requireDb();
    const actor = requireAdminActor(ctx);
    const plate = normalizePlate(input.plate);
    const model = input.model.trim();
    if (!isValidMercosulPlate(plate) || !normalizeVehicleModel(model)) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "Placa ou modelo inválido." });
    }
    return db.transaction(async (tx) => {
      const config = getRows<{ extensionEnabled: number | string }>(
        await tx.execute(sql`SELECT extensionEnabled FROM admin_placa_config WHERE id=1 LIMIT 1 FOR UPDATE`),
      )[0];
      if (!config || Number(config.extensionEnabled) !== 1) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "A extensão está desativada nas configurações do módulo." });
      }
      const lot = getRows<{ status: string }>(
        await tx.execute(sql`SELECT status FROM admin_placa_lots WHERE id=${input.lotId} LIMIT 1 FOR UPDATE`),
      )[0];
      if (!lot || lot.status !== "running") {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "O lote precisa estar em andamento para receber consultas individuais." });
      }
      let inserted: unknown;
      try {
        inserted = await tx.execute(sql`
          INSERT INTO admin_placa_queue (lotId, plate, model, modelYear, source, queriesPerMinute, createdBy)
          VALUES (${input.lotId}, ${plate}, ${model}, ${input.year}, 'extension', 30, ${actor})
        `);
      } catch (error) {
        if (!isDuplicateEntry(error)) throw error;
        const existing = getRows<{ status: string; resultStatus: string | null }>(
          await tx.execute(sql`
            SELECT status, resultStatus FROM admin_placa_queue
            WHERE lotId=${input.lotId} AND plate=${plate} LIMIT 1
          `),
        )[0];
        await writeActivity(tx, {
          actor,
          action: "queue_extension_duplicate",
          entityType: "lot",
          entityId: input.lotId,
          lotId: input.lotId,
          details: { plate, existingStatus: existing?.status ?? null },
        });
        return {
          inserted: false,
          status: existing?.status ?? "duplicate",
          resultStatus: existing?.resultStatus ?? null,
        };
      }
      const queueId = getInsertId(inserted);
      await writeActivity(tx, {
        actor,
        action: "queue_extension_enqueued",
        entityType: "lot",
        entityId: input.lotId,
        lotId: input.lotId,
        details: { queueId, plate, source: "extension", manualLookup: true },
      });
      return { inserted: true, queueId, source: "extension" as const };
    });
  }),

  claimNext: adminProcedure.input(z.object({
    lotId: idInput,
    source: z.enum(["fixture", "extension"]).optional(),
  })).mutation(async ({ input, ctx }) => {
    const db = await requireDb();
    const actor = requireAdminActor(ctx);
    const sourceFilter = input.source ? sql`AND source=${input.source}` : sql``;
    return db.transaction(async (tx) => {
      const lot = getRows<{ status: string }>(await tx.execute(sql`SELECT status FROM admin_placa_lots WHERE id=${input.lotId} LIMIT 1 FOR UPDATE`))[0];
      if (!lot) throw new TRPCError({ code: "NOT_FOUND", message: "Lote não encontrado." });
      if (lot.status !== "running") return { item: null, reason: lot.status === "paused" ? "paused" as const : "stopped" as const };
      await tx.execute(sql`UPDATE admin_placa_queue SET status='queued', leaseToken=NULL, leaseUntil=NULL, claimedBy=NULL, claimedAt=NULL
        WHERE lotId=${input.lotId} AND status='claimed' AND leaseUntil IS NOT NULL AND leaseUntil < CURRENT_TIMESTAMP`);
      const rate = getRows<{ queriesPerMinute: number | string }>(await tx.execute(sql`SELECT COALESCE(MAX(queriesPerMinute),30) AS queriesPerMinute FROM admin_placa_queue WHERE lotId=${input.lotId} ${sourceFilter}`))[0];
      const recent = getRows<{ total: number | string }>(await tx.execute(sql`SELECT COUNT(*) AS total FROM admin_placa_queue
        WHERE lotId=${input.lotId} AND status IN ('claimed','completed') AND COALESCE(claimedAt,completedAt) >= CURRENT_TIMESTAMP - INTERVAL 1 MINUTE ${sourceFilter}`))[0];
      if (isWithinRateLimit(Number(recent?.total || 0), Number(rate?.queriesPerMinute || 30))) {
        throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Limite de consultas por minuto atingido." });
      }
      const item = getRows<Record<string, unknown>>(await tx.execute(sql`SELECT id, plate, model, modelYear FROM admin_placa_queue
        WHERE lotId=${input.lotId} AND status='queued' ${sourceFilter} ORDER BY id ASC LIMIT 1 FOR UPDATE`))[0];
      if (!item) return { item: null, reason: "empty" as const };
      const leaseToken = randomUUID();
      await tx.execute(sql`UPDATE admin_placa_queue SET status='claimed', attempts=attempts+1, leaseToken=${leaseToken},
        leaseUntil=DATE_ADD(CURRENT_TIMESTAMP, INTERVAL ${QUEUE_LEASE_SECONDS} SECOND), claimedBy=${actor}, claimedAt=CURRENT_TIMESTAMP
        WHERE id=${Number(item.id)} AND status='queued'`);
      return { item: { id: Number(item.id), plate: dbText(item.plate), model: dbText(item.model), year: Number(item.modelYear), leaseToken }, reason: null };
    });
  }),

  completeQueueItem: adminProcedure.input(z.object({ id: idInput, leaseToken: z.string().uuid(),
    resultStatus: z.enum(["matched", "discarded", "duplicate", "error"]), errorMessage: z.string().trim().max(255).optional() })).mutation(async ({ input, ctx }) => {
    const db = await requireDb();
    const actor = requireAdminActor(ctx);
    return db.transaction(async (tx) => {
      const item = getRows<{ lotId: number | string; status: string; source: string }>(await tx.execute(sql`SELECT lotId, status, source FROM admin_placa_queue
        WHERE id=${input.id} AND leaseToken=${input.leaseToken} LIMIT 1 FOR UPDATE`))[0];
      if (!item || item.status !== "claimed") throw new TRPCError({ code: "CONFLICT", message: "Lease inválido, expirado ou já concluído." });
      if (item.source !== "fixture") {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Consultas da extensão devem ser processadas pelo fluxo autorizado." });
      }
      const status = input.resultStatus === "error" ? "failed" : "completed";
      await tx.execute(sql`UPDATE admin_placa_queue SET status=${status}, resultStatus=${input.resultStatus}, lastError=${input.errorMessage ?? null},
        completedAt=CURRENT_TIMESTAMP, leaseToken=NULL, leaseUntil=NULL WHERE id=${input.id} AND status='claimed' AND leaseToken=${input.leaseToken}`);
      await writeActivity(tx, { actor, action: "queue_item_completed", entityType: "lot", entityId: item.lotId, lotId: Number(item.lotId),
        details: { queueId: input.id, resultStatus: input.resultStatus, source: "fixture" } });
      return { success: true, status };
    });
  }),

  processQueueItem: adminProcedure.input(z.object({
    id: idInput,
    leaseToken: z.string().uuid(),
  })).mutation(async ({ input, ctx }) => {
    const db = await requireDb();
    const actor = requireAdminActor(ctx);
    const initial = getRows<{ lotId: number | string }>(
      await db.execute(sql`SELECT lotId FROM admin_placa_queue WHERE id=${input.id} LIMIT 1`),
    )[0];
    if (!initial) throw new TRPCError({ code: "NOT_FOUND", message: "Consulta da fila não encontrada." });
    const lotId = Number(initial.lotId);

    return db.transaction(async (tx) => {
      const config = getRows<{
        extensionEnabled: number | string;
        autoStoreAuthorizedRecords: number | string;
      }>(
        await tx.execute(sql`SELECT extensionEnabled, autoStoreAuthorizedRecords FROM admin_placa_config WHERE id=1 LIMIT 1 FOR UPDATE`),
      )[0];
      if (!config) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Execute a migração do módulo Central de Placas." });
      const lot = getRows<{ status: string }>(
        await tx.execute(sql`SELECT status FROM admin_placa_lots WHERE id=${lotId} LIMIT 1 FOR UPDATE`),
      )[0];
      if (!lot) throw new TRPCError({ code: "NOT_FOUND", message: "Lote não encontrado." });
      const item = getRows<{
        id: number | string;
        lotId: number | string;
        plate: string;
        model: string;
        modelYear: number | string;
        source: string;
        status: string;
        leaseValid: number | string;
      }>(
        await tx.execute(sql`
          SELECT id, lotId, plate, model, modelYear, source, status,
            (leaseUntil > CURRENT_TIMESTAMP) AS leaseValid
          FROM admin_placa_queue
          WHERE id=${input.id} AND lotId=${lotId} AND leaseToken=${input.leaseToken}
          LIMIT 1 FOR UPDATE
        `),
      )[0];
      if (!item || item.status !== "claimed" || Number(item.leaseValid) !== 1) {
        throw new TRPCError({ code: "CONFLICT", message: "Lease inválido, expirado ou já concluído." });
      }
      if (item.source !== "extension") {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Dados de simulação não podem ser processados como registros reais." });
      }
      if (Number(config.extensionEnabled) !== 1 || lot.status !== "running") {
        await tx.execute(sql`
          UPDATE admin_placa_queue
          SET status='queued', leaseToken=NULL, leaseUntil=NULL, claimedBy=NULL, claimedAt=NULL
          WHERE id=${input.id} AND status='claimed' AND leaseToken=${input.leaseToken}
        `);
        return {
          processed: false as const,
          reason: Number(config.extensionEnabled) !== 1 ? "extension_disabled" as const : "lot_stopped" as const,
        };
      }

      const candidate: CandidateSubmission = {
        lotId,
        plate: dbText(item.plate),
        model: dbText(item.model),
        year: Number(item.modelYear),
        source: "extension",
      };
      const result = await registerCandidate(tx, actor, candidate);
      let stored = false;
      let vaultId: number | null = null;
      if (result.status === "matched" && result.recordId &&
          Number(config.autoStoreAuthorizedRecords) === 1) {
        vaultId = await storeCandidateInVault(tx, actor, {
          id: result.recordId,
          lotId,
          plate: normalizePlate(candidate.plate),
          plateNormalized: normalizePlate(candidate.plate),
          model: candidate.model.trim(),
          modelNormalized: normalizeVehicleModel(candidate.model),
          modelYear: candidate.year,
        }, "authorized-setting");
        stored = true;
      }

      const queueStatus = result.status === "error" ? "failed" : "completed";
      const completed = await tx.execute(sql`
        UPDATE admin_placa_queue
        SET status=${queueStatus}, resultStatus=${result.status},
          lastError=${result.status === "error" ? result.message : null},
          completedAt=CURRENT_TIMESTAMP, leaseToken=NULL, leaseUntil=NULL
        WHERE id=${input.id} AND status='claimed' AND leaseToken=${input.leaseToken}
      `);
      if (getAffectedRows(completed) !== 1) {
        throw new TRPCError({ code: "CONFLICT", message: "A consulta mudou durante o processamento." });
      }
      await writeActivity(tx, {
        actor,
        action: "queue_item_completed",
        entityType: "lot",
        entityId: lotId,
        lotId,
        details: { queueId: input.id, resultStatus: result.status, source: "extension", stored, vaultId },
      });
      return {
        processed: true as const,
        status: result.status,
        stored,
        recordId: result.recordId,
        vaultId,
        message: stored ? "Correspondência autorizada armazenada no cofre." : result.message,
      };
    });
  }),

  submitCandidate: adminProcedure.input(z.object({
    lotId: idInput,
    plate: z.string().trim().min(1).max(20),
    model: z.string().trim().max(140),
    year: z.number().int().min(0).max(9999),
    source: z.enum(["extension", "manual"]).default("extension"),
  })).mutation(async ({ input, ctx }) => {
    const db = await requireDb();
    const actor = requireAdminActor(ctx);
    return db.transaction((tx) => registerCandidate(tx, actor, input));
  }),

  pendingCandidates: adminProcedure.input(pageInput.extend({ lotId: idInput.optional() })).query(async ({ input }) => {
    const db = await requireDb();
    const lotFilter = input.lotId === undefined ? sql`` : sql`AND r.lotId=${input.lotId}`;
    const offset = (input.page - 1) * input.pageSize;
    const [items, totals] = await Promise.all([
      db.execute(sql`
        SELECT r.id, r.lotId, l.name AS lotName, r.plate, r.model, r.modelYear,
          r.createdBy, r.createdAt
        FROM admin_placa_records r
        JOIN admin_placa_lots l ON l.id=r.lotId
        WHERE r.status='pending' ${lotFilter}
        ORDER BY r.createdAt ASC, r.id ASC
        LIMIT ${input.pageSize} OFFSET ${offset}
      `),
      db.execute(sql`
        SELECT COUNT(*) AS total FROM admin_placa_records r
        WHERE r.status='pending' ${lotFilter}
      `),
    ]);
    return {
      items: getRows<Record<string, unknown>>(items).map((row) => ({
        id: Number(row.id),
        lotId: Number(row.lotId),
        lotName: dbText(row.lotName),
        plate: dbText(row.plate),
        model: dbText(row.model),
        modelYear: Number(row.modelYear),
        createdBy: dbText(row.createdBy),
        createdAt: dbDate(row.createdAt),
      })),
      total: Number(getRows<{ total: number | string }>(totals)[0]?.total || 0),
      page: input.page,
      pageSize: input.pageSize,
    };
  }),

  confirmCandidate: adminProcedure.input(z.object({
    recordId: idInput,
    authorizationConfirmed: z.literal(true),
  })).mutation(async ({ input, ctx }) => {
    const db = await requireDb();
    const actor = requireAdminActor(ctx);
    const initial = getRows<{ lotId: number | string }>(
      await db.execute(sql`SELECT lotId FROM admin_placa_records WHERE id=${input.recordId} LIMIT 1`),
    )[0];
    if (!initial) throw new TRPCError({ code: "NOT_FOUND", message: "Registro pendente não encontrado." });
    const lotId = Number(initial.lotId);
    try {
      return await db.transaction(async (tx) => {
        const lot = getRows<{ status: string }>(
          await tx.execute(sql`SELECT status FROM admin_placa_lots WHERE id=${lotId} LIMIT 1 FOR UPDATE`),
        )[0];
        if (!lot) throw new TRPCError({ code: "NOT_FOUND", message: "Lote não encontrado." });
        if (lot.status === "closed") {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Lote encerrado não aceita novos registros no cofre." });
        }
        const record = getRows<{
          id: number | string;
          lotId: number | string;
          plate: string;
          plateNormalized: string;
          model: string;
          modelNormalized: string;
          modelYear: number | string;
          matchStatus: "matched" | "discarded";
          status: "pending" | "stored" | "discarded";
        }>(
          await tx.execute(sql`
            SELECT id, lotId, plate, plateNormalized, model, modelNormalized, modelYear, matchStatus, status
            FROM admin_placa_records WHERE id=${input.recordId} AND lotId=${lotId} LIMIT 1 FOR UPDATE
          `),
        )[0];
        if (!record || record.status !== "pending" || record.matchStatus !== "matched") {
          throw new TRPCError({ code: "CONFLICT", message: "O registro não está pendente de confirmação." });
        }
        const vaultId = await storeCandidateInVault(tx, actor, {
          id: Number(record.id),
          lotId,
          plate: record.plate,
          plateNormalized: record.plateNormalized,
          model: record.model,
          modelNormalized: record.modelNormalized,
          modelYear: Number(record.modelYear),
        }, "operator");
        return { success: true, vaultId, plate: record.plate };
      });
    } catch (error) {
      if (isDuplicateEntry(error)) {
        throw new TRPCError({ code: "CONFLICT", message: "Esta placa já está armazenada no cofre." });
      }
      throw error;
    }
  }),

  searchVault: adminProcedure.input(z.object({
    ...pageInput.shape,
    plate: z.string().trim().max(20).optional(),
    plateMatch: z.enum(["exact", "similar", "one", "two", "sequential", "all"]).default("similar"),
    model: z.string().trim().max(140).optional(),
    yearMin: yearInput.optional(),
    yearMax: yearInput.optional(),
    lotId: idInput.optional(),
    usageStatus: z.enum(["all", "available", "used"]).default("all"),
  }).refine((input) => input.yearMin === undefined || input.yearMax === undefined || input.yearMin <= input.yearMax, {
    message: "O ano inicial não pode ser maior que o final.",
    path: ["yearMin"],
  })).query(async ({ input }) => {
    const db = await requireDb();
    const conditions: SQL[] = [sql`r.authorizationConfirmedAt IS NOT NULL`];
    const plate = input.plate ? normalizePlate(input.plate) : "";
    if (input.plate && !isValidMercosulPlate(plate)) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "Informe uma placa Mercosul válida para filtrar." });
    }
    if (!plate && ["exact", "similar", "one", "two"].includes(input.plateMatch)) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "Informe uma placa matriz para este tipo de comparação." });
    }
    let distance: SQL | null = null;
    const sequential = sql`
      ABS(CAST(SUBSTRING(v.plateNormalized,6,1) AS UNSIGNED) -
          CAST(SUBSTRING(v.plateNormalized,7,1) AS UNSIGNED))=1
    `;
    if (plate) {
      const perPosition = Array.from({ length: 7 }, (_, index) =>
        sql`(SUBSTRING(v.plateNormalized, ${index + 1}, 1) <> SUBSTRING(${plate}, ${index + 1}, 1))`,
      );
      distance = sql`(${sql.join(perPosition, sql` + `)})`;
      if (input.plateMatch === "exact") {
        conditions.push(sql`v.plateNormalized=${plate}`);
      } else if (input.plateMatch === "one") {
        conditions.push(sql`${distance}=1`);
      } else if (input.plateMatch === "two") {
        conditions.push(sql`${distance}=2`);
      } else if (input.plateMatch === "similar") {
        conditions.push(sql`${distance}<=2`);
      }
    }
    if (input.plateMatch === "sequential") {
      conditions.push(sequential);
    }
    if (input.model) {
      const model = normalizeVehicleModel(input.model);
      if (!model) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Informe um modelo válido para filtrar." });
      }
      conditions.push(sql`LOCATE(${model},v.modelNormalized)>0`);
    }
    if (input.yearMin !== undefined) conditions.push(sql`v.modelYear>=${input.yearMin}`);
    if (input.yearMax !== undefined) conditions.push(sql`v.modelYear<=${input.yearMax}`);
    if (input.lotId !== undefined) conditions.push(sql`v.lotId=${input.lotId}`);
    if (input.usageStatus !== "all") conditions.push(sql`v.status=${input.usageStatus}`);

    const where = conditions.length ? sql`WHERE ${sql.join(conditions, sql` AND `)}` : sql``;
    const offset = (input.page - 1) * input.pageSize;
    const order = plate && distance
      ? sql`${distance} ASC, v.storedAt DESC, v.id DESC`
      : sql`v.storedAt DESC, v.id DESC`;
    const [items, count] = await Promise.all([
      db.execute(sql`
        SELECT v.id, v.recordId, v.lotId, l.name AS lotName, v.plate, v.model, v.modelYear,
          v.status, v.storedAt, v.lastUsedAt, v.version
        FROM admin_placa_vault v
        JOIN admin_placa_lots l ON l.id=v.lotId
        JOIN admin_placa_records r ON r.id=v.recordId
        ${where}
        ORDER BY ${order}
        LIMIT ${input.pageSize} OFFSET ${offset}
      `),
      db.execute(sql`
        SELECT COUNT(*) AS total
        FROM admin_placa_vault v
        JOIN admin_placa_lots l ON l.id=v.lotId
        JOIN admin_placa_records r ON r.id=v.recordId
        ${where}
      `),
    ]);
    const normalizedItems = getRows<Record<string, unknown>>(items).map((row) => ({
      id: Number(row.id),
      recordId: Number(row.recordId),
      lotId: Number(row.lotId),
      lotName: dbText(row.lotName),
      plate: dbText(row.plate),
      model: dbText(row.model),
      modelYear: Number(row.modelYear),
      status: z.enum(["available", "used"]).parse(row.status),
      storedAt: dbDate(row.storedAt),
      lastUsedAt: dbDate(row.lastUsedAt),
      version: Number(row.version),
      plateDifference: plate ? plateDifferenceCount(plate, dbText(row.plate)) : null,
    }));
    return {
      items: normalizedItems,
      total: Number(getRows<{ total: number | string }>(count)[0]?.total || 0),
      page: input.page,
      pageSize: input.pageSize,
    };
  }),

  setVaultStatus: adminProcedure.input(z.object({
    id: idInput,
    status: z.enum(["available", "used"]),
    version: z.number().int().min(0),
  })).mutation(async ({ input, ctx }) => {
    const db = await requireDb();
    const actor = requireAdminActor(ctx);
    const initial = getRows<{ lotId: number | string }>(
      await db.execute(sql`
        SELECT v.lotId
        FROM admin_placa_vault v
        JOIN admin_placa_records r ON r.id=v.recordId
        WHERE v.id=${input.id} AND r.authorizationConfirmedAt IS NOT NULL
        LIMIT 1
      `),
    )[0];
    if (!initial) throw new TRPCError({ code: "NOT_FOUND", message: "Registro do cofre não encontrado." });
    const lotId = Number(initial.lotId);
    return db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM admin_placa_lots WHERE id=${lotId} LIMIT 1 FOR UPDATE`);
      const current = getRows<{ status: "available" | "used"; version: number | string }>(
        await tx.execute(sql`
          SELECT v.status, v.version
          FROM admin_placa_vault v
          JOIN admin_placa_records r ON r.id=v.recordId
          WHERE v.id=${input.id} AND v.lotId=${lotId}
            AND r.authorizationConfirmedAt IS NOT NULL
          LIMIT 1 FOR UPDATE
        `),
      )[0];
      if (!current) throw new TRPCError({ code: "NOT_FOUND", message: "Registro do cofre não encontrado." });
      if (Number(current.version) !== input.version) {
        throw new TRPCError({ code: "CONFLICT", message: "O registro foi atualizado por outra sessão. Atualize a lista." });
      }
      if (current.status === input.status) {
        throw new TRPCError({ code: "CONFLICT", message: "O registro já está nesse status." });
      }
      const result = await tx.execute(sql`
        UPDATE admin_placa_vault
        SET status=${input.status},
          lastUsedAt=${input.status === "used" ? sql`CURRENT_TIMESTAMP` : sql`NULL`},
          version=version+1
        WHERE id=${input.id} AND lotId=${lotId} AND version=${input.version} AND status=${current.status}
      `);
      if (getAffectedRows(result) !== 1) {
        throw new TRPCError({ code: "CONFLICT", message: "O registro foi atualizado por outra sessão. Atualize a lista." });
      }
      if (input.status === "used") {
        await tx.execute(sql`
          UPDATE admin_placa_lots
          SET usedCount=usedCount+1, availableCount=GREATEST(0,availableCount-1), version=version+1
          WHERE id=${lotId}
        `);
      } else {
        await tx.execute(sql`
          UPDATE admin_placa_lots
          SET usedCount=GREATEST(0,usedCount-1), availableCount=availableCount+1, version=version+1
          WHERE id=${lotId}
        `);
      }
      await writeActivity(tx, {
        actor,
        action: input.status === "used" ? "vault_marked_used" : "vault_restored",
        entityType: "vault",
        entityId: input.id,
        lotId,
        details: { from: current.status, to: input.status, version: input.version + 1 },
      });
      return { success: true };
    });
  }),

  history: adminProcedure.input(z.object({
    ...pageInput.shape,
    lotId: idInput.optional(),
    entityType: z.enum(["lot", "record", "vault", "simulation", "settings"]).optional(),
    entityId: z.string().trim().max(64).optional(),
  })).query(async ({ input }) => {
    const db = await requireDb();
    const conditions: SQL[] = [];
    if (input.lotId !== undefined) conditions.push(sql`lotId=${input.lotId}`);
    if (input.entityType) conditions.push(sql`entityType=${input.entityType}`);
    if (input.entityId) conditions.push(sql`entityId=${input.entityId}`);
    const where = conditions.length ? sql`WHERE ${sql.join(conditions, sql` AND `)}` : sql``;
    const offset = (input.page - 1) * input.pageSize;
    const [items, count] = await Promise.all([
      db.execute(sql`
        SELECT id, lotId, entityType, entityId, action, details, actor, createdAt
        FROM admin_placa_history ${where}
        ORDER BY id DESC LIMIT ${input.pageSize} OFFSET ${offset}
      `),
      db.execute(sql`SELECT COUNT(*) AS total FROM admin_placa_history ${where}`),
    ]);
    return {
      items: getRows<Record<string, unknown>>(items).map((row) => ({
        id: Number(row.id),
        lotId: row.lotId === null ? null : Number(row.lotId),
        entityType: z.enum(["lot", "record", "vault", "simulation", "settings"]).parse(row.entityType),
        entityId: String(row.entityId),
        action: dbText(row.action),
        actor: dbText(row.actor),
        createdAt: dbDate(row.createdAt),
      })),
      total: Number(getRows<{ total: number | string }>(count)[0]?.total || 0),
      page: input.page,
      pageSize: input.pageSize,
    };
  }),

  simulate: adminProcedure.input(z.object({
    referencePlate: z.string().trim().min(1).max(20),
    mode: plateMode,
  })).mutation(async ({ input, ctx }) => {
    const db = await requireDb();
    const actor = requireAdminActor(ctx);
    const referencePlate = normalizePlate(input.referencePlate);
    if (!isValidMercosulPlate(referencePlate)) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "Informe uma placa matriz Mercosul válida no formato LLLNLNN." });
    }
    const variants = generatePlateVariants(referencePlate, input.mode);
    const runId = randomUUID();
    await db.transaction(async (tx) => {
      await tx.execute(sql`
        INSERT INTO admin_placa_simulations (runId, referencePlate, mode, generatedCount, createdBy)
        VALUES (${runId}, ${referencePlate}, ${input.mode}, ${variants.length}, ${actor})
      `);
      await writeActivity(tx, {
        actor,
        action: "simulation_generated",
        entityType: "simulation",
        entityId: runId,
        details: { mode: input.mode, generatedCount: variants.length },
      });
    });
    return {
      runId,
      referencePlate,
      mode: input.mode,
      counts: {
        generated: variants.length,
        checked: 0,
        found: 0,
        discarded: 0,
        pending: 0,
        errors: 0,
      },
      items: variants.map((variant, index) => ({
        testId: `SIM-${index + 1}`,
        plate: variant.plate,
        differenceCount: variant.differenceCount,
        simulationOnly: true as const,
        outcome: null,
      })),
    };
  }),

  reviewSimulation: adminProcedure.input(z.object({
    runId: z.string().uuid(),
    testId: z.string().regex(/^SIM-[1-9][0-9]{0,3}$/),
    plate: z.string().trim().min(1).max(20),
    outcome: z.enum(["found", "discarded", "pending", "error"]),
  })).mutation(async ({ input, ctx }) => {
    const db = await requireDb();
    const actor = requireAdminActor(ctx);
    return db.transaction(async (tx) => {
      const run = getRows<{ referencePlate: string; mode: PlateSimulationMode }>(
        await tx.execute(sql`SELECT referencePlate, mode FROM admin_placa_simulations WHERE runId=${input.runId} LIMIT 1 FOR UPDATE`),
      )[0];
      if (!run) throw new TRPCError({ code: "NOT_FOUND", message: "Simulação não encontrada." });
      const index = Number(input.testId.slice(4)) - 1;
      const expected = generatePlateVariants(run.referencePlate, run.mode)[index];
      const plate = normalizePlate(input.plate);
      if (!expected || expected.plate !== plate) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "O identificador de teste não corresponde a esta simulação." });
      }
      const inserted = await tx.execute(sql`
        INSERT INTO admin_placa_simulation_reviews
          (runId, testId, plate, differenceCount, outcome, createdBy)
        VALUES
          (${input.runId}, ${input.testId}, ${plate}, ${expected.differenceCount}, ${input.outcome}, ${actor})
      `);
      if (!getInsertId(inserted)) {
        throw new TRPCError({ code: "CONFLICT", message: "Este teste já foi contabilizado nesta simulação." });
      }
      await tx.execute(sql`
        UPDATE admin_placa_simulations
        SET checkedCount=checkedCount+1,
          foundCount=foundCount+${input.outcome === "found" ? 1 : 0},
          discardedCount=discardedCount+${input.outcome === "discarded" ? 1 : 0},
          pendingCount=pendingCount+${input.outcome === "pending" ? 1 : 0},
          errorCount=errorCount+${input.outcome === "error" ? 1 : 0}
        WHERE runId=${input.runId}
      `);
      await writeActivity(tx, {
        actor,
        action: "simulation_item_reviewed",
        entityType: "simulation",
        entityId: input.runId,
        details: { testId: input.testId, outcome: input.outcome },
      });
      return { success: true };
    });
  }),

  simulationHistory: adminProcedure.input(pageInput).query(async ({ input }) => {
    const db = await requireDb();
    const offset = (input.page - 1) * input.pageSize;
    const [items, count] = await Promise.all([
      db.execute(sql`
        SELECT runId, referencePlate, mode, generatedCount, checkedCount, foundCount,
          discardedCount, pendingCount, errorCount, createdBy, createdAt
        FROM admin_placa_simulations
        ORDER BY createdAt DESC, runId DESC
        LIMIT ${input.pageSize} OFFSET ${offset}
      `),
      db.execute(sql`SELECT COUNT(*) AS total FROM admin_placa_simulations`),
    ]);
    return {
      items: getRows<Record<string, unknown>>(items).map((row) => ({
        runId: dbText(row.runId),
        referencePlate: dbText(row.referencePlate),
        mode: plateMode.parse(row.mode),
        generatedCount: Number(row.generatedCount),
        checkedCount: Number(row.checkedCount),
        foundCount: Number(row.foundCount),
        discardedCount: Number(row.discardedCount),
        pendingCount: Number(row.pendingCount),
        errorCount: Number(row.errorCount),
        createdBy: dbText(row.createdBy),
        createdAt: dbDate(row.createdAt),
      })),
      total: Number(getRows<{ total: number | string }>(count)[0]?.total || 0),
      page: input.page,
      pageSize: input.pageSize,
    };
  }),
});
