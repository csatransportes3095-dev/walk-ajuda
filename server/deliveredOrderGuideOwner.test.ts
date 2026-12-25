import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { normalizeGuideOrderPhone, verifyGuideOwner, guideWithCurrentOwner, resolveGuideOrderOwner } from "./deliveredOrderGuideOwner";
import { deliveredOrderGuideRouter, canReleaseOrderLoginAfterGuide } from "./routers/deliveredOrderGuide";

const mocks=vi.hoisted(()=>({
  db:vi.fn(),snapshot:vi.fn(),setting:vi.fn(),session:vi.fn(),read:vi.fn(),save:vi.fn(),execute:vi.fn()
}));
vi.mock("./db",()=>({getDb:mocks.db,getCurrentSubOrderStatusSnapshot:mocks.snapshot,getSetting:mocks.setting,upsertSetting:vi.fn()}));
vi.mock("./customerSession",()=>({requireCustomerSession:mocks.session}));
vi.mock("./deliveredGuideLearning",()=>({readGuideLearning:mocks.read,saveGuideLearning:mocks.save}));
vi.mock("./deliveredGuideCompletionNotice",()=>({completionNoticePhotoKey:vi.fn()}));
vi.mock("./_core/trpc",async()=>{
  const {initTRPC}=await import("@trpc/server");
  const t=initTRPC.create();
  return {router:t.router,publicProcedure:t.procedure,adminProcedure:t.procedure};
});
const oldPhone="11988880000",newPhone="21999990000",otherPhone="31977770000";
const token="a".repeat(48),sessionToken="b".repeat(64);
const key={registrationId:42,subOrderIndex:0,orderNumber:12345};
const current={orderNumber:key.orderNumber,customerPhone:newPhone,status:"entregue"};
const block={id:"reading",title:"Orientação",text:"Leia",imageUrl:"",mediaType:"image",videoUrl:"",required:true};
const guide={id:10,token,...key,customerPhone:oldPhone,customerName:"Cliente fictício",title:"PEDIDO ENTREGUE",intro:"",blocks:JSON.stringify([block]),status:"published",openedAt:new Date(),updatedAt:new Date()};
const incomplete={version:"a".repeat(64),blockId:block.id,required:true,minReadMs:8000,videoTracked:false,readMs:0,seenEnd:false,durationMs:null,ranges:[],confirmedAt:null};
const completed={...incomplete,readMs:8000,seenEnd:true,confirmedAt:"2026-12-25T01:00:00Z"};
const sample={version:incomplete.version,readMs:0,seenEnd:false,durationMs:null,ranges:[],confirm:false};
let ownerPhone:string|null,guideRow:typeof guide|null,hidden:boolean;
const dialect=new MySqlDialect();
const caller=deliveredOrderGuideRouter.createCaller({} as never);
beforeEach(()=>{
  vi.clearAllMocks();
  ownerPhone=newPhone;guideRow={...guide};hidden=false;
  mocks.snapshot.mockResolvedValue({...current});
  mocks.setting.mockResolvedValue(JSON.stringify({title:"PEDIDO ENTREGUE",intro:"",blocks:[block],status:"published",updatedAt:"2026-12-25T01:00:00Z"}));
  mocks.session.mockResolvedValue({phone:newPhone});
  mocks.read.mockResolvedValue([incomplete]);
  mocks.save.mockResolvedValue(incomplete);
  mocks.db.mockResolvedValue({execute:mocks.execute});
  mocks.execute.mockImplementation(async query=>{
    const {sql,params}=dialect.sqlToQuery(query);
    if(sql.startsWith("CREATE TABLE"))return [[],[]];
    if(sql.includes("SELECT phone FROM accessCodePhones"))return [ownerPhone?[{phone:ownerPhone}]:[],[]];
    if(sql.includes("SELECT 1 FROM hiddenSubOrders"))return [hidden?[{ok:1}]:[],[]];
    if(sql.includes("SELECT * FROM deliveredOrderGuides")){
      if(!guideRow)return [[],[]];
      if(sql.includes("token=")&&params[0]!==guideRow.token)return [[],[]];
      if(sql.includes("orderNumber=")&&params[1]!==guideRow.orderNumber)return [[],[]];
      if(sql.includes("status='published'")&&guideRow.status!=="published")return [[],[]];
      return [[guideRow],[]];
    }
    if(sql.includes("UPDATE deliveredOrderGuides")&&sql.includes("customerPhone=")){
      guideRow={...guideRow!,customerPhone:String(params[0]),orderNumber:Number(params[2])};return [[],[]];
    }
    throw Error("Unexpected fixture query: "+sql);
  });
});

