import test from 'node:test';import assert from 'node:assert/strict';
import {Database} from '../../tools/rdg/database.js';
import {strictFEN,encodeGame,decodeGame,parseGame,posKey,fromKey,toPDN,RULE} from '../../tools/rdg/codec.js';
import {pdnRecords} from '../../tools/rdg/pdn-stream.js';
import {initialState,stateToFEN,getLegalMoves,moveToString,makeMove} from '../../tools/rdg/rules.js';
import {readHeader,loadBlock,blockRecords,packFile,gameBlock,compress,decompress,encodeMetadata} from '../../tools/rdg/format.js';
const start=initialState();
const a=encodeGame(start,['c3-d4','f6-g5','d4-c5','b6:d4','e3:c5','d6:b4','a3:c5'],1);
const b=encodeGame(start,['c3-d4','f6-e5','d4:f6','g7:e5'],0);
const c=encodeGame(start,['c3-d4','f6-e5','d4:f6','g7:e5'],2);
const custom=strictFEN('B:W10-11,17-18,22:B9,12-13'),d=encodeGame(custom,['b6-c5','d4:b6','a5:c7:e5:g7'],2);
test('exact rank records, mandatory capture routes, root and results',()=>{assert.deepEqual(decodeGame(a).route,['c3-d4','f6-g5','d4-c5','b6:d4','e3:c5','d6:b4','a3:c5']);assert.equal(decodeGame(d).start,stateToFEN(custom));assert.equal(decodeGame(d).route.at(-1),'a5:c7:e5:g7');assert.equal(decodeGame(d).result,2);const x=a.slice();x[0]|=8;assert.throws(()=>decodeGame(x));assert.throws(()=>encodeGame(start,['a1-b2'],0));});
test('FEN: numeric and algebraic equal, overlap and wrong squares rejected',()=>{assert.equal(stateToFEN(strictFEN('W:We3,Kf2:Bb6')),stateToFEN(strictFEN('w:W23,K27:B9')));for(const fen of ['W:Wa2:Ba3','W:W23:B23','W:W33:B9','W:W1:B9','W:Wc7:Bq2'])assert.throws(()=>strictFEN(fen));assert.equal(stateToFEN(fromKey(posKey(custom))),stateToFEN(custom));});
test('PDN lexer supports headers, headerless, annotations, comments and nested variants',async()=>{const input='[GameType "25"]\n[Result "1-1"]\n1.c3-d4 { [Event "ignored"] } f6-g5 (1... f6-e5 (2.d4:f6)) 1-1\n1. c3-d4 f6-e5 2.d4:f6 g7:e5 2-0\n'+toPDN(d);let r=[];for await(const x of pdnRecords(new Blob([input])))r.push(parseGame(x.headers,x.text,x.ending).record);assert.equal(r.length,3);assert.deepEqual(decodeGame(r[0]).route,['c3-d4','f6-g5']);assert.deepEqual(decodeGame(r[1]).route,decodeGame(b).route);assert.deepEqual(decodeGame(r[2]).route,decodeGame(d).route);});
test('reject ambiguous capture, incorrect/outside rules, conflicting results, unknown outcome',()=>{assert.throws(()=>parseGame({GameType:'20'},'c3-d4','1-0'));assert.throws(()=>parseGame({Result:'0-1'},'c3-d4','1-0'));assert.throws(()=>parseGame({},'c3-d4','*'));assert.throws(()=>parseGame({},'c3:d4','1-0'));const s='W:W12,17,20-23,28,30-32:B2,4-5,7-8,13,15';const legal=getLegalMoves(strictFEN(s)).map(moveToString);assert.deepEqual(legal.sort(),['h6:f8:d6:f4','h6:f8:d6:g3']);assert.throws(()=>parseGame({FEN:s},'h6:c5','1-0'));const p=parseGame({FEN:s},'h6:f4','1-0');assert.equal(decodeGame(p.record).route[0],'h6:f8:d6:f4');});
test('exact duplicates vs distinct results, index, transposition and final positions roundtrip',async()=>{const db=new Database();assert.equal(db.add(a),'added');assert.equal(db.add(a),'duplicate');assert.equal(db.add(b),'added');assert.equal(db.add(c),'conflict');assert.equal(db.add(d),'added');assert.equal(db.info().games,4);await db.buildIndex();let q=db.query(stateToFEN(start));assert.equal(q.rows.length,3);assert.deepEqual(q.stats[0].result,[1,1,1]);assert.equal(db.page(q,0,50,'c3-d4',2).total,1);const end=decodeGame(d).states.at(-1);q=db.query(end);assert(q.rows.some(x=>x.move===''));const blob=await db.export();const opened=(await Database.open(blob)).db;assert.equal(opened.info().games,4);assert.equal(opened.info().positions,db.info().positions);for(let i=0;i<4;i++)assert.deepEqual(opened.view(i),db.view(i));assert.deepEqual(opened.query(stateToFEN(start)),db.query(stateToFEN(start)));assert.equal(opened.add(a),'duplicate');assert(opened.index);opened.add(encodeGame(start,['a3-b4'],1));assert.equal(opened.index,null);});
test('invalid CRC, wrong rules, truncated and foreign file rejected, cancelling is safe',async()=>{const db=new Database();db.add(a);assert.equal(await db.buildIndex(()=>{},()=>true),false);assert(!db.index);await db.buildIndex();assert.equal(await db.export(()=>{},()=>true),null);const blob=await db.export(),raw=new Uint8Array(await blob.arrayBuffer());raw[raw.length-1]^=1;await assert.rejects(Database.open(new Blob([raw])));await assert.rejects(Database.open(blob.slice(0,-1)));await assert.rejects(Database.open(new Blob(['not RDG'])));const h=await readHeader(blob);const g=await loadBlock(blob,h.gameBlocks[0]);assert.deepEqual(blockRecords(g)[0],a);g.data[5]^=128;assert.throws(()=>decompress(g));});
test('cancelled rebuild preserves existing complete index',async()=>{const db=new Database();db.add(a);await db.buildIndex();const old=db.index;assert.equal(await db.buildIndex(()=>{},()=>true),false);assert.equal(db.index,old);});
test('reject forged but correctly checksummed index and mismatched rule version',async()=>{
 const db=new Database();db.add(a);await db.buildIndex();const blob=await db.export(),h=await readHeader(blob),g=await loadBlock(blob,h.gameBlocks[0]),index=h.index;
 const blocks=[];for(const item of index.blocks)blocks.push(await loadBlock(blob,item));const first=blocks[0],raw=decompress(first);raw[1]^=2;const forged=compress(raw,{first:first.first,keys:first.keys});blocks[0]=forged;const f=packFile([g],{positions:index.positions,unique:index.unique,blocks},h.games,h.plies,encodeMetadata(db.metadata,db.routeIds));await assert.rejects(Database.open(f));
 const buf=new Uint8Array(await blob.arrayBuffer()),txt=new TextEncoder().encode(RULE),at=Buffer.from(buf).indexOf(Buffer.from(txt));assert(at>0);buf[at]^=1;await assert.rejects(Database.open(new Blob([buf])));
});
test('RDG2 stores metadata exactly; shared move record, separate games and filtered index',async()=>{
 const db=new Database(),a0=['Игрок А','Игрок Б','Чемпионат "Север"','Санкт\\Петербург','2026.12.??',''],a1=['Игрок В','Игрок Г','Турнир','Москва','2025','2'],a2=[null,'?',null,'',null,null];
 assert.equal(db.add(a,true,a0),'added');assert.equal(db.add(a,true,a0),'duplicate');assert.equal(db.add(a,true,a1),'added');assert.equal(db.add(a,true,a2),'added');
 assert.equal(db.info().games,3);assert.equal(db.info().routes,1);assert.equal(db.records[0],db.records[1]);assert.equal(db.plies,3*decodeGame(a).route.length);
 assert.equal(db.list(0,50,-1,{player:'игрок в'}).total,1);assert.equal(db.list(0,50,-1,{site:'Петербург',date:'2026'}).total,1);
 await db.buildIndex();const f=await db.export(),header=await readHeader(f);assert.equal(header.routes,1);assert.equal(header.games,3);
 const q=db.query(stateToFEN(start),{event:'север'});assert.equal(q.rows.length,1);assert.equal(q.stats[0].count,1);assert.deepEqual(db.page(q).rows[0].metadata,a0);
 const next=(await Database.open(f)).db;assert.deepEqual(next.metadata,[a0,a1,a2]);assert.deepEqual(next.view(0),db.view(0));assert.deepEqual(next.query(stateToFEN(start)),db.query(stateToFEN(start)));assert.equal(next.add(a,false,a1),'duplicate');
 let out=[];for await(const x of pdnRecords(new Blob(next.records.map((r,i)=>toPDN(r,next.metadata[i]))))){const p=parseGame(x.headers,x.text,x.ending);out.push(p.metadata);}assert.deepEqual(out,[a0,a1,a2]);
});
test('RDG2 rejects old magic, missing/bad metadata and invalid route reference',async()=>{
 const db=new Database();db.add(a);const blob=await db.export(),h=await readHeader(blob),g=await loadBlock(blob,h.gameBlocks[0]);
 const bin=new Uint8Array(await blob.arrayBuffer());bin[3]='1'.charCodeAt(0);await assert.rejects(Database.open(new Blob([bin])),/RDG v2/);
 const metadata=encodeMetadata(db.metadata,db.routeIds);const raw=decompress(metadata.blocks[0]);raw[0]=2;metadata.blocks[0]=compress(raw,{count:1});
 await assert.rejects(Database.open(packFile([g],null,1,db.plies,metadata)),/маршрут/);
 const m=await loadBlock(blob,h.metadata.dictionary);m.data[3]^=1;await assert.rejects(Database.open(packFile([g],null,1,db.plies,{...encodeMetadata(db.metadata,db.routeIds),dictionary:m})),/CRC32/);
});
test('RDG2 keeps metadata order across multiple blocks, UTF-16 without BOM and late cp1251',async()=>{
 const db=new Database();
 for(let i=0;i<2050;i++){db.add(a,false,['Player '+i,'Другой','Event '+(i%5),'Site '+(i%2),String(i),null]);}
 const f=await db.export(),other=(await Database.open(f)).db;assert.deepEqual(other.metadata,db.metadata);assert.equal(other.routes.length,1);
 const sample='[White "Белые"]\r[Date "2026.??.??"]\r1. c3-d4 1-0';
 let p=[];for await(const x of pdnRecords(new Blob([Buffer.from(sample,'utf16le')])))p.push(parseGame(x.headers,x.text,x.ending));
 assert.equal(p.length,1);assert.deepEqual(p[0].metadata,['Белые',null,null,null,'2026.??.??',null]);
 const late=new Blob(['%'+ 'a'.repeat(70000)+'\n[White "',new Uint8Array([0xc0]),'"]\n1. c3-d4 1-0']);p=[];for await(const x of pdnRecords(late))p.push(parseGame(x.headers,x.text,x.ending));assert.equal(p[0].metadata[0],'А');
});
