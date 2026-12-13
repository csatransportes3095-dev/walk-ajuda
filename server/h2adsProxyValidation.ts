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
  code:
    | "proxy_authentication"
    | "proxy_timeout"
    | "proxy_unreachable"
    | "proxy_dns"
    | "invalid_route_response"
    | "route_check_failed"
    | "verifier_unavailable";
  message: string;
};

export type H2AdsProxyValidationOptions = {
  signal?: AbortSignal;
  /** Orçamento restante da tentativa, incluindo DNS, TCP e verificadores. */
  timeoutMs?: number;
  /** O TCP confirma apenas alcançabilidade do endpoint; não substitui a validação por proxy. */
  preflightTcp?: boolean;
};

const VERIFIER_UNAVAILABLE_MESSAGE =
  "Os verificadores externos estão indisponíveis; a rota não foi declarada inválida.";

export function classifyH2AdsRouteFailure(error: unknown): H2AdsRouteFailure {
  const source =
    error && typeof error === "object"
      ? (error as {
          code?: unknown;
          category?: unknown;
          stage?: unknown;
          response?: { status?: unknown };
        })
      : {};
  const category = typeof source.category === "string" ? source.category : "";
  const code = typeof source.code === "string" ? source.code : "";
  const stage = typeof source.stage === "string" ? source.stage : "";
  const status =
    typeof source.response?.status === "number" ? source.response.status : 0;

  if (
    category === "proxy_dns_failed" ||
    category === "proxy_dns" ||
    category === "proxy_dns_temporary_failure" ||
    category === "proxy_dns_timeout"
  ) {
    return {
      code: "proxy_dns",
      message: "Não foi possível resolver o endereço do proxy.",
    };
  }
  if (category === "proxy_tcp_timeout" || category === "proxy_timeout") {
    return {
      code: "proxy_timeout",
      message: "A conexão com o proxy excedeu o tempo de espera.",
    };
  }
  if (
    category === "proxy_connection_refused" ||
    category === "proxy_unreachable" ||
    category === "proxy_connect_denied" ||
    category === "proxy_tcp_failed" ||
    category === "socks_failed"
  ) {
    return {
      code: "proxy_unreachable",
      message: "O proxy recusou ou não permitiu a conexão.",
    };
  }
  if (category === "proxy_tls_failed") {
    return {
      code: "proxy_unreachable",
      message: "A conexão TLS com o proxy não foi confirmada.",
    };
  }
  if (category === "proxy_authentication" || category === "proxy_auth_407") {
    return {
      code: "proxy_authentication",
      message:
        "O proxy recusou a autenticação. Atualize a rota desta instância.",
    };
  }
  if (category === "invalid_route_response" || category === "malformed_proxy") {
    return {
      code: "invalid_route_response",
      message: "A rota não devolveu um IP público válido para verificação.",
    };
  }
  if (category === "verifier_unavailable") {
    return {
      code: "verifier_unavailable",
      message: VERIFIER_UNAVAILABLE_MESSAGE,
    };
  }
  if (status === 407)
    return {
      code: "proxy_authentication",
      message:
        "O proxy recusou a autenticação. Atualize a rota desta instância.",
    };
  if (status === 401 || status === 403 || status === 429 || status >= 500) {
    return {
      code: "verifier_unavailable",
      message: VERIFIER_UNAVAILABLE_MESSAGE,
    };
  }
  if (
    stage === "proxy_tcp" &&
    (code === "ETIMEDOUT" || code === "ECONNABORTED")
  ) {
    return {
      code: "proxy_timeout",
      message: "A conexão com o proxy excedeu o tempo de espera.",
    };
  }
  if (stage === "proxy_dns" && (code === "ENOTFOUND" || code === "EAI_AGAIN")) {
    return {
      code: "proxy_dns",
      message: "Não foi possível resolver o endereço do proxy.",
    };
  }
  if (
    stage === "proxy_tcp" &&
    ["ECONNREFUSED", "ECONNRESET", "EHOSTUNREACH", "ENETUNREACH"].includes(code)
  ) {
    return {
      code: "proxy_unreachable",
      message: "O proxy recusou ou não permitiu a conexão.",
    };
  }
  if (
    stage === "proxy" &&
    [
      "ECONNREFUSED",
      "ECONNRESET",
      "EHOSTUNREACH",
      "ENETUNREACH",
      "EPIPE",
    ].includes(code)
  ) {
    return {
      code: "proxy_unreachable",
      message: "O proxy recusou ou não permitiu a conexão.",
    };
  }
  if (stage === "proxy" && (code === "ETIMEDOUT" || code === "ECONNABORTED")) {
    return {
      code: "proxy_timeout",
      message: "A conexão com o proxy excedeu o tempo de espera.",
    };
  }
  if (
    code === "ETIMEDOUT" ||
    code === "ECONNABORTED" ||
    code === "ENOTFOUND" ||
    code === "EAI_AGAIN"
  ) {
    return {
      code: "verifier_unavailable",
      message: VERIFIER_UNAVAILABLE_MESSAGE,
    };
  }
  if (
    error instanceof Error &&
    /não retornou um ip público válido|endereço público elegível|formato de proxy inválido|credencial de proxy protegida/i.test(
      error.message
    )
  ) {
    return {
      code: "invalid_route_response",
      message: "A rota não devolveu um IP público válido para verificação.",
    };
  }
  return {
    code: "verifier_unavailable",
    message: VERIFIER_UNAVAILABLE_MESSAGE,
  };
}

