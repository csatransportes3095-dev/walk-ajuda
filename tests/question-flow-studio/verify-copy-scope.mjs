import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {readFileSync} from "node:fs";
assert.equal(process.env.BASE_SHA,"f90d2cc35442f39318e3d15ff0446a1cadbff93e","Question copy exception requires the exact approved base");
const readBase=p=>execFileSync("git",["show",process.env.BASE_SHA+":"+p],{encoding:"utf8",maxBuffer:4*1024*1024});
for(const [p,start,end] of [
 ["server/db.ts","/** Atomic replacement of copied questions.","\nexport type ProductQuestionFieldType"],
 ["server/routers.ts","    // Copia todas as perguntas de uma opção de origem","\n  // === RESPOSTAS EM ÁUDIO DAS PERGUNTAS ==="],
]){
 const mask=s=>{const a=s.indexOf(start),b=s.indexOf(end,a);assert.ok(a>=0&&b>a);return s.slice(0,a)+s.slice(b);};
 assert.equal(mask(readBase(p)),mask(readFileSync(p,"utf8")),p+" outside the copy routine must remain identical");
}

const legacy="client/src/components/AdminQuestionCopyIntegrityEnhancer.tsx";
const before=readBase(legacy),after=readFileSync(legacy,"utf8");
const start="export default function AdminQuestionCopyIntegrityEnhancer()";
const legacyPrefix=s=>s.slice(0,s.indexOf(start));
const expectedPrefix=legacyPrefix(before)
 .replace("  return matches.sort((a, b) => b.optionLabel.length - a.optionLabel.length)[0] || null;","  return null; // Never guess the source when several catalog entries match.")
 .replace("function isCopyModal(element: Element): HTMLElement | null {\n  const modal","function isCopyModal(element: Element): HTMLElement | null {\n  // Native Studio already owns its explicit, transactional copy handler.\n  if (element.closest('[data-testid=\"question-studio\"]')) return null;\n  const modal");
assert.equal(legacyPrefix(after),expectedPrefix,"Only copy routing and its active handler may change");
const handler=after.slice(after.indexOf(start));
assert.equal((handler.match(/copyMutation\.mutateAsync\(/g)||[]).length,1);
assert.ok(!handler.includes("updateMutation")&&!handler.includes("settingsMutation"),"No extra writes after the atomic copy");
for(const key of ["expectedSourceSignature","expectedDestinationSignature","expectedBlockingManifest","confirmReplaceRules"])assert.ok(handler.includes(key));
