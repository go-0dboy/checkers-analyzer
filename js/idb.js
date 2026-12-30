/**
 * @module idb
 * IndexedDB-обёртка + хранилища анализатора.
 * Stores:
 *  libraryGames — партии «Библиотеки» (сид из data/ по манифесту);
 *  openings     — база дебютов (сид из data/ по манифесту);
 *  kv           — рабочая копия пользовательской «Базы партий»
 *                 (ключ 'gamesdb'); теряется при очистке кеша —
 *                 первоисточник это файл пользователя (сохранить/открыть).
 * Поставка: data/manifest.json перечисляет файлы баз, доступные по умолчанию;
 * при отсутствии манифеста используются games.json / openings.json.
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

let manifestPromise=null, librarySeed=null, openingSeed=null;
function manifest(){if(!manifestPromise)manifestPromise=fetchJson('data/manifest.json').then(v=>v||{});return manifestPromise;}
const SEED_KEY='builtin-library-seed-v5';
// The packaged library is available even before lazy seeding. Existing user
// databases (including an edited or empty completed database) remain authoritative.
export async function idbLibraryCount(){
 const [count,marker,m]=await Promise.all([idbCount('libraryGames'),idbGet('kv',SEED_KEY),manifest()]);
 if(marker?.value?.complete||(!marker&&count>0))return count;
 return Math.max(count,Number(m.libraryCount)||0);
}

// Each APK library chunk and its progress marker commit atomically. A crash
// cannot leave a partly seeded library mistaken for a complete one.
async function seedChunk(games,next,files,offset=0){
 const db=await idb();
 return new Promise((resolve,reject)=>{
   const t=db.transaction(['libraryGames','kv'],'readwrite'),store=t.objectStore('libraryGames');
   for(const {id,...g} of games)store.put(indexedGame(g));
   t.objectStore('kv').put({key:SEED_KEY,value:{next,offset,files,complete:next===files.length}});
   t.oncomplete=()=>resolve();t.onerror=()=>reject(t.error);t.onabort=()=>reject(t.error);
 });
}
export function idbSeedIfEmpty(){
 if(!librarySeed)librarySeed=seedLibrary().catch(e=>{librarySeed=null;throw e;});
 return librarySeed;
}
async function seedLibrary(){
 const prior=(await idbGet('kv',SEED_KEY))?.value;
 if(prior?.complete||(!prior&&await idbCount('libraryGames')>0))return;
 const m=await manifest(),files=m.library?.length?m.library:['games.json'];
 if(prior&&JSON.stringify(prior.files)!==JSON.stringify(files))throw Error('Формат незавершённого импорта библиотеки изменился');
 const fresh=!prior&&await idbCount('libraryGames')===0;
 let next=prior?.next||0;
 for(;next<files.length;next++){
   const f=files[next];
   // Only local files from the package manifest.
   if(!/^[a-zA-Z0-9_.-]+$/.test(f))throw Error('Некорректный файл библиотеки');
   const d=await fetchJson('data/'+f);
   if(!Array.isArray(d?.games))throw Error('Не удалось прочитать часть библиотеки: '+f);
   const begin=next===prior?.next?(prior.offset||0):0;
   if(begin>d.games.length)throw Error('Некорректный маркер библиотеки');
   if(!d.games.length||begin===d.games.length)await seedChunk([],next+1,files);
   for(let offset=begin;offset<d.games.length;offset+=128){const end=Math.min(d.games.length,offset+128);await seedChunk(d.games.slice(offset,end),end===d.games.length?next+1:next,files,end===d.games.length?0:end);await new Promise(r=>setTimeout(r,0));}
 }
 if(fresh)await idbPut('kv',{key:INDEX_KEY,value:{complete:true}});
}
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

// Lazy, resumable v5 -> v6 enrichment. Reads and writes each bounded batch
// within one transaction; a deleted game cannot be resurrected by migration.
let libraryIndexPromise=null;
const INDEX_KEY='library-fens-index-v6';
async function enrichLibrary(){
 await idbSeedIfEmpty();
 const database=await idb();
 let marker=(await idbGet('kv',INDEX_KEY))?.value;
 if(marker?.complete)return;
 let after=marker?.after??null;
 for(;;){
   const batch=await new Promise((resolve,reject)=>{
     const tx=database.transaction(['libraryGames','kv'],'readwrite'),store=tx.objectStore('libraryGames'),kv=tx.objectStore('kv');
     const q=store.openCursor(after===null?undefined:IDBKeyRange.lowerBound(after,true));
     let n=0,last=after,complete=false;
     q.onsuccess=()=>{
       const c=q.result;
       if(!c||n>=128){complete=!c;kv.put({key:INDEX_KEY,value:{after:last,complete}});return;}
       last=c.primaryKey;n++;if(!Array.isArray(c.value.fens))c.update(indexedGame(c.value));c.continue();
     };
     tx.oncomplete=()=>resolve({after:last,complete});tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
   });
   after=batch.after;if(batch.complete)return;
   await new Promise(resolve=>setTimeout(resolve,0));
 }
}
export function ensureLibraryIndex(){
 if(!libraryIndexPromise)libraryIndexPromise=enrichLibrary().catch(e=>{libraryIndexPromise=null;throw e;});
 return libraryIndexPromise;
}
export async function forLibraryPosition(fen,visit){
 await ensureLibraryIndex();
 const database=await idb();
 return new Promise((resolve,reject)=>{
   const tx=database.transaction('libraryGames','readonly'),q=tx.objectStore('libraryGames').index('fens').openCursor(IDBKeyRange.only(fen));
   q.onsuccess=()=>{const c=q.result;if(!c)return;if(visit(c.value)!==false)c.continue();};
   tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
 });
}

export async function clearReviewCache(){
 const db=await idb();return new Promise((resolve,reject)=>{
   const tx=db.transaction('kv','readwrite'),store=tx.objectStore('kv'),q=store.openCursor();let removed=0;
   q.onsuccess=()=>{const c=q.result;if(c){if(typeof c.key==='string'&&c.key.startsWith('rd042-rules2-')){c.delete();removed++;}c.continue();}};
   tx.oncomplete=()=>resolve(removed);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
 });
}
