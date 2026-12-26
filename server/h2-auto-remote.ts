import { canSendMediaReceipt } from "../shared/h2AutoMediaReceiptPolicy";
import { h2AutoMediaSchema, mergeH2AutoMediaSettings } from "../shared/h2AutoMediaSettings";
import type { Express, Request, Response } from "express";
import { randomBytes, createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { adminProcedure, router } from "./_core/trpc";
import { getDb, getSetting, upsertSetting } from "./db";
import { groupMonitorPeriod, getGroupMonitor, putGroupMonitor, startGroupMonitorCleanup, changeGroupMonitorCodeLink, reviewGroupMonitorLink } from "./h2-auto-group-monitor";
import { recordH2AutoOtpHealth } from "./h2-auto-otp-health";
import { applyH2AutoFixedCopyForExistingDevices } from "./h2-auto-fixed-copy";
import { getH2AutoOtpCommandAdmin, saveH2AutoOtpCommand, h2AutoOtpCommandSaveSchema, getH2AutoOtpCommandForDevice, acknowledgeH2AutoOtpCommand } from "./h2-auto-otp-command";
import { H2_AUTO_LOGIN_EMAIL_NOTICE_KEY, H2_AUTO_LOGIN_EMAIL_NOTICE_MAX_LENGTH, h2AutoLoginEmailNoticeText } from "../shared/h2AutoLoginEmailNotice";
import { listActiveValidationBlocks, releaseValidationBlock, releaseAllValidationBlocks } from "./h2-auto-validation-blocks";
import { changeSilencedPhone, manualSilencedPhones, legacySilencedEntries, releaseLegacySilencedEntry, normalizeSilencedPhone } from "./h2-auto-silenced-contacts";
import { h2AutoTreeSchema, H2_AUTO_TREE_DEFAULT } from "../shared/h2AutoTree";
import { h2AutoPersonalizationSchema, h2AutoFaqVariationsSchema, H2_AUTO_PERSONALIZATION_DEFAULT, getH2AutoPersonalizedReply } from "../shared/h2AutoPersonalization";
import { configuredH2AutoUnknownReply } from "../shared/h2AutoUnknownReply";
import { mergeH2AutoExpandedFaq } from "../shared/h2AutoFaqPresets";
import { listH2AutoUnknownQuestions, deleteH2AutoUnknownQuestion, ensureH2AutoLearningTable, recordH2AutoUnknownQuestion } from "./h2-auto-learning";
import { H2_AUTO_SHORT_ORDER_NOT_FOUND, applyH2AutoShortCopy } from "../shared/h2AutoShortReplies";
import { h2AutoConfirmationSchema as confirmationSchema } from "../shared/h2AutoConfirmation";
import {
  decodeH2AutoDiagnostics,
  h2AutoDiagnosticsSchema,
  normalizeH2AutoAckPayload,
} from "./h2-auto-diagnostics";
import {
  decodeH2AutoHistory,
  h2AutoHistorySchema,
  mergeH2AutoHistory,
} from "./h2-auto-history";

const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const matchesHash = (stored: unknown, supplied: string) => {
  if (typeof stored !== "string" || !/^[a-f0-9]{64}$/.test(stored))
    return false;
  const actual = Buffer.from(stored, "hex");
  const expected = Buffer.from(hash(supplied), "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
};
const mediaSchema = h2AutoMediaSchema;
const H2_AUTO_TREE_RETIRED = { ...H2_AUTO_TREE_DEFAULT, enabled: false };
const configSchema = z.object({
  tree: h2AutoTreeSchema.optional(),
  personalization: h2AutoPersonalizationSchema.default(() => ({ ...H2_AUTO_PERSONALIZATION_DEFAULT })),
  questionCollectionEnabled: z.boolean().default(false),
  media: mediaSchema.default(() => mediaSchema.parse({})),
  confirmation: confirmationSchema.default(() => confirmationSchema.parse({})),
  enabled: z.boolean(),
  desktopReadOnly: z.boolean().default(true),
  quickReplyText: z.string().max(500).default("Em que posso ajudar?"),
  unknownReplyText: z.string().trim().max(1200).refine(value=>value.length===0||value.length>=3).default(""),
  unknownReplyExplicit: z.boolean().optional(),
  identificationEnabled: z.boolean().default(true),
  identificationSessionHours: z.number().int().min(1).max(720).default(24),
  ordersEnabled: z.boolean().default(false),
  orderSessionHours: z.number().int().min(1).max(72).default(24),
  orderCodeTtlMinutes: z.number().int().min(5).max(30).default(10),
  orderCodeMaxAttempts: z.number().int().min(3).max(10).default(5),
  orderNoOrdersMessage: z
    .string()
    .max(600)
    .default(
      H2_AUTO_SHORT_ORDER_NOT_FOUND
    ),
  welcome: z.string().max(6000),
  menu: z.array(z.string().max(6000)).length(9),
  whatsappMode: z.number().int().min(-1).max(1),
  pauseMinutes: z.number().int().min(1).max(1440),
  // One authoritative phone-scoped control, optional for older APKs.
  // The legacy release command remains supported for targeted opaque entries.
  pauseSync: z.object({
    requestId: z.string().regex(/^[a-f0-9]{32}$/),
    phone: z.string().regex(/^[0-9]{11}$/),
    mode: z.enum(["active","paused","silenced"]),
  }).strict().optional(),
  localPauseRelease: z.object({
    requestId:z.string().regex(/^[a-f0-9]{32}$/),
    scope:z.enum(["all","one"]),
    target:z.string().regex(/^[a-f0-9]{32}$/).default(""),
  }).strict().optional(),
  manualControls: z.array(z.object({
    phone: z.string().regex(/^[0-9]{11}$/),
    mode: z.enum(["paused","silenced","active"]),
    until: z.number().int().min(0).default(0),
  })).max(500).default([]),

  scheduleOn: z.boolean(),
  scheduleStart: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/),
  scheduleEnd: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/),
  blocked: z.string().max(10000),
  rules: z
    .array(
      z.object({
        trigger: z.string().max(120),
        reply: z.string().max(6000),
        mode: z.enum(["exact", "contains"]),
        enabled: z.boolean(),
      })
    )
    .max(100),
});
type RemoteConfig = z.infer<typeof configSchema>;
const initial: RemoteConfig = {
  tree: H2_AUTO_TREE_RETIRED,
  personalization: { ...H2_AUTO_PERSONALIZATION_DEFAULT },
  questionCollectionEnabled: false,
  media: mediaSchema.parse({}),
  confirmation: confirmationSchema.parse({}),
  ordersEnabled: false,
  orderSessionHours: 24,
  orderCodeTtlMinutes: 10,
  orderCodeMaxAttempts: 5,
  orderNoOrdersMessage:
    H2_AUTO_SHORT_ORDER_NOT_FOUND,
  enabled: false,
  desktopReadOnly: true,
  quickReplyText: "Em que posso ajudar?",
  unknownReplyText: "",
  identificationEnabled: true,
  identificationSessionHours: 24,
  welcome: "",
  menu: Array(9).fill(""),
  whatsappMode: -1,
  pauseMinutes: 60,
  manualControls: [],
  scheduleOn: false,
  scheduleStart: "09:00",
  scheduleEnd: "18:00",
  blocked: "",
  rules: [],
};
let ready: Promise<void> | undefined;
function ensure() {
  if (!ready)
    ready = (async () => {
      const db = await getDb();
      if (!db) throw new Error("DB unavailable");
      await db.execute(sql`CREATE TABLE IF NOT EXISTS h2_auto_devices (
 id VARCHAR(32) PRIMARY KEY,
 label VARCHAR(80) NOT NULL,
 pairing_hash CHAR(64) NULL,
 pairing_expires BIGINT NULL,
 pair_attempts INT NOT NULL DEFAULT 0,
 token_hash CHAR(64) NULL,
 config_json JSON NOT NULL,
 revision INT NOT NULL DEFAULT 1,
 last_seen BIGINT NULL,
 applied_revision INT NOT NULL DEFAULT 0,
 created_at BIGINT NOT NULL
 )`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS h2_auto_local_snapshots (
	 device_id VARCHAR(32) PRIMARY KEY,
	 snapshot_json JSON NOT NULL,
	 received_at BIGINT NOT NULL
	 )`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS h2_auto_diagnostics (
	 device_id VARCHAR(32) PRIMARY KEY,
	 diagnostics_json JSON NOT NULL,
	 received_at BIGINT NOT NULL
	 )`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS h2_auto_history (
			 device_id VARCHAR(32) PRIMARY KEY,
		 history_json JSON NOT NULL,
		 received_at BIGINT NOT NULL
		)`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS h2_auto_short_copy_backups (
        device_id VARCHAR(32) NOT NULL,
        campaign_key VARCHAR(80) NOT NULL,
        previous_config JSON NOT NULL,
        previous_revision INT NOT NULL,
        applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (device_id, campaign_key)
      )`);
      // A árvore foi substituída por perguntas personalizadas e aprendizado.
      // Atualização idempotente para aparelhos já vinculados.
      await db.execute(sql`UPDATE h2_auto_devices
        SET config_json=JSON_SET(config_json,'$.tree',CAST(${JSON.stringify(H2_AUTO_TREE_RETIRED)} AS JSON)),
        revision=revision+1
        WHERE JSON_UNQUOTE(JSON_EXTRACT(config_json,'$.tree.enabled')) IS NULL
           OR JSON_UNQUOTE(JSON_EXTRACT(config_json,'$.tree.enabled')) <> 'false'`);
      // Restauração única do modo Desktop, preservando desligamentos futuros.
      await restoreH2AutoDesktopReadingOnce(db).catch(error => {
        console.error("[H2Auto] falha ao restaurar modo Desktop", error);
      });
      // Uma migração idempotente, apenas de textos. Cada aparelho tem backup.
      // A importação inicial de um APK novo (revision=0) permanece intacta.
      await migrateH2AutoShortCopyOnce(db).catch(error => {
        console.error("[H2Auto] falha na atualização de mensagens curtas", error);
      });
      await applyH2AutoFixedCopyForExistingDevices(db);
    })().catch(e => {
      ready = undefined;
      throw e;
    });
  return ready;
}
const rows = async (query: any): Promise<any[]> => {
  const db = await getDb();
  if (!db) throw new Error("DB unavailable");
  const result: any = await db.execute(query);
  return result[0] || [];
};
const decodeConfig = (raw: any): RemoteConfig => {
  const parsed=configSchema.parse(typeof raw === "string" ? JSON.parse(raw) : raw);
  return {...parsed,tree:H2_AUTO_TREE_RETIRED,unknownReplyText:configuredH2AutoUnknownReply(parsed.unknownReplyText,parsed.unknownReplyExplicit)};
};


