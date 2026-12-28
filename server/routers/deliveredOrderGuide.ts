import { randomBytes } from "crypto";
import { DEFAULT_DELIVERED_ORDER_WHATSAPP_TEMPLATE } from "../../shared/deliveredOrderWhatsapp";
import { sql, eq } from "drizzle-orm";
import { adminMediaFiles } from "../../drizzle/schema";
import { canonicalizeGuideImages } from "../deliveredOrderGuideImages";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { getDb, getSetting, upsertSetting, getCurrentSubOrderStatusSnapshot } from "../db";
import { requireCustomerSession } from "../customerSession";
import { normalizeGuideOrderPhone, resolveGuideOrderOwner, resolveGuideOrderIdentityForAdmin, guideWithCurrentOwner } from "../deliveredOrderGuideOwner";
import { resolveDeliveredGuideVideo } from "../../client/src/lib/deliveredGuideVideo";
import { adminProcedure, publicProcedure, router } from "../_core/trpc";
import { readGuideLearning, saveGuideLearning } from "../deliveredGuideLearning";
import { completionNoticePhotoKey, type GuideCompletionIdentity, type GuideCompletionNotice } from "../deliveredGuideCompletionNotice";
import { normalizeProfilePhotoPhone } from "../../shared/profilePhotoIdentity";
import { guideAllConfirmed, guideSummary, MAX_GUIDE_VIDEO_MS } from "../../shared/deliveredGuideLearning";

// Orientações de pedido entregue: não são perguntas e não alteram status.
const blockSchema = z.object({
  id: z.string().min(1).max(80),
  title: z.string().trim().max(160),
  text: z.string().trim().max(4000),
  imageUrl: z.string().trim().max(2048),
  mediaType: z.enum(["image", "video"]).default("image"),
  videoUrl: z.string().trim().max(2048).default(""),
  required: z.boolean().default(false),
}).superRefine((block, ctx) => {
  if (!block.title && !block.text && !(block.mediaType === "video" ? block.videoUrl : block.imageUrl)) {
    ctx.addIssue({ code: "custom", message: "Adicione texto, foto ou vídeo em cada bloco." });
  }
  if (block.mediaType === "video" && !resolveDeliveredGuideVideo(block.videoUrl)) {
    ctx.addIssue({ code: "custom", path: ["videoUrl"], message: "Cole um link válido de vídeo do YouTube, Vimeo, Drive ou arquivo MP4/WebM HTTPS." });
  }
});
const blocksSchema = z.array(blockSchema).min(1).max(24).superRefine((blocks,ctx) => {
  const ids = new Set<string>();
  blocks.forEach((block,index) => {
    if (ids.has(block.id)) ctx.addIssue({code:"custom",path:[index,"id"],message:"Bloco duplicado."});
    ids.add(block.id);
    if (block.required && block.mediaType === "video" && resolveDeliveredGuideVideo(block.videoUrl)?.kind !== "file") {
      ctx.addIssue({code:"custom",path:[index,"required"],message:"Vídeo obrigatório precisa ser do player nativo H2 ou um arquivo direto compatível."});
    }
  });
});
type Block = z.infer<typeof blockSchema>;

function allowedImageUrl(value: string): boolean {
  if (!value) return true;
  try {
    const u = new URL(value);
    if (u.protocol !== "https:" || u.username || u.password || u.port || u.hash) return false;
    const hosts = new Set(["midia.h2colombiano.com"]);
    if (process.env.R2_PUBLIC_URL) {
      try {
        const trusted = new URL(process.env.R2_PUBLIC_URL);
        if (trusted.protocol === "https:") hosts.add(trusted.hostname);
      } catch { /* não aceitar domínios extras em caso de configuração inválida */ }
    }
    return hosts.has(u.hostname) && u.pathname.startsWith("/") && !u.pathname.includes("..");
  } catch { return false; }
}

