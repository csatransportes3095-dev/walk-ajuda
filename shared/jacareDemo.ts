// Recreational simulation. Credits cannot be purchased, transferred or redeemed.
export const DEMO_CREDITS=1000;
export const DEMO_COST=10;
export const DEMO_ROUNDS=DEMO_CREDITS/DEMO_COST;
export const DEFAULT_HOUSE_PERCENT=40;
export const JACARE_CONFIG_KEY="jacare_demo_house_percent_v1";
export function parseHousePercent(raw:unknown):number{
  if(raw===null||raw===undefined||raw==="")return DEFAULT_HOUSE_PERCENT;
  const n=typeof raw==="string"&&/^\d{1,3}$/.test(raw)?Number(raw):raw;
  if(typeof n!=="number"||!Number.isInteger(n)||n<0||n>100)throw new Error("invalid_house_percent");
  return n;
}
export function demoBudget(housePercent:number){
  const house=DEMO_CREDITS*parseHousePercent(housePercent)/100;
  return {house,rewards:DEMO_CREDITS-house};
}
export function demoPrizePool(housePercent:number){
  const {rewards}=demoBudget(housePercent);
  const weights=[...Array(10).fill(10),...Array(6).fill(25),...Array(3).fill(50),200] as number[];
  let assigned=0;
  const prizes=weights.map((w,i)=>{
    const amount=i===weights.length-1?rewards-assigned:Math.floor(rewards*w/600);
    assigned+=amount;return amount;
  });
  return [...prizes,...Array(DEMO_ROUNDS-prizes.length).fill(0)] as number[];
}
export function shuffleDemoPool(pool:number[],randomIndex:(upper:number)=>number){
  const result=[...pool];
  for(let i=result.length-1;i>0;i--){
    const j=randomIndex(i+1);
    if(!Number.isInteger(j)||j<0||j>i)throw new Error("invalid_shuffle_index");
    [result[i],result[j]]=[result[j],result[i]];
  }
  return result;
}
export function demoStats(pool:number[],round:number){
  return {round,remaining:DEMO_CREDITS-round*DEMO_COST,score:pool.slice(0,round).reduce((a,b)=>a+b,0),last:round?pool[round-1]:null,complete:round===DEMO_ROUNDS};
}

/** The highest positive unit in the already-shuffled pool is the bonus.
 * Its reward is part of the existing budget, never an additional credit.
 */
export function demoRoundResult(pool:number[],from:number,to:number){
  if(!Number.isInteger(from)||!Number.isInteger(to)||from<0||to<=from||to>pool.length)throw new Error("invalid_demo_round");
  const selected=pool.slice(from,to);
  const max=Math.max(0,...pool);
  return {reward:selected.reduce((sum,n)=>sum+n,0),bonus:max>0&&selected.includes(max)};
}
