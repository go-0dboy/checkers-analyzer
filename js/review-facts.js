/** Structured outcome metadata and bounded, deterministic review certificates.
 * Scores are White-relative. A heuristic zero is never a proved draw.
 * Distances count half-moves from the position BEFORE the candidate move.
 * Proofs use the existing clock/repetition model and the R35 five-move
 * adjudication rules. Other tournament rules remain outside this model.
 */
import {episodeBefore} from './combination.js';
import {getLegalMoves,makeMove,moveToString,stateToFEN,toPosition,colorOf,isKingPiece} from './rules.js';
import {specialDraw,admissibleTablebase,adjudicationKey} from './adjudication.js';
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
export function scoreWithFact(f,score){
 if(!f?.verified||f.wdl===null)return score;
 if(f.wdl===0)return 0;
 if(Math.sign(score)===f.wdl&&Math.abs(score)>90000)return score;
 return f.wdl*(99000-(f.plies??0));
}
export function rankRecommendations(lines,sign,root=null){
 const guaranteed=l=>{const f=factForLine(l);return !f.verified?0:f.wdl*sign===1?3:f.wdl*sign===-1?-1:root?.verified&&root.wdl===0?2:0;};
 return lines.map(l=>({...l,scoreWhite:scoreWithFact(l.fact,l.scoreWhite)})).sort((a,b)=>{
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
 for(const l of [...(other.allLines||other.lines||[]),...(other.evidence||[]),...(preferred.evidence||[])])if(l.fact?.verified)evidence.set(l.san,l);
 const raw=preferred.allLines||preferred.lines||[];
 const merged=raw.map(l=>{
   const old=evidence.get(l.san),f=betterFact(l.fact,old?.fact);evidence.delete(l.san);
   return {...l,fact:f,...(f===old?.fact&&old?.pvEnd==='terminal'?{pv:old.pv,pvEnd:old.pvEnd}:{})};
 });
 const present=new Set(merged.map(l=>l.san));
 for(const l of [...(preferred.evidence||[]),...evidence.values()])if(l.fact?.verified&&l.move&&!present.has(l.san)){merged.push(l);present.add(l.san);}
 const direct=betterFact(preferred.directFact,other.directFact);
 const rootHint=direct||betterFact(preferred.fact,other.fact);
 const ranked=rankRecommendations(merged,sign,rootHint);
 const complete=Number.isInteger(preferred.rootCount)&&ranked.length===preferred.rootCount;
 const root=direct?.verified?direct:betterFact(betterFact(preferred.fact,other.fact),rootOutcome(ranked,sign,direct,complete||preferred.exact));
 return {...preferred,directFact:direct,fact:root,scoreWhite:scoreWithFact(root,ranked[0]?.scoreWhite??preferred.scoreWhite),
   lines:ranked.slice(0,preferred.lines?.length||1),evidence:ranked.filter(l=>l.fact?.verified),...(preferred.allLines?{allLines:ranked}:{})};
}
// The classification belongs to an episode and a decision, not a suffix
// of alternating captures. Older certificates lack the required context.
export function tacticalInfo(g,kind='played'){
 const c=kind==='best'?g?.bestTactic:g?.playedTactic;
 const f=kind==='best'?g?.bestFact:g?.playedFact;
 const newer=g?.combo43?.[kind];
 if(newer?.ok&&(!newer.san||newer.san===(kind==='best'?g.bestSan:g.playedSan))){
   const sign=g.turn==='b'?-1:1;
   if(f?.verified&&f.wdl*sign===-1)return {kind:'failed',label:'Неудачная тактическая попытка',detail:'Исход проигран',highlight:false,pv:newer.pv};
   const unrealized=kind==='played'&&(c?.recordedComplete===false||Number.isFinite(c?.recordedGain)&&c.recordedGain<newer.minGain||Number.isFinite(c?.recordedKingGain)&&c.recordedKingGain<newer.minKingGain);
   return {kind:'combination',label:unrealized?'Комбинационная возможность':'Комбинация',detail:'Жертва и ответный удар; проверены все допустимые ответы',highlight:true,pv:newer.pv,unrealized};
 }
 if(c?.schema!==18)return {kind:'none',label:'',detail:'',highlight:false};
 const sign=g.turn==='b'?-1:1;
 const provenWin=f?.verified&&f.wdl*sign===1&&f.plies!==null&&
   (kind==='best'||g.playedSan===g.bestSan||g.bestFact?.verified&&g.bestFact.plies!==null&&f.plies<=g.bestFact.plies);
 const provenSave=f?.verified&&f.wdl===0&&g.onlyOutcome==='draw'&&(kind==='best'||g.playedSan===g.bestSan);
 const initiated=c.sacrifice&&!c.continuation&&c.choices>1&&c.phaseLost>0;
 const material=c.phaseGain>0&&c.phaseKingGainMin>=0;
 const crown=c.phaseGain>=0&&c.phaseKingGainMin>0&&c.promotion;
 const promising=!g.combo43&&initiated&&(material||crown||(provenWin||provenSave)&&c.phaseGain<0);
 const outcomeWorse=kind==='played'&&f?.verified&&g.bestFact?.verified&&f.wdl*sign<g.bestFact.wdl*sign;
 if(promising&&(c.terminalLossPossible||outcomeWorse))return {kind:'failed',label:'Неудачная тактическая попытка',detail:c.terminalLossPossible?'В цепочке возможен проигрыш из-за отсутствия ходов':'Жертва не сохраняет подтверждённый исход',highlight:false,pv:c.pv};
 const actualExchange=kind==='played'&&c.recordedExchange&&c.recordedGain===0&&c.recordedKingGain===0&&(c.continuation||c.phaseGain<=0)&&!provenWin&&!provenSave;
 const combination=promising&&!actualExchange;
 const countText=(n)=>n+' фиг.';
 if(combination){
   const detail=(provenWin||provenSave)&&c.phaseGain<0?'Жертва: '+c.phaseLost+' фиг. в первой цепочке → '+(provenWin?'подтверждённый выигрыш':'подтверждённая ничья'):
     'Жертва и ответный удар: '+(c.phaseGain>0?'+'+countText(c.phaseGain)+' по балансу':'равный обмен')+(c.promotion?' · выход в дамки':'');
   const incomplete=kind==='played'&&c.recordedComplete===false;
   const unrealized=incomplete||kind==='played'&&c.recordedGain!==null&&c.recordedGain!==undefined&&
     (material||crown)&&(material&&c.recordedGain<c.phaseGain||crown&&c.recordedKingGain<c.phaseKingGainMin);
   return {kind:'combination',label:unrealized?'Комбинационная возможность':'Комбинация',detail:incomplete?'Запись партии обрывается до конца цепочки. '+detail:unrealized?(c.recordedGain>0?'В партии реализована не полностью. ':'В партии не реализована. ')+detail:detail,highlight:true,pv:c.pv,unrealized};
 }
 // An equal exchange remains an equal exchange even if this suffix restores
 // one previously captured checker. Keep the source and balance explicit.
 // A choice among legal captures is educational when it affects the grade
 // or is the unique way to retain the known outcome. It is not a new combo.
 const route=c.firstCapture&&c.choices>1&&(['great','brilliant','mistake','blunder','miss'].includes(g.type)||!!g.onlyOutcome);
 if(route)return {kind:'route',label:'Тактический выбор взятия',detail:'Выбор взятия из '+c.choices+' допустимых вариантов'+(c.phaseGain<0?' · −'+countText(-c.phaseGain)+' по балансу':c.phaseGain>0&&c.phaseKingGainMin>=0?' · +'+countText(c.phaseGain)+' по балансу':''),highlight:true,pv:c.pv};
 const exchange=c.phaseLost===c.phaseTaken&&c.phaseLost>0&&c.phaseKingGainMin===0&&!c.promotion;
 if(actualExchange)return {kind:'exchange',label:'Размен',detail:'В записи партии материал восстановлен в едином эпизоде размена',highlight:false,pv:c.pv};
 if(exchange)return {kind:'exchange',label:'Размен',detail:'Размен: '+c.phaseLost+' на '+c.phaseTaken+' фиг.',highlight:false,pv:c.pv};
 if(c.promotion)return {kind:'promotion',label:'Выход в дамки',detail:'Выход в дамки'+(c.phaseGain<0?' · −'+countText(-c.phaseGain)+' по балансу':''),highlight:!c.continuation&&!c.firstCapture,pv:c.pv};
 if(c.phaseGain<0)return {kind:'material-loss',label:'Потеря материала',detail:'В цепочке взятий: −'+countText(-c.phaseGain)+' по балансу',highlight:false,pv:c.pv};
 if(c.phaseGain>0&&c.phaseKingGainMin>=0)return {kind:'capture',label:'Выигрыш материала',detail:'По завершении цепочки: +'+countText(c.phaseGain)+' по балансу',highlight:false,pv:c.pv};
 if(c.phaseKingGainMin<0)return {kind:'king-loss',label:'Размен с потерей дамки',detail:'В проверенной цепочке ухудшается баланс дамок',highlight:false,pv:c.pv};
 return {kind:'recapture',label:'Ответное взятие',detail:'',highlight:false,pv:c.pv};
}
export function isTacticalEvent(g){return tacticalInfo(g).highlight;}
export function isCombination(g,kind='played'){return tacticalInfo(g,kind).kind==='combination';}

// Build the context of the actual capture episode from the recorded game.
// The returned prefix is evidence only; PV transfer still starts at the
// currently selected position.
export function tacticalContextFor(nodes,i){
 const move=nodes[i+1]?.move;if(!move||!nodes[i])return null;
 // A quiet offer immediately after a capture may complete the same
 // exchange: the same side previously offered material, the opponent
 // captured, and now a second offer forces a capture. Never merge quiet
 // moves separated by an unrelated calm turn.
 const isOffer=j=>!!nodes[j+1]?.move&&!nodes[j+1].move.isCapture&&!!nodes[j+2]?.move?.isCapture;
 const segmentStart=j=>{let a=j;while(a>0&&nodes[a].move?.isCapture)a--;return a>0&&nodes[a].move&&!nodes[a].move.isCapture?a-1:a;};
 let start=move.isCapture?segmentStart(i):i;
 const offer=nodes[start+1]?.move;
 if((move.isCapture||isOffer(i))&&offer&&!offer.isCapture){
   const side=nodes[start].state.turn;
   while(start>0&&nodes[start].move?.isCapture){
     const prev=segmentStart(start);
     if(prev===start||nodes[prev].state.turn!==side||!isOffer(prev)||balance(nodes[start].state,side)>=balance(nodes[prev].state,side))break;
     start=prev;
   }
 }
 let end=i+1;
 while(end+1<nodes.length&&nodes[end+1].move?.isCapture)end++;
 // Extend an actual still-unbalanced sacrifice through a consecutive
 // voluntary offer by the same initiator, followed by compulsory replies.
 const initiator=nodes[start].state.turn;
 while(end+2<nodes.length&&nodes[end].state.turn===initiator&&
   balance(nodes[end].state,initiator)<balance(nodes[start].state,initiator)&&isOffer(end)){
   end++;
   while(end+1<nodes.length&&nodes[end+1].move?.isCapture)end++;
 }
 const recordedEnd=nodes[end].state,recordedComplete=!getLegalMoves(recordedEnd).some(m=>m.isCapture);
 const recordedExchange=recordedComplete&&start<i+1&&end>i+1&&
   count(nodes[start].state,initiator)>count(recordedEnd,initiator)&&
   balance(recordedEnd,initiator)===balance(nodes[start].state,initiator)&&
   kings(recordedEnd,'w')===kings(nodes[start].state,'w')&&kings(recordedEnd,'b')===kings(nodes[start].state,'b');
 return {comboBefore:episodeBefore(nodes,i),startState:nodes[start].state,startPly:nodes[start].state.plies||0,
   prefix:nodes.slice(start+1,i+1).map(n=>moveToString(n.move)),continuation:start<i,
   bridge:start<i&&!move.isCapture,recordedExchange,playedSan:moveToString(move),recordedEnd,recordedComplete};
}

export function formatOutcome(fact,score,compact=false){
 const f=fact||scoreFact(score);
 if(f.verified){
   if(f.wdl===0)return compact?'½':'Ничья'+(f.source==='tablebase'?' по базе':f.source==='clock'||f.source==='small-endgame'?' по счётчику':f.source==='main-diagonal'?' по правилу большой дороги':' (проверено)');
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
export function captureCertificate(before,move,ctx=makeReviewBudget(),episode=null){
 if(!move||!spend(ctx))return null;
 const side=before.turn,after=makeMove(before,move),next=getLegalMoves(after),choices=getLegalMoves(before).length;
 const rootPromotion=move.king&&!isKingPiece(before.board[move.from]);
 if(!move.isCapture&&!next[0]?.isCapture&&!rootPromotion)return null;
 const base=balance(before,side),baseKings=kings(before,side);
 const kingBalance=s=>kings(s,side)-kings(s,other(side)),baseKingBalance=kingBalance(before);
 // A context belongs to the actual capture phase. Quiet alternatives
 // start a new episode; do not attach an unrelated earlier exchange.
 const attached=!!episode?.startState&&(move.isCapture||episode.bridge&&next[0]?.isCapture);
 const phase=attached?episode.startState:before;
 const phaseOffset=base-balance(phase,side),kingOffset=baseKingBalance-kingBalance(phase);
 const prefix=attached&&episode?.prefix?episode.prefix:[];
 const recorded=episode?.playedSan===moveToString(move)&&episode.recordedComplete?episode.recordedEnd:null;

 function solve(s,depth){
   if(!spend(ctx)||depth>24)return null;
   const moves=getLegalMoves(s);
   if(!moves.length||!moves[0].isCapture)return {gain:balance(s,side)-base,kingGainMin:kingBalance(s)-baseKingBalance,terminalLossPossible:!moves.length&&s.turn===side,pv:[],end:s,promotion:kings(s,side)>baseKings,leaves:1};
   const maximizing=s.turn===side;
   let selected=null,leaves=0,allPromotion=true,minKing=Infinity,anyTerminalLoss=false;
   for(const m of moves){
     const r=solve(makeMove(s,m),depth+1);if(!r)return null;
     leaves+=r.leaves;allPromotion&&=r.promotion;minKing=Math.min(minKing,r.kingGainMin);anyTerminalLoss||=r.terminalLossPossible;
     if(!selected||(maximizing?r.gain>selected.gain:r.gain<selected.gain)||r.gain===selected.gain&&(maximizing?r.kingGainMin>selected.kingGainMin:r.kingGainMin<selected.kingGainMin))
       selected={...r,pv:[moveToString(m),...r.pv]};
   }
   return {...selected,leaves,promotion:maximizing?selected.promotion:allPromotion,kingGainMin:maximizing?selected.kingGainMin:minKing,terminalLossPossible:maximizing?selected.terminalLossPossible:anyTerminalLoss};
 }
 const r=solve(after,0);if(!r)return null;
 const lost=count(before,side)-count(r.end,side),taken=count(before,other(side))-count(r.end,other(side));
 return {schema:18,gain:r.gain,lost,taken,promotion:r.promotion||rootPromotion,pv:[moveToString(move),...r.pv].join(' '),
   replies:next[0]?.isCapture?next.length:0,leaves:r.leaves,
   sacrifice:!move.isCapture&&!!next[0]?.isCapture,laterCapture:r.pv.length>0,firstCapture:!!move.isCapture,
   choices,terminalLossPossible:r.terminalLossPossible,continuation:!!(move.isCapture&&episode?.continuation),phaseStartPly:phase.plies||0,
   phasePrefix:prefix,phaseGain:r.gain+phaseOffset,phaseKingGainMin:r.kingGainMin+kingOffset,
   phaseLost:count(phase,side)-count(r.end,side),phaseTaken:count(phase,other(side))-count(r.end,other(side)),
   recordedExchange:!!recorded&&!!episode.recordedExchange,
   recordedComplete:episode?.playedSan===moveToString(move)?episode.recordedComplete:null,
   recordedGain:recorded?balance(recorded,side)-balance(phase,side):null,
   recordedKingGain:recorded?kingBalance(recorded)-kingBalance(phase):null};
}
/** Bounded AND/OR win proof. False means only that winning within h was
 * disproved. It is NOT an adjudicated draw. Null means unknown.
 */
export function proveWithin(state,winner,h,ctx,memo=new Map()){
 if(!spend(ctx))return null;
 const legal=getLegalMoves(state);
 if(!legal.length)return state.turn!==winner;
 if(specialDraw(state)||(state.reversiblePly||0)>=30||state.reversiblePly>=8&&toPosition(state).isRepetition(3))return false;
 const tb=admissibleTablebase(state,verifiedTablebase.probeScore(toPosition(state)));
 if(tb)return (state.turn===winner?tb.wdl:-tb.wdl)===1&&tb.dtm<=h;
 if(h===0)return false;
 const key=stateToFEN(state)+'|'+(state.reversiblePly||0)+'|'+(state.repetitionKeys||[]).map(k=>k.join('.')).join(',')+'|'+adjudicationKey(state)+'|'+h;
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
   if(!remaining||specialDraw(s)||(s.reversiblePly||0)>=30||s.reversiblePly>=8&&toPosition(s).isRepetition(3))return null;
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
 return tacticalInfo({turn:'w',playedTactic:c,bestTactic:c},kind).detail;
}
