import {describe,it,expect} from "vitest";
import fs from "node:fs";
import path from "node:path";
import {canCopyLoanPix,loanPixCanStart,loanPixCanResume,loanPixCanAutoRecover,loanPixRemainingSeconds,loanPixStatusText,loanPixResumeTarget,type LoanPixResumeTarget,type LoanPixViewCharge,type LoanPixViewStatus} from "../../client/src/lib/loanPixView";
const charge:LoanPixViewCharge={externalId:"loan_example",purpose:"full",status:"pending",amountCents:12500,pixCopyPaste:"mock-code",
  expiresAt:"2026-12-04T22:05:00Z",serverNow:"2026-12-04T22:00:00Z"};
const status:LoanPixViewStatus={mode:"automatic",serverNow:charge.serverNow,installmentStatus:"pendente",settled:false,
  quotes:{full:null,interest:null},canResume:true,attempt:{externalId:charge.externalId,purpose:"full",state:"pending",amountCents:12500,active:true}};
describe("loan PIX customer view",()=>{
  it("uses server validity and monotonic elapsed time",()=>{
    expect(loanPixRemainingSeconds(charge.expiresAt,charge.serverNow,0)).toBe(300);
    expect(loanPixRemainingSeconds(charge.expiresAt,charge.serverNow,299001)).toBe(0);
    expect(loanPixRemainingSeconds(charge.expiresAt,charge.serverNow,400000)).toBe(0);
    expect(loanPixRemainingSeconds("bad",charge.serverNow,0)).toBe(0);
  });
  it("only displays an active matching unexpired bank charge",()=>{
    expect(canCopyLoanPix(charge,status,200,false)).toBe(true);
    expect(canCopyLoanPix(charge,status,0,false)).toBe(false);
    expect(canCopyLoanPix(charge,status,200,true)).toBe(false);
    expect(canCopyLoanPix(charge,{...status,mode:"manual"},200,false)).toBe(false);
    expect(canCopyLoanPix(charge,{...status,canResume:false},200,false)).toBe(false);
    expect(canCopyLoanPix(charge,{...status,settled:true},200,false)).toBe(false);
    expect(canCopyLoanPix(charge,{...status,attempt:{...status.attempt!,externalId:"different"}},200,false)).toBe(false);
    expect(canCopyLoanPix(charge,{...status,attempt:{...status.attempt!,amountCents:999}},200,false)).toBe(false);
    for(const state of ["review","released","settled","awaiting_settlement"] as const)
      expect(canCopyLoanPix(charge,{...status,attempt:{...status.attempt!,state}},200,false)).toBe(false);
  });
  it("never offers another charge while one is active",()=>{
    expect(loanPixCanStart({...status,quotes:{full:12500,interest:2500}},"full")).toBe(false);
    expect(loanPixCanResume(status)).toBe(true);
    expect(loanPixCanResume({...status,mode:"manual"})).toBe(false);
    expect(loanPixCanResume({...status,canResume:false})).toBe(false);
    const released={...status,attempt:{...status.attempt!,state:"released" as const,active:false},quotes:{full:12500,interest:null}};
    expect(loanPixCanStart(released,"full")).toBe(true);
    expect(loanPixCanStart(released,"interest")).toBe(false);
  });
  it("automatically reads only posted, still-payable PIX and never starts a new one",()=>{
    expect(loanPixCanAutoRecover(status)).toBe(true);
    expect(loanPixCanAutoRecover({...status,attempt:{...status.attempt!,state:"posting"}})).toBe(true);
    for(const state of ["reserved","released","review","settled","awaiting_settlement"] as const)
      expect(loanPixCanAutoRecover({...status,attempt:{...status.attempt!,state}})).toBe(false);
    expect(loanPixCanAutoRecover({...status,canResume:false})).toBe(false);
    expect(loanPixCanAutoRecover({...status,mode:"manual"})).toBe(false);
    expect(loanPixCanStart({...status,attempt:null,quotes:{full:12500,interest:null},quoteWindowBlocked:{full:true,interest:false}},"full")).toBe(false);
  });
  it("distinguishes bank confirmation, manual settlement and review",()=>{
    expect(loanPixStatusText({...status,settled:true,attempt:{...status.attempt!,state:"settled",active:false}})).toContain("confirmado pelo banco");
    expect(loanPixStatusText({...status,settled:true,attempt:null})).toBe("Pagamento registrado");
    expect(loanPixStatusText({...status,settled:true,attempt:{...status.attempt!,state:"review"}})).toContain("análise");
  });
  it("auto opens exactly one existing payable candidate and never guesses among several",()=>{
    const target:LoanPixResumeTarget={id:1,number:3,loanId:7,amountCents:8400,purpose:"full",state:"pending"};
    expect(loanPixResumeTarget([target])).toEqual(target);
    expect(loanPixResumeTarget([{...target,id:0}])).toBeNull();
    expect(loanPixResumeTarget([])).toBeNull();
    expect(loanPixResumeTarget([target,{...target,id:2}])).toBeNull();
  });
  it("polls without posting a charge and binds recovery to the original attempt",()=>{
    const root=path.resolve(import.meta.dirname,"../..");
    const router=fs.readFileSync(path.join(root,"server/routers/loans.ts"),"utf8");
    const dialog=fs.readFileSync(path.join(root,"client/src/components/LoanPixDialog.tsx"),"utf8");
    const poll=router.slice(router.indexOf("  getLoanPixStatus:"),router.indexOf("  reconcileLoanPix:"));
    expect(poll).toContain(".query(");
    expect(poll).not.toContain("createCharge(");
    expect(poll).not.toContain("new ValidraPayClient");
    expect(router).toContain("active?.externalId!==input.resumeExternalId");
    expect(dialog).toContain("refetchInterval:5000");
    expect(dialog).toContain("resumeExternalId:recoveryId,resumeOnly:true");
    expect(router).toContain("new Date(), !input.resumeOnly");
    expect(router).toContain('"terminalUnpaid" in result && result.terminalUnpaid');
    expect(router).toContain("await reconcileLoanPixPayment(db,attempt.externalId,provider,loanPixSettlementHooks)");
    expect(router).toContain('a.customer_id=${Number(mainCustomer.id)}');
    expect(router).toContain("a.active_installment_id=a.installment_id");
    expect(dialog).toContain("const shouldRecover=!!recoveryId&&!!recoveryPurpose&&!showCode&&!codeAlreadyReceived");
    expect(dialog).toContain("chargeStarted.current=started.current");
    expect(dialog).toContain("loanPixRemainingSeconds(charge.expiresAt,charge.serverNow,performance.now()-chargeStarted.current)");
    expect(dialog).not.toContain("loanPixRemainingSeconds(charge.expiresAt,charge.serverNow,performance.now()-started.current)");
    expect(dialog).not.toContain(">Recuperar PIX anterior");
    expect(dialog).not.toContain(">Atualizar situação");
    expect(dialog).toContain("QRCodeSVG value={charge.pixCopyPaste!}");
    expect(dialog).not.toContain("localStorage");
    expect(dialog).not.toContain("sessionStorage");
    const admin=fs.readFileSync(path.join(root,"client/src/pages/AdminLoans.tsx"),"utf8");
    const reconciliation=fs.readFileSync(path.join(root,"client/src/components/LoanPixReconciliation.tsx"),"utf8");
    expect(admin).toContain("onOpenPix(focusPix.externalId)");
    expect(reconciliation).toContain("useState(initialExternalId)");
    expect(reconciliation).toContain("useState<string|null>(initialExternalId||null)");
  });
});
