import { createCipheriv } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { decryptH2AdsProxy, encryptH2AdsProxy, isH2AdsProxyEncryptionReady, parseH2AdsProxyInput, proxyCredentialSummary } from "./h2adsProxySecurity";
import { getH2AdsRouteMismatches, resolvePublicProxyAddress } from "./h2adsProxyValidation";

describe("segurança da configuração de proxy H2 Ads", () => {
  beforeEach(() => {
    process.env.H2ADS_PROXY_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  });

  it("informa somente se a chave de cifra está pronta, sem devolver seu valor", () => {
    expect(isH2AdsProxyEncryptionReady()).toBe(true);
    delete process.env.H2ADS_PROXY_ENCRYPTION_KEY;
    expect(isH2AdsProxyEncryptionReady()).toBe(false);
  });

  it("aceita uma chave aleatória longa gerada pelo Render e deriva uma chave AES de 32 bytes", () => {
    process.env.H2ADS_PROXY_ENCRYPTION_KEY = "render_generated_random_value_for_h2ads_123456789";
    const parsed = parseH2AdsProxyInput("edge.example:3128:user_test:pass_test");
    expect(isH2AdsProxyEncryptionReady()).toBe(true);
    expect(decryptH2AdsProxy(encryptH2AdsProxy(parsed))).toEqual({ ...parsed, rotationMinutes: null, proxyMode: "fixed" });
  });

  it("cifra credencial e tempo de rotação sem devolver senha no painel", () => {
    const input = ["edge.example", "3128", "user_test", "pass_test"].join(":");
    const parsed = parseH2AdsProxyInput(input, "socks5");
    const encrypted = encryptH2AdsProxy(parsed, 30);
    expect(encrypted).not.toContain(input);
    expect(encrypted).not.toContain(parsed.password);
    expect(decryptH2AdsProxy(encrypted)).toEqual({ ...parsed, rotationMinutes: 30, proxyMode: "fixed" });
    expect(decryptH2AdsProxy(encryptH2AdsProxy(parsed, 30, "rotating"))).toEqual({ ...parsed, rotationMinutes: 30, proxyMode: "rotating" });
    expect(proxyCredentialSummary()).toBe("Credencial protegida");
  });

  it("rejeita rotação fora do limite e interpreta credenciais antigas como fixas", () => {
    const parsed = parseH2AdsProxyInput("edge.example:3128:user_test:pass_test");
    expect(() => encryptH2AdsProxy(parsed, 0)).toThrow("tempo de rotação");
    expect(() => encryptH2AdsProxy(parsed, 1_441)).toThrow("tempo de rotação");
    const iv = Buffer.alloc(12, 1);
    const cipher = createCipheriv("aes-256-gcm", Buffer.alloc(32, 7), iv);
    const content = Buffer.from(JSON.stringify({ ...parsed, rotationMinutes: 30 }), "utf8");
    const encryptedContent = Buffer.concat([cipher.update(content), cipher.final()]);
    const legacyPayload = ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), encryptedContent.toString("base64")].join(".");
    expect(decryptH2AdsProxy(legacyPayload)).toEqual({ ...parsed, rotationMinutes: 30, proxyMode: "fixed" });
  });

  it("rejeita formato inválido e destinos de rede local", async () => {
    expect(() => parseH2AdsProxyInput("invalid")).toThrow("Formato de proxy inválido");
    await expect(resolvePublicProxyAddress("127.0.0.1")).rejects.toThrow("não é público");
  });

  it("ignora país administrativo e identifica apenas divergências de ISP e ASN", () => {
    const mismatches = getH2AdsRouteMismatches(
      { ip: "198.51.100.10", countryCode: "US", city: "Test City", asn: "AS64500", isp: "Test ISP", latencyMs: 120 },
      { expectedIsp: "Other ISP", expectedAsn: "AS64501" },
    );
    expect(mismatches).toEqual(["ISP", "ASN"]);
  });
});
