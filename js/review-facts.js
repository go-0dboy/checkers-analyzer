/** Structured outcome metadata and bounded, deterministic review certificates.
 * Scores are White-relative. A heuristic zero is never a proved draw.
 * Distances count half-moves from the position BEFORE the candidate move.
 * All proofs use the engine's current reversible-clock model, not a complete
 * implementation of tournament repetition and special endgame draw rules.
 */
import {getLegalMoves,makeMove,moveToString,stateToFEN,toPosition,colorOf} from './rules.js';
import {verifiedTablebase} from './verified-tablebase.js';
const winnerName=wdl=>wdl>0?'белых':'чёрных';
export function scoreFact(scoreWhite){
 const wdl=scoreWhite>90000?1:scoreWhite<-90000?-1:null;
 return {wdl,source:wdl===null?'evaluation':'search',verified:false,plies:null,shortest:false};
}
export function exactFact(wdl,source,plies=null,shortest=true){
 return {wdl,source,verified:true,plies:wdl?plies:null,shortest:!!wdl&&plies!==null&&shortest};
}
export function whiteFact(fact,sign){return {...fact,wdl:fact.wdl===null?null:fact.wdl*sign||0};}
export function factForLine(line){return line?.fact||scoreFact(line?.scoreWhite);}
// Proven wins take precedence over speculative scores. A root proved drawn
// must recommend a confirmed draw if available; otherwise estimates remain
// visible. The numeric score itself is never rewritten.
export function rankRecommendations(lines,sign,root=null){
 const guaranteed=l=>{const f=factForLine(l);return f.verified&&f.wdl*sign===1?2:root?.verified&&root.wdl===0&&f.verified&&f.wdl===0?1:0;};
 return [...lines].sort((a,b)=>{
   const rank=guaranteed(b)-guaranteed(a);if(rank)return rank;
   const x=factForLine(a),y=factForLine(b);
   if(x.verified&&y.verified&&x.wdl===y.wdl&&x.wdl&&x.plies!==null&&y.plies!==null)
     return x.wdl*sign===1?x.plies-y.plies:y.plies-x.plies;
   return sign*(b.scoreWhite-a.scoreWhite);
 });
}
export function betterFact(a,b){
 if(!a)return b;if(!b)return a;
 if(a.verified!==b.verified)return a.verified?a:b;
 if(!a.verified)return a; // caller chooses the preferred estimated result
 if(a.wdl!==b.wdl){
   // Direct adjudication outranks bounded proof; contradictory proofs should
   // never occur under identical state/rules. Retain the direct source.
   const strength=f=>f.source==='proof'?1:2;
   return strength(b)>strength(a)?b:a;
 }
 if(a.shortest!==b.shortest)return a.shortest?a:b;
 if(a.plies!==b.plies){
   if(a.plies===null)return b;if(b.plies===null)return a;
   return a.plies<b.plies?a:b;
 }
 return !a.pv&&b.pv?b:a;
}
export function rootOutcome(lines,sign,direct=null,complete=false){
 if(direct?.verified)return direct;
 const ranked=rankRecommendations(lines,sign,direct);
 const win=ranked.find(l=>l.fact?.verified&&l.fact.wdl*sign===1);
 if(complete&&ranked.length&&ranked.every(l=>l.fact?.verified))return ranked[0].fact;
 if(win)return {...win.fact,shortest:false};
 return scoreFact(ranked[0]?.scoreWhite);
}
export function mergeAnalysisEvidence(preferred,other,sign){
 if(!preferred||!other)return preferred||other;
 const evidence=new Map();
 for(const l of [...(other.allLines||other.lines||[]),...(other.evidence||[])])if(l.fact?.verified)evidence.set(l.san,l);
 const raw=preferred.allLines||preferred.lines||[];
 const merged=raw.map(l=>{
   const old=evidence.get(l.san),f=betterFact(l.fact,old?.fact);
   return {...l,fact:f,...(f===old?.fact&&old?.pvEnd==='terminal'?{pv:old.pv,pvEnd:old.pvEnd}:{})};
 });
 const direct=betterFact(preferred.directFact,other.directFact),ranked=rankRecommendations(merged,sign,direct);
 const root=direct?.verified?direct:betterFact(betterFact(preferred.fact,other.fact),rootOutcome(ranked,sign,direct,preferred.exact));
 return {...preferred,directFact:direct,fact:root,scoreWhite:ranked[0]?.scoreWhite??preferred.scoreWhite,
   lines:ranked.slice(0,preferred.lines?.length||1),...(preferred.allLines?{allLines:ranked}:{})};
}
export function isTacticalEvent(g){
 const c=g?.playedTactic;
 return !!c&&(c.gain>0&&(c.sacrifice||c.laterCapture||c.taken>=2)||c.sacrifice&&c.gain<0&&g.playedFact?.verified&&g.playedFact.wdl*(g.turn==='b'?-1:1)===1||c.promotion);
}

