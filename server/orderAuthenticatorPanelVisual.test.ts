import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { OrderAuthenticatorPanel } from "../client/src/components/OrderAuthenticatorPanel";

describe("shared red ADM panel presentation", () => {
  it.each(["AUTENTICADOR DO PEDIDO", "AUTENTICADOR DO LOGIN 2", "AUTENTICADOR DO LOGIN 3"])("renders the same native disclosure shell for %s", title => {
    const html = renderToStaticMarkup(createElement(OrderAuthenticatorPanel, { title, children: createElement("div", null, "Synthetic test content") }));
    expect(html).toContain("<details ");
    expect(html).toContain("<summary ");
    expect(html).toContain("border-[#ad1717]");
    expect(html).toContain("from-[#520000]");
    expect(html).toContain("via-[#790606]");
    expect(html).toContain("to-[#480000]");
    expect(html).toContain("ACESSO PRIVADO DO ADM");
    expect(html).toContain("ABRIR");
    expect(html).toContain("RECOLHER");
    expect(html).toContain(title);
    expect(html).toContain("Synthetic test content");
    expect(html).not.toContain(' open=""');
  });
  it("can open the additional panel initially without changing the primary default",()=>{
    const html=renderToStaticMarkup(createElement(OrderAuthenticatorPanel,{title:"AUTENTICADOR DO LOGIN 2",initialOpen:true,children:"Synthetic"}));
    expect(html).toContain('open=""');
  });
  it("uses one shell without mounting the primary authentication component in additional cards", () => {
    const main = readFileSync("client/src/pages/AdminOrders.tsx", "utf8");
    const extra = readFileSync("client/src/components/OrderAdditionalLoginsAdmin.tsx", "utf8");
    const shell = readFileSync("client/src/components/OrderAuthenticatorPanel.tsx", "utf8");
    expect(main).toContain('<OrderAuthenticatorPanel title="AUTENTICADOR DO PEDIDO">');
    expect(extra).toContain('<OrderAuthenticatorPanel title={"AUTENTICADOR DO LOGIN " + displayOrder} initialOpen>');
    expect(extra).not.toContain("OrderLoginAuthenticatorCode");
    expect(extra).not.toContain("bg-emerald-950/20");
    expect(shell).not.toMatch(/trpc|useMutation|useQuery|generateTotp|clipboard/);
    expect(main).toContain("onSecretLinked={(linkedSecret) => {");
    expect(extra).toContain("registrationId, id, ...draft");
  });
});
