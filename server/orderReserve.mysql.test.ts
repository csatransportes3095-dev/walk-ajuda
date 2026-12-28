import {describe,it,expect,beforeAll,afterAll,vi} from "vitest";
import {createPool,createConnection,type Pool} from "mysql2/promise";
import {drizzle} from "drizzle-orm/mysql2";
import {migrateOrderReserve} from "../scripts/apply-order-reserve-migration";
import {changeOrderReserve,customerReserveSummary,listOrderReserves,readOrderReserveHistory,getOrderReserveNotice} from "./orderReserve";

const url=process.env.H2_RESERVE_TEST_DB_URL;
let pool:Pool,db:any;
const phoneA="11999990001",phoneB="11999990002";
const tokenA="fixture-a-"+ "a".repeat(48),tokenB="fixture-b-"+ "b".repeat(48);
const request={registrationId:101,orderNumber:1001,customerPhone:phoneA,cpToken:tokenA};
async function q(statement:string,params:any[]=[]){return (await pool.query(statement,params))[0] as any;}
const cmd=(id:number,action:any,expectedRevision:number,registrationId=101,label?:string)=>changeOrderReserve(db,{registrationId,id,action,expectedRevision,label},"fixture-admin");
describe.skipIf(!url)("real isolated MySQL warranty workflow",()=>{
  beforeAll(async()=>{
    if(url!=="mysql://root:isolated-reserve@127.0.0.1:3306/h2_reserve_test")throw Error("Disposable local fixture required");
    vi.stubEnv("H2_CUSTOMER_OTP_V2_ENABLED","false");
    pool=createPool({host:"127.0.0.1",user:"root",password:"isolated-reserve",database:"h2_reserve_test",connectionLimit:6});db=drizzle(pool);
    await q("CREATE TABLE orderAdditionalLogins (id INT PRIMARY KEY AUTO_INCREMENT,registrationId INT NOT NULL,displayOrder INT NOT NULL,label VARCHAR(80),customerPhone VARCHAR(32) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci NOT NULL,loginPhone VARCHAR(64),loginEmail VARCHAR(320),loginPassword VARCHAR(256),authCode VARCHAR(512),releasedToClient INT NOT NULL DEFAULT 0,INDEX idx_registration (registrationId,displayOrder)) ENGINE=InnoDB");
    await q("CREATE TABLE orderStatusHistory (id INT PRIMARY KEY AUTO_INCREMENT,registrationId INT NOT NULL,orderNumber INT,customerPhone VARCHAR(32) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,status VARCHAR(64),approval VARCHAR(16) DEFAULT 'approved',createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,INDEX idx_order (registrationId,createdAt,id)) ENGINE=InnoDB");
    await q("CREATE TABLE customers (id INT PRIMARY KEY AUTO_INCREMENT,phone VARCHAR(32) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci UNIQUE,name VARCHAR(128),blocked INT NOT NULL DEFAULT 0,deletedAt TIMESTAMP NULL) ENGINE=InnoDB");
    await q("CREATE TABLE customerPasswordSessions (token VARCHAR(255) PRIMARY KEY,phone VARCHAR(32),expiresAt TIMESTAMP) ENGINE=InnoDB");
    await q("INSERT INTO customers(phone,name) VALUES (?, 'Cliente teste A'), (?, 'Cliente teste B')",[phoneA,phoneB]);
    await q("INSERT INTO orderStatusHistory(registrationId,orderNumber,customerPhone,status) VALUES (101,1001,?,'pedido_entregue'),(202,2002,?,'pedido_entregue'),(303,3003,?,'recebido')",[phoneA,phoneB,phoneA]);
    await q("INSERT INTO customerPasswordSessions VALUES (?, ?, DATE_ADD(NOW(),INTERVAL 1 DAY)), (?, ?, DATE_ADD(NOW(),INTERVAL 1 DAY))",[tokenA,phoneA,tokenB,phoneB]);
    await q("INSERT INTO orderAdditionalLogins(id,registrationId,displayOrder,customerPhone,loginPassword,authCode,releasedToClient) VALUES (1,101,2,?,'synthetic-legacy-value','synthetic-test-code',0),(2,101,3,?,'legacy-already-delivered',NULL,1),(3,202,2,?,NULL,NULL,0),(4,101,4,?,NULL,NULL,0),(5,303,2,?,NULL,NULL,0),(6,101,5,?,NULL,NULL,0)",[phoneA,phoneA,phoneB,phoneA,phoneA,phoneA]);
    await q("UPDATE orderAdditionalLogins SET label=CASE WHEN id=2 THEN 'Reserva antiga liberada' ELSE 'Login reserva legado' END WHERE id IN (2,6)");
    const conn=await createConnection(url!);
    try{await migrateOrderReserve(conn);await migrateOrderReserve(conn);}finally{await conn.end();}
  },60000);
  afterAll(async()=>{vi.unstubAllEnvs();await pool?.end();});
  it("adds structure twice without changing historical classification, release or credential values",async()=>{
    const rows=await q("SELECT id,reserveState,reserveRevision,loginPassword,releasedToClient FROM orderAdditionalLogins ORDER BY id");
    expect(rows.every((r:any)=>r.reserveState===null&&r.reserveRevision===0)).toBe(true);
    expect(rows[0]).toMatchObject({loginPassword:"synthetic-legacy-value",releasedToClient:0});
    expect(rows[1]).toMatchObject({loginPassword:"legacy-already-delivered",releasedToClient:1});
    expect(await customerReserveSummary(db,request)).toEqual({available:0,authorized:0});
  });
  it("reads mixed-collation historical tables and finds named legacy candidates without changing any data",async()=>{
    // Reproduce the error of an implicit comparison between two old text columns.
    await expect(q("SELECT a.id FROM orderAdditionalLogins a JOIN orderStatusHistory h ON h.customerPhone=a.customerPhone LIMIT 1")).rejects.toMatchObject({code:"ER_CANT_AGGREGATE_2COLLATIONS"});
    const candidates=await listOrderReserves(db,{state:"candidates",search:"reserva"});
    expect(candidates.rows).toHaveLength(1);
    expect(candidates.rows[0]).toMatchObject({id:6,label:"Login reserva legado",state:null,canNotify:true});
    expect(JSON.stringify(candidates)).not.toMatch(/synthetic-legacy-value|legacy-already-delivered|loginPassword|authCode|legacyLabel/);
    expect((await listOrderReserves(db,{state:"available",search:""})).rows).toHaveLength(0);
    expect((await q("SELECT reserveState,reserveRevision,releasedToClient FROM orderAdditionalLogins WHERE id=6"))[0]).toEqual({reserveState:null,reserveRevision:0,releasedToClient:0});
    expect((await q("SELECT COUNT(*) AS total FROM orderReserveEvents"))[0].total).toBe(0);
    expect((await listOrderReserves(db,{state:"candidates",search:"liberada"})).rows).toHaveLength(0);
  });
  it("classifies one additional record, excludes its secrets, and never releases it via a legacy write",async()=>{
    expect(await cmd(1,"classify",0)).toEqual({state:"available",revision:1});
    const listed=await listOrderReserves(db,{state:"available",search:"1001"});
    expect(listed.rows).toHaveLength(1);expect(listed.rows[0]).toMatchObject({id:1,state:"available",orderNumber:1001,canNotify:true});
    expect(JSON.stringify(listed)).not.toMatch(/synthetic-legacy-value|synthetic-test-code|loginPassword|authCode|contactPhone/);
    expect(await customerReserveSummary(db,request)).toEqual({available:1,authorized:0});
    await expect(q("UPDATE orderAdditionalLogins SET releasedToClient=1 WHERE id=1")).rejects.toThrow();
    expect((await q("SELECT releasedToClient,loginPassword FROM orderAdditionalLogins WHERE id=1"))[0]).toEqual({releasedToClient:0,loginPassword:"synthetic-legacy-value"});
    expect((await q("SELECT id FROM orderAdditionalLogins WHERE registrationId=101 AND releasedToClient=1 AND reserveState IS NULL")).map((r:any)=>r.id)).toEqual([2]);
  });
  it("lists an already classified reserve on a SQL transport that rejects joins and nested selects",async()=>{
    const statements:string[]=[];
    const portable=drizzle(pool,{logger:{logQuery(query:string){
      statements.push(query);
      if(/\bjoin\b|\bnot\s+exists\b/i.test(query)||(query.match(/\bselect\b/gi)||[]).length>1)throw Error("Unsupported complex query in compatibility fixture");
    }}});
    const result=await listOrderReserves(portable,{state:"available",search:""});
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({id:1,state:"available",label:"Login reserva 2",orderNumber:1001,canNotify:true});
    expect(result.counts.available).toBe(1);
    expect(statements.length).toBeGreaterThan(3);
    expect(JSON.stringify(result)).not.toMatch(/synthetic-legacy-value|synthetic-test-code|loginPassword|authCode|customerPhone|contactPhone/);
    expect(await listOrderReserves(portable,{state:"available",search:"cliente teste a"})).toEqual(result);
    expect((await q("SELECT COUNT(*) AS total FROM orderReserveEvents"))[0].total).toBe(1);
  });
  it("rejects an already released record, mismatched order, stale revision and unauthorized customer",async()=>{
    await expect(cmd(2,"classify",0)).rejects.toThrow("ainda não liberados");
    await expect(cmd(3,"classify",0)).rejects.toThrow("não encontrado");
    await expect(cmd(1,"authorize",0)).rejects.toThrow("outra tela");
    expect(await customerReserveSummary(db,{...request,cpToken:tokenB})).toBeNull();
    expect(await customerReserveSummary(db,{...request,customerPhone:phoneB,cpToken:tokenB})).toBeNull();
    expect(await customerReserveSummary(db,{...request,orderNumber:2002})).toBeNull();
    expect(await customerReserveSummary(db,{...request,cpToken:"invalid-token-long-enough"})).toBeNull();
  });
  it("serializes two simultaneous classifications and rolls back an audit failure",async()=>{
    const both=await Promise.allSettled([cmd(4,"classify",0),cmd(4,"classify",0)]);
    expect(both.filter(r=>r.status==="fulfilled")).toHaveLength(1);
    expect(await readOrderReserveHistory(db,101,4)).toHaveLength(1);
    await q("CREATE TRIGGER fixture_audit_fail BEFORE INSERT ON orderReserveEvents FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='synthetic audit failure'");
    try{await expect(cmd(6,"classify",0)).rejects.toThrow();}finally{await q("DROP TRIGGER fixture_audit_fail");}
    expect((await q("SELECT reserveState,reserveRevision,releasedToClient FROM orderAdditionalLogins WHERE id=6"))[0]).toEqual({reserveState:null,reserveRevision:0,releasedToClient:0});
  });
  it("authorizes, withdraws, consumes and archives only metadata while preserving event history",async()=>{
    await expect(cmd(1,"use",1)).rejects.toThrow();
    await cmd(1,"authorize",1);
    expect(await customerReserveSummary(db,request)).toEqual({available:1,authorized:1});
    expect(new URL((await getOrderReserveNotice(db,{registrationId:101,id:1,expectedRevision:2})).url).searchParams.get("phone")).toBe("55"+phoneA);
    await cmd(1,"withdraw",2);
    await cmd(1,"authorize",3);
    await cmd(1,"rename",4,101,"Garantia revisada");
    await cmd(1,"use",5);
    expect(await customerReserveSummary(db,request)).toEqual({available:1,authorized:0});
    await expect(getOrderReserveNotice(db,{registrationId:101,id:1,expectedRevision:6})).rejects.toThrow();
    await cmd(1,"archive",6);
    const events=await readOrderReserveHistory(db,101,1);
    expect(events.map(e=>e.action)).toEqual(["archive","use","rename","authorize","withdraw","authorize","classify"]);
    expect(events.every(e=>e.actor==="fixture-admin")).toBe(true);
    expect((await q("SELECT loginPassword,releasedToClient,reserveState FROM orderAdditionalLogins WHERE id=1"))[0]).toEqual({loginPassword:"synthetic-legacy-value",releasedToClient:0,reserveState:"archived"});
  });
  it("fails closed on a blocked customer, changed order owner, or ambiguous order number",async()=>{
    await q("UPDATE customers SET blocked=1 WHERE phone=?",[phoneA]);
    expect(await customerReserveSummary(db,request)).toBeNull();
    await expect(getOrderReserveNotice(db,{registrationId:101,id:4,expectedRevision:1})).rejects.toThrow();
    await expect(cmd(4,"authorize",1)).rejects.toThrow();
    await q("UPDATE customers SET blocked=0 WHERE phone=?",[phoneA]);
    await q("UPDATE orderStatusHistory SET customerPhone=? WHERE registrationId=101",[phoneB]);
    expect(await customerReserveSummary(db,{...request,customerPhone:phoneB,cpToken:tokenB})).toEqual({available:0,authorized:0});
    await expect(getOrderReserveNotice(db,{registrationId:101,id:4,expectedRevision:1})).rejects.toThrow();
    await q("UPDATE orderStatusHistory SET customerPhone=? WHERE registrationId=101",[phoneA]);
    await q("INSERT INTO orderStatusHistory(registrationId,orderNumber,customerPhone,status) VALUES (101,9999,?,'pedido_entregue')",[phoneA]);
    expect(await customerReserveSummary(db,request)).toBeNull();
    await expect(getOrderReserveNotice(db,{registrationId:101,id:4,expectedRevision:1})).rejects.toThrow();
    await q("DELETE FROM orderStatusHistory WHERE registrationId=101 AND orderNumber=9999");
    expect((await listOrderReserves(db,{state:"available",search:"1001"})).rows[0].canNotify).toBe(true);
  });
  it("supports pre-delivery classification but no customer notice or authorization until delivery",async()=>{
    await cmd(5,"classify",0,303);
    await expect(getOrderReserveNotice(db,{registrationId:303,id:5,expectedRevision:1})).rejects.toThrow("pedido entregue");
    await expect(cmd(5,"authorize",1,303)).rejects.toThrow("pedido entregue");
    expect(await customerReserveSummary(db,{...request,registrationId:303,orderNumber:3003})).toBeNull();
    await q("UPDATE orderStatusHistory SET status='entregue' WHERE registrationId=303");
    expect(await customerReserveSummary(db,{...request,registrationId:303,orderNumber:3003})).toEqual({available:1,authorized:0});
    expect(new URL((await getOrderReserveNotice(db,{registrationId:303,id:5,expectedRevision:1})).url).searchParams.get("phone")).toBe("55"+phoneA);
    await cmd(5,"authorize",1,303);
    expect(await customerReserveSummary(db,{...request,registrationId:303,orderNumber:3003})).toEqual({available:0,authorized:1});
  });
  it("paginates large legacy inventories without silently losing older search results",async()=>{
    const rows=Array.from({length:241},(_,index)=>[1000+index,101,10+index,phoneA,index===0?"Reserva antiga exclusiva":"Outro registro"]);
    await q("INSERT INTO orderAdditionalLogins(id,registrationId,displayOrder,customerPhone,label) VALUES ?",[rows]);
    try{
      const first=await listOrderReserves(db,{state:"candidates",search:""});
      expect(first.rows).toHaveLength(40);expect(first.nextCursor).toBe(1201);
      const second=await listOrderReserves(db,{state:"candidates",search:"",beforeId:first.nextCursor!});
      expect(second.rows).toHaveLength(40);expect(second.rows.some(row=>first.rows.some(old=>old.id===row.id))).toBe(false);
      const search1=await listOrderReserves(db,{state:"candidates",search:"reserva antiga exclusiva"});
      expect(search1.rows).toHaveLength(0);expect(search1.nextCursor).toBe(1041);
      const search2=await listOrderReserves(db,{state:"candidates",search:"reserva antiga exclusiva",beforeId:search1.nextCursor!});
      expect(search2.rows.map(row=>row.id)).toEqual([1000]);
      expect(search2.nextCursor).toBeNull();
      expect((await q("SELECT reserveState,reserveRevision,releasedToClient FROM orderAdditionalLogins WHERE id=1000"))[0]).toEqual({reserveState:null,reserveRevision:0,releasedToClient:0});
    }finally{await q("DELETE FROM orderAdditionalLogins WHERE id BETWEEN 1000 AND 1240");}
  });

});