export function formatOutcome(fact,score,compact=false){
 const f=fact||scoreFact(score);
 if(f.verified){
   if(f.wdl===0)return compact?'½':'Ничья'+(f.source==='tablebase'?' по базе':f.source==='clock'?' по счётчику':' (проверено)');
   const dist=f.plies===null?'':(f.shortest?' за ':' не более ')+f.plies+' полух.';
   const shortDist=f.plies===null?'':(f.shortest?'':'≤')+f.plies+'п';
   return compact?(f.wdl>0?'Б+':'Ч+')+shortDist:'Выигрыш '+winnerName(f.wdl)+dist+(f.source==='tablebase'?' · база':f.source==='proof'?' · проверено':'');
 }
 if(f.wdl!==null)return compact?(f.wdl>0?'Б+?':'Ч+?'):'Выигрыш '+winnerName(f.wdl)+' по оценке поиска';
 const n=Number.isFinite(score)?(score>0?'+':'')+(score/100).toFixed(2):'—';
 return compact?n:'Оценка '+n;
}
export function outcomeReason(g,turn){
 const best=g.bestFact,actual=g.playedFact,sign=turn==='w'?1:-1;
 if(best?.verified&&actual?.verified){
   const b=best.wdl*sign,a=actual.wdl*sign;
   if(b===1&&a===0)return 'Упущенный выигрыш → ничья';
   if(b===1&&a===-1)return 'Упущенный выигрыш → поражение';
   if(b===0&&a===-1)return 'Потеря ничьей → поражение';
   if(b===1&&a===1&&best.shortest&&actual.shortest&&actual.plies>best.plies)
     return 'Выигрыш сохраняется, но на '+(actual.plies-best.plies)+' полух. дольше';
   if(g.onlyOutcome==='win'&&a===1)return 'Единственный выигрывающий ход';
   if(g.onlyOutcome==='draw'&&a===0)return 'Единственный ход на ничью';
   if(b===0&&a===0)return 'Ничья сохраняется';
 }
 if(best?.verified&&best.wdl*sign===1&&!actual?.verified)return 'После сыгранного хода выигрыш не подтверждён';
 if(best?.verified&&best.wdl===0&&!actual?.verified)return 'Ничья для сыгранного хода не подтверждена';
 if(actual?.verified&&actual.wdl*sign===-1&&!best?.verified)return 'Проигрыш подтверждён после хода';
 if(g.type==='forced')return 'Вынужденный ход';
 return '';
}
export function makeReviewBudget(mode='quick',kind='capture'){
 const ms=kind==='capture'?({quick:8,detail:35,deep:90}[mode]||8):({quick:0,detail:70,deep:220}[mode]||0);
 return {nodes:0,cap:kind==='capture'?({quick:900,detail:4000,deep:10000}[mode]||900):({detail:6000,deep:20000}[mode]||0),deadline:performance.now()+ms};
}
function spend(ctx){return ++ctx.nodes<=ctx.cap&&performance.now()<=ctx.deadline;}
const other=c=>c==='w'?'b':'w';
const count=(s,c)=>s.board.filter(p=>p&&colorOf(p)===c).length;
const kings=(s,c)=>s.board.filter(p=>p===(c==='w'?'W':'B')).length;
const balance=(s,c)=>count(s,c)-count(s,other(c));
/** All legal capture replies, minimax of raw piece-count gain until calm.
 * This is a material certificate, not a proof of the game outcome.
 * Return null rather than a partly checked line if the budget is exhausted.
 */
