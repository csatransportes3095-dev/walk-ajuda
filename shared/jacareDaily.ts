// Virtual, free, non-redeemable credits only. No payment integration.
export const DAILY_CREDITS=1000;
export const DAY_MS=86400000;
export const TRANCHE_SIZE=1000;
export const MIN_COST=1;
export const MAX_COST=50;
export const MAX_BALANCE=Number.MAX_SAFE_INTEGER-100000;
export const ANIMALS=["fish","duck","turtle","croc","bonus"] as const;
export type Animal=typeof ANIMALS[number];
export type Ticket={kind:Animal;reward:number};
export type Line=readonly [number,number,number,number];
export const PAYLINES:readonly Line[]=[[0,0,0,0],[1,1,1,1],[2,2,2,2],[0,1,1,0],[2,1,1,2]];
export const PRIZE_TABLE=[
  {kind:"fish",count:100,base:1},
  {kind:"duck",count:30,base:3},
  {kind:"turtle",count:10,base:10},
  {kind:"croc",count:3,base:40},
  {kind:"bonus",count:1,base:190},
] as const;
export type DemoResult={cost:number;reward:number;symbol:Animal|null;line:number|null;board:Animal[][];awards:{kind:Animal;count:number;reward:number}[]};
export function rewardBudget(percent:number){
  if(!Number.isInteger(percent)||percent<0||percent>100)throw Error("invalid_percent");
  return 1000-percent*10;
}
export function paytable(percent:number){
  const budget=rewardBudget(percent);
  let used=0;
  return PRIZE_TABLE.map((entry,i)=>{
    const reward=i===PRIZE_TABLE.length-1?budget-used:Math.floor(entry.base*budget/600);
    used+=entry.count*reward;
    return {...entry,reward};
  });
}
export function createTickets(percent:number,random:(upper:number)=>number):Ticket[]{
  const tickets:Ticket[]=paytable(percent).flatMap(entry=>Array.from({length:entry.count},()=>({kind:entry.kind,reward:entry.reward})));
  while(tickets.length<TRANCHE_SIZE)tickets.push({kind:"fish",reward:0});
  for(let i=tickets.length-1;i>0;i--){
    const j=random(i+1);
    if(!Number.isInteger(j)||j<0||j>i)throw Error("invalid_random");
    [tickets[i],tickets[j]]=[tickets[j],tickets[i]];
  }
  return tickets;
}
export function validateTickets(input:unknown):Ticket[]{
  if(!Array.isArray(input)||input.length!==TRANCHE_SIZE||!input.every(t=>t&&ANIMALS.includes(t.kind)&&Number.isSafeInteger(t.reward)&&t.reward>=0&&t.reward<=1000))throw Error("invalid_tickets");
  return input as Ticket[];
}
export function dailyGrant(balance:number,nextAt:number,now:number){
  if(!Number.isSafeInteger(balance)||balance<0||!Number.isSafeInteger(nextAt)||nextAt<=0||!Number.isSafeInteger(now)||now<=0)throw Error("invalid_daily_grant");
  const periods=now>=nextAt?Math.floor((now-nextAt)/DAY_MS)+1:0;
  const granted=periods*DAILY_CREDITS;
  const nextBalance=balance+granted;
  const nextGrantAt=nextAt+periods*DAY_MS;
  if(!Number.isSafeInteger(nextBalance)||nextBalance>MAX_BALANCE||!Number.isSafeInteger(nextGrantAt))throw Error("demo_balance_limit");
  return {balance:nextBalance,nextGrantAt,granted};
}
// The display line identifies the most valuable tier in the aggregate result.
// It is not a second draw and never creates a second payout.
export function makeResult(tickets:Ticket[],random:(upper:number)=>number,selectedLine?:number):DemoResult{
  if(selectedLine!==undefined&&(!Number.isInteger(selectedLine)||selectedLine<0||selectedLine>=PAYLINES.length))throw Error("invalid_payline");
  if(!tickets.length||tickets.length>MAX_COST)throw Error("invalid_cost");
  const awards=ANIMALS.map(kind=>{
    const selected=tickets.filter(t=>t.kind===kind&&t.reward>0);
    return {kind,count:selected.length,reward:selected.reduce((sum,t)=>sum+t.reward,0)};
  }).filter(a=>a.count>0);
  const reward=awards.reduce((sum,a)=>sum+a.reward,0);
  const symbol=awards.length?awards[awards.length-1].kind:null;
  const line=symbol?(selectedLine??random(PAYLINES.length)):null;
  const filler=ANIMALS.filter(kind=>kind!=="bonus"&&kind!==symbol);
  // Different species between adjacent columns; no accidental matching line.
  const shift=random(filler.length);
  const board=Array.from({length:4},(_,col)=>Array.from({length:3},(_,row)=>filler[(col+row+shift)%filler.length]));
  if(symbol&&line!==null)PAYLINES[line].forEach((row,col)=>{board[col][row]=symbol;});
  return {cost:tickets.length,reward,symbol,line,board,awards};
}

