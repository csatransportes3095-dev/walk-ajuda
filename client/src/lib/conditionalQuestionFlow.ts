export const normalizeFlowValue = (value: string | null | undefined) =>
  String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLocaleUpperCase('pt-BR');

export type FlowRule = { questionId: number; answer: string; action: 'continue'|'jump'|'finish'|'message'|'finish_after'; targetQuestionId?: number|null; message?: string|null; sharedSubquestion?: true };

// The existing option JSON is the only persisted configuration. IDs identify
// questions in the original form; an exact, unique tree path permits copies
// (whose question IDs change) without using a fuzzy text match.
type FlowQuestion = {
  id: number; fieldType: string; options: string | null;
  question?: string; parentQuestionId?: number | null;
  triggerOption?: string | null; sortOrder?: number;
};
type FinishAfterMeta = {
  flowTarget?: number | null; flowTargetSourceId?: number | null;
  flowTargetPath?: string | null;
};
type FinishAfterTarget = { id: number; label: string; path: string };
function questionPath(q: FlowQuestion, byId: Map<number, FlowQuestion>) {
  const chain: Array<[string, string, string]> = [];
  const seen = new Set<number>();
  let current: FlowQuestion | undefined = q;
  while (current) {
    if (seen.has(current.id) || !current.question?.trim()) return null;
    seen.add(current.id);
    chain.unshift([current.question, current.fieldType, normalizeFlowValue(current.triggerOption)]);
    if (!current.parentQuestionId) return chain;
    current = byId.get(current.parentQuestionId);
  }
  return null;
}
function conditionsFor(q: FlowQuestion, byId: Map<number, FlowQuestion>) {
  const conditions = new Map<number, string>();
  const seen = new Set<number>();
  let current: FlowQuestion | undefined = q;
  while (current?.parentQuestionId) {
    if (seen.has(current.id)) return null;
    seen.add(current.id);
    const value = normalizeFlowValue(current.triggerOption);
    if (value) conditions.set(current.parentQuestionId, value);
    current = byId.get(current.parentQuestionId);
    if (!current) return null;
  }
  return conditions;
}
export function getFinishAfterTargets(questions: FlowQuestion[], sourceId: number, answer: string): FinishAfterTarget[] {
  const byId = new Map(questions.map(q => [q.id, q]));
  if (byId.size !== questions.length) return [];
  const source = byId.get(sourceId);
  if (!source) return [];
  const order: FlowQuestion[] = [];
  const visited = new Set<number>();
  const children = new Map<number | null, FlowQuestion[]>();
  for (const q of questions) {
    const parent = q.parentQuestionId || null;
    const group = children.get(parent) || [];
    group.push(q); children.set(parent, group);
  }
  const visit = (parent: number | null) => {
    for (const q of (children.get(parent) || []).sort((a,b)=>(a.sortOrder || 0)-(b.sortOrder || 0))) {
      if (visited.has(q.id)) continue;
      visited.add(q.id); order.push(q); visit(q.id);
    }
  };
  visit(null);
  const sourceIndex = order.findIndex(q => q.id === sourceId);
  const sourceConditions = conditionsFor(source, byId);
  if (sourceIndex < 0 || !sourceConditions) return [];
  sourceConditions.set(sourceId, normalizeFlowValue(answer));
  return order.slice(sourceIndex + 1).flatMap(q => {
    const path = questionPath(q, byId);
    const conditions = conditionsFor(q, byId);
    if (!path || !conditions) return [];
    for (const [id, value] of conditions) {
      if (sourceConditions.has(id) && sourceConditions.get(id) !== value) return [];
    }
    return [{
      id: q.id,
      label: path.map(([label, , trigger]) => trigger ? label + " (se " + trigger + ")" : label).join(" → "),
      path: JSON.stringify(path),
    }];
  });
}
export function resolveFinishAfterTarget(questions: FlowQuestion[], sourceId: number, answer: string, meta: FinishAfterMeta): FinishAfterTarget | null {
  const targets = getFinishAfterTargets(questions, sourceId, answer);
  // A deleted target in its original form must never bind to a different ID.
  if (meta.flowTargetSourceId === sourceId) {
    return targets.find(t => t.id === meta.flowTarget) || null;
  }
  // Copied forms: raw original IDs cannot be used. Require one exact path.
  if (!meta.flowTargetPath) return null;
  const matches = targets.filter(t => t.path === meta.flowTargetPath);
  return matches.length === 1 ? matches[0] : null;
}

