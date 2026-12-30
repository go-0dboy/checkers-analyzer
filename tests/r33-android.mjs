import {chromium} from 'playwright-core';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import assert from 'node:assert/strict';
import {encodePersonal,decodePersonal,snapshotGame} from '../js/rdg/personal.js';
import {GameHistory} from '../js/history.js';
import {parsePDN} from '../js/pdn.js';
const root=resolve(process.argv[2]||'android/build/stage/web'),host='https://appassets.androidplatform.net';
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.gz':'application/gzip'};
const browser=await chromium.launch({...(process.env.CHROMIUM?{executablePath:process.env.CHROMIUM}:{}),args:['--no-sandbox','--disable-dev-shm-usage','--no-proxy-server']});
async function create(native=true,stub=false){
 const c=await browser.newContext({viewport:{width:390,height:800},isMobile:true,hasTouch:true,serviceWorkers:'block'});
 await c.route('**/*',async r=>{const u=new URL(r.request().url());if(u.origin!==host)return r.abort();try{const p=resolve(root,'.'+u.pathname);assert(p.startsWith(root+'/'));await r.fulfill({status:200,body:await readFile(p),contentType:mime[extname(p)]||'application/octet-stream'});}catch{await r.fulfill({status:404,body:'Not found'});}});
 await c.addInitScript(({native,stub})=>{
  localStorage.setItem('ru-checkers-analyzer:prefs',JSON.stringify({analysisOn:false,aiKnowledge:false,orientFix:3,gdbAutosave:true,autoMove:false,autoCapture:false,panels:{players:true,notation:true,library:true,openings:true,gamesdb:true,analysis:true,review:true}}));
  window.confirm=()=>true;window.writes=[];window.showSaveFilePicker=async()=>({queryPermission:async()=>'granted',createWritable:async()=>({write:async s=>window.writes.push(Array.from(s)),close:async()=>{}})});
  window.copied='';window.nativeReady=0;if(native)window.CheckersAndroid={ready(){window.nativeReady++},startupError(e){window.nativeError=e},copy(s){window.copied=s;return true},paste(){return window.copied;}};
  if(stub){window.reviewJobs=[];window.Worker=class{postMessage(m){if(m.type==='review')window.reviewJobs.push(m);if(m.type==='cancel')queueMicrotask(()=>this.onmessage?.({data:{type:'cancelAck',cancelId:m.cancelId}}));}terminate(){}};const t=window.setTimeout;window.setTimeout=(fn,ms,...args)=>t(fn,ms>15000&&ms<=40000?250:ms,...args);}
 },{native,stub});
 const p=await c.newPage();const errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.goto(host+'/index.html');await p.waitForFunction(()=>window.__checkersBootReady===true);
 const menu=async(action,sub=null)=>{if(await p.locator('#menu-toggle').getAttribute('aria-expanded')!=='true')await p.locator('#menu-toggle').click();if(sub)await p.locator('[data-toggle="'+sub+'"]').click();await p.locator('[data-action="'+action+'"]').click();};
 const tab=async(id)=>p.locator('[data-tab="'+id+'"]').click();
 const load=async(pdn,accept=true)=>{const had=await p.locator('#movelist .move').count();await p.evaluate(s=>window.copied=s,pdn);await menu('load-clip','load-menu');if(had){await p.locator('#replace-modal').waitFor();await p.locator(accept?'#replace-accept':'#replace-modal .modal-foot [data-cancel]').click();await p.locator('#replace-modal').waitFor({state:'hidden'});}if(accept)await p.waitForFunction(()=>document.querySelectorAll('#movelist .move').length>0);};
 return {c,p,menu,tab,load,errors};
}
try{
 {
  const {c,p,tab,errors}=await create(false);
  await tab('gamesdb-panel');await p.waitForFunction(()=>document.querySelector('#gdb-base option'));
  await p.locator('#gdb-save-db').click();await p.waitForFunction(()=>window.writes.length===1);
  await p.locator('#gdb-new-db').click();await p.locator('#gdb-dialog [data-gdb-choice=yes]').click();await p.waitForFunction(()=>document.querySelector('#gdb-db-name').textContent==='Новая база данных');
  await p.waitForTimeout(800);assert.deepEqual((await p.evaluate(()=>window.writes)).map(x=>decodePersonal(Uint8Array.from(x)).name),['Моя база данных']);assert.deepEqual(errors,[]);
  console.log('PASS old external file not overwritten on New Database');await c.close();
 }
 {
  const {c,p,tab,errors}=await create(true);
  await tab('gamesdb-panel');await p.waitForFunction(()=>document.querySelector('#gdb-base option'));
  assert.equal(await p.locator('#gdb-autosave-setting').isVisible(),false);
  const parsed=parsePDN('[Result "1-0"]\n1. a3-b4 1-0',{strict:true}),history=new GameHistory();history.loadFromTree(parsed.rootState,parsed.tree);const original={name:'Keep',bases:[{id:1,name:'Saved',games:[{id:1,...snapshotGame(parsed.headers,history)}]}]};
  const file=async(name,data)=>{const [fc]=await Promise.all([p.waitForEvent('filechooser'),p.locator('#gdb-open-db').click()]);await fc.setFiles({name,mimeType:'application/octet-stream',buffer:Buffer.from(data)});};
  await file('test.rdp',encodePersonal(original));await p.waitForFunction(()=>document.querySelectorAll('#gdb-list .gdb-card').length===1);
  await file('not-db.rdp','{}');await p.waitForFunction(()=>document.querySelector('#toast')?.textContent.includes('Требуется файл'));
  assert.equal(await p.locator('#gdb-db-name').textContent(),'Keep');assert.equal(await p.locator('#gdb-list .gdb-card').count(),1);
  assert.equal(await p.evaluate(async()=>{const {idbGet}=await import('/js/idb.js');return (await import('/js/rdg/personal.js')).decodePersonal((await idbGet('kv','gamesdb-rdp-v1')).value).name;}),'Keep');
  console.log('PASS malformed database preserves old working data');assert.deepEqual(errors,[]);await c.close();
 }
 {
  const {c,p,menu,load,errors}=await create(true);
  const text='[White "Test"]\n[Result "1-0"]\n\n1. a3-b4 (1. c3-d4) b6-a5 1-0';
  await load(text);await p.locator('#btn-end').click();
  await load('[Result "*"]\n1. c3-d4 *',false);assert.equal(await p.locator('#movelist .move').count(),3);
  await p.reload();await p.waitForFunction(()=>window.nativeReady===1);
  assert.equal(await p.locator('#movelist .move').count(),3);assert.equal(await p.locator('#movelist .move.active').textContent(),'b6-a5');
  await menu('play-wb','play-menu');assert.equal(await p.locator('#bot-status').textContent(),'Ваш ход');
  await p.reload();await p.waitForFunction(()=>window.nativeReady===1);
  assert.equal(await p.locator('#mode-title').textContent(),'Игра с ботом');assert.equal(await p.locator('#bot-status').textContent(),'Пауза');assert.equal(await p.locator('#movelist .move').count(),3);
  await menu('setup');await p.locator('#btn-setup-initial').click();await p.locator('#btn-setup-apply').click();
  await p.locator('#replace-modal').waitFor();await p.locator('#replace-accept').click();await p.waitForFunction(()=>document.querySelector('#mode-title').textContent==='Анализ партии');
  await menu('save-clip','save-menu');assert.equal(await p.locator('#save-f-result').inputValue(),'*');assert.equal(await p.locator('#movelist .move').count(),0);assert.deepEqual(errors,[]);
  console.log('PASS replacement cancel, persistent branches/cursor, restored bot paused, clean result after setup');await c.close();
 }
 {
  const {c,p,load,tab,errors}=await create(true,true);
  await load('[Result "*"]\n1. a3-b4 b6-a5 *');await tab('review-panel');await p.locator('#review-run').click();
  await p.waitForFunction(()=>document.querySelector('#review-progress-label').textContent.includes('Разбор прерван'),{},{timeout:10000});
  assert.equal(await p.evaluate(()=>window.reviewJobs.length),2);assert(await p.locator('#review-run').isEnabled());assert.deepEqual(errors,[]);
  console.log('PASS silent worker retried once then controlled review failure (accelerated watchdog timer)');await c.close();
 }
 {
  const {c,p,errors}=await create(true);
  const r=await p.evaluate(async()=>{
    const I=await import('/js/idb.js'),L=await import('/js/library.js'),S=await import('/js/rdg-library-service.js'),R=await import('/js/rules.js');
    const fen=R.stateToFEN(R.initialState()),before=await L.getLibraryStats(fen),n=await S.rdgRequest('count');
    await I.idbPut('libraryGames',{id:1,white:'Legacy',black:'B',result:'1-0',plies:[{fen,m:'a3-b4'}]});
    await I.idbPut('masterGames',{id:'old-master',pdn:'1. a3-b4 1-0'});
    const after=await S.rdgRequest('query',{fen,passive:true});return {before,after,n,afterCount:await S.rdgRequest('count')};
  });
  assert.deepEqual(r.before,r.after);assert.equal(r.n,r.afterCount);assert.deepEqual(errors,[]);console.log('PASS legacy library excluded from RDG index and count');await c.close();
 }
}finally{await browser.close();}
