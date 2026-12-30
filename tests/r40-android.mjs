import {chromium} from 'playwright-core';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import assert from 'node:assert/strict';
const root=resolve(process.argv[2]||'android/build/stage/web'),host='https://appassets.androidplatform.net',manifest=JSON.parse(await readFile(root+'/data/rdg-library/manifest.json'));
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.png':'image/png'};
const browser=await chromium.launch({...(process.env.CHROMIUM?{executablePath:process.env.CHROMIUM}:{}),args:['--no-sandbox','--disable-dev-shm-usage','--no-proxy-server']});
const c=await browser.newContext({viewport:{width:390,height:800},isMobile:true,hasTouch:true,serviceWorkers:'block'}),requests=[];
try{
 await c.route('**/*',async r=>{const u=new URL(r.request().url());requests.push(u.pathname);if(u.origin!==host)return r.abort();try{const p=resolve(root,'.'+u.pathname);assert(p.startsWith(root+'/'));await r.fulfill({status:200,body:await readFile(p),contentType:mime[extname(p)]||'application/octet-stream'});}catch{await r.fulfill({status:404,body:'Not found'});}});
 await c.addInitScript(()=>{
  if(!localStorage.getItem('ru-checkers-analyzer:prefs'))localStorage.setItem('ru-checkers-analyzer:prefs',JSON.stringify({analysisOn:true,aiRdgEval:false,aiKnowledge:false,analysisDepth:3,aiTime:300,orientFix:3,autoCapture:false}));
  window.nativeReady=0;window.calls=[];const post=Worker.prototype.postMessage;Worker.prototype.postMessage=function(m,...a){if(['analyze','review','bot'].includes(m.type))window.calls.push([m.type,m.opts?.evalModel]);return post.call(this,m,...a);};
  window.CheckersAndroid={ready(){window.nativeReady++},startupError(e){window.nativeError=e},copy(){return true},paste(){return ''},begin(){return false},abort(){}};
 });
 const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));await p.goto(host+'/index.html');await p.waitForFunction(()=>window.nativeReady===1);
 assert(!requests.some(x=>x.includes('/rdg-source/')));
 const tab=id=>p.locator('[data-tab="'+id+'-panel"]'),cards=p.locator('#archive-list .gdb-card'),count=()=>p.locator('#archive-count').textContent().then(s=>+s.replace(/\s/g,''));
 const rpc=(type,data={})=>p.evaluate(async({type,data})=>(await import('/js/rdg-library-service.js')).rdgRequest(type,data),{type,data});
 const noIndex=async()=>assert.equal(await p.evaluate(async()=>!!(await (await import('/js/idb.js')).idbGet('kv','rdg-library-index-v1'))),false);
 const waitCount=async n=>p.waitForFunction(n=>Number(document.querySelector('#archive-count').textContent.replace(/\s/g,''))===n,n);
 await p.locator('#settings-toggle').click();const cb=p.locator('[data-pref="aiClassicEval"]');assert(!await cb.isChecked());assert.equal(await p.evaluate(()=>JSON.parse(localStorage.getItem('ru-checkers-analyzer:prefs')).aiRdgEval),undefined);await p.locator('#settings-modal [data-close]').click();
 const t=Date.now();await tab('archive').click();await waitCount(manifest.games);assert(await cards.count()<=80);await noIndex();console.log('Archive first open ms',Date.now()-t);
 await p.screenshot({path:'/tmp/r40-archive.png'});
 const sorted=await rpc('archive',{filters:{sort:'year-desc'},offset:0,limit:1});assert.equal(await cards.first().getAttribute('data-archive-game'),sorted.games[0].id);
 // Jump across the complete virtual list, check exact ordinal and retain scroll.
 await p.locator('#archive-list').evaluate(el=>el.scrollTop=56*50000);await p.waitForFunction(()=>parseFloat(document.querySelector('#archive-list .archive-spacer')?.style.height)>56*49000);
 const position=await p.locator('#archive-list').evaluate(el=>el.scrollTop);assert(position>56*49000);await tab('notation').click();await tab('archive').click();assert.equal(await p.locator('#archive-list').evaluate(el=>el.scrollTop),position);
 await p.locator('#archive-search').fill('иванов');const iv=await rpc('archive',{filters:{q:'иванов'}});await waitCount(iv.total);assert(iv.total>100);await p.locator('#archive-search').fill('неизвестнаяфамилияqqqq');await waitCount(0);
 await p.locator('#archive-search').fill('чемпионат');const ch=await rpc('archive',{filters:{q:'чемпионат'}});await waitCount(ch.total);assert(ch.total>1000);await p.locator('#archive-search').fill('');await waitCount(manifest.games);
 await p.locator('#archive-filter').click();await p.locator('#archive-player').fill('иванов');await p.locator('#archive-suggestions button').first().waitFor();await p.locator('#archive-suggestions button').first().click();
 const player=await p.locator('#archive-player').inputValue();assert(player);
 await p.locator('#archive-result').selectOption('win');let win=await rpc('archive',{filters:{player,playerExact:true,result:'win'}});await waitCount(win.total);assert(win.total>0);
 await p.locator('#archive-result').selectOption('loss');let loss=await rpc('archive',{filters:{player,playerExact:true,result:'loss'}});await waitCount(loss.total);assert(loss.total>0);
 await p.locator('#archive-from').fill('1900');await p.locator('#archive-to').fill('2026');const period=await rpc('archive',{filters:{player,playerExact:true,result:'loss',from:'1900',to:'2026'}});await waitCount(period.total);await p.locator('#archive-reset').click();await waitCount(manifest.games);
 await p.locator('#archive-result').selectOption('draw');const draws=await rpc('archive',{filters:{result:'draw'}});await waitCount(draws.total);assert.equal(draws.total,78746);
 await p.locator('#archive-sort').click();await p.locator('#archive-sort-order').selectOption('name-asc');const alph=await rpc('archive',{filters:{result:'draw',sort:'name-asc'}});await p.waitForFunction(id=>document.querySelector('#archive-list [data-archive-game]')?.dataset.archiveGame===id,alph.games[0].id);
 await p.locator('#archive-filter').click();await p.locator('#archive-reset').click();await waitCount(manifest.games);await p.locator('#archive-filter').click();
 const gameId=await cards.first().getAttribute('data-archive-game'),game=await rpc('game',{gameId,ply:0});await cards.first().click();await p.waitForFunction(()=>document.querySelectorAll('#movelist .move').length>0);assert(!await p.locator('#replace-modal').isVisible());assert(await p.locator('#notation-panel').isVisible());await noIndex();
 // Cancel and approve replacement while current game has moves.
 const moves=await p.locator('#movelist .move').count();await tab('archive').click();await cards.nth(1).click();await p.locator('#replace-modal').waitFor();await p.locator('#replace-modal [data-cancel]').last().click();assert.equal(await p.locator('#movelist .move').count(),moves);assert(await p.locator('#archive-panel').isVisible());
 await cards.nth(1).click();await p.locator('#replace-accept').click();await p.locator('#notation-panel').waitFor();await noIndex();
 // Imported PDN is visible immediately and still does not build the position index.
 await p.locator('#settings-toggle').click();const fc=p.waitForEvent('filechooser');await p.locator('#master-import').click();const pdn=game.pdn.replace(/\[White "(?:\\.|[^"\\])*"\]/,'[White "R40 Уникальный тест"]');await (await fc).setFiles({name:'r40.pdn',mimeType:'text/plain',buffer:Buffer.from(pdn)});await p.waitForFunction(()=>document.querySelector('#master-status').textContent.includes('Готово: 1'),{},{timeout:120000});await p.locator('#settings-modal [data-close]').click();
 await tab('archive').click();await p.locator('#archive-search').fill('R40 Уникальный тест');await waitCount(1);assert.match(await cards.first().getAttribute('data-archive-game'),/^i:/);await noIndex();
 // Analysis, review and bot all use selected evaluator, including upgrade default.
 await tab('notation').click();await p.locator('#btn-next').click();await tab('analysis').click();await p.waitForFunction(()=>window.calls.some(x=>x[0]==='analyze'&&x[1]==='rdg'));
 await tab('review').click();await p.locator('#review-run').click();await p.waitForFunction(()=>window.calls.some(x=>x[0]==='review'&&x[1]==='rdg'));await p.locator('#review-pause').click();
 const play=async()=>{await p.locator('#menu-toggle').click();await p.locator('[data-toggle="play-menu"]').click();await p.locator('[data-action="play-bb"]').click();};
 await play();await p.waitForFunction(()=>window.calls.some(x=>x[0]==='bot'&&x[1]==='rdg'));await p.locator('#settings-toggle').click();await cb.check();await p.locator('#settings-modal [data-close]').click();
 await p.locator('#bot-pause').click();await p.waitForFunction(()=>window.calls.some(x=>x[0]==='bot'&&x[1]==='standard'));await p.locator('#menu-toggle').click();await p.locator('[data-action="analyze"]').click();await tab('analysis').click();await p.waitForFunction(()=>window.calls.some(x=>x[0]==='analyze'&&x[1]==='standard'));
 await tab('review').click();await p.locator('#review-run').click();await p.waitForFunction(()=>window.calls.some(x=>x[0]==='review'&&x[1]==='standard'));await p.locator('#review-pause').click();
 await p.locator('#settings-toggle').click();assert(await cb.isChecked());await p.locator('#settings-modal [data-close]').click();await p.reload();await p.waitForFunction(()=>window.nativeReady===1);await tab('archive').click();await waitCount(1);assert.equal(await p.locator('#archive-search').inputValue(),'R40 Уникальный тест');await noIndex();
 await p.locator('#settings-toggle').click();assert(await cb.isChecked());await p.locator('#settings-modal [data-close]').click();
 assert.deepEqual(errors,[]);console.log('PASS full archive, virtual scroll, both outcomes, names/years, sort, loading cancel/confirm, overlay, no position index, evaluator live/review/bot, reload');
}finally{await browser.close();}
