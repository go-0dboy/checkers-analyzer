/* Repeat validated routes with deliberately distinct synthetic metadata.
   Stress test of logical-game indexing, not a real master-game benchmark. */
import fs from 'node:fs';import assert from 'node:assert/strict';
import {Database} from '../../tools/rdg/database.js';
import {readHeader} from '../../tools/rdg/format.js';
const file=process.argv[2]||'/tmp/rdg2-corpus.rdg',N=Number(process.argv[3]||116623);
const base=(await Database.open(new Blob([fs.readFileSync(file)]))).db, db=new Database();let t=performance.now();
for(let i=0;i<N;i++){const j=i%base.records.length,m=base.metadata[j].slice();m[5]='Synthetic round '+Math.floor(i/base.records.length)+' / '+j;db.add(base.records[j],false,m);}
console.log('logical records',JSON.stringify(db.info()));
const small=await db.export(),h=await readHeader(small);console.log('without index',small.size,'metadata compressed',h.metadata.dictionary.bytes+h.metadata.blocks.reduce((n,b)=>n+b.bytes,0));
const copy=(await Database.open(small)).db;assert.deepEqual(copy.metadata,db.metadata);assert.deepEqual(copy.routeIds,db.routeIds);assert.equal(copy.plies,db.plies);
let last=0;await db.buildIndex((s,n,total)=>{if(n===total||performance.now()-last>15000){console.log(s,n,total);last=performance.now();}});
const packed=await db.export();const reopen=(await Database.open(packed,(s,n,total)=>{if(n===total||performance.now()-last>15000){console.log(s,n,total);last=performance.now();}})).db;
assert.deepEqual(reopen.metadata,db.metadata);assert.deepEqual(reopen.routeIds,db.routeIds);assert.equal(reopen.plies,db.plies);
const game=reopen.view(N-1),q=reopen.query(game.start,{player:game.metadata[0]||''});assert(reopen.page(q,0,q.rows.length).rows.some(r=>r.game===N-1&&r.ply===0));console.log('verified',JSON.stringify({games:N,routes:db.routes.length,plies:db.plies,indexBytes:packed.size,seconds:(performance.now()-t)/1000}));
