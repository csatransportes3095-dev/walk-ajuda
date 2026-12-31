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


describe("visual question studio preserves the live flow engine",()=>{
  it("shows both answers and preserves metadata on rule editing",async()=>{
    const {studioOptions}=await import("../client/src/lib/conditionalQuestionFlow");
    const q={fieldType:"select",options:JSON.stringify([{label:"SIM",color:"#00ff00",blocking:true,custom:{keep:1}},{label:"NÃO",flowAction:"message",flowMessage:"Fim"}])};
    const parsed=studioOptions(q);
    expect(parsed.valid).toBe(true);
    expect(parsed.rows.map((r,i)=>i===1?{...r,flowAction:"finish"}:r)[0]).toEqual(JSON.parse(q.options)[0]);
    expect(studioOptions({fieldType:"select",options:"SIM, NÃO"}).rows).toEqual([{label:"SIM"},{label:"NÃO"}]);
    expect(studioOptions({fieldType:"select",options:'[{"invalid":1}]'}).valid).toBe(false);
  });
  it("allows multiple answers to share one existing later root, without making duplicate questions",async()=>{
    const {studioJumpTargets,studioPreview}=await import("../client/src/lib/conditionalQuestionFlow");
    const source={id:1,question:"Origem",fieldType:"select",options:JSON.stringify([{label:"SIM",flowAction:"jump",flowTarget:3},{label:"NÃO",flowAction:"jump",flowTarget:3}]),sortOrder:0,parentQuestionId:null,triggerOption:null,isRequired:1};
    const branch={...source,id:2,question:"Outra etapa",fieldType:"text",options:null,sortOrder:1};
    const target={...branch,id:3,question:"Destino comum",sortOrder:2};
    const qs=[source,branch,target];
    expect(studioJumpTargets(qs,source).map(q=>q.id)).toEqual([2,3]);
    for(const answer of ["SIM","NÃO"]){
      expect(studioPreview(qs,{1:answer}).path.map(q=>q.id)).toEqual([1,3]);
      expect(studioPreview(qs,{1:answer}).next?.id).toBe(3);
      expect(studioPreview(qs,{1:answer,3:"ok"}).status).toBe("finished");
    }
    expect(qs).toHaveLength(3);
  });
  it("stops at required endpoints, follows branches, and preserves inline blocking precedence",async()=>{
    const {studioPreview}=await import("../client/src/lib/conditionalQuestionFlow");
    const qs=configured.map(q=>({...q,isRequired:1}));
    expect(studioPreview(qs,{}).next?.id).toBe(1);
    expect(studioPreview(qs,{1:"NÃO",3:"NÃO"}).next?.id).toBe(4);
    expect(studioPreview(qs,{1:"NÃO",3:"NÃO",4:"ok"}).status).toBe("finished");
    const blocked=qs.map(q=>q.id===1?{...q,options:JSON.stringify([{...meta,blocking:true}])}:q);
    expect(studioPreview(blocked,{1:"NÃO"}).status).toBe("blocked");
  });
  it("reports invalid targets, missing parents, cycles and duplicate normalized answers",async()=>{
    const {studioAudit,studioOrderedTree,studioSignature}=await import("../client/src/lib/conditionalQuestionFlow");
    const qs=[
      {...source,isRequired:1,options:JSON.stringify([{label:"NÃO",flowAction:"jump",flowTarget:900},{label:"NAO"}])},
      {...deep,isRequired:1,parentQuestionId:999},
      {...childNo,isRequired:1,parentQuestionId:3},
    ];
    const issues=studioAudit(qs);
    expect(issues.some(i=>i.message.includes("duplicadas"))).toBe(true);
    expect(issues.some(i=>i.message.includes("salto inválido"))).toBe(true);
    expect(issues.some(i=>i.message.includes("pai não encontrada"))).toBe(true);
    expect(issues.some(i=>i.message.includes("circular"))).toBe(true);
    expect(studioOrderedTree(qs).map(q=>q.id).sort()).toEqual([1,3,4]);
    expect(studioSignature(qs)).toBe(studioSignature([...qs].reverse()));
    expect(studioSignature(qs)).not.toBe(studioSignature(qs.map(q=>({...q,sortOrder:q.sortOrder+1}))));
  });
});


