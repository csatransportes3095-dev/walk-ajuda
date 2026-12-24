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
