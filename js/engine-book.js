/** Browser port of the released JS v0.4.2 statistics book.
 * Exact RDG board key replaces ambiguous upstream Zobrist keys. Stats are
 * from the original book, not estimates of game-theoretic values.
 */
import {posKey} from './rdg/codec.js';
import {getLegalMoves,encode,moveToString,getGameStatus} from './rules.js';
const HEADER=32,ENTRY=17,MOVE=20,LIMIT=32;
const keyCompare=(a,b,at=0)=>{for(let i=0;i<13;i++){const x=a[i]-b[at+i];if(x)return x;}return 0;};
const moveKey=m=>(m.lo>>>0)+':'+(m.hi>>>0);
const sha=async bytes=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('');
export const bookProbability=m=>(m.wins+0.5*m.draws+1)/(m.games+2); // upstream rule
export class EngineOpeningBook{
 constructor(bytes){
  this.data=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes);this.dv=new DataView(this.data.buffer,this.data.byteOffset,this.data.byteLength);
  const d=this.dv;if(this.data.length<HEADER||new TextDecoder().decode(this.data.subarray(0,8))!=='RDBK0001'||d.getUint32(8,true)!==2||d.getUint32(12,true)!==LIMIT)throw Error('Неподдерживаемая дебютная книга');
  this.positions=d.getUint32(16,true);this.moves=d.getUint32(20,true);this.offset=d.getUint32(24,true);
  if(!this.positions||this.offset!==HEADER+ENTRY*this.positions||this.data.length!==this.offset+MOVE*this.moves)throw Error('Неполная дебютная книга');
  let prev=-1;for(let i=0;i<this.positions;i++){
   const p=HEADER+i*ENTRY,j=d.getUint32(p+13,true);
   if(j<=prev||j>=this.moves||!i&&j!==0||(i&&keyCompare(this.data.subarray(p-ENTRY,p-ENTRY+13),this.data,p)>=0))throw Error('Повреждённый индекс дебютной книги');
   prev=j;
  }
  for(let j=0;j<this.moves;j++){const p=this.offset+j*MOVE,g=d.getUint32(p+8,true),w=d.getUint32(p+12,true),dr=d.getUint32(p+16,true);if(g<3||w+dr>g)throw Error('Неверная статистика дебютной книги');}
 }
 lookup(s){
  const k=posKey(s);let lo=0,hi=this.positions;
  while(lo<hi){const m=(lo+hi)>>>1;if(keyCompare(k,this.data,HEADER+m*ENTRY)>0)lo=m+1;else hi=m;}
  if(lo>=this.positions||keyCompare(k,this.data,HEADER+lo*ENTRY)!==0)return [];
  const d=this.dv,a=d.getUint32(HEADER+lo*ENTRY+13,true),b=lo+1===this.positions?this.moves:d.getUint32(HEADER+(lo+1)*ENTRY+13,true);
  const legal=new Map();for(const m of getLegalMoves(s)){const k=moveKey(encode(s,m));if(!legal.has(k))legal.set(k,m);}
  const rows=[];for(let i=a;i<b;i++){
   const at=this.offset+i*MOVE,lo=d.getUint32(at,true),hi=d.getUint32(at+4,true),games=d.getUint32(at+8,true),wins=d.getUint32(at+12,true),draws=d.getUint32(at+16,true);
   const move=legal.get(moveKey({lo,hi}));if(move)rows.push({move,san:moveToString(move),lo,hi,games,wins,draws,losses:games-wins-draws}); // strict legal fallback
  }return rows;
 }
}
let opened=null,loading=null;
export const loadedEngineBook=()=>opened;
export async function initializeEngineBook(){
 if(opened)return opened;
 if(!loading)loading=(async()=>{
  const get=async n=>{const r=await fetch(new URL('../data/'+n,import.meta.url));if(!r.ok)throw Error('Дебютная книга недоступна');return r;};
  const m=await(await get('rd-book.json')).json();
  if(m.format!=='rd-opening-book-v1'||m.rulesRevision!==2||m.maxPly!==LIMIT||!Number.isInteger(m.bytes)||m.bytes<HEADER||m.bytes>10000000||!/^[0-9a-f]{64}$/.test(m.sha256))throw Error('Неверный манифест дебютной книги');
  let bytes=await(await get('rd-book.gz')).arrayBuffer();
  if(bytes.byteLength!==m.bytes)bytes=await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  if(bytes.byteLength!==m.bytes||await sha(bytes)!==m.sha256)throw Error('Контрольная сумма дебютной книги не совпадает');
  const book=new EngineOpeningBook(bytes);if(book.positions!==m.positions||book.moves!==m.moves)throw Error('Число записей дебютной книги не совпадает');
  opened=book;return book;
 })().catch(e=>{loading=null;throw e;});
 return loading;
}
export function bookEligible(s){
 return Number.isInteger(s.plies)&&s.plies>=0&&s.plies<LIMIT&&s.board.filter(Boolean).length>4&&!(s.reversiblePly||s.roadMoves||s.smallMaterialPly);
}
function chooseWeighted(rows,random=Math.random){
 if(!rows.length)return null;if(rows.length===1)return rows[0];
 const weights=rows.map(x=>Math.sqrt(x.games)*(0.5+bookProbability(x))),total=weights.reduce((a,b)=>a+b,0);
 let n=Math.max(0,Math.min(.999999999,random()))*total;
 for(let i=0;i<rows.length;i++){n-=weights[i];if(n<0)return rows[i];}return rows.at(-1);
}
// Reliable frequent early positions can be played instantly. Other positions
// must pass a bounded comparison by the engine, not just a win percentage.
export function trustedBookChoice(s,rows,random=Math.random){
 if(!bookEligible(s)||s.plies>=12||s.board.some(x=>x==='W'||x==='B')||getGameStatus(s).over)return null;
 const max=Math.max(0,...rows.map(x=>x.games));
 const trusted=rows.filter(x=>x.games>=200&&x.games>=max*.1&&bookProbability(x)>=.38);
 const best=Math.max(0,...trusted.map(bookProbability));
 return chooseWeighted(trusted.filter(x=>best-bookProbability(x)<=.045),random);
}
export function checkedBookChoice(s,rows,result,random=Math.random){
 if(!bookEligible(s)||result?.over||result?.exact||result?.depth<5||!result?.allLines?.length)return null;
 const sign=s.turn==='w'?1:-1,best=result.allLines[0],rounds=(result.completedRounds||[]).slice(-2);
 if(Math.abs(best.scoreWhite)>90000||rounds.length<2||rounds[0].depth<4)return null;
 const close=rows.filter(x=>{
   const l=result.allLines.find(l=>l.san===x.san);
   if(!l||l.fact?.verified&&l.fact.wdl*sign<0||Math.abs(l.scoreWhite)>90000||sign*(best.scoreWhite-l.scoreWhite)>35)return false;
   return rounds.every(r=>{const line=r.scores.find(y=>y.san===x.san);return line&&Math.abs(line.score)<=90000&&r.scores[0].score-line.score<=35;});
 });
 if(!close.length)return null;
 const high=Math.max(...close.map(bookProbability));return chooseWeighted(close.filter(x=>high-bookProbability(x)<=.06),random);
}
