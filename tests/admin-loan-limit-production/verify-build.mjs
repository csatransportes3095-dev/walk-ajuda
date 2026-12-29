import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {execFileSync} from "node:child_process";
const path="client/src/pages/AdminLoans.tsx";
const finalPatch="scripts/patch-admin-loan-limit-overview-20261229.mjs";
const docker=readFileSync("Dockerfile","utf8");
const patches=[...docker.matchAll(/^\s+&& node (scripts\/[a-z0-9-]+\.mjs) \\\s*$/gm)].map(m=>m[1]);
assert.ok(patches.length>25);
assert.equal(patches.at(-1),finalPatch);
for(const p of patches.slice(0,-1))execFileSync(process.execPath,[p],{stdio:"inherit"});
const before=readFileSync(path,"utf8");
assert.ok(before.includes("LOANS_CLIENT_FILTERS_V2"));
assert.ok(!before.includes("ADMIN_LOAN_LIMIT_OVERVIEW_V3"));
assert.ok(!before.includes('data-testid="admin-loan-limit-groups"'),"Reproduce original production overwrite");
const financialPaths=["server/routers/loans.ts","server/loans/h2Score.ts","scripts/render-start.sh","scripts/patch-loans-client-filter-safety-20260915.mjs","scripts/patch-loans-manual-limit-priority-20260915.mjs"];
const financialBefore=financialPaths.map(p=>readFileSync(p));
execFileSync(process.execPath,[finalPatch],{stdio:"inherit"});
const after=readFileSync(path,"utf8");
const first=before.indexOf("function ClientsTab() {");
const end=before.indexOf("\nfunction ClientScoreHistoryModal(",first);
const firstAfter=after.indexOf("export function ClientsTab() {");
const endAfter=after.indexOf("\nfunction ClientScoreHistoryModal(",firstAfter);
assert.ok(first>=0&&end>first&&firstAfter>=0&&endAfter>firstAfter);
assert.equal(before.slice(0,first),after.slice(0,firstAfter));
assert.equal(before.slice(end),after.slice(endAfter));
for(const [i,p] of financialPaths.entries())assert.ok(financialBefore[i].equals(readFileSync(p)),p+" changed");
const oldTab=before.slice(first,end),tab=after.slice(firstAfter,endAfter);
for(const marker of [
  "hasOrderInSystem", "hasActiveLoan", "hasOpenInstallments",
  "if (!enabled && filterMode !== \"no_order\")",
  "if (!enabled && protectedClients.length > 0)",
  "disabled={!!c.loanEnabled && hasOpenInstallments(c)}",
  "selectable.map((client) => Number(client.id))",
  "bulkToggleEnabled.mutateAsync({ clientId, enabled: enabled ? 1 : 0 })",
  "useState<Set<number>>(new Set())",
  "creditLimitManual", "Sync Gastos", "Novo Cliente"
]){assert.ok(oldTab.includes(marker),"Baseline missing "+marker);assert.ok(tab.includes(marker),"Regression "+marker);}
assert.ok(tab.includes('data-testid="admin-loan-limit-groups"'));
assert.ok(tab.indexOf('data-testid="admin-loan-limit-filter"')<tab.indexOf('placeholder="Buscar por nome, CPF ou telefone..."'));
assert.ok(tab.includes("groupAdminLoanClientsByLimit(scopedClients)"));
assert.ok(tab.includes("filterAdminLoanClientsByLimit(scopedClients, limitFilter)"));
assert.ok(tab.includes("visibleLimitGroups.map(group =>"));
assert.ok(tab.includes("group.rows.map((c) =>"));
assert.ok(tab.includes("clearSelected();\n    setLimitFilter(key === limitFilter"));
assert.ok(tab.includes("ids.some(id => !clients.some"));
execFileSync(process.execPath,[finalPatch],{stdio:"inherit"});
assert.equal(readFileSync(path,"utf8"),after,"Patch must be idempotent");
console.log("H2_ADMIN_LOAN_LIMIT_PRODUCTION_PIPELINE_OK");
