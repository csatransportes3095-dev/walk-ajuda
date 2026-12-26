import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from "vitest";
import {createPool,type Pool} from "mysql2/promise";
import {drizzle} from "drizzle-orm/mysql2";
vi.mock("./db",()=>({getDb:vi.fn()}));
vi.mock("./backupRestoreService",()=>({isSystemRestoreLocked:vi.fn(()=>false)}));
import {getDb} from "./db";
import {isSystemRestoreLocked} from "./backupRestoreService";
import {ensureDestinationStorage,changeFinanceDestination} from "./validraFinanceDestinationStore";
import {ensurePreviewGate,validateFinanceDestination} from "./validraFinanceDestinationPreviewStore";
const url="mysql://root:destination_fixture_only@127.0.0.1:3306/h2_validra_destination_test";
const origin=Date.parse("2026-12-24T12:00:00Z");
const body=(time:number)=>({id:"pvw_"+"1".repeat(32),status:"ready",recipient:{name:"RECEBEDOR FICTICIO",document_masked:"***.123.456-**",institution_name:"BANCO FICTICIO",ispb:"12345678"},ownership:"own",new_destination:false,amount:"5.00",fee:"0.50",total:"5.50",checks:{within_limits:true,balance_covers_fee:null,max_sendable:null},expires_at:new Date(time+600000).toISOString().replace(".000Z","Z")});
describe.skipIf(!process.env.VALIDRA_DESTINATION_TEST_DATABASE_URL)("Preview persistent safety gate in isolated MySQL",()=>{
 let pool:Pool;let time:number;let revision:string;
 beforeAll(async()=>{
  if(process.env.NODE_ENV!=="test"||process.env.VALIDRA_DESTINATION_TEST_DATABASE_URL!==url)throw Error("Isolated fixture required");
  pool=createPool(url);const db=drizzle(pool);vi.mocked(getDb).mockResolvedValue(db);
  await ensureDestinationStorage(db);await ensurePreviewGate(db);
 });
 beforeEach(async()=>{
  vi.stubEnv("JWT_SECRET","preview-fixture-only-not-production-secret");
  vi.stubEnv("VALIDRA_FINANCE_API_KEY","vpk_live_"+"A".repeat(26)+"_"+"B".repeat(52));
  vi.stubEnv("VALIDRA_FINANCE_SIGNING_SECRET","vps_"+"C".repeat(52));
  vi.mocked(isSystemRestoreLocked).mockReturnValue(false);
  time=origin;
  await pool.execute("UPDATE validra_finance_destination_candidate SET revision=NULL,sealed_candidate=NULL,saved_at=NULL WHERE id=1");
  await pool.execute("UPDATE validra_finance_destination_preview_gate SET revision=NULL,credential_tag=NULL,operation_id=NULL,attempt_id=NULL,started_ms=0,next_ms=0,retry_same=0 WHERE id=1");
  revision=(await changeFinanceDestination({action:"save",expectedRevision:null,kind:"email",key:"fixture@example.test"})).revision!;
 });
 afterAll(async()=>{vi.unstubAllEnvs();if(pool)await pool.end();});
 it("allows only one concurrent preview and maintains wait after reopening",async()=>{
  const transport=vi.fn<typeof fetch>().mockImplementation(async()=>new Response(JSON.stringify(body(time)),{status:201}));
  const deps={transport,now:()=>time};
  const results=await Promise.all([validateFinanceDestination(revision,deps),validateFinanceDestination(revision,deps)]);
  expect(results.filter(r=>r.status==="ready")).toHaveLength(1);
  expect(transport).toHaveBeenCalledTimes(1);
  const other=createPool(url);
  try{vi.mocked(getDb).mockResolvedValue(drizzle(other));expect(await validateFinanceDestination(revision,deps)).toMatchObject({status:"unavailable",code:"wait"});}
  finally{vi.mocked(getDb).mockResolvedValue(drizzle(pool));await other.end();}
  expect(transport).toHaveBeenCalledTimes(1);
 });
 it("reuses idempotency key and body after uncertain response with provider wait",async()=>{
  const transport=vi.fn<typeof fetch>().mockImplementationOnce(async()=>new Response(JSON.stringify({code:"preview_pending"}),{status:503,headers:{"Retry-After":"600"}})).mockImplementation(async()=>new Response(JSON.stringify(body(time)),{status:201}));
  const deps={transport,now:()=>time};
  expect(await validateFinanceDestination(revision,deps)).toMatchObject({status:"unavailable",code:"preview_pending"});
  time+=300000;expect(await validateFinanceDestination(revision,deps)).toMatchObject({code:"wait"});
  time+=300000;expect(await validateFinanceDestination(revision,deps)).toMatchObject({status:"ready"});
  const a=transport.mock.calls[0][1],b=transport.mock.calls[1][1];
  expect(a?.body).toBe(b?.body);expect(new Headers(a?.headers).get("Idempotency-Key")).toBe(new Headers(b?.headers).get("Idempotency-Key"));
 });
 it("preserves rate control and never reuses an uncertain preview key for another amount",async()=>{
  const transport=vi.fn<typeof fetch>().mockImplementationOnce(async()=>new Response(JSON.stringify({code:"preview_pending"}),{status:503})).mockImplementation(async()=>new Response(JSON.stringify({...body(time),amount:"19.55",fee:"0.59",total:"20.14"}),{status:201}));
  const deps={transport,now:()=>time};
  expect(await validateFinanceDestination(revision,deps,500)).toMatchObject({code:"preview_pending"});
  expect(await validateFinanceDestination(revision,deps,1955)).toMatchObject({code:"wait"});
  time+=300000;
  expect(await validateFinanceDestination(revision,deps,1955)).toMatchObject({status:"ready",preview:{amountCents:1955}});
  const a=transport.mock.calls[0][1],b=transport.mock.calls[1][1];
  expect(new Headers(a?.headers).get("Idempotency-Key")).not.toBe(new Headers(b?.headers).get("Idempotency-Key"));
  expect(b?.body).toBe('{"pix_key":"fixture@example.test","amount":"19.55"}');
 });
 it("discards in-flight response after replacement and blocks stale revision",async()=>{
  let release!:()=>void,entered!:()=>void;
  const gate=new Promise<void>(r=>release=r),started=new Promise<void>(r=>entered=r);
  const transport=vi.fn<typeof fetch>().mockImplementation(async()=>{entered();await gate;return new Response(JSON.stringify(body(time)),{status:201});});
  const deps={transport,now:()=>time};
  const pending=validateFinanceDestination(revision,deps);await started;
  const next=await changeFinanceDestination({action:"save",expectedRevision:revision,kind:"email",key:"changed@example.test"});release();
  expect(await pending).toMatchObject({status:"unavailable",code:"destination_changed"});
  expect(await validateFinanceDestination(revision,deps)).toMatchObject({code:"destination_changed"});
  expect(await validateFinanceDestination(next.revision!,deps)).toMatchObject({code:"wait"});
  expect(transport).toHaveBeenCalledTimes(1);
 });
 it("does not contact provider when missing credentials or restore locked",async()=>{
  const transport=vi.fn<typeof fetch>();
  const deps={transport,now:()=>time};
  vi.stubEnv("VALIDRA_FINANCE_SIGNING_SECRET","");
  expect(await validateFinanceDestination(revision,deps)).toMatchObject({code:"not_configured"});
  vi.mocked(isSystemRestoreLocked).mockReturnValue(true);
  expect(await validateFinanceDestination(revision,deps)).toMatchObject({code:"unavailable"});
  expect(transport).not.toHaveBeenCalled();
 });
});
