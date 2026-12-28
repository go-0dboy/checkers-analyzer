/** Analyzer adapter for pinned russian_draughts_engine v0.4.1. */
import rd from './vendor/rd-engine.js';
import { getLegalMoves, makeMove, moveToString, toPosition, fromPosition, encode } from './rules.js';
import { verifiedTablebase, tablebaseRevision } from './verified-tablebase.js';
import { classifyMove } from './move-quality.js';
import { RUST_NAME } from './rust-engine.js';
import { normalizeAnalysisOptions } from './analysis-options.js';
import {scoreFact,exactFact,whiteFact,factForLine,makeReviewBudget,captureCertificate,proveMove,rankRecommendations,rootOutcome,isCombination} from './review-facts.js';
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
    if(!list.count)return {score:99999,tb:false,fact:exactFact(1,'terminal',1)};
    if(p.reversiblePly>=30)return {score:0,tb:false,fact:exactFact(0,'clock')};
    const tb=verifiedTablebase.probeScore(p,1);
    return tb?{score:tb.score===0?0:-tb.score,tb:true,fact:exactFact(-tb.wdl,'tablebase',tb.dtm+1)}:null;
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
function* analysisSteps(state,options={},single=false,onProgress=null,stream=false,backend=null,run={}){
  const opts=normalizeAnalysisOptions(options),{depth:top,timeMs:budget,lines}=opts;
  if(opts.engine==='rust'&&!backend)throw new Error('Rust-движок не загружен');
  const start=performance.now();let spent=0,deadline=start+budget;
  const elapsed=()=>spent+performance.now()-start;
  let lastProgress=0,lastPercent=0;
  const report=(n,d,done=false)=>{
    if(!onProgress)return;
    const now=performance.now(),pct=done?100:Math.min(99,Math.max(lastPercent,Math.floor(elapsed()/budget*100)));
    if(done||now-lastProgress>=80||pct>lastPercent+9){lastProgress=now;lastPercent=pct;onProgress({nodes:n,depth:d,percent:pct,timeMs:elapsed()});}
  };
  const p=toPosition(state),sign=state.turn==='w'?1:-1;
  const common={engine:backend?RUST_NAME:'Russian Draughts JS 0.4.1',evaluator:backend?'classic-hce':'strategic',hashMb:opts.hashMb};
  let root=legalPairs(state),best=null,finalDepth=0,nodes=0,tbHits=0;
  common.rootCount=root.length;
  if(!root.length)return {...common,over:true,winner:state.turn==='w'?'b':'w',exact:true,source:'terminal',stopReason:'terminal',scoreWhite:-sign*100000,fact:exactFact(-sign,'terminal',0),lines:[],allLines:[],depth:0,nodes:0,tbHits:0,timeMs:0};
  if(p.reversiblePly>=30)return {...common,over:true,winner:null,exact:true,source:'terminal',stopReason:'terminal',scoreWhite:0,fact:exactFact(0,'clock'),lines:[],allLines:[],depth:0,nodes:0,tbHits:0,timeMs:0};
  const base=verifiedTablebase.probeScore(p);
  const direct=base?whiteFact(exactFact(base.wdl,'tablebase',base.dtm),sign):null;
  const resolved=new Map();
  // Terminal and clock outcomes can occur with ANY number of figures.
  // The base lookup itself safely rejects positions outside coverage.
  for(const m of root){
    const exact=exactChild(p,m);
    if(exact)resolved.set(key(m.lo,m.hi),exact);
  }
  if(resolved.size===root.length){
    const raw=root.map(m=>({...m,...resolved.get(key(m.lo,m.hi))}));
    const allLines=rankRecommendations(raw.map(m=>({move:m.move,san:moveToString(m.move),scoreWhite:sign*m.score||0,fact:whiteFact(m.fact,sign),pv:moveToString(m.move)})),sign,direct);
    for(const l of allLines.slice(0,lines))Object.assign(l,exactContinuation(state,l.move));
    return {...common,source:raw.some(m=>m.tb)||direct?'tablebase':'terminal',stopReason:raw.some(m=>m.tb)||direct?'tablebase':'terminal',exact:true,over:false,
      scoreWhite:allLines[0].scoreWhite,fact:rootOutcome(allLines,sign,direct,true),directFact:direct,lines:allLines.slice(0,lines),allLines,depth:0,nodes:0,
      tbHits:raw.filter(m=>m.tb).length,timeMs:performance.now()-start};
  }
  const native=backend?.prepare(state,opts);
  const s=native||getSearcher(opts,p.reversiblePly);
  // Live analysis only needs exact scores for the requested top K. A
  // narrow-window rejection cannot be used as an exact score for grading.
  // Keep all candidate scores when any direct proof affects ranking.
  const narrow=stream&&run.live===true&&!resolved.size&&!direct&&lines<root.length&&(!native||native.canProbe);
  const cp=stream?run.checkpoint:null;
  if(cp&&Number.isInteger(cp.depth)&&cp.depth>0&&cp.depth<=top&&Number.isFinite(cp.timeMs)&&cp.timeMs>=0&&cp.timeMs<=budget+250&&
     Number.isFinite(cp.nodes)&&cp.nodes>=0&&Array.isArray(cp.order)&&Array.isArray(cp.best)&&cp.narrow===!!narrow){
    const map=new Map(root.map(m=>[key(m.lo,m.hi),m]));
    const order=cp.order.map(k=>map.get(k));
    const saved=cp.best.map(m=>{const legal=map.get(key(m.lo,m.hi));return legal&&Number.isFinite(m.score)&&Array.isArray(m.pv)?{...legal,score:m.score,rawScore:m.rawScore,pv:m.pv,fact:resolved.get(key(m.lo,m.hi))?.fact}:null;});
    if(order.length===root.length&&new Set(order).size===root.length&&order.every(Boolean)&&saved.length>=(narrow?lines:root.length)&&saved.length<=root.length&&saved.every(Boolean)&&new Set(saved.map(m=>key(m.lo,m.hi))).size===saved.length){
      root=order;best=saved;finalDepth=cp.depth;nodes=cp.nodes;tbHits=cp.tbHits||0;spent=Math.min(budget,cp.timeMs);deadline=start+budget-spent;
    }
  }
  let stopReason='depth',checkpoint=cp&&best?cp:null;
  const saveCheckpoint=()=>{if(stream&&best)checkpoint={depth:finalDepth,timeMs:elapsed(),nodes,tbHits,narrow:!!narrow,order:root.map(m=>key(m.lo,m.hi)),
    best:best.map(({lo,hi,score,rawScore,pv})=>({lo,hi,score,rawScore,pv}))};};
  s.progressHook=onProgress?(n)=>report(nodes+n,finalDepth):null;
  // Single-PV uses the engine's native PVS/aspiration search. For move
  // grading, compare all candidates at a completed common depth.
  if(!native&&!stream&&single&&lines===1&&!resolved.size&&!direct&&performance.now()<deadline){
    const r=s.search(p,{depth:top,timeMs:Math.max(1,deadline-performance.now()),onInfo:r=>report(r.nodes,r.depth)});
    nodes=r.nodes||0;tbHits=r.tbHits||0;
    s.progressHook=null;
    const m=root.find(x=>x.lo===r.moveLo&&x.hi===r.moveHi);
    if(r.depth&&m){
      const line={move:m.move,san:moveToString(m.move),scoreWhite:sign*r.score||0,fact:scoreFact(sign*r.score||0),pv:pvText(state,r.pv)};
      return {...common,over:false,scoreWhite:line.scoreWhite,fact:line.fact,lines:[line],allLines:[line],depth:r.depth,nodes,tbHits,timeMs:elapsed(),stopReason:r.depth>=top?'depth':performance.now()>=deadline?'time':'search-outcome'};
    }
  }
  const snapshot=(final=false)=>{
    const ranking=best||root.map(m=>({...m,score:resolved.get(key(m.lo,m.hi))?.score??(native?native.staticRoot(m.move):scoreFallback(p,m)),pv:[m]})).sort((a,b)=>b.score-a.score);
    const allLines=rankRecommendations(ranking.map(r=>({move:r.move,san:moveToString(r.move),scoreWhite:sign*r.score||0,fact:r.fact?whiteFact(r.fact,sign):resolved.has(key(r.lo,r.hi))?whiteFact(resolved.get(key(r.lo,r.hi)).fact,sign):scoreFact(sign*r.score||0),pv:pvText(state,r.pv)})),sign,direct);
    if(final)for(const l of allLines.slice(0,lines)){
      const packed=encode(state,l.move);
      if(resolved.has(key(packed.lo,packed.hi)))Object.assign(l,exactContinuation(state,l.move));
    }
    return {...common,over:false,scoreWhite:allLines[0]?.scoreWhite??0,fact:rootOutcome(allLines,sign,direct),directFact:direct,lines:allLines.slice(0,lines),allLines,depth:finalDepth,nodes,tbHits,timeMs:elapsed(),...(final?{stopReason}:{}),
      ...(checkpoint?{checkpoint}:{})};
  };
  // Only complete common-depth rounds are published. Yield between roots
  // so the worker can receive a newer position and abandon the old one.
  try{
    // A checkpoint retains a complete round; never present an interrupted
    // round as a completed depth, and resume at the next depth.
    report(nodes,finalDepth);
    for(let d=finalDepth+1;d<=top;d++){
      const round=[],exactRound=[];
      for(const m of root){
        const known=resolved.get(key(m.lo,m.hi));
        if(known){const item={...m,score:known.score,fact:known.fact,pv:[m],exact:true};round.push(item);exactRound.push(item);if(known.tb&&d===1)tbHits++;continue;}
        const left=deadline-performance.now();if(left<=0){stopReason='time';break;}
        const cutoff=narrow&&exactRound.length>=lines?exactRound.slice().sort((a,b)=>b.score-a.score)[lines-1]:null;
        s.progressHook=onProgress?(n)=>report(nodes+n,d-1):null;
        const r=native?native.searchRoot(m.move,d,left,cutoff?.rawScore):cutoff?s.searchRootMoveWindow(p,m.lo,m.hi,d,cutoff.score,left):s.searchRootMove(p,m.lo,m.hi,d,left);
        nodes+=r.nodes||0;tbHits+=r.tbHits||0;report(nodes,d-1);
        if(!r.completed||!r.exact&&!cutoff){stopReason=r.stopReason==='time'||performance.now()>=deadline-2?'time':r.stopReason||'interrupted';break;}
        const item={...m,score:r.score,rawScore:r.rawScore,pv:r.pv,exact:r.exact};round.push(item);
        if(r.exact)exactRound.push(item);
        if(stream)yield null;
      }
      if(round.length!==root.length)break;
      round.sort((a,b)=>b.score-a.score||Number(b.exact)-Number(a.exact));
      best=exactRound.sort((a,b)=>b.score-a.score);finalDepth=d;root=round;saveCheckpoint();
      if(stream)yield snapshot();
      if(performance.now()>=deadline){stopReason='time';break;}
    }
    if(finalDepth>=top)stopReason='depth';
    else if(performance.now()>=deadline)stopReason='time';
    // A fallback is labelled static, not a completed search depth.
    return snapshot(true);
  }finally{s.progressHook=null;native?.release();}
}
function fullAnalysis(state,opts,single,onProgress,backend=null){
 const it=analysisSteps(state,opts,single,onProgress,false,backend);let r;
 do{r=it.next();}while(!r.done);return r.value;
}
// One iterative search: no restarting at depth 1 for each preview. The
// time budget stays the user setting; yield to worker messages periodically.
export async function analyzeProgressively(state,opts={},onProgress=null,onPartial=null,cancelled=()=>false,backend=null,run={}){
 const it=analysisSteps(state,opts,false,onProgress,true,backend,run);
 let lastYield=performance.now(),lastPartial=-Infinity,first=true;
 const pause=()=>new Promise(resolve=>setTimeout(resolve,0));
 try{
   while(!cancelled()){
     const r=it.next();if(r.done){if(cancelled())return null;onProgress?.({nodes:r.value.nodes,depth:r.value.depth,percent:100,timeMs:r.value.timeMs});return r.value;}
     const now=performance.now();
     if(r.value&&(first||now-lastPartial>=80)){first=false;lastPartial=now;onPartial?.(r.value);}
     if(now-lastYield>=25||r.value&&lastPartial===now){await pause();lastYield=performance.now();}
   }
   return null;
 }finally{it.return();}
}
export function analyze(state,opts={},_extra=null,onProgress=null,backend=null){
  const result=fullAnalysis(state,opts,true,onProgress,backend);onProgress?.({nodes:result.nodes,depth:result.depth,percent:100,timeMs:result.timeMs});return result;
}
export function gradeFromAnalysis(before,after,result){
  if(before.turn===after.turn||(!result.depth&&!result.exact)||!result.allLines?.length||result.allLines.length!==result.rootCount)return null;
  const actual=result.allLines.find(l=>{const s=makeMove(before,l.move);return s.turn===after.turn&&s.board.every((p,i)=>p===after.board[i]);});
  if(!actual)return null;
  const best=result.allLines[0],sign=before.turn==='w'?1:-1;
  // Only the review's checked capture certificate can establish a combination.
  const combination=false;
  const bestFact=factForLine(best),playedFact=factForLine(actual);
  const g=classifyMove({best:sign*best.scoreWhite,actual:sign*actual.scoreWhite,second:result.allLines[1]?sign*result.allLines[1].scoreWhite:null,count:result.allLines.length,exact:result.exact===true,combination,allKnown:result.allLines.every(l=>l.fact?.verified),bestFact:whiteFact(bestFact,sign),actualFact:whiteFact(playedFact,sign),secondFact:result.allLines[1]?whiteFact(factForLine(result.allLines[1]),sign):null});
  return {...g,turn:before.turn,bestSan:best.san,playedSan:actual.san,playedMove:actual.move,bestMove:best.move,bestPV:best.pv,bestPVEnd:best.pvEnd,playedPV:actual.pv,depth:result.depth,bestWhite:best.scoreWhite,playedWhite:actual.scoreWhite,bestFact,playedFact};
}
export function gradeMove(before,after,opts={},onProgress=null){
  if(before.turn===after.turn)return null;
  const result=fullAnalysis(before,opts,false,onProgress);
  onProgress?.({nodes:result.nodes,depth:result.depth,percent:100});
  return gradeFromAnalysis(before,after,result);
}
// For whole-game review, one completed common-depth root round supplies both
// engine lines and the actual played-move grade, including moves outside MultiPV.
export function reviewPosition(before,after,opts={},onProgress=null,playedMove=null,tacticalContext=null,backend=null){
 const all=fullAnalysis(before,opts,false,onProgress,backend);
 let grade=after?gradeFromAnalysis(before,after,all):null;
 if(grade){
   const actual=all.allLines.find(l=>l.san===grade.playedSan),initialBest=all.allLines[0];
   const actualMove=playedMove||actual.move,actualSan=moveToString(actualMove);
   const sign=before.turn==='w'?1:-1;
   const mode=opts.reviewMode||'quick',critical=['mistake','blunder','miss','great','brilliant','unverified'].includes(grade.type)||Math.abs(grade.bestWhite)>90000||Math.abs(grade.playedWhite)>90000;
   if(critical&&mode!=='quick'){
     const budget=makeReviewBudget(mode,'proof');
     for(const l of new Set([initialBest,actual])){
       const f=proveMove(before,l.move,l.fact,budget);
       l.fact=f;
       if(f?.pv){l.pv=f.pv;l.pvEnd='terminal';}
     }
   }
   all.allLines=rankRecommendations(all.allLines,sign,all.directFact);
   const best=all.allLines[0],limit=normalizeAnalysisOptions(opts).lines;
   // Complete direct tablebase PV even when the move was outside MultiPV.
   for(const l of new Set([best,actual])){
     if(l.fact?.verified&&l.fact.source!=='proof'&&l.pvEnd===undefined){
       Object.assign(l,exactContinuation(before,l.move));
     }
   }
   all.lines=all.allLines.slice(0,limit);
   all.scoreWhite=best.scoreWhite;all.fact=rootOutcome(all.allLines,sign,all.directFact,all.exact);
   grade=gradeFromAnalysis(before,after,all);
   grade.playedPV=actualSan===actual.san?actual.pv:[actualSan,...actual.pv.split(' ').slice(1)].join(' ');
   grade.playedPVEnd=actual.pvEnd;grade.playedSan=actualSan;grade.playedMove=actualMove;
   const facts=all.allLines.map(l=>factForLine(l));
   const allKnown=facts.every(f=>f.verified)&&all.allLines.length===getLegalMoves(before).length;
   if(allKnown){
     const wins=facts.filter(f=>f.wdl*sign===1).length,draws=facts.filter(f=>f.wdl===0).length;
     grade.onlyOutcome=wins===1?'win':!wins&&draws===1?'draw':null;
   }
   const budget=makeReviewBudget(mode);
   grade.playedTactic=captureCertificate(before,actualMove,budget,tacticalContext);
   grade.bestTactic=actualSan===best.san?grade.playedTactic:captureCertificate(before,best.move,budget,tacticalContext);
   const combo=isCombination(grade);
   const classified=classifyMove({best:sign*grade.bestWhite,actual:sign*grade.playedWhite,second:all.allLines[1]?sign*all.allLines[1].scoreWhite:null,count:all.allLines.length,exact:all.exact===true,allKnown,combination:!!combo,bestFact:whiteFact(grade.bestFact,sign),actualFact:whiteFact(grade.playedFact,sign),secondFact:all.allLines[1]?whiteFact(factForLine(all.allLines[1]),sign):null});
   grade={...grade,...classified};
 }
 const {allLines,...result}=all;
 // Compact facts from every root move permit later reconciliation without
 // persisting every heuristic principal variation.
 result.evidence=allLines.filter(l=>l.fact?.verified).map(l=>({san:l.san,move:l.move,scoreWhite:l.scoreWhite,fact:l.fact,...(l.pvEnd==='terminal'||l.pvEnd==='draw-limit'?{pv:l.pv,pvEnd:l.pvEnd}:{})}));
 onProgress?.({nodes:result.nodes,depth:result.depth,percent:100});
 return {result,grade,reviewRevision:18};
}
