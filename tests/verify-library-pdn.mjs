import fs from 'node:fs';import assert from 'node:assert/strict';import {Database} from '../js/rdg/database.js';import {toPDN,parseGame} from '../js/rdg/codec.js';import {pdnRecords} from '../js/rdg/pdn-stream.js';
if(!process.argv[2])throw Error('Usage: node tests/verify-library-pdn.mjs <RDG2 file>');
const db=(await Database.open(new Blob([fs.readFileSync(process.argv[2])]))).db;let seen=0;
for(let at=0;at<db.records.length;at+=256){const pdn=new Blob(db.records.slice(at,at+256).map((r,j)=>toPDN(r,db.metadata[at+j])));for await(const x of pdnRecords(pdn)){const {record,metadata}=parseGame(x.headers,x.text,x.ending);assert.deepEqual(record,db.records[seen]);assert.deepEqual(metadata,db.metadata[seen++]);}}assert.equal(seen,db.records.length);console.log({games:seen,plies:db.plies});
