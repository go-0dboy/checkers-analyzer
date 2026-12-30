// All built-in Library entries must be reopenable at the exact recorded FEN.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {libraryPDN} from '../js/library.js';
import {parsePDN} from '../js/pdn.js';
import {stateToFEN,moveToString} from '../js/rules.js';
const games=JSON.parse(fs.readFileSync(new URL('../data/games.json',import.meta.url),'utf8')).games;
let plies=0;
for(const g of games){
 const p=parsePDN(libraryPDN(g),{strict:true});let n=p.tree[0],i=0;
 while(n){assert.equal(stateToFEN(n.before),g.plies[i].fen,g.id+' FEN '+i);assert.equal(moveToString(n.move),g.plies[i].m,g.id+' move '+i);i++;n=n.children[0];}
 assert.equal(i,g.plies.length);assert.equal(p.skipped.length,0);plies+=i;
}
console.log({games:games.length,plies});
