import { describe, it, expect } from "vitest";
import { guideReadingTarget, guideReadIncrement, mergeGuideRanges, guideWatchedMs, guidePlayedRanges, guideReady, guideSummary, type GuideLearningProgress } from "../shared/deliveredGuideLearning";
const progress: GuideLearningProgress = {version:"a",blockId:"a",required:true,minReadMs:8000,videoTracked:true,readMs:8000,seenEnd:true,durationMs:60000,ranges:[],confirmedAt:null};
describe("isolated orientation learning telemetry", () => {
  it("estimates reading time and caps reported time by server elapsed time", () => {
    expect(guideReadingTarget("Title","word ".repeat(220),"")).toBeGreaterThanOrEqual(60000);
    expect(guideReadIncrement(8000,2000)).toBe(2000);
    expect(guideReadIncrement(8000,-50)).toBe(0);
  });
  it("does not count skipped spans or duplicate playback", () => {
    expect(mergeGuideRanges([[0,10000],[30000,60000],[0,5000]],60000)).toEqual([[0,10000],[30000,60000]]);
    expect(guideWatchedMs([[0,10000],[30000,60000]],60000)).toBe(40000);
    expect(guideReady({...progress,ranges:[[0,10000],[30000,60000]]})).toBe(false);
    expect(guideReady({...progress,ranges:[[0,10000],[30000,60000],[10000,30000]]})).toBe(true);
  });
  it("uses played intervals instead of treating a seek as playback", () => {
    const played = {length:2,start:(i:number)=>i===0?0:50,end:(i:number)=>i===0?5:60};
    expect(guidePlayedRanges(played,60000)).toEqual([[0,5000],[50000,60000]]);
    expect(guideReady({...progress,ranges:guidePlayedRanges(played,60000)})).toBe(false);
  });
  it("requires the reading time, end of the block, full video and explicit confirmation", () => {
    const full = {...progress,ranges:[[0,60000]] as [number,number][]};
    expect(guideReady({...full,seenEnd:false})).toBe(false);
    expect(guideReady({...full,readMs:7999})).toBe(false);
    expect(guideReady(full)).toBe(true);
    expect(guideSummary([full])).toEqual({total:1,completed:0,percent:0});
    expect(guideSummary([{...full,confirmedAt:"2026-01-01T00:00:00Z"},{...full,required:false}])).toEqual({total:1,completed:1,percent:100});
  });
});
