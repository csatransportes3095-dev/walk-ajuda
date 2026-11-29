import { afterAll,beforeAll,describe,it,expect,vi } from "vitest";
import { createPool,type Pool } from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
const aToken="a".repeat(64),bToken="b".repeat(64),invalid="c".repeat(64);
vi.mock("./db",()=>({getDb:vi.fn()}));
vi.mock("./customerSession",()=>({requireCustomerSession:vi.fn()}));
vi.mock("./customerOtpAccess",()=>({
  isCustomerOtpModeEnabled:()=>true,
  getVerifiedCustomerOtpSession:vi.fn(async(_db:unknown,token:string)=>token==="a".repeat(64)?{customerId:101}:token==="b".repeat(64)?{customerId:202}:null),
}));
vi.mock("./_core/trpc",async()=>{
  const {initTRPC,TRPCError}=await import("@trpc/server");
  const t=initTRPC.context<{admin:boolean}>().create();
  return {router:t.router,publicProcedure:t.procedure,adminProcedure:t.procedure.use(({ctx,next})=>{
    if(!ctx.admin)throw new TRPCError({code:"FORBIDDEN"});
    return next();
  })};
});
import { getDb } from "./db";
import { jacareDemoRouter } from "./routers/jacareDemo";
const url=process.env.JACARE_TEST_DATABASE_URL;
describe.skipIf(!url)("Jacaré authenticated demo integration",()=>{
  let pool:Pool;
  const admin=jacareDemoRouter.createCaller({admin:true} as never);
  const guest=jacareDemoRouter.createCaller({admin:false} as never);
  beforeAll(()=>{
    if(process.env.DATABASE_URL||!url||new URL(url).hostname!=="127.0.0.1"||new URL(url).pathname!=="/jacare_ci")throw Error("Only disposable local database permitted");
    pool=createPool(url);
    vi.mocked(getDb).mockResolvedValue(drizzle(pool) as never);
    vi.stubEnv("ADMIN_LOAN_EDIT_PASSWORD","jacare-test-only");
  });
  afterAll(async()=>{vi.unstubAllEnvs();if(pool)await pool.end();});
  it("requires a verified customer, isolates accounts, saves balances, and keeps the exact virtual prize budget",async()=>{
    expect(await admin.adminConfig()).toEqual({housePercent:40,house:400,rewards:600});
    await expect(guest.adminConfig()).rejects.toMatchObject({code:"FORBIDDEN"});
    await expect(guest.update({housePercent:25,editPassword:"jacare-test-only"})).rejects.toMatchObject({code:"FORBIDDEN"});
    await expect(admin.update({housePercent:25,editPassword:"wrong"})).rejects.toMatchObject({code:"FORBIDDEN"});
    await expect(guest.start({cpToken:invalid})).rejects.toMatchObject({code:"UNAUTHORIZED"});
    await expect(guest.status({cpToken:invalid})).rejects.toMatchObject({code:"UNAUTHORIZED"});
    expect(await guest.status({cpToken:aToken})).toBeNull();
    const old=await guest.start({cpToken:aToken});
    expect(old).toMatchObject({usedUnits:0,balance:1000,remainingPlay:1000,lastBonus:false});
    expect(Object.keys(old).sort()).toEqual(["cycleId","usedUnits","balance","remainingPlay","lastCost","lastReward","lastBonus","complete"].sort());
    expect(await guest.start({cpToken:aToken})).toEqual(old);
    await expect(guest.spin({cpToken:bToken,cycleId:old.cycleId,expectedUnits:0,cost:10})).rejects.toMatchObject({code:"CONFLICT"});
    await expect(guest.spin({cpToken:invalid,cycleId:old.cycleId,expectedUnits:0,cost:10})).rejects.toMatchObject({code:"UNAUTHORIZED"});
    const [x,y]=await Promise.all([guest.spin({cpToken:aToken,cycleId:old.cycleId,expectedUnits:0,cost:20}),guest.spin({cpToken:aToken,cycleId:old.cycleId,expectedUnits:0,cost:20})]);
    expect(x).toEqual(y);
    expect(x.usedUnits).toBe(2);
    expect(x.balance).toBe(980+(x.lastReward??0));
    expect(await guest.status({cpToken:aToken})).toEqual(x);
    expect(await guest.start({cpToken:aToken,finishedCycleId:old.cycleId})).toEqual(x);
    expect(await admin.update({housePercent:25,editPassword:"jacare-test-only"})).toEqual({housePercent:25,house:250,rewards:750});
    const fresh=await guest.start({cpToken:bToken});
    expect(fresh.cycleId).not.toBe(old.cycleId);
    for(const [cpToken,initial,total] of [[aToken,x,600],[bToken,fresh,750]] as const){
      let current=initial;
      let bonusCount=Number(current.lastBonus);
      while(!current.complete){
        const cost=current.remainingPlay>=50?50:current.remainingPlay>=20?20:10;
        const next=await guest.spin({cpToken,cycleId:current.cycleId,expectedUnits:current.usedUnits,cost});
        expect(next.balance).toBe(current.balance-cost+(next.lastReward??0));
        bonusCount+=Number(next.lastBonus);
        current=next;
      }
      expect(current).toMatchObject({complete:true,remainingPlay:0,balance:total,usedUnits:100});
      expect(bonusCount).toBe(1);
      expect(await guest.status({cpToken})).toEqual(current);
    }
    const [restarted,retry]=await Promise.all([
      guest.start({cpToken:aToken,finishedCycleId:old.cycleId}),
      guest.start({cpToken:aToken,finishedCycleId:old.cycleId}),
    ]);
    expect(restarted).toMatchObject({balance:1600,usedUnits:0,remainingPlay:1000,complete:false});
    expect(retry).toEqual(restarted);
    expect(restarted.cycleId).not.toBe(old.cycleId);
    expect(await guest.start({cpToken:aToken,finishedCycleId:old.cycleId})).toEqual(restarted);
    expect(await guest.status({cpToken:aToken})).toEqual(restarted);
    expect(await guest.status({cpToken:bToken})).toMatchObject({balance:750,complete:true});
    let next=restarted;
    while(!next.complete){
      const previous=next;
      next=await guest.spin({cpToken:aToken,cycleId:next.cycleId,expectedUnits:next.usedUnits,cost:50});
      expect(next.balance).toBe(previous.balance-50+(next.lastReward??0));
    }
    expect(next.balance).toBe(1350);
    const third=await guest.start({cpToken:aToken,finishedCycleId:next.cycleId});
    expect(third).toMatchObject({balance:2350,remainingPlay:1000,usedUnits:0});
  },30000);
});
