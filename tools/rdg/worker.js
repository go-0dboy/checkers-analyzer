import {Database} from './database.js';
import {pdnRecords} from './pdn-stream.js';
import {parseGame,toPDN} from './codec.js';
let db=new Database(),busy=false,cancelled=false,query=null,store=null,storageError='';
const pause=()=>new Promise(r=>setTimeout(r,0));
function send(type,extra={}){self.postMessage({type,...extra});}
function progress(stage,done,total,counts){send('progress',{stage,done,total,counts});}
function request(r){return new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});}
async function init(){
 try{const open=indexedDB.open('rdg-packer-v2',1);open.onupgradeneeded=()=>open.result.createObjectStore('snapshot');store=await request(open);const saved=await request(store.transaction('snapshot','readonly').objectStore('snapshot').get('current'));
  if(saved?.records&&Array.isArray(saved.metadata)&&saved.metadata.length===saved.records.length){for(let i=0;i<saved.records.length;i++)db.add(saved.records[i],false,saved.metadata[i]);if(saved.index?.positions===db.plies+db.records.length)db.index=saved.index;}
 }catch(e){storageError='Автосохранение недоступно: '+e.message;store=null;}
 send('ready',{info:db.info(),storageError});
}
async function autosave(){if(!store)return;try{await new Promise((resolve,reject)=>{const tx=store.transaction('snapshot','readwrite');tx.objectStore('snapshot').put({records:db.records,metadata:db.metadata,index:db.index},'current');tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);});}catch(e){storageError='Автосохранение не выполнено: '+e.message;send('warning',{message:storageError});}}
function errorText(e){return String(e?.message||e).slice(0,300);}
async function handle(d){const type=d.type;
 if(type==='list')return db.list(d.offset,d.limit,d.result,d.filters);
 if(type==='view')return db.view(d.game);
 if(type==='query'){query=db.query(d.fen,d.filters);return {stats:query.stats,...db.page(query,0,d.limit||50,null,d.result??-1)};}
 if(type==='queryPage'){if(!query)throw Error('Нет результатов поиска');return db.page(query,d.offset,d.limit,d.move??null,d.result??-1);}
 if(type==='clear'){db=new Database();query=null;await autosave();return {info:db.info()};}
 if(type==='import'){
  const counts={added:0,duplicates:0,conflicts:0,invalid:0,expanded:0,errors:[]};const files=d.files||[];let done=0,total=files.reduce((n,f)=>n+f.size,0),seen=0;
  for(const f of files){
   if(cancelled)break;
   try{for await(const x of pdnRecords(f,d.encoding,(a)=>progress('Импорт '+f.name,done+a,total,counts),()=>cancelled)){
     if(cancelled)break;try{if(x.error)throw Error(x.error);const {record,expanded,metadata}=parseGame(x.headers,x.text,x.ending);const r=db.add(record,false,metadata);if(r==='duplicate')counts.duplicates++;else{counts.added++;if(r==='conflict')counts.conflicts++;query=null;}counts.expanded+=expanded;}
     catch(e){counts.invalid++;if(counts.errors.length<30)counts.errors.push(f.name+': '+errorText(e));}
     if(++seen%64===0){if(seen%1024===0)progress('Проверка партий',done,total,counts);await pause();}
    }}catch(e){counts.invalid++;if(counts.errors.length<30)counts.errors.push(f.name+': '+errorText(e));}
   done+=f.size;
  }
  await autosave();return {info:db.info(),counts,cancelled};
 }
 if(type==='index'){const ok=await db.buildIndex(progress,()=>cancelled);if(ok){query=null;await autosave();}return {info:db.info(),cancelled:!ok};}
 if(type==='open'||type==='merge'){
  const opened=await Database.open(d.file,progress,()=>cancelled);if(!opened)return {info:db.info(),cancelled:true};
  if(type==='open'){db=opened.db;query=null;await autosave();return {info:db.info(),conflicts:opened.conflicts};}
  let added=0,duplicates=0,conflicts=0;for(let i=0;i<opened.db.records.length;i++){if(cancelled)break;const r=db.add(opened.db.records[i],false,opened.db.metadata[i]);if(r==='duplicate')duplicates++;else{added++;if(r==='conflict')conflicts++;query=null;}if(i%256===255){progress('Объединение баз',i+1,opened.db.records.length);await pause();}}
  await autosave();return {info:db.info(),counts:{added,duplicates,conflicts,invalid:0,errors:[]},cancelled};
 }
 if(type==='export'){const blob=await db.export(progress,()=>cancelled);return {blob,cancelled:!blob,info:db.info()};}
 if(type==='exportPDN'){
  const parts=[];let chunk=[];for(let i=0;i<db.records.length;i++){if(cancelled)return {cancelled:true};chunk.push(toPDN(db.records[i],db.metadata[i]));if(chunk.length===256){parts.push(chunk.join(''));chunk=[];progress('Экспорт PDN',i+1,db.records.length);await pause();}}parts.push(chunk.join(''));return {blob:new Blob(parts,{type:'text/plain;charset=utf-8'})};
 }
 if(type==='exportGame'){const a=db.records[d.game];if(!a)throw Error('Партия не найдена');return {blob:new Blob([toPDN(a,db.metadata[d.game])],{type:'text/plain;charset=utf-8'})};}
 throw Error('Неизвестная команда');
}
const initialized=init();
self.onmessage=async e=>{const d=e.data;if(d.type==='cancel'){cancelled=true;return;}await initialized;if(busy){send('reply',{id:d.id,error:'Выполняется другая операция'});return;}busy=true;cancelled=false;try{send('reply',{id:d.id,value:await handle(d)});}catch(e){send('reply',{id:d.id,error:errorText(e),info:db.info()});}finally{busy=false;}};
