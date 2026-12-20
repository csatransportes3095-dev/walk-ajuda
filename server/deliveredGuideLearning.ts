import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { getDb } from "./db";
import { confirmedCompletionIdentity, ensureGuideCompletionNoticeTable, queueGuideCompletionNotice } from "./deliveredGuideCompletionNotice";
import { resolveDeliveredGuideVideo } from "../client/src/lib/deliveredGuideVideo";
import { guideReadingTarget, mergeGuideRanges, guideReady, guideReadIncrement, MAX_GUIDE_VIDEO_MS, type GuideLearningProgress, type GuideRange } from "../shared/deliveredGuideLearning";

type LearningBlock = { id: string; title: string; text: string; imageUrl: string; mediaType: "image"|"video"; videoUrl: string; required: boolean };
type GuideOwner = { id: number; customerPhone: string };
export type LearningSample = { version: string; readMs: number; seenEnd: boolean; durationMs: number | null; ranges: GuideRange[]; confirm: boolean };
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
function ownerKey(record: GuideOwner) { return hash(record.customerPhone.replace(/\D/g, "")); }
function descriptor(block: LearningBlock): GuideLearningProgress {
  const videoTracked = block.mediaType === "video" && resolveDeliveredGuideVideo(block.videoUrl)?.kind === "file";
  return {
    version: hash(JSON.stringify([block.id,block.title,block.text,block.imageUrl,block.mediaType,block.videoUrl,block.required])),
    blockId: block.id, required: block.required, minReadMs: guideReadingTarget(block.title,block.text,block.imageUrl), videoTracked,
    readMs: 0, seenEnd: false, durationMs: null, ranges: [], confirmedAt: null,
  };
}
let infrastructure: Promise<void> | undefined;
async function learningDb() {
  const db = await getDb() as any;
  if (!db) throw new TRPCError({code:"INTERNAL_SERVER_ERROR", message:"Banco indisponível."});
  if (!infrastructure) {
    infrastructure = (async () => {
      await db.execute(sql.raw(
        "CREATE TABLE IF NOT EXISTS deliveredOrderGuideLearning (" +
        "guideId INT NOT NULL, ownerHash CHAR(64) NOT NULL, blockVersion CHAR(64) NOT NULL," +
        "readMs INT NOT NULL DEFAULT 0, seenEnd TINYINT NOT NULL DEFAULT 0," +
        "durationMs INT NULL, ranges TEXT NOT NULL, lastSampleMs BIGINT NOT NULL," +
        "confirmedAt DATETIME NULL, PRIMARY KEY (guideId,ownerHash,blockVersion)" +
        ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4"
      ));
    })().catch(error => { infrastructure = undefined; throw error; });
  }
  await infrastructure;
  return db;
}
function rowProgress(block: GuideLearningProgress, row: any): GuideLearningProgress {
  if (!row) return block;
  const duration = Number(row.durationMs);
  const durationMs = Number.isFinite(duration) && duration > 0 && duration <= MAX_GUIDE_VIDEO_MS ? duration : null;
  let ranges: GuideRange[] = [];
  try { const parsed = JSON.parse(String(row.ranges || "[]")); if (Array.isArray(parsed)) ranges = mergeGuideRanges(parsed.filter(r => Array.isArray(r) && r.length === 2), durationMs || 0); } catch { /* Invalid historical data cannot count. */ }
  return {...block, readMs: Math.min(block.minReadMs, Math.max(0, Number(row.readMs)||0)), seenEnd: Number(row.seenEnd) === 1, durationMs, ranges, confirmedAt: row.confirmedAt ? new Date(row.confirmedAt).toISOString() : null};
}
export async function readGuideLearning(record: GuideOwner, blocks: LearningBlock[]): Promise<GuideLearningProgress[]> {
  const descriptors = blocks.filter(block => block.required).map(descriptor);
  if (!descriptors.length) return [];
  const db = await learningDb();
  const result = await db.execute(sql`SELECT blockVersion,readMs,seenEnd,durationMs,ranges,confirmedAt FROM deliveredOrderGuideLearning WHERE guideId=${record.id} AND ownerHash=${ownerKey(record)}`);
  const rows = new Map<string, any>((result[0] || []).map((row: any) => [String(row.blockVersion),row]));
  return descriptors.map(block => rowProgress(block,rows.get(block.version)));
}
export async function saveGuideLearning(record: GuideOwner & {registrationId:number;orderNumber:number|null}, blocks: LearningBlock[], sample: LearningSample): Promise<GuideLearningProgress> {
  const block = blocks.filter(b => b.required).map(descriptor).find(b => b.version === sample.version);
  if (!block) throw new TRPCError({code:"CONFLICT",message:"A orientação foi alterada. Reabra a página."});
  if (block.videoTracked === false && (sample.durationMs !== null || sample.ranges.length)) throw new TRPCError({code:"BAD_REQUEST",message:"Este bloco não permite telemetria de vídeo."});
  const db = await learningDb();
  const owner = ownerKey(record);
  const queueEligible = sample.confirm && Number.isSafeInteger(record.orderNumber) && Number(record.orderNumber)>0;
  // Create the independent queue before entering a transaction (MySQL DDL commits).
  if(queueEligible)await ensureGuideCompletionNoticeTable(db);
  return db.transaction(async (tx: any) => {
    // Serialize explicit confirmations of different blocks in the same guide.
    // This avoids losing the final event when two tabs confirm concurrently.
    if(queueEligible)await tx.execute(sql`SELECT id FROM deliveredOrderGuides WHERE id=${record.id} FOR UPDATE`);
    const started = Date.now();
    await tx.execute(sql`INSERT IGNORE INTO deliveredOrderGuideLearning (guideId,ownerHash,blockVersion,ranges,lastSampleMs) VALUES (${record.id},${owner},${block.version},'[]',${started})`);
    const result = await tx.execute(sql`SELECT * FROM deliveredOrderGuideLearning WHERE guideId=${record.id} AND ownerHash=${owner} AND blockVersion=${block.version} FOR UPDATE`);
    const row = result[0]?.[0];
    if (!row) throw new TRPCError({code:"INTERNAL_SERVER_ERROR",message:"Não foi possível registrar progresso."});
    const now = Math.max(Date.now(), Number(row.lastSampleMs));
    const current = rowProgress(block,row);
    if (current.confirmedAt) return current;
    const readMs = Math.min(block.minReadMs, current.readMs + guideReadIncrement(sample.readMs,now - Number(row.lastSampleMs)));
    const durationMs = block.videoTracked ? current.durationMs ?? sample.durationMs : null;
    if (current.durationMs !== null && sample.durationMs !== null && Math.abs(current.durationMs - sample.durationMs) > 1000) {
      throw new TRPCError({code:"CONFLICT",message:"A duração do vídeo mudou. Solicite atualização da orientação."});
    }
    const ranges = durationMs ? mergeGuideRanges([...current.ranges,...sample.ranges],durationMs) : [];
    const progress: GuideLearningProgress = {...current,readMs,seenEnd:current.seenEnd || sample.seenEnd,durationMs,ranges};
    // Confirmation is advisory evidence, never an authorization decision.
    if (sample.confirm && guideReady(progress)) progress.confirmedAt = new Date(now).toISOString();
    const confirmed = progress.confirmedAt ? new Date(progress.confirmedAt) : null;
    await tx.execute(sql`UPDATE deliveredOrderGuideLearning SET readMs=${readMs},seenEnd=${progress.seenEnd?1:0},durationMs=${durationMs},ranges=${JSON.stringify(ranges)},lastSampleMs=${now},confirmedAt=${confirmed} WHERE guideId=${record.id} AND ownerHash=${owner} AND blockVersion=${block.version}`);
    if(queueEligible && progress.confirmedAt){
      const result=await tx.execute(sql`SELECT blockVersion,readMs,seenEnd,durationMs,ranges,confirmedAt
        FROM deliveredOrderGuideLearning WHERE guideId=${record.id} AND ownerHash=${owner} FOR UPDATE`);
      const rows=new Map<string,any>((result[0]||[]).map((item:any)=>[String(item.blockVersion),item]));
      const items=blocks.filter(b=>b.required).map(descriptor).map(item=>rowProgress(item,rows.get(item.version)));
      const identity=confirmedCompletionIdentity(record,items);
      if(identity)await queueGuideCompletionNotice(tx,identity);
    }
    return progress;
  });
}
