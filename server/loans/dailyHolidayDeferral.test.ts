import {afterAll,beforeAll,beforeEach,describe,it,expect} from "vitest";
import {drizzle} from "drizzle-orm/mysql2";
import {sql} from "drizzle-orm";
import {nextDailyHolidayWorkday,planDailyHolidayDeferral,previewDailyHolidayDeferral,applyDailyHolidayDeferral} from "./dailyHolidayDeferral";
import {ensureLoanPixAttemptStorage} from "./validraPayments";
const holiday="2027-01-01",now=()=>new Date("2026-12-31T15:00:00Z");
const loan={id:1,clientId:1,clientName:"Fixture",paymentType:"diario",status:"aprovado",pixSentAt:"2026-12-30",workDays:"seg_sab",dueDate:"2027-01-02"};
const first={id:11,loanId:1,installmentNumber:1,dueDate:holiday,status:"pendente",amount:"25.50"};
const last={...first,id:12,installmentNumber:2,dueDate:"2027-01-02",amount:"24.50"};
describe("Daily holiday plan",()=>{
 it("moves only the selected installment after the last, skips Sundays for seg_sab and preserves cents",()=>{
  const input=[first,last],before=JSON.stringify(input);
  const plan=planDailyHolidayDeferral(holiday,[loan],input);
  expect(plan.eligible).toEqual([expect.objectContaining({installmentId:11,installmentNumber:1,oldDate:holiday,newDate:"2027-01-04",amount:"25.50",newFinalDate:"2027-01-04"})]);
  expect(plan.totalCents).toBe(2550);expect(JSON.stringify(input)).toBe(before);
  expect(nextDailyHolidayWorkday("2027-01-02","seg_dom")).toBe("2027-01-03");
  expect(nextDailyHolidayWorkday("2027-01-02","custom")).toBe("2027-01-03");
 });
 it("preserves paid, under review, linked PIX, proof and manual fee rows; does not move nondaily contracts",()=>{
  for(const row of [{...first,status:"pago"},{...first,status:"em_analise"},{...first,hasPixHistory:1},{...first,hasProofHistory:1},{...first,feeApplied:"1.00"},{...first,lateFeeAdminOverrideActive:1}]){
   const p=planDailyHolidayDeferral(holiday,[loan],[row,last]);expect(p.eligible).toHaveLength(0);expect(p.blocked).toHaveLength(1);
  }
  expect(planDailyHolidayDeferral(holiday,[{...loan,paymentType:"semanal"}],[first,last]).eligible).toHaveLength(0);
 });
 it("moves multiple eligible installments to distinct dates, leaves nonholiday rows and validates civil dates",()=>{
  const p=planDailyHolidayDeferral(holiday,[loan],[first,last,{...first,id:13,installmentNumber:3}]);
  expect(p.eligible.map(r=>r.newDate)).toEqual(["2027-01-04","2027-01-05"]);
  expect(p.eligible.every(r=>r.newFinalDate==="2027-01-05")).toBe(true);
  expect(()=>nextDailyHolidayWorkday("2027-02-30","seg_dom")).toThrow();
 });
});
const enabled=process.env.LOAN_SETTLEMENT_TEST==="1";
const db=enabled?drizzle("mysql://loan_ci:loan_ci_only@127.0.0.1:3306/loan_ci"):null;
const run=(q:ReturnType<typeof sql>)=>db!.execute(q);
const drop=()=>run(sql`DROP TABLE IF EXISTS loan_daily_holiday_deferrals,installmentProofs,loanInstallments,loans,loanClients`);
describe.runIf(enabled)("Holiday deferral on isolated localhost MySQL",()=>{
 beforeAll(async()=>{
  await drop();await ensureLoanPixAttemptStorage(db);
  await run(sql`CREATE TABLE loanClients(id INT PRIMARY KEY,name VARCHAR(100)) ENGINE=InnoDB`);
  await run(sql`CREATE TABLE loans(id INT PRIMARY KEY,clientId INT,paymentType VARCHAR(20),status VARCHAR(32),pixSentAt DATETIME NULL,workDays VARCHAR(20),dueDate VARCHAR(10),totalAmount DECIMAL(10,2),installments INT) ENGINE=InnoDB`);
  await run(sql`CREATE TABLE loanInstallments(id INT PRIMARY KEY,loanId INT,installmentNumber INT,dueDate VARCHAR(10),status VARCHAR(32),amount DECIMAL(10,2),originalAmount DECIMAL(10,2),feeApplied DECIMAL(10,2),paidAmount DECIMAL(10,2),paidAt DATETIME,paidBy VARCHAR(100),proofUrl TEXT,proofSentAt DATETIME,lateFeeAdminOverrideActive TINYINT DEFAULT 0,lateFeeAdminOverride DECIMAL(10,2),INDEX(loanId),INDEX(dueDate)) ENGINE=InnoDB`);
  await run(sql`CREATE TABLE installmentProofs(id INT AUTO_INCREMENT PRIMARY KEY,installmentId INT) ENGINE=InnoDB`);
 });
 beforeEach(async()=>{
  await run(sql`DELETE FROM loan_pix_attempts`);await run(sql`DELETE FROM installmentProofs`);await run(sql`DELETE FROM loanInstallments`);await run(sql`DELETE FROM loans`);await run(sql`DELETE FROM loanClients`);
  await run(sql`INSERT INTO loanClients VALUES(1,'Fixture A'),(2,'Fixture B')`);
  await run(sql`INSERT INTO loans VALUES(1,1,'diario','aprovado','2026-12-30','seg_sab','2027-01-02',50.00,2),(2,2,'semanal','aprovado','2026-12-30','seg_dom','2027-01-02',20.00,1)`);
  await run(sql`INSERT INTO loanInstallments(id,loanId,installmentNumber,dueDate,status,amount) VALUES(11,1,1,'2027-01-01','pendente',25.50),(12,1,2,'2027-01-02','pendente',24.50),(21,2,1,'2027-01-01','pendente',20.00)`);
 });
 afterAll(async()=>{if(db){try{await run(sql`DELETE FROM loan_pix_attempts`);await drop();}finally{await db.$client.end();}}});
 it("previews without writing, updates only dates and journal, and rejects double confirmation",async()=>{
  const [before]=await run(sql`SELECT * FROM loanInstallments ORDER BY id`);
  const p=await previewDailyHolidayDeferral(db,holiday,now());
  expect(p.eligible.map(r=>r.installmentId)).toEqual([11]);
  expect((await run(sql`SELECT * FROM loanInstallments ORDER BY id`))[0]).toEqual(before);
  expect(await applyDailyHolidayDeferral(db,holiday,p.signature,"fixture",now)).toMatchObject({count:1,totalCents:2550});
  const [after]=await run(sql`SELECT * FROM loanInstallments ORDER BY id`);
  expect(after).toEqual((before as any[]).map(r=>r.id===11?{...r,dueDate:"2027-01-04"}:r));
  const [contracts]=await run(sql`SELECT dueDate,totalAmount,installments FROM loans ORDER BY id`);
  expect(contracts).toEqual([{dueDate:"2027-01-04",totalAmount:"50.00",installments:2},{dueDate:"2027-01-02",totalAmount:"20.00",installments:1}]);
  const [journal]=await run(sql`SELECT installment_id,old_due_date,new_due_date,actor FROM loan_daily_holiday_deferrals`);
  expect(journal).toContainEqual({installment_id:11,old_due_date:holiday,new_due_date:"2027-01-04",actor:"fixture"});
  await expect(applyDailyHolidayDeferral(db,holiday,p.signature,"fixture",now)).rejects.toMatchObject({code:"CONFLICT"});
 });
 it("rejects a stale confirmation after a proof or payment is registered",async()=>{
  const p=await previewDailyHolidayDeferral(db,holiday,now());
  await run(sql`UPDATE loanInstallments SET status='em_analise' WHERE id=11`);
  await expect(applyDailyHolidayDeferral(db,holiday,p.signature,"fixture",now)).rejects.toMatchObject({code:"CONFLICT"});
  const [r]=await run(sql`SELECT dueDate FROM loanInstallments WHERE id=11`);expect(r).toEqual([{dueDate:holiday}]);
 });
 it("keeps bank-linked and proof-history installments out of the batch even in manual mode",async()=>{
  await run(sql`INSERT INTO loan_pix_attempts(external_id,customer_id,loan_id,installment_id,purpose,amount_cents,snapshot_json,reserved_at,valid_until,state) VALUES('fixture_holiday',1,1,11,'full',2550,'{}','2026-12-31T12:00:00Z','2026-12-31T12:05:00Z','released')`);
  let p=await previewDailyHolidayDeferral(db,holiday,now());expect(p.eligible).toHaveLength(0);expect(p.blocked[0].reason).toContain("PIX");
  await run(sql`DELETE FROM loan_pix_attempts`);await run(sql`INSERT INTO installmentProofs(installmentId) VALUES(11)`);
  p=await previewDailyHolidayDeferral(db,holiday,now());expect(p.eligible).toHaveLength(0);expect(p.blocked[0].reason).toContain("comprovante");
 });
 it("rejects retroactive dates and same-day changes after 18h in São Paulo",async()=>{
  await expect(previewDailyHolidayDeferral(db,"2026-12-30",now())).rejects.toMatchObject({code:"BAD_REQUEST"});
  await expect(previewDailyHolidayDeferral(db,"2026-12-31",new Date("2026-12-31T21:00:00Z"))).rejects.toMatchObject({code:"BAD_REQUEST"});
 });
});
