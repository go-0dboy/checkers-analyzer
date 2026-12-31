/** Reproduce R44 book. Input: original v0.4.2 book JSON (verified SHA).
 * Verify both book-reachable positions and standard-start RDG routes.
 * Exclude ambiguous upstream hash keys and illegal moves; preserve statistics.
 */
import fs from 'node:fs';import {gzipSync} from 'node:zlib';import {createHash} from 'node:crypto';
import {readHeader,loadBlock,blockRecords} from '../js/rdg/format.js';import {walk,posKey,hex,compare} from '../js/rdg/codec.js';
import {initialState,stateToFEN,toPosition,getLegalMoves,makeMove,encode} from '../js/rules.js';
const input=process.argv[2];if(!input)throw Error('Usage: node scripts/pack-engine-book.mjs original-book.json [output-directory]');
const sha=a=>createHash('sha256').update(a).digest('hex'),source=fs.readFileSync(input),sourceSHA=sha(source);
if(sourceSHA!=='1b9da1265530aa7eb7dd4a1f1130ce696a40e7f513d2b00fe1e8bb3009027da8')throw Error('Unexpected source book');
const book=JSON.parse(source),output=process.argv[3]||'data';
const states=new Map(),ambiguous=new Set(),seen=new Set(),queue=[initialState()];
const key=s=>{const p=toPosition(s);return (p.key>>>0)+':'+(p.keyHi>>>0)},mk=v=>(v.lo>>>0)+':'+(v.hi>>>0);
const remember=s=>{const k=key(s);if(!book.positions[k])return false;const h=hex(posKey(s)),prev=states.get(k);if(prev&&prev.h!==h)ambiguous.add(k);else if(!prev)states.set(k,{s,h});return true;};
for(let i=0;i<queue.length;i++){const s=queue[i],h=hex(posKey(s));if(seen.has(h))continue;seen.add(h);if(!remember(s)||s.plies>=32)continue;const ms=new Map(getLegalMoves(s).map(m=>[mk(encode(s,m)),m]));for(const r of book.positions[key(s)])if(ms.has(mk(r)))queue.push(makeMove(s,ms.get(mk(r))));}
const rdg=new Blob([fs.readFileSync(new URL('../data/rdg-source/library.rdg',import.meta.url))]),head=await readHeader(rdg),standard=stateToFEN(initialState());let scanned=0;
for(const block of head.gameBlocks)for(const a of blockRecords(await loadBlock(rdg,block),false)){
 let std=false;walk(a,(s,i)=>{if(i===0)std=stateToFEN(s)===standard;if(std&&i<book.maxPly)remember(s);});scanned++;
}
const rows=[];let invalid=0;
for(const [k,{s}] of states){const legal=new Set(getLegalMoves(s).map(m=>mk(encode(s,m)))),row=book.positions[k].filter(m=>{if(legal.has(mk(m)))return true;invalid++;return false;});if(!ambiguous.has(k)&&row.length)rows.push({pk:posKey(s),row});}
rows.sort((a,b)=>compare(a.pk,b.pk));
const moves=rows.reduce((n,r)=>n+r.row.length,0),offset=32+17*rows.length,data=new Uint8Array(offset+20*moves),dv=new DataView(data.buffer);data.set(new TextEncoder().encode('RDBK0001'));
[2,book.maxPly,rows.length,moves,offset,0].forEach((v,i)=>dv.setUint32(8+i*4,v,true));let j=0;
for(let i=0;i<rows.length;i++){const r=rows[i],at=32+i*17;if(i&&compare(rows[i-1].pk,r.pk)>=0)throw Error('Duplicate exact key');data.set(r.pk,at);dv.setUint32(at+13,j,true);for(const m of r.row){if(m.games!==m.wins+m.draws+m.losses||m.games<3)throw Error('Invalid stats');[m.lo,m.hi,m.games,m.wins,m.draws].forEach((v,k)=>dv.setUint32(offset+j*20+k*4,v,true));j++;}}
const z=gzipSync(data,{level:9}),manifest={format:'rd-opening-book-v1',rulesRevision:2,maxPly:book.maxPly,sourceRevision:'7e95cc5372d2c1930b51b36342923a9b33f26a62',sourceFile:'books/book-extended-candidate.json',sourceSHA256:sourceSHA,sourceGames:book.accepted,sourcePositions:Object.keys(book.positions).length,sourceMoves:Object.values(book.positions).reduce((n,r)=>n+r.length,0),positions:rows.length,moves,excludedAmbiguousKeys:ambiguous.size,excludedIllegalMoves:invalid,bytes:data.length,sha256:sha(data),gzipBytes:z.length,gzipSHA256:sha(z)};
fs.mkdirSync(output,{recursive:true});fs.writeFileSync(output+'/rd-book.gz',z);fs.writeFileSync(output+'/rd-book.json',JSON.stringify(manifest,null,2)+'\n');console.log({scanned,...manifest});
