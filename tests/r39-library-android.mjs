import {chromium} from 'playwright-core';import {readFile,writeFile} from 'node:fs/promises';import {createHash} from 'node:crypto';import {resolve,extname} from 'node:path';import assert from 'node:assert/strict';
import {readHeader,loadBlock} from '../js/rdg/format.js';import {readIndexBlock} from '../js/rdg/database.js';import {posKey,strictFEN,hex} from '../js/rdg/codec.js';
const root=resolve(process.argv[2]||'android/build/stage/web'),host='https://appassets.androidplatform.net',manifest=JSON.parse(await readFile(root+'/data/rdg-library/manifest.json'));
assert(manifest.games>0&&manifest.version===3,'Requires unindexed RDG assets');const ref=process.argv[3]?new Blob([await readFile(process.argv[3])]):null;if(ref){assert((await readHeader(ref)).index);}
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.gz':'application/gzip','.bin':'application/octet-stream','.rdg':'application/octet-stream','.pack':'application/octet-stream'};
const browser=await chromium.launch({...(process.env.CHROMIUM?{executablePath:process.env.CHROMIUM}:{}),args:['--no-sandbox','--disable-dev-shm-usage','--no-proxy-server']});
const c=await browser.newContext({viewport:{width:390,height:800},isMobile:true,hasTouch:true,serviceWorkers:'block'}),requests=[];
try{
 await c.route('**/*',async r=>{const u=new URL(r.request().url());requests.push(u.pathname);if(u.origin!==host)return r.abort();try{const p=resolve(root,'.'+u.pathname);assert(p.startsWith(root+'/'));await r.fulfill({status:200,body:await readFile(p),contentType:mime[extname(p)]||'application/octet-stream'});}catch{await r.fulfill({status:404,body:'Not found'});}});
 await c.addInitScript(()=>{
  localStorage.setItem('ru-checkers-analyzer:prefs',JSON.stringify({analysisOn:false,orientFix:3,autoCapture:false,panels:{notation:true,analysis:true,review:true,library:true,gamesdb:true}}));
  window.nativeReady=0;window.chunks=[];window.confirm=()=>true;
  window.CheckersAndroid={ready(){window.nativeReady++},startupError(e){window.nativeError=e},copy(){return true},paste(){return ''},begin(name){window.chunks=[];window.savedName=name;return true},append(s){window.chunks.push(s);return true},finish(){queueMicrotask(()=>window.__checkersSaveFinished('saved'));return true},abort(){}};
 });
 const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.goto(host+'/index.html');await p.waitForFunction(()=>window.nativeReady===1);assert(!await p.evaluate(()=>window.nativeError));
 assert(!requests.some(x=>x.includes('/data/rdg-library/')||x.includes('/rdg-source/')||x.includes('games.json')||x.includes('library-0000')));
 await p.locator('#settings-toggle').click();await p.waitForFunction(n=>Number(document.querySelector('#master-count').textContent.replace(/\s/g,''))===n,manifest.games);
 assert(!requests.some(x=>x.includes('/rdg-source/')||x.includes('/idx-')));
 await p.locator('#settings-modal [data-close]').click();
 const fen='w:W21-32:B1-12',rpc=(type,data={})=>p.evaluate(async({type,data})=>(await import('/js/rdg-library-service.js')).rdgRequest(type,data),{type,data});
 const start=await rpc('query',{fen,passive:true});assert.deepEqual(start,[]);assert(!requests.some(x=>x.includes('/rdg-source/')));
 const cache=()=>p.evaluate(async()=>{const {idbGet}=await import('/js/idb.js');const r=(await idbGet('kv','rdg-library-index-v1'))?.value;if(!r)return null;const {readBlobBytes}=await import('/js/pdn-stream.js');const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',await readBlobBytes(r.blob)))].map(x=>x.toString(16).padStart(2,'0')).join('');return {hash,positions:r.positions,unique:r.unique,size:r.blob.size,blocks:r.blocks.length};});
 assert.equal(await cache(),null);console.log('PASS no index/source at startup, settings count, passive analysis');
 const t=Date.now();await p.locator('[data-tab="library-panel"]').click();await p.locator('#library-panel .lib-game').first().waitFor({timeout:300000});
 const stats=await rpc('query',{fen});assert(stats.length>0);const rootCount=stats.reduce((n,g)=>n+g.total,0),built=await cache();assert(built);assert.equal(built.positions,manifest.games+manifest.plies);
 console.log('PASS first explicit access built index',rootCount,'root occurrences',Date.now()-t,'ms',built);
 if(ref){const head=await readHeader(ref),hash=createHash('sha256');for(const b of head.index.blocks)hash.update((await loadBlock(ref,b)).data);assert.equal(built.hash,hash.digest('hex'));assert.equal(built.unique,head.index.unique);const k=hex(posKey(strictFEN(fen))),b=head.index.blocks.filter(x=>x.first<=k).at(-1);const expected=readIndexBlock(await loadBlock(ref,b)).find(e=>hex(e.key)===k).rows.filter(([,tag])=>tag>>>2).length;assert.equal(rootCount,expected);console.log('PASS all index compressed blocks byte-identical to independently validated R38 index');}
 const el=p.locator('#library-panel .lib-game').first(),gameId=await el.getAttribute('data-rdg-game'),ply=Number(await el.getAttribute('data-rdg-ply')),g=await rpc('game',{gameId,ply});assert(g.pdn.includes('[White'));await el.click();await p.waitForFunction(()=>document.querySelectorAll('#movelist .move').length>0);
 assert(await p.locator('#notation-panel').isVisible());
 // Exact existing PDN is ignored, same moves/result with different metadata is new.
 const changed=g.pdn.replace(/\[White "(?:\\.|[^"\\])*"\]/,'[White "R39 synthetic identity"]');
 await p.locator('#settings-toggle').click();const fc=p.waitForEvent('filechooser');await p.locator('#master-import').click();await (await fc).setFiles({name:'rdg-check.pdn',mimeType:'text/plain',buffer:Buffer.from(g.pdn+'\n'+changed)});
 await p.waitForFunction(()=>document.querySelector('#master-status').textContent.includes('Готово: 1 · дубли 1'),{},{timeout:60000});await p.waitForFunction(n=>Number(document.querySelector('#master-count').textContent.replace(/\s/g,''))===n,manifest.games+1);
 const newStat=await rpc('query',{fen});assert.equal(newStat.reduce((n,g)=>n+g.total,0),rootCount+1);
 const ex=await rpc('examples',{fen,move:g.route[ply],offset:0,limit:1});assert(ex.total>0);
 await p.locator('#master-save').click();await p.waitForFunction(()=>document.querySelector('#master-status').textContent.startsWith('RDG сохранён'),{},{timeout:120000});
 const chunks=await p.evaluate(()=>window.chunks),out=Buffer.concat(chunks.map(s=>Buffer.from(s,'base64'))),h=await readHeader(new Blob([out]));assert.equal(h.games,manifest.games+1);assert.equal(h.index,null);
 await writeFile('/tmp/r39-export-check.rdg',out);
 await p.locator('#settings-modal [data-close]').click();await p.reload();await p.waitForFunction(()=>window.nativeReady===1);
 assert.equal(await rpc('count'),manifest.games+1);const after=await cache();assert.deepEqual(after,built);let queryStart=Date.now();const refreshed=await rpc('query',{fen,passive:true});assert.equal(refreshed.reduce((n,g)=>n+g.total,0),rootCount+1);console.log('PASS cached index across restart, query',Date.now()-queryStart,'ms');
 // No old packaged library and no JSON seed even after searching and importing.
 assert(!requests.some(x=>x.includes('games.json')||x.includes('library-0000')));
 assert.deepEqual(errors,[]);console.log('PASS library PDN, duplicate against embedded RDG, new metadata, native save',h.games,out.length,'bytes, persisted after reload');
}finally{await browser.close();}
