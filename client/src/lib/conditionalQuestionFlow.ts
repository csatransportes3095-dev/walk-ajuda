export const normalizeFlowValue = (value: string | null | undefined) =>
  String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLocaleUpperCase('pt-BR');

export type FlowRule = { questionId: number; answer: string; action: 'continue'|'jump'|'finish'|'message'|'finish_after'; targetQuestionId?: number|null; message?: string|null };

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
