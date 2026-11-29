import { randomInt } from "node:crypto";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { adminProcedure,publicProcedure,router } from "../_core/trpc";
import { getDb } from "../db";
import { isLoanEditPasswordValid } from "../loanEditAuthorization";
import { requireCustomerSession } from "../customerSession";
import { isCustomerOtpModeEnabled,getVerifiedCustomerOtpSession } from "../customerOtpAccess";
import { parseHousePercent,demoBudget,DEMO_ROUNDS,DEMO_CREDITS,DEMO_COST } from "../../shared/jacareDemo";
import { DAILY_CREDITS,DAY_MS,MAX_BALANCE,createTickets,dailyGrant,globalFund,quoteRound,settleGlobal,type DemoResult,type GlobalTotals } from "../../shared/jacareDaily";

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
      await db.execute(sql`CREATE TABLE IF NOT EXISTS jacare_demo_daily_v3(
        customer_id INT NOT NULL PRIMARY KEY,
        balance BIGINT UNSIGNED NOT NULL,
        next_grant_at BIGINT UNSIGNED NOT NULL,
        sequence_no BIGINT UNSIGNED NOT NULL DEFAULT 0,
        pool_json MEDIUMTEXT NOT NULL,pool_index INT UNSIGNED NOT NULL DEFAULT 0,
        pool_percent TINYINT UNSIGNED NOT NULL,
        last_result_json TEXT NULL,
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
      ) ENGINE=InnoDB`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS jacare_demo_global_v1(
        id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
        spent_credits BIGINT UNSIGNED NOT NULL DEFAULT 0,
        allocated_hundredths BIGINT UNSIGNED NOT NULL DEFAULT 0,
        paid_credits BIGINT UNSIGNED NOT NULL DEFAULT 0
      ) ENGINE=InnoDB`);
      await db.execute(sql`INSERT IGNORE INTO jacare_demo_global_v1(id) VALUES(1)`);
    })().catch(error=>{schemaReady=undefined;throw error;});
  }
  await schemaReady;
  return db;
}
type GlobalRow={spent_credits:number|string;allocated_hundredths:number|string;paid_credits:number|string;house_percent?:number|null};
function totalsFrom(row:GlobalRow|undefined):GlobalTotals{
  if(!row)throw Error("missing_global_demo");
  const totals={spent:Number(row.spent_credits),allocated:Number(row.allocated_hundredths),paid:Number(row.paid_credits)};
  globalFund(totals);
  return totals;
}
async function getConfig(){
  const db=await storage();
  const [rows]=await db.execute(sql`SELECT g.spent_credits,g.allocated_hundredths,g.paid_credits,c.house_percent FROM jacare_demo_global_v1 g LEFT JOIN jacare_demo_config c ON c.id=1 WHERE g.id=1`);
  const row=(rows as unknown as GlobalRow[])[0];
  const housePercent=parseHousePercent(row?.house_percent);
  const totals=totalsFrom(row);
  return {housePercent,...demoBudget(housePercent),totals,fund:globalFund(totals)};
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
type Row={balance:number|string;next_grant_at:number|string;sequence_no:number|string;pool_json:string;pool_index:number;pool_percent:number;last_result_json:string|null};
type LegacyRow={pool_json:string;round_index:number;carried_credits:number|string};
function oldBalance(row:LegacyRow|undefined){
  if(!row)return DAILY_CREDITS;
  const pool=JSON.parse(row.pool_json) as number[];
  const index=Number(row.round_index);
  const carry=Number(row.carried_credits);
  if(!Array.isArray(pool)||pool.length!==DEMO_ROUNDS||!pool.every(n=>Number.isSafeInteger(n)&&n>=0)||!Number.isInteger(index)||index<0||index>DEMO_ROUNDS||!Number.isSafeInteger(carry)||carry<0)throw Error("invalid_legacy_demo");
  const balance=carry+DEMO_CREDITS-index*DEMO_COST+pool.slice(0,index).reduce((a,b)=>a+b,0);
  if(!Number.isSafeInteger(balance)||balance<0||balance>MAX_BALANCE)throw Error("invalid_legacy_balance");
  return balance;
}
function view(row:Row,now:number,housePercent:number,totals:GlobalTotals,granted=0){
  // Old receipts used a different paytable: preserve the wallet, not the obsolete receipt.
  const last=row.last_result_json?JSON.parse(row.last_result_json) as DemoResult&{mode?:string}:null;
  return {balance:Number(row.balance),nextGrantAt:Number(row.next_grant_at),serverNow:now,sequence:Number(row.sequence_no),granted,last:last?.mode==="global-multiplier-v1"?last:null,housePercent,fund:globalFund(totals)};
}
const fields=sql`balance,next_grant_at,sequence_no,pool_json,pool_index,pool_percent,last_result_json`;
const draw=randomInt;
async function applyDaily(id:number,cost?:number,expectedSequence?:number,terms?:string){
  const db=await storage();
  return db.transaction(async tx=>{
    let [rows]=await tx.execute(sql`SELECT ${fields} FROM jacare_demo_daily_v3 WHERE customer_id=${id} FOR UPDATE`);
    let row=(rows as unknown as Row[])[0];
    if(!row){
      const [old]=await tx.execute(sql`SELECT p.pool_json,p.round_index,COALESCE(c.carried_credits,0) AS carried_credits FROM jacare_demo_players_v2 p LEFT JOIN jacare_demo_carry_v1 c ON c.customer_id=p.customer_id WHERE p.customer_id=${id}`);
      const balance=oldBalance((old as unknown as LegacyRow[])[0]);
      // Retain the old storage shape for compatibility. These tickets are never used by global rounds.
      const pool=JSON.stringify(createTickets(40,draw));
      await tx.execute(sql`INSERT INTO jacare_demo_daily_v3(customer_id,balance,next_grant_at,pool_json,pool_percent) VALUES(${id},${balance},${Date.now()+DAY_MS},${pool},40) ON DUPLICATE KEY UPDATE customer_id=customer_id`);
      [rows]=await tx.execute(sql`SELECT ${fields} FROM jacare_demo_daily_v3 WHERE customer_id=${id} FOR UPDATE`);
      row=(rows as unknown as Row[])[0];
      if(!row)throw Error("demo_init_failed");
    }
    const now=Date.now();
    const refill=dailyGrant(Number(row.balance),Number(row.next_grant_at),now);
    row={...row,balance:refill.balance,next_grant_at:refill.nextGrantAt};
    if(refill.granted)await tx.execute(sql`UPDATE jacare_demo_daily_v3 SET balance=${refill.balance},next_grant_at=${refill.nextGrantAt} WHERE customer_id=${id}`);
    // Serialize every new round across all customer accounts on one global row.
    const [globalRows]=await tx.execute(cost===undefined?
      sql`SELECT spent_credits,allocated_hundredths,paid_credits FROM jacare_demo_global_v1 WHERE id=1`:
      sql`SELECT spent_credits,allocated_hundredths,paid_credits FROM jacare_demo_global_v1 WHERE id=1 FOR UPDATE`);
    const totals=totalsFrom((globalRows as unknown as GlobalRow[])[0]);
    const [configRows]=await tx.execute(sql`SELECT house_percent FROM jacare_demo_config WHERE id=1`);
    const housePercent=parseHousePercent((configRows as unknown as {house_percent:number}[])[0]?.house_percent);
    if(cost===undefined)return view(row,now,housePercent,totals,refill.granted);
    const sequence=Number(row.sequence_no);
    if(expectedSequence!==sequence){
      if(typeof expectedSequence==="number"&&expectedSequence<sequence)return view(row,now,housePercent,totals,refill.granted);
      throw new TRPCError({code:"CONFLICT",message:"Consulte seu saldo antes de girar."});
    }
    if(refill.balance<cost)throw new TRPCError({code:"BAD_REQUEST",message:"Créditos fictícios insuficientes."});
    if(terms!==quoteRound(globalFund(totals),housePercent,cost).terms)throw new TRPCError({code:"CONFLICT",message:"O fundo coletivo ou a configuração mudou. Atualize a consulta para confirmar as novas chances."});
    const {result,next}=settleGlobal(totals,housePercent,cost,draw);
    const balance=refill.balance-cost+result.reward;
    const nextSequence=sequence+1;
    if(!Number.isSafeInteger(balance)||balance<0||balance>MAX_BALANCE||!Number.isSafeInteger(nextSequence))throw Error("demo_balance_limit");
    const resultJson=JSON.stringify(result);
    await tx.execute(sql`UPDATE jacare_demo_global_v1 SET spent_credits=${next.spent},allocated_hundredths=${next.allocated},paid_credits=${next.paid} WHERE id=1`);
    await tx.execute(sql`UPDATE jacare_demo_daily_v3 SET balance=${balance},sequence_no=${nextSequence},last_result_json=${resultJson} WHERE customer_id=${id}`);
    return view({...row,balance,sequence_no:nextSequence,last_result_json:resultJson},now,housePercent,next,refill.granted);
  },{isolationLevel:"read committed"});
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
  status:publicProcedure.input(sessionInput).mutation(async({input})=>applyDaily(await customerId(input.cpToken))),
  spin:publicProcedure.input(sessionInput.extend({sequence:z.number().int().min(0).max(Number.MAX_SAFE_INTEGER-1),cost:z.number().int().min(1).max(50),terms:z.string().min(1).max(120)})).mutation(async({input})=>applyDaily(await customerId(input.cpToken),input.cost,input.sequence,input.terms)),
});
