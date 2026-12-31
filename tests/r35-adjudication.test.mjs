import test from 'node:test';import assert from 'node:assert/strict';
import fs from 'node:fs';import zlib from 'node:zlib';
import {createState,fenToState,getLegalMoves,makeMove,moveToString,nameToIdx,stateToFEN,getGameStatus,cloneState,toPosition} from '../js/rules.js';
import {GameHistory} from '../js/history.js';import {playingStatus} from '../js/bot-game.js';
import {detectResult,parsePDN} from '../js/pdn.js';import {analyze} from '../js/ai.js';
import {admissibleTablebase,specialDraw,smallEndgameRemaining} from '../js/adjudication.js';
import {analysisKey} from '../js/analysis-cache.js';import {encodeSession,decodeSession} from '../js/working-session.js';
import {installSmall,installDense4,verifiedTablebase} from '../js/verified-tablebase.js';
await installSmall(zlib.gunzipSync(fs.readFileSync('data/rd-tb-123.gz')));
await installDense4(new Blob([zlib.gunzipSync(fs.readFileSync('data/rd-tb-4.gz'))]));
function position(w,b,turn='w'){const board=Array(64).fill(null);for(const [side,men] of [['w',w],['b',b]])for(const item of men){const k=item[0]==='K',sq=k?item.slice(1):item;board[nameToIdx(sq)]=k?side.toUpperCase():side;}return createState(board,turn);}
const mv=(s,san)=>{const m=getLegalMoves(s).find(x=>moveToString(x)===san);assert(m,san);return m;};
const roadLine=['c1-h6','h8-f6','h6-f8','f6-h8','f8-e7','h8-g7','e7-d8','g7-h8','d8-c7'];
const twoLine=['a1-h8','h6-f8','h8-f6','f8-d6','f6-d8','d6-b8','d8-e7','b8-a7','e7-d8','a7-c5'];
const mirror=s=>s.replace(/[a-h][1-8]/g,x=>'hgfedcba'[x.charCodeAt(0)-97]+(9-Number(x[1])));
function play(h,seq){for(const san of seq)h.addMove(mv(h.current.state,san));}
test('R35 road: fifth move of strong side (not 5 half moves), colors, exact draw and PDN',()=>{
 for(const black of [false,true]){
  const s=black?position(['Ka1'],['Kf8','Kd8','Kb8'],'b'):position(['Kc1','Ke1','Kg1'],['Kh8']);
  const h=new GameHistory({state:s}),line=black?roadLine.map(mirror):roadLine;
  play(h,line.slice(0,8));assert.equal(h.current.state.roadMoves,4);assert(!playingStatus(h.current).over);
  const before=h.current.state;const expected=line.at(-1);const r=analyze(before,{depth:3,timeMs:100,lines:12});assert.equal(r.allLines.find(l=>l.san===expected).fact.source,'main-diagonal');
  play(h,[expected]);assert.equal(h.current.state.roadMoves,5);assert.equal(playingStatus(h.current).source,'main-diagonal');assert.equal(detectResult(h),'1/2-1/2');
  assert.equal(analyze(h.current.state).fact.source,'main-diagonal');
  const saved=decodeSession(encodeSession(h,{Result:'*'}));const copy=new GameHistory();copy.loadFromTree(saved.rootState,saved.tree);let node=copy.root;while(node.children.length)node=node.children[0];assert.equal(playingStatus(node).source,'main-diagonal');
  assert.notEqual(analysisKey(before,{}),analysisKey({...before,roadMoves:0},{}));
  h.goToNode(h.current.parent);assert(!playingStatus(h.current).over);
 }
});
test('R35 2-3 figures: 10 plies, not 5, PDN, no history guessed from FEN',()=>{
 const h=new GameHistory({state:position(['Ka1'],['Kh6'])});play(h,twoLine.slice(0,9));assert.equal(h.current.state.smallMaterialPly,9);assert(!playingStatus(h.current).over);
 play(h,twoLine.slice(9));const s=h.current.state;assert.equal(s.smallMaterialPly,10);assert.equal(playingStatus(h.current).source,'small-endgame');assert.equal(detectResult(h),'1/2-1/2');assert.equal(analyze(s).fact.source,'small-endgame');
 assert.equal(cloneState(s).smallMaterialPly,10);assert.equal(fenToState(stateToFEN(s)).smallMaterialPly,0);assert.equal(analyze({...s,smallMaterialPly:0}).over,false);
 const p=parsePDN('[SetUp "1"]\n[FEN "'+stateToFEN(h.root.state)+'"]\n[Result "1/2-1/2"]\n'+twoLine.join(' ')+' 1/2-1/2',{strict:true});let last=p.tree[0];while(last.children.length)last=last.children[0];assert.equal(getGameStatus(last.state).source,'small-endgame');
});
test('R35 quiet man move counts with both kings; capture and promotion reset material; road departure resets',()=>{
 let s=position(['Ka1','c3'],['Kh6']);s.smallMaterialPly=8;let n=makeMove(s,mv(s,'c3-d4'));assert.equal(n.smallMaterialPly,9);
 s=position(['Ka1','c7'],['Kh6']);s.smallMaterialPly=8;n=makeMove(s,mv(s,'c7-d8'));assert.equal(n.smallMaterialPly,0);
 s=position(['Kc3','a1'],['Kd4']);s.smallMaterialPly=9;n=makeMove(s,getLegalMoves(s)[0]);assert.equal(n.smallMaterialPly,0);assert.equal(getGameStatus(n).winner,'w');
 s=position(['Kc1','Ke1','Kg1'],['Kh8'],'b');s.roadMoves=4;
 // h8 only moves on its existing diagonal, so use an interior king.
 s=position(['Kc1','Ke1','Kg1'],['Kf6'],'b');s.roadMoves=4;n=makeMove(s,mv(s,'f6-g5'));assert.equal(n.roadMoves,0);
});
test('R35 road exception: never adjudicate theoretical wins or losses solely after five moves',()=>{
 let draw=0,decisive=0;
 for(let i=0;i<32;i++)for(let j=i+1;j<32;j++)for(let k=j+1;k<32;k++){
  const squares=[];for(let sq=0;sq<64;sq++)if((sq%8+Math.floor(sq/8))%2===0&&sq%8!==Math.floor(sq/8))squares.push(sq);
  if(k>=squares.length)continue;
  const board=Array(64).fill(null);for(const q of [i,j,k])board[squares[q]]='W';board[nameToIdx('d4')]='B';
  for(const turn of ['w','b']){const s=createState(board,turn);s.roadMoves=5;const raw=verifiedTablebase.probeRaw(toPosition(s));assert(raw);assert.equal(!!specialDraw(s),raw.wdl===0);raw.wdl===0?draw++:decisive++;}
 }
 assert(draw>0&&decisive>0);
});
test('R35 tablebase decisive DTM beyond current five-move material clock is not certified',()=>{
 const s=position(['Ka1'],['Kh6']);s.smallMaterialPly=9;assert.equal(smallEndgameRemaining(s),1);
 assert.equal(admissibleTablebase(s,{wdl:1,dtm:2}),null);assert.deepEqual(admissibleTablebase(s,{wdl:0,dtm:0}),{wdl:0,dtm:0});
});
