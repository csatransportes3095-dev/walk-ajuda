import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {readFileSync} from "node:fs";
import {isExactQuestionnaireCopyChange,isExactQuestionnaireMessageRefresh} from "./verify-home-migration.mjs";
import {isExactVipProtectionChange} from "../vip-protection/verify-scope.mjs";
const p="client/src/pages/AdminProducts.tsx";
const readBase=path=>execFileSync("git",["show",process.env.BASE_SHA+":"+path],{encoding:"utf8",maxBuffer:4*1024*1024});
const before=readBase(p),after=readFileSync(p,"utf8");
const start=s=>s.indexOf("export function QuestionFlowEditor("),end=s=>s.indexOf("\nfunction OptionCard(",start(s));
assert.ok(start(before)>0&&start(after)>0&&end(before)>start(before)&&end(after)>start(after));
assert.equal(before.slice(0,start(before)),after.slice(0,start(after)));
let expected=before.slice(end(before));
function remove(a,b){const i=expected.indexOf(a),j=expected.indexOf(b,i+a.length);assert.ok(i>=0&&j>i,a);expected=expected.slice(0,i)+expected.slice(j);}
if(!before.includes("export function QuestionFormManager(")){
 remove("  // Question form state\n","  const createDocMut");
 remove("  const createQMut =","  const [editingDocId");
 remove("  const [flowEditorId, setFlowEditorId]","  const totalDocs");
 const a="          {/* === PERGUNTAS INDIVIDUAIS === */}",b="\n        </div>\n      )}\n    </div>\n  );\n}";
 const i=expected.indexOf(a),j=expected.indexOf(b,i+a.length);assert.ok(i>=0&&j>i);
 expected=expected.slice(0,i)+a+"\n          <QuestionFormManager opt={opt} productId={productId} allProducts={allProducts}/>"+expected.slice(j);
}
assert.equal(after.slice(end(after)),expected,"Only questionnaire management may change");
const engine="client/src/lib/conditionalQuestionFlow.ts";
const oldEngine=readBase(engine),newEngine=readFileSync(engine,"utf8");
if(!oldEngine.includes("export function resolveSharedQuestionFlow")&&newEngine.includes("export function resolveSharedQuestionFlow")){
 const sameBlock=(a,b)=>{
  const x=oldEngine.indexOf(a),y=oldEngine.indexOf(b,x),u=newEngine.indexOf(a),v=newEngine.indexOf(b,u);
  assert.ok(x>=0&&y>x&&u>=0&&v>u,a);assert.equal(oldEngine.slice(x,y),newEngine.slice(u,v),a);
 };
 sameBlock("// The existing option JSON","export function extractFlowRules");
 sameBlock("export function applyQuestionFlow","// H2 QUESTION STUDIO:");
 const nav="// ADM-only navigation projection";assert.ok(newEngine.slice(newEngine.indexOf(nav)).startsWith(oldEngine.slice(oldEngine.indexOf(nav))));
}else if(process.env.BASE_SHA==="a05456d472831b868363262836d4821df8b2b574"){
 // Narrow exception for response-local links: exact edits to the shared
 // resolver and reference checks; all previous code and regression tests stay.
 let expectedEngine=oldEngine;
 for(const [from,to] of [["  if(!rules.some(r=>r.sharedSubquestion))return null;\n  const order=structuralOrder(questions,vehicleKind)","  const exclusions=conditionalExclusionsForAnswers(questions,answers);\n  if(!rules.some(r=>r.sharedSubquestion)&&!exclusions.configured)return null;\n  const order=structuralOrder(questions,vehicleKind)"],["    if(!visited.has(q.parentQuestionId))return false;\n    const parent=byId.get(q.parentQuestionId);","    if(!visited.has(q.parentQuestionId))return false;\n    if(exclusions.byParent.get(q.parentQuestionId)?.has(q.id))return false;\n    const parent=byId.get(q.parentQuestionId);"],["export function studioRuleIssue(questions:StudioQuestion[],source:StudioQuestion,row:StudioOption):string|null {\n","export function studioRuleIssue(questions:StudioQuestion[],source:StudioQuestion,row:StudioOption):string|null {\n  if(row.flowExcludedChildren!==undefined&&!conditionalChildReferencesValid(questions,source,row))return \"Vínculo removido inválido; confira as subperguntas desta resposta.\";\n"],["  for(const q of source)for(const row of studioOptions(q).rows){\n    if(row.flowAction===\"jump\"","  for(const q of source)for(const row of studioOptions(q).rows){\n    if(row.flowExcludedChildren!==undefined&&!conditionalChildReferencesCopyable(source,q,row))issues.push(\"Vínculo removido de \"+q.question+\" não pode ser copiado com segurança.\");\n    if(row.flowAction===\"jump\""]]){
   assert.equal(expectedEngine.split(from).length,2,"Unexpected conditional link migration anchor");
   expectedEngine=expectedEngine.replace(from,()=>to);
 }
 assert.ok(newEngine.startsWith(expectedEngine+"\n\n// RESPONSE-LOCAL CONDITIONAL LINKS v1."),"Unexpected engine change");
}else assert.ok(newEngine.startsWith(oldEngine),"Existing engine must remain byte-identical");
const tests="server/questionFlowFinishAfter.test.ts";
assert.ok(readFileSync(tests,"utf8").startsWith(readBase(tests)),"Existing regression assertions must remain");

const home="client/src/pages/Home.tsx";
const oldHome=readBase(home),newHome=readFileSync(home,"utf8");
if(oldHome!==newHome&&!isExactQuestionnaireCopyChange(process.env.BASE_SHA)&&!isExactQuestionnaireMessageRefresh(process.env.BASE_SHA)&&!isExactVipProtectionChange(process.env.BASE_SHA)){
 assert.ok(!oldHome.includes("resolveSharedQuestionFlow")&&newHome.includes("resolveSharedQuestionFlow"),"Only the explicit shared-question migration may touch Home");
 const segments=[
  ["// Preflight: keep failures visible","// Validar uploads: documentos dinâmicos ou legados"],
  ["// Montar respostas das perguntas","// Answers are tied to the option"],
  ["// FLOW_STALE_ANSWERS_CLEANUP_20261025","// Calcula o próximo índice considerando"],
 ];
 const mask=s=>{let out=s.replace(/^import \{ extractFlowRules, applyQuestionFlow[^\n]*\n/,"");for(const [a,b] of segments){const i=out.indexOf(a),j=out.indexOf(b,i);assert.ok(i>=0&&j>i,a);out=out.slice(0,i)+a+"\n"+out.slice(j);}return out;};
 assert.equal(mask(oldHome),mask(newHome),"Customer code outside questionnaire path/validation/answers must be unchanged");
}
