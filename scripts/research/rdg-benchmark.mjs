/*
 * Research benchmark, not a production RDG format. Run from R19 analyzer:
 * node scripts/research/rdg-benchmark.mjs /tmp/rdg-results
 * Compare identical normalized game records. No repository data modified.
 */
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';import {gzipSync,brotliCompressSync,constants} from 'node:zlib';
import {execFileSync} from 'node:child_process';
const {initialState,createState,fenToState,stateToFEN,pdnSquareToIdx,squareName,getLegalMoves,moveToString,makeMove,nameToIdx}=await import(pathToFileURL(path.resolve('js/rules.js')));
const games=JSON.parse(fs.readFileSync('data/games.json')).games;
const out=process.argv[2]||'/tmp/rdg-results';fs.mkdirSync(out,{recursive:true});
const start=stateToFEN(initialState()),result={'1-1':1,'1/2-1/2':1,'2-0':0,'1-0':0,'0-2':2,'0-1':2},rt=['1-0','1/2-1/2','0-1'];
const number=new Map(Array.from({length:32},(_,i)=>[pdnSquareToIdx(i+1),i]));
// MSB-first codec, simple fixed-width and truncated binary ranks.
class Bits{constructor(){this.a=[];this.v=0;this.used=0;this.n=0;}add(x,n){for(let i=n-1;i>=0;i--){this.v=(this.v<<1)|((x>>i)&1);this.used++;this.n++;if(this.used===8){this.a.push(this.v);this.v=0;this.used=0;}}}finish(){if(this.used)this.a.push(this.v<<(8-this.used));return Buffer.from(this.a);}}
class Read{constructor(b){this.b=b;this.p=0;}take(n){let x=0;for(let i=0;i<n;i++,this.p++){assert(this.p<this.b.length*8,'EOF');x=(x<<1)|((this.b[this.p>>3]>>(7-(this.p&7)))&1);}return x;}}
function varint(b,n){while(n>=128){b.add((n&127)|128,8);n>>>=7;}b.add(n,8);}
function readvar(r){let n=0,k=0,v;do{v=r.take(8);n|=(v&127)<<k;k+=7;}while(v&128);return n;}
function key10(s){let v=BigInt(s.turn==='b');for(let i=1;i<=32;i++)v=v*5n+BigInt([null,'w','W','b','B'].indexOf(s.board[pdnSquareToIdx(i)]));return v.toString(16).padStart(20,'0');}
function header(b,g){b.add(result[g.result],2);varint(b,g.plies.length);const s=fenToState(g.plies[0].fen);b.add(Number(stateToFEN(s)!==start),1);
 if(stateToFEN(s)!==start){b.add(Number(s.turn==='b'),1);for(let i=1;i<=32;i++)b.add([null,'w','W','b','B'].indexOf(s.board[pdnSquareToIdx(i)]),3);}}
