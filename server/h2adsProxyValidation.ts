import dns from "node:dns/promises";
import net from "node:net";
import axios from "axios";
import { SocksProxyAgent } from "socks-proxy-agent";
import type { ParsedH2AdsProxy } from "./h2adsProxySecurity";

type IpLocationResponse = {
  ip?: string;
  country_code?: string;
  country?: string;
  city?: string;
  asn?: string;
  org?: string;
  error?: boolean;
};

export type H2AdsObservedRoute = {
  ip: string | null;
  countryCode: string | null;
  city: string | null;
  asn: string | null;
  isp: string | null;
  latencyMs: number;
};

export type H2AdsRouteFailure = {
  code: "proxy_authentication" | "proxy_timeout" | "proxy_unreachable" | "proxy_dns" | "invalid_route_response" | "route_check_failed" | "verifier_unavailable";
  message: string;
};

export function classifyH2AdsRouteFailure(error: unknown): H2AdsRouteFailure {
  const source = error && typeof error === "object" ? error as { code?: unknown; category?: unknown; stage?: unknown; response?: { status?: unknown } } : {};
  const category = typeof source.category === "string" ? source.category : "";
  const code = typeof source.code === "string" ? source.code : "";
  const status = typeof source.response?.status === "number" ? source.response.status : 0;
  if (category === "proxy_dns_failed") return { code: "proxy_dns", message: "Não foi possível resolver o endereço do proxy." };
  if (category === "proxy_tcp_timeout") return { code: "proxy_timeout", message: "A conexão com o proxy excedeu o tempo de espera." };
  if (category === "proxy_connection_refused" || category === "proxy_unreachable") return { code: "proxy_unreachable", message: "O proxy recusou ou não permitiu a conexão." };
  if (category === "proxy_tls_failed") return { code: "proxy_unreachable", message: "A conexão TLS com o proxy não foi confirmada." };
  if (category === "verifier_unavailable") return { code: "verifier_unavailable", message: "Os verificadores externos estão indisponíveis; a rota não foi declarada inválida." };
  if (status === 407) return { code: "proxy_authentication", message: "O proxy recusou a autenticação. Atualize a rota desta instância." };
  if (status === 401 || status === 403 || status === 429 || status >= 500) return { code: "verifier_unavailable", message: "Os verificadores externos estão indisponíveis; a rota não foi declarada inválida." };
  if (source.stage === "proxy_tcp" && (code === "ETIMEDOUT" || code === "ECONNABORTED")) return { code: "proxy_timeout", message: "A conexão com o proxy excedeu o tempo de espera." };
  if (source.stage === "proxy_dns" && (code === "ENOTFOUND" || code === "EAI_AGAIN")) return { code: "proxy_dns", message: "Não foi possível resolver o endereço do proxy." };
  if (source.stage === "proxy_tcp" && ["ECONNREFUSED", "ECONNRESET", "EHOSTUNREACH", "ENETUNREACH"].includes(code)) return { code: "proxy_unreachable", message: "O proxy recusou ou não permitiu a conexão." };
  if (code === "ETIMEDOUT" || code === "ECONNABORTED" || code === "ENOTFOUND" || code === "EAI_AGAIN") return { code: "verifier_unavailable", message: "Os verificadores externos estão indisponíveis; a rota não foi declarada inválida." };
  if (error instanceof Error && /não retornou um ip público válido|endereço público elegível/i.test(error.message)) return { code: "invalid_route_response", message: "A rota não devolveu um IP público válido para verificação." };
  return { code: "verifier_unavailable", message: "Os verificadores externos estão indisponíveis; a rota não foi declarada inválida." };
}

function isPrivateAddress(address: string) {
  const version = net.isIP(address);
  if (version === 4) {
    const [a, b] = address.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 0 || b === 168)) || (a === 198 && (b === 18 || b === 19 || b === 51)) || (a === 203 && b === 0);
  }
  if (version !== 6) return true;
  const normalized = address.toLowerCase().split("%")[0];
  const firstHextet = Number.parseInt(normalized.split(":")[0] || "0", 16);
  return normalized.startsWith("::ffff:") || normalized === "::1" || normalized === "::" ||
    normalized.startsWith("fc") || normalized.startsWith("fd") || normalized.startsWith("fe80:") ||
    normalized.startsWith("ff") || normalized.startsWith("2001:db8:") ||
    firstHextet < 0x2000 || firstHextet > 0x3fff;
}

