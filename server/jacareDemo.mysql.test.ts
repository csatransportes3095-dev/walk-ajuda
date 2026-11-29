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
  it("validates access, migrates existing balances, grants missed days once and saves individual balances",async()=>{
    expect(await admin.adminConfig()).toEqual({housePercent:40,house:400,rewards:600});
    await expect(guest.adminConfig()).rejects.toMatchObject({code:"FORBIDDEN"});
    await expect(guest.update({housePercent:25,editPassword:"jacare-test-only"})).rejects.toMatchObject({code:"FORBIDDEN"});
    await expect(admin.update({housePercent:25,editPassword:"wrong"})).rejects.toMatchObject({code:"FORBIDDEN"});
    await expect(guest.status({cpToken:invalid})).rejects.toMatchObject({code:"UNAUTHORIZED"});
    await expect(guest.spin({cpToken:invalid,sequence:0,cost:1})).rejects.toMatchObject({code:"UNAUTHORIZED"});
    // Existing customer's 600 carried + 1,000 initial - 20 spent + 25 won.
    const oldPool=[25,...Array(99).fill(0)];
    await pool.execute("INSERT INTO jacare_demo_players_v2(customer_id,cycle_id,pool_json,round_index,last_cost,last_reward) VALUES(202,?, ?,2,20,25)",["12345678-1234-4234-8234-123456789012",JSON.stringify(oldPool)]);
    await pool.execute("INSERT INTO jacare_demo_carry_v1(customer_id,carried_credits) VALUES(202,600)");
    const [a,b]=await Promise.all([guest.status({cpToken:aToken}),guest.status({cpToken:bToken})]);
    expect(a).toMatchObject({balance:1000,sequence:0,last:null,granted:0});
    expect(b).toMatchObject({balance:1605,sequence:0,last:null,granted:0});
    expect(a.nextGrantAt-a.serverNow).toBe(86400000);
    expect(b.nextGrantAt-b.serverNow).toBe(86400000);
    await expect(guest.spin({cpToken:aToken,sequence:0,cost:0})).rejects.toMatchObject({code:"BAD_REQUEST"});
    await expect(guest.spin({cpToken:aToken,sequence:0,cost:51})).rejects.toMatchObject({code:"BAD_REQUEST"});
    await expect(guest.spin({cpToken:aToken,sequence:1,cost:1})).rejects.toMatchObject({code:"CONFLICT"});
    const [x,retry]=await Promise.all([
      guest.spin({cpToken:aToken,sequence:0,cost:1}),
      guest.spin({cpToken:aToken,sequence:0,cost:1}),
    ]);
    expect(x.sequence).toBe(1);
    expect(x.balance).toBe(999+(x.last?.reward??0));
    expect(retry.balance).toBe(x.balance);
    expect(retry.sequence).toBe(x.sequence);
    expect(retry.last).toEqual(x.last);
    expect((await guest.status({cpToken:bToken})).balance).toBe(1605);
    let current=x;
    let spent=1;
    let total=x.last?.reward??0;
    while(spent<1000){
      const cost=Math.min(50,1000-spent);
      const next=await guest.spin({cpToken:aToken,sequence:current.sequence,cost});
      expect(next.sequence).toBe(current.sequence+1);
      expect(next.last?.cost).toBe(cost);
      expect(next.balance).toBe(current.balance-cost+(next.last?.reward??0));
      expect(next.last?.board).toHaveLength(4);
      expect(next.last?.board.every(col=>col.length===3)).toBe(true);
      total+=next.last?.reward??0;
      spent+=cost;
      current=next;
    }
    expect(total).toBe(600);
    expect(current.balance).toBe(600);
    // Miss two daily grants while offline; concurrent status calls must not duplicate them.
    const overdue=Date.now()-86400000-60000;
    await pool.execute("UPDATE jacare_demo_daily_v3 SET next_grant_at=? WHERE customer_id=101",[overdue]);
    const [day1,day2]=await Promise.all([guest.status({cpToken:aToken}),guest.status({cpToken:aToken})]);
    expect(day1.balance).toBe(2600);
    expect(day2.balance).toBe(2600);
    expect(day1.granted+day2.granted).toBe(2000);
    expect(day1.nextGrantAt).toBe(overdue+2*86400000);
    expect(day2.nextGrantAt).toBe(day1.nextGrantAt);
    expect((await guest.status({cpToken:aToken})).granted).toBe(0);
    expect((await guest.status({cpToken:bToken})).balance).toBe(1605);
    expect(await admin.update({housePercent:25,editPassword:"jacare-test-only"})).toEqual({housePercent:25,house:250,rewards:750});
    const next=await guest.spin({cpToken:aToken,sequence:current.sequence,cost:50});
    expect(next.table.reduce((sum,t)=>sum+t.count*t.reward,0)).toBe(750);
    expect(next.balance).toBe(2550+(next.last?.reward??0));
    await pool.execute("UPDATE jacare_demo_daily_v3 SET balance=0 WHERE customer_id=101");
    await expect(guest.spin({cpToken:aToken,sequence:next.sequence,cost:1})).rejects.toMatchObject({code:"BAD_REQUEST"});
    expect((await guest.status({cpToken:aToken})).balance).toBe(0);
  },30000);
});
