import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';import {gunzipSync} from 'node:zlib';
import {installSmall,installDense4,verifiedTablebase} from '../js/verified-tablebase.js';
import {initialState,fenToState,getLegalMoves,moveToString,makeMove,toPosition,createState,isDarkSquare,getGameStatus} from '../js/rules.js';
import {reviewPosition,analyze,analyzeBot} from '../js/ai.js';
import {reviewPlan,reviewOptions,reconcileReview} from '../js/game-review.js';
import {reviewPositionKey,reviewGradeKey} from '../js/analysis-cache.js';
import {exactFact,scoreFact} from '../js/review-facts.js';
const d=gunzipSync(readFileSync(new URL('../data/rd-tb-4.gz',import.meta.url)));
await installSmall(gunzipSync(readFileSync(new URL('../data/rd-tb-123.gz',import.meta.url))));
await installDense4(d.buffer.slice(d.byteOffset,d.byteOffset+d.byteLength));
const opts={depth:8,timeMs:300,lines:3,hashMb:8,evalModel:'rdg'};
test('review identity separates move/context and draw history, not time/depth/mode',async()=>{
 const s=initialState(),moves=getLegalMoves(s);
 const k=await reviewPositionKey(s,opts);assert.equal(k,await reviewPositionKey(s,{...opts,depth:64,timeMs:20000,lines:1,hashMb:32}));
 assert.notEqual(k,await reviewPositionKey({...s,reversiblePly:1},opts));assert.notEqual(k,await reviewPositionKey({...s,roadMoves:1},opts));assert.notEqual(k,await reviewPositionKey(s,{...opts,evalModel:'standard'}));
 assert.notEqual(await reviewGradeKey(k,moves[0],null),await reviewGradeKey(k,moves[1],null));assert.notEqual(await reviewGradeKey(k,moves[0],{recordedComplete:false}),await reviewGradeKey(k,moves[0],{recordedComplete:true}));
});
test('shared exact/skipped rows, remaining budget, no downgrade, grade-only for changed play',()=>{
 const r={depth:4,exact:true,lines:[{}],rootCount:1},row={baseDone:true,level:1,result:r};assert(!reviewPlan(row,null,null,reviewOptions(opts,'deep'),'deep').work);
 const raw={depth:5,exact:false,lines:[{}, {}, {}],rootCount:3};
 const prior={baseDone:true,level:1,result:raw,grade:{type:'best'}},pos={raw,budget:100,targetDepth:8};
 const deep=reviewPlan(prior,pos,null,reviewOptions(opts,'deep'),'deep');assert(deep.search);assert.equal(deep.budget,800);
 const legacy=reviewPlan({...prior,positionBudget:100},null,null,reviewOptions(opts,'deep'),'deep');assert.equal(legacy.spent,0);assert.equal(legacy.budget,900);
 const saturated={...pos,raw:{...raw,depth:8},targetDepth:8};assert(!reviewPlan({...prior,result:saturated.raw},saturated,null,reviewOptions(opts,'deep'),'deep').work);
 const changed=reviewPlan(null,saturated,null,reviewOptions(opts,'quick'),'quick');assert(changed.work&&!changed.search);
 assert(!reviewPlan({...prior,result:saturated.raw,level:3},saturated,null,reviewOptions(opts,'quick'),'quick').work);
});
test('resume complete common-depth root, grade-only retains raw and can grade another legal move',()=>{
 const s=initialState(),[a,b]=getLegalMoves(s);
 const q=reviewPosition(s,makeMove(s,a),{...opts,depth:4,timeMs:500},null,a);
 assert.equal(q.raw.depth,4);assert.equal(q.raw.allLines.length,q.raw.rootCount);
 const deep=reviewPosition(s,makeMove(s,a),{...opts,depth:5,timeMs:1000,resumeAnalysis:q.raw},null,a);
 assert.equal(deep.raw.depth,5);assert(deep.raw.nodes>=q.raw.nodes);
 assert.equal(deep.raw.completedRounds.at(-1).depth,5);
 const copied=JSON.stringify(q.raw),g=reviewPosition(s,makeMove(s,b),{...opts,reuseAnalysis:q.raw},null,b);
 assert.equal(g.raw.nodes,q.raw.nodes);assert.equal(g.grade.playedSan,moveToString(b));assert.equal(JSON.stringify(q.raw),copied);
});
test('last unplayed position keeps winning proof and the corresponding move',()=>{
 const [a,b]=getLegalMoves(initialState()),f=exactFact(1,'proof',5,false);
 const l={move:a,san:moveToString(a),scoreWhite:98995,fact:f,pv:moveToString(a),pvEnd:'terminal'},u={move:b,san:moveToString(b),scoreWhite:32,fact:scoreFact(32)};
 const prior={result:{turn:'w',depth:5,rootCount:7,scoreWhite:l.scoreWhite,fact:f,lines:[l],evidence:[l]},grade:null,reviewRevision:22},next={result:{turn:'w',depth:8,rootCount:7,scoreWhite:32,fact:u.fact,lines:[u],evidence:[]},grade:null,reviewRevision:22};
 const merged=reconcileReview(prior,next,{lines:3,turn:'w'});assert.equal(merged.result.lines[0].san,l.san);assert(merged.result.lines[0].fact.verified);assert.equal(merged.result.fact.wdl,1);
});
test('bot uses safe tablebase draws when some other moves are inadmissible; raw long DTM is not a proof',()=>{
 const s=fenToState('w:WK2:B3,26-27'),r=analyzeBot(s,{...opts,lines:1});assert(r.botTablebase);assert.equal(r.nodes,0);assert.equal(r.lines[0].fact.wdl,0);assert(r.lines[0].fact.verified);assert(!r.exact);
 const long=fenToState('w:WK2:B4,24,K32');assert.equal(verifiedTablebase.probeRaw(toPosition(long)).dtm,50);assert.equal(verifiedTablebase.probeScore(toPosition(long)),null);
 const fallback=analyzeBot(long,{...opts,depth:2,timeMs:50,lines:1});assert(!fallback.botTablebase);assert(fallback.nodes>0);
});
test('3 black vs 1 white: all 423 directly admissible sample positions choose certified moves without search',()=>{
 const sq=[...Array(64).keys()].filter(isDarkSquare);let seed=1234567;const rand=n=>((seed=Math.imul(seed,1664525)+1013904223>>>0)%n);
 let total=0,admissible=0;
 for(let i=0;i<600;i++){
  const board=Array(64).fill(null),free=sq.slice();for(let j=0;j<4;j++){const s=free.splice(rand(free.length),1)[0];let p=j===0?(rand(2)?'W':'w'):(rand(2)?'B':'b');if(p==='w'&&s>=56||p==='b'&&s<8)p=p.toUpperCase();board[s]=p;}
  const s=createState(board,rand(2)?'w':'b');if(getGameStatus(s).over||getLegalMoves(s).length<2)continue;total++;
  const known=verifiedTablebase.probeScore(toPosition(s));assert(verifiedTablebase.probeRaw(toPosition(s)));if(!known)continue;admissible++;
  const r=analyzeBot(s,{...opts,lines:1});assert.equal(r.source,'tablebase');assert.equal(r.nodes,0);assert(r.lines[0].fact.verified);assert.equal(r.lines[0].fact.wdl,(s.turn==='w'?1:-1)*known.wdl||0);
 }
 assert.equal(total,451);assert.equal(admissible,423);
});
