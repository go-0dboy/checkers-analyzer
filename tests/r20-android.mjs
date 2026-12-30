import { chromium } from 'playwright-core';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';import assert from 'node:assert/strict';
const root=resolve(process.argv[2]||'android/build/stage/web');
const browser=await chromium.launch({executablePath:process.env.CHROMIUM,args:['--no-sandbox','--disable-dev-shm-usage','--no-proxy-server']});
try{
 const page=await browser.newPage({viewport:{width:390,height:800},isMobile:true,hasTouch:true});const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',async r=>{const u=new URL(r.request().url());if(u.origin!=='https://appassets.androidplatform.net')return r.abort();try{const f=resolve(root,'.'+u.pathname);assert(f.startsWith(root+'/'));await r.fulfill({body:await readFile(f),contentType:({'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.png':'image/png'})[extname(f)]||'application/octet-stream'});}catch{await r.fulfill({status:404});}});
 await page.addInitScript(()=>{window.calls=[];const p=Worker.prototype.postMessage;Worker.prototype.postMessage=function(m,...a){if(m.type==='analyze'||m.type==='review')window.calls.push(m.opts?.evalModel);return p.call(this,m,...a);};localStorage.setItem('ru-checkers-analyzer:prefs',JSON.stringify({analysisDepth:3,aiTime:350,aiKnowledge:false}));});
 await page.goto('https://appassets.androidplatform.net/index.html');await page.locator('#settings-toggle').waitFor({state:'visible'});
 await page.locator('#settings-toggle').click();const cb=page.locator('[data-pref="aiClassicEval"]');await cb.waitFor({state:'visible'});assert(!await cb.isChecked());await cb.check();assert(await cb.isChecked());assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('ru-checkers-analyzer:prefs')).aiClassicEval),true);
 const opts=await page.evaluate(async()=>{const o=await import('/js/analysis-options.js');return o.analysisPrefs(JSON.parse(localStorage.getItem('ru-checkers-analyzer:prefs')));});assert.equal(opts.evalModel,'standard');await cb.uncheck();assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('ru-checkers-analyzer:prefs')).aiClassicEval),false);
 assert.deepEqual(errors,[]);console.log('PASS R20 Android settings toggles one evaluator, persisted correctly');
}finally{await browser.close();}
