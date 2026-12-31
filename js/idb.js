/**
 * @module idb
 * IndexedDB-обёртка + хранилища анализатора.
 * Stores:
 *  libraryGames/masterGames/masterPositions/masterStats — прежние данные, оставлены из осторожности, не используются RDG-библиотекой;
 *  openings     — база дебютов (сид из data/ по манифесту);
 *  kv           — рабочая копия пользовательской «Базы партий»
 *                 (ключ 'gamesdb-rdp-v1', бинарная RDP); теряется при очистке кеша —
 *                 первоисточник это файл пользователя (сохранить/открыть).
 * Поставка: data/manifest.json перечисляет файлы баз, доступные по умолчанию;
 * RDG-библиотека хранится отдельно, данные дебютов — openings.json.
 */
const DB_NAME = 'checkers-analyzer';
export const DB_VERSION = 6;
let dbPromise = null;

export function idb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const rq = indexedDB.open(DB_NAME, DB_VERSION);
      rq.onupgradeneeded = () => {
        const db = rq.result;
        if (!db.objectStoreNames.contains('libraryGames')) db.createObjectStore('libraryGames', { keyPath: 'id', autoIncrement: true });
        const library=rq.transaction.objectStore('libraryGames');
        if(!library.indexNames.contains('fens'))library.createIndex('fens','fens',{multiEntry:true});
        if (!db.objectStoreNames.contains('openings')) db.createObjectStore('openings', { keyPath: 'id', autoIncrement: true });
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv', { keyPath: 'key' });
        if (!db.objectStoreNames.contains('masterGames')) db.createObjectStore('masterGames',{keyPath:'id'});
        if (!db.objectStoreNames.contains('masterPositions')) {
          const s=db.createObjectStore('masterPositions',{keyPath:['fen','gameId','ply']});
          s.createIndex('fen','fen',{unique:false});
          s.createIndex('fenMove',['fen','move'],{unique:false});
        }
        if (!db.objectStoreNames.contains('masterStats')) {
          const s=db.createObjectStore('masterStats',{keyPath:['fen','move']});
          s.createIndex('fen','fen',{unique:false});
        }
        // Preserve every existing store during recovery/update.
      };
      rq.onsuccess = () => {rq.result.onversionchange=()=>{rq.result.close();dbPromise=null;};resolve(rq.result);};
      rq.onerror = () => {dbPromise=null;reject(rq.error);};
      rq.onblocked=()=>console.warn('IndexedDB upgrade waiting for another window');
    });
  }
  return dbPromise;
}

function req(store, mode, fn) {
  return idb().then((db) => new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const r = fn(t.objectStore(store));
    let result;
    r.onsuccess = () => {result=r.result;};
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}
export const idbAll = (store) => req(store, 'readonly', (s) => s.getAll());
export const idbCount = (store) => req(store,'readonly',s=>s.count());
export const idbPage = (store,after=null,count=64) => req(store,'readonly',s=>s.getAll(after===null?undefined:IDBKeyRange.lowerBound(after,true),count));
export const idbGet = (store, key) => req(store, 'readonly', (s) => s.get(key));
const indexedGame=g=>({...g,fens:[...new Set((g.plies||[]).map(p=>p.fen).filter(x=>typeof x==='string'))]});
export const idbPut = (store, val) => req(store, 'readwrite', (s) => s.put(store==='libraryGames'?indexedGame(val):val));
export const idbDel = (store, key) => req(store, 'readwrite', (s) => s.delete(key));
export const idbClear = (store) => req(store, 'readwrite', (s) => s.clear());
export function idbBulkPut(store, vals) {
  return idb().then((db) => new Promise((resolve, reject) => {
    const t = db.transaction(store, 'readwrite');
    const s = t.objectStore(store);
    vals.forEach(v=>s.put(store==='libraryGames'?indexedGame(v):v));
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);t.onabort=()=>reject(t.error);
  }));
}

async function fetchJson(url) {
  const r = await fetch(url, { cache: 'no-store' }).catch(() => null);
  return r && r.ok ? await r.json() : null;
}

let manifestPromise=null, openingSeed=null;
function manifest(){if(!manifestPromise)manifestPromise=fetchJson('data/manifest.json').then(v=>v||{});return manifestPromise;}
export function idbSeedOpenings(){
 if(!openingSeed)openingSeed=(async()=>{
   if(await idbCount('openings'))return;
   const m=await manifest(),files=m.openings?.length?m.openings:['openings.json'];
   for(const f of files){const d=await fetchJson('data/'+f);if(d?.openings?.length)await idbBulkPut('openings',d.openings);}
 })().catch(e=>{openingSeed=null;throw e;});
 return openingSeed;
}

// Batched point lookup, avoids one transaction per proof dependency.
export function idbGetMany(store,keys){
 return idb().then(db=>new Promise((resolve,reject)=>{
   const t=db.transaction(store,'readonly'),s=t.objectStore(store),out=new Array(keys.length);
   keys.forEach((key,i)=>{const r=s.get(key);r.onsuccess=()=>{out[i]=r.result;};});
   t.oncomplete=()=>resolve(out);t.onerror=()=>reject(t.error);t.onabort=()=>reject(t.error);
 }));
}

export async function clearReviewCache(){
 const db=await idb();return new Promise((resolve,reject)=>{
   const tx=db.transaction('kv','readwrite'),store=tx.objectStore('kv'),q=store.openCursor();let removed=0;
   q.onsuccess=()=>{const c=q.result;if(c){if(typeof c.key==='string'&&c.key.startsWith('rd042-rules2-')){c.delete();removed++;}c.continue();}};
   tx.oncomplete=()=>resolve(removed);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
 });
}