const H2_AUTO_DESKTOP_RESTORE_CAMPAIGN = "desktop-reading-auto-replies-20261105-v1";
/** Ativa uma só vez o modo Desktop, com backup por aparelho.
 * Um desligamento posterior feito pelo ADM nunca será sobrescrito. */
async function restoreH2AutoDesktopReadingOnce(db: any): Promise<void> {
  const found = await db.execute(sql`SELECT id FROM h2_auto_devices ORDER BY created_at ASC LIMIT 1000`);
  for (const device of (found[0] as any[])) {
    const deviceId = String(device.id);
    await db.transaction(async (tx: any) => {
      const state = await tx.execute(sql`SELECT config_json,revision FROM h2_auto_devices
        WHERE id=${deviceId} LIMIT 1 FOR UPDATE`);
      const row = (state[0] as any[])[0];
      if (!row) return;
      const already = await tx.execute(sql`SELECT device_id FROM h2_auto_short_copy_backups
        WHERE device_id=${deviceId} AND campaign_key=${H2_AUTO_DESKTOP_RESTORE_CAMPAIGN} LIMIT 1`);
      if ((already[0] as any[]).length) return;
      const original = decodeConfig(row.config_json);
      await tx.execute(sql`INSERT INTO h2_auto_short_copy_backups
        (device_id,campaign_key,previous_config,previous_revision)
        VALUES (${deviceId},${H2_AUTO_DESKTOP_RESTORE_CAMPAIGN},
                ${JSON.stringify(original)},${Number(row.revision)})`);
      if (!original.desktopReadOnly) {
        await tx.execute(sql`UPDATE h2_auto_devices SET
          config_json=JSON_SET(config_json,'$.desktopReadOnly',CAST('true' AS JSON)),
          revision=revision+1 WHERE id=${deviceId} AND revision=${Number(row.revision)}`);
      }
    });
  }
}

const H2_AUTO_FAQ_EXPANSION_CAMPAIGN="faq-subperguntas-20261102-v1";
/** Applies once per paired/admin device; stores the pre-change snapshot in the
 * existing backup table. It only touches the personalization field, so
 * menus, existing WhatsApp rules, pauses, access checks and APK are intact.
 * Historical exclusions are respected after the single initial merge. */
async function applyH2AutoFaqExpansion(db:any):Promise<void> {
  const devices=await db.execute(sql`SELECT id FROM h2_auto_devices ORDER BY created_at ASC LIMIT 1000`);
  for(const device of (devices[0] as any[])) {
    await db.transaction(async(tx:any)=>{
      const fetched=await tx.execute(sql`SELECT config_json,revision FROM h2_auto_devices WHERE id=${String(device.id)} FOR UPDATE`);
      const row=(fetched[0] as any[])[0];
      if(!row)return;
      const previous=await tx.execute(sql`SELECT device_id FROM h2_auto_short_copy_backups WHERE device_id=${String(device.id)} AND campaign_key=${H2_AUTO_FAQ_EXPANSION_CAMPAIGN} LIMIT 1`);
      if((previous[0] as any[]).length)return;
      const original=decodeConfig(row.config_json);
      const result=mergeH2AutoExpandedFaq(original.personalization);
      const nextConfig=configSchema.parse({...original,personalization:result.personalization});
      await tx.execute(sql`INSERT INTO h2_auto_short_copy_backups (device_id,campaign_key,previous_config,previous_revision)
        VALUES (${String(device.id)},${H2_AUTO_FAQ_EXPANSION_CAMPAIGN},${JSON.stringify(original)},${Number(row.revision)})`);
      if(JSON.stringify(original.personalization)!==JSON.stringify(nextConfig.personalization)) {
        await tx.execute(sql`UPDATE h2_auto_devices SET config_json=JSON_SET(config_json,'$.personalization',CAST(${JSON.stringify(nextConfig.personalization)} AS JSON)),
          revision=revision+1 WHERE id=${String(device.id)} AND revision=${Number(row.revision)}`);
      }
    });
  }
}

const H2_AUTO_SHORT_COPY_CAMPAIGN = "short-whatsapp-ptbr-20261031-v1";
async function migrateH2AutoShortCopyOnce(db: any): Promise<void> {
  // O conteúdo de contas já configuradas é migrado uma única vez; cadastros
  // novos recebem os textos curtos definidos nos defaults.
  let devices: any[] = [];
  try {
    const result = await db.execute(sql`SELECT id FROM h2_auto_devices WHERE revision > 0 ORDER BY created_at ASC LIMIT 1000`);
    devices = (result[0] || []) as any[];
  } catch (error) {
    console.error("[H2Auto] não foi possível listar aparelhos para atualizar textos", error);
    return;
  }
  let migrated = 0;
  let failed = 0;
  for (const device of devices) {
    try {
      const applied = await db.transaction(async (tx: any) => {
        const fetched = await tx.execute(sql`SELECT config_json,revision FROM h2_auto_devices
          WHERE id=${String(device.id)} FOR UPDATE`);
        const row = (fetched[0] as any[])[0];
        if (!row) return false;
        const previous = await tx.execute(sql`SELECT device_id FROM h2_auto_short_copy_backups
          WHERE device_id=${String(device.id)} AND campaign_key=${H2_AUTO_SHORT_COPY_CAMPAIGN} LIMIT 1`);
        if ((previous[0] as any[]).length) return false;
        const original = decodeConfig(row.config_json);
        const compact = configSchema.parse(applyH2AutoShortCopy(original));
        const originalJson = JSON.stringify(original);
        const compactJson = JSON.stringify(compact);
        // O backup e a atualização são uma única transação. Nenhum estado
        // parcial pode ser enviado ao aparelho.
        await tx.execute(sql`INSERT INTO h2_auto_short_copy_backups
          (device_id,campaign_key,previous_config,previous_revision)
          VALUES (${String(device.id)},${H2_AUTO_SHORT_COPY_CAMPAIGN},
            ${originalJson},${Number(row.revision)})`);
        if (compactJson !== originalJson) {
          await tx.execute(sql`UPDATE h2_auto_devices SET
            config_json=${compactJson}, revision=revision+1
            WHERE id=${String(device.id)} AND revision=${Number(row.revision)}`);
        }
        return true;
      });
      if (applied) migrated++;
    } catch (error) {
      failed++;
      // Nenhum texto parcialmente aplicado: rollback é automático.
      console.error("[H2Auto] migração de texto não aplicada a aparelho", String(device.id), error);
    }
  }
  console.info("[H2Auto] mensagens curtas:", migrated, "aparelho(s) atualizados; falhas:", failed);
}

// Existing photo-only FAQs are inactive; text FAQs remain unchanged.
const withoutReplyImages = (config: RemoteConfig): RemoteConfig => ({
  ...config,
  personalization: {
    ...config.personalization,
    faq: config.personalization.faq
      .filter(rule => rule.answer.trim().length >= 3)
      .map(({image: _legacyImage, ...rule}) => rule),
  },
});
const safeDevice = (r: any) => ({
  id: r.id,
  label: r.label,
  paired: Boolean(r.token_hash),
  revision: Number(r.revision),
  lastSeen: r.last_seen ? Number(r.last_seen) : null,
  appliedRevision: Number(r.applied_revision || 0),
  config: withoutReplyImages(decodeConfig(r.config_json)),
  snapshotConfig:
    r.snapshot_json == null ? null : withoutReplyImages(decodeConfig(r.snapshot_json)),
  snapshotReceivedAt: r.received_at == null ? null : Number(r.received_at),
  diagnostics: decodeH2AutoDiagnostics(r.diagnostics_json),
  diagnosticsReceivedAt:
    r.diagnostics_received_at == null
      ? null
      : Number(r.diagnostics_received_at),
  history: decodeH2AutoHistory(r.history_json),
  historyReceivedAt:
    r.history_received_at == null ? null : Number(r.history_received_at),
});
function mergeWithoutDeleting(
  remote: RemoteConfig,
  local: RemoteConfig
): RemoteConfig {
  const empty =
    !remote.welcome.trim() &&
    remote.menu.every(t => !t.trim()) &&
    remote.rules.length === 0 &&
    !remote.blocked.trim();
  if (empty)
    return {
      ...local,
      tree: remote.tree ?? local.tree,
      media: remote.media,
      manualControls: remote.manualControls,
      localPauseRelease: remote.localPauseRelease,
      confirmation: remote.confirmation,
      personalization: remote.personalization,
      identificationSessionHours: remote.identificationSessionHours,
      desktopReadOnly: remote.desktopReadOnly,
      quickReplyText: remote.quickReplyText,
      unknownReplyText: remote.unknownReplyText,
      unknownReplyExplicit: remote.unknownReplyExplicit,
      ordersEnabled: remote.ordersEnabled,
      orderSessionHours: remote.orderSessionHours,
      orderCodeTtlMinutes: remote.orderCodeTtlMinutes,
      orderCodeMaxAttempts: remote.orderCodeMaxAttempts,
      orderNoOrdersMessage: remote.orderNoOrdersMessage,
    };
  const seen = new Set(
    remote.rules.map(r => r.trigger.trim().toLowerCase() + "|" + r.mode)
  );
  const rules = remote.rules.slice();
  for (const r of local.rules) {
    const k = r.trigger.trim().toLowerCase() + "|" + r.mode;
    if (!seen.has(k) && rules.length < 100) {
      rules.push(r);
      seen.add(k);
    }
  }
  const blocked = [
    ...new Set(
      [...remote.blocked.split(/[\n;,]/), ...local.blocked.split(/[\n;,]/)]
        .map(v => v.trim())
        .filter(Boolean)
    ),
  ]
    .join("\n")
    .slice(0, 10000);
  return {
    ...remote,
    tree: remote.tree ?? local.tree,
    media: remote.media,
    ordersEnabled: remote.ordersEnabled,
    manualControls: remote.manualControls,
    localPauseRelease: remote.localPauseRelease,
    desktopReadOnly: remote.desktopReadOnly,
    welcome: remote.welcome.trim() ? remote.welcome : local.welcome,
    menu: remote.menu.map((v, i) => (v.trim() ? v : local.menu[i])),
    rules,
    blocked,
  };
}
/** Unlinking must also revoke customer-order sessions. The order feature may
 * never have been activated, so its session table can legitimately be absent. */
