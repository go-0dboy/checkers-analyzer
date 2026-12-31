import {mainLine,reviewKey,reviewPositionKey,reviewGradeKey} from './analysis-cache.js';
import {idbGet,idbGetMany,idbBulkPut} from './idb.js';
import {isError,visibleGrade,classifyMove,stabilizeGrade} from './move-quality.js';
import {moveToString} from './rules.js';
import {MAX_ANALYSIS_TIME_MS} from './analysis-options.js';
import {tacticalInfo,isCombination,tacticalContextFor,betterFact,rankRecommendations,rootOutcome,scoreWithFact,mergeAnalysisEvidence} from './review-facts.js';
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function reviewOptions(opts,mode){
 const budget=opts.timeMs;const timeMs=mode==='quick'?Math.min(700,Math.max(1,Math.floor(budget/3))):mode==='deep'?Math.min(MAX_ANALYSIS_TIME_MS,budget*3):budget;
 return {...opts,lines:Math.max(3,opts.lines),timeMs};
}
export function criticalReview(row,previous,mode){
 const g=row?.grade,r=row?.result;if(!r||r.exact||r.over)return false;
 if(!r.depth)return true;
 if(!g)return false;
 if(g.combo43?.played?.reason==='budget'||g.combo43?.best?.reason==='budget'||g.needsVerification||isError(g)||['great','brilliant','unverified'].includes(g.type))return true;
 if(mode!=='deep')return false;
 const prev=previous?.result?.scoreWhite;
 return g.loss>=25||Math.abs(g.bestWhite)>90000||Math.abs(g.playedWhite)>90000||
   (Number.isFinite(prev)&&Math.abs(r.scoreWhite-prev)>=75);
}
export function verificationOptions(opts,mode){
 return {...opts,timeMs:Math.min(MAX_ANALYSIS_TIME_MS,Math.max(opts.timeMs+300,Math.ceil(opts.timeMs*(mode==='deep'?2:3))))};
}
// Reconcile numerical quality and independently verified claims separately.
// Evidence from a shallower verification is just as valid as a deeper score.
export function retainProofs(preferred,other,opts={}){
 const a=preferred.result,b=other.result;
 const g=preferred.grade?{...preferred.grade}:null,old=other.grade;
 if(!g||!old){const sign=(opts.turn||a.turn||b.turn||g?.turn||old?.turn)==='b'?-1:1;return {...preferred,result:mergeAnalysisEvidence(a,b,sign)};}
 const sign=g.turn==='b'?-1:1,entries=new Map();
 const add=(l,prefer=false)=>{
   if(!l?.san)return;const prev=entries.get(l.san);
   if(!prev){if(prefer||l.fact?.verified)entries.set(l.san,{...l});return;}
   const f=betterFact(prev.fact,l.fact);
   const incoming=f===l.fact&&f?.verified;
   entries.set(l.san,{...l,...prev,fact:f,...(incoming&&l.pvEnd==='terminal'?{pv:l.pv,pvEnd:l.pvEnd}:{})});
 };
 const gradeLines=x=>x?[{san:x.bestSan,move:x.bestMove,scoreWhite:x.bestWhite,fact:x.bestFact,pv:x.bestPV,pvEnd:x.bestPVEnd},{san:x.playedSan,move:x.playedMove,scoreWhite:x.playedWhite,fact:x.playedFact,pv:x.playedPV,pvEnd:x.playedPVEnd}]:[];
 for(const l of [...(a.lines||[]),...(a.evidence||[]),...gradeLines(g)])add(l,true);
 for(const l of [...(b.lines||[]),...(b.evidence||[]),...gradeLines(old)])add(l);
 const direct=betterFact(a.directFact,b.directFact);
 const ranked=rankRecommendations([...entries.values()].filter(l=>l.move&&Number.isFinite(l.scoreWhite)),sign,direct||betterFact(a.fact,b.fact));
 const played=entries.get(g.playedSan),best=ranked[0],oldBest=entries.get(g.bestSan);
 if(oldBest?.fact){g.bestFact=oldBest.fact;if(oldBest.pv){g.bestPV=oldBest.pv;g.bestPVEnd=oldBest.pvEnd;}}
 if(played?.fact){g.playedFact=played.fact;g.playedWhite=scoreWithFact(played.fact,played.scoreWhite);if(played.pv){g.playedPV=played.pv;g.playedPVEnd=played.pvEnd;}}
 if(best){
   const previousBest=g.bestSan;
   g.bestSan=best.san;g.bestMove=best.move;g.bestFact=best.fact;g.bestWhite=best.scoreWhite;
   g.bestPV=best.fact?.pv||best.pv||best.san;g.bestPVEnd=best.fact?.pv?'terminal':best.pvEnd;
   if(previousBest!==g.bestSan&&g.combo43){const q=g.combo43;g.combo43={...q,best:g.bestSan===g.playedSan?q.played:old.combo43?.best?.san===g.bestSan?old.combo43.best:{ok:false,reason:'recommendation-changed'},missed:null};}
   if(previousBest!==g.bestSan)g.bestTactic=g.bestSan===g.playedSan?g.playedTactic:g.bestSan===old.bestSan?old.bestTactic:g.bestSan===old.playedSan?old.playedTactic:null;
 }
 if(old.playedSan===g.playedSan&&!g.playedTactic)g.playedTactic=old.playedTactic;
 if(old.bestSan===g.bestSan&&!g.bestTactic)g.bestTactic=old.bestTactic;
 if(g.combo43&&old.combo43){
   g.combo43={...g.combo43};
   for(const key of ['played','best'])if(g.combo43[key]?.reason==='budget'&&old.combo43[key]?.ok&&old.combo43[key].san===(key==='played'?g.playedSan:g.bestSan))g.combo43[key]=old.combo43[key];
 }
 const evidence=ranked.filter(l=>l.fact?.verified);
 const nextRoot=ranked.length?rootOutcome(ranked,sign,direct,ranked.length===a.rootCount):null;
 const result={...a,directFact:direct,fact:direct?.verified?direct:betterFact(betterFact(a.fact,b.fact),nextRoot),evidence,
   lines:ranked.length?ranked.slice(0,opts.lines||a.lines?.length||3):a.lines};
 if(best)result.scoreWhite=scoreWithFact(result.fact,best.scoreWhite);
 if(g.turn&&g.bestFact&&g.playedFact){
   const f=x=>({...x,wdl:x.wdl===null?null:x.wdl*sign||0});
   const complete=evidence.length===result.rootCount;
   const combo=isCombination(g);
   const revised=classifyMove({best:sign*g.bestWhite,actual:sign*g.playedWhite,
      second:ranked[1]?sign*ranked[1].scoreWhite:null,secondFact:ranked[1]?.fact?f(ranked[1].fact):null,
      count:result.rootCount,exact:g.exact,allKnown:complete,book:g.type==='book',combination:combo,bestFact:f(g.bestFact),actualFact:f(g.playedFact)});
   Object.assign(g,stabilizeGrade({...g,...revised,rawType:revised.type},{rounds:g.stability?.rounds,model:g.stability?.model,reference:g.stability?.reference}));
   if(complete){const wins=evidence.filter(l=>l.fact.wdl*sign===1).length,draws=evidence.filter(l=>l.fact.wdl===0).length;
     g.onlyOutcome=wins===1?'win':!wins&&draws===1?'draw':null;}
 }
 return {...preferred,grade:g,result};
}
export function reconcileReview(prior,next,opts={}){
 const a=prior.result,b=next.result;
 const comparable=b.exact||!a.exact&&b.depth>=a.depth&&(!prior.grade||!!next.grade);
 const use=comparable?retainProofs(next,prior,opts):retainProofs(prior,next,opts);
 const proved=(!prior.grade?.bestFact?.verified&&use.grade?.bestFact?.verified)||(!prior.grade?.playedFact?.verified&&use.grade?.playedFact?.verified)||
   (!prior.result.fact?.verified&&use.result.fact?.verified);
 const status=proved?'proved':b.exact?'exact':!comparable||b.depth<=a.depth?'limited':prior.grade?.type===use.grade?.type?'confirmed':'revised';
 const disagreed=prior.grade&&use.grade&&prior.grade.rawType!==use.grade.rawType&&
   !(use.grade.bestFact?.verified&&use.grade.playedFact?.verified);
 if(disagreed&&['mistake','blunder','miss'].includes(use.grade.rawType)){
   use.grade=stabilizeGrade(use.grade,{...use.grade.stability,disagreement:true});
 }
 return {...use,verification:{status:use.grade?.needsVerification?'uncertain':status,depth:b.depth,initialDepth:a.depth}};
}

