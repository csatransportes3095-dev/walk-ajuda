import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {readFileSync} from "node:fs";
import {describe,it,expect} from "vitest";
import AdminReferrerContact,{getAdminReferrerContact} from "../client/src/components/AdminReferrerContact";

describe("ADM clientes — contato do indicador",()=>{
  it.each(["11987654321","(11) 98765-4321","+55 (11) 98765-4321","5511987654321","005511987654321"])("normaliza sem duplicar o DDI: %s",phone=>{
    const value=getAdminReferrerContact(phone);
    expect(value?.digits).toBe("11987654321");
    expect(value?.formatted).toBe("(11) 98765-4321");
    expect(new URL(value!.whatsappUrl).searchParams.get("phone")).toBe("5511987654321");
    expect(new URL(value!.whatsappUrl).searchParams.has("text")).toBe(false);
  });
  it("aceita também telefone fixo de 10 dígitos",()=>{
    expect(getAdminReferrerContact("(11) 3456-7890")?.formatted).toBe("(11) 3456-7890");
  });
  it.each([null,"","123","ADM","abc11987654321","+1 234 567 8901","00000000000"])("não cria ações para número ausente ou inválido: %s",phone=>{
    expect(getAdminReferrerContact(phone)).toBeNull();
    const html=renderToStaticMarkup(React.createElement(AdminReferrerContact,{label:"Indicado por: Teste",phone,hasName:true}));
    expect(html).not.toContain("<button");
    expect(html).not.toContain("<a ");
    expect(html).toContain("Telefone do indicador");
  });
  it("mostra número, copiar e WhatsApp do indicador em ambos os tamanhos",()=>{
    for(const compact of [true,false]){
      const html=renderToStaticMarkup(React.createElement(AdminReferrerContact,{label:"Indicado por: Teste",phone:"11987654321",hasName:true,compact}));
      expect(html).toContain("(11) 98765-4321");
      expect(html).toContain("Copiar telefone do indicador");
      expect(html).toContain("Abrir WhatsApp do indicador");
      expect(html).toContain("phone=5511987654321");
      expect(html).toContain('rel="noopener noreferrer"');
    }
  });
  it("usa o campo do indicador e não o telefone do cliente, sem chamadas adicionais",()=>{
    const source=readFileSync("client/src/pages/AdminCustomers.tsx","utf8");
    expect(source).toContain("phone={c.referredByPhone}");
    expect(source).toContain("<CustomerReferrerRow customer={c} compact />");
    expect(source).toContain("<CustomerReferrerRow customer={c} />");
    const ui=readFileSync("client/src/components/AdminReferrerContact.tsx","utf8");
    expect(ui).toContain("navigator.clipboard.writeText(contact.digits)");
    expect(ui).not.toContain("trpc.");
  });
});
