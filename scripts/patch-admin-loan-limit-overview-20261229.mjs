import fs from "node:fs";

// Final presentation-only patch: the legacy Docker scripts replace ClientsTab
// after checkout. Run AFTER their financial safeguards and manual-limit patch.
// Strict anchors deliberately fail the build rather than publish a missing filter.
const file = "client/src/pages/AdminLoans.tsx";
const original = fs.readFileSync(file, "utf8");
const start = original.indexOf("function ClientsTab() {");
const end = original.indexOf("\nfunction ClientScoreHistoryModal(", start);
if (start < 0 || end <= start) throw new Error("[admin-loan-limits] ClientsTab boundaries missing");
let tab = original.slice(start, end);
const marker = "// ADMIN_LOAN_LIMIT_OVERVIEW_V3";
if (tab.includes(marker)) {
  if (!tab.includes('data-testid="admin-loan-limit-groups"') || !tab.includes("visibleLimitGroups.map")) throw new Error("[admin-loan-limits] partial patch");
  console.log("[admin-loan-limits] already applied");
  process.exit(0);
}
for (const required of ["LOANS_CLIENT_FILTERS_V2", "hasOpenInstallments", "filterMode !== \"no_order\"", "creditLimitManual", "selectAllFiltered", "applyBulkLoanAccess"]) {
  if (!tab.includes(required)) throw new Error("[admin-loan-limits] missing prior production protection: " + required);
}
if (!original.includes('import { adminLoanLimitCents, groupAdminLoanClientsByLimit, filterAdminLoanClientsByLimit } from "@/lib/adminLoanLimitFilter";')) throw new Error("[admin-loan-limits] shared exact-limit helper missing");
function replace(from, to, label) {
  const count = tab.split(from).length - 1;
  if (count !== 1) throw new Error("[admin-loan-limits] unexpected " + label + " (" + count + ")");
  tab = tab.replace(from, to);
}
replace("function ClientsTab() {\n  // LOANS_CLIENT_FILTERS_V2",
  "function ClientsTab() {\n  // LOANS_CLIENT_FILTERS_V2\n  " + marker, "marker");
replace('  const [search, setSearch] = useState("");',
  '  const [search, setSearch] = useState("");\n  const [limitFilter, setLimitFilter] = useState("all");', "state");
replace('  const { data: clientsRaw = [], isLoading } = trpc.loans.listClients.useQuery({ search });',
  '  const clientsQuery = trpc.loans.listClients.useQuery({ search });\n  const { data: clientsRaw = [], isLoading, isError, isFetching } = clientsQuery;', "existing read-only query");
replace('  const clients = (clientsRaw as any[]).filter((client) => {',
  '  const scopedClients = (clientsRaw as any[]).filter((client) => {', "existing status scope");
replace('if (filterMode === "sem_limite") return parseFloat(client.creditLimit || 0) === 0;',
  'if (filterMode === "sem_limite") return adminLoanLimitCents(client.creditLimit) === 0;', "zero exact");
replace('  const { data: profiles = [] } = trpc.loans.listProfiles.useQuery();',
  "  const limitGroups = groupAdminLoanClientsByLimit(scopedClients);\n  const clients = filterAdminLoanClientsByLimit(scopedClients, limitFilter);\n  const visibleLimitGroups = limitFilter === \"all\" ? limitGroups : limitGroups.filter(group => group.key === limitFilter);\n  const scopeLoading = (filterMode === \"has_order\" || filterMode === \"no_order\") && ordersLoading || filterMode === \"active_loan\" && activeLoansLoading;\n  const limitsReady = !isLoading && !isError && !scopeLoading;\n  const selectedLimitLabel = limitFilter === \"all\" ? \"Todos os limites\" : limitFilter === \"unknown\" ? \"Limite não informado\" : fmt(Number(limitFilter) / 100);\n  // Remove any selection no longer displayed after a data refresh or limit change.\n  // Never alter the existing financial eligibility rules or in-flight operation.\n  useEffect(() => {\n    if (bulkChanging || !limitsReady) return;\n    const visibleIds = new Set(clients.map(client => Number(client.id)));\n    setSelectedClientIds(current => {\n      const next = new Set([...current].filter(id => visibleIds.has(id)));\n      return next.size === current.size ? current : next;\n    });\n  }, [clients, bulkChanging, limitsReady]);\n\n  const { data: profiles = [] } = trpc.loans.listProfiles.useQuery();", "group derivation");
