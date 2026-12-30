import fs from 'node:fs/promises';import {Database} from '../js/rdg/database.js';
const [source,dest]=process.argv.slice(2);if(!source||!dest||source===dest)throw Error('Usage: node scripts/build-rdg-index.mjs source.rdg indexed.rdg');
let last=0;const progress=(s,n,total)=>{if(n===total||Date.now()-last>10000){console.log(s,n,total);last=Date.now();}};
const {db}=await Database.open(new Blob([await fs.readFile(source)]),progress);if(!db.index)await db.buildIndex(progress);
const blob=await db.export(progress);await fs.writeFile(dest,new Uint8Array(await blob.arrayBuffer()));console.log(db.info(),blob.size);
