import fs from 'node:fs';import {Database} from '../js/rdg/database.js';
if(!process.argv[2])throw Error('Usage: node tests/verify-library.mjs <RDG2 file>');
const db=(await Database.open(new Blob([fs.readFileSync(process.argv[2])]))).db;console.log(db.info());
