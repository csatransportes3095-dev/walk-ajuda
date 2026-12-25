import { describe,it,expect } from "vitest";
import { monitorReferenceStatus,summarizeMonitorReferenceReview,type MonitorReferenceConflict } from "../client/src/lib/h2MonitorReviewPresentation";

const entry=(label:string,selected=false,last=100)=>({label,selected,count:3,first:1,last});
const mark=(referenceKey:string,canMark:boolean,reviewedAt:number|null=null)=>({referenceKey,canMark,reviewedAt});
const completed=():MonitorReferenceConflict=>({code:608,total:3,outsideReport:0,
  observations:[entry("608 Cliente",true,300),entry("608 Cliente anterior",false,100),entry("608 Cliente anterior",false,100)],
  review:{outcome:"marked",states:[mark("current",false),mark("old-a",true,400),mark("old-b",true,400)]},
  canResolve:true,registryCheck:"matched",
});
describe("Monitor reference review presentation",()=>{
  it("keeps a unique reviewed reference separate from archived observations, including identical labels",()=>{
    const view=summarizeMonitorReferenceReview(completed());
    expect(view.resolved).toBe(true);
    expect(view.active.map(e=>e.mark?.referenceKey)).toEqual(["current"]);
    expect(view.archived.map(e=>e.mark?.referenceKey)).toEqual(["old-a","old-b"]);
    expect(view.pending).toBe(0);
  });
  it("does not infer a completed review from one unarchived row without server approval",()=>{
    expect(summarizeMonitorReferenceReview({...completed(),canResolve:false}).resolved).toBe(false);
    expect(summarizeMonitorReferenceReview({...completed(),outsideReport:1,total:4}).resolved).toBe(false);
    const c=completed();c.observations[0].selected=false;c.observations[1].selected=true;
    expect(summarizeMonitorReferenceReview(c).resolved).toBe(false);
  });
  it("lists restored or new activity as pending, not archived or automatically resolved",()=>{
    const c=completed();c.canResolve=false;c.review!.states[1].reviewedAt=null;
    const view=summarizeMonitorReferenceReview(c);
    expect(view.resolved).toBe(false);
    expect(view.active.map(e=>e.mark?.referenceKey)).toEqual(["current","old-a"]);
    expect(view.pending).toBe(1);
    expect(view.archived).toHaveLength(1);
  });
  it("disables reference actions if review metadata is missing, incomplete or has duplicate keys",()=>{
    const c=completed();
    for(const bad of [{...c,review:undefined},{...c,review:{...c.review!,states:c.review!.states.slice(0,2)}},
      {...c,review:{...c.review!,states:[mark("x",false),mark("x",true,20),mark("z",true,30)]}}]){
      const view=summarizeMonitorReferenceReview(bad);
      expect(view.metadataReady).toBe(false);expect(view.resolved).toBe(false);
      expect(view.active.every(e=>e.mark===undefined)).toBe(true);
      expect(view.archived).toHaveLength(0);
    }
  });
  it("uses live review flags rather than treating a name/code match as permission or proof of review",()=>{
    expect(monitorReferenceStatus({customerStatus:"matched"})).toBe("observed");
    expect(monitorReferenceStatus({customerStatus:"ambiguous"})).toBe("pending");
    expect(monitorReferenceStatus({customerStatus:"ambiguous",referenceReviewed:true})).toBe("reviewed");
    expect(monitorReferenceStatus({customerStatus:"ambiguous",referenceArchived:true})).toBe("archived");
    expect(monitorReferenceStatus({customerStatus:"ambiguous",referenceReviewed:false})).toBe("pending");
    expect(monitorReferenceStatus({customerStatus:"code_missing"})).toBe("no-code");
  });
});
