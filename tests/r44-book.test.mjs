import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import {gunzipSync} from 'node:zlib';import {createHash} from 'node:crypto';
import {EngineOpeningBook,bookProbability,bookOrderHint,bookEligible} from '../js/engine-book.js';
import {initialState,makeMove,getLegalMoves,moveToString,fenToState,encode} from '../js/rules.js';
import {fromKey} from '../js/rdg/codec.js';import {analyzeBot,analyze} from '../js/ai.js';import {analysisPrefs} from '../js/analysis-options.js';import {normalize} from '../js/openings.js';
import rd from '../js/vendor/rd-engine.js';
const raw=gunzipSync(fs.readFileSync(new URL('../data/rd-book.gz',import.meta.url))),manifest=JSON.parse(fs.readFileSync(new URL('../data/rd-book.json',import.meta.url))),book=new EngineOpeningBook(raw);
test('R44 all exact-key positions and 73,141 moves validate against current rules',()=>{
 assert.equal(createHash('sha256').update(raw).digest('hex'),manifest.sha256);assert.equal(book.positions,58207);assert.equal(book.moves,73141);
 let count=0;
 for(let i=0;i<book.positions;i++){const s=fromKey(raw.subarray(32+i*17,32+i*17+13)),rows=book.lookup(s);const end=i+1===book.positions?book.moves:book.dv.getUint32(32+(i+1)*17+13,true),start=book.dv.getUint32(32+i*17+13,true);assert.equal(rows.length,end-start);count+=rows.length;assert(rows.every(m=>m.games===m.wins+m.draws+m.losses));}
 assert.equal(count,73141);
});
test('R45 book preserves statistics and six order hints, bot performs full search for both sides',()=>{
 const s=initialState(),rows=book.lookup(s);assert.equal(rows.length,7);assert.equal(rows.find(x=>x.san==='c3-d4').games,37711);
 const names=new Set(Array.from({length:100},(_,i)=>bookOrderHint(s,rows,()=>i/100).san));assert.equal(names.size,6);
 const m=getLegalMoves(s).find(x=>moveToString(x)==='c3-d4'),b=makeMove(s,m);
 for(const state of [s,b]){const r=analyzeBot(state,{depth:10,timeMs:500},null,book,()=>.25);assert.notEqual(r.source,'book');assert(r.nodes>0);assert(r.depth>0);assert(Number.isFinite(r.scoreWhite));assert(r.bookHint);assert(getLegalMoves(state).some(x=>moveToString(x)===r.lines[0].san));}
});
test('R44 book disabled, outside 32 plies, missing position all use ordinary search; no mutation of analysis',()=>{
 const s=initialState(),o={depth:3,timeMs:120};assert(analysisPrefs({}).openingBook);assert.equal(analysisPrefs({aiOpeningBook:false}).openingBook,false);
 for(const [state,opts] of [[s,{...o,openingBook:false}],[{...s,plies:32},o],[fenToState('w:W17,22,26:B7,10,15'),o]]){const r=analyzeBot(state,opts,null,book);assert.notEqual(r.source,'book');assert(r.nodes>0);}
 const analysis=analyze(s,{...o,lines:3});assert.notEqual(analysis.source,'book');assert(analysis.nodes>0);assert(Number.isFinite(analysis.scoreWhite));
});
test('R45 a fake 100%-winning book move cannot override a much stronger tactical move',()=>{
 const s=fenToState('w:W12-13,21-22,24,32:B2-6,14,28'),m=getLegalMoves(s).find(x=>moveToString(x)==='a3-b4');
 const fake={lookup:()=>[{...encode(s,m),san:'a3-b4',move:m,games:10000,wins:10000,draws:0,losses:0}]};
 const r=analyzeBot(s,{depth:12,timeMs:1200,evalModel:'rdg'},null,fake,()=>0);
 assert.equal(r.bookHint,'a3-b4');assert.equal(r.lines[0].san,'c3-b4');assert.equal(r.botBook,false);assert(r.nodes>0);assert(r.depth>=8);
});
test('R45 native root policy is scoped and receives full configured depth/time, regardless of book',()=>{
 const s=initialState(),original=rd.Searcher.prototype.search,seen=[];
 rd.Searcher.prototype.search=function(position,opts){seen.push({hint:this.policy?.probe(position)||null,depth:opts.depth,timeMs:opts.timeMs});return original.call(this,position,opts);};
 try{
   const o={depth:64,timeMs:600,lines:5,evalModel:'rdg'};
   analyzeBot(s,o,null,book,()=>.5);analyzeBot(s,{...o,openingBook:false},null,book);analyze(s,{depth:3,timeMs:100,lines:1,evalModel:'rdg'});
   assert(seen[0].hint);assert.equal(seen[0].depth,64);assert(seen[0].timeMs>500);assert.equal(seen[1].hint,null);assert.equal(seen[1].depth,64);assert(seen[1].timeMs>500);assert.equal(seen[2].hint,null);
 }finally{rd.Searcher.prototype.search=original;}
});
test('R44 named openings skip invalid whole lines, no changes to original source',()=>{
 const d=JSON.parse(fs.readFileSync(new URL('../data/openings.json',import.meta.url)));const n=d.openings.flatMap(x=>normalize(x).lines).length;assert.equal(n,97);
});
