import { describe,it,expect } from "vitest";
import { demoPrizePool,demoBudget,demoStats,shuffleDemoPool,parseHousePercent } from "./jacareDemo";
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
