/** Analyzer adapter for pinned russian_draughts_engine v0.4.1. */
import rd from './vendor/rd-engine.js';
import { nameToIdx, getLegalMoves, makeMove, moveToString, getGameStatus } from './engine.js';
import { evaluate as legacyEvaluate, setLegacyWeights, WEIGHT_DEFAULTS, phiWhite, getWeights } from './legacy-eval.js';
import { verifiedTablebase } from './verified-tablebase.js';
export { WEIGHT_DEFAULTS, phiWhite, getWeights };
export function normalizeWeights(w){
  if(w!==null&&w!==undefined&&(typeof w!=='object'||Array.isArray(w)))throw new TypeError('Неверный формат весов');
  const clean={};
  if(w)for(const k of Object.keys(WEIGHT_DEFAULTS)){
    if(w[k]===undefined)continue;
    if(!Number.isFinite(w[k])||Math.abs(w[k])>10000)throw new TypeError('Недопустимый вес '+k);
    clean[k]=w[k];
  }
  return clean;
}
const squares=rd.SQUARE_NAMES.map(nameToIdx);
const reverse=new Int8Array(64).fill(-1);
squares.forEach((sq,i)=>reverse[sq]=i);
const pieces=[null,'w','W','b','B'];
let evaluator=rd.createDefaultEvaluator(),searcher=null,custom=false;
export function setWeights(w){
  const clean=normalizeWeights(w);
  custom=Boolean(w&&Object.keys(clean).length);
  setLegacyWeights(custom?clean:null);
  evaluator=custom?(p)=>Math.round(legacyEvaluate(fromPosition(p))*(p.sideToMove===rd.WHITE?1:-1)):rd.createDefaultEvaluator();
  searcher=null;
}
export function toPosition(state){
  const p=new rd.Position();p.clear();
  if(state.board.length!==64||!['w','b'].includes(state.turn))throw new Error('Некорректная позиция');
  let counts=[0,0];
  for(let i=0;i<64;i++)if(state.board[i]){
    const piece=pieces.indexOf(state.board[i]),sq=reverse[i];
    if(sq<0||piece<1)throw new Error('Некорректная фигура');
    const color=piece<=2?0:1;if(++counts[color]>16)throw new Error('Слишком много фигур одного цвета');
    p.setPiece(sq,piece);
  }
  p.setSideToMove(state.turn==='w'?rd.WHITE:rd.BLACK);return p;
}
export function fromPosition(p){
  const board=new Array(64).fill(null);
  for(let i=0;i<32;i++)board[squares[i]]=pieces[p.getPiece(i)];
  return {board,turn:p.sideToMove===rd.WHITE?'w':'b',plies:0};
}
export function encode(state,move){
  return rd.encodeMove64(reverse[move.from],reverse[move.to],move.isCapture,
    move.king&&state.board[move.from]===state.board[move.from].toLowerCase(),
    move.captures.length,move.captures.map(s=>reverse[s]));
}
const key=(lo,hi)=>lo+':'+hi;
export function legalMoveMap(state){
  const map=new Map();
  for(const m of getLegalMoves(state)){const {lo,hi}=encode(state,m);const k=key(lo,hi);if(!map.has(k))map.set(k,m);}
  return map;
}
function legalPairs(state,p){
  const ui=legalMoveMap(state),list=new rd.MoveList();rd.generateAllMoves(p,p.sideToMove,list);
  const pairs=[],seen=new Set();
  for(let i=0;i<list.count;i++){const lo=list.lo[i],hi=list.hi[i],k=key(lo,hi);
    if(seen.has(k))continue;seen.add(k);
    const move=ui.get(k);if(!move)throw new Error('Несовместимый ход движка: '+k);
    pairs.push({lo,hi,move});
  }
  if(ui.size!==seen.size)throw new Error('Расхождение генераторов ходов');
  return pairs;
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
function getSearcher(){return searcher??=new rd.Searcher(8,evaluator,{tablebase:verifiedTablebase});}
function scoreFallback(p,m){
  p.doMove64(m.lo,m.hi);
  try {
    const list=new rd.MoveList();rd.generateAllMoves(p,p.sideToMove,list);
    if(!list.count)return 99999;
    const tb=verifiedTablebase.probeScore(p,1);
    return tb?-tb.score:-evaluator(p);
  }finally{p.undoMove();}
}
function fullAnalysis(state,{depth,maxDepth,timeMs=1200,lines=8}={}){
  const start=performance.now(),budget=Math.max(1,Number(timeMs)||1200),deadline=start+budget;
  const p=toPosition(state),st=getGameStatus(state),sign=state.turn==='w'?1:-1;
  const common={engine:'Russian Draughts JS 0.4.1',evaluator:custom?'legacy-weights':'strategic'};
  if(st.over)return {...common,over:true,winner:st.winner,scoreWhite:st.winner===null?0:st.winner==='w'?100000:-100000,lines:[],allLines:[],depth:0,nodes:0};
  let root=legalPairs(state,p),best=null,finalDepth=0,nodes=0;
  const s=getSearcher(),top=Math.max(1,Math.min(32,Math.trunc(maxDepth??depth??6)||6));
  // Every root move gets a full-window score at the same completed depth.
  // Never publish a mixture of bounds/depths after a timeout.
  for(let d=1;d<=top;d++){
    const round=[];
    for(const m of root){
      const left=deadline-performance.now();if(left<=0)break;
      const r=s.searchRootMove(p,m.lo,m.hi,d,left);
      nodes+=r.nodes||0;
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
  const cap=Math.max(1,Math.trunc(lines)||8);
  const allLines=best.map((r,i)=>({move:r.move,san:moveToString(r.move),scoreWhite:sign*r.score||0,pv:i<cap?pvText(state,r.pv):''}));
  return {...common,over:false,scoreWhite:allLines[0]?.scoreWhite??0,lines:allLines.slice(0,Math.max(1,Math.trunc(lines)||8)),allLines,depth:finalDepth,nodes,timeMs:performance.now()-start};
}
export function analyze(state,opts={},_extra=null){
  const {allLines,...result}=fullAnalysis(state,opts);return result;
}
export function gradeMove(before,after,opts={}){
  if(before.turn===after.turn)return null;
  const result=fullAnalysis(before,opts);
  if(!result.depth||!result.allLines.length)return null;
  const actual=result.allLines.find(l=>{const s=makeMove(before,l.move);return s.turn===after.turn&&s.board.every((p,i)=>p===after.board[i]);});
  if(!actual)return null;
  const best=result.allLines[0],sign=before.turn==='w'?1:-1;
  let loss=Math.max(0,Math.round(sign*(best.scoreWhite-actual.scoreWhite)));
  if(Math.abs(best.scoreWhite)>90000||Math.abs(actual.scoreWhite)>90000){
    const outcome=x=>x*sign>90000?1:x*sign<-90000?-1:0;
    loss=outcome(best.scoreWhite)>outcome(actual.scoreWhite)?400:0;
  }
  const [label,cls]=loss<=15?['сильный ход','good']:loss<=40?['нормальный ход','ok']:loss<=90?['слабый ход','bad']:['зевок','blunder'];
  return {loss,label,cls,bestSan:best.san,depth:result.depth};
}
