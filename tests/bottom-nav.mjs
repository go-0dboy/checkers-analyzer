import {chromium} from 'playwright-core';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import assert from 'node:assert/strict';
const root=resolve(process.argv[2]||'android/build/stage/web');
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.gz':'application/gzip'};
const browser=await chromium.launch({...(process.env.CHROMIUM?{executablePath:process.env.CHROMIUM}:{}),args:['--no-sandbox','--disable-dev-shm-usage','--no-proxy-server']});
try{
 for(const [width,height] of [[320,568],[360,640],[390,800],[430,932],[1280,800]]){
  const context=await browser.newContext({viewport:{width,height},isMobile:width<921,hasTouch:width<921,serviceWorkers:'block'});
  await context.route('**/*',async r=>{
   const u=new URL(r.request().url());if(u.origin!=='https://appassets.androidplatform.net')return r.abort();
   try{const path=resolve(root,'.'+u.pathname);assert(path.startsWith(root+'/'));await r.fulfill({status:200,body:await readFile(path),headers:{'content-type':mime[extname(path)]||'application/octet-stream'}});}catch{await r.fulfill({status:404,body:'Not found'});}
  });
  const p=await context.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
  await p.addInitScript(()=>{
  // Direct replacement now prompts before discarding existing moves. This
  // fixture accepts only direct file/paste/setup replacements, not library/base dialogs.
  setInterval(()=>{const m=document.getElementById('replace-modal'),t=document.getElementById('replace-title')?.textContent||'';if(m&&!m.hidden&&(/из (файла|буфера обмена|текста PDN)/.test(t)||t==='Применить новую позицию?'))document.getElementById('replace-accept')?.click();},30);
localStorage.setItem('ru-checkers-analyzer:prefs',JSON.stringify({theme:'teal',board:'ocean',analysisOn:false,orientFix:3}));window.CheckersAndroid={ready(){window.ready=true;},startupError(e){window.err=e;},paste(){return '';}};});
  await p.goto('https://appassets.androidplatform.net/index.html');await p.waitForFunction(()=>window.ready===true);
  const check=async(expected)=>{
    const result=await p.evaluate(()=>{
      const rect=s=>{const r=document.querySelector(s).getBoundingClientRect();return {x:r.x,y:r.y,right:r.right,bottom:r.bottom,width:r.width,height:r.height};};
      const nav=rect('#bottom-nav'),board=rect('#board'),ctrl=rect(document.body.classList.contains('setup-mode')?'#setup-tools':'#controls'),col=rect('#side-right');
      const items=[...document.querySelectorAll('#bottom-nav .bottom-item')].map(el=>({id:el.id,label:el.textContent.trim(),box:el.getBoundingClientRect().toJSON(),scroll:el.querySelector('.bottom-label').getBoundingClientRect().width}));
      const historyButtons=[...document.querySelectorAll('#controls .ctrl-btn')].map(el=>({id:el.id,box:el.getBoundingClientRect().toJSON()}));
      return {nav,board,ctrl,col,items,historyButtons,active:[...document.querySelectorAll('#bottom-tabs [aria-selected="true"]')].map(b=>b.dataset.tab),visible:[...document.querySelectorAll('#side-right .panel:not([hidden])')].map(el=>el.id),headers:[...document.querySelectorAll('#side-right .panel-head')].filter(el=>el.getBoundingClientRect().height).length,scroll:document.documentElement.scrollHeight};
    });
    assert.equal(result.items[0].id,'menu-toggle');assert.equal(result.items.at(-1).id,'settings-toggle');
    assert.equal(result.items.length,expected+2);assert.equal(result.active.length,1);assert.deepEqual(result.visible,result.active);
    assert.equal(result.headers,0);assert(result.ctrl.bottom<=result.board.y+1);assert(result.nav.bottom<=height+1&&result.nav.bottom>=height-1);
    assert(result.col.bottom<=result.nav.y+1);
    assert(result.col.height>30,JSON.stringify(result));
    assert(result.items.every(i=>i.box.x>=0&&i.box.right<=width+1&&i.box.height>=48&&i.scroll<=i.box.width+1),JSON.stringify(result.items));
    assert(result.items.every((i,j)=>j===0||i.box.x>=result.items[j-1].box.right-1));
    assert(result.scroll<=height+1);
    if(width<921){
      assert(result.board.bottom<=result.col.y+1);
      const h=result.historyButtons;
      if(h[0].box.width){
        assert.deepEqual(h.map(x=>x.id),['btn-new','btn-start','btn-prev','btn-next','btn-end','btn-flip']);
        assert(h.every(x=>x.box.left>=0&&x.box.right<=width&&x.box.top===h[0].box.top&&x.box.height>=40),JSON.stringify(h));
        assert(h[2].box.right<=width/2-20&&h[3].box.left>=width/2+20,JSON.stringify(h));
        assert(Math.abs(h[2].box.right+h[3].box.left-width)<1.1);
        assert(h.every((x,i)=>i===0||x.box.left>=h[i-1].box.right));
      }
    }
   };
   await check(6);
   // All actual tabs can be reached without an intermediate horizontal tab row.
   for(const id of ['library-panel','openings-panel','gamesdb-panel','analysis-panel','review-panel','notation-panel']){
     await p.locator('[data-tab="'+id+'"]').click();assert(await p.locator('#'+id).isVisible());await check(6);
   }
   await p.locator('#menu-toggle').click();
   assert(await p.locator('#main-menu').isVisible());
   const placement=await p.evaluate(()=>{const m=document.querySelector('#main-menu').getBoundingClientRect(),b=document.querySelector('#bottom-nav').getBoundingClientRect();return m.bottom<b.top&&m.top>=0&&m.left>=0&&m.right<=innerWidth;});assert(placement);
   if(width===390)await p.screenshot({path:'/tmp/r29-menu.png'});
   await p.locator('[data-action="setup"]').click();await check(1);
   assert.equal(await p.locator('#controls').isVisible(),false);
   if(width===390||width===1280){
    const click=async el=>width===390?el.tap():el.click();
    const cell=sq=>p.locator('#board .square[data-sq="'+sq+'"]');
    const choose=async tool=>click(p.locator('[data-tool="'+tool+'"]'));
    const type=async sq=>cell(sq).locator('.piece').evaluateAll(es=>es.map(el=>[el.classList.contains('white')?'w':'b',el.classList.contains('king')]).map(([c,k])=>k?c.toUpperCase():c)[0]||null);
    const fen=()=>p.locator('#setup-fen-text').textContent();
    const original=await fen();
    await p.locator('[data-tool=erase]').dblclick();const empty=await fen();
    const squares=await p.evaluate(async()=>{const r=await import('/js/rules.js');const dark=Array.from({length:64},(_,i)=>i).filter(r.isDarkSquare);return {middle:dark.find(i=>r.rankOf(i)===3),whiteEnd:dark.find(i=>r.rankOf(i)===7),blackEnd:dark.find(i=>r.rankOf(i)===0),light:Array.from({length:64},(_,i)=>i).find(i=>!r.isDarkSquare(i))};});
    for(const tool of ['w','b','W','B']){
      await choose(tool);await click(cell(squares.middle));assert.equal(await type(squares.middle),tool);assert.notEqual(await fen(),empty);
      await click(cell(squares.middle));assert.equal(await type(squares.middle),null);assert.equal(await fen(),empty);
    }
    await choose('w');await click(cell(squares.whiteEnd));assert.equal(await type(squares.whiteEnd),'W');await click(cell(squares.whiteEnd));assert.equal(await type(squares.whiteEnd),null);
    await choose('b');await click(cell(squares.blackEnd));assert.equal(await type(squares.blackEnd),'B');await click(cell(squares.blackEnd));assert.equal(await type(squares.blackEnd),null);
    await choose('w');await click(cell(squares.middle));await choose('B');await click(cell(squares.middle));assert.equal(await type(squares.middle),'B');
    await choose('erase');await click(cell(squares.middle));assert.equal(await type(squares.middle),null);await click(cell(squares.middle));assert.equal(await fen(),empty);
    await choose('w');await click(cell(squares.light));assert.equal(await fen(),empty);
    // Initial position still edits normally, Cancel returns the board unchanged.
    await click(p.locator('#btn-setup-initial'));assert.equal(await fen(),original);
    console.log('PASS setup toggle, promotion, replacement, eraser, light cells and FEN',width);
   }
   await p.locator('#btn-setup-cancel').click();await check(6);
   await p.locator('#menu-toggle').click();await p.locator('[data-toggle="play-menu"]').click();await p.locator('[data-action="play-wb"]').click();await check(1);
   assert(await p.locator('#bot-controls').isVisible());
   await p.locator('#menu-toggle').click();await p.locator('[data-action="analyze"]').click();await check(6);
   if(width===390){
    // Disabling a tab and moving another in Settings should affect only the bottom row.
    await p.locator('#settings-toggle').click();await p.locator('[data-panel="library"]').uncheck();
    await p.locator('[data-order-for="review"] [data-order="up"]').click();
    await p.locator('#settings-modal [data-close]').click();await check(5);
    const order=await p.locator('#bottom-tabs [data-tab]').evaluateAll(els=>els.map(e=>e.dataset.tab));
    assert(!order.includes('library-panel'));assert(order.indexOf('review-panel')<order.indexOf('analysis-panel'));
    await p.locator('#settings-toggle').click();await p.locator('[data-pref="showCoordinates"]').uncheck();
    await p.locator('#settings-modal [data-close]').click();await check(5);
    await p.screenshot({path:'/tmp/r29-no-coords.png'});
   }
   assert.deepEqual(errors,[]);
   await context.close();
   console.log('PASS bottom tabs, menu, controls, setup and game',width,height);
 }
}finally{await browser.close();}
