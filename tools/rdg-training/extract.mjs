/** Extract a static, quiet, game-grouped WDL corpus directly from RDG.
 * Run from checkers-analyzer rdg packer checkout, with JS upstream pinned.
 */
import fs from 'node:fs';import path from 'node:path';import {createHash} from 'node:crypto';import {createRequire} from 'node:module';import {pathToFileURL} from 'node:url';import assert from 'node:assert/strict';
const base=process.cwd(),load=p=>import(pathToFileURL(path.resolve(base,p)));
const {readHeader,loadBlock,blockRecords}=await load('tools/rdg/format.js'),{identity,walk}=await load('tools/rdg/codec.js'),{boardSpec}=await load('js/rust-engine.js'),{createState,toPosition}=await load('js/rules.js'),rd=(await load('js/vendor/rd-engine.js')).default;
const src=process.argv[2],jsSource=process.argv[3],out=process.argv[4];fs.mkdirSync(out,{recursive:true});
const require=createRequire(path.join(jsSource,'package.json')),ps=require('./evaluate-psqt.js'),str=require('./evaluate-strategic.js'),baseline=rd.createDefaultEvaluator();
const sha=b=>createHash('sha256').update(b).digest('hex');
const srcBytes=fs.readFileSync(src),file=new Blob([srcBytes]),h=await readHeader(file),games=[],ids=new Map();let plies=0;
for(const b of h.gameBlocks)for(const a of blockRecords(await loadBlock(file,b),false)){const k=identity(a),r=a[0]&3;ids.set(k,(ids.get(k)||0)|(1<<r));games.push({a,k,r});}
assert.equal(games.length,h.games);
function rev(x){x=((x>>>1)&0x55555555)|((x&0x55555555)<<1);x=((x>>>2)&0x33333333)|((x&0x33333333)<<2);x=((x>>>4)&0x0f0f0f0f)|((x&0x0f0f0f0f)<<4);x=((x>>>8)&0x00ff00ff)|((x&0x00ff00ff)<<8);return ((x>>>16)|(x<<16))>>>0;}
function key(p){const q=[rev(p[1]),rev(p[0]),rev(p[2]),1-p[3]],a=p.join(','),b=q.join(',');return a<b?a:b;}
function count(x){x>>>=0;let n=0;while(x){x&=x-1;n++;}return n;}
const rows=[[],[],[]],stats={games:h.games,plies:h.plies,excludedConflictRecords:0,excludedNoSample:0,skippedCapture:0,skippedSmall:0,skippedEarly:0,skippedClock:0,rawSamples:[0,0,0],gamesByRole:[0,0,0],overlapRemoved:[0,0,0],sampleCounts:[0,0,0],includedGames:[0,0,0],resultCounts:[[0,0,0],[0,0,0],[0,0,0]],seed:'RDG-HCE-20261228',sourceSha256:sha(srcBytes),rules:'ru64-r19-full-route-ascii-v1'};
const t=performance.now();
for(let i=0;i<games.length;i++){
 const g=games[i];if((ids.get(g.k)&(ids.get(g.k)-1))!==0){stats.excludedConflictRecords++;continue;}
 const gid=sha(Buffer.from(g.k,'latin1')),bucket=parseInt(sha(stats.seed+gid).slice(0,8),16)%100,role=bucket<75?0:bucket<85?1:2;stats.gamesByRole[role]++;
 const seen=new Set(),pool=[];
 walk(g.a,(s,ply,j,m)=>{
  if(!m)return;if(ply<8){stats.skippedEarly++;return;}if(m.isCapture){stats.skippedCapture++;return;}if(s.reversiblePly>=30){stats.skippedClock++;return;}
  const p=boardSpec(s);if(count(p[0]|p[1])<=4){stats.skippedSmall++;return;}
  const k=key(p);if(seen.has(k))return;seen.add(k);pool.push({p,k,ply});
 });
 if(!pool.length){stats.excludedNoSample++;continue;}
 const n=Math.min(10,pool.length),selected=Array.from({length:n},(_,j)=>pool[Math.floor((j+0.5)*pool.length/n)]);
 rows[role].push({gid,result:2-g.r,selected});stats.rawSamples[role]+=n;
 if(i%10000===0)console.log('games scanned',i,'samples',stats.rawSamples,'seconds',((performance.now()-t)/1000).toFixed(1));
}
// No exact board or 180-degree color inversion may cross selected roles.
// Higher-priority holdout gets the position; reweight each remaining game equally.
const held=new Set();for(let role=2;role>=0;role--){const own=new Set();for(const g of rows[role]){const before=g.selected.length;g.selected=g.selected.filter(r=>!held.has(r.k));stats.overlapRemoved[role]+=before-g.selected.length;for(const r of g.selected)own.add(r.k);}for(const k of own)held.add(k);}
const posFile=fs.openSync(path.join(out,'positions.tsv'),'w'),featuresFile=fs.openSync(path.join(out,'js-features.f32'),'w');
const names=[...Array.from({length:16},(_,i)=>'man_'+i),...Array.from({length:16},(_,i)=>'king_'+i),'tempo',...str.FEATURE_NAMES];
const f=new Float64Array(33),z=new Float64Array(13),rw=new Float64Array(13),rb=new Float64Array(13);
function state(p){const b=Array(64).fill(null);for(let i=0;i<32;i++){const bit=1<<i,r=i>>2,c=(i&3)*2+(r&1);if(p[0]&bit)b[r*8+c]=(p[2]&bit)?'W':'w';else if(p[1]&bit)b[r*8+c]=(p[2]&bit)?'B':'b';}return createState(b,p[3]?'b':'w');}
let txt=[], buff=new Float32Array(4096*50),n=0;
function flush(){if(!n)return;fs.writeSync(posFile,txt.join(''));fs.writeSync(featuresFile,Buffer.from(buff.buffer,0,n*50*4));n=0;txt=[];}
for(let role=0;role<3;role++)for(const game of rows[role]){const len=game.selected.length;if(!len)continue;stats.includedGames[role]++;stats.resultCounts[role][game.result]++;for(const r of game.selected){
 const w=1/len,st=state(r.p),p=toPosition(st);assert.deepEqual(boardSpec(st),r.p);
 ps.extractPsqtFeatures(p,f);str.extractStrategicFeatures(p,z,rw,rb);const at=n*50;buff.set(f,at);buff.set(z,at+33);buff[at+46]=game.result/2;buff[at+47]=w;buff[at+48]=role;buff[at+49]=(st.turn==='w'?1:-1)*baseline(p);n++;
 txt.push([game.gid,role,...r.p,r.ply,game.result,w].join('\t')+'\n');stats.sampleCounts[role]++;if(n===4096)flush();
}}
flush();fs.closeSync(posFile);fs.closeSync(featuresFile);stats.elapsedSeconds=(performance.now()-t)/1000;stats.featureNames=names;fs.writeFileSync(path.join(out,'dataset.json'),JSON.stringify(stats,null,2));console.log(JSON.stringify(stats,null,2));
