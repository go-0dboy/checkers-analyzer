import {getLegalMoves,makeMove,moveToString,getGameStatus,stateToFEN} from './rules.js';
const other=c=>c==='w'?'b':'w';
const pieces=(s,c)=>s.board.reduce((n,p)=>n+(p===c||p===c.toUpperCase()?1:0),0);
const kings=(s,c)=>s.board.reduce((n,p)=>n+(p===c.toUpperCase()?1:0),0);
const balance=(s,c)=>pieces(s,c)-pieces(s,other(c));
const kingBalance=(s,c)=>kings(s,c)-kings(s,other(c));
// Prefix only: does not depend on the next recorded move. Thus the same
// context applies to unplayed alternatives, without consuming their future.
export function episodeBefore(nodes,i){
 const s=nodes[i]?.state;if(!s||i<1)return {continuation:false,offset:0,kingOffset:0,start:i};
 const prevStart=x=>{let a=x;while(a>0&&nodes[a].move?.isCapture)a--;return a<x&&a>0?a-1:a};
 const side=s.turn;let start=prevStart(i);
 if(start<i&&nodes[start].state.turn===side&&balance(s,side)<balance(nodes[start].state,side)){
  while(start>0){const p=prevStart(start);if(p===start||nodes[p].state.turn!==side||balance(nodes[start].state,side)>=balance(nodes[p].state,side))break;start=p;}
 }
 const offset=balance(s,side)-balance(nodes[start].state,side);
 const kingOffset=kingBalance(s,side)-kingBalance(nodes[start].state,side);
 return {start,offset,kingOffset,continuation:start<i&&nodes[start].state.turn===side&&offset<0};
}
export function createBudget(mode='quick'){
 const c={quick:[650,8,2],detail:[1800,25,2],deep:[3500,65,2]}[mode]||[650,8,0];
 return {nodes:0,cap:c[0],deadline:performance.now()+c[1],bridges:c[2],horizon:14,unknown:false};
}
const bad=reason=>({ok:false,reason});
export function prepareCombination(s,ctx){
 const ms=getLegalMoves(s);
 if(ms.length<2||ms[0]?.isCapture)return {moves:ms,candidates:[],reason:'forced'};
 if(ctx?.continuation)return {moves:ms,candidates:[],reason:'continuation'};
 const offers=[],safe=[];
 for(const m of ms){
  const next=makeMove(s,m),replies=getLegalMoves(next);
  if(replies[0]?.isCapture)offers.push({m,next,replies});else if(replies.length)safe.push(moveToString(m));
 }
 return safe.length?{moves:ms,candidates:offers,safe}:{moves:ms,candidates:[],reason:'no-quiet-alternative'};
}
// Full AND/OR material certificate, including all legal enemy capture routes.
// Our quiet bridges must themselves force a capture, only before recovery.
// No guessed quiet opponent reply; a budget exit is unknown, not a proof.
export function certify(s,offer,budget,ctx={}){
 if(ctx.continuation)return bad('continuation');
 if(!offer?.replies?.[0]?.isCapture)return bad('not-offer');
 const side=s.turn,opp=other(side),base=balance(s,side),kb=kingBalance(s,side),own=pieces(s,side),enemy=pieces(s,opp);
 const payoff=x=>({gain:balance(x,side)-base,kingGain:kingBalance(x,side)-kb,lost:own-pieces(x,side),taken:enemy-pieces(x,opp)});
 const success=p=>p.lost>0&&p.taken>0&&p.gain>=0&&p.kingGain>=0&&(p.gain>0||p.kingGain>0);
 const value=x=>x.terminal?1000000:x.gain*100+x.kingGain*110;
 function step(pos,d,bridges,shot){
  if(++budget.nodes>budget.cap||performance.now()>budget.deadline||d>budget.horizon){budget.unknown=true;return null;}
  const moves=getLegalMoves(pos),p=payoff(pos);
  if(!moves.length)return pos.turn!==side&&p.lost>0?{...p,minGain:p.gain,minKingGain:p.kingGain,pv:[],leaves:1,bridges:0,shot,terminal:true}:null;
  if(getGameStatus(pos).over)return null;
  if(!moves[0].isCapture){
   if(success(p))return {...p,minGain:p.gain,minKingGain:p.kingGain,pv:[],leaves:1,bridges:0,shot,terminal:false};
   if(pos.turn!==side||!bridges||p.gain>=0)return null;
   let best=null;
   for(const m of moves){
    const n=makeMove(pos,m);if(!getLegalMoves(n)[0]?.isCapture)continue;
    const r=step(n,d+1,bridges-1,shot);
    if(r&&(!best||value(r)>value(best)))best={...r,bridges:r.bridges+1,pv:[moveToString(m),...r.pv]};
    if(budget.unknown&&budget.nodes>budget.cap)break;
   }
   return best;
  }
  const ours=pos.turn===side;
  let best=null,minGain=Infinity,minKingGain=Infinity,leaves=0,maxBridge=0,minShot=Infinity,allTerminal=true;
  for(const m of moves){
   const r=step(makeMove(pos,m),d+1,bridges,ours?Math.max(shot,m.captures.length):shot);
   if(!r){if(!ours)return null;continue;}
   minGain=Math.min(minGain,r.minGain);minKingGain=Math.min(minKingGain,r.minKingGain);leaves+=r.leaves;maxBridge=Math.max(maxBridge,r.bridges);minShot=Math.min(minShot,r.shot);allTerminal&&=r.terminal;
   if(!best||(ours?value(r)>value(best):value(r)<value(best)))best={...r,pv:[moveToString(m),...r.pv]};
  }
  if(!best)return null;
  return ours?best:{...best,minGain,minKingGain,leaves,bridges:maxBridge,shot:minShot,terminal:allTerminal};
 }
 const r=step(offer.next,1,budget.bridges,0);
 if(!r)return bad(budget.unknown?'budget':'defence-or-no-payoff');
 if(r.shot<2&&!r.terminal)return bad('no-multiple-shot');
 if(!r.terminal&&ctx.offset<0&&ctx.offset+r.minGain<=0&&(ctx.kingOffset||0)+r.minKingGain<=0)return bad('restoration');
 return {ok:true,...r,pv:[moveToString(offer.m),...r.pv].join(' '),replies:offer.replies.length,nodes:budget.nodes};
}
export function classifyCertificate(s,m,ctx,budget){
 const p=prepareCombination(s,ctx);
 if(p.reason)return bad(p.reason);
 const a=p.candidates.find(x=>moveToString(x.m)===moveToString(m));
 return certify(s,a,budget,ctx);
}
// Root scores are relative to the side to move; only completed common-depth
// rounds compare candidates. Exact WDL may establish relative improvement.
const factValue=(f,sign)=>f?.verified?f.wdl*sign:null;
function nearBest(line,root,sign){
 const a=factValue(line.fact,sign),b=factValue(root.allLines[0]?.fact,sign);
 if(a===-1)return false;
 if(a!==null&&b!==null)return a>=b;
 const rounds=(root.completedRounds||[]).slice(-2);
 if(rounds.length<2||rounds[0].depth<6)return false;
 return rounds.every(r=>{const x=r.scores.find(x=>x.san===line.san),y=r.scores[0];return x&&y&&x.score>=-90000&&y.score-x.score<=25;});
}
function improves(line,played,root,sign){
 const a=factValue(line.fact,sign),b=factValue(played.fact,sign);
 if(a!==null&&b!==null)return a>b;
 const rounds=(root.completedRounds||[]).slice(-2);
 return rounds.length===2&&rounds[0].depth>=6&&rounds.every(r=>{const x=r.scores.find(x=>x.san===line.san),y=r.scores.find(x=>x.san===played.san);
 // Never infer a proven win/draw/loss from numeric bands.
 return x&&y&&x.score-y.score>=90;});
}
// Inspect every promising alternative offered by the root search, subject
// to the one shared wall/node budget. The selected result is not substituted
// for the engine's principal recommendation.
export function detectCombinations(s,root,playedSan,ctx,mode='quick'){
 const prep=prepareCombination(s,ctx),sign=s.turn==='w'?1:-1;
 const budget=createBudget(mode); // includes only certificate expansion
 const fail=bad(prep.reason||'not-offer'),bySan=new Map(prep.candidates.map(x=>[moveToString(x.m),x]));
 const played=root.allLines?.find(l=>l.san===playedSan),best=root.allLines?.[0];
 if(!played||!best||prep.reason)return {played:fail,best:fail,missed:null,nodes:0};
 const cache=new Map();
 const check=l=>{
  if(!cache.has(l.san)){
   if(!nearBest(l,root,sign))cache.set(l.san,bad('search-unconfirmed'));
   else cache.set(l.san,{...certify(s,bySan.get(l.san),budget,ctx),san:l.san});
  }return cache.get(l.san);
 };
 const a=check(played),b=check(best);let missed=null;
 if(!a.ok){
  for(const l of root.allLines){
   if(l.san===playedSan||!bySan.has(l.san)||!improves(l,played,root,sign)||!nearBest(l,root,sign))continue;
   const cert=check(l);if(cert.ok){missed={san:l.san,move:l.move,scoreWhite:l.scoreWhite,fact:l.fact,cert};break;}
   if(budget.unknown&&budget.nodes>=budget.cap)break;
  }
 }
 return {played:a,best:b,missed,nodes:budget.nodes};
}