export function captureCertificate(before,move,ctx=makeReviewBudget()){
 if(!move||!spend(ctx))return null;
 const side=before.turn,after=makeMove(before,move),next=getLegalMoves(after);
 if(!move.isCapture&&!next[0]?.isCapture)return null;
 const base=balance(before,side),baseKings=kings(before,side);
 function solve(s,depth){
   if(!spend(ctx)||depth>24)return null;
   const moves=getLegalMoves(s);
   if(!moves.length||!moves[0].isCapture)return {gain:balance(s,side)-base,pv:[],end:s,promotion:kings(s,side)>baseKings,leaves:1};
   const maximizing=s.turn===side;
   let selected=null,leaves=0,allPromotion=true;
   for(const m of moves){
     const r=solve(makeMove(s,m),depth+1);if(!r)return null;
     leaves+=r.leaves;allPromotion&&=r.promotion;
     if(!selected||(maximizing?r.gain>selected.gain:r.gain<selected.gain))
       selected={...r,pv:[moveToString(m),...r.pv]};
   }
   return {...selected,leaves,promotion:maximizing?selected.promotion:allPromotion};
 }
 const r=solve(after,0);if(!r)return null;
 const lost=count(before,side)-count(r.end,side),taken=count(before,other(side))-count(r.end,other(side));
 return {gain:r.gain,lost,taken,promotion:r.promotion,pv:[moveToString(move),...r.pv].join(' '),
   replies:next[0]?.isCapture?next.length:0,leaves:r.leaves,
   sacrifice:!move.isCapture&&!!next[0]?.isCapture,laterCapture:r.pv.length>0};
}
/** Bounded AND/OR win proof. False means only that winning within h was
 * disproved. It is NOT an adjudicated draw. Null means unknown.
 */
export function proveWithin(state,winner,h,ctx,memo=new Map()){
 if(!spend(ctx))return null;
 const legal=getLegalMoves(state);
 if(!legal.length)return state.turn!==winner;
 if((state.reversiblePly||0)>=30)return false;
 const tb=verifiedTablebase.probeScore(toPosition(state));
 if(tb)return (state.turn===winner?tb.wdl:-tb.wdl)===1&&tb.dtm<=h;
 if(h===0)return false;
 const key=stateToFEN(state)+'|'+(state.reversiblePly||0)+'|'+h;
 if(memo.has(key))return memo.get(key);
 const maximizing=state.turn===winner;
 let unknown=false;
 for(const m of legal){
   const r=proveWithin(makeMove(state,m),winner,h-1,ctx,memo);
   if(r===null)unknown=true;
   else if(r===maximizing){memo.set(key,r);return r;}
 }
 const r=unknown?null:!maximizing;if(r!==null)memo.set(key,r);return r;
}
// A witness is optional. The distance is established by AND/OR proof,
// not by the length of a selectively chosen PV. Never fabricate missing moves.
function proofWitness(state,winner,h,ctx,memo){
 let s=state,remaining=h;const pv=[];
 while(true){
   if(!spend(ctx))return null;
   const legal=getLegalMoves(s);
   if(!legal.length)return s.turn!==winner?pv:null;
   if(!remaining||(s.reversiblePly||0)>=30)return null;
   let chosen=null;
   if(s.turn===winner){
     for(let d=0;d<remaining&&!chosen;d++){
       for(const m of legal){
         const r=proveWithin(makeMove(s,m),winner,d,ctx,memo);
         if(r===null)return null;
         if(r){chosen=m;break;}
       }
     }
   }else{
     // Select the longest resistance when the remaining bound is exact.
     // Every reply was already covered by the preceding AND proof.
     for(const m of legal){
       const r=remaining>=2?proveWithin(makeMove(s,m),winner,remaining-2,ctx,memo):false;
       if(r===null)return null;
       if(!r){chosen=m;break;}
     }
     chosen=chosen||legal[0];
   }
   if(!chosen)return null;
   pv.push(moveToString(chosen));s=makeMove(s,chosen);remaining--;
 }
}
export function proveMove(before,move,fact,ctx,horizon=12){
 if(!move||fact?.verified||fact?.wdl===null||!fact||ctx.cap===0)return fact;
 const child=makeMove(before,move),winner=fact.wdl>0?'w':'b',memo=new Map();
 if(proveWithin(child,winner,horizon-1,ctx,memo)!==true)return fact;
 let low=-1,high=horizon-1,shortest=true;
 while(high-low>1){
   const mid=(low+high)>>1,r=proveWithin(child,winner,mid,ctx,memo);
   if(r===null){shortest=false;break;}
   if(r)high=mid;else low=mid;
 }
 const result=exactFact(fact.wdl,'proof',high+1,shortest);
 const witness=proofWitness(child,winner,high,ctx,memo);
 if(witness&&(!shortest||witness.length===high))result.pv=[moveToString(move),...witness].join(' ');
 return result;
}
export function explainCertificate(c,kind){
 if(!c)return '';
 if(c.gain<0&&kind==='played')return 'В цепочке взятий теряется '+(-c.gain)+' фиг. по балансу';
 if(c.gain>0&&(c.sacrifice||c.laterCapture||c.taken>=2))
   return (c.sacrifice?'Жертва и ответное взятие':'Цепочка взятий')+': +'+c.gain+' фиг. по балансу'+(c.promotion?' · выход в дамки':'');
 if(c.promotion)return 'Выход в дамки в проверенной цепочке';
 return '';
}
