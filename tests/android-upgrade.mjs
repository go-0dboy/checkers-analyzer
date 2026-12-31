// Upgrade persisted state on the exact APK origin; no account or network.
// Exercise both the version-4 (R3) and version-5 (R4) schema.
import {chromium} from 'playwright-core';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import assert from 'node:assert/strict';
const root=resolve('android/build/stage/web');
const browser=await chromium.launch({args:['--no-sandbox','--disable-dev-shm-usage','--no-proxy-server']});
const host='https://appassets.androidplatform.net';
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.png':'image/png'};
try{
 for(const oldVersion of [4,5]){
  const ctx=await browser.newContext({viewport:{width:360,height:740},isMobile:true,hasTouch:true,serviceWorkers:'block'});
  const seen=[],errors=[];
  await ctx.route('**/*',async r=>{
   const u=new URL(r.request().url());if(u.origin!==host)return r.abort();
   seen.push(u.pathname);
   if(u.pathname==='/fixture')return r.fulfill({contentType:'text/html',body:'<html><body>R'+(oldVersion-1)+'</body></html>'});
   try{const f=resolve(root,'.'+u.pathname);assert(f.startsWith(root+'/'));await r.fulfill({status:200,body:await readFile(f),contentType:mime[extname(f)]||'application/octet-stream'});}
   catch{await r.fulfill({status:404,body:'Not found'});}
  });
  const page=await ctx.newPage();page.on('pageerror',e=>errors.push(e.message));
  await page.goto(host+'/fixture');
  await page.evaluate(async v=>{
   localStorage.setItem('ru-checkers-analyzer:prefs',JSON.stringify({analysisOn:true,aiTime:1500,analysisDepth:12,aiLines:5,aiKnowledge:true,theme:'forest',orientFix:3,flipped:true}));
   const db=await new Promise((resolve,reject)=>{
    const q=indexedDB.open('checkers-analyzer',v);
    q.onupgradeneeded=()=>{
     const d=q.result;
     d.createObjectStore('libraryGames',{keyPath:'id',autoIncrement:true});
     d.createObjectStore('openings',{keyPath:'id',autoIncrement:true});
     d.createObjectStore('kv',{keyPath:'key'});
     if(v===5){
      d.createObjectStore('masterGames',{keyPath:'id'});
      const p=d.createObjectStore('masterPositions',{keyPath:['fen','gameId','ply']});p.createIndex('fen','fen');p.createIndex('fenMove',['fen','move']);
      d.createObjectStore('masterStats',{keyPath:['fen','move']}).createIndex('fen','fen');
     }
    };q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error);
   });
   const stores=['libraryGames','openings','kv',...(v===5?['masterGames','masterPositions','masterStats']:[])];
   await new Promise((resolve,reject)=>{
    const tx=db.transaction(stores,'readwrite');
    tx.objectStore('libraryGames').put({id:901,white:'Existing user',black:'Opponent',result:'1-0',plies:[{fen:'w:W21-32:B1-12',m:'a3-b4'}]});
    tx.objectStore('openings').put({id:42,name:'Saved opening',lines:[['a3-b4']]});
    tx.objectStore('kv').put({key:'gamesdb',value:{name:'Saved DB',bases:[{id:1,name:'User',games:[]}]}});
    tx.objectStore('kv').put({key:'saved-review',value:{rows:[{score:123}]}});
    if(v===5){tx.objectStore('masterGames').put({id:'user-master',white:'Saved master',pdn:'1. a3-b4 *'});}
    tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);
   });db.close();
  },oldVersion);
  await page.addInitScript(()=>{
   window.nativeReady=0;window.nativeFailure=null;
   window.CheckersAndroid={ready(){window.nativeReady++},startupError(e){window.nativeFailure=e},isFullscreen(){return false},setFullscreen(){}};
  });
  await page.goto(host+'/index.html');
  await page.waitForFunction(()=>window.nativeReady===1,{},{timeout:15000});
  assert.equal(await page.evaluate(()=>window.nativeFailure),null);
  // No startup engine worker nor full library load.
  assert(!seen.some(p=>p.includes('rd-tb-4.pack')||p.includes('/data/library-')));
  const migrated=await page.evaluate(async()=>{
   const {idb,idbGet,idbCount}=await import('/js/idb.js');const d=await idb();
   return {version:d.version,game:await idbGet('libraryGames',901),size:await idbCount('libraryGames'),opening:await idbGet('openings',42),gdb:await idbGet('kv','gamesdb'),review:await idbGet('kv','saved-review'),master:await idbGet('masterGames','user-master'),prefs:JSON.parse(localStorage.getItem('ru-checkers-analyzer:prefs'))};
  });
  assert.equal(migrated.version,6);assert.equal(migrated.game.white,'Existing user');assert.equal(migrated.size,1);
  assert.equal(migrated.opening.name,'Saved opening');assert.equal(migrated.gdb.value.name,'Saved DB');
  assert.equal(migrated.review.value.rows[0].score,123);assert.equal(migrated.prefs.aiTime,1500);
  assert.equal(migrated.prefs.theme,'forest');assert.equal(migrated.prefs.flipped,true);
  if(oldVersion===5)assert.equal(migrated.master.white,'Saved master');
  await page.locator('#settings-toggle').click();
  await page.waitForFunction(n=>Number(document.querySelector('#master-count').textContent.replace(/\s/g,''))===n,JSON.parse(await readFile(resolve(root,'data/rdg-library/manifest.json'),'utf8')).games);
  await page.locator('#settings-modal [data-close]').click();
  await page.locator('[data-tab="analysis-panel"]').click();await page.locator('#board .square[data-sq="16"]').click();await page.locator('#board .square[data-sq="25"]').click();await page.locator('.ai-line').first().waitFor({timeout:30000});
  assert(seen.some(p=>p.includes('rd-tb-4.pack')));assert(!seen.some(p=>p.includes('/data/library-')));
  assert.deepEqual(errors,[]);
  console.log('PASS existing R'+(oldVersion-1)+' data: version',oldVersion,'→ 6, startup, preserved preferences/library/openings/user DB/review/master, analysis');
  await ctx.close();
 }
}finally{await browser.close();}
