import fs from 'node:fs';import path from 'node:path';import readline from 'node:readline';import {Worker,isMainThread,workerData,parentPort} from 'node:worker_threads';import {createRequire} from 'node:module';import {createHash} from 'node:crypto';import zlib from 'node:zlib';
import rd from '../../js/vendor/rd-engine.js';import {createState,toPosition,stateToFEN} from '../../js/rules.js';import {installSmall,installDense4,verifiedTablebase} from '../../js/verified-tablebase.js';import {parsePDN} from '../../js/pdn.js';import {GameHistory} from '../../js/history.js';
const out=workerData?.out||path.resolve(process.argv[2]),upstream=workerData?.upstream||path.resolve(process.argv[3]),privatePdn=workerData?.privatePdn||(process.argv[4]?path.resolve(process.argv[4]):null);const require=createRequire(path.join(upstream,'package.json')),ps=require('./evaluate-psqt.js'),str=require('./evaluate-strategic.js');
const src=path.join(out,'positions.tsv');
function state(a){const [, ,ww,bb,kk,side]=a,w=+ww,b=+bb,k=+kk,board=Array(64).fill(null);for(let i=0;i<32;i++){let bit=1<<i,r=i>>2,c=(i&3)*2+(r&1);if(w&bit)board[r*8+c]=k&bit?'W':'w';else if(b&bit)board[r*8+c]=k&bit?'B':'b';}return createState(board,+side?'b':'w');}
const fixture=new Set();let hist=null;if(privatePdn){const pg=parsePDN(fs.readFileSync(privatePdn,'utf8'));hist=new GameHistory({state:pg.rootState});hist.loadFromTree(pg.rootState,pg.tree);}
function canonical(p){const rev=x=>{x=((x>>>1)&0x55555555)|((x&0x55555555)<<1);x=((x>>>2)&0x33333333)|((x&0x33333333)<<2);x=((x>>>4)&0x0f0f0f0f)|((x&0x0f0f0f0f)<<4);x=((x>>>8)&0x00ff00ff)|((x&0x00ff00ff)<<8);return ((x>>>16)|(x<<16))>>>0;};const a=[...p.b,p.sideToMove].join(','),b=[rev(p.b[2]),rev(p.b[3]),rev(p.b[0]),rev(p.b[1]),1-p.sideToMove].join(',');return a<b?a:b;}
const rawKeys=[];function boardSpec(s){let w=0,b=0,k=0;for(let i=0;i<64;i++){const p=s.board[i];if(!p)continue;const bit=1<<(Math.floor(i/8)*4+Math.floor((i%8)/2));if(p.toLowerCase()==='w')w|=bit;else b|=bit;if(p===p.toUpperCase())k|=bit;}return [w>>>0,b>>>0,k>>>0,s.turn==='w'?0:1];}
for(let n=hist?.root;n;n=n.children[0]){fixture.add(canonical(toPosition(n.state)));rawKeys.push(boardSpec(n.state));rawKeys.push(boardSpec({...n.state,board:n.state.board.slice().reverse().map(x=>x?({w:'b',b:'w',W:'B',B:'W'}[x]):null),turn:n.state.turn==='w'?'b':'w'}));}
if(isMainThread)fs.writeFileSync(path.join(out,'exclude.tsv'),rawKeys.map(r=>r.join('\t')).join('\n')+(rawKeys.length?'\n':''));
if(isMainThread){
 const samples=[[],[],[]];let idx=0;
 for await(const l of readline.createInterface({input:fs.createReadStream(src)})){const a=l.split('\t'),role=+a[1],hash=parseInt(createHash('sha256').update('r22-teacher:'+a[0]+':'+a[6]).digest('hex').slice(0,8),16);samples[role].push({a,idx:idx++,hash});}
 const counts=[12000,3000,3000];const chosen=samples.flatMap((s,i)=>s.sort((a,b)=>a.hash-b.hash).slice(0,counts[i]));console.log('teacher pool',chosen.length);
 const results=await Promise.all(Array.from({length:6},(_,i)=>new Promise((resolve,reject)=>{const w=new Worker(new URL(import.meta.url),{workerData:{input:chosen.filter((_,j)=>j%6===i),id:i,out,upstream,privatePdn}});w.on('message',m=>m.finished?resolve(m):console.log(JSON.stringify(m)));w.on('error',reject);w.on('exit',n=>{if(n)reject(Error('worker '+n));});})));
 // Remove overlaps by exact canonical leaf key, allocating final then dev then train.
 const all=results.flatMap(x=>x.rows),seen=new Set(),rows=[];for(const role of [2,1,0])for(const r of all.filter(x=>x.role===role).sort((a,b)=>a.index-b.index)){if(seen.has(r.key))continue;seen.add(r.key);rows.push(r);}
 const f=new Float32Array(rows.length*51);for(let i=0;i<rows.length;i++)f.set([...rows[i].features,rows[i].target,rows[i].role,rows[i].pieces,rows[i].result,rows[i].base],i*51);
 fs.writeFileSync(path.join(out,'teacher.f32'),Buffer.from(f.buffer));fs.writeFileSync(path.join(out,'teacher-report.json'),JSON.stringify({input:chosen.length,accepted:rows.length,roles:[0,1,2].map(role=>rows.filter(r=>r.role===role).length),initialPool:counts,method:'depth 4 PV then depth 8 teacher at capture-resolved leaf; fixed profile, fresh TT per target; exclude tablebase and mate scores, exact rotated leaf duplicates and game fixture boards'},null,2));
 console.log('done',rows.length);
}else{
 const small=zlib.gunzipSync(fs.readFileSync(new URL('../../data/rd-tb-123.gz',import.meta.url))),dense=zlib.gunzipSync(fs.readFileSync(new URL('../../data/rd-tb-4.gz',import.meta.url)));await installSmall(small);await installDense4(new Blob([dense]));
 const e=rd.createDefaultEvaluator(),searcher=new rd.Searcher(4,e,{profile:'fixed',tablebase:verifiedTablebase}),rows=[],features=new Float64Array(33),z=new Float64Array(13),rw=new Float64Array(13),rb=new Float64Array(13);
 for(let i=0;i<workerData.input.length;i++){const {a,idx}=workerData.input[i],p=toPosition(state(a));if(fixture.has(canonical(p)))continue;
  searcher.clear(true);const q=searcher.search(p,{depth:4,timeMs:40});if(q.depth<4||Math.abs(q.score)>90000||!q.pv?.length)continue;
  for(const mv of q.pv.slice(0,4))p.doMove64(mv.lo,mv.hi);
  if(rd.popcount(p.allPieces())<=4||rd.hasCapture(p,p.sideToMove)||rd.hasCapture(p,p.sideToMove^1)||fixture.has(canonical(p)))continue;
  searcher.clear(true);const r=searcher.search(p,{depth:8,timeMs:75});if(r.depth<8||Math.abs(r.score)>600)continue;
  const sign=p.sideToMove===rd.WHITE?1:-1;ps.extractPsqtFeatures(p,features);str.extractStrategicFeatures(p,z,rw,rb);rows.push({key:canonical(p),index:idx,role:+a[1],pieces:rd.popcount(p.allPieces()),result:+a[7]/2,base:sign*e(p),target:sign*r.score,features:[...features,...z]});
  if(i%500===0)parentPort.postMessage({worker:workerData.id,i,accepted:rows.length});
 }
 parentPort.postMessage({finished:true,rows});
}
