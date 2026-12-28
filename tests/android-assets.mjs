// Exercise the exact packaged Android assets on a synthetic HTTPS origin, without an HTTP server.
// Native file bridge is modeled here; actual picker and WebView need a device.
import { chromium } from 'playwright-core';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import assert from 'node:assert/strict';
const root = resolve(process.argv[2] || 'android/build/stage/web');
const csp = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self' blob:; connect-src 'self'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'";
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.gz':'application/gzip','.wasm':'application/wasm'};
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
   window.reviewRequests=0;window.liveRequests=0;window.positionRequests=0;window.cancelRequests=0;const original=Worker.prototype.postMessage;
   Worker.prototype.postMessage=function(m,...args){if(m?.type==='review')window.reviewRequests++;if(m?.type==='analyze'){window.liveRequests++;if(!m.skipAnalysis)window.positionRequests++;}if(m?.type==='cancel')window.cancelRequests++;return original.call(this,m,...args);};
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

 if(!(await page.locator('#analysis-panel').isVisible())) await page.locator('[data-tab="analysis-panel"]').first().click();
 assert.equal(await page.locator('.ai-line').count(),0);await page.locator('#board .square[data-sq="16"]').click();await page.locator('#board .square[data-sq="25"]').click();await page.locator('.ai-line').first().waitFor({timeout:30000});
 assert.equal(await page.locator('.ai-line').count(),7);
 assert.equal(await page.locator('.position-balance > .ai-score').count(),1);assert([1,2,3].includes(await page.locator('#ai-arrow [data-arrow="recommended"]').count()));
 assert.equal(await page.locator('.ai-grade,#analysis-refine,.ai-master-link').count(),0);
 assert.equal(await page.evaluate(()=>{const a=document.querySelector('.position-balance'),b=a.querySelector('.ai-score');const x=a.getBoundingClientRect(),y=b.getBoundingClientRect();return Math.abs(x.left+x.width/2-y.left-y.width/2)<1&&getComputedStyle(b).color==='rgb(245, 199, 101)';}),true);
 if(process.env.R8_ANALYSIS_SCREENSHOT){await page.screenshot({path:process.env.R8_ANALYSIS_SCREENSHOT});}
 assert.equal(await page.locator('#train-run,#tb-run,#tb-k').count(),0);
 assert.equal(await page.evaluate(()=>{const p=JSON.parse(localStorage.getItem('ru-checkers-analyzer:prefs'));return Object.hasOwn(p,'aiWeights')||Object.hasOwn(p,'tbDoneK')||Object.hasOwn(p,'aiTablebase');}),false);
 console.log('PASS offline secure asset origin, mobile UI, actual module worker and new engine');
 if(process.env.REQUIRE_RUST_WASM==='1'){
   const board=await page.evaluate(()=>[...document.querySelectorAll('#board .square')].map(s=>s.querySelector('.piece')?.className||'').join(';'));
   await page.locator('#settings-toggle').click();
   await page.locator('#ai-engine').selectOption('rust');
   await page.locator('#ai-depth').fill('2');
   await page.locator('#settings-modal [data-close]').click();
   await page.waitForFunction(()=>document.querySelector('[data-active-engine]')?.textContent==='Rust',{},{timeout:30000});
   assert(requested.some(p=>p.endsWith('rd-classic.wasm')));
   await page.waitForFunction(()=>document.querySelector('[data-active-engine]')?.textContent==='Rust'&&!document.querySelector('[data-refine]'));
   const positionRequests=await page.evaluate(()=>window.positionRequests);
   await page.locator('#btn-prev').click();await page.waitForFunction(()=>document.querySelector('[data-active-engine]')?.textContent==='Rust'&&!document.querySelector('[data-refine]'));
   await page.locator('#btn-end').click();await page.waitForFunction(()=>document.querySelector('[data-active-engine]')?.textContent==='Rust'&&!document.querySelector('[data-refine]'));
   // Going back may compute the initial position once; forward to the
   // completed position, and a visibility change, must not recompute it.
   const afterNav=await page.evaluate(()=>window.positionRequests);assert(afterNav<=positionRequests+1);
   await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
   await page.waitForTimeout(350);assert.equal(await page.evaluate(()=>window.positionRequests),afterNav);

   assert.equal(await page.evaluate(()=>[...document.querySelectorAll('#board .square')].map(s=>s.querySelector('.piece')?.className||'').join(';')),board);
   await page.locator('#settings-toggle').click();await page.locator('#ai-engine').selectOption('js');
   assert.equal(await page.locator('#ai-depth').inputValue(),'4');
   await page.locator('#settings-modal [data-close]').click();
   await page.waitForFunction(()=>document.querySelector('[data-active-engine]')?.textContent==='JS',{},{timeout:30000});
   console.log('PASS offline Rust/JS switch, independent settings and unchanged board');
 }


 await page.locator('#settings-toggle').click();
 assert.equal(await page.locator('#native-fullscreen,[data-pref="compact"],.set-side').count(),0);
 await page.locator('#ai-arrow-count').fill('5');
 await page.locator('[data-pref="showCoordinates"]').uncheck();
 await page.locator('#settings-modal [data-close]').click();
 await page.waitForFunction(()=>{const n=document.querySelectorAll('#ai-arrow [data-arrow="recommended"]').length;return n>0&&n<=5});
 assert(await page.evaluate(()=>{const r=document.querySelector('#board').getBoundingClientRect();return Math.abs(r.left-(innerWidth-r.right))<1&&r.left>2&&r.left<12&&document.querySelectorAll('.coords').length===4&&getComputedStyle(document.querySelector('.coords')).display==='none';}));
 assert(await page.evaluate(()=>{const svg=document.querySelector('#ai-arrow'),o=svg.getBoundingClientRect();const centers=[...document.querySelectorAll('#board .square')].map(e=>{const r=e.getBoundingClientRect();return [r.x+r.width/2-o.x,r.y+r.height/2-o.y]});return [...svg.querySelectorAll('[data-arrow]')].every(p=>p.getAttribute('data-route').split(' ').every(x=>{const [a,b]=x.split(',').map(Number);return centers.some(([c,d])=>Math.abs(a-c)<.1&&Math.abs(b-d)<.1)}));}));
 await page.locator('#settings-toggle').click();await page.locator('#ai-arrow-count').fill('3');await page.locator('[data-pref="showCoordinates"]').check();await page.locator('#settings-modal [data-close]').click();
 assert.equal(await page.locator('#mode-title').textContent(),'Анализ партии');
 assert(await page.evaluate(()=>document.querySelector('#menu-toggle').getBoundingClientRect().left<document.querySelector('#settings-toggle').getBoundingClientRect().left));
 assert.equal(await page.locator('.side-panel .panel-head:visible').count(),0);
 await page.locator('#settings-toggle').click();assert.equal(await page.locator('#settings-modal .set-divider').count(),2);
 assert(await page.evaluate(()=>getComputedStyle(document.querySelector('#settings-modal')).animationName==='none'));
 await page.locator('[data-set-board="cherry"]').click();await page.locator('#settings-modal [data-close]').click();
 await page.waitForFunction(()=>document.querySelector('#ai-arrow [data-arrow="recommended"]')?.getAttribute('stroke')!==null&&document.documentElement.dataset.board==='cherry');
 const cherry=await page.locator('#ai-arrow [data-arrow="recommended"]').first().getAttribute('stroke');
 await page.locator('#settings-toggle').click();await page.locator('[data-set-board="ocean"]').click();await page.locator('[data-pref="showCoordinates"]').uncheck();await page.locator('#settings-modal [data-close]').click();
 await page.waitForFunction(()=>document.querySelector('#ai-arrow [data-arrow="recommended"]'));
 assert.equal(await page.locator('#ai-arrow [data-arrow="recommended"]').first().getAttribute('stroke'),cherry);
 const oldFEN=await page.evaluate(()=>[...document.querySelectorAll('#board .square')].map(s=>s.querySelector('.piece')?.className||'').join(';'));
 const oldGap=await page.evaluate(()=>document.querySelector('#board').getBoundingClientRect().top-document.querySelector('.topbar').getBoundingClientRect().bottom);
 await page.locator('#menu-toggle').click();await page.locator('[data-action="setup"]').click();
 assert.equal(await page.locator('#mode-title').textContent(),'Расстановка позиции');
 assert(await page.evaluate(()=>{const a=document.querySelector('#btn-setup-apply').getBoundingClientRect(),c=document.querySelector('#btn-setup-cancel').getBoundingClientRect(),turn=document.querySelector('.turn-choice').getBoundingClientRect(),tab=document.querySelector('#side-right .col-tabs').getBoundingClientRect(),p=document.querySelector('#setup-meta-panel').getBoundingClientRect();return a.left<c.left&&Math.abs(a.top-c.top)<1&&a.top>=turn.bottom&&p.top-tab.bottom<6&&a.right<=innerWidth&&c.right<=innerWidth;}));
 assert(Math.abs(await page.evaluate(()=>document.querySelector('#board').getBoundingClientRect().top-document.querySelector('.topbar').getBoundingClientRect().bottom)-oldGap)<1);
 if(process.env.R10_SETUP_SCREENSHOT){await page.waitForTimeout(300);await page.screenshot({path:process.env.R10_SETUP_SCREENSHOT});}
 await page.locator('#menu-toggle').click();await page.locator('[data-action="analyze"]').click();assert.equal(await page.locator('#mode-title').textContent(),'Анализ партии');
 assert.equal(await page.evaluate(()=>[...document.querySelectorAll('#board .square')].map(s=>s.querySelector('.piece')?.className||'').join(';')),oldFEN);
 await page.locator('#settings-toggle').click();await page.locator('[data-pref="showCoordinates"]').check();await page.locator('#settings-modal [data-close]').click();
 console.log('PASS board palettes, centered sharp arrows, setup geometry, same position after returning and stable settings');
 const palettes=[];
 await page.locator('#settings-toggle').click();await page.locator('#ai-arrow-count').fill('5');await page.locator('#settings-modal [data-close]').click();
 for(const skin of ['classic','marble','green','cherry','ocean','graphite','sand']){
   await page.locator('#settings-toggle').click();await page.locator('[data-set-board="'+skin+'"]').click();await page.locator('#settings-modal [data-close]').click();
   await page.waitForFunction(()=>{const n=document.querySelectorAll('#ai-arrow [data-arrow="recommended"]').length;return n>0&&n<=5});
   const result=await page.evaluate(()=>{
     const arrows=[...document.querySelectorAll('#ai-arrow [data-arrow="recommended"]')].sort((a,b)=>Number(a.dataset.rank)-Number(b.dataset.rank));
     const colors=arrows.map(p=>p.getAttribute('stroke'));
     const widths=arrows.map(p=>Number(p.getAttribute('stroke-width'))),losses=arrows.map(p=>Number(p.dataset.loss));
     const cell=document.querySelector('#board').clientWidth/8;
     const shape=arrows.every(p=>{
       const g=p.parentElement,h=g.querySelector('[data-arrowhead]'),tip=h.dataset.tip,route=p.dataset.route.split(' ').at(-1);
       const [ex,ey]=p.getAttribute('points').split(' ').at(-1).split(',').map(Number),[bx,by]=h.dataset.base.split(',').map(Number),[tx,ty]=tip.split(',').map(Number);
       const overlap=Math.hypot(ex-bx,ey-by),length=Math.hypot(tx-bx,ty-by);
       return tip===route&&overlap<=2.001&&overlap>0&&Math.hypot(tx-ex,ty-ey)<length&&h.getAttribute('fill')===p.getAttribute('stroke')&&!h.hasAttribute('fill-opacity')&&!p.hasAttribute('stroke-opacity')&&[...g.querySelectorAll('[data-arrow-outline]')].every(o=>o.getAttribute('stroke')==='#101820');
     });
     return {skin:document.documentElement.dataset.board,colors,shape,widths,losses,cell};
   });
   assert.equal(result.skin,skin);assert.equal(result.colors[0],'#f4c75f');assert(result.colors.slice(1).every(x=>x==='#b9c1c9'));assert(result.losses.every(x=>x<=35));assert(result.widths.every((w,i)=>w<=Math.max(.9,result.cell*.05)+.001&&(!i||w<=result.widths[i-1]+.001)));assert(result.shape);
   palettes.push(result.colors[0]);
 }
 assert.equal(new Set(palettes).size,1);
 await page.locator('#settings-toggle').click();await page.locator('[data-set-board="ocean"]').click();await page.locator('#ai-arrow-count').fill('3');await page.locator('#settings-modal [data-close]').click();
 console.log('PASS thin gold/grey arrows, width by evaluation loss, exact tips on all seven boards');


 assert(await page.evaluate(()=>{const b=document.querySelector('#menu-toggle').getBoundingClientRect(),s=[...document.querySelectorAll('#menu-toggle span')].map(e=>e.getBoundingClientRect());return Math.abs((s[0].top+s[2].bottom)/2-(b.top+b.bottom)/2)<1;}));
 console.log('PASS 1–5 arrows, exact cell centers, equal board margins and centered menu');
 // Fold and explicitly insert the live PV, never play it on summary tap.
 await page.waitForFunction(()=>document.querySelector('.ai-line details')&&!document.querySelector('[data-refine]'));
 const previewRow=page.locator('.ai-line').last(),previewRank=Number(await previewRow.getAttribute('data-ai'))+1;
 const beforePreview=await page.locator('#movelist .move').count();
 await previewRow.locator('.ai-mv').click();
 assert.equal(await page.locator('#movelist .move').count(),beforePreview);
 assert.equal(await page.locator('.preview-selected').count(),1);
 assert.equal(await page.locator('#ai-arrow [data-arrow="recommended"]').count(),1);
 assert.equal(Number(await page.locator('#ai-arrow [data-arrow="recommended"]').getAttribute('data-rank')),previewRank);
 assert.equal(await page.locator('[data-ai-play]').count(),1);
 await previewRow.locator('.ai-mv').click();assert.equal(await page.locator('.preview-selected').count(),0);assert.equal(await page.locator('#movelist .move').count(),beforePreview);
 console.log('PASS selected variant previews a single arrow without playing the move');
 const candidate=page.locator('.ai-line').first(),details=candidate.locator('details'),summary=candidate.locator('summary');
 assert.equal(await details.getAttribute('open'),null);
 const beforePV=await page.locator('#movelist .move').count();
 const analysisFont=await page.locator('.ai-line .ai-mv').first().evaluate(e=>{const c=getComputedStyle(e);return [c.fontFamily,c.fontSize,c.fontWeight]});
 assert.match(await summary.textContent(),/^1… /);
 await summary.click();assert.notEqual(await details.getAttribute('open'),null);
 assert.equal(await page.locator('#movelist .move').count(),beforePV);
 const pathLength=(await summary.textContent()).match(/[a-h][1-8](?:[-:x][a-h][1-8])+/g).length;
 await candidate.locator('[data-ai-alternative]').click();await page.locator('#notation-panel').waitFor();
 assert(await page.locator('#movelist .move').count()>=pathLength+1);
 console.log('PASS live PV folded, numbered and copied into notation only by arrow button');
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
 // Long live search: get a real provisional line, change positions repeatedly,
 // ensure the newest position completes, with no unexpected stale results.
 await page.locator('#settings-toggle').click();await page.locator('#ai-depth').fill('64');await page.locator('#ai-time-range').fill('2200');await page.locator('#settings-modal [data-close]').click();
 await page.waitForFunction(()=>document.querySelector('.ai-line')&&document.querySelector('[data-refine]'),{},{timeout:12000});
 const firstDepth=Number((await page.locator('.ai-meta').textContent()).match(/глубина (\d+)/)?.[1]);
 assert(firstDepth>0);
 const startCancels=await page.evaluate(()=>window.cancelRequests);
 for(let i=0;i<6;i++){await page.locator('#btn-prev').click();await page.waitForTimeout(100);await page.locator('#btn-next').click();await page.waitForTimeout(100);}
 await page.waitForFunction(()=>document.querySelector('.ai-line')&&!document.querySelector('[data-refine]'),{},{timeout:15000});
 const finalDepth=Number((await page.locator('.ai-meta').textContent()).match(/глубина (\d+)/)?.[1]);
 assert(finalDepth>=firstDepth);assert(await page.evaluate(()=>window.cancelRequests)>startCancels);
 const legal=await page.evaluate(async()=>{const r=await import('/js/rules.js');const s=r.makeMove(r.initialState(),r.getLegalMoves(r.initialState()).find(m=>r.moveToString(m)==='a3-b4'));return r.getLegalMoves(s).map(r.moveToString)});
 assert((await page.locator('.ai-line .ai-mv').allTextContents()).every(m=>legal.includes(m)));
 console.log('PASS live progressive depth '+firstDepth+' → '+finalDepth+'; rapid navigation cancels stale searches');
 await page.locator('#settings-toggle').click();await page.locator('#ai-time-range').fill('400');await page.locator('#ai-depth').fill('64');
 await page.locator('#settings-modal [data-close]').click();
 await page.locator('[data-tab="review-panel"]').click();await page.locator('#review-run').click();
 await page.waitForFunction(()=>document.querySelector('#review-progress-label').textContent.includes('Разбор завершён'),{},{timeout:30000});
 const quickCount=await page.evaluate(()=>window.reviewRequests);assert(quickCount>=3&&quickCount<=5);
 const stored=await page.evaluate(async()=>{
   const {idbAll}=await import('/js/idb.js');const records=await idbAll('kv');
   const m=records.find(x=>x.value?.mode==='quick'&&x.value?.complete&&x.value?.length===3);
   return m&&{hasArray:Array.isArray(m.value.rows),rows:records.filter(x=>x.key.startsWith(m.key+':')).length};
 });
 assert.deepEqual(stored,{hasArray:false,rows:3});

 assert.equal(await page.locator('#review-graph,#analysis-refine,.ai-grade').count(),0);
 await page.locator('#review-detail').click();
 await page.waitForFunction(({qc})=>document.querySelector('#review-progress-label').textContent.includes('Разбор завершён')&&window.reviewRequests>qc,{qc:quickCount},{timeout:30000});
 const detailCount=await page.evaluate(()=>window.reviewRequests);assert(detailCount>=quickCount+3&&detailCount<=quickCount+5);
 await page.locator('#review-deep').click();
 await page.waitForFunction(({dc})=>document.querySelector('#review-progress-label').textContent.includes('Разбор завершён')&&window.reviewRequests>dc,{dc:detailCount},{timeout:30000});
 const deepCount=await page.evaluate(()=>window.reviewRequests);assert(deepCount>=detailCount+3&&deepCount<=detailCount+5);
 const firstRow=page.locator('[data-review-index]').first();await firstRow.waitFor();await firstRow.click();
 assert.equal(await page.locator('.review-entry.active [data-review-examples]').count(),1);
 assert.equal(await page.locator('#ai-arrow [data-arrow="played"]').count(),1);assert((await page.locator('#ai-arrow [data-arrow="recommended"]').count())<=1);
 assert(await page.locator('.review-entry.active [data-review-alternative]').isVisible());
 assert.deepEqual(await page.locator('.review-entry.active .ai-mv').evaluate(e=>{const c=getComputedStyle(e);return [c.fontFamily,c.fontSize,c.fontWeight]}),analysisFont);

 assert(await page.locator('#review-panel').isVisible());assert.equal(await page.locator('#movelist .move-quality').count(),0);
 assert(await page.evaluate(()=>{const b=document.querySelector('#board').getBoundingClientRect(),a=document.querySelector('#review-panel').getBoundingClientRect();return document.documentElement.scrollWidth<=innerWidth&&b.top>=0&&b.bottom<=innerHeight&&a.bottom<=innerHeight+1&&a.height>100;}));
 if(process.env.R8_SCREENSHOT){await page.waitForTimeout(250);await page.screenshot({path:process.env.R8_SCREENSHOT});}
 // Cancel a genuinely running new review; the mode buttons become available again.
 await page.locator('#settings-toggle').click();await page.locator('#ai-time-range').fill('600');
 await page.locator('#settings-modal [data-close]').click();
 await page.locator('#review-deep').click();
 await page.waitForFunction(dc=>window.reviewRequests>dc,deepCount);
 const analysisTab=page.locator('[data-tab="analysis-panel"]');await page.waitForFunction(()=>document.querySelector('[data-tab="analysis-panel"]').getAttribute('aria-disabled')==='true');
 const beforeBlocked=await page.evaluate(()=>window.liveRequests);
 await analysisTab.click({force:true});assert(await page.locator('#review-panel').isVisible());assert(!(await page.locator('#analysis-panel').isVisible()));
 assert.equal(await page.locator('#toast').textContent(),'Идёт разбор партии');assert.equal(await page.evaluate(()=>window.liveRequests),beforeBlocked);

 await page.locator('#review-pause').click();
 assert.equal(await page.locator('#review-progress-label').textContent(),'Разбор остановлен');
 assert(await page.locator('#review-run').isEnabled());assert(await page.locator('#review-pause').isDisabled());assert.equal(await analysisTab.getAttribute('aria-disabled'),null);
 await page.locator('#review-deep').click();await page.waitForFunction(()=>document.querySelector('#review-progress-label').textContent.includes('Разбор завершён'),{},{timeout:30000});
 const finished=await page.evaluate(()=>window.reviewRequests);await page.locator('#review-deep').click();await page.waitForFunction(()=>document.querySelector('#review-progress-label').textContent.includes('Разбор завершён')&&!document.querySelector('[data-tab="analysis-panel"]').hasAttribute('aria-disabled'));assert.equal(await page.evaluate(()=>window.reviewRequests),finished);
 assert.equal(await analysisTab.getAttribute('aria-disabled'),null);
 console.log('PASS analysis tab blocked during review, bottom toast, unlock after cancellation/completion');
 console.log('PASS row-wise report persistence, cancellation/resume, completed cache reuse');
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
 await page.locator('#ai-depth').fill('64');await page.locator('#ai-lines').fill('12');await page.locator('#ai-hash').fill('3');await page.locator('#ai-time-range').fill('20000');
 assert.equal(await page.locator('#ai-time-val').textContent(),'20.0 с');assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('ru-checkers-analyzer:prefs')).aiTime),20000);
 assert.equal(await page.locator('#ai-depth-val').textContent(),'64');assert.equal(await page.locator('#ai-lines-val').textContent(),'12');assert.equal(await page.locator('#ai-hash-val').textContent(),'32 МБ');
 await page.locator('#settings-modal [data-close]').first().click();
 await page.waitForFunction(()=>document.querySelector('.ai-meta')?.textContent.includes('точно по базе'));
 assert((await page.locator('.ai-meta').textContent()).includes('0 узл.'));
 console.log('PASS endgame UI after PDN import and mobile sliders at maxima');
 // Seed an old completed R15 review, then verify R16 reads it but refreshes
 // missing metadata without destroying the old records.
 const oldReviewKey=await page.evaluate(async()=>{
   const E=await import('/js/rules.js'),C=await import('/js/analysis-cache.js'),I=await import('/js/idb.js');
   const s=E.fenToState('W:W23:B9'),legal=E.getLegalMoves(s),played=legal.find(m=>E.moveToString(m)==='e3-f4'),best=legal.find(m=>E.moveToString(m)==='e3-d4');
   const next=E.makeMove(s,played),nodes=[{state:s},{state:next,move:played}];
   const key=await C.reviewKey(nodes,{depth:64,timeMs:700,lines:12,hashMb:32},'quick:r9');
   const result={exact:true,depth:0,nodes:0,timeMs:1,scoreWhite:98996,lines:[{move:best,san:'e3-d4',scoreWhite:98996,pv:'e3-d4'}]};
   await I.idbPut('kv',{key,value:{mode:'quick',length:2,complete:true}});
   await I.idbPut('kv',{key:key+':0',value:{baseDone:true,result,grade:{type:'miss',loss:200,bestWhite:98996,playedWhite:0,exact:true,bestSan:'e3-d4',playedSan:'e3-f4',bestMove:best,bestPV:'e3-d4'}}});
   await I.idbPut('kv',{key:key+':1',value:{baseDone:true,result:{...result,scoreWhite:0},grade:null}});
   return key;
 });
 if((await page.locator('#menu-toggle').getAttribute('aria-expanded')) !== 'true') await page.locator('#menu-toggle').click();
 await page.locator('[data-toggle="load-menu"]').click();
 const r16chooser=page.waitForEvent('filechooser');await page.locator('[data-action="load-file"]').click();
 await (await r16chooser).setFiles({name:'r16-exact.pdn',mimeType:'text/plain',buffer:Buffer.from('[Event "R16 exact"]\n[SetUp "1"]\n[FEN "W:W23:B9"]\n[Result "*"]\n\n1. e3-f4 *')});
 await page.locator('[data-tab="review-panel"]').click();
 await page.waitForFunction(()=>document.querySelector('#review-progress-label').textContent.includes('Предыдущий разбор'));
 await page.locator('#review-run').click();
 await page.waitForFunction(()=>document.querySelector('#review-progress-label').textContent.includes('Разбор завершён'),{},{timeout:30000});
 const exactRow=page.locator('[data-review-group="0"]');await exactRow.locator('[data-review-index]').click();
 assert.match(await exactRow.innerText(),/Упущенный выигрыш → ничья/);
 assert.match(await exactRow.innerText(),/Этот ход: Ничья по базе/);
 assert.match(await exactRow.innerText(),/Выигрыш белых за 5 полух/);
 const bestDetails=exactRow.locator('details[data-pv-key$=":best"]'),refDetails=exactRow.locator('details[data-pv-key$=":refutation"]');
 assert.equal(await bestDetails.getAttribute('open'),null);assert.equal(await refDetails.getAttribute('open'),null);
 const oldTree=await page.locator('#movelist').innerHTML();await refDetails.locator('summary').click();
 assert.notEqual(await refDetails.getAttribute('open'),null);assert.equal(await bestDetails.getAttribute('open'),null);assert.equal(await page.locator('#movelist').innerHTML(),oldTree);
 if(process.env.R16_REVIEW_SCREENSHOT)await page.screenshot({path:process.env.R16_REVIEW_SCREENSHOT});
 assert(await page.evaluate(async key=>!!(await (await import('/js/idb.js')).idbGet('kv',key)),oldReviewKey));
 // Refutation sharing the final recorded move is also explicitly transferable.
 const priorMain=await page.locator('#movelist').innerHTML();
 await exactRow.locator('[data-review-refutation]').click();
 assert((await page.locator('#toast').textContent()).includes('Аналитическое продолжение'));
 assert.notEqual(await page.locator('#movelist').innerHTML(),priorMain);
 // Reopening the same review after switching panels preserves result/progress.
 await page.locator('[data-tab="review-panel"]').click();
 assert.match(await page.locator('#review-progress-label').textContent(),/Разбор завершён/);
 const transferred=await page.locator('#movelist').innerHTML();
 await page.locator('[data-review-group="0"] [data-review-alternative]').click();
 assert.notEqual(await page.locator('#movelist').innerHTML(),transferred);
 // Reloading the app, then reimporting the original party, must restore its
 // completed quick report without a request or a spurious zero progress.
 await page.reload();await page.waitForFunction(()=>window.nativeReady===1);
 // The init script resets default prefs; restore the same review settings.
 await page.locator('#settings-toggle').click();
 await page.locator('#ai-depth').fill('64');await page.locator('#ai-lines').fill('12');await page.locator('#ai-hash').fill('3');await page.locator('#ai-time-range').fill('20000');
 await page.locator('#settings-modal [data-close]').first().click();
 if((await page.locator('#menu-toggle').getAttribute('aria-expanded')) !== 'true')await page.locator('#menu-toggle').click();
 await page.locator('[data-toggle="load-menu"]').click();
 const againChooser=page.waitForEvent('filechooser');await page.locator('[data-action="load-file"]').click();
 await (await againChooser).setFiles({name:'r17-exact.pdn',mimeType:'text/plain',buffer:Buffer.from('[Event "R16 exact"]\n[SetUp "1"]\n[FEN "W:W23:B9"]\n[Result "*"]\n\n1. e3-f4 *')});
 await page.locator('[data-tab="review-panel"]').click();
 await page.waitForFunction(()=>document.querySelector('#review-progress-label').textContent.includes('Разбор завершён'));
 assert.equal(await page.locator('#review-progress').evaluate(e=>e.value),2);
 assert.equal(await page.evaluate(()=>window.reviewRequests),0);
 console.log('PASS R17 refutation preserved in PDN variation and completed quick report after reload');
 console.log('PASS R16 exact outcome, DTM, separate refutation, explicit transfer, old report retained and refreshed');
 // R18: an obsolete R17 "combination" in a forced double exchange must not
 // appear even as a cached seed; the rerun must store the full episode balance.
 await page.reload();await page.waitForFunction(()=>window.nativeReady===1);
 const exchangePDN='[Event "R18 exchange"]\n[Result "*"]\n\n1. c3-d4 f6-g5 2. d4-c5 b6:d4 3. e3:c5 d6:b4 4. a3:c5 *';
 const oldExchange=await page.evaluate(async()=>{
   const E=await import('/js/rules.js'),C=await import('/js/analysis-cache.js'),I=await import('/js/idb.js');
   let s=E.initialState();const nodes=[{state:s,move:null}];
   for(const san of 'c3-d4 f6-g5 d4-c5 b6:d4 e3:c5 d6:b4 a3:c5'.split(' ')){const m=E.getLegalMoves(s).find(m=>E.moveToString(m)===san);s=E.makeMove(s,m);nodes.push({state:s,move:m});}
   const key=await C.reviewKey(nodes,{depth:4,timeMs:116,lines:8,hashMb:8},'quick:r17');
   const played=nodes[5].move;
   const c={gain:1,lost:1,taken:2,sacrifice:false,laterCapture:true,pv:'e3:c5 d6:b4 a3:c5'};
   await I.idbPut('kv',{key,value:{mode:'quick',length:nodes.length,complete:true}});
   await I.idbPut('kv',{key:key+':4',value:{reviewRevision:17,baseDone:true,result:{depth:8,scoreWhite:8,lines:[{san:'e3:c5',move:played,scoreWhite:8}]},grade:{type:'forced',turn:'w',bestWhite:8,playedWhite:8,bestSan:'e3:c5',playedSan:'e3:c5',bestMove:played,bestPV:c.pv,playedTactic:c,bestTactic:c}}});
   return key;
 });
 async function importFixture(name,pdn){
   if((await page.locator('#menu-toggle').getAttribute('aria-expanded')) !== 'true')await page.locator('#menu-toggle').click();
   await page.locator('[data-toggle="load-menu"]').click();
   const chooser=page.waitForEvent('filechooser');await page.locator('[data-action="load-file"]').click();
   await (await chooser).setFiles({name,mimeType:'text/plain',buffer:Buffer.from(pdn)});
   await page.locator('[data-tab="review-panel"]').click();
 }
 await importFixture('r18-exchange.pdn',exchangePDN);
 // allow completed old reports to appear; the old forced label must be suppressed
 await page.waitForFunction(()=>document.querySelector('#review-progress-label').textContent.includes('Предыдущий разбор'));
 assert.equal(await page.locator('[data-review-group="4"]').count(),0);
 await page.locator('#review-run').click();
 await page.waitForFunction(()=>document.querySelector('#review-progress-label').textContent.includes('Разбор завершён'),{},{timeout:30000});
 assert.equal(await page.locator('[data-review-group="4"]').count(),0);
 const corrected=await page.evaluate(async key=>{
   const I=await import('/js/idb.js'),all=await I.idbAll('kv');
   const old=await I.idbGet('kv',key);
   const row=all.find(x=>x.value?.reviewRevision===18&&x.value.grade?.playedSan==='e3:c5'&&x.value.grade?.playedTactic?.phasePrefix?.join(' ')==='d4-c5 b6:d4');
   return {old:!!old,phase:row?.value.grade.playedTactic.phaseGain,lost:row?.value.grade.playedTactic.phaseLost,taken:row?.value.grade.playedTactic.phaseTaken,forced:row?.value.grade.type};
 },oldExchange);
 assert.deepEqual(corrected,{old:true,phase:0,lost:2,taken:2,forced:'forced'});
 // A genuine combination remains visible only at its initiating sacrifice.
 await page.reload();await page.waitForFunction(()=>window.nativeReady===1);
 await importFixture('r18-combination.pdn','[SetUp "1"]\n[FEN "b:W10-11,17-18,22:B9,12-13"]\n[Result "*"]\n\n1... b6-c5 2. d4:b6 a5:c7:e5:g7 *');
 await page.locator('#review-run').click();
 await page.waitForFunction(()=>document.querySelector('#review-progress-label').textContent.includes('Разбор завершён'),{},{timeout:30000});
 const combo=page.locator('[data-review-group="0"]');await combo.locator('[data-review-index]').click();
 assert.match(await combo.innerText(),/Жертва и ответный удар.*\+2 фиг./);
 assert.equal(await page.locator('[data-review-group="1"] .review-detail').filter({hasText:'Комбинация'}).count(),0);
 assert.equal(await page.locator('[data-review-group="2"] .review-detail').filter({hasText:'Комбинация'}).count(),0);
 console.log('PASS R18 old forced false positive suppressed, complete exchange tracked and actual sacrifice retained');


 assert(requested.some(p=>p.includes('rd-tb-4.pack')));
 assert(!requested.some(p=>p.includes('rd-tb-4.gz')));

 assert.deepEqual(external,[]);
 assert.deepEqual(errors,[]);
 console.log('PASS no external network requests, no JS errors');
} finally { await browser.close(); }