describe("ADM expandable tree navigation",()=>{
  const make=(id:number,question:string,sortOrder:number,parentQuestionId:number|null=null,triggerOption:string|null=null)=>({id,question,sortOrder,parentQuestionId,triggerOption,fieldType:"text",options:null,isRequired:1});
  it("collapses only descendants and preserves stable P numbers and arbitrary depths",async()=>{
    const {studioOrderedTree,studioTreeNavigation}=await import("../client/src/lib/conditionalQuestionFlow");
    const qs=studioOrderedTree([make(4,"Profunda",3,3),make(1,"Raiz",0),make(2,"Ramo",1,1,"SIM"),make(3,"Nível três",2,2),make(5,"Destino",4)]);
    const full=studioTreeNavigation(qs,new Set<number>(),"");
    expect(full.visible.map(n=>[n.question.id,n.number,n.depth])).toEqual([[1,1,0],[2,2,1],[3,3,2],[4,4,3],[5,5,0]]);
    expect(full.nodes[0].childCount).toBe(1);
    expect(studioTreeNavigation(qs,new Set([2]),"").visible.map(n=>n.question.id)).toEqual([1,2,5]);
    expect(studioTreeNavigation(qs,new Set([1]),"").visible.map(n=>[n.question.id,n.number])).toEqual([[1,1],[5,5]]);
  });
  it("search reveals ancestors, matches accents and exact P numbers, and never modifies collapse state",async()=>{
    const {studioOrderedTree,studioTreeNavigation}=await import("../client/src/lib/conditionalQuestionFlow");
    const qs=studioOrderedTree([make(1,"Raiz",0),make(2,"Opções",1,1),make(3,"Detalhe",2,2,"NÃO"),make(4,"Outra",3)]);
    const collapsed=new Set([1,2]);
    const hit=studioTreeNavigation(qs,collapsed,"opcoes");
    expect(hit.matchedCount).toBe(1);
    expect(hit.visible.map(n=>n.question.id)).toEqual([1,2]);
    expect(hit.visible[0].expanded).toBe(true);
    expect(hit.visible[1].expanded).toBe(false);
    expect(studioTreeNavigation(qs,collapsed,"P3").visible.map(n=>n.question.id)).toEqual([1,2,3]);
    expect(studioTreeNavigation(qs,collapsed,"nao").visible.map(n=>n.question.id)).toEqual([1,2,3]);
    expect(studioTreeNavigation(qs,collapsed,"inexistente").visible).toEqual([]);
    expect([...collapsed]).toEqual([1,2]);
    expect(studioTreeNavigation(qs,collapsed,"").visible.map(n=>n.question.id)).toEqual([1,4]);
  });
  it("exposes broken parent links and cycles once without creating duplicate visual nodes",async()=>{
    const {studioOrderedTree,studioTreeNavigation}=await import("../client/src/lib/conditionalQuestionFlow");
    const qs=studioOrderedTree([make(1,"Raiz",0),make(2,"Órfã",1,999),make(3,"Ciclo A",2,4),make(4,"Ciclo B",3,3),make(5,"Auto vínculo",4,5)]);
    const result=studioTreeNavigation(qs,new Set<number>(),"");
    expect(result.visible.map(n=>n.question.id)).toEqual([1,2,3,4,5]);
    expect(result.visible.filter(n=>n.detached).map(n=>n.question.id)).toEqual([2,3,5]);
    expect(result.visible.find(n=>n.question.id===4)?.depth).toBe(1);
    expect(studioTreeNavigation([...qs,qs[0]],new Set<number>(),"").visible).toHaveLength(5);
  });
});


