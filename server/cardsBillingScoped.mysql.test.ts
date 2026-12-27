import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createPool, type Pool } from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
const state = vi.hoisted(() => ({ db: null as any, queries: [] as string[] }));
vi.mock("./db", () => ({ getDb: async () => state.db }));
import { ensureCardInvoiceInfrastructure, getCardInvoiceSnapshot, getCardInvoices, getCurrentInvoice, getNextInvoice, getOverdueInvoices, getCardBillingCycle, type CardBillingConfig } from "./cardsBilling";

const fixtureUrl = "mysql://root:isolated-cards-performance@127.0.0.1:3306/h2_cards_performance_test";
const card: CardBillingConfig = { id: 1, fechamentoDia: 25, vencimentoDia: 5 };
const foreign: CardBillingConfig = { id: 2, fechamentoDia: 25, vencimentoDia: 5 };
const reference = new Date("2026-12-20T12:00:00Z");
const dateComp = (offset: number) => new Date(Date.UTC(2026, 11 + offset, 1)).toISOString().slice(0, 7);
let pool: Pool;
const numberFields = ["originalAmount","paidAmount","legacyPaidAmount","remainingAmount","requiresReview"];
const shape = (invoice: any) => ({
  id: Number(invoice.id), cartaoId: Number(invoice.cartaoId), competencia: invoice.competencia,
  cycleStart: invoice.cycleStart, cycleEnd: invoice.cycleEnd, closingDate: invoice.closingDate, dueDate: invoice.dueDate,
  status: invoice.status, ...Object.fromEntries(numberFields.map(key => [key, Number(invoice[key])])),
});
async function rows(query: string, args: any[] = []) { return (await pool.execute(query,args))[0] as any[]; }

