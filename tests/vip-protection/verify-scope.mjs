import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {readFileSync} from "node:fs";
import {pathToFileURL} from "node:url";
const migrationBase="60a0f3ad34ad410390102ed1c653f2ccb7d235cd";
const home="client/src/pages/Home.tsx",card="client/src/components/StorefrontProductCard.tsx";
const allowed=new Set(["client/src/components/VipStorefrontBanner.tsx","client/src/pages/AdminVip.tsx","client/src/pages/VipPage.tsx","client/src/pages/Home.tsx","client/src/components/StorefrontProductCard.tsx","server/vipStorefrontEntry.test.ts",".github/workflows/vip-storefront-entry.yml","tests/question-flow-studio/verify-home-migration.mjs","tests/question-flow-studio/verify-scope.mjs",".github/workflows/h2-question-flow-studio.yml",".github/workflows/h2-question-flow-finish-after.yml","shared/vipProtectionOffer.ts","client/src/components/AdminVipProtectionEditor.tsx","tests/vip-protection/verify-scope.mjs","tests/vip-protection/index.html","tests/vip-protection/main.tsx","tests/vip-protection/vite.config.ts","tests/vip-protection/browser.mjs"]);
const homeEdits=[["import { VipStorefrontBanner } from \"@/components/VipStorefrontBanner\";","import { VipStorefrontBanner, VipProtectionProductOffer } from \"@/components/VipStorefrontBanner\";\nimport { readVipProtectionConfig } from \"@shared/vipProtectionOffer\";"],["          {/* H2 VIP: independent of the catalog, promotion, filters and featured products. */}\n          <VipStorefrontBanner\n            settings={settings}\n            membership={vipMembership}\n            returnTo={window.location.pathname + window.location.search}\n          />\n\n",""],["            const { categories: availableCategories, counts: categoryCounts } = catalogCategoryAvailability(catalogItems);","            const vipProtectionConfig=readVipProtectionConfig(settings);\n            const vipProtectionCatalog=catalogItems.map(item=>({productId:item.product.id,optionId:item.option.id}));\n            const vipProtectionCatalogReady=!clientPhoneFromSession||allowedProductsQuery.isSuccess;\n            const { categories: availableCategories, counts: categoryCounts } = catalogCategoryAvailability(catalogItems);"],["              <div>\n                <StorefrontFilters","              <div>\n                <VipStorefrontBanner settings={settings} membership={vipMembership} returnTo={window.location.pathname+window.location.search} config={vipProtectionConfig} catalog={vipProtectionCatalog} allowCampaigns={vipProtectionCatalogReady}/>\n                <StorefrontFilters"],["                        item={item as StorefrontCatalogItem}\n                        globalPromotion={globalPromotion}","                        item={item as StorefrontCatalogItem}\n                        vipProtectionOffer={<VipProtectionProductOffer settings={settings} membership={vipMembership} returnTo={window.location.pathname+window.location.search} config={vipProtectionConfig} target={{productId:item.product.id,optionId:item.option.id}} allowCampaigns={vipProtectionCatalogReady}/>}\n                        globalPromotion={globalPromotion}"]];
const cardEdits=[["  automaticGift,\n}: {\n  item: StorefrontCatalogItem;","  automaticGift,\n  vipProtectionOffer,\n}: {\n  item: StorefrontCatalogItem;\n  vipProtectionOffer?: import(\"react\").ReactNode;"],["        <div className=\"mt-auto\">\n          <div className=\"h2-text-fit__actions","        {vipProtectionOffer}\n        <div className=\"mt-auto\">\n          <div className=\"h2-text-fit__actions"]];
function exact(base,path,edits){
  let expected=execFileSync("git",["show",base+":"+path],{encoding:"utf8",maxBuffer:4*1024*1024});
  for(const [a,b] of edits){if(expected.split(a).length!==2)return false;expected=expected.replace(a,()=>b);}
  return expected===readFileSync(path,"utf8");
}
export function isExactVipProtectionChange(base){
  if(base!==migrationBase)return false;
  const changed=execFileSync("git",["diff","--name-only",base,"HEAD"],{encoding:"utf8"}).trim().split("\n").filter(Boolean);
  return changed.includes(home)&&changed.includes(card)&&changed.every(p=>allowed.has(p))&&exact(base,home,homeEdits)&&exact(base,card,cardEdits);
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  assert.ok(isExactVipProtectionChange(process.env.BASE_SHA),"Only the approved VIP display slots may modify Home and the catalog card");
  execFileSync("git",["diff","--exit-code",process.env.BASE_SHA,"HEAD","--","server",":!server/vipStorefrontEntry.test.ts","drizzle","workers","scripts","Dockerfile"],{stdio:"inherit"});
  console.log("PASS: VIP display-only migration; checkout, APIs, schema and workers unchanged.");
}