replace('  const clearSelected = () => setSelectedClientIds(new Set());',
  "  const clearSelected = () => setSelectedClientIds(new Set());\n  const chooseLimitGroup = (key: string) => {\n    if (bulkChanging) return;\n    clearSelected();\n    setLimitFilter(key === limitFilter ? \"all\" : key);\n  };", "clear selection on limit change");
replace('    const ids = [...selectedClientIds];',
  "    const ids = [...selectedClientIds];\n    // A background update must not apply a bulk action to hidden clients.\n    if (!limitsReady || isFetching || ids.some(id => !clients.some(client => Number(client.id) === id))) {\n      toast.error(\"A lista de clientes foi atualizada. Revise a seleção antes de continuar.\");\n      clearSelected();\n      return;\n    }", "visible selection safeguard");
replace('  const noLimitCount = (clientsRaw as any[]).filter((client) => parseFloat(client.creditLimit || 0) === 0).length;',
  '  const noLimitCount = (clientsRaw as any[]).filter((client) => adminLoanLimitCents(client.creditLimit) === 0).length;', "zero count exact");
replace('onClick={() => { setFilterMode("all"); clearSelected(); }}',
  'onClick={() => { setFilterMode("all"); setLimitFilter("all"); clearSelected(); }}', "reset all");
replace('      <div className="flex flex-wrap gap-2 items-center">',
  "      <section data-testid=\"admin-loan-limit-filter\" aria-labelledby=\"admin-loan-limit-title\" className=\"min-w-0 rounded-2xl border border-cyan-400/35 bg-card/80 p-3 shadow-sm sm:p-4\">\n        <div className=\"flex flex-wrap items-start justify-between gap-2\">\n          <div className=\"min-w-0 flex-1\">\n            <h2 id=\"admin-loan-limit-title\" className=\"text-base font-black leading-tight text-cyan-200\">Clientes por limite de crédito</h2>\n            <p className=\"mt-1 text-xs text-muted-foreground\">Selecione um valor ou veja todos os clientes já separados por limite.</p>\n          </div>\n          {limitFilter !== \"all\" && <Button type=\"button\" variant=\"outline\" size=\"sm\" disabled={bulkChanging} className=\"min-h-10 shrink-0 gap-1 text-xs\" onClick={() => chooseLimitGroup(\"all\")}><X className=\"h-3.5 w-3.5\" />Todos os limites</Button>}\n        </div>\n        <p role=\"status\" className=\"mt-2 text-xs font-semibold text-slate-300\">\n          {isError ? \"Não foi possível consultar os limites.\" : !limitsReady || isFetching ? \"Atualizando clientes...\" : (limitFilter === \"all\" ? scopedClients.length + \" clientes • \" + limitGroups.length + \" grupos\" : selectedLimitLabel + \" • \" + clients.length + \" de \" + scopedClients.length + \" clientes\")}\n        </p>\n        {limitsReady && <div data-testid=\"admin-loan-limit-groups\" aria-label=\"Valores de limite disponíveis\" tabIndex={0}\n          className=\"mt-2 grid max-h-48 min-w-0 grid-cols-2 gap-2 overflow-y-auto rounded-lg pr-1 focus-visible:outline-2 focus-visible:outline-cyan-400 sm:max-h-64 sm:grid-cols-3 lg:grid-cols-4\">\n          {limitGroups.map(group => (\n            <button key={group.key} type=\"button\" data-testid=\"admin-loan-limit-group\" aria-pressed={limitFilter === group.key}\n              disabled={bulkChanging || isFetching} onClick={() => chooseLimitGroup(group.key)}\n              className={\"min-h-14 min-w-0 rounded-xl border px-2.5 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-cyan-400 disabled:opacity-60 \" + (limitFilter === group.key ? \"border-cyan-400 bg-cyan-500/15 ring-1 ring-cyan-400/40\" : \"border-border bg-background/70 hover:border-cyan-500/60\")}>\n              <span className=\"block break-words text-sm font-black tabular-nums text-emerald-300 sm:text-base\">{group.cents === null ? \"Não informado\" : fmt(group.cents / 100)}</span>\n              <span className=\"mt-0.5 block text-xs text-slate-300\">{group.rows.length} {group.rows.length === 1 ? \"cliente\" : \"clientes\"}</span>\n            </button>\n          ))}\n        </div>}\n        {limitsReady && limitGroups.length > 6 && <p className=\"mt-2 text-[11px] text-muted-foreground\">Role dentro do painel para ver todos os {limitGroups.length} valores.</p>}\n        {isError && <Button type=\"button\" variant=\"outline\" size=\"sm\" className=\"mt-2\" onClick={() => void clientsQuery.refetch()}>Tentar novamente</Button>}\n      </section>\n      <div className=\"flex flex-wrap gap-2 items-center\">", "top overview panel");
