import {afterAll,beforeAll,beforeEach,describe,it,expect} from "vitest";
import {drizzle} from "drizzle-orm/mysql2";
import {sql} from "drizzle-orm";
import {withLoanProtectedContractMutation} from "./paymentHistoryGuard";
import {withLoanPaymentTransaction} from "./paymentSettlement";
import {ensureLoanPixAttemptStorage} from "./validraPayments";
import {ensureManualInterestJournal,recordManualInterestRenewal,reverseLinkedManualInterest} from "./manualInterestReversal";

const enabled=process.env.LOAN_SETTLEMENT_TEST==="1";
const db=enabled?drizzle("mysql://loan_ci:loan_ci_only@127.0.0.1:3306/loan_ci"):null;
const run=(q:ReturnType<typeof sql>)=>db!.execute(q);
const rows=async(q:ReturnType<typeof sql>)=>(await run(q))[0] as any[];
const drop=()=>run(sql`DROP TABLE IF EXISTS loan_manual_interest_journal,installmentProofs,financialSales,loanInstallments,loans`);
describe.runIf(enabled)("linked manual interest reversal on disposable localhost CI database",()=>{
  beforeAll(async()=>{
    await drop();await ensureLoanPixAttemptStorage(db);await ensureManualInterestJournal(db);
    await run(sql`CREATE TABLE loans(id INT PRIMARY KEY,clientId INT,status VARCHAR(32),dueDate VARCHAR(10),interestOnlyCount INT,amount DECIMAL(10,2),interestRate DECIMAL(5,2),installments INT,paymentType VARCHAR(16),interestOnlyEnabled INT) ENGINE=InnoDB`);
    await run(sql`CREATE TABLE loanInstallments(id INT AUTO_INCREMENT PRIMARY KEY,loanId INT,installmentNumber INT,dueDate VARCHAR(10),amount DECIMAL(10,2),originalAmount DECIMAL(10,2),feeApplied DECIMAL(10,2),status VARCHAR(32),paidAt DATETIME,paidBy VARCHAR(100),paidAmount DECIMAL(10,2),proofUrl TEXT,proofSentAt DATETIME,notes TEXT) ENGINE=InnoDB`);
    await run(sql`CREATE TABLE financialSales(id INT AUTO_INCREMENT PRIMARY KEY,saleValue INT,status VARCHAR(32),notes TEXT) ENGINE=InnoDB`);
    await run(sql`CREATE TABLE installmentProofs(id INT AUTO_INCREMENT PRIMARY KEY,installmentId INT) ENGINE=InnoDB`);
  });
  beforeEach(async()=>{
    for(const table of ["loan_manual_interest_journal","installmentProofs","financialSales","loanInstallments","loans","loan_pix_attempts"]){
      await run(sql`DELETE FROM ${sql.identifier(table)}`);
    }
    await run(sql`INSERT INTO loans VALUES(1,7,'aprovado','2099-12-04',0,1000,20,1,'mensal',1)`);
    await run(sql`INSERT INTO loanInstallments(id,loanId,installmentNumber,dueDate,amount,status,paidAmount,paidBy) VALUES(1,1,1,'2099-12-04',1200,'pendente',NULL,NULL),(2,1,2,'2099-11-04',100,'pago',100,'ADM')`);
  });
  afterAll(async()=>{if(db){try{await drop();}finally{await db.$client.end();}}});
  async function renew(){
    return withLoanPaymentTransaction(db,1,async(tx,{loan,installment})=>{
      await tx.execute(sql`UPDATE loanInstallments SET status='pago_juros',paidAt=NOW(),paidBy='ADM',paidAmount=200 WHERE id=1`);
      const [next]=await tx.execute(sql`INSERT INTO loanInstallments(loanId,installmentNumber,dueDate,amount,status) VALUES(1,3,'2100-01-03',1200,'pendente')`);
      const [sale]=await tx.execute(sql`INSERT INTO financialSales(saleValue,status,notes) VALUES(20000,'pago','Juros')`);
      await tx.execute(sql`UPDATE loans SET status='aguardando_pagamento',dueDate='2100-01-03',interestOnlyCount=1 WHERE id=1`);
      await recordManualInterestRenewal(tx,{loan,source:installment,renewalId:Number(next.insertId),saleId:Number(sale.insertId),amountCents:20000});
      return {renewalId:Number(next.insertId),saleId:Number(sale.insertId)};
    });
  }
  const reverse=()=>withLoanProtectedContractMutation(db,1,tx=>reverseLinkedManualInterest(tx,1,1,"ADM"));
  async function snapshot(){return {loans:await rows(sql`SELECT * FROM loans ORDER BY id`),inst:await rows(sql`SELECT * FROM loanInstallments ORDER BY id`),sales:await rows(sql`SELECT * FROM financialSales ORDER BY id`),journal:await rows(sql`SELECT * FROM loan_manual_interest_journal ORDER BY id`)};}
  it("blocks legacy interest reversals without exact journal links and leaves history unchanged",async()=>{
    await run(sql`UPDATE loanInstallments SET status='pago_juros',paidAmount=200 WHERE id=1`);
    const before=await snapshot();await expect(reverse()).rejects.toMatchObject({code:"PRECONDITION_FAILED"});expect(await snapshot()).toEqual(before);
  });
  it("reverses only the exact unused successor and cancels the linked revenue without deleting the receipt history",async()=>{
    const link=await renew();const before=await snapshot();
    await expect(reverse()).resolves.toEqual({ok:true});
    const after=await snapshot();
    expect(after.inst.map(i=>i.id)).toEqual([1,2]);
    expect(after.inst[0].status).toBe("pendente");expect(after.inst[0].paidAmount).toBeNull();
    expect(after.inst[1]).toEqual(before.inst[1]);
    expect(after.sales[0].id).toBe(link.saleId);expect(after.sales[0].status).toBe("cancelado");
    expect(after.journal[0].renewal_id).toBe(link.renewalId);expect(after.journal[0].reversed_at).not.toBeNull();
    expect(after.loans[0].dueDate).toBe("2099-12-04");expect(after.loans[0].interestOnlyCount).toBe(0);
    await expect(reverse()).rejects.toMatchObject({code:"PRECONDITION_FAILED"});
  });
  it("blocks reversal after any later installment modification",async()=>{
    const link=await renew();await run(sql`UPDATE loanInstallments SET amount=1250 WHERE id=${link.renewalId}`);
    const before=await snapshot();await expect(reverse()).rejects.toMatchObject({code:"PRECONDITION_FAILED"});expect(await snapshot()).toEqual(before);
  });
  it("blocks reversal after a linked receipt or financial change",async()=>{
    const link=await renew();await run(sql`INSERT INTO installmentProofs(installmentId) VALUES(${link.renewalId})`);
    await expect(reverse()).rejects.toMatchObject({code:"PRECONDITION_FAILED"});
    await run(sql`DELETE FROM installmentProofs`);await run(sql`UPDATE financialSales SET saleValue=20100 WHERE id=${link.saleId}`);
    await expect(reverse()).rejects.toMatchObject({code:"PRECONDITION_FAILED"});
    expect((await snapshot()).inst[0].status).toBe("pago_juros");
  });
  it("rolls back the whole reversal when its transaction fails",async()=>{
    await renew();const before=await snapshot();
    await expect(withLoanProtectedContractMutation(db,1,async tx=>{await reverseLinkedManualInterest(tx,1,1,"ADM");throw new Error("simulated failure");})).rejects.toThrow("simulated failure");
    expect(await snapshot()).toEqual(before);
  });
});
