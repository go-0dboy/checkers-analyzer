import test from 'node:test';
import assert from 'node:assert/strict';
import {initialState,fenToState,getLegalMoves,makeMove,moveToString} from '../js/rules.js';
import {captureCertificate,tacticalContextFor,tacticalInfo,isCombination,isTacticalEvent,scoreFact,exactFact} from '../js/review-facts.js';
import {reviewPosition} from '../js/ai.js';
import {reviewText,reconcileReview} from '../js/game-review.js';
import {visibleGrade} from '../js/move-quality.js';
const budget=()=>({nodes:0,cap:100000,deadline:performance.now()+2000});
const mv=(s,san)=>{const m=getLegalMoves(s).find(m=>moveToString(m)===san);assert(m,san);return m;};
function line(s,text){
 const nodes=[{state:s,move:null}];
 for(const san of text.split(' ')){const m=mv(s,san);s=makeMove(s,m);nodes.push({state:s,move:m});}
 return nodes;
}
function cert(nodes,i){return captureCertificate(nodes[i].state,nodes[i+1].move,budget(),tacticalContextFor(nodes,i));}
function grade(c,turn,type='best'){return {type,turn,playedTactic:c,bestTactic:c,playedSan:'same',bestSan:'same',playedFact:scoreFact(0),bestFact:scoreFact(0),playedWhite:0,bestWhite:0};}