function isMissingH2AutoSessionTable(error: unknown): boolean {
  const e = error as {
    code?: string;
    errno?: number;
    cause?: { code?: string; errno?: number };
  } | null;
  return (
    e?.code === "ER_NO_SUCH_TABLE" ||
    e?.errno === 1146 ||
    e?.cause?.code === "ER_NO_SUCH_TABLE" ||
    e?.cause?.errno === 1146
  );
}
async function clearH2AutoCustomerSessions(
  db: any,
  deviceId: string
): Promise<void> {
  try {
    await db.execute(
      sql`DELETE FROM h2_auto_order_sessions WHERE device_id=${deviceId}`
    );
  } catch (error) {
    if (!isMissingH2AutoSessionTable(error)) throw error;
  }
}
type H2PauseMode = "active"|"paused"|"silenced";
async function writeUnifiedPause(deviceId:string,phone:string,mode:H2PauseMode,minutes?:number) {
  const input={id:deviceId,phone,mode,minutes};
  await ensure();
  const db=await getDb();
  if(!db)throw new TRPCError({code:"INTERNAL_SERVER_ERROR",message:"Banco indisponível."});
      if(input.mode==="paused"&&!input.minutes)
        throw new TRPCError({code:"BAD_REQUEST",message:"Informe a duração da pausa."});
      for(let attempt=0;attempt<3;attempt++){
        const data=await rows(sql`SELECT config_json,revision FROM h2_auto_devices WHERE id=${input.id} LIMIT 1`);
        if(!data.length)throw new TRPCError({code:"NOT_FOUND",message:"Aparelho não encontrado."});
        const cfg=decodeConfig(data[0].config_json);
        const now=Date.now();
        const nextControls=cfg.manualControls.filter(c=>c.phone!==input.phone);
        nextControls.push({
          phone:input.phone,
          mode:input.mode,
          until:input.mode==="paused"?now+input.minutes!*60000:0,
        });
        if(nextControls.length>500)
          throw new TRPCError({code:"BAD_REQUEST",message:"Limite de contatos atingido."});
        // Keep legacy saved display-name entries: no safe name -> number mapping
        // exists on the server. Remove numeric entries only for this phone.
        const retainedBlocked=cfg.blocked.split(/[\n;,]/).map(x=>x.trim()).filter(x=>
          x.length>0 && normalizeSilencedPhone(x)!==input.phone).join("\n");
        const sync={requestId:randomBytes(16).toString("hex"),phone:input.phone,mode:input.mode};
        const changed:any=await db.execute(sql`UPDATE h2_auto_devices SET
          config_json=JSON_SET(config_json,
            '$.manualControls',CAST(${JSON.stringify(nextControls)} AS JSON),
            '$.blocked',${retainedBlocked},
            '$.pauseSync',CAST(${JSON.stringify(sync)} AS JSON)),
          revision=revision+1
          WHERE id=${input.id} AND revision=${Number(data[0].revision)}`);
        if(changed[0]?.affectedRows) return {success:true,revision:Number(data[0].revision)+1,requestId:sync.requestId};
      }
      throw new TRPCError({code:"CONFLICT",message:"Outra alteração foi salva. Atualize e tente novamente."});
}

