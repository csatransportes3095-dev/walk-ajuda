import { sql, type SQL } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { getDb } from "./db";

// Separate, read-only-to-game telemetry: no balance, odds, or round transaction depends on it.
export const gameActivityGame=z.enum(["jacare","blackjack"]);
type Game=z.infer<typeof gameActivityGame>;
const MIN_WRITE_MS=45_000, SAMPLE_MS=60_000, DAY_MS=86_400_000;
const intEnv=(key:string,fallback:number,min:number,max:number)=>{
  const n=Number(process.env[key]);return Number.isInteger(n)&&n>=min&&n<=max?n:fallback;
};
const timeoutMs=()=>intEnv("GAME_ACTIVITY_TIMEOUT_SECONDS",150,120,300)*1000;
const retentionDays=()=>intEnv("GAME_ACTIVITY_RETENTION_DAYS",30,30,90);
let schemaReady:Promise<void>|undefined;
let lastCleanup=0;
async function storage(){
  const db=await getDb();
  if(!db)throw new TRPCError({code:"SERVICE_UNAVAILABLE"});
  if(!schemaReady){
    schemaReady=db.execute(sql`CREATE TABLE IF NOT EXISTS game_activity_sessions_v1(
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      customer_id INT NOT NULL,
      game VARCHAR(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
      open_slot TINYINT UNSIGNED NULL,
      started_at_ms BIGINT UNSIGNED NOT NULL,
      last_seen_ms BIGINT UNSIGNED NOT NULL,
      last_activity_ms BIGINT UNSIGNED NOT NULL DEFAULT 0,
      active_ms BIGINT UNSIGNED NOT NULL DEFAULT 0,
      UNIQUE KEY one_current_session(customer_id,game,open_slot),
      KEY recent_activity(last_seen_ms,id),
      KEY activity_customer(customer_id,last_seen_ms),
      KEY activity_starts(started_at_ms)
    ) ENGINE=InnoDB`).then(()=>undefined).catch(e=>{schemaReady=undefined;throw e;});
  }
  await schemaReady;
  return db;
}
type PresenceRow={id:string;customer_id:number|string;game:Game;started_at_ms:number|string;last_seen_ms:number|string;last_activity_ms:number|string;active_ms:number|string;name?:string|null;customer_number?:number|string|null};
const fields=sql`CAST(s.id AS CHAR) AS id,s.customer_id,s.game,s.started_at_ms,s.last_seen_ms,s.last_activity_ms,s.active_ms`;
function view(r:PresenceRow,now:number,ttl:number){
  const startedAt=Number(r.started_at_ms),lastSeen=Number(r.last_seen_ms),lastActivity=Number(r.last_activity_ms);
  return {id:String(r.id),customerId:Number(r.customer_id),name:r.name??null,customerNumber:r.customer_number==null?null:Number(r.customer_number),
    game:r.game,startedAt,lastSeen,lastActivity:lastActivity||null,online:lastSeen>=now-ttl,
    engaged:lastActivity>0&&lastActivity>=now-ttl&&lastSeen>=now-ttl,
    durationMs:Math.max(0,lastSeen-startedAt),activeMs:Math.max(0,Number(r.active_ms))};
}
export async function recordGameActivity(customerId:number,game:Game,engaged:boolean){
  const db=await storage(),now=Date.now(),ttl=timeoutMs();
  await db.transaction(async tx=>{
    const [rows]=await tx.execute(sql`SELECT ${fields} FROM game_activity_sessions_v1 s WHERE s.customer_id=${customerId} AND s.game=${game} AND s.open_slot=1 FOR UPDATE`);
    const row=(rows as unknown as PresenceRow[])[0];
    if(row){
      const gap=now-Number(row.last_seen_ms);
      if(gap<MIN_WRITE_MS)return;
      if(gap<=ttl){
        // Only credit a bounded sampling window with reported interaction. Never trust client timestamps.
        await tx.execute(sql`UPDATE game_activity_sessions_v1 SET last_seen_ms=${now},
          last_activity_ms=IF(${engaged},${now},last_activity_ms),
          active_ms=active_ms+${engaged?Math.min(gap,SAMPLE_MS):0}
          WHERE id=${row.id}`);
        return;
      }
      await tx.execute(sql`UPDATE game_activity_sessions_v1 SET open_slot=NULL WHERE id=${row.id}`);
    }
    // Unique current slot merges multiple tabs/devices for the same customer and game.
    // Concurrent first pulses can collide safely without creating duplicate sessions.
    await tx.execute(sql`INSERT IGNORE INTO game_activity_sessions_v1(customer_id,game,open_slot,started_at_ms,last_seen_ms,last_activity_ms)
      VALUES(${customerId},${game},1,${now},${now},${engaged?now:0})`);
  },{isolationLevel:"read committed"});
  // Opportunistic bounded pruning, no scheduled worker or per-pulse table scan.
  if(now-lastCleanup>=3_600_000){
    lastCleanup=now;
    try{await db.execute(sql`DELETE FROM game_activity_sessions_v1 WHERE last_seen_ms<${now-retentionDays()*DAY_MS} ORDER BY last_seen_ms LIMIT 500`);}
    catch{/* A failed cleanup must not prevent recording future presence. */}
  }
  return {ok:true as const};
}
export const gameActivityFilter=z.object({
  game:gameActivityGame.optional(),
  status:z.enum(["online","offline","all"]).default("all"),
  days:z.union([z.literal(1),z.literal(7),z.literal(30)]).default(7),
  customer:z.string().trim().max(80).refine(v=>!v||/^\d+$/.test(v)||v.length>=3,"Informe pelo menos três letras ou o ID do cliente.").optional(),
  page:z.number().int().min(0).max(100).default(0),
});
export async function gameActivityOverview(input:z.infer<typeof gameActivityFilter>){
  const db=await storage(),now=Date.now(),ttl=timeoutMs(),onlineSince=now-ttl,cutoff=now-retentionDays()*DAY_MS;
  const conditions:SQL[]=[sql`s.last_seen_ms>=${Math.max(cutoff,now-input.days*DAY_MS)}`];
  if(input.game)conditions.push(sql`s.game=${input.game}`);
  if(input.status==="online")conditions.push(sql`s.last_seen_ms>=${onlineSince}`);
  if(input.status==="offline")conditions.push(sql`s.last_seen_ms<${onlineSince}`);
  if(input.customer){
    if(/^\d+$/.test(input.customer)){
      const id=Number(input.customer);
      if(!Number.isSafeInteger(id)||id>2147483647)throw new TRPCError({code:"BAD_REQUEST",message:"ID inválido."});
      conditions.push(sql`(s.customer_id=${id} OR c.customerNumber=${id})`);
    }else conditions.push(sql`LOCATE(${input.customer},c.name)>0`);
  }
  const where=sql.join(conditions,sql` AND `);
  // Global summary counts unique recent customers, not open tabs; period totals count sessions.
  const [[summary],[rows]]=await Promise.all([
    db.execute(sql`SELECT
      COUNT(DISTINCT CASE WHEN last_seen_ms>=${onlineSince} THEN customer_id END) AS online,
      COUNT(DISTINCT CASE WHEN last_seen_ms>=${onlineSince} AND game='jacare' THEN customer_id END) AS jacare,
      COUNT(DISTINCT CASE WHEN last_seen_ms>=${onlineSince} AND game='blackjack' THEN customer_id END) AS blackjack,
      COALESCE(SUM(started_at_ms>=${now-DAY_MS}),0) AS day,
      COALESCE(SUM(started_at_ms>=${now-7*DAY_MS}),0) AS week,
      COALESCE(SUM(started_at_ms>=${now-30*DAY_MS}),0) AS month
      FROM game_activity_sessions_v1 WHERE last_seen_ms>=${cutoff}`),
    db.execute(sql`SELECT ${fields},c.name,c.customerNumber AS customer_number
      FROM game_activity_sessions_v1 s LEFT JOIN customers c ON c.id=s.customer_id AND c.deletedAt IS NULL AND COALESCE(c.blocked,0)=0
      WHERE ${where} ORDER BY s.last_seen_ms DESC,s.id DESC LIMIT 26 OFFSET ${input.page*25}`)
  ]);
  const raw=(summary as unknown as Record<string,number|string>[])[0]??{};
  const totals={online:Number(raw.online??0),jacare:Number(raw.jacare??0),blackjack:Number(raw.blackjack??0),day:Number(raw.day??0),week:Number(raw.week??0),month:Number(raw.month??0)};
  const list=rows as unknown as PresenceRow[];
  return {now,timeoutMs:ttl,retentionDays:retentionDays(),totals,rows:list.slice(0,25).map(r=>view(r,now,ttl)),hasMore:list.length>25&&input.page<100};
}
export const gameActivityDetailInput=z.object({id:z.string().regex(/^[1-9][0-9]{0,19}$/)});
export async function gameActivityRounds(id:string){
  const db=await storage(),now=Date.now();
  const [rows]=await db.execute(sql`SELECT ${fields} FROM game_activity_sessions_v1 s WHERE s.id=${id} AND s.last_seen_ms>=${now-retentionDays()*DAY_MS}`);
  const row=(rows as unknown as PresenceRow[])[0];
  if(!row)throw new TRPCError({code:"NOT_FOUND",message:"Sessão não encontrada."});
  const start=Number(row.started_at_ms),end=Math.min(now,Number(row.last_seen_ms)+SAMPLE_MS);
  // On demand only: use authoritative settled receipts; no per-round telemetry writes.
  const [counts]=await db.execute(row.game==="jacare"?
    sql`SELECT COUNT(*) AS rounds FROM jacare_demo_round_audit_v1 WHERE customer_id=${row.customer_id} AND created_at_ms>=${start} AND created_at_ms<=${end}`:
    sql`SELECT COUNT(*) AS rounds FROM jacare_blackjack_ledger_v1 WHERE customer_id=${row.customer_id} AND settled_at>=FROM_UNIXTIME(${start}/1000) AND settled_at<=FROM_UNIXTIME(${end}/1000)`);
  return {rounds:Number((counts as unknown as {rounds:number|string}[])[0]?.rounds??0),start,end};
}