describe("explicit shared subquestions",()=>{
  const row=(id:number,question:string,sortOrder:number,parentQuestionId:number|null=null,triggerOption:string|null=null,options:string|null=null)=>({id,question,sortOrder,parentQuestionId,triggerOption,fieldType:options?"select":"text",options,isRequired:1});
  const root=row(10,"Escolha um serviço",0,null,null,'["A","B"]');
  const source=row(11,"Escolha uma modalidade",7,10,"A",'["1","2","3","OUTRA"]');
  const target=row(12,"Detalhes complementares",8,11,"OUTRA",'["SIM","NÃO"]');
  const deep=row(13,"Descreva os detalhes",9,12,"SIM");
  const other=row(14,"Outro caminho",10,10,"B");
  const later=row(15,"Última pergunta",20);
  const tree=[root,source,target,deep,other,later];
  it("offers children and later siblings under reached ancestors, not self, ancestors or unreached parents",async()=>{
    const {getSharedSubquestionTargets,studioJumpTargets}=await import("../client/src/lib/conditionalQuestionFlow");
    expect(getSharedSubquestionTargets(tree,11).map(t=>t.id)).toEqual([12,14]);
    expect(getSharedSubquestionTargets(tree,10).map(t=>t.id)).toEqual([11,14]);
    expect(studioJumpTargets(tree,source).map(t=>t.id)).toEqual([12,14,15]);
  });
  async function configured(){
    const {getSharedSubquestionTargets}=await import("../client/src/lib/conditionalQuestionFlow");
    const dest=getSharedSubquestionTargets(tree,11).find(t=>t.id===12)!;
    const options=[...["1","2","3"].map(label=>({label,flowAction:"jump",flowTarget:12,flowTargetMode:"shared_subquestion",flowTargetSourceId:11,flowTargetPath:dest.path})),{label:"OUTRA"}];
    return tree.map(q=>q.id!==11?q:{...q,options:JSON.stringify(options)});
  }
  it("reuses the same child from multiple answers, preserves descendants and excludes inactive branches",async()=>{
    const {resolveSharedQuestionFlow,studioPreview,studioAudit}=await import("../client/src/lib/conditionalQuestionFlow");
    const qs=await configured();
    for(const answer of ["1","2","3","OUTRA"]){
      const responses={10:"A",11:answer,12:"SIM"};
      expect(resolveSharedQuestionFlow(qs,responses)?.questions.map(q=>q.id)).toEqual([10,11,12,13,15]);
      expect(studioPreview(qs,{10:"A",11:answer}).next?.id).toBe(12);
    }
    expect(resolveSharedQuestionFlow(qs,{10:"B",11:"1",12:"SIM"})?.questions.map(q=>q.id)).toEqual([10,14,15]);
    expect(resolveSharedQuestionFlow(qs,{10:"A",11:"1",12:"NÃO"})?.questions.map(q=>q.id)).toEqual([10,11,12,15]);
    expect(studioAudit(qs)).toEqual([]);
    expect(qs.find(q=>q.id===12)?.triggerOption).toBe("OUTRA");
  });
  it("preserves blocking and finish, rejects removed/ambiguous/backward destinations, and resolves copied exact paths",async()=>{
    const {resolveSharedQuestionFlow,extractFlowRules,studioPreview,studioAudit,sharedQuestionDepth}=await import("../client/src/lib/conditionalQuestionFlow");
    const qs=await configured();
    const copied=qs.map(q=>({...q,id:q.id+100,parentQuestionId:q.parentQuestionId?q.parentQuestionId+100:null}));
    expect(extractFlowRules(copied).filter(r=>r.sharedSubquestion).map(r=>r.targetQuestionId)).toEqual([112,112,112]);
    expect(resolveSharedQuestionFlow(copied,{110:"A",111:"1"})?.questions.map(q=>q.id)).toEqual([110,111,112,115]);
    expect(extractFlowRules([...copied,{...copied[2],id:212}]).filter(r=>r.sharedSubquestion)).toEqual([]);
    const removed=qs.filter(q=>q.id!==12);
    expect(resolveSharedQuestionFlow(removed,{10:"A",11:"1"})).toBeNull();
    expect(studioAudit(removed).some(i=>i.message.includes("salto inválido"))).toBe(true);
    const invalid=qs.map(q=>q.id!==11?q:{...q,options:JSON.stringify(JSON.parse(q.options!).map((r:any)=>({...r,flowTarget:11})))});
    expect(resolveSharedQuestionFlow(invalid,{10:"A",11:"1"})).toBeNull();
    const blocked=qs.map(q=>q.id===12?{...q,options:'[{"label":"SIM","blocking":true},{"label":"NÃO"}]'}:q);
    expect(studioPreview(blocked,{10:"A",11:"1",12:"SIM"}).status).toBe("blocked");
    const ended=qs.map(q=>q.id===12?{...q,options:'[{"label":"SIM","flowAction":"finish"},{"label":"NÃO"}]'}:q);
    expect(resolveSharedQuestionFlow(ended,{10:"A",11:"1",12:"SIM"})?.questions.map(q=>q.id)).toEqual([10,11,12]);
    expect(sharedQuestionDepth(qs,13)).toBe(3);
  });
  it("keeps legacy forms on the original engine and connects customer modal, preflight and submission",async()=>{
    const {resolveSharedQuestionFlow}=await import("../client/src/lib/conditionalQuestionFlow");
    expect(resolveSharedQuestionFlow(tree,{10:"A",11:"1"})).toBeNull();
    const home=readFileSync("client/src/pages/Home.tsx","utf8");
    expect(home).toContain("resolveSharedQuestionFlow(allQsModal,answers,getVehicleQuestionKind)??applyQuestionFlow");
    expect(home).toContain("effectiveFlowQuestions=resolveSharedQuestionFlow(optQuestions");
    expect(home).toContain("if(sharedFlow)sharedFlow.questions.forEach(q=>addWithDepth");
  });
});


