import { afterAll,beforeAll,describe,it,expect,vi } from "vitest";
import { createPool,type Pool } from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
vi.mock("./db",()=>({getDb:vi.fn()}));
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
describe.skipIf(!url)("Jacaré disposable database integration",()=>{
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
  it("protects settings and settles complete cycles exactly, including concurrent retries",async()=>{
    expect(await admin.adminConfig()).toEqual({housePercent:40,house:400,rewards:600});
    await expect(guest.adminConfig()).rejects.toMatchObject({code:"FORBIDDEN"});
    await expect(guest.update({housePercent:30,editPassword:"jacare-test-only"})).rejects.toMatchObject({code:"FORBIDDEN"});
    await expect(admin.update({housePercent:30,editPassword:"wrong"})).rejects.toMatchObject({code:"FORBIDDEN"});
    const old=await guest.start();
    expect(Object.keys(old).sort()).toEqual(["complete","last","remaining","round","score","token"].sort());
    const [a,b]=await Promise.all([guest.spin({token:old.token,expectedRound:0}),guest.spin({token:old.token,expectedRound:0})]);
    expect(a).toEqual(b);
    expect(a.round).toBe(1);
    expect(await admin.update({housePercent:25,editPassword:"jacare-test-only"})).toEqual({housePercent:25,house:250,rewards:750});
    const fresh=await guest.start();
    for(let i=1;i<100;i++)await guest.spin({token:old.token,expectedRound:i});
    for(let i=0;i<100;i++)await guest.spin({token:fresh.token,expectedRound:i});
    expect(await guest.status({token:old.token})).toMatchObject({complete:true,remaining:0,score:600,round:100});
    expect(await guest.status({token:fresh.token})).toMatchObject({complete:true,remaining:0,score:750,round:100});
    await expect(guest.status({token:"a".repeat(64)})).rejects.toMatchObject({code:"NOT_FOUND"});
  },30000);
});
