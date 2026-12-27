import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from "vitest";
import {createPool,type Pool} from "mysql2/promise";
import {drizzle} from "drizzle-orm/mysql2";
vi.mock("./db",()=>({getDb:vi.fn()}));
vi.mock("./backupRestoreService",()=>({isSystemRestoreLocked:()=>false,isBackupRestoreEnabled:()=>false}));
vi.mock("./validraFinanceReadRoute",()=>({readValidraFinanceSnapshot:vi.fn()}));
import {getDb} from "./db";
import {changeFinanceDestination} from "./validraFinanceDestinationStore";
import {previewCredentials} from "./validraFinanceDestinationPreview";
import {changeFinanceExecution,ensureFinanceExecutionStorage,getFinanceExecutionView,tickFinanceExecution} from "./validraFinanceExecutionStore";
import type {FinanceSnapshot} from "../shared/validraFinanceView";
import type {FinanceDestinationPreview} from "../shared/validraFinanceDestinationPreview";
import {estimatedSweepFee,type Observation} from "./validraFinanceExecution";
const url="mysql://root:destination_fixture_only@127.0.0.1:3306/h2_validra_destination_test";
describe.skipIf(!process.env.VALIDRA_DESTINATION_TEST_DATABASE_URL)("real execution journal in disposable MySQL with fixture transport",()=>{
 let pool:Pool,revision:string,time:number,available:number;
 const snapshot=():FinanceSnapshot=>({mode:"read_only",autoEnabled:false,autoRequested:false,signingSecretConfigured:true,keyFormat:"bearer_key",diagnostics:[],thresholdCents:10000,checkedAt:new Date(time).toISOString(),role:"holder",permissions:{balance:true,payoutRead:true,payoutWrite:true},balance:{kind:"account_balance",availableCents:available,blockedCents:0,reportedAt:new Date(time).toISOString()},balanceIssue:null,history:[],historyIssue:null,moreHistory:false,thresholdReached:true});
 let seq=0;
 function deps(){
  const preview=vi.fn(async(rev:string,_deps:unknown,amount=500,capture?:(data:{providerPreviewId:string;ispb:string;maxSendableCents:number|null;newDestination:boolean;credentialTag:string})=>void)=>{
    const p:FinanceDestinationPreview={revision:rev,recipient:{name:"FIXTURE",documentMasked:"***.123.456-**",institutionName:"BANCO FIXTURE"},ownership:"own",amountCents:amount,feeCents:estimatedSweepFee(amount),totalCents:amount+estimatedSweepFee(amount),withinLimits:true,balanceCoversFee:true,expiresAt:new Date(time+300000).toISOString().replace(".000Z","Z"),payoutEnabled:false};
    capture?.({providerPreviewId:"pvw_"+(++seq).toString(16).padStart(32,"0"),ispb:"12345678",maxSendableCents:100000,newDestination:false,credentialTag:previewCredentials()!.tag});
    return {status:"ready" as const,preview:p};
  });
  const submit=vi.fn(async():Promise<Observation>=>({state:"processing",providerId:"pay_"+"b".repeat(32),endToEndId:null,observedMs:time,createdMs:time,reason:null,retryAfterMs:60000}));
  const observe=vi.fn(async():Promise<Observation>=>({state:"settled",providerId:"pay_"+"b".repeat(32),endToEndId:"E"+"1".repeat(31),observedMs:time,createdMs:time-61000,reason:null,retryAfterMs:60000}));
  return {preview,snapshot:vi.fn(async()=>snapshot()),submit,observe,now:()=>time};
 }
 beforeAll(async()=>{
  if(process.env.NODE_ENV!=="test"||process.env.VALIDRA_DESTINATION_TEST_DATABASE_URL!==url)throw Error("fixture required");
  pool=createPool(url);const db=drizzle(pool);vi.mocked(getDb).mockResolvedValue(db);await ensureFinanceExecutionStorage(db);
 });
 beforeEach(async()=>{
  vi.stubEnv("JWT_SECRET","execution-fixture-only-not-production-secret");vi.stubEnv("VALIDRA_FINANCE_API_KEY","vpk_live_"+"A".repeat(26)+"_"+"B".repeat(52));vi.stubEnv("VALIDRA_FINANCE_SIGNING_SECRET","vps_"+"C".repeat(52));vi.stubEnv("VALIDRA_FINANCE_EXECUTION_ENABLED","true");
  time=Date.parse("2026-12-26T12:00:00Z");seq=0;available=12000;
  await pool.execute("DELETE FROM validra_finance_execution_preferences");
  await pool.execute("UPDATE validra_finance_destination_preview_gate SET next_ms=0 WHERE id=1");
  await pool.execute("DELETE FROM validra_finance_execution_orders");await pool.execute("UPDATE validra_finance_execution_policy SET mode='off',boot=NULL,generation=NULL,armed=0,message=NULL WHERE id=1");
  await pool.execute("UPDATE validra_finance_destination_candidate SET revision=NULL,sealed_candidate=NULL,saved_at=NULL WHERE id=1");
  revision=(await changeFinanceDestination({action:"save",expectedRevision:null,kind:"email",key:"fixture@example.test"})).revision!;
 });
 afterAll(async()=>{vi.unstubAllEnvs();if(pool)await pool.end();});
 it("requires confirmation, reserves before submission, prevents concurrent duplicate, and reconciles only by GET dependency",async()=>{
  const d=deps();
  const prepared=await changeFinanceExecution({action:"prepare",revision,amountCents:500},d);const o=prepared.order!;
  expect(o.state).toBe("prepared");expect(d.submit).not.toHaveBeenCalled();
  await expect(changeFinanceExecution({action:"confirm",id:o.id,confirmationHash:"a".repeat(64),totalCents:o.totalCents,confirmed:true},d)).rejects.toThrow("confirmation_mismatch");
  const confirm={action:"confirm" as const,id:o.id,confirmationHash:o.confirmationHash,totalCents:o.totalCents,confirmed:true as const};
  const both=await Promise.allSettled([changeFinanceExecution(confirm,d),changeFinanceExecution(confirm,d)]);
  expect(both.filter(r=>r.status==="fulfilled")).toHaveLength(1);expect(d.submit).toHaveBeenCalledTimes(1);
  expect((await getFinanceExecutionView(d)).order?.state).toBe("processing");
  time+=61000;await tickFinanceExecution(d);
  const status=await getFinanceExecutionView(d);expect(status.order).toBeNull();expect(status.orders[0].state).toBe("settled");expect(d.observe).toHaveBeenCalledTimes(1);expect(d.submit).toHaveBeenCalledTimes(1);
 });
 it("exposes the existing shared preview wait without calling the institution or submitting",async()=>{
  const d=deps();const next=time+300000;
  await pool.execute("UPDATE validra_finance_destination_preview_gate SET next_ms=? WHERE id=1",[next]);
  expect((await getFinanceExecutionView(d)).nextPrepareAt).toBe(new Date(next).toISOString());
  expect(d.preview).not.toHaveBeenCalled();expect(d.submit).not.toHaveBeenCalled();
  time=next;
  expect((await getFinanceExecutionView(d)).nextPrepareAt).toBeNull();
 });
 it("does not consume a new preview when current scopes or history cannot authorize preparation",async()=>{
  const d=deps();
  d.snapshot.mockResolvedValueOnce({...snapshot(),history:null,historyIssue:"unavailable"});
  await expect(changeFinanceExecution({action:"prepare",revision,amountCents:500},d)).rejects.toThrow("history_pending");
  d.snapshot.mockResolvedValueOnce({...snapshot(),permissions:{balance:true,payoutRead:true,payoutWrite:false}});
  await expect(changeFinanceExecution({action:"prepare",revision,amountCents:500},d)).rejects.toThrow("permissions_or_balance");
  expect(d.preview).not.toHaveBeenCalled();expect(d.submit).not.toHaveBeenCalled();
 });
 it("unknown result fences new orders across connections",async()=>{
  const d=deps();d.submit.mockRejectedValueOnce(Error("timeout"));
  const o=(await changeFinanceExecution({action:"prepare",revision,amountCents:500},d)).order!;
  await changeFinanceExecution({action:"confirm",id:o.id,confirmationHash:o.confirmationHash,totalCents:o.totalCents,confirmed:true},d);
  const other=createPool(url);
  try{vi.mocked(getDb).mockResolvedValue(drizzle(other));expect((await getFinanceExecutionView(d)).order?.state).toBe("review");await expect(changeFinanceExecution({action:"prepare",revision,amountCents:500},d)).rejects.toThrow("busy");expect(d.submit).toHaveBeenCalledTimes(1);}
  finally{vi.mocked(getDb).mockResolvedValue(drizzle(pool));await other.end();}
 });
 it("automates preparation once at the threshold without creating a Pix, and pause stops new preparation",async()=>{
  const d=deps(),o=(await changeFinanceExecution({action:"prepare",revision,amountCents:500},d)).order!;
  await changeFinanceExecution({action:"configure",id:o.id,confirmationHash:o.confirmationHash,totalCents:o.totalCents,confirmed:true,mode:"prepare",dailyCapCents:10000},d);
  await tickFinanceExecution(d);await tickFinanceExecution(d);
  const prepared=await getFinanceExecutionView(d);expect(prepared.order?.state).toBe("prepared");expect(prepared.armed).toBe(false);expect(d.submit).not.toHaveBeenCalled();
  await changeFinanceExecution({action:"pause"},d);await changeFinanceExecution({action:"cancel",id:prepared.order!.id},d);await tickFinanceExecution(d);
  expect((await getFinanceExecutionView(d)).order).toBeNull();expect(d.preview).toHaveBeenCalledTimes(2);expect(d.submit).not.toHaveBeenCalled();
 });
 it("keeps a configured automatic routine armed during the shared preview wait, then submits once when the wait clears",async()=>{
  const d=deps(),o=(await changeFinanceExecution({action:"prepare",revision,amountCents:500},d)).order!;
  await changeFinanceExecution({action:"configure",id:o.id,confirmationHash:o.confirmationHash,totalCents:o.totalCents,confirmed:true,mode:"auto",dailyCapCents:10000},d);
  const waiting={...d,preview:vi.fn(async()=>({status:"unavailable" as const,code:"wait",retryAt:new Date(time+300000).toISOString(),payoutEnabled:false as const}))};
  await tickFinanceExecution(waiting);
  const status=await getFinanceExecutionView(d);
  expect(status.mode).toBe("auto");expect(status.armed).toBe(true);expect(status.order).toBeNull();expect(d.submit).not.toHaveBeenCalled();
  time+=300000;
  await tickFinanceExecution(d);await tickFinanceExecution(d);
  expect((await getFinanceExecutionView(d)).order?.state).toBe("processing");expect(d.submit).toHaveBeenCalledTimes(1);
 });
 it("sweeps the maximum only after explicit authorization and editable minimum, without duplicate submission",async()=>{
  available=1400;
  const d=deps(),o=(await changeFinanceExecution({action:"prepare",revision,amountCents:500},d)).order!;
  const view=await changeFinanceExecution({action:"configure",id:o.id,confirmationHash:o.confirmationHash,totalCents:o.totalCents,confirmed:true,mode:"auto",dailyCapCents:100000,amountMode:"max",thresholdCents:1500},d);
  expect(view).toMatchObject({mode:"auto",amountMode:"max",thresholdCents:1500,amountCents:null});
  expect(d.submit).not.toHaveBeenCalled();await tickFinanceExecution(d);expect(d.preview).toHaveBeenCalledTimes(1);
  available=2014;
  await Promise.all([tickFinanceExecution(d),tickFinanceExecution(d)]);
  expect((await getFinanceExecutionView(d)).order).toMatchObject({state:"processing",amountCents:1955,feeCents:59,totalCents:2014});
  expect(d.submit).toHaveBeenCalledTimes(1);
 });
 it("does not rearm a capped maximum sweep on a stale settlement balance",async()=>{
  available=80000;
  const d=deps(),o=(await changeFinanceExecution({action:"prepare",revision,amountCents:500},d)).order!;
  await changeFinanceExecution({action:"configure",id:o.id,confirmationHash:o.confirmationHash,totalCents:o.totalCents,confirmed:true,mode:"auto",dailyCapCents:10000,amountMode:"max",thresholdCents:1500},d);
  await tickFinanceExecution(d);
  expect((await getFinanceExecutionView(d)).order?.totalCents).toBe(10000);
  const submitted=time;
  time+=86400000;
  d.observe.mockResolvedValueOnce({state:"settled",providerId:"pay_"+"b".repeat(32),endToEndId:"E"+"1".repeat(31),observedMs:time,createdMs:submitted,reason:null,retryAfterMs:60000});
  await tickFinanceExecution(d);
  expect(d.submit).toHaveBeenCalledTimes(1);
  expect((await getFinanceExecutionView(d)).armed).toBe(false);
  time+=61000;
  available=70000;
  d.submit.mockResolvedValueOnce({state:"processing",providerId:"pay_"+"c".repeat(32),endToEndId:null,observedMs:time,createdMs:time,reason:null,retryAfterMs:60000});
  await tickFinanceExecution(d);
  expect(d.submit).toHaveBeenCalledTimes(2);
  expect((await getFinanceExecutionView(d)).order?.totalCents).toBe(10000);
 });
 it("edits reconciled maximum-sweep limits at zero availability without preview, submission or reset of daily usage",async()=>{
  available=2014;
  const d=deps(),o=(await changeFinanceExecution({action:"prepare",revision,amountCents:500},d)).order!;
  await changeFinanceExecution({action:"configure",id:o.id,confirmationHash:o.confirmationHash,totalCents:o.totalCents,confirmed:true,mode:"auto",dailyCapCents:2000,amountMode:"max",thresholdCents:1500},d);
  const before=await getFinanceExecutionView(d);expect(before.editableLimits).toBeNull();
  await tickFinanceExecution(d);
  expect((await getFinanceExecutionView(d)).editableLimits).toBeNull();
  time+=61000;available=14;
  await tickFinanceExecution(d);
  const settled=await getFinanceExecutionView(d),limits=settled.editableLimits!;
  expect(settled.orders.some(r=>r.id===limits?.settledOrderId&&r.state==="settled")).toBe(true);expect(limits).toMatchObject({thresholdCents:1500,dailyCapCents:2000,needsReauthorization:false});
  const counts=[d.snapshot.mock.calls.length,d.preview.mock.calls.length,d.submit.mock.calls.length];
  const action={action:"adjust_limits" as const,generation:limits.generation,settledOrderId:limits.settledOrderId,thresholdCents:10000,dailyCapCents:20000,confirmed:true as const};
  const updated=await changeFinanceExecution(action,d);
  expect(updated).toMatchObject({mode:"auto",thresholdCents:10000,dailyCapCents:20000,amountMode:"max",armed:settled.armed});
  expect([d.snapshot.mock.calls.length,d.preview.mock.calls.length,d.submit.mock.calls.length]).toEqual(counts);
  await expect(changeFinanceExecution(action,d)).rejects.toThrow("policy_changed");
  const [usage]=await pool.execute("SELECT SUM(total_cents) AS total FROM validra_finance_execution_orders WHERE submitted_ms IS NOT NULL");
  expect(Number((usage as {total:unknown}[])[0].total)).toBe(2000);
  // A new process must not execute until explicit reauthorization.
  await pool.execute("UPDATE validra_finance_execution_policy SET boot='00000000-0000-4000-8000-000000000001' WHERE id=1");
  time+=61000;
  await tickFinanceExecution(d);
  const restarted=await getFinanceExecutionView(d);
  expect(restarted.mode).toBe("off");expect(restarted.editableLimits?.needsReauthorization).toBe(true);
  const proof=restarted.editableLimits!;
  const restartCounts=[d.snapshot.mock.calls.length,d.preview.mock.calls.length,d.submit.mock.calls.length];
  const reauthorized=await changeFinanceExecution({...action,generation:proof.generation,settledOrderId:proof.settledOrderId},d);
  expect(reauthorized).toMatchObject({mode:"auto",thresholdCents:10000,dailyCapCents:20000,armed:false});
  expect([d.snapshot.mock.calls.length,d.preview.mock.calls.length,d.submit.mock.calls.length]).toEqual(restartCounts);
  await changeFinanceExecution({action:"pause"},d);
  expect((await getFinanceExecutionView(d)).editableLimits).toBeNull();
  await expect(changeFinanceExecution({...action,generation:reauthorized.editableLimits!.generation},d)).rejects.toThrow("policy_changed");
  expect(d.submit).toHaveBeenCalledTimes(1);
 });
 it("splits a maximum sweep at R$1000 per Pix, stops at R$3000 daily including fees, and never overlaps or retries an order",async()=>{
  available=400000;
  const d=deps(),initial=(await changeFinanceExecution({action:"prepare",revision,amountCents:500},d)).order!;
  const action={action:"configure" as const,id:initial.id,confirmationHash:initial.confirmationHash,totalCents:initial.totalCents,confirmed:true as const,mode:"auto" as const,amountMode:"max" as const,thresholdCents:5000,dailyCapCents:300000};
  await expect(changeFinanceExecution({...action,dailyCapCents:300001},d)).rejects.toThrow("daily_cap");
  await changeFinanceExecution(action,d);
  const amounts=[100000,100000,91262],totals=[103000,103000,94000];
  for(let i=0;i<amounts.length;i++){
    const created=time,providerId="pay_"+String(i+1).repeat(32),endToEndId="E"+String(i+1).repeat(31);
    d.submit.mockResolvedValueOnce({state:"processing",providerId,endToEndId:null,observedMs:time,createdMs:created,reason:null,retryAfterMs:60000});
    await Promise.all([tickFinanceExecution(d),tickFinanceExecution(d)]);
    expect(d.submit).toHaveBeenCalledTimes(i+1);
    expect((await getFinanceExecutionView(d)).order).toMatchObject({amountCents:amounts[i],totalCents:totals[i],state:"processing"});
    await tickFinanceExecution(d);expect(d.submit).toHaveBeenCalledTimes(i+1);
    time+=61000;available-=totals[i];
    d.observe.mockResolvedValueOnce({state:"settled",providerId,endToEndId,observedMs:time,createdMs:created,reason:null,retryAfterMs:60000});
    await tickFinanceExecution(d);expect(d.submit).toHaveBeenCalledTimes(i+1);
    expect((await getFinanceExecutionView(d)).order).toBeNull();
    time+=300000;
  }
  await tickFinanceExecution(d);expect(d.submit).toHaveBeenCalledTimes(3);
  const end=await getFinanceExecutionView(d);
  expect(end.orders.filter(r=>r.state==="settled").reduce((sum,r)=>sum+r.totalCents,0)).toBe(300000);
  const limits=end.editableLimits!;
  expect(limits.dailyCapCents).toBe(300000);
  await expect(changeFinanceExecution({action:"adjust_limits",generation:limits.generation,settledOrderId:limits.settledOrderId,thresholdCents:5000,dailyCapCents:300001,confirmed:true},d)).rejects.toThrow("invalid_preview");
  expect(d.submit).toHaveBeenCalledTimes(3);
 });
 it("waits for a fixed Pix plus its fee rather than pausing when the configured minimum is reached",async()=>{
  const d=deps(),o=(await changeFinanceExecution({action:"prepare",revision,amountCents:10000},d)).order!;
  const view=await changeFinanceExecution({action:"configure",id:o.id,confirmationHash:o.confirmationHash,totalCents:o.totalCents,confirmed:true,mode:"auto",dailyCapCents:20000,amountMode:"fixed",thresholdCents:1500},d);
  expect(view.thresholdCents).toBe(10300);
  available=10000;await tickFinanceExecution(d);expect(d.submit).not.toHaveBeenCalled();
  available=10300;await tickFinanceExecution(d);expect(d.submit).toHaveBeenCalledTimes(1);
 });
 it("automates only the explicitly authorized known-destination order with durable one-shot threshold",async()=>{
  const d=deps(),o=(await changeFinanceExecution({action:"prepare",revision,amountCents:500},d)).order!;
  await changeFinanceExecution({action:"configure",id:o.id,confirmationHash:o.confirmationHash,totalCents:o.totalCents,confirmed:true,mode:"auto",dailyCapCents:10000},d);
  await Promise.all([tickFinanceExecution(d),tickFinanceExecution(d)]);
  expect((await getFinanceExecutionView(d)).order?.state).toBe("processing");expect(d.submit).toHaveBeenCalledTimes(1);
 });
});
