import test from 'node:test';import assert from 'node:assert/strict';
import {humanReviewOutcome,reviewText,continuationHTML} from '../js/game-review.js';
import {exactFact,scoreFact} from '../js/review-facts.js';
test('R23 exact outcomes are expressed in winning player moves, not truncated ply jargon',()=>{
 assert.equal(humanReviewOutcome(exactFact(1,'tablebase',5),98995,'w'),'Белые выигрывают за 3 своих хода при точной игре');
 assert.equal(humanReviewOutcome(exactFact(-1,'tablebase',4),-98996,'w'),'Чёрные выигрывают за 2 своих хода при точной игре');
 assert.match(humanReviewOutcome({...exactFact(1,'proof',7),shortest:false},98993,'w'),/не более чем за 4 своих хода/);
 assert.equal(humanReviewOutcome(exactFact(0,'tablebase'),0,'w'),'Ничья при точной игре');
 assert.match(humanReviewOutcome(scoreFact(0),0,'w'),/примерно равная/);
 assert.doesNotMatch(humanReviewOutcome(scoreFact(0),0,'w'),/ничья/i);
 assert.match(humanReviewOutcome(scoreFact(98995),98995,'w'),/ещё не доказан/);
});
test('R23 missed win is explained in a sentence; recommendation and reply stay distinct',()=>{
 const g={type:'miss',playedSan:'e3-f4',bestSan:'e3-d4',playedWhite:0,bestWhite:98995,playedFact:exactFact(0,'tablebase'),bestFact:exactFact(1,'tablebase',5),bestPV:'e3-d4 b6-a5 d4-c5',playedPV:'e3-f4 b6-a5'};
 const h=reviewText(g,'w');assert.match(h.reason,/Белые могли выиграть.*будет ничья/);assert.match(h.best,/3 своих хода/);assert.equal(h.bestLabel,'Лучше: ');assert.equal(h.refutationLabel,'Ответ соперника: ');
 const best=continuationHTML(g.bestPV,{plies:0},'review',0,'0:best',false,false,h.bestLabel);
 assert.match(best,/<summary [^>]*>Лучше: 1\. e3-d4<\/summary>/);
 assert.match(best,/review-pv-content[^>]*>1\. e3-d4 b6-a5 2\. d4-c5/);assert.match(best,/data-review-alternative/);
 const ref=continuationHTML(g.playedPV,{plies:0},'review',0,'0:refutation',false,false,h.refutationLabel,true);
 assert.match(ref,/<summary [^>]*>Ответ соперника: 1… b6-a5<\/summary>/);assert.match(ref,/data-review-refutation/);
});
test('R23 unverified scores and material claims remain honest',()=>{
 const g={type:'unverified',playedSan:'d6-c5',bestSan:'d6-e5',playedWhite:0,bestWhite:-98995,bestFact:scoreFact(-98995),playedFact:scoreFact(0)};
 const h=reviewText(g,'b');assert.match(h.reason,/ещё не подтвердил/);assert.match(h.best,/не доказан/);
 const exchange={schema:18,phaseLost:2,phaseTaken:2,phaseGain:0,phaseKingGainMin:0,choices:1,continuation:true,firstCapture:true,pv:'d2:f4:h2'};
 const row=reviewText({type:'best',playedSan:'d2:f4:h2',bestSan:'d2:f4:h2',playedWhite:0,bestWhite:0,playedFact:scoreFact(0),bestFact:scoreFact(0),playedTactic:exchange,bestTactic:exchange},'w');
 assert.equal(row.playedTactic,'Размен 2 на 2: соотношение материала не изменилось.');
});
test('R23 analysis continuation remains unchanged for its existing controls',()=>{
 const html=continuationHTML('e3-f4 b6-a5',{plies:0},'analysis',0,'0',false,true,'');
 assert.match(html,/<summary [^>]*>1\. e3-f4 b6-a5<\/summary>/);assert.match(html,/data-ai-play/);assert.match(html,/data-ai-alternative/);assert.doesNotMatch(html,/review-pv-content/);
});