const orderKeySchema = z.object({
  registrationId: z.number().int().positive(),
  subOrderIndex: z.number().int().min(0).default(0),
});
const saveSchema = orderKeySchema.extend({
  customerPhone: z.string().max(32).default(""),
  customerName: z.string().max(128).nullable().optional(),
  orderNumber: z.number().int().positive().nullable().optional(),
  title: z.string().trim().min(3).max(140),
  intro: z.string().trim().max(4000),
  blocks: blocksSchema,
}).superRefine((input, ctx) => {
  input.blocks.forEach((block, index) => {
    if (block.mediaType !== "video" && block.imageUrl && !allowedImageUrl(block.imageUrl)) {
      ctx.addIssue({ code: "custom", path: ["blocks", index, "imageUrl"], message: "Imagem fora do armazenamento H2 autorizado." });
    }
    if (block.mediaType === "video" && !resolveDeliveredGuideVideo(block.videoUrl)) {
      ctx.addIssue({ code: "custom", path: ["blocks", index, "videoUrl"], message: "Link de vídeo não permitido." });
    }
  });
});

let infrastructureReady = false;
async function ensureInfrastructure() {
  if (infrastructureReady) return;
  const db = await getDb() as any;
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco indisponível." });
  await db.execute(sql.raw(
    "CREATE TABLE IF NOT EXISTS deliveredOrderGuides (" +
    "id INT NOT NULL AUTO_INCREMENT PRIMARY KEY," +
    "token VARCHAR(64) NOT NULL," +
    "registrationId INT NOT NULL," +
    "subOrderIndex INT NOT NULL DEFAULT 0," +
    "customerPhone VARCHAR(32) NOT NULL DEFAULT ''," +
    "customerName VARCHAR(128) NULL," +
    "orderNumber INT NULL," +
    "title VARCHAR(140) NOT NULL," +
    "intro TEXT NOT NULL," +
    "blocks LONGTEXT NOT NULL," +
    "status VARCHAR(16) NOT NULL DEFAULT 'draft'," +
    "openedAt DATETIME NULL," +
    "createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP," +
    "updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP," +
    "UNIQUE KEY uq_delivered_order_guide_token (token)," +
    "UNIQUE KEY uq_delivered_order_guide_order (registrationId,subOrderIndex)" +
    ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci"
  ));
  infrastructureReady = true;
}

function normalizeRow(row: any) {
  if (!row) return null;
  let blocks: Block[] = [];
  try {
    const parsed = JSON.parse(String(row.blocks || "[]"));
    if (Array.isArray(parsed)) blocks = parsed.flatMap(item => {
      const result = blockSchema.safeParse(item);
      return result.success ? [result.data] : [];
    });
  } catch { /* não expor conteúdo inválido */ }
  return {
    id: Number(row.id),
    token: String(row.token),
    registrationId: Number(row.registrationId),
    subOrderIndex: Number(row.subOrderIndex || 0),
    customerPhone: String(row.customerPhone || ""),
    customerName: row.customerName ? String(row.customerName) : null,
    orderNumber: row.orderNumber == null ? null : Number(row.orderNumber),
    title: String(row.title || "PEDIDO ENTREGUE"),
    intro: String(row.intro || ""),
    blocks,
    status: String(row.status || "draft") as "draft" | "published",
    openedAt: row.openedAt ? new Date(row.openedAt).toISOString() : null,
    updatedAt: row.updatedAt ? new Date(row.updatedAt).toISOString() : null,
  };
}
async function getByOrder(registrationId: number, subOrderIndex: number) {
  await ensureInfrastructure();
  const db = await getDb() as any;
  const result: any = await db.execute(sql`
    SELECT * FROM deliveredOrderGuides
    WHERE registrationId=${registrationId} AND subOrderIndex=${subOrderIndex}
    LIMIT 1
  `);
  return normalizeRow((Array.isArray(result) ? result[0] : [])?.[0]);
}
async function getByToken(token: string) {
  await ensureInfrastructure();
  const db = await getDb() as any;
  const result: any = await db.execute(sql`
    SELECT * FROM deliveredOrderGuides WHERE token=${token} AND status='published' LIMIT 1
  `);
  return normalizeRow((Array.isArray(result) ? result[0] : [])?.[0]);
}

