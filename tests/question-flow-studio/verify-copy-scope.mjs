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
