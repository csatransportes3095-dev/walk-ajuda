import { describe,it,expect } from "vitest";
import {readFileSync} from "node:fs";
import {filterCustomerVisibleLoans} from "./loans/adminLoanOperations";
const router=readFileSync("server/routers/loans.ts","utf8");
const list=router.slice(router.indexOf("  getClientLoanInfo:"),router.indexOf("  getClientInstallments:"));
const detail=router.slice(router.indexOf("  getClientInstallments:"),router.indexOf("  getLoanPixStatus:"));
describe("customer archive visibility",()=>{
 it("filters only owned loans before returning customer history and next installment",()=>{
  expect(list).toContain("requireLoanRouteAccess(db, input.token)");
  expect(list).toContain("WHERE l.clientId IN (${relatedClientIdsSql})");
  expect(list).toContain("const customerVisibleLoans = await filterCustomerVisibleLoans(db, loans)");
  expect(list).toContain("const loansWithStatus = customerVisibleLoans.map");
  expect(list).toContain("loans: loansWithStatus");
  expect(list).toContain("const visibleLoanIds = customerVisibleLoans.map");
  expect(list).toContain("const allLoans = loans;");
  expect(list).toContain("getCustomerH2ScoreSummary");
 });
 it("denies direct installment lookup of archived loans",()=>{
  expect(detail).toContain("await requireLoanRouteAccess(db, input.token)");
  expect(detail).toContain("AND clientId IN");
  expect(detail).toContain("const visibleLoans = await filterCustomerVisibleLoans(db, loans)");
  expect(detail).toContain('if (!visibleLoans.length) throw new TRPCError({ code: "NOT_FOUND" });');
  expect(detail.indexOf("if (!visibleLoans.length)")).toBeLessThan(detail.indexOf("const rawInstallments"));
 });
 it("does not query archives for an empty list",async()=>{expect(await filterCustomerVisibleLoans(null,[])).toEqual([]);});
 it("fails closed if archive lookup fails",async()=>{
  await expect(filterCustomerVisibleLoans({execute:async()=>{throw new Error("archive unavailable")}},[{id:1}])).rejects.toThrow("archive unavailable");
 });
});
