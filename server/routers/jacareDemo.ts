import {H2_GAME_IDS,normalizeGameVisibility} from "../../shared/h2GameCatalog";
import {humanTruco,humanTable,sharedDraw} from "../h2MultiplayerStorage";
import { randomInt,randomUUID } from "node:crypto";
import { parse as parseCookieHeader } from "cookie";
import jwt from "jsonwebtoken";
import { getAdminJwtSecret } from "../adminJwt";
import { begin as beginBlackjack,play as playBlackjack,expireTurn,newSeat,publicRoom,shuffledDeck,type Room,type Mode } from "../../shared/blackjackDemo";
import { eq,sql } from "drizzle-orm";
import { siteSettings } from "../../drizzle/schema";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { adminProcedure,publicProcedure,router } from "../_core/trpc";
import { getDb } from "../db";
import {gameActivityGame,gameActivityFilter,gameActivityDetailInput,recordGameActivity,gameActivityOverview,gameActivityRounds} from "../gameActivity";
import { isLoanEditPasswordValid } from "../loanEditAuthorization";
import { requireCustomerSession } from "../customerSession";
import { isCustomerOtpModeEnabled,getVerifiedCustomerOtpSession } from "../customerOtpAccess";
import { parseHousePercent,demoBudget,DEMO_ROUNDS,DEMO_CREDITS,DEMO_COST } from "../../shared/jacareDemo";
import { DAILY_CREDITS,DAY_MS,MAX_BALANCE,ODDS_SCALE,LEGACY_ODDS_SCALE,createTickets,dailyGrant,globalFund,quoteRound,settleGlobal,type DemoResult,type GlobalTotals } from "../../shared/jacareDaily";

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
      // Append-only receipts, committed atomically with the wallet and collective fund.
      await db.execute(sql`CREATE TABLE IF NOT EXISTS jacare_demo_round_audit_v1(
        spent_after BIGINT UNSIGNED NOT NULL PRIMARY KEY,
        customer_id INT NOT NULL,sequence_no BIGINT UNSIGNED NOT NULL,
        cost INT UNSIGNED NOT NULL,house_percent TINYINT UNSIGNED NOT NULL,
        allocated_before BIGINT UNSIGNED NOT NULL,paid_before BIGINT UNSIGNED NOT NULL,
        contribution INT UNSIGNED NOT NULL,reward INT UNSIGNED NOT NULL,
        fund_after BIGINT UNSIGNED NOT NULL,balance_before BIGINT UNSIGNED NOT NULL,
        balance_after BIGINT UNSIGNED NOT NULL,half_credit TINYINT UNSIGNED NOT NULL,
        symbol VARCHAR(16) NULL,line_no TINYINT UNSIGNED NULL,draw_index INT UNSIGNED NOT NULL,
        quote_json TEXT NOT NULL,created_at_ms BIGINT UNSIGNED NOT NULL,
        UNIQUE KEY audit_customer_sequence(customer_id,sequence_no),
        INDEX audit_customer_spent(customer_id,spent_after)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
      // Keep the original whole-credit wallet and store its optional half credit separately.
      await db.execute(sql`CREATE TABLE IF NOT EXISTS jacare_demo_half_v1(
        customer_id INT NOT NULL PRIMARY KEY,half_credit TINYINT UNSIGNED NOT NULL
      ) ENGINE=InnoDB`);
      // Administrative test grants are not purchases, prizes, or part of either game's income.
      await db.execute(sql`CREATE TABLE IF NOT EXISTS jacare_demo_admin_grants_v1(
        request_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
        customer_id INT NOT NULL,credits INT UNSIGNED NOT NULL,
        reason VARCHAR(240) NOT NULL,operator_id VARCHAR(128) NOT NULL,
        balance_before_whole BIGINT UNSIGNED NOT NULL,balance_after_whole BIGINT UNSIGNED NOT NULL,
        half_credit TINYINT UNSIGNED NOT NULL,created_at_ms BIGINT UNSIGNED NOT NULL,
        INDEX demo_grants_customer_time(customer_id,created_at_ms)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS jacare_blackjack_rooms_v1(
        id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
        mode VARCHAR(16) NOT NULL,phase VARCHAR(16) NOT NULL,state_json MEDIUMTEXT NOT NULL,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        INDEX blackjack_match(mode,phase,created_at)
      ) ENGINE=InnoDB`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS jacare_blackjack_members_v1(
        customer_id INT NOT NULL PRIMARY KEY,room_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
        request_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL
      ) ENGINE=InnoDB`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS jacare_blackjack_match_v1(id TINYINT UNSIGNED PRIMARY KEY) ENGINE=InnoDB`);
      await db.execute(sql`INSERT IGNORE INTO jacare_blackjack_match_v1(id) VALUES(1)`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS jacare_blackjack_requests_v1(
        customer_id INT NOT NULL,request_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        PRIMARY KEY(customer_id,request_id)
      ) ENGINE=InnoDB`);
      await db.execute(sql`CREATE TABLE IF NOT EXISTS jacare_blackjack_ledger_v1(
        room_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,customer_id INT NOT NULL,
        cost INT UNSIGNED NOT NULL,payout_half INT UNSIGNED NOT NULL,outcome VARCHAR(16) NOT NULL,
        settled_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        PRIMARY KEY(room_id,customer_id)
      ) ENGINE=InnoDB`);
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
function view(row:Row,now:number,housePercent:number,totals:GlobalTotals,granted=0,half=0){
  // Old receipts used a different paytable: preserve the wallet, not the obsolete receipt.
  const last=row.last_result_json?JSON.parse(row.last_result_json) as DemoResult&{mode?:string}:null;
  return {balance:Number(row.balance)+half/2,nextGrantAt:Number(row.next_grant_at),serverNow:now,sequence:Number(row.sequence_no),granted,last:last?.mode==="global-multiplier-v1"?last:null,housePercent,fund:globalFund(totals)};
}
const fields=sql`balance,next_grant_at,sequence_no,pool_json,pool_index,pool_percent,last_result_json`;
const draw=randomInt;
type Tx=Parameters<Parameters<NonNullable<Awaited<ReturnType<typeof getDb>>>["transaction"]>[0]>[0];
async function wallet(tx:Tx,id:number){
    let [rows]=await tx.execute(sql`SELECT ${fields} FROM jacare_demo_daily_v3 WHERE customer_id=${id} FOR UPDATE`);
    let row=(rows as unknown as Row[])[0];
    if(!row){
      const [old]=await tx.execute(sql`SELECT p.pool_json,p.round_index,COALESCE(c.carried_credits,0) AS carried_credits FROM jacare_demo_players_v2 p LEFT JOIN jacare_demo_carry_v1 c ON c.customer_id=p.customer_id WHERE p.customer_id=${id}`);
      const balance=oldBalance((old as unknown as LegacyRow[])[0]);
      const pool=JSON.stringify(createTickets(40,draw));
      await tx.execute(sql`INSERT INTO jacare_demo_daily_v3(customer_id,balance,next_grant_at,pool_json,pool_percent) VALUES(${id},${balance},${Date.now()+DAY_MS},${pool},40) ON DUPLICATE KEY UPDATE customer_id=customer_id`);
      [rows]=await tx.execute(sql`SELECT ${fields} FROM jacare_demo_daily_v3 WHERE customer_id=${id} FOR UPDATE`);
      row=(rows as unknown as Row[])[0];
      if(!row)throw Error("demo_init_failed");
    }
    const now=Date.now(),refill=dailyGrant(Number(row.balance),Number(row.next_grant_at),now);
    row={...row,balance:refill.balance,next_grant_at:refill.nextGrantAt};
    if(refill.granted)await tx.execute(sql`UPDATE jacare_demo_daily_v3 SET balance=${refill.balance},next_grant_at=${refill.nextGrantAt} WHERE customer_id=${id}`);
    const [halfRows]=await tx.execute(sql`SELECT half_credit FROM jacare_demo_half_v1 WHERE customer_id=${id} FOR UPDATE`);
    const half=Number((halfRows as unknown as {half_credit:number}[])[0]?.half_credit??0);
    if(half!==0&&half!==1)throw Error("invalid_half_credit");
    return {row,now,refill,half};
}
async function applyDaily(id:number,cost?:number,expectedSequence?:number,terms?:string,selectedLine?:number){
  const db=await storage();
  return db.transaction(async tx=>{
    const {row,now,refill,half}=await wallet(tx,id);
    // Serialize every new round across all customer accounts on one global row.
    const [globalRows]=await tx.execute(cost===undefined?
      sql`SELECT spent_credits,allocated_hundredths,paid_credits FROM jacare_demo_global_v1 WHERE id=1`:
      sql`SELECT spent_credits,allocated_hundredths,paid_credits FROM jacare_demo_global_v1 WHERE id=1 FOR UPDATE`);
    const totals=totalsFrom((globalRows as unknown as GlobalRow[])[0]);
    const [configRows]=await tx.execute(sql`SELECT house_percent FROM jacare_demo_config WHERE id=1`);
    const housePercent=parseHousePercent((configRows as unknown as {house_percent:number}[])[0]?.house_percent);
    if(cost===undefined)return view(row,now,housePercent,totals,refill.granted,half);
    const sequence=Number(row.sequence_no);
    if(expectedSequence!==sequence){
      if(typeof expectedSequence==="number"&&expectedSequence<sequence)return view(row,now,housePercent,totals,refill.granted,half);
      throw new TRPCError({code:"CONFLICT",message:"Consulte seu saldo antes de girar."});
    }
    if(refill.balance<cost)throw new TRPCError({code:"BAD_REQUEST",message:"Créditos fictícios insuficientes."});
    const quote=quoteRound(globalFund(totals),housePercent,cost,selectedLine);
    if(terms!==quote.terms)throw new TRPCError({code:"CONFLICT",message:"O fundo coletivo ou a configuração mudou. Atualize a consulta para confirmar as novas chances."});
    const {result,next,draw:drawIndex}=settleGlobal(totals,housePercent,cost,draw,selectedLine);
    const balance=refill.balance-cost+result.reward;
    const nextSequence=sequence+1;
    if(!Number.isSafeInteger(balance)||balance<0||balance>MAX_BALANCE||!Number.isSafeInteger(nextSequence))throw Error("demo_balance_limit");
    const resultJson=JSON.stringify(result);
    const quoteJson=JSON.stringify({...quote,scale:ODDS_SCALE,selectedLine:selectedLine??null});
    await tx.execute(sql`INSERT INTO jacare_demo_round_audit_v1(
      spent_after,customer_id,sequence_no,cost,house_percent,allocated_before,paid_before,contribution,
      reward,fund_after,balance_before,balance_after,half_credit,symbol,line_no,draw_index,quote_json,created_at_ms
    ) VALUES(${next.spent},${id},${nextSequence},${cost},${housePercent},${totals.allocated},${totals.paid},
      ${next.allocated-totals.allocated},${result.reward},${globalFund(next)},${refill.balance},${balance},
      ${half},${result.symbol},${result.line},${drawIndex},${quoteJson},${Date.now()})`);
    await tx.execute(sql`UPDATE jacare_demo_global_v1 SET spent_credits=${next.spent},allocated_hundredths=${next.allocated},paid_credits=${next.paid} WHERE id=1`);
    await tx.execute(sql`UPDATE jacare_demo_daily_v3 SET balance=${balance},sequence_no=${nextSequence},last_result_json=${resultJson} WHERE customer_id=${id}`);
    return view({...row,balance,sequence_no:nextSequence,last_result_json:resultJson},now,housePercent,next,refill.granted,half);
  },{isolationLevel:"read committed"});
}

// Read-only audit: no history or individual statistics influence the draw.
type AuditNum=number|string;
type AuditRow={
  spent_after:AuditNum;customer_id:AuditNum;sequence_no:AuditNum;cost:AuditNum;house_percent:AuditNum;
  allocated_before:AuditNum;paid_before:AuditNum;contribution:AuditNum;reward:AuditNum;fund_after:AuditNum;
  balance_before:AuditNum;balance_after:AuditNum;half_credit:AuditNum;symbol:DemoResult["symbol"];
  line_no:AuditNum|null;draw_index:AuditNum;quote_json:string;created_at_ms:AuditNum;
};
function auditView(r:AuditRow){
  const cost=Number(r.cost),reward=Number(r.reward),percent=Number(r.house_percent),contribution=Number(r.contribution);
  const before=Number(r.allocated_before)-Number(r.paid_before)*100,after=Number(r.fund_after),half=Number(r.half_credit);
  const quote=JSON.parse(r.quote_json) as ReturnType<typeof quoteRound>&{scale:number};
  const drawIndex=Number(r.draw_index);
  let remaining=drawIndex,selected:DemoResult["symbol"]=null,expected=0;
  for(const tier of quote.table){if(remaining<tier.activeWeight){selected=tier.kind;expected=tier.payout;break;}remaining-=tier.activeWeight;}
  const consistent=Number.isInteger(drawIndex)&&drawIndex>=0&&drawIndex<quote.scale&&(quote.scale===ODDS_SCALE||quote.scale===LEGACY_ODDS_SCALE)
    &&selected===r.symbol&&expected===reward&&contribution===cost*(100-percent)
    &&before+contribution-reward*100===after&&after>=0
    &&Number(r.balance_before)-cost+reward===Number(r.balance_after);
  return {spentAfter:Number(r.spent_after),customerId:Number(r.customer_id),sequence:Number(r.sequence_no),
    cost,reward,net:reward-cost,housePercent:percent,reserve:(cost*100-contribution)/100,contribution:contribution/100,
    fundBefore:before/100,fundAfter:after/100,balanceBefore:Number(r.balance_before)+half/2,balanceAfter:Number(r.balance_after)+half/2,
    symbol:r.symbol,line:r.line_no===null?null:Number(r.line_no),drawIndex,quote,consistent,createdAt:Number(r.created_at_ms)};
}
const auditInput=z.object({customerId:z.number().int().positive().max(2147483647).optional(),beforeSpent:z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional()});
async function auditRounds(input:z.infer<typeof auditInput>){
  const db=await storage();
  return db.transaction(async tx=>{
    const [globalRows]=await tx.execute(sql`SELECT spent_credits,allocated_hundredths,paid_credits FROM jacare_demo_global_v1 WHERE id=1`);
    const totals=totalsFrom((globalRows as unknown as GlobalRow[])[0]);
    async function summary(customerId?:number){
      const filter=customerId===undefined?sql`1=1`:sql`customer_id=${customerId}`;
      const [rows]=await tx.execute(sql`SELECT COUNT(*) AS rounds,COALESCE(SUM(cost),0) AS spent,
        COALESCE(SUM(contribution),0) AS allocated,COALESCE(SUM(reward),0) AS paid,
        COALESCE(SUM(CASE WHEN reward=0 THEN 1 ELSE 0 END),0) AS losses,
        COALESCE(SUM(CASE WHEN reward=cost THEN 1 ELSE 0 END),0) AS returned,
        COALESCE(SUM(CASE WHEN reward>cost THEN 1 ELSE 0 END),0) AS wins,
        COALESCE(SUM(CASE WHEN CAST(fund_after AS DECIMAL(25,0))+reward*100+CAST(paid_before AS DECIMAL(25,0))*100<>CAST(allocated_before AS DECIMAL(25,0))+contribution
          OR CAST(balance_after AS DECIMAL(25,0))+cost<>CAST(balance_before AS DECIMAL(25,0))+reward
          OR contribution<>cost*(100-house_percent) THEN 1 ELSE 0 END),0) AS errors
        FROM jacare_demo_round_audit_v1 WHERE ${filter}`);
      const r=(rows as unknown as Record<string,AuditNum>[])[0];
      return {rounds:Number(r.rounds),spent:Number(r.spent),allocated:Number(r.allocated),paid:Number(r.paid),
        losses:Number(r.losses),returned:Number(r.returned),wins:Number(r.wins),errors:Number(r.errors)};
    }
    const recorded=await summary();
    const selected=input.customerId===undefined?recorded:await summary(input.customerId);
    const [firstRows]=await tx.execute(sql`SELECT spent_after,cost,allocated_before,paid_before,created_at_ms FROM jacare_demo_round_audit_v1 ORDER BY spent_after LIMIT 1`);
    const first=(firstRows as unknown as AuditRow[])[0];
    const opening:GlobalTotals=first?{spent:Number(first.spent_after)-Number(first.cost),allocated:Number(first.allocated_before),paid:Number(first.paid_before)}:totals;
    const difference={spent:totals.spent-opening.spent-recorded.spent,allocated:totals.allocated-opening.allocated-recorded.allocated,paid:totals.paid-opening.paid-recorded.paid};
    const reconciled=!!first&&Object.values(difference).every(v=>v===0)&&recorded.errors===0;
    const conditions=[sql`1=1`];
    if(input.customerId!==undefined)conditions.push(sql`customer_id=${input.customerId}`);
    if(input.beforeSpent!==undefined)conditions.push(sql`spent_after<${input.beforeSpent}`);
    const [pageRows]=await tx.execute(sql`SELECT * FROM jacare_demo_round_audit_v1 WHERE ${sql.join(conditions,sql` AND `)} ORDER BY spent_after DESC LIMIT 26`);
    const page=pageRows as unknown as AuditRow[],rows=page.slice(0,25).map(auditView);
    return {totals,reserve:(totals.spent*100-totals.allocated)/100,fund:globalFund(totals)/100,opening,recorded,selected,difference,
      reconciled,auditSince:first?Number(first.created_at_ms):null,rows,nextBeforeSpent:page.length>25?rows[24].spentAfter:null};
  },{isolationLevel:"repeatable read"});
}

// Blackjack never touches the Jacaré prize fund. It uses the same wallet, with an independent ledger.
type Membership={room_id:string|null;request_id:string|null};
async function lockMember(tx:Tx,id:number){
  await tx.execute(sql`INSERT IGNORE INTO jacare_blackjack_members_v1(customer_id) VALUES(${id})`);
  const [rows]=await tx.execute(sql`SELECT room_id,request_id FROM jacare_blackjack_members_v1 WHERE customer_id=${id} FOR UPDATE`);
  const member=(rows as unknown as Membership[])[0];
  if(!member)throw Error("demo_membership_missing");
  return member;
}
async function lockRoom(tx:Tx,id:string|null):Promise<Room|null>{
  if(!id)return null;
  const [rows]=await tx.execute(sql`SELECT state_json FROM jacare_blackjack_rooms_v1 WHERE id=${id} FOR UPDATE`);
  const row=(rows as unknown as {state_json:string}[])[0];
  return row?JSON.parse(row.state_json) as Room:null;
}
async function adjustWallet(tx:Tx,id:number,deltaHalf:number){
  const w=await wallet(tx,id);
  const halfTotal=w.half+deltaHalf;
  const balance=Number(w.row.balance)+Math.floor(halfTotal/2);
  const half=((halfTotal%2)+2)%2;
  if(!Number.isSafeInteger(balance)||balance<0||balance>MAX_BALANCE)throw new TRPCError({code:"BAD_REQUEST",message:"Saldo fictício insuficiente ou limite de saldo atingido."});
  await tx.execute(sql`UPDATE jacare_demo_daily_v3 SET balance=${balance} WHERE customer_id=${id}`);
  await tx.execute(sql`INSERT INTO jacare_demo_half_v1(customer_id,half_credit) VALUES(${id},${half}) ON DUPLICATE KEY UPDATE half_credit=${half}`);
}
async function saveBlackjack(tx:Tx,room:Room,before:Room["phase"]){
  if(room.phase==="finished"&&before!=="finished"){
    const humans=[...room.seats].sort((a,b)=>a.customerId-b.customerId);
    for(const s of humans){
      if(s.outcome===null)throw Error("unsettled_demo_hand");
      // Unique ledger entry and wallet update in the same transaction, under the room lock.
      await tx.execute(sql`INSERT INTO jacare_blackjack_ledger_v1(room_id,customer_id,cost,payout_half,outcome) VALUES(${room.id},${s.customerId},${s.cost},${s.payoutHalf},${s.outcome})`);
      await adjustWallet(tx,s.customerId,s.payoutHalf);
    }
  }
  const json=JSON.stringify(room);
  await tx.execute(sql`UPDATE jacare_blackjack_rooms_v1 SET phase=${room.phase},state_json=${json} WHERE id=${room.id}`);
}
async function refreshRoom(tx:Tx,room:Room|null){
  if(room&&expireTurn(room,Date.now()))await saveBlackjack(tx,room,"playing");
  return room;
}
async function blackjackView(tx:Tx,id:number,room:Room|null){
  const w=await wallet(tx,id);
  return {balance:Number(w.row.balance)+w.half/2,nextGrantAt:Number(w.row.next_grant_at),serverNow:w.now,room:room?publicRoom(room,id):null};
}
type BlackjackCommand={kind:"join";requestId:string;mode:Mode;cost:number}|{kind:"action";roomId:string;revision:number;action:"start"|"hit"|"stand"|"leave"}|{kind:"status"};
async function blackjack(id:number,command:BlackjackCommand){
  const db=await storage();
  // Read the room and its settled wallet in a single consistent snapshot.
  // No credit writes on the common poll path. Due grants, missing wallets
  // and expired turns always fall back to the existing transactional path.
  if(command.kind==="status"){
    type Snapshot={balance:number|string;next_grant_at:number|string;half_credit:number|string;state_json:string|null};
    const [rows]=await db.execute(sql`SELECT w.balance,w.next_grant_at,COALESCE(h.half_credit,0) AS half_credit,r.state_json
      FROM jacare_demo_daily_v3 w
      LEFT JOIN jacare_demo_half_v1 h ON h.customer_id=w.customer_id
      LEFT JOIN jacare_blackjack_members_v1 m ON m.customer_id=w.customer_id
      LEFT JOIN jacare_blackjack_rooms_v1 r ON r.id=m.room_id
      WHERE w.customer_id=${id} LIMIT 1`);
    const row=(rows as unknown as Snapshot[])[0];
    if(row){
      const now=Date.now(),half=Number(row.half_credit),refill=dailyGrant(Number(row.balance),Number(row.next_grant_at),now);
      if(half!==0&&half!==1)throw Error("invalid_half_credit");
      const room=row.state_json?JSON.parse(row.state_json) as Room:null;
      const due=room?.mode==="multiplayer"&&room.phase==="playing"&&room.deadline!==null&&now>=room.deadline;
      if(!refill.granted&&!due){
        return {balance:refill.balance+half/2,nextGrantAt:refill.nextGrantAt,serverNow:now,room:room?publicRoom(room,id):null};
      }
    }
  }
  return db.transaction(async tx=>{
    // One lock order for every Blackjack operation, including concurrent room joins and settlement.
    await tx.execute(sql`SELECT id FROM jacare_blackjack_match_v1 WHERE id=1 FOR UPDATE`);
    const member=await lockMember(tx,id);
    let room=await refreshRoom(tx,await lockRoom(tx,member.room_id));
    if(command.kind==="status")return blackjackView(tx,id,room);
    if(command.kind==="join"){
      const [seen]=await tx.execute(sql`SELECT request_id FROM jacare_blackjack_requests_v1 WHERE customer_id=${id} AND request_id=${command.requestId}`);
      const seenRows=seen as unknown as {request_id:string}[];
      if(seenRows.length||member.request_id===command.requestId)return blackjackView(tx,id,room);
      await tx.execute(sql`INSERT INTO jacare_blackjack_requests_v1(customer_id,request_id) VALUES(${id},${command.requestId})`);
      // Remember no-op joins as well: a delayed retry must never debit credits
      // or create a new round after the original room has ended.
      if(room&&(room.phase==="waiting"||room.phase==="playing"))return blackjackView(tx,id,room);
      const mode=command.mode;
      if(mode==="multiplayer"){
        const [open]=await tx.execute(sql`SELECT state_json FROM jacare_blackjack_rooms_v1 WHERE mode='multiplayer' AND phase='waiting' AND JSON_LENGTH(state_json, '$.seats')<5 ORDER BY created_at,id LIMIT 1 FOR UPDATE`);
        const first=(open as unknown as {state_json:string}[])[0];
        room=first?JSON.parse(first.state_json) as Room:null;
        if(room&&room.seats.length>=5)room=null;
      }else room=null;
      if(!room){
        room={id:randomUUID(),mode,phase:"waiting",revision:0,seats:[],dealer:[],deck:[],turn:null,deadline:null};
        await tx.execute(sql`INSERT INTO jacare_blackjack_rooms_v1(id,mode,phase,state_json) VALUES(${room.id},${mode},'waiting',${JSON.stringify(room)})`);
      }
      await adjustWallet(tx,id,-command.cost*2);
      room.seats.push(newSeat(id,command.cost));
      room.revision++;
      await tx.execute(sql`UPDATE jacare_blackjack_members_v1 SET room_id=${room.id},request_id=${command.requestId} WHERE customer_id=${id}`);
      if(mode!=="multiplayer")beginBlackjack(room,shuffledDeck(draw),Date.now());
      await saveBlackjack(tx,room,"waiting");
      return blackjackView(tx,id,room);
    }
    if(!room||room.id!==command.roomId||room.revision!==command.revision)return blackjackView(tx,id,room);
    const before=room.phase;
    if(command.action==="leave"){
      if(room.phase!=="waiting")throw new TRPCError({code:"BAD_REQUEST",message:"Conclua a mão em andamento antes de sair da mesa."});
      const seat=room.seats.find(s=>s.customerId===id);
      if(!seat)throw Error("not_your_room");
      await adjustWallet(tx,id,seat.cost*2);
      room.seats=room.seats.filter(s=>s.customerId!==id);room.revision++;
      if(!room.seats.length)room.phase="cancelled";
      await tx.execute(sql`UPDATE jacare_blackjack_members_v1 SET room_id=NULL WHERE customer_id=${id}`);
      await saveBlackjack(tx,room,before);
      return blackjackView(tx,id,null);
    }
    if(command.action==="start"){
      if(room.mode!=="multiplayer"||room.phase!=="waiting"||room.seats.length<2)throw new TRPCError({code:"BAD_REQUEST",message:"Aguarde pelo menos dois jogadores."});
      beginBlackjack(room,shuffledDeck(draw),Date.now());
    }else{
      if(room.phase!=="playing"||room.turn===null||room.seats[room.turn].customerId!==id)throw new TRPCError({code:"BAD_REQUEST",message:"Não é sua vez."});
      playBlackjack(room,id,command.action,Date.now());
    }
    await saveBlackjack(tx,room,before);
    return blackjackView(tx,id,room);
  },{isolationLevel:"read committed"});
}
async function blackjackStats(){
  const db=await storage();
  const [rows]=await db.execute(sql`SELECT COUNT(*) AS hands,COALESCE(SUM(cost),0) AS spent,COALESCE(SUM(payout_half),0) AS paid_half FROM jacare_blackjack_ledger_v1`);
  const r=(rows as unknown as {hands:number|string;spent:number|string;paid_half:number|string}[])[0];
  const hands=Number(r.hands),spent=Number(r.spent),paid=Number(r.paid_half)/2;
  return {hands,spent,paid,net:spent-paid,margin:spent?(spent-paid)*100/spent:0};
}

// Explicit, audited support/QA grants only. Never select or reward a player by gambling outcomes.
// Technical storage bound of the existing INT UNSIGNED audit column, not a daily allowance.
const ADMIN_GRANT_MAX=4294967295;
const grantInput=z.object({
  customerId:z.number().int().positive().max(2147483647),
  credits:z.number().int().min(1).max(ADMIN_GRANT_MAX),
  reason:z.string().trim().min(3).max(240),
  requestId:z.string().uuid(),
  editPassword:z.string().min(1).max(256)
});
type GrantInput=z.infer<typeof grantInput>;
type GrantRow={request_id:string;customer_id:number|string;credits:number|string;reason:string;operator_id:string;balance_before_whole:number|string;balance_after_whole:number|string;half_credit:number|string;created_at_ms:number|string};
function grantView(row:GrantRow){
  return {requestId:row.request_id,customerId:Number(row.customer_id),credits:Number(row.credits),reason:row.reason,operator:row.operator_id,balanceBefore:Number(row.balance_before_whole)+Number(row.half_credit)/2,balanceAfter:Number(row.balance_after_whole)+Number(row.half_credit)/2,createdAt:Number(row.created_at_ms)};
}
function operatorFromCookie(header:string|undefined){
  try{
    const token=parseCookieHeader(header??"").admin_token,secret=getAdminJwtSecret();
    if(!token||!secret)throw Error("missing_admin_session");
    const payload=jwt.verify(token,secret);
    if(typeof payload==="string"||payload.role!=="admin"||typeof payload.sub!=="string"||!payload.sub.trim()||payload.sub.length>128)throw Error("invalid_operator");
    return payload.sub;
  }catch{throw new TRPCError({code:"FORBIDDEN",message:"Sessão administrativa inválida. Entre novamente."});}
}
async function findGrantCustomers(query:string){
  const db=await storage();
  const raw=query.trim(),digits=raw.replace(/\D/g,"");
  const numericInput=/^[0-9+().\s-]+$/.test(raw)&&digits.length>0;
  const conditions:ReturnType<typeof sql>[]=[];
  if(numericInput){
    if(/^\d+$/.test(raw)){
      const n=Number(digits);
      if(Number.isSafeInteger(n)&&n>0&&n<=2147483647)conditions.push(sql`(customerNumber=${n} OR id=${n})`);
    }
    const local=(digits.length===12||digits.length===13)&&digits.startsWith("55")?digits.slice(2):digits;
    if(local.length===10||local.length===11)conditions.push(sql`REGEXP_REPLACE(COALESCE(phone,''),'[^0-9]','') IN (${local},${"55"+local})`);
    if(digits.length===11)conditions.push(sql`REGEXP_REPLACE(COALESCE(cpf,''),'[^0-9]','')=${digits}`);
  }else{
    conditions.push(sql`LOCATE(${raw},name)>0`);
  }
  if(!conditions.length)return [];
  const filter=sql.join(conditions,sql` OR `);
  const [rows]=await db.execute(sql`SELECT id,customerNumber,name FROM customers WHERE deletedAt IS NULL AND COALESCE(blocked,0)=0 AND (${filter}) ORDER BY name,id LIMIT 20`);
  return (rows as unknown as {id:number;customerNumber:number|null;name:string}[]).map(c=>({id:Number(c.id),customerNumber:c.customerNumber===null?null:Number(c.customerNumber),name:c.name}));
}
async function adminGrantHistory(id:number){
  const db=await storage();
  const [rows]=await db.execute(sql`SELECT request_id,customer_id,credits,reason,operator_id,balance_before_whole,balance_after_whole,half_credit,created_at_ms FROM jacare_demo_admin_grants_v1 WHERE customer_id=${id} ORDER BY created_at_ms DESC,request_id DESC LIMIT 50`);
  return (rows as unknown as GrantRow[]).map(grantView);
}
async function grantCredits(input:GrantInput,operator:string){
  const db=await storage();
  return db.transaction(async tx=>{
    const id=input.customerId;
    // Serialize all grants for this recipient; the existing wallet row lock also serializes both games.
    const [customers]=await tx.execute(sql`SELECT id FROM customers WHERE id=${id} AND deletedAt IS NULL AND COALESCE(blocked,0)=0 FOR UPDATE`);
    const customerRows=customers as unknown as {id:number}[];
    if(!customerRows.length)throw new TRPCError({code:"NOT_FOUND",message:"Cliente ativo não localizado."});
    const [existingRows]=await tx.execute(sql`SELECT request_id,customer_id,credits,reason,operator_id,balance_before_whole,balance_after_whole,half_credit,created_at_ms FROM jacare_demo_admin_grants_v1 WHERE request_id=${input.requestId}`);
    const existing=(existingRows as unknown as GrantRow[])[0];
    if(existing){
      if(Number(existing.customer_id)!==id||Number(existing.credits)!==input.credits||existing.reason!==input.reason||existing.operator_id!==operator)throw new TRPCError({code:"CONFLICT",message:"Esta solicitação já pertence a outra operação."});
      return {...grantView(existing),duplicate:true};
    }
    const w=await wallet(tx,id);
    const before=Number(w.row.balance),after=before+input.credits;
    if(!Number.isSafeInteger(after)||after>MAX_BALANCE)throw new TRPCError({code:"BAD_REQUEST",message:"Limite da carteira fictícia atingido."});
    await tx.execute(sql`INSERT INTO jacare_demo_admin_grants_v1(request_id,customer_id,credits,reason,operator_id,balance_before_whole,balance_after_whole,half_credit,created_at_ms) VALUES(${input.requestId},${id},${input.credits},${input.reason},${operator},${before},${after},${w.half},${w.now})`);
    await tx.execute(sql`UPDATE jacare_demo_daily_v3 SET balance=${after} WHERE customer_id=${id}`);
    return {...grantView({request_id:input.requestId,customer_id:id,credits:input.credits,reason:input.reason,operator_id:operator,balance_before_whole:before,balance_after_whole:after,half_credit:w.half,created_at_ms:w.now}),duplicate:false};
  },{isolationLevel:"read committed"});
}
// The lobby visibility is independent of the wallet and active sessions.
const gameVisibilitySchema=z.array(z.enum(H2_GAME_IDS)).max(H2_GAME_IDS.length).refine(ids=>new Set(ids).size===ids.length);
const gameVisibilityKey="h2_games_lobby_visibility";
async function readGameVisibility(){
  const db=await getDb();
  if(!db)throw new TRPCError({code:"SERVICE_UNAVAILABLE",message:"Não foi possível consultar os jogos disponíveis."});
  const rows=await db.select({value:siteSettings.settingValue}).from(siteSettings).where(eq(siteSettings.settingKey,gameVisibilityKey)).limit(1);
  return {games:normalizeGameVisibility(rows.length?rows[0].value:undefined)};
}
const humanTrucoGame=z.enum(["truco-paulista","truco-mineiro"]);
const humanTrucoAction=z.discriminatedUnion("type",[
  z.object({type:z.literal("card"),cardId:z.string().min(1).max(80)}),
  z.object({type:z.literal("raise")}),z.object({type:z.literal("accept")}),z.object({type:z.literal("run")}),
  z.object({type:z.literal("next")}),z.object({type:z.literal("forfeit")}),
]);
const roomRevision={roomId:z.string().uuid(),revision:z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)};
const humanTrucoCommand=z.discriminatedUnion("kind",[
  z.object({kind:z.literal("status")}),z.object({kind:z.literal("join"),requestId:z.string().uuid(),stake:z.number().int().min(0).max(50).optional()}),
  z.object({kind:z.literal("start"),...roomRevision}),z.object({kind:z.literal("leave"),...roomRevision}),
  z.object({kind:z.literal("act"),...roomRevision,action:humanTrucoAction}),
]);
const humanTableGame=z.enum(["poker","domino","tranca"]);
const pieceId=z.string().min(1).max(80),pieceIds=z.array(pieceId).max(104);
const humanTableAction=z.discriminatedUnion("type",[
 z.object({type:z.literal("poker-draw"),ids:z.array(pieceId).max(5)}),
 z.object({type:z.literal("domino-place"),id:pieceId,side:z.enum(["left","right"])}),
 z.object({type:z.literal("domino-draw")}),z.object({type:z.literal("domino-pass")}),
 z.object({type:z.literal("tranca-draw")}),
 z.object({type:z.literal("tranca-pile"),ids:pieceIds,target:z.number().int().positive().optional()}),
 z.object({type:z.literal("tranca-meld"),ids:pieceIds,target:z.number().int().positive().optional()}),
 z.object({type:z.literal("tranca-discard"),id:pieceId}),
 z.object({type:z.literal("forfeit")}),
]);
const humanTableCommand=z.discriminatedUnion("kind",[
 z.object({kind:z.literal("status")}),z.object({kind:z.literal("join"),requestId:z.string().uuid(),stake:z.number().int().min(0).max(50).optional()}),
 z.object({kind:z.literal("start"),...roomRevision}),z.object({kind:z.literal("leave"),...roomRevision}),
 z.object({kind:z.literal("act"),...roomRevision,action:humanTableAction}),
]);
const sharedDrawGame=z.enum(["roulette","jacare"]);
const sharedDrawAction=z.discriminatedUnion("type",[
 z.object({type:z.literal("predict"),choice:z.enum(["red","black","green","fish","duck","turtle","croc","bonus"])}),
 z.object({type:z.literal("forfeit")}),
]);
const sharedDrawCommand=z.discriminatedUnion("kind",[
 z.object({kind:z.literal("status")}),z.object({kind:z.literal("join"),requestId:z.string().uuid(),stake:z.number().int().min(0).max(50).optional()}),
 z.object({kind:z.literal("start"),...roomRevision}),z.object({kind:z.literal("leave"),...roomRevision}),
 z.object({kind:z.literal("act"),...roomRevision,action:sharedDrawAction}),
]);
export const jacareDemoRouter=router({
  sharedDraw:publicProcedure.input(sessionInput.extend({game:sharedDrawGame,mode:z.enum(["solo","multiplayer"]).optional(),command:sharedDrawCommand})).mutation(async({input})=>{
    const id=await customerId(input.cpToken);
    const visible=input.command.kind==="join"||input.command.kind==="start"?(await readGameVisibility()).games.includes(input.game):true;
    await storage();
    return sharedDraw(id,input.game,input.command,visible,adjustWallet,input.mode==="solo");
  }),
  humanTable:publicProcedure.input(sessionInput.extend({game:humanTableGame,mode:z.enum(["solo","multiplayer"]).optional(),command:humanTableCommand})).mutation(async({input})=>{
    const id=await customerId(input.cpToken);
    const visible=input.command.kind==="join"||input.command.kind==="start"?(await readGameVisibility()).games.includes(input.game):true;
    await storage();
    return humanTable(id,input.game,input.command,visible,adjustWallet,input.mode==="solo");
  }),
  humanTruco:publicProcedure.input(sessionInput.extend({game:humanTrucoGame,mode:z.enum(["solo","multiplayer"]).optional(),command:humanTrucoCommand})).mutation(async({input})=>{
    const id=await customerId(input.cpToken);
    const visible=input.command.kind==="join"||input.command.kind==="start"?(await readGameVisibility()).games.includes(input.game):true;
    await storage();
    return humanTruco(id,input.game,input.command,visible,adjustWallet,input.mode==="solo");
  }),
  lobbyVisibility:publicProcedure.query(readGameVisibility),
  setLobbyVisibility:adminProcedure.input(z.object({games:gameVisibilitySchema})).mutation(async({input})=>{
    const db=await getDb();
    if(!db)throw new TRPCError({code:"SERVICE_UNAVAILABLE",message:"Configuração indisponível."});
    const games=H2_GAME_IDS.filter(id=>input.games.includes(id));
    await db.insert(siteSettings).values({settingKey:gameVisibilityKey,settingValue:JSON.stringify(games)}).onDuplicateKeyUpdate({set:{settingValue:JSON.stringify(games)}});
    const saved=await readGameVisibility();
    if(JSON.stringify(saved.games)!==JSON.stringify(games))throw new TRPCError({code:"CONFLICT",message:"Outra alteração ocorreu. Atualize o painel e confirme novamente."});
    return saved;
  }),
  gamePresence:publicProcedure.input(sessionInput.extend({game:gameActivityGame,engaged:z.boolean()})).mutation(async({input})=>recordGameActivity(await customerId(input.cpToken),input.game,input.engaged)),
  gameActivity:adminProcedure.input(gameActivityFilter).query(({input})=>gameActivityOverview(input)),
  gameActivityRounds:adminProcedure.input(gameActivityDetailInput).query(async({input})=>{await storage();return gameActivityRounds(input.id);}),
  adminConfig:adminProcedure.query(getConfig),
  roundAudit:adminProcedure.input(auditInput).query(({input})=>auditRounds(input)),
  grantCustomers:adminProcedure.input(z.object({query:z.string().trim().min(1).max(128).refine(v=>/^\d+$/.test(v)||v.length>=3,"Informe nome, telefone, CPF ou número do cadastro.")})).query(({input})=>findGrantCustomers(input.query)),
  grantHistory:adminProcedure.input(z.object({customerId:z.number().int().positive().max(2147483647)})).query(({input})=>adminGrantHistory(input.customerId)),
  grantExtra:adminProcedure.input(grantInput).mutation(({input,ctx})=>{
    if(!isLoanEditPasswordValid(input.editPassword))throw new TRPCError({code:"FORBIDDEN",message:"Senha interna inválida."});
    return grantCredits(input,operatorFromCookie(ctx.req?.headers?.cookie));
  }),
  blackjackAdmin:adminProcedure.query(blackjackStats),
  blackjackStatus:publicProcedure.input(sessionInput).mutation(async({input})=>blackjack(await customerId(input.cpToken),{kind:"status"})),
  blackjackJoin:publicProcedure.input(sessionInput.extend({requestId:z.string().uuid(),mode:z.enum(["solo","multiplayer"]),cost:z.number().int().min(1).max(50)})).mutation(async({input})=>blackjack(await customerId(input.cpToken),{kind:"join",requestId:input.requestId,mode:input.mode,cost:input.cost})),
  blackjackAction:publicProcedure.input(sessionInput.extend({roomId:z.string().uuid(),revision:z.number().int().nonnegative(),action:z.enum(["start","hit","stand","leave"])})).mutation(async({input})=>blackjack(await customerId(input.cpToken),{kind:"action",roomId:input.roomId,revision:input.revision,action:input.action})),
  update:adminProcedure.input(z.object({housePercent:z.number().int().min(0).max(100),editPassword:z.string().min(1).max(256)})).mutation(async({input})=>{
    if(!isLoanEditPasswordValid(input.editPassword))throw new TRPCError({code:"FORBIDDEN",message:"Senha interna inválida."});
    const db=await storage();
    await db.execute(sql`INSERT INTO jacare_demo_config(id,house_percent) VALUES(1,${input.housePercent}) ON DUPLICATE KEY UPDATE house_percent=${input.housePercent}`);
    const saved=await getConfig();
    if(saved.housePercent!==input.housePercent)throw new TRPCError({code:"CONFLICT",message:"Alteração não confirmada."});
    return saved;
  }),
  status:publicProcedure.input(sessionInput).mutation(async({input})=>applyDaily(await customerId(input.cpToken))),
  spin:publicProcedure.input(sessionInput.extend({sequence:z.number().int().min(0).max(Number.MAX_SAFE_INTEGER-1),cost:z.number().int().min(1).max(50),terms:z.string().min(1).max(120),selectedLine:z.number().int().min(0).max(4).optional()})).mutation(async({input})=>applyDaily(await customerId(input.cpToken),input.cost,input.sequence,input.terms,input.selectedLine)),
});
