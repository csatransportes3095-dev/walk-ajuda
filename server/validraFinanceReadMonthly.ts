import { z } from "zod";
import { financeLocalDay } from "../shared/validraFinanceMonitor";
import { estimateValidraReceipt } from "../shared/validraFinanceView";
import { validraFinanceMonth, type MonthlyRevenue } from "../shared/validraFinanceMonthly";

// Separate, read-only listing using the existing receiving credential. No
// charge creation, secret rotation, balance calculation, or payout operation.
const API = "https://app.validrapay.com/v1/charges";
const DAY = 86400_000;
const CACHE_MS = 300_000;
const MAX_PAGES = 24;
const MAX_DURATION_MS = 25_000;
const money = z.string().regex(/^\d{1,12}\.\d{2}$/).transform(s=>Number(s.replace(".","")));
const instant = z.string().refine(s=>/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(s)&&Number.isFinite(Date.parse(s)));
const pageSchema = z.object({
  items:z.array(z.object({
    id:z.string().regex(/^chg_[0-9a-f]{32}$/),
    status:z.string(), created_at:instant,
    amount:money, paid_at:instant.nullable(),
    payment:z.object({end_to_end_id:z.string().min(1).max(128),amount:money,paid_at:instant}).nullable(),
  })).max(100),
  next_cursor:z.string().min(1).max(8192).nullable(),
});
type Issue = NonNullable<MonthlyRevenue["issue"]>;
class MonthlyReadError extends Error {
  constructor(readonly issue:Issue,readonly waitMs=0){super(issue);}
}
function secondsIso(ms:number){return new Date(Math.floor(ms/1000)*1000).toISOString().replace(".000Z","Z");}
function coverageStart(since: string | undefined, previousStart:number, now:number) {
  if (!since || !/^\d{4}-\d{2}-\d{2}$/.test(since)) return previousStart;
  const ms=Date.parse(since+"T03:00:00Z");
  if(!Number.isFinite(ms)||ms>now||new Date(ms).toISOString().slice(0,10)!==since)return previousStart;
  // Include at least the previous month, and earlier representative coverage
  // when known, to count earlier-created charges confirmed in this month.
  return Math.min(ms,previousStart);
}
export function createMonthlyRevenueReader(env:NodeJS.ProcessEnv=process.env,transport:typeof fetch=fetch,now:()=>number=Date.now){
  let config:string|undefined;
  let cached:MonthlyRevenue|null=null;
  let expires=0;
  let pending:Promise<MonthlyRevenue>|null=null;
  let generation=0;
  async function load(key:string|undefined,since:string|undefined,started:number):Promise<{result:MonthlyRevenue;wait:number}>{
    const m=validraFinanceMonth(started);
    const result:MonthlyRevenue={monthKey:m.monthKey,fromDate:m.fromDate,toDate:m.toDate,coverageFrom:null,
      checkedAt:new Date(started).toISOString(),grossCents:null,estimatedReceiptFeesCents:null,estimatedReceiptNetCents:null,paymentCount:null,issue:null};
    let wait=CACHE_MS;
    try{
      if(!key||!/^vpk_live_[A-Za-z0-9]{26}_[A-Z2-7]{52}$/.test(key))throw new MonthlyReadError("not_configured");
      const start=coverageStart(since,m.previousStart,started);
      result.coverageFrom=new Date(start-3*3600_000).toISOString().slice(0,10);
      const end=Math.min(m.end,Math.floor(started/1000)*1000);
      // API dates are created_at, not paid_at. Query bounded windows, then
      // use the confirmed payment's charge paid_at in the Brasília month.
      // Never present partial pagination as a complete monetary total.
      const seen=new Map<string,{amount:number;paidAt:string;paymentId:string}>();
      let calls=0, gross=0, fees=0, dailyGross=0, dailyCount=0;
      const day=financeLocalDay(started);
      const paymentIds=new Set<string>();
      for(let from=start;from<end;){
        const to=Math.min(end,from+30*DAY);
        const params=new URLSearchParams([["created_from",secondsIso(from)],["created_to",secondsIso(to)],
          ["status","paid"],["status","partially_refunded"],["status","refunded"],["limit","100"]]);
        const cursors=new Set<string>();
        for(;;){
          if(++calls>MAX_PAGES||now()-started>=MAX_DURATION_MS)throw new MonthlyReadError("incomplete");
          const response=await transport(API+"?"+params.toString(),{method:"GET",headers:{Authorization:"Bearer "+key,Accept:"application/json"},cache:"no-store",redirect:"error",
            signal:AbortSignal.timeout(Math.max(1,Math.min(8000,MAX_DURATION_MS-(now()-started))))});
          if(response.status===401||response.status===403)throw new MonthlyReadError("unauthorized");
          if(response.status===429||response.status===503){
            const retry=response.headers.get("Retry-After");
            const delay=retry&&/^\d+$/.test(retry)?Number(retry)*1000:retry?Date.parse(retry)-now():0;
            throw new MonthlyReadError(response.status===429?"rate_limited":"unavailable",Number.isFinite(delay)?Math.max(0,delay):0);
          }
          if(!response.ok)throw new MonthlyReadError("unavailable");
          const parsed=pageSchema.safeParse(await response.json());
          if(!parsed.success)throw new MonthlyReadError("incomplete");
          for(const c of parsed.data.items){
            if(!["paid","partially_refunded","refunded"].includes(c.status))throw new MonthlyReadError("incomplete");
            if(!c.payment||!c.paid_at||c.payment.amount!==c.amount||c.payment.amount<=0)throw new MonthlyReadError("incomplete");
            const paid=Date.parse(c.paid_at);
            if(paid<m.start||paid>=m.end||paid>started)continue;
            const existing=seen.get(c.id);
            if(existing){
              if(existing.amount!==c.payment.amount||existing.paidAt!==c.paid_at||existing.paymentId!==c.payment.end_to_end_id)throw new MonthlyReadError("incomplete");
              continue;
            }
            if(paymentIds.has(c.payment.end_to_end_id))throw new MonthlyReadError("incomplete");
            const estimate=estimateValidraReceipt(c.payment.amount);
            if(!estimate)throw new MonthlyReadError("incomplete");
            paymentIds.add(c.payment.end_to_end_id);
            seen.set(c.id,{amount:c.payment.amount,paidAt:c.paid_at,paymentId:c.payment.end_to_end_id});
            gross+=c.payment.amount;
            if(financeLocalDay(paid)===day){dailyGross+=c.payment.amount;dailyCount++;}
            fees+=estimate.feeCents;
            if(!Number.isSafeInteger(gross)||!Number.isSafeInteger(fees))throw new MonthlyReadError("incomplete");
          }
          const cursor=parsed.data.next_cursor;
          if(cursor===null)break;
          if(cursors.has(cursor))throw new MonthlyReadError("incomplete");
          cursors.add(cursor);params.set("cursor",cursor);
        }
        from=to;
      }
      // If midnight occurred mid-read, do not return a previous month.
      if(validraFinanceMonth(now()).monthKey!==m.monthKey)throw new MonthlyReadError("incomplete");
      result.grossCents=gross;result.paymentCount=seen.size;
      result.daily={date:day,grossCents:dailyGross,paymentCount:dailyCount};
      result.estimatedReceiptFeesCents=fees;result.estimatedReceiptNetCents=gross-fees;
    }catch(error){
      result.issue=error instanceof MonthlyReadError?error.issue:"unavailable";
      if(error instanceof MonthlyReadError)wait=Math.max(wait,error.waitMs);
    }
    result.checkedAt=new Date(now()).toISOString();
    return {result,wait};
  }
  return async function monthly(since?:string){
    const started=now(),key=env.VALIDRA_API_KEY;
    const configKey=JSON.stringify([key,since,financeLocalDay(started)]);
    if(config!==configKey){config=configKey;generation++;cached=null;expires=0;pending=null;}
    if(cached&&started<expires)return cached;
    if(pending)return pending;
    const g=generation;
    const task=load(key,since,started).then(({result,wait})=>{if(g===generation){cached=result;expires=now()+wait;}return result;})
      .finally(()=>{if(g===generation)pending=null;});
    pending=task;return task;
  };
}
