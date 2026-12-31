import {chromium} from 'playwright-core';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import assert from 'node:assert/strict';
import {nameToIdx} from '../js/rules.js';
const root=resolve(process.argv[2]||'android/build/stage/web'),host='https://appassets.androidplatform.net';
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.gz':'application/gzip'};
const browser=await chromium.launch({...(process.env.CHROMIUM?{executablePath:process.env.CHROMIUM}:{}),args:['--no-sandbox','--disable-dev-shm-usage','--no-proxy-server']});
async function create(pdn){
 const c=await browser.newContext({viewport:{width:390,height:800},isMobile:true,hasTouch:true,serviceWorkers:'block'});
 await c.route('**/*',async r=>{const u=new URL(r.request().url());if(u.origin!==host)return r.abort();try{const p=resolve(root,'.'+u.pathname);assert(p.startsWith(root+'/'));await r.fulfill({status:200,body:await readFile(p),contentType:mime[extname(p)]||'application/octet-stream'});}catch{await r.fulfill({status:404,body:'Not found'});}});
 await c.addInitScript(pdn=>{
  localStorage.setItem('ru-checkers-analyzer:prefs',JSON.stringify({analysisOn:false,analysisDepth:4,aiTime:350,orientFix:3,autoCapture:false,panels:{notation:true,analysis:true,review:true}}));
  window.nativeReady=0;window.copied=pdn;window.botJobs=0;
  const post=Worker.prototype.postMessage;Worker.prototype.postMessage=function(m,...args){if(m.type==='bot')window.botJobs++;return post.call(this,m,...args);};
  window.CheckersAndroid={ready(){window.nativeReady++},startupError(e){window.nativeError=e},copy(s){window.copied=s;return true},paste(){return window.copied||''}};
 },pdn);
 const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.goto(host+'/index.html');await p.waitForFunction(()=>window.nativeReady===1);assert(!await p.evaluate(()=>window.nativeError));
 const menu=async(action,sub=null)=>{if(await p.locator('#menu-toggle').getAttribute('aria-expanded')!=='true')await p.locator('#menu-toggle').click();if(sub)await p.locator('[data-toggle="'+sub+'"]').click();await p.locator('[data-action="'+action+'"]').click();};
 await menu('load-clip','load-menu');await p.waitForFunction(()=>document.querySelectorAll('#movelist .move').length>0);await p.locator('#btn-end').click();
 const save=async()=>{await menu('save-clip','save-menu');assert.equal(await p.locator('#save-f-result').inputValue(),'1/2-1/2');await p.locator('#save-apply').click();await p.waitForFunction(()=>document.querySelector('#save-modal').hidden);assert.match(await p.evaluate(()=>window.copied),/\[Result "1\/2-1\/2"\]/);};
 return {c,p,menu,errors,save};
}
try{
 {
 const pdn='[SetUp "1"]\n[FEN "w:WK30-32:BK4"]\n[Result "*"]\n1. c1-h6 h8-f6 2. h6-f8 f6-h8 3. f8-e7 h8-g7 4. e7-d8 g7-h8 *';
 const {c,p,menu,errors,save}=await create(pdn);
 await menu('play-wb','play-menu');assert.equal(await p.locator('#bot-status').textContent(),'Ваш ход');
 await p.locator('#board .square[data-sq="'+nameToIdx('d8')+'"]').tap();await p.locator('#board .square[data-sq="'+nameToIdx('c7')+'"]').tap();
 await p.waitForFunction(()=>document.querySelector('#bot-status').textContent.includes('большой дороге'));
 assert.equal(await p.locator('#movelist .move').count(),9);assert.equal(await p.evaluate(()=>window.botJobs),0);assert.equal(await p.locator('#bot-pause').isEnabled(),false);
 await p.reload();await p.waitForFunction(()=>window.nativeReady===1);assert.match(await p.locator('#bot-status').textContent(),/большой дороге/);
 await save();assert.deepEqual(errors,[]);await c.close();console.log('PASS fifth strong-side move, bot stopped before reply, reload and PDN draw');
 }
 {
 const pdn='[SetUp "1"]\n[FEN "w:WK29:BK12"]\n[Result "*"]\n1. a1-h8 h6-f8 2. h8-f6 f8-d6 3. f6-d8 d6-b8 4. d8-e7 b8-a7 5. e7-d8 *';
 const {c,p,menu,errors,save}=await create(pdn);
 await menu('play-wb','play-menu');
 await p.waitForFunction(()=>document.querySelector('#bot-status').textContent.includes('соотношения сил'),null,{timeout:30000});
 assert.equal(await p.locator('#movelist .move').count(),10);assert(await p.evaluate(()=>window.botJobs)>0);assert.equal(await p.locator('#bot-pause').isEnabled(),false);
 await save();assert.deepEqual(errors,[]);await c.close();console.log('PASS real bot completes tenth ply and records draw');
 }
}finally{await browser.close();}
