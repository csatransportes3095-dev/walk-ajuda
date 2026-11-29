import { describe,it,expect } from "vitest";
import { DAY_MS,ANIMALS,PAYLINES,createTickets,dailyGrant,makeResult,paytable,validateTickets } from "./jacareDaily";
describe("Daily credits and demo prize accounting",()=>{
  it("credits exactly 1,000 every elapsed day, including missed days",()=>{
    const now=Date.UTC(2026,10,29),next=now+DAY_MS;
    expect(dailyGrant(400,next,now)).toEqual({balance:400,nextGrantAt:next,granted:0});
    expect(dailyGrant(400,next,next)).toEqual({balance:1400,nextGrantAt:next+DAY_MS,granted:1000});
    expect(dailyGrant(400,next,next+2*DAY_MS+123)).toEqual({balance:3400,nextGrantAt:next+3*DAY_MS,granted:3000});
  });
  it("conserves the virtual distribution for all permitted settings",()=>{
    for(let p=0;p<=100;p++){
      const pool=createTickets(p,()=>0);
      expect(validateTickets(pool)).toHaveLength(1000);
      expect(pool.reduce((sum,t)=>sum+t.reward,0)).toBe(1000-10*p);
      expect(paytable(p).reduce((sum,t)=>sum+t.count*t.reward,0)).toBe(1000-10*p);
      expect(pool.every(t=>ANIMALS.includes(t.kind)&&t.reward>=0)).toBe(true);
    }
  });
  it("illustrates only the highest category and sums all awarded items",()=>{
    for(let l=0;l<PAYLINES.length;l++){
      const result=makeResult([{kind:"fish",reward:1},{kind:"croc",reward:40},{kind:"bonus",reward:190}],n=>n===PAYLINES.length?l:0);
      expect(result.reward).toBe(231);
      expect(result.symbol).toBe("bonus");
      expect(result.line).toBe(l);
      expect(result.board).toHaveLength(4);
      expect(PAYLINES[l].every((r,c)=>result.board[c][r]==="bonus")).toBe(true);
    }
    const loss=makeResult([{kind:"fish",reward:0}],()=>0);
    expect(loss).toMatchObject({reward:0,symbol:null,line:null,awards:[]});
  });
});