function isPrivateAddress(address: string) {
  const version = net.isIP(address);
  if (version === 4) {
    const [a, b] = address.split(".").map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 0 || b === 168)) ||
      (a === 198 && (b === 18 || b === 19 || b === 51)) ||
      (a === 203 && b === 0)
    );
  }
  if (version !== 6) return true;
  const normalized = address.toLowerCase().split("%")[0];
  const firstHextet = Number.parseInt(normalized.split(":")[0] || "0", 16);
  return (
    normalized.startsWith("::ffff:") ||
    normalized === "::1" ||
    normalized === "::" ||
    normalized.startsWith("fc") ||
    normalized.startsWith("fd") ||
    normalized.startsWith("fe80:") ||
    normalized.startsWith("ff") ||
    normalized.startsWith("2001:db8:") ||
    firstHextet < 0x2000 ||
    firstHextet > 0x3fff
  );
}

export function isH2AdsPublicIpAddress(address: unknown): address is string {
  return (
    typeof address === "string" &&
    net.isIP(address.trim()) !== 0 &&
    !isPrivateAddress(address.trim())
  );
}

function abortError() {
  return Object.assign(new Error("A validação da rota foi interrompida."), {
    code: "ABORT_ERR",
  });
}

async function withAbort<T>(
  promise: Promise<T>,
  signal?: AbortSignal
): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) throw abortError();
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const cleanup = () => signal.removeEventListener("abort", onAbort);
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(abortError());
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      value => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(value);
      },
      error => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(error);
      }
    );
  });
}

export async function resolvePublicProxyAddress(
  host: string,
  options: Pick<H2AdsProxyValidationOptions, "signal"> = {}
) {
  if (net.isIP(host)) {
    if (isPrivateAddress(host)) {
      throw Object.assign(new Error("O endereço da rota não é público."), {
        category: "proxy_dns_failed",
        stage: "proxy_dns",
      });
    }
    return host;
  }
  const lookupAll = dns.lookup as unknown as (
    hostname: string,
    lookupOptions: { all: true; verbatim: true; signal?: AbortSignal }
  ) => Promise<Array<{ address: string; family: number }>>;
  const lookupOptions: { all: true; verbatim: true; signal?: AbortSignal } = {
    all: true,
    verbatim: true,
    ...(options.signal ? { signal: options.signal } : {}),
  };
  const records = await withAbort(
    lookupAll(host, lookupOptions),
    options.signal
  );
  if (
    records.length === 0 ||
    records.some(record => isPrivateAddress(record.address))
  ) {
    throw Object.assign(
      new Error("A rota não possui um endereço público elegível."),
      { category: "proxy_dns_failed", stage: "proxy_dns" }
    );
  }
  return records[0].address;
}