// Fixed multipliers for the recreational, globally funded demonstration.
// A hundredth of a virtual credit is the accounting unit; wallet payouts are integers.
// Keep the legacy scale for immutable historical audit receipts.
export const LEGACY_ODDS_SCALE=60000;
export const ODDS_SCALE=600000;
// Lower-variance recreational distribution. Preserve all prize multipliers and
// the same expected gross return when all prizes are funded. These weights
// are independent of individual history; legacy ticket pools remain unchanged.
const GLOBAL_PRIZE_COUNTS=[2200,1000,30,3,2] as const;
export type GlobalTotals={spent:number;allocated:number;paid:number};
export function globalFund(totals:GlobalTotals){
  const {spent,allocated,paid}=totals;
  if(![spent,allocated,paid].every(n=>Number.isSafeInteger(n)&&n>=0)||!Number.isSafeInteger(spent*100)||!Number.isSafeInteger(paid*100)||allocated>spent*100||paid*100>allocated)throw Error("invalid_global_totals");
  return allocated-paid*100;
}
export function multiplierTable(percent:number){
  rewardBudget(percent);
  return PRIZE_TABLE.map((t,i)=>({kind:t.kind,multiplier:t.base,weight:GLOBAL_PRIZE_COUNTS[i]*(100-percent)}));
}
export function quoteRound(fund:number,percent:number,cost:number,selectedLine?:number){
  if(selectedLine!==undefined&&(!Number.isInteger(selectedLine)||selectedLine<0||selectedLine>=PAYLINES.length))throw Error("invalid_payline");
  if(!Number.isSafeInteger(fund)||fund<0||!Number.isInteger(cost)||cost<MIN_COST||cost>MAX_COST)throw Error("invalid_global_quote");
  const available=fund+cost*(100-percent);
  if(!Number.isSafeInteger(available))throw Error("invalid_global_quote");
  const table=multiplierTable(percent).map(t=>({...t,payout:t.multiplier*cost,eligible:available>=t.multiplier*cost*100,activeWeight:available>=t.multiplier*cost*100?t.weight:0}));
  const winWeight=table.reduce((sum,t)=>sum+t.activeWeight,0);
  // Confirm the exact distribution shown to the player; don't settle a changed quote.
  const terms=(selectedLine===undefined?"v2:":"v3:"+selectedLine+":")+percent+":"+cost+":"+table.map(t=>t.activeWeight).join(",");
  return {table,winWeight,terms,available};
}
export function settleGlobal(totals:GlobalTotals,percent:number,cost:number,random:(upper:number)=>number,selectedLine?:number){
  const quote=quoteRound(globalFund(totals),percent,cost,selectedLine);
  const draw=random(ODDS_SCALE);
  if(!Number.isInteger(draw)||draw<0||draw>=ODDS_SCALE)throw Error("invalid_random");
  let remaining=draw;
  let winner:typeof quote.table[number]|undefined;
  for(const entry of quote.table){
    if(remaining<entry.activeWeight){winner=entry;break;}
    remaining-=entry.activeWeight;
  }
  // Ineligible prize categories have zero probability. Their weights are not reassigned.
  const old=makeResult([{kind:winner?.kind??"fish",reward:winner?.payout??0}],random,selectedLine);
  const result={...old,cost,mode:"global-multiplier-v1" as const};
  const next={spent:totals.spent+cost,allocated:totals.allocated+cost*(100-percent),paid:totals.paid+result.reward};
  globalFund(next);
  // Completed draw index for server-side auditing, never a prediction of future rounds.
  return {result,next,draw};
}
