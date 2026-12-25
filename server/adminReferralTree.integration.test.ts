import { describe,it,expect,beforeAll,afterAll } from "vitest";
import { createConnection,createPool,type Connection,type Pool } from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { getAdminReferralTree } from "./adminReferralTree";
const fixtureUrl=process.env.ADMIN_REFERRAL_TREE_TEST_DB;
let root:Connection;
let pool:Pool;
type Db=Parameters<typeof getAdminReferralTree>[0];
let db:Db;
if(fixtureUrl){
  const url=new URL(fixtureUrl);
  if(url.protocol!=="mysql:"||url.hostname!=="127.0.0.1"||url.pathname!=="/referral_tree_test"||url.username!=="root")
    throw new Error("Tree fixture requires disposable localhost referral_tree_test.");
}
describe.skipIf(!fixtureUrl)("ADM referral tree using real read-only MySQL connection",()=>{
  beforeAll(async()=>{
    root=await createConnection(fixtureUrl!);
    const statements=[
      "CREATE TABLE customers (id INT PRIMARY KEY,name VARCHAR(128),phone VARCHAR(32),customerNumber INT,referredBy VARCHAR(128),referredByPhone VARCHAR(32),profilePhotoUrl TEXT,createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,blocked INT DEFAULT 0,deletedAt TIMESTAMP NULL,fixedPassword VARCHAR(64))",
      "CREATE TABLE blocklist (type VARCHAR(10),phone VARCHAR(32))",
      "CREATE TABLE accessCodePhones (id INT PRIMARY KEY,phone VARCHAR(32),archived INT DEFAULT 0,deletedAt TIMESTAMP NULL)",
      "CREATE TABLE orderStatusHistory (id INT PRIMARY KEY,registrationId INT,status VARCHAR(64),orderNumber INT NULL,serviceName VARCHAR(256),serviceOption VARCHAR(256),pricePaid VARCHAR(64),createdAt TIMESTAMP NOT NULL,answers TEXT)",
      "CREATE TABLE orderStatusTypes (id INT PRIMARY KEY,\`key\` VARCHAR(64),label VARCHAR(128),isGlobal INT,isActive INT,sortOrder INT)".replaceAll("\\",""),
      "CREATE TABLE hiddenSubOrders (registrationId INT,subOrderIndex INT)",
      "CREATE TABLE scheduleAppointments (id INT PRIMARY KEY,registrationId INT,subOrderIndex INT,status VARCHAR(16),slotDate VARCHAR(16),slotTime VARCHAR(8),confirmedAt TIMESTAMP NULL,token VARCHAR(64))",
      "INSERT INTO customers(id,name,phone,customerNumber,referredBy,referredByPhone,fixedPassword) VALUES (1,'Indicador Teste','21980401098',325,NULL,NULL,'fixture-secret'),(2,'Indicado A','+55 (21) 98779-4230',326,'Indicador Teste','+55 21 98040-1098','fixture-secret'),(3,'Indicado B','21970220583',327,'Indicador Teste',NULL,NULL),(4,'Indicado C','21911112222',328,'Indicador Teste','21980401098',NULL),(5,'Outro','21933334444',329,'Indicador Teste','21999998888',NULL),(6,'Indicado D','21955556666',330,'Indicador Teste','21980401098',NULL)",
      "UPDATE customers SET deletedAt=NOW() WHERE id=6",
      "INSERT INTO blocklist VALUES ('phone','21970220583')",
      "INSERT INTO accessCodePhones(id,phone,archived,deletedAt) VALUES (10,'21980401098',0,NULL),(20,'21987794230',0,NULL),(21,'+55 21 98779-4230',1,NULL),(30,'21970220583',0,NULL),(40,'21911112222',0,NULL),(50,'21933334444',0,NULL)",
      "INSERT INTO orderStatusTypes VALUES (1,'recebido','Pedido recebido',1,1,1),(2,'pedido_entregue','Pedido entregue',1,1,2),(3,'agendamento_confirmado','Agendamento confirmado',1,1,3)",
      "INSERT INTO orderStatusHistory(id,registrationId,status,orderNumber,serviceName,serviceOption,pricePaid,createdAt,answers) VALUES (1,10,'recebido',100021,'Uber','Primeiro','650,00','2026-01-01 10:00:00','fixture-private'),(2,10,'pedido_entregue',100021,NULL,NULL,NULL,'2026-01-02 10:00:00',NULL),(3,20,'recebido',200001,'Uber','Primeiro','500,00','2026-01-02 11:00:00',NULL),(4,20,'pedido_entregue',200001,NULL,NULL,NULL,'2026-01-03 10:00:00',NULL),(5,20,'recebido',200002,'Outro','Plano B','700,00','2026-01-04 10:00:00',NULL),(6,20,'agendamento_confirmado',200002,NULL,NULL,NULL,'2026-01-05 10:00:00',NULL),(7,21,'recebido',200003,'Arquivo',NULL,'300,00','2026-01-06 10:00:00',NULL),(8,30,'recebido',300001,'Lixeira',NULL,NULL,'2026-01-07 10:00:00',NULL),(9,50,'recebido',500001,'Outro cliente',NULL,NULL,'2026-01-07 10:00:00',NULL)",
      "INSERT INTO hiddenSubOrders VALUES (30,0)",
      "INSERT INTO scheduleAppointments VALUES (1,20,0,'confirmed','2026-01-08','09:00','2026-01-05 10:00:00','fixture-token')",
      "CREATE USER 'tree_reader'@'%' IDENTIFIED BY 'fixture_reader_only'",
      "GRANT SELECT ON referral_tree_test.* TO 'tree_reader'@'%'",
    ];
    for(const sql of statements)await root.query(sql);
    const reader=new URL(fixtureUrl!);reader.username="tree_reader";reader.password="fixture_reader_only";
    pool=createPool(reader.toString());db=drizzle(pool) as Db;
  },30000);
  afterAll(async()=>{if(pool)await pool.end();if(root)await root.end();});
  it("returns all direct registrations and their real orders, preserving hidden and archived history without private fields",async()=>{
    const data=await getAdminReferralTree(db,"+55 21 98040-1098");
    expect(data?.root).toMatchObject({customerNumber:325,totalReferred:3,orderCount:1,deliveredCount:1});
    expect(data?.stats).toEqual({total:3,withOrders:1,delivered:1,withoutOrders:2,identityUnavailable:0});
    const a=data?.children.find(node=>node.id===2);
    expect(a?.orders.map(order=>order.orderNumber)).toEqual([200003,200002,200001]);
    expect(a?.orders.find(order=>order.orderNumber===200003)?.archived).toBe(true);
    expect(a?.orders.find(order=>order.orderNumber===200002)).toMatchObject({pricePaid:"700,00",statusLabel:"Agendamento confirmado",subOrderIndex:0,appointment:{status:"confirmed",date:"2026-01-08",time:"09:00"}});
    expect(data?.children.find(node=>node.id===3)).toMatchObject({blocked:true,orderCount:0,referralSource:"legacy-name",orders:[{deleted:true}]});
    expect(data?.children.find(node=>node.id===4)).toMatchObject({orders:[],orderCount:0});
    const serialized=JSON.stringify(data);
    for(const secret of ["fixture-secret","fixture-private","fixture-token","500001","fixedPassword","answers"])expect(serialized).not.toContain(secret);
  });
  it("shows the selected customer as root with the correct parent, even with zero children",async()=>{
    const data=await getAdminReferralTree(db,"21970220583");
    expect(data?.root.id).toBe(3);
    expect(data?.root.totalReferred).toBe(0);
    expect(data?.parent?.id).toBe(1);
    expect(data?.children).toEqual([]);
    expect(await getAdminReferralTree(db,"11911112222")).toBeNull();
  });
  it("keeps the order history if scheduling metadata is unavailable",async()=>{
    await root.query("RENAME TABLE scheduleAppointments TO scheduleAppointments_fixture_unavailable");
    try{
      const data=await getAdminReferralTree(db,"21980401098");
      expect(data?.scheduleAvailable).toBe(false);
      expect(data?.children.find(node=>node.id===2)?.orderCount).toBe(3);
    }finally{await root.query("RENAME TABLE scheduleAppointments_fixture_unavailable TO scheduleAppointments");}
  });
});
