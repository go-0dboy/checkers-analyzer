import {chromium} from 'playwright-core';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import assert from 'node:assert/strict';
const root=resolve(process.argv[2]||'android/build/stage/web'),host='https://appassets.androidplatform.net',manifest=JSON.parse(await readFile(root+'/data/rdg-library/manifest.json'));
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.png':'image/png'};
const browser=await chromium.launch({...(process.env.CHROMIUM?{executablePath:process.env.CHROMIUM}:{}),args:['--no-sandbox','--disable-dev-shm-usage','--no-proxy-server']});
try{
 for(const width of [390,320]){
  const c=await browser.newContext({viewport:{width,height:800},isMobile:true,hasTouch:true,serviceWorkers:'block'});
  await c.route('**/*',async r=>{const u=new URL(r.request().url());if(u.origin!==host)return r.abort();try{const p=resolve(root,'.'+u.pathname);assert(p.startsWith(root+'/'));await r.fulfill({status:200,body:await readFile(p),contentType:mime[extname(p)]||'application/octet-stream'});}catch{await r.fulfill({status:404,body:'Not found'});}});
  await c.addInitScript(()=>{
   localStorage.setItem('ru-checkers-analyzer:prefs',JSON.stringify({theme:'light',board:'graphite',showCoordinates:false,analysisOn:false,orientFix:3,autoCapture:false,order:{analyze:{notation:0,library:1,gamesdb:2,analysis:3,review:4,openings:5,archive:6}},panels:{openings:false}}));
   window.nativeReady=0;window.archiveCalls=0;window.forbidArchiveRPC=false;const post=Worker.prototype.postMessage;
   Worker.prototype.postMessage=function(m,...args){if(['archive','archive-view'].includes(m.type)){window.archiveCalls++;if(window.forbidArchiveRPC)throw Error('RPC during scrolling!');}return post.call(this,m,...args);};
   window.CheckersAndroid={ready(){window.nativeReady++},startupError(e){window.nativeError=e}};
  });
  const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
  await p.goto(host+'/index.html');await p.waitForFunction(()=>window.nativeReady===1);
  const tabs=await p.locator('#bottom-tabs [data-tab]').evaluateAll(x=>x.map(e=>e.dataset.tab));assert.equal(tabs.indexOf('archive-panel'),tabs.indexOf('library-panel')+1);
  await p.locator('#settings-toggle').click();const order=await p.locator('#set-analyze-rows [data-panel]').evaluateAll(x=>x.map(e=>e.dataset.panel));assert.equal(order.indexOf('archive'),order.indexOf('library')+1);await p.locator('#settings-modal [data-close]').click();
  await p.locator('[data-tab="archive-panel"]').click();await p.waitForFunction(n=>document.querySelector('#archive-list').dataset.total===String(n),manifest.games);
  assert.equal(await p.locator('#archive-count').count(),0);
    // Opening filter and sort after fast scrolling should never leave a clipped
    // card tucked under a header; preserve the first partial row as the full first.
    for(const button of ['#archive-filter','#archive-sort']){
      await p.evaluate(()=>{document.querySelector('#archive-list').scrollTop=56*200+21;});
      await p.waitForFunction(()=>document.querySelector('#archive-list').scrollTop===56*200+21);
      await p.locator(button).click();
      await p.waitForFunction(()=>document.querySelector('#archive-list').scrollTop===56*200);
      const aligned=await p.evaluate(()=>{
       const list=document.querySelector('#archive-list'),box=list.getBoundingClientRect(),first=[...list.querySelectorAll('.gdb-card')].find(e=>e.getBoundingClientRect().bottom>box.top+list.clientTop+.5);
       return {card:first?.getBoundingClientRect().top,top:box.top+list.clientTop};
      });
      assert(Math.abs(aligned.card-aligned.top)<1,JSON.stringify(aligned));
      await p.locator(button).click();
    }
  await p.locator('#archive-filter').click();assert(await p.locator('#archive-reset').isVisible());
  const rects=await p.locator('#archive-filter-box input, #archive-filter-box select').evaluateAll(x=>x.map(e=>{const r=e.getBoundingClientRect();return {x:r.x,width:r.width,height:r.height};}));
  for(let i=0;i<6;i++){assert(Math.abs(rects[i].x-rects[i%2].x)<1);assert(Math.abs(rects[i].width-rects[0].width)<1);assert.equal(rects[i].height,rects[0].height);}
  await p.screenshot({path:'/tmp/r41-filter-'+width+'.png'});
  // Scroll with controls open. Prevent worker paging from hiding a regression.
  await p.evaluate(()=>window.forbidArchiveRPC=true);
  const rapid=await p.evaluate(async n=>{
   const list=document.querySelector('#archive-list'),w=list.querySelector('.archive-window'),frames=[],t0=performance.now();
   list.dispatchEvent(new WheelEvent('wheel',{deltaY:56,bubbles:true}));
   const offsets=[1,12,300,1000,3600,12000,50000,119820,119874,75000,40000,70,0];
   for(const i of offsets){list.scrollTop=i*56;await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame);const first=Math.floor(list.scrollTop/56),last=Math.min(n,Math.ceil((list.scrollTop+list.clientHeight)/56)),r0=+w.dataset.start,r1=+w.dataset.end;
    frames.push({first,last,r0,r1,rows:w.children.length,empty:w.children.length===0,frameOK:r0<=first&&r1>=last});
   }
   return {frames,ms:performance.now()-t0,calls:window.archiveCalls,filterHidden:document.querySelector('#archive-filter-box').hidden,scrollHeight:list.scrollHeight,expected:n*56};
  },manifest.games);
  assert(rapid.frames.every(f=>f.frameOK&&!f.empty&&f.rows<120),JSON.stringify(rapid));assert(rapid.filterHidden);assert.equal(rapid.calls,1);assert.equal(rapid.scrollHeight,rapid.expected);
  await p.locator('#archive-sort').click();assert(await p.locator('#archive-sort-box').isVisible());
  // Actual touch gesture even when list is at its outer boundary.
  const client=await c.newCDPSession(p),r=await p.locator('#archive-list').boundingBox(),x=Math.round(r.x+r.width/2),y=Math.round(r.y+r.height/2);
  await client.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
  await client.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:y-45}]});
  await client.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  assert(await p.locator('#archive-sort-box').isHidden());assert.equal(await p.locator('#archive-sort').getAttribute('aria-expanded'),'false');
  await p.evaluate(()=>window.forbidArchiveRPC=false);
  // Programmatic filter updates must not autocollapse the filter.
  await p.locator('#archive-filter').click();await p.locator('#archive-result').selectOption('draw');await p.waitForFunction(()=>document.querySelector('#archive-list').dataset.total==='78746');assert(await p.locator('#archive-filter-box').isVisible());
  await p.locator('#archive-reset').click();await p.waitForFunction(n=>document.querySelector('#archive-list').dataset.total===String(n),manifest.games);assert(await p.locator('#archive-filter-box').isVisible());
  const noIndex=await p.evaluate(async()=>!(await (await import('/js/idb.js')).idbGet('kv','rdg-library-index-v1')));assert(noIndex);assert.deepEqual(errors,[]);
  console.log('PASS',width,'px; aligned filters; rapid scroll',rapid.frames.length,'jumps;',rapid.frames.map(x=>x.rows).reduce((a,b)=>Math.max(a,b),0),'max cards; no paging RPC; filters collapse on scroll/touch; no index;',Math.round(rapid.ms),'ms');
  await c.close();
 }
}finally{await browser.close();}
