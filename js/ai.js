/** Analyzer adapter for pinned russian_draughts_engine v0.4.1. */
import rd from './vendor/rd-engine.js';
import { getLegalMoves, makeMove, moveToString, toPosition, fromPosition, encode } from './rules.js';
import { verifiedTablebase, tablebaseRevision } from './verified-tablebase.js';
import { classifyMove } from './move-quality.js';
import { normalizeAnalysisOptions } from './analysis-options.js';
export { toPosition, fromPosition, encode };
const evaluator=rd.createDefaultEvaluator();
let searcher=null,searchKey='',lastClock=null;
const key=(lo,hi)=>lo+':'+hi;
export function legalMoveMap(state){
  const map=new Map();
  for(const m of getLegalMoves(state)){const {lo,hi}=encode(state,m);const k=key(lo,hi);if(!map.has(k))map.set(k,m);}
  return map;
}
function legalPairs(state){
  return Array.from(legalMoveMap(state),([k,move])=>{const [lo,hi]=k.split(':').map(Number);return {lo,hi,move};});
}
function pvText(state,pv,max=32){
  let s=state;const out=[];
  for(const {lo,hi} of pv.slice(0,max)){
    const m=legalMoveMap(s).get(key(lo,hi));if(!m)break;
    out.push(moveToString(m));s=makeMove(s,m);
  }
  return out.join(' ');
}
export function evaluate(state){const p=toPosition(state);return (state.turn==='w'?1:-1)*evaluator(p);}
function getSearcher(opts,clock){
  const k=opts.hashMb+':'+tablebaseRevision();
  if(k!==searchKey){searcher=new rd.Searcher(opts.hashMb,evaluator,{tablebase:verifiedTablebase});searchKey=k;}
  else if(lastClock!==clock)searcher.clear(true);
  lastClock=clock;
  return searcher;
}
// Score a child directly, without creating a searcher or touching its TT.
function exactChild(p,m){
  p.doMove64(m.lo,m.hi);
  try {
    const list=new rd.MoveList();rd.generateAllMoves(p,p.sideToMove,list);
    if(!list.count)return {score:99999,tb:false};
    if(p.reversiblePly>=30)return {score:0,tb:false};
    const tb=verifiedTablebase.probeScore(p,1);
    return tb?{score:tb.score===0?0:-tb.score,tb:true}:null;
  }finally{p.undoMove();}
}
// Extend only with a proved continuation. A verified current WDL lets us
// choose a known child preserving that WDL even when other children exceed
// the reversible-clock allowance. Do not substitute a heuristic move.
function exactContinuation(state,first){
  let next=makeMove(state,first),moves=[moveToString(first)],end='unknown';
  const seen=new Set(),outcome=score=>score>90000?1:score< -90000?-1:0;
  while(moves.length<128){
    const pos=toPosition(next),candidates=legalPairs(next);
    if(!candidates.length){end='terminal';break;}
    if(pos.reversiblePly>=30){end='draw-limit';break;}
    if(rd.popcount(pos.allPieces())>4)break;
    const k=next.turn+':'+next.board.join(',')+':'+pos.reversiblePly;
    if(seen.has(k))break;seen.add(k);
    const current=verifiedTablebase.probeScore(pos);
    const ranked=candidates.map(m=>({...m,known:exactChild(pos,m)}));
    const allKnown=ranked.every(m=>m.known);
    const safe=ranked.filter(m=>m.known&&(allKnown||current&&outcome(m.known.score)===current.wdl));
    if(!safe.length)break;
    safe.sort((a,b)=>b.known.score-a.known.score);
    const best=safe[0].move;moves.push(moveToString(best));next=makeMove(next,best);
  }
  return {pv:moves.join(' '),pvEnd:end};
}
function scoreFallback(p,m){
  const exact=exactChild(p,m);
  if(exact)return exact.score;
  p.doMove64(m.lo,m.hi);
  try {return -evaluator(p);}
  finally{p.undoMove();}
}
function* analysisSteps(state,options={},single=false,onProgress=null,stream=false){
  const opts=normalizeAnalysisOptions(options),{depth:top,timeMs:budget,lines}=opts;
  const start=performance.now(),deadline=start+budget;
  let lastProgress=0,lastPercent=0;
  const report=(n,d,done=false)=>{
    if(!onProgress)return;
    const now=performance.now(),pct=done?100:Math.min(99,Math.max(lastPercent,Math.floor(Math.max((now-start)/budget,d/top)*100)));
    if(done||now-lastProgress>=80||pct>lastPercent+9){lastProgress=now;lastPercent=pct;onProgress({nodes:n,depth:d,percent:pct});}
  };
  const p=toPosition(state),sign=state.turn==='w'?1:-1;
  const common={engine:'Russian Draughts JS 0.4.1',evaluator:'strategic',hashMb:opts.hashMb};
  let root=legalPairs(state),best=null,finalDepth=0,nodes=0,tbHits=0;
  common.rootCount=root.length;
  if(!root.length)return {...common,over:true,winner:state.turn==='w'?'b':'w',scoreWhite:-sign*100000,lines:[],allLines:[],depth:0,nodes:0,tbHits:0,timeMs:0};
  const resolved=new Map();
  // A root with <=4 pieces (or a forced capture into the base) is often
  // completely solved by its children. Exact results must not be searched
  // repeatedly to the requested depth. A missing/clock-incompatible record
  // is not a draw and is never advertised as exact.
  if(rd.popcount(p.allPieces())<=4||root.some(m=>m.hi)){
    for(const m of root){
      if(rd.popcount(p.allPieces())-rd.popcount(m.hi)>4)continue;
      const exact=exactChild(p,m);
      if(exact)resolved.set(key(m.lo,m.hi),exact);
    }
    if(resolved.size===root.length){
      const ranked=root.map(m=>({...m,...resolved.get(key(m.lo,m.hi))})).sort((a,b)=>b.score-a.score);
      const allLines=ranked.map((m,i)=>({move:m.move,san:moveToString(m.move),scoreWhite:sign*m.score||0,...(i<lines?exactContinuation(state,m.move):{pv:moveToString(m.move)})}));
      return {...common,source:ranked.some(m=>m.tb)?'tablebase':'terminal',exact:true,over:false,
        scoreWhite:allLines[0].scoreWhite,lines:allLines.slice(0,lines),allLines,depth:0,nodes:0,
        tbHits:ranked.filter(m=>m.tb).length,timeMs:performance.now()-start};
    }
  }
  const s=getSearcher(opts,p.reversiblePly);
  s.progressHook=onProgress?(n)=>report(nodes+n,finalDepth):null;
  // Single-PV uses the engine's native PVS/aspiration search. For move
  // grading and MultiPV, compare all candidates at a completed common depth.
  if(!stream&&single&&lines===1&&!resolved.size&&performance.now()<deadline){
    const r=s.search(p,{depth:top,timeMs:Math.max(1,deadline-performance.now()),onInfo:r=>report(r.nodes,r.depth)});
    nodes=r.nodes||0;tbHits=r.tbHits||0;
    s.progressHook=null;
    const m=root.find(x=>x.lo===r.moveLo&&x.hi===r.moveHi);
    if(r.depth&&m){
      const line={move:m.move,san:moveToString(m.move),scoreWhite:sign*r.score||0,pv:pvText(state,r.pv)};
      return {...common,over:false,scoreWhite:line.scoreWhite,lines:[line],allLines:[line],depth:r.depth,nodes,tbHits,timeMs:performance.now()-start};
    }
  }
  const snapshot=(final=false)=>{
    const ranking=best||root.map(m=>({...m,score:scoreFallback(p,m),pv:[m]})).sort((a,b)=>b.score-a.score);
    const allLines=ranking.map((r,i)=>({move:r.move,san:moveToString(r.move),scoreWhite:sign*r.score||0,...(final&&i<lines&&resolved.has(key(r.lo,r.hi))?exactContinuation(state,r.move):{pv:pvText(state,r.pv)})}));
    return {...common,over:false,scoreWhite:allLines[0]?.scoreWhite??0,lines:allLines.slice(0,lines),allLines,depth:finalDepth,nodes,tbHits,timeMs:performance.now()-start};
  };
  // Only complete full-window rounds are published. Yield between roots
  // so the worker can receive a newer position and abandon the old one.
  try{
    for(let d=1;d<=top;d++){
      const round=[];
      for(const m of root){
        const known=resolved.get(key(m.lo,m.hi));
        if(known){round.push({...m,score:known.score,pv:[m]});if(known.tb&&d===1)tbHits++;continue;}
        const left=deadline-performance.now();if(left<=0)break;
        s.progressHook=onProgress?(n)=>report(nodes+n,d-1):null;
        const r=s.searchRootMove(p,m.lo,m.hi,d,left);
        nodes+=r.nodes||0;tbHits+=r.tbHits||0;report(nodes,d-1);
        if(!r.completed||!r.exact)break;
        round.push({...m,score:r.score,pv:r.pv});
        if(stream)yield null;
      }
      if(round.length!==root.length)break;
      round.sort((a,b)=>b.score-a.score);
      best=round;finalDepth=d;root=round;
      if(stream)yield snapshot();
      if(performance.now()>=deadline)break;
    }
    // A fallback is labelled static, not a completed search depth.
    return snapshot(true);
  }finally{s.progressHook=null;}
}
function fullAnalysis(state,opts,single,onProgress){
 const it=analysisSteps(state,opts,single,onProgress);let r;
 do{r=it.next();}while(!r.done);return r.value;
}
// One iterative search: no restarting at depth 1 for each preview. The
// time budget stays the user setting; yield to worker messages periodically.
export async function analyzeProgressively(state,opts={},onProgress=null,onPartial=null,cancelled=()=>false){
 const it=analysisSteps(state,opts,false,onProgress,true);
 let lastYield=performance.now(),lastPartial=-Infinity,first=true;
 const pause=()=>new Promise(resolve=>setTimeout(resolve,0));
 try{
   while(!cancelled()){
     const r=it.next();if(r.done){if(cancelled())return null;onProgress?.({nodes:r.value.nodes,depth:r.value.depth,percent:100});return r.value;}
     const now=performance.now();
     if(r.value&&(first||now-lastPartial>=80)){first=false;lastPartial=now;onPartial?.(r.value);}
     if(now-lastYield>=25||r.value&&lastPartial===now){await pause();lastYield=performance.now();}
   }
   return null;
 }finally{it.return();}
}
export function analyze(state,opts={},_extra=null,onProgress=null){
  const result=fullAnalysis(state,opts,true,onProgress);onProgress?.({nodes:result.nodes,depth:result.depth,percent:100});return result;
}
export function gradeFromAnalysis(before,after,result){
  if(before.turn===after.turn||(!result.depth&&!result.exact)||!result.allLines?.length||result.allLines.length!==result.rootCount)return null;
  const actual=result.allLines.find(l=>{const s=makeMove(before,l.move);return s.turn===after.turn&&s.board.every((p,i)=>p===after.board[i]);});
  if(!actual)return null;
  const best=result.allLines[0],sign=before.turn==='w'?1:-1;
  // "Brilliant" requires an only strong move backed by a concrete multiple
  // capture in its PV; the conservative default is never to guess a sacrifice.
  const combination=best.scoreWhite*sign>0&&best.pv.split(' ').some((x,i)=>i%2===0&&(x.match(/[:x]/g)||[]).length>=2);
  const g=classifyMove({best:sign*best.scoreWhite,actual:sign*actual.scoreWhite,second:result.allLines[1]?sign*result.allLines[1].scoreWhite:null,count:result.allLines.length,exact:result.exact===true,combination});
  return {...g,bestSan:best.san,playedSan:actual.san,bestMove:best.move,bestPV:best.pv,bestPVEnd:best.pvEnd,playedPV:actual.pv,depth:result.depth,bestWhite:best.scoreWhite,playedWhite:actual.scoreWhite};
}
export function gradeMove(before,after,opts={},onProgress=null){
  if(before.turn===after.turn)return null;
  const result=fullAnalysis(before,opts,false,onProgress);
  onProgress?.({nodes:result.nodes,depth:result.depth,percent:100});
  return gradeFromAnalysis(before,after,result);
}
// For whole-game review, one completed common-depth root round supplies both
// engine lines and the actual played-move grade, including moves outside MultiPV.
export function reviewPosition(before,after,opts={},onProgress=null){
 const all=fullAnalysis(before,opts,false,onProgress);
 const grade=after?gradeFromAnalysis(before,after,all):null;
 const {allLines,...result}=all;
 onProgress?.({nodes:result.nodes,depth:result.depth,percent:100});
 return {result,grade};
}
