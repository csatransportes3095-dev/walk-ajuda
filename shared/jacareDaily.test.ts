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

import { ODDS_SCALE,quoteRound,globalFund,settleGlobal } from "./jacareDaily";
describe("Collective virtual budget and fixed multipliers",()=>{
  it("quotes all five multipliers and disables unfunded prizes",()=>{
    expect(quoteRound(0,40,50).winWeight).toBe(0);
    expect(quoteRound(60000,40,50).table.map(t=>[t.payout,t.eligible])).toEqual([[50,true],[150,true],[500,true],[2000,false],[9500,false]]);
    expect(quoteRound(1000000,40,50).table.map(t=>t.payout)).toEqual([50,150,500,2000,9500]);
    expect(quoteRound(1000000,40,1).table.map(t=>t.payout)).toEqual([1,3,10,40,190]);
    expect(quoteRound(1000000,100,50).winWeight).toBe(0);
  });
  it("reduces variance without changing the fully funded expected gross return",()=>{
    const oldCounts=[100,30,10,3,1];
    for(let p=0;p<=100;p++){
      const q=quoteRound(1000000,p,50);
      const oldWin=oldCounts.reduce((a,b)=>a+b,0)*(100-p)/60000;
      const oldNet=oldCounts.slice(1).reduce((a,b)=>a+b,0)*(100-p)/60000;
      const net=q.table.filter(t=>t.multiplier>1).reduce((s,t)=>s+t.activeWeight,0)/ODDS_SCALE;
      expect(q.winWeight/ODDS_SCALE).toBeGreaterThanOrEqual(oldWin);
      expect(net).toBeGreaterThanOrEqual(oldNet);
      const oldSecondMoment=q.table.reduce((s,t,i)=>s+oldCounts[i]*(100-p)*t.multiplier**2,0)/60000;
      const newSecondMoment=q.table.reduce((s,t)=>s+t.activeWeight*t.multiplier**2,0)/ODDS_SCALE;
      expect(newSecondMoment).toBeLessThanOrEqual(oldSecondMoment);
      expect(q.table.reduce((s,t)=>s+t.activeWeight*t.multiplier,0)).toBe(6000*(100-p));
    }
    const q=quoteRound(1000000,10,1);
    expect(q.table.map(t=>t.activeWeight)).toEqual([198000,90000,2700,270,180]);
    expect(q.winWeight).toBe(291150);
    expect(q.terms.startsWith("v2:")).toBe(true);
    expect(quoteRound(0,10,50).winWeight).toBe(0);
  });
  it("uses the disclosed distribution, yields exact multipliers and draws only one winning line",()=>{
    const totals={spent:20000,allocated:1200000,paid:0};
    for(let p=0;p<=100;p++){
      const q=quoteRound(globalFund(totals),p,50);
      expect(q.table.reduce((s,t)=>s+t.activeWeight*t.multiplier,0)).toBe(6000*(100-p));
      expect(q.winWeight).toBeLessThan(ODDS_SCALE);
    }
    const q=quoteRound(globalFund(totals),40,50);
    let threshold=0;
    for(const entry of q.table){
      for(let line=0;line<PAYLINES.length;line++){
        const {result,next}=settleGlobal(totals,40,50,n=>n===ODDS_SCALE?threshold:n===PAYLINES.length?line:0);
        expect(result).toMatchObject({cost:50,reward:entry.payout,symbol:entry.kind,line,mode:"global-multiplier-v1"});
        const matching=PAYLINES.map((rows,i)=>rows.every((row,col)=>result.board[col][row]===result.board[0][rows[0]])?i:-1).filter(i=>i>=0);
        expect(matching).toEqual([line]);
        expect(globalFund(next)).toBe(1200000+3000-entry.payout*100);
      }
      threshold+=entry.activeWeight;
    }
    const loss=settleGlobal(totals,40,50,n=>n===ODDS_SCALE?ODDS_SCALE-1:0).result;
    expect(loss.reward).toBe(0);
    expect(PAYLINES.some(rows=>rows.every((row,col)=>loss.board[col][row]===loss.board[0][rows[0]]))).toBe(false);
  });
  it("never spends beyond the shared virtual allocation even with changing costs and percentages",()=>{
    let totals={spent:0,allocated:0,paid:0};
    for(let i=0;i<3000;i++){
      const p=i%101,cost=i%50+1;
      const {next,result}=settleGlobal(totals,p,cost,n=>(i*7919)%n);
      expect(next.allocated-totals.allocated).toBe(cost*(100-p));
      expect(next.paid-totals.paid).toBe(result.reward);
      expect(globalFund(next)).toBeGreaterThanOrEqual(0);
      totals=next;
    }
  });
});

// Selecting a line fixes the exact line in the server quote and receipt.
// It does not multiply the existing one-round distribution by five.
describe("explicit Jacare payline",()=>{
 it("binds the selected line to the quote and draws on that line only",()=>{
  const totals={spent:100000,allocated:6000000,paid:0};
  for(let line=0;line<5;line++){
   const quote=quoteRound(globalFund(totals),40,5,line);
   expect(quote.terms.startsWith("v3:"+line+":")).toBe(true);
   expect(quote.table).toEqual(quoteRound(globalFund(totals),40,5).table);
   const {result}=settleGlobal(totals,40,5,()=>0,line);
   expect(result.line).toBe(line);expect(result.reward).toBe(5);
   expect(PAYLINES[line].every((row,col)=>result.board[col][row]===result.symbol)).toBe(true);
   expect(PAYLINES.map((rows,i)=>rows.every((row,col)=>result.board[col][row]===result.board[0][rows[0]])?i:-1).filter(i=>i>=0)).toEqual([line]);
  }
 });
 it("does not show a winning line on a loss and rejects invalid lines",()=>{
  const totals={spent:100000,allocated:6000000,paid:0};
  expect(settleGlobal(totals,40,5,n=>n===ODDS_SCALE?n-1:0,4).result.line).toBeNull();
  expect(()=>quoteRound(0,40,5,5)).toThrow("invalid_payline");
 });
});
