import { z } from "zod";

export const groupMonitorPeriod = z.union([z.literal(1), z.literal(7), z.literal(30)]);
export type GroupMonitorPeriod = z.infer<typeof groupMonitorPeriod>;
const opaqueId = z.string().regex(/^[a-f0-9]{32}$/);
const time = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const name = (max: number) => z.string().trim().min(1).max(max).refine(value => !/[\u0000-\u001f\u007f]/.test(value));
const daySchema = z.object({
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  count: z.number().int().min(1).max(100000),
  first: time,
  last: time,
}).strict();
const memberSchema = z.object({
  id: opaqueId,
  label: name(64).refine(value => value.replace(/\D/g, "").length < 8),
  consentAt: time,
  customerLink: z.object({
    phone: z.string().regex(/^\+[1-9][0-9]{7,14}$/),
    consentAt: time,
    source: z.enum(["android_tel_uri", "android_contact_lookup"]),
  }).strict().optional(),
  days: z.array(daySchema).max(30),
}).strict();
const active = z.object({
  version: z.literal(1), snapshotAt: time, active: z.literal(true),
  group: z.object({ id: opaqueId, title: name(100), enabledAt: time }).strict(),
  members: z.array(memberSchema).max(500),
}).strict();
const inactive = z.object({
  version: z.literal(1), snapshotAt: time, active: z.literal(false),
}).strict();
// Version 2 deliberately cannot carry a telephone or customer link.
const namesMember = z.object({
  id: opaqueId,
  label: name(64).refine(value => value.replace(/\D/g, "").length < 8),
  observedSince: time,
  days: z.array(daySchema).max(30),
}).strict();
const namesActive = z.object({
  version: z.literal(2), snapshotAt: time, active: z.literal(true),
  mode: z.literal("names_only"),
  group: z.object({ id: opaqueId, title: name(100), enabledAt: time, noticeAt: time }).strict(),
  members: z.array(namesMember).max(500),
}).strict();
export const groupMonitorSnapshot = z.union([z.discriminatedUnion("active", [active, inactive]), namesActive]);
export type GroupMonitorSnapshot = z.infer<typeof groupMonitorSnapshot>;

const formatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit",
});
export function monitorDay(ms: number): string {
  const p = Object.fromEntries(formatter.formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return p.year + "-" + p.month + "-" + p.day;
}
export function monitorCutoff(now: number, days: GroupMonitorPeriod): string {
  const date = Date.parse(monitorDay(now) + "T00:00:00Z");
  return new Date(date - (days - 1) * 86400000).toISOString().slice(0, 10);
}
export const LEASE_MS = 24 * 60 * 60 * 1000;
export function validateGroupMonitorSnapshot(raw: unknown, now: number): GroupMonitorSnapshot | null {
  const parsed = groupMonitorSnapshot.safeParse(raw);
  if (!parsed.success) return null;
  const s = parsed.data;
  if (Math.abs(now - s.snapshotAt) > 5 * 60 * 1000) return null;
  if (!s.active) return s;
  if (s.group.enabledAt > s.snapshotAt) return null;
  if (s.version === 2 && (s.group.noticeAt < s.group.enabledAt || s.group.noticeAt > s.snapshotAt)) return null;
  const memberIds = new Set<string>();
  const cutoff = monitorCutoff(now, 30);
  const today = monitorDay(now);
  for (const m of s.members) {
    const automatic = "observedSince" in m;
    const since = automatic ? m.observedSince : m.consentAt;
    if (memberIds.has(m.id) || since < s.group.enabledAt || since > s.snapshotAt) return null;
    memberIds.add(m.id);
    if (!automatic && m.customerLink && (m.customerLink.consentAt < m.consentAt ||
        m.customerLink.consentAt > s.snapshotAt)) return null;
    const days = new Set<string>();
    for (const d of m.days) {
      if (days.has(d.day) || d.day < cutoff || d.day > today ||
          (automatic ? d.first < since : d.first <= since) || d.last < d.first || d.last > s.snapshotAt ||
          monitorDay(d.first) !== d.day || monitorDay(d.last) !== d.day ||
          d.count > d.last - d.first + 1) return null;
      days.add(d.day);
    }
  }
  return s;
}
export function summarizeGroupMonitor(snapshot: GroupMonitorSnapshot, period: GroupMonitorPeriod, now: number) {
  if (!snapshot.active) return null;
  const cutoff = monitorCutoff(now, period);
  const today = monitorDay(now);
  const phones = new Map<string, number>();
  for (const m of snapshot.members) {
    const phone = "customerLink" in m ? m.customerLink?.phone : undefined;
    if (phone) phones.set(phone, (phones.get(phone) ?? 0) + 1);
  }
  const participants = snapshot.members.flatMap(m => {
    const days = m.days.filter(d => d.day >= cutoff && d.day <= today);
    if (!days.length) return [];
    const phone = "customerLink" in m ? m.customerLink?.phone ?? null : null;
    return [{ id: m.id, label: m.label, phone,
      phoneConflict: !!phone && (phones.get(phone) ?? 0) > 1, count: days.reduce((sum, d) => sum + d.count, 0),
      first: Math.min(...days.map(d => d.first)), last: Math.max(...days.map(d => d.last)) }];
  }).sort((a, b) => b.count - a.count || b.last - a.last || a.id.localeCompare(b.id));
  return { mode: snapshot.version === 2 ? "names_only" as const : "authorized" as const,
    group: snapshot.group.title, groupId: snapshot.group.id, activeMembers: participants.length,
    observedMessages: participants.reduce((sum, m) => sum + m.count, 0), participants };
}
