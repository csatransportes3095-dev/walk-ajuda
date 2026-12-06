import { describe,it,expect } from "vitest";
import { demoPrizePool,demoBudget,demoStats,shuffleDemoPool,parseHousePercent,demoRoundResult } from "./jacareDemo";
describe("Jacaré Dourado fictional cycle",()=>{
  it("defaults to 600 reward credits and 400 reserve",()=>{
    expect(demoBudget(40)).toEqual({house:400,rewards:600});
    expect(demoPrizePool(40).reduce((a,b)=>a+b,0)).toBe(600);
  });
  it("conserves the budget for every allowed percentage",()=>{
    for(let p=0;p<=100;p++){
      const pool=demoPrizePool(p);
      expect(pool).toHaveLength(100);
      expect(pool.every(n=>Number.isSafeInteger(n)&&n>=0)).toBe(true);
      expect(pool.reduce((a,b)=>a+b,0)).toBe(1000-10*p);
      const shuffled=shuffleDemoPool(pool,()=>0);
      expect(demoStats(shuffled,100)).toMatchObject({remaining:0,score:1000-10*p,complete:true});
      expect([...shuffled].sort((a,b)=>a-b)).toEqual([...pool].sort((a,b)=>a-b));
    }
  });
  it("rejects invalid settings",()=>{
    for(const n of [-1,101,2.5,"bad"])expect(()=>parseHousePercent(n)).toThrow();
  });
});

describe("Bonus and selectable demo costs",()=>{
  it("does not increase the pool or multiply already allocated rewards",()=>{
    for(let p=0;p<=100;p++){
      const pool=shuffleDemoPool(demoPrizePool(p),()=>0);
      let total=0,bonuses=0;
      for(let from=0;from<100;){
        const to=Math.min(100,from+(from%3===0?5:from%3===1?2:1));
        const result=demoRoundResult(pool,from,to);
        total+=result.reward;
        bonuses+=Number(result.bonus);
        from=to;
      }
      expect(total).toBe(1000-10*p);
      expect(bonuses).toBe(p===100?0:1);
    }
  });
  it("identifies the bonus only if the largest positive allocated prize is in the round",()=>{
    expect(demoRoundResult([0,25,200,10],0,2)).toEqual({reward:25,bonus:false});
    expect(demoRoundResult([0,25,200,10],2,4)).toEqual({reward:210,bonus:true});
    expect(demoRoundResult([0,0],0,2)).toEqual({reward:0,bonus:false});
  });
});
