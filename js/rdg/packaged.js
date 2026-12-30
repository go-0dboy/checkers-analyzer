/** RDG2 data is packaged without any index. Worker owns lazy, durable caches. */
import {readHeader,loadBlock,blockRecords,decodeDictionary,decodeMetadataBlock} from './format.js';
import {Database,readIndexBlock} from './database.js';
import {recordHeader,strictFEN,posKey,hex,compare,moves,san,decodeGame,toPDN,RESULT} from './codec.js';
import {recordIdentityBytes,asHex} from './identity.js';
import {idbGet,idbPut,idbDel} from '../idb.js';
import {readBlobBytes} from '../pdn-stream.js';
const directory=new URL('../../data/rdg-library/',import.meta.url),source=new URL('../../data/rdg-source/library.rdg',import.meta.url);
const INDEX='rdg-library-index-v1',IDS='rdg-library-identities-v1',pause=()=>new Promise(r=>setTimeout(r,0));
async function resource(url){const r=await fetch(url);if(!r.ok)throw Error('Не удалось прочитать библиотеку RDG');return r;}
const metaObject=(m,r)=>({white:m[0],black:m[1],event:m[2],site:m[3],date:m[4],round:m[5],result:RESULT[r]});
export function gameDetails(record,meta,id,ply=0,full=false){const g=decodeGame(record);return {id,ply,...metaObject(meta,g.result),route:g.route,continuation:g.route.slice(ply+1,ply+9),...(full?{pdn:toPDN(record,meta)}:{})};}
function validCache(x,m){
 if(x?.hash!==m.sha256||x.positions!==m.games+m.plies||!Number.isInteger(x.unique)||!Array.isArray(x.blocks)||!(x.blob instanceof Blob))return false;
 let end=0,last='',unique=0;for(const b of x.blocks){if(!/^[a-f0-9]{26}$/.test(b.first)||b.first<=last||b.offset!==end||!Number.isInteger(b.bytes)||b.bytes<1||!Number.isInteger(b.keys)||b.keys<1||b.keys>256)return false;end+=b.bytes;last=b.first;unique+=b.keys;}return end===x.blob.size&&unique===x.unique;
}
export class PackagedLibrary{
 constructor(progress=()=>{}){this.progress=progress;this.manifestPromise=null;this.catalogPromise=null;this.hashPromise=null;this.cache=new Map();this.indexPromise=null;this.cachedPromise=null;}
 manifest(){if(!this.manifestPromise)this.manifestPromise=resource(new URL('manifest.json',directory)).then(r=>r.json()).then(m=>{if(m.version!==3||m.base!=='library.rdg'||!Number.isInteger(m.games)||m.games<0||!Number.isInteger(m.plies)||!Number.isInteger(m.routes)||!Number.isInteger(m.bytes)||!/^[a-f0-9]{64}$/.test(m.sha256))throw Error('Неверный манифест RDG');return m;}).catch(e=>{this.manifestPromise=null;throw e;});return this.manifestPromise;}
 async count(){return (await this.manifest()).games;}
 async catalog(){
  if(!this.catalogPromise)this.catalogPromise=(async()=>{
   const m=await this.manifest(),bytes=await readBlobBytes(await(await resource(source)).blob());
   if(bytes.length!==m.bytes||asHex(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)))!==m.sha256)throw Error('Контрольная сумма RDG не совпадает');
   const f=new Blob([bytes]),h=await readHeader(f);
   if(h.index||h.games!==m.games||h.routes!==m.routes||h.plies!==m.plies)throw Error('Неверная библиотека RDG без индекса');
   const routes=[],metadata=[],routeIds=[],lengths=[];
   for(const b of h.gameBlocks)for(const a of blockRecords(await loadBlock(f,b),false)){routes.push(a);lengths.push(recordHeader(a).n);}
   const dict=decodeDictionary(await loadBlock(f,h.metadata.dictionary)),state={next:0,stringNext:1},starts=new Uint32Array(h.games+1);let i=0;
   for(const b of h.metadata.blocks)for(const row of decodeMetadataBlock(await loadBlock(f,b),dict,state)){if(!routes[row.route])throw Error('Неверный маршрут');routeIds.push(row.route);metadata.push(row.metadata);starts[i+1]=starts[i]+lengths[row.route]+1;i++;}
   if(i!==h.games||state.next!==routes.length||state.stringNext!==dict.length||starts[i]!==h.games+h.plies)throw Error('Неполная база RDG');
   return {routes,metadata,routeIds,starts,lengths};
  })().catch(e=>{this.catalogPromise=null;throw e;});return this.catalogPromise;
 }
 async locate(ordinal){const {starts}=await this.catalog();let lo=0,hi=starts.length-1;while(lo+1<hi){const mid=(lo+hi)>>1;if(starts[mid]<=ordinal)lo=mid;else hi=mid;}if(ordinal>=starts[lo+1])throw Error('Неверное вхождение RDG');return {game:lo,ply:ordinal-starts[lo]};}
 async game(n,ply=0,full=false){const c=await this.catalog(),r=c.routes[c.routeIds[n]];if(!r)throw Error('Партия отсутствует');return gameDetails(r,c.metadata[n],'b:'+n,ply,full);}
 cached(){if(!this.cachedPromise)this.cachedPromise=(async()=>{const m=await this.manifest(),rec=await idbGet('kv',INDEX).catch(()=>null);return validCache(rec?.value,m)?rec.value:null;})();return this.cachedPromise;}
 async getIndex(build=true){
  const cached=await this.cached();if(cached)return cached;if(!build)return null;
  if(!this.indexPromise)this.indexPromise=(async()=>{
   const m=await this.manifest();this.progress({stage:'index',text:'Чтение библиотеки',done:0,total:1});
   const c=await this.catalog(),db=new Database();db.records=c.routeIds.map(i=>c.routes[i]);db.plies=m.plies;db.lengths=c.routeIds.map(i=>c.lengths[i]);
   if(m.games)await db.buildIndex((stage,done,total)=>this.progress({stage:'index',text:stage,done,total}));else db.index={positions:0,unique:0,blocks:[]};
   const parts=[],blocks=[];let offset=0;
   for(const {data,...b} of db.index.blocks){blocks.push({...b,offset});parts.push(data);offset+=data.length;}
   const x={hash:m.sha256,positions:db.index.positions,unique:db.index.unique,blocks,blob:new Blob(parts)};
   if(!validCache(x,m))throw Error('Не удалось построить полный индекс');
   this.progress({stage:'index',text:'Сохранение индекса',done:0,total:1});
   try{await idbPut('kv',{key:INDEX,value:x});this.progress({stage:'ready',text:'Индекс готов',done:1,total:1});}
   catch(e){this.progress({stage:'warning',text:'Индекс готов, но не сохранён: '+e.message,done:1,total:1});}
   this.cachedPromise=Promise.resolve(x);return x;
  })().catch(e=>{this.progress({stage:'error',text:e.message,done:0,total:1});throw e;}).finally(()=>{this.indexPromise=null;});
  return this.indexPromise;
 }
 async position(fen,build=true){
  if(this.cache.has(fen))return this.cache.get(fen);
  const s=strictFEN(fen),key=posKey(s),str=hex(key),legal=moves(s).map(san),idx=await this.getIndex(build);
  if(!idx)return {rows:[],legal,indexed:false};
  const bs=idx.blocks;let lo=0,hi=bs.length;while(lo<hi){const mid=(lo+hi)>>1;if(bs[mid].first<=str)lo=mid+1;else hi=mid;}
  let rows=[];try{if(lo){const b=bs[lo-1],data=await readBlobBytes(idx.blob.slice(b.offset,b.offset+b.bytes)),entry=readIndexBlock({...b,data}).find(x=>compare(x.key,key)===0);rows=entry?.rows||[];}}
  catch(e){this.cache.clear();this.cachedPromise=null;await idbDel('kv',INDEX).catch(()=>{});throw Error('Индекс повреждён. Повторите поиск для восстановления.');}
  const out={rows,legal,indexed:true};this.cache.set(fen,out);while(this.cache.size>3)this.cache.delete(this.cache.keys().next().value);return out;
 }
 async identityIndex(){
  if(!this.hashPromise)this.hashPromise=(async()=>{
   const m=await this.manifest(),stored=await idbGet('kv',IDS).catch(()=>null);
   if(stored?.value?.hash===m.sha256&&stored.value.bytes instanceof Uint8Array&&stored.value.bytes.length===m.games*36)return stored.value.bytes;
   const c=await this.catalog(),hashes=[];
   for(let i=0;i<m.games;i+=128){const batch=await Promise.all(c.routeIds.slice(i,i+128).map((r,j)=>crypto.subtle.digest('SHA-256',recordIdentityBytes(c.routes[r],c.metadata[i+j])).then(h=>({h:new Uint8Array(h),i:i+j}))));hashes.push(...batch);if((i&2047)===0)await pause();}
   hashes.sort((a,b)=>{for(let j=0;j<32;j++){const v=a.h[j]-b.h[j];if(v)return v;}return a.i-b.i;});
   const bytes=new Uint8Array(m.games*36),dv=new DataView(bytes.buffer);for(let i=0;i<hashes.length;i++){bytes.set(hashes[i].h,i*36);dv.setUint32(i*36+32,hashes[i].i,true);}
   await idbPut('kv',{key:IDS,value:{hash:m.sha256,bytes}}).catch(()=>{});return bytes;
  })().catch(e=>{this.hashPromise=null;throw e;});return this.hashPromise;
 }
 async identityCandidates(id){if(!/^[a-f0-9]{64}$/.test(id))return [];const a=await this.identityIndex(),key=Uint8Array.from(id.match(/../g),x=>parseInt(x,16)),dv=new DataView(a.buffer,a.byteOffset,a.byteLength),cmp=i=>{for(let j=0;j<32;j++){const v=a[i*36+j]-key[j];if(v)return v;}return 0;};let lo=0,hi=a.length/36;while(lo<hi){const mid=(lo+hi)>>1;if(cmp(mid)<0)lo=mid+1;else hi=mid;}const result=[];while(lo<a.length/36&&cmp(lo)===0){result.push(dv.getUint32(lo*36+32,true));lo++;}return result;}
 async contains(id,record=null,metadata=null){const matches=await this.identityCandidates(id);if(!matches.length)return false;if(!record)return true;const c=await this.catalog();return matches.some(i=>{const r=c.routes[c.routeIds[i]];return r&&r.length===record.length&&r.every((v,j)=>v===record[j])&&JSON.stringify(c.metadata[i])===JSON.stringify(metadata);});}
}
