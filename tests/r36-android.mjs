import {chromium} from 'playwright-core';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import assert from 'node:assert/strict';
const root=resolve(process.argv[2]||'android/build/stage/web'),host='https://appassets.androidplatform.net',baseline=process.argv.includes('--baseline');
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.gz':'application/gzip'};
const browser=await chromium.launch({...(process.env.CHROMIUM?{executablePath:process.env.CHROMIUM}:{}),args:['--no-sandbox','--disable-dev-shm-usage','--no-proxy-server']});
const c=await browser.newContext({viewport:{width:390,height:800},isMobile:true,hasTouch:true,serviceWorkers:'block'});
try{
 await c.route('**/*',async r=>{const u=new URL(r.request().url());if(u.origin!==host)return r.abort();try{const p=resolve(root,'.'+u.pathname);assert(p.startsWith(root+'/'));await r.fulfill({status:200,body:await readFile(p),contentType:mime[extname(p)]||'application/octet-stream'});}catch{await r.fulfill({status:404,body:'Not found'});}});
 await c.addInitScript(()=>{
  localStorage.setItem('ru-checkers-analyzer:prefs',JSON.stringify({analysisOn:false,orientFix:3,autoCapture:false,panels:{notation:true,analysis:true,review:true,library:true,gamesdb:true}}));
  // Emulate WebView without the Blob streaming or arrayBuffer interfaces.
  Blob.prototype.stream=undefined;Blob.prototype.arrayBuffer=undefined;
  window.nativeReady=0;window.copied='';window.chunks=[];window.confirm=()=>true;
  window.CheckersAndroid={ready(){window.nativeReady++},startupError(e){window.nativeError=e},copy(s){window.copied=s;return true},paste(){return window.copied},
    begin(name,mime){window.chunks=[];window.savedName=name;return true},append(s){window.chunks.push(s);return true},finish(){queueMicrotask(()=>window.__checkersSaveFinished(window.saveResult||'saved'));return true},abort(){}};
 });
 const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.goto(host+'/index.html');await p.waitForFunction(()=>window.nativeReady===1);assert(!await p.evaluate(()=>window.nativeError));
 const menu=async(action,sub)=>{if(await p.locator('#menu-toggle').getAttribute('aria-expanded')!=='true')await p.locator('#menu-toggle').click();if(sub)await p.locator('[data-toggle="'+sub+'"]').click();await p.locator('[data-action="'+action+'"]').click();};
 const file=async(buffer,name='test.pdn')=>{const fc=p.waitForEvent('filechooser');await menu('load-file','load-menu');await (await fc).setFiles({name,mimeType:'text/plain',buffer});};
 const moves=()=>p.locator('#movelist .move').allTextContents();
 const accept=async()=>{await p.locator('#replace-modal').waitFor();await p.locator('#replace-accept').click();await p.locator('#replace-modal').waitFor({state:'hidden'});};
 const save=async(channel)=>{await menu('save-'+channel,'save-menu');await p.locator('#save-apply').click();await p.locator('#save-modal').waitFor({state:'hidden'});};
 const fixture='[White "Андрей"]\n[Black "Антон"]\n[Result "0-0"]\n1. a3-b4 {комментарий} (1. c3-d4 {вариант}) b6-a5 0-0';
 await file(Buffer.from(fixture,'utf16le'));
 if(baseline){
  await p.waitForFunction(()=>document.querySelector('#toast').textContent.includes('Не удалось прочитать файл'));
  assert.equal((await moves()).length,0);console.log('R35 REPRODUCED:',await p.locator('#toast').textContent());process.exitCode=0;
 }else{
  await p.waitForFunction(()=>document.querySelectorAll('#movelist .move').length===3);
  assert.equal(await p.locator('.player-name').last().textContent(),'Андрей');
  assert((await p.locator('#movelist').innerText()).includes('комментарий'));
  await save('clip');const clipboard=await p.evaluate(()=>window.copied);assert.match(clipboard,/\[Result "0-0"\]/);assert.match(clipboard,/вариант/);
  await save('file');const chunks=await p.evaluate(()=>window.chunks);const bytes=Buffer.concat(chunks.map(s=>Buffer.from(s,'base64')));assert.equal(bytes.toString('utf8'),clipboard);
  await menu('load-clip','load-menu');await accept();assert.equal((await moves()).length,3);
  await file(bytes);await p.locator('#replace-modal').waitFor();await p.locator('#replace-modal .modal-foot [data-cancel]').click();assert.equal((await moves()).length,3);
  await file(bytes);await accept();assert.equal((await moves()).length,3);
  await file(Buffer.from('1. a3-a4 *'));await p.locator('#pdn-modal').waitFor();assert.match(await p.locator('#pdn-error').textContent(),/недопустим/);assert.equal((await moves()).length,3);await p.locator('#pdn-modal [data-close]').first().click();
  await file(Buffer.from('1. a3-b4 1-0\n1. c3-d4 0-1'));await p.locator('#pdn-modal').waitFor();assert.match(await p.locator('#pdn-error').textContent(),/несколько партий/);await p.locator('#pdn-modal [data-close]').first().click();
  await p.evaluate(()=>window.copied='');await menu('load-clip','load-menu');await p.locator('#pdn-modal').waitFor();
  await p.locator('#pdn-text').fill(fixture);await p.locator('#pdn-apply').click();await accept();await p.locator('#pdn-modal').waitFor({state:'hidden'});assert.equal((await moves()).length,3);
  await p.locator('[data-tab="gamesdb-panel"]').click();await p.locator('#gdb-add').click();await p.locator('#save-apply').click();await p.locator('#gdb-list .gdb-card').first().waitFor();await p.locator('#gdb-list .gdb-card').first().click();await accept();assert.equal((await moves()).length,3);
  await p.locator('#settings-toggle').click();await p.locator('#master-encoding').selectOption('windows-1251');
  const cp=Buffer.concat([Buffer.from('[White "'),Buffer.from([0xc0,0xed,0xe4,0xf0,0xe5,0xe9]),Buffer.from('"]\n[Black "X"]\n[Result "1-0"]\n1. a3-b4 1-0')]);
  const upload=async(expected)=>{const fc=p.waitForEvent('filechooser');await p.locator('#master-import').click();await (await fc).setFiles({name:'masters.pdn',mimeType:'text/plain',buffer:cp});await p.waitForFunction(expected=>document.querySelector('#master-status').textContent.startsWith('Готово:')&&document.querySelector('#master-status').textContent.includes(expected),expected);};
  await upload('Готово: 1');assert.match(await p.locator('#master-status').textContent(),/Готово: 1/);
  await upload('дубли 1');assert.match(await p.locator('#master-status').textContent(),/дубли 1/);
  await p.locator('#settings-modal [data-close]').click();
  // Direct single-file open is auto-detected independently from library encoding.
  await file(Buffer.from(fixture));await accept();assert.equal(await p.locator('.player-name').last().textContent(),'Андрей');
  await p.reload();await p.waitForFunction(()=>window.nativeReady===1);assert.equal((await moves()).length,3);
  assert.deepEqual(errors,[]);
  console.log('PASS file, clipboard, manual paste, save bytes, cancel, malformed/multiple games, database, CP1251 master import/duplicate, reload');
 }
}finally{await browser.close();}
