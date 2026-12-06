import express from "express";
import { createHmac, randomUUID } from "node:crypto";
import type { Server } from "node:http";
import { createPool, type Pool } from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks=vi.hoisted(()=>({getDb:vi.fn(),isAdmin:vi.fn()}));
vi.mock("./db",()=>({getDb:mocks.getDb}));
vi.mock("./_core/trpc",()=>({isAdminJwtValid:mocks.isAdmin}));
vi.mock("./backupRestoreService",()=>({isSystemRestoreLocked:()=>false}));
vi.mock("./validraCommercial",()=>({commercialCheckoutMode:async()=>"manual"}));
vi.mock("./checkoutPaymentProvider",()=>({validraCartOperationalReady:()=>false}));
vi.mock("./fipeCatalogProxy",()=>({createFipeCatalogService:()=>({load:async (r:{kind:string})=>({
  data:r.kind==="brands"?[{code:"11111111-1111-4111-8111-111111111111",name:"Marca fictícia"}]:[{code:"22222222-2222-4222-8222-222222222222",name:"Modelo fictício"}],
  source:"cache",
})})}));
import { registerChassiCoreAccounts } from "./chassiCoreAccounts";
import { processNextChassiCoreReconciliation, processNextChassiCoreWebhookEvent, type ChassiCorePaymentRuntime, type ChassiCoreValidraClient } from "./chassiCorePayments";
import { registerValidraWebhook } from "./validraWebhook";
import { validraAmount, type ValidraCharge } from "./validraPay";