export function extractFlowRules(questions: FlowQuestion[]): FlowRule[] {
  return questions.flatMap(q => {
    if(q.fieldType!=='select'||!q.options)return [];
    try {const a=JSON.parse(q.options);if(!Array.isArray(a))return [];
      return a.filter((x:any)=>x&&typeof x==='object'&&x.flowAction&&x.flowAction!=='continue')
        .flatMap((x:any): FlowRule[] => {
          if (x.flowAction === 'finish_after') {
            const target = resolveFinishAfterTarget(questions,q.id,String(x.label),x);
            // Invalid, deleted, or ambiguous destinations never cut the form short.
            return target ? [{questionId:q.id,answer:String(x.label),action:'finish_after',targetQuestionId:target.id}] : [];
          }
          if(x.flowAction==="jump"&&x.flowTargetMode==="shared_subquestion"){
            const target=resolveSharedSubquestionTarget(questions,q.id,x);
            return target?[{questionId:q.id,answer:String(x.label),action:"jump",targetQuestionId:target.id,sharedSubquestion:true}]:[];
          }
          return [{questionId:q.id,answer:String(x.label),action:x.flowAction,targetQuestionId:Number(x.flowTarget)||null,message:x.flowMessage||null}];
        });
    }catch{return [];}
  });
}
export function applyQuestionFlow<T extends {id:number}>(ordered:T[],answers:Record<number,string>,rules:FlowRule[]):{questions:T[];ended:boolean;message:string|null}{
 const result:T[]=[];let index=0;const visited=new Set<number>();
 const finishAfterTargets=new Set<number>();
 while(index<ordered.length){
   const q=ordered[index];if(visited.has(q.id))break;visited.add(q.id);result.push(q);
   const answer=answers[q.id]?.trim();
   const rule=answer?rules.find(r=>r.questionId===q.id&&normalizeFlowValue(r.answer)===normalizeFlowValue(answer)):undefined;
   if(rule?.action==='finish'||rule?.action==='message')return {questions:result,ended:true,message:rule.action==='message'?rule.message||null:null};
   // A reached endpoint becomes the last visible question, even unanswered.
   // Keep ended=false so the existing last-question button enforces required
   // answers/audio and blocking before entering registration. No stale answer
   // at a later endpoint may cause an early automatic exit.
   if(finishAfterTargets.has(q.id))return {questions:result,ended:false,message:null};
   if(rule?.action==='finish_after'&&rule.targetQuestionId!=null&&!visited.has(rule.targetQuestionId))finishAfterTargets.add(rule.targetQuestionId);
   if(rule?.action==='jump'){const next=ordered.findIndex(x=>x.id===rule.targetQuestionId);if(next>index){index=next;continue;}}
   index++;
 }
 return {questions:result,ended:false,message:null};
}


