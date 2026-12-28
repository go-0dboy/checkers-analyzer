/** Optional format check against the official 1–3-piece legacy asset and the rebuilt R19 dense file (uncompressed). */
import fs from 'node:fs';import zlib from 'node:zlib';import assert from 'node:assert/strict';
import rd from '../js/vendor/rd-engine.js';
import {installSmall,installDense4,verifiedTablebase} from '../js/verified-tablebase.js';
const small=fs.readFileSync(process.argv[2]),dense=fs.readFileSync(process.argv[3]);
await installSmall(zlib.gunzipSync(fs.readFileSync('data/rd-tb-123.gz')));
await installDense4(new Blob([dense]));
const p=new rd.Position(),n=small.readUInt32LE(16);let count=0;
for(let i=0;i<n;i++){
 const o=32+i*20;for(let k=0;k<4;k++)p.b[k]=small.readUInt32LE(o+k*4);
 p.sideToMove=small[o+16];p.reversiblePly=0;
 const wdl=small.readInt8(o+17),dtm=small.readUInt16LE(o+18),got=verifiedTablebase.probeScore(p);
 assert(got);assert.equal(got.wdl,wdl);assert.equal(got.dtm,dtm);count++;
}
console.log('Exact 1–3-piece records:',count);
let seed=17,seen=0;const rand=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/2**32;};
const choose=(n,k)=>{let x=1;for(let i=1;i<=k;i++)x=x*(n-i+1)/i;return Math.round(x);};
const slots=Number(dense.readBigUInt64LE(24));
for(let i=0;i<20000;i++){
 const slot=Math.floor(rand()*slots),code=dense[64+3*slot],dtm=dense.readUInt16LE(64+3*slot+1);
 const assignment=Math.floor(slot/2)%256;let rank=Math.floor(slot/512),prev=-1;
 p.b.fill(0);p.sideToMove=slot%2;p.reversiblePly=0;
 for(let k=0;k<4;k++){for(let s=prev+1;s<32;s++){const q=choose(31-s,3-k);if(rank<q){prev=s;p.b[(assignment>>2*k)&3]|=1<<s;break;}rank-=q;}}
 const got=verifiedTablebase.probeScore(p);
 if(code<2||dtm>30&&code!==3){assert.equal(got,null);continue;}
 assert(got);assert.equal(got.wdl,code-3);assert.equal(got.dtm,dtm);seen++;
}
console.log('4-piece dense verification: 20000 slots,',seen,'resolved probes');