describe.skipIf(!process.env.H2_CARDS_PERFORMANCE_DB_URL)("Scoped billing snapshot / isolated MySQL", () => {
  beforeAll(async () => {
    if(process.env.H2_CARDS_PERFORMANCE_DB_URL !== fixtureUrl) throw Error("Disposable fixture database required");
    pool = createPool({host:"127.0.0.1",port:3306,user:"root",password:"isolated-cards-performance",database:"h2_cards_performance_test",dateStrings:true,timezone:"Z"});
    const db = drizzle(pool);
    const wrap = (executor: any) => ({execute: async (query: any) => {state.queries.push((db as any).dialect.sqlToQuery(query).sql);return executor.execute(query)}});
    state.db = {...wrap(db),transaction: (callback: any) => db.transaction(tx => callback(wrap(tx)))};
    await rows("CREATE TABLE cc_cartoes (id INT PRIMARY KEY, userId INT NOT NULL, fechamentoDia INT NULL, vencimentoDia INT NOT NULL)");
    await rows("CREATE TABLE cc_parcelamentos (id INT PRIMARY KEY, cartaoId INT NOT NULL, dataInicio DATETIME NOT NULL)");
    await rows("CREATE TABLE cc_gastos (id INT AUTO_INCREMENT PRIMARY KEY, cartaoId INT NOT NULL, valor DECIMAL(10,2) NOT NULL, data DATETIME NOT NULL, dataOriginal DATETIME NULL, paga TINYINT NOT NULL DEFAULT 0, parcelamentoId INT NULL, numeroParcela INT NULL, cicloFatura VARCHAR(7) NULL, invoiceId INT NULL, KEY (cartaoId), KEY (invoiceId))");
    await rows("CREATE TABLE cc_pagamentos (id INT AUTO_INCREMENT PRIMARY KEY, cartaoId INT NOT NULL, invoiceId INT NULL, valorPago DECIMAL(10,2) NOT NULL, dataPagamento DATETIME NOT NULL, KEY (cartaoId), KEY (invoiceId))");
    await rows("INSERT INTO cc_cartoes VALUES (1,11,25,5),(2,22,25,5)");
    await ensureCardInvoiceInfrastructure();
    for(const config of [card,foreign]) {
      for(let i=-24;i<24;i++){
        const cycle=getCardBillingCycle(config,dateComp(i));
        await rows("INSERT INTO cc_faturas (cartaoId,competencia,cycleStart,cycleEnd,closingDate,dueDate) VALUES (?,?,?,?,?,?)",[config.id,cycle.competence,cycle.cycleStart,cycle.cycleEnd,cycle.closingDate,cycle.dueDate]);
        const invoice=(await rows("SELECT id FROM cc_faturas WHERE cartaoId=? AND competencia=?",[config.id,cycle.competence]))[0];
        await rows("INSERT INTO cc_gastos (cartaoId,valor,data,paga,cicloFatura,invoiceId,numeroParcela) VALUES (?,100.01,?,0,?,?,NULL),(?,49.99,?,0,?,?,1)",[config.id,cycle.cycleStart,cycle.competence,invoice.id,config.id,cycle.cycleStart,cycle.competence,invoice.id]);
      }
    }
    const invoiceId = async (c:string)=>(await rows("SELECT id FROM cc_faturas WHERE cartaoId=1 AND competencia=?",[c]))[0].id;
    await rows("INSERT INTO cc_pagamentos (cartaoId,invoiceId,valorPago,dataPagamento) VALUES (1,?,60,'2026-11-06 12:00:00'),(1,?,150,'2026-10-06 12:00:00')",[await invoiceId("2026-10"),await invoiceId("2026-09")]);
    await rows("UPDATE cc_gastos SET paga=1,dataOriginal=data,data='2026-09-06 12:00:00' WHERE invoiceId=?",[await invoiceId("2026-08")]);
  },60000);
  afterAll(async () => { await pool?.end(); });
  it("matches old accounting on 48 cycles and measures fewer SQL round trips",async()=>{
    state.queries=[];
    const baselineStart=performance.now();
    const current=await getCurrentInvoice(card,reference);
    const next=await getNextInvoice(card,reference);
    const invoices=await getCardInvoices(card);
    const overdue=await getOverdueInvoices(card.id);
    const baselineMs=performance.now()-baselineStart, baseline=state.queries.length;
    state.queries=[];
    const start=performance.now();
    const snapshot=await getCardInvoiceSnapshot(card,true,reference);
    const elapsed=performance.now()-start;
    const optimized=state.queries.length;
    expect(snapshot.invoices.map(shape)).toEqual(invoices.map(shape));
    expect(shape(snapshot.current)).toEqual(shape(current));
    expect(shape(snapshot.next)).toEqual(shape(next));
    expect(snapshot.overdue.map(shape)).toEqual(overdue.map(shape));
    expect(snapshot.invoices).toHaveLength(48);
    expect(snapshot.invoices.find((i:any)=>i.competencia==="2026-10")).toMatchObject({remainingAmount:"90.00",paidAmount:"60.00"});
    expect(snapshot.invoices.find((i:any)=>i.competencia==="2026-08")).toMatchObject({legacyPaidAmount:"150.00",requiresReview:1});
    expect(optimized).toBeLessThanOrEqual(12);
    expect(optimized).toBeLessThan(baseline/10);
    expect(state.queries.some(s=>/^UPDATE/i.test(s))).toBe(false);
    console.log("PERF isolated MySQL: 48 invoices; baseline SQL="+baseline+"; scoped SQL="+optimized+"; baseline ms="+baselineMs.toFixed(1)+"; warm scoped ms="+elapsed.toFixed(1));
  },60000);
  it("backfills only the requested card and preserves non-null cycles",async()=>{
    const otherBefore=await rows("SELECT * FROM cc_faturas WHERE cartaoId=2 ORDER BY id");
    await rows("INSERT INTO cc_gastos (cartaoId,valor,data,cicloFatura,invoiceId) VALUES (1,12.34,'2026-12-08 12:00:00',NULL,NULL),(2,33.33,'2026-12-08 12:00:00',NULL,NULL)");
    const before=await rows("SELECT id,cicloFatura FROM cc_gastos WHERE cartaoId=1 AND cicloFatura IS NOT NULL ORDER BY id");
    await rows("INSERT INTO cc_parcelamentos VALUES (100,1,'2026-12-26 12:00:00')");
    await rows("INSERT INTO cc_gastos (cartaoId,valor,data,parcelamentoId,numeroParcela,cicloFatura,invoiceId) VALUES (1,3.33,'2027-02-05 12:00:00',100,1,NULL,NULL),(1,3.33,'2027-03-05 12:00:00',100,2,NULL,NULL)");
    const result=await getCardInvoiceSnapshot(card,true,reference);
    expect(Number(result.current.remainingAmount)).toBe(162.34);
    expect((await rows("SELECT cicloFatura FROM cc_gastos WHERE parcelamentoId=100 ORDER BY numeroParcela")).map(x=>x.cicloFatura)).toEqual(["2027-01","2027-02"]);
    expect(await rows("SELECT id,cicloFatura FROM cc_gastos WHERE id IN ("+before.map(x=>Number(x.id)).join(",")+") ORDER BY id")).toEqual(before);
    expect(await rows("SELECT * FROM cc_faturas WHERE cartaoId=2 ORDER BY id")).toEqual(otherBefore);
    expect(await rows("SELECT cicloFatura,invoiceId FROM cc_gastos WHERE cartaoId=2 AND cicloFatura IS NULL")).toEqual([{cicloFatura:null,invoiceId:null}]);
  });
  it("recalculates immediately after an expense change without server balance cache",async()=>{
    const before=await getCardInvoiceSnapshot(card,true,reference);
    await rows("UPDATE cc_gastos SET valor=valor+1 WHERE cartaoId=1 AND invoiceId=? AND numeroParcela=1",[before.current.id]);
    const after=await getCardInvoiceSnapshot(card,true,reference);
    expect(Number(after.current.remainingAmount)).toBeCloseTo(Number(before.current.remainingAmount)+1,2);
    expect((await rows("SELECT remainingAmount FROM cc_faturas WHERE id=?",[after.current.id]))[0].remainingAmount).toBe(after.current.remainingAmount);
  });
  it("preserves unique legacy matching and leaves ambiguous payments unlinked",async()=>{
    const invoice=(await rows("SELECT id FROM cc_faturas WHERE cartaoId=1 AND competencia='2026-07'"))[0];
    await rows("UPDATE cc_gastos SET paga=1,dataOriginal=data,data='2026-08-06 14:15:00' WHERE invoiceId=?",[invoice.id]);
    await rows("INSERT INTO cc_pagamentos (cartaoId,invoiceId,valorPago,dataPagamento) VALUES (1,NULL,150,'2026-08-06 14:15:10')");
    const result=await getCardInvoiceSnapshot(card,true,reference);
    expect(result.invoices.find((i:any)=>i.id===invoice.id)).toMatchObject({paidAmount:"150.00",legacyPaidAmount:"0.00",remainingAmount:"0.00"});
    const other=(await rows("SELECT id FROM cc_faturas WHERE cartaoId=1 AND competencia='2026-06'"))[0];
    await rows("UPDATE cc_gastos SET paga=1,dataOriginal=data,data='2026-07-06 15:16:00' WHERE invoiceId=?",[other.id]);
    await rows("INSERT INTO cc_pagamentos (cartaoId,invoiceId,valorPago,dataPagamento) VALUES (1,NULL,150,'2026-07-06 15:16:01'),(1,NULL,150,'2026-07-06 15:16:02')");
    state.queries=[];
    const second=await getCardInvoiceSnapshot(card,true,reference);
    expect(state.queries.length).toBeLessThanOrEqual(14);
    expect(second.invoices.find((i:any)=>i.id===other.id)).toMatchObject({paidAmount:"0.00",legacyPaidAmount:"150.00"});
    expect(await rows("SELECT id FROM cc_pagamentos WHERE cartaoId=1 AND invoiceId IS NULL")).toHaveLength(2);
  });
  it("serializes simultaneous snapshots and creates missing cycles only once",async()=>{
    await rows("INSERT INTO cc_cartoes VALUES (3,11,25,5)");
    const newCard={...card,id:3};
    const [a,b]=await Promise.all([getCardInvoiceSnapshot(newCard,true,reference),getCardInvoiceSnapshot(newCard,true,reference)]);
    expect(a.invoices.map(shape)).toEqual(b.invoices.map(shape));
    expect(await rows("SELECT id FROM cc_faturas WHERE cartaoId=3")).toHaveLength(2);
  });
  it("rejects inconsistent cross-account links without changing balances",async()=>{
    const invoice=(await rows("SELECT id FROM cc_faturas WHERE cartaoId=1 AND competencia='2026-12'"))[0];
    await rows("INSERT INTO cc_pagamentos (cartaoId,invoiceId,valorPago,dataPagamento) VALUES (2,?,10,'2026-12-20 10:00:00')",[invoice.id]);
    const before=await rows("SELECT * FROM cc_faturas WHERE cartaoId=1 ORDER BY id");
    await expect(getCardInvoiceSnapshot(card,true,reference)).rejects.toThrow("Vínculo de fatura inconsistente");
    expect(await rows("SELECT * FROM cc_faturas WHERE cartaoId=1 ORDER BY id")).toEqual(before);
    await rows("DELETE FROM cc_pagamentos WHERE cartaoId=2 AND invoiceId=?",[invoice.id]);
  });
});
