import {mainLine,reviewKey,positionKey} from './analysis-cache.js';
import {idbGet,idbPut,idbBulkPut} from './idb.js';
import {isError,visibleGrade,REVIEW_QUALITY,classifyMove} from './move-quality.js';
import {moveToString} from './rules.js';
import {MAX_ANALYSIS_TIME_MS} from './analysis-options.js';
import {formatOutcome,outcomeReason,explainCertificate} from './review-facts.js';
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
 if(isError(g)||['great','brilliant'].includes(g.type))return true;
 if(mode!=='deep')return false;
 const prev=previous?.result?.scoreWhite;
 return g.loss>=25||Math.abs(g.bestWhite)>90000||Math.abs(g.playedWhite)>90000||
   (Number.isFinite(prev)&&Math.abs(r.scoreWhite-prev)>=75);
}
export function verificationOptions(opts,mode){
 return {...opts,timeMs:Math.min(MAX_ANALYSIS_TIME_MS,Math.max(opts.timeMs+300,Math.ceil(opts.timeMs*(mode==='deep'?2:3))))};
}
function retainProofs(prior,next){
 if(!prior.grade||!next.grade)return next;
 const old=prior.grade,g={...next.grade},result={...next.result,lines:next.result.lines?.map(l=>({...l}))};
 const keep=(a,b)=>a?.verified&&(!b?.verified||a.shortest&&!b.shortest&&a.wdl===b.wdl);
 for(const [san,fact,pv,end] of [['bestSan','bestFact','bestPV','bestPVEnd'],['playedSan','playedFact','playedPV','playedPVEnd']]){
   if(old[san]!==g[san]||!keep(old[fact],g[fact]))continue;
   g[fact]=old[fact];
   if(old[end]==='terminal'){g[pv]=old[pv];g[end]=old[end];}
   for(const l of result.lines||[])if(l.san===g[san])l.fact=g[fact];
 }
 if(old.playedSan===g.playedSan&&!g.playedTactic)g.playedTactic=old.playedTactic;
 if(old.bestSan===g.bestSan&&!g.bestTactic)g.bestTactic=old.bestTactic;
 if(keep(prior.result.fact,result.fact)&&prior.result.fact.wdl===result.fact?.wdl)
   result.fact=prior.result.fact;
 // Reclassify a confirmed outcome change using the existing internal score
 // thresholds; a verified win may not disappear because a second timer ends.
 if(g.turn&&g.bestFact?.verified&&g.playedFact?.verified&&g.bestFact.wdl!==g.playedFact.wdl){
   const sign=g.turn==='w'?1:-1;
   const fact=f=>({...f,wdl:f.wdl*sign||0});
   const revised=classifyMove({best:sign*g.bestWhite,actual:sign*g.playedWhite,count:result.rootCount,exact:g.exact,bestFact:fact(g.bestFact),actualFact:fact(g.playedFact)});
   Object.assign(g,revised);
 }
 return {...next,grade:g,result};
}
export function reconcileReview(prior,next,opts){
 const a=prior.result,b=next.result;
 const comparable=b.exact||!a.exact&&b.depth>=a.depth&&(!prior.grade||!!next.grade);
 const use=comparable?retainProofs(prior,next):prior;
 const status=b.exact?'exact':!comparable||b.depth<=a.depth?'limited':prior.grade?.type===use.grade?.type?'confirmed':'revised';
 return {...use,verification:{status,depth:b.depth,initialDepth:a.depth}};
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
 const attr=kind==='review'?(refutation==='best-tactic'?'data-review-best-tactic':refutation?'data-review-refutation':'data-review-alternative'):'data-ai-alternative';
 const play=kind==='analysis'&&showPlay?'<button class="nt-btn" data-ai-play="'+Number(index)+'" title="Сыграть ход" aria-label="Сыграть ход"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5l12 7-12 7z"/></svg></button>':'';
 return '<div class="review-pv-row"><details data-pv-key="'+esc(key)+'"'+(opened?' open':'')+'><summary class="open-line review-pv">'+esc(label||(kind==='review'?'Лучший: ':''))+esc(formatReviewPV(text,state))+'</summary></details>'+play+'<button class="nt-btn" '+attr+'="'+Number(index)+'" title="Добавить вариант в нотацию" aria-label="Добавить вариант в нотацию"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h16m-6-6 6 6-6 6"/></svg></button></div>';
}
export function reviewText(g,turn){
 const reason=outcomeReason(g,turn);
 const same=g.playedSan===g.bestSan;
 const actual=formatOutcome(g.playedFact,g.playedWhite),best=formatOutcome(g.bestFact,g.bestWhite);
 const sign=turn==='w'?1:-1;
 const describe=(c,f,kind)=>{
   if(c?.sacrifice&&c.gain<0&&f?.verified&&f.wdl*sign===1)
     return 'Жертва '+(-c.gain)+' фиг. в первой цепочке → подтверждённый выигрыш';
   return explainCertificate(c,kind);
 };
 const playedTactic=describe(g.playedTactic,g.playedFact,'played');
 const bestTactic=!same?describe(g.bestTactic,g.bestFact,'best'):'';
 const refutation=(!same&&isError(g))?(g.playedPVEnd==='terminal'?g.playedPV:g.playedTactic?.gain<0?g.playedTactic.pv:g.playedPV):'';
 const bestCertificate=g.bestTactic?.pv||'';
 const separateBest=!!(same?playedTactic:bestTactic)&&bestCertificate.includes(' ')&&!(g.bestPV||'').startsWith(bestCertificate);
 return {reason,same,actual,best,playedTactic,bestTactic,refutation,bestCertificate:separateBest?bestCertificate:''};
}
export function initGameReview({history,getOptions,stopLive,decorateGrade,onUpdate,onSelect,onExamples,onAlternative,beforeRun,onBoardUpdate}){
 const panel=$('#review-panel'),list=$('#review-list'),progress=$('#review-progress'),summary=$('#review-summary');
 let report=null,nodes=[],running=false,worker=null,request=0,generation=0,persistKey=null,active=false;
 let pendingReject=null,stage=null,loading=false,starting=false,lastSelected=null;
 const optsFor=mode=>reviewOptions(getOptions(),mode);
 const setProgress=(done,total,n=0)=>{
   progress.max=Math.max(1,total);progress.value=done;
   $('#review-progress-label').textContent=Math.floor(done)+' / '+total+' · '+n.toLocaleString()+' узл.';
 };
 function belongs(){
   const line=mainLine(history.root);
   return nodes.length===line.length&&nodes.every((n,i)=>n===line[i]);
 }
 function mark(){
   if(!belongs())return;
   let changed=false;for(let i=1;i<nodes.length;i++){const g=report?.rows[i-1]?.grade||null;if(nodes[i].reviewGrade!==g){nodes[i].reviewGrade=g;changed=true;}}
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
 function draw(){
   const rows=report?.rows||[];
   const errors=rows.filter(x=>isError(x?.grade)).length;
   summary.textContent='';
   if(report){
     const counts=Object.keys(REVIEW_QUALITY).map(type=>({type,w:rows.filter((r,i)=>visibleGrade(r?.grade)?.category===type&&nodes[i].state.turn==='w').length,b:rows.filter((r,i)=>visibleGrade(r?.grade)?.category===type&&nodes[i].state.turn==='b').length}));
     summary.insertAdjacentHTML('beforeend','<div class="review-counts">'+counts.map(c=>'<span class="review-category" data-quality="'+c.type+'">'+REVIEW_QUALITY[c.type].label+' <em>'+c.w+' / '+c.b+'</em></span>').join('')+'</div>');
   }
   const expanded=new Set([...list.querySelectorAll('details[open]')].map(el=>el.dataset.pvKey));
   list.innerHTML=rows.map((r,i)=>{
     const g=visibleGrade(r?.grade);if(!g||!nodes[i+1])return '';
     const move=moveToString(nodes[i+1].move),title=Math.floor((nodes[i].state.plies||0)/2+1)+(nodes[i].state.turn==='w'?'.':'…')+' '+move;
     const pv=g.bestPV||g.bestSan;
     const detail=reviewText(g,nodes[i].state.turn);
     const details=(detail.reason?'<div class="lib-stat review-reason">'+esc(detail.reason)+'</div>':'')+
      '<div class="lib-stat review-outcome">'+esc(detail.same?detail.actual:'Этот ход: '+detail.actual)+'</div>'+
      (!detail.same?'<div class="lib-stat review-outcome">'+esc('Лучше: '+detail.best)+'</div>':'')+
      (detail.playedTactic?'<div class="lib-stat review-reason">'+esc(detail.playedTactic)+'</div>':'')+
      (detail.bestTactic?'<div class="lib-stat">'+esc('Лучший вариант: '+detail.bestTactic)+'</div>':'');
     const actualPV=detail.refutation&&detail.refutation.trim().includes(' ')?detail.refutation:'';
     const explanation=actualPV?continuationHTML(actualPV,nodes[i].state,'review',i,i+':refutation',expanded.has(i+':refutation'),false,'Почему ошибка: ',true):'';
     const chain=detail.bestCertificate?continuationHTML(detail.bestCertificate,nodes[i].state,'review',i,i+':chain',expanded.has(i+':chain'),false,'Проверенная цепочка: ','best-tactic'):'';
     const note=r.verification?.status==='confirmed'?' · перепроверено':r.verification?.status==='revised'?' · уточнено':r.verification?.status==='limited'?' · предел проверки':r.verification?.status==='at-limit'?' · предел глубины':criticalReview(r,rows[i-1],report.mode)?' · предварительно':'';
     return '<div class="lib-group review-entry" data-review-group="'+i+'" data-quality="'+g.category+'"><div class="lib-head"><button class="review-detail" data-review-index="'+i+'"><span class="ai-mv">'+esc(title)+'</span><span>'+esc(g.label)+'</span></button><button class="nt-btn" data-review-examples="'+i+'" title="Найти лучший ход в библиотеке" aria-label="Найти '+esc(g.bestSan)+' в библиотеке"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M3 5h6a3 3 0 0 1 3 3v13a3 3 0 0 0-3-3H3zM21 5h-6a3 3 0 0 0-3 3v13a3 3 0 0 1 3-3h6z"/></svg></button></div>'+details+'<div class="lib-stat">'+(g.exact?'точно в модели правил':'гл. '+g.depth)+esc(note)+(g.bestPVEnd==='unknown'?' · до границы базы':'')+ '</div>'+explanation+chain+continuationHTML(pv,nodes[i].state,'review',i,i+':best',expanded.has(i+':best'),false,!detail.bestCertificate&&detail.same&&g.playedTactic?.gain>0&&(g.playedTactic.sacrifice||g.playedTactic.laterCapture||g.playedTactic.taken>=2)?'Комбинация: ':'Лучший: ')+'</div>';

   }).join('');
   syncSelection();onBoardUpdate?.();
   if(report?.complete&&!list.children.length)list.innerHTML='<div class="lib-empty">Нет ходов отмечаемых категорий</div>';
   $('#review-pause').disabled=!running;$('#review-run').disabled=running||loading||history.isEmpty;
   $('#review-detail').disabled=running||loading||history.isEmpty;$('#review-deep').disabled=running||loading||history.isEmpty;
   $('#review-next-error').disabled=!errors;$('#review-next-error').hidden=!errors;
 }
 async function load(mode,write=false){
   const token=++generation;
   nodes=mainLine(history.root);report=null;
   const opts=optsFor(mode);
   const key=await reviewKey(nodes,opts,mode+':r16');
   const meta=(await idbGet('kv',key).catch(()=>null))?.value;
   let rows=Array(nodes.length).fill(null),complete=false;
   if(meta?.length===nodes.length){
     const records=await Promise.all(rows.map((_,i)=>idbGet('kv',key+':'+i)));
     rows=records.map(x=>x?.value||null);complete=!!meta.complete&&rows.every(r=>r?.reviewRevision===16&&r.baseDone);
   }
   if(!rows.some(Boolean)){
     // Preserve older reports as displayable seeds. Their data cannot
     // certify DTM or explanations; the new run refreshes them once.
     const previous=mode==='deep'?['deep','detail','quick']:mode==='detail'?['detail','quick']:['quick'];
     for(const m of previous){
       for(const suffix of (m===mode?[':r9','']:[':r16',':r9',''])){
         const oldKey=await reviewKey(nodes,optsFor(m),m+suffix);
         const old=(await idbGet('kv',oldKey).catch(()=>null))?.value;
         if(!old)continue;
         let found=null;
         if(suffix&&old.length===nodes.length)found=(await Promise.all(rows.map((_,i)=>idbGet('kv',oldKey+':'+i)))).map(x=>x?.value||null);
         else if(old.rows?.length===nodes.length)found=old.rows;
         if(found?.some(Boolean)){
           rows=found.map(r=>r?{...r,baseDone:false,verification:null}:null);
           break;
         }
       }
       if(rows.some(Boolean))break;
     }
     if(token!==generation||!belongs())return false;
     if(write)await idbBulkPut('kv',[{key,value:{mode,opts,length:nodes.length,complete:false}},...rows.flatMap((r,i)=>r?[{key:key+':'+i,value:r}]:[])]);
   }
   if(token!==generation||!belongs())return false;
   persistKey=key;report={mode,opts,rows,complete};active=true;mark();draw();setProgress(rows.filter(r=>r?.baseDone).length,nodes.length);
   if(report.complete)$('#review-progress-label').textContent='Разбор завершён · '+nodes.length+' позиций';
   else if(rows.some(r=>r&&r.reviewRevision!==16))$('#review-progress-label').textContent='Предыдущий разбор · обновите результаты';
   return true;
 }
 async function saveRow(i){
   if(report&&persistKey)await idbPut('kv',{key:persistKey+':'+i,value:report.rows[i]});
 }
 async function saveMeta(){
   if(report&&persistKey)await idbPut('kv',{key:persistKey,value:{mode:report.mode,opts:report.opts,length:nodes.length,complete:report.complete}});
 }
 function requestPosition(i,opts,token){
   return new Promise((resolve,reject)=>{
     if(!worker){worker=new Worker('js/ai-worker.js',{type:'module'});}
     const id=++request;pendingReject=reject;
     worker.onerror=e=>{pendingReject=null;reject(new Error(e.message||'Ошибка воркера'));};
     worker.onmessage=e=>{
       const d=e.data||{};
       if(d.id!==id||token!==generation)return;
       if(d.type==='progress'){if(stage){setProgress(stage.done+(stage.phase||0)+d.percent/200,stage.total,d.nodes);}else setProgress(Math.min(nodes.length,report.rows.filter(Boolean).length+d.percent/100),nodes.length,d.nodes);return;}
       pendingReject=null;
       if(d.error)reject(new Error(d.error));else if(d.review){if(d.review.grade&&nodes[i+1])d.review.grade=decorateGrade?.(d.review.grade,nodes[i].state,nodes[i+1].move)||d.review.grade;resolve(d.review);}
     };
     worker.postMessage({id,type:'review',state:nodes[i].state,after:nodes[i+1]?.state||null,playedMove:nodes[i+1]?.move||null,opts:{...opts,reviewMode:report.mode}});
   });
 }
 function releaseWorker(){worker?.terminate();worker=null;}
 function pause(){
   if(!running)return;
   const done=stage?.done??report?.rows.filter(Boolean).length??0;running=false;stage=null;generation++;releaseWorker();pendingReject?.(new Error('paused'));pendingReject=null;
   draw();setProgress(done,nodes.length);
   $('#review-progress-label').textContent='Разбор остановлен';
   onUpdate();
 }
 async function run(mode){
   if(running||loading||history.isEmpty)return;
   loading=true;starting=true;stopLive();$('#review-progress-label').textContent='Подготовка разбора';draw();let loaded=false;const root=history.root;
   try{await beforeRun?.();if(history.root===root)loaded=await load(mode,true);}catch(e){$('#review-progress-label').textContent='Ошибка: '+e.message;}finally{loading=false;starting=false;draw();}
   if(!loaded||!belongs()||report.complete){onUpdate();return;}
   running=true;draw();const token=++generation;
   try{
     const todo=report.rows.map((row,i)=>({row,i})).filter(({row,i})=>!row||!row.baseDone||row.reviewRevision!==16||(criticalReview(row,report.rows[i-1],mode)&&!row.verification));
     stage={done:nodes.length-todo.length,total:nodes.length};
     setProgress(stage.done,stage.total);
     for(const {i} of todo){
       if(token!==generation)break;
       let prior=report.rows[i];stage.phase=0;
       if(!prior||!prior.baseDone){
         const result=await requestPosition(i,report.opts,token);
         if(token!==generation)break;
         const useNew=!prior||prior.reviewRevision!==16||result.result.exact||!prior.result.exact&&result.result.depth>=prior.result.depth;
         prior=useNew?(prior?.reviewRevision===16?retainProofs(prior,result):result):prior;
         report.rows[i]=prior={...prior,baseDone:true,verification:null};
         await saveRow(i);if(token!==generation)break;
       }
       if(criticalReview(prior,report.rows[i-1],mode)&&!prior.verification){
         if(prior.result.depth>=report.opts.depth){
           report.rows[i]={...prior,verification:{status:'at-limit',depth:prior.result.depth}};
         }else{
           stage.phase=.5;const next=await requestPosition(i,verificationOptions(report.opts,mode),token);
           if(token!==generation)break;
           report.rows[i]={...reconcileReview(prior,next,report.opts),baseDone:true};
         }
         await saveRow(i);if(token!==generation)break;
       }
       stage.done++;mark();draw();setProgress(stage.done,stage.total);
     }
     if(token===generation){stage=null;report.complete=true;await saveMeta();if(token!==generation)return;setProgress(nodes.length,nodes.length);$('#review-progress-label').textContent='Разбор завершён · '+nodes.length+' позиций';}
   }catch(e){if(token===generation)$('#review-progress-label').textContent='Разбор прерван: '+e.message;}
   finally{if(token===generation){running=false;releaseWorker();draw();onUpdate();}}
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
       const loaded=await load('deep');
       if(loaded&&!report?.rows.some(Boolean)){await load('detail');if(!report?.rows.some(Boolean))await load('quick');}
     }catch(e){$('#review-progress-label').textContent='Ошибка: '+e.message;}
     finally{loading=false;}
   }
   mark();draw();
 }
 $('#review-run').addEventListener('click',()=>run('quick'));
 $('#review-detail').addEventListener('click',()=>run('detail'));
 $('#review-deep').addEventListener('click',()=>run('deep'));
 $('#review-pause').addEventListener('click',pause);
 $('#review-next-error').addEventListener('click',nextError);
 list.addEventListener('click',e=>{const chain=e.target.closest('[data-review-best-tactic]');if(chain){const i=Number(chain.dataset.reviewBestTactic),g=report?.rows[i]?.grade;if(belongs()&&nodes[i]&&g?.bestTactic?.pv)onAlternative?.(nodes[i],g.bestTactic.pv);return;}const refutation=e.target.closest('[data-review-refutation]');if(refutation){const i=Number(refutation.dataset.reviewRefutation),g=report?.rows[i]?.grade;if(belongs()&&nodes[i]&&g){const pv=reviewText(g,nodes[i].state.turn).refutation;if(pv)onAlternative?.(nodes[i],pv);}return;}const alt=e.target.closest('[data-review-alternative]');if(alt){const i=Number(alt.dataset.reviewAlternative),g=report?.rows[i]?.grade;if(belongs()&&nodes[i]&&g)onAlternative?.(nodes[i],g.bestPV||g.bestSan);return;}const ref=e.target.closest('[data-review-examples]');if(ref){const i=Number(ref.dataset.reviewExamples);if(belongs()&&nodes[i])onExamples?.(nodes[i],report.rows[i].grade.bestSan);return;}const el=e.target.closest('[data-review-index]');if(el)select(Number(el.dataset.reviewIndex));});
 return {
   open, nextError, get running(){return running;},get busy(){return starting||running;},
   navigate(){if(nodes.length&&!belongs()){pause();generation++;active=false;report=null;nodes=[];persistKey=null;draw();setProgress(0,0);}else if(report)syncSelection(true);if(!panel.hidden&&!report&&!loading)open();},
   lookup(node){if(!active||!report||!belongs())return null;const i=nodes.indexOf(node);if(i<0)return null;return {result:report.rows[i]?.result,grade:i>0?report.rows[i-1]?.grade:null};},
   boardMoves(node){if(!report||!belongs())return null;const i=nodes.indexOf(node);if(i<0||!nodes[i+1])return null;const row=report.rows[i];return {played:nodes[i+1].move,best:row?.grade?.bestMove||((row?.result?.depth||row?.result?.exact)?row.result.lines?.[0]?.move:null)};},
   deactivate(){active=false;},
 };
}
