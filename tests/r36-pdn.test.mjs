import test from 'node:test';
import assert from 'node:assert/strict';
import {decodePDNFile,detectPDNEncoding,blobChunks} from '../js/pdn-stream.js';
import {streamPDNGames,makeMasterRecord} from '../js/master-index.js';
import {parsePDN,generatePDN} from '../js/pdn.js';
import {GameHistory} from '../js/history.js';
import {libraryPDN} from '../js/library.js';
import {stateToFEN,moveToString} from '../js/rules.js';

const pdn='[White "Андрей"]\n[Result "*"]\n1. a3-b4 b6-a5 *';
const utf16be=s=>{const b=Buffer.from(s,'utf16le');return Buffer.from(b.swap16());};
const oldBlob=b=>({size:b.size,slice:b.slice.bind(b),arrayBuffer:b.arrayBuffer.bind(b)});
const parse=s=>parsePDN(s,{strict:true});
const snapshot=nodes=>nodes.map(n=>({move:moveToString(n.move),fen:stateToFEN(n.state),before:n.commentsBefore,after:n.commentsAfter,annotation:n.annotation||'',children:snapshot(n.children)}));
function roundTrip(source){
 const p=parse(source),h=new GameHistory();h.loadFromTree(p.rootState,p.tree);
 const q=parse(generatePDN(h,{...p.headers,Result:p.result}));
 assert.deepEqual(snapshot(q.tree),snapshot(p.tree));assert.equal(q.result,p.result);return q;
}
test('R36 single PDN works without Blob.stream and reads a content file only once',async()=>{
 const b=new Blob([pdn]);let reads=0;
 const one={size:b.size,arrayBuffer:async()=>{assert.equal(++reads,1);return b.arrayBuffer();},slice(){throw Error('file cannot be reopened');}};
 assert.equal(await decodePDNFile(one),pdn);assert.equal(await decodePDNFile(oldBlob(b)),pdn);
});
test('R36 UTF-8, windows-1251, UTF-16 LE/BE with and without BOM',async()=>{
 const cp=Buffer.concat([Buffer.from('[White "'),Buffer.from([0xc0,0xed,0xe4,0xf0,0xe5,0xe9]),Buffer.from('"]\n[Result "*"]\n1. a3-b4 b6-a5 *')]);
 for(const b of [Buffer.from(pdn),Buffer.from('\uFEFF'+pdn),cp,Buffer.from(pdn,'utf16le'),Buffer.from('\uFEFF'+pdn,'utf16le'),utf16be(pdn),utf16be('\uFEFF'+pdn)]){
  const file=new Blob([b]);assert.equal(parse(await decodePDNFile(file)).headers.White,'Андрей');const records=[];
  for await(const t of streamPDNGames(oldBlob(file)))records.push(parse(t));
  assert.equal(records.length,1);assert.equal(records[0].headers.White,'Андрей');
 }
});
test('R36 file streaming resumes by byte offset after provider read failure',async()=>{
 const b=new Blob([pdn]);const file={...oldBlob(b),stream(){let n=0;return {getReader(){return {async read(){if(n++===0)return {done:false,value:new Uint8Array(await b.slice(0,17).arrayBuffer())};throw Error('provider');},async cancel(){},releaseLock(){}};}};}};
 const chunks=[];for await(const v of blobChunks(file,11))chunks.push(Buffer.from(v));
 assert.equal(Buffer.concat(chunks).toString(),pdn);assert.equal(await detectPDNEncoding(file),'utf-8');
});
test('R36 roundtrip of unicode notation, NAG, inter-tag escape lines, semicolon and nested variations',()=>{
 const input='\uFEFF[White "Андрей"]\r\n% metadata\r\n[Result "1-1"]\r\n1. a3–b4 $1 $14 {dash — 100% $2} (1. c3−d4 ;вариант\r\n d6–c5 (1… f6—g5)) b6–a5 1-1';
 const q=roundTrip(input);assert.equal(q.headers.White,'Андрей');assert.equal(q.tree[0].annotation,'!$14');assert.equal(q.tree[0].commentsAfter[0],'dash — 100% $2');assert.equal(q.tree[1].commentsAfter[0],'вариант');assert.equal(q.tree[1].children.length,2);
});
test('R36 all accepted results, move on black from FEN, and escaped library metadata survive roundtrip',()=>{
 for(const r of ['1-0','0-1','1/2-1/2','2-0','0-2','1-1','0-0','*'])assert.equal(roundTrip('[FEN "B:W23:B9"]\n[Result "'+r+'"]\n1... b6-a5 '+r).result,r);
 const q=parse(libraryPDN({white:'A "B" \\ C',black:'D',result:'1-0',plies:[{fen:'w:W21-32:B1-12',m:'a3-b4'}]}));assert.equal(q.headers.White,'A "B" \\ C');
});
test('R36 master import supports CR-only records and keeps duplicate game identity',async()=>{
 const file=new Blob([pdn.replace(/\n/g,'\r').replaceAll('*','1-0')+'\r'+pdn.replace(/\n/g,'\r').replaceAll('*','1-0')]);
 const records=[];for await(const g of streamPDNGames(file))records.push(await makeMasterRecord(g));
 assert.equal(records.length,2);assert.equal(records[0].game.id,records[1].game.id);
});
