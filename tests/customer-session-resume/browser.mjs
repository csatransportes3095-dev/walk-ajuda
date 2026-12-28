// Only synthetic values in an isolated HTTP origin. No provider, user data,
// production API, actual OTP or real Safari/iPhone device is contacted.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
const source=await readFile(process.env.CUSTOMER_SESSION_RESUME_BUNDLE,'utf8');
const server=createServer((req,res)=>{
 if(req.url==='/session.js'){res.setHeader('Content-Type','application/javascript');res.end(source);return;}
 res.setHeader('Content-Type','text/html');
 res.end('<!doctype html><script type="module">import * as api from "/session.js";window.fixture=api;window.events=0;api.onCustomerSessionResume(()=>window.events++);</script>');
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
const {webkit}=await import(pathToFileURL(path.resolve(process.env.PLAYWRIGHT_MODULE)).href);
const browser=await webkit.launch({headless:true});
try{
 const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1'});
 const a=await context.newPage(),b=await context.newPage();
 await a.goto(origin);await a.waitForFunction(()=>!!window.fixture);
 await a.evaluate(()=>{localStorage.setItem('cp_token','fixture-old');localStorage.setItem('entry_token','fixture-old');});
 await b.goto(origin);await b.waitForFunction(()=>!!window.fixture);
 const before=await a.evaluate(()=>window.events);
 await b.evaluate(()=>localStorage.setItem('cp_token','fixture-new'));
 await a.waitForFunction(n=>window.events>n,before);
 const result=await a.evaluate(()=>{
  const decision=window.fixture.customerSessionResponseDisposition('fixture-old',localStorage.getItem('cp_token'),localStorage.getItem('entry_token'));
  window.fixture.removeMatchingCustomerSessionValue(localStorage,'cp_token','fixture-old');
  return {decision,token:localStorage.getItem('cp_token')};
 });
 assert.deepEqual(result,{decision:'replaced',token:'fixture-new'});
 const events=await a.evaluate(()=>window.events);
 await a.evaluate(()=>window.dispatchEvent(new Event('pageshow')));
 await a.waitForFunction(n=>window.events>n,events);
 await a.reload();await a.waitForFunction(()=>!!window.fixture);
 assert.equal(await a.evaluate(()=>localStorage.getItem('cp_token')),'fixture-new');
 await b.evaluate(()=>localStorage.removeItem('cp_token'));
 await a.waitForFunction(()=>!localStorage.getItem('cp_token'));
 assert.equal(await a.evaluate(()=>window.fixture.customerSessionResponseDisposition('fixture-new',localStorage.getItem('cp_token')||'','')),'missing');
 await context.close();
 console.log('H2_SESSION_RESUME_WEBKIT_PASSED: stale response, cross-tab storage, pageshow, reload, removal');
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
