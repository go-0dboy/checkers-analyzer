import test from 'node:test';
import assert from 'node:assert/strict';
import {BotGame,botTurn,openingEligible,chooseBotLine,playingStatus,lastMainNode,childTowardTip} from '../js/bot-game.js';
import {GameHistory} from '../js/history.js';
import {getLegalMoves,initialState,makeMove,fenToState,moveToString} from '../js/rules.js';
const wait=()=>new Promise(r=>setTimeout(r,10));
const harness=()=>{
 const h=new GameHistory();let tip=h.current,workers=[],status;
 const bot=new BotGame({node:()=>h.current,root:()=>h.root,tip:()=>tip,options:()=>({depth:5,timeMs:300,lines:9}),delay:0,
  onMove:m=>{tip=h.addMove(m);bot.update();},onStatus:x=>status=x,createWorker:()=>{const w={posts:[],dead:false,postMessage(d){this.posts.push(d);},terminate(){this.dead=true;}};workers.push(w);return w;},random:()=>0});
 return {h,bot,workers,tip:()=>tip,setTip:n=>tip=n,status:()=>status,send:(w,job,m)=>w.onmessage({data:{id:job.id,result:{depth:2,lines:[{move:m,scoreWhite:0}]}}})};
};
test('three color assignments, white and black human turns and legal opening move',async()=>{
 assert.equal(botTurn('wb','w'),false);assert.equal(botTurn('wb','b'),true);assert.equal(botTurn('bw','w'),true);assert.equal(botTurn('bw','b'),false);assert(botTurn('bb','w')&&botTurn('bb','b'));
 const a=harness();a.bot.start('wb');a.bot.update();assert(a.bot.canHuman());assert.equal(a.workers.length,0);
 a.setTip(a.h.addMove(getLegalMoves(a.h.currentState)[0]));a.bot.update();await wait();const w=a.workers[0],j=w.posts[0];assert.equal(j.state.turn,'b');assert.equal(j.opts.lines,5);
 a.send(w,j,getLegalMoves(j.state)[0]);assert.equal(a.h.currentState.plies,2);assert(a.bot.canHuman());a.bot.stop();
 const b=harness();b.bot.start('bw');b.bot.update();await wait();const bw=b.workers[0],bj=bw.posts[0];assert.equal(bj.state.turn,'w');b.send(bw,bj,getLegalMoves(bj.state)[0]);assert(b.bot.canHuman());b.bot.stop();
});
test('bot vs bot reuses worker, pause and stale reply cannot advance',async()=>{
 const a=harness();a.bot.start('bb');a.bot.update();await wait();const w=a.workers[0],j=w.posts[0];a.send(w,j,getLegalMoves(j.state)[0]);await wait();assert.equal(w.posts.length,2);assert.equal(a.workers.length,1);
 const second=w.posts[1];a.bot.pause();a.send(w,second,getLegalMoves(second.state)[0]);assert.equal(a.h.currentState.plies,1);assert(w.dead);a.bot.resume();await wait();assert.equal(a.workers.length,2);a.bot.stop();
});
test('play starts at selected middle node without destroying recorded continuation',async()=>{
 const a=harness();const first=a.h.addMove(getLegalMoves(a.h.currentState)[0]),original=a.h.addMove(getLegalMoves(a.h.currentState)[0]);a.h.goToNode(first);a.setTip(first);
 a.bot.start('wb');a.bot.update();await wait();const w=a.workers[0],j=w.posts[0];assert.deepEqual(j.state,first.state);
 const other=getLegalMoves(j.state).find(m=>m.from!==original.move.from||m.to!==original.move.to);assert(other);
 a.send(w,j,other);assert.equal(first.children[0],original);assert.equal(first.children.length,2);assert.equal(a.h.current.parent,first);
 a.h.goToNode(first);a.bot.update();assert(a.bot.paused);assert(!a.bot.canHuman());a.bot.stop();
});
test('opening randomizes only close legal moves, not large errors or later game',()=>{
 const state=initialState(),legal=getLegalMoves(state),r={depth:3,lines:[{move:legal[0],scoreWhite:26},{move:legal[1],scoreWhite:13},{move:legal[2],scoreWhite:-100}]};
 assert(openingEligible(state));assert.equal(chooseBotLine(state,r,()=>0).move,legal[0]);assert.equal(chooseBotLine(state,r,()=>.99).move,legal[1]);
 assert.equal(chooseBotLine({...state,plies:16},r,()=>.99).move,legal[0]);
 assert.equal(chooseBotLine(state,{...r,depth:0},()=>.99).move,legal[0]);
 const black=makeMove(state,legal[0]),bl=getLegalMoves(black),br={depth:2,lines:[{move:bl[0],scoreWhite:-12},{move:bl[1],scoreWhite:8},{move:bl[2],scoreWhite:150}]};assert.equal(chooseBotLine(black,br,()=>.999).move,bl[1]);
});
test('forced multi-capture completes atomically and terminal stops game',async()=>{
 const a=harness();a.h.reset(fenToState('W:W22,29,32:B11,18'));a.setTip(a.h.current);
 const moves=getLegalMoves(a.h.currentState);assert.equal(moves.length,1);assert.equal(moves[0].captures.length,2);
 a.bot.start('bb');a.bot.update();await wait();assert.equal(a.workers.length,0);
 assert.equal(a.h.currentState.plies,1);assert.equal(a.h.current.move.captures.length,2);assert.equal(playingStatus(a.h.current).winner,'w');
 await wait();assert.equal(a.h.currentState.plies,1);assert.equal(a.status().text,'Победа белых');a.bot.stop();
});
test('game stops on threefold repetition while preserving main history',()=>{
 const h=new GameHistory({state:fenToState('W:WK29:BK12')});
 // 29=a1, 12=h6; two harmless repeated king circuits.
 for(let i=0;i<2;i++)for(const san of ['a1-b2','h6-g5','b2-a1','g5-h6']){
   const m=getLegalMoves(h.currentState).find(x=>moveToString(x)===san);assert(m,san);h.addMove(m);
 }
 assert.equal(playingStatus(h.current).over,true);assert.equal(playingStatus(h.current).winner,null);assert.match(playingStatus(h.current).reason,/повторение/);
});

