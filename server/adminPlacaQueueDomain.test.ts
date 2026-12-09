import { describe, expect, it } from "vitest";
import {
  estimateQueueMinutes,
  isWithinRateLimit,
  leaseIsExpired,
  queueProgress,
  queueRetryAt,
} from "./adminPlacaQueueDomain";

describe("admin plate queue domain", () => {
  it("recovers expired leases and creates a bounded retry time", () => {
    const now = new Date("2026-12-09T09:00:00.000Z");
    expect(leaseIsExpired(new Date("2026-12-09T08:59:59.000Z"), now)).toBe(true);
    expect(leaseIsExpired(new Date("2026-12-09T09:00:01.000Z"), now)).toBe(false);
    expect(queueRetryAt(now).toISOString()).toBe("2026-12-09T09:01:30.000Z");
  });

  it("enforces one-at-a-time rate limits", () => {
    expect(isWithinRateLimit(0, 30)).toBe(false);
    expect(isWithinRateLimit(29, 30)).toBe(false);
    expect(isWithinRateLimit(30, 30)).toBe(true);
    expect(isWithinRateLimit(100, 1000)).toBe(true);
  });

  it("calculates progress and ETA from durable counters", () => {
    expect(queueProgress({ total: 10, completed: 3, failed: 1 })).toEqual({ processed: 4, remaining: 6, percent: 40 });
    expect(estimateQueueMinutes(6, 30)).toBe(1);
    expect(estimateQueueMinutes(0, 30)).toBe(0);
  });
});
