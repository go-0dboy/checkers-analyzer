import {zlibSync,unzlibSync} from 'fflate';
import {RULE,MAX_RECORD,recordHeader,walk,putVar,readVar} from './codec.js';
const MAGIC='RDG1PACK', te=new TextEncoder(),td=new TextDecoder('utf-8',{fatal:true});
export const GAME_BLOCK=256,MAX_RAW=16*1024*1024,MAX_FILE=256*1024*1024,MAX_GAMES=1000000;
const table=Uint32Array.from({length:256},(_,i)=>{let x=i;for(let k=0;k<8;k++)x=(x&1)?(0xedb88320^(x>>>1)):x>>>1;return x>>>0;});
export function crc32(a){let c=0xffffffff;for(let i=0;i<a.length;i++)c=table[(c^a[i])&255]^(c>>>8);return (c^0xffffffff)>>>0;}
export function join(parts){let n=parts.reduce((s,a)=>s+a.length,0),out=new Uint8Array(n),i=0;for(const p of parts){out.set(p,i);i+=p.length;}return out;}
export function compress(raw,extra={}){if(raw.length>MAX_RAW)throw Error('Слишком большой блок');const data=zlibSync(raw,{level:9});return {...extra,raw:raw.length,bytes:data.length,crc:crc32(raw),packedCrc:crc32(data),data};}
export function decompress(b){if(!Number.isInteger(b.raw)||b.raw<0||b.raw>MAX_RAW||b.data.length!==b.bytes)throw Error('Неверные размеры блока');if(crc32(b.data)!==b.packedCrc)throw Error('Повреждён сжатый блок RDG (CRC32)');const raw=unzlibSync(b.data,{out:new Uint8Array(b.raw)});if(raw.length!==b.raw||crc32(raw)!==b.crc)throw Error('Повреждён блок RDG (CRC32)');return raw;}
export function gameBlock(records){const out=[];for(const a of records){const h=[];putVar(h,a.length);out.push(Uint8Array.from(h),a);}return compress(join(out),{count:records.length});}
export function blockRecords(b,verify=true){const a=decompress(b),p={i:0},out=[];for(let i=0;i<b.count;i++){const n=readVar(a,p);if(n<2||n>MAX_RECORD||p.i+n>a.length)throw Error('Неверная длина партии');const r=a.slice(p.i,p.i+n);p.i+=n;if(verify)walk(r);else recordHeader(r);out.push(r);}if(p.i!==a.length)throw Error('Лишние данные блока партий');return out;}
const strip=({data,...rest})=>rest;
export function packFile(gameBlocks,index,games,plies){
 const manifest={version:1,rules:RULE,codec:'zlib',games,plies,gameBlocks:gameBlocks.map(strip),index:index?{version:1,positions:index.positions,unique:index.unique,blocks:index.blocks.map(strip)}:null};
 const json=te.encode(JSON.stringify(manifest)),head=new Uint8Array(12);head.set(te.encode(MAGIC));new DataView(head.buffer).setUint32(8,json.length,true);
 const blob=new Blob([head,json,...gameBlocks.map(b=>b.data),...(index?.blocks||[]).map(b=>b.data)],{type:'application/octet-stream'});if(blob.size>MAX_FILE)throw Error('Файл превышает ограничение 256 МБ');return blob;
}
const int=(v,min,max,label)=>{if(!Number.isInteger(v)||v<min||v>max)throw Error('Некорректное поле '+label);return v;};
export async function readHeader(file){
 if(file.size<12||file.size>MAX_FILE)throw Error('Неверный размер RDG');
 const h=new Uint8Array(await file.slice(0,12).arrayBuffer());if(td.decode(h.subarray(0,8))!==MAGIC)throw Error('Не RDG v1');
 const n=new DataView(h.buffer).getUint32(8,true);if(n<2||n>16*1024*1024||n+12>file.size)throw Error('Неверный заголовок RDG');
 const m=JSON.parse(td.decode(await file.slice(12,12+n).arrayBuffer()));if(m.version!==1||m.rules!==RULE||m.codec!=='zlib')throw Error('Неподдерживаемая версия правил или кодека');
 int(m.games,0,MAX_GAMES,'games');int(m.plies,0,0xffffffff-m.games,'plies');
 if(!Array.isArray(m.gameBlocks)||m.gameBlocks.length>Math.ceil(MAX_GAMES/GAME_BLOCK))throw Error('Неверная таблица блоков');
 let offset=12+n,totalGames=0,last='',unique=0;function base(b){int(b.raw,1,MAX_RAW,'raw');int(b.bytes,1,MAX_RAW+65536,'bytes');int(b.crc,0,0xffffffff,'crc');int(b.packedCrc,0,0xffffffff,'packedCrc');const q={...b,offset};offset+=b.bytes;if(offset>file.size)throw Error('Обрезанный блок');return q;}
 const gameBlocks=m.gameBlocks.map((b,i)=>{int(b.count,1,GAME_BLOCK,'count');if(i<m.gameBlocks.length-1&&b.count!==GAME_BLOCK)throw Error('Неполный промежуточный блок');totalGames+=b.count;return base(b);});
 if(totalGames!==m.games)throw Error('Число партий не совпадает');
 let index=null;if(m.index!==null){const i=m.index;if(i?.version!==1||!Array.isArray(i.blocks)||i.blocks.length>Math.ceil((m.plies+m.games)/1))throw Error('Неверный индекс');int(i.positions,0,m.plies+m.games,'positions');int(i.unique,0,i.positions,'unique');if(i.positions!==m.plies+m.games)throw Error('Индекс не соответствует базе');
  const blocks=i.blocks.map(b=>{if(!/^[0-9a-f]{26}$/.test(b.first)||b.first<=last)throw Error('Неверный порядок ключей индекса');last=b.first;int(b.keys,1,256,'keys');unique+=b.keys;return base(b);});if(unique!==i.unique)throw Error('Число позиций не совпадает');index={...i,blocks};}
 if(offset!==file.size)throw Error('Лишние данные после RDG');return {games:m.games,plies:m.plies,gameBlocks,index};
}
export async function loadBlock(file,b){const {offset,...rest}=b;return {...rest,data:new Uint8Array(await file.slice(offset,offset+b.bytes).arrayBuffer())};}
