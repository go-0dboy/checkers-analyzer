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
   window.reviewRequests=0;const original=Worker.prototype.postMessage;
   Worker.prototype.postMessage=function(m,...args){if(m?.type==='review')window.reviewRequests++;return original.call(this,m,...args);};
   window.saved={};window.nativeReady=0;window.nativeError=null;
   let chunks=[];
   window.CheckersAndroid={ready(){window.nativeReady++},startupError(e){window.nativeError=e},isFullscreen(){return true},setFullscreen(v){window.fullscreenValue=v},
     begin(name,mime){window.saved={name,mime};chunks=[];return true;},
     append(data){chunks.push(atob(data));return true;},
     finish(){window.saved.text=chunks.join('');queueMicrotask(()=>window.__checkersSaveFinished(window.saveResult||'saved'));return true;},
     abort(){},copy(){return true;},paste(){return '';}
   };
 });
 await page.goto('https://appassets.androidplatform.net/index.html');
 assert.equal(await page.evaluate(()=>isSecureContext&&!!crypto.subtle),true);
 await page.waitForFunction(()=>window.nativeReady===1);
 assert.equal(await page.evaluate(()=>window.nativeError),null);
 assert(!requested.some(p=>p.includes('rd-tb-4.pack')||p.includes('/data/library-')));
 await page.locator('#settings-toggle').click();
 await page.waitForFunction(()=>Number(document.querySelector('#master-count').textContent.replace(/\s/g,''))===11368);
 assert(!requested.some(p=>p.includes('/data/library-')));
 if(process.env.R8_SETTINGS_SCREENSHOT){await page.locator('#library-import-settings').scrollIntoViewIfNeeded();await page.screenshot({path:process.env.R8_SETTINGS_SCREENSHOT});}
 await page.locator('#settings-modal [data-close]').click();
 console.log('PASS cold startup sends native ready without loading dense table or large library');

 if(!(await page.locator('#analysis-panel').isVisible())) await page.locator('[data-tab="analysis-panel"]').first().click();
 assert.equal(await page.locator('.ai-line').count(),0);await page.locator('#board .square[data-sq="16"]').click();await page.locator('#board .square[data-sq="25"]').click();await page.locator('.ai-line').first().waitFor({timeout:30000});
 assert.equal(await page.locator('.ai-line').count(),7);
 assert.equal(await page.locator('.position-balance > .ai-score').count(),1);assert.equal(await page.locator('#ai-arrow [data-arrow="recommended"]').count(),3);
 assert.equal(await page.locator('.ai-grade,#analysis-refine,.ai-master-link').count(),0);
 assert.equal(await page.evaluate(()=>{const a=document.querySelector('.position-balance'),b=a.querySelector('.ai-score');const x=a.getBoundingClientRect(),y=b.getBoundingClientRect();return Math.abs(x.left+x.width/2-y.left-y.width/2)<1&&getComputedStyle(b).color==='rgb(245, 199, 101)';}),true);
 if(process.env.R8_ANALYSIS_SCREENSHOT){await page.screenshot({path:process.env.R8_ANALYSIS_SCREENSHOT});}
 assert.equal(await page.locator('#train-run,#tb-run,#tb-k').count(),0);
 assert.equal(await page.evaluate(()=>{const p=JSON.parse(localStorage.getItem('ru-checkers-analyzer:prefs'));return Object.hasOwn(p,'aiWeights')||Object.hasOwn(p,'tbDoneK')||Object.hasOwn(p,'aiTablebase');}),false);
 console.log('PASS offline secure asset origin, mobile UI, actual module worker and new engine');
 // Import and preserve user PDN.
 if((await page.locator('#menu-toggle').getAttribute('aria-expanded')) !== 'true') await page.locator('#menu-toggle').click();
 await page.locator('[data-toggle="load-menu"]').click();
 const chooser=page.waitForEvent('filechooser');
 await page.locator('[data-action="load-file"]').click();
 await (await chooser).setFiles({name:'android-test.pdn',mimeType:'text/plain',buffer:Buffer.from('[Event "Android"]\n[Result "*"]\n\n1. a3-b4 {note} (1. c3-d4) b6-a5 *')});
 await page.locator('[data-tab="notation-panel"]').first().click();
 assert((await page.locator('#notation-panel').innerText()).includes('note'));
 console.log('PASS PDN import/comments/variations');
 await page.locator('[data-tab="analysis-panel"]').first().click();
 await page.locator('#btn-next').click();await page.locator('.ai-line').first().waitFor({timeout:30000});
 await page.locator('#settings-toggle').click();await page.locator('#ai-depth').fill('64');
 await page.locator('#settings-modal [data-close]').click();
 await page.locator('[data-tab="review-panel"]').click();await page.locator('#review-run').click();
 await page.waitForFunction(()=>document.querySelector('#review-progress-label').textContent.includes('Разбор завершён'),{},{timeout:30000});
 const quickCount=await page.evaluate(()=>window.reviewRequests);assert.equal(quickCount,3);
 assert.equal(await page.locator('#review-graph,#analysis-refine,.ai-grade').count(),0);
 await page.locator('#review-detail').click();
 await page.waitForFunction(()=>document.querySelector('#review-progress-label').textContent.includes('Разбор завершён')&&window.reviewRequests>3,{},{timeout:30000});
 assert.equal(await page.evaluate(()=>window.reviewRequests),6);
 await page.locator('#review-deep').click();
 await page.waitForFunction(()=>document.querySelector('#review-progress-label').textContent.includes('Разбор завершён')&&window.reviewRequests>6,{},{timeout:30000});
 assert.equal(await page.evaluate(()=>window.reviewRequests),9);
 const firstRow=page.locator('[data-review-index]').first();await firstRow.waitFor();await firstRow.click();
 assert.equal(await page.locator('.review-entry.active [data-review-examples]').count(),1);
 assert.equal(await page.locator('#ai-arrow [data-arrow="played"]').count(),1);assert.equal(await page.locator('#ai-arrow [data-arrow="recommended"]').count(),1);
 assert(await page.locator('.review-entry.active [data-review-alternative]').isVisible());
 assert(await page.locator('#review-panel').isVisible());assert.equal(await page.locator('#movelist .move-quality').count(),0);
 assert(await page.evaluate(()=>{const b=document.querySelector('#board').getBoundingClientRect(),a=document.querySelector('#review-panel').getBoundingClientRect();return document.documentElement.scrollWidth<=innerWidth&&b.top>=0&&b.bottom<=innerHeight&&a.bottom<=innerHeight+1&&a.height>100;}));
 if(process.env.R8_SCREENSHOT){await page.waitForTimeout(250);await page.screenshot({path:process.env.R8_SCREENSHOT});}
 // Cancel a genuinely running new review; the mode buttons become available again.
 await page.locator('#settings-toggle').click();await page.locator('#ai-time-range').fill('600');
 await page.locator('#settings-modal [data-close]').click();
 await page.locator('#review-deep').click();
 await page.waitForFunction(()=>window.reviewRequests>9);
 await page.locator('#review-pause').click();
 assert.equal(await page.locator('#review-progress-label').textContent(),'Разбор остановлен');
 assert(await page.locator('#review-run').isEnabled());assert(await page.locator('#review-pause').isDisabled());
 console.log('PASS mobile whole-game review, three distinct modes, cancellation and no horizontal overflow');
 // Invoke the native storage adapter with text and multi-chunk binary.
 assert.equal(await page.evaluate(async()=>{
   const storage=await import('/js/storage.js');
   return storage.saveFileWithPicker('test.pdn','Шашки','text/plain');
 }),'fs');
 assert.equal(await page.evaluate(()=>new TextDecoder().decode(Uint8Array.from(window.saved.text,c=>c.charCodeAt(0)))),'Шашки');
 assert.equal(await page.evaluate(async()=>{
   const storage=await import('/js/storage.js');const bytes=new Uint8Array(300000);
   for(let i=0;i<bytes.length;i++)bytes[i]=i%256;
   return storage.downloadBlob('test.bin',new Blob([bytes]));
 }),'fs');
 assert.equal(await page.evaluate(()=>window.saved.text.length===300000&&[0,98303,98304,196608,299999].every(i=>window.saved.text.charCodeAt(i)===i%256)),true);
 assert.equal(await page.evaluate(async()=>{window.saveResult='cancel';return (await import('/js/storage.js')).downloadText('cancel.pdn','x');}),null);
 console.log('PASS Android bridge contract: UTF-8 text/binary chunking, cancellation');
 // Exact base result through the actual worker entry point, without user controls.
 assert.equal(await page.locator('#tb-import,#tb-clear4,#tb-bundled4,[data-pref="aiTablebase"]').count(),0);
 const r=await page.evaluate(async()=>{
   const {fenToState}=await import('/js/rules.js');
   const state=fenToState('w:WK29-30:BK3-4');
   // Worker must load both raw APK assets, even without DecompressionStream.
   return new Promise((resolve,reject)=>{
     const w=new Worker('/js/ai-worker.js',{type:'module'});
     w.onmessage=e=>{if(e.data.error){w.terminate();reject(Error(e.data.error));}if(e.data.result){w.terminate();resolve(e.data.result);}};
     w.onerror=e=>{w.terminate();reject(Error(e.message));};
     w.postMessage({id:1,type:'analyze',state,opts:{depth:64,lines:12,timeMs:10000}});
   });
 });
 assert.equal(r.source,'tablebase');assert(r.exact&&r.tbHits>0);assert.equal(r.nodes,0);
 console.log('PASS automatically loaded bundled 4-piece base through worker; zero search nodes');
 if((await page.locator('#menu-toggle').getAttribute('aria-expanded')) !== 'true') await page.locator('#menu-toggle').click();
 await page.locator('[data-toggle="load-menu"]').click();
 const tbChooser=page.waitForEvent('filechooser');await page.locator('[data-action="load-file"]').click();
 await (await tbChooser).setFiles({name:'endgame.pdn',mimeType:'text/plain',buffer:Buffer.from('[Event "Exact"]\n[SetUp "1"]\n[FEN "W:WK29-30:BK3-4"]\n[Result "*"]\n\n*')});
 if(!(await page.locator('#analysis-panel').isVisible())) await page.locator('[data-tab="analysis-panel"]').first().click();
 await page.waitForFunction(()=>document.querySelector('.ai-meta')?.textContent.includes('точно по базе'));
 assert((await page.locator('.ai-meta').textContent()).includes('0 узл.'));
 await page.locator('#settings-toggle').click();
 for(const id of ['ai-depth','ai-lines','ai-hash','ai-time-range'])assert.equal(await page.locator('#'+id).getAttribute('type'),'range');
 await page.locator('#ai-depth').fill('64');await page.locator('#ai-lines').fill('12');await page.locator('#ai-hash').fill('3');
 assert.equal(await page.locator('#ai-depth-val').textContent(),'64');assert.equal(await page.locator('#ai-lines-val').textContent(),'12');assert.equal(await page.locator('#ai-hash-val').textContent(),'32 МБ');
 await page.locator('#settings-modal [data-close]').first().click();
 await page.waitForFunction(()=>document.querySelector('.ai-meta')?.textContent.includes('точно по базе'));
 assert((await page.locator('.ai-meta').textContent()).includes('0 узл.'));
 console.log('PASS endgame UI after PDN import and mobile sliders at maxima');
 assert(requested.some(p=>p.includes('rd-tb-4.pack')));
 assert(!requested.some(p=>p.includes('rd-tb-4.gz')));

 assert.deepEqual(external,[]);
 assert.deepEqual(errors,[]);
 console.log('PASS no external network requests, no JS errors');
} finally { await browser.close(); }
