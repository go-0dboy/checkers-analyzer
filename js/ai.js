/** Analyzer adapter for pinned russian_draughts_engine v0.4.2. */
import rd from './vendor/rd-engine.js';
import { getLegalMoves, makeMove, moveToString, toPosition, fromPosition, encode, getGameStatus } from './rules.js';
import {specialDraw,admissibleTablebase,adjudicationKey} from './adjudication.js';
import { verifiedTablebase, tablebaseRevision } from './verified-tablebase.js';
import { classifyMove, stabilizeGrade } from './move-quality.js';
import { normalizeAnalysisOptions } from './analysis-options.js';
import {bookEligible,trustedBookChoice,checkedBookChoice} from './engine-book.js';
import {detectCombinations} from './combination.js';
import {scoreFact,exactFact,whiteFact,factForLine,makeReviewBudget,captureCertificate,proveMove,rankRecommendations,rootOutcome,isCombination} from './review-facts.js';
export { toPosition, fromPosition, encode };
const defaultEvaluator=rd.createDefaultEvaluator();
import rdgModel from './models/rdg-eval.js';
const rdgEvaluator=rd.createStrategicEvaluator(rdgModel);
const chooseEvaluator=opts=>opts.evalModel==='rdg'?rdgEvaluator:defaultEvaluator;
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
    out.push(moveToString(m));s=makeMove(s,m);if(specialDraw(s))break;
  }
  return out.join(' ');
}
export function evaluate(state,options={}){const p=toPosition(state);return (state.turn==='w'?1:-1)*chooseEvaluator(normalizeAnalysisOptions(options))(p);}
function getSearcher(opts,clock){
  const k=opts.hashMb+':'+tablebaseRevision()+':'+opts.evalModel;
  if(k!==searchKey){searcher=new rd.Searcher(opts.hashMb,chooseEvaluator(opts),{tablebase:verifiedTablebase});searchKey=k;}
  else if(lastClock!==clock)searcher.clear(true);
  lastClock=clock;
  return searcher;
}
// Score a child directly, without creating a searcher or touching its TT.
function exactChild(p,m,state){
  p.doMove64(m.lo,m.hi);
  try {
    const list=new rd.MoveList();rd.generateAllMoves(p,p.sideToMove,list);
    if(!list.count)return {score:99999,tb:false,fact:exactFact(1,'terminal',1)};
    if(p.reversiblePly>=8&&p.isRepetition(3))return {score:0,tb:false,fact:exactFact(0,'repetition')};
    const child=rd.popcount(p.allPieces())<=4?makeMove(state,m.move):null;
    const special=child&&specialDraw(child);
    if(special)return {score:0,tb:false,fact:exactFact(0,special.source)};
    if(p.reversiblePly>=30)return {score:0,tb:false,fact:exactFact(0,'clock')};
    const raw=verifiedTablebase.probeScore(p,1),tb=child?admissibleTablebase(child,raw):raw;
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
    if(specialDraw(next)||pos.reversiblePly>=30||pos.reversiblePly>=8&&pos.isRepetition(3)){end='draw-limit';break;}
    if(rd.popcount(pos.allPieces())>4)break;
    const k=next.turn+':'+next.board.join(',')+':'+pos.reversiblePly+':'+adjudicationKey(next);
    if(seen.has(k))break;seen.add(k);
    const current=admissibleTablebase(next,verifiedTablebase.probeScore(pos));
    const ranked=candidates.map(m=>({...m,known:exactChild(pos,m,next)}));
    const allKnown=ranked.every(m=>m.known);
    const safe=ranked.filter(m=>m.known&&(allKnown||current&&outcome(m.known.score)===current.wdl));
    if(!safe.length)break;
    safe.sort((a,b)=>b.known.score-a.known.score);
    const best=safe[0].move;moves.push(moveToString(best));next=makeMove(next,best);
  }
  return {pv:moves.join(' '),pvEnd:end};
}
function scoreFallback(p,m,evaluator,state){
  const exact=exactChild(p,m,state);
  if(exact)return exact.score;
  p.doMove64(m.lo,m.hi);
  try {return -evaluator(p);}
  finally{p.undoMove();}
}
function* analysisSteps(state,options={},single=false,onProgress=null,stream=false,singlePartial=null){
  const opts=normalizeAnalysisOptions(options),{depth:top,timeMs:budget,lines}=opts;
  const start=performance.now(),deadline=start+budget;
  let lastProgress=0,lastPercent=0;
  const report=(n,d,done=false)=>{
    if(!onProgress)return;
    const now=performance.now(),pct=done?100:Math.min(99,Math.max(lastPercent,Math.floor(Math.max((now-start)/budget,d/top)*100)));
    if(done||now-lastProgress>=80||pct>lastPercent+9){lastProgress=now;lastPercent=pct;onProgress({nodes:n,depth:d,percent:pct});}
  };
  const p=toPosition(state),sign=state.turn==='w'?1:-1;
  const evaluator=chooseEvaluator(opts);
  const common={turn:state.turn,engine:'Russian Draughts JS 0.4.2',evaluator:opts.evalModel==='rdg'?'rdg-hce-experimental':'strategic',hashMb:opts.hashMb};
  let root=legalPairs(state),best=null,finalDepth=0,nodes=0,tbHits=0;const completedRounds=[];
  common.rootCount=root.length;
  if(!root.length)return {...common,over:true,winner:state.turn==='w'?'b':'w',exact:true,source:'terminal',scoreWhite:-sign*100000,fact:exactFact(-sign,'terminal',0),lines:[],allLines:[],depth:0,nodes:0,tbHits:0,timeMs:0};
  const drawSource=p.reversiblePly>=8&&p.isRepetition(3)?'repetition':specialDraw(state)?.source||(p.reversiblePly>=30?'clock':null);
  if(drawSource)return {...common,over:true,winner:null,exact:true,source:'terminal',scoreWhite:0,fact:exactFact(0,drawSource),lines:[],allLines:[],depth:0,nodes:0,tbHits:0,timeMs:0};
  const base=admissibleTablebase(state,verifiedTablebase.probeScore(p));
  const direct=base?whiteFact(exactFact(base.wdl,'tablebase',base.dtm),sign):null;
  const resolved=new Map();
  // Terminal and clock outcomes can occur with ANY number of figures.
  // The base lookup itself safely rejects positions outside coverage.
  for(const m of root){
    const exact=exactChild(p,m,state);
    if(exact)resolved.set(key(m.lo,m.hi),exact);
  }
  if(resolved.size===root.length){
    const raw=root.map(m=>({...m,...resolved.get(key(m.lo,m.hi))}));
    const allLines=rankRecommendations(raw.map(m=>({move:m.move,san:moveToString(m.move),scoreWhite:sign*m.score||0,fact:whiteFact(m.fact,sign),pv:moveToString(m.move)})),sign,direct);
    for(const l of allLines.slice(0,lines))Object.assign(l,exactContinuation(state,l.move));
    return {...common,source:raw.some(m=>m.tb)||direct?'tablebase':'terminal',exact:true,over:false,
      scoreWhite:allLines[0].scoreWhite,fact:rootOutcome(allLines,sign,direct,true),directFact:direct,lines:allLines.slice(0,lines),allLines,depth:0,nodes:0,
      tbHits:raw.filter(m=>m.tb).length,timeMs:performance.now()-start};
  }
  let seed=null,priorNodes=0,priorHits=0,priorTime=0;
  const resume=options.resumeAnalysis;
  if(resume?.depth>0&&resume.evaluator===common.evaluator&&resume.allLines?.length===root.length&&resume.rootCount===root.length){
    const bySan=new Map(resume.allLines.map((l,i)=>[l.san,i]));
    if(root.every(m=>bySan.has(moveToString(m.move)))){
      seed=resume;finalDepth=resume.depth;priorNodes=resume.nodes||0;priorHits=resume.tbHits||0;priorTime=resume.timeMs||0;
      root.sort((a,b)=>bySan.get(moveToString(a.move))-bySan.get(moveToString(b.move)));
      completedRounds.push(...(resume.completedRounds||[]).slice(-3));
    }
  }
  const s=getSearcher(opts,p.reversiblePly);
  s.progressHook=onProgress?(n)=>report(nodes+n,finalDepth):null;
  // Single-PV uses the engine's native PVS/aspiration search. For move
  // grading and MultiPV, compare all candidates at a completed common depth.
  if(single&&lines===1&&!resolved.size&&!direct&&performance.now()<deadline){
    const resultFor=r=>{
      const m=root.find(x=>x.lo===r.moveLo&&x.hi===r.moveHi);if(!r.depth||!m)return null;
      const line={move:m.move,san:moveToString(m.move),scoreWhite:sign*r.score||0,fact:scoreFact(sign*r.score||0),pv:pvText(state,r.pv)};
      return {...common,over:false,scoreWhite:line.scoreWhite,fact:line.fact,lines:[line],allLines:[line],depth:r.depth,nodes:r.nodes||0,tbHits:r.tbHits||0,timeMs:performance.now()-start};
    };
    let r;
    try{r=s.search(p,{depth:top,timeMs:Math.max(1,deadline-performance.now()),onInfo:r=>{
      report(r.nodes,r.depth);finalDepth=r.depth;
      const snapshot=resultFor(r);if(snapshot)singlePartial?.(snapshot);
    }});}finally{s.progressHook=null;}
    nodes=Math.max(r.nodes||0,s.nodes||0);tbHits=Math.max(r.tbHits||0,s.tbHits||0);
    const result=resultFor({...r,nodes,tbHits});if(result)return result;
  }
  const snapshot=(final=false)=>{
    if(seed&&!best)return {...seed,turn:state.turn,hashMb:opts.hashMb,lines:seed.allLines.slice(0,lines),nodes:priorNodes+nodes,tbHits:priorHits+tbHits,timeMs:priorTime+performance.now()-start};
    const ranking=best||root.map(m=>({...m,score:scoreFallback(p,m,evaluator,state),pv:[m]})).sort((a,b)=>b.score-a.score);
    const allLines=rankRecommendations(ranking.map(r=>({move:r.move,san:moveToString(r.move),scoreWhite:sign*r.score||0,fact:r.fact?whiteFact(r.fact,sign):resolved.has(key(r.lo,r.hi))?whiteFact(resolved.get(key(r.lo,r.hi)).fact,sign):scoreFact(sign*r.score||0),pv:pvText(state,r.pv)})),sign,direct);
    if(final)for(const l of allLines.slice(0,lines)){
      const packed=encode(state,l.move);
      if(resolved.has(key(packed.lo,packed.hi)))Object.assign(l,exactContinuation(state,l.move));
    }
    return {...common,over:false,scoreWhite:allLines[0]?.scoreWhite??0,completedRounds:completedRounds.slice(),fact:rootOutcome(allLines,sign,direct),directFact:direct,lines:allLines.slice(0,lines),allLines,depth:finalDepth,nodes:priorNodes+nodes,tbHits:priorHits+tbHits,timeMs:priorTime+performance.now()-start};
  };
  // Only complete full-window rounds are published. Yield between roots
  // so the worker can receive a newer position and abandon the old one.
  try{
    for(let d=(seed?seed.depth+1:1);d<=top;d++){
      const round=[];
      for(const m of root){
        const known=resolved.get(key(m.lo,m.hi));
        if(known){round.push({...m,score:known.score,fact:known.fact,pv:[m]});if(known.tb&&d===1)tbHits++;continue;}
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
      completedRounds.push({depth:d,scores:round.map(x=>({san:moveToString(x.move),score:x.score}))});
      if(completedRounds.length>3)completedRounds.shift();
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
export async function analyzeProgressively(state,opts={},onProgress=null,onPartial=null,cancelled=()=>false,single=false){
 let lastYield=performance.now(),lastPartial=-Infinity,first=true;
 const it=analysisSteps(state,opts,single,onProgress,true,r=>{const now=performance.now();if(!cancelled()&&(first||now-lastPartial>=80)){first=false;lastPartial=now;onPartial?.(r);}});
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
export function analyzeBot(state,options={},onProgress=null,book=null,random=Math.random){
 const opts=normalizeAnalysisOptions(options),start=performance.now(),p=toPosition(state),sign=state.turn==='w'?1:-1,root=legalPairs(state);
 if(root.length&&rd.popcount(p.allPieces())<=4&&!getGameStatus(state).over){
  const direct=admissibleTablebase(state,verifiedTablebase.probeScore(p));
  const known=[];
  for(const m of root){const x=exactChild(p,m,state);if(x)known.push({...m,...x});}
  const list=rankRecommendations(known.map(m=>({move:m.move,san:moveToString(m.move),scoreWhite:sign*m.score||0,fact:whiteFact(m.fact,sign),pv:moveToString(m.move)})),sign,direct?whiteFact(exactFact(direct.wdl,'tablebase',direct.dtm),sign):null);
  // WDL-preserving draw; DTM-optimal decisive move if root distance is known.
  // If root WDL is inadmissible, an independently certified win is still safe.
  const picked=direct?list.find(l=>l.fact.wdl===direct.wdl*sign&&(!direct.wdl||l.fact.plies===direct.dtm)):list.find(l=>l.fact.wdl===sign);
  if(picked){
   const fact=direct?whiteFact(exactFact(direct.wdl,'tablebase',direct.dtm),sign):{...picked.fact,shortest:false};
   const result={turn:state.turn,engine:'Russian Draughts JS 0.4.2',evaluator:opts.evalModel==='rdg'?'rdg-hce-experimental':'strategic',hashMb:opts.hashMb,rootCount:root.length,source:'tablebase',botTablebase:true,exact:known.length===root.length,over:false,scoreWhite:picked.scoreWhite,fact,directFact:direct?fact:null,lines:[picked],allLines:list,depth:0,nodes:0,tbHits:known.filter(x=>x.tb).length,timeMs:performance.now()-start};
   onProgress?.({nodes:0,depth:0,percent:100});return result;
  }
 }
 if(book&&options.openingBook!==false&&bookEligible(state)&&root.length>1&&!getGameStatus(state).over){
   const rows=book.lookup(state);
   if(rows.length){
     const value=(picked,guard=null)=>{
       const line=guard?.allLines.find(l=>l.san===picked.san)||{move:picked.move,san:picked.san,pv:picked.san,scoreWhite:null,fact:{wdl:null,source:'book',verified:false,plies:null}};
       const result={...guard,turn:state.turn,engine:'Russian Draughts JS 0.4.2',source:'book',botBook:true,bookGuarded:!!guard,bookStats:{games:picked.games,wins:picked.wins,draws:picked.draws,losses:picked.losses},exact:false,over:false,scoreWhite:line.scoreWhite,fact:line.fact,lines:[line],allLines:guard?.allLines||[line],rootCount:root.length,depth:guard?.depth||0,nodes:guard?.nodes||0,tbHits:guard?.tbHits||0,timeMs:performance.now()-start};
       onProgress?.({nodes:result.nodes,depth:result.depth,percent:100});return result;
     };
     const trusted=trustedBookChoice(state,rows,random);if(trusted)return value(trusted);
     if(opts.depth>=5&&opts.timeMs>=80){
       const guard=fullAnalysis(state,{...opts,depth:Math.min(8,opts.depth),timeMs:Math.min(180,opts.timeMs)},false,null);
       const picked=checkedBookChoice(state,rows,guard,random);if(picked)return value(picked,guard);
       const remaining=Math.floor(opts.timeMs-(performance.now()-start));
       if((guard.depth||guard.exact)&&remaining<25){onProgress?.({nodes:guard.nodes,depth:guard.depth,percent:100});return guard;}
       if(remaining>0){const searched=analyze(state,{...opts,timeMs:remaining},null,onProgress);return {...searched,nodes:searched.nodes+guard.nodes,timeMs:performance.now()-start};}
       onProgress?.({nodes:guard.nodes,depth:guard.depth,percent:100});return guard;
     }
   }
 }
 return analyze(state,opts,null,onProgress);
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
  const rounds=(result.completedRounds||[]).map(r=>{const played=r.scores.find(x=>x.san===actual.san),best=r.scores[0],second=r.scores[1];return {depth:r.depth,numeric:!!played&&!!best&&Math.abs(played.score)<=90000&&Math.abs(best.score)<=90000,loss:played?Math.max(0,best.score-played.score):Infinity,gap:second?best.score-second.score:0};});
  return stabilizeGrade({...g,turn:before.turn,bestSan:best.san,playedSan:actual.san,playedMove:actual.move,bestMove:best.move,bestPV:best.pv,bestPVEnd:best.pvEnd,playedPV:actual.pv,depth:result.depth,bestWhite:best.scoreWhite,playedWhite:actual.scoreWhite,bestFact,playedFact},{rounds,model:result.evaluator});
}
export function gradeMove(before,after,opts={},onProgress=null){
  if(before.turn===after.turn)return null;
  const result=fullAnalysis(before,opts,false,onProgress);
  onProgress?.({nodes:result.nodes,depth:result.depth,percent:100});
  return gradeFromAnalysis(before,after,result);
}
// For whole-game review, one completed common-depth root round supplies both
// engine lines and the actual played-move grade, including moves outside MultiPV.
export function reviewPosition(before,after,opts={},onProgress=null,playedMove=null,tacticalContext=null){
 const raw=opts.reuseAnalysis||fullAnalysis(before,opts,false,onProgress);
 // Proof/tactical annotation is specific to the actual recorded route, not
 // part of the reusable numerical position record.
 const all=typeof structuredClone==='function'?structuredClone(raw):JSON.parse(JSON.stringify(raw));
 all.lines=all.allLines?.slice(0,normalizeAnalysisOptions(opts).lines)||all.lines;
 let grade=after?gradeFromAnalysis(before,after,all):null;
 if(grade){
   const actual=all.allLines.find(l=>l.san===grade.playedSan),initialBest=all.allLines[0];
   const actualMove=playedMove||actual.move,actualSan=moveToString(actualMove);
   const sign=before.turn==='w'?1:-1;
   const mode=opts.reviewMode||'quick',critical=grade.needsVerification||['mistake','blunder','miss','great','brilliant','unverified'].includes(grade.type)||Math.abs(grade.bestWhite)>90000||Math.abs(grade.playedWhite)>90000;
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
   all.scoreWhite=best.scoreWhite;all.fact=rootOutcome(all.allLines,sign,all.directFact,all.allLines.length===all.rootCount);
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
   grade.combo43=detectCombinations(before,all,actualSan,tacticalContext?.comboBefore||{},mode);
   const combo=isCombination(grade);
   const classified=classifyMove({best:sign*grade.bestWhite,actual:sign*grade.playedWhite,second:all.allLines[1]?sign*all.allLines[1].scoreWhite:null,count:all.allLines.length,exact:all.exact===true,allKnown,combination:!!combo,bestFact:whiteFact(grade.bestFact,sign),actualFact:whiteFact(grade.playedFact,sign),secondFact:all.allLines[1]?whiteFact(factForLine(all.allLines[1]),sign):null});
   let reference=null;
   if(all.evaluator==='rdg-hce-experimental'&&['mistake','blunder','miss'].includes(classified.type)&&!classified.decisive&&
      !(grade.bestFact?.verified&&grade.playedFact?.verified)){
     const target=Math.max(1,Math.min(12,all.depth-2)),budget=Math.min(mode==='quick'?250:mode==='detail'?800:1400,Math.max(100,(opts.gradingTimeMs||opts.timeMs||1000)*.25));
     const stop=performance.now()+budget,position=toPosition(before),ref=new rd.Searcher(4,defaultEvaluator,{tablebase:verifiedTablebase,profile:'fixed'});
     const check=m=>{const e=encode(before,m);ref.clear(true);return ref.searchRootMove(position,e.lo,e.hi,target,Math.max(1,stop-performance.now()));};
     const a=check(best.move),b=performance.now()<stop?check(actualMove):null;
     if(a.completed&&a.exact&&b?.completed&&b.exact)reference={completed:true,depth:target,loss:Math.max(0,a.score-b.score)};
     else reference={completed:false,depth:target};
   }
   grade=stabilizeGrade({...grade,...classified,rawType:classified.type},{rounds:grade.stability?.rounds,model:all.evaluator,reference});
 }
 const {allLines,completedRounds,...result}=all;
 // Compact facts from every root move permit later reconciliation without
 // persisting every heuristic principal variation.
 result.evidence=allLines.filter(l=>l.fact?.verified).map(l=>({san:l.san,move:l.move,scoreWhite:l.scoreWhite,fact:l.fact,...(l.pvEnd==='terminal'||l.pvEnd==='draw-limit'?{pv:l.pv,pvEnd:l.pvEnd}:{})}));
 onProgress?.({nodes:result.nodes,depth:result.depth,percent:100});
 return {result,grade,raw,reviewRevision:22};
}
