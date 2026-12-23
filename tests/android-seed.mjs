import {chromium} from 'playwright-core';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import assert from 'node:assert/strict';
const root=resolve('android/build/stage/web'),host='https://appassets.androidplatform.net';
const browser=await chromium.launch({args:['--no-sandbox','--disable-dev-shm-usage','--no-proxy-server']});
try{
 const context=await browser.newContext({serviceWorkers:'block'});let failed=false,maxChunk=0,seen=new Map();
 await context.route('**/*',async r=>{
   const u=new URL(r.request().url());if(u.origin!==host)return r.abort();
   if(u.pathname==='/fixture')return r.fulfill({contentType:'text/html',body:'<!doctype html><title>seed</title>'});
   if(u.pathname==='/data/library-0002.json'&&!failed){failed=true;return r.fulfill({status:503,body:'Simulated shutdown'});}
   try{const f=resolve(root,'.'+u.pathname);assert(f.startsWith(root+'/'));const b=await readFile(f);
     if(u.pathname.includes('library-')){maxChunk=Math.max(maxChunk,b.length);seen.set(u.pathname,(seen.get(u.pathname)||0)+1);}
     await r.fulfill({status:200,body:b,contentType:extname(f)==='.js'?'text/javascript':'application/json'});
   }catch{await r.fulfill({status:404,body:'Not found'});}
 });
 const page=await context.newPage();await page.goto(host+'/fixture');
 const first=await page.evaluate(async()=>{
   const m=await import('/js/idb.js');let error;try{await m.idbSeedIfEmpty();}catch(e){error=e.message;}
   return {error,count:await m.idbCount('libraryGames'),marker:(await m.idbGet('kv','builtin-library-seed-v5')).value.next};
 });
 assert(first.error);assert.equal(first.count,256);assert.equal(first.marker,2);
 const final=await page.evaluate(async()=>{
   const m=await import('/js/idb.js');await m.idbSeedIfEmpty();const count=await m.idbCount('libraryGames');
   const lib=await import('/js/library.js');const rows=await lib.getLibraryStats('w:W21-32:B1-12');
   return {count,rows,marker:(await m.idbGet('kv','builtin-library-seed-v5')).value};
 });
 assert.equal(final.count,11368);assert(final.marker.complete);
 assert.equal(seen.get('/data/library-0000.json'),1);assert.equal(seen.get('/data/library-0001.json'),1);
 const original=JSON.parse(await readFile('data/games.json','utf8')).games;
 const expected=original.reduce((n,g)=>n+g.plies.filter(p=>p.fen==='w:W21-32:B1-12').length,0);
 assert.equal(final.rows.reduce((n,r)=>n+r.total,0),expected);
 console.log('PASS interrupted seed resumed at chunk 2, exact',final.count,'games, max chunk',maxChunk,'bytes, exact root stats',expected);
}finally{await browser.close();}
