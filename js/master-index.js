import {idb,idbGet} from './idb.js';
import {parsePDN} from './pdn.js';
import {stateToFEN,moveToString} from './rules.js';
export function resultFor(side,result){
 const w=['1-0','2-0'].includes(result),b=['0-1','0-2'].includes(result);
 if(['1/2-1/2','1-1','0-0'].includes(result))return 'd';
 if(!w&&!b)return 'unknown';
 return (side==='w'?w:b)?'w':'l';
}
export function normalizedMove(m){return String(m).toLowerCase().replace(/[x×]/g,':');}
async function digest(text){const h=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));return Array.from(new Uint8Array(h),b=>b.toString(16).padStart(2,'0')).join('');}
export async function makeMasterRecord(text){
 const p=parsePDN(text);
 if(p.headers.GameType&&!['25','25,0,8,8,N1,0'].includes(p.headers.GameType)&&!/^25(?:,|$)/.test(p.headers.GameType))throw Error('Не русские шашки');
 if(p.skipped?.length||!p.tree.length)throw Error('Некорректная партия');
 const rows=[],seen=new Set();let n=p.tree[0],ply=0;
 const moves=[];while(n){const fen=stateToFEN(n.before),move=normalizedMove(moveToString(n.move)),key=fen+'|'+move;moves.push(move);if(!seen.has(key)){seen.add(key);rows.push({fen,move,ply,result:p.result||'*'});}ply++;n=n.children[0];}
 const h=p.headers;
 const id=await digest([h.White||'',h.Black||'',h.Date||'',h.Event||'',h.Round||'',p.result||'*',rows[0].fen,...moves].join('\n'));
 return {game:{id,white:h.White||'?',black:h.Black||'?',date:h.Date||'?',event:h.Event||'?',round:h.Round||'?',result:p.result||'*',pdn:text,plies:ply},rows:rows.map(r=>({...r,gameId:id}))};
}
// Stream by actual PDN tag/movetext boundaries; at most one game plus one
// input chunk remains in working memory. Ignore tag-like lines inside comments.
export async function* streamPDNGames(file,onBytes,encoding='auto'){
 if(encoding==='auto'){
   const head=new Uint8Array(await file.slice(0,65536).arrayBuffer());
   if(head[0]===255&&head[1]===254)encoding='utf-16le';
   else if(head[0]===254&&head[1]===255)encoding='utf-16be';
   else try{new TextDecoder('utf-8',{fatal:true}).decode(head,{stream:true});encoding='utf-8';}catch{encoding='windows-1251';}
 }
 const reader=file.stream().getReader(),decoder=new TextDecoder(encoding,{fatal:true});
 let tail='',game=[],seenMove=false,brace=0,bytes=0,totalChars=0;
 function line(l){
   const tag=brace===0&&/^\s*\[[A-Za-z]\w*\s+"/.test(l);
   let done=null;
   if(tag&&seenMove){done=game.join('\n');game=[];seenMove=false;totalChars=0;}
   if(!tag){
     let plain='';
     for(const c of l){if(c==='{')brace++;else if(c==='}'&&brace>0)brace--;else if(!brace)plain+=c;}
     if(/\d+\.|[a-h][1-8]\s*[-:x×]\s*[a-h][1-8]|\b(?:\d{1,2}[-x:]\d{1,2})\b/i.test(plain))seenMove=true;
   }
   game.push(l);totalChars+=l.length;
   if(totalChars>4*1024*1024)throw Error('Одна партия больше 4 МБ или нарушены границы PDN');
   return done;
 }
 try{
   for(;;){
     const {done,value}=await reader.read();if(done)break;
     bytes+=value.byteLength;tail+=decoder.decode(value,{stream:true});
     let at;while((at=tail.indexOf('\n'))>=0){const l=tail.slice(0,at).replace(/\r$/,'');tail=tail.slice(at+1);const g=line(l);if(g?.trim())yield g;}
     if(tail.length>4*1024*1024)throw Error('Слишком длинная строка PDN');
     onBytes?.(bytes,file.size);
   }
   tail+=decoder.decode();
   if(tail){const g=line(tail);if(g?.trim())yield g;}
   if(game.some(l=>l.trim()))yield game.join('\n');
 }finally{reader.releaseLock();}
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
export async function lookupMaster(fen,limit=20){
 const db=await idb();return new Promise((resolve,reject)=>{
   const q=db.transaction('masterStats','readonly').objectStore('masterStats').index('fen').getAll(IDBKeyRange.only(fen));
   q.onsuccess=()=>resolve(q.result.map(g=>({...g,examples:g.examples.slice(0,limit)})).sort((a,b)=>b.total-a.total));q.onerror=()=>reject(q.error);
 });
}
export async function masterExamples(fen,move,offset=0,limit=30){
 const db=await idb();return new Promise((resolve,reject)=>{
   const q=db.transaction('masterPositions','readonly').objectStore('masterPositions').index('fenMove').openCursor(IDBKeyRange.only([fen,move]));
   const rows=[];let skipped=false;
   q.onsuccess=()=>{const c=q.result;if(!c||rows.length>=limit){resolve(rows);return;}
     if(!skipped&&offset){skipped=true;c.advance(offset);return;}skipped=true;rows.push(c.value);c.continue();};
   q.onerror=()=>reject(q.error);
 });
}
