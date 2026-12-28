import test from 'node:test';
import assert from 'node:assert/strict';
import {initialState,getLegalMoves,makeMove,encode,moveToString} from '../js/rules.js';
import {analyzeProgressively} from '../js/ai.js';
import {analysisKey,analysisWatchdogMs,isFinishedAnalysis,LruCache} from '../js/analysis-cache.js';
import {engineHistory} from '../js/rust-engine.js';

test('both engine watchdogs honor the full 20-second analysis budget and grade',()=>{
 for(const engine of ['js','rust']){
  const job={opts:{engine,timeMs:20000},gradeOpts:{timeMs:700},needGrade:true,skip:false};
  assert.equal(analysisWatchdogMs(job),25700);
  assert.equal(analysisWatchdogMs({...job,skip:true}),15000);
 }
 assert(isFinishedAnalysis({depth:19,stopReason:'time'}));
 assert(!isFinishedAnalysis({depth:19,stopReason:'history-limit'}));
 assert(!isFinishedAnalysis({depth:19}));
});
test('bounded final cache persists and Rust navigation keys are stable',()=>{
 const s=initialState(),m=getLegalMoves(s)[0],root={state:s,parent:null},node={state:makeMove(s,m),parent:root,move:m};
 const o={engine:'rust',depth:64,timeMs:20000,lines:3,hashMb:8};
 const key=analysisKey(engineHistory(node,o),o);
 assert.equal(key,analysisKey(engineHistory(node,o),o));
 assert.notEqual(key,analysisKey(engineHistory(node,o),{...o,engine:'js'}));
 assert.notEqual(key,analysisKey(engineHistory(node,o),{...o,timeMs:10000}));
 const memory=new Map(),storage={getItem:k=>memory.get(k),setItem:(k,v)=>memory.set(k,v)};
 const a=new LruCache(3);a.set('a',{depth:1});a.set('b',{depth:2});a.set(key,{depth:19,stopReason:'time'});
 a.persist(storage,'results',2,10000);const b=new LruCache(3);b.restore(storage,'results');
 assert.equal(b.get(key).depth,19);assert(!b.has('a'));assert(b.has('b'));
});
test('live MultiPV discards only bounded siblings; grading retains all exact scores',async()=>{
 const s=initialState(),moves=getLegalMoves(s),specs=moves.map(moveToString),calls=[];
 const backend={prepare(){
  return {canProbe:true,staticRoot:()=>0,searchRoot(m,d,_left,alpha){
   // First round order contains progressively better and worse siblings.
   const rank=specs.indexOf(moveToString(m)),score=[10,30,0,40,20,50,-10][rank];
   calls.push({alpha,rank,d});this.progressHook?.(12);
   return {score,rawScore:score,completed:true,exact:alpha===undefined||score>alpha,nodes:20,pv:[encode(s,m)]};
  },release(){}};
 }};
 const opts={engine:'rust',depth:3,timeMs:1000,lines:2,hashMb:4};
 const live=await analyzeProgressively(s,opts,null,null,()=>false,backend,{live:true});
 assert.equal(live.depth,3);assert.equal(live.stopReason,'depth');
 assert.deepEqual(live.lines.map(l=>l.scoreWhite),[50,40]);
 assert(calls.some(c=>c.alpha!==undefined));
 assert(live.allLines.length<live.rootCount);
 calls.length=0;
 const grade=await analyzeProgressively(s,opts,null,null,()=>false,backend);
 assert.equal(grade.allLines.length,grade.rootCount);
 assert(calls.every(c=>c.alpha===undefined));
 assert.deepEqual(grade.lines.map(l=>l.scoreWhite),live.lines.map(l=>l.scoreWhite));
});
test('JS cancelled search resumes beyond saved depth and uses remaining time',async()=>{
 const s=initialState(),opts={depth:64,timeMs:1800,lines:3,hashMb:8};let last,stop=false;
 const cancelled=await analyzeProgressively(s,opts,null,p=>{last=p;if(p.depth>=7)stop=true;},()=>stop,null,{live:true});
 assert.equal(cancelled,null);assert(last?.checkpoint?.depth>=7);
 const progress=[],partials=[];
 const result=await analyzeProgressively(s,opts,p=>progress.push(p),p=>partials.push(p),()=>false,null,{live:true,checkpoint:last.checkpoint});
 assert(result.depth>=last.depth);assert(partials.every(p=>p.depth>last.depth));
 assert(progress.some(p=>p.nodes>=last.checkpoint.nodes&&p.timeMs>=last.checkpoint.timeMs));
 assert(progress.every((p,i)=>!i||p.nodes>=progress[i-1].nodes));
 assert.equal(progress.at(-1).percent,100);assert.equal(result.stopReason,'time');
 assert(result.timeMs>=opts.timeMs-10&&result.timeMs<opts.timeMs+500);
});
