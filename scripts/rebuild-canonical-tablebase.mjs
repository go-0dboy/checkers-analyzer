/** Rebuild the 4-piece shard of the existing JSTBD201 layout after the R19
 * capture-rule correction. Reuses the independently checked 1–3-piece
 * shard as the exact boundary. No search/evaluation or heuristic pruning.
 *
 * Two passes construct the reverse graph of quiet 4-piece moves. Captures
 * enter the solved smaller shard. An increasing-DTM retrograde queue then
 * settles wins and losses, leaving only draws. Duplicate routes/edges are
 * counted consistently. The old dense data is never used for solving.
 * Run: node scripts/rebuild-canonical-tablebase.mjs /tmp/rd-tb-4-r19.gz
 * Verify the result with tests/verify-canonical-tablebases.mjs before use.
 */
import fs from 'node:fs';
import {gunzipSync,gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import rd from '../js/vendor/rd-engine.js';

const out=process.argv[2];
if(!out||fs.existsSync(out))throw Error('Supply a new output file; never overwrite an existing tablebase');
const small=gunzipSync(fs.readFileSync('data/rd-tb-123.gz'));
const sha=b=>createHash('sha256').update(b).digest('hex');
if(small.length!==651008||sha(small)!=='b4c04e8ad1035283b5725ab9a3a4fbea0d3bfbedf875f65b41d7f9768c679c40')throw Error('Invalid solved boundary');
const C=Array.from({length:33},()=>new Uint32Array(5));
for(let n=0;n<=32;n++){C[n][0]=1;for(let k=1;k<=Math.min(n,4);k++)C[n][k]=(n?C[n-1][k-1]+C[n-1][k]:0);}
const offsets=[0,0,256,16128],slots=C[32][4]*512;
const code=new Uint8Array(slots),dtm=new Uint16Array(slots),remaining=new Uint8Array(slots);
const degree=new Uint32Array(slots),start=new Uint32Array(slots+1);
const board=new rd.Position(),b=board.b,list=new rd.MoveList(),squares=new Int8Array(4);
let nChild=0;
function childSlot(side){
 let occ=(b[0]|b[1]|b[2]|b[3])>>>0,n=rd.popcount(occ),rank=C[32][n]-1,assignment=0,i=0,k=n;
 nChild=n;
 while(occ){const sq=rd.lsb(occ),mask=(1<<sq)>>>0;occ=(occ&(occ-1))>>>0;
  rank-=C[31-sq][k--];const t=b[1]&mask?1:b[2]&mask?2:b[3]&mask?3:0;assignment|=t<<(2*i++);
 }
 return ((rank*4**n+assignment)<<1)|side;
}
function eachValid(fn){
 let rank=0;
 function visit(){
  for(let a=0;a<256;a++){
   b.fill(0);for(let i=0;i<4;i++)b[(a>>(2*i))&3]|=1<<squares[i];
   if((b[0]&15)||(b[2]&0xf0000000))continue;
   const base=(rank*256+a)<<1;fn(base,0);fn(base|1,1);
  }
  rank++;
 }
 function choose(i,from){if(i===4){visit();return;}for(let s=from;s<=28+i;s++){squares[i]=s;choose(i+1,s+1);}}
 choose(0,0);
}
function forChildren(side,fn){
 for(let i=0;i<list.count;i++){
  rd.applyMove(board,list.lo[i],list.hi[i],side,0);
  const slot=childSlot(side^1);rd.undoMove(board,0);fn(slot,nChild);
 }
}
// Code 0 invalid, 1 unresolved, 2 loss, 3 draw, 4 win.
let valid=0,edges=0,boundary=0;
const t=performance.now();
eachValid((slot,side)=>{
 valid++;rd.generateAllMoves(board,side,list);
 if(!list.count){code[slot]=2;boundary++;return;}
 if(list.hi[0]){
  let minLoss=65535,maxWin=0,draw=false;
  forChildren(side,(child,n)=>{
   if(n>=4||!n)throw Error('Non-capture in capture list');
   const rec=small[offsets[n]+child];if(rec===255||rec===undefined)throw Error('Unsolved smaller child');
   const wdl=(rec>>>6)-1,d=rec&63;
   if(wdl<0)minLoss=Math.min(minLoss,d);else if(wdl===0)draw=true;else maxWin=Math.max(maxWin,d);
  });
  code[slot]=minLoss<65535?4:draw?3:2;
  dtm[slot]=code[slot]===4?minLoss+1:code[slot]===2?maxWin+1:0;
  boundary++;return;
 }
 if(list.count>255)throw Error('Too many outgoing moves');
 code[slot]=1;remaining[slot]=list.count;
 forChildren(side,(child,n)=>{if(n!==4)throw Error('Capture in quiet list');degree[child]++;edges++;});
});
console.log('Boundary/degree pass:',{valid,boundary,edges,seconds:(performance.now()-t)/1000});
for(let i=0;i<slots;i++)start[i+1]=start[i]+degree[i];
if(start[slots]!==edges)throw Error('Edge count overflow');
const predecessors=new Uint32Array(edges);
degree.set(start.subarray(0,slots));
eachValid((slot,side)=>{
 if(code[slot]!==1)return;
 rd.generateAllMoves(board,side,list);
 forChildren(side,(child,n)=>{if(n!==4)throw Error('Bad predecessor');const at=degree[child]++;if(at>=start[child+1])throw Error('CSR overflow');predecessors[at]=slot;});
});
for(let i=0;i<slots;i++)if(degree[i]!==start[i+1])throw Error('CSR underfill');
console.log('Reverse graph ready:',(performance.now()-t)/1000,'s');

// Increasing-distance linked buckets: each decisive state is inserted once.
const head=new Int32Array(65536).fill(-1),next=new Int32Array(slots);
let maxBucket=0,queued=0,processed=0;
function push(slot,d){
 if(!Number.isInteger(d)||d<0||d>=head.length)throw Error('DTM overflow');
 next[slot]=head[d];head[d]=slot;maxBucket=Math.max(maxBucket,d);queued++;
}
for(let i=0;i<slots;i++)if(code[i]===2||code[i]===4)push(i,dtm[i]);
for(let d=0;d<=maxBucket;d++){
 while(head[d]!==-1){
  const child=head[d];head[d]=next[child];processed++;
  for(let i=start[child];i<start[child+1];i++){
   const parent=predecessors[i];if(code[parent]!==1)continue;
   if(code[child]===2){code[parent]=4;dtm[parent]=d+1;push(parent,d+1);}
   else {if(!remaining[parent])throw Error('Retrograde counter underflow');if(--remaining[parent]===0){code[parent]=2;dtm[parent]=d+1;push(parent,d+1);}}
  }
 }
}
if(queued!==processed)throw Error('Unprocessed queue');
const raw=Buffer.alloc(64+slots*3);
raw.write('JSTBD201',0,'ascii');raw.writeUInt32LE(2,8);raw.writeUInt32LE(4,12);
raw.writeUInt32LE(3,16);raw.writeUInt32LE(30,20);
raw.writeBigUInt64LE(BigInt(slots),24);raw.writeBigUInt64LE(BigInt(valid),32);
raw.writeUInt32LE(1,40);raw.writeUInt32LE(3,44); // corrected capture rules revision
let wins=0,draws=0,losses=0,maxDtm=0;
for(let i=0,j=64;i<slots;i++,j+=3){
 if(code[i]===1)code[i]=3;
 if(code[i]===2)losses++;else if(code[i]===3)draws++;else if(code[i]===4)wins++;
 maxDtm=Math.max(maxDtm,dtm[i]);raw[j]=code[i];raw.writeUInt16LE(dtm[i],j+1);
}
if(wins+draws+losses!==valid)throw Error('Missing states');
fs.writeFileSync(out,gzipSync(raw,{level:9,mtime:0}),{flag:'wx'});
console.log(JSON.stringify({valid,wins,draws,losses,maxDtm,edges,boundary,sha256:sha(raw),seconds:(performance.now()-t)/1000}));