test('R18 actual screenshot: exchange of two men, forced e3:c5 never a combination',()=>{
 const nodes=line(initialState(),'c3-d4 f6-g5 d4-c5 b6:d4 e3:c5 d6:b4 a3:c5');
 const c=cert(nodes,4);
 assert.equal(c.pv,'e3:c5 d6:b4 a3:c5');assert.equal(c.gain,1);
 assert.deepEqual(c.phasePrefix,['d4-c5','b6:d4']);assert.equal(c.phaseStartPly,2);
 assert.equal(c.phaseGain,0);assert.equal(c.phaseLost,2);assert.equal(c.phaseTaken,2);
 assert(c.continuation);assert.equal(c.choices,1);
 const g=grade(c,'w','forced');assert.equal(tacticalInfo(g).kind,'exchange');assert(!isTacticalEvent(g));assert.equal(visibleGrade(g),null);
 for(let i=2;i<7;i++){const x=cert(nodes,i);if(x)assert(!isCombination(grade(x,nodes[i].state.turn)));}
 const r=reviewPosition(nodes[4].state,nodes[5].state,{depth:8,timeMs:250,lines:3,reviewMode:'deep'},null,nodes[5].move,tacticalContextFor(nodes,4));
 assert.equal(r.grade.type,'forced');assert.equal(tacticalInfo(r.grade).kind,'exchange');assert.equal(visibleGrade(r.grade),null);
 assert.equal(reviewText(r.grade,'w').bestLabel,'Продолжение: ');
});
test('R18 simple exchange is not a combination either at start or on recapture',()=>{
 const nodes=line(initialState(),'c3-d4 f6-e5 d4:f6 g7:e5');
 const a=cert(nodes,1),b=cert(nodes,2),c=cert(nodes,3);
 for(const [x,i] of [[a,1],[b,2],[c,3]]){assert.equal(x.phaseGain,0);assert.equal(x.phaseLost,1);assert.equal(x.phaseTaken,1);assert.equal(tacticalInfo(grade(x,nodes[i].state.turn)).kind,'exchange');}
});
test('R18 genuine voluntary sacrifice and multiple reply capture remains a combination',()=>{
 const s=fenToState('b:W10-11,17-18,22:B9,12-13'),nodes=line(s,'b6-c5 d4:b6 a5:c7:e5:g7');
 const c=cert(nodes,0);assert.deepEqual([c.phaseGain,c.phaseLost,c.phaseTaken],[2,1,3]);assert(c.choices>1);assert.equal(c.phaseKingGainMin,0);
 const g=grade(c,'b','good');assert(isCombination(g));assert.equal(visibleGrade(g).label,'Комбинация');
 assert.equal(tacticalInfo(g).pv,'b6-c5 d4:b6 a5:c7:e5:g7');
 for(const i of [1,2]){const x=cert(nodes,i);assert(!isCombination(grade(x,nodes[i].state.turn,'forced')));}
});
test('R18 apparent tactic refuted by a different obligatory capture is not a combination',()=>{
 const s=fenToState('w:W12,18,20-23,26:B5,9-11,13-14');
 const c=captureCertificate(s,mv(s,'d4-e5'),budget());assert.equal(c.replies,3);assert.equal(c.phaseGain,-2);
 assert(!isCombination(grade(c,'w','mistake')));assert.equal(tacticalInfo(grade(c,'w','mistake')).kind,'material-loss');
});
test('R18 ordinary promotion and direct capture are separate, not combinations',()=>{
 const s=fenToState('W:W6:B12'),c=captureCertificate(s,mv(s,'c7-b8'),budget());
 assert(c.promotion);assert.equal(tacticalInfo(grade(c,'w')).kind,'promotion');assert(!isCombination(grade(c,'w')));
 const x=fenToState('W:W22,29:B18,4'),p=captureCertificate(x,mv(x,'c3:e5'),budget());
 assert.equal(p.phaseGain,1);assert(!isCombination(grade(p,'w','forced')));assert.equal(tacticalInfo(grade(p,'w','forced')).kind,'capture');
});
test('R18 losing king for more pieces is not automatically profitable; route choice is separate',()=>{
 const c={schema:18,sacrifice:true,choices:4,continuation:false,phaseLost:1,phaseTaken:2,phaseGain:1,phaseKingGainMin:-1,gain:1,pv:'e3-d4 e5:c3 b2:d4:f6'};
 assert.equal(tacticalInfo(grade(c,'w')).kind,'king-loss');assert(!isCombination(grade(c,'w')));
 const route={...c,sacrifice:false,firstCapture:true,continuation:true,phaseKingGainMin:0,phaseGain:1,choices:2};
 assert.equal(tacticalInfo(grade(route,'w','great')).kind,'route');assert(!isCombination(grade(route,'w','great')));
 assert.equal(tacticalInfo({type:'forced',playedTactic:{gain:1,lost:1,taken:2,laterCapture:true}}).kind,'none');
});
test('R18 all three consumers share strict classifier; reconciliation cannot revive a suffix event',()=>{
 const nodes=line(initialState(),'c3-d4 f6-g5 d4-c5 b6:d4 e3:c5');
 const r=reviewPosition(nodes[4].state,nodes[5].state,{depth:8,timeMs:200,lines:3},null,nodes[5].move,tacticalContextFor(nodes,4));
 const merged=reconcileReview(r,{...r,result:{...r.result,depth:r.result.depth+1}});
 assert.equal(visibleGrade(merged.grade),null);assert(!isCombination(merged.grade));assert.equal(reviewText(merged.grade,'w').bestLabel,'Продолжение: ');
});
test('R18 proven saving sacrifice and unrealized combination are distinguished',()=>{
 const c={schema:18,sacrifice:true,choices:3,continuation:false,phaseLost:2,phaseTaken:1,phaseGain:-1,phaseKingGainMin:0,gain:-1,pv:'e3-d4 e5:c3'};
 const g={...grade(c,'w'),onlyOutcome:'draw',playedFact:exactFact(0,'tablebase'),bestFact:exactFact(0,'tablebase')};
 assert(isCombination(g));assert.match(tacticalInfo(g).detail,/подтверждённая ничья/);
 const gain={...c,phaseLost:1,phaseTaken:2,phaseGain:1,gain:1,recordedGain:0,recordedKingGain:0};
 assert.equal(tacticalInfo(grade(gain,'w')).label,'Комбинационная возможность');
 assert.match(tacticalInfo(grade(gain,'w')).detail,/не реализована/);
 assert.equal(tacticalInfo(grade(gain,'w'),'best').label,'Комбинация');
});
test('R18 a material gain that loses the verified outcome is not a successful combination',()=>{
 const c={schema:18,choices:3,sacrifice:true,continuation:false,gain:1,phaseGain:1,phaseLost:1,phaseTaken:2,phaseKingGainMin:0,pv:'g3-f4 e5:g3 h2:f4:d6'};
 const g={...grade(c,'w','blunder'),bestFact:exactFact(0,'tablebase'),playedFact:exactFact(-1,'tablebase',5)};
 assert.equal(tacticalInfo(g).kind,'failed');assert(!isCombination(g));
 assert.equal(tacticalInfo(grade({...c,terminalLossPossible:true},'w')).kind,'failed');
});
