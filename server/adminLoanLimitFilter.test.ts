import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { adminLoanLimitCents, adminLoanLimitOptions, filterAdminLoanClientsByLimit, groupAdminLoanClientsByLimit } from "../client/src/lib/adminLoanLimitFilter";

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
    expect(filterAdminLoanClientsByLimit(rows,"unknown").map(r=>r.id)).toEqual([7]);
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
  it("entrega automaticamente os grupos com todos os clientes e contagens, sem busca por nome", () => {
    const sample = [
      ...Array.from({length:50},(_,i)=>({id:i+1,name:"Fixture A "+i,creditLimit:"100.00"})),
      ...Array.from({length:50},(_,i)=>({id:i+51,name:"Fixture B "+i,creditLimit:"180.00"})),
      {id:101,name:"Fixture C",creditLimit:"1000.00"},
      {id:102,name:"Fixture D",creditLimit:"4000.00"},
      {id:103,name:"Fixture E",creditLimit:"4000.00"},
      {id:104,name:"Fixture sem limite confirmado",creditLimit:null},
    ];
    const groups=groupAdminLoanClientsByLimit(sample);
    expect(groups.map(g=>[g.key,g.rows.length])).toEqual([["10000",50],["18000",50],["100000",1],["400000",2],["unknown",1]]);
    expect(groups.flatMap(g=>g.rows.map(r=>r.id)).sort((a,b)=>a-b)).toEqual(sample.map(r=>r.id));
    expect(groups[3].rows.map(r=>r.name)).toEqual(["Fixture D","Fixture E"]);
    expect(groups[4].cents).toBeNull();
    expect(groupAdminLoanClientsByLimit(rows).map(g=>[g.key,g.rows.map(r=>r.id)])).toEqual([
      ["0",[4]],["10000",[2,3]],["10001",[6]],["20000",[1]],["35050",[5]],["500000",[8]],["unknown",[7]],
    ]);
    expect(groupAdminLoanClientsByLimit([])).toEqual([]);
  });
  it("atualiza grupos e mantém o valor exato após mudança do cadastro ou do escopo",()=>{
    expect(groupAdminLoanClientsByLimit(rows.filter(r=>!r.loanEnabled)).map(g=>[g.key,g.rows.length])).toEqual([["0",1],["10000",1],["unknown",1]]);
    const changed=rows.map(r=>r.id===2?{...r,creditLimit:"180.00"}:r);
    expect(groupAdminLoanClientsByLimit(changed).find(g=>g.key==="18000")?.rows.map(r=>r.id)).toEqual([2]);
    expect(groupAdminLoanClientsByLimit(changed).find(g=>g.key==="10000")?.rows.map(r=>r.id)).toEqual([3]);
  });
  it("liga os grupos ao mesmo conjunto de clientes exibido e mantém as ações existentes", () => {
    const page=readFileSync("client/src/pages/AdminLoans.tsx","utf8");
    const tab=page.slice(page.indexOf("function ClientsTab() {"),page.indexOf("function ClientScoreHistoryModal("));
    expect(tab).toContain('trpc.loans.listClients.useQuery({ search, archived: filterMode === "arquivados" })');
    expect(tab).toContain('const [search, setSearch] = useState("")');
    expect(tab).toContain('const [limitFilter, setLimitFilter] = useState("all")');
    expect(tab).toContain("groupAdminLoanClientsByLimit(scopedClients)");
    expect(tab).toContain("filterAdminLoanClientsByLimit(scopedClients, limitFilter)");
    expect(tab).toContain('limitFilter === "all" ? limitGroups : limitGroups.filter(group => group.key === limitFilter)');
    expect(tab).toContain('setLimitFilter(limitFilter === group.key ? "all" : group.key)');
    expect(tab).toContain("group.rows.length");
    expect(tab).toContain("visibleLimitGroups.map(group =>");
    expect(tab).toContain("group.rows.map((c) =>");
    expect(tab).toContain("confirmedLimits && visibleLimitGroups.map");
    expect(tab).toContain('setLimitFilter("all")');
    expect(tab).toContain('adminLoanLimitCents(c.creditLimit) === 0');
    expect(tab).toContain("toggleEnabled.mutate");
    expect(tab).toContain("restoreArchivedClient.mutate");
    expect(tab).toContain("deleteClient.mutate");
    expect(tab).toContain("clientsQuery.refetch()");
  });
});
