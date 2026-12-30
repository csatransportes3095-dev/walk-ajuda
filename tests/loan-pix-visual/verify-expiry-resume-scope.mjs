import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {readFileSync} from "node:fs";

const base="62512c8cd60a11efbc1bfb3a118a8ffc35d7aa48";
const candidate="be366b1e3b6ea23356d320cb9761edeb72cb8677";
const workflowPaths=[".github/workflows/loan-center-premium.yml",".github/workflows/loan-customer-archive-visibility.yml",".github/workflows/h2-loan-dashboard-due-today.yml",".github/workflows/h2-admin-loan-limit-filter.yml",".github/workflows/loan-pix-payment-validation.yml"];
const allowed=new Set([".github/workflows/loan-pix-payment-validation.yml","client/src/components/LoanPixDialog.tsx","client/src/components/LoanPixReconciliation.tsx","client/src/lib/loanPixView.ts","client/src/pages/AdminLoans.tsx","client/src/pages/LoansTab.tsx","server/loans/loanPixView.test.ts","server/loans/validraPayments.ts","server/loans/validraRecovery.ts","server/loans/validraSettlement.test.ts","server/loans/adminLoanOperations.ts","server/loans/adminLoanOperations.test.ts","server/loans/validraPayments.test.ts","server/loans/validraRecovery.test.ts","server/routers/loans.ts","tests/loan-pix-visual/browser.mjs","tests/loan-pix-visual/main.tsx",".github/workflows/loan-center-premium.yml",".github/workflows/loan-customer-archive-visibility.yml",".github/workflows/h2-loan-dashboard-due-today.yml",".github/workflows/h2-admin-loan-limit-filter.yml","tests/loan-pix-visual/verify-expiry-resume-scope.mjs"]);
const git=(...args)=>execFileSync("git",args,{encoding:"utf8",maxBuffer:8*1024*1024}).trim();
try {
  assert.equal(process.env.BASE_SHA,base,"This exception applies only to the exact PIX recovery migration base.");
  const actual=git("diff","--name-only",base,"HEAD").split("\n").filter(Boolean);
  assert(actual.every(path=>allowed.has(path)),"Unexpected file in PIX migration");
  assert(actual.includes("server/routers/loans.ts"));
  // All application and test blobs must match the candidate that was inspected.
  execFileSync("git",["diff","--exit-code",candidate,"HEAD","--",".",...workflowPaths.map(path=>":(exclude)"+path),":(exclude)tests/loan-pix-visual/verify-expiry-resume-scope.mjs"],{stdio:"pipe"});
  // Independently preserve all code outside the three intentionally modified
  // router procedures. In particular: dashboard accounting, manual payment,
  // bank settlement, interest renewal, archive, and customer authorizations.
  const router="server/routers/loans.ts";
  const before=execFileSync("git",["show",base+":"+router],{encoding:"utf8",maxBuffer:8*1024*1024});
  const after=readFileSync(router,"utf8");
  const segments=[["  listLoans:","  getH2ScoreConfig:"],["  getClientLoanInfo:","  getClientInstallments:"],["  createLoanPix:","  submitInstallmentProof:"]];
  function mask(source){
    for(const [a,b] of segments){const i=source.indexOf(a),j=source.indexOf(b,i);assert(i>=0&&j>i,a);source=source.slice(0,i)+a+"\n"+source.slice(j);}
    return source;
  }
  assert.equal(mask(after),mask(before),"Router changed outside recovery and read-only summaries");
  // The only change to the existing ADM operation is the specific recovery
  // classification eligible for the same locked terminal proof; all receipt
  // checks, archive logic, manual accounting and protections are identical.
  const manual="server/loans/adminLoanOperations.ts";
  const oldManual=execFileSync("git",["show",base+":"+manual],{encoding:"utf8",maxBuffer:8*1024*1024});
  const manualFrom="(p.state='review' AND p.review_reason='provider_status_requires_review'))";
  const manualTo="(p.state='review' AND p.review_reason IN ('provider_status_requires_review','provider_expiry_mismatch')))";
  assert.equal(oldManual.split(manualFrom).length,2);
  assert.equal(readFileSync(manual,"utf8"),oldManual.replace(manualFrom,manualTo));
  const protectedPaths=["server/loans/validraSettlement.ts","server/loans/paymentSettlement.ts","server/loans/paymentQuote.ts","server/loans/paymentHistoryGuard.ts","server/loans/dashboardAccounting.ts","server/loans/manualInterestReversal.ts","server/loans/paymentMode.ts","server/loans/h2Score.ts","server/validraPay.ts","server/validraWebhook.ts","server/db.ts","server/_core","shared","drizzle","workers","scripts","Dockerfile"];
  execFileSync("git",["diff","--exit-code",base,"HEAD","--",...protectedPaths],{stdio:"pipe"});
  console.log("PASS exact PIX recovery migration; protected finance and infrastructure unchanged");
} catch(error){console.error("Exact migration guard:",error.message);process.exitCode=1;}
