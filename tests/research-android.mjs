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
 await page.addInitScript(()=>{
   localStorage.setItem('ru-checkers-analyzer:prefs',JSON.stringify({theme:"teal",board:"ocean",analysisOn:true,analysisDepth:4,aiTime:350,aiKnowledge:false,orientFix:2,aiWeights:{adv:9999},tbDoneK:4,aiTablebase:false}));
   window.reviewRequests=0;window.liveRequests=0;window.cancelRequests=0;const original=Worker.prototype.postMessage;
   Worker.prototype.postMessage=function(m,...args){if(m?.type==='review')window.reviewRequests++;if(m?.type==='analyze')window.liveRequests++;if(m?.type==='cancel')window.cancelRequests++;return original.call(this,m,...args);};
   window.saved={};window.nativeReady=0;window.nativeError=null;
   let chunks=[];
   window.CheckersAndroid={ready(){window.nativeReady++},startupError(e){window.nativeError=e},
     begin(name,mime){window.saved={name,mime};chunks=[];return true;},
     append(data){chunks.push(atob(data));return true;},
     finish(){window.saved.text=chunks.join('');queueMicrotask(()=>window.__checkersSaveFinished(window.saveResult||'saved'));return true;},
     abort(){},copy(){return true;},paste(){return '';}
   };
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
 const chooser=page.waitForEvent('filechooser');
 await page.locator('[data-action="load-file"]').click();
 await (await chooser).setFiles({name:'research-test.pdn',mimeType:'text/plain',buffer:Buffer.from('[Event "Synthetic"]\n[Result "*"]\n\n1. a3-b4 b6-a5 2. c3-d4 *')});
 await page.locator('[data-tab="review-panel"]').click();
 await page.locator('#research-toggle').click();
 await page.waitForFunction(()=>document.querySelector('#research-status').textContent.includes('Сохранённые результаты.'),{},{timeout:30000});
 await page.locator('#research-limit').selectOption('5');
 await page.locator('#research-start').click();
 await page.waitForFunction(()=>document.querySelector('#research-progress').value>1000,{},{timeout:30000});
 assert(await page.locator('#review-run').isDisabled());assert(await page.locator('[data-tab="analysis-panel"]').getAttribute('aria-disabled')==='true');
 await page.locator('#research-pause').click();
 await page.waitForFunction(()=>document.querySelector('#research-status').textContent.includes('Пауза.'),{},{timeout:30000});
 const before=await page.evaluate(async()=>{const {idbAll}=await import('/js/idb.js');const rows=await idbAll('kv');return rows.find(x=>x.key.startsWith('research-session:'))?.value;});
 assert(before&&before.elapsed>0&&before.target===300000);
 await page.locator('#research-start').click();
 await page.waitForFunction(({elapsed})=>document.querySelector('#research-progress').value>elapsed+300,{elapsed:before.elapsed},{timeout:30000});
 await page.locator('#research-pause').click();
 await page.waitForFunction(()=>document.querySelector('#research-status').textContent.includes('Пауза.'),{},{timeout:30000});
 const after=await page.evaluate(async()=>{const {idbAll}=await import('/js/idb.js');return (await idbAll('kv')).find(x=>x.key.startsWith('research-session:'))?.value;});
 assert(after.elapsed>before.elapsed);assert.equal(after.target,before.target);
 // Cross-game reuse: same exact historical position, different line.
 const shared=await page.evaluate(async()=>{
   const {initializeTablebase}=await import('/js/verified-tablebase.js');await initializeTablebase();
   const {ResearchSession}=await import('/js/research-session.js'),{saveKnowledge,restoreMatching}=await import('/js/research-knowledge.js');
   const rules=await import('/js/rules.js'),rd=(await import('/js/vendor/rd-engine.js')).default;
   const s=rules.fromPosition(rd.parsePosition('W:Wc3,a1,g1:Bd4,f6')),a=new ResearchSession([s]);
   const {p,c}=a.roots[0];if(a.solver.slice(p,c,1,4,100)!==1)throw Error('fixture');
   await saveKnowledge('research-synthetic-fixture',a.checkpoint(),new Set());
   const b=new ResearchSession([s,rules.makeMove(s,rules.getLegalMoves(s)[0])]);
   const count=await restoreMatching(b);
   return {count,proof:b.solver.interval(b.roots[0].p,b.roots[0].c,true)};
 });
 assert(shared.count>0);assert.deepEqual(shared.proof,[1,1]);
 assert.deepEqual(errors,[]);
 console.log('PASS research worker, pause, persisted checkpoint and same remaining budget');
 await page.screenshot({path:'/tmp/r24-research-ui.png'});
}finally{await browser.close();}
