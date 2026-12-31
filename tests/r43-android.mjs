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
 const rows=()=>p.evaluate(async()=>{const {idbAll}=await import('/js/idb.js');return (await idbAll('kv')).filter(x=>x.key.startsWith('rd042-rules2-r42-position:')||x.key.startsWith('rd042-rules2-r43-grade:')).map(x=>({key:x.key,depth:x.value.raw?.depth??x.value.result?.depth,exact:x.value.raw?.exact??x.value.result?.exact,budget:x.value.budget,level:x.value.level,grade:x.value.grade?.playedSan}));});
 return {c,p,menu,load,tab,run,calls,rows,errors,switchRoot(){servedRoot=root;}};
}
const exact='[SetUp "1"]\n[FEN "w:WK30-32:BK4"]\n[Result "*"]\n1. c1-h6 h8-f6 2. h6-f8 f6-h8 3. f8-e7 h8-g7 4. e7-d8 g7-h8 *';
const missed='[SetUp "1"]\n[FEN "w:W12-13,21-22,24,32:B2-6,14,28"]\n[Result "*"]\n1. a3-b4 *';
const multi='[SetUp "1"]\n[FEN "b:W12-13,18,21-24,27,31-32:B1,3,5-6,9,11,14-15,20"]\n[Result "*"]\n1... c5-b4 2. a3:c5 f8-g7 3. h6:f8 f6-g5 4. d4:f6 g5:e7 5. f8:d6 c7:e5 6. a5:c7 b8:d6:b4:d2:f4:h2 *';
try{
 if(process.env.R42_ASSETS){
  const a=await newPage(exact,{},resolve(process.env.R42_ASSETS));await a.load(exact,8);await a.run('review-run');assert.equal((await a.calls()).length,9);
  a.switchRoot();await a.p.reload();await a.p.waitForFunction(()=>window.nativeReady===1);await a.run('review-deep');const c=await a.calls();assert.equal(c.length,9);assert(c.every(x=>x.reuse),JSON.stringify(c));assert.equal((await a.rows()).length,18);
  await a.run('review-deep');assert.equal((await a.calls()).length,9);assert.deepEqual(a.errors,[]);console.log('PASS R42 -> R43 upgrade: 9 exact rows re-annotated using cached raw, no numeric calculation; subsequent deep skips');await a.c.close();
 }
 {
  const a=await newPage(missed,{analysisDepth:12,aiTime:500});await a.load(missed,1);await a.run('review-deep');
  const row=a.p.locator('[data-review-group="0"]');await row.waitFor();assert.match(await row.innerText(),/Упущенная комбинация: c3-b4/);const button=row.locator('[data-review-best-tactic], [data-review-missed-tactic], [data-review-alternative]').last();
  // The certificate is either folded separately or is a prefix of the actual best line.
  await button.click();await a.p.waitForFunction(()=>document.querySelectorAll('#movelist .move').length>1);assert.deepEqual(a.errors,[]);
  console.log('PASS physical review UI model: missed combination displayed; continuation inserted into notation');await a.c.close();
 }
 {
  const a=await newPage(multi,{analysisDepth:12,aiTime:500});await a.load(multi,11);await a.run('review-deep');
  const text=await a.p.locator('#review-list').innerText();assert.match(text,/Последовательные жертвы в едином замысле/);
  const cache=await a.p.evaluate(async()=>{const {idbAll}=await import('/js/idb.js');return (await idbAll('kv')).filter(x=>x.key.startsWith('rd042-rules2-r43-grade:')).map(x=>({san:x.value.grade?.playedSan,cert:x.value.grade?.combo43?.played}));});
  for(const m of ['f8-g7','f6-g5'])assert.equal(cache.find(x=>x.san===m).cert.ok,false);
  assert.equal(cache.find(x=>x.san==='c5-b4').cert.ok,true);assert.deepEqual(a.errors,[]);console.log('PASS multi-offer episode displayed once; both later sacrifices suppressed');await a.c.close();
 }
}finally{await browser.close();}
