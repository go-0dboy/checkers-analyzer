import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import {gunzipSync} from 'node:zlib';
import {fenToState,getLegalMoves,makeMove,moveToString} from '../js/rules.js';
import {classifyCertificate,detectCombinations,episodeBefore} from '../js/combination.js';
import {analyze,reviewPosition} from '../js/ai.js';
import {tacticalContextFor,tacticalInfo} from '../js/review-facts.js';
import {reviewText,continuationHTML} from '../js/game-review.js';
import {installSmall,installDense4} from '../js/verified-tablebase.js';
const rows=JSON.parse(fs.readFileSync(new URL('fixtures-r43-combinations.json',import.meta.url)));
const bytes=name=>{const b=gunzipSync(fs.readFileSync(new URL('../data/'+name,import.meta.url)));return b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength)};
await installSmall(bytes('rd-tb-123.gz'));await installDense4(bytes('rd-tb-4.gz'));
const mv=(s,san)=>{const m=getLegalMoves(s).find(m=>moveToString(m)===san);assert(m,san);return m};
const budget=()=>({nodes:0,cap:3500,deadline:performance.now()+3000,bridges:2,horizon:14});
test('R43 independent 300-position holdout: 101 positive and 199 negative structural certificates',()=>{
 let positive=0,negative=0;
 for(const x of rows){const r=classifyCertificate(x.initial,mv(x.initial,x.move),x.context,budget());assert.equal(r.ok,x.expected,x.id+':'+x.i+' '+x.group);r.ok?positive++:negative++;}
 assert.equal(positive,101);assert.equal(negative,199);
});
test('R43 multiple sacrifices at start of historical game, not independent suffixes',()=>{
 const s=fenToState('b:W12-13,18,21-24,27,31-32:B1,3,5-6,9,11,14-15,20');
 const seq='c5-b4 a3:c5 f8-g7 h6:f8 f6-g5 d4:f6 g5:e7 f8:d6 c7:e5 a5:c7 b8:d6:b4:d2:f4:h2';
 const nodes=[{state:s,move:null}];for(const san of seq.split(' ')){const cur=nodes.at(-1).state,m=mv(cur,san);nodes.push({state:makeMove(cur,m),move:m});}
 const r=classifyCertificate(s,nodes[1].move,episodeBefore(nodes,0),budget());assert(r.ok);assert.equal(r.bridges,2);assert.equal(r.minGain,2);assert.equal(r.lost,5);assert.equal(r.taken,7);assert.equal(r.pv,seq);
 for(const i of [2,4]){const c=episodeBefore(nodes,i);assert(c.continuation);assert.equal(classifyCertificate(nodes[i].state,nodes[i+1].move,c,budget()).ok,false);}
});
test('R43 refuted combination, equal exchange and continuation reject even with old positive certificate',()=>{
 const s=fenToState('w:W6,25,27,32:B5,8,15,18,20,28'),m=mv(s,'f2-g3');assert.equal(classifyCertificate(s,m,{},budget()).ok,false);
 const old={schema:18,sacrifice:true,choices:3,phaseLost:1,phaseTaken:3,phaseGain:2,phaseKingGainMin:0,promotion:false,pv:'a',continuation:false};
 assert.notEqual(tacticalInfo({turn:'w',playedTactic:old,combo43:{played:{ok:false}}}).kind,'combination');
 const exact=classifyCertificate(fenToState('w:W21,23,25-26,29-31:B2-6,9,12,14-15'),mv(fenToState('w:W21,23,25-26,29-31:B2-6,9,12,14-15'),'e3-d4'),{}, {...budget(),cap:0});assert(!exact.ok);assert.equal(exact.reason,'budget');
});
test('R43 actual full engine discovers missed combination from historical game and provides legal PV',()=>{
 const row=rows.find(x=>x.id===70608&&x.i===32),s=row.initial,m=mv(s,row.move);
 const raw=analyze(s,{depth:12,timeMs:1600,lines:4,hashMb:8,evalModel:'standard'});
 const r=reviewPosition(s,makeMove(s,m),{depth:12,timeMs:1600,reuseAnalysis:raw,reviewMode:'deep'},null,m,{comboBefore:row.context});
 assert.equal(r.grade.combo43.missed.san,'c3-b4');assert.equal(r.grade.combo43.missed.cert.pv,'c3-b4 h2:f4 b4:d6:b8');
 assert.match(reviewText(r.grade,s.turn).missedText,/Упущенная комбинация: c3-b4/);
 let t=s;for(const token of r.grade.combo43.missed.cert.pv.split(' '))t=makeMove(t,mv(t,token));
 assert.match(continuationHTML(r.grade.combo43.missed.cert.pv,s,'review',32,'x',false,false,'Комбинация: ','missed-tactic'),/data-review-missed-tactic/);
});
test('R43 alternate combination tied with best but not first recommendation, no false label when shallow',()=>{
 const s=fenToState('w:W21,23,25-26,29-31:B2-6,9,12,14-15'),all=getLegalMoves(s),offer=mv(s,'e3-d4'),played=mv(s,'b2-c3'),alternative=mv(s,'d2-c3');
 const lines=[{san:moveToString(alternative),move:alternative,scoreWhite:225,fact:{verified:false}},{san:moveToString(offer),move:offer,scoreWhite:220,fact:{verified:false}},{san:moveToString(played),move:played,scoreWhite:-200,fact:{verified:false}}];
 const scores=lines.map(l=>({san:l.san,score:l.scoreWhite}));const res={allLines:lines,completedRounds:[{depth:8,scores},{depth:9,scores}]};
 assert.equal(detectCombinations(s,res,moveToString(played),{},'deep').missed.san,'e3-d4');
 assert.equal(detectCombinations(s,{...res,completedRounds:[{depth:1,scores}]},moveToString(played),{},'deep').missed,null);
});