export function isH2AdsPublicIpAddress(address: unknown): address is string {
  return typeof address === "string" && net.isIP(address.trim()) !== 0 && !isPrivateAddress(address.trim());
}

export async function resolvePublicProxyAddress(host: string) {
  if (net.isIP(host)) {
    if (isPrivateAddress(host)) throw new Error("O endereço da rota não é público.");
    return host;
  }
  const records = await dns.lookup(host, { all: true, verbatim: true });
  if (records.length === 0 || records.some(record => isPrivateAddress(record.address))) throw new Error("A rota não possui um endereço público elegível.");
  return records[0].address;
}

export async function validateH2AdsProxyRoute(proxy: ParsedH2AdsProxy): Promise<H2AdsObservedRoute> {
  let address: string;
  try {
    address = await resolvePublicProxyAddress(proxy.host);
  } catch (error) {
    const source = error && typeof error === "object" ? error as { code?: unknown } : {};
    if (source.code === "ENOTFOUND" || source.code === "EAI_AGAIN") {
      throw Object.assign(new Error("proxy_dns_failed"), { category: "proxy_dns_failed", stage: "proxy_dns" });
    }
    throw error;
  }
  const start = Date.now();
  const request = {
    timeout: 8_000,
    headers: { "User-Agent": "WalkAjuda-H2Ads-RouteCheck/1.0", Accept: "application/json" },
    validateStatus: (status: number) => status >= 200 && status < 300,
  };
  const proxyOptions = proxy.protocol === "socks5"
    ? {
      proxy: false as const,
      httpAgent: new SocksProxyAgent(`socks5://${encodeURIComponent(proxy.username)}:${encodeURIComponent(proxy.password)}@${address}:${proxy.port}`),
      httpsAgent: new SocksProxyAgent(`socks5://${encodeURIComponent(proxy.username)}:${encodeURIComponent(proxy.password)}@${address}:${proxy.port}`),
    }
    : {
      proxy: {
        protocol: proxy.protocol,
        host: address,
        port: proxy.port,
        auth: { username: proxy.username, password: proxy.password },
      },
    };
  const verifiers: Array<() => Promise<IpLocationResponse>> = [
    async () => {
      const response = await axios.get<IpLocationResponse>("https://ipapi.co/json/", { ...request, ...proxyOptions });
      return response.data;
    },
    async () => {
      const response = await axios.get<{ ip?: string }>("https://api.ipify.org?format=json", { ...request, ...proxyOptions });
      return { ip: response.data.ip };
    },
    async () => {
      const response = await axios.get<{ ip?: string }>("https://api64.ipify.org?format=json", { ...request, ...proxyOptions });
      return { ip: response.data.ip };
    },
  ];
  let lastVerifierError: unknown;
  for (const [index, verify] of verifiers.entries()) {
    if (index > 0) await new Promise(resolve => setTimeout(resolve, index * 250));
    try {
      const data = await verify();
      if (data.error || typeof data.ip !== "string" || data.ip.length > 64 || net.isIP(data.ip) === 0 || isPrivateAddress(data.ip)) {
        lastVerifierError = Object.assign(new Error("verifier_unavailable"), { category: "verifier_unavailable" });
        continue;
      }
      return {
        ip: data.ip,
        countryCode: (data.country_code ?? data.country ?? null)?.toUpperCase() ?? null,
        city: data.city ?? null,
        asn: data.asn ?? null,
        isp: data.org ?? null,
        latencyMs: Date.now() - start,
      };
    } catch (error) {
      const failure = classifyH2AdsRouteFailure(error);
      if (failure.code !== "verifier_unavailable") {
        throw Object.assign(error instanceof Error ? error : new Error(failure.message), {
          category: failure.code,
          stage: "proxy",
        });
      }
      lastVerifierError = error;
    }
  }
  throw Object.assign(new Error("verifier_unavailable"), {
    category: "verifier_unavailable",
    stage: "verifier",
    cause: lastVerifierError,
  });
}

export function getH2AdsRouteMismatches(observed: H2AdsObservedRoute, expected: { expectedIsp: string | null; expectedAsn: string | null }) {
  const normalized = (value: string | null) => value?.trim().toLowerCase() ?? "";
  const mismatches: string[] = [];
  if (expected.expectedIsp && normalized(observed.isp) !== normalized(expected.expectedIsp)) mismatches.push("ISP");
  if (expected.expectedAsn && normalized(observed.asn) !== normalized(expected.expectedAsn)) mismatches.push("ASN");
  return mismatches;
}
