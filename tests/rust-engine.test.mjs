import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import rd from '../js/vendor/rd-engine.js';
import {boardSpec,moveSpec,engineHistory,historyIdentity,rustBackend,rustScore} from '../js/rust-engine.js';
import {analysisPrefs,normalizeAnalysisOptions} from '../js/analysis-options.js';
import {analysisKey,reviewKey} from '../js/analysis-cache.js';
import {initialState,getLegalMoves,makeMove,moveToString,fromPosition} from '../js/rules.js';
import {analyze,analyzeProgressively,reviewPosition} from '../js/ai.js';
import {installSmall,installDense4} from '../js/verified-tablebase.js';
import {gunzipSync} from 'node:zlib';

const opts={engine:'rust',depth:2,timeMs:2000,lines:3,hashMb:4};
test('engine settings and caches are isolated; Rust board orientation and history',async()=>{
 const p={analysisDepth:8,aiTime:300,aiLines:2,rustSearch:{analysisDepth:16,aiTime:1000,aiLines:5}};
 assert.equal(analysisPrefs(p).engine,'js');assert.equal(analysisPrefs(p).depth,8);
 assert.equal(analysisPrefs({...p,aiEngine:'rust'}).depth,16);
 assert.deepEqual(normalizeAnalysisOptions({depth:2}),{depth:2,timeMs:1200,lines:8,hashMb:8});
 const s=initialState(),move=getLegalMoves(s)[0],after=makeMove(s,move);
 assert.deepEqual(boardSpec(s),[4095,0xfff00000,0,0]);
 assert.equal(moveSpec(move).length,3);
 const root={state:s,parent:null,children:[]},node={state:after,move,parent:root,children:[]};root.children=[node];
 const annotated=engineHistory(node,opts);
 assert.notEqual(historyIdentity(annotated),historyIdentity(after));
 assert.notEqual(analysisKey(annotated,opts),analysisKey(after,opts));
 assert.notEqual(analysisKey(s,opts),analysisKey(s,{...opts,engine:'js'}));
 assert.notEqual(await reviewKey([root,node],opts,'quick:r18'),await reviewKey([root,node],{...opts,engine:'js'},'quick:r18'));
 assert.equal(rustScore(100),100);assert(rustScore(-29995)<-90000);
 assert.throws(()=>analyze(s,opts),/Rust/);
});
const file=new URL('../js/vendor/rd-classic.wasm',import.meta.url);
const available=fs.existsSync(file);
if(process.env.REQUIRE_RUST_WASM==='1')assert(available,'Rust WASM missing');
test('real Rust module: common-depth MultiPV, executable PV, review, history, cancellation, generator parity and tablebase', {skip:!available}, async()=>{
 const {instance}=await WebAssembly.instantiate(fs.readFileSync(file),{env:{rd_now_ms:()=>performance.now()}});
 const backend=rustBackend(instance.exports);
 const initial=initialState();let current={state:initial,parent:null};
 const a=analyze(initial,opts,null,null,backend);
 assert.match(a.engine,/Classic 1.11.1/);assert.equal(a.evaluator,'classic-hce');assert.equal(a.depth,2);
 assert(a.nodes>0);assert.equal(a.lines.length,3);assert.equal(a.allLines.length,7);
 for(const l of a.lines){let s=initial;for(const san of l.pv.split(' ')){const m=getLegalMoves(s).find(m=>moveToString(m)===san);assert(m,san);s=makeMove(s,m);}}
 assert.equal(a.scoreWhite,a.lines[0].scoreWhite);
 const next=makeMove(initial,a.allLines.at(-1).move);
 const r=reviewPosition(initial,next,opts,null,a.allLines.at(-1).move,null,backend);
 assert(r.grade);assert.equal(r.grade.playedSan,a.allLines.at(-1).san);
 let seed=17;for(let g=0;g<20;g++){current={state:initial,parent:null};for(let i=0;i<60;i++){
   const s=engineHistory(current,opts),legal=getLegalMoves(s);
   backend.prepare(s,opts);
   if(!legal.length)break;
   seed=(Math.imul(seed,1664525)+1013904223)>>>0;const m=legal[seed%legal.length];current={parent:current,move:m,state:makeMove(s,m)};
 }}
 for(const fen of ['W:Wa1:Bb2,d4','W:WKc3:Bb4','B:WKe5,e3:Bg7,Kg1'])backend.prepare(fromPosition(rd.parsePosition(fen)),opts);
 const updates=[];let cancelled=false;
 const c=await analyzeProgressively(initial,{...opts,depth:12},null,x=>{updates.push(x.depth);cancelled=true;},()=>cancelled,backend);
 assert.equal(c,null);assert(updates.length);
 await installSmall(gunzipSync(fs.readFileSync(new URL('../data/rd-tb-123.gz',import.meta.url))));
 await installDense4(new Blob([gunzipSync(fs.readFileSync(new URL('../data/rd-tb-4.gz',import.meta.url)))]));
 const t=analyze(fromPosition(rd.parsePosition('W:WKc3:BKb4')),opts,null,null,backend);
 assert.equal(t.nodes,0);assert(t.fact.verified);
 const js=analyze(initial,{...opts,engine:'js'});assert.match(js.engine,/JS/);
});
