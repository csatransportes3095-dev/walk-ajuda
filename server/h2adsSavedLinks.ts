import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { h2AdsBrowserWorkers, systemConfig } from "../drizzle/schema";
import { getDb } from "./db";
import { normalizeH2AdsStartupSiteUrl } from "./h2adsGlobalStartupSites";

// Separate from startup sites: these addresses are NEVER opened automatically.
const KEY = "h2ads_global_saved_links_v1";
const MAX_LINKS = 100;
const MAX_BYTES = 60_000;
const label = (max: number) => z.string().trim().min(1).max(max)
  .refine(v => !/[\u0000-\u001f\u007f]/.test(v), "Nome inválido.")
  .transform(v => v.replace(/\s+/g, " "));
function normalizePublicUrl(value: string): string {
  const url = new URL(normalizeH2AdsStartupSiteUrl(value));
  if (isIP(url.hostname.replace(/^\[|\]$/g, "")) || !url.hostname.includes(".")) throw new Error("Use um domínio HTTPS público.");
  for (const name of url.searchParams.keys()) {
    if (/^(access_token|refresh_token|token|password|passwd|secret|api[_-]?key|authorization|signature|sig|session[_-]?id)$/i.test(name)) {
      throw new Error("Não salve credenciais ou tokens em links globais.");
    }
  }
  return url.href;
}
const publicUrl = z.string().trim().min(1).max(500).refine(v => {
  try { return normalizePublicUrl(v).length <= 500; } catch { return false; }
}, "Informe um endereço HTTPS público, sem credenciais.").transform(normalizePublicUrl);
export const savedLinkInput = z.object({
  name: label(90), group: label(60).transform(v => v.toLocaleUpperCase("pt-BR")), url: publicUrl,
}).strict();
export const savedLinkEdit = savedLinkInput.extend({ id: z.string().uuid(), enabled: z.boolean() }).strict();
const savedLinkSchema = savedLinkEdit;
export type SavedLinkInput = z.output<typeof savedLinkInput>;
export type SavedLink = z.output<typeof savedLinkSchema>;

function decode(value: string): SavedLink[] {
  return z.array(savedLinkSchema).max(MAX_LINKS).parse(JSON.parse(value));
}
function encode(items: SavedLink[]): string {
  const value = JSON.stringify(z.array(savedLinkSchema).max(MAX_LINKS).parse(items));
  if (Buffer.byteLength(value, "utf8") > MAX_BYTES) throw new Error("Catálogo atingiu o limite de armazenamento.");
  return value;
}
export async function listSavedLinks(): Promise<SavedLink[]> {
  const db = await getDb();
  if (!db) throw new Error("Catálogo indisponível.");
  const rows = await db.select({ value: systemConfig.configValue }).from(systemConfig).where(eq(systemConfig.configKey, KEY)).limit(1);
  return rows.length ? decode(rows[0].value) : [];
}
async function mutateCatalog(change: (items: SavedLink[]) => SavedLink[]): Promise<SavedLink[]> {
  const db = await getDb();
  if (!db) throw new Error("Catálogo indisponível.");
  return db.transaction(async tx => {
    // Lock just this config row. Concurrent additions cannot overwrite each other.
    await tx.insert(systemConfig).values({ configKey: KEY, configValue: "[]" })
      .onDuplicateKeyUpdate({ set: { configValue: sql.raw("config_value") } });
    const rows = await tx.select({ value: systemConfig.configValue }).from(systemConfig).where(eq(systemConfig.configKey, KEY)).for("update");
    if (rows.length !== 1) throw new Error("Catálogo indisponível.");
    const updated = change(decode(rows[0].value));
    await tx.update(systemConfig).set({ configValue: encode(updated) }).where(eq(systemConfig.configKey, KEY));
    return updated;
  });
}
export function appendSavedLink(items: SavedLink[], input: SavedLinkInput, id: string = randomUUID()): SavedLink[] {
  const link = savedLinkInput.parse(input);
  if (items.length >= MAX_LINKS) throw new Error("Limite de 100 links atingido.");
  if (items.some(x => x.url === link.url)) throw new Error("Link já cadastrado.");
  return [...items, { ...link, id, enabled: true }];
}
export async function addSavedLink(input: SavedLinkInput) {
  return mutateCatalog(items => appendSavedLink(items, input));
}
export async function editSavedLink(input: SavedLink) {
  const edited = savedLinkEdit.parse(input);
  return mutateCatalog(items => {
    if (!items.some(x => x.id === edited.id)) throw new Error("Link não encontrado.");
    if (items.some(x => x.id !== edited.id && x.url === edited.url)) throw new Error("Link já cadastrado.");
    return items.map(x => x.id === edited.id ? edited : x);
  });
}
export async function removeSavedLink(id: string) {
  return mutateCatalog(items => {
    if (!items.some(x => x.id === id)) throw new Error("Link não encontrado.");
    return items.filter(x => x.id !== id);
  });
}

// Paired Workers do not automatically acquire administrative permission.
// The ADM issues a short, add-only grant bound to a single active Worker.
const GRANT_TTL = 15 * 60_000;
type Grant = { digest: Buffer; expiresAt: number; remaining: number };
const grants = new Map<number, Grant>();
const digest = (code: string) => createHash("sha256").update(code).digest();
function pruneGrants(now: number) {
  for (const [id, grant] of grants) if (grant.expiresAt <= now || grant.remaining <= 0) grants.delete(id);
}
export function issueSavedLinkGrant(workerId: number, now = Date.now()) {
  pruneGrants(now);
  if (!Number.isSafeInteger(workerId) || workerId < 1) throw new Error("Worker inválido.");
  if (grants.size >= 200 && !grants.has(workerId)) throw new Error("Limite de autorizações temporárias atingido.");
  const code = randomBytes(24).toString("hex");
  const expiresAt = now + GRANT_TTL;
  grants.set(workerId, { digest: digest(code), expiresAt, remaining: 30 });
  return { code, expiresAt };
}
export async function authorizeSavedLinkWorker(workerId: number) {
  const db = await getDb();
  if (!db) throw new Error("Catálogo indisponível.");
  const rows = await db.select({ id: h2AdsBrowserWorkers.id }).from(h2AdsBrowserWorkers)
    .where(and(eq(h2AdsBrowserWorkers.id, workerId), eq(h2AdsBrowserWorkers.status, "active"))).limit(1);
  if (!rows.length) throw new Error("Worker ativo não encontrado.");
  return issueSavedLinkGrant(workerId);
}
export function consumeSavedLinkGrant(workerId: number, code: unknown, now = Date.now()): boolean {
  pruneGrants(now);
  if (typeof code !== "string" || !/^[a-f0-9]{48}$/.test(code)) return false;
  const grant = grants.get(workerId);
  if (!grant || !timingSafeEqual(grant.digest, digest(code))) return false;
  grant.remaining--;
  if (grant.remaining <= 0) grants.delete(workerId);
  return true;
}
