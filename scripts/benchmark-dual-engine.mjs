/**
 * Reproducible R19 application-level comparison of JS and Rust WASM.
 * Uses the real application analysis path, not standalone CLI engines.
 * Default corpus: repo data/games.json; --archive accepts extracted APK
 * data/ (manifest + library shards). --wasm accepts actual APK module.
 * Bench test positions include history and multiple legal outcomes.
 * Both engines get identical time, depth, MultiPV, hash and board.
 * Recorded human move is only an agreement proxy, not a correctness oracle.
 * Capped matches are explicitly unresolved, never adjudicated as draws.
 *
 * node scripts/benchmark-dual-engine.mjs --archive /path/to/assets/web/data \
 *   --wasm /path/to/assets/web/js/vendor/rd-classic.wasm --out /tmp/bench.json
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {fileURLToPath} from 'node:url';
import {analyze} from '../js/ai.js';
import {fenToState,stateToFEN,getLegalMoves,makeMove,moveToString,getGameStatus} from '../js/rules.js';
import {engineHistory,moveSpec,rustBackend} from '../js/rust-engine.js';
import {installSmall,installDense4,installCompact4} from '../js/verified-tablebase.js';

const root=fileURLToPath(new URL('../',import.meta.url));
const args=Object.fromEntries(Array.from({length:(process.argv.length-2)/2},(_,i)=>[process.argv[2+i*2].replace(/^--/,''),process.argv[3+i*2]]));
if((process.argv.length-2)%2)throw Error('Use --key value pairs');
const cfg={seed:Number(args.seed??19012026),positionsPerPhase:Number(args['positions-per-phase']??20),
  ms:Number(args.ms??250),longMs:Number(args['long-ms']??1000),longPerPhase:Number(args['long-per-phase']??6),
  matchPairs:Number(args['match-pairs']??8),matchMs:Number(args['match-ms']??50),maxPlies:Number(args['max-plies']??100),
  lines:3,depth:64,hashMb:8};
for(const [k,v] of Object.entries(cfg))if(!Number.isInteger(v)||v<0)throw Error('Invalid '+k);
if(!cfg.positionsPerPhase||!cfg.ms||!cfg.matchMs||cfg.longPerPhase>cfg.positionsPerPhase||cfg.maxPlies<1||cfg.ms>20000||cfg.longMs>20000||cfg.matchMs>20000)throw Error('Invalid benchmark limits');
const data=path.resolve(args.archive??path.join(root,'data'));
const wasm=fs.readFileSync(path.resolve(args.wasm??path.join(root,'js/vendor/rd-classic.wasm')));
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const out=path.resolve(args.out??'r19-benchmark.json');
if(fs.existsSync(out))throw Error('Output already exists');
const {instance}=await WebAssembly.instantiate(wasm,{env:{rd_now_ms:()=>performance.now()}});
const rust=rustBackend(instance.exports);
function readMaybeGzip(file){const b=fs.readFileSync(file);return b[0]===31&&b[1]===139?gunzipSync(b):b;}
const small=readMaybeGzip(path.join(data,'rd-tb-123.gz'));
await installSmall(small);
const compactFile=path.join(data,'rd-tb-4.pack'),compact=fs.existsSync(compactFile);
const four=readMaybeGzip(compact?compactFile:path.join(data,'rd-tb-4.gz'));
if(compact)await installCompact4(four);else await installDense4(new Blob([four]));
const manifest=JSON.parse(fs.readFileSync(path.join(data,'manifest.json'),'utf8'));
const games=manifest.library.flatMap(f=>JSON.parse(fs.readFileSync(path.join(data,f),'utf8')).games);
let seed=cfg.seed>>>0;
function rand(n){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return Math.floor(seed/2**32*n);}
function shuffle(arr){for(let i=arr.length-1;i>0;i--){const j=rand(i+1);[arr[i],arr[j]]=[arr[j],arr[i]];}return arr;}
const moveKey=m=>moveSpec(m).join(':');
const normalize=s=>s.toLowerCase().replace(/[x×]/g,':');
const figures=s=>s.board.filter(Boolean).length;
const phaseOf=s=>figures(s)>=18?'early':figures(s)>=11?'middle':figures(s)>4?'late':null;
function recordedMove(state,row,next){
 const san=normalize(row.m),parts=san.split(/[-:]/),moves=getLegalMoves(state);
 const candidates=moves.filter(m=>{
   const route=normalize(moveToString(m));
   return san===route||(parts.length===2&&route.split(/[-:]/)[0]===parts[0]&&route.split(/[-:]/).at(-1)===parts[1]);
 });
 if(next){const expected=stateToFEN(fenToState(next.fen));return candidates.find(m=>stateToFEN(makeMove(state,m))===expected);}
 return candidates[0];
}
const phases=['early','middle','late'],selected=Object.fromEntries(phases.map(p=>[p,[]])),seen=new Set();
// One selected position per game; stratify board phase and color to move.
for(const g of shuffle(games.slice())){
 if(phases.every(p=>selected[p].length>=cfg.positionsPerPhase))break;
 if(!g.plies?.length)continue;
 let node={state:fenToState(g.plies[0].fen),parent:null};const choices=[];
 for(let i=0;i<g.plies.length-1;i++){
   const row=g.plies[i];
   if(stateToFEN(node.state)!==stateToFEN(fenToState(row.fen)))break;
   const m=recordedMove(node.state,row,g.plies[i+1]);if(!m)break;
   const ph=phaseOf(node.state),legalKeys=new Set(getLegalMoves(node.state).map(moveKey));
   const unique=stateToFEN(node.state);
   if(ph&&selected[ph].length<cfg.positionsPerPhase&&legalKeys.size>=2&&!seen.has(unique)&&!getGameStatus(node.state).over){
     const colorCount=selected[ph].filter(x=>x.node.state.turn===node.state.turn).length;
     if(colorCount<Math.ceil(cfg.positionsPerPhase/2))choices.push({ph,node,played:m,gameId:g.id??g.sig??'',row:i,fen:unique,legal:legalKeys.size});
   }
   node={state:makeMove(node.state,m),parent:node,move:m};
 }
 if(choices.length){
   // Prefer the least populated phase, then choose a reproducible random position.
   const min=Math.min(...choices.map(x=>selected[x.ph].length));
   const available=choices.filter(x=>selected[x.ph].length===min),x=available[rand(available.length)];
   selected[x.ph].push(x);seen.add(x.fen);
 }
}
if(phases.some(p=>selected[p].length!==cfg.positionsPerPhase))throw Error('Insufficient independent game samples: '+JSON.stringify(phases.map(p=>[p,selected[p].length])));
const benches=shuffle(phases.flatMap(p=>selected[p]));
console.log('Corpus',games.length,'games; selected',benches.length,'positions');

function run(engine,node,ms){
 const opts={engine,timeMs:ms,depth:cfg.depth,lines:cfg.lines,hashMb:cfg.hashMb};
 const start=performance.now();
 const r=analyze(engineHistory(node,opts),opts,null,null,engine==='rust'?rust:null);
 const elapsed=performance.now()-start;
 if(r.over||!r.lines?.length)throw Error('Unexpected terminal root '+stateToFEN(node.state));
 return {depth:r.depth,nodes:r.nodes,timeMs:elapsed,reportedMs:r.timeMs,source:r.source??'search',
   rootCount:r.rootCount,exact:r.exact===true,scoreWhite:r.scoreWhite,
   lines:r.lines.map(l=>({san:l.san,key:moveKey(l.move),scoreWhite:l.scoreWhite})),move:r.lines[0].move};
}
// Warm up both backends on the same small subset; exclude warmup from timings.
for(const x of benches.slice(0,4))for(const e of ['js','rust'])run(e,x.node,Math.min(100,cfg.ms));
const records=[];
const longKeys=new Set(phases.flatMap(p=>selected[p].slice(0,cfg.longPerPhase).map(x=>x.fen)));
for(const [i,x] of benches.entries()){
 const limits=[cfg.ms,...(cfg.longMs>0&&longKeys.has(x.fen)&&cfg.longMs!==cfg.ms?[cfg.longMs]:[])];
 for(const ms of limits){
  const rec={phase:x.ph,gameId:x.gameId,row:x.row,fen:x.fen,turn:x.node.state.turn,figures:figures(x.node.state),
    legal:x.legal,played:moveToString(x.played),playedKey:moveKey(x.played),ms};
  for(const e of (i%2?['rust','js']:['js','rust'])){
   const res=run(e,x.node,ms);delete res.move;
   rec[e]={...res,top1:res.lines[0].key===rec.playedKey,top3:res.lines.some(l=>l.key===rec.playedKey)};
  }
  records.push(rec);
 }
 if((i+1)%10===0||i+1===benches.length)console.log('Position samples:',i+1,'/',benches.length);
}
const med=a=>{if(!a.length)return null;const b=a.slice().sort((x,y)=>x-y),i=Math.floor(b.length/2);return b.length%2?b[i]:(b[i-1]+b[i])/2;};
const pct=(a,p)=>{if(!a.length)return null;return a.slice().sort((x,y)=>x-y)[Math.ceil(a.length*p)-1];};
function summarize(rows){
 const stat={n:rows.length,bestAgreement:rows.filter(x=>x.js.lines[0].key===x.rust.lines[0].key).length};
 for(const engine of ['js','rust']){
  const all=rows.map(x=>x[engine]),search=all.filter(x=>x.nodes>0);
  stat[engine]={top1:all.filter(x=>x.top1).length,top3:all.filter(x=>x.top3).length,
    searches:search.length,medianDepth:med(search.map(x=>x.depth)),medianMs:med(all.map(x=>x.timeMs)),
    p95Ms:pct(all.map(x=>x.timeMs),.95),medianNps:med(search.map(x=>1000*x.nodes/Math.max(x.timeMs,.001))),
    staticOnly:all.filter(x=>x.depth===0&&!x.exact).length,exactRoots:all.filter(x=>x.exact).length};
 }
 return stat;
}
const summaries={};
for(const ms of [...new Set(records.map(r=>r.ms))]){
 const rows=records.filter(r=>r.ms===ms);
 summaries[ms]={all:summarize(rows),...Object.fromEntries(phases.map(p=>[p,summarize(rows.filter(r=>r.phase===p))]))};
}
console.log('POSITION SUMMARY',JSON.stringify(summaries));
// Paired exploratory games. Same starting node in both colors; use unmodified UI
// terminal/clock adjudication. Cap without assigning a result.
const openings=selected.early.filter(x=>figures(x.node.state)>=20).concat(selected.early.filter(x=>figures(x.node.state)<20)).slice(0,cfg.matchPairs);
if(openings.length!==cfg.matchPairs)throw Error('Not enough paired openings');
const matches=[];
for(const [i,x] of openings.entries()){
 for(const jsColor of ['w','b']){
  let node=x.node;const plies=[];let status=getGameStatus(node.state);
  while(!status.over&&plies.length<cfg.maxPlies){
   const engine=node.state.turn===jsColor?'js':'rust',r=run(engine,node,cfg.matchMs);
   const move=r.move;
   plies.push({engine,san:moveToString(move),depth:r.depth,nodes:r.nodes,timeMs:r.timeMs,scoreWhite:r.scoreWhite});
   node={state:makeMove(node.state,move),parent:node,move};
   status=getGameStatus(node.state);
  }
  const result=!status.over?'unresolved':status.winner===null?'draw':status.winner===jsColor?'js':'rust';
  matches.push({opening:i,fen:x.fen,jsColor,plies,result,reason:status.over?status.reason:'ply cap',finalFen:stateToFEN(node.state)});
 }
 console.log('Paired openings:',i+1,'/',openings.length,'results',matches.map(m=>m.result).join(','));
}
const matchSummary={games:matches.length,js:0,rust:0,draw:0,unresolved:0};
for(const m of matches)matchSummary[m.result]++;
const bundledJS=fs.readFileSync(path.join(root,'js/vendor/rd-engine.js'));
const report={schema:1,config:cfg,provenance:{cpu:os.cpus()[0]?.model,node:process.version,platform:process.platform,
  wasmSha256:sha(wasm),jsSha256:sha(bundledJS),smallSha256:sha(small),fourSha256:sha(four),fourFormat:compact?'compact':'dense',archiveGames:games.length},
  summaries,matchSummary,records,matches};
fs.writeFileSync(out,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log('MATCH SUMMARY',JSON.stringify(matchSummary));
console.log('Saved',out);
