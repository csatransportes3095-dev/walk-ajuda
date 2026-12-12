import {describe,it,expect} from "vitest";
import {selectHighlights,highlightToday,highlightTime} from "../../client/src/lib/loanInstallmentHighlights";
const r=(id:number,dueDate:string,status="pendente",paidAt?:string)=>({id,installmentNumber:id,dueDate,status,paidAt});
describe("loan highlights display",()=>{
it("shows two next dates and actual latest payment without mutation",()=>{const rows=[r(3,"2026-12-09"),r(1,"2026-12-07","pago","2026-12-05T06:24:00Z"),r(2,"2026-12-08"),r(4,"2026-12-10")];const old=JSON.stringify(rows);const h=selectHighlights(rows,"2026-12-05");expect(h.next.map(x=>x.id)).toEqual([2,3]);expect(h.last?.id).toBe(1);expect(h.due).toEqual([]);expect(JSON.stringify(rows)).toBe(old)});
it("shows today even if paid and preserves overdue",()=>{const h=selectHighlights([r(1,"2026-12-04"),r(2,"2026-12-05","pago","2026-12-05T15:00:00Z"),r(3,"2026-12-06","em_analise")],"2026-12-05");expect(h.due[0].id).toBe(2);expect(h.overdue[0].id).toBe(1);expect(h.next[0].status).toBe("em_analise")});
it("orders last payment by receipt time including interest",()=>{expect(selectHighlights([r(5,"2026-12-10","pago","2026-12-04T18:00:00Z"),r(1,"2026-12-06","pago_juros","2026-12-05T01:30:00Z")],"2026-12-05").last?.id).toBe(1)});
it("formats Sao Paulo day and time",()=>{expect(highlightToday(new Date("2026-12-05T01:30:00Z"))).toBe("2026-12-04");expect(highlightTime("2026-12-05T06:24:00Z")).toBe("05/12/2026 às 03:24");expect(highlightTime("2026-12-05")).toContain("horário não registrado")});
it("does not invent undated payment",()=>{const h=selectHighlights([r(1,"2026-12-05","pago")],"2026-12-05");expect(h.last).toBeNull();expect(h.undated).toBe(true)});
});