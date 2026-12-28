import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createPool, type Pool, type RowDataPacket } from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { createHmac, randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import express from "express";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { getTableColumns,getTableName } from "drizzle-orm";
import { customers,products,productOptions,customerPasswordSessions } from "../drizzle/schema";
vi.mock("./db",async importOriginal=>({
  ...(await importOriginal<typeof import("./db")>()),
  getDb:vi.fn(),addOrderStatus:vi.fn(),generateOrderNumber:vi.fn(),
  getSetting:vi.fn(async()=>null),getSystemConfig:vi.fn(async()=>null),
  isIpBlocked:vi.fn(async()=>false),checkPhoneBlockedAndBlockIp:vi.fn(async()=>({blocked:false})),
  logIpAccess:vi.fn(async()=>{}),listProductOptions:vi.fn(async()=>[]),listWarrantyTiers:vi.fn(async()=>[]),
  assignOrderStatusFlow:vi.fn(async()=>{}),getCustomerByPhone:vi.fn(async()=>null),
  addOrderFile:vi.fn(async()=>{}),updateCustomer:vi.fn(async()=>{}),
}));
// Exercise the actual global gate (false), not a mocked enabled checkout.
vi.mock("./routers/optionPriceModels",async importOriginal=>({
  ...(await importOriginal<typeof import("./routers/optionPriceModels")>()),
  getActiveOptionPriceModelsForPromotion:vi.fn(async()=>[]),
}));
vi.mock("./routers/vipMemberships",async importOriginal=>({
  ...(await importOriginal<typeof import("./routers/vipMemberships")>()),
  isVipMemberByPhone:vi.fn(async()=>false),
}));
vi.mock("./_core/sendMailDirect",()=>({sendMailDirect:vi.fn(async()=>{})}));
vi.mock("./autoSchedule",async importOriginal=>({
  ...(await importOriginal<typeof import("./autoSchedule")>()),
  ensureAutomaticScheduleForOrder:vi.fn(async()=>({url:null})),
}));
import { getDb,getSystemConfig,listProductOptions,addOrderFile,getCustomerByPhone,assignOrderStatusFlow } from "./db";
import { sendMailDirect } from "./_core/sendMailDirect";
import { ensureAutomaticScheduleForOrder } from "./autoSchedule";
import { ensureCommercialStorage,selectValidraCheckout,COMMERCIAL_PROVIDER_KEY } from "./validraCommercial";
import { ensureValidraAttemptStorage } from "./validraAttemptStorage";
import { armValidraPilot,claimValidraPilot,claimValidraPilotPost,ensureValidraPilotStorage,revokeValidraPilot,validraPilotEligible } from "./validraPilot";
import { persistPaidValidraOrder } from "./validraOrderPersistence";
import { runValidraCheckout, validraPurchaseDigest } from "./validraCheckout";
import { ValidraPayClient, type ValidraCharge } from "./validraPay";
import { registerValidraWebhook } from "./validraWebhook";
import { reserveValidraRecovery,ensureValidraRecoveryStorage,processNextValidraRecovery,completeValidraRecovery,loadOwnedValidraRecovery,type ValidraRecoverySnapshot } from "./validraPaymentRecovery";

// A real disposable MySQL service in CI, never DATABASE_URL or production.
// All payment provider calls are in-process fake responses.
const dbUrl = process.env.VALIDRA_TEST_DATABASE_URL;
const key = "vpk_live_" + "A".repeat(26) + "_" + "B".repeat(52);
const phone = "11999990000";
// For catalogue/session SELECTs, derive the columns from the production
// schema, but create only disposable fixture tables, not a production clone.
function catalogFixture(table:typeof customers|typeof products|typeof productOptions|typeof customerPasswordSessions){
  const columns=Object.values(getTableColumns(table)) as Array<{name:string;getSQLType():string}>;
  return "CREATE TABLE IF NOT EXISTS "+getTableName(table)+" ("+
    columns.map(c=>"\x60"+c.name+"\x60 "+c.getSQLType()+(c.name==="id"?" PRIMARY KEY":c.name==="blocked"||c.name==="isReseller"?" DEFAULT 0":" NULL")).join(",")+") ENGINE=InnoDB";
}
const fixtureSchema = [
  catalogFixture(customers),catalogFixture(products),catalogFixture(productOptions),catalogFixture(customerPasswordSessions),
  "CREATE TABLE IF NOT EXISTS financialSales (id INT AUTO_INCREMENT PRIMARY KEY,registrationId INT,customerName VARCHAR(256) NOT NULL DEFAULT '',customerPhone VARCHAR(32) NOT NULL DEFAULT '',productName VARCHAR(256) NOT NULL DEFAULT '',productOption VARCHAR(256) NOT NULL DEFAULT '',saleValue INT NOT NULL DEFAULT 0,costValue INT NOT NULL DEFAULT 0,paymentMethod VARCHAR(64) NOT NULL DEFAULT 'pix',status VARCHAR(32) NOT NULL DEFAULT 'pendente',saleDate BIGINT NOT NULL,receivedDate BIGINT,notes TEXT,createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,updatedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,CHECK(productName <> 'FAIL_FINANCE')) ENGINE=InnoDB",
  "CREATE TABLE IF NOT EXISTS accessCodes (id INT AUTO_INCREMENT PRIMARY KEY, code VARCHAR(64) NOT NULL UNIQUE, type ENUM('general','vip') NOT NULL DEFAULT 'vip', status ENUM('active','used','disabled') NOT NULL DEFAULT 'active', clientName TEXT, usedAt TIMESTAMP NULL, usedBy TEXT, accessedByPhone VARCHAR(32), maxUses INT DEFAULT 1, currentUses INT DEFAULT 0, expiresAt TIMESTAMP NULL, timeOnly INT NOT NULL DEFAULT 0, allowedProductIds TEXT, createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB",
  "CREATE TABLE IF NOT EXISTS accessCodePhones (id INT AUTO_INCREMENT PRIMARY KEY, codeId INT NOT NULL, phone VARCHAR(32) NOT NULL, consumed INT DEFAULT 0, archived INT NOT NULL DEFAULT 0, rgCnhApproved INT NOT NULL DEFAULT 0, orderSource VARCHAR(16) NOT NULL DEFAULT 'auto', accessedAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, refCode VARCHAR(64), refExpiresAt BIGINT, refOwnerName VARCHAR(128), deletedAt TIMESTAMP NULL, deletedReason VARCHAR(256), thirdPartyName VARCHAR(128), thirdPartyPhone VARCHAR(32), resellerDiscountApplied DECIMAL(10,2), cartGroupId VARCHAR(64), cartTotal DECIMAL(10,2), cartCouponCode VARCHAR(64), cartCouponDiscount DECIMAL(10,2), cartItemIndex INT DEFAULT 0) ENGINE=InnoDB",
  "CREATE TABLE IF NOT EXISTS orderCounter (id INT AUTO_INCREMENT PRIMARY KEY, createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB",
  "CREATE TABLE IF NOT EXISTS orderStatusHistory (id INT AUTO_INCREMENT PRIMARY KEY, registrationId INT NOT NULL, orderNumber INT, customerPhone VARCHAR(32) NOT NULL, status VARCHAR(64) NOT NULL, note TEXT, serviceName VARCHAR(256), serviceOption VARCHAR(256), pricePaid VARCHAR(64), answers TEXT, isUrgent INT NOT NULL DEFAULT 0, commissionPaid INT NOT NULL DEFAULT 0, referralInvalid INT NOT NULL DEFAULT 0, referralInvalidReason VARCHAR(512), referralInvalidAt TIMESTAMP NULL, deliveryEstimate BIGINT, approval VARCHAR(16) NOT NULL DEFAULT 'approved', createdAt TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, deliveredNotifiedAt TIMESTAMP NULL, CHECK (serviceName <> 'FAIL_TEST_ORDER')) ENGINE=InnoDB",
  "CREATE TABLE IF NOT EXISTS orderStatusTypes (id INT AUTO_INCREMENT PRIMARY KEY, `key` VARCHAR(64) NOT NULL UNIQUE, isActive INT NOT NULL DEFAULT 1, isGlobal INT NOT NULL DEFAULT 1, sortOrder INT NOT NULL DEFAULT 0) ENGINE=InnoDB",
  "CREATE TABLE IF NOT EXISTS productStatusFlows (id INT AUTO_INCREMENT PRIMARY KEY, productId INT NOT NULL UNIQUE, flowId INT NOT NULL) ENGINE=InnoDB",
  "CREATE TABLE IF NOT EXISTS orderStatusFlows (id INT AUTO_INCREMENT PRIMARY KEY, isActive INT NOT NULL DEFAULT 1) ENGINE=InnoDB",
  "CREATE TABLE IF NOT EXISTS orderStatusFlowItems (id INT AUTO_INCREMENT PRIMARY KEY, flowId INT NOT NULL, statusKey VARCHAR(64) NOT NULL, sortOrder INT NOT NULL DEFAULT 0) ENGINE=InnoDB"
];

function makeFixture(serviceName = "Produto de teste",externalId=randomUUID()) {
  const order = { effectivePhone: phone, productId: 1, clientName: "Cliente teste", serviceName, serviceOption: "Opcao teste", answers: "[]" };
  const input = { externalId, customerId: 21, purchaseDigest: validraPurchaseDigest(order), amountCents: 4990, order };
  let charge: ValidraCharge = {
    id: "chg_" + externalId.replace(/-/g, ""), external_id: externalId, status: "active",
    amount: "49.90", payment: null, amount_refunded: "0.00", pix_copy_paste: "fake-ci-pix",
    qr_code_png_base64: null, expires_at: "2026-11-28T16:30:00Z", updated_at: "2026-11-28T16:00:00Z"
  };
  const transport = vi.fn<typeof fetch>(async (url, init) => {
    if (init?.method === "POST") {
      expect(url).toBe("https://app.validrapay.com/v1/charges");
      expect(init.headers).toMatchObject({ "Idempotency-Key": "chg-" + externalId });
      expect(JSON.parse(String(init.body))).toMatchObject({ external_id: externalId, amount: "49.90" });
    } else expect(["https://app.validrapay.com/v1/charges/" + charge.id,"https://app.validrapay.com/v1/charges/by-external-id/"+externalId]).toContain(url);
    return new Response(JSON.stringify(charge), { status: init?.method === "POST" ? 201 : 200 });
  });
  return {
    input, transport, client: new ValidraPayClient(key, transport),
    paid: (change: Partial<ValidraCharge> = {}) => {
      charge = { ...charge, status: "paid", payment: { end_to_end_id: "E-test", amount: "49.90", paid_at: "2026-11-28T16:10:00Z" }, ...change };
      return charge;
    },
  };
}

describe.skipIf(!dbUrl)("ValidraPay real MySQL integration (simulated provider)", () => {
  let pool: Pool;
  async function count(table: "orderStatusHistory" | "accessCodePhones" | "orderCounter" | "validra_webhook_events" | "financialSales") {
    const [rows] = await pool.query<RowDataPacket[]>("SELECT COUNT(*) AS total FROM " + table);
    return Number(rows[0].total);
  }
  async function releaseTestPoll(externalId: string) {
    await pool.execute("UPDATE validra_checkout_attempts SET last_query_at = NULL WHERE external_id = ?", [externalId]);
  }
  beforeAll(async () => {
    if(process.env.DATABASE_URL)throw new Error("Production DATABASE_URL is forbidden in this test");
    const url = new URL(dbUrl!);
    if (url.protocol !== "mysql:" || url.hostname !== "127.0.0.1" || url.pathname !== "/validra_ci" || url.username !== "validra_ci") throw new Error("Only the isolated local validra_ci database is allowed");
    pool = createPool(dbUrl!);
    vi.mocked(getDb).mockResolvedValue(drizzle(pool));
    for (const ddl of fixtureSchema) await pool.query(ddl);
    await ensureValidraAttemptStorage();
    await ensureValidraRecoveryStorage();
    await ensureValidraPilotStorage();
    await ensureCommercialStorage();
  }, 30000);
  beforeEach(async () => {
    // restoreAllMocks can reset module-level vi.fn implementations in this Vitest version.
    // Rebind the disposable connection for every test; never use DATABASE_URL.
    vi.mocked(getDb).mockResolvedValue(drizzle(pool));
    vi.stubEnv("VALIDRA_PILOT_ENABLED","true");
    vi.mocked(getSystemConfig).mockResolvedValue(null);
    for (const table of ["validra_commercial_grants","validra_pilot_grants","customerPasswordSessions","productOptions","products","validra_payment_recovery","financialSales","validra_checkout_attempts", "orderStatusHistory", "accessCodePhones", "accessCodes", "orderCounter", "customers", "orderStatusTypes"]) await pool.query("DELETE FROM " + table);
    await pool.execute("INSERT INTO customers (id, phone) VALUES (21, ?)", [phone]);
    await pool.execute("INSERT INTO orderStatusTypes (`key`) VALUES ('pedido_recebido')");
  });
  afterEach(()=>{vi.unstubAllEnvs();});
  afterAll(async () => { if (pool) await pool.end(); });
  async function seedGrant(id:string,maxCents=4990){
    await pool.execute("INSERT INTO validra_pilot_grants(id,slot,customer_id,product_id,max_cents,expires_at) VALUES(?,1,21,1,?,CURRENT_TIMESTAMP(3)+INTERVAL 30 MINUTE)",[id,maxCents]);
  }

  it("commercial checkout issues one grant across concurrent sessions and blocks new POST after disable",async()=>{
    const token="local-ci-session-"+randomUUID();
    await pool.execute("INSERT INTO products(id,name,isActive) VALUES(1,?,1)",["Produto de teste"]);
    await pool.execute("INSERT INTO productOptions(id,productId,label,price,isActive,originalPrice,autoScheduleEnabled) VALUES(11,1,?,?,1,'',0)",["Opcao teste","R$ 49,90"]);
    await pool.execute("INSERT INTO customerPasswordSessions(id,phone,token,expiresAt) VALUES(1,?,?,CURRENT_TIMESTAMP+INTERVAL 1 HOUR)",[phone,token]);
    vi.mocked(getSystemConfig).mockImplementation(async k=>k===COMMERCIAL_PROVIDER_KEY?"validrapay":null);
    vi.stubEnv("VALIDRA_PILOT_ENABLED","false");
    const selection={cpToken:token,phone,productId:1,optionId:11};
    const [a,b]=await Promise.all([selectValidraCheckout(selection),selectValidraCheckout(selection)]);
    expect(a).toMatchObject({eligible:true,blocked:false});
    expect(a.grantId).toBe(b.grantId);
    expect(a.grantId).not.toBeNull();
    const f=makeFixture("Produto de teste",a.grantId!);
    const snapshot:ValidraRecoverySnapshot={version:1,input:{validraAttemptId:f.input.externalId,phone,productId:1,optionId:11},pricing:{customerId:21,phone,amountCents:4990,service:"Produto de teste",nameOption:"Opcao teste",price:"R$ 49,90"},audioDrafts:[],promotionalOrderAtCheckout:false,couponAppliedAtCheckout:false};
    const digest=await reserveValidraRecovery(snapshot,false,true);
    vi.mocked(getSystemConfig).mockResolvedValue(null);
    await expect(runValidraCheckout({...f.input,purchaseDigest:digest},false,f.client,true)).rejects.toThrow("validra_pilot_disabled");
    expect(f.transport).not.toHaveBeenCalled();
    vi.mocked(getSystemConfig).mockImplementation(async k=>k===COMMERCIAL_PROVIDER_KEY?"validrapay":null);
    await releaseTestPoll(f.input.externalId);
    expect(await runValidraCheckout({...f.input,purchaseDigest:digest},false,f.client,true)).toMatchObject({kind:"payment"});
    vi.mocked(getSystemConfig).mockResolvedValue(null);
    f.paid();
    await releaseTestPoll(f.input.externalId);
    expect(await runValidraCheckout({...f.input,purchaseDigest:digest},false,f.client,true)).toMatchObject({kind:"persisted"});
    expect(f.transport.mock.calls.filter(([,init])=>init?.method==="POST")).toHaveLength(1);
    expect(await count("financialSales")).toBe(1);
  });

  it("creates an unpaid Pix, confirms paid, and returns one order after repeated requests", async () => {
    const f = makeFixture();
    expect(await runValidraCheckout(f.input, true, f.client)).toMatchObject({ kind: "payment", payment: { amount: "49.90", pixCopyPaste: "fake-ci-pix" } });
    expect(await count("orderStatusHistory")).toBe(0);
    expect(await count("financialSales")).toBe(0);
    await expect(runValidraCheckout(f.input, true, f.client)).rejects.toThrow("validra_wait_before_retry");
    expect(f.transport).toHaveBeenCalledTimes(1);
    f.paid();
    await releaseTestPoll(f.input.externalId);
    const paid = await runValidraCheckout(f.input, false, f.client);
    expect(paid).toMatchObject({ kind: "persisted", order: { initialStatus: "pedido_recebido" } });
    if (paid.kind !== "persisted") throw new Error("order missing");
    expect(await runValidraCheckout(f.input, false, f.client)).toEqual({ kind: "duplicate", registrationId: paid.order.registrationId });
    expect(await count("orderStatusHistory")).toBe(1);
    expect(await count("accessCodePhones")).toBe(1);
    expect(f.transport).toHaveBeenCalledTimes(2);
    const [rows] = await pool.query<RowDataPacket[]>("SELECT pricePaid, registrationId FROM orderStatusHistory");
    expect(rows[0]).toMatchObject({ pricePaid: "R$ 49,90", registrationId: paid.order.registrationId });
    const [sales]=await pool.query<RowDataPacket[]>("SELECT registrationId,saleValue,status,paymentMethod,receivedDate FROM financialSales");
    expect(sales).toHaveLength(1);
    expect(sales[0]).toMatchObject({registrationId:paid.order.registrationId,saleValue:4990,status:"pago",paymentMethod:"pix",receivedDate:Date.parse("2026-11-28T16:10:00Z")});
  });

  it("recovers a paid attempt with no browser, using the frozen order and GET only",async()=>{
    const f=makeFixture();
    const snapshot:ValidraRecoverySnapshot={version:1,input:{validraAttemptId:f.input.externalId,productId:1,phone,clientName:"Cliente teste",service:"Produto de teste",nameOption:"Opcao teste"},pricing:{customerId:21,phone,amountCents:4990,service:"Produto de teste",nameOption:"Opcao teste",price:"R$ 49,90"},audioDrafts:[],promotionalOrderAtCheckout:false,couponAppliedAtCheckout:false};
    await expect(reserveValidraRecovery({...snapshot,input:{...snapshot.input,cpToken:"secret"}},true)).rejects.toThrow("validra_recovery_unsupported_payload");
    await seedGrant(f.input.externalId);
    const purchaseDigest=await reserveValidraRecovery(snapshot,false,true);
    const input={...f.input,purchaseDigest};
    await runValidraCheckout(input,false,f.client,true);
    expect(await loadOwnedValidraRecovery(f.input.externalId,"11999990001")).toBeNull();
    expect(await loadOwnedValidraRecovery(f.input.externalId,phone)).toMatchObject({kind:"pending",snapshot});
    const due=async()=>pool.execute("UPDATE validra_payment_recovery SET next_check_at=CURRENT_TIMESTAMP(3)-INTERVAL 1 SECOND");
    await due();
    const resume=vi.fn(async recovery=>{
      expect(recovery.snapshot).toEqual(snapshot);
      const paid=await persistPaidValidraOrder(input,f.client,recovery.charge);
      expect(paid.duplicate).toBe(false);
      await completeValidraRecovery(f.input.externalId);
    });
    expect(await processNextValidraRecovery(resume,f.client)).toBe(true);
    expect(resume).not.toHaveBeenCalled();
    f.paid();await due();
    expect(await processNextValidraRecovery(resume,f.client)).toBe(true);
    expect(resume).toHaveBeenCalledTimes(1);
    expect(await processNextValidraRecovery(resume,f.client)).toBe(false);
    expect(await count("orderStatusHistory")).toBe(1);
    expect(await count("financialSales")).toBe(1);
    expect(f.transport.mock.calls.filter(([,init])=>init?.method==="POST")).toHaveLength(1);
    const [rows]=await pool.query<RowDataPacket[]>("SELECT state,snapshot_json FROM validra_payment_recovery");
    expect(rows).toMatchObject([{state:"complete",snapshot_json:null}]);
  });

  it("recovers one paid attempt under concurrent workers without SKIP LOCKED, retaining pilot and lease guards",async()=>{
    const f=makeFixture();
    const snapshot:ValidraRecoverySnapshot={version:1,input:{validraAttemptId:f.input.externalId,productId:1,phone,clientName:"Cliente teste",service:"Produto de teste",nameOption:"Opcao teste"},pricing:{customerId:21,phone,amountCents:4990,service:"Produto de teste",nameOption:"Opcao teste",price:"R$ 49,90"},audioDrafts:[],promotionalOrderAtCheckout:false,couponAppliedAtCheckout:false};
    await seedGrant(f.input.externalId);
    const purchaseDigest=await reserveValidraRecovery(snapshot,false,true);
    const input={...f.input,purchaseDigest};
    await runValidraCheckout(input,false,f.client,true);
    f.paid();
    await pool.execute("UPDATE validra_payment_recovery SET next_check_at=CURRENT_TIMESTAMP(3)-INTERVAL 1 SECOND");
    const restricted=drizzle(pool,{logger:{logQuery(query:string){
      if(/FOR\s+UPDATE\s+SKIP\s+LOCKED/i.test(query))throw Error("Fixture transport rejects SKIP LOCKED");
    }}});
    vi.mocked(getDb).mockResolvedValue(restricted);
    try{
      const resume=vi.fn(async recovery=>{
        expect(recovery.snapshot).toEqual(snapshot);
        const paid=await persistPaidValidraOrder(input,f.client,recovery.charge);
        expect(paid.duplicate).toBe(false);
        await completeValidraRecovery(f.input.externalId);
      });
      // A mismatched grant cannot authorize a provider GET or fulfillment.
      await pool.execute("UPDATE validra_pilot_grants SET claimed_amount_cents=claimed_amount_cents+1 WHERE claimed_external_id=?",[f.input.externalId]);
      expect(await processNextValidraRecovery(resume,f.client)).toBe(false);
      expect(f.transport).toHaveBeenCalledTimes(1);
      await pool.execute("UPDATE validra_pilot_grants SET claimed_amount_cents=claimed_amount_cents-1 WHERE claimed_external_id=?",[f.input.externalId]);
      await pool.execute("UPDATE validra_payment_recovery SET lease_token='fixture-other-worker',lease_until=CURRENT_TIMESTAMP(3)+INTERVAL 180 SECOND");
      expect(await processNextValidraRecovery(resume,f.client)).toBe(false);
      expect(f.transport).toHaveBeenCalledTimes(1);
      await pool.execute("UPDATE validra_payment_recovery SET lease_until=CURRENT_TIMESTAMP(3)-INTERVAL 1 SECOND");
      const winners=await Promise.all([processNextValidraRecovery(resume,f.client),processNextValidraRecovery(resume,f.client)]);
      expect(winners.filter(Boolean)).toHaveLength(1);
      expect(resume).toHaveBeenCalledOnce();
      expect(await count("orderStatusHistory")).toBe(1);
      expect(await count("financialSales")).toBe(1);
      expect(await processNextValidraRecovery(resume,f.client)).toBe(false);
      expect(f.transport.mock.calls.filter(([,init])=>init?.method==="POST")).toHaveLength(1);
      expect(f.transport).toHaveBeenCalledTimes(2);
    }finally{vi.mocked(getDb).mockResolvedValue(drizzle(pool));}
  });

  it("runs the actual submitFiles HTTP route, confirms after the browser closes, and preserves the original follow-up calls",async()=>{
    const f=makeFixture();
    const token="local-ci-session-"+randomUUID();
    await pool.execute("INSERT INTO products(id,name,isActive) VALUES(1,?,1)",["Produto de teste"]);
    await pool.execute("INSERT INTO productOptions(id,productId,label,price,isActive,originalPrice,autoScheduleEnabled) VALUES(11,1,?,?,1,'',0)",["Opcao teste","R$ 49,90"]);
    await pool.execute("INSERT INTO customerPasswordSessions(id,phone,token,expiresAt) VALUES(1,?,?,CURRENT_TIMESTAMP+INTERVAL 1 HOUR)",[phone,token]);
    await seedGrant(f.input.externalId);
    vi.mocked(getSystemConfig).mockImplementation(async k=>k===COMMERCIAL_PROVIDER_KEY?null:"validrapay"); // stale global setting must not unlock checkout
    vi.mocked(listProductOptions).mockResolvedValue([{id:11,productId:1,label:"Opcao teste",price:"R$ 49,90",isActive:1,originalPrice:""}] as any);
    vi.mocked(getCustomerByPhone).mockResolvedValue(null);
    vi.mocked(addOrderFile).mockClear();
    vi.mocked(assignOrderStatusFlow).mockClear();
    vi.mocked(sendMailDirect).mockClear();
    vi.mocked(ensureAutomaticScheduleForOrder).mockClear();
    vi.stubEnv("VALIDRA_API_KEY",key);
    vi.stubEnv("H2_CUSTOMER_OTP_V2_ENABLED","false");
    const localFetch=globalThis.fetch;
    vi.stubGlobal("fetch",f.transport);
    let server:ReturnType<ReturnType<typeof express>["listen"]>|undefined;
    try{
      const {appRouter}=await import("./routers");
      const app=express();
      app.use("/api/trpc",createExpressMiddleware({
        router:appRouter,
        createContext:({req,res})=>({req,res,user:null}),
      }));
      server=app.listen(0,"127.0.0.1");
      await new Promise<void>(resolve=>server!.once("listening",resolve));
      const endpoint="http://127.0.0.1:"+(server.address() as AddressInfo).port+"/api/trpc/uploads.submitFiles";
      const payload={validraAttemptId:f.input.externalId,cpToken:token,phone,clientName:"Cliente teste",
        email:"customer@example.test",city:"Teste",productId:1,optionId:11,autoScheduleOptionId:11,
        service:"untrusted service",nameOption:"untrusted option",price:"R$ 0,51",
        answers:JSON.stringify([{questionId:5,question:"Pergunta existente",answer:"Resposta existente"}]),
        documents:[{label:"Documento existente",url:"https://example.test/order-docs/fixture.pdf",fileKey:"order-docs/fixture.pdf",mime:"application/pdf"}],
      };
      const submit=async(body:typeof payload)=>{
        const response=await localFetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({json:body})});
        const result=await response.json() as any;
        expect(response.status,JSON.stringify(result)).toBe(200);
        return result.result.data.json;
      };
      const anonymous=appRouter.createCaller({req:{headers:{},socket:{}} as any,res:{} as any,user:null});
      expect(await anonymous.pix.checkoutProvider()).toMatchObject({provider:"manual",validraReady:true,pilotEnabled:true});
      await expect(anonymous.pix.armValidraPilot({phone,productId:1,maxCents:4990,editPassword:"invalid"})).rejects.toThrow();
      expect(await anonymous.pix.validraPilotEligibility({cpToken:token,phone,productId:1,optionId:11})).toEqual({eligible:true,grantId:f.input.externalId});
      expect(await anonymous.pix.validraPilotEligibility({cpToken:"invalid-session-"+randomUUID(),phone,productId:1,optionId:11})).toEqual({eligible:false,grantId:null});
      expect((await submit({...payload,validraAttemptId:randomUUID()})).success).toBe(false);
      expect(f.transport).not.toHaveBeenCalled();
      const pending=await submit(payload);
      expect(pending).toMatchObject({success:false,validraPayment:{amount:"49.90",pixCopyPaste:"fake-ci-pix"}});
      expect(await count("financialSales")).toBe(0);
      expect(await count("orderStatusHistory")).toBe(0);
      expect(addOrderFile).not.toHaveBeenCalled();
      expect(sendMailDirect).not.toHaveBeenCalled();
      // Neither a different logged-in identity nor browser price is trusted.
      expect((await submit({...payload,cpToken:"invalid-session-"+randomUUID()})).success).toBe(false);
      expect(await anonymous.pix.validraPilotEligibility({cpToken:token,phone,productId:1,optionId:11})).toEqual({eligible:false,grantId:null});
      expect((await submit({...payload,validraAttemptId:randomUUID()})).success).toBe(false);
      expect(f.transport.mock.calls.filter(([,init])=>init?.method==="POST")).toHaveLength(1);
      vi.stubEnv("VALIDRA_PILOT_ENABLED","false"); // disabling new charges must not strand a paid order
      f.paid();
      await pool.execute("UPDATE validra_payment_recovery SET next_check_at=CURRENT_TIMESTAMP(3)-INTERVAL 1 SECOND");
      const resume=vi.fn(async recovery=>{
        const caller=appRouter.createCaller({req:{headers:{},socket:{}} as any,res:{} as any,user:null,validraRecovery:recovery});
        const result=await caller.uploads.submitFiles(recovery.snapshot.input as Parameters<typeof caller.uploads.submitFiles>[0]);
        expect(result).toMatchObject({success:true});
        return result;
      });
      expect(await processNextValidraRecovery(resume,f.client)).toBe(true);
      expect(resume).toHaveBeenCalledTimes(1);
      const [orders]=await pool.query<RowDataPacket[]>("SELECT registrationId,pricePaid,serviceName,serviceOption,answers FROM orderStatusHistory");
      expect(orders).toHaveLength(1);
      expect(orders[0]).toMatchObject({pricePaid:"R$ 49,90",serviceName:"Produto de teste",serviceOption:"Opcao teste",answers:payload.answers});
      expect(addOrderFile).toHaveBeenCalledTimes(1);
      expect(addOrderFile).toHaveBeenCalledWith(expect.objectContaining({registrationId:orders[0].registrationId,label:"Documento existente",fileUrl:payload.documents[0].url}));
      expect(assignOrderStatusFlow).toHaveBeenCalledTimes(1);
      expect(ensureAutomaticScheduleForOrder).toHaveBeenCalledTimes(1);
      expect(sendMailDirect).toHaveBeenCalledTimes(2);
      const [sales]=await pool.query<RowDataPacket[]>("SELECT registrationId,saleValue,status FROM financialSales");
      expect(sales).toEqual([expect.objectContaining({registrationId:orders[0].registrationId,saleValue:4990,status:"pago"})]);
      expect(await submit(payload)).toMatchObject({success:true,registrationId:orders[0].registrationId});
      expect(await count("orderStatusHistory")).toBe(1);
      expect(addOrderFile).toHaveBeenCalledTimes(1);
      expect(sendMailDirect).toHaveBeenCalledTimes(2);
      expect(f.transport.mock.calls.filter(([,init])=>init?.method==="POST")).toHaveLength(1);
    }finally{
      if(server)await new Promise<void>(resolve=>server!.close(()=>resolve()));
      vi.unstubAllGlobals();vi.unstubAllEnvs();
      vi.mocked(getSystemConfig).mockResolvedValue(null);
    }
  },90000);

  it("arms and revokes only an active product and customer, with provider GET readiness",async()=>{
    await pool.execute("INSERT INTO products(id,name,isActive) VALUES(1,'Produto teste',1)");
    const ready=vi.spyOn(ValidraPayClient.prototype,"checkReadiness").mockResolvedValue({ready:true,chargesEnabled:true,webhookConfigured:true,validScopes:true});
    vi.stubEnv("VALIDRA_API_KEY",key);
    vi.stubEnv("VALIDRA_PILOT_ENABLED","false");
    await expect(armValidraPilot({phone,productId:1,maxCents:4990})).rejects.toThrow("validra_pilot_disabled");
    vi.stubEnv("VALIDRA_PILOT_ENABLED","true");
    await expect(armValidraPilot({phone,productId:99,maxCents:4990})).rejects.toThrow("validra_selection_unavailable");
    const grant=await armValidraPilot({phone,productId:1,maxCents:4990});
    expect(grant).toMatchObject({state:"armed",phone,productId:1,maxCents:4990});
    expect(ready).toHaveBeenCalledTimes(1);
    await expect(armValidraPilot({phone,productId:1,maxCents:4990})).rejects.toThrow();
    expect(await revokeValidraPilot(grant!.id)).toMatchObject({state:"revoked"});
    await expect(claimValidraPilot({externalId:grant!.id,customerId:21,productId:1,amountCents:4990,purchaseDigest:"a".repeat(64)})).rejects.toThrow("validra_pilot_not_authorized");
    ready.mockRestore();
  });
  it("rejects a different client, product, excessive amount, grant ID and expired release",async()=>{
    const f=makeFixture();
    await seedGrant(f.input.externalId);
    const p={...f.input,productId:1};
    for(const change of [{customerId:22},{productId:2},{amountCents:4991},{externalId:randomUUID()}]){
      await expect(claimValidraPilot({...p,...change})).rejects.toThrow("validra_pilot_not_authorized");
    }
    await pool.execute("UPDATE validra_pilot_grants SET expires_at=CURRENT_TIMESTAMP(3)-INTERVAL 1 SECOND");
    await expect(claimValidraPilot(p)).rejects.toThrow("validra_pilot_not_authorized");
    expect(f.transport).not.toHaveBeenCalled();
  });
  it("atomically permits one POST and does not repeat it after a lost response",async()=>{
    const f=makeFixture();
    await seedGrant(f.input.externalId);
    const p={...f.input,productId:1};
    await Promise.all([claimValidraPilot(p),claimValidraPilot(p)]);
    await expect(claimValidraPilot({...p,purchaseDigest:"b".repeat(64)})).rejects.toThrow("validra_pilot_attempt_conflict");
    await ensureValidraAttemptStorage();
    const {reserveValidraAttempt}=await import("./validraAttemptStorage");
    await reserveValidraAttempt(f.input);
    const create=vi.spyOn(f.client,"createCharge").mockRejectedValueOnce(new Error("lost response"));
    await expect(runValidraCheckout(f.input,false,f.client,true)).rejects.toThrow("lost response");
    await releaseTestPoll(f.input.externalId);
    expect(await runValidraCheckout(f.input,false,f.client,true)).toMatchObject({kind:"payment"});
    expect(create).toHaveBeenCalledTimes(1);
    create.mockRestore();
    expect(f.transport.mock.calls.every(([,init])=>init?.method!=="POST")).toBe(true);
    expect(await count("financialSales")).toBe(0);
  });
  it("allows exactly one concurrent right to POST",async()=>{
    const f=makeFixture();
    await seedGrant(f.input.externalId);
    await claimValidraPilot({...f.input,productId:1});
    const results=await Promise.all([claimValidraPilotPost(f.input),claimValidraPilotPost(f.input)]);
    expect(results.filter(Boolean)).toHaveLength(1);
    vi.stubEnv("VALIDRA_PILOT_ENABLED","false");
    expect(await claimValidraPilotPost(f.input)).toBe(false);
  });
  it("serializes two simultaneous confirmations of the same charge", async () => {
    const f = makeFixture();
    await runValidraCheckout(f.input, true, f.client);
    const paid = f.paid();
    const results = await Promise.all([persistPaidValidraOrder(f.input, f.client, paid), persistPaidValidraOrder(f.input, f.client, paid)]);
    expect(results.filter(r => !r.duplicate)).toHaveLength(1);
    expect(results.filter(r => r.duplicate)).toHaveLength(1);
    expect(new Set(results.map(r => r.registrationId)).size).toBe(1);
    expect(await count("orderStatusHistory")).toBe(1);
    expect(await count("accessCodePhones")).toBe(1);
  });

  it("rolls back the paid order if the existing financial sale cannot be written",async()=>{
    const f=makeFixture("FAIL_FINANCE");
    await runValidraCheckout(f.input,true,f.client);
    await expect(persistPaidValidraOrder(f.input,f.client,f.paid())).rejects.toThrow();
    for(const table of ["orderStatusHistory","accessCodePhones","financialSales","orderCounter"] as const)expect(await count(table)).toBe(0);
    const [rows]=await pool.execute<RowDataPacket[]>("SELECT state,registration_id FROM validra_checkout_attempts WHERE external_id=?",[f.input.externalId]);
    expect(rows[0]).toMatchObject({state:"pending",registration_id:null});
  });

  it("rejects changed customer, purchase or price, and a disabled new attempt", async () => {
    const f = makeFixture();
    await expect(runValidraCheckout(f.input, false, f.client)).rejects.toThrow("validra_new_attempts_disabled");
    expect(f.transport).not.toHaveBeenCalled();
    await runValidraCheckout(f.input, true, f.client);
    for (const changed of [{ customerId: 22 }, { purchaseDigest: "b".repeat(64) }, { amountCents: 51 }]) {
      await expect(runValidraCheckout({ ...f.input, ...changed }, true, f.client)).rejects.toThrow("validra_attempt_conflict");
    }
    expect(await count("orderStatusHistory")).toBe(0);
    expect(f.transport).toHaveBeenCalledTimes(1);
  });

  it("does not create an order for the wrong amount or late/refunded payments", async () => {
    for (const changed of [{ amount_refunded: "1.00" }, { paid_after_expiration: true }, { paid_after_cancellation: true }, { payment: { end_to_end_id: "E-test", amount: "0.51", paid_at: "2026-11-28T16:10:00Z" } }]) {
      const f = makeFixture();
      await runValidraCheckout(f.input, true, f.client);
      f.paid(changed);
      await releaseTestPoll(f.input.externalId);
      await expect(runValidraCheckout(f.input, true, f.client)).rejects.toThrow("validra_payment_needs_review");
    }
    expect(await count("orderStatusHistory")).toBe(0);
  });

  it("rolls back registration and consumption when status insertion fails", async () => {
    const f = makeFixture("FAIL_TEST_ORDER");
    await runValidraCheckout(f.input, true, f.client);
    const paid = f.paid();
    await expect(persistPaidValidraOrder(f.input, f.client, paid)).rejects.toThrow();
    expect(await count("orderStatusHistory")).toBe(0);
    expect(await count("accessCodePhones")).toBe(0);
    expect(await count("orderCounter")).toBe(0);
    const [rows] = await pool.execute<RowDataPacket[]>("SELECT registration_id, state FROM validra_checkout_attempts WHERE external_id = ?", [f.input.externalId]);
    expect(rows[0]).toMatchObject({ registration_id: null, state: "pending" });
  });

  it("accepts a signed HTTP webhook only once and rejects tampered bytes", async () => {
    const secret = "local-ci-webhook-test-only";
    vi.stubEnv("VALIDRA_WEBHOOK_SECRET", secret);
    vi.stubEnv("VALIDRA_WEBHOOK_PREVIOUS_SECRET", "");
    const app = express();
    registerValidraWebhook(app);
    app.use(express.json());
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>(resolve => server.once("listening", resolve));
    try {
      const target = "http://127.0.0.1:" + (server.address() as AddressInfo).port + "/webhooks/validrapay";
      const raw = JSON.stringify({ id: "evt_" + "A".repeat(26), type: "ping", api_version: "v1", environment: "production", created_at: "2026-11-28T16:00:00Z", data: {} });
      const t = Math.floor(Date.now() / 1000);
      const sig = createHmac("sha256", secret).update(t + "." + raw).digest("hex");
      const send = (body: string) => fetch(target, { method: "POST", headers: { "Content-Type": "application/json", "Validra-Signature": "t=" + t + ",v1=" + sig }, body });
      expect((await send(raw + " ")).status).toBe(401);
      expect((await send(raw)).status).toBe(204);
      expect((await send(raw)).status).toBe(204);
      expect(await count("validra_webhook_events")).toBe(1);
      expect(await count("orderStatusHistory")).toBe(0);
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
      vi.unstubAllEnvs();
    }
  });
});
