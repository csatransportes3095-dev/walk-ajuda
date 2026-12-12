import {afterAll,beforeAll,beforeEach,describe,it,expect,vi} from "vitest";
import {drizzle} from "drizzle-orm/mysql2";
import {sql} from "drizzle-orm";
import {ensureLoanPixAttemptStorage} from "./validraPayments";
import {withLoanProtectedContractMutation,withLoanProtectedInstallmentMutation,runLoanFeeUpdateUnlessPixActive,assertNoUnresolvedLoanBankPayment} from "./paymentHistoryGuard";
import {withLoanPaymentTransaction} from "./paymentSettlement";
const enabled=process.env.LOAN_SETTLEMENT_TEST==="1";
const db=enabled?drizzle("mysql://loan_ci:loan_ci_only@127.0.0.1:3306/loan_ci"):null;
const run=(q:ReturnType<typeof sql>)=>db!.execute(q);
const drop=()=>run(sql`DROP TABLE IF EXISTS loanInstallments,loans`);
describe.runIf(enabled)("bank history protections on disposable localhost database",()=>{
 beforeAll(async()=>{await drop();await ensureLoanPixAttemptStorage(db);await run(sql`CREATE TABLE loans(id INT PRIMARY KEY) ENGINE=InnoDB`);await run(sql`CREATE TABLE loanInstallments(id INT PRIMARY KEY,loanId INT,status VARCHAR(32)) ENGINE=InnoDB`);});
 beforeEach(async()=>{await run(sql`DELETE FROM loan_pix_attempts`);await run(sql`DELETE FROM loanInstallments`);await run(sql`DELETE FROM loans`);await run(sql`INSERT INTO loans VALUES(1),(2)`);await run(sql`INSERT INTO loanInstallments VALUES(1,1,'pendente'),(2,2,'pendente')`);});
 afterAll(async()=>{if(db){try{await drop();}finally{await db.$client.end();}}});
 async function attempt(state:string,active:boolean){
 const q={customerId:1,loanId:1,installmentId:1,purpose:"full",amountCents:1000};
 await run(sql`INSERT INTO loan_pix_attempts(external_id,customer_id,loan_id,installment_id,active_installment_id,purpose,amount_cents,snapshot_json,reserved_at,valid_until,state) VALUES('loan_test',1,1,1,${active?1:null},'full',1000,${JSON.stringify(q)},'2026-12-04T12:00:00Z','2026-12-04T12:05:00Z',${state})`);
 }
 it("blocks destructive contract mutations with active or historical bank links",async()=>{
 await attempt("settled",false);const work=vi.fn();await expect(withLoanProtectedContractMutation(db,1,work)).rejects.toMatchObject({code:"CONFLICT"});expect(work).not.toHaveBeenCalled();
 await expect(withLoanProtectedContractMutation(db,2,async()=>true)).resolves.toBe(true);
 });
 it("blocks fee edits on linked settled installments",async()=>{
 await attempt("settled",false);const work=vi.fn();await expect(withLoanProtectedInstallmentMutation(db,1,work)).rejects.toMatchObject({code:"CONFLICT"});expect(work).not.toHaveBeenCalled();
 });
 it("freezes persisted automatic fee while the bank charge is unresolved",async()=>{
 await attempt("pending",true);const work=vi.fn().mockResolvedValue(1);await expect(runLoanFeeUpdateUnlessPixActive(db,1,work)).resolves.toBeNull();expect(work).not.toHaveBeenCalled();await expect(runLoanFeeUpdateUnlessPixActive(db,2,work)).resolves.toBe(1);
 });
 it("blocks competing manual receipts while a bank attempt is unresolved, regardless of mode",async()=>{
  const work=vi.fn();
  await attempt("pending",true);
  const manual=(id:number)=>withLoanPaymentTransaction(db,id,async tx=>{await assertNoUnresolvedLoanBankPayment(tx,id);work(id);});
  await expect(manual(1)).rejects.toMatchObject({code:"CONFLICT"});
  expect(work).not.toHaveBeenCalled();
  await manual(2);expect(work).toHaveBeenCalledWith(2);
  await run(sql`UPDATE loan_pix_attempts SET state='released',active_installment_id=NULL`);
  await manual(1);expect(work).toHaveBeenCalledWith(1);
 });
 it("blocks competing manual receipts when late bank activity requires review",async()=>{
  await attempt("released",false);
  await run(sql`UPDATE loan_pix_attempts SET review_reason='bank_activity_after_release'`);
  await expect(withLoanPaymentTransaction(db,1,tx=>assertNoUnresolvedLoanBankPayment(tx,1))).rejects.toMatchObject({code:"CONFLICT"});
 });
 it("keeps authorization toggle available after historical charges but not during active ones",async()=>{
 await attempt("pending",true);const work=vi.fn().mockResolvedValue(true);await expect(withLoanProtectedContractMutation(db,1,work,"active")).rejects.toMatchObject({code:"CONFLICT"});await run(sql`UPDATE loan_pix_attempts SET state='settled',active_installment_id=NULL`);await expect(withLoanProtectedContractMutation(db,1,work,"active")).resolves.toBe(true);
 });
});