/**
 * Cadastro global: um só conjunto de orientações, fotos e prints para todos
 * os pedidos. Registros antigos com token são mantidos para não quebrar links enviados.
 */
const GLOBAL_GUIDE_KEY = "delivered_order_guide_global_v1";
const globalGuideFieldsSchema = z.object({
  title: z.string().trim().min(3).max(140),
  intro: z.string().trim().max(4000),
  blocks: blocksSchema,
});
// Stored/public guides still require canonical, allowlisted storage URLs.
const globalGuideInputSchema = globalGuideFieldsSchema.superRefine((input, ctx) => {
  input.blocks.forEach((block, index) => {
    if (block.mediaType !== "video" && block.imageUrl && !allowedImageUrl(block.imageUrl)) {
      ctx.addIssue({ code: "custom", path: ["blocks", index, "imageUrl"], message: "Imagem fora do armazenamento H2 autorizado." });
    }
    if (block.mediaType === "video" && !resolveDeliveredGuideVideo(block.videoUrl)) {
      ctx.addIssue({ code: "custom", path: ["blocks", index, "videoUrl"], message: "Link de vídeo não permitido." });
    }
  });
});
const globalGuideStoredSchema = globalGuideInputSchema.safeExtend({
  status: z.enum(["draft", "published"]),
  updatedAt: z.string().datetime(),
});
type GlobalGuide = z.infer<typeof globalGuideStoredSchema>;

async function getGlobalGuide(strict = false): Promise<GlobalGuide | null> {
  const json = await getSetting(GLOBAL_GUIDE_KEY);
  if (!json) return null;
  try {
    const parsed = globalGuideStoredSchema.safeParse(JSON.parse(json));
    if (parsed.success) return parsed.data;
    if (strict) throw new Error("Invalid orientation configuration");
  } catch (error) {
    if (strict) throw error;
  }
  return null;
}
async function saveGlobalGuide(value: GlobalGuide): Promise<GlobalGuide> {
  const payload = JSON.stringify(value);
  // siteSettings.settingValue usa TEXT (limite ~64 KiB); rejeitar conteúdos
  // maiores com erro claro sem interferir em outras tabelas ou módulos.
  if (Buffer.byteLength(payload, "utf8") > 60_000) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Orientações globais excedem 60 KB. Divida os textos em blocos menores." });
  }
  await upsertSetting(GLOBAL_GUIDE_KEY, payload);
  return value;
}
function publicGlobalGuide(guide: GlobalGuide) {
  return { found: true as const, title: guide.title, intro: guide.intro, blocks: guide.blocks };
}

type OrderGuide = NonNullable<Awaited<ReturnType<typeof getByToken>>>;
function effectiveLearningBlocks(record: OrderGuide, global: GlobalGuide | null): Block[] {
  if (global && global.status !== "published") return [];
  return (global?.blocks ?? record.blocks).filter(block =>
    block.mediaType === "video" ? Boolean(resolveDeliveredGuideVideo(block.videoUrl)) : allowedImageUrl(block.imageUrl));
}
// Credential storage is registration-scoped, so only the latest delivered
// sub-order can unlock it. Derive that identity from the existing server
// history splitter, never from a client-selected order or percentage.
async function currentCredentialOrder(registrationId: number, customerPhone: string) {
  const current = await getCurrentSubOrderStatusSnapshot(registrationId, 0);
  if (!current || !current.orderNumber || !Number.isSafeInteger(current.orderNumber) ||
    current.orderNumber <= 0 ||
    !["entregue", "pedido_entregue"].includes(current.status) ||
    !normalizeGuideOrderPhone(customerPhone) || normalizeGuideOrderPhone(current.customerPhone) !== normalizeGuideOrderPhone(customerPhone)) return null;
  return current.orderNumber;
}

