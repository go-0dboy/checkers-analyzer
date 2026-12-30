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
 const rows=()=>p.evaluate(async()=>{const {idbAll}=await import('/js/idb.js');return (await idbAll('kv')).filter(x=>x.key.startsWith('rd042-rules2-r42-')).map(x=>({key:x.key,depth:x.value.raw?.depth??x.value.result?.depth,exact:x.value.raw?.exact??x.value.result?.exact,budget:x.value.budget,level:x.value.level,grade:x.value.grade?.playedSan}));});
 return {c,p,menu,load,tab,run,calls,rows,errors,switchRoot(){servedRoot=root;}};
}
const exact='[SetUp "1"]\n[FEN "w:WK30-32:BK4"]\n[Result "*"]\n1. c1-h6 h8-f6 2. h6-f8 f6-h8 3. f8-e7 h8-g7 4. e7-d8 g7-h8 *';
const opening='[Event "Audit"]\n[Result "*"]\n1. c3-b4 f6-g5 2. b2-c3 g5-h4 3. b4-a5 g7-f6 4. c3-d4 f6-g5 *';
try{
 if(process.env.R41_ASSETS){
  const a=await newPage(exact,{},resolve(process.env.R41_ASSETS));await a.load(exact,8);await a.run('review-run');assert.equal((await a.calls()).length,9);
  a.switchRoot();await a.p.reload();await a.p.waitForFunction(()=>window.nativeReady===1);await a.run('review-deep');assert.equal((await a.calls()).length,0);
  assert.equal((await a.rows()).length,18);assert.deepEqual(a.errors,[]);await a.c.close();console.log('PASS upgrade R41 exact quick report to R42, no repeated worker jobs, migrated 18 shared records');
 }
 {
  const a=await newPage(exact);await a.load(exact,8);await a.run('review-run');const q=await a.calls(),r=await a.rows();assert.equal(q.length,9);assert(r.filter(x=>x.key.includes('-position:')).every(x=>x.exact));assert.equal(r.length,18);
  await a.run('review-deep');await a.run('review-detail');assert.equal((await a.calls()).length,9);
  await a.p.reload();await a.p.waitForFunction(()=>window.nativeReady===1);await a.run('review-deep');assert.equal((await a.calls()).length,0);
  assert.deepEqual(a.errors,[]);console.log('PASS exact four-piece review quick -> deep -> detailed -> reload; 9 original, zero repeated jobs');await a.c.close();
 }
 {
  const a=await newPage(opening);await a.load(opening,8);await a.run('review-run');const n=(await a.calls()).length;
  await a.run('review-deep');console.log('opening deep after quick done');const follow=(await a.calls()).slice(n);assert(follow.every(x=>x.reuse||x.resume!==null),JSON.stringify(follow));assert(follow.every(x=>x.reuse),JSON.stringify(follow));
  const after=(await a.calls()).length;await a.run('review-detail');assert.equal((await a.calls()).length,after);
  // Increase depth; completed root round is passed to worker. No depth-1 rerun.
  await a.p.evaluate(()=>{const k='ru-checkers-analyzer:prefs',p=JSON.parse(localStorage.getItem(k));p.analysisDepth=7;localStorage.setItem(k,JSON.stringify(p));document.dispatchEvent(new CustomEvent('app:settings'));});
  await a.run('review-deep');console.log('opening higher depth done');const deeper=(await a.calls()).slice(after);assert(deeper.some(x=>x.resume===4));assert(deeper.every(x=>x.reuse||x.resume!==null),JSON.stringify(deeper));
  const before=(await a.calls()).length;await a.load('[Event "Another"]\n[Result "*"]\n1. a3-b4 b6-a5 *',2,true);
  // Import a different actual move, but root calculation is shared. Lower ceiling
  // is satisfied by previous result, grade for a3-b4 is computed independently.
  await a.p.evaluate(()=>{const k='ru-checkers-analyzer:prefs',p=JSON.parse(localStorage.getItem(k));p.analysisDepth=4;localStorage.setItem(k,JSON.stringify(p));document.dispatchEvent(new CustomEvent('app:settings'));});
  await a.run('review-run');console.log('another game done');const changed=(await a.calls()).slice(before);assert(changed.some(x=>x.ply===0&&x.reuse),JSON.stringify(changed));assert((await a.rows()).some(x=>x.grade==='a3-b4'));
  assert.deepEqual(a.errors,[]);console.log('PASS depth ceiling reuse, deeper continuation from complete depth, different played move reuses raw position');await a.c.close();
 }
 {
  const a=await newPage(opening,{analysisDepth:20,aiTime:300});await a.load(opening,8);await a.tab();await a.p.locator('#review-run').click();
  await a.p.waitForFunction(()=>document.querySelector('#review-progress').value>=1&&!document.querySelector('#review-pause').disabled,{},{timeout:60000});await a.p.locator('#review-pause').click();
  const saved=(await a.rows()).filter(x=>x.key.includes('-grade:'));assert(saved.length>0&&saved.length<9);
  await a.p.reload();await a.p.waitForFunction(()=>window.nativeReady===1);await a.run('review-run');const calls=await a.calls();assert(calls.every(x=>x.ply>0||x.resume!==null||x.reuse),JSON.stringify(calls));assert.equal((await a.rows()).filter(x=>x.key.includes('-grade:')).length,9);
  assert.deepEqual(a.errors,[]);console.log('PASS partial review persists',saved.length,'grades and resumes after reload, without fresh root search');await a.c.close();
 }
 {
  const pdn='[SetUp "1"]\n[FEN "w:WK2:B3,26-27"]\n[Result "*"]\n*';const a=await newPage(pdn);
  await a.load(pdn,0);await a.p.waitForTimeout(200);
  await a.menu('play-bw','play-menu');await a.p.waitForFunction(()=>window.botReplies.length>0,{},{timeout:30000});
  const r=await a.p.evaluate(()=>window.botReplies[0]);assert.equal(r.source,'tablebase');assert.equal(r.nodes,0);assert(r.lines[0].fact.verified);assert.equal(r.lines[0].fact.wdl,0);
  await a.p.waitForFunction(()=>document.querySelector('#bot-status').textContent.includes('по базе'));assert.deepEqual(a.errors,[]);
  console.log('PASS actual Android bot worker: 3 black vs white king, confirmed draw, zero search nodes, status indicates tablebase');await a.c.close();
 }
}finally{await browser.close();}
