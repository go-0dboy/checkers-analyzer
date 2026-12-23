// Exercise the exact packaged Android assets on a synthetic HTTPS origin, without an HTTP server.
// Native file bridge is modeled here; actual picker and WebView need a device.
import { chromium } from 'playwright-core';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import assert from 'node:assert/strict';
const root = resolve(process.argv[2] || 'android/build/stage/web');
const csp = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self' blob:; connect-src 'self'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'";
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.gz':'application/gzip'};
const browser = await chromium.launch({args:['--no-sandbox','--disable-dev-shm-usage','--no-proxy-server']});
try {
 const context = await browser.newContext({viewport:{width:390,height:800},isMobile:true,hasTouch:true,serviceWorkers:'block'});
 const external=[], errors=[];
 await context.route('**/*', async r=>{
   const url=new URL(r.request().url());
   if(url.origin!=='https://appassets.androidplatform.net'){external.push(url.href);return r.abort();}
   try {
     const path = resolve(root, '.'+url.pathname);
     assert(path.startsWith(root+'/'));
     await r.fulfill({status:200,body:await readFile(path),headers:{'content-type':mime[extname(path)]||'application/octet-stream','content-security-policy':csp,'x-content-type-options':'nosniff','cache-control':'no-store'}});
   } catch { await r.fulfill({status:404,body:'Not found'}); }
 });
 const page=await context.newPage();
 page.on('pageerror',e=>errors.push(e.message));
 page.on('console',m=>{if(m.type()==='error')console.log('console',m.text());});
 await page.addInitScript(()=>{
   localStorage.setItem('ru-checkers-analyzer:prefs',JSON.stringify({analysisOn:true,analysisDepth:4,aiTime:350,aiKnowledge:false,orientFix:2,aiWeights:{adv:9999},tbDoneK:4}));
   window.saved={};
   let chunks=[];
   window.CheckersAndroid={
     begin(name,mime){window.saved={name,mime};chunks=[];return true;},
     append(data){chunks.push(atob(data));return true;},
     finish(){window.saved.text=chunks.join('');queueMicrotask(()=>window.__checkersSaveFinished(window.saveResult||'saved'));return true;},
     abort(){},copy(){return true;},paste(){return '';}
   };
 });
 await page.goto('https://appassets.androidplatform.net/index.html');
 assert.equal(await page.evaluate(()=>isSecureContext&&!!crypto.subtle),true);
 if(!(await page.locator('#analysis-panel').isVisible())) await page.locator('[data-tab="analysis-panel"]').first().click();
 await page.locator('.ai-line').first().waitFor({timeout:30000});
 assert.equal(await page.locator('.ai-line').count(),7);
 assert.equal(await page.locator('#train-run,#tb-run,#tb-k').count(),0);
 assert.equal(await page.evaluate(()=>{const p=JSON.parse(localStorage.getItem('ru-checkers-analyzer:prefs'));return Object.hasOwn(p,'aiWeights')||Object.hasOwn(p,'tbDoneK');}),false);
 console.log('PASS offline secure asset origin, mobile UI, actual module worker and new engine');
 // Import and preserve user PDN.
 if((await page.locator('#menu-toggle').getAttribute('aria-expanded')) !== 'true') await page.locator('#menu-toggle').click();
 await page.locator('[data-toggle="load-menu"]').click();
 const chooser=page.waitForEvent('filechooser');
 await page.locator('[data-action="load-file"]').click();
 await (await chooser).setFiles({name:'android-test.pdn',mimeType:'text/plain',buffer:Buffer.from('[Event "Android"]\n[Result "*"]\n\n1. a3-b4 {note} (1. c3-d4) b6-a5 *')});
 await page.locator('[data-tab="notation-panel"]').first().click();
 assert((await page.locator('#notation-panel').innerText()).includes('note'));
 console.log('PASS PDN import/comments/variations');
 // Invoke the native storage adapter with text and multi-chunk binary.
 assert.equal(await page.evaluate(async()=>{
   const storage=await import('/js/storage.js');
   return storage.saveFileWithPicker('test.pdn','Шашки','text/plain');
 }),'fs');
 assert.equal(await page.evaluate(()=>new TextDecoder().decode(Uint8Array.from(window.saved.text,c=>c.charCodeAt(0)))),'Шашки');
 assert.equal(await page.evaluate(async()=>{
   const storage=await import('/js/storage.js');const bytes=new Uint8Array(300000);
   for(let i=0;i<bytes.length;i++)bytes[i]=i%256;
   return storage.downloadBlob('test.bin',new Blob([bytes]));
 }),'fs');
 assert.equal(await page.evaluate(()=>window.saved.text.length===300000&&[0,98303,98304,196608,299999].every(i=>window.saved.text.charCodeAt(i)===i%256)),true);
 assert.equal(await page.evaluate(async()=>{window.saveResult='cancel';return (await import('/js/storage.js')).downloadText('cancel.pdn','x');}),null);
 console.log('PASS Android bridge contract: UTF-8 text/binary chunking, cancellation');
 // The actual bundled 4-piece table is loaded through the same UI event as on phone.
 await page.locator('#tb-bundled4').evaluate(el=>el.click());
 await page.waitForFunction(()=>document.querySelector('#tb-status').textContent==='Проверенная база 4 фигур подключена',{},{timeout:60000});
 await page.locator('#tb-clear4').evaluate(el=>el.click());
 await page.waitForFunction(()=>document.querySelector('#tb-status').textContent==='База 4 фигур отключена');
 console.log('PASS pinned bundled 4-piece table SHA-256, activation and disable');
 assert.deepEqual(external,[]);
 assert.deepEqual(errors,[]);
 console.log('PASS no external network requests, no JS errors');
} finally { await browser.close(); }