test('forward navigation follows the active branch; rebasing never truncates previous moves',async()=>{
 const a=harness(),root=a.h.root,moves=getLegalMoves(root.state);
 const main=a.h.addMove(moves[0]),mainReply=a.h.addMove(getLegalMoves(main.state)[0]);
 a.h.goToNode(root);const alt=a.h.addMove(moves[1]);const altReply=a.h.addMove(getLegalMoves(alt.state)[0]);
 assert.equal(childTowardTip(root,altReply),alt);
 assert.equal(childTowardTip(alt,altReply),altReply);
 assert.equal(childTowardTip(main,altReply),null);
 assert.equal(childTowardTip(altReply,altReply),null);
 a.setTip(altReply);a.bot.start('wb');a.bot.update();assert(a.bot.canHuman());
 a.h.goToNode(root);a.bot.update();assert(a.bot.paused);assert(a.bot.canHuman());
 // The human can commit directly, without a resume click.
 assert(a.bot.prepareHumanMove());assert(!a.bot.paused);
 a.setTip(a.h.addMove(moves[1]));assert.equal(a.h.current,alt);assert.equal(root.children.length,2);
 a.bot.update();await wait();assert(a.workers.length===1);
 const stale=a.workers[0],job=stale.posts[0];
 a.h.goToNode(root);a.bot.update();a.setTip(root);a.bot.resume();
 a.send(stale,job,getLegalMoves(job.state)[0]);
 assert.equal(a.h.current,root);assert.deepEqual(root.children,[main,alt]);
 assert.equal(main.children[0],mainReply);assert.equal(alt.children[0],altReply);
 a.bot.stop();
});

test('rewind permits direct human move for both colors, never gives human the bot turn',async()=>{
 for(const mode of ['wb','bw','bb']){
  const a=harness(),root=a.h.root,first=a.h.addMove(getLegalMoves(root.state)[0]),second=a.h.addMove(getLegalMoves(first.state)[0]);
  a.setTip(second);a.bot.start(mode);a.bot.update();
  const old=a.bot.job;
  a.h.goToNode(first);a.bot.update();assert(a.bot.paused);
  assert.equal(a.bot.canHuman(),mode==='bw');assert.equal(a.bot.prepareHumanMove(),mode==='bw');
  a.h.goToNode(root);a.bot.update();assert(a.bot.paused);
  assert.equal(a.bot.canHuman(),mode==='wb');assert.equal(a.bot.prepareHumanMove(),mode==='wb');
  if(old)assert(!a.bot.valid(old));
  assert.equal(a.tip(),second);assert.equal(first.children[0],second);
  a.bot.stop();
 }
});
