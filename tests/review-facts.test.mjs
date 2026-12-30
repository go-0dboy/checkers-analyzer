import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {fenToState,makeMove,getLegalMoves,moveToString,stateToFEN,toPosition} from '../js/rules.js';
import {installSmall,installDense4,verifiedTablebase} from '../js/verified-tablebase.js';
import {analyze,reviewPosition} from '../js/ai.js';
import {scoreFact,formatOutcome,exactFact,outcomeReason,captureCertificate,proveMove,proveWithin,makeReviewBudget} from '../js/review-facts.js';
import {reviewText,continuationHTML} from '../js/game-review.js';
import {classifyMove} from '../js/move-quality.js';
const buf=n=>gunzipSync(readFileSync(new URL('../data/'+n,import.meta.url)));
await installSmall(buf('rd-tb-123.gz'));
const dense=buf('rd-tb-4.gz');await installDense4(dense.buffer.slice(dense.byteOffset,dense.byteOffset+dense.byteLength));
const move=(s,san)=>{const m=getLegalMoves(s).find(x=>moveToString(x)===san);assert(m,san);return m;};
const ample=()=>({nodes:0,cap:100000,deadline:performance.now()+2000});
test('R16 exact per-move WDL and DTM include the candidate move; unknown zero not draw',()=>{
 const s=fenToState('W:W23:B9'),r=analyze(s,{depth:64,timeMs:100,lines:1});
 assert(r.exact&&r.nodes===0);assert.deepEqual(r.fact,exactFact(1,'tablebase',5));
 assert.equal(r.allLines.length,2);assert.equal(r.allLines[0].san,'e3-d4');
 assert.deepEqual(r.allLines[1].fact,exactFact(0,'tablebase'));
 assert.equal(formatOutcome(r.fact,r.scoreWhite,true),'Б+5п');
 assert.match(formatOutcome(r.allLines[1].fact,0),/Ничья по базе/);
 assert.equal(formatOutcome(scoreFact(0),0),'Оценка 0.00');
 assert.equal(scoreFact(0).wdl,null);
 assert.equal(formatOutcome(scoreFact(-98998),-98998,true),'Ч+?');
 const q=reviewPosition(s,makeMove(s,move(s,'e3-f4')),{depth:12,timeMs:100,lines:1});
 assert.equal(q.grade.type,'miss');assert.equal(q.grade.onlyOutcome,'win');
 assert.equal(q.grade.playedFact.wdl,0);assert.equal(q.grade.bestFact.plies,5);
 assert.equal(outcomeReason(q.grade,'w'),'Упущенный выигрыш → ничья');
 assert(q.grade.playedPV.split(' ').length>1); // outside displayed MultiPV
 assert.equal(q.reviewRevision,22);
});
test('R16 exact loss, draw preservation, a slower win is not a blunder; both colors',()=>{
 const s=fenToState('W:WK23:BK13,K32'),a=reviewPosition(s,makeMove(s,move(s,'e3-a7')),{depth:12,timeMs:100,lines:3});
 assert.equal(a.grade.bestFact.wdl,0);assert.deepEqual(a.grade.playedFact,exactFact(-1,'tablebase',4));
 assert.equal(outcomeReason(a.grade,'w'),'Потеря ничьей → поражение');
 const x=fenToState('W:WK1,K4,K27:BK28'),b=reviewPosition(x,makeMove(x,move(x,'h8-d4')),{depth:12,timeMs:100,lines:3});
 assert.equal(b.grade.bestFact.plies,3);assert.equal(b.grade.playedFact.plies,5);assert.equal(b.grade.loss,0);
 assert.match(outcomeReason(b.grade,'w'),/на 2 полух. дольше/);
 assert.equal(outcomeReason({bestFact:exactFact(-1,'tablebase',7),playedFact:exactFact(0,'tablebase')},'b'),'Упущенный выигрыш → ничья');
 const over=fenToState('W:W23:B9');over.reversiblePly=30;const d=analyze(over);
 assert(d.over&&d.exact&&d.fact.wdl===0&&d.fact.source==='clock');
});
test('R16 an estimated score never becomes a verified WDL transition',()=>{
 const f=classifyMove({best:98996,actual:0,count:2,bestFact:exactFact(1,'tablebase',5),actualFact:scoreFact(0)});
 assert.notEqual(f.type,'miss');
 assert.equal(outcomeReason({bestFact:exactFact(1,'tablebase',5),playedFact:scoreFact(0)},'w'),'После сыгранного хода выигрыш не подтверждён');
 assert.equal(formatOutcome(scoreFact(98996),98996),'Выигрыш белых по оценке поиска');
});
test('R16 mandatory-reply material certificate checks every defense, not only engine PV',()=>{
 const s=fenToState('b:W10-11,17-18,22:B9,12-13');
 const c=captureCertificate(s,move(s,'b6-c5'),ample());
 assert.deepEqual([c.gain,c.lost,c.taken,c.sacrifice],[2,1,3,true]);
 assert.equal(c.pv,'b6-c5 d4:b6 a5:c7:e5:g7');
 const q=fenToState('w:W12,18,20-23,26:B5,9-11,13-14');
 const t=captureCertificate(q,move(q,'d4-e5'),ample());assert.equal(t.replies,3);assert.equal(t.gain,-2);
 const bad=fenToState('w:W11,19,31:B1,10,12,17');
 const z=captureCertificate(bad,move(bad,'f4-g5'),ample());assert.equal(z.gain,-1);assert.equal(z.pv,'f4-g5 h6:f4');
 const incomplete=captureCertificate(s,move(s,'b6-c5'),{nodes:0,cap:1,deadline:performance.now()+1000});assert.equal(incomplete,null);
});
test('R16 finite proof finds shortest five-ply win outside four-piece base; absence is not draw',()=>{
 const s=fenToState('w:W7,9,30-31:BK16'),m=move(s,'c1-b2');
 assert.equal(verifiedTablebase.probeScore(toPosition(s)),null);
 const proof=proveMove(s,m,scoreFact(98997),ample());
 assert.equal(proof.verified,true);assert.equal(proof.plies,5);assert.equal(proof.shortest,true);
 assert.equal(proof.source,'proof');
 assert(proof.pv);let leaf=s;for(const san of proof.pv.split(' '))leaf=makeMove(leaf,move(leaf,san));assert.equal(getLegalMoves(leaf).length,0);assert.equal(leaf.turn,'b');
 assert.equal(proveWithin(makeMove(s,m),'w',3,ample()),false);
 assert.equal(proveWithin(s,'w',12,{nodes:0,cap:0,deadline:performance.now()+1000}),null);
 const unproved=proveMove(s,m,scoreFact(98997),{nodes:0,cap:0,deadline:performance.now()+1000});
 assert.equal(unproved.verified,false);assert.equal(unproved.plies,null);
});
test('R34 full compulsory king capture preserves the verified five-ply win',()=>{
 const s=fenToState('w:W9,16,20,23:BK32'),m=move(s,'b6-c7'),child=makeMove(s,m);
 assert.deepEqual(getLegalMoves(child).map(moveToString),['g1:b6:d8']);
 const defence=makeMove(child,move(child,'g1:b6:d8'));
 assert.deepEqual(verifiedTablebase.probeRaw(toPosition(defence)),{wdl:1,dtm:3});
 const proof=proveMove(s,m,scoreFact(98997),ample());
 assert.equal(proof.verified,true);assert.equal(proof.plies,5);
 assert.equal(proof.pv,'b6-c7 g1:b6:d8 g5-f6 d8:g5 h4:f6');
 const r=reviewPosition(s,child,{depth:16,timeMs:800,lines:3,reviewMode:'deep'});
 assert.equal(r.grade.playedFact.verified,true);assert.equal(r.grade.playedFact.wdl,1);
});
test('R16 review renders distinct labels and two independently folded lines',()=>{
 const s=fenToState('w:W23:B9'),r=reviewPosition(s,makeMove(s,move(s,'e3-f4')),{depth:12,timeMs:100,lines:1,reviewMode:'detail'});
 const text=reviewText(r.grade,'w');
 assert.match(text.reason,/могли выиграть.*будет ничья/);assert.match(text.actual,/Ничья/);assert.match(text.best,/3 своих хода/);
 assert(text.refutation.startsWith('e3-f4'));
 const best=continuationHTML(r.grade.bestPV,s,'review',0,'0:best',false,false,'Лучший: ');
 const actual=continuationHTML(text.refutation,s,'review',0,'0:refutation',true,false,'Почему ошибка: ',true);
 assert.match(best,/data-review-alternative/);assert.match(actual,/data-review-refutation/);assert.match(actual,/data-pv-key="0:refutation" open/);
 assert(!best.includes(' open>'));
});
test('R16 review integrates bounded proof and does not call a winning sacrifice a mistake',()=>{
 const s=fenToState('w:W7,9,30-31:BK16'),m=move(s,'c1-b2');
 const r=reviewPosition(s,makeMove(s,m),{depth:16,timeMs:800,lines:3,reviewMode:'deep'});
 assert.equal(r.grade.bestSan,'c1-b2');assert.equal(r.grade.bestFact.source,'proof');
 assert.equal(r.grade.bestFact.plies,5);assert.equal(r.grade.playedFact.verified,true);
 assert.equal(r.grade.playedTactic.gain,-2);assert.equal(r.grade.combo43.played.lost,3);assert.equal(r.grade.combo43.played.bridges,1);assert(r.grade.combo43.played.terminal);assert.match(reviewText(r.grade,'w').playedTactic,/жертвуют 3 фигуры.*Выигрыш доказан/);
 assert(!reviewText(r.grade,'w').refutation);
 assert.equal(r.grade.bestPV,'c1-b2 g5:d8:a5 b2-c3 a5:d2 e1:c3');
 assert.equal(r.result.fact.shortest,false); // other root moves not solved
});
