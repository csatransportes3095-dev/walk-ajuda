import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {readFileSync} from "node:fs";
import {isExactQuestionnaireCopyChange,isExactQuestionnaireMessageRefresh} from "./verify-home-migration.mjs";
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
}else assert.ok(newEngine.startsWith(oldEngine),"Existing engine must remain byte-identical");
const tests="server/questionFlowFinishAfter.test.ts";
assert.ok(readFileSync(tests,"utf8").startsWith(readBase(tests)),"Existing regression assertions must remain");

const home="client/src/pages/Home.tsx";
const oldHome=readBase(home),newHome=readFileSync(home,"utf8");
if(oldHome!==newHome&&!isExactQuestionnaireCopyChange(process.env.BASE_SHA)&&!isExactQuestionnaireMessageRefresh(process.env.BASE_SHA)){
 assert.ok(!oldHome.includes("resolveSharedQuestionFlow")&&newHome.includes("resolveSharedQuestionFlow"),"Only the explicit shared-question migration may touch Home");
 const segments=[
  ["// Preflight: keep failures visible","// Validar uploads: documentos dinâmicos ou legados"],
  ["// Montar respostas das perguntas","// Answers are tied to the option"],
  ["// FLOW_STALE_ANSWERS_CLEANUP_20261025","// Calcula o próximo índice considerando"],
 ];
 const mask=s=>{let out=s.replace(/^import \{ extractFlowRules, applyQuestionFlow[^\n]*\n/,"");for(const [a,b] of segments){const i=out.indexOf(a),j=out.indexOf(b,i);assert.ok(i>=0&&j>i,a);out=out.slice(0,i)+a+"\n"+out.slice(j);}return out;};
 assert.equal(mask(oldHome),mask(newHome),"Customer code outside questionnaire path/validation/answers must be unchanged");
}
