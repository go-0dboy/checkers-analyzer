// Full independent verification of runtime oracle against original tablebase.
import fs from 'node:fs';import zlib from 'node:zlib';import assert from 'node:assert/strict';
import {createState,toPosition} from '../js/rules.js';
import {installDense4,verifiedTablebase} from '../js/verified-tablebase.js';
import {specialDraw} from '../js/adjudication.js';
await installDense4(new Blob([zlib.gunzipSync(fs.readFileSync('data/rd-tb-4.gz'))]));
const off=[],road=[];
for(let i=0;i<64;i++)if((i%8+Math.floor(i/8))%2===0)(i%8===Math.floor(i/8)?road:off).push(i);
let checked=0,draws=0,decisive=0;
for(let a=0;a<24;a++)for(let b=a+1;b<24;b++)for(let c=b+1;c<24;c++)for(let t=0;t<8;t++)for(const r of road)for(const strong of ['w','b'])for(const turn of ['w','b']){
 const positions=[off[a],off[b],off[c]],board=Array(64).fill(null),types=positions.map((_,i)=>t&(1<<i)?strong.toUpperCase():strong);
 if(positions.some((i,j)=>i>=56&&types[j]===strong))continue;
 for(let j=0;j<3;j++)board[strong==='w'?positions[j]:63-positions[j]]=types[j];
 board[strong==='w'?r:63-r]=strong==='w'?'B':'W';const s=createState(board,turn);s.roadMoves=5;
 const tb=verifiedTablebase.probeRaw(toPosition(s));assert(tb);assert.equal(!!specialDraw(s),tb.wdl===0);checked++;if(tb.wdl===0)draws++;else decisive++;
}
console.log({checked,draws,decisive,mismatch:0});