const enabled=process.env.CHASSICORE_ISOLATED_DB==="1";
describe.skipIf(!enabled)("ChassiCore - disposable MySQL, synthetic data only",()=>{
  let pool:Pool,server:Server,url:string,webhookUrl:string;
  const adminCookie="synthetic_admin=1";
  const pass="Synthetic-password-2026";
  const webhookSecret="synthetic-validrapay-webhook-secret";
  let sequence=0;
  let paymentEnabled=false;
  let providerResponseMode:"normal"|"wrong_amount"="normal";
  let providerCreateCalls=0;
  const syntheticCharges=new Map<string,ValidraCharge>();
  const syntheticClient:ChassiCoreValidraClient={
    checkReadiness:async()=>({ready:true,chargesEnabled:true,webhookConfigured:true,validScopes:true}),
    createCharge:async attempt=>{
      providerCreateCalls++;
      const current=syntheticCharges.get(attempt.externalId);
      if(current)return current;
      const amount=validraAmount(attempt.amountCents);
      const charge:ValidraCharge={
        id:"chg_"+randomUUID().replace(/-/g,""),
        external_id:attempt.externalId,
        status:"active",
        amount:providerResponseMode==="wrong_amount"?validraAmount(attempt.amountCents+100):amount,
        pix_copy_paste:"000201-SYNTHETIC-"+attempt.externalId,
        qr_code_png_base64:"c3ludGhldGlj",
        expires_at:new Date(Date.now()+300000).toISOString(),
        updated_at:new Date().toISOString(),
        payment:null,
        amount_refunded:"0.00",
        paid_after_expiration:false,
        paid_after_cancellation:false,
      };
      syntheticCharges.set(attempt.externalId,charge);
      return charge;
    },
    getCharge:async attempt=>{
      const charge=syntheticCharges.get(attempt.externalId);
      if(!charge||charge.id!==attempt.chargeId)throw new Error("validra_charge_mismatch");
      return charge;
    },
    getChargeByExternalId:async attempt=>{
      const charge=syntheticCharges.get(attempt.externalId);
      if(!charge)throw new Error("validra_charge_not_found");
      return charge;
    },
  };
  const paymentRuntime:ChassiCorePaymentRuntime={
    chargesEnabled:()=>paymentEnabled,
    createClient:()=>syntheticClient,
  };
  const clearProvider=()=>{
    paymentEnabled=false;
    providerResponseMode="normal";
    providerCreateCalls=0;
    syntheticCharges.clear();
  };
  const phone=()=>`119${10_000_000+((Date.now()+sequence++)%90_000_000)}`;
  const suffix=()=>`${Date.now()}-${sequence++}`;
  const syntheticVin=()=>{
    const hidden=randomUUID().replace(/-/g,"").toUpperCase();
    return `9BRB29${hidden.slice(0,3)}K${hidden.slice(3,6)}84${hidden.slice(6,8)}`;
  };
  beforeAll(async()=>{
    // Fixed loopback target. Never read DATABASE_URL or production credentials.
    pool=createPool({host:"127.0.0.1",port:3306,user:"chassicore_test",password:"isolated_ci_only",database:"chassicore_test",connectionLimit:4,timezone:"Z"});
    const [result]=await pool.query("SELECT DATABASE() AS db");
    expect(result).toEqual([{db:"chassicore_test"}]);
    await pool.query("CREATE TABLE IF NOT EXISTS products(id INT PRIMARY KEY,name VARCHAR(128),isActive INT)");
    await pool.query("CREATE TABLE IF NOT EXISTS productOptions(id INT PRIMARY KEY,productId INT,label VARCHAR(128),price VARCHAR(64),isActive INT,sortOrder INT)");
    await pool.query("INSERT IGNORE INTO products(id,name,isActive) VALUES(1,'ChassiCore',0),(2,'Outro',1)");
    await pool.query("INSERT IGNORE INTO productOptions(id,productId,label,price,isActive,sortOrder) VALUES(1,1,'Consulta fictícia','R$ 10,00',0,0)");
    mocks.getDb.mockResolvedValue(drizzle(pool));
    mocks.isAdmin.mockImplementation(req=>req.headers.cookie===adminCookie);
    const app=express();
    app.use("/api/chassicore",express.json({limit:"8kb"}));
    registerChassiCoreAccounts(app,paymentRuntime);
    registerValidraWebhook(app);
    await new Promise<void>((resolve,reject)=>{server=app.listen(0,"127.0.0.1",resolve);server.once("error",reject);});
    const address=server.address();
    if(!address||typeof address==="string")throw Error("Isolated server not listening");
    url="http://127.0.0.1:"+address.port+"/api/chassicore";
    webhookUrl="http://127.0.0.1:"+address.port+"/webhooks/validrapay";
  },20000);
  beforeEach(()=>{
    clearProvider();
    vi.stubEnv("VALIDRA_WEBHOOK_SECRET",webhookSecret);
    vi.stubEnv("VALIDRA_WEBHOOK_PREVIOUS_SECRET","");
  });
  afterAll(async()=>{
    if(server)await new Promise<void>(resolve=>{server.close(()=>resolve());server.closeAllConnections();});
    if(pool)await pool.end();
    vi.unstubAllEnvs();
  });
  async function req(path:string,body?:object,cookie?:string){
    const headers:Record<string,string>={};
    if(cookie)headers.Cookie=cookie;
    if(body!==undefined){headers["Content-Type"]="application/json";headers["X-ChassiCore-Request"]="1";}
    return fetch(url+path,{headers,...(body===undefined?{}:{method:"POST",body:JSON.stringify(body)})});
  }
  async function expectStatus(response:Response,status:number){
    const text=await response.text();
    expect(response.status,text).toBe(status);
    return text?JSON.parse(text):null;
  }
  function setSyntheticChargePaid(externalId:string,refundedCents=0,fullyRefunded=false){
    const charge=syntheticCharges.get(externalId);
    if(!charge)throw Error("Synthetic ValidraPay charge not found");
    const amountRefunded=refundedCents===0?"0.00":validraAmount(refundedCents);
    syntheticCharges.set(externalId,{
      ...charge,
      status:fullyRefunded?"refunded":"paid",
      amount_refunded:amountRefunded,
      payment:{
        end_to_end_id:"SYN-"+externalId,
        amount:charge.amount,
        paid_at:new Date(Date.now()-1000).toISOString(),
      },
      updated_at:new Date().toISOString(),
    });
  }
  function setSyntheticChargeTerminal(externalId:string,status:"expired"|"cancelled"|"refused"){
    const charge=syntheticCharges.get(externalId);
    if(!charge)throw Error("Synthetic ValidraPay charge not found");
    syntheticCharges.set(externalId,{
      ...charge,status,payment:null,amount_refunded:"0.00",
      paid_after_expiration:false,paid_after_cancellation:false,
      updated_at:new Date().toISOString(),
    });
  }
  async function sendSyntheticWebhook(externalId:string,eventId="evt_"+randomUUID().replace(/-/g,"").slice(0,26)){
    const charge=syntheticCharges.get(externalId);
    if(!charge)throw Error("Synthetic ValidraPay charge not found");
    return sendWebhookCharge(charge,eventId);
  }
  async function sendWebhookCharge(charge:ValidraCharge,eventId="evt_"+randomUUID().replace(/-/g,"").slice(0,26)){
    const raw=JSON.stringify({
      id:eventId,type:"charge.updated",api_version:"v1",environment:"production",
      created_at:new Date().toISOString(),data:{charge},
    });
    const timestamp=Math.floor(Date.now()/1000);
    const signature=createHmac("sha256",webhookSecret).update(timestamp+"."+raw).digest("hex");
    return fetch(webhookUrl,{
      method:"POST",
      headers:{"Content-Type":"application/json","Validra-Signature":"t="+timestamp+",v1="+signature},
      body:raw,
    });
  }
  async function processSyntheticWebhook(eventId:string){
    for(let attempt=0;attempt<20;attempt++){
      const [eventRows]=await pool.query("SELECT state FROM chassicore_payment_webhook_events WHERE event_id=?",[eventId]);
      const state=(eventRows as Array<{state:string}>)[0]?.state;
      if(state!=="pending")return state;
      if(!await processNextChassiCoreWebhookEvent(syntheticClient))break;
    }
    const [eventRows]=await pool.query("SELECT state FROM chassicore_payment_webhook_events WHERE event_id=?",[eventId]);
    return (eventRows as Array<{state:string}>)[0]?.state;
  }
  async function creditWalletWithSyntheticTopup(cookie:string,amountCents=2000){
    paymentEnabled=true;
    const idempotencyKey=randomUUID();
    const created=await expectStatus(await req("/wallet/topups",{amountCents,idempotencyKey},cookie),201);
    expect(created.status).toBe("pending");
    const [topupRows]=await pool.query(
      "SELECT id,external_id FROM chassicore_wallet_topups WHERE idempotency_key=?",[idempotencyKey],
    );
    const topup=(topupRows as Array<{id:number|string;external_id:string}>)[0];
    if(!topup)throw Error("Synthetic wallet topup not saved");
    setSyntheticChargePaid(topup.external_id);
    const eventId="evt_"+randomUUID().replace(/-/g,"").slice(0,26);
    expect((await sendSyntheticWebhook(topup.external_id,eventId)).status).toBe(204);
    expect(await processSyntheticWebhook(eventId)).toBe("processed");
    return {idempotencyKey,topupId:Number(topup.id),externalId:topup.external_id};
  }
  async function login(phone:string,password=pass){
    const response=await req("/login",{phone,password});
    expect(response.status).toBe(200);
    const cookie=response.headers.get("set-cookie")?.split(";")[0];
    expect(cookie).toMatch(/^chassicore_session=/);
    return cookie!;
  }
  async function createCommercialProduct(protectedSupply:boolean,initialStock=3,priceCents=2500,modelYear=2026,manufactureYear=2025){
    const unique=suffix();
    const response=await expectStatus(await req("/admin/commerce/products",{
      vehicle:{brand:"11111111-1111-4111-8111-111111111111",model:"22222222-2222-4222-8222-222222222222",year:modelYear,manufacture:manufactureYear},
      details:{
        version:"Versão de teste "+unique,description:"Produto comercial sintético para integração.",
        priceCents,status:"active",supplierId:"Fornecedor de teste "+unique,
        supplierReference:"PRINCIPAL-"+unique,protectedSupply,initialStock,
      },
    },adminCookie),201);
    return response.product as {
      id:number;brand:string;model:string;brandName:string;modelName:string;year:number;manufacture:number;
      version:string;description:string;priceCents:number;status:string;supplierId:string;supplierReference:string;
      protectedSupply:boolean;stockQuantity:number;reservedQuantity:number;availableQuantity:number;revision:number;stockRevision:number;
    };
  }
  it("persists accounts, revokes sessions, and accepts a reset token only once",async()=>{
    const customerPhone=phone();
    await expectStatus(await req("/register",{phone:customerPhone,password:pass}),201);
    await expectStatus(await req("/register",{phone:customerPhone,password:pass}),409);
    const cookie=await login(customerPhone);
    expect(await expectStatus(await req("/session",undefined,cookie),200)).toEqual({phone:customerPhone});
    const list=await expectStatus(await req("/admin/accounts?phone="+customerPhone,undefined,adminCookie),200);
    const id=list.accounts[0].id;
    await expectStatus(await req("/admin/accounts/"+id+"/block",{blocked:true},adminCookie),200);
    expect(await expectStatus(await req("/session",undefined,cookie),200)).toEqual({phone:null});
    await expectStatus(await req("/login",{phone:customerPhone,password:pass}),401);
    await expectStatus(await req("/admin/accounts/"+id+"/block",{blocked:false},adminCookie),200);
    const nextCookie=await login(customerPhone);
    const reset=await expectStatus(await req("/admin/accounts/"+id+"/reset",{},adminCookie),200);
    expect(reset.expiresMinutes).toBe(30);
    expect(await expectStatus(await req("/session",undefined,nextCookie),200)).toEqual({phone:null});
    const nextPassword="Another-synthetic-password";
    await expectStatus(await req("/reset",{phone:customerPhone,token:reset.token,password:nextPassword}),200);
    await expectStatus(await req("/reset",{phone:customerPhone,token:reset.token,password:nextPassword}),400);
    expect(await login(customerPhone,nextPassword)).toMatch(/^chassicore_session=/);
  },15000);
  it("deduplicates catalog interest, isolates customer histories and audits review changes",async()=>{
    const customerPhone=phone(),otherPhone=phone();
    for(const p of [customerPhone,otherPhone])await expectStatus(await req("/register",{phone:p,password:pass}),201);
    const cookie=await login(customerPhone),otherCookie=await login(otherPhone);
    await expectStatus(await req("/admin/catalog/config",{productId:2,interestEnabled:true},adminCookie),409);
    await expectStatus(await req("/admin/catalog/config",{productId:1,interestEnabled:true},adminCookie),200);
    const modelYear=2100,manufactureYear=2100;
    const selection={brand:"11111111-1111-4111-8111-111111111111",model:"22222222-2222-4222-8222-222222222222",year:modelYear,manufacture:manufactureYear};
    for(let i=0;i<2;i++)await expectStatus(await req("/catalog/interest",selection,cookie),200);
    const demand=await expectStatus(await req("/admin/catalog/demand",undefined,adminCookie),200);
    expect(demand.demand.filter((item:{model_year:number;manufacture_year:number})=>
      Number(item.model_year)===modelYear&&Number(item.manufacture_year)===manufactureYear,
    )).toEqual([expect.objectContaining({requests:1,customers:1})]);
    const list=await expectStatus(await req("/admin/service/requests?status=pending",undefined,adminCookie),200);
    const item=list.requests.find((entry:{model_year:number;manufacture_year:number})=>
      Number(entry.model_year)===modelYear&&Number(entry.manufacture_year)===manufactureYear,
    );
    expect(item).toBeDefined();
    expect(item.status).toBe("pending");
    const key={accountId:item.account_id,brand:item.brand_code,model:item.model_code,year:item.model_year,manufacture:item.manufacture_year,day:item.interest_day};
    await expectStatus(await req("/admin/service/review",{key,status:"contact",expectedRevision:0},adminCookie),200);
    await expectStatus(await req("/admin/service/review",{key,status:"closed",expectedRevision:0},adminCookie),409);
    await expectStatus(await req("/admin/service/review",{key,status:"closed",expectedRevision:1},adminCookie),200);
    const qs=new URLSearchParams(Object.fromEntries(Object.entries(key).map(([k,v])=>[k,String(v)]))).toString();
    const own=await expectStatus(await req("/service/history?"+qs,undefined,cookie),200);
    expect(own.entries.map((x:{status:string})=>x.status)).toEqual(["closed","contact"]);
    await expectStatus(await req("/service/history?"+qs,undefined,otherCookie),404);
    const otherList=await expectStatus(await req("/service/requests",undefined,otherCookie),200);
    expect(otherList.requests).toEqual([]);
    await expectStatus(await req("/admin/catalog/config",{productId:1,interestEnabled:false},adminCookie),200);
    await expectStatus(await req("/catalog/interest",selection,cookie),409);
  },15000);
  it("only records interest when no individual chassi code is available",async()=>{
    const customerPhone=phone();
    await expectStatus(await req("/register",{phone:customerPhone,password:pass}),201);
    const cookie=await login(customerPhone);
    await expectStatus(await req("/admin/catalog/config",{productId:1,interestEnabled:true},adminCookie),200);
    const product=await createCommercialProduct(false,1,1000,2099,2099);
    const selection={brand:product.brand,model:product.model,year:product.year,manufacture:product.manufacture};
    expect((await req("/catalog/interest",selection,cookie)).status).toBe(200);
    const vin=("9BR"+randomUUID().replace(/-/g,"").toUpperCase()).slice(0,17);
    await expectStatus(await req("/admin/commerce/vin-inventory/import",{
      productId:product.id,vins:[vin],
    },adminCookie),201);
    const available=await req("/catalog/interest",selection,cookie);
    expect(available.status).toBe(409);
    expect(await available.json()).toMatchObject({error:expect.stringContaining("estoque disponível")});
    await creditWalletWithSyntheticTopup(cookie);
    const sale=await expectStatus(await req("/purchases",{
      productId:product.id,idempotencyKey:randomUUID(),
    },cookie),201);
    expect(sale.purchase.result.vin).toBe(vin);
    expect((await req("/catalog/interest",selection,cookie)).status).toBe(200);
  },20000);
  it("creates FIPE products, audits revisions, stock and atomic reference imports",async()=>{
    const product=await createCommercialProduct(false,3);
    expect(product).toMatchObject({revision:1,stockRevision:1,stockQuantity:3,availableQuantity:3,priceCents:2500,status:"active"});
    const details={
      version:product.version+" atualizada",description:"Descrição comercial atualizada.",
      priceCents:3500,status:"active",supplierId:product.supplierId,
      supplierReference:product.supplierReference,protectedSupply:false,
    };
    const updated=await expectStatus(await req("/admin/commerce/products/"+product.id,{details,expectedRevision:1},adminCookie),200);
    expect(updated.product).toMatchObject({revision:2,priceCents:3500,version:details.version});
    expect((await req("/admin/commerce/products/"+product.id,{details,expectedRevision:1},adminCookie)).status).toBe(409);
    const history=await expectStatus(await req("/admin/commerce/products/"+product.id+"/history",undefined,adminCookie),200);
    expect(history.entries.map((entry:{revision:number})=>Number(entry.revision))).toEqual([2,1]);
    const stock=await expectStatus(await req("/admin/commerce/products/"+product.id+"/stock",{
      delta:2,reason:"restock",expectedStockRevision:1,
    },adminCookie),200);
    expect(stock).toMatchObject({stockQuantity:5,stockRevision:2});
    expect((await req("/admin/commerce/products/"+product.id+"/stock",{
      delta:-10,reason:"adjustment",expectedStockRevision:2,
    },adminCookie)).status).toBe(409);
    expect((await req("/admin/commerce/products/"+product.id+"/stock",{
      delta:1,reason:"restock",expectedStockRevision:1,
    },adminCookie)).status).toBe(409);
    const availability=await expectStatus(await req("/admin/commerce/availability",undefined,adminCookie),200);
    expect(availability.items.find((item:{id:number})=>Number(item.id)===product.id)).toMatchObject({
      availableQuantity:5,availability:"replenishment",stockRevision:2,
    });

    const duplicateCode="DUP-"+product.id+"-"+suffix();
    const duplicateBatch=await req("/admin/commerce/references/import",{rows:[
      {productId:product.id,referenceCode:duplicateCode,status:"available"},
      {productId:product.id,referenceCode:duplicateCode,status:"replenishment"},
    ]},adminCookie);
    expect(duplicateBatch.status).toBe(409);
    const [emptyRows]=await pool.query("SELECT COUNT(*) AS count FROM chassicore_commercial_references WHERE product_id=?",[product.id]);
    expect(Number((emptyRows as Array<{count:number}>)[0].count)).toBe(0);
    const imported=await expectStatus(await req("/admin/commerce/references/import",{rows:[
      {productId:product.id,referenceCode:"REF-"+product.id+"-A",status:"available"},
      {productId:product.id,referenceCode:"REF-"+product.id+"-B",status:"replenishment"},
    ]},adminCookie),201);
    expect(imported.imported).toBe(2);
    expect((await req("/admin/commerce/references/import",{rows:[
      {productId:product.id,referenceCode:"REF-"+product.id+"-A",status:"available"},
    ]},adminCookie)).status).toBe(409);
    const references=await expectStatus(await req("/admin/commerce/references?productId="+product.id,undefined,adminCookie),200);
    expect(references.entries).toHaveLength(2);
  },20000);

  it("deletes only unlinked product registrations, retaining an audit snapshot",async()=>{
    const product=await createCommercialProduct(false,60);
    const path="/admin/commerce/products/"+product.id+"/delete";
    const confirmation={expectedRevision:product.revision,expectedStockRevision:product.stockRevision};
    expect((await req(path,confirmation)).status).toBe(403);
    expect((await req(path,{...confirmation,expectedRevision:product.revision+1},adminCookie)).status).toBe(409);
    const deleted=await expectStatus(await req(path,confirmation,adminCookie),200);
    expect(deleted).toEqual({deleted:true,productId:product.id});
    const [products]=await pool.query("SELECT id FROM chassicore_commercial_products WHERE id=?",[product.id]);
    expect(products).toEqual([]);
    const [archive]=await pool.query("SELECT product_snapshot,history_snapshot,stock_snapshot FROM chassicore_commercial_deleted_products WHERE product_id=?",[product.id]);
    const record=(archive as Array<{product_snapshot:string;history_snapshot:string;stock_snapshot:string}>)[0];
    expect(JSON.parse(record.product_snapshot)).toMatchObject({id:product.id,stock_quantity:60});
    expect(JSON.parse(record.history_snapshot)).toHaveLength(1);
    expect(JSON.parse(record.stock_snapshot)).toHaveLength(1);
    expect((await req(path,confirmation,adminCookie)).status).toBe(404);
  },20000);

  it("removes linked products from the catalog while preserving their references",async()=>{
    const product=await createCommercialProduct(false,10);
    await expectStatus(await req("/admin/commerce/references/import",{rows:[
      {productId:product.id,referenceCode:"KEEP-"+suffix(),status:"available"},
    ]},adminCookie),201);
    const path="/admin/commerce/products/"+product.id+"/delete";
    const removed=await expectStatus(await req(path,{
      expectedRevision:product.revision,expectedStockRevision:product.stockRevision,
    },adminCookie),200);
    expect(removed).toEqual({deleted:true,archived:true,productId:product.id});
    const [products]=await pool.query("SELECT id,status FROM chassicore_commercial_products WHERE id=?",[product.id]);
    expect(products).toEqual([{id:product.id,status:"inactive"}]);
    const [archive]=await pool.query("SELECT product_id FROM chassicore_commercial_archived_products WHERE product_id=?",[product.id]);
    expect(archive).toEqual([{product_id:product.id}]);
    const [references]=await pool.query("SELECT product_id FROM chassicore_commercial_references WHERE product_id=?",[product.id]);
    expect(references).toEqual([{product_id:product.id}]);
  },20000);

  it("allocates each VIN to one order, hides it until provider payment, and releases expired reservations",async()=>{
    paymentEnabled=true;
    const product=await createCommercialProduct(false,0);
    const vins=[
      ("9BR"+randomUUID().replace(/-/g,"").toUpperCase()).slice(0,17),
      ("9BR"+randomUUID().replace(/-/g,"").toUpperCase()).slice(0,17),
    ];
    expect((await req("/admin/commerce/vin-inventory/import",{
      productId:product.id,vins:[vins[0],vins[0]],
    },adminCookie)).status).toBe(409);
    const imported=await expectStatus(await req("/admin/commerce/vin-inventory/import",{
      productId:product.id,vins,
    },adminCookie),201);
    expect(imported).toMatchObject({imported:2,stockQuantity:2,availableQuantity:2});
    expect((await req("/admin/commerce/vin-inventory/import",{
      productId:product.id,vins:[vins[0]],
    },adminCookie)).status).toBe(409);

    const customerPhone=phone();
    await expectStatus(await req("/register",{phone:customerPhone,password:pass}),201);
    const cookie=await login(customerPhone);
    const query=new URLSearchParams({
      brand:product.brand,model:product.model,year:String(product.year),manufacture:String(product.manufacture),
    }).toString();
    const catalog=await expectStatus(await req("/catalog/commercial?"+query,undefined,cookie),200);
    expect(catalog.products.find((item:{id:number})=>item.id===product.id)).toMatchObject({
      vinInventory:true,availableQuantity:2,availability:"available",
    });
    expect(JSON.stringify(catalog)).not.toContain(vins[0]);
    expect((await req("/orders",{
      productId:product.id,quantity:2,idempotencyKey:randomUUID(),
    },cookie)).status).toBe(409);
    expect(providerCreateCalls).toBe(0);

    const firstOrder=await expectStatus(await req("/orders",{
      productId:product.id,quantity:1,idempotencyKey:randomUUID(),
    },cookie),201);
    const [firstAttemptRows]=await pool.query(
      "SELECT id,external_id FROM chassicore_payment_attempts WHERE order_id=?",[firstOrder.orderId],
    );
    const firstAttempt=(firstAttemptRows as Array<{id:number;external_id:string}>)[0];
    const [firstUnitRows]=await pool.query(
      "SELECT vin,status FROM chassicore_commercial_vin_units WHERE current_order_id=?",[firstOrder.orderId],
    );
    const firstUnit=(firstUnitRows as Array<{vin:string;status:string}>)[0];
    expect(firstUnit).toMatchObject({status:"reserved"});
    let customerOrders=await expectStatus(await req("/orders",undefined,cookie),200);
    expect(customerOrders.orders[0]).toMatchObject({
      id:firstOrder.orderId,vinUnitAssigned:true,vehicleIdentificationNumber:null,paymentStatus:"pending",
    });
    expect(JSON.stringify(customerOrders)).not.toContain(firstUnit.vin);

    setSyntheticChargeTerminal(firstAttempt.external_id,"expired");
    const expired=await expectStatus(await req("/orders/"+firstOrder.orderId+"/payment",{},cookie),200);
    expect(expired.paymentStatus).toBe("expired");
    const [releasedRows]=await pool.query(
      "SELECT status,current_order_id FROM chassicore_commercial_vin_units WHERE vin=?",[firstUnit.vin],
    );
    expect((releasedRows as Array<{status:string;current_order_id:number|null}>)[0]).toMatchObject({
      status:"available",current_order_id:null,
    });

    async function buyAndConfirm(){
      const created=await expectStatus(await req("/orders",{
        productId:product.id,quantity:1,idempotencyKey:randomUUID(),
      },cookie),201);
      const [attemptRows]=await pool.query(
        "SELECT external_id FROM chassicore_payment_attempts WHERE order_id=?",[created.orderId],
      );
      const externalId=(attemptRows as Array<{external_id:string}>)[0].external_id;
      const [unitRows]=await pool.query(
        "SELECT vin,status FROM chassicore_commercial_vin_units WHERE current_order_id=?",[created.orderId],
      );
      const unit=(unitRows as Array<{vin:string;status:string}>)[0];
      expect(unit.status).toBe("reserved");
      const beforePayment=await expectStatus(await req("/orders",undefined,cookie),200);
      expect(beforePayment.orders[0]).toMatchObject({
        id:created.orderId,vinUnitAssigned:true,vehicleIdentificationNumber:null,paymentStatus:"pending",
      });
      expect(JSON.stringify(beforePayment)).not.toContain(unit.vin);
      setSyntheticChargePaid(externalId);
      expect((await sendSyntheticWebhook(externalId)).status).toBe(204);
      expect(await processNextChassiCoreWebhookEvent(syntheticClient)).toBe(true);
      const afterPayment=await expectStatus(await req("/orders",undefined,cookie),200);
      expect(afterPayment.orders[0]).toMatchObject({
        id:created.orderId,paymentStatus:"approved",supplyStatus:"fulfilled",
        vinUnitAssigned:true,vehicleIdentificationNumber:unit.vin,
      });
      return unit.vin;
    }

    const soldVin1=await buyAndConfirm();
    const soldVin2=await buyAndConfirm();
    expect(soldVin1).toBe(firstUnit.vin);
    expect(soldVin2).not.toBe(soldVin1);
    expect((await req("/orders",{
      productId:product.id,quantity:1,idempotencyKey:randomUUID(),
    },cookie)).status).toBe(409);
    const [stockRows]=await pool.query(
      "SELECT stock_quantity,reserved_quantity FROM chassicore_commercial_products WHERE id=?",[product.id],
    );
    expect((stockRows as Array<{stock_quantity:number;reserved_quantity:number}>)[0]).toMatchObject({
      stock_quantity:0,reserved_quantity:0,
    });
    const [soldRows]=await pool.query(
      "SELECT COUNT(*) AS count FROM chassicore_commercial_vin_units WHERE product_id=? AND status='sold'",[product.id],
    );
    expect(Number((soldRows as Array<{count:number}>)[0].count)).toBe(2);
  },30000);

  it("withholds a paid protected VIN until current external authorizations are approved",async()=>{
    paymentEnabled=true;
    const product=await createCommercialProduct(true,0);
    const vin=("9BR"+randomUUID().replace(/-/g,"").toUpperCase()).slice(0,17);
    await expectStatus(await req("/admin/commerce/vin-inventory/import",{
      productId:product.id,vins:[vin],
    },adminCookie),201);
    const customerPhone=phone();
    await expectStatus(await req("/register",{phone:customerPhone,password:pass}),201);
    const cookie=await login(customerPhone);

    const professional=await expectStatus(await req("/authorization/professional",{
      evidenceReference:"SYNTHETIC-PRO-"+customerPhone,
    },cookie),201);
    await expectStatus(await req("/admin/commerce/authorizations/professional/"+professional.id,{
      status:"approved",expectedRevision:1,evidenceReviewedExternally:true,
    },adminCookie),200);
    const vehicleCase=await expectStatus(await req("/authorization/vehicle",{
      productId:product.id,evidenceReference:"SYNTHETIC-VEHICLE-"+customerPhone,
    },cookie),201);
    await expectStatus(await req("/admin/commerce/authorizations/vehicle/"+vehicleCase.id,{
      status:"approved",expectedRevision:1,evidenceReviewedExternally:true,
    },adminCookie),200);

    const order=await expectStatus(await req("/orders",{
      productId:product.id,quantity:1,idempotencyKey:randomUUID(),vehicleAuthorizationId:vehicleCase.id,
    },cookie),201);
    const [attemptRows]=await pool.query(
      "SELECT external_id FROM chassicore_payment_attempts WHERE order_id=?",[order.orderId],
    );
    const externalId=(attemptRows as Array<{external_id:string}>)[0].external_id;
    await expectStatus(await req("/admin/commerce/authorizations/professional/"+professional.id,{
      status:"rejected",expectedRevision:2,evidenceReviewedExternally:true,
    },adminCookie),200);
    setSyntheticChargePaid(externalId);
    expect((await sendSyntheticWebhook(externalId)).status).toBe(204);
    expect(await processNextChassiCoreWebhookEvent(syntheticClient)).toBe(true);

    let customerOrders=await expectStatus(await req("/orders",undefined,cookie),200);
    expect(customerOrders.orders[0]).toMatchObject({
      id:order.orderId,paymentStatus:"approved",supplyStatus:"pending",
      vinUnitAssigned:true,vehicleIdentificationNumber:null,
    });
    expect(JSON.stringify(customerOrders)).not.toContain(vin);
    const [heldRows]=await pool.query(
      "SELECT status FROM chassicore_commercial_vin_units WHERE current_order_id=?",[order.orderId],
    );
    expect((heldRows as Array<{status:string}>)[0].status).toBe("held");
    const adminOrders=await expectStatus(await req("/admin/commerce/orders?status=all",undefined,adminCookie),200);
    const adminOrder=adminOrders.orders.find((item:{id:number})=>item.id===order.orderId);
    expect(adminOrder).toMatchObject({vinInventoryUnit:true,vinUnitStatus:"held",vehicleIdentificationNumber:vin});
    expect((await req("/admin/commerce/orders/"+order.orderId+"/supply",{
      action:"fulfilled",expectedRevision:adminOrder.revision,
    },adminCookie)).status).toBe(409);

    await expectStatus(await req("/admin/commerce/authorizations/professional/"+professional.id,{
      status:"approved",expectedRevision:3,evidenceReviewedExternally:true,
    },adminCookie),200);
    await expectStatus(await req("/admin/commerce/orders/"+order.orderId+"/supply",{
      action:"fulfilled",expectedRevision:adminOrder.revision,
    },adminCookie),200);
    customerOrders=await expectStatus(await req("/orders",undefined,cookie),200);
    expect(customerOrders.orders[0]).toMatchObject({
      id:order.orderId,paymentStatus:"approved",supplyStatus:"fulfilled",
      vehicleIdentificationNumber:vin,
    });
  },30000);

  it("reconciles simulated ValidraPay payments, deduplicates notices, and accounts for refunds",async()=>{
    paymentEnabled=true;
    const financeBefore=await expectStatus(await req("/admin/commerce/finance",undefined,adminCookie),200);
    const product=await createCommercialProduct(false,3);
    const customerPhone=phone();
    await expectStatus(await req("/register",{phone:customerPhone,password:pass}),201);
    const cookie=await login(customerPhone);
    const idempotencyKey=randomUUID();
    const orderBody={productId:product.id,quantity:1,idempotencyKey};

    const created=await expectStatus(await req("/orders",orderBody,cookie),201);
    expect(created).toMatchObject({
      paymentStatus:"pending",
      payment:{amount:"25.00",pixCopyPaste:expect.stringContaining("SYNTHETIC"),qrCodePngBase64:"c3ludGhldGlj"},
    });
    expect(created.orderId).toEqual(expect.any(Number));
    expect(syntheticCharges.size).toBe(1);
    const [attemptRows]=await pool.query(
      "SELECT id,external_id,provider_charge_id,amount_cents,status FROM chassicore_payment_attempts WHERE order_id=?",
      [created.orderId],
    );
    const attempt=(attemptRows as Array<{id:number;external_id:string;provider_charge_id:string;amount_cents:number;status:string}>)[0];
    expect(attempt).toMatchObject({amount_cents:2500,status:"pending"});
    expect(attempt.external_id).toMatch(/^cc_[a-f0-9]{32}$/);
    expect(attempt.provider_charge_id).toMatch(/^chg_[a-f0-9]{32}$/);

    const repeated=await expectStatus(await req("/orders",orderBody,cookie),200);
    expect(repeated).toMatchObject({orderId:created.orderId,orderNumber:created.orderNumber,paymentStatus:"pending"});
    expect(syntheticCharges.size).toBe(1);
    expect(providerCreateCalls).toBe(1);
    const [reservedRows]=await pool.query(
      "SELECT stock_quantity,reserved_quantity FROM chassicore_commercial_products WHERE id=?",
      [product.id],
    );
    expect((reservedRows as Array<{stock_quantity:number;reserved_quantity:number}>)[0]).toMatchObject({
      stock_quantity:3,reserved_quantity:1,
    });

    await pool.execute(
      "UPDATE chassicore_payment_reconciliation SET next_check_at=CURRENT_TIMESTAMP(3)-INTERVAL 1 SECOND WHERE attempt_id=?",
      [attempt.id],
    );
    expect(await processNextChassiCoreReconciliation(syntheticClient)).toBe(true);
    const [pendingReconciliation]=await pool.query(
      "SELECT state,attempts FROM chassicore_payment_reconciliation WHERE attempt_id=?",
      [attempt.id],
    );
    expect((pendingReconciliation as Array<{state:string;attempts:number}>)[0]).toMatchObject({state:"pending",attempts:1});

    setSyntheticChargePaid(attempt.external_id);
    const duplicateEventId="evt_"+randomUUID().replace(/-/g,"").slice(0,26);
    expect((await sendSyntheticWebhook(attempt.external_id,duplicateEventId)).status).toBe(204);
    expect((await sendSyntheticWebhook(attempt.external_id,duplicateEventId)).status).toBe(204);
    const [queuedEvents]=await pool.query(
      "SELECT COUNT(*) AS count FROM chassicore_payment_webhook_events WHERE external_id=?",
      [attempt.external_id],
    );
    expect(Number((queuedEvents as Array<{count:number}>)[0].count)).toBe(1);
    expect(await processNextChassiCoreWebhookEvent(syntheticClient)).toBe(true);
    expect(await processNextChassiCoreWebhookEvent(syntheticClient)).toBe(false);
    expect((await sendSyntheticWebhook(attempt.external_id)).status).toBe(204);
    expect(await processNextChassiCoreWebhookEvent(syntheticClient)).toBe(true);

    const ordersAfterPayment=await expectStatus(await req("/orders",undefined,cookie),200);
    expect(ordersAfterPayment.orders).toEqual([
      expect.objectContaining({id:created.orderId,paymentStatus:"approved",paymentReview:false}),
    ]);
    let [stockRows]=await pool.query(
      "SELECT stock_quantity,reserved_quantity FROM chassicore_commercial_products WHERE id=?",
      [product.id],
    );
    expect((stockRows as Array<{stock_quantity:number;reserved_quantity:number}>)[0]).toMatchObject({
      stock_quantity:2,reserved_quantity:0,
    });
    let [saleRows]=await pool.query(
      "SELECT COUNT(*) AS count FROM chassicore_stock_movements WHERE order_id=? AND reason='sale'",
      [created.orderId],
    );
    expect(Number((saleRows as Array<{count:number}>)[0].count)).toBe(1);

    setSyntheticChargePaid(attempt.external_id,500);
    expect((await sendSyntheticWebhook(attempt.external_id)).status).toBe(204);
    expect(await processNextChassiCoreWebhookEvent(syntheticClient)).toBe(true);
    const partiallyRefunded=await expectStatus(await req("/admin/commerce/finance",undefined,adminCookie),200);
    expect(partiallyRefunded.totalCents).toBe(Number(financeBefore.totalCents)+2000);
    expect(partiallyRefunded.refundedCents).toBe(Number(financeBefore.refundedCents)+500);
    expect(partiallyRefunded.partialRefundCount).toBe(Number(financeBefore.partialRefundCount)+1);

    setSyntheticChargePaid(attempt.external_id,2500,true);
    expect((await sendSyntheticWebhook(attempt.external_id)).status).toBe(204);
    expect(await processNextChassiCoreWebhookEvent(syntheticClient)).toBe(true);
    const fullyRefunded=await expectStatus(await req("/admin/commerce/finance",undefined,adminCookie),200);
    expect(fullyRefunded.totalCents).toBe(Number(financeBefore.totalCents));
    expect(fullyRefunded.refundedCents).toBe(Number(financeBefore.refundedCents)+2500);
    expect(fullyRefunded.refundedCount).toBe(Number(financeBefore.refundedCount)+1);
    const finalOrders=await expectStatus(await req("/orders",undefined,cookie),200);
    expect(finalOrders.orders[0]).toMatchObject({paymentStatus:"refunded",refundedCents:2500});
    [stockRows]=await pool.query(
      "SELECT stock_quantity,reserved_quantity FROM chassicore_commercial_products WHERE id=?",
      [product.id],
    );
    expect((stockRows as Array<{stock_quantity:number;reserved_quantity:number}>)[0]).toMatchObject({
      stock_quantity:2,reserved_quantity:0,
    });
    [saleRows]=await pool.query(
      "SELECT COUNT(*) AS count FROM chassicore_stock_movements WHERE order_id=? AND reason='sale'",
      [created.orderId],
    );
    expect(Number((saleRows as Array<{count:number}>)[0].count)).toBe(1);
  },30000);

  it("enforces the R$ 20 wallet minimum and credits only confirmed matching payments",async()=>{
    const customerPhone=phone();
    await expectStatus(await req("/register",{phone:customerPhone,password:pass}),201);
    const cookie=await login(customerPhone);
    const belowMinimumKey=randomUUID();
    expect((await req("/wallet/topups",{amountCents:1999,idempotencyKey:belowMinimumKey},cookie)).status).toBe(400);
    expect(providerCreateCalls).toBe(0);

    const funded=await creditWalletWithSyntheticTopup(cookie);
    const repeated=await expectStatus(await req("/wallet/topups",{
      amountCents:2000,idempotencyKey:funded.idempotencyKey,
    },cookie),200);
    expect(repeated).toMatchObject({topupId:funded.topupId,status:"approved",payment:null});
    expect(providerCreateCalls).toBe(1);

    const duplicateEventId="evt_"+randomUUID().replace(/-/g,"").slice(0,26);
    expect((await sendSyntheticWebhook(funded.externalId,duplicateEventId)).status).toBe(204);
    expect(await processSyntheticWebhook(duplicateEventId)).toBe("processed");

    providerResponseMode="wrong_amount";
    const mismatchedKey=randomUUID();
    const mismatched=await expectStatus(await req("/wallet/topups",{
      amountCents:2000,idempotencyKey:mismatchedKey,
    },cookie),201);
    expect(mismatched).toMatchObject({status:"review",payment:null});
    const [mismatchedRows]=await pool.query(
      "SELECT external_id FROM chassicore_wallet_topups WHERE idempotency_key=?",[mismatchedKey],
    );
    const mismatchedExternalId=(mismatchedRows as Array<{external_id:string}>)[0].external_id;
    setSyntheticChargePaid(mismatchedExternalId);
    const mismatchedEventId="evt_"+randomUUID().replace(/-/g,"").slice(0,26);
    expect((await sendSyntheticWebhook(mismatchedExternalId,mismatchedEventId)).status).toBe(204);
    expect(await processSyntheticWebhook(mismatchedEventId)).toBe("review");

    const wallet=await expectStatus(await req("/wallet",undefined,cookie),200);
    expect(wallet.balanceCents).toBe(2000);
    expect(wallet.ledger).toEqual(expect.arrayContaining([
      expect.objectContaining({
        entryType:"topup",referenceType:"wallet_topup",referenceId:String(funded.topupId),
      }),
    ]));
    const [accountRows]=await pool.query("SELECT id FROM chassicore_accounts WHERE phone=?",[customerPhone]);
    const accountId=Number((accountRows as Array<{id:number}>)[0].id);
    const [ledgerRows]=await pool.query(
      "SELECT COUNT(*) AS count FROM chassicore_wallet_ledger WHERE account_id=? AND entry_type='topup'",
      [accountId],
    );
    expect(Number((ledgerRows as Array<{count:number}>)[0].count)).toBe(1);
    const [invalidRows]=await pool.query(
      "SELECT COUNT(*) AS count FROM chassicore_wallet_topups WHERE idempotency_key=?",[belowMinimumKey],
    );
    expect(Number((invalidRows as Array<{count:number}>)[0].count)).toBe(0);
  },20000);

  it("sells individual chassi codes once and keeps protected VIN access authorization-gated",async()=>{
    const customerPhone=phone();
    await expectStatus(await req("/register",{phone:customerPhone,password:pass}),201);
    const cookie=await login(customerPhone);
    await creditWalletWithSyntheticTopup(cookie);

    const product=await createCommercialProduct(false,3,1200);
    const missingInventoryKey=randomUUID();
    const missingInventory=await req("/purchases",{
      productId:product.id,idempotencyKey:missingInventoryKey,
    },cookie);
    expect(missingInventory.status).toBe(409);
    expect(await missingInventory.json()).toMatchObject({error:expect.stringContaining("códigos individuais")});
    expect((await expectStatus(await req("/wallet",undefined,cookie),200)).balanceCents).toBe(2000);
    const vins=[0,1,2].map(syntheticVin);
    await expectStatus(await req("/admin/commerce/vin-inventory/import",{
      productId:product.id,vins,
    },adminCookie),201);
    const productQuery=new URLSearchParams({
      brand:product.brand,model:product.model,year:String(product.year),manufacture:String(product.manufacture),
    }).toString();
    const listing=await expectStatus(await req("/catalog/commercial?"+productQuery,undefined,cookie),200);
    const listedProduct=listing.products.find((item:{id:number})=>item.id===product.id);
    expect(listedProduct).toMatchObject({
      availability:"available",maskedVin:"9B*B29***K***84**",vinUnitId:expect.any(Number),
    });
    expect(JSON.stringify(listedProduct)).not.toContain(vins[0]);
    const idempotencyKey=randomUUID();
    const purchaseBody={productId:product.id,idempotencyKey};
    const concurrentResponses=await Promise.all([
      req("/purchases",purchaseBody,cookie),
      req("/purchases",purchaseBody,cookie),
    ]);
    const concurrentResults=await Promise.all(concurrentResponses.map(async response=>({
      status:response.status,
      body:await response.json() as {charged:boolean;purchase:{result:{vin:string}}},
    })));
    expect(concurrentResults.map(result=>result.status).sort((a,b)=>a-b)).toEqual([200,201]);
    expect(concurrentResults.map(result=>result.body.charged).sort()).toEqual([false,true]);
    expect(concurrentResults.every(result=>result.body.purchase.result.vin===vins[0])).toBe(true);
    const repeated=await expectStatus(await req("/purchases",purchaseBody,cookie),200);
    expect(repeated.charged).toBe(false);
    expect(repeated.purchase.result.vin).toBe(vins[0]);
    const [soldRows]=await pool.query("SELECT status FROM chassicore_commercial_vin_units WHERE vin=?",[vins[0]]);
    expect((soldRows as Array<{status:string}>)[0].status).toBe("sold");
    const [soldStockRows]=await pool.query(
      "SELECT stock_quantity,reserved_quantity FROM chassicore_commercial_products WHERE id=?",[product.id],
    );
    expect((soldStockRows as Array<{stock_quantity:number;reserved_quantity:number}>)[0]).toMatchObject({
      stock_quantity:2,reserved_quantity:0,
    });
    const insufficientKey=randomUUID();
    expect((await req("/purchases",{
      productId:product.id,idempotencyKey:insufficientKey,
    },cookie)).status).toBe(402);

    const protectedProduct=await createCommercialProduct(true,0,500);
    const vin=syntheticVin();
    await expectStatus(await req("/admin/commerce/vin-inventory/import",{
      productId:protectedProduct.id,vins:[vin],
    },adminCookie),201);
    const protectedQuery=new URLSearchParams({
      brand:protectedProduct.brand,model:protectedProduct.model,
      year:String(protectedProduct.year),manufacture:String(protectedProduct.manufacture),
    }).toString();
    const beforeAuthorization=await expectStatus(await req("/catalog/commercial?"+protectedQuery,undefined,cookie),200);
    const protectedListing=beforeAuthorization.products.find((item:{id:number})=>item.id===protectedProduct.id);
    expect(protectedListing).toMatchObject({availability:"available",maskedVin:null,vinUnitId:null});
    expect(JSON.stringify(protectedListing)).not.toContain(vin);
    const reusedKey=await req("/purchases",{
      productId:protectedProduct.id,idempotencyKey,
    },cookie);
    expect(reusedKey.status).toBe(409);
    expect(JSON.stringify(await reusedKey.json())).not.toContain(vin);
    const noOriginKey=randomUUID();
    const noOrigin=await req("/purchases",{
      productId:protectedProduct.id,idempotencyKey:noOriginKey,
    },cookie);
    expect(noOrigin.status).toBe(409);
    expect(JSON.stringify(await noOrigin.json())).not.toContain(vin);

    const professional=await expectStatus(await req("/authorization/professional",{
      evidenceReference:"SYN-PRO-"+customerPhone,
    },cookie),201);
    await expectStatus(await req("/admin/commerce/authorizations/professional/"+professional.id,{
      status:"approved",expectedRevision:1,evidenceReviewedExternally:true,
    },adminCookie),200);
    const vehicleCase=await expectStatus(await req("/authorization/vehicle",{
      productId:protectedProduct.id,evidenceReference:"SYN-VIN-"+customerPhone,
    },cookie),201);
    const pendingAuthorization=await req("/purchases",{
      productId:protectedProduct.id,idempotencyKey:randomUUID(),vehicleAuthorizationId:vehicleCase.id,
    },cookie);
    expect(pendingAuthorization.status).toBe(409);
    expect(JSON.stringify(await pendingAuthorization.json())).not.toContain(vin);

    await expectStatus(await req("/admin/commerce/authorizations/vehicle/"+vehicleCase.id,{
      status:"approved",expectedRevision:1,evidenceReviewedExternally:true,
    },adminCookie),200);
    const authorizedCatalog=await expectStatus(await req("/catalog/commercial?"+protectedQuery,undefined,cookie),200);
    const authorizedProduct=authorizedCatalog.products.find((item:{id:number})=>item.id===protectedProduct.id);
    expect(authorizedProduct).toMatchObject({
      maskedVin:"9B*B29***K***84**",
      vinUnitId:expect.any(Number),
    });
    const authorizedKey=randomUUID();
    const authorized=await expectStatus(await req("/purchases",{
      productId:protectedProduct.id,idempotencyKey:authorizedKey,vehicleAuthorizationId:vehicleCase.id,
      vinUnitId:authorizedProduct.vinUnitId,
    },cookie),201);
    expect(authorized).toMatchObject({
      charged:true,purchase:{result:{type:"chassi_code_purchase",vin}},
    });
    const authorizedRepeat=await expectStatus(await req("/purchases",{
      productId:protectedProduct.id,idempotencyKey:authorizedKey,vehicleAuthorizationId:vehicleCase.id,
    },cookie),200);
    expect(authorizedRepeat).toMatchObject({charged:false,purchase:{result:{vin}}});

    const [productRows]=await pool.query(
      "SELECT revision,stock_revision FROM chassicore_commercial_products WHERE id=?",[protectedProduct.id],
    );
    const current=(productRows as Array<{revision:number;stock_revision:number}>)[0];
    const removed=await expectStatus(await req("/admin/commerce/products/"+protectedProduct.id+"/delete",{
      expectedRevision:Number(current.revision),expectedStockRevision:Number(current.stock_revision),
    },adminCookie),200);
    expect(removed).toMatchObject({deleted:true,archived:true,productId:protectedProduct.id});
    const search=new URLSearchParams({search:protectedProduct.version});
    const visible=await expectStatus(await req("/admin/commerce/products?"+search,undefined,adminCookie),200);
    expect(visible.products.some((item:{id:number})=>item.id===protectedProduct.id)).toBe(false);
    const history=await expectStatus(await req("/purchases",undefined,cookie),200);
    expect(history.purchases).toEqual(expect.arrayContaining([
      expect.objectContaining({id:authorized.purchase.id,result:expect.objectContaining({vin})}),
    ]));
    const legacyHistory=await expectStatus(await req("/consultations",undefined,cookie),200);
    expect(legacyHistory.consultations).toEqual(expect.arrayContaining([
      expect.objectContaining({id:authorized.purchase.id,result:expect.objectContaining({vin})}),
    ]));

    const [accountRows]=await pool.query("SELECT id FROM chassicore_accounts WHERE phone=?",[customerPhone]);
    const accountId=Number((accountRows as Array<{id:number}>)[0].id);
    const wallet=await expectStatus(await req("/wallet",undefined,cookie),200);
    expect(wallet.balanceCents).toBe(300);
    const [debitRows]=await pool.query(
      "SELECT COUNT(*) AS count,SUM(amount_cents) AS total FROM chassicore_wallet_ledger WHERE account_id=? AND entry_type='debit'",
      [accountId],
    );
    const debitSummary=(debitRows as Array<{count:number|string;total:number|string}>)[0];
    expect(Number(debitSummary.count)).toBe(2);
    expect(Number(debitSummary.total)).toBe(-1700);
    const [duplicateRows]=await pool.query(
      "SELECT COUNT(*) AS count FROM chassicore_wallet_ledger WHERE account_id=? AND idempotency_key=?",
      [accountId,"purchase:"+idempotencyKey],
    );
    expect(Number((duplicateRows as Array<{count:number}>)[0].count)).toBe(1);
    const [missingInventoryRows]=await pool.query(
      "SELECT COUNT(*) AS count FROM chassicore_wallet_ledger WHERE account_id=? AND idempotency_key=?",
      [accountId,"purchase:"+missingInventoryKey],
    );
    expect(Number((missingInventoryRows as Array<{count:number}>)[0].count)).toBe(0);
    const [insufficientRows]=await pool.query(
      "SELECT COUNT(*) AS count FROM chassicore_wallet_ledger WHERE account_id=? AND idempotency_key=?",
      [accountId,"purchase:"+insufficientKey],
    );
    expect(Number((insufficientRows as Array<{count:number}>)[0].count)).toBe(0);
  },30000);

  it("removes a paid product from the catalog without deleting its payment receipt",async()=>{
    paymentEnabled=true;
    const product=await createCommercialProduct(false,1);
    const customerPhone=phone();
    await expectStatus(await req("/register",{phone:customerPhone,password:pass}),201);
    const cookie=await login(customerPhone);
    const created=await expectStatus(await req("/orders",{
      productId:product.id,quantity:1,idempotencyKey:randomUUID(),
    },cookie),201);
    const [attemptRows]=await pool.query(
      "SELECT id,external_id FROM chassicore_payment_attempts WHERE order_id=?",[created.orderId],
    );
    const attempt=(attemptRows as Array<{id:number;external_id:string}>)[0];
    setSyntheticChargePaid(attempt.external_id);
    const eventId="evt_"+randomUUID().replace(/-/g,"").slice(0,26);
    expect((await sendSyntheticWebhook(attempt.external_id,eventId)).status).toBe(204);
    expect(await processSyntheticWebhook(eventId)).toBe("processed");

    const adminOrders=await expectStatus(await req("/admin/commerce/orders?status=all",undefined,adminCookie),200);
    const adminOrder=adminOrders.orders.find((item:{id:number;revision:number})=>item.id===created.orderId);
    if(!adminOrder)throw Error("Paid synthetic order not found");
    expect(adminOrder).toMatchObject({paymentStatus:"approved"});
    await expectStatus(await req("/admin/commerce/orders/"+created.orderId+"/supply",{
      action:"fulfilled",expectedRevision:Number(adminOrder.revision),
    },adminCookie),200);

    const [productRows]=await pool.query(
      "SELECT revision,stock_revision FROM chassicore_commercial_products WHERE id=?",[product.id],
    );
    const current=(productRows as Array<{revision:number;stock_revision:number}>)[0];
    const removed=await expectStatus(await req("/admin/commerce/products/"+product.id+"/delete",{
      expectedRevision:Number(current.revision),expectedStockRevision:Number(current.stock_revision),
    },adminCookie),200);
    expect(removed).toMatchObject({deleted:true,archived:true,productId:product.id});

    const search=new URLSearchParams({search:product.version});
    const visible=await expectStatus(await req("/admin/commerce/products?"+search,undefined,adminCookie),200);
    expect(visible.products.some((item:{id:number})=>item.id===product.id)).toBe(false);
    const customerOrders=await expectStatus(await req("/orders",undefined,cookie),200);
    expect(customerOrders.orders).toEqual(expect.arrayContaining([
      expect.objectContaining({id:created.orderId,paymentStatus:"approved",supplyStatus:"fulfilled"}),
    ]));
    const [receipts]=await pool.query(`SELECT o.order_number AS orderNumber,o.payment_status AS paymentStatus,
      o.supply_status AS supplyStatus,o.total_cents AS totalCents,a.external_id AS externalId,
      a.provider_charge_id AS providerChargeId,a.amount_cents AS amountCents,a.status AS attemptStatus,
      r.refunded_cents AS refundedCents
      FROM chassicore_commercial_orders o
      JOIN chassicore_payment_attempts a ON a.order_id=o.id
      LEFT JOIN chassicore_payment_reconciliation r ON r.attempt_id=a.id
      WHERE o.id=?`,[created.orderId]);
    expect(receipts).toHaveLength(1);
    const receipt=(receipts as Array<{
      orderNumber:string;paymentStatus:string;supplyStatus:string;totalCents:number;
      externalId:string;providerChargeId:string;amountCents:number;attemptStatus:string;refundedCents:number|string|null;
    }>)[0];
    expect(receipt).toMatchObject({
      orderNumber:created.orderNumber,paymentStatus:"approved",supplyStatus:"fulfilled",
      totalCents:2500,amountCents:2500,attemptStatus:"approved",
    });
    expect(Number(receipt.refundedCents)).toBe(0);
    expect(receipt.externalId).toMatch(/^cc_/);
    expect(receipt.providerChargeId).toMatch(/^chg_/);
  },30000);

  it("keeps existing H2 ValidraPay webhook events out of the ChassiCore queue",async()=>{
    const externalId="h2_"+randomUUID().replace(/-/g,"");
    const charge:ValidraCharge={
      id:"chg_"+randomUUID().replace(/-/g,""),
      external_id:externalId,
      status:"active",
      amount:"25.00",
      pix_copy_paste:"H2-SYNTHETIC-PIX",
      qr_code_png_base64:null,
      expires_at:new Date(Date.now()+300000).toISOString(),
      updated_at:new Date().toISOString(),
      payment:null,
      amount_refunded:"0.00",
      paid_after_expiration:false,
      paid_after_cancellation:false,
    };
    expect((await sendWebhookCharge(charge)).status).toBe(204);
    const [existingInbox]=await pool.query(
      "SELECT COUNT(*) AS count FROM validra_webhook_events WHERE external_id=?",
      [externalId],
    );
    expect(Number((existingInbox as Array<{count:number}>)[0].count)).toBe(1);
    const [chassiCoreQueue]=await pool.query(
      "SELECT COUNT(*) AS count FROM chassicore_payment_webhook_events WHERE external_id=?",
      [externalId],
    );
    expect(Number((chassiCoreQueue as Array<{count:number}>)[0].count)).toBe(0);
  },15000);

  it("blocks protected-product checkout before creating a provider charge without current authorization",async()=>{
    paymentEnabled=true;
    const product=await createCommercialProduct(true,2);
    const customerPhone=phone();
    await expectStatus(await req("/register",{phone:customerPhone,password:pass}),201);
    const cookie=await login(customerPhone);
    const idempotencyKey=randomUUID();
    const response=await req("/orders",{productId:product.id,quantity:1,idempotencyKey},cookie);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({error:expect.stringContaining("autorização profissional")});
    expect(providerCreateCalls).toBe(0);
    const [orderRows]=await pool.query("SELECT COUNT(*) AS count FROM chassicore_commercial_orders WHERE idempotency_key=?",[idempotencyKey]);
    expect(Number((orderRows as Array<{count:number}>)[0].count)).toBe(0);
    const [stockRows]=await pool.query("SELECT stock_quantity,reserved_quantity FROM chassicore_commercial_products WHERE id=?",[product.id]);
    expect((stockRows as Array<{stock_quantity:number;reserved_quantity:number}>)[0]).toMatchObject({
      stock_quantity:2,reserved_quantity:0,
    });
  },20000);

  it("moves an amount-mismatched provider response to manual review without approving stock",async()=>{
    paymentEnabled=true;
    providerResponseMode="wrong_amount";
    const product=await createCommercialProduct(false,2);
    const customerPhone=phone();
    await expectStatus(await req("/register",{phone:customerPhone,password:pass}),201);
    const cookie=await login(customerPhone);
    const idempotencyKey=randomUUID();
    const body={productId:product.id,quantity:1,idempotencyKey};
    const response=await req("/orders",body,cookie);
    expect(response.status).toBe(409);
    const review=await response.json();
    expect(review).toMatchObject({paymentReview:true,orderId:expect.any(Number)});
    const orders=await expectStatus(await req("/orders",undefined,cookie),200);
    expect(orders.orders).toEqual([expect.objectContaining({id:review.orderId,paymentStatus:"pending",paymentReview:true})]);
    const [reconciliationRows]=await pool.query(
      "SELECT state FROM chassicore_payment_reconciliation WHERE attempt_id=(SELECT id FROM chassicore_payment_attempts WHERE order_id=?)",
      [review.orderId],
    );
    expect((reconciliationRows as Array<{state:string}>)[0].state).toBe("review");
    const [stockRows]=await pool.query("SELECT stock_quantity,reserved_quantity FROM chassicore_commercial_products WHERE id=?",[product.id]);
    expect((stockRows as Array<{stock_quantity:number;reserved_quantity:number}>)[0]).toMatchObject({
      stock_quantity:2,reserved_quantity:1,
    });
    expect(providerCreateCalls).toBe(1);
  },20000);

  it("isolates commercial histories and blocks protected supply without current external authorization",async()=>{
    const product=await createCommercialProduct(true,2);
    const customerPhone=phone(),otherPhone=phone();
    for(const p of [customerPhone,otherPhone])await expectStatus(await req("/register",{phone:p,password:pass}),201);
    const cookie=await login(customerPhone),otherCookie=await login(otherPhone);
    const currentSettings=await expectStatus(await req("/admin/commerce/settings",undefined,adminCookie),200);
    await expectStatus(await req("/admin/commerce/settings",{
      supplierChannelUrl:"https://supplier.example",expectedRevision:currentSettings.revision,
    },adminCookie),200);
    const query=new URLSearchParams({
      brand:product.brand,model:product.model,year:String(product.year),manufacture:String(product.manufacture),
    }).toString();
    expect((await req("/catalog/commercial?"+query)).status).toBe(401);
    const catalog=await expectStatus(await req("/catalog/commercial?"+query,undefined,cookie),200);
    const listed=catalog.products.find((item:{id:number})=>Number(item.id)===product.id);
    expect(listed).toMatchObject({availability:"replenishment",priceCents:2500,professionalAuthorizationStatus:"pending"});
    expect(listed).not.toHaveProperty("supplierId");
    expect(listed).not.toHaveProperty("supplierReference");
    expect(listed.supplierChannelUrl).toBeNull();
    expect((await req("/orders",undefined)).status).toBe(401);

    expect((await req("/authorization/vehicle",{
      productId:product.id,evidenceReference:"VEHICLE-CASE-BEFORE-PRO",
    },cookie)).status).toBe(409);
    const professional=await expectStatus(await req("/authorization/professional",{
      evidenceReference:"PRO-CASE-"+customerPhone,
    },cookie),201);
    expect((await expectStatus(await req("/authorization/status",undefined,otherCookie),200))).toMatchObject({
      professional:null,vehicles:[],
    });
    const professionalPath="/admin/commerce/authorizations/professional/"+professional.id;
    expect((await req(professionalPath,{status:"approved",expectedRevision:1},adminCookie)).status).toBe(400);
    await expectStatus(await req(professionalPath,{
      status:"approved",expectedRevision:1,evidenceReviewedExternally:true,
    },adminCookie),200);
    expect((await expectStatus(await req("/authorization/status",undefined,cookie),200)).professional.status).toBe("approved");
    const professionalOnly=await expectStatus(await req("/catalog/commercial?"+query,undefined,cookie),200);
    expect(professionalOnly.products.find((item:{id:number})=>Number(item.id)===product.id).supplierChannelUrl).toBeNull();

    const vehicleCase=await expectStatus(await req("/authorization/vehicle",{
      productId:product.id,evidenceReference:"VEHICLE-CASE-"+customerPhone,
    },cookie),201);
    await expectStatus(await req("/admin/commerce/authorizations/vehicle/"+vehicleCase.id,{
      status:"approved",expectedRevision:1,evidenceReviewedExternally:true,
    },adminCookie),200);
    const authorized=await expectStatus(await req("/catalog/commercial?"+query,undefined,cookie),200);
    expect(authorized.products.find((item:{id:number})=>Number(item.id)===product.id)).toMatchObject({
      vehicleAuthorization:{status:"approved"},supplierChannelUrl:"https://supplier.example",
    });

    const idempotencyKey=randomUUID();
    const refused=await req("/orders",{
      productId:product.id,quantity:1,idempotencyKey,vehicleAuthorizationId:vehicleCase.id,
    },cookie);
    expect(refused.status).toBe(503);
    expect(await refused.json()).toMatchObject({error:expect.stringContaining("Cobranças reais estão desativadas")});
    const [emptyOrders]=await pool.query("SELECT COUNT(*) AS count FROM chassicore_commercial_orders WHERE product_id=? AND idempotency_key=?",[product.id,idempotencyKey]);
    expect(Number((emptyOrders as Array<{count:number}>)[0].count)).toBe(0);

    const [customerRows]=await pool.query("SELECT id FROM chassicore_accounts WHERE phone=?",[customerPhone]);
    const [otherRows]=await pool.query("SELECT id FROM chassicore_accounts WHERE phone=?",[otherPhone]);
    const customerId=Number((customerRows as Array<{id:number}>)[0].id);
    const otherId=Number((otherRows as Array<{id:number}>)[0].id);
    await pool.execute("INSERT INTO chassicore_professional_authorizations(account_id,status,evidence_reference) VALUES(?,'approved',?)",[
      otherId,"SYNTHETIC-PRO-"+suffix(),
    ]);
    const [pendingVehicleResult]=await pool.execute("INSERT INTO chassicore_vehicle_access_authorizations(account_id,product_id,status,evidence_reference) VALUES(?,?,'pending',?)",[
      otherId,product.id,"SYNTHETIC-VEHICLE-"+suffix(),
    ]);
    const pendingVehicleId=Number((pendingVehicleResult as {insertId:number}).insertId);
    const beforeFinance=await expectStatus(await req("/admin/commerce/finance",undefined,adminCookie),200);
    async function seedOrder(accountId:number,authorizationId:number,paymentStatus:"pending"|"approved",authorizationStatus:"approved"|"pending"){
      const orderNumber=randomUUID();
      const [inserted]=await pool.execute(`INSERT INTO chassicore_commercial_orders
        (order_number,idempotency_key,account_id,product_id,vehicle_authorization_id,brand_name,model_name,
         model_year,manufacture_year,commercial_version,quantity,unit_price_cents,total_cents,
         payment_status,authorization_status,paid_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,[
        orderNumber,randomUUID(),accountId,product.id,authorizationId,product.brandName,product.modelName,
        product.year,product.manufacture,product.version,1,product.priceCents,product.priceCents,
        paymentStatus,authorizationStatus,paymentStatus==="approved"?new Date():null,
      ]);
      const orderId=Number((inserted as {insertId:number}).insertId);
      await pool.execute(`INSERT INTO chassicore_commercial_order_history
        (order_id,revision,action,actor_role,payment_status,authorization_status,supply_status)
        VALUES(?,1,'created','system',?,?,'pending')`,[orderId,paymentStatus,authorizationStatus]);
      return {id:orderId,orderNumber};
    }
    const ownOrder=await seedOrder(customerId,vehicleCase.id,"pending","approved");
    const otherOrder=await seedOrder(otherId,pendingVehicleId,"approved","approved");
    const ownHistory=await expectStatus(await req("/orders",undefined,cookie),200);
    const otherHistory=await expectStatus(await req("/orders",undefined,otherCookie),200);
    expect(ownHistory.orders.map((order:{orderNumber:string})=>order.orderNumber)).toEqual([ownOrder.orderNumber]);
    expect(otherHistory.orders.map((order:{orderNumber:string})=>order.orderNumber)).toEqual([otherOrder.orderNumber]);
    const adminOrders=await expectStatus(await req("/admin/commerce/orders?status=all",undefined,adminCookie),200);
    expect(adminOrders.orders.map((order:{orderNumber:string})=>order.orderNumber)).toEqual(expect.arrayContaining([ownOrder.orderNumber,otherOrder.orderNumber]));
    const blockedSupply=await req("/admin/commerce/orders/"+otherOrder.id+"/supply",{
      action:"fulfilled",expectedRevision:1,
    },adminCookie);
    expect(blockedSupply.status).toBe(409);
    const [unchangedRows]=await pool.query("SELECT supply_status FROM chassicore_commercial_orders WHERE id=?",[otherOrder.id]);
    expect((unchangedRows as Array<{supply_status:string}>)[0].supply_status).toBe("pending");
    const afterFinance=await expectStatus(await req("/admin/commerce/finance",undefined,adminCookie),200);
    expect(afterFinance.chargesEnabled).toBe(false);
    expect(afterFinance.approvedCount).toBe(Number(beforeFinance.approvedCount)+1);
    expect(afterFinance.pendingCount).toBe(Number(beforeFinance.pendingCount)+1);
    expect(afterFinance.totalCents).toBe(Number(beforeFinance.totalCents)+product.priceCents);
    const [attemptRows]=await pool.query("SELECT COUNT(*) AS count FROM chassicore_payment_attempts WHERE order_id IN (?,?)",[ownOrder.id,otherOrder.id]);
    expect(Number((attemptRows as Array<{count:number}>)[0].count)).toBe(0);
  },20000);

  it("keeps appointment-era writes disabled without changing legacy catalogue records",async()=>{
    const customerPhone=phone();
    await expectStatus(await req("/register",{phone:customerPhone,password:pass}),201);
    const cookie=await login(customerPhone);
    const [productsBefore]=await pool.query("SELECT id,name,isActive FROM products WHERE id IN (1,2) ORDER BY id");
    const [optionsBefore]=await pool.query("SELECT id,productId,label,price,isActive,sortOrder FROM productOptions WHERE id=1");
    expect((await req("/appointments",{inPersonService:true},cookie)).status).toBe(410);
    expect((await req("/appointments/1/cancel",{},cookie)).status).toBe(410);
    expect((await req("/admin/operations/replenish",{items:[{productId:1,quantity:1}]},adminCookie)).status).toBe(410);
    expect((await req("/admin/operations/orders/1",{action:"schedule"},adminCookie)).status).toBe(410);
    expect((await req("/admin/operations/finance",undefined,adminCookie)).status).toBe(410);
    expect((await req("/admin/finance/config",undefined,adminCookie)).status).toBe(410);
    expect((await req("/admin/products",undefined,adminCookie)).status).toBe(410);
    expect((await req("/admin/products",{vehicle:{},details:{}},adminCookie)).status).toBe(410);
    expect((await req("/admin/products/1",{details:{}},adminCookie)).status).toBe(410);
    expect((await req("/catalog/product",undefined,cookie)).status).toBe(410);
    const [productsAfter]=await pool.query("SELECT id,name,isActive FROM products WHERE id IN (1,2) ORDER BY id");
    const [optionsAfter]=await pool.query("SELECT id,productId,label,price,isActive,sortOrder FROM productOptions WHERE id=1");
    expect(productsAfter).toEqual(productsBefore);
    expect(optionsAfter).toEqual(optionsBefore);
  },15000);
});
