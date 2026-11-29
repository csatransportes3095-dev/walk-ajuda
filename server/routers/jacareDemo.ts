import { randomBytes,randomInt,createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { adminProcedure,publicProcedure,router } from "../_core/trpc";
import { getDb,getSystemConfig,setSystemConfig } from "../db";
import { isLoanEditPasswordValid } from "../loanEditAuthorization";
import { JACARE_CONFIG_KEY,parseHousePercent,demoBudget,demoPrizePool,shuffleDemoPool,demoStats,DEMO_ROUNDS } from "../../shared/jacareDemo";

async function getConfig(){
  if(!await getDb())throw new TRPCError({code:"SERVICE_UNAVAILABLE"});
  const housePercent=parseHousePercent(await getSystemConfig(JACARE_CONFIG_KEY));
  return {housePercent,...demoBudget(housePercent)};
}
async function storage(){
  const db=await getDb();
  if(!db)throw new TRPCError({code:"SERVICE_UNAVAILABLE"});
  await db.execute(sql`CREATE TABLE IF NOT EXISTS jacare_demo_cycles(
    token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    pool_json TEXT NOT NULL,round_index INT UNSIGNED NOT NULL DEFAULT 0,
    expires_at DATETIME NOT NULL,KEY expiry(expires_at)
  ) ENGINE=InnoDB`);
  return db;
}
const tokenSchema=z.string().regex(/^[a-f0-9]{64}$/);
const hash=(token:string)=>createHash("sha256").update(token).digest("hex");
type CycleRow={pool_json:string;round_index:number};
function decode(row:CycleRow|undefined){
  if(!row)throw new TRPCError({code:"NOT_FOUND",message:"Ciclo encerrado ou indisponível."});
  const pool=JSON.parse(row.pool_json) as number[];
  const round=Number(row.round_index);
  if(!Array.isArray(pool)||pool.length!==DEMO_ROUNDS||!pool.every(n=>Number.isSafeInteger(n)&&n>=0)||!Number.isInteger(round)||round<0||round>DEMO_ROUNDS)throw new TRPCError({code:"INTERNAL_SERVER_ERROR"});
  return {pool,round};
}
export const jacareDemoRouter=router({
  adminConfig:adminProcedure.query(getConfig),
  update:adminProcedure.input(z.object({housePercent:z.number().int().min(0).max(100),editPassword:z.string().min(1).max(256)})).mutation(async({input})=>{
    if(!isLoanEditPasswordValid(input.editPassword))throw new TRPCError({code:"FORBIDDEN",message:"Senha interna inválida."});
    if(!await getDb())throw new TRPCError({code:"SERVICE_UNAVAILABLE"});
    await setSystemConfig(JACARE_CONFIG_KEY,String(input.housePercent));
    const saved=await getConfig();
    if(saved.housePercent!==input.housePercent)throw new TRPCError({code:"CONFLICT",message:"Alteração não confirmada."});
    return saved;
  }),
  // No accounts, real balances, deposits, payments or redemption. Only anonymous, short-lived demo state.
  start:publicProcedure.mutation(async()=>{
    const config=await getConfig();
    const db=await storage();
    const pool=shuffleDemoPool(demoPrizePool(config.housePercent),randomInt);
    const token=randomBytes(32).toString("hex");
    await db.execute(sql`DELETE FROM jacare_demo_cycles WHERE expires_at<=CURRENT_TIMESTAMP LIMIT 100`);
    await db.execute(sql`INSERT INTO jacare_demo_cycles(token_hash,pool_json,expires_at) VALUES(${hash(token)},${JSON.stringify(pool)},CURRENT_TIMESTAMP+INTERVAL 1 DAY)`);
    return {token,...demoStats(pool,0)};
  }),
  status:publicProcedure.input(z.object({token:tokenSchema})).query(async({input})=>{
    const db=await storage();
    const [rows]=await db.execute(sql`SELECT pool_json,round_index FROM jacare_demo_cycles WHERE token_hash=${hash(input.token)} AND expires_at>CURRENT_TIMESTAMP`);
    const {pool,round}=decode((rows as unknown as CycleRow[])[0]);
    return demoStats(pool,round);
  }),
  spin:publicProcedure.input(z.object({token:tokenSchema,expectedRound:z.number().int().min(0).max(DEMO_ROUNDS-1)})).mutation(async({input})=>{
    const db=await storage();
    return db.transaction(async tx=>{
      const [rows]=await tx.execute(sql`SELECT pool_json,round_index FROM jacare_demo_cycles WHERE token_hash=${hash(input.token)} AND expires_at>CURRENT_TIMESTAMP FOR UPDATE`);
      const {pool,round}=decode((rows as unknown as CycleRow[])[0]);
      if(input.expectedRound!==round){
        if(input.expectedRound<round)return demoStats(pool,round);
        throw new TRPCError({code:"CONFLICT",message:"Atualize a sessão."});
      }
      const next=round+1;
      await tx.execute(sql`UPDATE jacare_demo_cycles SET round_index=${next} WHERE token_hash=${hash(input.token)}`);
      return demoStats(pool,next);
    });
  })
});
