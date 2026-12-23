import test from 'node:test';import assert from 'node:assert/strict';
import fs from 'node:fs';import zlib from 'node:zlib';
import rd from '../js/vendor/rd-engine.js';
import * as E from '../js/rules.js';
import {analyze,gradeMove,toPosition,fromPosition,legalMoveMap,evaluate} from '../js/ai.js';
import {installSmall,installDense4,verifiedTablebase,tablebaseRevision,clearDense4} from '../js/verified-tablebase.js';
import {parsePDN,generatePDN} from '../js/pdn.js';
import {GameHistory} from '../js/history.js';
import {analysisPrefs,normalizeAnalysisOptions} from '../js/analysis-options.js';
const raw=zlib.gunzipSync(fs.readFileSync(new URL('../data/rd-tb-123.gz',import.meta.url)));
await installSmall(raw);
let seed=1234;const rand=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/2**32};
const sq=rd.SQUARE_NAMES.map(E.nameToIdx), pcs=[null,'w','W','b','B'];
const state=fen=>fromPosition(rd.parsePosition(fen));
function check(s){
  const p=toPosition(s),list=new rd.MoveList(),map=legalMoveMap(s);rd.generateAllMoves(p,p.sideToMove,list);
  assert.deepEqual(new Set(Array.from({length:list.count},(_,i)=>list.lo[i]+':'+list.hi[i])),new Set(map.keys()),E.stateToFEN(s));
  assert.deepEqual(fromPosition(p).board,s.board);
  for(let i=0;i<list.count;i++){
    const m=map.get(list.lo[i]+':'+list.hi[i]);p.doMove64(list.lo[i],list.hi[i]);
    const next=E.makeMove(s,m);
    assert.deepEqual(fromPosition(p).board,next.board);assert.equal(fromPosition(p).turn,next.turn);
    p.undoMove();assert.deepEqual(fromPosition(p).board,s.board);
  }
}
test('generator parity and make/undo: seeded play and dispersed kings',()=>{
 let n=0;
 for(let g=0;g<100;g++){let s=E.initialState();for(let ply=0;ply<100;ply++){check(s);n++;const l=E.getLegalMoves(s);if(!l.length)break;s=E.makeMove(s,l[Math.floor(rand()*l.length)]);}}
 for(let g=0;g<10000;g++){const board=Array(64).fill(null);for(let c=0;c<2;c++){let count=1+Math.floor(rand()*12);while(count){const i=Math.floor(rand()*32);if(board[sq[i]])continue;const king=rand()<.5||(c===0?i<4:i>=28);board[sq[i]]=pcs[1+c*2+Number(king)];count--;}}check(E.createState(board,rand()<.5?'w':'b'));n++;}
 assert(n>=15000);console.log('Parity positions:',n);
});
test('initial analysis sorts white scores, gives executable PV and best move',()=>{
 const s=E.initialState(),r=analyze(s,{depth:4,timeMs:2000,lines:10});assert.equal(r.depth,4);assert.equal(r.lines.length,7);
 assert(r.nodes>0);assert(r.lines.every((l,i)=>!i||r.lines[i-1].scoreWhite>=l.scoreWhite));
 for(const l of r.lines){assert(E.getLegalMoves(s).some(m=>JSON.stringify(m)===JSON.stringify(l.move)));let cur=s;for(const notation of l.pv.split(' ')){const m=E.getLegalMoves(cur).find(x=>E.moveToString(x)===notation);assert(m,notation);cur=E.makeMove(cur,m);}}
 const b=E.makeMove(s,r.lines[0].move),r2=analyze(b,{depth:3,timeMs:1000,lines:10});
 assert(r2.lines.every((l,i)=>!i||r2.lines[i-1].scoreWhite<=l.scoreWhite));
 assert.equal(gradeMove(s,b,{depth:4,timeMs:2000}).loss,0);
 assert.equal(gradeMove(s,s),null);
});
test('forced captures, promotion, two kings and terminal loss',()=>{
 for(const [fen,route] of [['W:Wc3:Bb4','c3:a5'],['W:Wa1:Bb2,d4','a1:c3:e5'],['W:WKc3:Bb4','c3:a5'],['B:WKe5,e3:Bg7,Kg1','g1:d4:f6']]){
   const s=state(fen),r=analyze(s,{depth:4,timeMs:1000});assert(r.lines.length,fen);
   const map=E.getLegalMoves(s).map(E.moveToString);assert(map.includes(r.lines[0].san));
   if(fen!=='B:WKe5,e3:Bg7,Kg1')assert.equal(r.lines[0].san,route);
   else assert.equal(r.lines[0].move.captures.length,2);
 }
 const two=state('W:WKc3:BKb4');assert(!E.getGameStatus(two).over);assert(analyze(two,{depth:3,timeMs:1000}).scoreWhite>90000);
 const lost=analyze(state('B:Wc3:B'),{depth:3});assert(lost.over);assert.equal(lost.scoreWhite,100000);
});
test('all root moves full-window and analysis knowledge cannot alter ordering',()=>{
 const s=E.initialState(),a=analyze(s,{depth:3,timeMs:3000}),b=analyze(s,{depth:3,timeMs:3000},{book:[{from:0,to:1}],stats:[{from:0,to:1,total:99999,w:99999}]});
 assert.equal(a.depth,b.depth);assert.deepEqual(a.lines.map(x=>[x.san,x.scoreWhite]),b.lines.map(x=>[x.san,x.scoreWhite]));
});
test('new search parameters, fixed strategic evaluation, SinglePV and MultiPV',()=>{
 const s=E.initialState(),normal=evaluate(s);
 const opts=normalizeAnalysisOptions({depth:999,timeMs:-100,lines:999,hashMb:999,useTablebase:false});
 assert.deepEqual(opts,{depth:32,timeMs:1,lines:12,hashMb:8,useTablebase:false});
 assert.equal(analysisPrefs({aiWeights:{adv:999},aiLines:3,aiHashMb:16}).lines,3);
 const a=analyze(s,{depth:4,timeMs:2000,lines:1,hashMb:4,useTablebase:false});
 const b=analyze(s,{depth:4,timeMs:2000,lines:3,hashMb:16,useTablebase:false});
 assert.equal(a.evaluator,'strategic');assert.equal(a.lines.length,1);assert.equal(a.hashMb,4);
 assert.equal(b.lines.length,3);assert.equal(b.hashMb,16);assert.equal(b.useTablebase,false);
 assert(a.depth===4&&b.depth===4);assert.equal(evaluate(s),normal);
 assert.equal(a.scoreWhite,b.scoreWhite);
});
test('same packed outcome keeps distinct full UI routes',()=>{
 const s=E.fenToState('w:WK2,K8-10,26,K27,K32:BK13,15,K24-25');
 const all=E.getLegalMoves(s),a=all.find(m=>E.moveToString(m)==='g7:d4:a1'),b=all.find(m=>E.moveToString(m)==='g7:c3:a1');
 assert(a&&b);assert.deepEqual(E.encode(s,a),E.encode(s,b));assert.deepEqual(E.makeMove(s,a),E.makeMove(s,b));
});
test('reversible counter follows upstream transition and undo/clone',()=>{
 let s=state('W:WKa1:BKh8'); s.reversiblePly=27;
 // Pick an actual quiet move in a non-capturing position.
 s=state('W:WKa1:BKh6');s.reversiblePly=27;
 const m=E.getLegalMoves(s).find(m=>!m.isCapture);assert(m);
 const n=E.makeMove(s,m);assert.equal(n.reversiblePly,28);assert.equal(E.toPosition(n).reversiblePly,28);
 assert.equal(E.cloneState(n).reversiblePly,28);
 let cap=state('W:WKc3:Bb4');cap.reversiblePly=28;
 assert.equal(E.makeMove(cap,E.getLegalMoves(cap)[0]).reversiblePly,0);
});
test('tablebase option takes effect and changes search cache context',()=>{
 const s=state('W:WKc3:Bb4,e7');
 const on=analyze(s,{depth:3,timeMs:1000,useTablebase:true});
 const off=analyze(s,{depth:3,timeMs:1000,useTablebase:false});
 assert(on.tbHits>0);assert.equal(off.tbHits,0);
 assert.equal(on.useTablebase,true);assert.equal(off.useTablebase,false);
});
test('tiny budget yields legal fallback and never claims partial depth',()=>{
 const s=E.initialState();for(let i=0;i<5;i++){const r=analyze(s,{depth:32,timeMs:1});assert(r.lines.length);assert(r.timeMs<500);assert(r.lines.every(l=>E.getLegalMoves(s).some(m=>E.moveToString(m)===l.san)));if(!r.depth)assert.equal(gradeMove(s,E.makeMove(s,r.lines[0].move),{depth:32,timeMs:1})?.loss??0,0);}
});
test('PDN comments and variants survive engine analysis',()=>{
 const p=parsePDN('[Event "Integration"]\n[Result "*"]\n\n1. a3-b4 {note} (1. c3-d4) b6-a5 *');
 assert.equal(p.skipped.length,0);const h=new GameHistory({state:p.rootState});h.loadFromTree(p.rootState,p.tree);
 const before=generatePDN(h,p.headers);analyze(h.root.state,{depth:2,timeMs:1000});assert.equal(generatePDN(h,p.headers),before);
 const again=parsePDN(before);assert.equal(again.skipped.length,0);assert.equal(again.tree.length,2);
});
test('verified tablebase rejects corruption, respects DTM and terminal',async()=>{
 const p=toPosition(state('W:WKc3:Bb4'));const score=verifiedTablebase.probeScore(p);assert(score&&score.wdl===1);
 p.reversiblePly=30;assert.equal(verifiedTablebase.probeScore(p),null);
 const bad=Buffer.from(raw);bad[0]^=1;await assert.rejects(()=>installSmall(bad));
 await assert.rejects(()=>installDense4(new Blob([new Uint8Array(10)])));
});