async function readTrackingGuide(registrationId: number, orderNumber: number, customerPhone: string) {
  await ensureInfrastructure();
  const db = await getDb() as any;
  if (!db) return {found:false as const};
  const result = await db.execute(sql`SELECT * FROM deliveredOrderGuides WHERE registrationId=${registrationId} AND orderNumber=${orderNumber} AND status='published' LIMIT 2`);
  const rows = (Array.isArray(result) ? result[0] : []) || [];
  if (rows.length !== 1) return {found:false as const};
  const stored = normalizeRow(rows[0]);
  if (!stored) return {found:false as const};
  const owner = await resolveGuideOrderOwner(stored,customerPhone);
  if (!owner) return {found:false as const};
  const record = guideWithCurrentOwner(stored,owner);
  const global = await getGlobalGuide(true);
  if (global && global.status !== "published") return {found:false as const};
  // Refuse malformed legacy content instead of silently dropping obligations.
  const legacy = global ? null : blocksSchema.safeParse(JSON.parse(String(rows[0].blocks || "[]")));
  if (!global && !legacy?.success) return {found:false as const};
  const source = global?.blocks ?? (legacy?.success ? legacy.data : []);
  const blocks = effectiveLearningBlocks(record,global);
  if (!blocks.length) return {found:false as const};
  const items = await readGuideLearning(record,blocks);
  const requiredCount = source.filter(block => block.required).length;
  const currentOrder = await currentCredentialOrder(registrationId,customerPhone);
  const completionVerified = requiredCount > 0 && items.length === requiredCount && guideAllConfirmed(items);
  const accessReady = record.subOrderIndex === 0 && currentOrder === orderNumber && completionVerified;
  const titles = new Map(blocks.map(block => [block.id,block.title]));
  return {found:true as const,token:record.token,...guideSummary(items),accessReady,completionVerified,
    items:items.map(item => ({blockId:item.blockId,title:titles.get(item.blockId) || "Orientação",confirmedAt:item.confirmedAt}))};
}

/** Internal worker only: verify the same current guide and release rules before emailing ADM. */
export async function readGuideCompletionNotice(key:GuideCompletionIdentity,confirmedAt:string):Promise<GuideCompletionNotice|null>{
  const db=await getDb() as any;
  if(!db)throw new Error("Database unavailable");
  const [[row]]=await db.execute(sql`SELECT * FROM deliveredOrderGuides
    WHERE id=${key.guideId} AND registrationId=${key.registrationId} AND orderNumber=${key.orderNumber} AND status='published' LIMIT 1`);
  const stored=normalizeRow(row);
  if(!stored)return null;
  const owner=await resolveGuideOrderOwner(stored);
  if(!owner)return null;
  const record=guideWithCurrentOwner(stored,owner);
  const result=await readTrackingGuide(key.registrationId,key.orderNumber,owner.phone);
  if(!result.found||result.token!==record.token||!result.completionVerified)return null;
  const phone=normalizeProfilePhotoPhone(owner.phone);
  if(!phone)return null;
  // Only the existing active profile with this exact phone identity. Never
  // guess which profile photo belongs to an ambiguous/removed customer.
  const [profiles]=await db.execute(sql`SELECT name,phone,customerNumber,profilePhotoUrl FROM customers
    WHERE deletedAt IS NULL AND COALESCE(blocked,0)=0
      AND REGEXP_REPLACE(phone,'[^0-9]','') IN (${phone},${"55"+phone}) LIMIT 2`);
  if(profiles.length!==1)return null;
  const profile=profiles[0];
  const status=await getCurrentSubOrderStatusSnapshot(key.registrationId,record.subOrderIndex);
  const sameOrder=status?.orderNumber===key.orderNumber && normalizeProfilePhotoPhone(status?.customerPhone)===phone;
  let accessReleased=false;
  if(result.accessReady && sameOrder){
    // Read only existence/release, never retrieve credential values for email.
    const [released]=await db.execute(sql`SELECT 1 AS released FROM orderLoginData d
      LEFT JOIN orderLoginReleaseSettings r ON r.registrationId=d.registrationId
      WHERE d.registrationId=${key.registrationId}
        AND REGEXP_REPLACE(d.customerPhone,'[^0-9]','') IN (${phone},${"55"+phone})
        AND (r.registrationId IS NULL OR r.primaryLoginReleased=1)
        AND (NULLIF(TRIM(d.loginPhone),'') IS NOT NULL OR NULLIF(TRIM(d.loginEmail),'') IS NOT NULL OR NULLIF(TRIM(d.loginPassword),'') IS NOT NULL)
      LIMIT 1`);
    accessReleased=released.length===1;
  }
  return {...key,customerName:String(profile.name||record.customerName||"Cliente"),customerPhone:String(profile.phone),
    customerNumber:profile.customerNumber==null?null:Number(profile.customerNumber),
    service:sameOrder?status?.serviceName??null:null,option:sameOrder?status?.serviceOption??null:null,
    completed:result.completed,total:result.total,accessReleased,confirmedAt,
    photoKey:completionNoticePhotoKey(profile.profilePhotoUrl,String(profile.phone))};
}

