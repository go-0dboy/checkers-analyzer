import test from 'node:test';import assert from 'node:assert/strict';
import {resolveSwipeTarget,diagonalFlick} from '../js/gesture.js';
import {initialState,makeMove,getLegalMoves,moveToString,nameToIdx as sq} from '../js/rules.js';
const g=(from,to,dx,dy,extra={})=>({from:sq(from),to:to===null?null:sq(to),dx:dx*40,dy:dy*40,cell:40,fast:true,flipped:false,...extra});
const target=(gesture,legal,quietMan=true)=>resolveSwipeTarget(gesture,legal.map(sq),{quietMan});
test('R48 video position d6-c5 is legal, and fast release beyond c5 selects it',()=>{
 const s=initialState(),next=makeMove(s,getLegalMoves(s).find(m=>moveToString(m)==='c3-d4'));
 const legal=getLegalMoves(next).filter(m=>m.from===sq('d6')).map(m=>moveToString(m).split('-')[1]);
 assert.deepEqual(legal.sort(),['c5','e5']);
 for(const [to,dx,dy] of [['c5',-1.28,1.22],['b4',-1.85,1.70],['c4',-1.1,1.65],['d6',-.38,.39],['c5',-.9,.72]])
  assert.equal(target(g('d6',to,dx,dy),legal),sq('c5'));
 assert.equal(target(g('d6','e5',.95,1.05),legal),sq('e5'));
});
test('R48 accepts recent actual landing when Android repeats exact starting point',()=>{
 assert.equal(target(g('d6','d6',0,0,{last:{to:sq('c5'),dx:-40,dy:40,age:50}}),['c5','e5']),sq('c5'));
 assert.equal(target(g('d6','d6',0,0,{last:{to:sq('c5'),dx:-40,dy:40,age:150}}),['c5','e5']),null);
 assert.equal(target(g('d6','d6',0,0,{last:{to:sq('d6'),dx:-1,dy:1,age:10}}),['c5','e5']),null);
});
test('R48 no illegal, opposite, horizontal, slow overshoot, or out-of-board moves',()=>{
 for(const gesture of [g('d6','b4',-1.85,1.70,{fast:false}),g('d6','d7',0,-1),g('d6','c7',-.9,-.9),g('d6',null,-1.8,1.8),g('d6','d6',-.15,.15),g('d6','a3',-3,3),g('d6','c6',-.8,.1)])
  assert.equal(target(gesture,['c5','e5']),null);
 assert.equal(diagonalFlick(g('d6','b4',-1.8,1.8,{flipped:true})),sq('e7'));
 assert.equal(target(g('d6','b4',1.8,-1.8,{flipped:true}),['c5','e5']),sq('c5'));
});
test('R48 king/capture never uses adjacent directional guess, exact or near landing only',()=>{
 assert.equal(target(g('d6','b4',-1.85,1.70),['c5'],false),null);
 assert.equal(target(g('c3','f6',3,3),['e5','g7'],false),null);
 assert.equal(target(g('c3','e5',2,-2),['e5','g7'],false),sq('e5'));
 assert.equal(target(g('c3','e4',2,-1.45),['e5','g7'],false),sq('e5'));
 assert.equal(target(g('c3','f6',3,-3),['e5','g7'],false),null);
 assert.equal(target(g('c3','d4',1,-1),['e5','g7'],false),null);
});
test('R49 simple-man directional swipe commits while the finger is still moving',async()=>{
 const {earlyQuietSwipe}=await import('../js/gesture.js');
 assert.equal(earlyQuietSwipe(g('c3','c3',.42,-.42),[sq('d4'),sq('b4')]),sq('d4'));
 assert.equal(earlyQuietSwipe(g('d6','d6',-.42,.42),[sq('c5'),sq('e5')]),sq('c5'));
 assert.equal(earlyQuietSwipe(g('d6','d6',.42,-.42,{flipped:true}),[sq('c5'),sq('e5')]),sq('c5'));
 for(const gest of [g('c3','c3',.12,-.12),g('c3','d3',.9,-.08),g('c3','c3',.42,-.42,{fast:false}),g('c3','b2',-.42,.42)])assert.equal(earlyQuietSwipe(gest,[sq('d4'),sq('b4')]),null);
 assert.equal(earlyQuietSwipe(g('c3','d4',.7,-.7),[]),null);
});
