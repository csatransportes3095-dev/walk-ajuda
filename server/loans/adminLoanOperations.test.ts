import {afterAll,beforeAll,beforeEach,describe,it,expect,vi} from "vitest";
import {drizzle} from "drizzle-orm/mysql2";
import {sql} from "drizzle-orm";
import {archiveLoanAdminEntity,restoreLoanAdminEntity,readLoanAdminArchiveIds,ensureLoanAdminArchiveStorage,collectManualLoanPixEvidence,releaseVerifiedLoanPixForManualSettlement} from "./adminLoanOperations";
import {withLoanPaymentTransaction} from "./paymentSettlement";
import {assertNoUnresolvedLoanBankPayment} from "./paymentHistoryGuard";
const enabled=process.env.LOAN_SETTLEMENT_TEST==="1";
const db=enabled?drizzle("mysql://loan_ci:loan_ci_only@127.0.0.1:3306/loan_ci"):null;
const run=(q:ReturnType<typeof sql>)=>db!.execute(q);
const drop=()=>run(sql`DROP TABLE IF EXISTS loan_admin_archives,loanInstallments,loans,loanClients`);
describe.runIf(enabled)("manual settlement and reversible admin archive",()=>{
 beforeAll(async()=>{await drop();await ensureLoanAdminArchiveStorage(db);await run(sql`CREATE TABLE loanClients(id INT PRIMARY KEY) ENGINE=InnoDB`);await run(sql`CREATE TABLE loans(id INT PRIMARY KEY,clientId INT,status VARCHAR(32)) ENGINE=InnoDB`);await run(sql`CREATE TABLE loanInstallments(id INT PRIMARY KEY,loanId INT,status VARCHAR(32)) ENGINE=InnoDB`);});
 beforeEach(async()=>{await run(sql`DELETE FROM loan_pix_attempts`);await run(sql`DELETE FROM loan_admin_archives`);await run(sql`DELETE FROM loanInstallments`);await run(sql`DELETE FROM loans`);await run(sql`DELETE FROM loanClients`);await run(sql`INSERT INTO loanClients VALUES(1),(2)`);await run(sql`INSERT INTO loans VALUES(1,1,'aprovado'),(2,2,'pago')`);await run(sql`INSERT INTO loanInstallments VALUES(1,1,'pendente'),(2,2,'pago')`);});
 afterAll(async()=>{if(db){try{await run(sql`DELETE FROM loan_pix_attempts`);await drop();}finally{await db.$client.end();}}});
 async function attempt(state:string,active=true,id=1){
  const q={customerId:id,loanId:id,installmentId:id,purpose:"full",amountCents:1000};
  await run(sql`INSERT INTO loan_pix_attempts(external_id,customer_id,loan_id,installment_id,active_installment_id,purpose,amount_cents,snapshot_json,reserved_at,valid_until,state) VALUES(${"loan_test"+id},${id},${id},${id},${active?id:null},'full',1000,${JSON.stringify(q)},'2026-12-04T12:00:00Z','2026-12-04T12:05:30Z',${state})`);
 }
 const charge={id:"chg_"+"a".repeat(32),external_id:"loan_test1",status:"expired",amount:"10.00",pix_copy_paste:null,qr_code_png_base64:null,expires_at:"2026-12-04T12:05:00Z",updated_at:"2026-12-04T12:06:00Z",payment:null,amount_refunded:"0.00"};
 const bank=(v:any=charge)=>({getCharge:vi.fn().mockResolvedValue(v),getChargeByExternalId:vi.fn().mockResolvedValue(v)});
 async function manual(provider=bank()){
  const evidence=await collectManualLoanPixEvidence(db,1,provider);
  return withLoanPaymentTransaction(db,1,async tx=>{
   await releaseVerifiedLoanPixForManualSettlement(tx,1,evidence);
   await assertNoUnresolvedLoanBankPayment(tx,1);
   await tx.execute(sql`UPDATE loanInstallments SET status='pago' WHERE id=1`);
  });
 }
 it("releases a bank-confirmed expired unpaid charge and keeps its reference",async()=>{
  await attempt("pending");await manual();
  const [r]=await run(sql`SELECT state,charge_id,active_installment_id FROM loan_pix_attempts`);
  expect((r as any[])[0]).toMatchObject({state:"released",charge_id:charge.id,active_installment_id:null});
 });
 it("does not contact the bank for a reservation that never got POST permission",async()=>{
  await attempt("reserved");const provider=bank();await manual(provider);
  expect(provider.getChargeByExternalId).not.toHaveBeenCalled();
 });
 it.each([{status:"pending"},{amount:"9.99"},{external_id:"wrong"},{amount_refunded:"1.00"},{paid_after_expiration:true},{payment:{amount:"10.00",end_to_end_id:"E_TEST",paid_at:"2026-12-04T12:02:00Z"}}])("keeps the guard for unsafe bank evidence %j",async patch=>{
  await attempt("pending");await expect(manual(bank({...charge,...patch}))).rejects.toMatchObject({code:"CONFLICT"});
 });
 it("keeps the guard when the bank is unavailable",async()=>{
  await attempt("pending");const provider=bank();provider.getChargeByExternalId.mockRejectedValue(new Error("offline"));await expect(manual(provider)).rejects.toMatchObject({code:"CONFLICT"});
 });
 it("keeps a concurrent paid observation intact",async()=>{
  await attempt("pending");const evidence=await collectManualLoanPixEvidence(db,1,bank());
  await run(sql`UPDATE loan_pix_attempts SET state='awaiting_settlement'`);
  await expect(withLoanPaymentTransaction(db,1,async tx=>{await releaseVerifiedLoanPixForManualSettlement(tx,1,evidence);await assertNoUnresolvedLoanBankPayment(tx,1);})).rejects.toMatchObject({code:"CONFLICT"});
 });
 it("archives a paid contract with historical bank references without deleting rows",async()=>{
  await attempt("settled",false,2);await archiveLoanAdminEntity(db,"loan",2,"test");
  expect(await readLoanAdminArchiveIds(db,"loan")).toEqual(new Set([2]));
  const [r]=await run(sql`SELECT id FROM loanInstallments WHERE loanId=2`);expect(r).toHaveLength(1);
  await restoreLoanAdminEntity(db,"loan",2,"test");expect(await readLoanAdminArchiveIds(db,"loan")).toEqual(new Set());
 });
 it("blocks archive of open contracts and their clients",async()=>{
  await expect(archiveLoanAdminEntity(db,"loan",1,"test")).rejects.toMatchObject({code:"CONFLICT"});
  await expect(archiveLoanAdminEntity(db,"client",1,"test")).rejects.toMatchObject({code:"CONFLICT"});
 });
 it("archives and restores clients with only completed contracts",async()=>{
  await archiveLoanAdminEntity(db,"client",2,"test");expect(await readLoanAdminArchiveIds(db,"client")).toEqual(new Set([2]));
  await restoreLoanAdminEntity(db,"client",2,"test");expect(await readLoanAdminArchiveIds(db,"client")).toEqual(new Set());
 });
 it("shows a previously archived contract again if reopened",async()=>{
  await archiveLoanAdminEntity(db,"loan",2,"test");await run(sql`UPDATE loans SET status='aprovado' WHERE id=2`);
  expect(await readLoanAdminArchiveIds(db,"loan")).toEqual(new Set());
 });
 it("does not hide completed contracts with unresolved bank references",async()=>{
  await attempt("review",true,2);
  await expect(archiveLoanAdminEntity(db,"loan",2,"test")).rejects.toMatchObject({code:"CONFLICT"});
 });
});
