import { describe, expect, it } from "vitest";
import { acceptsH2AdsProxyActivationIp, matchesH2AdsProxyActivationIp, parseH2AdsProxyActivationPolicy, parseH2AdsProxyActivationValidation } from "./h2adsProxyActivation";

describe("H2ADS staged proxy activation", () => {
  it("parses only complete validated route observations", () => {
    expect(parseH2AdsProxyActivationValidation(JSON.stringify({
      ip: "8.8.8.8",
      countryCode: "BR",
      city: "Sao Paulo",
      asn: "AS64500",
      isp: "Example ISP",
      latencyMs: 120,
    }))).toEqual({
      ip: "8.8.8.8",
      countryCode: "BR",
      city: "Sao Paulo",
      asn: "AS64500",
      isp: "Example ISP",
      latencyMs: 120,
    });
    expect(parseH2AdsProxyActivationValidation("{invalid")).toBeNull();
    expect(parseH2AdsProxyActivationValidation({
      ip: "not-an-ip",
      countryCode: null,
      city: null,
      asn: null,
      isp: null,
      latencyMs: 1,
    })).toBeNull();
  });

  it("requires the Worker IP to match the server-validated candidate", () => {
    expect(matchesH2AdsProxyActivationIp("8.8.8.8", "8.8.8.8")).toBe(true);
    expect(matchesH2AdsProxyActivationIp("8.8.8.8", "1.1.1.1")).toBe(false);
    expect(matchesH2AdsProxyActivationIp("8.8.8.8", "203.0.113.9")).toBe(false);
    expect(matchesH2AdsProxyActivationIp("8.8.8.8", "invalid")).toBe(false);
  });

  it("allows rotating activation only for a public IP while fixed activation remains exact", () => {
    expect(acceptsH2AdsProxyActivationIp("fixed", "8.8.8.8", "1.1.1.1")).toBe(false);
    expect(acceptsH2AdsProxyActivationIp("rotating", "8.8.8.8", "1.1.1.1")).toBe(true);
    expect(acceptsH2AdsProxyActivationIp("rotating", "8.8.8.8", "127.0.0.1")).toBe(false);
  });

  it("aceita rotação com IP público diferente e preserva credenciais antigas como fixas", () => {
    const fallback = { proxyMode: "fixed" as const, rotationMinutes: 30 };
    expect(parseH2AdsProxyActivationPolicy({ ip: "8.8.8.8", proxyMode: "rotating", rotationMinutes: 15 }, fallback))
      .toEqual({ proxyMode: "rotating", rotationMinutes: 15 });
    expect(parseH2AdsProxyActivationPolicy({ ip: "8.8.8.8" }, fallback)).toEqual(fallback);
    expect(parseH2AdsProxyActivationPolicy({ proxyMode: "unknown", rotationMinutes: 15 }, fallback)).toBeNull();
    expect(parseH2AdsProxyActivationPolicy({ proxyMode: "rotating", rotationMinutes: 1_441 }, fallback)).toBeNull();
  });
});
