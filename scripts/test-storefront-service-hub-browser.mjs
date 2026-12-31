import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';
import {isExactSharedQuestionMigration} from '../tests/question-flow-studio/verify-home-migration.mjs';
import {isExactVipProtectionChange} from '../tests/vip-protection/verify-scope.mjs';

const root=process.cwd(),out=path.join(root,'artifacts/h2-service-hub');
await fs.mkdir(out,{recursive:true});
const base=process.env.BASE_SHA;
assert(/^[a-f0-9]{40}$/.test(base||''),'Provide PR base SHA');
const homePath='client/src/pages/Home.tsx';
const old=execFileSync('git',['show',base+':'+homePath],{encoding:'utf8'});
const current=await fs.readFile(homePath,'utf8');
// Normalize the initial extraction AND future hub-only PRs. Exactly one
// current component mount is mandatory. Once extracted, Home must remain
// byte-identical for CSS/component-only changes.
const mount='        <StorefrontServiceHub settings={settings} schedule={myActiveScheduleQuery.data} />\n';
const componentImport='import { StorefrontServiceHub } from "@/components/StorefrontServiceHub";\n';
function normalizeHome(source){
  if(source.includes(mount)){
    assert.equal(source.split(mount).length,2,'Expected a single hub mount');
    assert.equal(source.split(componentImport).length,2,'Expected a single hub import');
    return source.replace(mount,'').replace(componentImport,'');
  }
  const oldStart=source.indexOf('        <div data-testid="storefront-quick-services"');
  const oldEnd=source.indexOf('      </header>',oldStart);
  const helperStart=source.indexOf('  const shortcutLabel =');
  const helperEnd=source.indexOf('  const VIDEO_URL =',helperStart);
  assert(oldStart>=0&&oldEnd>oldStart&&helperStart>=0&&helperEnd>helperStart,'Unrecognized legacy hub markup');
  return (source.slice(0,oldStart)+source.slice(oldEnd)).replace(source.slice(helperStart,helperEnd),'');
}
assert(current.includes(mount),'Current Home must mount the actual hub');
const sharedQuestionMigration=isExactSharedQuestionMigration(base);
const vipProtectionMigration=isExactVipProtectionChange(base);
if(sharedQuestionMigration){
  // This exact migration already pins every changed application file.
  // Still require the same hub mount/import and preserve the component/CSS.
  assert(old.includes(mount),'Shared questionnaire migration cannot extract or replace the hub');
  normalizeHome(current);normalizeHome(old);
  execFileSync('git',['diff','--exit-code',base,'HEAD','--','client/src/components/StorefrontServiceHub.tsx','client/src/components/StorefrontServiceHub.css',...(vipProtectionMigration?[]:['client/src/components/StorefrontProductCard.tsx']),'server/routers','workers'],{stdio:'inherit'});
}else{
  assert.equal(normalizeHome(current),normalizeHome(old),'Outside the upper shortcuts, Home.tsx must remain byte-identical');
  if(old.includes(mount))assert.equal(current,old,'After extraction, hub-only PRs must not change Home');
}
const allowed=new Set([homePath,'client/src/components/StorefrontServiceHub.tsx','client/src/components/StorefrontServiceHub.css','scripts/test-storefront-service-hub-browser.mjs','.github/workflows/h2-storefront-service-hub.yml','server/storefrontCompactMobileHeader.test.ts','server/storefrontResponsiveAndVipInstallment.test.ts','server/storefrontVipCompareBlock.test.ts','server/vipStorefrontEntry.test.ts']);
const changed=execFileSync('git',['diff','--name-only',base,'HEAD'],{encoding:'utf8'}).trim().split('\n').filter(Boolean);
if(!sharedQuestionMigration)assert(changed.length>0&&changed.every(p=>allowed.has(p)),'Unexpected out-of-scope files: '+changed.filter(p=>!allowed.has(p)).join(', '));
console.log(vipProtectionMigration?'PASS exact VIP display slot; service hub, checkout, server and workers unchanged':'PASS scope: products, checkout, server, routes and global styles unchanged');

