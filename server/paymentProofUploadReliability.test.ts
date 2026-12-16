import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { uploadOrderFileReliably } from "../client/src/lib/reliableOrderUpload";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const home = fs.readFileSync(path.resolve(root, "client/src/pages/Home.tsx"), "utf8");
const bot = fs.readFileSync(path.resolve(root, "client/src/components/ColombiaBot.tsx"), "utf8");
const uploadRoute = fs.readFileSync(path.resolve(root, "server/uploadRoute.ts"), "utf8");
const reliable = fs.readFileSync(path.resolve(root, "client/src/lib/reliableOrderUpload.ts"), "utf8");

describe("confiabilidade do envio de comprovante", () => {
  it("não libera finalizar apenas pela prévia local", () => {
    // Manual checkout requires server-confirmed proof; automatic checkout has its own guard.
    expect(home).toContain("disabled={checkoutBlocked || pilotChecking || (!usingValidraCheckout && !restoredFileUrls.paymentProof) || isSubmitting}");
    expect(home).toContain("if (!usingValidraCheckout && !restoredFileUrls.paymentProof) {");
    expect(home).toContain("if (!usingValidraCheckout && !paymentProofUploadedUrl) throw new Error('PROOF_NOT_UPLOADED');");
    expect(bot).toContain("if (!finalBasePrice.trim() || parseBrazilMoney(finalBasePrice) <= 0 || !flowState.current.pixProofUrl) {");
  });

  it("não inicia um segundo upload do comprovante no momento de finalizar", () => {
    expect(home).toContain("const paymentProofUploadedUrl = restoredFileUrls.paymentProof;");
    expect(home).not.toContain("uploadFileToServer(await prepareForUpload(paymentProof), 'comprovante-pix'");
  });

  it("mantém o arquivo selecionado e oferece reenvio depois de falha", () => {
    expect(home).toContain("setPaymentProofUploadState('failed');");
    expect(home).toContain("TENTAR ENVIAR NOVAMENTE");
  });

  it("padroniza o limite de 15 MB entre vitrine, Bot e servidor", () => {
    expect(home).toContain("file.size > 15 * 1024 * 1024");
    expect(bot).toContain("file.size > 15 * 1024 * 1024");
    expect(uploadRoute).toContain("buffer.length > 15 * 1024 * 1024");
  });

  it("repete somente falhas temporárias e protege também o Bot", () => {
    // Both clients already delegate to this helper. Do not inspect dead legacy comments.
    expect(home).toContain("const result = await uploadOrderFileReliably(file, label);");
    expect(bot).toContain("const uploaded = await uploadOrderFileReliably(file, 'comprovante-pix');");
    expect(bot).toContain("if (!uploaded.ok) {");
    expect(bot).toContain("flowState.current.pixProofUrl = uploaded.url;");
    expect(reliable).toContain("const timeout = window.setTimeout(() => controller.abort(), 120_000);");
    expect(reliable).toContain("for (let attempt = 1; attempt <= 4; attempt += 1)");
    expect(reliable).toContain("const transient = response.status === 408 || response.status === 429 || response.status >= 500;");
    expect(reliable).toContain("if (response.ok && body.fileUrl && body.fileKey) {");
    expect(reliable).toContain('"x-customer-session": token');
  });
});

 
// Exercise the existing shared uploader with simulated transport, never real storage.
describe("shared order receipt upload retry behavior", () => {
  const file = () => new File(["%PDF-1.4\n%%EOF"], "proof.pdf", { type: "application/pdf" });
  const response = (status: number, json: object = {}) => new Response(JSON.stringify(json), { status, headers: { "Content-Type": "application/json" } });
  let transport: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    transport = vi.fn();
    vi.stubGlobal("fetch", transport);
    vi.stubGlobal("navigator", { onLine: true });
    vi.stubGlobal("localStorage", { getItem: (key: string) => key === "cp_token" ? "isolated-test-token" : null });
    vi.stubGlobal("window", { setTimeout, clearTimeout, dispatchEvent: vi.fn() });
    vi.stubGlobal("FileReader", class {
      result = "";
      onload?: () => void;
      readAsDataURL() {
        this.result = "data:application/pdf;base64,JVBERi0xLjQKJSVFT0Y=";
        this.onload?.();
      }
    });
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it("retries transient HTTP failures and succeeds only after storage acknowledgement", async () => {
    transport.mockResolvedValueOnce(response(503)).mockResolvedValueOnce(response(429))
      .mockResolvedValueOnce(response(408)).mockResolvedValueOnce(response(200, {fileUrl:"https://fixture.invalid/proof",fileKey:"fixture/proof",mimeType:"application/pdf"}));
    const pending = uploadOrderFileReliably(file(), "comprovante-pix");
    await vi.runAllTimersAsync();
    const result = await pending;
    expect(result).toMatchObject({ok:true,fileKey:"fixture/proof"});
    expect(transport).toHaveBeenCalledTimes(4);
    expect(transport.mock.calls[0][1].headers["x-customer-session"]).toBe("isolated-test-token");
  });

  it("does not retry authorization or file errors", async () => {
    for (const [status, kind] of [[401,"session"],[403,"permission"],[413,"file"]] as const) {
      transport.mockReset().mockResolvedValueOnce(response(status, {error:"fixture"}));
      const pending = uploadOrderFileReliably(file(), "comprovante-pix");
      await vi.runAllTimersAsync();
      expect(await pending).toMatchObject({ok:false,kind});
      expect(transport).toHaveBeenCalledTimes(1);
    }
  });

  it("does not report success without a confirmed server file key and stops after four network attempts", async () => {
    transport.mockResolvedValueOnce(response(200,{fileUrl:"https://fixture.invalid/proof"}));
    const partial = uploadOrderFileReliably(file(), "comprovante-pix");
    await vi.runAllTimersAsync();
    expect(await partial).toMatchObject({ok:false});
    expect(transport).toHaveBeenCalledTimes(1);
    transport.mockReset().mockRejectedValue(new Error("offline fixture"));
    const pending = uploadOrderFileReliably(file(), "comprovante-pix");
    await vi.runAllTimersAsync();
    expect(await pending).toMatchObject({ok:false,kind:"network"});
    expect(transport).toHaveBeenCalledTimes(4);
  });
});
