import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {StorefrontServiceHub,resolveStorefrontServiceHub} from "../client/src/components/StorefrontServiceHub";

const home = readFileSync("client/src/pages/Home.tsx", "utf8");
const filters = readFileSync("client/src/components/StorefrontFilters.tsx", "utf8");
const css=readFileSync("client/src/components/StorefrontServiceHub.css","utf8");
const render=(schedule?:Parameters<typeof resolveStorefrontServiceHub>[1],settings?:Record<string,string>)=>renderToStaticMarkup(createElement(StorefrontServiceHub,{schedule,settings}));

describe("vitrine: inicio compacto no celular", () => {
  it("preserva os cinco atalhos, destinos do ADM e alvos de toque responsivos", () => {
    const header=render();
    expect(home).toContain('<StorefrontServiceHub settings={settings} schedule={myActiveScheduleQuery.data} />');
    expect(home.match(/<StorefrontServiceHub\b/g)).toHaveLength(1);
    for(const key of ["orders","loan","gastos","vip","schedule"])expect(header.split('data-h2-service="'+key+'"')).toHaveLength(2);
    expect(header).toContain("Meus serviços");
    expect(resolveStorefrontServiceHub(undefined).actions.map(({key,href})=>[key,href])).toEqual([["orders","/acompanhar"],["loan","/emprestimo"],["gastos","/gastos"],["vip","/parcelas-vip"]]);
    const custom={home_btn2_url:"/acompanhar?from=adm",home_shortcut_loan_url:"/emprestimo?from=adm",home_shortcut_gastos_url:"/gastos?from=adm",home_shortcut_vip_url:"/parcelas-vip?from=adm"};
    expect(resolveStorefrontServiceHub(custom).actions.map(a=>a.href)).toEqual(Object.values(custom));
    expect(css).toMatch(/grid-template-columns:\s*repeat\(2,minmax\(0,1fr\)\)/);
    expect(css).toMatch(/min-height:\s*112px/);
    expect(css).toMatch(/min-height:\s*65px/);
    // Real computed sizes, keyboard and navigation are also tested by Chromium.
  });
  it("mantem o agendamento por token, bloqueio e status confirmado", () => {
    const token="a".repeat(48);
    for(const schedule of [undefined,{active:false as const}]){
      const result=resolveStorefrontServiceHub(undefined,schedule).scheduling;
      expect(result).toMatchObject({active:false,state:"waiting",href:null});
      expect(render(schedule)).toMatch(/<button[^>]*data-h2-service="schedule"[^>]*disabled=""/);
    }
    const available={active:true as const,token,status:"pending" as const};
    const confirmed={...available,status:"confirmed" as const,slotDate:"2027-01-05",slotTime:"14:30"};
    expect(resolveStorefrontServiceHub(undefined,available).scheduling).toMatchObject({active:true,state:"available",href:"/agendar/"+token});
    expect(resolveStorefrontServiceHub(undefined,confirmed).scheduling).toMatchObject({active:true,state:"confirmed",href:"/agendar/"+token,title:"Agendamento confirmado",description:"Confirmado: 05/01/2027 às 14:30"});
    const html=render(confirmed);
    expect(html).not.toMatch(/<button[^>]*data-h2-service="schedule"[^>]*disabled=""/);
    expect(html.indexOf('data-h2-service="vip"')).toBeLessThan(html.indexOf('data-h2-service="schedule"'));
  });
  it("rejeita datas impossiveis sem inventar uma data de confirmacao",()=>{
    const base={active:true as const,status:"confirmed" as const,token:"a".repeat(48),slotTime:"14:30"};
    for(const slotDate of ["2027-02-30","2027-02-29","2027-04-31","2027-13-01","2027-2-03","bad-date",new Date(NaN)]){
      expect(resolveStorefrontServiceHub(undefined,{...base,slotDate}).scheduling).toMatchObject({state:"confirmed",description:"Consulte os detalhes do agendamento"});
    }
    expect(resolveStorefrontServiceHub(undefined,{...base,slotDate:"2028-02-29"}).scheduling.description).toBe("Confirmado: 29/02/2028 às 14:30");
    expect(resolveStorefrontServiceHub(undefined,{...base,slotDate:new Date("2027-01-05T12:00:00Z")}).scheduling.description).toBe("Confirmado: 05/01/2027 às 14:30");
  });
  it("compacta a busca e categorias sem ocultar categorias, contagens ou selecao", () => {
    expect(filters).toContain('data-testid="storefront-category-strip"');
    expect(filters).toContain("flex gap-1.5 overflow-x-auto");
    expect(filters).toContain("categories.map((category) =>");
    expect(filters).toContain("aria-pressed={active}");
    expect(filters).toContain("onCategoryChange(category)");
    expect(filters).toContain("{count}");
    expect(filters).toContain("{resultCount}");
    expect(filters).toContain('onSearchChange("")');
    expect(filters).toContain("onSearchChange(event.target.value)");
  });
});
