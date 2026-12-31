import {chromium} from 'playwright-core';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import assert from 'node:assert/strict';
import {fenToState,nameToIdx,getLegalMoves} from '../js/rules.js';
const root=resolve(process.argv[2]||'android/build/stage/web'),host='https://appassets.androidplatform.net';
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.gz':'application/gzip'};
const browser=await chromium.launch({...(process.env.CHROMIUM?{executablePath:process.env.CHROMIUM}:{}),args:['--no-sandbox','--disable-dev-shm-usage','--no-proxy-server']});
const s=fenToState('w:WK1,5,29:B4,10-11,20,K31'),[legal]=getLegalMoves(s);
const old={version:1,updatedAt:Date.now(),rootState:s,tree:[{move:{...legal,to:nameToIdx('h2'),path:[nameToIdx('b8'),nameToIdx('h2')],captures:[nameToIdx('d6')]},children:[]}],headers:{Result:'*'},cursor:[],tip:[0],mode:'play',botMode:'bw',tab:'notation-panel'};
try{
 const c=await browser.newContext({viewport:{width:390,height:800},isMobile:true,hasTouch:true,serviceWorkers:'block'});
 await c.route('**/*',async r=>{const u=new URL(r.request().url());if(u.origin!==host)return r.abort();try{const p=resolve(root,'.'+u.pathname);assert(p.startsWith(root+'/'));await r.fulfill({status:200,body:await readFile(p),contentType:mime[extname(p)]||'application/octet-stream'});}catch{await r.fulfill({status:404,body:'Not found'});}});
 await c.addInitScript(old=>{
  localStorage.setItem('ru-checkers-analyzer:prefs',JSON.stringify({analysisOn:false,analysisDepth:4,aiTime:350,orientFix:3,autoCapture:false,panels:{notation:true,analysis:true,review:true}}));
  if(!localStorage.getItem('ru-checkers-analyzer:working-session-v1'))localStorage.setItem('ru-checkers-analyzer:working-session-v1',JSON.stringify(old));
  window.nativeReady=0;window.CheckersAndroid={ready(){window.nativeReady++},startupError(e){window.nativeError=e},copy(s){window.copied=s;return true},paste(){return window.copied||''}};
 },old);
 const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.goto(host+'/index.html');await p.waitForFunction(()=>window.nativeReady===1);assert(!await p.evaluate(()=>window.nativeError));
 assert.equal(await p.locator('#mode-title').textContent(),'Игра с ботом');assert.equal(await p.locator('#movelist .move').count(),0);
 const backup=await p.evaluate(async()=>{const {idbGet}=await import('/js/idb.js');return (await idbGet('kv','working-session-r33-original'))?.value});assert.deepEqual(backup.tree,old.tree);
 // Restore a paused white bot, then demand the first actual worker move.
 await p.locator('#bot-pause').tap();await p.waitForFunction(()=>document.querySelector('#movelist .move')?.textContent==='b8:e5:g7',null,{timeout:30000});
 const first=await p.locator('#movelist .move').first().textContent();assert.equal(first,'b8:e5:g7');
 assert.equal(await p.locator('#bot-status').textContent(),'Ваш ход');
 assert.equal(await p.locator('#board .square[data-sq="'+nameToIdx('d6')+'"] .piece').count(),0);
 assert.equal(await p.locator('#board .square[data-sq="'+nameToIdx('f6')+'"] .piece').count(),0);
 assert.equal(await p.locator('#board .square[data-sq="'+nameToIdx('g7')+'"] .piece').count(),1);
 // Switch to White human and rewind; no short landing can be selected.
 await p.locator('#btn-start').click();
 const menu=async(action,sub=null)=>{if(await p.locator('#menu-toggle').getAttribute('aria-expanded')!=='true')await p.locator('#menu-toggle').click();if(sub)await p.locator('[data-toggle="'+sub+'"]').click();await p.locator('[data-action="'+action+'"]').click();};
 await menu('play-wb','play-menu');
 await p.locator('#board .square[data-sq="'+nameToIdx('b8')+'"]').tap();
 await p.locator('#board .square[data-sq="'+nameToIdx('h2')+'"]').tap();
 assert.equal(await p.locator('#movelist .move.active').count(),0);
 await p.locator('#board .square[data-sq="'+nameToIdx('b8')+'"]').tap();
 await p.locator('#board .square[data-sq="'+nameToIdx('e5')+'"]').tap();
 await p.locator('#board .square[data-sq="'+nameToIdx('g7')+'"]').tap();
 await p.waitForFunction(()=>document.querySelector('#movelist .move.active')?.textContent==='b8:e5:g7'||document.querySelectorAll('#movelist .move').length>1,null,{timeout:30000});
 assert.equal(await p.locator('#movelist .move').first().textContent(),'b8:e5:g7');assert.deepEqual(errors,[]);
 console.log('PASS R33 recovery backup, real white bot forced double capture, human illegal landing rejected');
}finally{await browser.close();}
