import { describe,it,expect } from "vitest";
import { monitorDay,validateGroupMonitorSnapshot } from "./h2-auto-group-monitor-policy";
import { filterResetMember,filterResetDay,decodeResetProgress } from "./h2-auto-group-monitor-history-policy";
const cutoff=Date.parse("2026-12-25T20:00:00Z");
const day=(first:number,last:number,count:number)=>({day:monitorDay(first),first,last,count});
const member=(days:ReturnType<typeof day>[])=>({id:"a".repeat(32),label:"Nome observado",observedSince:cutoff-86400000,days});
describe("H2 Monitor individual history reset",()=>{
  it("removes all earlier days and cumulative uploads with no post-reset event",()=>{
    const m=member([day(cutoff-86400000,cutoff-86400000,1),day(cutoff-5000,cutoff-1000,3)]);
    expect(filterResetMember(m,cutoff,null)).toEqual({member:null,progress:null});
    expect(filterResetDay(day(cutoff-5000,cutoff,5),cutoff,null).day).toBeNull();
  });
  it("counts only the proven latest event of the initial mixed aggregate and later monotonic increments",()=>{
    const mixed=day(cutoff-5000,cutoff+1000,10);
    const first=filterResetDay(mixed,cutoff,null);
    expect(first.day).toMatchObject({first:cutoff+1000,last:cutoff+1000,count:1});
    expect(filterResetDay(mixed,cutoff,first.progress).day).toEqual(first.day);
    const next=filterResetDay({...mixed,last:cutoff+2000,count:12},cutoff,first.progress);
    expect(next.day).toMatchObject({first:cutoff+1000,last:cutoff+2000,count:3});
    expect(filterResetDay({...mixed,last:cutoff+2000,count:12},cutoff,next.progress).day).toEqual(next.day);
    expect(filterResetDay({...mixed,last:cutoff+3000,count:13},cutoff,next.progress).day?.count).toBe(4);
    expect(filterResetDay({...mixed,last:cutoff+3000,count:13},cutoff+2500,null).day?.count).toBe(1);
  });
  it("retains exact new-only days and handles the Brasília date boundary",()=>{
    const next=Date.parse("2026-12-26T03:00:00Z");
    const fresh=day(next,next+1000,3);
    const filtered=filterResetMember(member([day(cutoff-5000,cutoff-1000,2),fresh]),cutoff,null);
    expect(filtered.member?.days).toEqual([fresh]);
    expect(filtered.member?.observedSince).toBe(cutoff+1);
    expect(validateGroupMonitorSnapshot({version:2,active:true,mode:"names_only",snapshotAt:next+2000,
      group:{id:"b".repeat(32),title:"Grupo",enabledAt:cutoff-172800000,noticeAt:cutoff-172800000},
      members:[filtered.member]},next+2000)).not.toBeNull();
  });
  it("does not trust broken counter continuity or invalid persisted progress",()=>{
    const first=filterResetDay(day(cutoff-5000,cutoff+1000,10),cutoff,null);
    const next=filterResetDay(day(cutoff-4000,cutoff+2000,5),cutoff,first.progress);
    expect(next.day).toMatchObject({first:cutoff+2000,last:cutoff+2000,count:1});
    expect(decodeResetProgress(JSON.stringify(next.progress))).toEqual(next.progress);
    expect(()=>decodeResetProgress({...next.progress,count:100})).toThrow();
    expect(()=>decodeResetProgress("{bad")).toThrow();
  });
});
