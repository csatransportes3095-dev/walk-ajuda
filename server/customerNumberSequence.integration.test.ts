import { describe,it,expect,beforeAll,beforeEach,afterAll } from "vitest";
import { createPool,type Pool } from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { sql } from "drizzle-orm";
import { assignCustomerNumber,generateNextCustomerNumber,withCustomerNumberAllocation } from "./customerNumberSequence";
const url=process.env.CUSTOMER_NUMBER_TEST_DB;
if(url){
  const parsed=new URL(url);
  if(parsed.protocol!=="mysql:"||parsed.hostname!=="127.0.0.1"||parsed.pathname!=="/customer_number_test"||parsed.username!=="root")
    throw new Error("Use only disposable localhost customer_number_test.");
}
let pool:Pool,otherPool:Pool;
type Db=Parameters<typeof assignCustomerNumber>[0];
let db:Db,otherDb:Db;
describe.skipIf(!url)("official customer number allocation with real MySQL",()=>{
  beforeAll(async()=>{
    // drizzle(URL) is the actual application's runtime connection shape.
    db=drizzle(url!) as Db;
    pool=createPool(url!);
    otherPool=createPool(url!);
    otherDb=drizzle(otherPool) as Db;
    await pool.query("CREATE TABLE customers (id INT PRIMARY KEY AUTO_INCREMENT,customerNumber INT NULL,name VARCHAR(128),phone VARCHAR(32),referredByPhone VARCHAR(32),updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,deletedAt TIMESTAMP NULL) ENGINE=InnoDB");
    await pool.query("CREATE TABLE fixtureOrders (id INT PRIMARY KEY,customerId INT,phone VARCHAR(32),orderNumber INT) ENGINE=InnoDB");
    await pool.query("CREATE TABLE fixtureCommissions (id INT PRIMARY KEY,customerId INT,amount INT,status VARCHAR(20)) ENGINE=InnoDB");
    await withCustomerNumberAllocation(db,async()=>undefined);
  },30000);
  beforeEach(async()=>{
    await pool.query("DROP TRIGGER IF EXISTS fixture_number_audit_failure");
    for(const table of ["fixtureOrders","fixtureCommissions","customerNumberChangeAudit","customers"])await pool.query("DELETE FROM "+table);
    await pool.query("INSERT INTO customers (id,customerNumber,name,phone,referredByPhone,deletedAt) VALUES (1,470,'Cliente A','11987654321',NULL,NULL),(2,471,'Na lixeira','11987654322',NULL,NOW()),(3,99080,'Cadastro fora de padrão','11987654323','11987654321',NULL),(4,NULL,'Sem número','11987654324',NULL,NULL),(5,99999,'Reservado','11987654325',NULL,NULL)");
    await pool.query("INSERT INTO fixtureOrders VALUES (1,3,'11987654323',123456)");
    await pool.query("INSERT INTO fixtureCommissions VALUES (1,3,5000,'liberado')");
  });
  afterAll(async()=>{
    if(pool)await pool.end();
    if(otherPool)await otherPool.end();
    // drizzle(URL) owns a callback pool, unlike a PromisePool.
    const client=(db as unknown as {$client?:{promise?:()=>{end:()=>Promise<void>};end?:()=>unknown}})?.$client;
    if(client?.promise)await client.promise().end();
    else if(client?.end)await client.end();
  });
  const regenerate=(id=3,old=99080,connection=db)=>assignCustomerNumber(connection,{customerId:id,expectedNumber:old,confirmed:true},"fixture-admin",true);
  const read=async(q:string)=>{const [rows]=await pool.query(q);return rows as Array<Record<string,unknown>>};
  it("replaces only the selected public number, preserving ID, phone, referral, orders and commissions",async()=>{
    const before=(await read("SELECT id,name,phone,referredByPhone FROM customers WHERE id=3"))[0];
    const orders=await read("SELECT * FROM fixtureOrders"),commissions=await read("SELECT * FROM fixtureCommissions");
    expect(await regenerate()).toMatchObject({success:true,customerId:3,previousNumber:99080,customerNumber:472,unchanged:false});
    expect((await read("SELECT id,name,phone,referredByPhone FROM customers WHERE id=3"))[0]).toEqual(before);
    expect(await read("SELECT * FROM fixtureOrders")).toEqual(orders);
    expect(await read("SELECT * FROM fixtureCommissions")).toEqual(commissions);
    expect(await read("SELECT customerId,previousNumber,newNumber,changedBy,changeKind FROM customerNumberChangeAudit")).toEqual([{customerId:3,previousNumber:99080,newNumber:472,changedBy:"fixture-admin",changeKind:"regenerated"}]);
    expect((await read("SELECT customerNumber FROM customers WHERE id IN (1,2,5) ORDER BY id")).map(r=>r.customerNumber)).toEqual([470,471,99999]);
  });
  it("blocks stale confirmations and a duplicate click, while old generation remains idempotent",async()=>{
    await regenerate();
    await expect(regenerate()).rejects.toThrow("mudou");
    expect(await assignCustomerNumber(db,{customerId:3},"fixture-admin")).toMatchObject({customerNumber:472,unchanged:true});
    expect(await read("SELECT id FROM customerNumberChangeAudit")).toHaveLength(1);
    await expect(assignCustomerNumber(db,{customerId:3,expectedNumber:472},"fixture-admin",true)).rejects.toThrow();
    await expect(regenerate(2,471)).rejects.toThrow("não encontrado");
  });
  it("does not reuse a retired ordinary number even when it becomes the first gap",async()=>{
    expect((await regenerate(1,470)).customerNumber).toBe(472);
    expect((await assignCustomerNumber(db,{customerId:4},"fixture-admin")).customerNumber).toBe(473);
    expect((await regenerate(3,99080)).customerNumber).toBe(474);
  });
  it("serializes correction, filling missing numbers and new customer creation across pools",async()=>{
    const results=await Promise.all([
      regenerate(),
      assignCustomerNumber(otherDb,{customerId:4},"fixture-admin"),
      withCustomerNumberAllocation(otherDb,async tx=>{
        const number=await generateNextCustomerNumber(tx);
        await tx.execute(sql`INSERT INTO customers(customerNumber,name,phone) VALUES (${number},'Novo','11987654326')`);
        return {customerNumber:number};
      }),
    ]);
    expect(results.map(r=>r.customerNumber).sort((a,b)=>a-b)).toEqual([472,473,474]);
    const duplicates=await read("SELECT customerNumber FROM customers WHERE customerNumber IS NOT NULL GROUP BY customerNumber HAVING COUNT(*)>1");
    expect(duplicates).toEqual([]);
  },20000);
  it("rolls back number and audit when the audit insert fails",async()=>{
    await pool.query("CREATE TRIGGER fixture_number_audit_failure BEFORE INSERT ON customerNumberChangeAudit FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='fixture rollback'");
    await expect(regenerate()).rejects.toThrow();
    expect((await read("SELECT customerNumber FROM customers WHERE id=3"))[0].customerNumber).toBe(99080);
    expect(await read("SELECT id FROM customerNumberChangeAudit")).toEqual([]);
    await pool.query("DROP TRIGGER fixture_number_audit_failure");
    expect((await regenerate()).customerNumber).toBe(472);
  });
  it("supports correction of zero and other legacy integers without allowing arbitrary new numbers",async()=>{
    await pool.query("UPDATE customers SET customerNumber=0 WHERE id=3");
    expect((await regenerate(3,0)).customerNumber).toBe(472);
  });
});