export const h2AutoAdminRouter = router({
  prepareContactName: adminProcedure.input(z.object({
    phone:z.string().trim().min(10).max(32),
    confirmedContactPhone:z.literal(true),
  }).strict()).mutation(async ({input})=>{
    const db=await getDb();
    if(!db)throw new TRPCError({code:"SERVICE_UNAVAILABLE",message:"Cadastro Global indisponível."});
    try {
      const {prepareMonitorContactName}=await import("./h2-auto-group-monitor-contact-name");
      return await prepareMonitorContactName(db,input.phone);
    }catch{
      throw new TRPCError({code:"SERVICE_UNAVAILABLE",message:"Não foi possível consultar o Cadastro Global."});
    }
  }),
  groupMonitorContactLinkRequest: adminProcedure.input(z.object({
    id:z.string().regex(/^[a-f0-9]{24}$/),groupId:z.string().regex(/^[a-f0-9]{32}$/),
    memberId:z.string().regex(/^[a-f0-9]{32}$/),label:z.string().min(1).max(64),
    confirmedPhone:z.string().trim().min(10).max(32),
    expectedCustomerNumber:z.number().int().positive().max(2147483647),
    attested:z.literal(true),
  }).strict()).mutation(async ({input})=>{
    try{return await reviewGroupMonitorLink({...input,action:"request_contact"});}
    catch{throw new TRPCError({code:"SERVICE_UNAVAILABLE",message:"Não foi possível iniciar a autorização. Atualize e tente novamente."});}
  }),
  groupMonitor: adminProcedure.input(z.object({ id: z.string().regex(/^[a-f0-9]{24}$/), period: groupMonitorPeriod }).strict())
    .query(async ({ input }) => getGroupMonitor(input.id, input.period)),
  groupMonitorCodeLink: adminProcedure.input(z.object({
    id:z.string().regex(/^[a-f0-9]{24}$/), groupId:z.string().regex(/^[a-f0-9]{32}$/),
    memberId:z.string().regex(/^[a-f0-9]{32}$/), label:z.string().min(1).max(64),
    action:z.enum(["confirm","revoke"]), attested:z.literal(true),
  }).strict()).mutation(async ({input})=>{
    try{return await changeGroupMonitorCodeLink(input);}catch{
      throw new TRPCError({code:"SERVICE_UNAVAILABLE",message:"Consulta cadastral indisponível."});
    }
  }),
  groupMonitorLinkReview: adminProcedure.input(z.object({
    id:z.string().regex(/^[a-f0-9]{24}$/), groupId:z.string().regex(/^[a-f0-9]{32}$/),
    memberId:z.string().regex(/^[a-f0-9]{32}$/), label:z.string().min(1).max(64),
    action:z.enum(["inspect","request","mark_previous","undo_previous"]), correctedFirstName:z.string().trim().min(1).max(64).optional(),
    attested:z.literal(true).optional(), referenceKey:z.string().regex(/^[a-f0-9]{64}$/).optional(),
  }).strict().refine(input=>input.action==="inspect" || (input.action==="request" ? (!!input.correctedFirstName && input.attested===true) : !!input.referenceKey)))
    .mutation(async ({input})=>{
      try{return await reviewGroupMonitorLink(input);}catch{
        throw new TRPCError({code:"SERVICE_UNAVAILABLE",message:"Revisão cadastral indisponível."});
      }
    }),
  loginWhatsappCommand: adminProcedure.query(() => getH2AutoOtpCommandAdmin()),
  saveLoginWhatsappCommand: adminProcedure.input(h2AutoOtpCommandSaveSchema)
    .mutation(({ input }) => saveH2AutoOtpCommand(input)),
  // Website-only copy, independent of all APK/device revisions and OTP rules.
  loginEmailNotice: adminProcedure.query(async () => ({
    message: h2AutoLoginEmailNoticeText(await getSetting(H2_AUTO_LOGIN_EMAIL_NOTICE_KEY)),
  })),
  saveLoginEmailNotice: adminProcedure
    .input(z.object({ message: z.string().trim().min(1).max(H2_AUTO_LOGIN_EMAIL_NOTICE_MAX_LENGTH) }).strict())
    .mutation(async ({ input }) => {
      if (!await getDb()) throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "Configuração temporariamente indisponível." });
      await upsertSetting(H2_AUTO_LOGIN_EMAIL_NOTICE_KEY, input.message);
      if (await getSetting(H2_AUTO_LOGIN_EMAIL_NOTICE_KEY) !== input.message)
        throw new TRPCError({ code: "CONFLICT", message: "Não foi possível confirmar o salvamento. Atualize e tente novamente." });
      return { message: input.message };
    }),
  // Each pause-release request is explicit, revision-bound and scoped to one device.
  // A target must be in the most recently authenticated APK diagnostic snapshot.
  releaseLocalPause: adminProcedure
    .input(z.object({
      id:z.string().regex(/^[a-f0-9]{24}$/),
      expectedRevision:z.number().int().min(1),
      scope:z.enum(["one","all"]),
      target:z.string().regex(/^[a-f0-9]{32}$/).optional(),
    }).strict())
    .mutation(async ({input})=>{
      await ensure();
      const db=await getDb();
      if(!db)throw new TRPCError({code:"INTERNAL_SERVER_ERROR",message:"Banco indisponível."});
      if(input.scope==="one"&&!input.target)
        throw new TRPCError({code:"BAD_REQUEST",message:"Selecione uma pausa válida."});
      const rowsFound=await rows(sql`SELECT d.config_json,d.revision,x.diagnostics_json
        FROM h2_auto_devices d
        LEFT JOIN h2_auto_diagnostics x ON x.device_id=d.id
        WHERE d.id=${input.id} LIMIT 1`);
      const current=rowsFound[0];
      if(!current)throw new TRPCError({code:"NOT_FOUND",message:"Aparelho não encontrado."});
      if(Number(current.revision)!==input.expectedRevision)
        throw new TRPCError({code:"CONFLICT",message:"Configuração mudou. Atualize o painel."});
      const reported=decodeH2AutoDiagnostics(current.diagnostics_json);
      const entries=reported?.localPauseEntries||[];
      if(reported?.apkVersionCode == null || reported.apkVersionCode<107)
        throw new TRPCError({code:"PRECONDITION_FAILED",message:"Instale o APK 2.07 para liberar pausas locais."});
      if(input.scope==="one" && !entries.some(x=>x.id===input.target))
        throw new TRPCError({code:"BAD_REQUEST",message:"Registro não encontrado no último relatório do APK."});
      if(input.scope==="all" && entries.length===0 && (reported.localPauseActiveRecords||0)===0)
        throw new TRPCError({code:"BAD_REQUEST",message:"Não há pausas locais relatadas para liberar."});
      const requestId=randomBytes(16).toString("hex");
      const command={requestId,scope:input.scope,target:input.scope==="one"?input.target!:""};
      const changed:any=await db.execute(sql`UPDATE h2_auto_devices
        SET config_json=JSON_SET(config_json,'$.localPauseRelease',CAST(${JSON.stringify(command)} AS JSON)),
        revision=revision+1
        WHERE id=${input.id} AND revision=${input.expectedRevision}`);
      if(!changed[0]?.affectedRows)
        throw new TRPCError({code:"CONFLICT",message:"Configuração mudou. Recarregue."});
      return {success:true,requestId,revision:input.expectedRevision+1};
    }),
  // Canonical ADM pause control writes both legacy sources in one revision.
  // This prevents a "released" phone from remaining in the old blocked list.
  // Saved-name blocks with ambiguous ownership remain independent and visible.
  setUnifiedPause: adminProcedure
    .input(z.object({
      id:z.string().regex(/^[a-f0-9]{24}$/),
      phone:z.string().regex(/^[0-9]{11}$/),
      mode:z.enum(["active","paused","silenced"]),
      minutes:z.number().int().min(1).max(1440).optional(),
    }).strict())
    .mutation(async ({input})=>{
      await ensure();
      const db=await getDb();
      if(!db)throw new TRPCError({code:"INTERNAL_SERVER_ERROR",message:"Banco indisponível."});
      return writeUnifiedPause(input.id,input.phone,input.mode,input.minutes);
    }),
  manualControls: adminProcedure
    .input(z.object({id:z.string().regex(/^[a-f0-9]{24}$/)}))
    .query(async ({input})=>{
      await ensure();
      const data=await rows(sql`SELECT config_json,revision,applied_revision FROM h2_auto_devices WHERE id=${input.id} LIMIT 1`);
      if(!data.length)throw new TRPCError({code:"NOT_FOUND",message:"Aparelho não encontrado."});
      const config=decodeConfig(data[0].config_json);
      return {contacts:config.manualControls,revision:Number(data[0].revision),
        appliedRevision:Number(data[0].applied_revision||0)};
    }),
  setManualControl: adminProcedure
    .input(z.object({
      id:z.string().regex(/^[a-f0-9]{24}$/),
      phone:z.string().regex(/^[0-9]{11}$/),
      mode:z.enum(["active","paused","silenced"]),
      minutes:z.number().int().min(1).max(1440).optional(),
    }))
    .mutation(async ({input})=>{
      await ensure();
      const db=await getDb();
      if(!db)throw new TRPCError({code:"INTERNAL_SERVER_ERROR",message:"Banco indisponível"});
      if(input.mode==="paused"&&!input.minutes)
        throw new TRPCError({code:"BAD_REQUEST",message:"Informe os minutos da pausa."});
      for(let retry=0;retry<3;retry++){
        const data=await rows(sql`SELECT config_json,revision FROM h2_auto_devices WHERE id=${input.id} LIMIT 1`);
        if(!data.length)throw new TRPCError({code:"NOT_FOUND",message:"Aparelho não encontrado"});
        const cfg=decodeConfig(data[0].config_json);
        const until=input.mode==="paused"?Date.now()+input.minutes!*60000:0;
        const contacts=cfg.manualControls.filter(c=>c.phone!==input.phone);
        contacts.push({phone:input.phone,mode:input.mode,until});
        if(contacts.length>500)throw new TRPCError({code:"BAD_REQUEST",message:"Limite de contatos atingido"});
        const changed:any=await db.execute(sql`UPDATE h2_auto_devices SET
          config_json=JSON_SET(config_json,'$.manualControls',CAST(${JSON.stringify(contacts)} AS JSON)),
          revision=revision+1 WHERE id=${input.id} AND revision=${Number(data[0].revision)}`);
        if(changed[0]?.affectedRows)
          return {success:true,revision:Number(data[0].revision)+1};
      }
      throw new TRPCError({code:"CONFLICT",message:"Outra alteração foi salva. Atualize e tente novamente."});
    }),
  silencedContacts: adminProcedure
    .input(z.object({id:z.string().regex(/^[a-f0-9]{24}$/)}))
    .query(async({input})=>{
      await ensure();
      const data=await rows(sql`SELECT config_json,revision,applied_revision FROM h2_auto_devices WHERE id=${input.id} LIMIT 1`);
      if(!data.length) throw new TRPCError({code:"NOT_FOUND",message:"Aparelho não encontrado."});
      const cfg=decodeConfig(data[0].config_json);
      return {phones:manualSilencedPhones(cfg.blocked),legacyNames:legacySilencedEntries(cfg.blocked),revision:Number(data[0].revision),
        appliedRevision:Number(data[0].applied_revision||0)};
    }),
  setSilencedContact: adminProcedure
    .input(z.object({id:z.string().regex(/^[a-f0-9]{24}$/),
      phone:z.string().trim().min(10).max(30),
      action:z.enum(["block","release"])}))
    .mutation(async({input})=>{
      await ensure();
      const db=await getDb();
      if(!db) throw new TRPCError({code:"INTERNAL_SERVER_ERROR",message:"Banco indisponível."});
      // Optimistic revision locking: no stale admin draft can overwrite other settings.
      for(let attempt=0;attempt<3;attempt++){
        const data=await rows(sql`SELECT config_json,revision FROM h2_auto_devices WHERE id=${input.id} LIMIT 1`);
        if(!data.length) throw new TRPCError({code:"NOT_FOUND",message:"Aparelho não encontrado."});
        const cfg=decodeConfig(data[0].config_json);
        let blocked:string;
        try {blocked=changeSilencedPhone(cfg.blocked,input.phone,input.action);}
        catch(e){throw new TRPCError({code:"BAD_REQUEST",message:e instanceof Error?e.message:"Telefone inválido."});}
        if(blocked===cfg.blocked) return {success:true,revision:Number(data[0].revision)};
        const changed:any=await db.execute(sql`UPDATE h2_auto_devices
          SET config_json=JSON_SET(config_json,'$.blocked',${blocked}),revision=revision+1
          WHERE id=${input.id} AND revision=${Number(data[0].revision)}`);
        if(changed[0]?.affectedRows) return {success:true,revision:Number(data[0].revision)+1};
      }
      throw new TRPCError({code:"CONFLICT",message:"Configuração alterada. Tente novamente."});
    }),

  releaseLegacySilencedContact: adminProcedure
    .input(z.object({
      id:z.string().regex(/^[a-f0-9]{24}$/),
      legacyEntry:z.string().trim().min(1).max(1000),
    }))
    .mutation(async({input})=>{
      await ensure();
      const db=await getDb();
      if(!db) throw new TRPCError({code:"INTERNAL_SERVER_ERROR",message:"Banco indisponível."});
      // Exact-match optimistic update: never clear other names or phone numbers.
      for(let attempt=0;attempt<3;attempt++){
        const data=await rows(sql`SELECT config_json,revision FROM h2_auto_devices WHERE id=${input.id} LIMIT 1`);
        if(!data.length) throw new TRPCError({code:"NOT_FOUND",message:"Aparelho não encontrado."});
        const cfg=decodeConfig(data[0].config_json);
        let blocked:string;
        try { blocked=releaseLegacySilencedEntry(cfg.blocked,input.legacyEntry); }
        catch(e) { throw new TRPCError({code:"BAD_REQUEST",message:e instanceof Error?e.message:"Bloqueio antigo inválido."}); }
        const changed:any=await db.execute(sql`UPDATE h2_auto_devices
          SET config_json=JSON_SET(config_json,'$.blocked',${blocked}),revision=revision+1
          WHERE id=${input.id} AND revision=${Number(data[0].revision)}`);
        if(changed[0]?.affectedRows) return {success:true,revision:Number(data[0].revision)+1};
      }
      throw new TRPCError({code:"CONFLICT",message:"Configuração alterada. Atualize e tente novamente."});
    }),
  validationBlocks: adminProcedure
    .input(z.object({id:z.string().regex(/^[a-f0-9]{24}$/)}))
    .query(async ({input}) => listActiveValidationBlocks(input.id)),
  releaseValidationBlock: adminProcedure
    .input(z.object({id:z.string().regex(/^[a-f0-9]{24}$/),sessionId:z.string().regex(/^[a-f0-9]{64}$/),restart:z.boolean().default(false)}))
    .mutation(async ({input}) => ({success:await releaseValidationBlock(input.id,input.sessionId,input.restart)})),
  releaseAllValidationBlocks: adminProcedure
    .input(z.object({id:z.string().regex(/^[a-f0-9]{24}$/),confirmed:z.literal(true)}))
    .mutation(async ({input}) => ({released:await releaseAllValidationBlocks(input.id)})),
  list: adminProcedure.query(async () => {
    await ensure();
    const db=await getDb();
    if(db) {
      await applyH2AutoFixedCopyForExistingDevices(db);
      await applyH2AutoFaqExpansion(db);
    }
    return (
      await rows(
        sql`SELECT d.*, s.snapshot_json, s.received_at, q.diagnostics_json, q.received_at AS diagnostics_received_at, h.history_json, h.received_at AS history_received_at FROM h2_auto_devices d LEFT JOIN h2_auto_local_snapshots s ON s.device_id=d.id LEFT JOIN h2_auto_diagnostics q ON q.device_id=d.id LEFT JOIN h2_auto_history h ON h.device_id=d.id ORDER BY d.created_at DESC LIMIT 30`
      )
    ).map(safeDevice);
  }),
  create: adminProcedure
    .input(z.object({ label: z.string().trim().min(1).max(80) }))
    .mutation(async ({ input }) => {
      await ensure();
      const id = randomBytes(12).toString("hex"),
        code = String(randomBytes(4).readUInt32BE() % 100000000).padStart(
          8,
          "0"
        );
      const db = await getDb();
      if (!db) throw new Error("DB unavailable");
      await db.execute(sql`INSERT INTO h2_auto_devices (id,label,pairing_hash,pairing_expires,token_hash,config_json,revision,created_at) VALUES (
   ${id},${input.label},${hash(code)},${Date.now() + 10 * 60 * 1000},NULL,${JSON.stringify(initial)},0,${Date.now()})`);
      return { id, code, expiresInSeconds: 600 };
    }),
  pairCode: adminProcedure
    .input(z.object({ id: z.string().length(24) }))
    .mutation(async ({ input }) => {
      await ensure();
      const code = String(randomBytes(4).readUInt32BE() % 100000000).padStart(
        8,
        "0"
      );
      const db = await getDb();
      if (!db) throw new Error("DB unavailable");
      await db.execute(
        sql`UPDATE h2_auto_devices SET pairing_hash=${hash(code)},pairing_expires=${Date.now() + 600000},pair_attempts=0 WHERE id=${input.id}`
      );
      return { code, expiresInSeconds: 600 };
    }),
  save: adminProcedure
    .input(
      z.object({
        id: z.string().length(24),
        config: configSchema,
        expectedRevision: z.number().int().min(0),
      })
    )
    .mutation(async ({ input }) => {
      await ensure();
      const db = await getDb();
      if (!db) throw new Error("DB unavailable");
      // Legacy WhatsApp response texts are edited through saveReplyRules only.
      // Never erase them when saving unrelated timing, schedule or device settings.
      const current = (await rows(sql`SELECT config_json, revision FROM h2_auto_devices WHERE id=${input.id} LIMIT 1`))[0];
      if (!current) throw new TRPCError({ code: "NOT_FOUND", message: "Aparelho H2 AUTO não encontrado." });
      if (Number(current.revision) !== input.expectedRevision)
        throw new TRPCError({ code: "CONFLICT", message: "As configurações foram atualizadas. Recarregue antes de salvar." });
      const saved = decodeConfig(current.config_json);
      const preserved: RemoteConfig = {
        ...input.config,
        tree: H2_AUTO_TREE_RETIRED,
        welcome: saved.welcome,
        menu: saved.menu,
        rules: saved.rules,
        // FAQ attachments have their own save operation. A general settings
        // form (including older open tabs) must never erase these images.
        personalization: saved.personalization,
        manualControls: saved.manualControls,
        localPauseRelease: saved.localPauseRelease,
        pauseSync: saved.pauseSync,
        blocked: saved.blocked,
        quickReplyText: saved.quickReplyText,
        unknownReplyText: saved.unknownReplyText,
        unknownReplyExplicit: saved.unknownReplyExplicit,
      };
      const result: any = await db.execute(
        sql`UPDATE h2_auto_devices SET config_json=${JSON.stringify(preserved)},revision=revision+1 WHERE id=${input.id} AND revision=${input.expectedRevision}`
      );
      if (!result[0]?.affectedRows)
        throw new TRPCError({
          code: "CONFLICT",
          message:
            "A configuração mudou. Atualize antes de salvar para não sobrescrever alterações.",
        });
      return { success: true };
    }),
  // Exclusivo da resposta rapida da notificacao; nao regrava outras
  // configuracoes, pausas, bloqueios, identificacao ou perguntas do H2 AUTO.
  saveQuickReplyText: adminProcedure
    .input(z.object({
      id: z.string().regex(/^[a-f0-9]{24}$/),
      expectedRevision: z.number().int().min(0),
      text: z.string().trim().min(1).max(500),
    }))
    .mutation(async ({input}) => {
      await ensure();
      const db=await getDb();
      if(!db) throw new TRPCError({code:"INTERNAL_SERVER_ERROR",message:"Banco indisponível."});
      const result:any=await db.execute(sql`
        UPDATE h2_auto_devices
        SET config_json=JSON_SET(config_json,'$.quickReplyText',CAST(${JSON.stringify(input.text)} AS JSON)),
            revision=revision+1
        WHERE id=${input.id} AND revision=${input.expectedRevision}
      `);
      if(!result[0]?.affectedRows)
        throw new TRPCError({code:"CONFLICT",message:"Configuração atualizada por outro processo. Recarregue antes de salvar a resposta rápida."});
      return {success:true,revision:input.expectedRevision+1};
    }),
  // Editable message used after all approved FAQs and local rules were checked.
  // This mutation updates only the one JSON key and protects concurrent edits.
  saveUnknownReplyText: adminProcedure
    .input(z.object({
      id: z.string().regex(/^[a-f0-9]{24}$/),
      expectedRevision: z.number().int().min(0),
      text: z.string().trim().max(1200).refine(value=>value.length===0||value.length>=3),
    }))
    .mutation(async ({input}) => {
      await ensure();
      const db=await getDb();
      if(!db) throw new TRPCError({code:"INTERNAL_SERVER_ERROR",message:"Banco indisponível."});
      const result:any=await db.execute(sql`
        UPDATE h2_auto_devices
        SET config_json=JSON_SET(config_json,'$.unknownReplyText',CAST(${JSON.stringify(input.text)} AS JSON),
          '$.unknownReplyExplicit',CAST('true' AS JSON)),
            revision=revision+1
        WHERE id=${input.id} AND revision=${input.expectedRevision}
      `);
      if(!result[0]?.affectedRows)
        throw new TRPCError({code:"CONFLICT",message:"Configuração alterada. Recarregue antes de salvar a mensagem sem resposta."});
      return {success:true,revision:input.expectedRevision+1};
    }),
  saveReplyRules: adminProcedure
    .input(z.object({
      id: z.string().regex(/^[a-f0-9]{24}$/),
      expectedRevision: z.number().int().min(0),
      rules: configSchema.shape.rules,
    }))
    .mutation(async ({ input }) => {
      await ensure();
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco indisponível." });
      const result: any = await db.execute(sql`UPDATE h2_auto_devices
        SET config_json=JSON_SET(config_json, '$.rules', CAST(${JSON.stringify(input.rules)} AS JSON)),
            revision=revision+1
        WHERE id=${input.id} AND revision=${input.expectedRevision}`);
      if (!result[0]?.affectedRows) throw new TRPCError({
        code: "CONFLICT", message: "As respostas mudaram no servidor. Atualize antes de salvar para não sobrescrever mensagens.",
      });
      return { success: true, revision: input.expectedRevision + 1 };
    }),

  // Nova fila de aprendizado: pode ser desligada sem apagar respostas cadastradas.
  learningQuestions: adminProcedure
    .input(z.object({id:z.string().regex(/^[a-f0-9]{24}$/),limit:z.number().int().min(10).max(500).default(50)}))
    .query(async ({input}) => {
      await ensure();
      return listH2AutoUnknownQuestions(input.id,input.limit);
    }),
  setQuestionCollection: adminProcedure
    .input(z.object({id:z.string().regex(/^[a-f0-9]{24}$/),enabled:z.boolean()}))
    .mutation(async ({input}) => {
      await ensure();
      const db=await getDb();
      if(!db) throw new TRPCError({code:"INTERNAL_SERVER_ERROR",message:"Banco indisponível."});
      const result:any=await db.execute(sql`UPDATE h2_auto_devices SET
        config_json=JSON_SET(config_json,'$.questionCollectionEnabled',CAST(${JSON.stringify(input.enabled)} AS JSON)),
        revision=revision+1 WHERE id=${input.id}`);
      if(!result[0]?.affectedRows)
        throw new TRPCError({code:"NOT_FOUND",message:"Aparelho não encontrado."});
      return {success:true,enabled:input.enabled};
    }),
  deleteLearningQuestion: adminProcedure
    .input(z.object({id:z.string().regex(/^[a-f0-9]{24}$/),questionHash:z.string().regex(/^[a-f0-9]{64}$/)}))
    .mutation(async ({input}) => {
      await deleteH2AutoUnknownQuestion(input.id,input.questionHash);
      return {success:true};
    }),
  clearLearningQuestions: adminProcedure
    .input(z.object({id:z.string().regex(/^[a-f0-9]{24}$/),confirmed:z.literal(true)}))
    .mutation(async ({input}) => {
      await deleteH2AutoUnknownQuestion(input.id);
      return {success:true};
    }),
  answerLearningQuestion: adminProcedure
    .input(z.object({
      id:z.string().regex(/^[a-f0-9]{24}$/),
      questionHash:z.string().regex(/^[a-f0-9]{64}$/),
      answer:z.string().trim().min(3).max(1200),
      variations:h2AutoFaqVariationsSchema.default(""),
    }))
    .mutation(async ({input}) => {
      await ensure();
      await ensureH2AutoLearningTable();
      const db=await getDb();
      if(!db) throw new TRPCError({code:"INTERNAL_SERVER_ERROR",message:"Banco indisponível."});
      const questions=await rows(sql`SELECT question FROM h2_auto_unanswered_questions
        WHERE device_id=${input.id} AND question_hash=${input.questionHash} LIMIT 1`);
      if(!questions.length)
        throw new TRPCError({code:"NOT_FOUND",message:"Pergunta não encontrada ou já excluída."});
      const current=(await rows(sql`SELECT config_json,revision FROM h2_auto_devices
        WHERE id=${input.id} LIMIT 1`))[0];
      if(!current) throw new TRPCError({code:"NOT_FOUND",message:"Aparelho não encontrado."});
      const config=decodeConfig(current.config_json);
      const question=String(questions[0].question).slice(0,160);
      const faqId="learn_"+input.questionHash.slice(0,20);
      const entries=[...withoutReplyImages(config).personalization.faq];
      const index=entries.findIndex(item=>item.id===faqId ||
        item.question.trim().toLocaleLowerCase("pt-BR")===question.trim().toLocaleLowerCase("pt-BR"));
      const entry={...(index>=0?entries[index]:{}),id:index>=0?entries[index].id:faqId,question,
        variations:input.variations,answer:input.answer,enabled:true};
      if(index>=0) entries[index]=entry; else entries.push(entry);
      const personalization=h2AutoPersonalizationSchema.parse({
        ...config.personalization,faq:entries,
      });
      const updated:any=await db.execute(sql`UPDATE h2_auto_devices
        SET config_json=JSON_SET(config_json,'$.personalization',CAST(${JSON.stringify(personalization)} AS JSON)),
            revision=revision+1 WHERE id=${input.id} AND revision=${Number(current.revision)}`);
      if(!updated[0]?.affectedRows)
        throw new TRPCError({code:"CONFLICT",message:"Outro usuário alterou as respostas. Atualize e tente novamente."});
      await deleteH2AutoUnknownQuestion(input.id,input.questionHash);
      return {success:true,faqId:entry.id,revision:Number(current.revision)+1,
        active:personalization.enabled};
    }),
  savePersonalization: adminProcedure
    .input(z.object({
      id: z.string().regex(/^[a-f0-9]{24}$/),
      personalization: h2AutoPersonalizationSchema,
      expectedRevision: z.number().int().min(0).optional(),
    }))
    .mutation(async ({ input }) => {
      await ensure();
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco indisponível." });
      const cleanPersonalization=withoutReplyImages({...initial,personalization:input.personalization}).personalization;
      if(cleanPersonalization.faq.length!==input.personalization.faq.length)
        throw new TRPCError({code:"BAD_REQUEST",message:"Cada pergunta precisa de uma resposta em texto."});
      const current=(await rows(sql`SELECT revision FROM h2_auto_devices WHERE id=${input.id} LIMIT 1`))[0];
      if(!current) throw new TRPCError({code:"NOT_FOUND",message:"Aparelho não encontrado."});
      const revision=Number(current.revision);
      if(input.expectedRevision !== undefined && input.expectedRevision !== revision)
        throw new TRPCError({code:"CONFLICT",message:"As respostas mudaram. Atualize o painel antes de salvar."});
      const updated: any = await db.execute(sql`UPDATE h2_auto_devices
        SET config_json=JSON_SET(config_json,'$.personalization',
          CAST(${JSON.stringify(cleanPersonalization)} AS JSON)),
          revision=revision+1 WHERE id=${input.id} AND revision=${revision}`);
      if (!updated[0]?.affectedRows)
        throw new TRPCError({ code: "CONFLICT", message: "As respostas mudaram. Atualize o painel antes de salvar." });
      return { success: true, revision:revision+1 };
    }),
  previewPersonalization: adminProcedure
    .input(z.object({
      input: z.string().trim().min(1).max(280),
      personalization: h2AutoPersonalizationSchema,
    }))
    .mutation(({ input }) => ({
      answer: getH2AutoPersonalizedReply(input.input, input.personalization),
      note: "Prévia de orientação pública; sem consultar dados de clientes ou usar IA paga.",
    })),
  saveConfirmation: adminProcedure
    .input(z.object({
      id: z.string().regex(/^[a-f0-9]{24}$/),
      confirmation: confirmationSchema,
      expectedRevision: z.number().int().min(0),
    }))
    .mutation(async ({ input }) => {
      await ensure();
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco indisponível." });
      const changed: any = await db.execute(sql`UPDATE h2_auto_devices
        SET config_json=JSON_SET(config_json, '$.confirmation', CAST(${JSON.stringify(input.confirmation)} AS JSON)),
            revision=revision+1
        WHERE id=${input.id} AND revision=${input.expectedRevision}`);
      if (!changed[0]?.affectedRows) throw new TRPCError({
        code: "CONFLICT",
        message: "O aparelho recebeu outras alterações. Atualize o ADM antes de salvar para evitar conflitos.",
      });
      return { success: true, revision: input.expectedRevision + 1 };
    }),
  saveIdentificationValidity: adminProcedure
    .input(z.object({ id: z.string().regex(/^[a-f0-9]{24}$/), hours: z.number().int().min(1).max(720) }))
    .mutation(async ({input})=>{
      await ensure();
      const db=await getDb(); if(!db)throw new Error("DB unavailable");
      const result:any=await db.execute(sql`UPDATE h2_auto_devices SET
        config_json=JSON_SET(config_json,'$.identificationSessionHours',${input.hours}),
        revision=revision+1 WHERE id=${input.id}`);
      if(!result[0]?.affectedRows)throw new TRPCError({code:"NOT_FOUND",message:"Aparelho não encontrado."});
      return {success:true,hours:input.hours};
    }),
  saveSafetySwitch: adminProcedure
    .input(z.object({ id: z.string().regex(/^[a-f0-9]{24}$/), key: z.enum(["enabled","identificationEnabled","desktopReadOnly","ordersEnabled"]), value: z.boolean() }))
    .mutation(async ({input})=>{
      await ensure();
      const db=await getDb(); if(!db)throw new Error("DB unavailable");
      // Atomic JSON key update; does not overwrite drafts, menus or other settings.
      const path=input.key==="enabled"?"$.enabled":input.key==="desktopReadOnly"?"$.desktopReadOnly":input.key==="ordersEnabled"?"$.ordersEnabled":"$.identificationEnabled";
      const updated:any=await db.execute(sql`UPDATE h2_auto_devices SET config_json=JSON_SET(config_json,${path},JSON_EXTRACT(${input.value ? "true" : "false"},'$')),revision=revision+1 WHERE id=${input.id}`);
      if(!updated[0]?.affectedRows)throw new TRPCError({code:"NOT_FOUND",message:"Aparelho não encontrado."});
      return {success:true};
    }),
  saveTree: adminProcedure
    .input(z.object({
      id:z.string().regex(/^[a-f0-9]{24}$/),
      tree:h2AutoTreeSchema,
      baseTree:h2AutoTreeSchema.optional(),
      expectedRevision:z.number().int().min(0),
    }))
    .mutation(async () => {
      throw new TRPCError({code:"FORBIDDEN",message:"A árvore de atendimento foi substituída por perguntas personalizadas."});
    }),
  saveMedia: adminProcedure
    .input(
      z.object({
        id: z.string().length(24),
        media: mediaSchema,
        expectedRevision: z.number().int().min(0),
      })
    )
    .mutation(async ({ input }) => {
      await ensure();
      const db = await getDb();
      if (!db) throw new Error("DB unavailable");
      const data = await rows(
        sql`SELECT config_json,revision FROM h2_auto_devices WHERE id=${input.id} LIMIT 1`
      );
      const row = data[0];
      if (!row)
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Aparelho não encontrado no H2 AUTO.",
        });
      if (Number(row.revision) !== input.expectedRevision)
        throw new TRPCError({
          code: "CONFLICT",
          message:
            "A configuração mudou. Atualize antes de salvar a mídia para não sobrescrever alterações.",
        });
      const updated: RemoteConfig = mergeH2AutoMediaSettings(decodeConfig(row.config_json),input.media);
      const result: any = await db.execute(
        sql`UPDATE h2_auto_devices SET config_json=${JSON.stringify(updated)},revision=revision+1 WHERE id=${input.id} AND revision=${input.expectedRevision}`
      );
      if (!result[0]?.affectedRows)
        throw new TRPCError({
          code: "CONFLICT",
          message:
            "A configuração mudou durante o salvamento da mídia. Atualize antes de tentar novamente.",
        });
      return {
        success: true,
        revision: input.expectedRevision + 1,
        media: updated.media,
      };
    }),
  mergeLocal: adminProcedure
    .input(
      z.object({
        id: z.string().length(24),
        expectedRevision: z.number().int().min(0),
      })
    )
    .mutation(async ({ input }) => {
      await ensure();
      const data = await rows(
        sql`SELECT d.config_json,d.revision,s.snapshot_json FROM h2_auto_devices d LEFT JOIN h2_auto_local_snapshots s ON s.device_id=d.id WHERE d.id=${input.id} LIMIT 1`
      );
      const row = data[0];
      if (!row?.snapshot_json)
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "O aparelho ainda não enviou sua cópia local.",
        });
      if (Number(row.revision) !== input.expectedRevision)
        throw new TRPCError({
          code: "CONFLICT",
          message: "O ADM foi alterado. Recarregue para evitar sobrescrever.",
        });
      const merged = mergeWithoutDeleting(
        decodeConfig(row.config_json),
        decodeConfig(row.snapshot_json)
      );
      const db = await getDb();
      if (!db) throw Error("db");
      const result: any = await db.execute(
        sql`UPDATE h2_auto_devices SET config_json=${JSON.stringify(merged)},revision=revision+1 WHERE id=${input.id} AND revision=${input.expectedRevision}`
      );
      if (!result[0]?.affectedRows)
        throw new TRPCError({
          code: "CONFLICT",
          message: "O ADM foi alterado durante a importação.",
        });
      return { success: true };
    }),
  revoke: adminProcedure
    .input(z.object({ id: z.string().regex(/^[a-f0-9]{24}$/) }))
    .mutation(async ({ input }) => {
      await ensure();
      const db = await getDb();
      if (!db) throw new Error("DB unavailable");
      const exists = await rows(
        sql`SELECT id FROM h2_auto_devices WHERE id=${input.id} LIMIT 1`
      );
      if (!exists.length)
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Celular não encontrado no H2 AUTO.",
        });
      // Stop all remote sync and order lookups while preserving ADM configuration.
      await db.execute(
        sql`UPDATE h2_auto_devices SET token_hash=NULL,pairing_hash=NULL,pairing_expires=NULL,pair_attempts=0,applied_revision=0,last_seen=NULL WHERE id=${input.id}`
      );
      await clearH2AutoCustomerSessions(db, input.id);
      await db.execute(
        sql`DELETE FROM h2_auto_diagnostics WHERE device_id=${input.id}`
      );
      await db.execute(
        sql`DELETE FROM h2_auto_history WHERE device_id=${input.id}`
      );
      return { success: true, removed: false };
    }),
  remove: adminProcedure
    .input(z.object({ id: z.string().regex(/^[a-f0-9]{24}$/) }))
    .mutation(async ({ input }) => {
      await ensure();
      const db = await getDb();
      if (!db) throw new Error("DB unavailable");
      const exists = await rows(
        sql`SELECT id FROM h2_auto_devices WHERE id=${input.id} LIMIT 1`
      );
      if (!exists.length)
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Celular já removido ou não encontrado.",
        });
      // Revoke first, then delete only this device, its immutable local snapshot,
      // and any active client-verification sessions linked to this device.
      await db.execute(
        sql`UPDATE h2_auto_devices SET token_hash=NULL,pairing_hash=NULL,pairing_expires=NULL,applied_revision=0 WHERE id=${input.id}`
      );
      await clearH2AutoCustomerSessions(db, input.id);
      await db.execute(
        sql`DELETE FROM h2_auto_local_snapshots WHERE device_id=${input.id}`
      );
      await db.execute(
        sql`DELETE FROM h2_auto_diagnostics WHERE device_id=${input.id}`
      );
      await db.execute(
        sql`DELETE FROM h2_auto_history WHERE device_id=${input.id}`
      );
      await db.execute(sql`DELETE FROM h2_auto_devices WHERE id=${input.id}`);
      return { success: true, removed: true };
    }),
});
const respond = (res: Response, status: number, body: unknown) =>
  res.status(status).set("Cache-Control", "no-store").json(body);
