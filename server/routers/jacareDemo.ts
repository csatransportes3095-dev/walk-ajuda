import { randomUUID, randomInt } from "node:crypto";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { adminProcedure,publicProcedure,router } from "../_core/trpc";
import { getDb } from "../db";
import { isLoanEditPasswordValid } from "../loanEditAuthorization";
import { requireCustomerSession } from "../customerSession";
import { isCustomerOtpModeEnabled,getVerifiedCustomerOtpSession } from "../customerOtpAccess";
import { parseHousePercent,demoBudget,demoPrizePool,shuffleDemoPool,DEMO_ROUNDS,DEMO_CREDITS,DEMO_COST,demoRoundResult } from "../../shared/jacareDemo";

let schemaReady:Promise<void>|undefined;
async function storage(){
  const db=await getDb();
  if(!db)throw new TRPCError({code:"SERVICE_UNAVAILABLE"});
  if(!schemaReady){
    schemaReady=(async()=>{
      await db.execute(sql`CREATE TABLE IF NOT EXISTS jacare_demo_config(
        id TINYINT UNSIGNED PRIMARY KEY,house_percent TINYINT UNSIGNED NOT NULL
      ) ENGINE=InnoDB`);
      // Legacy anonymous cycles are intentionally not imported into customer accounts.
      await db.execute(sql`CREATE TABLE IF NOT EXISTS jacare_demo_players_v2(
        customer_id INT NOT NULL PRIMARY KEY,cycle_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        pool_json TEXT NOT NULL,round_index INT UNSIGNED NOT NULL DEFAULT 0,
        last_cost INT UNSIGNED NULL,last_reward INT UNSIGNED NULL,
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
      ) ENGINE=InnoDB`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS jacare_demo_carry_v1(
        customer_id INT NOT NULL PRIMARY KEY,carried_credits BIGINT UNSIGNED NOT NULL DEFAULT 0
      ) ENGINE=InnoDB`);
    })().catch(error=>{schemaReady=undefined;throw error;});
  }
  await schemaReady;
  return db;
}
async function getConfig(){
  const db=await storage();
  const [rows]=await db.execute(sql`SELECT house_percent FROM jacare_demo_config WHERE id=1`);
  const housePercent=parseHousePercent((rows as unknown as {house_percent:number}[])[0]?.house_percent);
  return {housePercent,...demoBudget(housePercent)};
}
const sessionInput=z.object({cpToken:z.string().min(32).max(512)});
async function customerId(cpToken:string){
  const db=await getDb();
  if(!db)throw new TRPCError({code:"SERVICE_UNAVAILABLE"});
  // Use the verified customer ID in passwordless mode, never an identity supplied by the browser.
  if(isCustomerOtpModeEnabled()){
    const session=await getVerifiedCustomerOtpSession(db,cpToken);
    const id=Number(session?.customerId);
    if(!Number.isSafeInteger(id)||id<=0)throw new TRPCError({code:"UNAUTHORIZED",message:"Entre novamente no site principal."});
    return id;
  }
  const session=await requireCustomerSession(cpToken);
  const [rows]=await db.execute(sql`SELECT id FROM customers WHERE phone=${session.phone} AND deletedAt IS NULL AND COALESCE(blocked,0)=0 LIMIT 2`);
  const found=rows as unknown as {id:number}[];
  if(found.length!==1||!Number.isSafeInteger(Number(found[0].id))||Number(found[0].id)<=0)throw new TRPCError({code:"FORBIDDEN",message:"Cadastro não autorizado."});
  return Number(found[0].id);
}
type CycleRow={cycle_id:string;pool_json:string;round_index:number;last_cost:number|null;last_reward:number|null;carried_credits?:number|string};
function decode(row:CycleRow){
  const pool=JSON.parse(row.pool_json) as number[];
  const usedUnits=Number(row.round_index);
  if(!Array.isArray(pool)||pool.length!==DEMO_ROUNDS||!pool.every(n=>Number.isSafeInteger(n)&&n>=0)||!Number.isInteger(usedUnits)||usedUnits<0||usedUnits>DEMO_ROUNDS)throw new TRPCError({code:"INTERNAL_SERVER_ERROR"});
  return {pool,usedUnits};
}
function view(row:CycleRow){
  const {pool,usedUnits}=decode(row);
  const used=usedUnits*DEMO_COST;
  const won=pool.slice(0,usedUnits).reduce((a,b)=>a+b,0);
  const lastUnits=Number(row.last_cost??0)/DEMO_COST;
  const lastBonus=lastUnits>0&&Number.isInteger(lastUnits)&&lastUnits<=usedUnits&&demoRoundResult(pool,usedUnits-lastUnits,usedUnits).bonus;
  const carried=Number(row.carried_credits??0);
  const balance=carried+DEMO_CREDITS-used+won;
  if(!Number.isSafeInteger(carried)||carried<0||!Number.isSafeInteger(balance))throw new TRPCError({code:"INTERNAL_SERVER_ERROR"});
  return {cycleId:row.cycle_id,usedUnits,balance,remainingPlay:DEMO_CREDITS-used,lastCost:row.last_cost,lastReward:row.last_reward,lastBonus,complete:usedUnits===DEMO_ROUNDS};
}
const columns=sql`cycle_id,pool_json,round_index,last_cost,last_reward`;
function newCycle(percent:number):CycleRow{
  return {cycle_id:randomUUID(),pool_json:JSON.stringify(shuffleDemoPool(demoPrizePool(percent),randomInt)),round_index:0,last_cost:null,last_reward:null};
}
export const jacareDemoRouter=router({
  adminConfig:adminProcedure.query(getConfig),
  update:adminProcedure.input(z.object({housePercent:z.number().int().min(0).max(100),editPassword:z.string().min(1).max(256)})).mutation(async({input})=>{
    if(!isLoanEditPasswordValid(input.editPassword))throw new TRPCError({code:"FORBIDDEN",message:"Senha interna inválida."});
    const db=await storage();
    await db.execute(sql`INSERT INTO jacare_demo_config(id,house_percent) VALUES(1,${input.housePercent}) ON DUPLICATE KEY UPDATE house_percent=${input.housePercent}`);
    const saved=await getConfig();
    if(saved.housePercent!==input.housePercent)throw new TRPCError({code:"CONFLICT",message:"Alteração não confirmada."});
    return saved;
  }),
  // All credits are free, not withdrawable, and separate from customer purchases and money.
  // POST for authenticated reads so the site session token is never included in a URL.
  status:publicProcedure.input(sessionInput).mutation(async({input})=>{
    const id=await customerId(input.cpToken);
    const db=await storage();
    const [rows]=await db.execute(sql`SELECT ${columns},COALESCE(c.carried_credits,0) AS carried_credits FROM jacare_demo_players_v2 p LEFT JOIN jacare_demo_carry_v1 c ON c.customer_id=p.customer_id WHERE p.customer_id=${id}`);
    const row=(rows as unknown as CycleRow[])[0];
    return row?view(row):null;
  }),
  start:publicProcedure.input(sessionInput.extend({finishedCycleId:z.string().uuid().optional()})).mutation(async({input})=>{
    const id=await customerId(input.cpToken);
    const config=await getConfig();
    const db=await storage();
    const fresh=newCycle(config.housePercent);
    return db.transaction(async tx=>{
      await tx.execute(sql`INSERT INTO jacare_demo_players_v2(customer_id,cycle_id,pool_json) VALUES(${id},${fresh.cycle_id},${fresh.pool_json}) ON DUPLICATE KEY UPDATE customer_id=customer_id`);
      const [rows]=await tx.execute(sql`SELECT ${columns} FROM jacare_demo_players_v2 WHERE customer_id=${id} FOR UPDATE`);
      const row=(rows as unknown as CycleRow[])[0];
      if(!row)throw new TRPCError({code:"INTERNAL_SERVER_ERROR"});
      const [carryRows]=await tx.execute(sql`SELECT carried_credits FROM jacare_demo_carry_v1 WHERE customer_id=${id} FOR UPDATE`);
      row.carried_credits=(carryRows as unknown as {carried_credits:number|string}[])[0]?.carried_credits??0;
      // No reroll or reset of an unfinished cycle. Repeated start requests resume it.
      if(row.cycle_id===input.finishedCycleId&&Number(row.round_index)===DEMO_ROUNDS){
        const carried=view(row).balance;
        if(!Number.isSafeInteger(carried+DEMO_CREDITS))throw new TRPCError({code:"BAD_REQUEST",message:"Limite de créditos fictícios atingido."});
        await tx.execute(sql`INSERT INTO jacare_demo_carry_v1(customer_id,carried_credits) VALUES(${id},${carried}) ON DUPLICATE KEY UPDATE carried_credits=${carried}`);
        await tx.execute(sql`UPDATE jacare_demo_players_v2 SET cycle_id=${fresh.cycle_id},pool_json=${fresh.pool_json},round_index=0,last_cost=NULL,last_reward=NULL WHERE customer_id=${id}`);
        return view({...fresh,carried_credits:carried});
      }
      return view(row);
    });
  }),
  spin:publicProcedure.input(sessionInput.extend({cycleId:z.string().uuid(),expectedUnits:z.number().int().min(0).max(DEMO_ROUNDS-1),cost:z.union([z.literal(10),z.literal(20),z.literal(50)])})).mutation(async({input})=>{
    const id=await customerId(input.cpToken);
    const db=await storage();
    return db.transaction(async tx=>{
      const [rows]=await tx.execute(sql`SELECT ${columns} FROM jacare_demo_players_v2 WHERE customer_id=${id} FOR UPDATE`);
      const row=(rows as unknown as CycleRow[])[0];
      if(!row||row.cycle_id!==input.cycleId)throw new TRPCError({code:"CONFLICT",message:"Atualize a sessão."});
      const [carryRows]=await tx.execute(sql`SELECT carried_credits FROM jacare_demo_carry_v1 WHERE customer_id=${id} FOR UPDATE`);
      row.carried_credits=(carryRows as unknown as {carried_credits:number|string}[])[0]?.carried_credits??0;
      const {pool,usedUnits}=decode(row);
      if(input.expectedUnits<usedUnits)return view(row);
      if(input.expectedUnits!==usedUnits)throw new TRPCError({code:"CONFLICT",message:"Atualize a sessão."});
      const next=usedUnits+input.cost/DEMO_COST;
      if(next>DEMO_ROUNDS||input.cost>view(row).balance)throw new TRPCError({code:"BAD_REQUEST",message:"Escolha um valor menor para concluir o ciclo."});
      const {reward}=demoRoundResult(pool,usedUnits,next);
      await tx.execute(sql`UPDATE jacare_demo_players_v2 SET round_index=${next},last_cost=${input.cost},last_reward=${reward} WHERE customer_id=${id}`);
      return view({...row,round_index:next,last_cost:input.cost,last_reward:reward});
    });
  }),
});
