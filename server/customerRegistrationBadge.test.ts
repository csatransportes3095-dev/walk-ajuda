import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {readFile} from "node:fs/promises";
import {describe,it,expect} from "vitest";
import CustomerRegistrationBadge from "../client/src/components/CustomerRegistrationBadge";

describe("ADM Pedidos — destaque de cadastro",()=>{
  it("preserva o asterisco e o número, com rótulo e tamanho ampliado",()=>{
    const html=renderToStaticMarkup(React.createElement(CustomerRegistrationBadge,{number:525,size:"large"}));
    expect(html).toContain("CADASTRO");
    expect(html).toContain("*525");
    expect(html).toContain('data-customer-registration="525"');
    expect(html).toContain("text-[24px]");
    expect(html).toContain("sm:text-[28px]");
    expect(html).toContain("bg-amber-300");
    expect(html).toContain("text-slate-950");
    expect(html).not.toContain("<button");
  });
  it("preserva números longos e não usa reticências no modo compacto",()=>{
    const html=renderToStaticMarkup(React.createElement(CustomerRegistrationBadge,{number:123456789,size:"compact"}));
    expect(html).toContain("*123456789");
    expect(html).toContain("text-[16px]");
    expect(html).not.toContain("truncate");
  });
  it("usa exclusivamente customerNumber nos cinco locais existentes e mantém busca",async()=>{
    const page=await readFile(new URL("../client/src/pages/AdminOrders.tsx",import.meta.url),"utf8");
    expect(page.match(/<CustomerRegistrationBadge number=\{(?:ar|order)\.customerNumber\}/g)).toHaveLength(5);
    expect(page).toContain('<CustomerRegistrationBadge number={order.customerNumber} size="large" />');
    expect(page).toContain("String(o.customerNumber) === cadastroSearchNum");
    expect(page).not.toContain("<CustomerRegistrationBadge number={order.orderNumber}");
  });
});
