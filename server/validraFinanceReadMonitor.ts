import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { getDb,getSetting } from "./db";
import { isSystemRestoreLocked } from "./backupRestoreService";
import { readValidraFinanceSnapshot,readValidraFinanceMonthly } from "./validraFinanceReadRoute";
import { emptyMonitorState,planFinanceMonitor,type MonitorState,type MonitorExecutionStatus } from "./validraFinanceReadMonitorPlan";
import type { FinanceMonitorView,FinanceMonitorEvent } from "../shared/validraFinanceMonitor";
import { publicSiteUrl } from "../shared/publicLinks";
type DB=NonNullable<Awaited<ReturnType<typeof getDb>>>;
type Row={enabled:number;email_enabled:number;state_json:string|null;lease_token:string|null;lease_until:number;};
const validEmail=(raw:unknown)=>typeof raw==="string"&&raw.length<=320&&/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(raw.trim())?raw.trim():null;
const destination=()=>process.env.VALIDRA_FINANCE_DESTINATION_PIX_KEY?.trim()??"";
export function validFinanceDestinationFormat(value:string){
  // Syntax check only; not bank lookup, ownership or mandate.
  return value.length<=77&&(/^\d{11}$|^\d{14}$|^\+55\d{10,11}$|^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)||Boolean(validEmail(value)));
}
async function database(){const db=await getDb();if(!db)throw Error("finance_monitor_unavailable");return db;}
export async function ensureFinanceMonitorStorage(db:DB){
  await db.execute(sql`CREATE TABLE IF NOT EXISTS validra_finance_monitor_state (
    id INT PRIMARY KEY, enabled TINYINT NOT NULL DEFAULT 1,email_enabled TINYINT NOT NULL DEFAULT 0,
    state_json TEXT, lease_token VARCHAR(36),lease_until BIGINT NOT NULL DEFAULT 0
  ) ENGINE=InnoDB`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS validra_finance_monitor_events (
    id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,kind VARCHAR(24) NOT NULL,message VARCHAR(700) NOT NULL,
    occurred_at VARCHAR(32) NOT NULL,email_state VARCHAR(16) NOT NULL,lease_token VARCHAR(36),lease_until BIGINT NOT NULL DEFAULT 0,
    KEY finance_monitor_events_recent(occurred_at),KEY finance_monitor_events_mail(email_state,occurred_at)
  ) ENGINE=InnoDB`);
  await db.execute(sql`INSERT IGNORE INTO validra_finance_monitor_state (id) VALUES (1)`);
}
function stateOf(row:Row):MonitorState {
  if(!row.state_json)return emptyMonitorState();
  return JSON.parse(row.state_json) as MonitorState;
}
function stamp(ms:number|null){return ms===null?null:new Date(ms).toISOString();}
export async function getFinanceMonitorView():Promise<FinanceMonitorView>{
  if(isSystemRestoreLocked())throw Error("finance_monitor_unavailable");
  const db=await database();await ensureFinanceMonitorStorage(db);
  const [rows]=await db.execute(sql`SELECT * FROM validra_finance_monitor_state WHERE id=1`);
  const row=(rows as unknown as Row[])[0];const state=stateOf(row);
  const [list]=await db.execute(sql`SELECT id,kind,message,occurred_at AS occurredAt,email_state AS emailState FROM validra_finance_monitor_events ORDER BY occurred_at DESC,id DESC LIMIT 30`);
  const key=destination();
  return {enabled:Boolean(row.enabled),emailEnabled:Boolean(row.email_enabled),emailReady:Boolean(process.env.RESEND_API_KEY&&validEmail(await getSetting("email_to"))),
    lastCheckAt:stamp(state.lastCheckAt),lastSuccessfulAt:stamp(state.lastSuccessfulAt),payoutEnabled:false,
    destinationConfigured:Boolean(key),destinationFormatValid:validFinanceDestinationFormat(key),events:list as unknown as FinanceMonitorEvent[]};
}
export async function configureFinanceMonitor(change:{enabled:boolean;emailEnabled:boolean}){
  if(isSystemRestoreLocked())throw Error("finance_monitor_unavailable");
  if(change.enabled&&change.emailEnabled&&(!process.env.RESEND_API_KEY||!validEmail(await getSetting("email_to"))))throw Error("finance_email_unavailable");
  const db=await database();await ensureFinanceMonitorStorage(db);
  await db.transaction(async tx=>{
    await tx.execute(sql`SELECT id FROM validra_finance_monitor_state WHERE id=1 FOR UPDATE`);
    // Invalidates an in-flight read; disabling stops new queued mail.
    await tx.execute(sql`UPDATE validra_finance_monitor_state SET enabled=${Number(change.enabled)},email_enabled=${Number(change.emailEnabled)},lease_token=NULL,lease_until=0 WHERE id=1`);
    if(!change.enabled||!change.emailEnabled)await tx.execute(sql`UPDATE validra_finance_monitor_events SET email_state='cancelled' WHERE email_state='queued'`);
  });
  return getFinanceMonitorView();
}
// Read existing policy metadata only. Do not import the execution worker,
// create execution tables, modify authorization, or call the payout API.
// Missing tables, unknown state and invalid settings are not proof of pause.
export async function readExecutionMonitorStatus(db:DB):Promise<MonitorExecutionStatus|null>{
  try{
    const [policyRows]=await db.execute(sql`SELECT mode,message,generation,revision IS NOT NULL AS configured,amount_cents,fee_cap FROM validra_finance_execution_policy WHERE id=1`);
    const policy=(policyRows as unknown as Array<{mode:string;message:string|null;generation:string|null;configured:number;amount_cents:unknown;fee_cap:unknown}>)[0];
    if(!policy||Number(policy.configured)!==1||!policy.generation||!["off","auto","prepare"].includes(policy.mode))return null;
    const [prefRows]=await db.execute(sql`SELECT generation,amount_mode,threshold_cents FROM validra_finance_execution_preferences WHERE id=1`);
    const pref=(prefRows as unknown as Array<{generation:string;amount_mode:string;threshold_cents:unknown}>)[0];
    if(!pref||policy.mode!=="off"&&pref.generation!==policy.generation||!["fixed","max"].includes(pref.amount_mode))return null;
    const minimum=Number(pref.threshold_cents);
    if(!Number.isSafeInteger(minimum)||minimum<550||minimum>100000)return null;
    const amount=Number(policy.amount_cents),fee=Number(policy.fee_cap);
    if(pref.amount_mode==="fixed"&&(!Number.isSafeInteger(amount)||amount<500||amount>100000||!Number.isSafeInteger(fee)||fee<0||fee>200000||amount+fee>300000))return null;
    // Manual pause changes generation but retains the last configured limits;
    // use those only to describe the alert, never to reauthorize execution.
    return {paused:policy.mode==="off"||policy.message==="reauthorize_required"||process.env.VALIDRA_FINANCE_EXECUTION_ENABLED!=="true",minimumCents:pref.amount_mode==="fixed"?Math.max(minimum,amount+fee):minimum};
  }catch{return null;}
}
export async function pollFinanceMonitor(db:DB, deps={snapshot:readValidraFinanceSnapshot,monthly:readValidraFinanceMonthly,now:Date.now}){
  await ensureFinanceMonitorStorage(db);
  const token=randomUUID(),started=deps.now();
  const acquired=await db.transaction(async tx=>{
    const [rows]=await tx.execute(sql`SELECT * FROM validra_finance_monitor_state WHERE id=1 FOR UPDATE`);
    const row=(rows as unknown as Row[])[0];
    if(!row.enabled||Number(row.lease_until)>started)return false;
    const state=stateOf(row);
    if(state.lastCheckAt!==null&&started-state.lastCheckAt<55_000)return false;
    await tx.execute(sql`UPDATE validra_finance_monitor_state SET lease_token=${token},lease_until=${started+150_000} WHERE id=1`);
    return true;
  });
  if(!acquired)return false;
  try{
    const snapshot=await deps.snapshot();
    const monthly=await deps.monthly(snapshot.balance?.kind==="representative_allowance"?snapshot.balance.since:undefined).catch(()=>null);
    const execution=await readExecutionMonitorStatus(db);
    return await db.transaction(async tx=>{
      const [rows]=await tx.execute(sql`SELECT * FROM validra_finance_monitor_state WHERE id=1 FOR UPDATE`);
      const row=(rows as unknown as Row[])[0];const now=deps.now();
      if(!row.enabled||row.lease_token!==token||Number(row.lease_until)<=now||isSystemRestoreLocked())return false;
      const {state,events}=planFinanceMonitor(stateOf(row),snapshot,monthly,now,execution);
      for(const e of events)await tx.execute(sql`INSERT IGNORE INTO validra_finance_monitor_events (id,kind,message,occurred_at,email_state)
        VALUES(${e.id},${e.kind},${e.message},${e.occurredAt},${e.email&&row.email_enabled?"queued":"off"})`);
      await tx.execute(sql`UPDATE validra_finance_monitor_state SET state_json=${JSON.stringify(state)},lease_token=NULL,lease_until=0 WHERE id=1 AND lease_token=${token}`);
      return true;
    });
  }finally{
    await db.execute(sql`UPDATE validra_finance_monitor_state SET lease_token=NULL,lease_until=0 WHERE id=1 AND lease_token=${token}`);
  }
}
type Mail={to:string;subject:string;text:string;id:string};
async function sendMail(mail:Mail){
  const response=await fetch("https://api.resend.com/emails",{method:"POST",signal:AbortSignal.timeout(20_000),redirect:"error",
    headers:{Authorization:"Bearer "+process.env.RESEND_API_KEY,"Content-Type":"application/json","Idempotency-Key":"validra-finance-"+mail.id},
    body:JSON.stringify({from:process.env.SMTP_FROM||process.env.SMTP_USER||"h2@h2colombiano.com",to:[mail.to],subject:mail.subject,text:mail.text})});
  if(!response.ok)throw Error("finance_email_uncertain");
}
export async function deliverFinanceNotice(db:DB,overrides?:{to:string;send:(mail:Mail)=>Promise<void>;now:()=>number}){
  const now=overrides?.now()??Date.now();
  // Never automatically resend an email that might have been accepted.
  await db.execute(sql`UPDATE validra_finance_monitor_events SET email_state='review',lease_token=NULL,lease_until=0 WHERE email_state='sending' AND lease_until<${now}`);
  const to=validEmail(overrides?.to??await getSetting("email_to"));
  if(!to||(!overrides&&!process.env.RESEND_API_KEY))return false;
  const token=randomUUID();
  const job=await db.transaction(async tx=>{
    const [settings]=await tx.execute(sql`SELECT enabled,email_enabled FROM validra_finance_monitor_state WHERE id=1 FOR UPDATE`);
    const cfg=(settings as unknown as Row[])[0];
    if(!cfg.enabled||!cfg.email_enabled||isSystemRestoreLocked())return null;
    const [rows]=await tx.execute(sql`SELECT id,message FROM validra_finance_monitor_events WHERE email_state='queued' ORDER BY occurred_at,id LIMIT 1 FOR UPDATE`);
    const row=(rows as unknown as {id:string;message:string}[])[0];if(!row)return null;
    await tx.execute(sql`UPDATE validra_finance_monitor_events SET email_state='sending',lease_token=${token},lease_until=${now+90000} WHERE id=${row.id}`);
    return row;
  });
  if(!job)return false;
  let state="accepted";
  try{await (overrides?.send??sendMail)({id:job.id,to,subject:"H2 Finance — aviso financeiro",text:job.message+"\n"+publicSiteUrl("/admin/financeiro")});}
  catch{state="review";}
  await db.execute(sql`UPDATE validra_finance_monitor_events SET email_state=${state},lease_token=NULL,lease_until=0 WHERE id=${job.id} AND lease_token=${token} AND email_state='sending'`);
  return true;
}
export function startValidraFinanceMonitor(){
  let running=false;
  const tick=async()=>{
    if(running||isSystemRestoreLocked())return;running=true;
    try{
      const db=await database();
      await pollFinanceMonitor(db);
      if(!isSystemRestoreLocked())for(let i=0;i<4;i++)if(!await deliverFinanceNotice(db))break;
    }catch{console.warn("[H2 Finance] Monitoramento indisponível; próxima consulta tentará novamente.");}
    finally{running=false;}
  };
  const timer=setInterval(()=>void tick(),60_000);timer.unref();void tick();
}
