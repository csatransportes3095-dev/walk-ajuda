import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {pathToFileURL} from "node:url";
import {readFileSync} from "node:fs";
import {isExactVipProtectionChange} from "../vip-protection/verify-scope.mjs";

// One-time, content-pinned migration for the shared-subquestion feature.
// The old storefront guards remain strict for every other Home change.
// No blanket exclusion of Home.tsx, routes, checkout, or workers.
const migrationBase="f00ab2ac52ebec983a1b838cfde9b522a1204eec";
const homePath="client/src/pages/Home.tsx";
// The two regression-only files are also pinned; they cannot be altered by the exception.
const pinnedFiles={
  "scripts/test-storefront-service-hub-browser.mjs":"3342b1e43f31b19373995533471acf44dc44097a",
  "server/storefrontVipCompareBlock.test.ts":"72059ae12637b87efd7ff3f5bfdd2b5999d134d9",
  [homePath]:"7ed52cb10304b21fa4cc24977b473c445b601597",
  "client/src/lib/conditionalQuestionFlow.ts":"b91d40cc6c544702e0ee3c4f031db55f1d1a06cc",
  "client/src/pages/AdminProducts.tsx":"eb3e9d27fbf594f1e33bb22b0384f89ec282090f",
};
const allowed=new Set([
  ...Object.keys(pinnedFiles),
  "server/questionFlowFinishAfter.test.ts",
  "tests/question-flow-studio/browser.mjs",
  "tests/question-flow-studio/verify-scope.mjs",
  "tests/question-flow-studio/verify-home-migration.mjs",
  ".github/workflows/h2-question-flow-studio.yml",
  ".github/workflows/h2-question-flow-finish-after.yml",
  ".github/workflows/storefront-horizontal-premium.yml",
  "scripts/test-storefront-service-hub-browser.mjs",
  "server/storefrontVipCompareBlock.test.ts",
]);
const git=(...args)=>execFileSync("git",args,{encoding:"utf8"}).trim();
// The follow-up UX PR may change only these three public-facing strings.
// This exception is tied to the approved parent, exact replacements, and scope.
export function isExactQuestionnaireCopyChange(base){
  if(base!=="681dd5e120b03fee8dfa8b075772014b950eacbe")return false;
  const original=execFileSync("git",["show",base+":"+homePath],{encoding:"utf8",maxBuffer:4*1024*1024});
  let expected=original;
  for(const [from,to] of [["<h3 className=\"text-xl font-bold text-white mb-4\">Informações Adicionais</h3>","<h3 className=\"text-xl font-bold text-white mb-4\">Questionário concluído</h3>"],["<p className=\"mt-4 text-xs text-white/50\">Questionário encerrado conforme a regra configurada pelo administrador.</p>","<p className=\"mt-4 text-xs text-white/70\">A próxima etapa é o cadastro.</p>"],["                    CONTINUAR\n                  </button>\n                </div>\n              </>\n            ) : (","                    CONTINUAR PARA O CADASTRO\n                  </button>\n                </div>\n              </>\n            ) : ("]]){
    if(expected.split(from).length!==2)return false;
    expected=expected.replace(from,to);
  }
  if(readFileSync(homePath,"utf8")!==expected)return false;
  const changed=git("diff","--name-only",base,"HEAD").split("\n").filter(Boolean);
  const copyScope=new Set(["client/src/pages/AdminProducts.tsx","client/src/pages/Home.tsx","tests/question-flow-studio/verify-scope.mjs","tests/question-flow-studio/verify-home-migration.mjs","tests/question-flow-studio/browser.mjs"]);
  return changed.includes(homePath)&&changed.every(file=>copyScope.has(file));
}
export function isExactQuestionnaireMessageRefresh(base){
  if(base!=="127b521547c7fe6b64c3b8ed3439fee3bb1c6a62")return false;
  let expected=execFileSync("git",["show",base+":"+homePath],{encoding:"utf8",maxBuffer:4*1024*1024});
  for(const [from,to] of [["resolveSharedQuestionFlow, sharedQuestionDepth } from \"@/lib/conditionalQuestionFlow\";","resolveSharedQuestionFlow, sharedQuestionDepth, currentQuestionnaireCompletionMessage } from \"@/lib/conditionalQuestionFlow\";"],["    setFlowOrigin('storefront');\n    storefrontScrollRef.current","    setQuestionFlowEndMessage(null);\n    setFlowOrigin('storefront');\n    storefrontScrollRef.current"],["        const flowState = resolveFlow(questionAnswers);\n        const visibleQs","        const flowState = resolveFlow(questionAnswers);\n        const displayedCompletionMessage = currentQuestionnaireCompletionMessage(questionFlowEndMessage, flowState);\n        const visibleQs"],["        const prepareAnswerChange = (questionId: number, value: string) => {\n          const nextAnswers","        const prepareAnswerChange = (questionId: number, value: string) => {\n          setQuestionFlowEndMessage(null);\n          const nextAnswers"],["            {questionFlowEndMessage ? (","            {displayedCompletionMessage ? ("],["                    {questionFlowEndMessage}","                    {displayedCompletionMessage}"]]){
    if(expected.split(from).length!==2)return false;
    expected=expected.replace(from,to);
  }
  if(readFileSync(homePath,"utf8")!==expected)return false;
  const scope=new Set(["client/src/pages/AdminProducts.tsx","client/src/pages/Home.tsx","client/src/lib/conditionalQuestionFlow.ts","tests/question-flow-studio/verify-home-migration.mjs","tests/question-flow-studio/verify-scope.mjs","server/questionFlowFinishAfter.test.ts","tests/question-flow-studio/browser.mjs"]);
  const changed=git("diff","--name-only",base,"HEAD").split("\n").filter(Boolean);
  return changed.includes(homePath)&&changed.every(file=>scope.has(file));
}
export function isExactSharedQuestionMigration(base){
  if(base!==migrationBase)return isExactQuestionnaireCopyChange(base)||isExactQuestionnaireMessageRefresh(base)||isExactVipProtectionChange(base);
  if(git("rev-parse",base+":"+homePath)!=="dc4bd4deced591575a506ad6bad4a6e11b195957")return false;
  if(Object.entries(pinnedFiles).some(([file,sha])=>git("hash-object",file)!==sha))return false;
  const changed=git("diff","--name-only",base,"HEAD").split("\n").filter(Boolean);
  return changed.includes(homePath)&&changed.every(file=>allowed.has(file));
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const base=process.env.BASE_SHA;
  assert(/^[a-f0-9]{40}$/.test(base||""),"Provide PR base SHA");
  if(isExactSharedQuestionMigration(base)){
    console.log("PASS exact questionnaire migration or approved copy-only change");
  }else{
    assert(!process.argv.includes("--require-exact"),"Unexpected migration scope or file content; no exception allowed");
    execFileSync("git",["diff","--exit-code",base,"HEAD","--",homePath],{stdio:"inherit"});
    console.log("PASS Home unchanged");
  }
}
