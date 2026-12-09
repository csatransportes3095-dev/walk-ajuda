export const QUEUE_LEASE_SECONDS = 90;

export function queueRetryAt(now: Date, leaseSeconds = QUEUE_LEASE_SECONDS): Date {
  return new Date(now.getTime() + leaseSeconds * 1000);
}

export function leaseIsExpired(leaseUntil: Date | string | null, now = new Date()): boolean {
  if (!leaseUntil) return true;
  return new Date(leaseUntil).getTime() <= now.getTime();
}

export function isWithinRateLimit(completedInLastMinute: number, queriesPerMinute: number): boolean {
  return completedInLastMinute >= Math.max(1, Math.min(60, queriesPerMinute));
}

export function estimateQueueMinutes(remaining: number, queriesPerMinute: number): number | null {
  if (remaining <= 0) return 0;
  const rate = Math.max(1, Math.min(60, queriesPerMinute));
  return Math.ceil(remaining / rate);
}

export function queueProgress(counts: { total: number; completed: number; failed: number }) {
  const processed = Math.min(counts.total, counts.completed + counts.failed);
  return {
    processed,
    remaining: Math.max(0, counts.total - processed),
    percent: counts.total === 0 ? 0 : Math.round((processed / counts.total) * 100),
  };
}