function tcpFailure(error: unknown, fallbackCode: string) {
  const code =
    error &&
    typeof error === "object" &&
    typeof (error as { code?: unknown }).code === "string"
      ? (error as { code: string }).code
      : fallbackCode;
  const category =
    code === "ETIMEDOUT"
      ? "proxy_tcp_timeout"
      : ["ECONNREFUSED", "ECONNRESET", "EHOSTUNREACH", "ENETUNREACH"].includes(
            code
          )
        ? "proxy_unreachable"
        : "verifier_unavailable";
  return Object.assign(error instanceof Error ? error : new Error(category), {
    code,
    category,
    stage: "proxy_tcp",
  });
}

/** Confirma somente que o endpoint aceita TCP; nunca envia credenciais nem tráfego HTTP direto. */
export async function preflightH2AdsProxyTcp(
  address: string,
  port: number,
  options: Pick<H2AdsProxyValidationOptions, "signal" | "timeoutMs"> = {}
): Promise<void> {
  const requestedTimeoutMs = options.timeoutMs ?? 2_000;
  const timeoutMs = Number.isFinite(requestedTimeoutMs)
    ? Math.max(1, Math.min(requestedTimeoutMs, 2_000))
    : 2_000;
  if (options.signal?.aborted) throw tcpFailure(abortError(), "ABORT_ERR");
  await new Promise<void>((resolve, reject) => {
    const socket = net.connect({ host: address, port });
    let settled = false;
    const finish = (error?: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
      socket.destroy();
      if (error) reject(error);
      else resolve();
    };
    const onAbort = () => finish(tcpFailure(abortError(), "ABORT_ERR"));
    const timer = setTimeout(
      () => finish(tcpFailure(new Error("proxy_tcp_timeout"), "ETIMEDOUT")),
      timeoutMs
    );
    socket.once("connect", () => finish());
    socket.once("timeout", () =>
      finish(tcpFailure(new Error("proxy_tcp_timeout"), "ETIMEDOUT"))
    );
    socket.once("error", error => finish(tcpFailure(error, "ECONNRESET")));
    options.signal?.addEventListener("abort", onAbort, { once: true });
    if (options.signal?.aborted) onAbort();
  });
}

function createValidationSignal(options: H2AdsProxyValidationOptions) {
  if (options.timeoutMs === undefined)
    return { signal: options.signal, dispose: () => undefined };
  const controller = new AbortController();
  const onAbort = () => controller.abort(options.signal?.reason);
  if (options.signal?.aborted) onAbort();
  else options.signal?.addEventListener("abort", onAbort, { once: true });
  const timeoutMs = Number.isFinite(options.timeoutMs)
    ? Math.max(1, options.timeoutMs)
    : 1;
  const timer = setTimeout(
    () => controller.abort(new Error("H2ADS route validation timeout")),
    timeoutMs
  );
  return {
    signal: controller.signal,
    dispose: () => {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
    },
  };
}

