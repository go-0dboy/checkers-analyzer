import test from 'node:test';import assert from 'node:assert/strict';
import rd from '../js/vendor/rd-engine.js';import {fromPosition,getLegalMoves,moveToString,makeMove,initialState} from '../js/rules.js';
import {captureCertificate,tacticalContextFor,tacticalInfo,exactFact,whiteFact,scoreFact} from '../js/review-facts.js';
import {stabilizeGrade,classifyMove,visibleGrade} from '../js/move-quality.js';
import {criticalReview,reconcileReview} from '../js/game-review.js';
import {analyze,gradeFromAnalysis} from '../js/ai.js';
const ample=()=>({nodes:0,cap:40000,deadline:performance.now()+2000});
test('R22 synthetic two-offer exchange: net 2 for 2, not a combination',()=>{
 let s=fromPosition(rd.parsePosition('W:Wf4,g3,e3,d2,f2,e1,c1,g1:Be5,c5,d6,a7,e7,h8,a5,b8'));
 const nodes=[{state:s}];
 for(const san of ['g3-h4','e5:g3','e3-d4','c5:e3','d2:f4:h2']){const m=getLegalMoves(s).find(m=>moveToString(m)===san);assert(m,san);s=makeMove(s,m);nodes.push({state:s,move:m});}
 const m=nodes[3].move,c=captureCertificate(nodes[2].state,m,ample(),tacticalContextFor(nodes,2));
 assert.equal(c.phaseGain,0);assert.equal(c.phaseLost,2);assert.equal(c.phaseTaken,2);assert.equal(tacticalInfo({turn:'w',playedTactic:c}).kind,'exchange');
 assert.deepEqual(c.phasePrefix,['g3-h4','e5:g3']);
 const first=captureCertificate(nodes[0].state,nodes[1].move,ample(),tacticalContextFor(nodes,0));assert(first.recordedExchange);assert.equal(tacticalInfo({turn:'w',playedTactic:first}).kind,'exchange');
});
const approx={...classifyMove({best:45,actual:-10,count:5,bestFact:scoreFact(45),actualFact:scoreFact(-10)}),depth:14,bestFact:scoreFact(45),playedFact:scoreFact(-10)};
const stable=[{depth:13,numeric:true,loss:50,gap:10},{depth:14,numeric:true,loss:55,gap:10}];
test('R22 unstable and uncorroborated scores do not become red mistakes',()=>{
 const a=stabilizeGrade(approx,{rounds:[{...stable[0],loss:4},stable[1]],model:'strategic'});assert.equal(a.type,'provisional');assert(a.needsVerification);assert.equal(visibleGrade(a),null);
 const b=stabilizeGrade(approx,{rounds:stable,model:'rdg-hce-experimental',reference:{completed:true,depth:12,loss:10}});assert.equal(b.type,'provisional');assert.equal(visibleGrade(b),null);assert(criticalReview({grade:b,result:{depth:14}},null,'quick'));
 const c=stabilizeGrade(approx,{rounds:stable,model:'rdg-hce-experimental',reference:{completed:true,depth:12,loss:51}});assert.equal(c.type,'mistake');assert.equal(visibleGrade(c).category,'bad');
});
test('R22 exact losing transitions bypass numeric stabilization; unstable mate estimates do not',()=>{
 const win=exactFact(1,'tablebase',5),draw=exactFact(0,'tablebase');
 const g={...classifyMove({best:98995,actual:0,count:2,bestFact:win,actualFact:draw}),bestFact:win,playedFact:draw};
 assert.equal(stabilizeGrade(g).type,'miss');
 const uncertain={...classifyMove({best:98995,actual:0,count:2,bestFact:scoreFact(98995),actualFact:scoreFact(0)}),bestFact:scoreFact(98995),playedFact:scoreFact(0)};
 assert.equal(stabilizeGrade(uncertain).type,'unverified');
});
test('R22 actual search publishes complete root rounds and preserves legal PVs',()=>{
 const s=initialState(),r=analyze(s,{evalModel:'rdg',depth:5,timeMs:900,lines:7});assert(r.depth>=3);assert(r.completedRounds.length>=2);
 assert(r.completedRounds.every(q=>q.scores.length===r.rootCount));const m=r.lines[0].move,g=gradeFromAnalysis(s,makeMove(s,m),r);assert(g.stability.rounds.length>=2);assert(g.loss===0);
});