replace('        <div className="flex flex-wrap gap-1">',
  '        <div data-testid="admin-loan-existing-filters" className="grid w-full min-w-0 grid-cols-2 gap-1.5 sm:flex sm:w-auto sm:flex-wrap [&>button]:h-auto [&>button]:min-h-10 [&>button]:min-w-0 [&>button]:whitespace-normal [&>button]:px-2 [&>button]:py-2">', "compact existing filters");
replace('className={filterMode === "active_loan" ? "h-9 text-xs gap-1 bg-emerald-600',
  'className={filterMode === "active_loan" ? "col-span-2 h-9 text-xs gap-1 bg-emerald-600', "active filter selected width");
replace(': "h-9 text-xs gap-1 bg-transparent border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10"}',
  ': "col-span-2 h-9 text-xs gap-1 bg-transparent border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10"}', "active filter width");
replace('      <div className="space-y-2">\n        {(clients as any[]).map((c) => (',
  "      {limitsReady && !isFetching && clients.length === 0 && <p className=\"rounded-xl border border-border bg-card/40 p-3 text-center text-sm text-muted-foreground\">Nenhum cliente encontrado neste filtro.</p>}\n      <div className=\"space-y-4\" data-testid=\"admin-loan-grouped-clients\">\n        {limitsReady && visibleLimitGroups.map(group => (\n          <section key={group.key} data-testid=\"admin-loan-limit-section\" aria-label={group.cents === null ? \"Limite não informado\" : \"Limite \" + fmt(group.cents / 100)} className=\"min-w-0 space-y-2\">\n            <div className=\"flex flex-wrap items-center justify-between gap-2 rounded-lg border border-cyan-500/25 bg-cyan-500/5 px-3 py-2\">\n              <h3 className=\"break-words text-sm font-bold text-cyan-200\">{group.cents === null ? \"Limite não informado\" : \"Limite \" + fmt(group.cents / 100)}</h3>\n              <span className=\"text-xs font-semibold text-muted-foreground\">{group.rows.length} {group.rows.length === 1 ? \"cliente\" : \"clientes\"}</span>\n            </div>\n            {group.rows.map((c) => (", "group existing client cards");
replace('Limite: {fmt(c.creditLimit)} {Number(c.creditLimitManual || 0)',
  'Limite: {adminLoanLimitCents(c.creditLimit) === null ? "Não informado" : fmt(c.creditLimit)} {Number(c.creditLimitManual || 0)', "unknown limit label");
replace('            <div className="flex items-start justify-between gap-3">',
  '            <div className="flex min-w-0 flex-wrap items-start gap-2 sm:flex-nowrap sm:justify-between sm:gap-3">', "mobile card wrap");
replace('              <div className="flex items-center gap-2 shrink-0">',
  '              <div className="flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto sm:shrink-0">', "mobile controls wrap");
replace('        ))}\n      </div>\n\n      {(showCreate || editClient) && (',
  '            ))}\n          </section>\n        ))}\n      </div>\n\n      {(showCreate || editClient) && (', "close groups");
for (const required of ["filterMode !== \"no_order\"", "protectedClients.length > 0", "disabled={!!c.loanEnabled && hasOpenInstallments(c)}", "creditLimitManual", "selectable.map", "bulkToggleEnabled.mutateAsync", "ADMIN_LOAN_LIMIT_OVERVIEW_V3"]) {
  if (!tab.includes(required)) throw new Error("[admin-loan-limits] missing preserved behavior: " + required);
}
// Export only the generated ClientsTab so isolated browser tests can render the
// actual production component without an admin session or real customer data.
fs.writeFileSync(file, original.slice(0,start) + "export " + tab + original.slice(end), "utf8");
console.log("[admin-loan-limits] OK: grouped limits preserved in final production ClientsTab; existing financial safeguards intact.");
