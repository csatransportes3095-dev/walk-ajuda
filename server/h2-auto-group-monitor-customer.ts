import { sql } from "drizzle-orm";
import type { summarizeGroupMonitor } from "./h2-auto-group-monitor-policy";

type Summary = NonNullable<ReturnType<typeof summarizeGroupMonitor>>;
type Participant = Summary["participants"][number];
export type Customer = { customerNumber: number | null; name: string; photoUrl: string | null; hasOrder: boolean | null };
export type LookupStatus = "not_authorized" | "unsupported_phone" | "ambiguous" | "not_found" | "matched" | "unavailable" | "code_missing" | "confirmation_required" | "name_mismatch";
export type RegistryCheck = "matched"|"name_mismatch"|"duplicate_registry"|"not_found"|"blocked"|"unavailable";
export type EnrichedParticipant = Participant & { customerStatus: LookupStatus; customer: Customer | null; referenceArchived?: boolean; referenceReviewed?: boolean; referenceRegistryCheck?: RegistryCheck; referenceLinkEligible?: boolean; contactLinkPending?: boolean; contactLinkNeedsReview?: boolean };
type CustomerRow = { phone: string; customerNumber: number | null; name: string; profilePhotoUrl: string | null };

function localBrazilPhone(phone: string | null): string {
  return phone && /^\+55[0-9]{10,11}$/.test(phone) ? phone.slice(3) : "";
}
export function storedBrazilPhone(raw: unknown): string {
  const value = String(raw ?? "");
  if (!/^[+() .0-9-]+$/.test(value)) return "";
  const digits = value.replace(/\D/g, "");
  if (/^55[0-9]{10,11}$/.test(digits)) return digits.slice(2);
  return /^[0-9]{10,11}$/.test(digits) ? digits : "";
}
export function photoUrl(raw: unknown): string | null {
  const value = String(raw ?? "").trim();
  if (!value || value.length > 2048 || /\s/.test(value) || value.startsWith("//")) return null;
  try {
    const url = new URL(value, "https://h2colombiano.com");
    if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
    // Read the existing saved profile URL. Never search filenames or fetch
    // arbitrary remote URLs, and never expose third-party image hosts.
    if (url.hostname !== "midia.h2colombiano.com" &&
        !(url.hostname === "h2colombiano.com" &&
          (url.pathname.startsWith("/profile-photos/") || url.pathname.startsWith("/uploads/")))) return null;
    return url.href;
  } catch { return null; }
}
export const aliases = (phones: readonly string[]) => [...new Set(phones.flatMap(phone => [phone, "55" + phone]))];
export const boundList = (values: readonly string[]) => sql.join(values.map(value => sql`${value}`), sql`, `);
export function rows<T>(value: unknown): T[] { return ((value as [T[]])[0] || []) as T[]; }

/**
 * Called only by the existing adminProcedure groupMonitor query. No caller
 * supplied phone search: only consented, observed participants in this
 * paired group's stored snapshot. No CPF, address, email, order contents,
 * payment information or customer-table writes.
 */
export async function attachGroupMonitorCustomerCards(db: any, summary: Summary | null) {
  if (!summary) return null;
  const initial = (row: Participant): EnrichedParticipant => ({
    ...row, customer: null,
    customerStatus: !row.phone ? "not_authorized" : row.phoneConflict ? "ambiguous" :
      !localBrazilPhone(row.phone) ? "unsupported_phone" : "unavailable",
  });
  const participants = summary.participants.map(initial);
  if (summary.mode === "names_only") return { ...summary, participants }; // No customer/order database queries.
  const eligible = [...new Set(participants.filter(row => row.customerStatus === "unavailable")
    .map(row => localBrazilPhone(row.phone)))];
  if (!eligible.length) return { ...summary, participants };
  const byPhone = new Map<string, CustomerRow[]>();
  try {
    const candidates = rows<CustomerRow>(await db.execute(sql`
      SELECT phone,customerNumber,name,profilePhotoUrl FROM customers
      WHERE deletedAt IS NULL AND REGEXP_REPLACE(phone,'[^0-9]','') IN (${boundList(aliases(eligible))})
    `));
    for (const c of candidates) {
      const phone = storedBrazilPhone(c.phone);
      if (!eligible.includes(phone)) continue;
      const matches = byPhone.get(phone) ?? [];
      matches.push(c);
      byPhone.set(phone, matches);
    }
  } catch { return { ...summary, participants }; }
  const unique = eligible.filter(phone => byPhone.get(phone)?.length === 1);
  const orders = await groupMonitorOrderPresence(db, unique);
  return { ...summary, participants: participants.map((row): EnrichedParticipant => {
    if (row.customerStatus !== "unavailable") return row;
    const phone = localBrazilPhone(row.phone);
    const matches = byPhone.get(phone) ?? [];
    if (matches.length !== 1)
      return { ...row, customerStatus: matches.length ? "ambiguous" : "not_found" };
    const c = matches[0];
    const code = Number(c.customerNumber);
    return { ...row, customerStatus: "matched", customer: {
      customerNumber: Number.isSafeInteger(code) && code > 0 ? code : null,
      name: String(c.name ?? "").trim().slice(0,128),
      photoUrl: photoUrl(c.profilePhotoUrl),
      hasOrder: orders ? orders.has(phone) : null,
    }};
  }) };
}

/** Same existing order definition for both verified linking methods. */
export async function groupMonitorOrderPresence(db: any, unique: readonly string[]): Promise<Set<string> | null> {
  let orders: Set<string> | null = null;
  if (unique.length) {
    try {
      const found = rows<{ phone: string }>(await db.execute(sql`
        SELECT DISTINCT acp.phone AS phone
        FROM accessCodePhones acp LEFT JOIN accessCodes ac ON ac.id=acp.codeId
        WHERE acp.deletedAt IS NULL AND (ac.type IS NULL OR ac.type<>'raffle')
          AND REGEXP_REPLACE(acp.phone,'[^0-9]','') IN (${boundList(aliases(unique))})
          AND EXISTS (SELECT 1 FROM orderStatusHistory h WHERE h.registrationId=acp.id)
      `));
      orders = new Set(found.map(row => storedBrazilPhone(row.phone)));
    } catch { /* Never interpret a database failure as "no order". */ }
  }
  return orders;
}
