import { describe, expect, it } from "vitest";
import { monitorDay, monitorCutoff, summarizeGroupMonitor, validateGroupMonitorSnapshot } from "./h2-auto-group-monitor-policy";
const now = Date.parse("2026-12-21T03:10:00Z");
const enabledAt = now - 100000;
const id = "a".repeat(32);
const s = { version: 1, active: true, snapshotAt: now, group: { id, title: "Grupo de teste", enabledAt },
  members: [{ id: "b".repeat(32), label: "Participante", consentAt: now-90000,
    days: [{ day: monitorDay(now), first: now-80000, last: now-70000, count: 2 }] }] } as const;
describe("H2 AUTO MONITOR", () => {
  it("uses Brasilia calendar days", () => {
    expect(monitorDay(Date.parse("2026-12-21T02:59:59Z"))).toBe("2026-12-20");
    expect(monitorCutoff(now, 7)).toBe("2026-12-15");
  });
  it("accepts valid bounded activity and reports only observed consented members", () => {
    const snapshot = validateGroupMonitorSnapshot(s, now);
    expect(snapshot).not.toBeNull();
    expect(summarizeGroupMonitor(snapshot!, 1, now)).toMatchObject({ activeMembers: 1, observedMessages: 2 });
    expect(summarizeGroupMonitor(snapshot!, 1, now + 86400000)).toMatchObject({ activeMembers: 0, observedMessages: 0 });
  });
  it("rejects duplicates, unknown fields, raw phone labels, pre-consent and replayed snapshots", () => {
    expect(validateGroupMonitorSnapshot({...s, members: [s.members[0], s.members[0]]}, now)).toBeNull();
    expect(validateGroupMonitorSnapshot({...s, members: [{...s.members[0], message: "secret"}]}, now)).toBeNull();
    expect(validateGroupMonitorSnapshot({...s, members: [{...s.members[0], label: "11987654321"}]}, now)).toBeNull();
    expect(validateGroupMonitorSnapshot({...s, members: [{...s.members[0], consentAt: now-50000}]}, now)).toBeNull();
    expect(validateGroupMonitorSnapshot(s, now + 360000)).toBeNull();
  });
  it("uses replacement state for revocation without retaining an old member", () => {
    const snapshot = validateGroupMonitorSnapshot({...s, members: []}, now);
    expect(summarizeGroupMonitor(snapshot!, 1, now)).toMatchObject({ activeMembers: 0, observedMessages: 0 });
    const off = validateGroupMonitorSnapshot({version: 1, active: false, snapshotAt: now}, now);
    expect(summarizeGroupMonitor(off!, 30, now)).toBeNull();
  });
});