export function registerH2AutoDeviceRoutes(app: Express) {
  startGroupMonitorCleanup();
  app.post("/api/h2-auto/group-monitor", putGroupMonitor);
  app.post("/api/h2-auto/otp/command/ack", acknowledgeH2AutoOtpCommand);
  // Read only the website command. Other paired devices receive null.
  // Independent from normal configuration/history revisions.
  app.get("/api/h2-auto/otp/command", async (req, res) => {
    try {
      const id = String(req.header("x-h2-device-id") || ""), token = String(req.header("x-h2-device-token") || "");
      if (!/^[a-f0-9]{24}$/.test(id) || !/^[a-f0-9]{64}$/.test(token)) return respond(res, 401, { error: "unauthorized" });
      await ensure();
      const data = await rows(sql`SELECT token_hash FROM h2_auto_devices WHERE id=${id} LIMIT 1`);
      if (!data[0]?.token_hash || !matchesHash(data[0].token_hash, token)) return respond(res, 401, { error: "unauthorized" });
      return respond(res, 200, { otpCommand: await getH2AutoOtpCommandForDevice(id, String(data[0].token_hash)) });
    } catch { return respond(res, 503, { error: "temporary_error" }); }
  });
  // Request bodies contain only the pairing code or opaque device token; no WhatsApp content.
  app.post("/api/h2-auto/pair", async (req: Request, res: Response) => {
    try {
      const parsed = z
        .object({
          deviceId: z.string().length(24),
          code: z.string().regex(/^\d{8}$/),
        })
        .safeParse(req.body);
      if (!parsed.success)
        return respond(res, 400, { error: "invalid_request" });
      await ensure();
      const data = await rows(
        sql`SELECT * FROM h2_auto_devices WHERE id=${parsed.data.deviceId} LIMIT 1`
      );
      const d = data[0];
      if (
        !d ||
        !d.pairing_hash ||
        Number(d.pairing_expires) < Date.now() ||
        Number(d.pair_attempts) >= 5 ||
        !matchesHash(d.pairing_hash, parsed.data.code)
      ) {
        if (d?.id && d.pairing_hash && Number(d.pair_attempts) < 5) {
          const db = await getDb();
          if (db)
            await db.execute(
              sql`UPDATE h2_auto_devices SET pair_attempts=pair_attempts+1 WHERE id=${d.id}`
            );
        }
        return respond(res, 403, { error: "invalid_or_expired_code" });
      }
      const token = randomBytes(32).toString("hex");
      const db = await getDb();
      if (!db) throw Error("db");
      const updated: any =
        await db.execute(sql`UPDATE h2_auto_devices SET token_hash=${hash(token)},pairing_hash=NULL,pairing_expires=NULL
     WHERE id=${d.id} AND pairing_hash=${d.pairing_hash} AND pairing_expires>=${Date.now()}`);
      if (!updated[0]?.affectedRows)
        return respond(res, 409, { error: "code_used" });
      return respond(res, 200, { token, deviceId: d.id });
    } catch {
      return respond(res, 500, { error: "temporary_error" });
    }
  });
  app.get("/api/h2-auto/config", async (req: Request, res: Response) => {
    try {
      const id = String(req.header("x-h2-device-id") || "");
      const token = String(req.header("x-h2-device-token") || "");
      if (!/^[a-f0-9]{24}$/.test(id) || !/^[a-f0-9]{64}$/.test(token))
        return respond(res, 401, { error: "unauthorized" });
      await ensure();
      const data = await rows(
          sql`SELECT * FROM h2_auto_devices WHERE id=${id} LIMIT 1`
        ),
        d = data[0];
      if (!d?.token_hash || !matchesHash(d.token_hash, token))
        return respond(res, 401, { error: "unauthorized" });
      const db = await getDb();
      let activeDevice = d;
      if (db) {
        // Only old photo references are retired, and only for this paired device.
        // Compare-and-swap prevents overwriting any concurrent ADM text changes.
        const original=decodeConfig(d.config_json);
        const clean=withoutReplyImages(original);
        const hadPhoto=original.personalization.faq.some(rule =>
          Boolean(rule.image) || rule.answer.trim().length < 3);
        if (hadPhoto && Number(d.revision)>0) {
          const next={...original,personalization:clean.personalization};
          const edited: any=await db.execute(sql`UPDATE h2_auto_devices SET
            config_json=${JSON.stringify(next)},revision=revision+1,last_seen=${Date.now()}
            WHERE id=${id} AND revision=${Number(d.revision)} AND token_hash=${hash(token)}`);
          if (edited[0]?.affectedRows)
            activeDevice={...d,revision:Number(d.revision)+1,config_json:next};
          else {
            const refreshed=await rows(sql`SELECT * FROM h2_auto_devices WHERE id=${id} LIMIT 1`);
            if (!refreshed[0] || !matchesHash(refreshed[0].token_hash,token))
              return respond(res,401,{error:"unauthorized"});
            activeDevice=refreshed[0];
          }
        } else {
          await db.execute(sql`UPDATE h2_auto_devices SET last_seen=${Date.now()}
            WHERE id=${id} AND token_hash=${hash(token)}`);
        }
      }
      return respond(res, 200, {
        revision: Number(activeDevice.revision),
        needsInitialImport: Number(activeDevice.revision) === 0,
        config: Number(activeDevice.revision) === 0 ? null : safeDevice(activeDevice).config,
        otpCommand: await getH2AutoOtpCommandForDevice(id, String(activeDevice.token_hash)),
      });
    } catch {
      return respond(res, 500, { error: "temporary_error" });
    }
  });
  // Signed, paired-APK operator commands use the same canonical ADM mutation.
  // No customer or public request can write pause state.
  app.post("/api/h2-auto/pause-action", async (req: Request, res: Response) => {
    try {
      const id=String(req.header("x-h2-device-id")||"");
      const token=String(req.header("x-h2-device-token")||"");
      if(!/^[a-f0-9]{24}$/.test(id)||!/^[a-f0-9]{64}$/.test(token))
        return respond(res,401,{error:"unauthorized"});
      const parsed=z.object({
        phone:z.string().regex(/^[0-9]{11}$/),
        mode:z.enum(["active","paused","silenced"]),
        minutes:z.number().int().min(1).max(1440).optional(),
      }).strict().safeParse(req.body);
      if(!parsed.success)return respond(res,400,{error:"invalid_request"});
      await ensure();
      const data=await rows(sql`SELECT token_hash FROM h2_auto_devices WHERE id=${id} LIMIT 1`);
      if(!data[0]?.token_hash||!matchesHash(data[0].token_hash,token))
        return respond(res,401,{error:"unauthorized"});
      const result=await writeUnifiedPause(id,parsed.data.phone,parsed.data.mode,parsed.data.minutes);
      return respond(res,200,result);
    }catch(error){
      console.error("[H2AutoPause] operator action:",error instanceof Error?error.message:String(error));
      return respond(res,503,{error:"temporary_error"});
    }
  });
  // A paired phone uploads its LOCAL snapshot before applying remote changes.
  // Keep the first snapshot immutable: a later sync must never erase the old settings.
  app.post("/api/h2-auto/import", async (req: Request, res: Response) => {
    try {
      const id = String(req.header("x-h2-device-id") || "");
      const token = String(req.header("x-h2-device-token") || "");
      if (!/^[a-f0-9]{24}$/.test(id) || !/^[a-f0-9]{64}$/.test(token))
        return respond(res, 401, { error: "unauthorized" });
      const parsed = configSchema.safeParse(req.body?.config ?? req.body);
      if (!parsed.success)
        return respond(res, 400, { error: "invalid_local_configuration" });
      await ensure();
      const data = await rows(
        sql`SELECT token_hash,revision FROM h2_auto_devices WHERE id=${id} LIMIT 1`
      );
      const device = data[0];
      if (!device?.token_hash || !matchesHash(device.token_hash, token))
        return respond(res, 401, { error: "unauthorized" });
      const db = await getDb();
      if (!db) throw Error("db");
      const cleanImport=withoutReplyImages(parsed.data);
      await db.execute(sql`INSERT IGNORE INTO h2_auto_local_snapshots (device_id,snapshot_json,received_at)
     VALUES (${id},${JSON.stringify(cleanImport)},${Date.now()})`);
      if (Number(device.revision) !== 0)
        return respond(res, 200, {
          success: true,
          imported: false,
          snapshotStored: true,
          reason: "admin_configuration_preserved",
          revision: Number(device.revision),
        });
      // Promote the local settings only if the ADM has NEVER been saved.
      const result: any =
        await db.execute(sql`UPDATE h2_auto_devices SET config_json=${JSON.stringify(cleanImport)},revision=1,last_seen=${Date.now()}
     WHERE id=${id} AND token_hash=${hash(token)} AND revision=0`);
      if (!result[0]?.affectedRows)
        return respond(res, 200, {
          success: true,
          imported: false,
          snapshotStored: true,
          reason: "admin_configuration_preserved",
        });
      return respond(res, 200, {
        success: true,
        imported: true,
        snapshotStored: true,
        revision: 1,
        source: "android_local_settings",
      });
    } catch (error) {
      console.error(
        "[H2Auto] initial import failed",
        error instanceof Error ? error.message : String(error)
      );
      return respond(res, 500, { error: "temporary_error" });
    }
  });

  // Read-only media acknowledgement veto. This endpoint never submits a
  // caption as an authentication answer and never creates/updates a session,
  // code, attempt, contact or authorization. Only a boolean is returned.
  app.post("/api/h2-auto/media/receipt-eligibility", async (req: Request,res: Response) => {
    const deny = () => respond(res,200,{allowed:false});
    try {
      const id=String(req.header("x-h2-device-id")||"");
      const token=String(req.header("x-h2-device-token")||"");
      if(!/^[a-f0-9]{24}$/.test(id)||!/^[a-f0-9]{64}$/.test(token))
        return respond(res,401,{error:"unauthorized"});
      const input=z.object({
        conversationId:z.string().regex(/^[a-f0-9]{64}$/),
        contactLabel:z.string().max(120).optional(),
      }).strict().safeParse(req.body);
      if(!input.success)return respond(res,400,{error:"invalid_media_request"});
      // Do not call ensure(), migrations or the access step handler.
      const devices=await rows(sql`SELECT token_hash,
        JSON_UNQUOTE(JSON_EXTRACT(config_json,'$.enabled')) AS bot_on,
        JSON_UNQUOTE(JSON_EXTRACT(config_json,'$.media.enabled')) AS media_on,
        JSON_UNQUOTE(JSON_EXTRACT(config_json,'$.identificationSessionHours')) AS session_hours,
        JSON_UNQUOTE(JSON_EXTRACT(config_json,'$.blocked')) AS blocked_phones
        FROM h2_auto_devices WHERE id=${id} LIMIT 1`);
      const device=devices[0];
      if(!device||!matchesHash(device.token_hash,token))return respond(res,401,{error:"unauthorized"});
      if(device.bot_on!=="true"||device.media_on!=="true")return deny();
      const phones=manualSilencedPhones(String(device.blocked_phones||""));
      const phone=normalizeSilencedPhone(input.data.contactLabel||"");
      if(phone&&phones.includes(phone))return deny();
      const sessionId=hash(id+"|"+input.data.conversationId);
      // Read only stage/expiry and current binding status; no code/hash of a
      // code, e-mail, phone or other customer data is returned to the APK.
      const sessions=await rows(sql`SELECT s.stage,s.updated_at,s.expires_at,s.customer_phone_hash,
        CASE WHEN s.stage='customer' THEN (c.id IS NOT NULL)
             WHEN s.stage='new' THEN (r.id IS NOT NULL) ELSE 0 END AS binding_active
        FROM h2_auto_access_sessions s
        LEFT JOIN customers c ON c.id=s.customer_id AND c.deletedAt IS NULL AND COALESCE(c.blocked,0)=0
        LEFT JOIN customers r ON r.id=s.referrer_id AND r.deletedAt IS NULL AND COALESCE(r.blocked,0)=0
        WHERE s.id=${sessionId} AND s.device_id=${id} LIMIT 1`);
      const session=sessions[0];
      if(session?.customer_phone_hash&&phones.some(number=>hash(number)===session.customer_phone_hash))return deny();
      const allowed=canSendMediaReceipt({
        botEnabled:true,mediaEnabled:true,blocked:false,
        sessionHours:Number(device.session_hours??24),
        session:session?{stage:String(session.stage),updatedAt:Number(session.updated_at),
          expiresAt:Number(session.expires_at),bindingActive:Number(session.binding_active)===1}:null,
      },Date.now());
      return respond(res,200,{allowed});
    }catch{
      // A missing table, unavailable database or ambiguous session fails closed.
      return deny();
    }
  });

  // Persist only the media configuration from the paired APK. The same revision
  // mechanism protects simultaneous edits in ADM, and all other fields stay intact.
  app.post("/api/h2-auto/media", async (req: Request, res: Response) => {
    try {
      const id = String(req.header("x-h2-device-id") || "");
      const token = String(req.header("x-h2-device-token") || "");
      if (!/^[a-f0-9]{24}$/.test(id) || !/^[a-f0-9]{64}$/.test(token))
        return respond(res, 401, { error: "unauthorized" });
      const payload = z
        .object({
          expectedRevision: z.number().int().min(1),
          media: mediaSchema,
        })
        .safeParse(req.body);
      if (!payload.success)
        return respond(res, 400, { error: "invalid_media_configuration" });
      await ensure();
      const data = await rows(
        sql`SELECT token_hash,revision,config_json FROM h2_auto_devices WHERE id=${id} LIMIT 1`
      );
      const device = data[0];
      if (!device?.token_hash || !matchesHash(device.token_hash, token))
        return respond(res, 401, { error: "unauthorized" });
      if (Number(device.revision) !== payload.data.expectedRevision)
        return respond(res, 409, { error: "outdated_revision" });
      const previous = decodeConfig(device.config_json);
      const updated: RemoteConfig = mergeH2AutoMediaSettings(previous,payload.data.media);
      const db = await getDb();
      if (!db) throw Error("db");
      const result: any = await db.execute(sql`
      UPDATE h2_auto_devices
      SET config_json=${JSON.stringify(updated)},revision=revision+1,last_seen=${Date.now()}
      WHERE id=${id} AND revision=${payload.data.expectedRevision} AND token_hash=${hash(token)}
   `);
      if (!result[0]?.affectedRows)
        return respond(res, 409, { error: "outdated_revision" });
      return respond(res, 200, {
        success: true,
        revision: payload.data.expectedRevision + 1,
        media: updated.media,
      });
    } catch (error) {
      console.error(
        "[H2Auto] media configuration update failed",
        error instanceof Error ? error.message : String(error)
      );
      return respond(res, 500, { error: "temporary_error" });
    }
  });
  // Privacy-filtered questions from the paired APK only, never public/anonymous.
  // Capture is allowed only when the operator enabled collection for this device.
  app.post("/api/h2-auto/learning/unknown", async (req: Request, res: Response) => {
    try {
      const id=String(req.header("x-h2-device-id")||"");
      const token=String(req.header("x-h2-device-token")||"");
      if(!/^[a-f0-9]{24}$/.test(id)||!/^[a-f0-9]{64}$/.test(token))
        return respond(res,401,{error:"unauthorized"});
      const payload=z.object({
        eventId:z.string().regex(/^[a-f0-9]{64}$/),
        question:z.string().min(1).max(160),
      }).strict().safeParse(req.body);
      if(!payload.success)return respond(res,400,{error:"invalid_question"});
      await ensure();
      const data=await rows(sql`SELECT token_hash,config_json FROM h2_auto_devices WHERE id=${id} LIMIT 1`);
      const device=data[0];
      if(!device?.token_hash||!matchesHash(device.token_hash,token))
        return respond(res,401,{error:"unauthorized"});
      const cfg=decodeConfig(device.config_json);
      if(!cfg.questionCollectionEnabled)
        return respond(res,200,{success:true,disabled:true});
      // The server is the final authority for content filtering and dedupe.
      const accepted=await recordH2AutoUnknownQuestion(id,payload.data.question,payload.data.eventId);
      return respond(res,200,{success:true,accepted});
    }catch(error){
      console.error("[H2AutoLearning] ingestion unavailable",
        error instanceof Error?error.message:String(error));
      return respond(res,503,{error:"temporary_error"});
    }
  });
  app.post("/api/h2-auto/ack", async (req: Request, res: Response) => {
    try {
      const p = z
        .object({
          revision: z.number().int().min(1),
          diagnostics: h2AutoDiagnosticsSchema.optional(),
          history: h2AutoHistorySchema.optional(),
        })
        .strict()
        .safeParse(normalizeH2AutoAckPayload(req.body));
      if (!p.success) {
        // No submitted values, unknown keys, contact identifiers or message content.
        const category = p.error.issues.some(issue => issue.path[0] === "diagnostics" && issue.path[1] === "otpDeliveryStatusCode")
          ? "otp_status" : p.error.issues.some(issue => issue.path[0] === "diagnostics")
          ? "diagnostics" : p.error.issues.some(issue => issue.path[0] === "history")
          ? "history" : "envelope";
        console.warn("[H2Auto] ack_rejected category=" + category);
        return respond(res, 400, { error: "invalid_ack" });
      }
      const id = String(req.header("x-h2-device-id") || ""),
        token = String(req.header("x-h2-device-token") || "");
      if (!/^[a-f0-9]{24}$/.test(id) || !/^[a-f0-9]{64}$/.test(token))
        return respond(res, 401, { error: "unauthorized" });
      await ensure();
      const data = await rows(
        sql`SELECT token_hash, revision FROM h2_auto_devices WHERE id=${id} LIMIT 1`
      );
      const d = data[0];
      if (!d?.token_hash || !matchesHash(d.token_hash, token))
        return respond(res, 401, { error: "unauthorized" });
      // OTP health is not proof of applied settings or history. Record only
      // validated listener/version data for the authenticated designated device
      // before revision and history checks. Keep all normal ACK guards intact.
      const db = await getDb();
      if (!db || typeof (db as any).transaction !== "function")
        throw Error("transaction_required");
      if (p.data.diagnostics) {
        try { await recordH2AutoOtpHealth(db, id, hash(token), p.data.diagnostics, Date.now()); }
        catch { console.warn("[H2Auto] otp_health_write_unavailable"); }
      }
      if (Number(d.revision) !== p.data.revision) {
        console.info("[H2Auto] ack_conflict category=outdated_revision");
        return respond(res, 409, { error: "outdated_revision" });
      }
      const persist = async (tx: any) => {
        const updated: any = await tx.execute(
          sql`UPDATE h2_auto_devices SET applied_revision=${p.data.revision},last_seen=${Date.now()} WHERE id=${id} AND revision=${p.data.revision} AND token_hash=${hash(token)}`
        );
        if (!updated[0]?.affectedRows) return false;

        if (p.data.history) {
          const storedRows: any = await tx.execute(
            sql`SELECT history_json FROM h2_auto_history WHERE device_id=${id} FOR UPDATE`
          );
          const storedRaw = storedRows[0]?.[0]?.history_json ?? null;
          const stored =
            storedRaw == null ? null : decodeH2AutoHistory(storedRaw);
          if (storedRaw != null && !stored)
            throw new Error("stored_h2_auto_history_invalid");
          const merged = mergeH2AutoHistory(stored, p.data.history);
          await tx.execute(sql`INSERT INTO h2_auto_history (device_id,history_json,received_at)
		         VALUES (${id},${JSON.stringify(merged)},${Date.now()})
		         ON DUPLICATE KEY UPDATE history_json=VALUES(history_json),received_at=VALUES(received_at)`);
        }

        if (p.data.diagnostics) {
          await tx.execute(sql`INSERT INTO h2_auto_diagnostics (device_id,diagnostics_json,received_at)
		         VALUES (${id},${JSON.stringify(p.data.diagnostics)},${Date.now()})
		         ON DUPLICATE KEY UPDATE diagnostics_json=VALUES(diagnostics_json),received_at=VALUES(received_at)`);
        }
        return true;
      };
      const persisted = await (db as any).transaction(persist);
      if (!persisted) {
        console.info("[H2Auto] ack_conflict category=outdated_revision");
        return respond(res, 409, { error: "outdated_revision" });
      }
      return respond(res, 200, { success: true });
    } catch (error) {
      if (error instanceof Error && (error.message === "HISTORY_CONFLICT" || error.name === "H2AutoHistoryConflictError")) {
        console.info("[H2Auto] ack_conflict category=history_conflict");
        return respond(res, 409, { error: "history_conflict" });
      }
      return respond(res, 500, { error: "temporary_error" });
    }
  });
}
