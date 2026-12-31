import { describe, expect, it } from "vitest";
import { planStudioCopy,remapStudioCopy,remapStudioCopyManifest,resolveSharedQuestionFlow,studioCopySignature,studioOptions,getFinishAfterTargets,getSharedSubquestionTargets,studioResponseChildLinkPatch,type StudioQuestion } from "../client/src/lib/conditionalQuestionFlow";
const q=(id:number,question:string,sortOrder:number,parentQuestionId:number|null=null,triggerOption:string|null=null,options:unknown=null):StudioQuestion=>({id,question,sortOrder,parentQuestionId,triggerOption,fieldType:options?"select":"text",options:options?JSON.stringify(options):null,isRequired:1});
const root=q(1,"Origem",0,null,null,[{label:"SIM",flowAction:"continue",color:"#fff"},{label:"NÃO",flowAction:"continue",blocking:true,extra:{preserve:1}}]);
const child=q(2,"Subpergunta",1,1,"SIM"),other=q(3,"Principal",2),end=q(4,"Final",3);
const dest=q(40,"Destino antigo",0,null,null,[{label:"A"},{label:"B"}]);
const edit=(form:StudioQuestion[],index:number,patch:object)=>form.map(x=>x.id===1?{...x,options:JSON.stringify(studioOptions(x).rows.map((r,i)=>i===index?{...r,...patch}:r))}:x);
const idMap={1:101,2:102,3:103,4:104};
describe("Independent complete questionnaire copy",()=>{
 it("remaps original ids even if a saved display path is stale, preserving other answers",()=>{
  const form=[root,child,other,end];
  const linked=edit(form,0,{flowAction:"finish_after",flowTarget:3,flowTargetSourceId:1,flowTargetPath:"stale"});
  const before=JSON.stringify(linked);
  planStudioCopy(linked,[dest],"");
  const copied=remapStudioCopy(linked,idMap);
  expect(studioOptions(copied[0]).rows[0]).toMatchObject({flowTarget:103,flowTargetSourceId:101,flowTargetPath:getFinishAfterTargets(copied,101,"SIM").find(x=>x.id===103)!.path,color:"#fff"});
  expect(studioOptions(copied[0]).rows[1]).toEqual(studioOptions(root).rows[1]);
  expect(copied[1].parentQuestionId).toBe(101);
  expect(JSON.stringify(linked)).toBe(before);
 });
 it("remaps legacy principal jumps and explicit shared subquestions",()=>{
  const form=[root,child,other,end];
  const jump=remapStudioCopy(edit(form,0,{flowAction:"jump",flowTarget:4}),idMap);
  expect(studioOptions(jump[0]).rows[0].flowTarget).toBe(104);
  const shared=edit(form,1,{flowAction:"jump",flowTarget:2,flowTargetMode:"shared_subquestion",flowTargetSourceId:1,flowTargetPath:"old"});
  const copied=remapStudioCopy(shared,idMap);
  expect(studioOptions(copied[0]).rows[1]).toMatchObject({flowTarget:102,flowTargetSourceId:101,flowTargetPath:getSharedSubquestionTargets(copied,101).find(x=>x.id===102)!.path});
  expect(resolveSharedQuestionFlow(copied,{101:"NÃO"})?.questions.map(x=>x.id)).toEqual([101,102,103,104]);
 });
 it("remaps exclusions after renaming the original child and keeps response-local behavior",()=>{
  const form=[root,child,other,end];
  const detached=edit(form,0,studioResponseChildLinkPatch(form,root,studioOptions(root).rows[0],2,true)!);
  const renamed=detached.map(q=>q.id===2?{...q,question:"Renamed"}:q);
  const copied=remapStudioCopy(renamed,idMap);
  expect(studioOptions(copied[0]).rows[0].flowExcludedChildren).toEqual([expect.objectContaining({sourceId:101,childId:102})]);
  expect(resolveSharedQuestionFlow(copied,{101:"SIM"})?.questions.map(q=>q.id)).toEqual([101,103,104]);
 });
 it("clones active and inactive external rules, replacing only explicitly selected destination rules",()=>{
  const rules=[{id:"1:SIM",questionId:1,answer:"SIM",enabled:true,message:"Preserve",extra:{x:1}},{id:"1:NÃO",questionId:1,answer:"NÃO",enabled:false,title:"Keep"},{id:"40:A",questionId:40,answer:"A"},{id:"90:X",questionId:90,answer:"X",other:42}];
  const before=JSON.stringify(rules),plan=planStudioCopy([root,child,other,end],[dest],before);
  expect(plan.replacedRules).toBe(1);
  const result=remapStudioCopyManifest(plan,idMap);
  expect(result).toEqual([rules[0],rules[1],rules[3],{...rules[0],id:"101:SIM",questionId:101},{...rules[1],id:"101:NÃO",questionId:101}]);
  expect(JSON.stringify(rules)).toBe(before);
  const next=remapStudioCopyManifest(planStudioCopy([root,child,other,end],remapStudioCopy([root,child,other,end],idMap),JSON.stringify(result)),{1:201,2:202,3:203,4:204});
  expect(next.some(r=>Number(r.questionId)===101)).toBe(false);
  expect(next.some(r=>Number(r.questionId)===201)).toBe(true);
  expect(next).toContainEqual(rules[3]);
 });
 it("rejects missing or ambiguous destinations, malformed rules and stale answer references",()=>{
  expect(()=>planStudioCopy(edit([root,child,other,end],0,{flowAction:"jump",flowTarget:99}),[dest],"")).toThrow();
  expect(()=>planStudioCopy(edit([root,child,other,end],0,{flowAction:"finish_after",flowTarget:3,flowTargetSourceId:99,flowTargetPath:"stale"}),[dest],"")).toThrow();
  expect(()=>planStudioCopy([root,child,other,end],[dest],"not json")).toThrow();
  expect(()=>planStudioCopy([root,child,other,end],[dest],JSON.stringify([{questionId:1,answer:"OTHER"}]))).toThrow();
  expect(()=>remapStudioCopy([root,child,other,end],{...idMap,2:101})).toThrow();
 });
 it("preserves legacy raw options and checks snapshots including audio settings",()=>{
  const legacy={...root,options:'["SIM","NÃO"]'};
  expect(remapStudioCopy([legacy,child,other,end],idMap)[0].options).toBe(legacy.options);
  expect(studioCopySignature([{...root,helpText:"changed"} as StudioQuestion])).not.toBe(studioCopySignature([root]));
 });
});
