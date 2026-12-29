// Exercise the exact packaged Android assets on a synthetic HTTPS origin, without an HTTP server.
// Native file bridge is modeled here; actual picker and WebView need a device.
import { chromium } from 'playwright-core';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import assert from 'node:assert/strict';
const root = resolve(process.argv[2] || 'android/build/stage/web');
const csp = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self' blob:; connect-src 'self'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'";
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.gz':'application/gzip'};
const browser = await chromium.launch({...(process.env.CHROMIUM?{executablePath:process.env.CHROMIUM}:{}),args:['--no-sandbox','--disable-dev-shm-usage','--no-proxy-server']});
try {
 const context = await browser.newContext({viewport:{width:390,height:800},isMobile:true,hasTouch:true,serviceWorkers:'block'});
 const external=[], errors=[],requested=[];
 await context.route('**/*', async r=>{
   const url=new URL(r.request().url());requested.push(url.pathname);
   if(url.origin!=='https://appassets.androidplatform.net'){external.push(url.href);return r.abort();}
   try {
     const path = resolve(root, '.'+url.pathname);
     assert(path.startsWith(root+'/'));
     await r.fulfill({status:200,body:await readFile(path),headers:{'content-type':mime[extname(path)]||'application/octet-stream','content-security-policy':csp,'x-content-type-options':'nosniff','cache-control':'no-store'}});
   } catch { await r.fulfill({status:404,body:'Not found'}); }
 });
 const page=await context.newPage();
 page.on('pageerror',e=>errors.push(e.message));
 page.on('console',m=>{if(m.type()==='error')console.log('console',m.text());});
 await context.addInitScript(()=>{
   localStorage.setItem('ru-checkers-analyzer:prefs',JSON.stringify({theme:"teal",board:"ocean",analysisOn:true,analysisDepth:4,aiTime:350,aiKnowledge:false,orientFix:2,aiWeights:{adv:9999},tbDoneK:4,aiTablebase:false}));
   window.reviewRequests=0;window.liveRequests=0;window.cancelRequests=0;const original=Worker.prototype.postMessage;
   Worker.prototype.postMessage=function(m,...args){if(m?.type==='review')window.reviewRequests++;if(m?.type==='analyze')window.liveRequests++;if(m?.type==='cancel')window.cancelRequests++;return original.call(this,m,...args);};
   window.saved={};window.nativeReady=0;window.nativeError=null;
   let chunks=[];
   window.CheckersAndroid={ready(){window.nativeReady++},startupError(e){window.nativeError=e},
     begin(name,mime){window.saved={name,mime};chunks=[];return true;},
     append(data){chunks.push(atob(data));return true;},
     finish(){window.saved.text=new TextDecoder().decode(Uint8Array.from(chunks.join(''),c=>c.charCodeAt(0)));queueMicrotask(()=>window.__checkersSaveFinished(window.saveResult||'saved'));return true;},
     abort(){},copy(s){window.clip=s;return true;},paste(){return window.clip||'';}
   };

   const get=(k,d)=>JSON.parse(localStorage.getItem(k)||d);
   if(location.pathname==='/research-service.html'){
     window.ResearchHost={
       job:()=>localStorage.getItem('test-job'),
       paused:()=>localStorage.getItem('test-pause')==='1',
       update:raw=>{const d=JSON.parse(raw),j=get('test-job','{}');localStorage.setItem('test-snapshot',JSON.stringify({...d,key:j.key,active:d.type==='progress',notifications:true}));}
     };
     addEventListener('storage',e=>{if(e.key==='test-pause'&&e.newValue==='1')window.pauseResearch?.();});
   }else{
     // The native file bridge from the existing tests is preserved.
     const old=window.CheckersAndroid||{ready(){},startupError(){}};
     window.CheckersAndroid=Object.assign(old,{
       startResearch:raw=>{const j=JSON.parse(raw),s=get('test-snapshot','{}');if(s.active)return false;localStorage.setItem('test-job',raw);localStorage.setItem('test-pause','0');localStorage.setItem('test-snapshot',JSON.stringify({key:j.key,active:true,type:'starting',notifications:true}));localStorage.setItem('test-starts',String(Number(localStorage.getItem('test-starts')||0)+1));return true;},
       researchStatus:()=>localStorage.getItem('test-snapshot')||'{}',
       pauseResearch:()=>localStorage.setItem('test-pause','1')
     });
   }
 });
 await page.goto('https://appassets.androidplatform.net/index.html');
 assert.equal(await page.evaluate(()=>isSecureContext&&!!crypto.subtle),true);
 await page.waitForFunction(()=>window.nativeReady===1);
 assert.equal(await page.evaluate(()=>window.nativeError),null);assert(await page.evaluate(()=>document.documentElement.classList.contains('android-app')));
 assert(!requested.some(p=>p.includes('rd-tb-4.pack')||p.includes('/data/library-')));
 await page.locator('#settings-toggle').click();
 await page.waitForFunction(()=>Number(document.querySelector('#master-count').textContent.replace(/\s/g,''))===11368);
 assert(!requested.some(p=>p.includes('/data/library-')));
 if(process.env.R8_SETTINGS_SCREENSHOT){await page.locator('#library-import-settings').scrollIntoViewIfNeeded();await page.screenshot({path:process.env.R8_SETTINGS_SCREENSHOT});}
 await page.locator('#settings-modal [data-close]').click();
 console.log('PASS cold startup sends native ready without loading dense table or large library');

 if((await page.locator('#menu-toggle').getAttribute('aria-expanded')) !== 'true') await page.locator('#menu-toggle').click();
 await page.locator('[data-toggle="load-menu"]').click();
 const chooser=page.waitForEvent('filechooser');await page.locator('[data-action="load-file"]').click();
 await (await chooser).setFiles({name:'research-bg-test.pdn',mimeType:'text/plain',buffer:Buffer.from('[Event "Synthetic"]\n[Result "*"]\n\n1. a3-b4 b6-a5 2. c3-d4 *')});
 await page.locator('[data-tab="review-panel"]').click();await page.locator('#research-toggle').click();
 await page.waitForFunction(()=>document.querySelector('#research-status').textContent.includes('Сохранённые результаты.'),{},{timeout:30000});
 await page.locator('#research-limit').selectOption('5');await page.locator('#research-start').click();
 await page.waitForFunction(()=>JSON.parse(localStorage.getItem('test-snapshot')||'{}').active);
 const service=await context.newPage();service.on('pageerror',e=>errors.push(e.message));
 await service.goto('https://appassets.androidplatform.net/research-service.html');
 await service.waitForFunction(()=>JSON.parse(localStorage.getItem('test-snapshot')||'{}').elapsed>1000,{},{timeout:30000});
 const first=await service.evaluate(()=>JSON.parse(localStorage.getItem('test-snapshot')).elapsed);
 await page.close();
 await service.waitForFunction(n=>JSON.parse(localStorage.getItem('test-snapshot')).elapsed>n+1000,first,{timeout:30000});
 const second=await service.evaluate(()=>JSON.parse(localStorage.getItem('test-snapshot')).elapsed);
 assert(second>first);
 // Native notification action sends pause to the service host, not Activity.
 await service.evaluate(()=>window.pauseResearch());
 await service.waitForFunction(()=>JSON.parse(localStorage.getItem('test-snapshot')).type==='done',{},{timeout:30000});
 const saved=await service.evaluate(async()=>{const {idbAll}=await import('/js/idb.js');return (await idbAll('kv')).find(x=>x.key.startsWith('research-session:'))?.value;});
 assert(saved&&saved.elapsed>=second&&saved.target===300000);
 await service.close();
 const reopened=await context.newPage();reopened.on('pageerror',e=>errors.push(e.message));await reopened.goto('https://appassets.androidplatform.net/index.html');
 await reopened.waitForFunction(()=>window.nativeReady===1,{},{timeout:30000});
 assert.equal(await reopened.evaluate(()=>Number(localStorage.getItem('test-starts'))),1);
 // Test transport and merge separately from the proof engine: synthetic
 // certificate payload is used only to exercise Android/Activity plumbing.
 await reopened.waitForFunction(()=>document.querySelectorAll('#movelist .move').length===3);
 await reopened.evaluate(()=>{const d=JSON.parse(localStorage.getItem('test-snapshot'));d.discoveries=[{i:0,pv:['c3-d4','b6-a5'],comment:'Исследование: тестовый вариант; 100% $42'}];localStorage.setItem('test-snapshot',JSON.stringify(d));});
 await reopened.waitForFunction(()=>document.querySelector('#movelist').textContent.includes('тестовый вариант'));
 assert.equal(await reopened.locator('#movelist .move').count(),5);
 await reopened.locator('[data-tab="notation-panel"]').first().click();
 const save=async action=>{
   if((await reopened.locator('#menu-toggle').getAttribute('aria-expanded'))!=='true')await reopened.locator('#menu-toggle').click();
   await reopened.locator('[data-toggle="save-menu"]').click();
   await reopened.locator('[data-action="'+action+'"]').click();
   await reopened.locator('#save-apply').click();
   await reopened.waitForFunction(()=>document.querySelector('#save-modal').hidden);
 };
 await save('save-file');await reopened.waitForFunction(()=>window.saved.text?.includes('тестовый вариант'));
 await save('save-clip');await reopened.waitForFunction(()=>window.clip?.includes('тестовый вариант'));
 const savedText=await reopened.evaluate(()=>({file:window.saved.text,clip:window.clip}));
 assert.equal(savedText.file,savedText.clip);
 const result=await reopened.evaluate(async text=>{const {parsePDN}=await import('/js/pdn.js');const p=parsePDN(text);return {skipped:p.skipped.length,branches:p.tree.length,comment:p.tree[1].commentsAfter[0]};},savedText.file);
 assert.deepEqual(result,{skipped:0,branches:2,comment:'Исследование: тестовый вариант; 100% $42'});
 console.log('PASS closed Activity restores researched game, merges verified-style response and preserves Cyrillic PDN in file and clipboard');
 assert.deepEqual(errors,[]);
 console.log('PASS separate host continues after Activity page closes; native-style pause saves same time budget; no duplicate launch on reopening');
}finally{await browser.close();}
