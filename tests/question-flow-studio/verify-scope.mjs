import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {readFileSync} from "node:fs";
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
assert.ok(readFileSync(engine,"utf8").startsWith(readBase(engine)),"Existing engine must remain byte-identical");
const tests="server/questionFlowFinishAfter.test.ts";
assert.ok(readFileSync(tests,"utf8").startsWith(readBase(tests)),"Existing regression assertions must remain");
