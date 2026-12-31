import {chromium} from 'playwright-core';
import {readFile} from 'node:fs/promises';import {resolve,extname} from 'node:path';
import assert from 'node:assert/strict';
import {createState,stateToFEN,nameToIdx} from '../js/rules.js';
const root=resolve(process.argv[2]||'android/build/stage/web'),host='https://appassets.androidplatform.net',mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.png':'image/png'};
const browser=await chromium.launch({...(process.env.CHROMIUM?{executablePath:process.env.CHROMIUM}:{}),args:['--no-sandbox','--disable-dev-shm-usage','--no-proxy-server']});
const forced='w:W22:B4,11,18',branch='w:WK22,29,32:B11,18',prev='b:W22:B14';
const board=Array(64).fill(null);for(const [sq,v] of [['f6','b'],['e5','w'],['c3','w'],['a1','w']])board[nameToIdx(sq)]=v;
const forcedBlack=stateToFEN(createState(board,'b'));
async function context({fen=null,auto=true,delay=200,width=390}={}){
 const c=await browser.newContext({viewport:{width,height:800},deviceScaleFactor:2.4,isMobile:true,hasTouch:true,serviceWorkers:'block'});
 await c.route('**/*',async r=>{const u=new URL(r.request().url());if(u.origin!==host)return r.abort();try{const f=resolve(root,'.'+u.pathname);assert(f.startsWith(root+'/'));await r.fulfill({body:await readFile(f),contentType:mime[extname(f)]||'application/octet-stream'});}catch{await r.fulfill({status:404});}});
 await c.addInitScript(({fen,auto,delay})=>{
  localStorage.setItem('ru-checkers-analyzer:prefs',JSON.stringify({analysisOn:false,orientFix:3,autoCapture:auto,autoMove:false,autoDelay:delay,analysisDepth:4,aiTime:250,aiOpeningBook:false,aiKnowledge:false}));
  window.readyCount=0;window.fixture=fen?'[SetUp "1"]\n[FEN "'+fen+'"]\n[Result "*"]\n*':'';
  window.CheckersAndroid={ready(){window.readyCount++},startupError(e){window.nativeError=e},paste(){return window.fixture},copy(){return true}};
 },{fen,auto,delay});
 const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.goto(host+'/index.html');await p.waitForFunction(()=>window.readyCount===1);assert(!await p.evaluate(()=>window.nativeError));
 const menu=async(action,sub)=>{if(await p.locator('#menu-toggle').getAttribute('aria-expanded')!=='true')await p.locator('#menu-toggle').tap();if(sub)await p.locator('[data-toggle="'+sub+'"]').tap();await p.locator('[data-action="'+action+'"]').tap();};
 if(fen){await menu('load-clip','load-menu');await p.waitForFunction(()=>!document.querySelector('#btn-new').disabled);}
 const play=kind=>menu('play-'+kind,'play-menu');
 const count=()=>p.locator('#movelist .move').count();
 const move=async(s,timeout=8000)=>p.waitForFunction(s=>[...document.querySelectorAll('#movelist .move')].some(e=>e.textContent===s),s,{timeout});
 const sq=name=>p.locator('#board .square[aria-label="'+name+'"]');
 const close=async()=>{assert.deepEqual(errors,[]);await c.close();};
 return {c,p,menu,play,count,move,sq,close};
}
try{
 {
  const a=await context({fen:forced});await a.play('wb');await a.move('c3:e5:g7',process.env.BASELINE?2000:8000);assert.equal((await a.p.locator('#movelist .move').first().textContent()),'c3:e5:g7');await a.close();console.log('PASS auto-start unique full route on human white turn');
 }
 {
  const a=await context({fen:forcedBlack});await a.play('bw');await a.move('f6:d4:b2');await a.close();console.log('PASS auto-start unique route for human black, flipped board');
 }
 {
  const a=await context({fen:prev});await a.play('wb');await a.p.waitForFunction(()=>document.querySelectorAll('#movelist .move').length===2,{},{timeout:12000});
  assert.match(await a.p.locator('#movelist .move').last().textContent(),/^c3:[ae]5$/);await a.close();console.log('PASS bot move triggers human compulsory capture');
 }
 {
  const a=await context({fen:branch});await a.play('wb');await a.sq('e5').locator('.piece.white.king').waitFor({timeout:5000});await a.p.waitForTimeout(650);
  assert.equal(await a.count(),0);assert(await a.sq('g7').evaluate(e=>e.classList.contains('hint-capture')));assert(await a.sq('h8').evaluate(e=>e.classList.contains('hint-capture')));
  await a.sq('h8').tap();await a.move('c3:e5:h8');await a.close();console.log('PASS autoboy stops at first real branch; human chooses landing');
 }
 {
  const a=await context({fen:'w:WK22:B18'});await a.play('wb');await a.p.waitForTimeout(650);assert.equal(await a.count(),0);assert(await a.sq('c3').locator('.piece.white.king').count());await a.close();console.log('PASS multiple first landings require choice');
 }
 {
  const a=await context({fen:forced,auto:false});await a.play('wb');await a.p.waitForTimeout(650);assert.equal(await a.count(),0);await a.sq('c3').tap();await a.sq('e5').tap();await a.p.waitForTimeout(550);assert.equal(await a.count(),0);await a.sq('g7').tap();await a.move('c3:e5:g7');await a.close();console.log('PASS disabled autoboy preserves manual route');
 }
 {
  const a=await context({fen:forced,delay:700});await a.play('wb');await a.p.locator('#bot-pause').tap();await a.p.waitForTimeout(950);assert.equal(await a.count(),0);await a.p.locator('#bot-pause').tap();await a.move('c3:e5:g7');await a.close();console.log('PASS pause cancels scheduled autocapture, resume restarts');
 }
 for(const width of [320,360,390,430]){
  const a=await context({width});const {p,c,sq}=a;
  const center=async n=>{const r=await sq(n).boundingBox();return {x:r.x+r.width/2,y:r.y+r.height/2};};
  const start=await center('c3'),end=await center('d4'),client=await c.newCDPSession(p);
  // Cancellation before a meaningful direction must never make a move.
  await client.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[start]});
  await client.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:start.x+(end.x-start.x)*.12,y:start.y+(end.y-start.y)*.12}]});
  await client.send('Input.dispatchTouchEvent',{type:'touchCancel',touchPoints:[]});assert.equal(await a.count(),0);
  await client.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[start]});
  // Movement crosses half a cell diagonally, but finger hasn't reached
  // the next cell or lifted. R49 must commit before Android's touchend.
  const mid={x:start.x+(end.x-start.x)*.42,y:start.y+(end.y-start.y)*.42};
  await client.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[mid]});await a.move('c3-d4',2000);
  assert(await sq('d4').locator('.piece.white').count());
  await client.send('Input.dispatchTouchEvent',{type:'touchCancel',touchPoints:[]});assert.equal(await a.count(),1);
  // A slower mouse drag still waits for release (both old and new interface).
  const b=await center('d6'),d=await center('c5');await p.mouse.move(b.x,b.y);await p.mouse.down();await p.mouse.move(d.x,d.y,{steps:6});assert.equal(await a.count(),1);await p.mouse.up();await a.move('d6-c5');
  await client.detach();await a.close();console.log('PASS early swipe before release, later touchcancel and mouse release at width',width);
 }
}finally{await browser.close();}
