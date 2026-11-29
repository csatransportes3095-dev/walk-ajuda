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
import { DAILY_CREDITS,DAY_MS,MAX_BALANCE,TRANCHE_SIZE,createTickets,validateTickets,dailyGrant,makeResult,paytable,type DemoResult,type Ticket } from "../../shared/jacareDaily";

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
function view(row:Row,now:number,granted=0){
  return {balance:Number(row.balance),nextGrantAt:Number(row.next_grant_at),serverNow:now,sequence:Number(row.sequence_no),granted,last:row.last_result_json?JSON.parse(row.last_result_json) as DemoResult:null,table:paytable(Number(row.pool_percent))};
}
const fields=sql`balance,next_grant_at,sequence_no,pool_json,pool_index,pool_percent,last_result_json`;
const draw=randomInt;
async function applyDaily(id:number,cost?:number,expectedSequence?:number){
  const db=await storage();
  const {housePercent}=await getConfig();
  return db.transaction(async tx=>{
    let [rows]=await tx.execute(sql`SELECT ${fields} FROM jacare_demo_daily_v3 WHERE customer_id=${id} FOR UPDATE`);
    let row=(rows as unknown as Row[])[0];
    const now=Date.now();
    if(!row){
      const [old]=await tx.execute(sql`SELECT p.pool_json,p.round_index,COALESCE(c.carried_credits,0) AS carried_credits FROM jacare_demo_players_v2 p LEFT JOIN jacare_demo_carry_v1 c ON c.customer_id=p.customer_id WHERE p.customer_id=${id}`);
      const balance=oldBalance((old as unknown as LegacyRow[])[0]);
      const pool=JSON.stringify(createTickets(housePercent,draw));
      await tx.execute(sql`INSERT INTO jacare_demo_daily_v3(customer_id,balance,next_grant_at,pool_json,pool_percent) VALUES(${id},${balance},${now+DAY_MS},${pool},${housePercent}) ON DUPLICATE KEY UPDATE customer_id=customer_id`);
      [rows]=await tx.execute(sql`SELECT ${fields} FROM jacare_demo_daily_v3 WHERE customer_id=${id} FOR UPDATE`);
      row=(rows as unknown as Row[])[0];
      if(!row)throw Error("demo_init_failed");
    }
    const refill=dailyGrant(Number(row.balance),Number(row.next_grant_at),now);
    row={...row,balance:refill.balance,next_grant_at:refill.nextGrantAt};
    if(refill.granted)await tx.execute(sql`UPDATE jacare_demo_daily_v3 SET balance=${refill.balance},next_grant_at=${refill.nextGrantAt} WHERE customer_id=${id}`);
    if(cost===undefined)return view(row,now,refill.granted);
    const sequence=Number(row.sequence_no);
    if(expectedSequence!==sequence){
      if(typeof expectedSequence==="number"&&expectedSequence<sequence)return view(row,now,refill.granted);
      throw new TRPCError({code:"CONFLICT",message:"Consulte seu saldo antes de girar."});
    }
    if(refill.balance<cost)throw new TRPCError({code:"BAD_REQUEST",message:"Créditos fictícios insuficientes. Aguarde a próxima recarga gratuita."});
    let pool=validateTickets(JSON.parse(row.pool_json));
    let index=Number(row.pool_index),percent=Number(row.pool_percent);
    if(!Number.isInteger(index)||index<0||index>TRANCHE_SIZE)throw Error("invalid_pool_index");
    const selected:Ticket[]=pool.slice(index,index+cost);
    index+=selected.length;
    if(selected.length<cost){
      percent=housePercent;pool=createTickets(percent,draw);
      index=cost-selected.length;
      selected.push(...pool.slice(0,index));
    }
    const result=makeResult(selected,draw);
    const balance=refill.balance-cost+result.reward;
    const nextSequence=sequence+1;
    if(!Number.isSafeInteger(balance)||balance<0||balance>MAX_BALANCE||!Number.isSafeInteger(nextSequence))throw Error("demo_balance_limit");
    const poolJson=JSON.stringify(pool),resultJson=JSON.stringify(result);
    await tx.execute(sql`UPDATE jacare_demo_daily_v3 SET balance=${balance},sequence_no=${nextSequence},pool_json=${poolJson},pool_index=${index},pool_percent=${percent},last_result_json=${resultJson} WHERE customer_id=${id}`);
    return view({...row,balance,sequence_no:nextSequence,pool_json:poolJson,pool_index:index,pool_percent:percent,last_result_json:resultJson},now,refill.granted);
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
  spin:publicProcedure.input(sessionInput.extend({sequence:z.number().int().min(0).max(Number.MAX_SAFE_INTEGER-1),cost:z.number().int().min(1).max(50)})).mutation(async({input})=>applyDaily(await customerId(input.cpToken),input.cost,input.sequence)),
});