function sleepWithAbort(ms: number, signal?: AbortSignal) {
  if (!signal || ms <= 0) return Promise.resolve();
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      reject(abortError());
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export async function validateH2AdsProxyRoute(
  proxy: ParsedH2AdsProxy,
  options: H2AdsProxyValidationOptions = {}
): Promise<H2AdsObservedRoute> {
  const validationSignal = createValidationSignal(options);
  const signal = validationSignal.signal;
  try {
    let address: string;
    try {
      address = await resolvePublicProxyAddress(proxy.host, { signal });
    } catch (error) {
      const source =
        error && typeof error === "object"
          ? (error as { code?: unknown; category?: unknown })
          : {};
      if (source.code === "ENOTFOUND" || source.code === "EAI_AGAIN") {
        throw Object.assign(new Error("proxy_dns_failed"), {
          category: "proxy_dns_failed",
          stage: "proxy_dns",
          code: source.code,
        });
      }
      throw error;
    }

    if (options.preflightTcp)
      await preflightH2AdsProxyTcp(address, proxy.port, {
        signal,
        timeoutMs: options.timeoutMs,
      });
    if (signal?.aborted) throw abortError();

    const start = Date.now();
    const requestedTimeoutMs = options.timeoutMs ?? 8_000;
    const timeout = Number.isFinite(requestedTimeoutMs)
      ? Math.max(1, Math.min(requestedTimeoutMs, 8_000))
      : 8_000;
    const request = {
      timeout,
      headers: {
        "User-Agent": "WalkAjuda-H2Ads-RouteCheck/1.0",
        Accept: "application/json",
      },
      validateStatus: (status: number) => status >= 200 && status < 300,
      ...(signal ? { signal } : {}),
    };
    const proxyOptions =
      proxy.protocol === "socks5"
        ? {
            proxy: false as const,
            httpAgent: new SocksProxyAgent(
              `socks5://${encodeURIComponent(proxy.username)}:${encodeURIComponent(proxy.password)}@${address}:${proxy.port}`
            ),
            httpsAgent: new SocksProxyAgent(
              `socks5://${encodeURIComponent(proxy.username)}:${encodeURIComponent(proxy.password)}@${address}:${proxy.port}`
            ),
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
        const response = await axios.get<IpLocationResponse>(
          "https://ipapi.co/json/",
          { ...request, ...proxyOptions }
        );
        return response.data;
      },
      async () => {
        const response = await axios.get<{ ip?: string }>(
          "https://api.ipify.org?format=json",
          { ...request, ...proxyOptions }
        );
        return { ip: response.data.ip };
      },
      async () => {
        const response = await axios.get<{ ip?: string }>(
          "https://api64.ipify.org?format=json",
          { ...request, ...proxyOptions }
        );
        return { ip: response.data.ip };
      },
    ];
    for (const [index, verify] of verifiers.entries()) {
      if (index > 0) await sleepWithAbort(index * 250, signal);
      try {
        const data = await verify();
        if (
          data.error ||
          typeof data.ip !== "string" ||
          data.ip.length > 64 ||
          net.isIP(data.ip) === 0 ||
          isPrivateAddress(data.ip)
        ) {
          continue;
        }
        return {
          ip: data.ip,
          countryCode:
            (data.country_code ?? data.country ?? null)?.toUpperCase() ?? null,
          city: data.city ?? null,
          asn: data.asn ?? null,
          isp: data.org ?? null,
          latencyMs: Date.now() - start,
        };
      } catch (error) {
        const source =
          error && typeof error === "object"
            ? (error as { code?: unknown; stage?: unknown; response?: unknown })
            : {};
        // Axios errors from a SOCKS/HTTP agent often omit the stage. Network
        // transport failures are therefore tagged locally as proxy failures;
        // HTTP verifier statuses remain verifier_unavailable in the classifier.
        const transportError =
          typeof source.code === "string" &&
          [
            "ECONNREFUSED",
            "ECONNRESET",
            "EHOSTUNREACH",
            "ENETUNREACH",
            "EPIPE",
            "ETIMEDOUT",
            "ECONNABORTED",
          ].includes(source.code) &&
          typeof source.stage !== "string"
            ? Object.assign(
                error && typeof error === "object"
                  ? error
                  : new Error("proxy transport failure"),
                { stage: "proxy" }
              )
            : error;
        const failure = classifyH2AdsRouteFailure(transportError);
        if (failure.code !== "verifier_unavailable") {
          throw Object.assign(new Error(failure.message), {
            category: failure.code,
            stage:
              failure.code === "proxy_authentication"
                ? "proxy_authentication"
                : "proxy",
          });
        }
      }
    }
    throw Object.assign(new Error("verifier_unavailable"), {
      category: "verifier_unavailable",
      stage: "verifier",
    });
  } finally {
    validationSignal.dispose();
  }
}

export function getH2AdsRouteMismatches(
  observed: H2AdsObservedRoute,
  expected: { expectedIsp: string | null; expectedAsn: string | null }
) {
  const normalized = (value: string | null) =>
    value?.trim().toLowerCase() ?? "";
  const mismatches: string[] = [];
  if (
    expected.expectedIsp &&
    normalized(observed.isp) !== normalized(expected.expectedIsp)
  )
    mismatches.push("ISP");
  if (
    expected.expectedAsn &&
    normalized(observed.asn) !== normalized(expected.expectedAsn)
  )
    mismatches.push("ASN");
  return mismatches;
}