describe("guide identity follows actual order, not the old link phone",()=>{
  it("normalizes Brazilian DDI and formatting without guessing digits",()=>{
    expect(normalizeGuideOrderPhone("+55 (21) 99999-0000")).toBe(newPhone);
    expect(normalizeGuideOrderPhone("9999-0000")).toBe("");
    expect(normalizeGuideOrderPhone("2199990000")).not.toBe(newPhone);
  });
  it("requires the same active registration, exact order number and current history phone",()=>{
    expect(verifyGuideOwner(key,{phone:newPhone},current,false,newPhone)).toEqual({phone:newPhone,orderNumber:12345,status:"entregue"});
    expect(verifyGuideOwner(key,{phone:newPhone},current,false,oldPhone)).toBeNull();
    expect(verifyGuideOwner(key,{phone:newPhone},{...current,customerPhone:oldPhone},false,newPhone)).toBeNull();
    expect(verifyGuideOwner(key,{phone:newPhone},{...current,orderNumber:999},false,newPhone)).toBeNull();
    expect(verifyGuideOwner(key,{phone:newPhone},current,true,newPhone)).toBeNull();
    expect(verifyGuideOwner(key,null,current,false,newPhone)).toBeNull();
    expect(verifyGuideOwner({...key,orderNumber:null},{phone:newPhone},current,false,newPhone)).toBeNull();
  });
  it("keeps progress identity for formatting only and separates genuinely different phones",()=>{
    const owner={phone:newPhone,orderNumber:12345,status:"entregue"};
    expect(guideWithCurrentOwner({customerPhone:"+55 (21) 99999-0000"},owner).customerPhone).toBe("+55 (21) 99999-0000");
    expect(guideWithCurrentOwner(guide,owner).customerPhone).toBe(newPhone);
    expect(guide.customerPhone).toBe(oldPhone);
  });
  it("opens the previously generated link with the new authenticated phone",async()=>{
    const result=await caller.getPublic({token,customerSessionToken:sessionToken});
    expect(result).toMatchObject({found:true,orderNumber:key.orderNumber});
    expect(mocks.read).toHaveBeenCalledWith(expect.objectContaining({id:guide.id,customerPhone:newPhone}),expect.any(Array));
    expect(guideRow?.customerPhone).toBe(oldPhone);
  });
  it("rejects the old and any unrelated session even if they have the link",async()=>{
    for(const phone of [oldPhone,otherPhone]){
      mocks.session.mockResolvedValue({phone});
      await expect(caller.getPublic({token,customerSessionToken:sessionToken})).rejects.toMatchObject({code:"FORBIDDEN"});
      await expect(caller.recordLearning({token,customerSessionToken:sessionToken,sample})).rejects.toMatchObject({code:"FORBIDDEN"});
      await expect(caller.learningForTracking({registrationId:key.registrationId,orderNumber:key.orderNumber,customerSessionToken:sessionToken})).resolves.toEqual({found:false});
    }
    expect(mocks.read).not.toHaveBeenCalled();
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it("preserves mandatory learning and delivery gates on the new phone",async()=>{
    const input={registrationId:key.registrationId,orderNumber:key.orderNumber,customerSessionToken:sessionToken};
    await expect(caller.learningForTracking(input)).resolves.toMatchObject({found:true,accessReady:false,percent:0});
    await expect(canReleaseOrderLoginAfterGuide(key.registrationId,newPhone,sessionToken)).resolves.toBe(false);
    await caller.recordLearning({token,customerSessionToken:sessionToken,sample});
    expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({customerPhone:newPhone}),expect.any(Array),sample);
    mocks.read.mockResolvedValue([completed]);
    await expect(caller.learningForTracking(input)).resolves.toMatchObject({found:true,accessReady:true,percent:100});
    await expect(canReleaseOrderLoginAfterGuide(key.registrationId,newPhone,sessionToken)).resolves.toBe(true);
    mocks.snapshot.mockResolvedValue({...current,status:"recebido"});
    await expect(canReleaseOrderLoginAfterGuide(key.registrationId,newPhone,sessionToken)).resolves.toBe(false);
  });
  it("fails closed for incomplete propagation, a hidden or deleted order, and wrong order number",async()=>{
    ownerPhone=oldPhone;
    expect(await resolveGuideOrderOwner(key,newPhone)).toBeNull();
    ownerPhone=newPhone;hidden=true;
    await expect(caller.getPublic({token,customerSessionToken:sessionToken})).rejects.toMatchObject({code:"FORBIDDEN"});
    hidden=false;ownerPhone=null;
    expect(await resolveGuideOrderOwner(key,newPhone)).toBeNull();
    ownerPhone=newPhone;mocks.snapshot.mockResolvedValue({...current,orderNumber:999});
    await expect(caller.getPublic({token,customerSessionToken:sessionToken})).rejects.toMatchObject({code:"FORBIDDEN"});
  });
  it("admin resync uses server's current phone, preserving token despite stale browser phone",async()=>{
    const result=await caller.createLinkForOrder({...key,customerPhone:oldPhone,customerName:"Cliente fictício"});
    expect(result).toMatchObject({token,customerPhone:newPhone,orderNumber:key.orderNumber});
  });
  it("does not silently repurpose an existing link for a different order",async()=>{
    mocks.snapshot.mockResolvedValue({...current,orderNumber:999});
    await expect(caller.createLinkForOrder({...key,orderNumber:999,customerPhone:newPhone})).rejects.toMatchObject({code:"CONFLICT"});
    expect(guideRow?.token).toBe(token);
  });
});