// H2 QUESTION STUDIO: read-only inspection and draft helpers. The production
// resolver above remains byte-identical; nothing here creates an order.
export type StudioQuestion = FlowQuestion & {
  question: string; sortOrder: number; parentQuestionId: number | null;
  triggerOption: string | null; isRequired: number; optionId?: number | null;
  productId?: number;
};
export type StudioOption = {
  label: string; flowAction?: string; flowTarget?: number; flowTargetSourceId?: number;
  flowTargetPath?: string; flowTargetMode?: string; flowMessage?: string; blocking?: boolean; color?: string | null;
  [key: string]: unknown;
};
export function studioOptions(q: Pick<StudioQuestion,"fieldType"|"options">): {rows: StudioOption[]; valid: boolean} {
  if (q.fieldType !== "select") return {rows:[],valid:true};
  const raw=q.options || "";
  try {
    const parsed:unknown=JSON.parse(raw);
    if (!Array.isArray(parsed)) return {rows:[],valid:false};
    if (parsed.some(x=>!(typeof x==="string"&&x.trim() || x&&typeof x==="object"&&typeof x.label==="string"&&x.label.trim()))) return {rows:[],valid:false};
    return {rows:parsed.map(x=>typeof x==="string"?{label:x}:{...x}),valid:true};
  } catch {
    if (/^\s*[\[{"]/.test(raw)) return {rows:[],valid:false};
    return {rows:raw.split(",").map(label=>label.trim()).filter(Boolean).map(label=>({label})),valid:true};
  }
}
export function studioOrderedTree<T extends StudioQuestion>(questions:T[]): T[] {
  const result:T[]=[], seen=new Set<number>();
  const sorted=[...questions].sort((a,b)=>a.sortOrder-b.sortOrder);
  const visit=(q:T)=>{
    if(seen.has(q.id))return;
    seen.add(q.id);result.push(q);
    sorted.filter(child=>child.parentQuestionId===q.id).forEach(visit);
  };
  sorted.filter(q=>!q.parentQuestionId).forEach(visit);
  // Broken records are listed for diagnosis, never silently discarded.
  sorted.forEach(visit);
  return result;
}
export function studioSignature(questions: StudioQuestion[]): string {
  return JSON.stringify([...questions].sort((a,b)=>a.id-b.id).map(q=>[
    q.id,q.productId,q.optionId,q.question,q.fieldType,q.options,q.parentQuestionId,
    q.triggerOption,q.sortOrder,q.isRequired,
  ]));
}
export function studioJumpTargets<T extends StudioQuestion>(questions:T[], source:T):T[]{
  const nested=new Set(getSharedSubquestionTargets(questions,source.id).map(t=>t.id));
  return questions.filter(q=>q.id!==source.id&&(!q.parentQuestionId?q.sortOrder>source.sortOrder:nested.has(q.id)));
}
export function studioSelectedJumpTarget(questions:StudioQuestion[],source:StudioQuestion,row:StudioOption):number|undefined{
  if(row.flowTargetMode==="shared_subquestion")return resolveSharedSubquestionTarget(questions,source.id,row)?.id;
  return questions.find(q=>!q.parentQuestionId&&q.id!==source.id&&q.sortOrder>source.sortOrder&&q.id===Number(row.flowTarget))?.id;
}
export function studioRuleIssue(questions:StudioQuestion[],source:StudioQuestion,row:StudioOption):string|null {
  if(row.flowExcludedChildren!==undefined&&!conditionalChildReferencesValid(questions,source,row))return "Vínculo removido inválido; confira as subperguntas desta resposta.";
  if(row.flowAction==="jump"&&studioSelectedJumpTarget(questions,source,row)===undefined)return "Destino do salto inválido ou removido.";
  if(row.flowAction==="finish_after"&&!resolveFinishAfterTarget(questions,source.id,row.label,row))return "Última pergunta inválida, removida ou ambígua.";
  if(row.flowAction&&!["continue","jump","finish","message","finish_after"].includes(row.flowAction))return "Ação desconhecida; revise antes de salvar.";
  return null;
}
export function studioAudit(questions:StudioQuestion[]){
  const issues:Array<{questionId:number;message:string}>=[];
  const byId=new Map(questions.map(q=>[q.id,q]));
  for(const q of questions){
    if(q.parentQuestionId&&!byId.has(q.parentQuestionId))issues.push({questionId:q.id,message:"Pergunta-pai não encontrada."});
    const seen=new Set<number>();
    let cur:StudioQuestion|undefined=q;
    while(cur){
      if(seen.has(cur.id)){issues.push({questionId:q.id,message:"Vínculo circular na árvore."});break;}
      seen.add(cur.id);cur=cur.parentQuestionId?byId.get(cur.parentQuestionId):undefined;
    }
    const parsed=studioOptions(q);
    if(!parsed.valid)issues.push({questionId:q.id,message:"Opções em formato inválido; revise no editor avançado."});
    const labels=parsed.rows.map(r=>normalizeFlowValue(r.label));
    if(new Set(labels).size!==labels.length)issues.push({questionId:q.id,message:"Respostas duplicadas após normalização."});
    if(q.parentQuestionId&&q.triggerOption){
      const parent=byId.get(q.parentQuestionId);
      if(parent?.fieldType==="select"&&!studioOptions(parent).rows.some(r=>normalizeFlowValue(r.label)===normalizeFlowValue(q.triggerOption)))issues.push({questionId:q.id,message:"Resposta que ativa este ramo não existe mais na pergunta-pai."});
    }
    for(const row of parsed.rows){
      const issue=studioRuleIssue(questions,q,row);
      if(issue)issues.push({questionId:q.id,message:row.label+": "+issue});
    }
  }
  if(byId.size!==questions.length)issues.push({questionId:questions[0]?.id||0,message:"IDs de pergunta duplicados."});
  return issues;
}
export function studioPreview<T extends StudioQuestion>(
  questions:T[], answers:Record<number,string>, vehicleKind:(label:string)=>string|null|undefined=()=>null,
) {
  const ordered:T[]=[], seen=new Set<number>();
  // Match the visible questionnaire's ordering and vehicle-model rule.
  // This is a simulation only: no uploads, customer sessions, or checkout.
  const append=(q:T)=>{
    if(seen.has(q.id))return;
    seen.add(q.id);ordered.push(q);
    const raw=questions.filter(c=>c.parentQuestionId===q.id).sort((a,b)=>a.sortOrder-b.sortOrder);
    const models=vehicleKind(q.question)==="brand"?raw.filter(c=>vehicleKind(c.question)==="model"):[];
    const children=models.length?[models[0],...raw.filter(c=>vehicleKind(c.question)!=="model")]:raw;
    const answer=answers[q.id]?.trim()||"";
    for(const child of children){
      const generic=vehicleKind(q.question)==="brand"&&vehicleKind(child.question)==="model";
      if(generic?!!answer:(!child.triggerOption||normalizeFlowValue(answer)===normalizeFlowValue(child.triggerOption)))append(child);
    }
  };
  questions.filter(q=>!q.parentQuestionId).sort((a,b)=>a.sortOrder-b.sortOrder).forEach(append);
  const state=resolveSharedQuestionFlow(questions,answers,vehicleKind)??applyQuestionFlow(ordered,answers,extractFlowRules(questions));
  const path:T[]=[];
  for(const q of state.questions){
    path.push(q);
    if(!Object.prototype.hasOwnProperty.call(answers,q.id)||q.isRequired===1&&!answers[q.id]?.trim())return {path,next:q,status:"answer" as const,message:null};
    const row=studioOptions(q).rows.find(r=>r.label===answers[q.id]);
    if(!vehicleKind(q.question)&&row?.blocking===true)return {path,next:null,status:"blocked" as const,message:"Esta resposta bloqueia o pedido."};
  }
  return {path,next:null,status:state.message?"message" as const:"finished" as const,message:state.message};
}


// ADM-only navigation projection. Parent links form the visual tree; jump and
// finish-after rules never create extra nodes or mutate the saved questionnaire.
// The existing studioOrderedTree supplies parent-before-child order. Broken
// links are exposed as detached roots, not dropped or followed into a cycle.
type StudioNavigationNode<T extends StudioQuestion> = {
  question:T; number:number; parentId:number|null; depth:number;
  childCount:number; detached:boolean; matched:boolean; expanded:boolean;
};
export function studioTreeNavigation<T extends StudioQuestion>(
  ordered:T[], collapsed:ReadonlySet<number>, search:string,
) {
  const query=normalizeFlowValue(search);
  const nodes:StudioNavigationNode<T>[]=[];
  const byId=new Map<number,StudioNavigationNode<T>>();
  for(const [index,q] of ordered.entries()){
    if(byId.has(q.id))continue;
    const parent=q.parentQuestionId?byId.get(q.parentQuestionId):undefined;
    const number=index+1;
    const matched=!!query&&(/^P\d+$/.test(query)
      ?query==="P"+number
      :String(q.id)===query||normalizeFlowValue("P"+number+" "+q.question+" "+(q.triggerOption||"")).includes(query));
    const node:StudioNavigationNode<T>={question:q,number,parentId:parent?.question.id??null,
      depth:parent?parent.depth+1:0,childCount:0,detached:!!q.parentQuestionId&&!parent,matched,expanded:false};
    if(parent)parent.childCount++;
    byId.set(q.id,node);nodes.push(node);
  }
  const included=new Set<number>();
  if(query)for(let i=nodes.length-1;i>=0;i--){
    const node=nodes[i];
    if(node.matched||included.has(node.question.id)){
      included.add(node.question.id);
      if(node.parentId!==null)included.add(node.parentId);
    }
  }
  const visible:StudioNavigationNode<T>[]=[], visibleIds=new Set<number>();
  for(const node of nodes){
    if(query?included.has(node.question.id):node.parentId===null||
      (visibleIds.has(node.parentId)&&!collapsed.has(node.parentId))){
      visible.push(node);visibleIds.add(node.question.id);
      if(node.parentId!==null)byId.get(node.parentId)!.expanded=true;
    }
  }
  return {nodes,visible,matchedCount:nodes.filter(n=>n.matched).length};
}


// Explicit shared links preserve the stored parent and trigger. Legacy jumps
// are unchanged. A shared link may only move forward to a child of the source
// or of one of its ancestors; unrelated unanswered parents cannot be skipped.
type SharedSubquestionMeta = FinishAfterMeta & {flowTargetMode?: string|null};
function structuralOrder<T extends FlowQuestion>(questions:T[], vehicleKind:(label:string)=>string|null|undefined=()=>null):T[]{
  const children=new Map<number|null,T[]>();
  for(const q of questions){
    const parent=q.parentQuestionId||null;
    const siblings=children.get(parent)||[];siblings.push(q);children.set(parent,siblings);
  }
  const ordered:T[]=[],seen=new Set<number>();
  const sorted=(xs:T[])=>[...xs].sort((a,b)=>(a.sortOrder??0)-(b.sortOrder??0));
  const stack=sorted(children.get(null)||[]).reverse();
  while(stack.length){
    const q=stack.pop()!;
    if(seen.has(q.id))continue;
    seen.add(q.id);ordered.push(q);
    const raw=sorted(children.get(q.id)||[]);
    const models=vehicleKind(q.question||"")==="brand"?raw.filter(c=>vehicleKind(c.question||"")==="model"):[];
    const next=models.length?[models[0],...raw.filter(c=>vehicleKind(c.question||"")!=="model")]:raw;
    for(let i=next.length-1;i>=0;i--)stack.push(next[i]);
  }
  return ordered;
}
export function getSharedSubquestionTargets(questions:FlowQuestion[],sourceId:number):FinishAfterTarget[]{
  const byId=new Map(questions.map(q=>[q.id,q]));
  if(byId.size!==questions.length)return [];
  const source=byId.get(sourceId);
  if(!source||!questionPath(source,byId))return [];
  const ancestors=new Set<number>();
  let current:FlowQuestion|undefined=source;
  while(current){if(ancestors.has(current.id))return [];ancestors.add(current.id);current=current.parentQuestionId?byId.get(current.parentQuestionId):undefined;}
  const order=structuralOrder(questions),sourceIndex=order.findIndex(q=>q.id===sourceId);
  if(sourceIndex<0)return [];
  return order.slice(sourceIndex+1).flatMap(q=>{
    if(!q.parentQuestionId||!ancestors.has(q.parentQuestionId))return [];
    const path=questionPath(q,byId);
    return path?[{id:q.id,label:path.map(([label,,trigger])=>trigger?label+" (se "+trigger+")":label).join(" → "),path:JSON.stringify(path)}]:[];
  });
}
export function resolveSharedSubquestionTarget(questions:FlowQuestion[],sourceId:number,meta:SharedSubquestionMeta):FinishAfterTarget|null{
  if(meta.flowTargetMode!=="shared_subquestion")return null;
  const targets=getSharedSubquestionTargets(questions,sourceId);
  if(meta.flowTargetSourceId===sourceId)return targets.find(t=>t.id===Number(meta.flowTarget))||null;
  if(!meta.flowTargetPath)return null;
  const matches=targets.filter(t=>t.path===meta.flowTargetPath);
  return matches.length===1?matches[0]:null;
}
// Forms with no valid explicit shared links use their original runtime.
export function resolveSharedQuestionFlow<T extends FlowQuestion>(
  questions:T[],answers:Record<number,string>,vehicleKind:(label:string)=>string|null|undefined=()=>null,
):{questions:T[];ended:boolean;message:string|null}|null{
  const rules=extractFlowRules(questions);
  const exclusions=conditionalExclusionsForAnswers(questions,answers);
  if(!rules.some(r=>r.sharedSubquestion)&&!exclusions.configured)return null;
  const order=structuralOrder(questions,vehicleKind),position=new Map(order.map((q,i)=>[q.id,i]));
  const byId=new Map(order.map(q=>[q.id,q])),visited=new Set<number>(),endpoints=new Set<number>();
  const result:T[]=[];
  let index=0,forced:number|null=null;
  const naturallyVisible=(q:T)=>{
    if(!q.parentQuestionId)return true;
    if(!visited.has(q.parentQuestionId))return false;
    if(exclusions.byParent.get(q.parentQuestionId)?.has(q.id))return false;
    const parent=byId.get(q.parentQuestionId);
    const value=answers[q.parentQuestionId]?.trim()||"";
    if(parent&&vehicleKind(parent.question||"")==="brand"&&vehicleKind(q.question||"")==="model")return !!value;
    return !q.triggerOption||normalizeFlowValue(q.triggerOption)===normalizeFlowValue(value);
  };
  while(index<order.length){
    const q=order[index];
    const explicitlyReached=forced===q.id&&!!q.parentQuestionId&&visited.has(q.parentQuestionId);
    forced=null;
    if(visited.has(q.id)||(!explicitlyReached&&!naturallyVisible(q))){index++;continue;}
    visited.add(q.id);result.push(q);
    const answer=answers[q.id]?.trim();
    const rule=answer?rules.find(r=>r.questionId===q.id&&normalizeFlowValue(r.answer)===normalizeFlowValue(answer)):undefined;
    if(rule?.action==="finish"||rule?.action==="message")return {questions:result,ended:true,message:rule.action==="message"?rule.message||null:null};
    if(endpoints.has(q.id))return {questions:result,ended:false,message:null};
    if(rule?.action==="finish_after"&&rule.targetQuestionId!=null&&!visited.has(rule.targetQuestionId))endpoints.add(rule.targetQuestionId);
    if(rule?.action==="jump"&&rule.targetQuestionId!=null){
      const next=position.get(rule.targetQuestionId),target=byId.get(rule.targetQuestionId);
      if(next!==undefined&&next>index&&target){
        if(rule.sharedSubquestion&&target.parentQuestionId&&visited.has(target.parentQuestionId)){
          forced=target.id;index=next;continue;
        }
        if(!rule.sharedSubquestion&&naturallyVisible(target)){index=next;continue;}
      }
    }
    index++;
  }
  return {questions:result,ended:false,message:null};
}
export function sharedQuestionDepth(questions:FlowQuestion[],id:number):number{
  const byId=new Map(questions.map(q=>[q.id,q])),seen=new Set<number>();let depth=0,current=byId.get(id);
  while(current?.parentQuestionId&&!seen.has(current.id)){
    seen.add(current.id);const parent=byId.get(current.parentQuestionId);if(!parent)break;depth++;current=parent;
  }
  return depth;
}


// A completed screen is a UI marker, not the source of truth for its text.
// The selected option is refreshed from the catalog; never render the old
// captured string after its rule changes or is removed.
export function currentQuestionnaireCompletionMessage(openMessage:string|null,flow:{ended:boolean;message:string|null}):string|null{
  return openMessage&&flow.ended?flow.message||null:null;
}


// Administrative safety checks only. The customer resolver above is unchanged.
// Existing references are never removed, renamed or transferred implicitly.
export type StudioBlockingReference={questionId:number;answer:string};
export function studioBlockingReferences(raw:unknown):StudioBlockingReference[]|null{
  if(raw===undefined||raw===null||raw==="")return [];
  if(typeof raw!=="string")return null;
  try{
    const rows:unknown=JSON.parse(raw);
    if(!Array.isArray(rows)||rows.some(r=>!r||!Number.isSafeInteger(Number(r.questionId))||Number(r.questionId)<=0||typeof r.answer!=="string"||!r.answer.trim()))return null;
    return rows.map(r=>({questionId:Number(r.questionId),answer:r.answer}));
  }catch{return null;}
}
const blockingLabel=(value:string)=>normalizeFlowValue(value).replace(/\s+/g," ");
export function studioResponseDependencies(questions:StudioQuestion[],id:number,label:string,external:StudioBlockingReference[]|null):string[]{
  if(external===null)return ["Não foi possível conferir as regras de bloqueio."];
  const issues:string[]=[];
  const children=questions.filter(q=>q.parentQuestionId===id&&q.triggerOption&&normalizeFlowValue(q.triggerOption)===normalizeFlowValue(label));
  if(children.length)issues.push("Subperguntas vinculadas: "+children.map(q=>q.question).join("; ")+".");
  if(external.some(r=>r.questionId===id&&blockingLabel(r.answer)===blockingLabel(label)))issues.push("Existe regra de bloqueio vinculada a esta resposta.");
  const source=questions.find(q=>q.id===id);
  if(source&&studioOptions(source).rows.some(r=>normalizeFlowValue(r.label)===normalizeFlowValue(label)&&r.blocking===true))issues.push("Esta resposta possui bloqueio próprio.");
  return issues;
}
export function studioNewStructureIssues(before:StudioQuestion[],after:StudioQuestion[]):string[]{
  const old=new Set(studioAudit(before).map(i=>i.questionId+":"+i.message));
  return studioAudit(after).filter(i=>!old.has(i.questionId+":"+i.message)).map(i=>"Pergunta "+(after.find(q=>q.id===i.questionId)?.question||i.questionId)+": "+i.message);
}
export function studioStructuralEditIssues(before:StudioQuestion[],after:StudioQuestion[],id:number,external:StudioBlockingReference[]|null):string[]{
  const previous=before.find(q=>q.id===id),next=after.find(q=>q.id===id);
  if(!previous||!next)return ["Pergunta não localizada."];
  const oldRows=studioOptions(previous).rows,newRows=studioOptions(next).rows;
  const removed=oldRows.filter(row=>!newRows.some(r=>r.label===row.label));
  const issues=removed.flatMap(row=>studioResponseDependencies(before,id,row.label,external).map(issue=>"Resposta "+row.label+": "+issue));
  return [...issues,...studioNewStructureIssues(before,after)];
}
export function studioDeleteIssues(questions:StudioQuestion[],id:number,external:StudioBlockingReference[]|null):string[]{
  if(external===null)return ["Não foi possível conferir as regras de bloqueio."];
  const issues:string[]=[];
  const children=questions.filter(q=>q.parentQuestionId===id);
  if(children.length)issues.push("Subperguntas vinculadas: "+children.map(q=>q.question).join("; ")+".");
  if(external.some(r=>r.questionId===id))issues.push("Há regras de bloqueio vinculadas a esta pergunta.");
  const sources=new Set(extractFlowRules(questions).filter(r=>r.questionId!==id&&r.targetQuestionId===id).map(r=>r.questionId));
  for(const q of questions)if(q.id!==id&&studioOptions(q).rows.some(r=>["jump","finish_after"].includes(r.flowAction||"")&&Number(r.flowTarget)===id))sources.add(q.id);
  if(sources.size)issues.push("Destino de regras em: "+questions.filter(q=>sources.has(q.id)).map(q=>q.question).join("; ")+".");
  return [...issues,...studioNewStructureIssues(questions,questions.filter(q=>q.id!==id))];
}


// Until copy can remap all external and ID-only references transactionally,
// do not claim a lossy replacement succeeded. Preserve both forms unchanged.
export function studioCopyIssues(source:StudioQuestion[],destination:StudioQuestion[],external:StudioBlockingReference[]|null):string[]{
  if(external===null)return ["Não foi possível conferir as regras de bloqueio."];
  if(!source.length)return ["O formulário de origem não tem perguntas."];
  const sourceIds=new Set(source.map(q=>q.id)),destinationIds=new Set(destination.map(q=>q.id));
  const issues:string[]=[];
  if(external.some(r=>sourceIds.has(r.questionId)))issues.push("A origem possui bloqueios externos que a cópia atual não remapeia.");
  if(external.some(r=>destinationIds.has(r.questionId)))issues.push("O destino possui bloqueios externos vinculados às perguntas atuais.");
  if(studioAudit(source).length)issues.push("A origem possui vínculos ou opções inconsistentes. Revise antes de copiar.");
  for(const q of source)for(const row of studioOptions(q).rows){
    if(row.flowExcludedChildren!==undefined&&!conditionalChildReferencesCopyable(source,q,row))issues.push("Vínculo removido de "+q.question+" não pode ser copiado com segurança.");
    if(row.flowAction==="jump"&&row.flowTargetMode!=="shared_subquestion"){
      issues.push("Salto em "+q.question+" usa um ID que a cópia atual não remapeia.");continue;
    }
    const targets=row.flowAction==="finish_after"?getFinishAfterTargets(source,q.id,row.label):row.flowAction==="jump"?getSharedSubquestionTargets(source,q.id):[];
    if(row.flowAction==="finish_after"||row.flowAction==="jump"){
      const actual=row.flowAction==="finish_after"?resolveFinishAfterTarget(source,q.id,row.label,row):resolveSharedSubquestionTarget(source,q.id,row);
      if(!actual||!row.flowTargetPath||actual.path!==row.flowTargetPath||targets.filter(t=>t.path===row.flowTargetPath).length!==1)issues.push("Destino de "+q.question+" não pode ser copiado com segurança.");
    }
  }
  return issues;
}


// RESPONSE-LOCAL CONDITIONAL LINKS v1.
// A removal is stored in the selected answer's existing option JSON. Never
// delete/reparent a question or modify a sibling answer to detach one link.
// Original IDs remain authoritative; copied forms require a unique exact path.
export type ConditionalChildReference={sourceId:number;childId:number;path:string};
function readConditionalChildReferences(row:StudioOption):ConditionalChildReference[]|null{
  const raw=row.flowExcludedChildren;
  if(raw===undefined)return [];
  if(!Array.isArray(raw))return null;
  if(raw.some(v=>!v||typeof v!=="object"||!Number.isSafeInteger(v.sourceId)||v.sourceId<=0||
      !Number.isSafeInteger(v.childId)||v.childId<=0||typeof v.path!=="string"||!v.path))return null;
  return raw as ConditionalChildReference[];
}
function resolveConditionalChildReference<T extends FlowQuestion>(questions:T[],source:T,ref:ConditionalChildReference):T|null{
  const children=questions.filter(q=>q.parentQuestionId===source.id);
  if(ref.sourceId===source.id)return children.find(q=>q.id===ref.childId)??null;
  const byId=new Map(questions.map(q=>[q.id,q]));
  if(byId.size!==questions.length)return null;
  const matches=children.filter(q=>JSON.stringify(questionPath(q,byId))===ref.path);
  return matches.length===1?matches[0]:null;
}
function conditionalChildReferencesValid<T extends FlowQuestion>(questions:T[],source:T,row:StudioOption){
  const refs=readConditionalChildReferences(row);
  return refs!==null&&refs.every(ref=>!!resolveConditionalChildReference(questions,source,ref));
}
function conditionalChildReferencesCopyable<T extends FlowQuestion>(questions:T[],source:T,row:StudioOption){
  const refs=readConditionalChildReferences(row);
  if(refs===null)return false;
  const byId=new Map(questions.map(q=>[q.id,q]));
  return refs.every(ref=>{
    const actual=resolveConditionalChildReference(questions,source,ref);
    if(!actual||JSON.stringify(questionPath(actual,byId))!==ref.path)return false;
    return questions.filter(q=>q.parentQuestionId===source.id&&JSON.stringify(questionPath(q,byId))===ref.path).length===1;
  });
}
function conditionalExclusionsForAnswers<T extends FlowQuestion>(questions:T[],answers:Record<number,string>){
  const byParent=new Map<number,Set<number>>();
  let configured=false;
  for(const source of questions){
    const rows=studioOptions(source).rows;
    if(!rows.some(row=>Array.isArray(row.flowExcludedChildren)))continue;
    configured=true;
    const answer=normalizeFlowValue(answers[source.id]);
    if(!answer)continue;
    const matching=rows.filter(row=>normalizeFlowValue(row.label)===answer);
    if(matching.length!==1)continue;
    const refs=readConditionalChildReferences(matching[0]);
    if(!refs)continue;
    const removed=new Set<number>();
    for(const ref of refs){
      const child=resolveConditionalChildReference(questions,source,ref);
      if(child)removed.add(child.id);
    }
    if(removed.size)byParent.set(source.id,removed);
  }
  return {configured,byParent};
}
export function studioResponseChildLinks<T extends FlowQuestion>(questions:T[],source:T,row:StudioOption,
  vehicleKind:(label:string)=>string|null|undefined=()=>null){
  const raw=questions.filter(q=>q.parentQuestionId===source.id).sort((a,b)=>(a.sortOrder??0)-(b.sortOrder??0));
  const models=vehicleKind(source.question||"")==="brand"?raw.filter(q=>vehicleKind(q.question||"")==="model"):[];
  const direct=(models.length?[models[0],...raw.filter(q=>vehicleKind(q.question||"")!=="model")]:raw).filter(q=>
    vehicleKind(source.question||"")==="brand"&&vehicleKind(q.question||"")==="model"?!!row.label.trim():
      !q.triggerOption||normalizeFlowValue(q.triggerOption)===normalizeFlowValue(row.label));
  const suppressed=new Set((readConditionalChildReferences(row)??[]).map(ref=>resolveConditionalChildReference(questions,source,ref)?.id));
  const active=direct.filter(q=>!suppressed.has(q.id)),removed=direct.filter(q=>suppressed.has(q.id));
  const target=row.flowAction==="jump"?resolveSharedSubquestionTarget(questions,source.id,row):null;
  const shared=target?questions.find(q=>q.id===target.id)??null:null;
  return {active,removed,shared};
}
// Returns a patch for ONE answer only. Removing an explicit shared destination
// clears only that jump, falling back to normal continuation. A natural link
// is suppressed for this answer, including when it was also a shared target.
export function studioResponseChildLinkPatch<T extends FlowQuestion>(questions:T[],source:T,row:StudioOption,childId:number,
  remove:boolean,vehicleKind:(label:string)=>string|null|undefined=()=>null):Partial<StudioOption>|null{
  const links=studioResponseChildLinks(questions,source,row,vehicleKind);
  const refs=readConditionalChildReferences(row);
  if(refs===null)return null;
  if(!remove){
    if(!links.removed.some(q=>q.id===childId))return null;
    return {flowExcludedChildren:refs.filter(ref=>resolveConditionalChildReference(questions,source,ref)?.id!==childId)};
  }
  const natural=links.active.find(q=>q.id===childId);
  const shared=links.shared?.id===childId;
  if(!natural&&!shared)return null;
  const next=refs.filter(ref=>resolveConditionalChildReference(questions,source,ref)?.id!==childId);
  if(natural){
    const path=questionPath(natural,new Map(questions.map(q=>[q.id,q])));
    if(!path)return null;
    next.push({sourceId:source.id,childId:natural.id,path:JSON.stringify(path)});
  }else if(links.removed.some(q=>q.id===childId)){
    // A separate explicit shared link may coexist with a natural suppression.
    // Removing that explicit link must keep the natural suppression in force.
    next.push(...refs.filter(ref=>resolveConditionalChildReference(questions,source,ref)?.id===childId));
  }
  return {flowExcludedChildren:next,...(shared?{flowAction:"continue",flowTarget:undefined,flowTargetSourceId:undefined,flowTargetPath:undefined,flowTargetMode:undefined}:{})};
}


// Complete option-copy planning. Resolve on the SOURCE graph, then translate
// to explicit NEW ids; never guess a stale target from its display text.
export type CopyBlockingRule = Record<string,unknown> & {questionId:number|string;answer:string};
const copyRuleAnswer=(value:string)=>normalizeFlowValue(value).replace(/\s+/g," ");
const copyRuleId=(id:number,answer:string)=>id+":"+answer.trim().toLocaleUpperCase("pt-BR");
function copyId(map:Readonly<Record<number,number>>,id:number):number{
  const next=map[id];
  if(!Number.isSafeInteger(next)||next<=0)throw new Error("ID de destino não remapeado: "+id);
  return next;
}
function readCopyManifest(raw:unknown):CopyBlockingRule[]{
  if(raw===undefined||raw===null||raw==="")return [];
  if(typeof raw!=="string")throw new Error("Regras de bloqueio não conferidas.");
  let parsed:unknown;
  try{parsed=JSON.parse(raw);}catch{throw new Error("Regras de bloqueio em formato inválido.");}
  if(!Array.isArray(parsed)||parsed.some(r=>!r||typeof r!=="object"||Array.isArray(r)||
    !Number.isSafeInteger(Number(r.questionId))||Number(r.questionId)<=0||
    typeof r.answer!=="string"||!r.answer.trim()))throw new Error("Regras de bloqueio em formato inválido.");
  return parsed;
}
export function studioCopySignature(questions:StudioQuestion[]):string{
  const keys=["helpText","audioMinDurationSeconds","audioMaxDurationSeconds","allowAudioRerecord",
    "allowAudioFileUpload","questionPresentation","questionAudioUrl","questionAudioStorageKey","showQuestionTextWithAudio"];
  return JSON.stringify([studioSignature(questions),[...questions].sort((a,b)=>a.id-b.id).map(q=>{
    const record=q as unknown as Record<string,unknown>;
    return [q.id,...keys.map(key=>record[key]??null)];
  })]);
}
function remapCopyOptions(source:StudioQuestion[],q:StudioQuestion,map:Readonly<Record<number,number>>):string|null{
  const parsed=studioOptions(q);
  if(!parsed.valid)throw new Error("Opções inválidas em "+q.question);
  if(!parsed.rows.some(r=>r.flowAction==="jump"||r.flowAction==="finish_after"||r.flowExcludedChildren!==undefined))return q.options;
  const raw=JSON.parse(q.options||"[]");
  const byId=new Map(source.map(item=>[item.id,item]));
  return JSON.stringify(raw.map((value:unknown)=>{
    if(typeof value==="string")return value;
    const row=value as StudioOption;
    const next={...row};
    if(row.flowAction==="jump"||row.flowAction==="finish_after"){
      const actual=row.flowAction==="finish_after"?resolveFinishAfterTarget(source,q.id,row.label,row):
        row.flowTargetMode==="shared_subquestion"?resolveSharedSubquestionTarget(source,q.id,row):null;
      const targetId=actual?.id??(row.flowAction==="jump"&&row.flowTargetMode!=="shared_subquestion"?studioSelectedJumpTarget(source,q,row):undefined);
      if(targetId===undefined)throw new Error("Destino inválido em "+q.question);
      next.flowTarget=copyId(map,targetId);
      if(actual){
        next.flowTargetSourceId=copyId(map,q.id);
        next.flowTargetPath=actual.path;
      }else{
        // Legacy principal jumps use a raw id. Do not retain stale path metadata.
        delete next.flowTargetSourceId;delete next.flowTargetPath;
      }
    }
    if(row.flowExcludedChildren!==undefined){
      const refs=readConditionalChildReferences(row);
      if(!refs)throw new Error("Vínculo removido inválido em "+q.question);
      next.flowExcludedChildren=refs.map(ref=>{
        const actual=resolveConditionalChildReference(source,q,ref);
        const path=actual&&questionPath(actual,byId);
        if(!actual||!path)throw new Error("Vínculo removido inválido em "+q.question);
        return {sourceId:copyId(map,q.id),childId:copyId(map,actual.id),path:JSON.stringify(path)};
      });
    }
    return next;
  }));
}
export function remapStudioCopy(source:StudioQuestion[],map:Readonly<Record<number,number>>):StudioQuestion[]{
  if(new Set(source.map(q=>q.id)).size!==source.length||
     new Set(source.map(q=>copyId(map,q.id))).size!==source.length)throw new Error("Mapa de perguntas inválido.");
  const copied=source.map(q=>({...q,id:copyId(map,q.id),
    parentQuestionId:q.parentQuestionId?copyId(map,q.parentQuestionId):null,
    options:remapCopyOptions(source,q,map)}));
  const issues=studioAudit(copied);
  if(issues.length)throw new Error("Cópia protegida. "+issues.map(x=>x.message).join(" "));
  return copied;
}
export function planStudioCopy(source:StudioQuestion[],destination:StudioQuestion[],raw:unknown){
  if(!source.length)throw new Error("O formulário de origem não tem perguntas.");
  const sourceIds=new Set(source.map(q=>q.id)),destinationIds=new Set(destination.map(q=>q.id));
  if(sourceIds.size!==source.length||destinationIds.size!==destination.length||
     [...sourceIds].some(id=>!Number.isSafeInteger(id)||id<=0||destinationIds.has(id))||
     [...destinationIds].some(id=>!Number.isSafeInteger(id)||id<=0))throw new Error("Origem e destino inconsistentes.");
  const issues=studioAudit(source);
  if(issues.length)throw new Error("Cópia protegida. "+issues.map(x=>x.message).join(" "));
  // Exercise every reference before any database insert/delete.
  remapStudioCopy(source,Object.fromEntries(source.map(q=>[q.id,q.id])));
  const rules=readCopyManifest(raw);
  const sourceRules=rules.filter(r=>sourceIds.has(Number(r.questionId)));
  const answerKeys=new Set<string>();
  for(const rule of sourceRules){
    const q=source.find(item=>item.id===Number(rule.questionId))!;
    const answer=copyRuleAnswer(rule.answer),key=q.id+":"+answer;
    if(q.fieldType!=="select"||studioOptions(q).rows.filter(r=>copyRuleAnswer(r.label)===answer).length!==1||answerKeys.has(key))
      throw new Error("Regra de bloqueio inválida ou duplicada em "+q.question);
    answerKeys.add(key);
  }
  const replacedRules=rules.filter(r=>destinationIds.has(Number(r.questionId))).length;
  return {sourceRules,replacedRules,retainedRules:rules.filter(r=>!destinationIds.has(Number(r.questionId)))};
}
export function remapStudioCopyManifest(plan:ReturnType<typeof planStudioCopy>,map:Readonly<Record<number,number>>){
  const newIds=new Set(Object.values(map));
  if(plan.retainedRules.some(r=>newIds.has(Number(r.questionId))))throw new Error("Novo ID já possui regra de bloqueio.");
  const used=new Set(plan.retainedRules.map(r=>String(r.id??copyRuleId(Number(r.questionId),r.answer))));
  const clones=plan.sourceRules.map(rule=>{
    const questionId=copyId(map,Number(rule.questionId)),id=copyRuleId(questionId,rule.answer);
    if(used.has(id))throw new Error("Identificador de bloqueio duplicado.");
    used.add(id);
    return {...rule,questionId,id};
  });
  return [...plan.retainedRules,...clones];
}
