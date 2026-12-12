import { isIP } from "node:net";
import { isH2AdsPublicIpAddress } from "./h2adsProxyValidation";

/** Equivalent IPv6 spellings must have the same permanent key. IPv4-mapped
 * IPv6 in legacy evidence is mapped to the corresponding IPv4 address. */
export function canonicalH2AdsIp(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const ip = value.trim();
  if (!ip || ip.length > 64 || ip.includes("%")) return null;
  if (isIP(ip) === 4) return ip;
  if (isIP(ip) !== 6) return null;
  const canonical = new URL("http://[" + ip + "]").hostname.slice(1, -1);
  if (canonical.startsWith("::ffff:")) {
    const parts = canonical.slice(7).split(":");
    if (parts.length !== 2) return null;
    const [a,b] = parts.map(part => Number.parseInt(part, 16));
    return [a >> 8, a & 255, b >> 8, b & 255].join(".");
  }
  return canonical;
}

export function publicH2AdsIp(value: unknown): string | null {
  const ip = canonicalH2AdsIp(value);
  return ip && isH2AdsPublicIpAddress(ip) ? ip : null;
}

export type H2AdsIpDenial = "invalid_exit_ip" | "ip_exclusivity_conflict" | "ip_origin_conflict" | "route_unavailable";

export function h2AdsIpOwnershipDenied(
  instanceId: number, owner: { ownerInstanceId: number; conflicted: number | boolean } | null,
): boolean {
  return !owner || Number(owner.ownerInstanceId) !== instanceId || Number(owner.conflicted) !== 0;
}

/** Forwarded addresses are a supplementary deny-only signal, never proof
 * of the actual public WAN IP or permission to use an exit. */
export function matchesH2AdsWorkerOrigin(ip: string, candidates: readonly unknown[]): boolean {
  return candidates.some(candidate => publicH2AdsIp(candidate) === ip);
}
