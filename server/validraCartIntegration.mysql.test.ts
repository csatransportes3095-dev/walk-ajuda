import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createPool, type Pool, type RowDataPacket } from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { randomUUID } from "node:crypto";
vi.mock("./db",()=>({getDb:vi.fn(),addOrderStatus:vi.fn(),generateOrderNumber:vi.fn()}));
import { getDb } from "./db";
import { ensureValidraCartStorage,loadOwnedValidraCart,persistPaidValidraCart,listOwnedValidraCartOrders,type ValidraCartSnapshot } from "./validraCartPersistence";
import { runValidraCartCheckout } from "./validraCartCheckout";
import { processNextValidraCart } from "./validraCartWorker";
import { calculateValidraCartTotals } from "./validraCartTotals";
import { ValidraPayClient, validraAmount, type ValidraCharge } from "./validraPay";
import { ensureCommercialStorage } from "./validraCommercial";
import { ensureValidraRecoveryStorage } from "./validraPaymentRecovery";
import {ensureValidraPrivateDatabaseStorage,putValidraDatabaseObject,getValidraDatabaseObject} from "./validraPrivateDatabaseStorage";
import {createValidraDocumentUpload,readAuthorizedValidraDocument} from "./validraDocumentStorage";

const dbUrl=process.env.VALIDRA_TEST_DATABASE_URL;
const phone="11999990000";
const syntheticKey="vpk_live_"+"A".repeat(26)+"_"+"B".repeat(52);
const fixtureSchema = [
  "CREATE TABLE IF NOT EXISTS orderQuestionAudioAnswers (id INT AUTO_INCREMENT PRIMARY KEY,registrationId INT NOT NULL,orderStatusId INT NOT NULL,customerPhone VARCHAR(32) NOT NULL,productId INT NOT NULL,optionId INT NOT NULL,questionId INT NOT NULL,storageKey VARCHAR(512) NOT NULL,audioUrl TEXT NOT NULL,mimeType VARCHAR(128) NOT NULL,fileSize INT NOT NULL,durationSeconds INT NOT NULL,createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,UNIQUE KEY audio_order_question(orderStatusId,questionId)) ENGINE=InnoDB",
  "CREATE TABLE IF NOT EXISTS referralCommissionAttributions (id INT AUTO_INCREMENT PRIMARY KEY,referrerCustomerId INT,referrerPhone VARCHAR(32) NOT NULL,referrerName VARCHAR(128),referredCustomerId INT NOT NULL,referredPhone VARCHAR(32) NOT NULL,referredName VARCHAR(128),source VARCHAR(32) NOT NULL,sourceReference VARCHAR(128),registrationId INT NOT NULL,orderStatusId INT NOT NULL UNIQUE,orderNumber INT,productId INT,optionId INT,serviceName VARCHAR(256),serviceOption VARCHAR(256),commissionRule VARCHAR(32) NOT NULL,commissionValue INT NOT NULL,status VARCHAR(32) NOT NULL,invalidReason VARCHAR(512),invalidatedAt TIMESTAMP NULL,eligibleAt TIMESTAMP NULL,paidAt TIMESTAMP NULL,paidBy VARCHAR(128),paymentReference VARCHAR(256),createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP) ENGINE=InnoDB",
  "CREATE TABLE IF NOT EXISTS productOptions (id INT PRIMARY KEY, productId INT NOT NULL, autoScheduleEnabled INT NOT NULL DEFAULT 0) ENGINE=InnoDB",
  "CREATE TABLE IF NOT EXISTS scheduleAppointments (id INT AUTO_INCREMENT PRIMARY KEY, token VARCHAR(64) NOT NULL UNIQUE, registrationId INT NOT NULL, subOrderIndex INT NOT NULL DEFAULT 0, customerPhone VARCHAR(32) NOT NULL, customerName VARCHAR(128), customerEmail VARCHAR(320), customerPhotoUrl TEXT, serviceName VARCHAR(256), templateId INT, slotId INT, slotDate VARCHAR(16), slotTime VARCHAR(8), status ENUM('pending','confirmed','cancelled','completed') NOT NULL DEFAULT 'pending', instructions TEXT, sentByEmail INT NOT NULL DEFAULT 0, confirmedAt TIMESTAMP NULL, adminSeenConfirmedAt TIMESTAMP NULL, hasScheduleNotification INT NOT NULL DEFAULT 0, createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, INDEX fixture_schedule_registration(registrationId,subOrderIndex)) ENGINE=InnoDB",
  "CREATE TABLE IF NOT EXISTS orderFiles (id INT AUTO_INCREMENT PRIMARY KEY, registrationId INT NOT NULL, customerPhone VARCHAR(32) NOT NULL, label VARCHAR(256) NOT NULL, fileUrl TEXT NOT NULL, fileKey VARCHAR(512) NOT NULL, mimeType VARCHAR(128) NOT NULL DEFAULT 'image/jpeg', fromAdmin INT NOT NULL DEFAULT 0, addedByAdmin INT NOT NULL DEFAULT 0, createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, CHECK (label <> 'FAIL_TEST_DOCUMENT')) ENGINE=InnoDB",
  "CREATE TABLE IF NOT EXISTS financialSales (id INT AUTO_INCREMENT PRIMARY KEY, registrationId INT, customerName VARCHAR(256) NOT NULL DEFAULT '', customerPhone VARCHAR(32) NOT NULL DEFAULT '', productName VARCHAR(256) NOT NULL DEFAULT '', productOption VARCHAR(256) NOT NULL DEFAULT '', saleValue INT NOT NULL DEFAULT 0, costValue INT NOT NULL DEFAULT 0, paymentMethod VARCHAR(64) NOT NULL DEFAULT 'pix', status VARCHAR(32) NOT NULL DEFAULT 'pendente', saleDate BIGINT NOT NULL, receivedDate BIGINT, notes TEXT, createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP) ENGINE=InnoDB",
  "CREATE TABLE IF NOT EXISTS customers (id INT PRIMARY KEY, phone VARCHAR(32) NOT NULL, email VARCHAR(320), referredByPhone VARCHAR(32), blocked INT NOT NULL DEFAULT 0, deletedAt TIMESTAMP NULL) ENGINE=InnoDB",
  "CREATE TABLE IF NOT EXISTS accessCodes (id INT AUTO_INCREMENT PRIMARY KEY, code VARCHAR(64) NOT NULL UNIQUE, type ENUM('general','vip') NOT NULL DEFAULT 'vip', status ENUM('active','used','disabled') NOT NULL DEFAULT 'active', clientName TEXT, usedAt TIMESTAMP NULL, usedBy TEXT, accessedByPhone VARCHAR(32), maxUses INT DEFAULT 1, currentUses INT DEFAULT 0, expiresAt TIMESTAMP NULL, timeOnly INT NOT NULL DEFAULT 0, allowedProductIds TEXT, createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB",
  "CREATE TABLE IF NOT EXISTS accessCodePhones (id INT AUTO_INCREMENT PRIMARY KEY, codeId INT NOT NULL, phone VARCHAR(32) NOT NULL, consumed INT DEFAULT 0, archived INT NOT NULL DEFAULT 0, rgCnhApproved INT NOT NULL DEFAULT 0, orderSource VARCHAR(16) NOT NULL DEFAULT 'auto', accessedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, refCode VARCHAR(64), refExpiresAt BIGINT, refOwnerName VARCHAR(128), deletedAt TIMESTAMP NULL, deletedReason VARCHAR(256), thirdPartyName VARCHAR(128), thirdPartyPhone VARCHAR(32), resellerDiscountApplied DECIMAL(10,2), cartGroupId VARCHAR(64), cartTotal DECIMAL(10,2), cartCouponCode VARCHAR(64), cartCouponDiscount DECIMAL(10,2), cartItemIndex INT DEFAULT 0) ENGINE=InnoDB",
  "CREATE TABLE IF NOT EXISTS orderCounter (id INT AUTO_INCREMENT PRIMARY KEY, createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB",
  "CREATE TABLE IF NOT EXISTS orderStatusHistory (id INT AUTO_INCREMENT PRIMARY KEY, registrationId INT NOT NULL, orderNumber INT, customerPhone VARCHAR(32) NOT NULL, status VARCHAR(64) NOT NULL, note TEXT, serviceName VARCHAR(256), serviceOption VARCHAR(256), pricePaid VARCHAR(64), answers TEXT, isUrgent INT NOT NULL DEFAULT 0, commissionPaid INT NOT NULL DEFAULT 0, referralInvalid INT NOT NULL DEFAULT 0, referralInvalidReason VARCHAR(512), referralInvalidAt TIMESTAMP NULL, deliveryEstimate BIGINT, approval VARCHAR(16) NOT NULL DEFAULT 'approved', createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, deliveredNotifiedAt TIMESTAMP NULL, CHECK (serviceName <> 'FAIL_TEST_ORDER')) ENGINE=InnoDB",
  "CREATE TABLE IF NOT EXISTS orderStatusTypes (id INT AUTO_INCREMENT PRIMARY KEY, `key` VARCHAR(64) NOT NULL UNIQUE, isActive INT NOT NULL DEFAULT 1, isGlobal INT NOT NULL DEFAULT 1, sortOrder INT NOT NULL DEFAULT 0) ENGINE=InnoDB",
  "CREATE TABLE IF NOT EXISTS productStatusFlows (id INT AUTO_INCREMENT PRIMARY KEY, productId INT NOT NULL UNIQUE, flowId INT NOT NULL) ENGINE=InnoDB",
  "CREATE TABLE IF NOT EXISTS orderStatusFlows (id INT AUTO_INCREMENT PRIMARY KEY, isActive INT NOT NULL DEFAULT 1) ENGINE=InnoDB",
  "CREATE TABLE IF NOT EXISTS orderStatusFlowItems (id INT AUTO_INCREMENT PRIMARY KEY, flowId INT NOT NULL, statusKey VARCHAR(64) NOT NULL, sortOrder INT NOT NULL DEFAULT 0) ENGINE=InnoDB"
];
const couponSchema="CREATE TABLE IF NOT EXISTS coupons (id INT PRIMARY KEY,code VARCHAR(64) NOT NULL UNIQUE,discountType ENUM('percentage','fixed') NOT NULL,discountValue INT NOT NULL,productId INT,optionId INT,assignedCustomerId INT NULL,status ENUM('active','used','disabled') NOT NULL DEFAULT 'active',maxUses INT DEFAULT 1,currentUses INT DEFAULT 0,startsAt TIMESTAMP NULL,expiresAt TIMESTAMP NULL,usedBy TEXT,usedAt TIMESTAMP NULL,createdAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB";
function makeCart(useCoupon=true,baseAmounts=[2500,3490],customerId=21,ownerPhone=phone,failOrder=false){
  const externalId=randomUUID();
  const coupon=useCoupon?{id:1,code:"TESTE",type:"fixed" as const,value:10,productId:null,optionId:null}:null;
  const selected=baseAmounts.map((baseCents,i)=>({productId:i+1,optionId:11+i,serviceName:failOrder&&i===1?"FAIL_TEST_ORDER":"Produto "+i,serviceOption:"Opcao "+i,baseCents,resellerEligible:false,resellerPercent:0,commissionValue:0,promotional:useCoupon}));
  const totals=calculateValidraCartTotals(selected,{globalPromotion:false,coupon});
  const items=selected.map((item,i)=>({...item,...totals.lines[i]}));
  const snapshot:ValidraCartSnapshot={quote:{...totals,customerId,phone:ownerPhone,coupon,globalPromotion:false,items},orders:items.map(i=>({effectivePhone:ownerPhone,clientName:"Cliente teste",productId:i.productId,serviceName:i.serviceName,serviceOption:i.serviceOption,answers:"[]"}))};
  const amount=validraAmount(totals.amountCents);
  let charge:ValidraCharge={id:"chg_"+externalId.replace(/-/g,""),external_id:externalId,status:"active",amount,payment:null,amount_refunded:"0.00",pix_copy_paste:"ci-simulado",qr_code_png_base64:null,expires_at:"2026-12-01T16:30:00Z",updated_at:"2026-12-01T16:00:00Z"};
  const transport=vi.fn<typeof fetch>(async(url,init)=>{
    if(init?.method==="POST"){
      expect(url).toBe("https://app.validrapay.com/v1/charges");
      expect(init.headers).toMatchObject({"Idempotency-Key":"chg-"+externalId});
      expect(JSON.parse(String(init.body))).toMatchObject({external_id:externalId,amount,expires_in:300});
    }else expect([ "https://app.validrapay.com/v1/charges/"+charge.id,"https://app.validrapay.com/v1/charges/by-external-id/"+externalId]).toContain(url);
    return new Response(JSON.stringify(charge),{status:init?.method==="POST"?201:200});
  });
  const client=new ValidraPayClient(syntheticKey,transport);
  return {externalId,snapshot,amount,client,transport,paid:(change:Partial<ValidraCharge>={})=>(charge={...charge,status:"paid",payment:{end_to_end_id:"E-test",amount,paid_at:"2026-12-01T16:10:00Z"},...change})};
}
describe.skipIf(!dbUrl)("ValidraPay cart with isolated MySQL and simulated provider",()=>{
 let pool:Pool;
 const queryRows=async(sql:string,params:unknown[]=[])=>(await pool.execute<RowDataPacket[]>(sql,params))[0];
 const count=async(table:string)=>Number((await queryRows("SELECT COUNT(*) AS n FROM "+table))[0].n);
 const poll=async(id:string)=>pool.execute("UPDATE validra_checkout_attempts SET last_query_at=NULL WHERE external_id=?",[id]);
 beforeAll(async()=>{
   const url=new URL(dbUrl!);
   if(url.protocol!=="mysql:"||url.hostname!=="127.0.0.1"||url.pathname!=="/validra_ci"||url.username!=="validra_ci")throw new Error("Only the disposable CI database is allowed");
   pool=createPool(dbUrl!);vi.mocked(getDb).mockResolvedValue(drizzle(pool));
   for(const ddl of [...fixtureSchema,couponSchema])await pool.query(ddl);
   await ensureValidraCartStorage();await ensureCommercialStorage();await ensureValidraRecoveryStorage();await ensureValidraPrivateDatabaseStorage();
 },30000);
 beforeEach(async()=>{
   for(const table of ["validra_private_chunks","validra_private_objects","validra_document_uploads","validra_cart_post_claims","validra_notice_jobs","validra_order_followup","validra_cart_orders","validra_cart_snapshots","validra_payment_recovery","validra_commercial_grants","validra_pilot_grants","validra_checkout_attempts","financialSales","orderStatusHistory","accessCodePhones","accessCodes","orderCounter","customers","orderStatusTypes","coupons"])await pool.query("DELETE FROM "+table);
   await pool.execute("INSERT INTO customers (id,phone) VALUES (21,?),(22,?)",[phone,"11999990001"]);
   await pool.execute("INSERT INTO orderStatusTypes (`key`) VALUES ('pedido_recebido')");
   await pool.execute("INSERT INTO coupons (id,code,discountType,discountValue,maxUses) VALUES (1,'TESTE','fixed',10,1)");
 });
 afterAll(async()=>{if(pool)await pool.end()});
 it("stores a multi-chunk attachment privately, verifies integrity, and rejects another customer",async()=>{
   const body=Buffer.concat([Buffer.from("%PDF-1.7\n"),Buffer.alloc(600000,65)]);
   const uploaded=await createValidraDocumentUpload(phone,"private fixture",body.toString("base64"));
   const result=await readAuthorizedValidraDocument(uploaded.fileKey,{admin:false,ownerPhone:phone});
   expect(result.buffer.equals(body)).toBe(true);
   expect(result.mimeType).toBe("application/pdf");
   expect(await count("validra_private_chunks")).toBe(3);
   await expect(readAuthorizedValidraDocument(uploaded.fileKey,{admin:false,ownerPhone:"11999990001"})).rejects.toThrow("validra_document_not_authorized");
   await expect(readAuthorizedValidraDocument(uploaded.fileKey,{admin:true})).rejects.toThrow("validra_document_not_authorized");
   await expect(putValidraDatabaseObject(uploaded.fileKey,body,"application/pdf",21)).rejects.toThrow();
   await pool.execute("UPDATE validra_private_chunks SET payload=CONCAT(0x42,SUBSTRING(payload,2)) WHERE file_key=? AND chunk_index=0",[uploaded.fileKey]);
   await expect(readAuthorizedValidraDocument(uploaded.fileKey,{admin:false,ownerPhone:phone})).rejects.toThrow("validra_document_storage_unavailable");
 });
 it.each([false,true])("charges exact multi-item total (coupon=%s) and records all orders only after payment",async useCoupon=>{
   const f=makeCart(useCoupon);
   expect(await runValidraCartCheckout(f.externalId,f.snapshot,true,f.client,true)).toMatchObject({kind:"payment",payment:{amount:useCoupon?"49.90":"59.90"}});
   expect(await count("financialSales")).toBe(0);
   expect(await count("orderStatusHistory")).toBe(0);
   expect(await loadOwnedValidraCart(f.externalId,{customerId:21,phone})).toMatchObject({state:"pending"});
   const paid=f.paid();await poll(f.externalId);
   expect(await runValidraCartCheckout(f.externalId,f.snapshot,false,f.client,true)).toMatchObject({kind:"persisted"});
   const sales=await queryRows("SELECT saleValue,status FROM financialSales ORDER BY id");
   expect(sales).toHaveLength(2);expect(sales.every(x=>x.status==="pago")).toBe(true);
   expect(sales.reduce((n,x)=>n+Number(x.saleValue),0)).toBe(f.snapshot.quote.amountCents);
   expect(await persistPaidValidraCart(f.externalId,paid)).toMatchObject({duplicate:true});
   expect(await listOwnedValidraCartOrders(f.externalId,{customerId:21,phone})).toHaveLength(2);
   expect(await count("financialSales")).toBe(2);
   expect(f.transport.mock.calls.filter(([,init])=>init?.method==="POST")).toHaveLength(1);
   expect(Number((await queryRows("SELECT currentUses FROM coupons WHERE id=1"))[0].currentUses)).toBe(useCoupon?1:0);
 });
 it("charges an individual discounted product with the same cart engine",async()=>{
   const f=makeCart(true,[10000]);
   expect(await runValidraCartCheckout(f.externalId,f.snapshot,true,f.client,true)).toMatchObject({kind:"payment",payment:{amount:"90.00"}});
   f.paid();await poll(f.externalId);
   expect(await runValidraCartCheckout(f.externalId,f.snapshot,false,f.client,true)).toMatchObject({kind:"persisted"});
   expect(await count("financialSales")).toBe(1);
 });
 it("rejects a different owner before charging even when the private coupon is unused",async()=>{
   await pool.execute("UPDATE coupons SET assignedCustomerId=21 WHERE id=1");
   const other=makeCart(true,[2500,3490],22,"11999990001");
   await expect(runValidraCartCheckout(other.externalId,other.snapshot,true,other.client,true)).rejects.toThrow("validra_coupon_unavailable");
   expect(other.transport).not.toHaveBeenCalled();
   expect(Number((await queryRows("SELECT currentUses FROM coupons WHERE id=1"))[0].currentUses)).toBe(0);
   const owner=makeCart();
   expect(await runValidraCartCheckout(owner.externalId,owner.snapshot,true,owner.client,true)).toMatchObject({kind:"payment",payment:{amount:"49.90"}});
 });
 it("does not charge a second customer using an already reserved one-use coupon",async()=>{
   const f=makeCart();await runValidraCartCheckout(f.externalId,f.snapshot,true,f.client,true);
   const other=makeCart(true,[2500,3490],22,"11999990001");
   await expect(runValidraCartCheckout(other.externalId,other.snapshot,true,other.client,true)).rejects.toThrow("validra_coupon_unavailable");
   expect(other.transport).not.toHaveBeenCalled();
 });
 it("recovers a paid cart without the browser and never repeats an ambiguous POST",async()=>{
   const f=makeCart();
   f.transport.mockRejectedValueOnce(new Error("lost response"));
   await expect(runValidraCartCheckout(f.externalId,f.snapshot,true,f.client,true)).rejects.toThrow();
   f.paid();
   await pool.execute("UPDATE validra_cart_post_claims SET next_check_at=CURRENT_TIMESTAMP(3) WHERE external_id=?",[f.externalId]);
   expect(await processNextValidraCart(f.client)).toBe(true);
   expect(await count("financialSales")).toBe(2);
   expect(f.transport.mock.calls.filter(([,init])=>init?.method==="POST")).toHaveLength(1);
 });
 it("reconciles one paid cart under concurrent workers on a transport without SKIP LOCKED",async()=>{
   const f=makeCart();
   await runValidraCartCheckout(f.externalId,f.snapshot,true,f.client,true);
   f.paid();
   await pool.execute("UPDATE validra_cart_post_claims SET next_check_at=CURRENT_TIMESTAMP(3)+INTERVAL 60 SECOND WHERE external_id=?",[f.externalId]);
   const restricted=drizzle(pool,{logger:{logQuery(query:string){
     if(/FOR\s+UPDATE\s+SKIP\s+LOCKED/i.test(query))throw Error("Fixture transport rejects SKIP LOCKED");
   }}});
   vi.mocked(getDb).mockResolvedValue(restricted);
   try{
     expect(await processNextValidraCart(f.client)).toBe(false);
     expect(f.transport).toHaveBeenCalledTimes(1);
     await pool.execute("UPDATE validra_cart_post_claims SET next_check_at=CURRENT_TIMESTAMP(3)-INTERVAL 1 SECOND WHERE external_id=?",[f.externalId]);
     const winners=await Promise.all([processNextValidraCart(f.client),processNextValidraCart(f.client)]);
     expect(winners.filter(Boolean)).toHaveLength(1);
     expect(await count("financialSales")).toBe(2);
     expect(await count("orderStatusHistory")).toBe(2);
     expect(await listOwnedValidraCartOrders(f.externalId,{customerId:21,phone})).toHaveLength(2);
     expect(await processNextValidraCart(f.client)).toBe(false);
     expect(f.transport.mock.calls.filter(([,init])=>init?.method==="POST")).toHaveLength(1);
     expect(f.transport).toHaveBeenCalledTimes(2);
   }finally{vi.mocked(getDb).mockResolvedValue(drizzle(pool));}
 });
 it("releases an expired unpaid coupon only once and permits a new checkout",async()=>{
   const f=makeCart();
   await runValidraCartCheckout(f.externalId,f.snapshot,true,f.client,true);
   f.paid({status:"expired",payment:null});
   await pool.execute("UPDATE validra_cart_post_claims SET next_check_at=CURRENT_TIMESTAMP(3) WHERE external_id=?",[f.externalId]);
   expect(await processNextValidraCart(f.client)).toBe(true);
   expect(await processNextValidraCart(f.client)).toBe(false);
   expect(await loadOwnedValidraCart(f.externalId,{customerId:21,phone})).toMatchObject({state:"expired",snapshot:null});
   expect((await queryRows("SELECT snapshot_json FROM validra_cart_snapshots WHERE external_id=?",[f.externalId]))[0].snapshot_json).toBe("{}");
   expect(Number((await queryRows("SELECT currentUses FROM coupons WHERE id=1"))[0].currentUses)).toBe(0);
   expect(await count("financialSales")).toBe(0);
   const next=makeCart();
   expect(await runValidraCartCheckout(next.externalId,next.snapshot,true,next.client,true)).toMatchObject({kind:"payment"});
 });
 it("rolls back both orders if the second insert fails after payment",async()=>{
   const f=makeCart(true,[2500,3490],21,phone,true);
   await runValidraCartCheckout(f.externalId,f.snapshot,true,f.client,true);
   await expect(persistPaidValidraCart(f.externalId,f.paid())).rejects.toThrow();
   expect(await count("financialSales")).toBe(0);
   expect(await count("orderStatusHistory")).toBe(0);
   expect(await count("validra_cart_orders")).toBe(0);
   expect(await loadOwnedValidraCart(f.externalId,{customerId:21,phone})).toMatchObject({state:"pending"});
 });
});
