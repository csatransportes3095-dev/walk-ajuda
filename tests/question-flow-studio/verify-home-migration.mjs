import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {pathToFileURL} from "node:url";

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
export function isExactSharedQuestionMigration(base){
  if(base!==migrationBase)return false;
  if(git("rev-parse",base+":"+homePath)!=="dc4bd4deced591575a506ad6bad4a6e11b195957")return false;
  if(Object.entries(pinnedFiles).some(([file,sha])=>git("hash-object",file)!==sha))return false;
  const changed=git("diff","--name-only",base,"HEAD").split("\n").filter(Boolean);
  return changed.includes(homePath)&&changed.every(file=>allowed.has(file));
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const base=process.env.BASE_SHA;
  assert(/^[a-f0-9]{40}$/.test(base||""),"Provide PR base SHA");
  if(isExactSharedQuestionMigration(base)){
    console.log("PASS exact shared-subquestion migration; application blobs pinned");
  }else{
    assert(!process.argv.includes("--require-exact"),"Unexpected migration scope or file content; no exception allowed");
    execFileSync("git",["diff","--exit-code",base,"HEAD","--",homePath],{stdio:"inherit"});
    console.log("PASS Home unchanged");
  }
}
