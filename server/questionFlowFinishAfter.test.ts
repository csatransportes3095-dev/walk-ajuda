import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { applyQuestionFlow, extractFlowRules, getFinishAfterTargets, resolveFinishAfterTarget } from "../client/src/lib/conditionalQuestionFlow";

const q=(id:number,question:string,sortOrder:number,parentQuestionId:number|null=null,triggerOption:string|null=null,fieldType="text",options:string|null=null)=>({id,question,sortOrder,parentQuestionId,triggerOption,fieldType,options});
const source=q(1,"Teve conta fake?",0,null,null,"select");
const childYes=q(2,"Quantas?",0,1,"SIM","select");
const childNo=q(3,"Teve original?",1,1,"NÃO","select");
const deep=q(4,"Já tentou fazer original?",0,3,"NÃO");
const next=q(5,"Documento complementar",1);
const last=q(6,"Outra pergunta",2);
const tree=[source,childYes,childNo,deep,next,last];
const target=getFinishAfterTargets(tree,1,"NAO").find(x=>x.id===4)!;
const meta={label:"NÃO",flowAction:"finish_after",flowTarget:4,flowTargetSourceId:1,flowTargetPath:target.path};
const configured=[{...source,options:JSON.stringify([{label:"SIM"},{...meta,color:"#22c55e",blocking:false}])},...tree.slice(1)];
const rules=extractFlowRules(configured);
const ids=(state:ReturnType<typeof applyQuestionFlow>)=>state.questions.map(q=>q.id);
describe("finish after a specific question",()=>{
 it("offers only later compatible targets, including nested questions",()=>{
  expect(getFinishAfterTargets(tree,1,"não").map(x=>x.id)).toEqual([3,4,5,6]);
  expect(getFinishAfterTargets(tree,3,"NÃO").map(x=>x.id)).toEqual([4,5,6]);
  expect(target.label).toContain("Já tentou fazer original?");
 });
 it("continues through intermediate questions and includes an unanswered last question",()=>{
  expect(rules).toEqual([{questionId:1,answer:"NÃO",action:"finish_after",targetQuestionId:4}]);
  const state=applyQuestionFlow([source,childNo,deep,next,last],{1:"NAO",3:"NÃO"},rules);
  expect(ids(state)).toEqual([1,3,4]);expect(state.ended).toBe(false);
 });
 it("keeps the endpoint answer, excludes stale later answers from submission, and uses normal last-question validation",()=>{
  const state=applyQuestionFlow([source,childNo,deep,next,last],{1:"NÃO",3:"NAO",4:"Sim",5:"stale",6:"stale"},rules);
  expect(ids(state)).toEqual([1,3,4]);expect(state.ended).toBe(false);
 });
 it("never activates a rule on an unanswered or different source answer",()=>{
  expect(ids(applyQuestionFlow([source,childYes,next,last],{1:"SIM"},rules))).toEqual([1,2,5,6]);
  expect(ids(applyQuestionFlow([source,next,last],{},rules))).toEqual([1,5,6]);
 });
 it("does not finish if the endpoint is on a conditional path that is not reached",()=>{
  expect(ids(applyQuestionFlow([source,childNo,next,last],{1:"NAO",3:"SIM"},rules))).toEqual([1,3,5,6]);
 });
 it("recomputes the boundary when answers change, without persistent flow state",()=>{
  expect(ids(applyQuestionFlow([source,childNo,deep,next,last],{1:"NAO",3:"NAO"},rules))).toEqual([1,3,4]);
  expect(ids(applyQuestionFlow([source,childYes,next,last],{1:"SIM",4:"stale"},rules))).toEqual([1,2,5,6]);
 });
 it("a copied form resolves only its own destination by the exact path",()=>{
  const copied=configured.map(q=>({...q,id:q.id+100,parentQuestionId:q.parentQuestionId?q.parentQuestionId+100:null}));
  const copiedRules=extractFlowRules(copied);
  expect(copiedRules[0].targetQuestionId).toBe(104);
  expect(ids(applyQuestionFlow(copied.filter(q=>q.id!==102),{101:"NAO",103:"NAO"},copiedRules))).toEqual([101,103,104]);
 });
 it("rejects ambiguous copied paths and deleted or backward targets in the original",()=>{
  const copied=configured.map(q=>({...q,id:q.id+100,parentQuestionId:q.parentQuestionId?q.parentQuestionId+100:null}));
  expect(extractFlowRules([...copied,{...copied[3],id:204}])).toEqual([]);
  expect(extractFlowRules(configured.filter(q=>q.id!==4))).toEqual([]);
  expect(resolveFinishAfterTarget(tree,1,"NAO",{...meta,flowTarget:1})).toBeNull();
 });
 it("preserves original ID after a label change and never guesses a replacement",()=>{
  expect(resolveFinishAfterTarget(tree.map(q=>q.id===4?{...q,question:"Pergunta editada"}:q),1,"NAO",meta)?.id).toBe(4);
  expect(resolveFinishAfterTarget(tree.map(q=>q.id===4?{...q,id:44}:q),1,"NAO",meta)).toBeNull();
 });
 it("keeps earlier explicit finish/message rules, and a reached endpoint takes precedence over a jump",()=>{
  const order=[source,childNo,deep,next,last];
  const finish={questionId:3,answer:"NAO",action:"finish" as const};
  expect(applyQuestionFlow(order,{1:"NAO",3:"NAO"},[...rules,finish])).toEqual({questions:[source,childNo],ended:true,message:null});
  const msg={...finish,action:"message" as const,message:"Fim"};
  expect(applyQuestionFlow(order,{1:"NAO",3:"NAO"},[...rules,msg]).message).toBe("Fim");
  const jump={questionId:4,answer:"SIM",action:"jump" as const,targetQuestionId:6};
  expect(ids(applyQuestionFlow(order,{1:"NAO",3:"NAO",4:"SIM"},[...rules,jump]))).toEqual([1,3,4]);
 });
 it("does not force a hidden or jumped-over endpoint into the visible path",()=>{
  const jump={questionId:3,answer:"NAO",action:"jump" as const,targetQuestionId:5};
  expect(ids(applyQuestionFlow([source,childNo,deep,next,last],{1:"NAO",3:"NAO"},[...rules,jump]))).toEqual([1,3,5,6]);
 });
 it("preserves existing continue/jump/finish/message behavior",()=>{
  const ordered=[source,next,last];
  expect(ids(applyQuestionFlow(ordered,{},[]))).toEqual([1,5,6]);
  expect(ids(applyQuestionFlow(ordered,{1:"SIM"},[{questionId:1,answer:"SIM",action:"jump",targetQuestionId:6}]))).toEqual([1,6]);
  expect(applyQuestionFlow(ordered,{1:"SIM"},[{questionId:1,answer:"SIM",action:"finish"}]).ended).toBe(true);
 });
 it("is wired to the real editor, active questionnaire, required validation and final answers",()=>{
  const admin=readFileSync("client/src/pages/AdminProducts.tsx","utf8"),home=readFileSync("client/src/pages/Home.tsx","utf8");
  expect(admin).toContain('value="finish_after"');
  expect(admin).toContain("getFinishAfterTargets(questions, question.id, row.label)");
  expect(admin).toContain("flowTargetPath:destination.path");
  expect(admin).toContain("await save(question.id, JSON.stringify(savedRows))");
  expect(home).toContain("applyQuestionFlow(buildOrderedQs(answers), answers, flowRules)");
  expect(home).toContain("const isLastQuestion = safeIndex === totalQs - 1");
  expect(home).toContain("if (currentQ.isRequired === 1");
  expect(home).toContain("if (blockedByQuestion)");
  expect(home).toContain("const activeFlowQuestions = applyQuestionFlow(");
  expect(home).toContain("const includedFlowAnswers = new Set(applyQuestionFlow(");
  expect(home).toContain("!includedFlowAnswers.has(q.id)");
 });
});
