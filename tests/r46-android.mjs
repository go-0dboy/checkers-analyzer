import {chromium} from 'playwright-core';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import assert from 'node:assert/strict';
const root=resolve(process.argv[2]||'android/build/stage/web'),host='https://appassets.androidplatform.net',mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.png':'image/png'};
const browser=await chromium.launch({...(process.env.CHROMIUM?{executablePath:process.env.CHROMIUM}:{}),args:['--no-sandbox','--disable-dev-shm-usage','--no-proxy-server']});
try{
 for(const width of (process.env.R46_WIDTHS||"320,360,390,430").split(",").map(Number)){
  const c=await browser.newContext({viewport:{width,height:800},isMobile:true,hasTouch:true,serviceWorkers:'block'});
  await c.route('**/*',async r=>{const u=new URL(r.request().url());if(u.origin!==host)return r.abort();try{const file=resolve(root,'.'+u.pathname);assert(file.startsWith(root+'/'));await r.fulfill({body:await readFile(file),contentType:mime[extname(file)]||'application/octet-stream',headers:{'content-security-policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self' blob:; connect-src 'self'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'"}});}catch{await r.fulfill({status:404});}});
  await c.addInitScript(()=>{
   localStorage.setItem('ru-checkers-analyzer:prefs',JSON.stringify({analysisOn:false,orientFix:3,autoCapture:false}));
   window.nativeReady=0;window.fixture='';window.saved=[];window.confirm=window.prompt=window.alert=()=>{throw Error('Native JS dialog');};
   window.CheckersAndroid={ready(){window.nativeReady++},startupError(e){window.nativeError=e},paste(){return window.fixture},copy(){return true},begin(name,mime){window.saved.push({name,mime,chunks:[]});return true},append(s){window.saved.at(-1).chunks.push(s);return true},finish(){queueMicrotask(()=>window.__checkersSaveFinished(window.saveResult||'saved'));return true},abort(){}};
  });
  const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>{errors.push('native dialog: '+d.type());d.dismiss();});
  await p.goto(host+'/index.html');await p.waitForFunction(()=>window.nativeReady===1);assert(!await p.evaluate(()=>window.nativeError));
  const menu=async(action,sub)=>{await p.locator('#menu-toggle').tap();if(sub)await p.locator('[data-toggle="'+sub+'"]').tap();await p.locator('[data-action="'+action+'"]').tap();};
  const sq=xy=>p.locator('#board [aria-label="'+xy+'"]');
  const center=async el=>{const r=await el.boundingBox();return {x:r.x+r.width/2,y:r.y+r.height/2};};
  const swipe=async(from,to,fraction=1,offset=0)=>{
   const a=await center(sq(from)),dest=await center(sq(to));a.x+=offset;const b={x:a.x+(dest.x+offset-a.x)*fraction,y:a.y+(dest.y-a.y)*fraction};const session=await c.newCDPSession(p);
   await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[a]});
   const mid={x:(a.x+b.x)/2,y:(a.y+b.y)/2};
   await session.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[mid]});
   if(await p.locator('.drag-piece').count()){
    assert.equal(await p.locator('.drag-piece').evaluate(e=>e.parentElement.getAttribute('aria-label')),from);
    assert.equal(await p.locator('.drag-piece').evaluate(e=>getComputedStyle(e).transitionDuration),'0s');
    assert.equal(await p.locator('.drag-ghost').count(),0);
   }
   await session.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[b]});
   if(fraction>1&&await p.locator('.drag-piece').count()){
     assert(await p.locator('.drag-piece').evaluate(e=>{const m=new DOMMatrix(getComputedStyle(e).transform),cell=e.parentElement.getBoundingClientRect().width;return Math.abs(m.m41)<=cell+.2&&Math.abs(m.m42)<=cell+.2;}));
   }
   await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
   await session.detach();
  };
  assert(await p.locator('#btn-new').isDisabled());
  await swipe('c3','d4',.40);await p.waitForFunction(()=>document.querySelector('#movelist .move')!==null);
  assert(await sq('d4').locator('.piece.white').count());assert.equal(await sq('c3').locator('.piece').count(),0);
  // R48 physical video: black d6-c5 is legal even when the fast thumb
  // overshoots its landing and the release is inside b4 rather than c5.
  await swipe('d6','c5',1.8);
  await p.waitForFunction(()=>document.querySelector('#board [aria-label="c5"] .piece.black'));
  assert.equal(await sq('d6').locator('.piece').count(),0);
  assert.match(await p.locator('#movelist').innerText(),/d6-c5/);
  assert(await p.locator('#btn-new').isEnabled());
  await p.locator('#btn-new').tap();await p.locator('#replace-modal').waitFor();assert.match(await p.locator('#replace-title').textContent(),/новую партию/);await p.locator('#replace-modal .modal-foot [data-cancel]').tap();assert(await p.locator('#movelist .move').count());
  await p.locator('#btn-new').tap();await p.locator('#replace-accept').tap();await p.waitForFunction(()=>document.querySelector('#btn-new').disabled);
  if(width===390){
    // Replay a touchstart + correct touchmove but a touchend that repeats the
    // starting coordinates, as can happen on a fast WebView release.
    await p.evaluate(()=>{
      const origin=document.querySelector('#board [aria-label="c3"] .piece'),r=origin.getBoundingClientRect(),d=document.querySelector('#board [aria-label="d4"]').getBoundingClientRect();
      const a={x:r.x+r.width/2,y:r.y+r.height/2},b={x:d.x+d.width/2,y:d.y+d.height/2};
      const touch=pt=>new Touch({identifier:901,target:origin,clientX:pt.x,clientY:pt.y});
      const send=(type,pt,ended=false)=>{const t=touch(pt);origin.dispatchEvent(new TouchEvent(type,{bubbles:true,cancelable:true,changedTouches:[t],touches:ended?[]:[t],targetTouches:ended?[]:[t]}));};
      send('touchstart',a);send('touchmove',b);send('touchend',a,true);
    });
    assert(await sq('d4').locator('.piece.white').count());
    await p.locator('#btn-new').tap();await p.locator('#replace-accept').tap();
    console.log('PASS stale release coordinate lands on recent legal square');
    // Flipped board maps screen-space direction into the same legal move.
    await p.locator('#btn-flip').tap();
    await swipe('c3','d4',.40,7);
    assert(await sq('d4').locator('.piece.white').count());
    await p.locator('#btn-new').tap();await p.locator('#replace-accept').tap();
    await p.locator('#btn-flip').tap();
    // A nearly horizontal motion and a backward/occupied destination may
    // never leave a phantom piece or create an illegal move.
    await swipe('c3','d3',.75);assert.equal(await p.locator('#movelist .move').count(),0);
    await swipe('c3','b2',.40);assert.equal(await p.locator('#movelist .move').count(),0);
    // Legal mandatory multi-jump via two actual drag gestures; short flick
    // cannot cause a quiet move when any capture is mandatory.
    const fen=await p.evaluate(async()=>{const r=await import('/js/rules.js'),b=Array(64).fill(null);for(const [sq,v] of [['c3','w'],['d4','b'],['f6','b'],['h8','b']])b[r.nameToIdx(sq)]=v;return r.stateToFEN(r.createState(b,'w'));});
    await p.evaluate(f=>{window.fixture='[SetUp "1"]\n[FEN "'+f+'"]\n[Result "*"]\n*';},fen);
    await menu('load-clip','load-menu');await p.waitForFunction(()=>document.querySelectorAll('#board .square .piece').length===4);
    await swipe('c3','b4',.40);assert.equal(await p.locator('#movelist .move').count(),0);
    await swipe('c3','e5');assert(await sq('e5').locator('.piece.white').count());
    await swipe('e5','g7');assert(await sq('g7').locator('.piece.white').count());assert.equal(await sq('d4').locator('.piece').count(),0);assert.equal(await sq('f6').locator('.piece').count(),0);
    assert.match(await p.locator('#movelist').innerText(),/c3:e5:g7/);
    await p.locator('#btn-new').tap();await p.locator('#replace-accept').tap();await p.waitForFunction(()=>document.querySelector('#btn-new').disabled);
    console.log('PASS flipped off-center short flick, illegal direction and compulsory two-stage capture');
  }
  await p.locator('#menu-toggle').tap();
  assert(await p.evaluate(()=>document.querySelector('[data-action=setup]').compareDocumentPosition(document.querySelector('[data-toggle=play-menu]'))&Node.DOCUMENT_POSITION_FOLLOWING));
  await p.locator('[data-action=setup]').tap();await p.locator('#setup-tools').waitFor();
  const gap=await p.locator('.setup-camera-gap').boundingBox();assert(gap.x<=width/2-13&&gap.x+gap.width>=width/2+13,JSON.stringify({width,gap}));
  const count=()=>p.locator('#board .square .piece').count();
  assert.equal(await count(),24);
  assert.equal(await p.locator('[data-tool=erase]').count(),0);
  const c3=await center(sq('c3'));
  await p.touchscreen.tap(c3.x,c3.y);assert.equal(await count(),24);
  await p.touchscreen.tap(c3.x,c3.y);assert.equal(await count(),23);
  assert.equal(await sq('c3').locator('.piece').count(),0);assert.equal(await sq('e3').locator('.piece').count(),1);
  await p.locator('#btn-setup-clear').tap();assert.equal(await count(),0);
  await p.locator('[data-tool=w]').tap();await sq('c3').tap();await swipe('c3','e5');assert.equal(await sq('c3').locator('.piece').count(),0);assert.equal(await sq('e5').locator('.piece.white').count(),1);
  await p.locator('#btn-setup-fen-load').tap();await p.locator('#pdn-modal').waitFor();assert.match(await p.locator('#pdn-text').getAttribute('placeholder'),/^W:W/);assert.equal(await p.locator('#pdn-modal-title').textContent(),'Загрузка FEN');
  await p.locator('#pdn-text').fill('W:W22,K30:B11,K4');await p.locator('#pdn-apply').tap();await p.locator('#pdn-modal').waitFor({state:'hidden'});assert.equal(await count(),4);
  // Two formats must reach native save bridge (old exporter saw 65 children).
  assert.equal(await p.locator('#board').evaluate(e=>e.children.length),65);
  for(const format of ['png','svg']){
   await p.locator('#btn-setup-svg').tap();try{await p.locator('#choice-modal').waitFor({timeout:4000});}catch(e){console.error('Export failed',width,format,await p.locator('#toast').textContent(),await p.locator('#board .square').count(),await p.evaluate(()=>window.saved.length));await p.screenshot({path:'/tmp/r46-export-failure.png'});throw e;}await p.locator('[data-choice-value="'+format+'"]').tap();
   await p.waitForFunction(n=>window.saved.length===n&&window.saved.at(-1).chunks.length>0&&window.__checkersSaveFinished===undefined,format==='png'?1:2);
   const rec=await p.evaluate(()=>window.saved.at(-1));assert.equal(rec.mime,'image/'+(format==='svg'?'svg+xml':'png'));assert(rec.name.endsWith('.'+format));
   const bytes=Buffer.concat(rec.chunks.map(x=>Buffer.from(x,'base64')));
   if(format==='png'){assert.equal(bytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a');assert.equal(bytes.readUInt32BE(16),1176);assert.equal(bytes.readUInt32BE(20),1176);}
   else {assert.equal((bytes.toString().match(/<g filter=/g)||[]).length,4);assert.match(bytes.toString(),/<svg xmlns=/);}
  }
  await p.locator('#btn-setup-svg').tap();await p.locator('#choice-modal [data-choice-cancel]').last().tap();assert.equal(await p.evaluate(()=>window.saved.length),2);
  await p.locator('[data-choice-for=sm-f-result]').tap();await p.locator('#choice-modal').waitFor();await p.locator('[data-choice-value="1-0"]').tap();assert.equal(await p.locator('#sm-f-result').inputValue(),'1-0');
  await p.locator('#btn-setup-cancel').tap();
  await p.locator('#settings-toggle').tap();assert(await p.locator('h4').filter({hasText:/^Движок$/}).count());assert.equal(await p.locator('h4').filter({hasText:/Russian Draughts/}).count(),0);await p.locator('[data-choice-for=master-encoding]').tap();await p.locator('#choice-modal').waitFor();await p.locator('[data-choice-value=windows-1251]').tap();assert.equal(await p.locator('#master-encoding').inputValue(),'windows-1251');assert(await p.locator('#settings-modal').isVisible());
  await p.locator('#clear-review-cache').tap();await p.locator('#replace-modal').waitFor();await p.keyboard.press('Escape');assert(await p.locator('#settings-modal').isVisible());assert(!(await p.locator('#replace-modal').isVisible()));
  assert.deepEqual(errors,[]);await c.close();console.log('PASS R48 overshot and short touch flick, cell double tap, camera gap, FEN, PNG, SVG, dialogs, engine settings',width);
 }
}finally{await browser.close();}