/** Additional prerequisite only; existing delivery, owner and release checks remain mandatory. */
export async function canReleaseOrderLoginAfterGuide(registrationId: number, customerPhone: string, sessionToken: string): Promise<boolean> {
  try {
    const session = await requireCustomerSession(sessionToken, customerPhone);
    const orderNumber = await currentCredentialOrder(registrationId,session.phone);
    if (!orderNumber) return false;
    const result = await readTrackingGuide(registrationId,orderNumber,session.phone);
    return result.found && result.accessReady;
  } catch {
    // Missing, ambiguous, unpublished or unavailable progress never unlocks credentials.
    return false;
  }
}

const learningToken = z.object({
  token:z.string().regex(/^[a-f0-9]{48}$/),
  customerSessionToken:z.string().min(32).max(256),
});
const learningSample = z.object({
  version:z.string().regex(/^[a-f0-9]{64}$/),
  readMs:z.number().int().min(0).max(8000),
  seenEnd:z.boolean(),
  durationMs:z.number().int().positive().max(MAX_GUIDE_VIDEO_MS).nullable(),
  ranges:z.array(z.tuple([z.number().int().min(0).max(MAX_GUIDE_VIDEO_MS),z.number().int().min(0).max(MAX_GUIDE_VIDEO_MS)])).max(128),
  confirm:z.boolean(),
});
async function authorizedLearningGuide(input:z.infer<typeof learningToken>) {
  const session = await requireCustomerSession(input.customerSessionToken);
  const stored = await getByToken(input.token);
  const owner = stored && await resolveGuideOrderOwner(stored,session.phone);
  if (!stored || !owner) {
    throw new TRPCError({code:"FORBIDDEN",message:"Orientação indisponível para esta sessão."});
  }
  const record=guideWithCurrentOwner(stored,owner);
  const global = await getGlobalGuide(true);
  if (global && global.status !== "published") throw new TRPCError({code:"NOT_FOUND",message:"Orientações desativadas."});
  return {record,blocks:effectiveLearningBlocks(record,global)};
}

const WHATSAPP_MESSAGE_SETTING_KEY = "delivered_order_guide_whatsapp_message_v1";
const whatsappMessageSchema = z.string().min(10).max(3500).superRefine((value, ctx) => {
  if (!value.includes("{nome}")) ctx.addIssue({ code: "custom", message: "Mantenha o campo {nome} para identificar o cliente." });
  if (!value.includes("{link}")) ctx.addIssue({ code: "custom", message: "Mantenha o campo {link} para enviar as orientações do pedido." });
});

