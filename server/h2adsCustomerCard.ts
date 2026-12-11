import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import sharp from "sharp";
import { getDb } from "./db";
import { r2GetObjectBuffer, r2HeadObject } from "./r2Storage";
import { normalizeProfilePhotoPhone, profilePhotoKeyTimestamp } from "../shared/profilePhotoIdentity";

type Row = Record<string, unknown>;
function rows(result: unknown): Row[] {
  return Array.isArray(result) && Array.isArray(result[0]) ? result[0] as Row[] : [];
}
const MAX_SOURCE = 5 * 1024 * 1024;
const MAX_THUMB = 24 * 1024;

// Use ONLY the linked registration, never a guessed name or instance label.
async function linkedCustomer(instanceId: number) {
  const db = await getDb();
  if (!db) throw new Error("customer_card_db_unavailable");
  const links = rows(await db.execute(sql`
    SELECT a.phone FROM h2ads_order_links l
    INNER JOIN accessCodePhones a ON a.id = l.registrationId
    WHERE l.instanceId = ${instanceId} AND a.deletedAt IS NULL
    LIMIT 2
  `));
  if (links.length !== 1) return null;
  const phone = normalizeProfilePhotoPhone(links[0].phone);
  if (!phone) return null;
  const matches = rows(await db.execute(sql`
    SELECT id, name, customerNumber, profilePhotoUrl
    FROM customers WHERE deletedAt IS NULL
      AND REGEXP_REPLACE(phone, '[^0-9]', '') IN (${phone}, ${"55" + phone})
    LIMIT 2
  `));
  // Ambiguity must never disclose another customer's photo.
  if (matches.length !== 1) return null;
  const row = matches[0];
  const name = typeof row.name === "string" ? row.name.trim().slice(0, 128) : "";
  if (!name || !Number.isSafeInteger(Number(row.id)) || Number(row.id) < 1) return null;
  const rawCode = Number(row.customerNumber);
  return { id: Number(row.id), name, code: Number.isSafeInteger(rawCode) && rawCode > 0 ? rawCode : null,
    key: customerCardPhotoKey(row.profilePhotoUrl, phone) };
}

/** Never fetch arbitrary URLs or allow one customer's storage key to identify another. */
export function customerCardPhotoKey(raw: unknown, phone: string): string | null {
  if (typeof raw !== "string" || raw.length > 1024) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.hostname !== "midia.h2colombiano.com" ||
        url.port || url.username || url.password || url.search || url.hash) return null;
    const key = decodeURIComponent(url.pathname.slice(1));
    return profilePhotoKeyTimestamp(key, phone) === null ? null : key;
  } catch { return null; }
}

let photoLoads = 0;
async function thumbnail(key: string): Promise<string | null> {
  // Avoid competing with operational routes when many phones open together.
  if (photoLoads >= 2) return null;
  photoLoads++;
  try {
    const head = await r2HeadObject(key);
    if (!head.contentLength || head.contentLength > MAX_SOURCE || head.contentLength < 1) return null;
    const original = await r2GetObjectBuffer(key);
    if (original.length !== head.contentLength || original.length > MAX_SOURCE) return null;
    const source = sharp(original, { limitInputPixels: 40_000_000, failOn: "error" });
    const meta = await source.metadata();
    if (!["jpeg", "png", "webp"].includes(meta.format ?? "")) return null;
    const result = await source.rotate().resize(128, 128, { fit: "cover", position: "centre" })
      .flatten({ background: "#172638" }).jpeg({ quality: 76 }).toBuffer();
    return result.length > 0 && result.length <= MAX_THUMB ? result.toString("base64") : null;
  } catch { return null; }
  finally { photoLoads--; }
}

export async function getH2AdsCustomerCard(instanceId: number, known: string | null = null) {
  const customer = await linkedCustomer(instanceId);
  if (!customer) return null;
  const revision = createHash("sha256").update(JSON.stringify(customer)).digest("hex");
  if (known === revision) return { unchanged: true as const };
  const photoBase64 = customer.key ? await thumbnail(customer.key) : null;
  // Do not cache a transient image failure; retry only on the next normal poll.
  return { name: customer.name, code: customer.code, photoBase64,
    revision: customer.key && !photoBase64 ? null : revision };
}
