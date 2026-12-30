import {PackagedLibrary} from './rdg/packaged.js';
import {overlayCount,overlayRecord,overlayAll,overlayPosition,overlayGame,overlayRows,commitOverlay} from './rdg/overlay.js';
import {parseGame,RESULT} from './rdg/codec.js';
import {pdnRecords} from './rdg/pdn-stream.js';
import {recordIdentity} from './rdg/identity.js';
import {Database} from './rdg/database.js';
import {ArchiveCatalog} from './rdg/archive.js';
const base=new PackagedLibrary(indexProgress=>self.postMessage({indexProgress})),pause=()=>new Promise(r=>setTimeout(r,0));
let task=null,cancelled=false,archivePromise=null;
function archive(){if(!archivePromise)archivePromise=Promise.all([base.catalog(),overlayAll()]).then(([c,g])=>new ArchiveCatalog(c,g)).catch(e=>{archivePromise=null;throw e;});return archivePromise;}
const send=(id,value,error)=>self.postMessage({id,value,error});
const progress=(id,value)=>self.postMessage({id,progress:value});
const outcome=(side,r)=>r===1?'d':(r===0)===(side==='w')?'w':'l';
async function count(){return await base.count()+await overlayCount();}
async function get(id,ply=0,full=false){return id.startsWith('b:')?base.game(Number(id.slice(2)),ply,full):overlayGame(id.slice(2),ply,full);}
async function lookup(fen,preview=false,passive=false){
 const [{rows,legal},extra]=await Promise.all([base.position(fen,!passive),overlayPosition(fen)]),groups=new Map();
 function add(move,r,example){if(!move)return;const x=groups.get(move)||{mv:move,move,w:0,d:0,l:0,unknown:0,total:0,best:null};const res=outcome(fen[0],r);x[res]++;x.total++;if(preview&&(!x.best||res==='w'&&x.best.outcome!=='w'||res==='d'&&x.best.outcome==='l'))x.best={...example,outcome:res};groups.set(move,x);}
 for(const [ordinal,tag] of rows){const rank=(tag>>>2)-1;if(rank<0)continue;if(!legal[rank])throw Error('Ранг хода RDG не соответствует правилам');add(legal[rank],tag&3,{ordinal});}
 for(const row of extra)add(row.move,row.result,{id:'i:'+row.id,ply:row.ply});
 const res=[...groups.values()];
 if(preview)await Promise.all(res.map(async x=>{if(x.best.ordinal!==undefined){const p=await base.locate(x.best.ordinal);x.best={id:'b:'+p.game,ply:p.ply};}x.best=await get(x.best.id,x.best.ply);}));
 return res.sort((a,b)=>b.w-a.w||b.total-a.total);
}
async function examples(fen,move,offset=0,limit=20){
 const [{rows,legal},extra]=await Promise.all([base.position(fen),overlayPosition(fen)]);let total=0;const list=[];
 const wanted=legal.indexOf(move);
 for(const [ordinal,tag] of rows)if(wanted>=0&&(tag>>>2)-1===wanted){if(total>=offset&&list.length<limit)list.push({ordinal});total++;}
 for(const r of extra)if(r.move===move){if(total>=offset&&list.length<limit)list.push({id:'i:'+r.id,ply:r.ply});total++;}
 const games=await Promise.all(list.map(async x=>{if(x.ordinal!==undefined){const p=await base.locate(x.ordinal);return get('b:'+p.game,p.ply);}return get(x.id,x.ply);}));
 return {games,total};
}
async function hasIds(ids,passive=false){const out=[],includeBase=!passive||!!await base.getIndex(false);for(const id of ids){if(includeBase&&await base.contains(id)||await overlayRecord(id))out.push(id);}return out;}
async function importPDN(msg){
 const {id,file,encoding}=msg,stats={added:0,duplicates:0,invalid:0,errors:[]};let batch=[],n=0,bytes=0;
 async function flush(){const r=await commitOverlay(batch);stats.added+=r.added;stats.duplicates+=r.duplicates;batch=[];progress(id,{stage:'import',bytes,total:file.size,...stats,errors:undefined});await pause();}
 try{
  for await(const x of pdnRecords(file,encoding,(b)=>{bytes=b;progress(id,{stage:'import',bytes,total:file.size,...stats,errors:undefined});},()=>cancelled)){
   if(cancelled)break;n++;try{if(x.error)throw Error(x.error);if(x.headers.XRecovered)throw Error('Восстановленная запись не включается в статистику');const {record,metadata}=parseGame(x.headers,x.text,x.ending),key=await recordIdentity(record,metadata);
    if(await base.contains(key,record,metadata))stats.duplicates++;else batch.push({id:key,record,metadata,rows:overlayRows(record,key)});
   }catch(e){stats.invalid++;if(stats.errors.length<10000)stats.errors.push('Партия '+n+': '+String(e.message).slice(0,300));}
   if(batch.length>=64)await flush();else if((n&63)===0)await pause();
  }
  await flush();return {...stats,cancelled};
 }catch(e){await flush();return {...stats,error:e.message,cancelled};}
}
async function exportRDG(id){
 const c=await base.catalog(),db=new Database(),added=await overlayAll(),total=c.metadata.length+added.length;let n=0;
 for(let i=0;i<c.metadata.length;i++){if(cancelled)return null;db.add(c.routes[c.routeIds[i]],false,c.metadata[i]);if((++n&2047)===0){progress(id,{stage:'export',bytes:n,total});await pause();}}
 for(const g of added){if(cancelled)return null;db.add(g.record,false,g.metadata);if((++n&2047)===0){progress(id,{stage:'export',bytes:n,total});await pause();}}
 return db.export((stage,done,max)=>progress(id,{stage:'export',bytes:done,total:max}),()=>cancelled);
}
self.onmessage=async e=>{const m=e.data;if(m.type==='cancel'){cancelled=true;return;}const id=m.id;
 try{
  let value;
  if(m.type==='count')value=await count();
  else if(m.type==='query')value=await lookup(m.fen,m.preview,m.passive);
  else if(m.type==='examples')value=await examples(m.fen,m.move,m.offset,m.limit);
  else if(m.type==='game')value=await get(m.gameId,m.ply,true);
  else if(m.type==='archive')value=(await archive()).query(m.filters,m.offset,m.limit);
  else if(m.type==='archive-view')value=(await archive()).view(m.filters,m.token);
  else if(m.type==='archive-suggest')value=(await archive()).suggest(m.query,m.kind);
  else if(m.type==='has')value=await hasIds(m.ids,m.passive);
  else if(['import','export'].includes(m.type)){
   if(task)throw Error('Выполняется другая операция');task=m.type;cancelled=false;
   try{value=m.type==='import'?await importPDN(m):await exportRDG(id);}finally{if(m.type==='import')archivePromise=null;task=null;}
  }else throw Error('Неизвестная команда RDG');
  send(id,value);
 }catch(e){send(id,null,String(e.message||e));}
};