function readHeader(r,g){assert.equal(r.take(2),result[g.result]);assert.equal(readvar(r),g.plies.length);if(!r.take(1))return initialState();const turn=r.take(1)?'b':'w',board=Array(64).fill(null);for(let i=1;i<=32;i++)board[pdnSquareToIdx(i)]=[null,'w','W','b','B'][r.take(3)];return createState(board,turn);}
const legal=s=>getLegalMoves(s).sort((a,b)=>moveToString(a)<moveToString(b)?-1:moveToString(a)>moveToString(b)?1:0);
function trunc(b,x,n){let k=Math.floor(Math.log2(n)),u=2**(k+1)-n;if(x<u)b.add(x,k);else b.add(x+u,k+1);}
function untrunc(r,n){const k=Math.floor(Math.log2(n)),u=2**(k+1)-n,x=r.take(k);return x<u?x:((x<<1)|r.take(1))-u;}
const kinds=['pdn','text','lid-pair','coord','rank-fixed','rank-trunc'];
const blocks=Object.fromEntries(kinds.map(k=>[k,[]]));let buffers={},count=0,positions=0,forced=0,nonstandard=0;
const indexRows=[],starts=[];let ordinal=0;
// One independently compressible block per 256 games. All encodings use same block boundaries.
// Binary headers store only result, number of plies, and conditional initial position.
function startBlock(){buffers={pdn:[],text:[], 'lid-pair':new Bits(),coord:new Bits(),'rank-fixed':new Bits(),'rank-trunc':new Bits()};count=0;}
function endBlock(){for(const k of kinds)blocks[k].push(k==='pdn'||k==='text'?Buffer.from(buffers[k].join('')):buffers[k].finish());}
startBlock();
for(let id=0;id<games.length;id++){
 const g=games[id],s0=stateToFEN(fenToState(g.plies[0].fen));nonstandard+=s0!==start;starts.push(ordinal);
 const movesText=g.plies.map(x=>x.m);
 buffers.pdn.push('[GameType "25"]\n[Result "'+rt[result[g.result]]+'"]\n'+(s0===start?'':'[SetUp "1"]\n[FEN "'+s0.toUpperCase()+'"]\n')+'\n'+movesText.map((m,i)=>(i%2===0?(i/2+1)+'. ':'')+m).join(' ')+' '+rt[result[g.result]]+'\n\n');
 buffers.text.push((s0===start?'':s0+' ')+movesText.join(' ')+' '+rt[result[g.result]]+'\n');
 for(const k of kinds.slice(2))header(buffers[k],g);
 let s=fenToState(g.plies[0].fen);
 for(let ply=0;ply<g.plies.length;ply++){
  const row=g.plies[ply],san=row.m,parts=san.split(/[-:x×]/).map(nameToIdx),take=Number(!san.includes('-'));positions++;
  assert.equal(stateToFEN(s),stateToFEN(fenToState(row.fen)));indexRows.push([key10(s),id,ply,ordinal++].join('\t')+'\n');
  // Lidraughts published pair codec: 2 bytes per segment; extra 1-bit
  // continuation framing per capture, to make a self-contained game record.
  for(let j=1;j<parts.length;j++){buffers['lid-pair'].add((take<<6)+number.get(parts[j-1])+1,8);buffers['lid-pair'].add(number.get(parts[j])+1,8);if(take)buffers['lid-pair'].add(Number(j<parts.length-1),1);}
  buffers.coord.add(number.get(parts[0]),5);buffers.coord.add(take,1);
  for(let j=1;j<parts.length;j++){buffers.coord.add(number.get(parts[j]),5);if(take)buffers.coord.add(Number(j<parts.length-1),1);}
  const ms=legal(s),m=ms.find(m=>moveToString(m)===san);assert(m,'No exact path '+san);const n=ms.length,j=ms.indexOf(m);forced+=n===1;
  buffers['rank-fixed'].add(j,Math.ceil(Math.log2(n)));trunc(buffers['rank-trunc'],j,n);
  s=makeMove(s,m);
 }
 indexRows.push([key10(s),id,g.plies.length,ordinal++].join('\t')+'\n');
 if(++count===256){endBlock();startBlock();}
}
if(count)endBlock();starts.push(ordinal);
fs.writeFileSync(path.join(out,'index.tsv'),indexRows.join(''));fs.writeFileSync(path.join(out,'starts.json'),JSON.stringify(starts));
function decode(k,bb,gs){
 const r=new Read(bb);for(const g of gs){let s=readHeader(r,g);assert.equal(stateToFEN(s),stateToFEN(fenToState(g.plies[0].fen)));
 for(const row of g.plies){
  let san;if(k==='coord'){const from=squareName(pdnSquareToIdx(r.take(5)+1)),take=r.take(1),p=[from];do{p.push(squareName(pdnSquareToIdx(r.take(5)+1)));}while(take&&r.take(1));san=p.join(take?':':'-');}
  else if(k==='lid-pair'){const a=r.take(8),take=a>>6,p=[squareName(pdnSquareToIdx(a&63))];p.push(squareName(pdnSquareToIdx(r.take(8))));if(take)while(r.take(1)){const f=r.take(8);assert.equal(f>>6,1);assert.equal(squareName(pdnSquareToIdx(f&63)),p.at(-1));p.push(squareName(pdnSquareToIdx(r.take(8))));}san=p.join(take?':':'-');}
  else{assert.equal(stateToFEN(s),stateToFEN(fenToState(row.fen)));const ms=legal(s),rank=k==='rank-fixed'?r.take(Math.ceil(Math.log2(ms.length))):untrunc(r,ms.length),m=ms[rank];assert(m);san=moveToString(m);s=makeMove(s,m);}
  assert.equal(san,row.m);
 }}assert(bb.length*8-r.p<8);}
const comp={gzip:b=>gzipSync(b,{level:9}),brotli:b=>brotliCompressSync(b,{params:{[constants.BROTLI_PARAM_QUALITY]:11}}),zstd:b=>execFileSync('zstd',['-q','-19','-c'],{input:b,maxBuffer:10e6}),xz:b=>execFileSync('xz',['-9','-c'],{input:b,maxBuffer:10e6})};
const metrics={};let t=performance.now();
for(const k of kinds){
 const raw=Buffer.concat(blocks[k]);fs.writeFileSync(path.join(out,k+'.bin'),raw);
 const m={raw:raw.length,blocks:blocks[k].length,dir:blocks[k].length*16,global:{},block:{}};
 for(const [name,fn] of Object.entries(comp)){m.global[name]=fn(raw).length;let total=0;for(const b of blocks[k])total+=fn(b).length;m.block[name]=total+m.dir;}
 if(k!=='text'&&k!=='pdn'){let i=0;for(const b of blocks[k])decode(k,b,games.slice(i*256,++i*256));m.roundtrip=true;}
 metrics[k]=m;console.log(k,JSON.stringify(m));
}
// Verify the reduced PDN with the analyzer parser as well.
const {parsePDN}=await import(pathToFileURL(path.resolve('js/pdn.js')));
const pdnGames=Buffer.concat(blocks.pdn).toString('utf8').trim().split(/\n\n(?=\[GameType)/);
assert.equal(pdnGames.length,games.length);
let checked=0;
for(let i=0;i<pdnGames.length;i++){
 const p=parsePDN(pdnGames[i]),g=games[i];assert.equal(p.skipped.length,0);assert.equal(p.result,rt[result[g.result]]);assert.equal(stateToFEN(p.rootState),stateToFEN(fenToState(g.plies[0].fen)));
 let cur=p.tree[0];for(const row of g.plies){assert.equal(moveToString(cur.move),row.m);checked++;cur=cur.children[0];}assert.equal(cur,undefined);
}
assert.equal(checked,positions);metrics.pdn.roundtrip=true;
const info={games:games.length,positions,forced,nonstandard,indexRows:ordinal,metrics,compressionAndRoundtripSeconds:(performance.now()-t)/1000};
fs.writeFileSync(path.join(out,'metrics.json'),JSON.stringify(info,null,2));console.log(JSON.stringify(info));
