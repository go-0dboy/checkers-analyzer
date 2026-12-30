/** Paired pilot on R19-corrected generator, not release evidence. */
import fs from 'node:fs';import path from 'node:path';import {pathToFileURL} from 'node:url';import {createRequire} from 'node:module';import {Worker,isMainThread,workerData,parentPort} from 'node:worker_threads';import {gunzipSync} from 'node:zlib';import assert from 'node:assert/strict';
const args=isMainThread?{root:process.cwd(),source:process.argv[2],dir:process.argv[3],time:25}:workerData;
const load=p=>import(pathToFileURL(path.join(args.root,p)));
const {initialState,getLegalMoves,makeMove,moveToString,stateToFEN,toPosition,encode,getGameStatus,createState}=await load('js/rules.js');
const rd=(await load('js/vendor/rd-engine.js')).default,{verifiedTablebase,installSmall,installDense4}=await load('js/verified-tablebase.js');
const require=createRequire(path.join(args.source,'package.json')),model=JSON.parse(fs.readFileSync(path.join(args.dir,'RDG-selected.json'))),makeCandidate=()=>require('./evaluate-strategic.js').createStrategicEvaluator(model);
const openings=JSON.parse(fs.readFileSync(path.join(args.dir,'openings.json')));
function initial(o){let s=initialState();for(const san of o.moves){const m=getLegalMoves(s).find(m=>moveToString(m)===san);assert(m);s=makeMove(s,m);}assert.equal(stateToFEN(s),o.fen);return s;}
if(isMainThread){
 // Runtime symmetry and default compatibility sanity at the exact selected positions.
 const ce=makeCandidate(),be=rd.createDefaultEvaluator(),base=[];for(const o of openings){const s=initial(o),p=toPosition(s),b=s.board.slice().reverse().map(x=>x?x===x.toUpperCase()?x==='W'?'B':'W':x==='w'?'b':'w':null),flip=createState(b,s.turn==='w'?'b':'w');assert(Math.abs(ce(p)-ce(toPosition(flip)))<=1);base.push({baseline:be(p),candidate:ce(p)});}
 const results=await Promise.all(Array.from({length:6},(_,i)=>new Promise((resolve,reject)=>{const w=new Worker(new URL(import.meta.url),{workerData:{...args,i,workers:6}});w.on('message',m=>{if(m.done)resolve(m.rows);else console.log(JSON.stringify(m));});w.on('error',reject);w.on('exit',c=>{if(c)reject(Error('pilot worker '+c));});})));
 const rows=results.flat().sort((a,b)=>a.pair-b.pair||a.color.localeCompare(b.color));const counts={W:0,D:0,L:0,X:0};for(const r of rows)counts[r.result]++;
 const out={pairs:openings.length,limitMs:args.time,maxPlies:160,rules:'R19 app clock',counts,nps:{candidate:rows.reduce((a,b)=>a+b.nodes[0],0)/rows.reduce((a,b)=>a+b.ms[0],0)*1000,baseline:rows.reduce((a,b)=>a+b.nodes[1],0)/rows.reduce((a,b)=>a+b.ms[1],0)*1000},rows};fs.writeFileSync(path.join(args.dir,'js-pilot.json'),JSON.stringify(out,null,2));console.log('summary',JSON.stringify({...out,rows:undefined}));
}else{
 const small=gunzipSync(fs.readFileSync(path.join(args.root,'data/rd-tb-123.gz'))),dense=gunzipSync(fs.readFileSync(path.join(args.root,'data/rd-tb-4.gz')));await installSmall(small.buffer.slice(small.byteOffset,small.byteOffset+small.byteLength));await installDense4(dense.buffer.slice(dense.byteOffset,dense.byteOffset+dense.byteLength));
 function game(o,color){let s=initial(o),nodes=[0,0],ms=[0,0];const engines=[new rd.Searcher(8,makeCandidate(),{tablebase:verifiedTablebase}),new rd.Searcher(8,rd.createDefaultEvaluator(),{tablebase:verifiedTablebase})];
  for(let ply=0;ply<160;ply++){const status=getGameStatus(s);if(status.over)return {color,result:status.winner===null?'D':status.winner===color?'W':'L',nodes,ms,plies:ply};
   const who=s.turn===color?0:1,p=toPosition(s),t=performance.now(),r=engines[who].search(p,{depth:64,timeMs:args.time});ms[who]+=performance.now()-t;nodes[who]+=r.nodes||0;const legal=getLegalMoves(s),m=legal.find(m=>{const a=encode(s,m);return a.lo===r.moveLo&&a.hi===r.moveHi;});if(!m)throw Error('engine move not legal '+JSON.stringify(r).slice(0,200));s=makeMove(s,m);
  }
  return {color,result:'X',nodes,ms,plies:160};
 }
 const result=[];for(let i=args.i;i<openings.length;i+=args.workers)for(const c of ['w','b']){const r={pair:i,...game(openings[i],c)};result.push(r);parentPort.postMessage({pair:i,result:r.result,color:c});}parentPort.postMessage({done:true,rows:result});
}
