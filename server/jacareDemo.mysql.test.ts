import { afterAll,beforeAll,describe,it,expect,vi } from "vitest";
import { randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
const grantTestSecret="disposable-ci-jwt-secret-not-for-production";
import { payoutHalf,type Room } from "../shared/blackjackDemo";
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
import { quoteRound,ODDS_SCALE,LEGACY_ODDS_SCALE } from "../shared/jacareDaily";
import { jacareDemoRouter } from "./routers/jacareDemo";
const url=process.env.JACARE_TEST_DATABASE_URL;
describe.skipIf(!url)("Jacaré authenticated demo integration",()=>{
  let pool:Pool;
  const admin=jacareDemoRouter.createCaller({admin:true,req:{headers:{cookie:"admin_token="+jwt.sign({sub:"qa-admin",role:"admin"},grantTestSecret)}}} as never);
  const guest=jacareDemoRouter.createCaller({admin:false} as never);
  beforeAll(()=>{
    if(process.env.DATABASE_URL||!url||new URL(url).hostname!=="127.0.0.1"||new URL(url).pathname!=="/jacare_ci")throw Error("Only disposable local database permitted");
    pool=createPool(url);
    vi.mocked(getDb).mockResolvedValue(drizzle(pool) as never);
    vi.stubEnv("ADMIN_LOAN_EDIT_PASSWORD","jacare-test-only");
    vi.stubEnv("JWT_SECRET",grantTestSecret);
  });
  afterAll(async()=>{vi.unstubAllEnvs();if(pool)await pool.end();});
  it("preserves wallets and daily grants; settles a single shared prize budget atomically",async()=>{
    expect(await admin.adminConfig()).toMatchObject({housePercent:40,house:400,rewards:600,totals:{spent:0,allocated:0,paid:0},fund:0});
    await expect(guest.roundAudit({})).rejects.toMatchObject({code:"FORBIDDEN"});
    expect(await admin.roundAudit({})).toMatchObject({recorded:{rounds:0},auditSince:null,reconciled:false});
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
    // Even a legacy all-zero quote cannot authorize a new-version round.
    await expect(guest.spin({...first,terms:"40:50:0,0,0,0,0"})).rejects.toMatchObject({code:"CONFLICT"});
    expect((await admin.adminConfig()).totals.spent).toBe(0);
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
    // Simulate a historical v1 receipt in this disposable database only.
    // Its original empty-fund draw was a loss under either distribution.
    const legacyQuote=quoteRound(0,40,50);
    const legacyCounts=[100,30,10,3,1];
    await pool.execute("UPDATE jacare_demo_round_audit_v1 SET quote_json=?,draw_index=0 WHERE spent_after=50",[JSON.stringify({...legacyQuote,scale:LEGACY_ODDS_SCALE,terms:"40:50:0,0,0,0,0",table:legacyQuote.table.map((t,i)=>({...t,weight:legacyCounts[i]*60}))})]);
    const audit=await admin.roundAudit({});
    expect(audit).toMatchObject({totals:global.totals,recorded:{rounds:20,spent:1000,allocated:60000,paid:totalPaid,errors:0},opening:{spent:0,allocated:0,paid:0},difference:{spent:0,allocated:0,paid:0},reconciled:true});
    expect(audit.rows).toHaveLength(20);
    expect(audit.rows.at(-1)?.quote.scale).toBe(LEGACY_ODDS_SCALE);
    expect(audit.rows.slice(0,-1).every(r=>r.quote.scale===ODDS_SCALE)).toBe(true);
    expect(audit.rows.every(r=>r.consistent&&r.balanceBefore-r.cost+r.reward===r.balanceAfter&&Math.abs(r.fundBefore+r.contribution-r.reward-r.fundAfter)<.00001)).toBe(true);
    expect(audit.rows.at(-1)).toMatchObject({customerId:101,sequence:8,cost:50,reward:0,fundBefore:0,fundAfter:30});
    expect(audit.recorded.losses+audit.recorded.returned+audit.recorded.wins).toBe(20);
    const filtered=await admin.roundAudit({customerId:202});
    expect(filtered.selected.rounds).toBe(10);
    expect(filtered.rows.every(r=>r.customerId===202)).toBe(true);
    expect((await admin.roundAudit({beforeSpent:150})).rows.map(r=>r.spentAfter)).toEqual([100,50]);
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
    const afterAudit=await admin.roundAudit({});
    expect(afterAudit).toMatchObject({reconciled:true,recorded:{rounds:21,spent:1050,allocated:63750,paid:after.totals.paid},difference:{spent:0,allocated:0,paid:0}});
    expect(afterAudit.rows[0]).toMatchObject({housePercent:25,reserve:12.5,contribution:37.5});
  },30000);
  it("shares balances across games, restricts tables to customers, refunds cancelled seats and settles exactly once",async()=>{
    await pool.execute("UPDATE jacare_demo_daily_v3 SET balance=1000,next_grant_at=? WHERE customer_id IN (101,202)",[Date.now()+3600000]);
    await expect(guest.blackjackAdmin()).rejects.toMatchObject({code:"FORBIDDEN"});
    await expect(guest.blackjackStatus({cpToken:invalid})).rejects.toMatchObject({code:"UNAUTHORIZED"});
    await expect(guest.blackjackJoin({cpToken:aToken,mode:"bots" as never,requestId:randomUUID(),cost:5})).rejects.toMatchObject({code:"BAD_REQUEST"});
    const first={cpToken:aToken,mode:"multiplayer" as const,cost:3,requestId:randomUUID()};
    const [a,retry]=await Promise.all([guest.blackjackJoin(first),guest.blackjackJoin(first)]);
    expect(a.balance).toBe(997);expect(retry.balance).toBe(997);
    expect(a.room?.id).toBe(retry.room?.id);
    expect((await guest.status({cpToken:aToken})).balance).toBe(997);
    const b=await guest.blackjackJoin({cpToken:bToken,mode:"multiplayer",cost:50,requestId:randomUUID()});
    expect(b.balance).toBe(950);expect(b.room?.id).toBe(a.room?.id);
    const bLeave=await guest.blackjackAction({cpToken:bToken,roomId:b.room!.id,revision:b.room!.revision,action:"leave"});
    expect(bLeave.balance).toBe(1000);expect(bLeave.room).toBeNull();
    const aWait=await guest.blackjackStatus({cpToken:aToken});
    expect(aWait.room?.seats).toHaveLength(1);expect(aWait.room?.seats[0].label).toBe("Você");
    const bBack=await guest.blackjackJoin({cpToken:bToken,mode:"multiplayer",cost:50,requestId:randomUUID()});
    expect(bBack.room?.id).toBe(a.room?.id);expect(bBack.balance).toBe(950);
    const start=await guest.blackjackAction({cpToken:aToken,roomId:bBack.room!.id,revision:bBack.room!.revision,action:"start"});
    expect(start.room?.phase).not.toBe("waiting");
    let view=start;
    for(let i=0;i<5&&view.room?.phase==="playing";i++){
      const token=view.room.turn===0?aToken:bToken;
      view=await guest.blackjackAction({cpToken:token,roomId:view.room.id,revision:view.room.revision,action:"stand"});
    }
    expect(view.room?.phase).toBe("finished");
    const doneA=await guest.blackjackStatus({cpToken:aToken}),doneB=await guest.blackjackStatus({cpToken:bToken});
    for(const [state,initial] of [[doneA,997],[doneB,950]] as const){
      const seat=state.room!.seats[state.room!.self];
      expect(seat.payoutHalf).toBe(payoutHalf(seat.cost,seat.outcome!));
      expect(state.balance).toBe(initial+seat.payoutHalf/2);
    }
    const paid=(doneA.balance-997)+(doneB.balance-950);
    expect(await admin.blackjackAdmin()).toMatchObject({hands:2,spent:53,paid,net:53-paid});
    await guest.blackjackAction({cpToken:aToken,roomId:bBack.room!.id,revision:bBack.room!.revision,action:"start"});
    expect((await guest.blackjackStatus({cpToken:aToken})).balance).toBe(doneA.balance);
    expect((await guest.status({cpToken:aToken})).balance).toBe(doneA.balance);
    expect((await guest.status({cpToken:bToken})).balance).toBe(doneB.balance);
    // The deterministic fixture is written ONLY to the disposable CI database.
    // Verify a 3-credit natural payout creates an exact half credit, visible in Jacaré.
    const testRoom:Room={id:randomUUID(),mode:"multiplayer",phase:"playing",revision:5,turn:1,deadline:Date.now()+90000,deck:[],dealer:[{rank:"9",suit:"hearts"},{rank:"8",suit:"clubs"}],seats:[
      {customerId:101,cost:3,cards:[{rank:"A",suit:"spades"},{rank:"K",suit:"spades"}],done:true,outcome:null,payoutHalf:0},
      {customerId:202,cost:50,cards:[{rank:"10",suit:"clubs"},{rank:"8",suit:"spades"}],done:false,outcome:null,payoutHalf:0}
    ]};
    await pool.execute("UPDATE jacare_demo_daily_v3 SET balance=CASE WHEN customer_id=101 THEN 997 ELSE 950 END WHERE customer_id IN (101,202)");
    await pool.execute("UPDATE jacare_demo_half_v1 SET half_credit=0 WHERE customer_id IN (101,202)");
    await pool.execute("INSERT INTO jacare_blackjack_rooms_v1(id,mode,phase,state_json) VALUES(?,?,?,?)",[testRoom.id,testRoom.mode,testRoom.phase,JSON.stringify(testRoom)]);
    await pool.execute("UPDATE jacare_blackjack_members_v1 SET room_id=? WHERE customer_id IN (101,202)",[testRoom.id]);
    const settled=await guest.blackjackAction({cpToken:bToken,roomId:testRoom.id,revision:5,action:"stand"});
    expect(settled.balance).toBe(1050);
    expect((await guest.status({cpToken:aToken})).balance).toBe(1004.5);
    const stale=await guest.status({cpToken:aToken});
    const spin=await guest.spin({cpToken:aToken,sequence:stale.sequence,cost:1,terms:quoteRound(stale.fund,stale.housePercent,1).terms});
    expect(spin.balance).toBe(1003.5+(spin.last?.reward??0));
    expect((await guest.blackjackStatus({cpToken:aToken})).balance).toBe(spin.balance);
    expect(await admin.blackjackAdmin()).toMatchObject({hands:4,spent:106,paid:paid+107.5,net:106-paid-107.5});
  },30000);

  it("adds extra fictional credits only with a verified admin, records an audit receipt and preserves both games",async()=>{
    // Only this disposable CI database contains these mock customer records.
    await pool.execute("CREATE TABLE IF NOT EXISTS customers(id INT PRIMARY KEY,customerNumber INT,name VARCHAR(128),phone VARCHAR(32),cpf VARCHAR(14),deletedAt DATETIME NULL,blocked INT NOT NULL DEFAULT 0)");
    await pool.execute("INSERT INTO customers(id,customerNumber,name,phone,cpf,blocked,deletedAt) VALUES(101,10001,'Cliente Teste A','(11) 90000-0001','000.000.000-01',0,NULL),(202,10002,'Cliente Teste B','5511900000002','00000000002',0,NULL),(303,10003,'Cliente Bloqueado','11900000003','00000000003',1,NULL),(404,10004,'Cliente Excluido','11900000004','00000000004',0,CURRENT_TIMESTAMP)");
    expect(await admin.grantCustomers({query:"10001"})).toEqual([{id:101,customerNumber:10001,name:"Cliente Teste A"}]);
    expect(await admin.grantCustomers({query:"Bloqueado"})).toEqual([]);
    const expectedA=[{id:101,customerNumber:10001,name:"Cliente Teste A"}];
    const expectedB=[{id:202,customerNumber:10002,name:"Cliente Teste B"}];
    for(const query of ["11900000001","+55 (11) 90000-0001","5511900000001","000.000.000-01","00000000001","101","Cliente Teste A"]){
      expect(await admin.grantCustomers({query})).toEqual(expectedA);
    }
    for(const query of ["11900000002","+55 11 90000-0002","00000000002"]){
      expect(await admin.grantCustomers({query})).toEqual(expectedB);
    }
    for(const query of ["11900000003","11900000004","00000000003","00000000004","119000000","99999999999999"]){
      expect(await admin.grantCustomers({query})).toEqual([]);
    }
    await expect(guest.grantCustomers({query:"10001"})).rejects.toMatchObject({code:"FORBIDDEN"});
    await expect(guest.grantHistory({customerId:101})).rejects.toMatchObject({code:"FORBIDDEN"});
    const before=await guest.status({cpToken:aToken});
    const beforeB=await guest.status({cpToken:bToken});
    const jacare=await admin.adminConfig(),blackjack=await admin.blackjackAdmin();
    const input={customerId:101,credits:250,reason:"Teste funcional da carteira",requestId:randomUUID(),editPassword:"jacare-test-only"};
    await expect(guest.grantExtra(input)).rejects.toMatchObject({code:"FORBIDDEN"});
    await expect(admin.grantExtra({...input,editPassword:"wrong"})).rejects.toMatchObject({code:"FORBIDDEN"});
    await expect(admin.grantExtra({...input,customerId:303})).rejects.toMatchObject({code:"NOT_FOUND"});
    await expect(admin.grantExtra({...input,credits:4294967296})).rejects.toMatchObject({code:"BAD_REQUEST"});
    const [one,two]=await Promise.all([admin.grantExtra(input),admin.grantExtra(input)]);
    expect([one.duplicate,two.duplicate].sort()).toEqual([false,true]);
    expect(one).toMatchObject({credits:250,balanceBefore:before.balance,balanceAfter:before.balance+250,operator:"qa-admin"});
    expect(two.balanceAfter).toBe(one.balanceAfter);
    expect(await admin.grantHistory({customerId:101})).toMatchObject([{credits:250,operator:"qa-admin",reason:input.reason}]);
    expect(await guest.status({cpToken:aToken})).toMatchObject({balance:before.balance+250,sequence:before.sequence,nextGrantAt:before.nextGrantAt});
    expect((await guest.blackjackStatus({cpToken:aToken})).balance).toBe(before.balance+250);
    expect((await guest.status({cpToken:bToken})).balance).toBe(beforeB.balance);
    await expect(admin.grantExtra({...input,credits:251})).rejects.toMatchObject({code:"CONFLICT"});
    const extra=await admin.grantExtra({...input,credits:5000,requestId:randomUUID()});
    const more=await admin.grantExtra({...input,credits:997,requestId:randomUUID()});
    expect(extra.balanceAfter).toBe(before.balance+5250);
    expect(more.balanceAfter).toBe(before.balance+6247);
    expect((await guest.status({cpToken:aToken})).balance).toBe(before.balance+6247);
    expect((await guest.blackjackStatus({cpToken:aToken})).balance).toBe(before.balance+6247);
    expect((await guest.status({cpToken:bToken})).balance).toBe(beforeB.balance);
    expect(await admin.grantHistory({customerId:101})).toHaveLength(3);
    expect(await admin.adminConfig()).toEqual(jacare);
    expect(await admin.blackjackAdmin()).toEqual(blackjack);
  },30000);
  it("records authenticated game presence, merges tabs, expires sessions and protects admin history",async()=>{
    await expect(guest.gameActivity({})).rejects.toMatchObject({code:"FORBIDDEN"});
    await expect(guest.gameActivityRounds({id:"1"})).rejects.toMatchObject({code:"FORBIDDEN"});
    await expect(guest.gamePresence({cpToken:invalid,game:"jacare",engaged:true})).rejects.toMatchObject({code:"UNAUTHORIZED"});
    const start=Date.now(),clock=vi.spyOn(Date,"now").mockReturnValue(start);
    try{
      const pulse=(game:"jacare"|"blackjack",engaged=true,cpToken=aToken)=>guest.gamePresence({cpToken,game,engaged});
      await pulse("jacare");
      await pulse("jacare");
      await pulse("blackjack",true,bToken);
      let d=await admin.gameActivity({status:"online"});
      expect(d.totals).toMatchObject({online:2,jacare:1,blackjack:1,day:2});
      expect(d.rows).toHaveLength(2);
      const row=d.rows.find(r=>r.customerId===101)!;
      expect(row).toMatchObject({name:"Cliente Teste A",game:"jacare",startedAt:start,lastSeen:start,activeMs:0,online:true});
      clock.mockReturnValue(start+60_000);
      await pulse("jacare");
      await pulse("jacare");
      d=await admin.gameActivity({customer:"101",game:"jacare",status:"online"});
      expect(d.rows).toHaveLength(1);
      expect(d.rows[0]).toMatchObject({id:row.id,durationMs:60_000,activeMs:60_000,lastActivity:start+60_000});
      clock.mockReturnValue(start+120_000);
      await pulse("jacare",false);
      d=await admin.gameActivity({customer:"Cliente Teste A",game:"jacare"});
      expect(d.rows[0]).toMatchObject({durationMs:120_000,activeMs:60_000,lastActivity:start+60_000});
      const v=await guest.status({cpToken:aToken});
      await guest.spin({cpToken:aToken,sequence:v.sequence,cost:1,terms:quoteRound(v.fund,v.housePercent,1).terms});
      expect(await admin.gameActivityRounds({id:row.id})).toMatchObject({rounds:1});
      clock.mockReturnValue(start+300_000);
      d=await admin.gameActivity({status:"online"});
      expect(d.totals.online).toBe(0);
      await pulse("jacare");
      d=await admin.gameActivity({customer:"101",game:"jacare",status:"all"});
      expect(d.rows).toHaveLength(2);
      expect(d.rows[0]).toMatchObject({online:true,startedAt:start+300_000,activeMs:0});
      expect(d.rows[1]).toMatchObject({id:row.id,online:false,lastSeen:start+120_000});
      expect((await admin.gameActivity({status:"offline",game:"jacare"})).rows).toHaveLength(1);
      await pulse("blackjack");
      expect((await admin.gameActivity({status:"online"})).totals).toMatchObject({online:1,jacare:1,blackjack:1});
    }finally{clock.mockRestore();}
  },30000);

});
