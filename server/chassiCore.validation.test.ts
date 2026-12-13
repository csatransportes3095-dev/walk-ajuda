import express from "express";
import type { Server } from "node:http";
import { createHash } from "node:crypto";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks=vi.hoisted(()=>({getDb:vi.fn(),execute:vi.fn(),isAdmin:vi.fn(),restore:vi.fn(),setting:vi.fn(),provider:vi.fn(),ready:vi.fn()}));
vi.mock("./db",()=>({getDb:mocks.getDb,getSetting:mocks.setting}));
vi.mock("./_core/trpc",()=>({isAdminJwtValid:mocks.isAdmin}));
vi.mock("./backupRestoreService",()=>({isSystemRestoreLocked:mocks.restore}));
vi.mock("./validraCommercial",()=>({commercialCheckoutMode:mocks.provider}));
vi.mock("./checkoutPaymentProvider",()=>({validraCartOperationalReady:mocks.ready}));
import { registerChassiCoreAccounts } from "./chassiCoreAccounts";
const dialect=new MySqlDialect();
const phone="11900000000";
const password="Synthetic-test-2026";
let server:Server,url:string;
let savedHash:string|undefined;
let storedTokenHash:string|undefined;
let version=1;
let sessionVersion=0;
let blocked=false;
let resetHash:string|undefined;
let expiry=0;
let interestEnabled=false;
let queryLog:string[]=[];
const okay=()=>[{affectedRows:1},[]];
const missing=()=>[{affectedRows:0},[]];
const result=(rows:unknown[])=>[rows,[]];

