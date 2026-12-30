import {idb,idbGet} from './idb.js';
import {parsePDN} from './pdn.js';
import {stateToFEN,moveToString} from './rules.js';
import {PDNGameSplitter,detectPDNEncoding,blobChunks} from './pdn-stream.js';
export function resultFor(side,result){
 const w=['1-0','2-0'].includes(result),b=['0-1','0-2'].includes(result);
 if(['1/2-1/2','1-1'].includes(result))return 'd';
 if(!w&&!b)return 'unknown';
 return (side==='w'?w:b)?'w':'l';
}
export function normalizedMove(m){return String(m).toLowerCase().replace(/[x×]/g,':');}
export async function digest(text){const h=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));return Array.from(new Uint8Array(h),b=>b.toString(16).padStart(2,'0')).join('');}
export function gameIdentity({white,black,date,event,round,result,fen,moves}){return digest([white||'',black||'',date||'',event||'',round||'',result||'*',fen,...moves.map(normalizedMove)].join('\n'));}
export async function makeMasterRecord(text){
 const p=parsePDN(text,{strict:true});
 if(p.headers.XRecovered)throw Error('Восстановленная запись не включается в статистику');
 if(p.headers.GameType&&!['25','25,0,8,8,N1,0'].includes(p.headers.GameType)&&!/^25(?:,|$)/.test(p.headers.GameType))throw Error('Не русские шашки');
 if(p.skipped?.length||!p.tree.length)throw Error('Некорректная партия');
 const rows=[],seen=new Set();let n=p.tree[0],ply=0;
 const moves=[];while(n){const fen=stateToFEN(n.before),move=normalizedMove(moveToString(n.move)),key=fen+'|'+move;moves.push(move);if(!seen.has(key)){seen.add(key);rows.push({fen,move,ply,result:p.result||'*'});}ply++;n=n.children[0];}
 const h=p.headers;
 const id=await gameIdentity({white:h.White,black:h.Black,date:h.Date,event:h.Event,round:h.Round,result:p.result,fen:rows[0].fen,moves});
 return {game:{id,white:h.White||'?',black:h.Black||'?',date:h.Date||'?',event:h.Event||'?',round:h.Round||'?',result:p.result||'*',pdn:text,plies:ply},rows:rows.map(r=>({...r,gameId:id}))};
}
// Stream by actual PDN tag/movetext boundaries; at most one game plus one
// input chunk remains in working memory. Ignore tag-like lines inside comments.
export async function* streamPDNGames(file,onBytes,encoding='auto'){
 encoding=await detectPDNEncoding(file,encoding);
 const decoder=new TextDecoder(encoding,{fatal:true}),splitter=new PDNGameSplitter();
 let tail='',bytes=0;
 function* lines(final=false){
   let at;
   while((at=tail.search(/[\r\n]/))>=0){
     if(!final&&at===tail.length-1&&tail[at]==='\r')break;
     const l=tail.slice(0,at),skip=tail[at]==='\r'&&tail[at+1]==='\n'?2:1;
     tail=tail.slice(at+skip);yield* splitter.line(l);
   }
   if(tail.length>4*1024*1024)throw Error('Слишком длинная строка PDN');
 }
 for await(const value of blobChunks(file)){
   bytes+=value.byteLength;tail+=decoder.decode(value,{stream:true});
   yield* lines();onBytes?.(bytes,file.size);
 }
 tail+=decoder.decode();yield* lines(true);
 if(tail)yield* splitter.line(tail);
 const g=splitter.flush();if(g)yield g;
}
export async function commitMasterBatch(batch){
 const unique=new Map(batch.map(x=>[x.game.id,x]));
 const db=await idb();return new Promise((resolve,reject)=>{
   const tx=db.transaction(['masterGames','masterPositions','masterStats'],'readwrite');
   const gs=tx.objectStore('masterGames'),ps=tx.objectStore('masterPositions'),ss=tx.objectStore('masterStats');
   let added=0,duplicates=batch.length-unique.size,left=unique.size;
   const increments=new Map();
   function writeStats(){
     for(const g of increments.values()){
       const q=ss.get([g.fen,g.move]);
       q.onsuccess=()=>{
         const old=q.result||{fen:g.fen,move:g.move,w:0,d:0,l:0,unknown:0,total:0,examples:[]};
         for(const k of ['w','d','l','unknown','total'])old[k]+=g[k];
         old.examples=old.examples.concat(g.examples).slice(0,20);ss.put(old);
       };
     }
   }
   for(const {game,rows} of unique.values()){
     const q=gs.get(game.id);
     q.onsuccess=()=>{
       if(q.result)duplicates++;
       else{
         gs.put(game);added++;
         for(const row of rows){
           ps.put(row);const key=row.fen+'|'+row.move;
           const g=increments.get(key)||{fen:row.fen,move:row.move,w:0,d:0,l:0,unknown:0,total:0,examples:[]};
           g[resultFor(row.fen[0],row.result)]++;g.total++;
           if(g.examples.length<20)g.examples.push({gameId:row.gameId,ply:row.ply,result:row.result});
           increments.set(key,g);
         }
       }
       if(--left===0)writeStats();
     };
   }
   tx.oncomplete=()=>resolve({added,duplicates});tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
 });
}
export async function masterCount(){const db=await idb();return new Promise((resolve,reject)=>{const q=db.transaction('masterGames','readonly').objectStore('masterGames').count();q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error);});}
export const masterGame=id=>idbGet('masterGames',id);
export async function lookupMaster(fen,limit=20,exclude=null){
 const database=await idb();
 const rows=await new Promise((resolve,reject)=>{
   const q=database.transaction('masterStats','readonly').objectStore('masterStats').index('fen').getAll(IDBKeyRange.only(fen));
   q.onsuccess=()=>resolve(q.result.map(g=>({...g,examples:g.examples.filter(x=>!exclude?.has(x.gameId)).slice(0,limit)})));q.onerror=()=>reject(q.error);
 });
 // The existing aggregate is retained. Only overlapping IDs are read
 // through the compound primary key; the rest of a large corpus is not scanned.
 if(exclude?.size&&rows.length){
   const byMove=new Map(rows.map(g=>[g.move,g]));
   await new Promise((resolve,reject)=>{
     const tx=database.transaction('masterPositions','readonly'),store=tx.objectStore('masterPositions');
     for(const id of exclude){
       const q=store.getAll(IDBKeyRange.bound([fen,id,0],[fen,id,Number.MAX_SAFE_INTEGER]));
       q.onsuccess=()=>{for(const r of q.result){const g=byMove.get(r.move);if(g){g[resultFor(fen[0],r.result)]--;g.total--;}}};
     }
     tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
   });
 }
 return rows.filter(g=>g.total>0).sort((a,b)=>b.total-a.total);
}
export async function masterExamples(fen,move,offset=0,limit=30,exclude=null){
 const db=await idb();return new Promise((resolve,reject)=>{
   const q=db.transaction('masterPositions','readonly').objectStore('masterPositions').index('fenMove').openCursor(IDBKeyRange.only([fen,move]));
   const rows=[];let skipped=false,passed=0;
   q.onsuccess=()=>{const c=q.result;if(!c||rows.length>=limit){resolve(rows);return;}
     if(exclude?.has(c.value.gameId)){c.continue();return;}if(exclude?.size){if(passed++<offset){c.continue();return;}}else if(!skipped&&offset){skipped=true;c.advance(offset);return;}skipped=true;rows.push(c.value);c.continue();};
   q.onerror=()=>reject(q.error);
 });
}
