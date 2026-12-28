/** Exhaustive WDL/DTM certificate over the actual bundled 1–4-piece assets.
 * Uses the amended production move generator and checks raw records without
 * the UI's 30 reversible-ply filter. For decisive records, the strict DTM
 * descent supplies the finite winning/losing certificate; draws have a
 * draw successor and no losing successor. No heuristic search is involved.
 * Run from the repository root: node tests/verify-canonical-tablebases.mjs
 */
import fs from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import rd from '../js/vendor/rd-engine.js';
const small=gunzipSync(fs.readFileSync('data/rd-tb-123.gz'));
const dense=gunzipSync(fs.readFileSync(process.argv[2]||'data/rd-tb-4.gz'));
const offsets=[0,0,256,16128],comb=Array.from({length:33},()=>new Uint32Array(5));
for(let n=0;n<=32;n++){comb[n][0]=1;for(let k=1;k<=Math.min(n,4);k++)comb[n][k]=(n?comb[n-1][k-1]+comb[n-1][k]:0);}
if(small.length!==651008||dense.length!==55234624||dense.toString('ascii',0,8)!=='JSTBD201')throw Error('Unexpected input format');
const hash=b=>createHash('sha256').update(b).digest('hex');
console.log('Input SHA-256',hash(small),hash(dense));
const board=new rd.Position(),b=board.b,list=new rd.MoveList();
function raw(n,slot){
 if(n<4){const v=small[offsets[n]+slot];return v===255?0:((v&63)<<3)|((v>>>6)+2);}
 const off=64+slot*3;return ((dense[off+1]|dense[off+2]<<8)<<3)|dense[off];
}
function child(side){
 let occ=(b[0]|b[1]|b[2]|b[3])>>>0,n=rd.popcount(occ),rank=comb[32][n]-1,assignment=0,i=0,k=n;
 while(occ){const sq=rd.lsb(occ),mask=(1<<sq)>>>0;occ=(occ&(occ-1))>>>0;
  rank-=comb[31-sq][k--];const t=b[1]&mask?1:b[2]&mask?2:b[3]&mask?3:0;assignment|=t<<(2*i++);
 }
 return raw(n,((rank*4**n+assignment)<<1)|side);
}
const results=[];
for(let n=1;n<=4;n++){
 const stats={pieces:n,valid:0,invalid:0,edges:0,wins:0,draws:0,losses:0,maxDtm:0,mismatches:0,wdlMismatches:0,missing:0};
 const squares=new Int8Array(n),assignments=4**n;let rank=0;
 function visit(){
  for(let a=0;a<assignments;a++){
   b.fill(0);for(let i=0;i<n;i++)b[(a>>(2*i))&3]|=1<<squares[i];
   // JS square 0..3: white promotion rank; 28..31: black promotion rank.
   const valid=!(b[0]&15)&&!(b[2]&0xf0000000);
   for(let side=0;side<2;side++){
    const slot=((rank*assignments+a)<<1)|side,record=raw(n,slot),code=record&7,dtm=record>>>3;
    if(!valid){stats.invalid++;if(record!==0)throw Error('Invalid board with record '+n+':'+slot);continue;}
    stats.valid++;
    if(code<2||code>4){stats.missing++;continue;}
    stats.maxDtm=Math.max(stats.maxDtm,dtm);if(code===2)stats.losses++;else if(code===3)stats.draws++;else stats.wins++;
    rd.generateAllMoves(board,side,list);stats.edges+=list.count;
    let minLoss=65535,maxWin=0,draws=0;
    for(let i=0;i<list.count;i++){
     rd.applyMove(board,list.lo[i],list.hi[i],side,0);
     const rec=child(side^1),c=rec&7,d=rec>>>3;
     rd.undoMove(board,0);
     if(c===2)minLoss=Math.min(minLoss,d);else if(c===3)draws++;else if(c===4){maxWin=Math.max(maxWin,d);}else throw Error('Missing legal child '+n+':'+slot);
    }
    const expected=minLoss<65535?4:draws?3:2;
    const expectedDtm=expected===4?minLoss+1:expected===3?0:list.count?maxWin+1:0;
    if(expected!==code||expectedDtm!==dtm){
     if(stats.mismatches<10){board.sideToMove=side;console.log('MISMATCH',n,slot,rd.formatPosition(board),[code,dtm],'expected',[expected,expectedDtm]);}
     stats.mismatches++;if(expected!==code)stats.wdlMismatches++;
    }
   }
  }
  rank++;
 }
 function choose(i,start){if(i===n){visit();return;}for(let s=start;s<=32-n+i;s++){squares[i]=s;choose(i+1,s+1);}}
 choose(0,0);console.log(JSON.stringify(stats));results.push(stats);
}
if(results.some(s=>s.mismatches||s.missing))process.exitCode=1;
