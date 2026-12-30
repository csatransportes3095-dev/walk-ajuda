import {afterAll,beforeAll,beforeEach,describe,it,expect,vi} from "vitest";
import {drizzle} from "drizzle-orm/mysql2";
import {sql} from "drizzle-orm";
import {archiveLoanAdminEntity,restoreLoanAdminEntity,readLoanAdminArchiveIds,filterCustomerVisibleLoans,ensureLoanAdminArchiveStorage,collectManualLoanPixEvidence,releaseVerifiedLoanPixForManualSettlement,closeLoanAdminEntity,ensureExternalLoanReceiptStorage,assertOrRecordExternalLoanReceipt,readLoanIdsPaidOnBrazilDate,type ManualBankObservation} from "./adminLoanOperations";
import {withLoanPaymentTransaction} from "./paymentSettlement";
import {assertNoUnresolvedLoanBankPayment} from "./paymentHistoryGuard";
const enabled=process.env.LOAN_SETTLEMENT_TEST==="1";
const db=enabled?drizzle("mysql://loan_ci:loan_ci_only@127.0.0.1:3306/loan_ci"):null;
const run=(q:ReturnType<typeof sql>)=>db!.execute(q);
const drop=()=>run(sql`DROP TABLE IF EXISTS loan_payment_reference_claims,loan_admin_external_receipts,loan_admin_closures,loan_admin_archives,loanInstallments,loans,loanClients`);
describe.runIf(enabled)("manual settlement and reversible admin archive",()=>{
 beforeAll(async()=>{await drop();await ensureLoanAdminArchiveStorage(db);await ensureExternalLoanReceiptStorage(db);await run(sql`CREATE TABLE loanClients(id INT PRIMARY KEY) ENGINE=InnoDB`);await run(sql`CREATE TABLE loans(id INT PRIMARY KEY,clientId INT,status VARCHAR(32),updatedAt DATETIME DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB`);await run(sql`CREATE TABLE loanInstallments(id INT PRIMARY KEY,loanId INT,status VARCHAR(32),paidAt DATETIME NULL,paidBy VARCHAR(64) NULL) ENGINE=InnoDB`);});
 beforeEach(async()=>{await run(sql`DELETE FROM loan_pix_attempts`);await run(sql`DELETE FROM loan_admin_archives`);await run(sql`DELETE FROM loan_admin_closures`);await run(sql`DELETE FROM loan_admin_external_receipts`);await run(sql`DELETE FROM loan_payment_reference_claims`);await run(sql`DELETE FROM loanInstallments`);await run(sql`DELETE FROM loans`);await run(sql`DELETE FROM loanClients`);await run(sql`INSERT INTO loanClients VALUES(1),(2)`);await run(sql`INSERT INTO loans(id,clientId,status) VALUES(1,1,'aprovado'),(2,2,'pago')`);await run(sql`INSERT INTO loanInstallments(id,loanId,status) VALUES(1,1,'pendente'),(2,2,'pago')`);});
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
 it("lists confirmed full and interest-only payments on the Brazilian civil day, regardless of payment channel, without changing any row",async()=>{
  // UTC timestamps: 03:00 on Dec 20 is local midnight; 03:00 on Dec 21 is the next day.
  await run(sql`DELETE FROM loanInstallments`);
  await run(sql`INSERT INTO loanInstallments(id,loanId,status,paidAt,paidBy) VALUES
    (1,101,'pago_juros','2026-12-20 20:59:32','ValidraPay'),
    (2,102,'pago_juros','2026-12-20 03:00:00','admin'),
    (3,103,'pago','2026-12-21 02:59:59','ValidraPay'),
    (4,104,'pago','2026-12-20 14:00:00','admin'),
    (5,101,'pago_juros','2026-12-20 21:00:00','admin'),
    (6,101,'pendente',NULL,NULL),
    (7,105,'pago_juros','2026-12-20 02:59:59','admin'),
    (8,106,'pago','2026-12-21 03:00:00','admin'),
    (9,107,'em_analise','2026-12-20 15:00:00',NULL),
    (10,108,'pendente','2026-12-20 15:00:00',NULL),
    (11,109,'recusado','2026-12-20 15:00:00',NULL),
    (12,110,'pago_juros',NULL,'admin'),
    (13,111,'cancelado','2026-12-20 15:00:00',NULL),
    (14,112,'atrasado','2026-12-20 15:00:00',NULL)`);
  const [before]=await run(sql`SELECT * FROM loanInstallments ORDER BY id`);
  expect(await readLoanIdsPaidOnBrazilDate(db,"2026-12-20")).toEqual(new Set([101,102,103,104]));
  expect(await readLoanIdsPaidOnBrazilDate(db,"2026-12-19")).toEqual(new Set([105]));
  expect(await readLoanIdsPaidOnBrazilDate(db,"2026-12-21")).toEqual(new Set([106]));
  expect(await readLoanIdsPaidOnBrazilDate(db,"2026-12-22")).toEqual(new Set());
  const [after]=await run(sql`SELECT * FROM loanInstallments ORDER BY id`);
  expect(after).toEqual(before);
 });
 it("releases a bank-confirmed expired unpaid charge and keeps its reference",async()=>{
  await attempt("pending");await manual();
  const [r]=await run(sql`SELECT state,charge_id,active_installment_id FROM loan_pix_attempts`);
  expect((r as any[])[0]).toMatchObject({state:"released",charge_id:charge.id,active_installment_id:null});
 });
 it.each(["pending","review"])("permits ordinary manual settlement of a verified expired unpaid PIX beyond the original quote window (%s)",async state=>{
  await attempt(state);
  if(state==="review")await run(sql`UPDATE loan_pix_attempts SET review_reason='provider_expiry_mismatch',charge_id=${charge.id}`);
  const provider=bank({...charge,expires_at:"2026-12-04T12:06:00Z"});
  await manual(provider);
  const [r]=await run(sql`SELECT state,charge_id,active_installment_id,review_reason FROM loan_pix_attempts`);
  expect((r as any[])[0]).toMatchObject({state:"released",charge_id:charge.id,active_installment_id:null,review_reason:"verified_unpaid_before_manual"});
  const [inst]=await run(sql`SELECT status FROM loanInstallments WHERE id=1`);
  expect((inst as any[])[0].status).toBe("pago");
 });
 it("does not clear a financial review even with terminal unpaid provider response",async()=>{
  await attempt("review");await run(sql`UPDATE loan_pix_attempts SET review_reason='financial_quote_changed',charge_id=${charge.id}`);
  await expect(manual(bank({...charge,expires_at:"2026-12-04T12:06:00Z"}))).rejects.toMatchObject({code:"CONFLICT"});
  const [inst]=await run(sql`SELECT status FROM loanInstallments WHERE id=1`);
  expect((inst as any[])[0].status).toBe("pendente");
 });
 it("does not release a prior expiry review with recorded bank money",async()=>{
  await attempt("review");await run(sql`UPDATE loan_pix_attempts SET review_reason='provider_expiry_mismatch',charge_id=${charge.id},paid_end_to_end_id='E_PREVIOUS'`);
  await expect(manual(bank({...charge,expires_at:"2026-12-04T12:06:00Z"}))).rejects.toMatchObject({code:"CONFLICT"});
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
 it("hides ADM deleted loans in customer list and direct lookup, preserving bank and installment records",async()=>{
  await attempt("pending");
  await closeLoanAdminEntity(db,1,"ADM","Exclusao administrativa autorizada",true);
  const [owned]=await run(sql`SELECT * FROM loans ORDER BY id`);
  expect((await filterCustomerVisibleLoans(db,owned as any[])).map(row=>Number(row.id))).toEqual([2]);
  expect(await filterCustomerVisibleLoans(db,[{id:"1"}])).toEqual([]);
  const [inst]=await run(sql`SELECT status FROM loanInstallments WHERE loanId=1`);
  expect((inst as any[])[0]).toMatchObject({status:"pendente"});
  const [bank]=await run(sql`SELECT state,active_installment_id FROM loan_pix_attempts WHERE loan_id=1`);
  expect((bank as any[])[0]).toMatchObject({state:"pending",active_installment_id:1});
  await restoreLoanAdminEntity(db,"loan",1,"ADM");
  expect((await filterCustomerVisibleLoans(db,owned as any[])).map(row=>Number(row.id))).toEqual([1,2]);
 });
 it("preserves ordinary cancelled and paid history and the existing reopening policy",async()=>{
  await closeLoanAdminEntity(db,1,"ADM","Cancelamento sem exclusao",false);
  expect(await filterCustomerVisibleLoans(db,[{id:1},{id:2}])).toEqual([{id:1},{id:2}]);
  await archiveLoanAdminEntity(db,"loan",2,"ADM");
  expect(await filterCustomerVisibleLoans(db,[{id:1},{id:"2"}])).toEqual([{id:1}]);
  expect(await readLoanAdminArchiveIds(db,"loan",[1])).toEqual(new Set());
  expect(await readLoanAdminArchiveIds(db,"loan",[2])).toEqual(new Set([2]));
  await run(sql`UPDATE loans SET status='aprovado' WHERE id=2`);
  expect(await filterCustomerVisibleLoans(db,[{id:2}])).toEqual([{id:2}]);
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

 it("closes and archives a contract with pending bank PIX without changing installments",async()=>{
  await attempt("pending");
  const result=await closeLoanAdminEntity(db,1,"ADM","Encerramento autorizado",true);
  expect(result).toMatchObject({status:"cancelado",archived:true,bankPending:1});
  expect(await readLoanAdminArchiveIds(db,"loan")).toEqual(new Set([1]));
  const [inst]=await run(sql`SELECT status FROM loanInstallments WHERE id=1`);
  expect((inst as any[])[0].status).toBe("pendente");
  await expect(archiveLoanAdminEntity(db,"client",1,"ADM")).rejects.toMatchObject({code:"CONFLICT"});
 });
 it("records attested external receipt even during a bank outage, preserving pending bank reference",async()=>{
  await attempt("pending");const provider=bank();provider.getChargeByExternalId.mockRejectedValue(new Error("offline"));
  const observations:ManualBankObservation[]=[];
  const evidence=await collectManualLoanPixEvidence(db,1,provider,observations);
  await withLoanPaymentTransaction(db,1,async tx=>{
   await releaseVerifiedLoanPixForManualSettlement(tx,1,evidence);
   await assertOrRecordExternalLoanReceipt(tx,1,1,10,"ADM",{reference:"REC-123456",confirmed:true},observations);
   await tx.execute(sql`UPDATE loanInstallments SET status='pago' WHERE id=1`);
  });
  const [a]=await run(sql`SELECT state FROM loan_pix_attempts`);expect((a as any[])[0].state).toBe("pending");
  await expect(withLoanPaymentTransaction(db,2,tx=>assertOrRecordExternalLoanReceipt(tx,2,2,10,"ADM",{reference:"rec-123456",confirmed:true},[]))).rejects.toMatchObject({code:"CONFLICT"});
 });
 it("rejects external receipt if the provider confirms money",async()=>{
  await attempt("pending");const observations:ManualBankObservation[]=[];
  await collectManualLoanPixEvidence(db,1,bank({...charge,status:"paid",payment:{amount:"10.00",end_to_end_id:"E_TEST",paid_at:"2026-12-04T12:02:00Z"}}),observations);
  await expect(withLoanPaymentTransaction(db,1,tx=>assertOrRecordExternalLoanReceipt(tx,1,1,10,"ADM",{reference:"REC-654321",confirmed:true},observations))).rejects.toMatchObject({code:"CONFLICT"});
 });

});
