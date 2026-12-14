import { randomUUID } from "node:crypto";
import { and, desc, eq, isNotNull, like } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { adminMediaFiles } from "../drizzle/schema";
import { publicSiteUrl } from "../shared/publicLinks";
import { isShareImageSize, SHARE_IMAGE_MAX_BYTES } from "../shared/shareImageComposition";
import { adminProcedure, router } from "./_core/trpc";
import { getDb, getSetting, getSettings, upsertSetting } from "./db";
import { buildR2PublicUrl } from "./r2Storage";
import { validateShareImageUpload } from "./shareImageUpload";
import { storagePut } from "./storage";

const prefix = "share_video_cover_";
const mimeSchema = z.enum(["image/jpeg", "image/png", "image/webp"]);
const coverSchema = z.object({
  version: z.string().regex(/^[a-f0-9]{32}$/),
  mimeType: mimeSchema,
  width: z.number().int(),
  height: z.number().int(),
}).refine(c => isShareImageSize(c.width, c.height));
export type VideoShareCover = z.infer<typeof coverSchema>;
const mediaId = z.number().int().positive();
const settingKey = (id: number) => prefix + id;

export function readVideoShareCover(value: string | null | undefined): VideoShareCover | null {
  try {
    const parsed = coverSchema.safeParse(JSON.parse(value || "null"));
    return parsed.success ? parsed.data : null;
  } catch { return null; }
}

export function videoShareCoverKey(id: number, cover: VideoShareCover): string {
  const extension = cover.mimeType === "image/png" ? "png" : cover.mimeType === "image/webp" ? "webp" : "jpg";
  return `share-preview/video-${id}-${cover.version}.${extension}`;
}

export function videoShareCoverUrl(slug: string, cover: VideoShareCover): string {
  return publicSiteUrl(`/video/${encodeURIComponent(slug)}/capa?v=${cover.version}`);
}

export function isVideoShareMedia(media: { videoSlug: string | null; mimeType: string }): boolean {
  return !!media.videoSlug && media.mimeType.toLowerCase().startsWith("video/");
}

export function wantsVideoBytes(headers: { range?: string; accept?: string; "sec-fetch-dest"?: string }): boolean {
  if (headers.range || headers["sec-fetch-dest"] === "video") return true;
  const accept = headers.accept || "";
  return !accept.toLowerCase().includes("text/html") && /(?:^|[, ])(?:video\/[^,; ]+|application\/octet-stream)(?:[,; ]|$)/i.test(accept);
}

export async function getVideoShareCover(id: number): Promise<VideoShareCover | null> {
  return readVideoShareCover(await getSetting(settingKey(id)));
}

// Only fetch keys created by the validated upload below, never arbitrary URLs
// or existing private media. Bound the bytes and the time spent reading them.
export async function loadVideoShareCover(id: number, cover: VideoShareCover): Promise<Buffer> {
  const url = buildR2PublicUrl(videoShareCoverKey(id, cover));
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 8000);
  try {
    const response = await fetch(url, { redirect: "error", signal: abort.signal });
    if (!response.ok || response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== cover.mimeType || !response.body ||
        Number(response.headers.get("content-length") || 0) > SHARE_IMAGE_MAX_BYTES) {
      throw new Error("Invalid video cover response");
    }
    const reader = response.body.getReader();
    const chunks: Buffer[] = [];
    let length = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.byteLength;
        if (length > SHARE_IMAGE_MAX_BYTES) { await reader.cancel(); throw new Error("Video cover too large"); }
        chunks.push(Buffer.from(value));
      }
    } finally { reader.releaseLock(); }
    if (!length) throw new Error("Empty video cover");
    return Buffer.concat(chunks, length);
  } finally { clearTimeout(timeout); }
}

async function requireVideo(id: number) {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE" });
  const [media] = await db.select().from(adminMediaFiles).where(eq(adminMediaFiles.id, id)).limit(1);
  if (!media || !isVideoShareMedia(media)) throw new TRPCError({ code: "NOT_FOUND", message: "Vídeo público não encontrado." });
  return media;
}

export const videoSharePreviewRouter = router({
  list: adminProcedure.input(z.object({ page: z.number().int().min(0).max(10000).default(0) })).query(async ({ input }) => {
    const db = await getDb();
    if (!db) throw new TRPCError({ code: "SERVICE_UNAVAILABLE" });
    const rows = await db.select({ id: adminMediaFiles.id, name: adminMediaFiles.name, videoSlug: adminMediaFiles.videoSlug, mimeType: adminMediaFiles.mimeType })
      .from(adminMediaFiles).where(and(isNotNull(adminMediaFiles.videoSlug), like(adminMediaFiles.mimeType, "video/%")))
      .orderBy(desc(adminMediaFiles.id)).limit(51).offset(input.page * 50);
    const page = rows.slice(0, 50).filter(isVideoShareMedia);
    const settings = page.length ? await getSettings(page.map(media => settingKey(media.id))) : {};
    return { hasNext: rows.length > 50, items: page.map(media => {
      const cover = readVideoShareCover(settings[settingKey(media.id)]);
      return { ...media, coverUrl: cover ? videoShareCoverUrl(media.videoSlug!, cover) : null };
    }) };
  }),
  get: adminProcedure.input(z.object({ id: mediaId })).query(async ({ input }) => {
    const media = await requireVideo(input.id);
    const cover = await getVideoShareCover(media.id);
    return { id: media.id, name: media.name, videoSlug: media.videoSlug!, coverUrl: cover ? videoShareCoverUrl(media.videoSlug!, cover) : null };
  }),
  upload: adminProcedure.input(z.object({
    id: mediaId, imageBase64: z.string().min(1).max(Math.ceil(SHARE_IMAGE_MAX_BYTES / 3) * 4), mimeType: mimeSchema,
  })).mutation(async ({ input }) => {
    const media = await requireVideo(input.id);
    const { buffer, width, height } = await validateShareImageUpload(input.imageBase64, input.mimeType);
    const cover = { version: randomUUID().replace(/-/g, ""), mimeType: input.mimeType, width, height };
    await storagePut(videoShareCoverKey(media.id, cover), buffer, input.mimeType);
    await upsertSetting(settingKey(media.id), JSON.stringify(cover));
    if ((await getVideoShareCover(media.id))?.version !== cover.version) throw new TRPCError({ code: "CONFLICT", message: "Não foi possível confirmar a capa salva." });
    return { coverUrl: videoShareCoverUrl(media.videoSlug!, cover) };
  }),
  reset: adminProcedure.input(z.object({ id: mediaId })).mutation(async ({ input }) => {
    await requireVideo(input.id);
    await upsertSetting(settingKey(input.id), "");
    if (await getVideoShareCover(input.id)) throw new TRPCError({ code: "CONFLICT" });
    return { success: true };
  }),
});