export const reviewLevel=mode=>({quick:1,detail:2,deep:3}[mode]||1);
const usable=r=>!!(r&&(r.depth||r.exact||r.over));
export function reviewPlan(row,position,previous,opts,mode){
 const raw=position?.raw,r=row?.result,level=reviewLevel(mode);
 if(row?.baseDone&&(r?.exact||r?.over))return {work:false,search:false,budget:0,spent:position?.budget||0};
 const depth=Math.max(raw?.depth||0,r?.depth||0),exact=!!(raw?.exact||raw?.over);
 let spent=position?.budget??row?.positionBudget??0;
 // Raising the depth ceiling after the old ceiling was reached unlocks
 // another time budget; changing only MultiPV/hash size does not invalidate scores.
 if(position?.targetDepth&&opts.depth>position.targetDepth&&raw?.depth>=position.targetDepth)spent=0;
 const critical=criticalReview(row,previous,mode),target=critical?verificationOptions(opts,mode).timeMs:opts.timeMs;
 const search=!exact&&(!usable(raw)&&!usable(r)||depth<opts.depth&&spent<target);
 const needGrade=!row?.baseDone||raw?.depth>(r?.depth||0)||raw?.exact&&!r?.exact||critical&&(row?.level||0)<level||(row?.result?.lines?.length||0)<Math.min(opts.lines,r?.rootCount||0);
 // Old compact reports do not contain a resumable complete root. Keep
 // them visible but rebuild only when more evidence / depth is wanted.
 const rebuild=needGrade&&!usable(raw)&&!search&&!r?.exact&&!r?.over;
 return {work:search||needGrade,search:search||rebuild,budget:search||rebuild?Math.max(1,usable(raw)?target-spent:target):0,spent:(search||rebuild)&&!usable(raw)?0:spent,target,critical};
}

