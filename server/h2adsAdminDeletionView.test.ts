import { describe, expect, it } from "vitest";
import { deriveH2AdsAdminDeletionView, isH2AdsDeletionAccepted } from "../shared/h2adsAdminDeletionView";

const registered = [
  { id: 1, groupId: 10, name: "Primeira" },
  { id: 2, groupId: 10, name: "Segunda" },
  { id: 3, groupId: 20, name: "Terceira" },
];

describe("H2ADS administrative deletion presentation", () => {
  it("accepts a queued deletion and a completed deletion, but not a rejection", () => {
    expect(isH2AdsDeletionAccepted({ success: false, pending: true })).toBe(true);
    expect(isH2AdsDeletionAccepted({ success: true, pending: false })).toBe(true);
    expect(isH2AdsDeletionAccepted({ success: false, pending: false })).toBe(false);
    expect(isH2AdsDeletionAccepted({})).toBe(false);
  });

  it("hides an accepted card immediately, including when polling returns stale data", () => {
    const accepted = new Set([2]);
    for (const persisted of [[], [2], []]) {
      const view = deriveH2AdsAdminDeletionView(registered, persisted, accepted);
      expect(view.instances.map(instance => instance.id)).toEqual([1, 3]);
      expect(view.hiddenInstances.map(instance => instance.id)).toEqual([2]);
    }
  });

  it("uses persisted deletion requests after remount and for another administrator", () => {
    const view = deriveH2AdsAdminDeletionView(registered, [1, 3], new Set());
    expect(view.instances.map(instance => instance.id)).toEqual([2]);
    expect(view.hiddenInstances.map(instance => instance.id)).toEqual([1, 3]);
    expect(view.hiddenIds.has(3)).toBe(true);
  });

  it("keeps the group protected until its registered child is physically removed", () => {
    const waiting = deriveH2AdsAdminDeletionView(registered, [3], new Set([3]));
    expect(waiting.registeredCountByGroup.get(20)).toBe(1);
    expect(waiting.instances.some(instance => instance.groupId === 20)).toBe(false);
    const finished = deriveH2AdsAdminDeletionView(registered.slice(0, 2), [], new Set([3]));
    expect(finished.registeredCountByGroup.get(20) ?? 0).toBe(0);
    expect(finished.hiddenInstances).toEqual([]);
  });

  it("leaves other cards in their original order without mutating the source", () => {
    const view = deriveH2AdsAdminDeletionView(registered, [], new Set());
    expect(view.instances).toEqual(registered);
    expect(view.instances).not.toBe(registered);
    expect(view.hiddenInstances).toEqual([]);
    expect(registered.map(instance => instance.id)).toEqual([1, 2, 3]);
  });
});
