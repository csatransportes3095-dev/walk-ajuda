import { vipActiveNoticeHref } from "../shared/vipActiveNotice";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { showVipReceiptOnPurchase, manualVipExpiry, vipRenewalWindow, vipSubscriptionSnapshot, effectiveVipCustomer, VIP_RENEWAL_WINDOW_MS, VIP_UNLIMITED_MS } from "../shared/vipManualPayment";

describe("manual VIP receipt policy", () => {
  it("activates after review and preserves the remaining period when renewing", () => {
    const now = Date.UTC(2026, 11, 16);
    expect(manualVipExpiry(null, 30, now)).toEqual({ action:"activate", startsAtMs:now, expiresAtMs:now+30*86400000 });
    expect(manualVipExpiry({ status:"active", startsAtMs:now-5*86400000, expiresAtMs:now+25*86400000 },30,now).expiresAtMs).toBe(now+55*86400000);
    expect(manualVipExpiry({status:"expired", startsAtMs:1, expiresAtMs:2},15,now).expiresAtMs).toBe(now+15*86400000);
    expect(() => manualVipExpiry({status:"active",startsAtMs:1,expiresAtMs:VIP_UNLIMITED_MS},30,now)).toThrow();
  });
  it("opens renewal at exactly 72 hours and blocks unlimited membership", () => {
    const now=Date.UTC(2026,11,16,12);
    const active=(remaining:number)=>({status:"active",expiresAtMs:now+remaining});
    expect(vipRenewalWindow(active(VIP_RENEWAL_WINDOW_MS+1),now)).toEqual({allowed:false,reason:"early",opensAtMs:now+1});
    expect(vipRenewalWindow(active(VIP_RENEWAL_WINDOW_MS),now).allowed).toBe(true);
    expect(vipRenewalWindow(active(1),now).allowed).toBe(true);
    expect(vipRenewalWindow(active(0),now).allowed).toBe(true);
    expect(vipRenewalWindow({status:"expired",expiresAtMs:now-1},now).allowed).toBe(true);
    expect(vipRenewalWindow({status:"cancelled",expiresAtMs:now+30*86400000},now).allowed).toBe(true);
    expect(vipRenewalWindow(null,now).allowed).toBe(true);
    expect(vipRenewalWindow({status:"active",expiresAtMs:VIP_UNLIMITED_MS},now).reason).toBe("unlimited");
    expect(vipRenewalWindow({status:"active",expiresAtMs:NaN},now).allowed).toBe(false);
  });
  it("never restores a cancelled or expired subscription from cached VIP flags or past expiry", () => {
    const now=Date.UTC(2026,11,16,12);
    const cancelled=vipSubscriptionSnapshot({status:"cancelled",expiresAtMs:now+30*86400000},now);
    expect(cancelled).toEqual({status:"cancelled",active:false,expiresAtMs:null,unlimited:false});
    expect(effectiveVipCustomer(cancelled,true,true)).toBe(false);
    expect(effectiveVipCustomer(vipSubscriptionSnapshot({status:"active",expiresAtMs:now-1},now),true,true)).toBe(false);
    expect(effectiveVipCustomer(vipSubscriptionSnapshot(null,now),false,true)).toBe(true);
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
    expect(page).toContain('renewal?.allowed === true');
    expect(page).toContain('{showPayment && quote &&');
    expect(page).toContain('{showPayment && paymentContent}');
    expect(page).toContain('vip-renewal-locked');
    expect(page).not.toContain('Comprovante anterior aprovado — histórico');
    expect(page).toContain('window.setInterval(onFocus, 30000)');
    expect(readFileSync("client/src/pages/VipPage.tsx","utf8")).toContain("VIP sem assinatura");
    expect(adm).toContain('open(row.id, "view")');
    expect(adm).toContain('open(row.id, "download")');
    expect(adm).toContain('Visualizar comprovante');
    expect(adm).toContain('<img src={url}');
    expect(adm).toContain('<iframe src={url}');
    expect(adm).toContain('return () => URL.revokeObjectURL(objectUrl)');
    const viewBranch=adm.slice(adm.indexOf('if (mode === "view")'),adm.indexOf('} else {',adm.indexOf('if (mode === "view")')));
    expect(viewBranch).toContain("setPreview");
    expect(viewBranch).not.toContain(".click()");
    expect(adm).toContain("adminProof.useMutation");
  });
});

it("uses simple indexed queries for the authenticated snapshot and hides SQL errors", () => {
 const service=readFileSync("server/vipManualPayments.ts","utf8");
 const state=service.slice(service.indexOf("  state: publicProcedure"),service.indexOf("  submit: publicProcedure"));
 expect(state).not.toContain("SELECT MAX");
 expect(state).toContain("ORDER BY id DESC LIMIT 1");
 expect(state).toContain('isolationLevel: "repeatable read"');
 expect(state).toContain('throw fail("SERVICE_UNAVAILABLE"');
 const ui=readFileSync("client/src/components/VipManualReceipt.tsx","utf8");
 expect(ui).not.toContain("setError(e?.message");
});

it("keeps approved history out of the purchase screen and confirms attachment separately from submission", () => {
 expect(showVipReceiptOnPurchase("approved")).toBe(false);
 expect(showVipReceiptOnPurchase("pending")).toBe(true);
 expect(showVipReceiptOnPurchase("rejected")).toBe(true);
 const ui=readFileSync("client/src/components/VipManualReceipt.tsx","utf8");
 expect(ui).toContain("showVipReceiptOnPurchase(receipt.status)");
 expect(ui).toContain("Comprovante carregado com sucesso!");
 expect(ui).toContain("Comprovante enviado com sucesso!");
 expect(ui).toContain("border-emerald-400 bg-emerald-500/10");
 expect(ui).not.toContain("Validade registrada na aprovação");
 expect(readFileSync("client/src/pages/VipPage.tsx","utf8")).not.toContain("Sua assinatura foi cancelada pelo ADM.");
});

it("refreshes eligibility after conflict without treating old approved receipts as new submissions", () => {
 const service=readFileSync("server/vipManualPayments.ts","utf8");
 const ui=readFileSync("client/src/components/VipManualReceipt.tsx","utf8");
 expect(service).toContain('same.status === "pending"');
 expect(ui).toContain("if (saved || conflict) void refreshRef.current(conflict)");
 expect(ui).toContain("if (!preserveError) setError");
 expect(ui).toContain("safeMessages.includes");
});

it("offers a manual WhatsApp notice only for active VIP with valid phone and validity", () => {
 const now=Date.UTC(2026,11,16);
 const c={active:true,phone:"(11) 99999-0001",name:"Cliente teste",expiresAtMs:now+30*86400000};
 const href=vipActiveNoticeHref(c,now)!;
 expect(href).toContain("https://wa.me/5511999990001?text=");
 expect(decodeURIComponent(href)).toContain("Seu H2 VIP está ativo");
 expect(vipActiveNoticeHref({...c,active:false},now)).toBeNull();
 expect(vipActiveNoticeHref({...c,expiresAtMs:now},now)).toBeNull();
 expect(vipActiveNoticeHref({...c,phone:"123"},now)).toBeNull();
 expect(decodeURIComponent(vipActiveNoticeHref({...c,unlimited:true},now)!)).toContain("Sem vencimento");
 expect(readFileSync("client/src/pages/AdminVip.tsx","utf8")).toContain("Avisar cliente — VIP ativo");
});