export function formatReviewPV(pv, state){
 const start=Number(state.plies)||0;
 return String(pv||'').trim().split(/\s+/).filter(Boolean).map((move,i)=>{
   const ply=start+i,number=Math.floor(ply/2)+1;
   return (ply%2===0?number+'. ':i===0?number+'… ':'')+move;
 }).join(' ');
}
// The same folded, numbered continuation and compact action in both tabs.
export function continuationHTML(pv,state,kind,index,key='',opened=false,showPlay=false,label='',refutation=false){
 const text=String(pv||'').trim();if(!text)return '';
 const attr=kind==='review'?(refutation==='missed-tactic'?'data-review-missed-tactic':refutation==='best-tactic'?'data-review-best-tactic':refutation?'data-review-refutation':'data-review-alternative'):'data-ai-alternative';
 const play=kind==='analysis'&&showPlay?'<button class="nt-btn" data-ai-play="'+Number(index)+'" title="Сыграть ход" aria-label="Сыграть ход"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5l12 7-12 7z"/></svg></button>':'';
 const formatted=formatReviewPV(text,state),moves=text.split(/\s+/);
 const reply=kind==='review'&&refutation===true&&moves.length>1;
 const first=reply?formatReviewPV(moves[1],{plies:(Number(state.plies)||0)+1}):formatReviewPV(moves[0],state);
 const headline=kind==='review'?(label||'Лучше: ')+first:(label||'')+formatted;
 const expandedLine=kind==='review'?'<div class="open-line review-pv-content">'+esc(formatted)+'</div>':'';
 return '<div class="review-pv-row"><details data-pv-key="'+esc(key)+'"'+(opened?' open':'')+'><summary class="open-line review-pv">'+esc(headline)+'</summary>'+expandedLine+'</details>'+play+'<button class="nt-btn" '+attr+'="'+Number(index)+'" title="Добавить вариант в нотацию" aria-label="Добавить вариант в нотацию"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h16m-6-6 6 6-6 6"/></svg></button></div>';
}
// Presentation only. Verified WDL is not inferred from a centi-man number,
// and a zero heuristic evaluation is not a proved draw.
const sideName=wdl=>wdl>0?'Белые':'Чёрные';
const sideGen=wdl=>wdl>0?'белых':'чёрных';
const plural=(n,one,few,many)=>n%100>=11&&n%100<=14?many:n%10===1?one:n%10>=2&&n%10<=4?few:many;
const figureObject=n=>n+' '+plural(n,'фигуру','фигуры','фигур');
export function humanReviewOutcome(fact,score,turn){
 if(fact?.verified){
   if(fact.wdl===0)return 'Ничья при точной игре';
   if(fact.wdl===1||fact.wdl===-1){
     const winner=sideName(fact.wdl);
     if(Number.isInteger(fact.plies)&&fact.plies>0){
       // DTM counts alternating player turns, including the root move.
       const n=Math.floor((fact.plies+((turn==='w'&&fact.wdl===1||turn==='b'&&fact.wdl===-1)?1:0))/2);
       if(n>0)return winner+' '+(fact.shortest?'выигрывают за ':'могут выиграть не более чем за ')+n+' '+plural(n,'свой ход','своих хода','своих ходов')+' при точной игре';
     }
     return winner+' выигрывают при точной игре';
   }
 }
 if(fact?.wdl===1||fact?.wdl===-1||Math.abs(score)>90000){const w=fact?.wdl===1||fact?.wdl===-1?fact.wdl:Math.sign(score);return 'Движок видит выигрыш '+sideGen(w)+', но он ещё не доказан';}
 if(!Number.isFinite(score))return 'Оценки пока нет';
 if(Math.abs(score)<=35)return 'По расчёту, позиция примерно равная';
 const a=Math.abs(score),side=sideGen(score);
 return 'По расчёту, '+(a<100?'небольшой перевес ':a<200?'преимущество ':'большое преимущество ')+side;
}
function humanTactic(g,info,kind='played'){
 const cert=g.combo43?.[kind];
 if(cert?.ok&&info.kind==='combination'){
   const side=g.turn==='b'?'Чёрные':'Белые';
   const f=kind==='best'?g.bestFact:g.playedFact;
   let t=(info.unrealized?'Возможная комбинация. ':'Комбинация. ')+side+' жертвуют '+figureObject(cert.lost)+' и в ответ берут '+figureObject(cert.taken)+'.';
   if(cert.bridges)t+=' Последовательные жертвы в едином замысле.';
   if(cert.minGain>0)t+=' Гарантированный прирост: '+figureObject(cert.minGain)+'.';
   if(cert.minKingGain>0)t+=' Улучшается соотношение дамок.';
   if(f?.verified&&f.wdl*(g.turn==='w'?1:-1)===1)t+=' Выигрыш доказан.';
   else if(f?.verified&&f.wdl===0)t+=' Ничья доказана.';
   return t;
 }
 const c=kind==='best'?g.bestTactic:g.playedTactic;
 if(!c||!info.kind||info.kind==='none')return '';
 const side=g.turn==='b'?'Чёрные':'Белые';
 if(info.kind==='exchange'){
   const n=c.phaseLost===c.phaseTaken&&c.phaseLost>0?c.phaseLost:0;
   return n?'Размен '+n+' на '+n+': соотношение материала не изменилось.':'Размен: соотношение материала не изменилось.';
 }
 if(info.kind==='combination'){
   if(info.unrealized&&c.recordedComplete===false)return 'Была возможность провести комбинацию, но запись партии обрывается до её конца.';
   const f=kind==='best'?g.bestFact:g.playedFact;
   let explanation='';
   if(c.phaseLost>0&&c.phaseTaken>0)explanation=side+' жертвуют '+figureObject(c.phaseLost)+' и в ответ берут '+figureObject(c.phaseTaken)+'.';
   else if(c.phaseLost>0)explanation=side+' жертвуют '+figureObject(c.phaseLost)+'.';
   if(c.phaseGain>0)explanation+=' В итоге выигрывают '+figureObject(c.phaseGain)+'.';
   if(c.promotion)explanation+=' Шашка проходит в дамки.';
   if(f?.verified&&f.wdl===0)explanation+=' Ничья сохраняется.';
   else if(f?.verified&&f.wdl*(g.turn==='w'?1:-1)===1)explanation+=' Выигрыш подтверждён.';
   if(info.unrealized)explanation='Комбинация была возможна, но в партии её не довели до конца. '+explanation;
   return explanation.trim()||'Комбинация с жертвой и ответным взятием.';
 }
 if(info.kind==='route')return 'Было несколько способов взятия. Важно выбрать правильную последовательность.';
 if(info.kind==='promotion')return 'Шашка выходит в дамки.';
 if(info.kind==='material-loss'&&c.phaseGain<0)return side+' теряют '+figureObject(-c.phaseGain)+' в цепочке взятий.';
 if(info.kind==='capture'&&c.phaseGain>0)return side+' выигрывают '+figureObject(c.phaseGain)+' в цепочке взятий.';
 if(info.kind==='king-loss')return 'В размене ухудшается соотношение дамок.';
 if(info.kind==='failed')return 'Жертва не приводит к намеченному результату.';
 return '';
}
function humanReason(g,turn,same){
 const sign=turn==='b'?-1:1,b=g.bestFact,a=g.playedFact,side=turn==='w'?'Белые':'Чёрные';
 if(b?.verified&&a?.verified){
   const x=b.wdl*sign,y=a.wdl*sign;
   if(x===1&&y===0)return side+' могли выиграть, но после сыгранного хода при точной игре будет ничья.';
   if(x===1&&y===-1)return side+' могли выиграть, но сыгранный ход приводит к проигрышу.';
   if(x===0&&y===-1)return side+' могли спасти партию, но после этого хода проигрывают.';
   if(x===1&&y===1&&b.shortest&&a.shortest&&Number.isInteger(b.plies)&&Number.isInteger(a.plies)&&a.plies>b.plies)return 'Выигрыш сохраняется, но другим ходом можно выиграть быстрее.';
   if(g.onlyOutcome==='win'&&y===1)return 'Единственный ход, сохраняющий выигрыш.';
   if(g.onlyOutcome==='draw'&&y===0)return 'Единственный ход, сохраняющий ничью.';
   if(x===0&&y===0)return 'Ход сохраняет ничью при точной игре.';
 }
 if(b?.verified&&!a?.verified)return 'Исход после рекомендуемого хода известен, а после сыгранного ещё не доказан.';
 if(a?.verified&&a.wdl*sign===-1&&!b?.verified)return 'После этого хода проигрыш подтверждён, но пока неизвестно, можно ли было его избежать.';
 if(g.type==='book')return 'Ход есть в дебютной базе.';
 if(g.type==='unverified'||g.type==='provisional'||g.needsVerification&&isError(g))return 'Движок ещё не подтвердил, что этот ход был ошибкой.';
 if(!same&&isError(g))return 'Было более сильное продолжение. Сыгранный ход ухудшает позицию '+sideGen(sign)+' по оценке движка.';
 if(['great','brilliant'].includes(g.type))return 'Сильный ход: остальные варианты заметно хуже по расчёту.';
 return '';
}
export function reviewText(g,turn){
 const same=g.playedSan===g.bestSan;
 const reason=humanReason(g,turn,same);
 const actual=humanReviewOutcome(g.playedFact,g.playedWhite,turn),best=humanReviewOutcome(g.bestFact,g.bestWhite,turn);
 const h={...g,turn},played=tacticalInfo(h,'played'),recommended=tacticalInfo(h,'best');
 const playedTactic=humanTactic(h,played,'played'),bestTactic=!same?humanTactic(h,recommended,'best'):'';
 const error=!same&&isError(g);
 const actualLine=error?(g.playedPVEnd==='terminal'?g.playedPV:g.playedTactic?.gain<0?g.playedTactic.pv:g.playedPV):(!same&&played.kind==='combination'?played.pv:'');
 const bestCertificate=recommended.pv||'';
 const missed=g.combo43?.missed;
 const missedText=missed?'Упущенная комбинация: '+missed.san+'. Проверены все обязательные ответы соперника.':'';
 const separateBest=!!(same?playedTactic:bestTactic)&&bestCertificate.includes(' ')&&!(g.bestPV||'').startsWith(bestCertificate);
 return {reason,same,actual,best,playedTactic,bestTactic,missedText,missedPV:missed?.cert?.pv||'',refutation:actualLine,
   refutationLabel:error?'Ответ соперника: ':'Как проходило взятие: ',
   bestLabel:same?'Продолжение: ':'Лучше: ',bestCertificate:separateBest?bestCertificate:''};
}

