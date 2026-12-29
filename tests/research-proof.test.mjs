import fs from 'node:fs';import assert from 'node:assert/strict';import test from 'node:test';import {gunzipSync} from 'node:zlib';
import rd from '../js/vendor/rd-engine.js';
import {initial,nextContext,stateKey,adjudication,tablebaseBounds,boardKey,RULES} from '../js/research-rules.js';
import {Solver,ProofStore,proofKey} from '../js/research-proof.js';
import {installSmall,installDense4,verifiedTablebase as tb} from '../js/verified-tablebase.js';
await installSmall(gunzipSync(fs.readFileSync(new URL('../data/rd-tb-123.gz',import.meta.url))));
await installDense4(new Blob([gunzipSync(fs.readFileSync(new URL('../data/rd-tb-4.gz',import.meta.url)))]));
const pos=s=>rd.parsePosition(s);
const gen=p=>{const l=new rd.MoveList();rd.generateAllMoves(p,p.sideToMove,l);return l;};
const play=(p,c,s)=>{const l=gen(p);for(let i=0;i<l.count;i++)if(rd.move64ToString(l.lo[i],l.hi[i])===s)return nextContext(p,c,l.lo[i],l.hi[i]);throw Error('illegal '+s);};
function tests(){
 let p=pos('W:WKa1:BKh6'),c=initial(p);
 assert.equal(adjudication(p,c,gen(p).count),null);
 const k=boardKey(p);
 assert.equal(adjudication(p,{...c,rep:[k,k]},gen(p).count),null);
 assert.equal(adjudication(p,{...c,rep:[k,k,k]},gen(p).count).reason,'repetition');
 assert.notEqual(stateKey(p,c),stateKey(p,{...c,rep:[k,k]}));
 assert.equal(adjudication(p,{...c,material:9},gen(p).count),null);
 assert.equal(adjudication(p,{...c,material:10},gen(p).count).reason,'6.1.8.6');
 // No moves takes precedence over a draw counter.
 p=pos('W:W:BKh6');c=initial(p);assert.equal(adjudication(p,{...c,material:120},0).reason,'no-move');
 p=pos('W:WKa1,c3:BKh8,f6');c=initial(p);
 assert.equal(adjudication(p,{...c,material:59,quiet:29},gen(p).count),null);
 assert.equal(adjudication(p,{...c,material:60,quiet:29},gen(p).count).reason,'6.1.8.6');
 assert.equal(adjudication(p,{...c,material:59,quiet:30},gen(p).count).reason,'6.1.8.8');
 c=play(p,{...c,material:5,quiet:4},'c3-b4');assert.equal(c.material,6);assert.equal(c.quiet,0);assert.equal(c.rep.length,1);
 let p1=pos('W:WKa1,c3:BKh8,f6'),p2=pos('W:WKa1,c3:BKh8,f6');
 const q1=initial(p1),q2={...q1,rep:[...q1.rep,boardKey(pos('B:WKb2,c3:BKh8,f6'))]};
 assert.notEqual(stateKey(p1,q1),stateKey(p2,q2));
 assert.equal(stateKey(p1,play(p1,q1,'c3-b4')),stateKey(p2,play(p2,q2,'c3-b4')));

 p=pos('W:WKa1,c3,e3:BKh8,f6,h6');c=initial(p);
 assert.equal(adjudication(p,{...c,quiet:49,material:119},gen(p).count),null);
 assert.equal(adjudication(p,{...c,quiet:50},gen(p).count).reason,'6.1.8.8');
 assert.equal(adjudication(p,{...c,material:120},gen(p).count).reason,'6.1.8.6');
 p=pos('W:WKa1,c3,e3,g3:BKh8,b6,f6,h6');c=initial(p);
 assert.equal(adjudication(p,{...c,quiet:100,material:120},gen(p).count),null);
 p=pos('W:WKa1,Kc1,Ke1:BKh6');c=initial(p);
 assert.equal(adjudication(p,{...c,domMoves:14},gen(p).count),null);
 assert.equal(adjudication(p,{...c,domMoves:15},gen(p).count).reason,'6.1.8.3-4');
 p=pos('W:WKc1,Ke1,Kg1:BKa5');c=initial(p);
 // Black on a5 is not on the long diagonal, so special five rule absent.
 assert.equal(adjudication(p,{...c,fiveMoves:5},gen(p).count),null);
 p=pos('W:WKc1,Ke1,Kg1:BKh8');c=initial(p);
 assert.equal(adjudication(p,{...c,fiveMoves:5},gen(p).count).reason,'6.1.8.5-exception');
 // A real repetition, including the side to move, through legal king moves.
 p=pos('W:WKa1:BKh6');c=initial(p);
 const start=stateKey(p,c);for(let i=0;i<2;i++)for(const s of ['a1-b2','h6-g5','b2-a1','g5-h6'])c=play(p,c,s);
 assert.notEqual(stateKey(p,c),start);assert.equal(adjudication(p,c,gen(p).count).reason,'repetition');
 // A cache with a pinned parent cannot discard its dependencies.
 const st=new ProofStore(4);st.add('child',{v:-1,deps:[]});st.add('root',{v:1,deps:['child']});st.add('trash',{v:1,deps:[]});st.pin('root');assert.equal(st.compact(),1);assert.deepEqual([...st.map.keys()],['child','root']);
 assert.throws(()=>new ProofStore().load({schema:2,rules:'legacy',pins:[],facts:[]}));assert.throws(()=>new ProofStore().load({schema:3,rules:RULES,tablebase:'other',pins:[],facts:[]}));
 // Old tablebase win is not automatically decisive on a historical board.
 p=pos('W:We3:Bb6');c=initial(p);let r=tablebaseBounds(p,c,tb,gen(p).count);
 assert.deepEqual(r.bounds,[1,1]);r=tablebaseBounds(p,{...c,rep:[boardKey(p),boardKey(p)]},tb,gen(p).count);assert.deepEqual(r.bounds,[0,1]);
 // 5-piece forced double capture: win beyond current tablebase coverage.
 p=pos('W:Wc3,a1,g1:Bd4,f6');c=initial(p);const testStore=new ProofStore(100),testSolver=new Solver(tb,testStore);
 assert.deepEqual(testSolver.interval(p,c),[-1,1]);
 assert.equal(testSolver.slice(p,c,1,4,100),1);
 assert.deepEqual(testSolver.interval(p,c,true),[1,1]);
 const pk=proofKey(p,c,1),fact=testStore.map.get(pk);assert(fact);
 testStore.map.set(pk,{...fact,lo:0,hi:0});
 assert.throws(()=>testSolver.verify(p,c,1));
 console.log('rule / cache controls passed');
}
test('history, rules, bounded graph, invalid certificate',tests);
import {ResearchSession,uniqueResearchMove} from '../js/research-session.js';
import {fromPosition,fenToState,makeMove,getLegalMoves} from '../js/rules.js';
test('session checkpoints restore verified results and never use another line',()=>{
 const s=fromPosition(pos('W:Wc3,a1,g1:Bd4,f6'));
 const moves=getLegalMoves(s),after=makeMove(s,moves[0]);
 // The root is proved by the forced legal child, without numeric evaluation.
 const session=new ResearchSession([s,after]);
 for(let i=0;i<3;i++)session.step(10);
 const rows=session.results(true),saved=session.checkpoint();
 assert.deepEqual(rows[0].bounds,[1,1]);
 const next=new ResearchSession([s,after],structuredClone(saved));
 assert.deepEqual(next.results(true),rows);
 assert.throws(()=>new ResearchSession([fenToState('W:W23:B9')],saved),/Другая партия/);
 const bad=structuredClone(saved);bad.graph.facts.push(['bogus',{v:1,deps:[]}]);
 assert.throws(()=>new ResearchSession([s,after],bad),/Непроверенные/);
 assert.equal(uniqueResearchMove({bounds:[0,0],moves:[{san:'a',bounds:[0,0]},{san:'b',bounds:[-1,0]}]}),null);
 assert.equal(uniqueResearchMove({bounds:[0,0],moves:[{san:'a',bounds:[0,0]},{san:'b',bounds:[-1,-1]}]}).san,'a');
});
test('raw long DTM data is available without altering legacy guard',()=>{
 const p=pos('B:WKc1:Bf8,Ka7,d4');
 assert.deepEqual(tb.probeRaw(p),{wdl:1,dtm:47});
 assert.equal(tb.probeScore(p),null);
 assert.deepEqual(tablebaseBounds(p,initial(p),tb,gen(p).count).bounds,[0,1]);
});

test('research depth grows beyond legacy 52-ply horizon, independent of UI analysis preferences',async()=>{
 const {researchHorizon,ResearchSession}=await import('../js/research-session.js');
 assert.equal(researchHorizon(6),52);assert(researchHorizon(7)>52);assert.equal(researchHorizon(1000),126);
 const s=fromPosition(pos('W:Wc3,a1,g1:Bd4,f6'));
 const a=new ResearchSession([s],null,{depth:1,timeMs:1,lines:1,hashMb:1,evalModel:'rdg'});
 const b=new ResearchSession([s],null,{depth:64,timeMs:20000,lines:10,hashMb:128,evalModel:'standard'});
 assert.equal(a.store.max,b.store.max);assert.equal(a.store.maxBytes,b.store.maxBytes);assert.equal(a.lineKey(),b.lineKey());
});
