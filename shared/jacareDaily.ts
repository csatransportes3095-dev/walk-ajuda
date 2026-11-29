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
export function makeResult(tickets:Ticket[],random:(upper:number)=>number):DemoResult{
  if(!tickets.length||tickets.length>MAX_COST)throw Error("invalid_cost");
  const awards=ANIMALS.map(kind=>{
    const selected=tickets.filter(t=>t.kind===kind&&t.reward>0);
    return {kind,count:selected.length,reward:selected.reduce((sum,t)=>sum+t.reward,0)};
  }).filter(a=>a.count>0);
  const reward=awards.reduce((sum,a)=>sum+a.reward,0);
  const symbol=awards.length?awards[awards.length-1].kind:null;
  const line=symbol?random(PAYLINES.length):null;
  const filler=ANIMALS.filter(kind=>kind!=="bonus"&&kind!==symbol);
  // Different species between adjacent columns; no accidental matching line.
  const shift=random(filler.length);
  const board=Array.from({length:4},(_,col)=>Array.from({length:3},(_,row)=>filler[(col+row*0+shift)%filler.length]));
  if(symbol&&line!==null)PAYLINES[line].forEach((row,col)=>{board[col][row]=symbol;});
  return {cost:tickets.length,reward,symbol,line,board,awards};
}
