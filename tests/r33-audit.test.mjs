import test from 'node:test';import assert from 'node:assert/strict';
import rd from '../js/vendor/rd-engine.js';
import {fenToState,initialState,makeMove,getLegalMoves,moveToString,getGameStatus,toPosition,encode,stateToFEN} from '../js/rules.js';
import {parsePDN,parsePDNBatch,detectResult} from '../js/pdn.js';
import {GameHistory} from '../js/history.js';
import {playingStatus} from '../js/bot-game.js';
import {analyze,analyzeProgressively} from '../js/ai.js';
import {positionKey} from '../js/analysis-cache.js';
import {exactFact,scoreFact,mergeAnalysisEvidence,rankRecommendations} from '../js/review-facts.js';
import {normalizeDb} from '../js/gamesdb.js';
import {encodeSession,decodeSession,resolvePath} from '../js/working-session.js';
import {streamPDNGames,makeMasterRecord} from '../js/master-index.js';
const mv=(s,san)=>{const m=getLegalMoves(s).find(m=>moveToString(m)===san);assert(m,san);return m;};
test('R33 strict FEN rejects corrupt side, overlap, unknown tokens and unpromoted pieces',()=>{
 for(const f of ['garbage:W22:B11','W:W22:B22','W:W22,22:B11','w:Wabc22:B11','w:W1:B32','w:W22:BAD11','W:W22:W11'])assert.throws(()=>fenToState(f),f);
 assert.equal(stateToFEN(fenToState(' W : W k22 : B11. ')),'w:WK22:B11');
});
test('R33 strict PDN rejects result conflicts, moves after result, foreign rules, wrong capture notation and root variations in batch',()=>{
 for(const p of ['[Result "1-0"]\n1. a3-b4 1-0 b6-a5','[Result "1-0"]\n1. a3-b4 0-1','[GameType "21"]\n1. a3-b4 b6-a5 *','[SetUp "1"]\n[FEN "w:W22:B18"]\n1. c3-e5 1-0','1. a3-a4 a3-b4 *'])assert.throws(()=>parsePDN(p,{strict:true}),p);
 assert(parsePDNBatch('[XRecovered "1"]\n1. a3-b4 1-0')[0].error);
 assert(parsePDNBatch('[Result "1-0"]\n1. a3-b4 (1. c3-d4) b6-a5 1-0')[0].error);
 assert.equal(parsePDN('1. a3-a4 a3-b4 *').skipped.length,1);
 assert.equal(parsePDN('[Result "2-0"]\n1. a3-b4 1-0',{strict:true}).tree.length,1);
});
test('R33 repetition survives engine conversion, root adjudication, PDN result and cache key',()=>{
 const h=new GameHistory({state:fenToState('W:WK29:BK12')});
 for(let i=0;i<2;i++)for(const san of ['a1-b2','h6-g5','b2-a1','g5-h6'])h.addMove(mv(h.currentState,san));
 const s=h.currentState,without={...s,repetitionKeys:[]};
 assert.equal(toPosition(s).isRepetition(3),true);
 assert.equal(playingStatus(h.current).winner,null);assert(getGameStatus(s).over);assert(!getGameStatus(without).over);
 assert.equal(detectResult(h),'1/2-1/2');assert.equal(analyze(s).fact.source,'repetition');assert.notEqual(positionKey(s),positionKey(without));
});
test('R33 terminal win takes priority at draw-clock boundary in native root search',()=>{
 const s=fenToState('w:WK6-7,K15,K18-19,K24,K28:B12');s.reversiblePly=29;const m=mv(s,'e7-g5'),after=makeMove(s,m);
 assert.equal(after.reversiblePly,30);assert.equal(getGameStatus(after).winner,'w');
 const {lo,hi}=encode(s,m),searcher=new rd.Searcher(4,rd.createDefaultEvaluator());
 assert.equal(searcher.searchRootMove(toPosition(s),lo,hi,1,1000).score,99999);
});
test('R33 proof union keeps verified move absent from MultiPV and never ranks known loss above confirmed draw',()=>{
 const legal=getLegalMoves(initialState()),a={san:moveToString(legal[0]),move:legal[0],scoreWhite:200,fact:scoreFact(200)},b={san:moveToString(legal[1]),move:legal[1],scoreWhite:99999,fact:exactFact(1,'proof',3)};
 const out=mergeAnalysisEvidence({lines:[a],fact:a.fact,scoreWhite:200,depth:18,rootCount:legal.length},{lines:[b],fact:b.fact,scoreWhite:99999,depth:8},1);
 assert.equal(out.lines[0].san,b.san);assert(out.fact.verified);assert(out.scoreWhite>90000);
 assert.equal(rankRecommendations([{...a,fact:exactFact(-1,'proof',4)},{...b,fact:exactFact(0,'tablebase'),scoreWhite:0}],1)[0].san,b.san);
});
test('R33 snapshot restores two branches, comments, exact selected path and paused bot resume metadata',()=>{
 const h=new GameHistory();h.addMove(mv(h.currentState,'a3-b4'));const first=h.current;h.addMove(mv(h.currentState,'b6-a5'));h.goToNode(h.root);h.addMove(mv(h.currentState,'c3-d4'));h.current.commentsAfter=['{точный текст}'];const current=h.current;
 const saved=decodeSession(encodeSession(h,{Result:'*'},{mode:'play',botMode:'wb',tip:[1]}));const copy=new GameHistory();copy.loadFromTree(saved.rootState,saved.tree);
 assert.equal(copy.root.children.length,2);assert.equal(copy.root.children[0].children.length,1);assert.deepEqual(resolvePath(copy.root,saved.cursor).commentsAfter,current.commentsAfter);assert.equal(saved.botMode,'wb');assert.equal(resolvePath(copy.root,saved.tip),copy.root.children[1]);
});
test('R33 DB validation refuses unrelated JSON, damaged IDs and invalid PDN without replacing working copy',()=>{
 assert.throws(()=>normalizeDb({},{strict:true}));assert.throws(()=>normalizeDb({bases:[{id:1,games:[]},{id:1,games:[]}]},{strict:true}));
 assert.throws(()=>normalizeDb({bases:[{games:[{pdn:'1. a3-a4 *'}]}]},{strict:true}));
 const db=normalizeDb({name:'Test',bases:[{id:1,name:'Keep',games:[{id:1,pdn:'1. a3-b4 1-0'}]}]},{strict:true});assert.equal(db.bases[0].games.length,1);
});
test('R33 streamed headerless games split by result; late CP1251 detected before reading',async()=>{
 const f=new Blob(['1. a3-b4 b6-a5 1-0\n1. c3-d4 d6-c5 0-1\n']),records=[];
 for await(const g of streamPDNGames(f))records.push(await makeMasterRecord(g));
 assert.deepEqual(records.map(x=>[x.game.plies,x.game.result]),[[2,'1-0'],[2,'0-1']]);
 const padded=new Blob(['%'+ 'x'.repeat(66000)+'\n[White "',new Uint8Array([0xc0]),'"]\n1. a3-b4 1-0']);let parsed;
 for await(const g of streamPDNGames(padded))parsed=await makeMasterRecord(g);
 assert.equal(parsed.game.white,'А');
});
test('R33 progressive SinglePV uses native depth iterations and full grading still sees all candidates',async()=>{
 const s=initialState(),partial=[];const r=await analyzeProgressively(s,{depth:6,timeMs:1000,lines:1},null,x=>partial.push(x),()=>false,true);
 assert.equal(r.lines.length,1);assert(r.depth>0);assert(partial.length>0);
 const grade=await analyzeProgressively(s,{depth:3,timeMs:1000,lines:1});assert.equal(grade.allLines.length,getLegalMoves(s).length);
});
