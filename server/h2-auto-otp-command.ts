/** Isolated command synchronization. No changes to OTP challenge, delivery or menu rules. */
import type { Request, Response } from "express";
import { createHash, randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { getDb } from "./db";
import { authorizedOtpDevice, isH2AutoApkOtpConfigured } from "./h2-auto-otp-apk";
import { readH2AutoOtpHealth } from "./h2-auto-otp-health";
import type { H2AutoOtpHealth } from "../shared/h2AutoOtpHealth";
import { H2_AUTO_OTP_COMMAND_DEFAULT, H2_AUTO_OTP_COMMAND_INITIAL_REVISION, H2_AUTO_OTP_COMMAND_MAX_LENGTH, h2AutoOtpCommandOrDefault, isH2AutoOtpCommand, h2AutoOtpCommandIsApplied, retireH2AutoOtpCommand, validH2AutoOtpCommandAliases } from "../shared/h2AutoOtpCommand";

export const h2AutoOtpCommandSaveSchema = z.object({
  message: z.string().trim().max(H2_AUTO_OTP_COMMAND_MAX_LENGTH).refine(isH2AutoOtpCommand, "Use uma frase de solicitação de código, com pelo menos 3 palavras e até 80 caracteres, sem links ou números."),
  expectedRevision: z.string().regex(/^[a-f0-9]{32}$/),
}).strict();

let ready: Promise<void> | null = null;
async function commandDb(): Promise<any> {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Configuração temporariamente indisponível." });
  if (!ready) ready = (async () => {
    await db.execute(sql`CREATE TABLE IF NOT EXISTS h2_auto_otp_command (
      id TINYINT PRIMARY KEY, revision CHAR(32) NOT NULL, message VARCHAR(80) NOT NULL,
      previous_json JSON NOT NULL, applied_revision CHAR(32) NULL, applied_device_id CHAR(24) NULL,
      applied_token_hash CHAR(64) NULL, applied_at BIGINT NULL
    ) ENGINE=InnoDB`);
    await db.execute(sql`INSERT IGNORE INTO h2_auto_otp_command (id,revision,message,previous_json)
      VALUES (1,${H2_AUTO_OTP_COMMAND_INITIAL_REVISION},${H2_AUTO_OTP_COMMAND_DEFAULT},'[]')`);
  })().catch(error => { ready = null; throw error; });
  await ready;
  return db;
}
function parseAliases(raw: unknown): unknown {
  try { return typeof raw === "string" ? JSON.parse(raw) : raw; } catch { return []; }
}
async function readRow(db: any): Promise<any> {
  const deviceId = process.env.H2_AUTO_OTP_DEVICE_ID || "";
  const result = await db.execute(sql`SELECT c.*, d.token_hash
    FROM h2_auto_otp_command c LEFT JOIN h2_auto_devices d ON d.id=${deviceId}
    WHERE c.id=1 LIMIT 1`);
  const row = result[0]?.[0];
  if (!row) throw Error("OTP_COMMAND_UNAVAILABLE");
  return row;
}
function view(row: any, health: H2AutoOtpHealth | null, now = Date.now()) {
  const message = h2AutoOtpCommandOrDefault(row.message);
  const diagnostics = health?.tokenHash === row.token_hash ? health : null;
  const configured = isH2AutoApkOtpConfigured();
  const applied = configured && h2AutoOtpCommandIsApplied({
    revision: String(row.revision), appliedRevision: row.applied_revision,
    deviceId: process.env.H2_AUTO_OTP_DEVICE_ID || "", appliedDeviceId: row.applied_device_id,
    tokenHash: row.token_hash, appliedTokenHash: row.applied_token_hash,
    versionCode: diagnostics?.apkVersionCode, listenerConnected: diagnostics?.listenerConnected,
    receivedAt: diagnostics?.receivedAt,
  }, now);
  return { message, revision: String(row.revision), activeMessage: applied ? message : H2_AUTO_OTP_COMMAND_DEFAULT,
    synchronized: applied, configured, apkVersionCode: diagnostics?.apkVersionCode ?? null };
}
export async function getH2AutoOtpCommandAdmin() {
  const db = await commandDb();
  const row = await readRow(db);
  const health = await readH2AutoOtpHealth(db, process.env.H2_AUTO_OTP_DEVICE_ID || "");
  return view(row, health);
}
export async function saveH2AutoOtpCommand(input: z.infer<typeof h2AutoOtpCommandSaveSchema>) {
  const db = await commandDb();
  await db.transaction(async (tx: any) => {
    const result = await tx.execute(sql`SELECT revision,message,previous_json FROM h2_auto_otp_command WHERE id=1 FOR UPDATE`);
    const row = result[0]?.[0];
    if (!row || row.revision !== input.expectedRevision)
      throw new TRPCError({ code: "CONFLICT", message: "A frase mudou. Atualize o painel antes de salvar." });
    if (row.message === input.message) return;
    const previous = retireH2AutoOtpCommand(h2AutoOtpCommandOrDefault(row.message), input.message, parseAliases(row.previous_json), Date.now());
    if (!previous) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Aguarde a expiração das frases anteriores antes de editar novamente." });
    // Retain previous commands through the lifetime of already opened login pages.
    await tx.execute(sql`UPDATE h2_auto_otp_command SET revision=${randomBytes(16).toString("hex")},
      message=${input.message}, previous_json=${JSON.stringify(previous)}, applied_revision=NULL,
      applied_device_id=NULL, applied_token_hash=NULL, applied_at=NULL WHERE id=1`);
  });
  return getH2AutoOtpCommandAdmin();
}
/** An optional configuration envelope on the already authenticated /config route.
 * A failure here must never prevent normal config synchronization or code delivery. */
export async function getH2AutoOtpCommandForDevice(deviceId: string, tokenHash: string) {
  if (!isH2AutoApkOtpConfigured() || deviceId !== process.env.H2_AUTO_OTP_DEVICE_ID) return null;
  try {
    const db = await commandDb();
    const result = await db.execute(sql`SELECT revision,message,previous_json,applied_revision,applied_device_id,applied_token_hash
      FROM h2_auto_otp_command WHERE id=1 LIMIT 1`);
    const row = result[0]?.[0];
    if (!row) return null;
    const now = Date.now();
    return { revision: String(row.revision), message: h2AutoOtpCommandOrDefault(row.message),
      previous: validH2AutoOtpCommandAliases(parseAliases(row.previous_json), now),
      requiresAck: row.applied_revision !== row.revision || row.applied_device_id !== deviceId || row.applied_token_hash !== tokenHash };
  } catch { return null; }
}
/** Dedicated ACK. Never adds an unknown field to the existing strict diagnostics ACK. */
export async function acknowledgeH2AutoOtpCommand(req: Request, res: Response) {
  const respond = (status: number, body: object) => res.status(status).set("Cache-Control", "no-store").json(body);
  try {
    const id = await authorizedOtpDevice(req);
    if (!id) return respond(401, { error: "unauthorized" });
    const parsed = z.object({ revision: z.string().regex(/^[a-f0-9]{32}$/) }).strict().safeParse(req.body);
    if (!parsed.success) return respond(400, { error: "invalid_request" });
    const tokenHash = createHash("sha256").update(String(req.header("x-h2-device-token") || "")).digest("hex");
    const db = await commandDb();
    const revision = parsed.data.revision;
    await db.execute(sql`UPDATE h2_auto_otp_command c INNER JOIN h2_auto_devices d ON d.id=${id}
      SET c.applied_revision=c.revision,c.applied_device_id=d.id,c.applied_token_hash=d.token_hash,c.applied_at=${Date.now()}
      WHERE c.id=1 AND c.revision=${revision} AND d.token_hash=${tokenHash}`);
    const result = await db.execute(sql`SELECT c.revision FROM h2_auto_otp_command c INNER JOIN h2_auto_devices d ON d.id=${id}
      WHERE c.id=1 AND c.revision=${revision} AND c.applied_revision=c.revision AND c.applied_device_id=d.id
        AND c.applied_token_hash=d.token_hash AND d.token_hash=${tokenHash} LIMIT 1`);
    if (!result[0]?.[0]) return respond(409, { error: "outdated_revision" });
    return respond(200, { success: true, revision });
  } catch { return respond(503, { error: "temporary_error" }); }
}
/** Fail closed to the original exact phrase, including during backend/APK rollout. */
export async function getActiveH2AutoOtpCommand(): Promise<string> {
  if (!isH2AutoApkOtpConfigured()) return H2_AUTO_OTP_COMMAND_DEFAULT;
  try { return (await getH2AutoOtpCommandAdmin()).activeMessage; }
  catch { return H2_AUTO_OTP_COMMAND_DEFAULT; }
}
