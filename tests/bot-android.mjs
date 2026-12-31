import {chromium} from 'playwright-core';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import assert from 'node:assert/strict';
const root=resolve(process.argv[2]||'android/build/stage/web');
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.gz':'application/gzip'};
const csp="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self' blob:; connect-src 'self'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'";
const browser=await chromium.launch({...(process.env.CHROMIUM?{executablePath:process.env.CHROMIUM}:{}),args:['--no-sandbox','--disable-dev-shm-usage','--no-proxy-server']});
try{
 const c=await browser.newContext({viewport:{width:390,height:800},isMobile:true,hasTouch:true,serviceWorkers:'block'});
 await c.route('**/*',async r=>{
  const u=new URL(r.request().url());if(u.origin!=='https://appassets.androidplatform.net')return r.abort();
  try{const path=resolve(root,'.'+u.pathname);assert(path.startsWith(root+'/'));await r.fulfill({status:200,body:await readFile(path),headers:{'content-type':mime[extname(path)]||'application/octet-stream','content-security-policy':csp,'x-content-type-options':'nosniff'}});}catch{await r.fulfill({status:404,body:'Not found'});}
 });
 const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.addInitScript(()=>{
  // Direct replacement now prompts before discarding existing moves. This
  // fixture accepts only direct file/paste/setup replacements, not library/base dialogs.
  setInterval(()=>{const m=document.getElementById('replace-modal'),t=document.getElementById('replace-title')?.textContent||'';if(m&&!m.hidden&&(/из (файла|буфера обмена|текста PDN)/.test(t)||t==='Применить новую позицию?'))document.getElementById('replace-accept')?.click();},30);

  localStorage.setItem('ru-checkers-analyzer:prefs',JSON.stringify({theme:'teal',board:'ocean',analysisOn:true,analysisDepth:4,aiTime:350,aiKnowledge:false,aiOpeningBook:false,orientFix:3,panels:{notation:true,analysis:true,review:true}}));
  window.nativeReady=0;window.botJobs=[];window.liveJobs=0;const orig=Worker.prototype.postMessage;
  Worker.prototype.postMessage=function(m,...args){if(m?.type==='bot')window.botJobs.push(m);if(m?.type==='analyze')window.liveJobs++;return orig.call(this,m,...args);};
  window.CheckersAndroid={ready(){window.nativeReady++},startupError(e){window.nativeError=e},copy(s){window.copied=s;return true;},paste(){return window.copied||'';},
  begin(){window.savedChunks=[];return true;},append(s){window.savedChunks.push(s);return true;},
  finish(){window.savedFile=new TextDecoder().decode(Uint8Array.from(window.savedChunks.flatMap(s=>Array.from(atob(s),c=>c.charCodeAt(0)))));queueMicrotask(()=>window.__checkersSaveFinished('saved'));return true;},abort(){}};
 });
 await p.goto('https://appassets.androidplatform.net/index.html');await p.waitForFunction(()=>window.nativeReady===1);assert(!await p.evaluate(()=>window.nativeError));
 assert.equal(await p.locator('#research-toggle').count(),0);
 const menu=async(action,sub=null)=>{if(await p.locator('#menu-toggle').getAttribute('aria-expanded')!=='true')await p.locator('#menu-toggle').click();if(sub)await p.locator('[data-toggle="'+sub+'"]').click();await p.locator('[data-action="'+action+'"]').click();};
 const count=()=>p.locator('#movelist .move').count();
 const waitCount=n=>p.waitForFunction(n=>document.querySelectorAll('#movelist .move').length>=n,n,{timeout:40000});
 await menu('play-wb','play-menu');assert(await p.locator('#mode-title').textContent()==='Игра с ботом');assert.equal(await count(),0);assert.equal(await p.locator('#bot-status').textContent(),'Ваш ход');
 // white a3-b4 by two taps.
 const sq=await p.evaluate(async()=>{const m=await import('/js/rules.js');return m.getLegalMoves(m.initialState())[0];});
 await p.locator('#board .square[data-sq="'+sq.from+'"]').click();await p.locator('#board .square[data-sq="'+sq.to+'"]').click();await waitCount(2);
 assert.equal(await p.locator('#bot-status').textContent(),'Ваш ход');assert.equal(await p.evaluate(()=>window.botJobs[0].state.turn),'b');
 // R32: rewind, then play directly on the board, without the resume button.
 const active=()=>p.locator('#movelist .move.active').getAttribute('data-nid');
 const formerTip=await active(),firstMove=await p.locator('#movelist .move').first().getAttribute('data-nid');
 await p.locator('#btn-prev').click();
 assert.equal(await p.locator('#board .square.movable').count(),0);assert.match(await p.locator('#bot-status').textContent(),/Ход бота/);
 await p.locator('#btn-prev').click();
 assert.equal(await p.locator('#bot-pause').getAttribute('aria-label'),'Продолжить отсюда');
 const beforeUndo=await count(),jobsBeforeUndo=await p.evaluate(()=>window.botJobs.length);
 await p.waitForTimeout(500);assert.equal(await count(),beforeUndo);assert.equal(await p.evaluate(()=>window.botJobs.length),jobsBeforeUndo);
 await p.locator('#btn-end').click();assert.equal(await active(),formerTip);assert.equal(await p.locator('#bot-pause').getAttribute('aria-label'),'Продолжить');
 assert.equal(await p.locator('#bot-status').textContent(),'Пауза');
 await p.locator('#btn-start').click();assert(await p.locator('#board .square.movable').count()>0,'Human pieces must be movable immediately after rewind');
 assert.equal(await p.locator('#movelist .move.active').count(),0);
 const alternate=await p.evaluate(async(sq)=>{const r=await import('/js/rules.js');return r.getLegalMoves(r.initialState()).find(m=>m.from!==sq.from||m.to!==sq.to);},sq);
 await p.locator('#board .square[data-sq="'+alternate.from+'"]').tap();await p.locator('#board .square[data-sq="'+alternate.to+'"]').tap();await waitCount(4);
 await p.waitForFunction(()=>document.querySelector('#bot-status').textContent==='Ваш ход');
 const newTip=await active();assert.notEqual(newTip,formerTip);
 assert.equal(await p.locator('#movelist .move[data-nid="'+formerTip+'"]').count(),1);
 await p.locator('#btn-start').click();await p.locator('#btn-next').click();
 const newFirst=await active();assert.notEqual(newFirst,firstMove);
 await p.locator('#btn-end').click();assert.equal(await active(),newTip);
 // Replay the same move again; the existing child is reused, not duplicated.
 await p.locator('#btn-start').click();
 await p.locator('#board .square[data-sq="'+alternate.from+'"]').tap();await p.locator('#board .square[data-sq="'+alternate.to+'"]').tap();
 assert.equal(await active(),newFirst);await p.locator('#bot-pause').click();
 assert.equal(await p.locator('#movelist .move[data-nid="'+newFirst+'"]').count(),1);
 await menu('save-clip','save-menu');await p.locator('#save-apply').click();await p.waitForFunction(()=>document.querySelector('#save-modal').hidden);
 const exported=await p.evaluate(async()=>{const {parsePDN}=await import('/js/pdn.js');const p=parsePDN(window.copied);return {branches:p.tree.length,skipped:p.skipped.length,lines:p.tree.map(n=>n.children.length)};});
 assert.equal(exported.branches,2);assert.equal(exported.skipped,0);assert(exported.lines.every(n=>n>=1));
 await p.evaluate(()=>window.copied='');
 await menu('analyze');assert.equal(await p.locator('#mode-title').textContent(),'Анализ партии');assert(await count()>=4);
 console.log('PASS direct human move after rewind, preserve old line, navigate active branch and reuse identical move');
 // Load a recorded game and start at a selected middle move, not the end.
 await menu('load-clip','load-menu'); // clipboard currently empty -> manual paste modal
 await p.locator('#pdn-text').fill('[Event "Test"]\n[Result "*"]\n\n1. a3-b4 b6-a5 2. c3-d4 *');
 await p.locator('#pdn-apply').click();await waitCount(3);
 await p.locator('[data-tab="notation-panel"]').first().click();await p.locator('#movelist .move').first().click();
 const before=await p.evaluate(()=>window.botJobs.length);
 // Black human, selected state black to move, no bot search until human move.
 await menu('play-bw','play-menu');assert.equal(await p.locator('#bot-status').textContent(),'Ваш ход');
 assert.equal(await p.evaluate(()=>window.botJobs.length),before);assert.equal(await count(),3);
 // Switch to both bots from the same node. Confirm the first job is black
 // and starts from ply 1; original three moves remain in the tree.
 await menu('play-bb','play-menu');
 await p.waitForFunction(n=>window.botJobs.length>n,before,{timeout:30000});
 const job=await p.evaluate(n=>window.botJobs[n],before);assert.equal(job.state.plies,1);assert.equal(job.state.turn,'b');
 await p.waitForFunction(n=>window.botJobs.length>=n+2,before,{timeout:40000});
 await p.locator('#bot-pause').click();const paused=await count();await p.waitForTimeout(1200);assert.equal(await count(),paused);
 assert.equal(await p.locator('#bot-pause').getAttribute('aria-label'),'Продолжить');
 await menu('analyze');assert.equal(await p.locator('#mode-title').textContent(),'Анализ партии');assert.equal(await p.locator('#bot-controls').isVisible(),false);
 assert((await p.locator('#movelist').textContent()).includes('c3-d4'));
 assert.equal(await p.locator('[data-tab="review-panel"]').count(),1);
 // Start directly from an unapplied setup with black to move.
 await menu('setup');await p.locator('#btn-setup-initial').click();await p.locator('[data-turn-choice="b"]').click();
 const setupBefore=await p.evaluate(()=>window.botJobs.length);
 await menu('play-wb','play-menu');
 await p.waitForFunction(n=>window.botJobs.length>n,setupBefore,{timeout:40000});
 const setupJob=await p.evaluate(n=>window.botJobs[n],setupBefore);assert.equal(setupJob.state.turn,'b');assert.equal(setupJob.state.plies,1);
 await p.waitForFunction(()=>document.querySelector('#bot-status').textContent==='Ваш ход',{},{timeout:40000});
 assert.equal(await count(),1);
 await p.screenshot({path:'/tmp/r27-game.png'});
 // Resume a real imported unfinished main line, finish the forced win,
 // and exercise both actual export buttons and the PDN importer.
 const load=async text=>{
  await p.evaluate(t=>window.copied=t,text);await menu('load-clip','load-menu');
  await p.waitForFunction(()=>document.querySelector('#mode-title').textContent==='Анализ партии');
 };
 const save=async expected=>{
  await menu('save-clip','save-menu');
  assert.equal(await p.locator('#save-f-result').inputValue(),expected);
  await p.locator('#save-apply').click();await p.waitForFunction(()=>document.querySelector('#save-modal').hidden);
  const clip=await p.evaluate(()=>window.copied);
  await menu('save-file','save-menu');
  assert.equal(await p.locator('#save-f-result').inputValue(),expected);
  await p.locator('#save-apply').click();await p.waitForFunction(()=>document.querySelector('#save-modal').hidden);
  assert.equal(await p.evaluate(()=>window.savedFile),clip);
  const parsed=await p.evaluate(async text=>{const {parsePDN}=await import('/js/pdn.js');const p=parsePDN(text);return {result:p.result,headers:p.headers,skipped:p.skipped};},clip);
  assert.equal(parsed.result,expected);assert.equal(parsed.headers.Result,expected);assert.equal(parsed.skipped.length,0);
  return clip;
 };
 const prefix='[SetUp "1"]\n[FEN "b:W22,29,32:B11,14"]\n';
 const finish=async()=>{await menu('play-bb','play-menu');await p.waitForFunction(()=>document.querySelector('#bot-status').textContent==='Победа белых');};
 await load(prefix+'[Result "*"]\n\n1... c5-d4 *');await p.locator('#btn-end').click();await finish();
 assert.equal(await p.locator('#bot-pause').isEnabled(),false);
 const completedTip=await active();await p.locator('#btn-prev').click();
 assert.equal(await p.locator('#bot-pause').isEnabled(),true);
 assert.equal(await p.locator('#bot-pause').getAttribute('aria-label'),'Продолжить отсюда');
 await p.locator('#btn-end').click();assert.equal(await active(),completedTip);
 const finished=await save('1-0');assert.match(finished,/c3:e5:g7/);assert.match(finished,/1-0\s*$/);
 // A recorded result is never rewritten, even if the bot plays on.
 await load(prefix+'[Result "1/2-1/2"]\n\n1... c5-d4 1/2-1/2');await p.locator('#btn-end').click();await finish();
 assert.equal(await p.locator('.player-result.win').textContent(),'Победа 1-0');
 assert.match(await save('1/2-1/2'),/Игра с ботом: 1-0/);
 // A win on a variation must not finish the original unfinished main line.
 await load(prefix+'[Result "*"]\n\n1... c5-b4 (1... c5-d4) *');
 await p.locator('#movelist .move').filter({hasText:'c5-d4'}).click();await finish();
 const branch=await save('*');assert.match(branch,/Игра с ботом: 1-0/);assert.match(branch,/c5-b4/);

 // Human playing black: rewind to own turn and drag a different move.
 await load('[Result "*"]\n\n1. a3-b4 b6-a5 2. c3-d4 *');
 await p.locator('#btn-end').click();await menu('play-bw','play-menu');
 assert.equal(await p.locator('#bot-status').textContent(),'Ваш ход');
 await p.locator('#btn-prev').click();assert.equal(await p.locator('#board .square.movable').count(),0);
 await p.locator('#btn-prev').click();assert.match(await p.locator('#bot-status').textContent(),/можно изменить/);
 const blackAlt=await p.evaluate(async()=>{const r=await import('/js/rules.js'),s=r.initialState();const n=r.makeMove(s,r.getLegalMoves(s).find(m=>r.moveToString(m)==='a3-b4'));return r.getLegalMoves(n).find(m=>r.moveToString(m)!=='b6-a5');});
 const dragFrom=await p.locator('#board .square[data-sq="'+blackAlt.from+'"]').boundingBox(),dragTo=await p.locator('#board .square[data-sq="'+blackAlt.to+'"]').boundingBox();
 await p.mouse.move(dragFrom.x+dragFrom.width/2,dragFrom.y+dragFrom.height/2);await p.mouse.down();await p.mouse.move(dragTo.x+dragTo.width/2,dragTo.y+dragTo.height/2,{steps:8});await p.mouse.up();
 await p.waitForFunction(()=>document.querySelector('#bot-status').textContent==='Ваш ход',{},{timeout:40000});
 assert(await count()>=5);assert.equal(await p.locator('#movelist .var-block').count(),1);
 // A terminal recorded game can be rewound and a different multi-jump
 // played directly. Intermediate jumps must never start the bot or a branch.
 await load('[SetUp "1"]\n[FEN "W:WK22,29,32:B11,18"]\n[Result "1-0"]\n\n1. c3:e5:g7 1-0');
 await p.locator('#btn-end').click();await menu('play-wb','play-menu');
 await p.locator('#btn-prev').click();assert.match(await p.locator('#bot-status').textContent(),/можно изменить/);
 await p.evaluate(()=>{const k='ru-checkers-analyzer:prefs';localStorage.setItem(k,JSON.stringify({...JSON.parse(localStorage.getItem(k)),autoCapture:false,autoMove:false}));});
 const tapSquare=async name=>{const sq=await p.evaluate(async name=>(await import('/js/rules.js')).nameToIdx(name),name);await p.locator('#board .square[data-sq="'+sq+'"]').tap();};
 const beforeCapture=await count(),beforeCaptureJobs=await p.evaluate(()=>window.botJobs.length);
 await tapSquare('c3');await tapSquare('e5');assert.equal(await count(),beforeCapture);
 await tapSquare('h8');assert.equal(await count(),beforeCapture+1);
 assert.equal(await p.locator('#bot-status').textContent(),'Победа белых');assert.equal(await p.evaluate(()=>window.botJobs.length),beforeCaptureJobs);
 const capturePDN=await save('1-0');assert.match(capturePDN,/c3:e5:g7/);assert.match(capturePDN,/c3:e5:h8/);
 // A variation result must be displayed from its own position, not from the
 // imported original game result.
 assert.match(await p.locator('.player-result.win').textContent(),/1-0/);
 assert.deepEqual(errors,[]);
 console.log('PASS real worker, all three game modes, arbitrary selected position, original line, pause, ordinary review retained');
}catch(e){throw e;}finally{await browser.close();}