beforeAll(async()=>{
  const app=express();
  app.use("/api/chassicore",express.json({limit:"8kb"}));
  registerChassiCoreAccounts(app);
  await new Promise<void>((resolve,reject)=>{
    server=app.listen(0,"127.0.0.1",resolve);
    server.once("error",reject);
  });
  const address=server.address();
  if(!address||typeof address==="string")throw Error("Test server did not start");
  url="http://127.0.0.1:"+address.port+"/api/chassicore";
});
afterAll(async()=>{if(server){await new Promise<void>(resolve=>{server.close(()=>resolve());server.closeAllConnections();});}});
beforeEach(()=>{
  vi.clearAllMocks();
  mocks.isAdmin.mockImplementation((req)=>req.headers.cookie==="synthetic_admin=1");
  mocks.restore.mockReturnValue(false);
  mocks.setting.mockResolvedValue(null);
  mocks.getDb.mockResolvedValue({execute:mocks.execute});
  mocks.provider.mockResolvedValue("validrapay");
  mocks.ready.mockReturnValue(true);
  savedHash=undefined;storedTokenHash=undefined;version=1;sessionVersion=0;blocked=false;resetHash=undefined;expiry=0;interestEnabled=false;queryLog=[];
  mocks.execute.mockImplementation(async statement=>{
    const {sql,params}=dialect.sqlToQuery(statement);
    const q=sql.replace(/\s+/g," ").trim();
    queryLog.push(q);
    if(q.startsWith("CREATE TABLE IF NOT EXISTS")||q.startsWith("INSERT IGNORE INTO chassicore_catalog_config")||q.startsWith("INSERT IGNORE INTO chassicore_finance_settings")||q.startsWith("INSERT IGNORE INTO chassicore_commercial_settings"))return okay();
    if(q.startsWith("INSERT INTO chassicore_accounts(")){
      if(savedHash)throw Object.assign(new Error("duplicate"),{code:"ER_DUP_ENTRY"});
      expect(params[0]).toBe(phone);savedHash=String(params[1]);return okay();
    }
    if(q.startsWith("SELECT id,phone,password_hash,blocked,session_version")){
      return result(savedHash?[{id:1,phone,password_hash:savedHash,blocked:blocked?1:0,session_version:version}]:[]);
    }
    if(q.startsWith("DELETE FROM chassicore_sessions WHERE expires_ms"))return okay();
    if(q.startsWith("INSERT INTO chassicore_sessions(")){storedTokenHash=String(params[0]);sessionVersion=Number(params[2]);return okay();}
    if(q.startsWith("SELECT a.id,a.phone"))return result(storedTokenHash===params[0]&&!blocked&&version===sessionVersion?[{id:1,phone}]:[]);
    if(q.startsWith("DELETE FROM chassicore_sessions WHERE token_hash")){storedTokenHash=undefined;return okay();}
    if(q.startsWith("UPDATE chassicore_accounts SET reset_hash=")){
      if(!savedHash||blocked)return missing();
      resetHash=String(params[0]);expiry=Number(params[1]);version++;return okay();
    }
    if(q.startsWith("UPDATE chassicore_accounts SET password_hash=")){
      if(!resetHash||resetHash!==params[2]||expiry<=Number(params[3])||blocked)return missing();
      savedHash=String(params[0]);resetHash=undefined;version++;return okay();
    }
    if(q.startsWith("UPDATE chassicore_accounts SET blocked=")){blocked=Boolean(params[0]);version++;resetHash=undefined;return okay();}
    if(q.startsWith("SELECT consultation_estimate_cents,revision FROM chassicore_finance_settings"))return result([{consultation_estimate_cents:null,revision:0}]);
    if(q.startsWith("SELECT product_id,interest_enabled FROM chassicore_catalog_config"))return result([{product_id:null,interest_enabled:interestEnabled?1:0}]);
    if(q.startsWith("UPDATE chassicore_catalog_config SET interest_enabled=")){interestEnabled=Boolean(params[0]);return okay();}
    throw Error("Unexpected SQL in isolated test: "+q);
  });
});
function request(path:string,options:{body?:object;cookie?:string;origin?:string;marker?:boolean}={}){
  const headers:Record<string,string>={};
  if(options.cookie)headers.Cookie=options.cookie;
  if(options.origin)headers.Origin=options.origin;
  if(options.body!==undefined){headers["Content-Type"]="application/json";if(options.marker!==false)headers["X-ChassiCore-Request"]="1";}
  return fetch(url+path,{headers,...(options.body===undefined?{}:{method:"POST",body:JSON.stringify(options.body)})});
}
const sha=(value:string)=>createHash("sha256").update(value).digest("hex");
describe("ChassiCore independent non-commercial routes",()=>{
  it("checks the original maintenance configuration and protects standalone admin entry",async()=>{
    expect(await (await request("/access")).json()).toMatchObject({maintenance:false});
    mocks.setting.mockResolvedValueOnce(JSON.stringify({enabled:true,title:"Manutenção",message:"Teste"}));
    expect(await (await request("/access")).json()).toMatchObject({maintenance:true,title:"Manutenção"});
    expect((await request("/admin/access")).status).toBe(403);
    expect(await (await request("/admin/access",{cookie:"synthetic_admin=1"})).json()).toEqual({authorized:true});
  });
  it("rejects administrative access without an admin session",async()=>{
    for(const path of ["/admin/accounts","/admin/catalog/config","/admin/catalog/interest-settings","/admin/catalog/demand","/admin/service/requests","/admin/service/history","/admin/finance/config","/admin/finance/history","/admin/operations/capacity","/admin/operations/orders","/admin/operations/finance","/admin/operations/movements","/admin/commerce/dashboard","/admin/commerce/products","/admin/commerce/settings","/admin/commerce/finance","/admin/commerce/authorizations"]){
      expect((await request(path)).status).toBe(403);
    }
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it("rejects cross-origin mutations, missing request header, and restore-locked mutations",async()=>{
    expect((await request("/register",{body:{phone,password},origin:"https://example.invalid"})).status).toBe(403);
    expect((await request("/register",{body:{phone,password},marker:false})).status).toBe(403);
    mocks.restore.mockReturnValue(true);
    expect((await request("/register",{body:{phone,password}})).status).toBe(409);
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it("rejects invalid credentials and unexpected fields",async()=>{
    expect((await request("/register",{body:{phone:"123",password}})).status).toBe(400);
    expect((await request("/register",{body:{phone,password,admin:true}})).status).toBe(400);
    expect((await request("/catalog/interest",{body:{brand:"invalid",model:null,year:2026,manufacture:2025}})).status).toBe(400);
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
  it("creates a salted password hash, prevents duplicate registration, scopes session and revokes it on logout",async()=>{
    expect((await request("/register",{body:{phone,password}})).status).toBe(201);
    expect(savedHash).toMatch(/^[0-9a-f]{32}:[0-9a-f]{128}$/);
    expect(savedHash).not.toContain(password);
    expect((await request("/register",{body:{phone,password}})).status).toBe(409);
    expect((await request("/login",{body:{phone,password:"Wrong-password"}})).status).toBe(401);
    const login=await request("/login",{body:{phone,password}});
    expect(login.status).toBe(200);
    const cookie=login.headers.get("set-cookie")||"";
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Strict");
    expect(cookie).toContain("Path=/api/chassicore");
    const raw=cookie.split(";")[0],token=raw.split("=")[1];
    expect(storedTokenHash).toBe(sha(token));
    expect(await (await request("/session",{cookie:raw})).json()).toEqual({phone});
    expect(await (await request("/catalog/config",{cookie:raw})).json()).toEqual({interestEnabled:false,salesEnabled:false});
    expect(await (await request("/session",{cookie:"admin_token=anything"})).json()).toEqual({phone:null});
    expect((await request("/logout",{cookie:raw,body:{}})).status).toBe(200);
    expect(await (await request("/session",{cookie:raw})).json()).toEqual({phone:null});
  });
  it("updates model-interest collection without changing legacy product settings",async()=>{
    const admin="synthetic_admin=1";
    expect((await request("/admin/catalog/interest-settings")).status).toBe(403);
    expect(await (await request("/admin/catalog/interest-settings",{cookie:admin})).json()).toEqual({interestEnabled:false});
    expect((await request("/admin/catalog/interest-settings",{cookie:admin,body:{interestEnabled:true}})).status).toBe(200);
    expect(await (await request("/admin/catalog/interest-settings",{cookie:admin})).json()).toEqual({interestEnabled:true});
    expect(queryLog.some(q=>q.startsWith("UPDATE chassicore_catalog_config SET interest_enabled="))).toBe(true);
  });
  it("disables appointment finance and refuses checkout while real charges are disabled",async()=>{
    const admin="synthetic_admin=1";
    expect((await request("/admin/finance/config",{cookie:admin})).status).toBe(410);
    expect((await request("/admin/finance/history",{cookie:admin})).status).toBe(410);
    const checkout={productId:1,quantity:1,idempotencyKey:"f4ab65fb-1d68-47c6-90a0-9721ec6267ae"};
    expect((await request("/orders",{body:{}})).status).toBe(400);
    expect((await request("/orders",{body:checkout})).status).toBe(401);
    expect((await request("/register",{body:{phone,password}})).status).toBe(201);
    const login=await request("/login",{body:{phone,password}});
    const cookie=(login.headers.get("set-cookie")||"").split(";")[0];
    expect(cookie).toContain("chassicore_session=");
    const response=await request("/orders",{cookie,body:checkout});
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({error:expect.stringContaining("Cobranças reais estão desativadas")});
    expect(queryLog.some(q=>q.startsWith("INSERT INTO chassicore_commercial_orders"))).toBe(false);
    expect(queryLog.some(q=>q.startsWith("INSERT INTO chassicore_payment_attempts"))).toBe(false);
  });
});
