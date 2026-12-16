import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { manualVipExpiry, VIP_UNLIMITED_MS } from "../shared/vipManualPayment";

describe("manual VIP receipt policy", () => {
  it("activates after review and preserves the remaining period when renewing", () => {
    const now = Date.UTC(2026, 11, 16);
    expect(manualVipExpiry(null, 30, now)).toEqual({ action:"activate", startsAtMs:now, expiresAtMs:now+30*86400000 });
    expect(manualVipExpiry({ status:"active", startsAtMs:now-5*86400000, expiresAtMs:now+25*86400000 },30,now).expiresAtMs).toBe(now+55*86400000);
    expect(manualVipExpiry({status:"expired", startsAtMs:1, expiresAtMs:2},15,now).expiresAtMs).toBe(now+15*86400000);
    expect(() => manualVipExpiry({status:"active",startsAtMs:1,expiresAtMs:VIP_UNLIMITED_MS},30,now)).toThrow();
  });
  it("keeps the VIP payment and receipt review separate from automated product payments", () => {
    const service=readFileSync("server/vipManualPayments.ts","utf8");
    expect(service).toContain("getActivePixAccount()");
    expect(service).not.toMatch(/validra|webhook|createCharge|storagePut|r2PutObject/i);
    const submit=service.slice(service.indexOf("submit: publicProcedure"),service.indexOf("adminList: adminProcedure"));
    expect(submit).toContain("requireCustomerSession");
    expect(submit).toContain("'pending'");
    expect(submit).not.toMatch(/INSERT INTO vipMemberships|UPDATE vipMemberships/);
    expect(service).toContain("review: adminProcedure");
    expect(service).toContain("adminProof: adminProcedure");
    expect(service).toContain("uq_vip_pending_customer");
    expect(service).toContain("uq_vip_receipt_hash");
    expect(service).toContain("FOR UPDATE");
  });
  it("shows explicit receipt submission and manual approval", () => {
    const page=readFileSync("client/src/components/VipManualReceipt.tsx","utf8");
    const adm=readFileSync("client/src/components/AdminVipManualReceipts.tsx","utf8");
    expect(page).toContain("Enviar comprovante");
    expect(page).toContain("Comprovante em análise");
    expect(adm).toContain("Aprovar e liberar VIP");
    expect(adm).toContain("Conferi o comprovante");
    expect(adm).toContain("Recusar comprovante");
  });
});
