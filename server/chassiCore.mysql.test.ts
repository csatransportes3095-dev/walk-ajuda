import express from "express";
import type { Server } from "node:http";
import { createPool, type Pool } from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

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

const enabled=process.env.CHASSICORE_ISOLATED_DB==="1";
describe.skipIf(!enabled)("ChassiCore - disposable MySQL, synthetic data only",()=>{
  let pool:Pool,server:Server,url:string;
  const adminCookie="synthetic_admin=1";
  const pass="Synthetic-password-2026";
  beforeAll(async()=>{
    // Fixed loopback target. Never read DATABASE_URL or production credentials.
    pool=createPool({host:"127.0.0.1",port:3306,user:"chassicore_test",password:"isolated_ci_only",database:"chassicore_test",connectionLimit:4,timezone:"Z"});
    const [result]=await pool.query("SELECT DATABASE() AS db");
    expect(result).toEqual([{db:"chassicore_test"}]);
    await pool.query("CREATE TABLE IF NOT EXISTS products(id INT PRIMARY KEY,name VARCHAR(128),isActive INT)");
    await pool.query("CREATE TABLE IF NOT EXISTS productOptions(id INT PRIMARY KEY,productId INT,label VARCHAR(128),price VARCHAR(64),isActive INT,sortOrder INT)");
    await pool.query("INSERT INTO products(id,name,isActive) VALUES(1,'ChassiCore',0),(2,'Outro',1)");
    await pool.query("INSERT INTO productOptions(id,productId,label,price,isActive,sortOrder) VALUES(1,1,'Consulta fictícia','R$ 10,00',0,0)");
    mocks.getDb.mockResolvedValue(drizzle(pool));
    mocks.isAdmin.mockImplementation(req=>req.headers.cookie===adminCookie);
    const app=express();
    app.use("/api/chassicore",express.json({limit:"8kb"}));
    registerChassiCoreAccounts(app);
    await new Promise<void>((resolve,reject)=>{server=app.listen(0,"127.0.0.1",resolve);server.once("error",reject);});
    const address=server.address();
    if(!address||typeof address==="string")throw Error("Isolated server not listening");
    url="http://127.0.0.1:"+address.port+"/api/chassicore";
  },20000);
  afterAll(async()=>{
    if(server)await new Promise<void>(resolve=>{server.close(()=>resolve());server.closeAllConnections();});
    if(pool)await pool.end();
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
  async function login(phone:string,password=pass){
    const response=await req("/login",{phone,password});
    expect(response.status).toBe(200);
    const cookie=response.headers.get("set-cookie")?.split(";")[0];
    expect(cookie).toMatch(/^chassicore_session=/);
    return cookie!;
  }
  it("persists accounts, revokes sessions, and accepts a reset token only once",async()=>{
    const phone="11900000001";
    await expectStatus(await req("/register",{phone,password:pass}),201);
    await expectStatus(await req("/register",{phone,password:pass}),409);
    const cookie=await login(phone);
    expect(await expectStatus(await req("/session",undefined,cookie),200)).toEqual({phone});
    const list=await expectStatus(await req("/admin/accounts?phone="+phone,undefined,adminCookie),200);
    const id=list.accounts[0].id;
    await expectStatus(await req("/admin/accounts/"+id+"/block",{blocked:true},adminCookie),200);
    expect(await expectStatus(await req("/session",undefined,cookie),200)).toEqual({phone:null});
    await expectStatus(await req("/login",{phone,password:pass}),401);
    await expectStatus(await req("/admin/accounts/"+id+"/block",{blocked:false},adminCookie),200);
    const nextCookie=await login(phone);
    const reset=await expectStatus(await req("/admin/accounts/"+id+"/reset",{},adminCookie),200);
    expect(reset.expiresMinutes).toBe(30);
    expect(await expectStatus(await req("/session",undefined,nextCookie),200)).toEqual({phone:null});
    const nextPassword="Another-synthetic-password";
    await expectStatus(await req("/reset",{phone,token:reset.token,password:nextPassword}),200);
    await expectStatus(await req("/reset",{phone,token:reset.token,password:nextPassword}),400);
    expect(await login(phone,nextPassword)).toMatch(/^chassicore_session=/);
  },15000);
  it("deduplicates catalog interest, isolates customer histories and audits review changes",async()=>{
    const phone="11900000002",other="11900000003";
    for(const p of [phone,other])await expectStatus(await req("/register",{phone:p,password:pass}),201);
    const cookie=await login(phone),otherCookie=await login(other);
    await expectStatus(await req("/admin/catalog/config",{productId:2,interestEnabled:true},adminCookie),409);
    await expectStatus(await req("/admin/catalog/config",{productId:1,interestEnabled:true},adminCookie),200);
    const selection={brand:"11111111-1111-4111-8111-111111111111",model:"22222222-2222-4222-8222-222222222222",year:2026,manufacture:2025};
    for(let i=0;i<2;i++)await expectStatus(await req("/catalog/interest",selection,cookie),200);
    const demand=await expectStatus(await req("/admin/catalog/demand",undefined,adminCookie),200);
    expect(demand.demand).toEqual([expect.objectContaining({requests:1,customers:1})]);
    const list=await expectStatus(await req("/admin/service/requests?status=pending",undefined,adminCookie),200);
    const item=list.requests[0];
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
  it("creates and edits an independent service product, audits availability and isolates customer access",async()=>{
    const vehicle={brand:"11111111-1111-4111-8111-111111111111",model:"22222222-2222-4222-8222-222222222222",year:2026,manufacture:2025};
    const details={description:"Atendimento autorizado de teste",priceCents:2500,availability:"inactive"};
    const query=new URLSearchParams(Object.fromEntries(Object.entries(vehicle).map(([k,v])=>[k,String(v)]))).toString();
    const phone="11900000004";
    await expectStatus(await req("/register",{phone,password:pass}),201);
    const cookie=await login(phone);
    await expectStatus(await req("/admin/products",{vehicle,details},cookie),403);
    await expectStatus(await req("/admin/products",{vehicle,details:{...details,priceCents:0}},adminCookie),400);
    await expectStatus(await req("/admin/products",{vehicle,details,securityCode:"not-supported"},adminCookie),400);
    const {product}=await expectStatus(await req("/admin/products",{vehicle,details},adminCookie),201);
    expect(product).toMatchObject({revision:1,priceCents:2500,brandName:"Marca fictícia"});
    await expectStatus(await req("/admin/products",{vehicle,details},adminCookie),409);
    const list=await expectStatus(await req("/admin/products",undefined,adminCookie),200);
    expect(list.products).toEqual([expect.objectContaining({id:product.id})]);
    await expectStatus(await req("/catalog/product?"+query),401);
    expect((await expectStatus(await req("/catalog/product?"+query,undefined,cookie),200)).product).toBeNull();
    const updated=await expectStatus(await req("/admin/products/"+product.id,{details:{...details,priceCents:3500,availability:"available"},expectedRevision:1},adminCookie),200);
    expect(updated.product.revision).toBe(2);
    expect((await expectStatus(await req("/catalog/product?"+query,undefined,cookie),200)).product).toEqual({description:details.description,priceCents:3500,availability:"available"});
    await expectStatus(await req("/admin/products/"+product.id,{details,expectedRevision:1},adminCookie),409);
    await expectStatus(await req("/admin/products/"+product.id,{details:{...details,availability:"unavailable"},expectedRevision:2},adminCookie),200);
    const history=await expectStatus(await req("/admin/products/"+product.id+"/history",undefined,adminCookie),200);
    expect(history.entries.map((x:{revision:number})=>x.revision)).toEqual([3,2,1]);
    await expectStatus(await req("/admin/products/"+product.id+"/history",undefined,cookie),403);
    const [rows]=await pool.query("SELECT id,name,isActive FROM products ORDER BY id");
    expect(rows).toEqual([{id:1,name:"ChassiCore",isActive:0},{id:2,name:"Outro",isActive:1}]);
  },15000);
  it("tracks appointment capacity, authorization attestations, cancellations and external receipts",async()=>{
    const list=await expectStatus(await req("/admin/products",undefined,adminCookie),200);
    const product=list.products[0],productId=product.id;
    const details={description:"Atendimento presencial fictício",priceCents:3500,availability:"available"};
    await expectStatus(await req("/admin/products/"+productId,{details,expectedRevision:product.revision},adminCookie),200);
    await expectStatus(await req("/admin/products/settings",{interestEnabled:true},adminCookie),200);
    const phone="11900000005",other="11900000006";
    for(const p of [phone,other])await expectStatus(await req("/register",{phone:p,password:pass}),201);
    const cookie=await login(phone),otherCookie=await login(other);
    const requestBody={productId,inPersonService:true};
    await expectStatus(await req("/appointments",requestBody,cookie),409);
    await expectStatus(await req("/admin/operations/replenish",{items:[{productId,quantity:1}]},cookie),403);
    await expectStatus(await req("/admin/operations/replenish",{items:[{productId,quantity:1},{productId:2147483646,quantity:1}]},adminCookie),404);
    const before=await expectStatus(await req("/admin/operations/capacity",undefined,adminCookie),200);
    expect(before.items[0].remaining).toBe(0);
    await expectStatus(await req("/admin/operations/replenish",{items:[{productId,quantity:1}]},adminCookie),200);
    const order=await expectStatus(await req("/appointments",requestBody,cookie),201);
    const second=await expectStatus(await req("/appointments",requestBody,otherCookie),201);
    await expectStatus(await req("/appointments",requestBody,cookie),409);
    await expectStatus(await req("/appointments/"+order.id+"/history",undefined,otherCookie),404);
    const actionPath="/admin/operations/orders/"+order.id;
    const schedule={action:"schedule",expectedRevision:1,method:"owner_in_person",identityChecked:true,vehicleDocumentsChecked:true,authorityChecked:true,day:"2026-12-05"};
    await expectStatus(await req(actionPath,{...schedule,authorityChecked:false},adminCookie),400);
    await expectStatus(await req(actionPath,{action:"receive",expectedRevision:1,method:"pix",fundsConfirmed:true},adminCookie),409);
    await expectStatus(await req(actionPath,schedule,cookie),403);
    await expectStatus(await req(actionPath,schedule,adminCookie),200);
    await expectStatus(await req("/admin/operations/orders/"+second.id,schedule,adminCookie),409);
    let capacity=await expectStatus(await req("/admin/operations/capacity",undefined,adminCookie),200);
    expect(capacity.items[0].remaining).toBe(0);
    await expectStatus(await req(actionPath,{action:"cancel",expectedRevision:2},adminCookie),200);
    capacity=await expectStatus(await req("/admin/operations/capacity",undefined,adminCookie),200);
    expect(capacity.items[0].remaining).toBe(1);
    const secondPath="/admin/operations/orders/"+second.id;
    await expectStatus(await req(secondPath,schedule,adminCookie),200);
    await expectStatus(await req(secondPath,{action:"complete",expectedRevision:2,performedInPerson:true},adminCookie),200);
    await expectStatus(await req(secondPath,{action:"receive",expectedRevision:3,method:"pix",fundsConfirmed:true},adminCookie),200);
    const finance=await expectStatus(await req("/admin/operations/finance",undefined,adminCookie),200);
    expect(finance.summary).toEqual({completed:1,receivedCount:1,receivedCents:3500,outstandingCents:0});
    expect(finance.automaticCharges).toBe(false);
    await expectStatus(await req(secondPath,{action:"receive",expectedRevision:4,method:"pix",fundsConfirmed:true},adminCookie),409);
    await expectStatus(await req(secondPath,{action:"void_receipt",expectedRevision:4,correctionConfirmed:true},adminCookie),200);
    expect((await expectStatus(await req("/admin/operations/finance",undefined,adminCookie),200)).summary.outstandingCents).toBe(3500);
    const history=await expectStatus(await req("/admin/operations/orders/"+second.id+"/history",undefined,adminCookie),200);
    expect(history.entries.map((e:{action:string})=>e.action)).toEqual(["receipt_voided","received","completed","scheduled","requested"]);
    const movements=await expectStatus(await req("/admin/operations/movements",undefined,adminCookie),200);
    expect(movements.entries.map((e:{delta:number})=>e.delta)).toEqual([-1,1,-1,1]);
    await expectStatus(await req("/admin/products/settings",{interestEnabled:false},adminCookie),200);
  },20000);
  it("persists finance estimates and revision history without charging",async()=>{
    const current=await expectStatus(await req("/admin/finance/config",undefined,adminCookie),200);
    expect(current).toMatchObject({provider:"manual",chargesEnabled:false,paymentIntegration:"not_connected"});
    await expectStatus(await req("/admin/finance/config",{consultationEstimateCents:1000,expectedRevision:current.revision},adminCookie),200);
    await expectStatus(await req("/admin/finance/config",{consultationEstimateCents:2000,expectedRevision:current.revision},adminCookie),409);
    const next=await expectStatus(await req("/admin/finance/config",undefined,adminCookie),200);
    expect(next.consultationEstimateCents).toBe(1000);
    const history=await expectStatus(await req("/admin/finance/history",undefined,adminCookie),200);
    expect(history.entries).toEqual([expect.objectContaining({new_estimate_cents:1000,previous_estimate_cents:null})]);
    expect(history.chargesEnabled).toBe(false);
    expect((await req("/checkout",{})).status).toBe(404);
  },15000);
});
