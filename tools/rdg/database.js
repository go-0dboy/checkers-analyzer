import {recordHeader,identity,walk,posKey,hex,compare,putVar,readVar,moves,san,strictFEN,decodeGame} from './codec.js';
import {compress,decompress,GAME_BLOCK,gameBlock,packFile,readHeader,loadBlock,blockRecords,MAX_GAMES,MAX_RAW,encodeMetadata,decodeDictionary,decodeMetadataBlock} from './format.js';
import {normalizeMetadata,metadataKey,matchesMetadata} from './metadata.js';
const ROW=19, CHUNK=4096, KEYS=256, pause=()=>new Promise(r=>setTimeout(r,0));
export class Database{
 constructor(){this.records=[];this.metadata=[];this.routes=[];this.routeIds=[];this.lengths=[];this.gameBytes=0;this.ids=new Map();this.plies=0;this.index=null;this.starts=null;}
 add(a,validate=true,meta=null){
  const h=validate?walk(a):recordHeader(a),key=identity(a),metadata=normalizeMetadata(meta),mkey=metadataKey(metadata);
  let outcomes=this.ids.get(key),entry=outcomes?.[h.result];if(entry?.metas.has(mkey))return 'duplicate';
  if(this.records.length>=MAX_GAMES||this.plies+h.n+this.records.length+1>0xffffffff)throw Error('Достигнут предел базы');
  const conflict=!!outcomes?.some((v,i)=>v&&i!==h.result);
  if(!outcomes){outcomes=[null,null,null];this.ids.set(key,outcomes);}
  if(!entry){entry={id:this.routes.length,metas:new Set()};outcomes[h.result]=entry;this.routes.push(a);this.gameBytes+=a.length;}
  entry.metas.add(mkey);this.records.push(this.routes[entry.id]);this.routeIds.push(entry.id);this.metadata.push(metadata);this.lengths.push(h.n);this.plies+=h.n;this.index=null;this.starts=null;
  return conflict?'conflict':'added';
 }
 info(){return {games:this.records.length,routes:this.routes.length,plies:this.plies,index:!!this.index,positions:this.index?.positions||0,unique:this.index?.unique||0,gameBytes:this.gameBytes,indexBytes:this.index?.blocks.reduce((n,b)=>n+b.bytes+64,0)||0};}
 boundaries(){if(this.starts)return this.starts;const a=new Uint32Array(this.records.length+1);for(let i=0;i<this.records.length;i++)a[i+1]=a[i]+this.lengths[i]+1;return this.starts=a;}
 occurrence(id){const a=this.boundaries();let lo=0,hi=a.length-1;while(lo+1<hi){const mid=(lo+hi)>>1;if(a[mid]<=id)lo=mid;else hi=mid;}if(id>=a[lo+1])throw Error('ID позиции вне диапазона');return {game:lo,ply:id-a[lo]};}
 list(offset=0,limit=50,result=-1,filters={}){const rows=[];let total=0;for(let i=0;i<this.records.length;i++){const r=this.records[i][0]&3;if(result>=0&&r!==result||!matchesMetadata(this.metadata[i],filters))continue;if(total>=offset&&rows.length<limit)rows.push({game:i,ply:this.lengths[i],result:r,metadata:this.metadata[i]});total++;}return {rows,total};}
 view(i){const a=this.records[i];if(!a)throw Error('Нет такой партии');return {game:i,...decodeGame(a),metadata:this.metadata[i]};}
 async buildIndex(progress=()=>{},cancel=()=>false){
  if(!this.records.length)throw Error('База пуста');if(this.plies+this.records.length>8000000)throw Error('Текущий предел построения индекса — 8 млн позиций');const buckets=Array.from({length:256},()=>({chunks:[],n:0}));let ordinal=0;const total=this.plies+this.records.length,blocks=[];
  function append(k,rank,result){const b=buckets[k[0]],j=b.n%CHUNK;if(j===0)b.chunks.push(new Uint8Array(CHUNK*ROW));const a=b.chunks.at(-1),at=j*ROW;a.set(k,at);const d=new DataView(a.buffer);d.setUint32(at+13,ordinal++,true);const tag=(rank+1)*4+result;if(tag>65535)throw Error('Слишком много маршрутов');d.setUint16(at+17,tag,true);b.n++;}
  for(let i=0;i<this.records.length;i++){if(cancel())return false;walk(this.records[i],(s,p,r,m,result)=>append(posKey(s),r,result));if((i&63)===63){progress('Сбор позиций',ordinal,total);await pause();}}
  let processed=0,unique=0,raw=[],first=null,prev=new Uint8Array(0),keys=0;
  function flush(){if(!keys)return;blocks.push(compress(Uint8Array.from(raw),{first,keys}));raw=[];first=null;prev=new Uint8Array(0);keys=0;}
  for(const b of buckets){if(cancel())return false;if(!b.n)continue;const a=new Uint8Array(b.n*ROW);for(let i=0;i<b.chunks.length;i++){let n=Math.min(CHUNK,b.n-i*CHUNK);a.set(b.chunks[i].subarray(0,n*ROW),i*CHUNK*ROW);}b.chunks=[];const order=new Uint32Array(b.n),d=new DataView(a.buffer);for(let i=0;i<b.n;i++)order[i]=i;
   const cmp=(i,j)=>{const x=i*ROW,y=j*ROW;for(let k=0;k<13;k++){let v=a[x+k]-a[y+k];if(v)return v;}return d.getUint32(x+13,true)-d.getUint32(y+13,true);};
   const eq=(i,j)=>{const x=i*ROW,y=j*ROW;for(let k=0;k<13;k++)if(a[x+k]!==a[y+k])return false;return true;};
   order.sort(cmp);
   for(let i=0;i<order.length;){if(cancel())return false;let j=i+1;while(j<order.length&&eq(order[i],order[j]))j++;const k=a.slice(order[i]*ROW,order[i]*ROW+13);if(keys>=KEYS||raw.length>1024*1024)flush();if(!keys)first=hex(k);
    let p=0;while(p<prev.length&&prev[p]===k[p])p++;raw.push(p,...k.subarray(p));putVar(raw,j-i);let last=0;
    for(let z=i;z<j;z++){const at=order[z]*ROW,n=d.getUint32(at+13,true);putVar(raw,n-last);putVar(raw,d.getUint16(at+17,true));last=n;}
    prev=k;keys++;unique++;processed+=j-i;i=j;
    if((unique&4095)===0){progress('Сжатие индекса',processed,total);await pause();}
   }
   progress('Сжатие индекса',processed,total);await pause();
  }
  flush();if(processed!==total||ordinal!==total)throw Error('Не все позиции попали в индекс');this.index={positions:total,unique,blocks};this.boundaries();return true;
 }
 async export(progress=()=>{},cancel=()=>false){
  const blocks=[];for(let i=0;i<this.routes.length;i+=GAME_BLOCK){if(cancel())return null;blocks.push(gameBlock(this.routes.slice(i,i+GAME_BLOCK)));progress('Упаковка маршрутов',Math.min(i+GAME_BLOCK,this.routes.length),this.routes.length);await pause();}
  if(cancel())return null;const meta=encodeMetadata(this.metadata,this.routeIds);if(cancel())return null;return packFile(blocks,this.index,this.records.length,this.plies,meta);
 }
 static async open(file,progress=()=>{},cancel=()=>false){
  const h=await readHeader(file),db=new Database();let gameCount=0,conflicts=0,expected=null,expectedId=0;if(h.index){if(h.index.positions>8000000)throw Error('Индекс слишком велик для безопасной проверки: максимум 8 млн позиций');expected=new Uint8Array(h.index.positions*15);}
  const routes=[],routeKeys=new Set();
  for(const b of h.gameBlocks){if(cancel())return null;const block=await loadBlock(file,b);for(const a of blockRecords(block,true)){const key=JSON.stringify([identity(a),a[0]&3]);if(routeKeys.has(key))throw Error('Дубли в таблице маршрутов');routeKeys.add(key);routes.push(a);}progress('Чтение маршрутов',routes.length,h.routes);await pause();}
  if(routes.length!==h.routes)throw Error('Число маршрутов не совпадает');routeKeys.clear();
  const dictionary=decodeDictionary(await loadBlock(file,h.metadata.dictionary)),metaState={next:0,stringNext:1};
  for(const b of h.metadata.blocks){if(cancel())return null;const rows=decodeMetadataBlock(await loadBlock(file,b),dictionary,metaState);
   for(const {route,metadata} of rows){const a=routes[route];if(!a)throw Error('Ссылка на отсутствующий маршрут');if(expected)walk(a,(s,i,j,m,r)=>{const at=expectedId++*15;if(at+15>expected.length)throw Error('Индекс не соответствует длине партий');expected.set(posKey(s),at);const tag=(j+1)*4+r;expected[at+13]=tag&255;expected[at+14]=tag>>>8;});const v=db.add(a,false,metadata);if(v==='duplicate')throw Error('В RDG есть точные дубли партий');if(v==='conflict')conflicts++;if(db.routeIds.at(-1)!==route)throw Error('Неканонический порядок маршрутов');gameCount++;}
   progress('Чтение метаданных',gameCount,h.games);await pause();
  }
  if(metaState.next!==h.routes||metaState.stringNext!==dictionary.length)throw Error('Неиспользованные маршруты или метаданные');
  if(db.plies!==h.plies||db.records.length!==h.games)throw Error('Число полуходов не совпадает');
  if(h.index){const blocks=[],bits=new Uint8Array(Math.ceil(h.index.positions/8));let n=0,lastKey=null;const starts=db.boundaries(),res=db.records.map(a=>a[0]&3);
   for(const b of h.index.blocks){if(cancel())return null;const block=await loadBlock(file,b);const entries=readIndexBlock(block);if(entries.length!==b.keys||hex(entries[0].key)!==b.first)throw Error('Повреждена таблица ключей');for(const e of entries){if(lastKey&&compare(lastKey,e.key)>=0)throw Error('Ключи не отсортированы');lastKey=e.key;for(const [id,tag] of e.rows){if(id>=h.index.positions||bits[id>>3]&(1<<(id&7)))throw Error('Неверный ID позиции');bits[id>>3]|=1<<(id&7);const at=id*15;for(let q=0;q<13;q++)if(expected[at+q]!==e.key[q])throw Error('Позиция в индексе не соответствует партии');if((expected[at+13]|expected[at+14]<<8)!==tag)throw Error('Ход в индексе не соответствует партии');const {game,ply}=db.occurrence(id);if(res[game]!==tag%4||((tag>>2)===0)!==(ply===starts[game+1]-starts[game]-1))throw Error('Неверный результат или конец партии');n++;}}blocks.push(block);progress('Проверка индекса',n,h.index.positions);await pause();}
   if(n!==h.index.positions||expectedId!==h.index.positions)throw Error('Индекс неполный');expected=null;db.index={positions:n,unique:h.index.unique,blocks};
  }
  return {db,conflicts};
 }
 query(fen,filters={}){if(!this.index)throw Error('Сначала постройте индекс');const s=strictFEN(fen),k=posKey(s),str=hex(k),bs=this.index.blocks;let lo=0,hi=bs.length;while(lo<hi){let m=(lo+hi)>>1;if(bs[m].first<=str)lo=m+1;else hi=m;}if(!lo)return {fen:fen,rows:[],stats:[]};
  const e=readIndexBlock(bs[lo-1]).find(x=>compare(x.key,k)===0);if(!e)return {fen,rows:[],stats:[]};const legal=moves(s),stats=new Map(),rows=[];
  for(const [id,tag] of e.rows){if(!matchesMetadata(this.metadata[this.occurrence(id).game],filters))continue;const r=tag&3,rank=(tag>>>2)-1;if(rank>=legal.length)throw Error('Неверный ход в индексе');const move=rank<0?'':san(legal[rank]);const a=stats.get(move)||{move,result:[0,0,0],count:0};a.result[r]++;a.count++;stats.set(move,a);rows.push({id,move,result:r});}
  return {fen,rows,stats:[...stats.values()].sort((a,b)=>b.count-a.count||a.move.localeCompare(b.move))};
 }
 page(query,offset=0,limit=50,move=null,result=-1){let total=0,rows=[];for(const x of query.rows){if(move!==null&&x.move!==move||result>=0&&x.result!==result)continue;if(total>=offset&&rows.length<limit){const at=this.occurrence(x.id);rows.push({...at,move:x.move,result:x.result,metadata:this.metadata[at.game]});};total++;}return {rows,total};}
}
export function readIndexBlock(block){
 const a=decompress(block),p={i:0},out=[];let prev=new Uint8Array(0);for(let i=0;i<block.keys;i++){if(p.i>=a.length)throw Error('Обрезанный ключ');const prefix=a[p.i++];if(prefix>prev.length||p.i+13-prefix>a.length)throw Error('Неверный префикс');const k=new Uint8Array(13);k.set(prev.subarray(0,prefix));k.set(a.subarray(p.i,p.i+13-prefix),prefix);p.i+=13-prefix;if(k[12]&254||i&&compare(prev,k)>=0)throw Error('Неверный ключ');prev=k;
  const n=readVar(a,p);if(!n||n>(a.length-p.i)/2)throw Error('Неверная длина списка');let id=0,rows=[];for(let j=0;j<n;j++){let delta=readVar(a,p);if(j&&!delta)throw Error('Повтор ID позиции');id+=delta;if(id>0xffffffff)throw Error('ID вне диапазона');const tag=readVar(a,p);if(tag>65535||(tag&3)===3)throw Error('Неверный код хода');rows.push([id,tag]);}out.push({key:k,rows});}
 if(p.i!==a.length)throw Error('Лишние данные в индексе');return out;
}
