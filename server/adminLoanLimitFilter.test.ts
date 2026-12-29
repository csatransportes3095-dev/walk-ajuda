import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { adminLoanLimitCents, adminLoanLimitOptions, filterAdminLoanClientsByLimit } from "../client/src/lib/adminLoanLimitFilter";

describe("ADM Empréstimos — filtro exato por limite cadastrado", () => {
  const rows = Object.freeze([
    Object.freeze({id: 1, creditLimit: "200.00", loanEnabled: 1}),
    Object.freeze({id: 2, creditLimit: "100.00", loanEnabled: 1}),
    Object.freeze({id: 3, creditLimit: 100, loanEnabled: 0}),
    Object.freeze({id: 4, creditLimit: "0.00", loanEnabled: 0}),
    Object.freeze({id: 5, creditLimit: "350.50", loanEnabled: 1}),
    Object.freeze({id: 6, creditLimit: "100.01", loanEnabled: 1}),
    Object.freeze({id: 7, creditLimit: null, loanEnabled: 0}),
    Object.freeze({id: 8, creditLimit: "5000.00", loanEnabled: 1}),
  ]);
  it("normaliza DECIMAL e número em centavos sem arredondar limites distintos", () => {
    expect(adminLoanLimitCents("100.00")).toBe(10000);
    expect(adminLoanLimitCents(100)).toBe(10000);
    expect(adminLoanLimitCents("100,01")).toBe(10001);
    expect(adminLoanLimitCents("350.5")).toBe(35050);
    expect(adminLoanLimitCents("0.00")).toBe(0);
  });
  it("não confunde limite inválido ou ausente com zero", () => {
    for (const value of [null, undefined, "", " ", false, {}, "-1", "-0.01", "100x", "R$ 100", "100.001", "1e2", Infinity, NaN, "9999999999999999999999.00"]) {
      expect(adminLoanLimitCents(value)).toBeNull();
    }
  });
  it("gera todos os valores distintos existentes em ordem crescente com contagem", () => {
    expect(adminLoanLimitOptions(rows)).toEqual([
      {key:"0",cents:0,count:1},
      {key:"10000",cents:10000,count:2},
      {key:"10001",cents:10001,count:1},
      {key:"20000",cents:20000,count:1},
      {key:"35050",cents:35050,count:1},
      {key:"500000",cents:500000,count:1},
    ]);
  });
  it("filtra por igualdade exata, não por faixa, valor do empréstimo ou perfil", () => {
    expect(filterAdminLoanClientsByLimit(rows,"10000").map(r=>r.id)).toEqual([2,3]);
    expect(filterAdminLoanClientsByLimit(rows,"20000").map(r=>r.id)).toEqual([1]);
    expect(filterAdminLoanClientsByLimit(rows,"10001").map(r=>r.id)).toEqual([6]);
    expect(filterAdminLoanClientsByLimit(rows,"0").map(r=>r.id)).toEqual([4]);
    expect(filterAdminLoanClientsByLimit(rows,"invalid")).toEqual([]);
  });
  it("combina a seleção com a busca e o status já aplicados sem reordenar a lista", () => {
    const disabled = rows.filter(row => !row.loanEnabled);
    expect(filterAdminLoanClientsByLimit(disabled,"10000").map(r=>r.id)).toEqual([3]);
    expect(adminLoanLimitOptions(disabled).map(o=>o.key)).toEqual(["0","10000"]);
    expect(filterAdminLoanClientsByLimit(rows,"all")).toBe(rows);
    expect(rows.map(r=>r.id)).toEqual([1,2,3,4,5,6,7,8]);
  });
  it("mantém seleção sem resultados ao atualizar a busca ou mudar o limite cadastrado", () => {
    const updated=rows.filter(row=>row.id!==2&&row.id!==3);
    expect(adminLoanLimitOptions(updated,"10000").find(o=>o.key==="10000")).toEqual({key:"10000",cents:10000,count:0});
    expect(filterAdminLoanClientsByLimit(updated,"10000")).toEqual([]);
    expect(adminLoanLimitOptions([],"10000")).toEqual([{key:"10000",cents:10000,count:0}]);
    expect(adminLoanLimitOptions([])).toEqual([]);
    expect(filterAdminLoanClientsByLimit(updated,"all")).toBe(updated);
  });
  it("liga o seletor ao mesmo conjunto de clientes exibido e mantém as ações existentes", () => {
    const page=readFileSync("client/src/pages/AdminLoans.tsx","utf8");
    const tab=page.slice(page.indexOf("function ClientsTab() {"),page.indexOf("function ClientScoreHistoryModal("));
    expect(tab).toContain('trpc.loans.listClients.useQuery({ search, archived: filterMode === "arquivados" })');
    expect(tab).toContain("adminLoanLimitOptions(scopedClients, limitFilter)");
    expect(tab).toContain("filterAdminLoanClientsByLimit(scopedClients, limitFilter)");
    expect(tab).toContain('value={limitFilter} onChange={event => setLimitFilter(event.target.value)}');
    expect(tab).toContain("option.count");
    expect(tab).toContain('(clients as any[]).map((c) =>');
    expect(tab).toContain('setLimitFilter("all")');
    expect(tab).toContain('adminLoanLimitCents(c.creditLimit) === 0');
    expect(tab).toContain("toggleEnabled.mutate");
    expect(tab).toContain("restoreArchivedClient.mutate");
    expect(tab).toContain("deleteClient.mutate");
    expect(tab).toContain("clientsQuery.refetch()");
  });
});
