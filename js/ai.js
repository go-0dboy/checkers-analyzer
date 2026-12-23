/** Analyzer adapter for pinned russian_draughts_engine v0.4.1. */
import rd from './vendor/rd-engine.js';
import { getLegalMoves, makeMove, moveToString, toPosition, fromPosition, encode } from './rules.js';
import { verifiedTablebase, tablebaseRevision } from './verified-tablebase.js';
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
function pvText(state,pv,max=8){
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
function scoreFallback(p,m){
  const exact=exactChild(p,m);
  if(exact)return exact.score;
  p.doMove64(m.lo,m.hi);
  try {return -evaluator(p);}
  finally{p.undoMove();}
}
function fullAnalysis(state,options={},single=false){
  const opts=normalizeAnalysisOptions(options),{depth:top,timeMs:budget,lines}=opts;
  const start=performance.now(),deadline=start+budget;
  const p=toPosition(state),sign=state.turn==='w'?1:-1;
  const common={engine:'Russian Draughts JS 0.4.1',evaluator:'strategic',hashMb:opts.hashMb};
  let root=legalPairs(state),best=null,finalDepth=0,nodes=0,tbHits=0;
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
      const allLines=ranked.map(m=>({move:m.move,san:moveToString(m.move),scoreWhite:sign*m.score||0,pv:moveToString(m.move)}));
      return {...common,source:ranked.some(m=>m.tb)?'tablebase':'terminal',exact:true,over:false,
        scoreWhite:allLines[0].scoreWhite,lines:allLines.slice(0,lines),allLines,depth:0,nodes:0,
        tbHits:ranked.filter(m=>m.tb).length,timeMs:performance.now()-start};
    }
  }
  const s=getSearcher(opts,p.reversiblePly);
  // Single-PV uses the engine's native PVS/aspiration search. For move
  // grading and MultiPV, compare all candidates at a completed common depth.
  if(single&&lines===1&&!resolved.size&&performance.now()<deadline){
    const r=s.search(p,{depth:top,timeMs:Math.max(1,deadline-performance.now())});
    nodes=r.nodes||0;tbHits=r.tbHits||0;
    const m=root.find(x=>x.lo===r.moveLo&&x.hi===r.moveHi);
    if(r.depth&&m){
      const line={move:m.move,san:moveToString(m.move),scoreWhite:sign*r.score||0,pv:pvText(state,r.pv)};
      return {...common,over:false,scoreWhite:line.scoreWhite,lines:[line],allLines:[line],depth:r.depth,nodes,tbHits,timeMs:performance.now()-start};
    }
  }
  // Every root move gets a full-window score at the same completed depth.
  // Never publish a mixture of bounds/depths after a timeout.
  for(let d=1;d<=top;d++){
    const round=[];
    for(const m of root){
      const known=resolved.get(key(m.lo,m.hi));
      if(known){round.push({...m,score:known.score,pv:[m]});if(known.tb&&d===1)tbHits++;continue;}
      const left=deadline-performance.now();if(left<=0)break;
      const r=s.searchRootMove(p,m.lo,m.hi,d,left);
      nodes+=r.nodes||0;tbHits+=r.tbHits||0;
      if(!r.completed||!r.exact)break;
      round.push({...m,score:r.score,pv:r.pv});
    }
    if(round.length!==root.length)break;
    round.sort((a,b)=>b.score-a.score);
    best=round;finalDepth=d;root=round;
    if(performance.now()>=deadline)break;
  }
  // A tight budget can fail before depth 1. Return a clearly marked static
  // ordering, never fabricate searched depth or use it to grade a move.
  if(!best)best=root.map(m=>({...m,score:scoreFallback(p,m),pv:[m]})).sort((a,b)=>b.score-a.score);
  const cap=lines;
  const allLines=best.map((r,i)=>({move:r.move,san:moveToString(r.move),scoreWhite:sign*r.score||0,pv:i<cap?pvText(state,r.pv):''}));
  return {...common,over:false,scoreWhite:allLines[0]?.scoreWhite??0,lines:allLines.slice(0,cap),allLines,depth:finalDepth,nodes,tbHits,timeMs:performance.now()-start};
}
export function analyze(state,opts={},_extra=null){
  const {allLines,...result}=fullAnalysis(state,opts,true);return result;
}
export function gradeMove(before,after,opts={}){
  if(before.turn===after.turn)return null;
  const result=fullAnalysis(before,opts);
  if((!result.depth&&!result.exact)||!result.allLines.length)return null;
  const actual=result.allLines.find(l=>{const s=makeMove(before,l.move);return s.turn===after.turn&&s.board.every((p,i)=>p===after.board[i]);});
  if(!actual)return null;
  const best=result.allLines[0],sign=before.turn==='w'?1:-1;
  let loss=Math.max(0,Math.round(sign*(best.scoreWhite-actual.scoreWhite)));
  if(Math.abs(best.scoreWhite)>90000||Math.abs(actual.scoreWhite)>90000){
    const outcome=x=>x*sign>90000?1:x*sign<-90000?-1:0;
    loss=outcome(best.scoreWhite)>outcome(actual.scoreWhite)?400:0;
  }
  const [label,cls]=loss<=15?['на уровне лучшего','good']:loss<=40?['небольшая потеря','ok']:loss<=90?['потеря оценки','bad']:['существенная потеря','blunder'];
  return {loss,label,cls,bestSan:best.san,depth:result.depth,exact:result.exact===true};
}
