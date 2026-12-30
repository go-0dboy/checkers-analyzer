/** Update the bundled RDG2 from a validated, unindexed file. Never builds an index. */
import fs from 'node:fs/promises';import {createHash} from 'node:crypto';import {readHeader} from '../js/rdg/format.js';import {Database} from '../js/rdg/database.js';
const src=process.argv[2];if(!src)throw Error('Usage: node scripts/prepare-rdg-source.mjs source.rdg');
const bytes=await fs.readFile(src),blob=new Blob([bytes]),h=await readHeader(blob);if(h.index)throw Error('Provide RDG2 without index');
const {db}=await Database.open(blob);if(db.records.length!==h.games||db.plies!==h.plies)throw Error('RDG validation failed');
await fs.mkdir('data/rdg-source',{recursive:true});await fs.mkdir('data/rdg-library',{recursive:true});
await fs.writeFile('data/rdg-source/library.rdg',bytes);
const manifest={version:3,games:h.games,routes:h.routes,plies:h.plies,base:'library.rdg',bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
await fs.writeFile('data/rdg-library/manifest.json',JSON.stringify(manifest)+'\n');console.log(manifest);
