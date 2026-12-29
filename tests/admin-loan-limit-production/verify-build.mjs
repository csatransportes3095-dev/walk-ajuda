import assert from "node:assert/strict";
import {readFileSync,writeFileSync} from "node:fs";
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
// Compare against the approved V3 source, generated from the same pre-patch tree.
const v3=execFileSync("git",["show","af8ce2662d9f8ed73b53733f0071fadb4e04878f:"+finalPatch],{encoding:"utf8"});
execFileSync(process.execPath,["--input-type=module","-e",v3],{stdio:"inherit"});
const approved=readFileSync(path,"utf8");
writeFileSync(path,before,"utf8");
// Generate the exact deployed V4 from the same pre-patch tree.
const v4=execFileSync("git",["show","6858d1b08e28b80c112c7804b3babd8d5c5a478b:"+finalPatch],{encoding:"utf8"});
execFileSync(process.execPath,["--input-type=module","-e",v4],{stdio:"inherit"});
const deployed=readFileSync(path,"utf8");
writeFileSync(path,before,"utf8");
execFileSync(process.execPath,[finalPatch],{stdio:"inherit"});
const after=readFileSync(path,"utf8");
const portraitStart=after.indexOf("  // ADMIN_LOAN_CLIENT_PORTRAITS_V5");
const portraitEnd=after.indexOf("  // END_ADMIN_LOAN_CLIENT_PORTRAITS_V5",portraitStart);
assert.ok(portraitStart>=0&&portraitEnd>portraitStart);
const endMarker="  // END_ADMIN_LOAN_CLIENT_PORTRAITS_V5\n\n";
let normalized=after.slice(0,portraitStart)+after.slice(portraitEnd+endMarker.length);
assert.equal(normalized.split("const { data: mainCustomers = [], isLoading: ordersLoading, isError: customerPhotoQueryError, isPlaceholderData: customerPhotoPlaceholder } = trpc.customers.list.useQuery(undefined, {").length,2);
normalized=normalized.replace("const { data: mainCustomers = [], isLoading: ordersLoading, isError: customerPhotoQueryError, isPlaceholderData: customerPhotoPlaceholder } = trpc.customers.list.useQuery(undefined, {",()=>"const { data: mainCustomers = [], isLoading: ordersLoading } = trpc.customers.list.useQuery(undefined, {");
assert.equal(normalized.split("                <div className=\"mb-2 flex min-w-0 items-start gap-2.5\">\n                  {renderClientPortrait(c)}\n                  <div className=\"min-w-0 flex-1\">\n                    <span className=\"block min-w-0 break-words text-sm font-semibold text-foreground\">{c.name}</span>\n                    <div className=\"mt-1 flex min-w-0 flex-wrap items-center gap-1.5\">").length,2);
normalized=normalized.replace("                <div className=\"mb-2 flex min-w-0 items-start gap-2.5\">\n                  {renderClientPortrait(c)}\n                  <div className=\"min-w-0 flex-1\">\n                    <span className=\"block min-w-0 break-words text-sm font-semibold text-foreground\">{c.name}</span>\n                    <div className=\"mt-1 flex min-w-0 flex-wrap items-center gap-1.5\">",()=>"                <div className=\"flex items-center gap-2 flex-wrap mb-1\">\n                  <span className=\"min-w-0 break-words text-sm font-semibold text-foreground\">{c.name}</span>");
assert.equal(normalized.split("                    </div>\n                  </div>\n                </div>\n                <div className=\"grid min-w-0 grid-cols-1 gap-x-3 gap-y-1 text-xs text-muted-foreground min-[390px]:grid-cols-2 md:grid-cols-3 [&>span]:min-w-0 [&>span]:break-words\">").length,2);
normalized=normalized.replace("                    </div>\n                  </div>\n                </div>\n                <div className=\"grid min-w-0 grid-cols-1 gap-x-3 gap-y-1 text-xs text-muted-foreground min-[390px]:grid-cols-2 md:grid-cols-3 [&>span]:min-w-0 [&>span]:break-words\">",()=>"                </div>\n                <div className=\"grid min-w-0 grid-cols-1 gap-x-3 gap-y-1 text-xs text-muted-foreground min-[390px]:grid-cols-2 md:grid-cols-3 [&>span]:min-w-0 [&>span]:break-words\">");
assert.equal(normalized,deployed,"Only portrait display, read-query status and the card header may differ from deployed V4");
assert.ok(after.includes('data-testid="admin-loan-client-photo"'));
assert.ok(after.includes('loading="lazy" decoding="async" referrerPolicy="no-referrer"'));
const first=before.indexOf("function ClientsTab() {");
const end=before.indexOf("\nfunction ClientScoreHistoryModal(",first);
const firstAfter=after.indexOf("export function ClientsTab() {");
const endAfter=after.indexOf("\nfunction ClientScoreHistoryModal(",firstAfter);
assert.ok(first>=0&&end>first&&firstAfter>=0&&endAfter>firstAfter);
// Only the shared module navigation and ClientsTab may differ.
const navStart=after.indexOf("// ADMIN_LOAN_PREMIUM_NAV_V4");
const adminStart=after.indexOf("export default function AdminLoans() {",navStart);
const oldAdminStart=approved.indexOf("export default function AdminLoans() {");
const dashboard="\nfunction DashboardTab() {";
assert.ok(navStart>=0&&adminStart>navStart&&oldAdminStart>=0);
assert.equal(after.slice(0,navStart),approved.slice(0,oldAdminStart));
const oldAdminEnd=approved.indexOf(dashboard,oldAdminStart),newAdminEnd=after.indexOf(dashboard,adminStart);
const oldNav=approved.slice(oldAdminStart,oldAdminEnd);
const navFrom=oldNav.indexOf("        {/* Tabs */}"),navTo=oldNav.indexOf('\n        {tab === "dashboard"',navFrom);
assert.ok(navFrom>=0&&navTo>navFrom);
assert.equal(after.slice(adminStart,newAdminEnd),oldNav.slice(0,navFrom)+"        <AdminLoansNavigation tab={tab} onTabChange={setTab} />\n"+oldNav.slice(navTo));
assert.equal(approved.slice(oldAdminEnd,approved.indexOf("export function ClientsTab() {")),after.slice(newAdminEnd,firstAfter));
assert.equal(before.slice(end),after.slice(endAfter));
const oldGeneratedTab=approved.slice(approved.indexOf("export function ClientsTab() {"),approved.indexOf("\nfunction ClientScoreHistoryModal("));
const logicFrom=oldGeneratedTab.indexOf("  const normalizePhone =");
const logicTo=oldGeneratedTab.indexOf('  return (\n    <div className="space-y-3">',logicFrom);
assert.ok(logicFrom>=0&&logicTo>logicFrom);
assert.ok(after.slice(firstAfter,endAfter).includes(oldGeneratedTab.slice(logicFrom,logicTo).trimEnd()),"Financial eligibility, exact grouping, selections, mutations and existing counts must remain byte-identical");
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
assert.ok(tab.indexOf('data-testid="admin-loan-client-summary"')<tab.indexOf('placeholder="Buscar por nome, CPF ou telefone..."'));
assert.ok(tab.indexOf('placeholder="Buscar por nome, CPF ou telefone..."')<tab.indexOf('data-testid="admin-loan-limit-filter"'));
assert.ok(tab.indexOf('data-testid="admin-loan-limit-filter"')<tab.indexOf('data-testid="admin-loan-bulk-actions"'));
assert.ok(tab.includes("limitGroups.slice(0, 4)"));
assert.ok(tab.includes("knownCents.reduce"));
assert.ok(tab.includes('data-testid="admin-loan-limit-select"'));
assert.ok(tab.includes('data-testid="admin-loan-expand-limits"'));
assert.ok(tab.includes("groupAdminLoanClientsByLimit(scopedClients)"));
assert.ok(tab.includes("filterAdminLoanClientsByLimit(scopedClients, limitFilter)"));
assert.ok(tab.includes("visibleLimitGroups.map(group =>"));
assert.ok(tab.includes("group.rows.map((c) =>"));
assert.ok(tab.includes("clearSelected();\n    setLimitFilter(key === limitFilter"));
assert.ok(tab.includes("ids.some(id => !clients.some"));
execFileSync(process.execPath,[finalPatch],{stdio:"inherit"});
assert.equal(readFileSync(path,"utf8"),after,"Patch must be idempotent");
console.log("H2_ADMIN_LOAN_LIMIT_PRODUCTION_PIPELINE_OK");
