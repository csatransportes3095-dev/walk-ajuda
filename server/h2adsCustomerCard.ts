import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import sharp from "sharp";
import { getDb } from "./db";
import { buildR2PublicUrl, r2GetObjectBuffer, r2HeadObject } from "./r2Storage";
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
    SELECT id, name, customerNumber, profilePhotoUrl,
      CASE WHEN cpf IS NOT NULL AND REGEXP_REPLACE(cpf, '[^0-9]', '') REGEXP '^[0-9]{11}$'
        THEN 1 ELSE 0 END AS hasRegisteredCpf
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
    hasRegisteredCpf: Number(row.hasRegisteredCpf) === 1,
    key: customerCardPhotoKey(row.profilePhotoUrl, phone, Number(row.id)),
    hasSavedPhoto: typeof row.profilePhotoUrl === "string" && row.profilePhotoUrl.trim().length > 0 };
}

/** Never fetch arbitrary URLs or allow one customer's storage key to identify another. */
export function customerCardPhotoKey(raw: unknown, phone: string, customerId?: number): string | null {
  if (typeof raw !== "string" || raw.length > 1024) return null;
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== "https:" || url.port || url.username || url.password || url.search || url.hash) return null;
    // Use the same configured public base as profile uploads. Retain the
    // previously authorized legacy base; always read by key from our R2 bucket.
    const bases = [new URL("https://midia.h2colombiano.com/")];
    try {
      const configured = new URL(buildR2PublicUrl(""));
      if (configured.protocol === "https:" && !configured.port && !configured.username &&
          !configured.password && !configured.search && !configured.hash) bases.unshift(configured);
    } catch { /* Invalid configuration cannot authorize any additional base. */ }
    for (const base of bases) {
      const prefix = base.pathname.replace(/\/+$/, "") + "/";
      if (url.origin !== base.origin || !url.pathname.startsWith(prefix)) continue;
      const key = decodeURIComponent(url.pathname.slice(prefix.length));
      if (profilePhotoKeyTimestamp(key, phone) !== null) return key;
      // Some registration uploads use the immutable main customers.id,
      // not the public customerNumber and not the current phone number.
      // Only accept the exact ID of the already uniquely linked record.
      const byId = /^profile-photos\/customer-([1-9]\d*)-\d{13}\.(?:jpe?g|png|webp)$/i.exec(key);
      if (byId && typeof customerId === "number" && Number.isSafeInteger(customerId) &&
          customerId > 0 && byId[1] === String(customerId)) return key;
    }
    return null;
  } catch { return null; }
}

// Bound both active image processing and the wait queue. Do not raise the
// existing limit or start extra work on the operational browser/Worker routes.
const PHOTO_CONCURRENCY = 2;
const MAX_WAITING_PHOTOS = 6;
const PHOTO_WAIT_MS = 2000;
type Permit = "immediate" | "queued" | "timeout" | "full";
type Waiter = { resolve: (permit: Permit) => void; timer: ReturnType<typeof setTimeout> };
let photoLoads = 0;
const photoWaiters: Waiter[] = [];

function acquirePhotoSlot(): Promise<Permit> {
  if (photoLoads < PHOTO_CONCURRENCY) {
    photoLoads++;
    return Promise.resolve("immediate");
  }
  if (photoWaiters.length >= MAX_WAITING_PHOTOS) return Promise.resolve("full");
  return new Promise(resolve => {
    const waiter: Waiter = { resolve, timer: setTimeout(() => {
      const i = photoWaiters.indexOf(waiter);
      if (i >= 0) {
        photoWaiters.splice(i, 1);
        resolve("timeout");
      }
    }, PHOTO_WAIT_MS) };
    photoWaiters.push(waiter);
  });
}
function releasePhotoSlot() {
  const next = photoWaiters.shift();
  if (next) {
    clearTimeout(next.timer);
    next.resolve("queued"); // transfer the occupied slot; never increase concurrency
  } else {
    photoLoads--;
  }
}

// Rate-limited reason categories only. Never log a customer, instance ID,
// phone number, storage key, photo, URL, token or raw storage exception.
type PhotoReason = "missing_registration_photo" | "rejected_photo_key" |
  "photo_queue_timeout" | "photo_queue_full" | "photo_size_invalid" |
  "photo_format_invalid" | "thumbnail_size_invalid" | "photo_storage_or_decode_error";
const lastPhotoReport = new Map<PhotoReason, number>();
function reportPhotoUnavailable(reason: PhotoReason) {
  const now = Date.now();
  const last = lastPhotoReport.get(reason);
  if (last !== undefined && now - last < 60_000) return;
  lastPhotoReport.set(reason, now);
  console.info("[H2ADS customer-card] photo unavailable:", reason);
}

async function thumbnail(key: string): Promise<{ photoBase64: string | null; recheck: boolean }> {
  const permit = await acquirePhotoSlot();
  const unavailable = (reason: PhotoReason) => {
    reportPhotoUnavailable(reason);
    return { photoBase64: null, recheck: permit === "queued" || permit === "timeout" };
  };
  if (permit === "full") return unavailable("photo_queue_full");
  if (permit === "timeout") return unavailable("photo_queue_timeout");
  try {
    const head = await r2HeadObject(key);
    if (!head.contentLength || head.contentLength > MAX_SOURCE || head.contentLength < 1)
      return unavailable("photo_size_invalid");
    const original = await r2GetObjectBuffer(key);
    if (original.length !== head.contentLength || original.length > MAX_SOURCE)
      return unavailable("photo_size_invalid");
    const source = sharp(original, { limitInputPixels: 40_000_000, failOn: "error" });
    const meta = await source.metadata();
    if (!["jpeg", "png", "webp"].includes(meta.format ?? ""))
      return unavailable("photo_format_invalid");
    const result = await source.rotate().resize(128, 128, { fit: "cover", position: "centre" })
      .flatten({ background: "#172638" }).jpeg({ quality: 76 }).toBuffer();
    if (!result.length || result.length > MAX_THUMB) return unavailable("thumbnail_size_invalid");
    return { photoBase64: result.toString("base64"), recheck: permit === "queued" };
  } catch {
    return unavailable("photo_storage_or_decode_error");
  } finally {
    releasePhotoSlot();
  }
}

function customerRevision(customer: NonNullable<Awaited<ReturnType<typeof linkedCustomer>>>) {
  return createHash("sha256").update(JSON.stringify(customer)).digest("hex");
}
export async function getH2AdsCustomerCard(instanceId: number, known: string | null = null) {
  const customer = await linkedCustomer(instanceId);
  if (!customer) return null;
  const revision = customerRevision(customer);
  if (known === revision) return { unchanged: true as const };
  if (!customer.key) reportPhotoUnavailable(customer.hasSavedPhoto ? "rejected_photo_key" : "missing_registration_photo");
  const result = customer.key ? await thumbnail(customer.key) : { photoBase64: null, recheck: false };
  if (result.recheck) {
    // The queue may outlive an order link. Do not return the former customer's
    // identity or photo if the linked record changed while waiting.
    const current = await linkedCustomer(instanceId);
    if (!current || customerRevision(current) !== revision) return null;
  }
  const photoBase64 = result.photoBase64;
  // Transient failures must be retried on the next normal client poll.
  // Only the presence flag leaves the database. Never return the CPF or part of it.
  return { name: customer.name, code: customer.code, hasRegisteredCpf: customer.hasRegisteredCpf, photoBase64,
    revision: customer.key && !photoBase64 ? null : revision };
}
