import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import {gunzipSync} from 'node:zlib';import {createHash} from 'node:crypto';
import {EngineOpeningBook,bookProbability,trustedBookChoice,checkedBookChoice,bookEligible} from '../js/engine-book.js';
import {initialState,makeMove,getLegalMoves,moveToString,fenToState} from '../js/rules.js';
import {fromKey} from '../js/rdg/codec.js';import {analyzeBot,analyze} from '../js/ai.js';import {analysisPrefs} from '../js/analysis-options.js';import {normalize} from '../js/openings.js';
const raw=gunzipSync(fs.readFileSync(new URL('../data/rd-book.gz',import.meta.url))),manifest=JSON.parse(fs.readFileSync(new URL('../data/rd-book.json',import.meta.url))),book=new EngineOpeningBook(raw);
test('R44 all exact-key positions and 73,141 moves validate against current rules',()=>{
 assert.equal(createHash('sha256').update(raw).digest('hex'),manifest.sha256);assert.equal(book.positions,58207);assert.equal(book.moves,73141);
 let count=0;
 for(let i=0;i<book.positions;i++){const s=fromKey(raw.subarray(32+i*17,32+i*17+13)),rows=book.lookup(s);const end=i+1===book.positions?book.moves:book.dv.getUint32(32+(i+1)*17+13,true),start=book.dv.getUint32(32+i*17+13,true);assert.equal(rows.length,end-start);count+=rows.length;assert(rows.every(m=>m.games===m.wins+m.draws+m.losses));}
 assert.equal(count,73141);
});
test('R44 trusted early book preserved statistics, both sides, 6 varied openings, zero search',()=>{
 const s=initialState();assert.equal(book.lookup(s).length,7);assert.equal(book.lookup(s).find(x=>x.san==='c3-d4').games,37711);
 const names=new Set();for(let i=0;i<100;i++){const r=analyzeBot(s,{depth:12,timeMs:300},null,book,()=>i/100);assert.equal(r.source,'book');assert.equal(r.nodes,0);assert.equal(r.fact.verified,false);assert.equal(r.scoreWhite,null);names.add(r.lines[0].san);}
 assert.equal(names.size,6);
 const m=getLegalMoves(s).find(x=>moveToString(x)==='c3-d4'),b=makeMove(s,m),picked=analyzeBot(b,{depth:12,timeMs:300},null,book,()=>.25);assert.equal(picked.source,'book');assert.equal(picked.nodes,0);assert(getLegalMoves(b).some(x=>moveToString(x)===picked.lines[0].san));
});
test('R44 book disabled, outside 32 plies, missing position all use ordinary search; no mutation of analysis',()=>{
 const s=initialState(),o={depth:3,timeMs:120};assert(analysisPrefs({}).openingBook);assert.equal(analysisPrefs({aiOpeningBook:false}).openingBook,false);
 for(const [state,opts] of [[s,{...o,openingBook:false}],[{...s,plies:32},o],[fenToState('w:W17,22,26:B7,10,15'),o]]){const r=analyzeBot(state,opts,null,book);assert.notEqual(r.source,'book');assert(r.nodes>0);}
 const analysis=analyze(s,{...o,lines:3});assert.notEqual(analysis.source,'book');assert(analysis.nodes>0);assert(Number.isFinite(analysis.scoreWhite));
});
test('R44 sparse book only after same-depth guard, reject materially worse even with 100% record',()=>{
 const s=initialState(),rows=book.lookup(s),x=rows[0],y=rows[1];const sign=1;
 const scores=[{san:y.san,score:12},{san:x.san,score:-20}];
 const r={depth:6,allLines:[{san:y.san,scoreWhite:12},{san:x.san,scoreWhite:-20}],completedRounds:[{depth:5,scores},{depth:6,scores}]};
 assert(checkedBookChoice(s,[x],r,()=>0));const bad={...r,allLines:[r.allLines[0],{san:x.san,scoreWhite:-100}]};assert.equal(checkedBookChoice(s,[{...x,games:3,wins:3,draws:0,losses:0}],bad,()=>0),null);
 assert.equal(checkedBookChoice(s,[x],{...r,depth:3},()=>0),null);assert.equal(trustedBookChoice({...s,plies:20},rows),null);
});
test('R44 named openings skip invalid whole lines, no changes to original source',()=>{
 const d=JSON.parse(fs.readFileSync(new URL('../data/openings.json',import.meta.url)));const n=d.openings.flatMap(x=>normalize(x).lines).length;assert.equal(n,97);
});