const {chromium}=await import(pathToFileURL(path.join(process.env.H2_HUB_BROWSER,'node_modules/playwright/index.mjs')).href);
const bundle=await build({
  stdin:{contents:`
import React from 'react';
import {createRoot} from 'react-dom/client';
import {StorefrontServiceHub} from './client/src/components/StorefrontServiceHub';
const query=new URLSearchParams(location.search),mode=query.get('schedule');
const token='a'.repeat(48);
const settings=query.has('custom')?{
  home_btn2_text:'Acompanhar solicitações',home_btn2_subtitle:'Veja o andamento das solicitações abertas no atendimento',home_btn2_url:'/acompanhar?from=hub',
  home_shortcut_loan_title:'Crédito para motoristas parceiros',home_shortcut_loan_subtitle:'Simule e consulte suas opções',home_shortcut_loan_url:'/emprestimo?origem=hub',home_shortcut_loan_logo_url:'/fixture-logo.svg',
  home_shortcut_gastos_title:'Meu controle financeiro de trabalho',home_shortcut_gastos_subtitle:'Organize seus ganhos e custos de maneira simples',home_shortcut_gastos_url:'/gastos?origem=hub',
  home_shortcut_vip_title:'Minhas parcelas',home_shortcut_vip_subtitle:'Consulte o histórico e pague sua parcela',home_shortcut_vip_url:'/parcelas-vip?origem=hub',
  home_shortcut_schedule_title:'Foto e identificação',home_shortcut_schedule_subtitle:'Aguarde a autorização do atendimento',home_shortcut_schedule_logo_url:'/missing-logo.svg'
}:query.has('invalid')?{home_btn2_url:'//external.invalid/',home_shortcut_loan_url:'https://external.invalid/',home_shortcut_gastos_url:'//external.invalid/',home_shortcut_vip_url:'javascript:alert(1)'}:{home_btn2_text:'ACOMPANHAR PEDIDO',home_shortcut_vip_title:'PAGUE SUAS PARCELAS'};
const schedule=mode==='available'?{active:true,token,status:'pending'}:mode==='confirmed'?{active:true,token,status:'confirmed',slotDate:'2027-01-05',slotTime:'14:30'}:mode==='invaliddate'||mode==='impossibledate'?{active:true,token,status:'confirmed',slotDate:mode==='invaliddate'?'bad-date':'2027-02-30',slotTime:'14:30'}:mode==='unloaded'?undefined:{active:false};
createRoot(document.getElementById('root')).render(<><header className="relative bg-black/40 border-b border-primary/30"><StorefrontServiceHub settings={settings} schedule={schedule}/></header><section data-testid="catalog-boundary" className="container py-6"><h2 className="text-2xl font-bold">Faça seu pedido</h2><article className="rounded-xl border bg-card p-4">Vitrine de produtos — marcador do teste</article></section></>);
`,resolveDir:root,loader:'tsx',sourcefile:'h2-service-hub-harness.tsx'},
  bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',
  define:{'process.env.NODE_ENV':'"production"'},loader:{'.css':'empty'},tsconfig:'tsconfig.json'
});
const productionHtml=await fs.readFile('dist/public/index.html','utf8');
const matches=[...productionHtml.matchAll(/<link\b(?=[^>]*\brel=["']stylesheet["'])[^>]*\bhref=["'](\/assets\/[^"']+\.css)["'][^>]*>/g)];
assert(matches.length===1,'Expected actual production CSS entry');
const compiled=await fs.readFile(path.join(root,'dist/public',matches[0][1]),'utf8');
assert(compiled.includes('h2-service-hub-surface'),'Hub stylesheet not included in production build');
const legacy=await fs.readFile('client/public/h2-main-route-cards-v2.css','utf8');
const server=http.createServer((req,res)=>{
  const url=new URL(req.url,'http://localhost');
  if(url.pathname==='/test.js'){res.setHeader('Content-Type','application/javascript');return res.end(bundle.outputFiles[0].text);}
  if(url.pathname==='/test.css'){res.setHeader('Content-Type','text/css');return res.end(legacy+'\n'+compiled);}
  if(url.pathname==='/fixture-logo.svg'){res.setHeader('Content-Type','image/svg+xml');return res.end('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="14" fill="#fff"/></svg>');}
  if(url.pathname==='/missing-logo.svg'){res.statusCode=404;return res.end('not found');}
  res.setHeader('Content-Type','text/html; charset=utf-8');
  res.end('<!doctype html><html lang="pt-BR" class="dark"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/test.css"><body style="margin:0"><div id="root"></div><script src="/test.js"></script></body></html>');
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port,browser=await chromium.launch({headless:true});
let passed=0;
async function test(name,fn,width=390){
  const context=await browser.newContext({viewport:{width,height:844}}),page=await context.newPage();
  page.setDefaultTimeout(7000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  try{await fn(page);assert.deepEqual(errors,[]);console.log('PASS '+name);passed++;}
  catch(e){await page.screenshot({path:path.join(out,'failure-'+passed+'.png'),fullPage:true}).catch(()=>{});throw e;}
  finally{await context.close();}
}
const service=(page,key)=>page.locator('[data-h2-service="'+key+'"]');
async function open(page,query=''){await page.goto(origin+'/'+query);await page.getByRole('navigation',{name:'Meus serviços',exact:true}).waitFor();}
async function geometry(page,width){
  const result=await page.evaluate(()=>{
    const boxes=[...document.querySelectorAll('.h2-service-hub-action')].map(e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return {x:r.x,y:r.y,w:r.width,h:r.height,bg:s.backgroundImage,shadow:s.boxShadow,radius:s.borderRadius};});
    const hub=document.querySelector('.h2-service-hub-surface').getBoundingClientRect();
    const product=document.querySelector('[data-testid="catalog-boundary"]').getBoundingClientRect();
    return{boxes,overflow:document.documentElement.scrollWidth>innerWidth+1,hubBottom:hub.bottom,productTop:product.top};
  });
  assert.equal(result.boxes.length,4);assert.equal(result.overflow,false);assert(result.productTop>=result.hubBottom);
  const first=result.boxes[0];
  assert(result.boxes.every(b=>b.w>=44&&b.h>=44&&Math.abs(b.w-first.w)<=1&&b.bg==='none'&&b.shadow==='none'&&b.radius==='0px'));
  if(width<640){assert.equal(result.boxes[0].y,result.boxes[1].y);assert(result.boxes[2].y>first.y);assert.equal(result.boxes[2].y,result.boxes[3].y);}
  else assert(result.boxes.every(b=>Math.abs(b.y-first.y)<=1));
}
try{
  for(const width of [320,360,390,768,1280])await test('responsive matte hub at '+width+'px with catalog below',async page=>{
    await open(page,'?schedule=available');await geometry(page,width);
    assert.equal(await page.locator('[data-h2-service]').count(),5);
    assert.equal(await page.getByRole('button',{name:'Acompanhar pedido',exact:true}).count(),1);
    assert.equal(await page.getByRole('button',{name:'Pague suas parcelas',exact:true}).count(),1);
    await page.screenshot({path:path.join(out,'hub-'+width+'.png'),fullPage:true});
  },width);
  await test('default destinations and the enabled schedule navigate exactly as before',async page=>{
    const destinations={orders:'/acompanhar',loan:'/emprestimo',gastos:'/gastos',vip:'/parcelas-vip',schedule:'/agendar/'+'a'.repeat(48)};
    for(const [key,destination] of Object.entries(destinations)){await open(page,'?schedule=available');await service(page,key).click();await page.waitForURL(origin+destination);}
  });
  await test('ADM labels, subtitles, internal destinations and desktop logos survive',async page=>{
    await open(page,'?custom&schedule=unloaded');await geometry(page,1280);
    assert.equal(await service(page,'loan').getByText('Crédito para motoristas parceiros',{exact:true}).count(),1);
    await service(page,'loan').locator('img').waitFor({state:'visible'});
    await page.waitForFunction(()=>{const img=document.querySelector('[data-h2-service="loan"] img');return img?.complete&&img.naturalWidth>0;});
    await page.waitForFunction(()=>!document.querySelector('[data-h2-service="schedule"] img'));
    assert.equal(await service(page,'schedule').locator('.h2-service-hub-glyph').isVisible(),true);
    for(const [key,destination] of Object.entries({orders:'/acompanhar?from=hub',loan:'/emprestimo?origem=hub',gastos:'/gastos?origem=hub',vip:'/parcelas-vip?origem=hub'})){await open(page,'?custom');await service(page,key).click();await page.waitForURL(origin+destination);}
  },1280);
  await test('long ADM labels wrap on narrow phones, fallback icon remains visible',async page=>{
    await open(page,'?custom');await geometry(page,320);
    assert.equal(await service(page,'loan').locator('.h2-service-hub-glyph').isVisible(),true);
    assert.equal(await service(page,'loan').locator('img').isVisible(),false);
  },320);
  await test('invalid or external configured shortcuts retain safe existing fallbacks',async page=>{
    for(const [key,destination] of Object.entries({orders:'/acompanhar',loan:'/emprestimo',gastos:'/gastos',vip:'/parcelas-vip'})){await open(page,'?invalid');await service(page,key).click();await page.waitForURL(origin+destination);}
  });
  await test('waiting and unloaded schedule are disabled; confirmed status uses date and time',async page=>{
    for(const state of ['waiting','unloaded']){await open(page,'?schedule='+state);assert.equal(await service(page,'schedule').isDisabled(),true);assert.equal(await service(page,'schedule').getAttribute('data-schedule-state'),'waiting');assert.equal(await service(page,'schedule').getByText('Aguardando liberação do ADM',{exact:true}).count(),1);}
    await open(page,'?schedule=confirmed');assert.equal(await service(page,'schedule').isEnabled(),true);assert.equal(await service(page,'schedule').getAttribute('data-schedule-state'),'confirmed');
    assert.equal(await service(page,'schedule').getByText('Confirmado: 05/01/2027 às 14:30',{exact:true}).count(),1);
    await service(page,'schedule').click();await page.waitForURL(origin+'/agendar/'+'a'.repeat(48));
    for(const state of ['invaliddate','impossibledate']){
      await open(page,'?schedule='+state);
      assert.equal(await service(page,'schedule').getByText('Consulte os detalhes do agendamento',{exact:true}).count(),1);
      assert.equal(await service(page,'schedule').getByText(/Confirmado:/).count(),0);
    }
  });
  await test('keyboard focus and reduced motion retain accessible controls',async page=>{
    await page.emulateMedia({reducedMotion:'reduce'});await open(page,'?schedule=waiting');
    await page.keyboard.press('Tab');assert.equal(await service(page,'orders').evaluate(e=>e===document.activeElement),true);
    assert.equal(await service(page,'orders').evaluate(e=>getComputedStyle(e).outlineStyle),'solid');
    assert.equal(await service(page,'orders').evaluate(e=>getComputedStyle(e).transitionDuration),'0s');
    for(const key of ['loan','gastos','vip']){await page.keyboard.press('Tab');assert.equal(await service(page,key).evaluate(e=>e===document.activeElement),true);}
    await page.keyboard.press('Tab');assert.equal(await service(page,'schedule').evaluate(e=>e===document.activeElement),false);
  });
  console.log('H2_SERVICE_HUB_BROWSER_PASSED '+passed);
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