describe("saved questionnaire completion messages",()=>{
  it("uses the updated saved message or hides a removed message, never the old snapshot",async()=>{
    const {applyQuestionFlow,extractFlowRules,currentQuestionnaireCompletionMessage,studioPreview}=await import("../client/src/lib/conditionalQuestionFlow");
    const source={id:1,question:"Pergunta inicial",sortOrder:0,parentQuestionId:null,triggerOption:null,fieldType:"select",isRequired:1,options:JSON.stringify([{label:"SIM"},{label:"NÃO",flowAction:"message",flowMessage:"Mensagem antiga",color:"#123456"}])};
    const later={...source,id:2,question:"Pergunta seguinte",sortOrder:1,fieldType:"text",options:null};
    const answers={1:"NAO"};
    const resolve=(qs:(typeof source|typeof later)[])=>applyQuestionFlow(qs,answers,extractFlowRules(qs));
    const original=[source,later];
    const pending=resolve(original).message;
    expect(pending).toBe("Mensagem antiga");
    const changed=[{...source,options:JSON.stringify([{label:"SIM"},{label:"NÃO",flowAction:"message",flowMessage:"Mensagem atualizada",color:"#123456"}])},later];
    expect(currentQuestionnaireCompletionMessage(pending,resolve(changed))).toBe("Mensagem atualizada");
    expect(studioPreview(changed,answers).message).toBe("Mensagem atualizada");
    const removed=[{...source,options:JSON.stringify([{label:"SIM"},{label:"NÃO",flowAction:"finish",color:"#123456"}])},later];
    expect(resolve(removed).ended).toBe(true);
    expect(currentQuestionnaireCompletionMessage(pending,resolve(removed))).toBeNull();
    const continuing=[{...source,options:JSON.stringify([{label:"SIM"},{label:"NÃO",flowAction:"continue",flowMessage:"Mensagem antiga"}])},later];
    expect(resolve(continuing).ended).toBe(false);
    expect(currentQuestionnaireCompletionMessage(pending,resolve(continuing))).toBeNull();
    expect(currentQuestionnaireCompletionMessage(null,resolve(changed))).toBeNull();
    const home=readFileSync("client/src/pages/Home.tsx","utf8");
    expect(home).toContain("currentQuestionnaireCompletionMessage(questionFlowEndMessage, flowState)");
    expect(home).toContain("{displayedCompletionMessage}");
    expect(home).not.toContain("{questionFlowEndMessage}");
  });
});


