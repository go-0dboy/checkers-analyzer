import {chromium} from 'playwright-core';import {readFile,writeFile} from 'node:fs/promises';import {resolve,extname} from 'node:path';import assert from 'node:assert/strict';
import {readHeader,loadBlock} from '../js/rdg/format.js';import {readIndexBlock} from '../js/rdg/database.js';import {posKey,strictFEN,hex} from '../js/rdg/codec.js';
const root=resolve(process.argv[2]||'android/build/stage/web'),host='https://appassets.androidplatform.net',manifest=JSON.parse(await readFile(root+'/data/rdg-library/manifest.json'));
assert(manifest.games>0,'Requires prepared RDG assets');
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
 assert(!requests.some(x=>x.includes('/data/rdg-library/')||x.includes('games.json')||x.includes('library-0000')));
 await p.locator('#settings-toggle').click();await p.waitForFunction(n=>Number(document.querySelector('#master-count').textContent.replace(/\s/g,''))===n,manifest.games);
 assert(!requests.some(x=>x.endsWith('base.rdg')||x.includes('/idx-')));
 await p.locator('#settings-modal [data-close]').click();
 const fen='w:W21-32:B1-12',rpc=(type,data={})=>p.evaluate(async({type,data})=>(await import('/js/rdg-library-service.js')).rdgRequest(type,data),{type,data});
 const t=Date.now();const stats=await rpc('query',{fen});assert(stats.length>0);const rootCount=stats.reduce((n,g)=>n+g.total,0);
 const key=hex(posKey(strictFEN(fen))),b=manifest.blocks.filter(b=>b.first<=key).at(-1),buffer=await readFile(root+'/data/rdg-library/'+b.file),entries=readIndexBlock({...b,data:buffer.subarray(b.offset,b.offset+b.bytes)}),expected=entries.find(e=>hex(e.key)===key).rows.filter(([,tag])=>tag>>>2).length;assert.equal(rootCount,expected);
 console.log('PASS cold index lookup',rootCount,'occurrences',Date.now()-t,'ms');
 await p.locator('[data-tab="library-panel"]').click();await p.locator('#library-panel .lib-game').first().waitFor({timeout:30000});assert(await p.locator('#library-panel .lib-group').count()>0);
 const el=p.locator('#library-panel .lib-game').first(),gameId=await el.getAttribute('data-rdg-game'),ply=Number(await el.getAttribute('data-rdg-ply')),g=await rpc('game',{gameId,ply});assert(g.pdn.includes('[White'));await el.click();await p.waitForFunction(()=>document.querySelectorAll('#movelist .move').length>0);
 assert(await p.locator('#notation-panel').isVisible());
 // Exact existing PDN is ignored, same moves/result with different metadata is new.
 const changed=g.pdn.replace(/\[White "(?:\\.|[^"\\])*"\]/,'[White "R38 synthetic identity"]');
 await p.locator('#settings-toggle').click();const fc=p.waitForEvent('filechooser');await p.locator('#master-import').click();await (await fc).setFiles({name:'rdg-check.pdn',mimeType:'text/plain',buffer:Buffer.from(g.pdn+'\n'+changed)});
 await p.waitForFunction(()=>document.querySelector('#master-status').textContent.includes('Готово: 1 · дубли 1'),{},{timeout:60000});await p.waitForFunction(n=>Number(document.querySelector('#master-count').textContent.replace(/\s/g,''))===n,manifest.games+1);
 const newStat=await rpc('query',{fen});assert.equal(newStat.reduce((n,g)=>n+g.total,0),rootCount+1);
 const ex=await rpc('examples',{fen,move:g.route[ply],offset:0,limit:1});assert(ex.total>0);
 await p.locator('#master-save').click();await p.waitForFunction(()=>document.querySelector('#master-status').textContent.startsWith('RDG сохранён'),{},{timeout:120000});
 const chunks=await p.evaluate(()=>window.chunks),out=Buffer.concat(chunks.map(s=>Buffer.from(s,'base64'))),h=await readHeader(new Blob([out]));assert.equal(h.games,manifest.games+1);assert.equal(h.index,null);
 await writeFile('/tmp/r38-export-check.rdg',out);
 await p.locator('#settings-modal [data-close]').click();await p.reload();await p.waitForFunction(()=>window.nativeReady===1);
 assert.equal(await rpc('count'),manifest.games+1);
 // No old packaged library and no JSON seed even after searching and importing.
 assert(!requests.some(x=>x.includes('games.json')||x.includes('library-0000')));
 assert.deepEqual(errors,[]);console.log('PASS library PDN, duplicate against embedded RDG, new metadata, native save',h.games,out.length,'bytes, persisted after reload');
}finally{await browser.close();}
