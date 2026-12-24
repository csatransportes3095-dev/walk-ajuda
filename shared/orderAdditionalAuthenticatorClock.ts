// The server generates the TOTP. This helper only interprets its validity
// window for the private admin UI; it never receives a secret or generates codes.
export type AdditionalAuthenticatorSnapshot = { code: string; expiresAt: number };
export function additionalAuthenticatorWindow(snapshot: AdditionalAuthenticatorSnapshot | null | undefined, now: number) {
  const unavailable = (status: "unconfigured" | "expired" | "clock") => ({ status, code: null, seconds: 0, progress: 0 } as const);
  if (!snapshot || !/^\d{6}$/.test(snapshot.code) || !Number.isFinite(snapshot.expiresAt)) return unavailable("unconfigured");
  if (!Number.isFinite(now)) return unavailable("clock");
  const remaining = snapshot.expiresAt - now;
  if (remaining <= 0) return unavailable("expired");
  // A 30-second TOTP cannot have a validity substantially greater than 30s.
  // Do not invent server time if the device clock is incorrect.
  if (remaining > 31_000) return unavailable("clock");
  return {
    status: "valid" as const,
    code: snapshot.code,
    seconds: Math.min(30, Math.ceil(remaining / 1000)),
    progress: Math.min(100, Math.max(0, remaining / 30_000 * 100)),
  };
}

/** A time sample from the existing uncached /api/ping response.
 *  Use a monotonic browser timer, never the device's wall clock.
 *  Add the entire request duration conservatively: a code may disappear
 *  slightly early, but must never remain copyable beyond server expiry. */
export type AdditionalAuthenticatorServerClock = {
  serverAtReceive: number; receivedAt: number;
};
export function sampleAdditionalAuthenticatorClock(serverTimestamp: number, startedAt: number, receivedAt: number): AdditionalAuthenticatorServerClock | null {
  const duration = receivedAt - startedAt;
  if (!Number.isFinite(serverTimestamp) || serverTimestamp < 0 ||
      !Number.isFinite(startedAt) || !Number.isFinite(receivedAt) ||
      duration < 0 || duration > 5000) return null;
  return { serverAtReceive: serverTimestamp + duration, receivedAt };
}
export function additionalAuthenticatorServerNow(sample: AdditionalAuthenticatorServerClock | null | undefined, monotonicNow: number): number | null {
  if (!sample || !Number.isFinite(monotonicNow)) return null;
  const elapsed = Math.max(0, monotonicNow - sample.receivedAt);
  if (!Number.isFinite(elapsed) || elapsed > 45_000 || !Number.isFinite(sample.serverAtReceive)) return null;
  return sample.serverAtReceive + elapsed;
}
/** Applies only to the private per-login TOTP query, including batches. */
export function isAdditionalAuthenticatorCodeRequest(url: string): boolean {
  return /(?:\/api\/trpc\/|,)loginData\.getAdditionalAuthenticatorCodeForAdmin(?:,|$)/.test(url.split("?")[0]);
}