describe("administrative structural edit safety",()=>{
  it("keeps dependent branches and blocking references protected, even with old spelling",async()=>{
    const {studioBlockingReferences,studioStructuralEditIssues,studioDeleteIssues}=await import("../client/src/lib/conditionalQuestionFlow");
    const first={...q(1,"Escolha",0,null,null,"select",JSON.stringify([{label:"A",color:"#123456"},{label:"OUTRA"}])),isRequired:1};
    const child={...q(2,"Detalhe",1,1,"A"),isRequired:1};
    const tree=[first,child];
    const refs=studioBlockingReferences(JSON.stringify([{questionId:1,answer:"OUTRA"}]));
    expect(refs).toEqual([{questionId:1,answer:"OUTRA"}]);
    const rename=(label:string)=>[{...first,options:JSON.stringify([{label,color:"#123456"},{label:"OUTRA"}])},child];
    expect(studioStructuralEditIssues(tree,rename("B"),1,refs).join(" ")).toContain("Subperguntas vinculadas");
    const removed=[{...first,options:JSON.stringify([{label:"A",color:"#123456"},{label:"B"}])},child];
    expect(studioStructuralEditIssues(tree,removed,1,refs).join(" ")).toContain("regra de bloqueio");
    expect(studioStructuralEditIssues(tree,removed,1,[])).toEqual([]);
    expect(studioDeleteIssues(tree,1,refs).join(" ")).toContain("Subperguntas vinculadas");
    expect(studioDeleteIssues(tree,1,refs).join(" ")).toContain("regras de bloqueio");
    expect(studioDeleteIssues(tree,2,[])).toEqual([]);
    expect(studioBlockingReferences("[{}]")).toBeNull();
    expect(studioDeleteIssues(tree,2,null)).not.toEqual([]);
  });
});

describe("administrative copy safety",()=>{
  it("blocks replacement with external references and rejects raw destination IDs",async()=>{
    const {studioCopyIssues}=await import("../client/src/lib/conditionalQuestionFlow");
    const root={...q(1,"Origem",0,null,null,"select",JSON.stringify([{label:"A"},{label:"B"}])),isRequired:1};
    const later={...q(2,"Destino interno",1),isRequired:1};
    const dest={...q(9,"Formulário atual",0),isRequired:1};
    expect(studioCopyIssues([root,later],[dest],[])).toEqual([]);
    expect(studioCopyIssues([root,later],[dest],[{questionId:9,answer:"X"}]).join(" ")).toContain("destino possui bloqueios");
    expect(studioCopyIssues([root,later],[dest],[{questionId:1,answer:"A"}]).join(" ")).toContain("origem possui bloqueios");
    const linked={...root,options:JSON.stringify([{label:"A",flowAction:"jump",flowTarget:2},{label:"B"}])};
    expect(studioCopyIssues([linked,later],[dest],[]).join(" ")).toContain("ID que a cópia atual não remapeia");
  });
});


