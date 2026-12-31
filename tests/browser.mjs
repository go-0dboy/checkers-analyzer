import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve,extname } from 'node:path';
import assert from 'node:assert/strict';
const root=resolve('.');
const rdgCount=JSON.parse(await readFile(resolve(root,'data/rdg-library/manifest.json'),'utf8')).games;
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.webmanifest':'application/manifest+json','.svg':'image/svg+xml','.png':'image/png','.gz':'application/gzip','.bin':'application/octet-stream'};
const server=createServer(async(req,res)=>{
  try{let p=new URL(req.url,'http://localhost').pathname;if(p==='/')p='/index.html';const f=resolve(root,'.'+p);if(!f.startsWith(root+'/'))throw Error('bad path');const b=await readFile(f);res.writeHead(200,{'Content-Type':mime[extname(f)]||'application/octet-stream'});res.end(b);}catch{res.writeHead(404);res.end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({...(process.env.CHROMIUM?{executablePath:process.env.CHROMIUM}:{}),args:['--no-sandbox','--disable-dev-shm-usage','--no-proxy-server']});
try{
 const ctx=await browser.newContext({viewport:{width:1440,height:900}});
 const page=await ctx.newPage(),errors=[];
 page.on('pageerror',e=>{errors.push(e.message);console.log('pageerror:',e.message)});page.on('requestfailed',r=>console.log('requestfailed:',r.url(),r.failure()));page.on('console',m=>{if(m.type()==='error')console.log('console:',m.text());});
 await page.addInitScript(()=>{
  // Direct replacement now prompts before discarding existing moves. This
  // fixture accepts only direct file/paste/setup replacements, not library/base dialogs.
  setInterval(()=>{const m=document.getElementById('replace-modal'),t=document.getElementById('replace-title')?.textContent||'';if(m&&!m.hidden&&(/из (файла|буфера обмена|текста PDN)/.test(t)||t==='Применить новую позицию?'))document.getElementById('replace-accept')?.click();},30);

   localStorage.setItem('ru-checkers-analyzer:prefs',JSON.stringify({analysisOn:true,analysisDepth:4,aiTime:300,aiArrow:true,aiKnowledge:true,orientFix:2,aiWeights:{adv:9999},tbDoneK:4,aiTablebase:false}));
   window.searchRequests=0;window.reviewRequests=0;const original=Worker.prototype.postMessage;
   Worker.prototype.postMessage=function(m,...rest){if(m?.type==='analyze')window.searchRequests++;if(m?.type==='review')window.reviewRequests++;return original.call(this,m,...rest);};
 });
 await page.goto(url);await page.locator('[data-tab="analysis-panel"]').click();assert.equal(await page.locator('.ai-line').count(),0);assert.equal(await page.evaluate(()=>window.searchRequests),0);await page.locator('#board .square[data-sq="16"]').click();await page.locator('#board .square[data-sq="25"]').click();try{await page.locator('.ai-line').first().waitFor({timeout:15000});}catch(e){console.log('body',await page.locator('body').innerText(), 'analysis',await page.locator('#analysis-body').innerText().catch(()=>''));throw e;}
 assert.equal(await page.locator('.ai-line').count(),7);
 assert.equal(await page.evaluate(()=>{const p=JSON.parse(localStorage.getItem('ru-checkers-analyzer:prefs'));return Object.hasOwn(p,'aiWeights')||Object.hasOwn(p,'tbDoneK')||Object.hasOwn(p,'aiTablebase');}),false);
 await page.locator('#settings-toggle').click();
 assert.equal(await page.locator('#train-run,#tb-run,#tb-k').count(),0);
 await page.locator('#ai-lines').fill('3');
 await page.locator('#ai-hash').fill('2');assert.equal(await page.locator('#ai-hash-val').textContent(),'16 МБ');
 await page.locator('#ai-depth').fill('64');assert.equal(await page.locator('#ai-depth-val').textContent(),'64');await page.locator('#ai-depth').fill('4');
 await page.locator('#settings-modal [data-close]').first().click();
 await page.waitForFunction(()=>document.querySelectorAll('.ai-line').length===3);
 await page.locator('#settings-toggle').click();await page.locator('#ai-lines').fill('8');
 await page.locator('#settings-modal [data-close]').first().click();
 await page.waitForFunction(()=>document.querySelectorAll('.ai-line').length===7);
 console.log('PASS migrated prefs and effective new engine controls');
 assert(await page.locator('#ai-arrow').isVisible());assert([1,2,3].includes(await page.locator('#ai-arrow [data-arrow="recommended"]').count()));const first=await page.locator('.ai-line').first().locator('.ai-mv').textContent();
 await page.waitForFunction(()=>document.querySelector('.ai-line')&&!document.querySelector('[data-refine]'));
 const oldCount=await page.locator('#movelist .move').count();
 await page.locator('.ai-line .ai-mv').first().click();assert.equal(await page.locator('#movelist .move').count(),oldCount);assert.equal(await page.locator('#ai-arrow [data-arrow="recommended"]').count(),1);
 await page.locator('[data-ai-play]').click();await page.locator('.position-balance').waitFor({timeout:15000});
 assert(await page.locator('.ai-line').count()>0);
 await page.waitForFunction(()=>document.querySelector('.ai-line')&&!document.querySelector('[data-refine]'));
 const beforeNav=await page.evaluate(()=>window.searchRequests);
 await page.locator('#btn-prev').click();await page.waitForFunction(()=>document.querySelectorAll('.ai-line').length===7);
 await page.locator('#btn-end').click();await page.locator('.position-balance').waitFor({timeout:15000});
 await page.waitForTimeout(350);assert.equal(await page.evaluate(()=>window.searchRequests),beforeNav);
 console.log('PASS desktop: cached navigation produced zero new search requests; initial best',first);
 await page.locator('#menu-toggle').click();await page.locator('[data-toggle="load-menu"]').click();
 const chooser=page.waitForEvent('filechooser');await page.locator('[data-action="load-file"]').click();
 await (await chooser).setFiles({name:'case.pdn',mimeType:'text/plain',buffer:Buffer.from('[Event "Integration"]\n[Result "*"]\n\n1. a3-b4 {note} (1. c3-d4) b6-a5 *')});
 await page.locator('#btn-next').click();await page.locator('.ai-line').first().waitFor({timeout:15000});
 assert(await page.locator('#btn-next').isEnabled());
 const beforeSetup=await page.locator('#movelist .move.active').getAttribute('data-nid');
 await page.locator('#menu-toggle').click();await page.locator('[data-action="setup"]').click();await page.locator('#menu-toggle').click();await page.locator('[data-action="analyze"]').click();
 assert.equal(await page.locator('#movelist .move.active').getAttribute('data-nid'),beforeSetup);
 assert(await page.locator('#btn-next').isEnabled());await page.locator('.ai-line').first().waitFor({timeout:15000});
 assert.equal(await page.locator('#ai-arrow [data-arrow="played"]').count(),1);assert((await page.locator('#ai-arrow [data-arrow="recommended"]').count())<=3);
 assert(await page.evaluate(()=>{const p=[...document.querySelectorAll('#ai-arrow [data-arrow]')];return new Set(p.map(e=>e.getAttribute('data-route'))).size===p.length;}));
 const points=await page.locator('#ai-arrow [data-arrow="played"]').getAttribute('points');await page.locator('#btn-flip').click();assert.notEqual(await page.locator('#ai-arrow [data-arrow="played"]').getAttribute('points'),points);await page.locator('#btn-flip').click();
 await page.locator('[data-tab="notation-panel"]').click();
 assert((await page.locator('#notation-panel').innerText()).includes('note'));
 await page.locator('[data-tab="analysis-panel"]').click();await page.locator('.ai-line').first().waitFor({timeout:15000});
 console.log('PASS UI PDN file import and variation/comment preservation');
 await page.locator('[data-tab="review-panel"]').click();await page.locator('#review-run').click();
 await page.waitForFunction(()=>document.querySelector('#review-progress-label').textContent.includes('Разбор завершён'),{},{timeout:30000});
 assert(await page.locator('#review-panel').isVisible());
 assert.equal(await page.locator('#review-list .review-entry:not([data-quality="bad"]):not([data-quality="excellent"]):not([data-quality="best"]):not([data-quality="book"]):not([data-quality="event"])').count(),0);
 assert.equal(await page.locator('#movelist .move-quality').count(),0);
 const row=page.locator('[data-review-index]').first();
 await row.waitFor();const index=Number(await row.getAttribute('data-review-index'));await row.click();
 assert.equal(await page.locator('.review-entry.active').getAttribute('data-review-group'),String(index));
 assert.equal(await page.locator('.review-entry.active [data-review-examples]').count(),1);
 assert.equal(await page.locator('#ai-arrow [data-arrow="played"]').count(),1);
 assert((await page.locator('#ai-arrow [data-arrow="recommended"]').count())<=1);
 assert.match(await page.locator('.review-entry.active details[data-pv-key$=":best"] summary').textContent(),/(Лучше|Лучший|Комбинация): \d+[.…]/);
 assert.equal(await page.locator('.review-variants').count(),0);
 await page.locator('#btn-next').click();
 const expected=await page.locator('[data-review-group="'+(index+1)+'"]').count();
 assert.equal(await page.locator('.review-entry.active').count(),expected);
 if(expected)assert.equal(await page.locator('.review-entry.active').getAttribute('data-review-group'),String(index+1));
 await page.locator('#btn-prev').click();
 assert.equal(await page.locator('.review-entry.active').getAttribute('data-review-group'),String(index));
 // The collapsed PV expands without mutating notation; only the arrow inserts.
 const summary=page.locator('.review-entry.active details[data-pv-key$=":best"] summary');const beforeTree=await page.locator('#movelist').innerHTML();await summary.click();assert(await page.locator('.review-entry.active details[data-pv-key$=":best"]').getAttribute('open')!==null);assert.equal(await page.locator('#movelist').innerHTML(),beforeTree);
 const link=page.locator('.review-entry.active [data-review-alternative]');
 await link.click();
 const toast=await page.locator('.toast').last().textContent();assert(/Вариант|совпадает|Аналитическое продолжение/.test(toast));
 await page.locator('[data-tab="review-panel"]').click();

 const reviewCount=await page.evaluate(()=>window.reviewRequests);
 await page.locator('#review-run').click();
 await page.waitForFunction(()=>document.querySelector('#review-progress-label').textContent.includes('Разбор завершён'));
 assert.equal(await page.evaluate(()=>window.reviewRequests),reviewCount);
 console.log('PASS separate whole-game review tab, four categories, text-only notation and cached report');
 // Completed PDN main lines into RDG2: two records, one duplicate.
 if(await page.locator('#btn-start').isEnabled())await page.locator('#btn-start').click();await page.locator('#settings-toggle').click();
 const sample='[Event "Мастера A"]\n[White "Иванов"]\n[Black "Петров"]\n[Result "1-0"]\n\n1. a3-b4 {note} (1. c3-d4) b6-a5 1-0\n';
 const second='[Event "Мастера B"]\n[White "Сидоров"]\n[Black "Орлов"]\n[Result "1/2-1/2"]\n\n1. a3-b4 b6-a5 1/2-1/2\n';
 await page.locator('#master-file').setInputFiles({name:'masters.pdn',mimeType:'text/plain',buffer:Buffer.from(sample+second+sample)});
 await page.waitForFunction(()=>document.querySelector('#master-status').textContent.includes('Готово:'),{},{timeout:30000});
 await page.waitForFunction(n=>Number(document.querySelector('#master-count').textContent.replace(/\s/g,''))===n,rdgCount+2);
 assert((await page.locator('#master-status').textContent()).includes('Готово: 2 · дубли 1'));
 if(process.env.MASTER_STRESS){
   const start=Date.now();
   await page.locator('#master-file').setInputFiles(process.env.MASTER_STRESS);
   await page.waitForFunction(()=>document.querySelector('#master-status').textContent.includes('Готово: 10000'),{},{timeout:180000});
   console.log('PASS large 70 MB PDN, 10000 unique games, elapsed ms',Date.now()-start,await page.locator('#master-status').textContent());
 }
 await page.locator('#settings-modal [data-close]').click();
 await page.locator('[data-tab="review-panel"]').click();
 const example=page.locator('[data-review-examples]').first();
 await example.waitFor();await example.click();
 assert(await page.locator('#library-panel').isVisible());await page.locator('[data-library-reset]').waitFor({timeout:300000});
 assert.equal(await page.locator('#library-panel .lib-group').count()<=1,true);
 await page.locator('[data-library-reset]').click();
 if(await page.locator('#btn-start').isEnabled())await page.locator('#btn-start').click();
 await page.locator('[data-library-examples="a3-b4"]').first().waitFor({timeout:45000});
 assert((await page.locator('[data-library-examples="a3-b4"]').first().textContent()).includes('2'));
 await page.locator('[data-library-examples="a3-b4"]').first().click();await page.locator('.lib-examples [data-rdg-game]').first().waitFor();
 assert((await page.locator('.lib-examples [data-rdg-game]').first().textContent()).includes('Иванов')||(await page.locator('.lib-examples [data-rdg-game]').first().textContent()).includes('Сидоров'));
 // Custom replacement dialog: cancel preserves the original tree, confirm loads.
 let nativeDialogs=0;page.on('dialog',d=>{nativeDialogs++;d.accept();});
 const originalTree=await page.locator('#movelist').innerHTML();
 await page.locator('.lib-examples [data-rdg-game]').first().click();await page.locator('#replace-modal').waitFor();
 assert.match(await page.locator('#replace-title').textContent(),/библиотеки/);
 await page.locator('#replace-modal .modal-foot [data-cancel]').click();
 assert.equal(await page.locator('#movelist').innerHTML(),originalTree);
 // Load a master game, then save it to the personal game database.
 await page.locator('.lib-examples [data-rdg-game]').first().click();await page.locator('#replace-accept').click();
 await page.locator('#replace-modal').waitFor({state:'hidden'});await page.locator('[data-tab="gamesdb-panel"]').click();
 await page.locator('#gdb-add').click();await page.locator('#save-f-white').fill('R9 тест');await page.locator('#save-apply').click();
 await page.locator('.gdb-card').first().waitFor();
 await page.locator('.gdb-card').first().click();await page.locator('#replace-modal').waitFor();
 assert.match(await page.locator('#replace-title').textContent(),/базы/);
 await page.locator('#replace-modal .modal-foot [data-cancel]').click();assert.equal(await page.locator('.gdb-card.sel').count(),0);
 // New empty game, even though a card exists: no replacement prompt.
 await page.locator('#btn-new').click();await page.locator('#replace-accept').click();const priorDialogs=nativeDialogs;
 await page.locator('.gdb-card').first().click();await page.locator('.gdb-card.sel').waitFor();
 assert.equal(await page.locator('#replace-modal').isVisible(),false);assert.equal(nativeDialogs,priorDialogs);
 assert.match(await page.locator('#movelist').innerText(),/a3-b4/);
 console.log('PASS custom library/database confirmations, cancellation and empty-game direct loading');
 await page.locator('[data-tab="analysis-panel"]').click();
 console.log('PASS streaming master import, duplicate/result handling and game references');
 assert.equal(await page.locator('#tb-import,#tb-clear4,#tb-status,[data-pref="aiTablebase"]').count(),0);
 await page.locator('#menu-toggle').click();await page.locator('[data-toggle="load-menu"]').click();
 const tbChooser=page.waitForEvent('filechooser');await page.locator('[data-action="load-file"]').click();
 await (await tbChooser).setFiles({name:'endgame.pdn',mimeType:'text/plain',buffer:Buffer.from('[Event "Exact"]\n[SetUp "1"]\n[FEN "W:WK29-30:BK3-4"]\n[Result "*"]\n\n*')});
 await page.waitForFunction(()=>document.querySelector('.ai-meta')?.textContent.includes('точно по базе'));
 assert((await page.locator('.ai-meta').textContent()).includes('0 узл.'));
 console.log('PASS automatically loaded 4-piece web base, exact root without search');
 await page.evaluate(async()=>{await navigator.serviceWorker.ready;});
 await page.waitForFunction(async()=>{const c=await caches.open('checkers-v39-branch-r38');return Boolean(await c.match('./js/vendor/rd-engine.js'))&&Boolean(await c.match('./data/rd-tb-123.gz'))&&Boolean(await c.match('./data/rd-tb-4.gz'));});
 await ctx.setOffline(true);await page.reload();await page.locator('[data-tab="analysis-panel"]').click();await page.locator('#board .square[data-sq="16"]').click();await page.locator('#board .square[data-sq="25"]').click();await page.locator('.ai-line').first().waitFor({timeout:15000});
 assert(await page.locator('.ai-line').count()>0);console.log('PASS offline app + worker + bundled engine');
 assert.deepEqual(errors,[]);
 await ctx.close();
 const mobile=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 const mp=await mobile.newPage();const me=[];mp.on('pageerror',e=>me.push(e.message));
 await mp.goto(url);if(!(await mp.locator('#analysis-panel').isVisible())){
   const ct=mp.locator('[data-tab="analysis-panel"]').first();await ct.click();
 }
 console.log('mobile analysis visible:',await mp.locator('#analysis-panel').isVisible());
 assert(await mp.locator('#analysis-panel').isVisible());await mp.locator('#board .square[data-sq="16"]').click();await mp.locator('#board .square[data-sq="25"]').click();await mp.locator('.ai-line').first().waitFor({timeout:15000});
 assert.deepEqual(me,[]);await mobile.close();
 console.log('PASS mobile viewport: no script errors');
}finally{await browser.close();server.close();}
