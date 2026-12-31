/** Private build-time assets only. Input: original RDG2 and independently indexed RDG2. */
import fs from 'node:fs/promises';import path from 'node:path';import {createHash} from 'node:crypto';
import {Database} from '../js/rdg/database.js';import {readHeader,loadBlock} from '../js/rdg/format.js';import {recordIdentityBytes} from '../js/rdg/identity.js';
const [src,idx,out]=process.argv.slice(2);if(!src||!idx||!out)throw Error('prepare-rdg-library <original.rdg> <indexed.rdg> <private output>');
const original=await fs.readFile(src),blob=new Blob([await fs.readFile(idx)]),head=await readHeader(blob);
if(!head.index)throw Error('Index required');
const h0=await readHeader(new Blob([original]));if(h0.games!==head.games||h0.routes!==head.routes||h0.plies!==head.plies)throw Error('Base/index mismatch');
let last=0;
const db=(await Database.open(blob,(s,n,total)=>{if(n===total||Date.now()-last>15000){console.log(s,n,total);last=Date.now();}})).db;
const base=(await Database.open(new Blob([original]))).db;
for(let i=0;i<db.records.length;i++)if(!Buffer.from(db.records[i]).equals(Buffer.from(base.records[i]))||JSON.stringify(db.metadata[i])!==JSON.stringify(base.metadata[i]))throw Error('Source/index difference '+i);
await fs.mkdir(out,{recursive:true});await fs.writeFile(path.join(out,'base.rdg'),original);
const hashes=db.records.map((r,i)=>({hash:createHash('sha256').update(recordIdentityBytes(r,db.metadata[i])).digest(),i})).sort((a,b)=>Buffer.compare(a.hash,b.hash)||a.i-b.i);
const hashBytes=Buffer.alloc(hashes.length*36);for(let i=0;i<hashes.length;i++){hashes[i].hash.copy(hashBytes,i*36);hashBytes.writeUInt32LE(hashes[i].i,i*36+32);}
await fs.writeFile(path.join(out,'identities.bin'),hashBytes);
let chunks=[],size=0,no=0;const blocks=[],files=[];
async function flush(){if(!chunks.length)return;const file='idx-'+String(no++).padStart(4,'0')+'.bin';files.push(file);await fs.writeFile(path.join(out,file),Buffer.concat(chunks));size=0;chunks=[];}
for(const b of head.index.blocks){const {data,...desc}=await loadBlock(blob,b);if(size&&size+data.length>512*1024)await flush();blocks.push({...desc,file:'idx-'+String(no).padStart(4,'0')+'.bin',offset:size});chunks.push(Buffer.from(data));size+=data.length;}
await flush();const manifest={version:2,games:head.games,routes:head.routes,plies:head.plies,positions:head.index.positions,unique:head.index.unique,base:'base.rdg',identities:'identities.bin',files,blocks};
await fs.writeFile(path.join(out,'manifest.json'),JSON.stringify(manifest));console.log('PRIVATE ASSETS verified',head.games,head.routes,head.plies,head.index.positions,head.index.unique,'chunks',files.length);