export const deliveredOrderGuideRouter = router({
  getWhatsappMessage: adminProcedure.query(async () => {
    return (await getSetting(WHATSAPP_MESSAGE_SETTING_KEY)) || DEFAULT_DELIVERED_ORDER_WHATSAPP_TEMPLATE;
  }),

  saveWhatsappMessage: adminProcedure
    .input(z.object({ message: whatsappMessageSchema }))
    .mutation(async ({ input }) => {
      await upsertSetting(WHATSAPP_MESSAGE_SETTING_KEY, input.message);
      return { saved: true as const };
    }),

  // Todos os cards do ADM abrem exatamente o mesmo editor.
  getGlobal: adminProcedure.query(async () => getGlobalGuide()),

  saveGlobal: adminProcedure
    .input(globalGuideFieldsSchema)
    .mutation(async ({ input }) => {
      const normalized = await canonicalizeGuideImages(input.blocks, allowedImageUrl, async slug => {
        const db = await getDb();
        if (!db) throw new TRPCError({code:"INTERNAL_SERVER_ERROR",message:"Biblioteca de imagens temporariamente indisponível."});
        return db.select({slug:adminMediaFiles.videoSlug,url:adminMediaFiles.url,mimeType:adminMediaFiles.mimeType})
          .from(adminMediaFiles).where(eq(adminMediaFiles.videoSlug,slug)).limit(2);
      });
      if (!normalized.ok) throw new TRPCError({code:"BAD_REQUEST",message:`Bloco ${normalized.index+1}: imagem não encontrada na biblioteca H2 ou fora do armazenamento autorizado. Confira o endereço da imagem.`});
      // Reapply the original strict schema before any write. Aliases are never stored.
      const validated = globalGuideInputSchema.safeParse({...input,blocks:normalized.blocks});
      if (!validated.success) throw new TRPCError({code:"BAD_REQUEST",message:"Confira os endereços de mídia das orientações."});
      const existing = await getGlobalGuide();
      return saveGlobalGuide({
        ...validated.data,
        status: existing?.status || "draft",
        updatedAt: new Date().toISOString(),
      });
    }),

  publishGlobal: adminProcedure.mutation(async () => {
    const existing = await getGlobalGuide();
    if (!existing?.blocks.length) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "Cadastre e salve as orientações globais antes de publicar." });
    }
    return saveGlobalGuide({ ...existing, status: "published", updatedAt: new Date().toISOString() });
  }),

  unpublishGlobal: adminProcedure.mutation(async () => {
    const existing = await getGlobalGuide();
    if (!existing) return null;
    return saveGlobalGuide({ ...existing, status: "draft", updatedAt: new Date().toISOString() });
  }),


  learningForOrder: adminProcedure.input(orderKeySchema).query(async ({input}) => {
    const stored = await getByOrder(input.registrationId,input.subOrderIndex);
    const owner=stored&&await resolveGuideOrderOwner(stored);
    if (!stored || !owner || stored.status !== "published") return {total:0,completed:0,percent:0,items:[] as Awaited<ReturnType<typeof readGuideLearning>>};
    const record=guideWithCurrentOwner(stored,owner);
    const global = await getGlobalGuide(true);
    const items = await readGuideLearning(record,effectiveLearningBlocks(record,global));
    return {...guideSummary(items),items};
  }),

  recordLearning: publicProcedure.input(learningToken.extend({sample:learningSample})).mutation(async ({input}) => {
    const {record,blocks} = await authorizedLearningGuide(input);
    return saveGuideLearning(record,blocks,input.sample);
  }),

  // Read-only, authenticated orientation panel. Never returns access credentials.
  learningForTracking: publicProcedure.input(z.object({
    customerSessionToken:z.string().min(32).max(256),
    registrationId:z.number().int().positive(),
    orderNumber:z.number().int().positive(),
  })).mutation(async ({input}) => {
    const session = await requireCustomerSession(input.customerSessionToken);
    return readTrackingGuide(input.registrationId,input.orderNumber,session.phone);
  }),

  getForOrder: adminProcedure
    .input(orderKeySchema)
    .query(async ({ input }) => getByOrder(input.registrationId, input.subOrderIndex)),

  // O mesmo formulário global atende a todos, mas cada pedido tem seu próprio token.
  // Reutiliza o token quando o ADM reabre o card, sem gerar um link diferente.
  createLinkForOrder: adminProcedure
    .input(orderKeySchema.extend({
      customerPhone: z.string().max(32).default(""),
      customerName: z.string().max(128).nullable().optional(),
      orderNumber: z.number().int().positive().nullable().optional(),
    }))
    .mutation(async ({ input }) => {
      const global = await getGlobalGuide();
      if (global?.status !== "published") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Publique primeiro o formulário global de orientações." });
      }
      await ensureInfrastructure();
      const db = await getDb() as any;
      const existing = await getByOrder(input.registrationId, input.subOrderIndex);
      const owner=await resolveGuideOrderIdentityForAdmin({registrationId:input.registrationId,subOrderIndex:input.subOrderIndex,orderNumber:input.orderNumber??null});
      if(!owner)throw new TRPCError({code:"CONFLICT",message:"Não foi possível confirmar o telefone atual e o número deste pedido. Atualize o card antes de gerar o link."});
      if(existing&&existing.orderNumber!==null&&existing.orderNumber!==owner.orderNumber)
        throw new TRPCError({code:"CONFLICT",message:"O link existente está vinculado a outro número de pedido. Solicite conferência antes de reutilizá-lo."});
      const ownerPhone=existing?guideWithCurrentOwner(existing,owner).customerPhone:owner.phone;
      if (existing) {
        // Preserva o endereço já compartilhado para este mesmo pedido.
        await db.execute(sql`
          UPDATE deliveredOrderGuides
          SET status='published',
              customerPhone=${ownerPhone},
              customerName=${input.customerName ?? null},
              orderNumber=${owner.orderNumber}
          WHERE id=${existing.id}
        `);
      } else {
        const token = randomBytes(24).toString("hex");
        await db.execute(sql`
          INSERT INTO deliveredOrderGuides
            (token,registrationId,subOrderIndex,customerPhone,customerName,orderNumber,title,intro,blocks,status)
          VALUES
            (${token},${input.registrationId},${input.subOrderIndex},${ownerPhone},
             ${input.customerName ?? null},${owner.orderNumber},${"PEDIDO ENTREGUE"},
             ${""},${"[]"},'published')
        `);
      }
      return getByOrder(input.registrationId, input.subOrderIndex);
    }),

  saveForOrder: adminProcedure
    .input(saveSchema)
    .mutation(async ({ input }) => {
      await ensureInfrastructure();
      const db = await getDb() as any;
      const existing = await getByOrder(input.registrationId, input.subOrderIndex);
      const owner=await resolveGuideOrderIdentityForAdmin({registrationId:input.registrationId,subOrderIndex:input.subOrderIndex,orderNumber:input.orderNumber??null});
      if(!owner)throw new TRPCError({code:"CONFLICT",message:"Não foi possível confirmar o telefone atual e o número deste pedido. Atualize o card antes de gerar o link."});
      if(existing&&existing.orderNumber!==null&&existing.orderNumber!==owner.orderNumber)
        throw new TRPCError({code:"CONFLICT",message:"O link existente está vinculado a outro número de pedido. Solicite conferência antes de reutilizá-lo."});
      const ownerPhone=existing?guideWithCurrentOwner(existing,owner).customerPhone:owner.phone;
      if (existing) {
        await db.execute(sql`
          UPDATE deliveredOrderGuides
          SET customerPhone=${ownerPhone},
              customerName=${input.customerName ?? null},
              orderNumber=${owner.orderNumber},
              title=${input.title}, intro=${input.intro},
              blocks=${JSON.stringify(input.blocks)}
          WHERE id=${existing.id}
        `);
      } else {
        const token = randomBytes(24).toString("hex");
        await db.execute(sql`
          INSERT INTO deliveredOrderGuides
          (token,registrationId,subOrderIndex,customerPhone,customerName,orderNumber,title,intro,blocks,status)
          VALUES (${token},${input.registrationId},${input.subOrderIndex},
            ${ownerPhone},${input.customerName ?? null},${owner.orderNumber},
            ${input.title},${input.intro},${JSON.stringify(input.blocks)},'draft')
        `);
      }
      return await getByOrder(input.registrationId, input.subOrderIndex);
    }),

  publish: adminProcedure
    .input(orderKeySchema)
    .mutation(async ({ input }) => {
      const record = await getByOrder(input.registrationId, input.subOrderIndex);
      if (!record || !record.blocks.length) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Salve as orientações antes de publicar." });
      }
      const db = await getDb() as any;
      await db.execute(sql`UPDATE deliveredOrderGuides SET status='published' WHERE id=${record.id}`);
      return await getByOrder(input.registrationId, input.subOrderIndex);
    }),

  unpublish: adminProcedure
    .input(orderKeySchema)
    .mutation(async ({ input }) => {
      const record = await getByOrder(input.registrationId, input.subOrderIndex);
      if (!record) return null;
      const db = await getDb() as any;
      await db.execute(sql`UPDATE deliveredOrderGuides SET status='draft' WHERE id=${record.id}`);
      return await getByOrder(input.registrationId, input.subOrderIndex);
    }),

  getPublic: publicProcedure
    .input(z.object({
      token: z.string().regex(/^[a-f0-9]{48}$/),
      customerSessionToken: z.string().min(32).max(256),
    }))
    // POST: nao enviar o token de sessao por URL/GET.
    .mutation(async ({ input }) => {
      // O link nao e mais publico: a sessao deve ser valida no servidor, nao
      // apenas no navegador. Nao consultar registros antes de validar login.
      const session = await requireCustomerSession(input.customerSessionToken);
      const record = await getByToken(input.token);
      if (!record) return { found: false as const };
      const owner=await resolveGuideOrderOwner(record,session.phone);
      if (!owner) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Este link pertence ao telefone atual do pedido. Entre na conta correta ou solicite conferência ao ADM.",
        });
      }
      const effectiveRecord=guideWithCurrentOwner(record,owner);
      // O token identifica um pedido e o formulario de orientacoes e global.
      const global = await getGlobalGuide(true);
      if (global && global.status !== "published") return { found: false as const };
      const db = await getDb() as any;
      if (!record.openedAt) {
        await db.execute(sql`UPDATE deliveredOrderGuides SET openedAt=NOW() WHERE id=${record.id}`);
      }
      // A temporary telemetry outage must not hide the existing instructional content.
      let learning: Awaited<ReturnType<typeof readGuideLearning>> = [];
      let learningAvailable = true;
      try { learning = await readGuideLearning(effectiveRecord, effectiveLearningBlocks(effectiveRecord,global)); }
      catch { learningAvailable = false; }
      if (global) {
        return { ...publicGlobalGuide(global), customerName: record.customerName, orderNumber: record.orderNumber, learning, learningAvailable };
      }
      // A página do cliente não recebe telefone nem dados internos do ADM.
      return {
        found: true as const,
        title: record.title,
        intro: record.intro,
        blocks: record.blocks.filter(block => block.mediaType === "video" ? Boolean(resolveDeliveredGuideVideo(block.videoUrl)) : allowedImageUrl(block.imageUrl)),
        customerName: record.customerName,
        orderNumber: record.orderNumber,
        learning,
        learningAvailable,
      };
    }),
});
