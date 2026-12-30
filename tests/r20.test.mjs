import test from 'node:test';
import assert from 'node:assert/strict';
import {initialState,fenToState,getLegalMoves,moveToString,makeMove} from '../js/rules.js';
import {analyze,evaluate} from '../js/ai.js';
import {analysisKey} from '../js/analysis-cache.js';
import {analysisPrefs} from '../js/analysis-options.js';
import {tacticalContextFor,captureCertificate,tacticalInfo} from '../js/review-facts.js';
test('R20 default and RDG evaluation share one engine and cannot share caches',()=>{
 const s=makeMove(initialState(),getLegalMoves(initialState())[0]);
 assert.notEqual(evaluate(s),evaluate(s,{evalModel:'rdg'}));
 const standard=analysisPrefs({aiClassicEval:true}),trained=analysisPrefs({});
 assert.notEqual(analysisKey(s,standard),analysisKey(s,trained));
 const opts={depth:3,timeMs:1500,lines:3};
 const baseline=analyze(s,opts),candidate=analyze(s,{...opts,evalModel:'rdg'}),again=analyze(s,opts);
 assert.equal(candidate.evaluator,'rdg-hce-experimental');assert.equal(baseline.evaluator,'strategic');
 assert.deepEqual(again.lines.map(x=>[x.san,x.scoreWhite]),baseline.lines.map(x=>[x.san,x.scoreWhite]));
 for(const line of candidate.lines){let p=s; for(const san of line.pv.split(' ')){const m=getLegalMoves(p).find(x=>moveToString(x)===san);assert(m,san);p=makeMove(p,m);}}
});
test('R34 promoted king cannot stop where an available continuation would be lost',()=>{
 const s=fenToState('w:W12,17,20-23,28,30-32:B2,4-5,7-8,13,15');
 assert.deepEqual(new Set(getLegalMoves(s).map(moveToString)),new Set(['h6:f8:d6:f4','h6:f8:d6:g3']));
});
test('R20 truncated recorded combination is a possibility, not realized',()=>{
 const root=fenToState('b:W10-11,17-18,22:B9,12-13');const nodes=[{state:root}];
 for(const san of ['b6-c5','d4:b6','a5:c7:e5:g7']){const s=nodes.at(-1).state,m=getLegalMoves(s).find(x=>moveToString(x)===san);assert(m);nodes.push({move:m,state:makeMove(s,m)});}
 for(const end of [2,3,4]){
 const context=tacticalContextFor(nodes.slice(0,end),0);const c=captureCertificate(root,nodes[1].move,{nodes:0,cap:100000,deadline:performance.now()+2000},context);
 const g=tacticalInfo({turn:'b',playedTactic:c});
 assert.equal(g.label,end<4?'Комбинационная возможность':'Комбинация');
 }
});
test('R20 retains one learned model with three tapered strategic phases',async()=>{
 const {default:m}=await import('../js/models/rdg-eval.js');
 assert.equal(m.format,'js-russian-draughts-strategic-phase-v1');
 assert.equal(m.rulesRevision,3);assert.equal(m.training.accepted,false);
 assert.equal(Object.values(m.phases).flatMap(Object.values).length,39);
});
