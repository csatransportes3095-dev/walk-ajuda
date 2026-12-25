import { describe, expect, it } from "vitest";
import { buildBatchPixRequestLink, buildLegacyPixRequestLink, type BatchPixRequest } from "../shared/commissionBatchPixRequest";

const phone = "11987654321";
const batch: BatchPixRequest = {
  batchId: 1, batchStatus: "liberado", batchTotal: 10000, batchCount: 2,
  batchReferrerPhone: phone,
};

describe("request Pix key for a released commission batch", () => {
  it.each([[1,5000,"R$ 50,00"], [2,10000,"R$ 100,00"], [3,17550,"R$ 175,50"]])(
    "prefills a single consolidated WhatsApp draft for %i indications",
    (count,total,expected) => {
      const href = buildBatchPixRequestLink({...batch, batchCount:count, batchTotal:total}, "+55 (11) 98765-4321", "Indicador Teste");
      expect(href).not.toBeNull();
      const url = new URL(href!);
      expect(url.origin).toBe("https://wa.me");
      expect(url.pathname).toBe("/5511987654321");
      expect(Array.from(url.searchParams.keys())).toEqual(["text"]);
      const text = url.searchParams.get("text")!;
      expect(text).toContain("Lote #1");
      expect(text).toContain(count === 1 ? "1 indicação" : count + " indicações");
      expect(text).toContain("Valor total da comissão:* " + expected);
      expect(text).toContain("Olá, Indicador Teste!");
      expect(text).toContain("envie sua *chave Pix*");
      expect(text).not.toContain("Pagamento confirmado");
    },
  );
  it("does not offer a key request for paid or non-released batches", () => {
    for (const status of ["paga","a_liberar","cancelada",null])
      expect(buildBatchPixRequestLink({...batch,batchStatus:status},phone,"Teste")).toBeNull();
  });
  it("uses the stored beneficiary and rejects inconsistent or missing ownership", () => {
    expect(buildBatchPixRequestLink(batch,"11911112222","Outro")).toBeNull();
    expect(buildBatchPixRequestLink({...batch,batchReferrerPhone:null},phone,"Teste")).toBeNull();
    expect(buildBatchPixRequestLink({...batch,batchReferrerPhone:"123"},phone,"Teste")).toBeNull();
    expect(buildBatchPixRequestLink(batch,null,"Teste")).toBeNull();
    expect(new URL(buildBatchPixRequestLink({...batch,batchReferrerPhone:"5511987654321"},phone,"Teste")!).pathname).toBe("/5511987654321");
  });
  it("does not construct a message from incomplete or invalid financial data", () => {
    for (const changes of [
      {batchId:null},{batchId:0},{batchTotal:null},{batchTotal:0},{batchTotal:-1},
      {batchTotal:50.5},{batchCount:null},{batchCount:0},{batchCount:2.5}
    ]) expect(buildBatchPixRequestLink({...batch,...changes},phone,"Teste")).toBeNull();
  });
  it("uses the same Pix request for a single previous release without inventing a batch ID",()=>{
    const href=buildLegacyPixRequestLink(phone,"+55 (11) 98765-4321","Teste",5000,1);
    expect(href).not.toBeNull();
    const url=new URL(href!);
    expect(url.pathname).toBe("/5511987654321");
    const message=url.searchParams.get("text")!;
    expect(message).toContain("1 indicação");
    expect(message).toContain("R$ 50,00");
    expect(message).not.toContain("Lote #");
    expect(buildLegacyPixRequestLink(phone,"11911112222","Outro",5000,1)).toBeNull();
  });
});
