import {readHeader,loadBlock,blockRecords,decodeDictionary,decodeMetadataBlock} from './format.js';
import {readIndexBlock} from './database.js';
import {recordHeader,strictFEN,posKey,hex,compare,moves,san,decodeGame,toPDN,RESULT} from './codec.js';
import {recordIdentity,asHex} from './identity.js';
const directory=new URL('../../data/rdg-library/',import.meta.url);
const safe=s=>{if(!/^[A-Za-z0-9_.-]+$/.test(s))throw Error('Неверный путь ресурса RDG');return new URL(s,directory);};
async function resource(name){const r=await fetch(safe(name));if(!r.ok)throw Error('Не удалось прочитать RDG: '+name);return r;}
const metaObject=(m,r)=>({white:m[0],black:m[1],event:m[2],site:m[3],date:m[4],round:m[5],result:RESULT[r]});
export function gameDetails(record,meta,id,ply=0,full=false){
 const g=decodeGame(record);return {id,ply,...metaObject(meta,g.result),route:g.route,continuation:g.route.slice(ply+1,ply+9),...(full?{pdn:toPDN(record,meta)}:{})};
}
export class PackagedLibrary{
 constructor(){this.manifestPromise=null;this.catalogPromise=null;this.hashPromise=null;this.chunks=new Map();this.cache=new Map();}
 manifest(){if(!this.manifestPromise)this.manifestPromise=resource('manifest.json').then(r=>r.json()).then(m=>{if(m.version!==2||!Array.isArray(m.blocks)||!Number.isInteger(m.games)||m.games<0)throw Error('Неверный манифест RDG');return m;}).catch(e=>{this.manifestPromise=null;throw e;});return this.manifestPromise;}
 async count(){return (await this.manifest()).games;}
 async catalog(){
  if(!this.catalogPromise)this.catalogPromise=(async()=>{
   const m=await this.manifest();if(!m.games)return {routes:[],metadata:[],routeIds:[],starts:new Uint32Array(1)};
   const f=await (await resource(m.base)).blob(),h=await readHeader(f);
   if(h.games!==m.games||h.routes!==m.routes||h.plies!==m.plies)throw Error('База и индекс не совпадают');
   const routes=[],metadata=[],routeIds=[],lengths=[];
   for(const b of h.gameBlocks)for(const a of blockRecords(await loadBlock(f,b),false)){routes.push(a);lengths.push(recordHeader(a).n);}
   const dict=decodeDictionary(await loadBlock(f,h.metadata.dictionary)),state={next:0,stringNext:1},starts=new Uint32Array(h.games+1);let i=0;
   for(const b of h.metadata.blocks)for(const row of decodeMetadataBlock(await loadBlock(f,b),dict,state)){if(!routes[row.route])throw Error('Неверный маршрут');routeIds.push(row.route);metadata.push(row.metadata);starts[i+1]=starts[i]+lengths[row.route]+1;i++;}
   if(i!==h.games||state.next!==routes.length||state.stringNext!==dict.length||starts[i]!==h.games+h.plies)throw Error('Неполная база RDG');
   return {routes,metadata,routeIds,starts};
  })().catch(e=>{this.catalogPromise=null;throw e;});return this.catalogPromise;
 }
 async locate(ordinal){const {starts}=await this.catalog();let lo=0,hi=starts.length-1;while(lo+1<hi){const mid=(lo+hi)>>1;if(starts[mid]<=ordinal)lo=mid;else hi=mid;}if(ordinal>=starts[lo+1])throw Error('Неверное вхождение RDG');return {game:lo,ply:ordinal-starts[lo]};}
 async game(n,ply=0,full=false){const c=await this.catalog(),r=c.routes[c.routeIds[n]];if(!r)throw Error('Партия отсутствует');return gameDetails(r,c.metadata[n],'b:'+n,ply,full);}
 async chunk(name){
  if(this.chunks.has(name)){const v=this.chunks.get(name);this.chunks.delete(name);this.chunks.set(name,v);return v;}
  const promise=resource(name).then(r=>r.arrayBuffer()).then(b=>new Uint8Array(b)).catch(e=>{this.chunks.delete(name);throw e;});this.chunks.set(name,promise);
  while(this.chunks.size>4)this.chunks.delete(this.chunks.keys().next().value);return promise;
 }
 async position(fen){
  if(this.cache.has(fen))return this.cache.get(fen);
  const m=await this.manifest(),s=strictFEN(fen),key=posKey(s),str=hex(key),bs=m.blocks;
  let lo=0,hi=bs.length;while(lo<hi){const mid=(lo+hi)>>1;if(bs[mid].first<=str)lo=mid+1;else hi=mid;}
  let rows=[];if(lo){const b=bs[lo-1],d=await this.chunk(b.file);if(b.offset+b.bytes>d.length)throw Error('Обрезан индекс RDG');const block={...b,data:d.subarray(b.offset,b.offset+b.bytes)};
   const entry=readIndexBlock(block).find(x=>compare(x.key,key)===0);rows=entry?.rows||[];}
  const legal=moves(s).map(san),out={rows,legal};this.cache.set(fen,out);while(this.cache.size>3)this.cache.delete(this.cache.keys().next().value);return out;
 }
 async identityIndex(){
  if(!this.hashPromise)this.hashPromise=(async()=>{const m=await this.manifest();if(!m.games)return new Uint8Array(0);const a=new Uint8Array(await (await resource(m.identities)).arrayBuffer());if(a.length!==m.games*36)throw Error('Неверный индекс дублей');return a;})().catch(e=>{this.hashPromise=null;throw e;});return this.hashPromise;
 }
 async identityCandidates(id){
  if(!/^[a-f0-9]{64}$/.test(id))return [];
  const a=await this.identityIndex(),key=Uint8Array.from(id.match(/../g),x=>parseInt(x,16)),dv=new DataView(a.buffer,a.byteOffset,a.byteLength),cmp=i=>{for(let j=0;j<32;j++){const v=a[i*36+j]-key[j];if(v)return v;}return 0;};
  let lo=0,hi=a.length/36;while(lo<hi){const mid=(lo+hi)>>1;if(cmp(mid)<0)lo=mid+1;else hi=mid;}const result=[];while(lo<a.length/36&&cmp(lo)===0){result.push(dv.getUint32(lo*36+32,true));lo++;}return result;
 }
 async contains(id,record=null,metadata=null){
  const matches=await this.identityCandidates(id);if(!matches.length)return false;if(!record)return true;
  const c=await this.catalog();return matches.some(i=>{const r=c.routes[c.routeIds[i]];return r&&r.length===record.length&&r.every((v,j)=>v===record[j])&&JSON.stringify(c.metadata[i])===JSON.stringify(metadata);});
 }
}