describe("response-local conditional links",()=>{
  const root={...q(1,"Escolha inicial",0,null,null,"select",JSON.stringify([{label:"SIM",flowAction:"continue",color:"#22c55e"},{label:"NÃO",flowAction:"continue",custom:{keep:1}}])),isRequired:1};
  const yes={...q(2,"Etapa exclusiva SIM",2,1,"SIM","select",'[{"label":"OK SIM"},{"label":"Outra"}]'),isRequired:1};
  const no={...q(3,"Etapa exclusiva NÃO",1,1,"NÃO","select",'[{"label":"OK NÃO"},{"label":"Outra"}]'),isRequired:1};
  const deep={...q(4,"Detalhe do NÃO",1,3,"OK NÃO"),isRequired:1};
  const common={...q(7,"Etapa comum",3,1,null),isRequired:1};
  const main1={...q(5,"Principal seguinte",4),isRequired:1},main2={...q(6,"Principal final",5),isRequired:1};
  const form=[main2,no,common,root,deep,main1,yes];
  const edit=(form:typeof root[],index:number,patch:object)=>form.map(item=>item.id!==1?item:{...item,options:JSON.stringify(JSON.parse(item.options!).map((row:any,i:number)=>i===index?{...row,...patch}:row))});
  it("uses normal continuation with no shared link or exclusion, including the original client fallback",async()=>{
    const {studioPreview,resolveSharedQuestionFlow,applyQuestionFlow,extractFlowRules}=await import("../client/src/lib/conditionalQuestionFlow");
    for(const [answer,active] of [["SIM",[1,2,7,5,6]],["NÃO",[1,3,4,7,5,6]]] as const){
      const answers={1:answer,2:"OK SIM",3:"OK NÃO",4:"ok",7:"ok",5:"ok"};
      expect(resolveSharedQuestionFlow(form,answers)).toBeNull();
      const ordered=active.map(id=>form.find(q=>q.id===id)!);
      expect(applyQuestionFlow(ordered,answers,extractFlowRules(form)).questions.map(q=>q.id)).toEqual(active);
      expect(studioPreview(form,answers).next?.id).toBe(6);
      expect(studioPreview(form,answers).path.map(q=>q.id)).toEqual(active);
    }
  });
  it("removes just the selected NO link and resumes all main questions in both paths",async()=>{
    const {studioOptions,studioResponseChildLinkPatch,studioResponseChildLinks,resolveSharedQuestionFlow,studioPreview}=await import("../client/src/lib/conditionalQuestionFlow");
    const original=JSON.stringify(form);
    const patch=studioResponseChildLinkPatch(form,root,studioOptions(root).rows[1],3,true)!;
    const saved=edit(form,1,patch),savedRoot=saved.find(q=>q.id===1)!;
    expect(saved.filter(q=>q.id!==1)).toEqual(form.filter(q=>q.id!==1));
    expect(studioOptions(savedRoot).rows[0]).toEqual(studioOptions(root).rows[0]);
    expect(studioOptions(savedRoot).rows[1]).toMatchObject({label:"NÃO",flowAction:"continue",custom:{keep:1}});
    expect(studioResponseChildLinks(saved,savedRoot,studioOptions(savedRoot).rows[1]).removed.map(q=>q.id)).toEqual([3]);
    for(const [answer,expected] of [["SIM",[1,2,7,5,6]],["NÃO",[1,7,5,6]]] as const){
      const answers={1:answer,2:"OK SIM",3:"OK NÃO",4:"stale",7:"ok",5:"ok"};
      const state=resolveSharedQuestionFlow(saved,answers)!;
      expect(state.questions.map(q=>q.id)).toEqual(expected);
      expect(state.ended).toBe(false);expect(state.message).toBeNull();
      expect(studioPreview(saved,answers).next?.id).toBe(6);
      expect(studioPreview(saved,answers).path.map(q=>q.id)).toEqual(expected);
      expect(studioPreview(saved,{...answers,6:"ok"}).status).toBe("finished");
    }
    expect(JSON.stringify(form)).toBe(original);
    expect(saved).toHaveLength(form.length);
  });
  it("removes a common child for YES alone, restores it and leaves NO descendants intact",async()=>{
    const {studioOptions,studioResponseChildLinkPatch,resolveSharedQuestionFlow,studioPreview}=await import("../client/src/lib/conditionalQuestionFlow");
    const patch=studioResponseChildLinkPatch(form,root,studioOptions(root).rows[0],7,true)!;
    const saved=edit(form,0,patch),savedRoot=saved.find(q=>q.id===1)!;
    expect(resolveSharedQuestionFlow(saved,{1:"SIM",2:"OK SIM"})?.questions.map(q=>q.id)).toEqual([1,2,5,6]);
    expect(resolveSharedQuestionFlow(saved,{1:"NAO",3:"OK NÃO"})?.questions.map(q=>q.id)).toEqual([1,3,4,7,5,6]);
    expect(studioPreview(saved,{1:"NAO",3:"OK NÃO",4:"ok"}).next?.id).toBe(7);
    const restored=edit(saved,0,studioResponseChildLinkPatch(saved,savedRoot,studioOptions(savedRoot).rows[0],7,false)!);
    expect(resolveSharedQuestionFlow(restored,{1:"SIM",2:"OK SIM"})?.questions.map(q=>q.id)).toEqual([1,2,7,5,6]);
    expect(studioOptions(restored.find(q=>q.id===1)!).rows[1]).toEqual(studioOptions(root).rows[1]);
  });
  it("removes an explicitly shared destination only from its selected answer, without reparenting it",async()=>{
    const {studioOptions,studioResponseChildLinkPatch,getSharedSubquestionTargets,resolveSharedQuestionFlow}=await import("../client/src/lib/conditionalQuestionFlow");
    const target=getSharedSubquestionTargets(form,1).find(q=>q.id===3)!;
    const withJump=edit(form,0,{flowAction:"jump",flowTarget:3,flowTargetMode:"shared_subquestion",flowTargetSourceId:1,flowTargetPath:target.path});
    const source=withJump.find(q=>q.id===1)!;
    expect(resolveSharedQuestionFlow(withJump,{1:"SIM",3:"OK NÃO"})?.questions.map(q=>q.id)).toEqual([1,3,4,2,7,5,6]);
    const saved=edit(withJump,0,studioResponseChildLinkPatch(withJump,source,studioOptions(source).rows[0],3,true)!);
    expect(studioOptions(saved.find(q=>q.id===1)!).rows[0]).toMatchObject({label:"SIM",flowAction:"continue",color:"#22c55e"});
    expect(studioOptions(saved.find(q=>q.id===1)!).rows[0].flowTarget).toBeUndefined();
    expect(resolveSharedQuestionFlow(saved,{1:"SIM",3:"OK NÃO"})?.questions.map(q=>q.id)).toEqual([1,2,7,5,6]);
    expect(resolveSharedQuestionFlow(saved,{1:"NÃO",3:"OK NÃO"})?.questions.map(q=>q.id)).toEqual([1,3,4,7,5,6]);
    expect(saved.find(q=>q.id===3)).toEqual(no);
  });
  it("preserves independent explicit finish, message, jump and inline block configurations",async()=>{
    const {studioOptions,studioResponseChildLinkPatch,resolveSharedQuestionFlow,studioPreview}=await import("../client/src/lib/conditionalQuestionFlow");
    const saved=edit(form,0,studioResponseChildLinkPatch(form,root,studioOptions(root).rows[0],7,true)!);
    const message=edit(saved,1,{flowAction:"message",flowMessage:"Mensagem configurada",blocking:false});
    expect(resolveSharedQuestionFlow(message,{1:"NÃO"})).toMatchObject({ended:true,message:"Mensagem configurada"});
    expect(studioPreview(edit(saved,1,{blocking:true}),{1:"NÃO"}).status).toBe("blocked");
    expect(resolveSharedQuestionFlow(edit(saved,1,{flowAction:"jump",flowTarget:6}),{1:"NÃO"})?.questions.map(q=>q.id)).toEqual([1,6]);
    expect(resolveSharedQuestionFlow(edit(saved,1,{flowAction:"finish"}),{1:"NÃO"})?.ended).toBe(true);
    const finishTarget=getFinishAfterTargets(saved,1,"NÃO").find(q=>q.id===5)!;
    const finishAfter=edit(saved,1,{flowAction:"finish_after",flowTarget:5,flowTargetSourceId:1,flowTargetPath:finishTarget.path});
    expect(resolveSharedQuestionFlow(finishAfter,{1:"NÃO",3:"OK NÃO"})?.questions.map(q=>q.id)).toEqual([1,3,4,7,5]);
  });
  it("copies only unambiguous exact exclusions and keeps original IDs after title edits",async()=>{
    const {studioOptions,studioResponseChildLinkPatch,resolveSharedQuestionFlow,studioCopyIssues,studioAudit}=await import("../client/src/lib/conditionalQuestionFlow");
    const saved=edit(form,1,studioResponseChildLinkPatch(form,root,studioOptions(root).rows[1],3,true)!);
    expect(studioCopyIssues(saved,[],[])).toEqual([]);
    const copied=saved.map(q=>({...q,id:q.id+100,parentQuestionId:q.parentQuestionId?q.parentQuestionId+100:null}));
    expect(resolveSharedQuestionFlow(copied,{101:"NÃO"})?.questions.map(q=>q.id)).toEqual([101,107,105,106]);
    expect(studioAudit([...copied,{...copied.find(q=>q.id===103)!,id:203}]).some(i=>i.message.includes("Vínculo removido inválido"))).toBe(true);
    const renamed=saved.map(q=>q.id===3?{...q,question:"Etapa renomeada"}:q);
    expect(resolveSharedQuestionFlow(renamed,{1:"NÃO"})?.questions.map(q=>q.id)).toEqual([1,7,5,6]);
    expect(studioCopyIssues(renamed,[],[]).join(" ")).toContain("não pode ser copiado com segurança");
  });
});