export function initGameReview({history,getOptions,stopLive,decorateGrade,onUpdate,onSelect,onExamples,onAlternative,beforeRun,onBoardUpdate}){
 const panel=$('#review-panel'),list=$('#review-list'),progress=$('#review-progress'),summary=$('#review-summary');
 let report=null,nodes=[],running=false,worker=null,request=0,generation=0,active=false,positions=[],positionKeys=[],gradeKeys=[],contexts=[];
 let pendingReject=null,stage=null,loading=false,starting=false,lastSelected=null;
 const optsFor=mode=>reviewOptions(getOptions(),mode);
 const setProgress=(done,total,n=0)=>{
   progress.max=Math.max(1,total);progress.value=done;
   $('#review-progress-label').textContent=(running&&stage?.refine?'Уточнение · ':'')+Math.floor(done)+' из '+total+' позиций'+(n?' · просмотрено '+n.toLocaleString():'');
 };
 const timed=(promise,ms=15000)=>{let timer;return Promise.race([promise,new Promise((_,reject)=>timer=setTimeout(()=>reject(Error('Хранилище разбора не отвечает')),ms))]).finally(()=>clearTimeout(timer));};
 function belongs(){
   const line=mainLine(history.root);
   return nodes.length===line.length&&nodes.every((n,i)=>n===line[i]);
 }
 function mark(){
   if(!belongs())return;
   let changed=false;for(let i=1;i<nodes.length;i++){const row=report?.rows[i-1],g=row?.reviewRevision===22&&row.baseDone?row.grade||null:null;if(nodes[i].reviewGrade!==g){nodes[i].reviewGrade=g;changed=true;}}
   if(changed)history.render();
 }
 function syncSelection(scroll=false){
   const i=nodes.indexOf(history.current);
   let selected=null;
   for(const group of list.querySelectorAll('[data-review-group]')){
     const yes=Number(group.dataset.reviewGroup)===i;
     group.classList.toggle('active',yes);
     group.querySelector('[data-review-index]').setAttribute('aria-current',yes?'true':'false');
     if(yes)selected=group;
   }
   if(scroll&&selected&&!panel.hidden&&lastSelected!==history.current){
     const box=panel.querySelector('.review-content');
     const r=selected.getBoundingClientRect(),b=box.getBoundingClientRect();
     if(r.top<b.top)box.scrollTop+=r.top-b.top;
     else if(r.bottom>b.bottom)box.scrollTop+=Math.min(r.bottom-b.bottom,r.top-b.top);
   }
   lastSelected=history.current;
 }
 function drawSummary(){
   // The compact mobile review shows actual moves, not unlabeled category
   // totals such as 1/0. The progress row and next-error control are enough.
   summary.textContent='';
 }
 function rowHTML(r,i,expanded){
   const rows=report?.rows||[];
     const g=visibleGrade(r?.grade);if(!g||!nodes[i+1])return '';
     const move=moveToString(nodes[i+1].move),title=Math.floor((nodes[i].state.plies||0)/2+1)+(nodes[i].state.turn==='w'?'.':'…')+' '+move;
     const pv=g.bestPV||g.bestSan;
     const detail=reviewText(g,nodes[i].state.turn);
     const sameOutcome=detail.actual===detail.best;
     const outcomeAlreadyExplained=!!detail.reason&&g.playedFact?.verified&&g.bestFact?.verified&&((!detail.same&&g.playedFact.wdl!==g.bestFact.wdl)||(g.playedFact.wdl===0&&g.bestFact.wdl===0));
     const details=(detail.reason?'<div class="lib-stat review-reason">'+esc(detail.reason)+'</div>':'')+
      (!outcomeAlreadyExplained?'<div class="lib-stat review-outcome">'+esc(detail.actual)+'</div>':'')+
      (!detail.same&&!sameOutcome?'<div class="lib-stat review-outcome">'+esc('При ходе '+g.bestSan+': '+detail.best.charAt(0).toLowerCase()+detail.best.slice(1))+'</div>':'')+
      (detail.playedTactic?'<div class="lib-stat review-reason">'+esc(detail.playedTactic)+'</div>':'')+
      (detail.bestTactic&&detail.bestTactic!==detail.playedTactic?'<div class="lib-stat review-outcome">'+esc('Вариант: '+detail.bestTactic)+'</div>':'')+
      (detail.missedText?'<div class="lib-stat review-reason">'+esc(detail.missedText)+'</div>':'');
     const actualPV=detail.refutation&&detail.refutation.trim().includes(' ')?detail.refutation:'';
     const explanation=actualPV?continuationHTML(actualPV,nodes[i].state,'review',i,i+':refutation',expanded.has(i+':refutation'),false,detail.refutationLabel,true):'';
     const chain=detail.bestCertificate?continuationHTML(detail.bestCertificate,nodes[i].state,'review',i,i+':chain',expanded.has(i+':chain'),false,'Как проходит взятие: ','best-tactic'):'';
     const missedLine=detail.missedPV&&detail.missedPV!==detail.bestCertificate&&!(pv||'').startsWith(detail.missedPV)?continuationHTML(detail.missedPV,nodes[i].state,'review',i,i+':missed',expanded.has(i+':missed'),false,'Комбинация: ','missed-tactic'):'';
     const label=g.type==='unverified'?'Нужна проверка':g.label==='Комбинационная возможность'?'Возможная комбинация':g.label;
     const bestLine=(!detail.same||String(pv||'').includes(' '))?continuationHTML(pv,nodes[i].state,'review',i,i+':best',expanded.has(i+':best'),false,detail.bestLabel):'';
     return '<div class="lib-group review-entry" data-review-group="'+i+'" data-quality="'+g.category+'"><div class="lib-head"><button class="review-detail" data-review-index="'+i+'"><span class="ai-mv">'+esc(title)+'</span><span>'+esc(label)+'</span></button><button class="nt-btn" data-review-examples="'+i+'" title="Найти лучший ход в библиотеке" aria-label="Найти '+esc(g.bestSan)+' в библиотеке"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M3 5h6a3 3 0 0 1 3 3v13a3 3 0 0 0-3-3H3zM21 5h-6a3 3 0 0 0-3 3v13a3 3 0 0 1 3-3h6z"/></svg></button></div>'+details+explanation+chain+missedLine+bestLine+'</div>';
 }
 function controls(){
   const errors=(report?.rows||[]).some(x=>isError(x?.grade));
   $('#review-pause').disabled=!running;$('#review-run').disabled=running||loading||history.isEmpty;
   $('#review-detail').disabled=running||loading||history.isEmpty;$('#review-deep').disabled=running||loading||history.isEmpty;
   $('#review-next-error').disabled=!errors;$('#review-next-error').hidden=!errors;
 }
 function draw(){
   const rows=report?.rows||[];
   const expanded=new Set([...list.querySelectorAll('details[open]')].map(el=>el.dataset.pvKey));
   list.innerHTML=rows.map((r,i)=>rowHTML(r,i,expanded)).join('');
   drawSummary();syncSelection();onBoardUpdate?.();controls();;
   if(report?.complete&&!list.children.length)list.innerHTML='<div class="lib-empty">Нет ходов отмечаемых категорий</div>';
 }
 function drawRow(i){
   const existing=list.querySelector('[data-review-group="'+i+'"]');
   const expanded=new Set([...(existing?.querySelectorAll('details[open]')||[])].map(el=>el.dataset.pvKey));
   const html=rowHTML(report?.rows[i],i,expanded);
   if(html){
     const t=document.createElement('template');t.innerHTML=html;const newRow=t.content.firstElementChild;
     if(existing)existing.replaceWith(newRow);
     else {list.querySelector('.lib-empty')?.remove();const after=[...list.children].find(el=>Number(el.dataset.reviewGroup)>i);list.insertBefore(newRow,after||null);}
   }else existing?.remove();
   if(nodes[i+1])history.updateReviewGrade(nodes[i+1],report.rows[i]?.grade||null);
   drawSummary();syncSelection();onBoardUpdate?.();controls();;
 }
 async function load(mode,write=false){
   const token=++generation,line=mainLine(history.root),opts=optsFor(mode);
   const ctx=line.map((_,i)=>tacticalContextFor(line,i));
   const pk=await Promise.all(line.map(n=>reviewPositionKey(n.state,opts)));
   const gk=await Promise.all(line.map((n,i)=>reviewGradeKey(pk[i],line[i+1]?.move,ctx[i])));
   const [pr,gr]=await Promise.all([idbGetMany('kv',pk),idbGetMany('kv',gk)]);
   const pos=pr.map(x=>x?.value||null),rows=gr.map(x=>x?.value||null),migrated=[];
   // R41 compact reports may still be useful, especially exact positions.
   // Only look at current rules/evaluator and identical game, not obsolete schemas.
   if(rows.some(r=>!r)){
     for(const m of ['deep','detail','quick']){
       const o=optsFor(m),k=await reviewKey(line,o,m+':r22'),meta=(await idbGet('kv',k))?.value;
       if(meta?.length!==line.length)continue;
       const legacy=await idbGetMany('kv',line.map((_,i)=>k+':'+i));
       for(let i=0;i<rows.length;i++){
         const old=legacy[i]?.value;if(rows[i]||old?.reviewRevision!==22||!old.baseDone)continue;
         rows[i]={...old,baseDone:false,grade:old.grade?{...old.grade,playedTactic:null,bestTactic:null,combo43:{played:{ok:false},best:{ok:false},missed:null}}:null,level:reviewLevel(m),positionBudget:old.verification?verificationOptions(o,m).timeMs:o.timeMs};
         migrated.push({key:gk[i],value:rows[i]});
         // An old exact report stores certified evidence for every root move;
         // recover a complete raw result without running the engine again.
         const r=old.result;
         if(!pos[i]&&(r.exact||r.over)&&(r.over||(r.evidence||[]).length===r.rootCount)){
           const sign=line[i].state.turn==='w'?1:-1;
           const allLines=r.over?[]:rankRecommendations(r.evidence,sign,r.directFact||r.fact);
           pos[i]={raw:{...r,turn:line[i].state.turn,allLines,completedRounds:[]},budget:rows[i].positionBudget,targetDepth:o.depth};
           migrated.push({key:pk[i],value:pos[i]});
         }
       }
     }
   }
   const current=mainLine(history.root);
   if(token!==generation||line.length!==current.length||line.some((n,i)=>n!==current[i]))return false;
   if(write&&migrated.length)await idbBulkPut('kv',migrated);
   const latest=mainLine(history.root);if(token!==generation||line.length!==latest.length||line.some((n,i)=>n!==latest[i]))return false;
   nodes=line;positions=pos;positionKeys=pk;gradeKeys=gk;contexts=ctx;
   report={mode,opts,rows,complete:rows.every(r=>r?.baseDone)};active=true;
   mark();draw();setProgress(rows.filter(r=>r?.baseDone).length,nodes.length);
   if(report.complete)$('#review-progress-label').textContent='Разбор завершён';
   else if(rows.some(Boolean))$('#review-progress-label').textContent='Сохранённые результаты · можно продолжить';
   return true;
 }
 async function saveRow(i){
   const entries=[{key:gradeKeys[i],value:report.rows[i]}];
   if(positions[i])entries.push({key:positionKeys[i],value:positions[i]});
   await idbBulkPut('kv',entries);
 }
 let requestTimer=null;
 function requestPositionOnce(i,opts,token,plan){
   return new Promise((resolve,reject)=>{
     if(!worker)worker=new Worker('js/ai-worker.js',{type:'module'});
     const id=++request,w=worker;
     const finish=(fn,v)=>{clearTimeout(requestTimer);requestTimer=null;pendingReject=null;fn(v);};
     const fail=e=>finish(reject,e instanceof Error?e:new Error(String(e)));
     pendingReject=fail;
     // Separate a missing response from an ordinary time-limited calculation.
     requestTimer=setTimeout(()=>fail(new Error('Движок не отвечает')),Math.max(5000,opts.timeMs+15000));
     w.onerror=e=>fail(new Error(e.message||'Ошибка воркера'));
     w.onmessage=e=>{
       const d=e.data||{};
       if(d.id!==id||token!==generation||worker!==w)return;
       if(d.type==='progress'){if(stage)setProgress(stage.done+(stage.phase||0)+d.percent/200,stage.total,d.nodes);return;}
       if(d.error)fail(new Error(d.error));
       else if(d.review){if(d.review.grade&&nodes[i+1])d.review.grade=decorateGrade?.(d.review.grade,nodes[i].state,nodes[i+1].move)||d.review.grade;finish(resolve,d.review);}
     };
     try{w.postMessage({id,type:'review',state:nodes[i].state,after:nodes[i+1]?.state||null,playedMove:nodes[i+1]?.move||null,tacticalContext:contexts[i],opts:{...opts,timeMs:Math.max(1,plan.budget),gradingTimeMs:opts.timeMs,reviewMode:report.mode,resumeAnalysis:plan.search?positions[i]?.raw:null,reuseAnalysis:!plan.search?positions[i]?.raw:null}});}catch(e){fail(e);}
   });
 }
 async function requestPosition(i,opts,token,plan){
   try{return await requestPositionOnce(i,opts,token,plan);}
   catch(e){if(token!==generation)throw e;releaseWorker();return await requestPositionOnce(i,opts,token,plan);}
 }
 function releaseWorker(){clearTimeout(requestTimer);requestTimer=null;worker?.terminate();worker=null;}
 function pause(){
   if(!running)return;
   const done=stage?.done??report?.rows.filter(Boolean).length??0,total=stage?.total??nodes.length;running=false;stage=null;generation++;releaseWorker();pendingReject?.(new Error('paused'));pendingReject=null;
   draw();setProgress(done,total);
   $('#review-progress-label').textContent='Разбор остановлен';
   onUpdate();
 }
 async function run(mode){
   if(running||loading||history.isEmpty)return;
   loading=true;starting=true;stopLive();$('#review-progress-label').textContent='Подготовка разбора';draw();let loaded=false;const root=history.root,begin=++generation;
   try{await timed(Promise.resolve(beforeRun?.()));if(history.root===root&&begin===generation)loaded=await timed(load(mode,true));}catch(e){generation++;$('#review-progress-label').textContent='Ошибка: '+e.message;}finally{loading=false;starting=false;draw();}
   if(!loaded||!belongs()){onUpdate();return;}
   const opts=report.opts,level=reviewLevel(mode);
   const todo=report.rows.map((row,i)=>({i,plan:reviewPlan(row,positions[i],report.rows[i-1],opts,mode)})).filter(x=>x.plan.work);
   if(!todo.length){report.complete=report.rows.every(r=>r?.baseDone);mark();draw();setProgress(nodes.length,nodes.length);$('#review-progress-label').textContent='Разбор завершён';onUpdate();return;}
   running=true;draw();const token=++generation;
   try{
     stage={done:0,total:todo.length,refine:report.rows.some(r=>r?.baseDone)};setProgress(0,todo.length);
     for(const {i} of todo){
       if(token!==generation)break;
       // Re-read the in-memory plan after earlier positions have been refined.
       let prior=report.rows[i],plan=reviewPlan(prior,positions[i],report.rows[i-1],opts,mode);
       stage.phase=0;
       if(plan.work){
         const next=await requestPosition(i,opts,token,plan);
         if(token!==generation)break;
         const {raw,...compact}=next;
         if(raw&&usable(raw))positions[i]={raw,budget:plan.spent+(plan.search?plan.budget:0),targetDepth:opts.depth};
         const merged=prior?.reviewRevision===22?reconcileReview(prior,compact,{...opts,turn:nodes[i].state.turn}):compact;
         report.rows[i]=prior={...merged,level:Math.max(prior?.level||0,level),baseDone:usable(merged.result),positionBudget:positions[i]?.budget??plan.spent,verification:merged.verification||prior?.verification||null};
         await saveRow(i);if(token!==generation)break;
         // Newly detected critical moves may need additional time. Reuse the complete
         // root round and use only the remaining budget instead of starting again.
         const extra=reviewPlan(prior,positions[i],report.rows[i-1],opts,mode);
         if(extra.search&&criticalReview(prior,report.rows[i-1],mode)){
           stage.phase=.5;const next=await requestPosition(i,opts,token,extra);
           if(token!==generation)break;
           const {raw,...compact}=next;
           if(raw&&usable(raw))positions[i]={raw,budget:extra.spent+extra.budget,targetDepth:opts.depth};
           const merged=reconcileReview(prior,compact,{...opts,turn:nodes[i].state.turn});
           report.rows[i]={...merged,level,baseDone:usable(merged.result),positionBudget:positions[i]?.budget??extra.spent};
           await saveRow(i);if(token!==generation)break;
         }
       }
       stage.done++;drawRow(i);setProgress(stage.done,stage.total);
     }
     if(token===generation){stage=null;report.complete=report.rows.every(row=>row?.baseDone);setProgress(report.rows.filter(r=>r?.baseDone).length,nodes.length);$('#review-progress-label').textContent=report.complete?'Разбор завершён':'Есть позиции без завершённой глубины · повторите разбор';}
   }catch(e){if(token===generation)$('#review-progress-label').textContent='Разбор прерван: '+e.message;}
   finally{if(token===generation){running=false;releaseWorker();drawSummary();controls();syncSelection();onBoardUpdate?.();if(report?.complete&&!list.children.length)list.innerHTML='<div class="lib-empty">Нет ходов отмечаемых категорий</div>';onUpdate();}}
 }
 function select(i){
   if(!belongs()||!nodes[i+1])return;
   active=true;onSelect(nodes[i]);syncSelection(true);
 }
 function nextError(){
   if(!belongs()||!report){open();return;}
   const start=nodes.indexOf(history.current);
   const errors=report.rows.map((r,i)=>isError(r?.grade)?i:-1).filter(i=>i>=0);
   const next=errors.find(i=>i>start)??errors[0];if(next!==undefined)select(next);else open();
 }
 async function open(){
   if(running||loading){draw();return;}
   if(!belongs()||!report){
     loading=true;draw();
     try{
       await timed(load('deep'));
     }catch(e){generation++;$('#review-progress-label').textContent='Ошибка: '+e.message;}
     finally{loading=false;controls();}
   }
   mark();draw();
 }
 $('#review-run').addEventListener('click',()=>run('quick'));
 $('#review-detail').addEventListener('click',()=>run('detail'));
 $('#review-deep').addEventListener('click',()=>run('deep'));
 $('#review-pause').addEventListener('click',pause);
 $('#review-next-error').addEventListener('click',nextError);
 list.addEventListener('click',e=>{const missed=e.target.closest('[data-review-missed-tactic]');if(missed){const i=Number(missed.dataset.reviewMissedTactic),g=report?.rows[i]?.grade;if(belongs()&&nodes[i]&&g?.combo43?.missed?.cert?.pv)onAlternative?.(nodes[i],g.combo43.missed.cert.pv);return;}const chain=e.target.closest('[data-review-best-tactic]');if(chain){const i=Number(chain.dataset.reviewBestTactic),g=report?.rows[i]?.grade;const pv=g?.combo43?.best?.ok?g.combo43.best.pv:g?.bestTactic?.pv;if(belongs()&&nodes[i]&&pv)onAlternative?.(nodes[i],pv);return;}const refutation=e.target.closest('[data-review-refutation]');if(refutation){const i=Number(refutation.dataset.reviewRefutation),g=report?.rows[i]?.grade;if(belongs()&&nodes[i]&&g){const pv=reviewText(g,nodes[i].state.turn).refutation;if(pv)onAlternative?.(nodes[i],pv);}return;}const alt=e.target.closest('[data-review-alternative]');if(alt){const i=Number(alt.dataset.reviewAlternative),g=report?.rows[i]?.grade;if(belongs()&&nodes[i]&&g)onAlternative?.(nodes[i],g.bestPV||g.bestSan);return;}const ref=e.target.closest('[data-review-examples]');if(ref){const i=Number(ref.dataset.reviewExamples);if(belongs()&&nodes[i])onExamples?.(nodes[i],report.rows[i].grade.bestSan);return;}const el=e.target.closest('[data-review-index]');if(el)select(Number(el.dataset.reviewIndex));});
 return {
   open, nextError, stop(){if(running)pause();else if(starting||loading){generation++;starting=false;loading=false;releaseWorker();pendingReject?.(new Error('paused'));pendingReject=null;draw();}}, get running(){return running;},get busy(){return starting||running;},
   navigate(){if(nodes.length&&!belongs()){pause();generation++;active=false;report=null;nodes=[];positions=[];positionKeys=[];gradeKeys=[];contexts=[];draw();setProgress(0,0);}else if(report)syncSelection(true);if(!panel.hidden&&!report&&!loading)open();},
   lookup(node){if(!active||!report||!belongs())return null;const i=nodes.indexOf(node);if(i<0)return null;const fresh=r=>r?.reviewRevision===22&&r.baseDone?r:null;return {result:fresh(report.rows[i])?.result,grade:i>0?fresh(report.rows[i-1])?.grade:null};},
   boardMoves(node){if(!report||!belongs())return null;const i=nodes.indexOf(node);if(i<0||!nodes[i+1])return null;const row=report.rows[i]?.reviewRevision===22&&report.rows[i]?.baseDone?report.rows[i]:null;return {played:nodes[i+1].move,best:row?.grade?.bestMove||((row?.result?.depth||row?.result?.exact)?row.result.lines?.[0]?.move:null)};},
   deactivate(){active=false;if(report&&!running)$('#review-progress-label').textContent='Настройки изменены · показан предыдущий разбор';},
   resetForEvaluator(){running=false;stage=null;generation++;releaseWorker();pendingReject?.(new Error('evaluator changed'));pendingReject=null;active=false;report=null;nodes=[];positions=[];positionKeys=[];gradeKeys=[];contexts=[];draw();setProgress(0,0);},
 };
}
