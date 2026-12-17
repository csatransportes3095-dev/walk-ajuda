import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { matchesAdminCpf, matchesAdminGeneralSearch } from "../shared/adminCustomerFilters";

const source = fs.readFileSync(path.join(process.cwd(), "client/src/pages/AdminCustomers.tsx"), "utf8");

describe("ADM clientes: desempenho sem alterar filtros", () => {
  it("prepara índices de empréstimos para cartões em vez de varredura por cliente", () => {
    expect(source).toContain("const loanCustomerLookup = useMemo");
    expect(source).toContain("loanCustomerLookup.phones.has(phone)");
    expect(source).toContain("loanCustomerLookup.cpfs.has(cpf)");
    expect(source).not.toContain("return ((loanClientsForCardColorQuery.data || []) as any[]).some");
  });
  it("preserva todos os filtros e a ordenação com resultados memoizados", () => {
    expect(source).toContain("const sortedCustomers = useMemo");
    expect(source).toContain("const filtered = useMemo");
    const start=source.indexOf("const filtered = useMemo");
    const end=source.indexOf("const startEdit =", start);
    const filter=source.slice(start,end);
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    for (const key of ["showOnlyVip", "showOnlyOrders", "showOnlyNoOrders", "showOnlyBlocked", "showOnlyWithoutCpf", "cpfSearch"]) {
      expect(filter).toContain(key);
    }
    expect(filter).toContain("if (cpfSearch) return matchesAdminCpf(c, cpfSearch)");
    expect(filter).toContain("matchesAdminGeneralSearch(c, searchTerm)");
    expect(filter).toContain("[sortedCustomers, searchTerm, cpfSearch, showOnlyVip, showOnlyWithoutCpf, showOnlyOrders, showOnlyNoOrders, showOnlyBlocked]");
  });
  it("preserva busca exata por pedido, cadastro e CPF no filtro compartilhado", () => {
    const row={orderNumber:42,customerNumber:626,phone:"11987654321",cpf:"12345678901",name:"Cliente fictício"};
    expect(matchesAdminGeneralSearch(row,"#42")).toBe(true);
    expect(matchesAdminGeneralSearch(row,"#4")).toBe(false);
    expect(matchesAdminGeneralSearch(row,"#626")).toBe(false);
    expect(matchesAdminGeneralSearch(row,"*626")).toBe(true);
    expect(matchesAdminGeneralSearch(row,"*62")).toBe(false);
    expect(matchesAdminGeneralSearch(row,"*42")).toBe(false);
    expect(matchesAdminGeneralSearch(row,"(11) 98765-4321")).toBe(true);
    expect(matchesAdminCpf(row,"123.456.789-01")).toBe(true);
    expect(matchesAdminCpf(row,"11987654321")).toBe(false);
    expect(matchesAdminGeneralSearch(row,"12345678901")).toBe(false);
  });
  it("preserva cartões, fotos, seleção múltipla e exportação integral", () => {
    for (const key of ["filtered.map((c)", "profilePhotoUrl", "toggleSelect(c.id)", "Exportar CSV", "hasLoanForCustomer(c)"]) {
      expect(source).toContain(key);
    }
  });
});
