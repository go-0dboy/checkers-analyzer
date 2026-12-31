import {walk,san,RESULT} from './codec.js';
import {stateToFEN} from '../rules.js';
import {gameDetails} from './packaged.js';
const DB='checkers-rdg-library-v2';let promise;
function open(){if(!promise)promise=new Promise((resolve,reject)=>{const q=indexedDB.open(DB,1);q.onupgradeneeded=()=>{const db=q.result;db.createObjectStore('games',{keyPath:'id'});const p=db.createObjectStore('positions',{keyPath:['fen','move','id','ply']});p.createIndex('fen','fen');p.createIndex('fenMove',['fen','move']);};q.onsuccess=()=>resolve(q.result);q.onerror=()=>{promise=null;reject(q.error);};});return promise;}
async function req(store,fn){const db=await open();return new Promise((resolve,reject)=>{const q=fn(db.transaction(store,'readonly').objectStore(store));q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error);});}
export const overlayCount=()=>req('games',s=>s.count());
export const overlayRecord=id=>req('games',s=>s.get(id));
export const overlayAll=()=>req('games',s=>s.getAll());
export const overlayPosition=fen=>req('positions',s=>s.index('fen').getAll(IDBKeyRange.only(fen)));
export async function overlayGame(id,ply=0,full=false){const g=await overlayRecord(id);if(!g)throw Error('Партия отсутствует');return gameDetails(g.record,g.metadata,'i:'+id,ply,full);}
export function overlayRows(record,id){
 const rows=[];walk(record,(s,ply,rank,m,r)=>{if(m)rows.push({fen:stateToFEN(s),id,ply,move:san(m),result:r});});return rows;
}
export async function commitOverlay(batch){
 if(!batch.length)return {added:0,duplicates:0};
 const db=await open(),unique=new Map(batch.map(g=>[g.id,g]));return new Promise((resolve,reject)=>{
  const tx=db.transaction(['games','positions'],'readwrite'),gs=tx.objectStore('games'),ps=tx.objectStore('positions');let added=0,duplicates=batch.length-unique.size;
  for(const {rows,...g} of unique.values()){const q=gs.get(g.id);q.onsuccess=()=>{if(q.result){if(q.result.record.length!==g.record.length||!q.result.record.every((v,i)=>v===g.record[i])||JSON.stringify(q.result.metadata)!==JSON.stringify(g.metadata)){tx.abort();return;}duplicates++;}else{gs.put(g);for(const row of rows)ps.put(row);added++;}};}
  tx.oncomplete=()=>resolve({added,duplicates});tx.onabort=()=>reject(tx.error||Error('Импорт отменён'));tx.onerror=()=>reject(tx.error);
 });
}
