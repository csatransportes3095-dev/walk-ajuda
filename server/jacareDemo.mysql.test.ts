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
import { quoteRound } from "../shared/jacareDaily";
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
  it("preserves wallets and daily grants; settles a single shared prize budget atomically",async()=>{
    expect(await admin.adminConfig()).toMatchObject({housePercent:40,house:400,rewards:600,totals:{spent:0,allocated:0,paid:0},fund:0});
    await expect(guest.adminConfig()).rejects.toMatchObject({code:"FORBIDDEN"});
    await expect(guest.update({housePercent:25,editPassword:"jacare-test-only"})).rejects.toMatchObject({code:"FORBIDDEN"});
    await expect(admin.update({housePercent:25,editPassword:"wrong"})).rejects.toMatchObject({code:"FORBIDDEN"});
    await expect(guest.status({cpToken:invalid})).rejects.toMatchObject({code:"UNAUTHORIZED"});
    await expect(guest.spin({cpToken:invalid,sequence:0,cost:1,terms:"invalid"})).rejects.toMatchObject({code:"UNAUTHORIZED"});
    // Wallet from previous daily version: balance, timestamp and sequence survive.
    const nextAt=Date.now()+3600000;
    await pool.execute("INSERT INTO jacare_demo_daily_v3(customer_id,balance,next_grant_at,sequence_no,pool_json,pool_percent,last_result_json) VALUES(101,1200,?,7,'[]',40,?)",[nextAt,JSON.stringify({cost:50,reward:40})]);
    const oldPool=[25,...Array(99).fill(0)];
    await pool.execute("INSERT INTO jacare_demo_players_v2(customer_id,cycle_id,pool_json,round_index,last_cost,last_reward) VALUES(202,?,?,2,20,25)",["12345678-1234-4234-8234-123456789012",JSON.stringify(oldPool)]);
    await pool.execute("INSERT INTO jacare_demo_carry_v1(customer_id,carried_credits) VALUES(202,600)");
    const [a,b]=await Promise.all([guest.status({cpToken:aToken}),guest.status({cpToken:bToken})]);
    expect(a).toMatchObject({balance:1200,sequence:7,nextGrantAt:nextAt,last:null,granted:0,fund:0});
    expect(b).toMatchObject({balance:1605,sequence:0,last:null,granted:0,fund:0});
    const input=(token:string,v:typeof a,cost:number)=>({cpToken:token,sequence:v.sequence,cost,terms:quoteRound(v.fund,v.housePercent,cost).terms});
    await expect(guest.spin({cpToken:aToken,sequence:7,cost:0,terms:"invalid"})).rejects.toMatchObject({code:"BAD_REQUEST"});
    await expect(guest.spin({cpToken:aToken,sequence:7,cost:51,terms:"invalid"})).rejects.toMatchObject({code:"BAD_REQUEST"});
    await expect(guest.spin({...input(aToken,a,50),sequence:8})).rejects.toMatchObject({code:"CONFLICT"});
    await expect(guest.spin({...input(aToken,a,50),terms:"stale"})).rejects.toMatchObject({code:"CONFLICT"});
    expect((await admin.adminConfig()).totals.spent).toBe(0);
    const first=input(aToken,a,50);
    const [x,retry]=await Promise.all([guest.spin(first),guest.spin(first)]);
    // Empty fund plus 30 credits cannot afford even the 1x prize of a 50-credit round.
    expect(x).toMatchObject({sequence:8,balance:1150,fund:3000,last:{cost:50,reward:0,symbol:null,mode:"global-multiplier-v1"}});
    expect(retry.sequence).toBe(x.sequence);
    expect(retry.balance).toBe(x.balance);
    expect(retry.last).toEqual(x.last);
    // Another account's quote has changed, so the old odds must be rejected without debit.
    await expect(guest.spin(input(bToken,b,50))).rejects.toMatchObject({code:"CONFLICT"});
    expect((await guest.status({cpToken:bToken})).balance).toBe(1605);
    let totalPaid=0;
    for(let i=1;i<20;i++){
      const token=i%2?bToken:aToken;
      const before=await guest.status({cpToken:token});
      const next=await guest.spin(input(token,before,50));
      expect(next.sequence).toBe(before.sequence+1);
      expect(next.last?.cost).toBe(50);
      expect(next.balance).toBe(before.balance-50+(next.last?.reward??0));
      expect(next.last?.board).toHaveLength(4);
      if(next.last?.symbol){
        const prize=quoteRound(before.fund,before.housePercent,50).table.find(t=>t.kind===next.last?.symbol);
        expect(next.last.reward).toBe(prize?.payout);
        expect(prize?.eligible).toBe(true);
      }
      totalPaid+=next.last?.reward??0;
      expect(next.fund).toBe((i+1)*3000-totalPaid*100);
    }
    const global=await admin.adminConfig();
    expect(global.totals).toEqual({spent:1000,allocated:60000,paid:totalPaid});
    expect(global.fund).toBe(60000-totalPaid*100);
    expect(totalPaid).toBeLessThanOrEqual(600);
    const beforeGrant=await guest.status({cpToken:aToken});
    const overdue=Date.now()-86400000-60000;
    await pool.execute("UPDATE jacare_demo_daily_v3 SET next_grant_at=? WHERE customer_id=101",[overdue]);
    const [day1,day2]=await Promise.all([guest.status({cpToken:aToken}),guest.status({cpToken:aToken})]);
    expect(day1.balance).toBe(beforeGrant.balance+2000);
    expect(day2.balance).toBe(day1.balance);
    expect(day1.granted+day2.granted).toBe(2000);
    expect(day1.nextGrantAt).toBe(overdue+2*86400000);
    expect((await guest.status({cpToken:aToken})).granted).toBe(0);
    expect((await admin.adminConfig()).totals).toEqual(global.totals);
    expect(await admin.update({housePercent:25,editPassword:"jacare-test-only"})).toMatchObject({housePercent:25,house:250,rewards:750,totals:global.totals});
    await expect(guest.spin(input(aToken,day1,50))).rejects.toMatchObject({code:"CONFLICT"});
    const fresh=await guest.status({cpToken:aToken});
    const next=await guest.spin(input(aToken,fresh,50));
    const after=await admin.adminConfig();
    expect(after.totals).toEqual({spent:1050,allocated:63750,paid:totalPaid+(next.last?.reward??0)});
    await pool.execute("UPDATE jacare_demo_daily_v3 SET balance=0 WHERE customer_id=101");
    await expect(guest.spin(input(aToken,next,1))).rejects.toMatchObject({code:"BAD_REQUEST"});
    expect((await guest.status({cpToken:aToken})).balance).toBe(0);
    expect((await admin.adminConfig()).totals).toEqual(after.totals);
  },30000);
});
