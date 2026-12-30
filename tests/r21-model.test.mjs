import test from 'node:test';import assert from 'node:assert/strict';
import model from '../js/models/rdg-eval.js';import {evaluate,analyze} from '../js/ai.js';
import {initialState,makeMove,getLegalMoves,createState} from '../js/rules.js';import {optionKey} from '../js/analysis-cache.js';
test('RDG R21: bounded phase weights retain positional sign and unit material scale',()=>{
 for(const w of Object.values(model.phases)){
  for(const [name,lo,hi] of [['manMobility',0,4],['kingMobility',0,1.5],['connected',0,4],['isolated',-4,0],['centerMen',0,7],['centerControl',0,2],['passedProgress',0,7],['promotionThreat',0,10],['blocked',-5,0],['blockade',0,5],['flankBalance',-4,0],['largestGroup',0,4],['backRank',0,3]])assert(w[name]>=lo&&w[name]<=hi,name);
 }
 assert.equal(model.training.accepted,false);assert.match(optionKey({evalModel:'rdg'}),/r35-adjudication/);
});
test('RDG R21: color symmetry, material increment and model selection',()=>{
 let s=initialState();s=makeMove(s,getLegalMoves(s)[0]);const swap=createState(s.board.slice().reverse().map(x=>x?({w:'b',b:'w',W:'B',B:'W'}[x]):null),s.turn==='w'?'b':'w');const opt={evalModel:'rdg'};
 assert(Math.abs(evaluate(s,opt)+evaluate(swap,opt))<=1);
 const a=analyze(s,{...opt,depth:3,timeMs:400,lines:3});assert.equal(a.evaluator,'rdg-hce-experimental');assert(a.depth>=1);
});
