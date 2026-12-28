import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {describe,it,expect} from "vitest";
import {readFileSync} from "node:fs";
import {nextReserveState,reserveActions,reserveStates,reserveWhatsapp,reserveChangeSchema} from "../shared/orderReserve";
import {OrderReserveCustomer} from "../client/src/components/OrderReserveCustomer";

describe("warranty state machine and privacy",()=>{
  it("requires explicit classification, authorization and consumption; never automatically restores a used reserve",()=>{
    expect(nextReserveState(null,"classify")).toBe("available");
    expect(nextReserveState("available","authorize")).toBe("authorized");
    expect(nextReserveState("authorized","withdraw")).toBe("available");
    expect(nextReserveState("authorized","use")).toBe("used");
    expect(nextReserveState("used","archive")).toBe("archived");
    for(const state of ["used","archived"] as const)for(const action of ["classify","authorize","withdraw","use"] as const)expect(nextReserveState(state,action)).toBeNull();
    for(const state of reserveStates)expect(nextReserveState(state,"rename")).toBe(state);
    for(const action of reserveActions.filter(a=>a!=="classify"))expect(nextReserveState(null,action)).toBeNull();
  });
  it("validates record scope and revision",()=>{
    const base={registrationId:101,id:2,expectedRevision:0,action:"classify"};
    expect(reserveChangeSchema.safeParse(base).success).toBe(true);
    for(const patch of [{id:0},{registrationId:-1},{expectedRevision:-1},{expectedRevision:1.5},{action:"releasePassword"},{label:"x".repeat(81)}])expect(reserveChangeSchema.safeParse({...base,...patch}).success).toBe(false);
  });
  it("builds a generic notice for the exact Brazilian contact without secrets or signed links",()=>{
    const notice=new URL(reserveWhatsapp("(11) 99999-0001","available")!);
    expect(notice.hostname).toBe("api.whatsapp.com");
    expect(notice.searchParams.get("phone")).toBe("5511999990001");
    const text=notice.searchParams.get("text")!;
    expect(text).toContain("garantia");
    expect(text).toContain("https://h2colombiano.com/link/acompanhamento");
    expect(text).not.toMatch(/senha:|token=|autenticador:|otpauth:\/\//i);
    expect(reserveWhatsapp("5511999990001","authorized")).toContain("phone=5511999990001");
    for(const phone of ["","123","555555555555555555",null])expect(reserveWhatsapp(phone,"available")).toBeNull();
    for(const state of ["used","archived"] as const)expect(reserveWhatsapp("11999990001",state)).toBeNull();
  });
  it("renders only the customer-safe summary, hides empty or unauthorized data",()=>{
    const render=(summary:any)=>renderToStaticMarkup(React.createElement(OrderReserveCustomer,{summary}));
    expect(render(null)).toBe("");
    expect(render({available:0,authorized:0})).toBe("");
    const locked=render({available:1,authorized:0});
    expect(locked).toContain("1 reserva protegida");
    expect(locked).toContain("Aguardando autorização");
    const approved=render({available:0,authorized:1});
    expect(approved).toContain("Garantia autorizada");
    expect(approved).toContain("canais oficiais");
    for(const html of [locked,approved])expect(html).not.toMatch(/loginPassword|authCode|otpauth:|<input|data:image/);
  });
  it("registers the independent reserve page behind the same admin guard and preserves the menu entry",()=>{
    const app=readFileSync("client/src/App.tsx","utf8");
    expect(app).toContain('<Route path={"/admin/reservas"}>\n        <AdminGuard><OrderReservePage /></AdminGuard>\n      </Route>'.replaceAll("\\n","\n"));
    const page=readFileSync("client/src/components/OrderReservePage.tsx","utf8");
    expect(page).toContain("<OrderReserveAdmin />");
    expect(page).not.toMatch(/from\s+["\'][^"\']*AdminOrders["\']/);
    const menu=readFileSync("client/src/pages/AdminCodes.tsx","utf8");
    expect(menu).toContain("href: '/admin/reservas', label: 'H2 RESERVA PRO'");
    const shortcutSource=menu.slice(menu.indexOf("const ADMIN_SHORTCUTS:"),menu.indexOf("export default function AdminCodes"));
    const ids=Array.from(shortcutSource.matchAll(/\{\s*id:\s*['"]([^'"]+)['"]/g),match=>match[1]);
    expect(ids).toHaveLength(51);
    expect(new Set(ids).size).toBe(51);
    expect(ids.slice(12)).toHaveLength(39);
    expect(ids.at(-1)).toBe("reservas-h2");
    expect(menu).toContain("orderedAdminShortcuts.slice(0, 12)");
    expect(menu).toContain("orderedAdminShortcuts.slice(12)");
    expect(menu).toContain("...ordered, ...missing");
  });
  it("keeps the existing delivery selection and both customer credential reads isolated from reserves",()=>{
    const source=readFileSync("server/routers.ts","utf8");
    const section=(start:string,end:string)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)+start.length));
    for(const [start,end] of [
      ["let releaseKeys: string[] | null = null","// Save the release selection BEFORE"],
      ["const writeRelease = async","await writeRelease(releaseKeys"],
      ["getDeliverySelection: adminProcedure","listAdditional: adminProcedure"],
      ["listReleasedForClient: publicProcedure","getAdditionalQrForClient: publicProcedure"],
      ["getAdditionalQrForClient: publicProcedure","getAuthenticatorCodeForClient: publicProcedure"],
      ["deleteAdditional: adminProcedure","getAdditionalAuthenticatorCodeForAdmin: adminProcedure"],
    ])expect(section(start,end)).toContain("${orderAdditionalLogins.reserveState} IS NULL");
    for(const route of ["reserveList","reserveChange","reserveHistory","reserveNotice"])expect(source).toContain(route+": adminProcedure");
    expect(source).toContain("reserveSummary: publicProcedure");
    const page=readFileSync("client/src/pages/OrderTracking.tsx","utf8");
    expect(page).toContain("reserveSummaryQuery.isFetchedAfterMount");
    expect(page).toContain("orderNumber:Number(selectedOrderNumber)||0");
    const admin=readFileSync("client/src/pages/AdminOrders.tsx","utf8");
    expect(admin).toContain('currentTabKey==="__reservas__"&&<OrderReserveAdmin/>');
  });
});
