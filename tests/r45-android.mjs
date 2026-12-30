import {chromium} from 'playwright-core';
import {readFile} from 'node:fs/promises';import {resolve,extname} from 'node:path';
import assert from 'node:assert/strict';
const root=resolve(process.argv[2]||'android/build/stage/web'),host='https://appassets.androidplatform.net',mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.png':'image/png'};
const browser=await chromium.launch({...(process.env.CHROMIUM?{executablePath:process.env.CHROMIUM}:{}),args:['--no-sandbox','--disable-dev-shm-usage','--no-proxy-server']});
async function newPage(pdn,prefs={},startRoot=root){
 let servedRoot=startRoot;
 const c=await browser.newContext({viewport:{width:390,height:800},isMobile:true,hasTouch:true,serviceWorkers:'block'});
 await c.route('**/*',async r=>{const u=new URL(r.request().url());if(u.origin!==host)return r.abort();try{const file=resolve(servedRoot,'.'+u.pathname);assert(file.startsWith(servedRoot+'/'));await r.fulfill({status:200,body:await readFile(file),contentType:mime[extname(file)]||'application/octet-stream'});}catch{await r.fulfill({status:404,body:'Not found'});}});
 await c.addInitScript(({pdn,prefs})=>{
  if(!localStorage.getItem('ru-checkers-analyzer:prefs'))localStorage.setItem('ru-checkers-analyzer:prefs',JSON.stringify({analysisOn:false,aiKnowledge:false,analysisDepth:4,aiTime:300,orientFix:3,autoCapture:false,...prefs}));
  window.nativeReady=0;window.reviewCalls=[];window.botReplies=[];window.fixture=pdn;const post=Worker.prototype.postMessage,seen=new WeakSet();
  Worker.prototype.postMessage=function(m,...a){if(m.type==='review')window.reviewCalls.push({ply:m.state.plies,mode:m.opts.reviewMode,time:m.opts.timeMs,resume:m.opts.resumeAnalysis?.depth??null,reuse:!!m.opts.reuseAnalysis});
   if(m.type==='bot'&&!seen.has(this)){seen.add(this);this.addEventListener('message',e=>{if(e.data.result)window.botReplies.push(e.data.result);});}return post.call(this,m,...a);};
  window.CheckersAndroid={ready(){window.nativeReady++},startupError(e){window.nativeError=e},paste(){return window.fixture},copy(){return true}};
 },{pdn,prefs});
 const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));await p.goto(host+'/index.html');await p.waitForFunction(()=>window.nativeReady===1);
 const menu=async(action,sub)=>{await p.locator('#menu-toggle').click();if(sub)await p.locator('[data-toggle="'+sub+'"]').click();await p.locator('[data-action="'+action+'"]').click();};
 const load=async(pdn,expected,replace=false)=>{await p.evaluate(s=>window.fixture=s,pdn);await menu('load-clip','load-menu');if(replace)await p.locator('#replace-accept').click();if(expected)await p.waitForFunction(n=>document.querySelectorAll('#movelist .move').length===n,expected);};
 const tab=async()=>{if(!await p.locator('#review-panel').isVisible())await p.locator('[data-tab="review-panel"]').click();};
 const run=async button=>{await tab();await p.locator('#'+button).click();await p.waitForFunction(()=>document.querySelector('#review-progress-label').textContent==='Разбор завершён'&&!document.querySelector('#review-deep').disabled,{},{timeout:120000});};
 const calls=()=>p.evaluate(()=>window.reviewCalls);
 const rows=()=>p.evaluate(async()=>{const {idbAll}=await import('/js/idb.js');return (await idbAll('kv')).filter(x=>x.key.startsWith('rd042-rules2-r42-position:')||x.key.startsWith('rd042-rules2-r44-grade:')).map(x=>({key:x.key,depth:x.value.raw?.depth??x.value.result?.depth,exact:x.value.raw?.exact??x.value.result?.exact,budget:x.value.budget,level:x.value.level,grade:x.value.grade?.playedSan}));});
 return {c,p,menu,load,tab,run,calls,rows,errors,switchRoot(){servedRoot=root;}};
}
const blank='[SetUp "1"]\n[FEN "w:W21-32:B1-12"]\n[Result "*"]\n*';
const played='[Event "Opening"]\n[Result "*"]\n1. c3-d4 *';
const exact='[SetUp "1"]\n[FEN "w:WK30-32:BK4"]\n[Result "*"]\n1. c1-h6 h8-f6 2. h6-f8 f6-h8 3. f8-e7 h8-g7 4. e7-d8 g7-h8 *';
try{
 if(process.env.R44_ASSETS){
  const a=await newPage(exact,{},resolve(process.env.R44_ASSETS));await a.load(exact,8);await a.run('review-run');assert.equal((await a.calls()).length,9);
  a.switchRoot();await a.p.reload();await a.p.waitForFunction(()=>window.nativeReady===1);await a.run('review-deep');const calls=await a.calls();assert.equal(calls.length,0);assert.equal((await a.rows()).length,18);assert.deepEqual(a.errors,[]);await a.c.close();console.log('PASS R44 -> R45 exact cache: no repeated work');
 }
 for(const enabled of [true,false]){
  const a=await newPage(blank,{analysisOn:false,aiOpeningBook:enabled,analysisDepth:8,aiTime:300});await a.load(blank,0);await a.menu('play-bw','play-menu');
  await a.p.waitForFunction(()=>window.botReplies.length>0,{},{timeout:60000});const r=await a.p.evaluate(()=>window.botReplies[0]);assert.notEqual(r.source,'book');assert(r.nodes>0);assert(r.depth>0);assert(Number.isFinite(r.scoreWhite));if(enabled){assert(r.bookHint);if(r.botBook)await a.p.waitForFunction(()=>document.querySelector('#bot-status').textContent.includes('расчёт, ход из книги'));}else assert.equal(r.bookHint,null);
  assert.deepEqual(a.errors,[]);await a.c.close();console.log('PASS actual bot worker book',enabled?'on, full calculation and hint':'off, full calculation without hint');
 }
 {
  const a=await newPage(played,{analysisOn:true,aiKnowledge:true,analysisDepth:8,aiTime:500});await a.load(played,1);if(!await a.p.locator('#analysis-panel').isVisible())await a.p.locator('[data-tab="analysis-panel"]').click();
  await a.p.waitForFunction(()=>[...document.querySelectorAll('#analysis-body .ai-badge.book')].some(e=>e.textContent.startsWith('Книга ')),{},{timeout:60000});
  const badges=await a.p.locator('#analysis-body .ai-badge.book').allTextContents();assert(badges.some(s=>s.startsWith('Книга ')));assert(!await a.p.evaluate(async()=>{const {idbGet}=await import('/js/idb.js');return !!await idbGet('kv','rdg-library-index-v1')}));assert.deepEqual(a.errors,[]);
  console.log('PASS actual independent analysis displays book data without building RDG positional index');await a.c.close();
 }
 {
  const pdn='[SetUp "1"]\n[FEN "w:WK2:B3,26-27"]\n[Result "*"]\n*';const a=await newPage(pdn);
  await a.load(pdn,0);await a.menu('play-bw','play-menu');await a.p.waitForFunction(()=>window.botReplies.length>0,{},{timeout:60000});
  const r=await a.p.evaluate(()=>window.botReplies[0]);assert.equal(r.source,'tablebase');assert.equal(r.nodes,0);assert.equal(r.lines[0].fact.wdl,0);assert(r.lines[0].fact.verified);await a.p.waitForFunction(()=>document.querySelector('#bot-status').textContent.includes('по базе'));assert.deepEqual(a.errors,[]);
  console.log('PASS tablebase exact outcome still has priority and zero search');await a.c.close();
 }
}finally{await browser.close();}
