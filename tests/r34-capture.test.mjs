import test from 'node:test';
import assert from 'node:assert/strict';
import {fenToState,stateToFEN,moveToString,getLegalMoves,makeMove,nameToIdx,createState} from '../js/rules.js';
import {parsePDN} from '../js/pdn.js';
import {analyze} from '../js/ai.js';
import {decodeSession} from '../js/working-session.js';
const fen='w:WK1,5,29:B4,10-11,20,K31';
const sans=s=>getLegalMoves(s).map(moveToString);
const setup='[SetUp "1"]\n[FEN "'+fen+'"]\n[Result "*"]\n\n1. ';
test('R34 screenshot: forced two-piece capture, same rules in search and PDN',()=>{
 const s=fenToState(fen),[move]=getLegalMoves(s);
 assert.deepEqual(sans(s),['b8:e5:g7']);assert.deepEqual(move.captures,[nameToIdx('d6'),nameToIdx('f6')]);
 const after=makeMove(s,move);assert.equal(after.board[nameToIdx('d6')],null);assert.equal(after.board[nameToIdx('f6')],null);assert.equal(after.board[nameToIdx('g7')],'W');
 assert.equal(analyze(s,{depth:6,timeMs:100,lines:5}).lines[0].san,'b8:e5:g7');
 assert.throws(()=>parsePDN(setup+'b8:h2 *',{strict:true}));
 assert.equal(parsePDN(setup+'b8:e5:g7 *',{strict:true}).skipped.length,0);
 const mirrored=createState(s.board.slice().reverse().map(p=>p===null?null:({W:'B',w:'b',B:'W',b:'w'})[p]),'b');
 assert.deepEqual(sans(mirrored),['g1:d4:b2']);
});
test('R34 free final landing when no further capture; no global maximum capture rule',()=>{
 const s=createState(Array(64).fill(null),'w');s.board[nameToIdx('b8')]='W';s.board[nameToIdx('d6')]='b';
 assert.deepEqual(new Set(sans(s)),new Set(['b8:e5','b8:f4','b8:g3','b8:h2']));
 // Two independent directions: choose either even if one takes more pieces.
 const t=createState(Array(64).fill(null),'w');t.board[nameToIdx('c3')]='W';
 for(const sq of ['b2','d4','f4'])t.board[nameToIdx(sq)]='b';
 const paths=sans(t);assert(paths.includes('c3:a1'));assert(paths.some(x=>x.split(':').length===3));
});
test('R34 recover legacy working session at last legal move, preserve valid alternative and do not accept invalid new snapshots',()=>{
 const s=fenToState(fen),[legal]=getLegalMoves(s);
 const bad={...legal,to:nameToIdx('h2'),path:[nameToIdx('b8'),nameToIdx('h2')],captures:[nameToIdx('d6')]};
 const node=move=>({move,children:[],commentsAfter:['memo']});
 const old={version:1,rootState:s,tree:[node(bad),node(legal)],headers:{Result:'1-0'},cursor:[0],tip:[0],mode:'play',botMode:'bw'};
 assert.throws(()=>decodeSession(old));
 const recovered=decodeSession(old,{recoverLegacy:true});assert.equal(recovered.recoveredMoves,1);assert.equal(recovered.headers.Result,'*');assert.deepEqual(recovered.cursor,[]);assert.deepEqual(recovered.tip,[]);assert.equal(recovered.tree.length,1);assert.equal(moveToString(recovered.tree[0].move),'b8:e5:g7');
 const alt=decodeSession({...old,cursor:[1],tip:[1]},{recoverLegacy:true});assert.deepEqual(alt.cursor,[0]);assert.deepEqual(alt.tip,[0]);assert.deepEqual(alt.tree[0].commentsAfter,['memo']);
 assert.throws(()=>decodeSession({...old,rulesRevision:2},{recoverLegacy:true}));
});
