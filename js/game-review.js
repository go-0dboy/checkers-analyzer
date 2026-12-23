import {mainLine,reviewKey,positionKey} from './analysis-cache.js';
import {idbGet,idbPut} from './idb.js';
import {isError,displayScore,visibleGrade,REVIEW_QUALITY} from './move-quality.js';
import {moveToString} from './rules.js';
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function reviewOptions(opts,mode){
 const budget=opts.timeMs;const timeMs=mode==='quick'?Math.min(700,Math.max(1,Math.floor(budget/3))):mode==='deep'?Math.min(10000,budget*3):budget;
 return {...opts,lines:Math.max(3,opts.lines),timeMs};
}
export function initGameReview({history,getOptions,stopLive,decorateGrade,onUpdate,onSelect,onExamples,beforeRun}){
 const panel=$('#review-panel'),list=$('#review-list'),progress=$('#review-progress'),summary=$('#review-summary');
 let report=null,nodes=[],running=false,worker=null,request=0,generation=0,persistKey=null,active=false;
 let pendingReject=null,stage=null,loading=false;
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
   for(let i=1;i<nodes.length;i++)nodes[i].reviewGrade=report?.rows[i-1]?.grade||null;
   history.render();
 }
 function resetMarks(){for(const n of mainLine(history.root))n.reviewGrade=null;}
 function draw(){
   const rows=report?.rows||[];
   const done=rows.filter(x=>x?.result).length;
   const errors=rows.filter(x=>isError(x?.grade)).length;
   const w=rows.filter((x,i)=>nodes[i]?.state.turn==='w'&&isError(x?.grade)).length;
   const b=rows.filter((x,i)=>nodes[i]?.state.turn==='b'&&isError(x?.grade)).length;
   summary.textContent=report?('Позиций: '+done+' · плохих ходов: '+errors+' (белые '+w+', чёрные '+b+')'):'';
   if(report){
     const counts=Object.keys(REVIEW_QUALITY).map(type=>({type,w:rows.filter((r,i)=>visibleGrade(r?.grade)?.category===type&&nodes[i].state.turn==='w').length,b:rows.filter((r,i)=>visibleGrade(r?.grade)?.category===type&&nodes[i].state.turn==='b').length}));
     summary.insertAdjacentHTML('beforeend','<div class="review-counts">'+counts.map(c=>'<span class="review-category" data-quality="'+c.type+'">'+REVIEW_QUALITY[c.type].label+' <em>'+c.w+' / '+c.b+'</em></span>').join('')+'</div>');
   }
   list.innerHTML=rows.map((r,i)=>{
     const g=visibleGrade(r?.grade);if(!g||!nodes[i+1])return '';
     const move=moveToString(nodes[i+1].move),title=Math.floor((nodes[i].state.plies||0)/2+1)+(nodes[i].state.turn==='w'?'.':'…')+' '+move;
     return '<div class="review-entry" data-quality="'+g.category+'"><button class="review-detail" data-review-index="'+i+'"><span>'+esc(title)+'</span><span>'+esc(g.label)+'</span><small>Лучший: '+esc(g.bestSan)+' · '+displayScore(g.playedWhite)+' → '+displayScore(g.bestWhite)+' · '+(g.exact?'точно':'гл. '+g.depth)+'</small></button><button class="nt-btn" data-review-examples="'+i+'" title="Найти лучший ход в библиотеке" aria-label="Найти '+esc(g.bestSan)+' в библиотеке"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M3 5h6a3 3 0 0 1 3 3v13a3 3 0 0 0-3-3H3zM21 5h-6a3 3 0 0 0-3 3v13a3 3 0 0 1 3-3h6z"/></svg></button></div><details class="review-variants"><summary>Продолжения</summary><div>Лучший: '+esc(g.bestPV||g.bestSan)+'</div><div>Сыгранный: '+esc(g.playedPV||move)+'</div></details>';

   }).join('');
   if(report?.complete&&!list.children.length)list.innerHTML='<div class="lib-empty">Нет ходов отмечаемых категорий</div>';
   $('#review-pause').disabled=!running;$('#review-run').disabled=running||loading||history.isEmpty;
   $('#review-detail').disabled=running||loading||history.isEmpty;$('#review-deep').disabled=running||loading||history.isEmpty;
   $('#review-next-error').disabled=!errors;$('#review-next-error').hidden=!errors;
 }
 async function load(mode){
   const token=++generation;
   resetMarks();nodes=mainLine(history.root);report=null;
   const opts=optsFor(mode);
   const key=await reviewKey(nodes,opts,mode);
   let saved=await idbGet('kv',key).catch(()=>null);
   if(!saved){
     const oldOpts={...getOptions(),lines:Math.max(3,getOptions().lines),timeMs:mode==='quick'?Math.min(700,getOptions().timeMs):getOptions().timeMs};
     const legacyMode=mode==='quick'?'quick':'deep';
     if(mode!=='deep'){
       const legacy=await idbGet('kv',await reviewKey(nodes,oldOpts,legacyMode)).catch(()=>null);
       if(legacy?.value?.rows?.length===nodes.length)saved={value:{...legacy.value,mode,opts}};
     }
   }
   if(!saved&&mode!=='quick'){
     const lower=mode==='deep'?['detail','legacy-detail','quick']:['quick'];
     for(const previous of lower){
       const oldKey=await reviewKey(nodes,optsFor(previous==='legacy-detail'?'detail':previous),previous==='legacy-detail'?'deep':previous),q=await idbGet('kv',oldKey).catch(()=>null);
       if(q?.value?.rows?.length===nodes.length&&q.value.rows.some(Boolean)){saved={value:{...q.value,mode,opts,complete:false,deepDone:[]}};break;}
     }
   }
   if(token!==generation||!belongs())return false;
   persistKey=key;
   report=saved?.value?.rows?.length===nodes.length?saved.value:{mode,opts,rows:Array(nodes.length).fill(null),deepDone:[],complete:false};
   active=true;mark();draw();setProgress(report.rows.filter(Boolean).length,nodes.length);
   return true;
 }
 async function save(){
   if(!report||!persistKey)return;
   await idbPut('kv',{key:persistKey,value:report});
 }
 function requestPosition(i,opts,token){
   return new Promise((resolve,reject)=>{
     if(!worker){worker=new Worker('js/ai-worker.js',{type:'module'});}
     const id=++request;pendingReject=reject;
     worker.onerror=e=>{pendingReject=null;reject(new Error(e.message||'Ошибка воркера'));};
     worker.onmessage=e=>{
       const d=e.data||{};
       if(d.id!==id||token!==generation)return;
       if(d.type==='progress'){if(stage){setProgress(stage.done+d.percent/100,stage.total,d.nodes);$('#review-progress-label').textContent='Уточнение · '+Math.floor(stage.done)+' / '+stage.total+' · '+d.nodes.toLocaleString()+' узл.';}else setProgress(Math.min(nodes.length,report.rows.filter(Boolean).length+d.percent/100),nodes.length,d.nodes);return;}
       pendingReject=null;
       if(d.error)reject(new Error(d.error));else if(d.review){if(d.review.grade&&nodes[i+1])d.review.grade=decorateGrade?.(d.review.grade,nodes[i].state,nodes[i+1].move)||d.review.grade;resolve(d.review);}
     };
     worker.postMessage({id,type:'review',state:nodes[i].state,after:nodes[i+1]?.state||null,opts});
   });
 }
 function releaseWorker(){worker?.terminate();worker=null;}
 function pause(){
   if(!running)return;
   running=false;stage=null;generation++;releaseWorker();pendingReject?.(new Error('paused'));pendingReject=null;
   draw();setProgress(report?.rows.filter(Boolean).length||0,nodes.length);
   $('#review-progress-label').textContent='Разбор остановлен';
   onUpdate();
 }
 async function run(mode){
   if(running||loading||history.isEmpty)return;
   loading=true;draw();let loaded=false;
   try{await beforeRun?.();loaded=await load(mode);}catch(e){$('#review-progress-label').textContent='Ошибка: '+e.message;}finally{loading=false;draw();}
   if(!loaded)return;
   if(!belongs())return;
   stopLive();running=true;draw();const token=++generation;
   try{

     for(let i=0;i<nodes.length&&token===generation;i++){
       if(!report.rows[i]){
         report.rows[i]=await requestPosition(i,report.opts,token);
         if(mode!=='quick')report.deepDone.push(i);
         await save();if(token!==generation)break;mark();draw();
       }
       setProgress(i+1,nodes.length);
     }
     if(mode!=='quick'&&token===generation){
       const candidates=report.rows.map((row,i)=>({row,i})).filter(({row,i})=>row&&!row.result.exact&&!row.result.over&&!report.deepDone.includes(i)&&row.result.depth<report.opts.depth);
       stage={done:0,total:candidates.length};
       for(const {i} of candidates){
         if(token!==generation)break;
         $('#review-progress-label').textContent='Уточнение '+(i+1)+' / '+nodes.length;
         const result=await requestPosition(i,report.opts,token);
         // Never replace a completed result with a shallow static fallback.
         if(result.result.exact||result.result.depth>=report.rows[i].result.depth){report.rows[i]=result;}
         report.deepDone.push(i);stage.done++;await save();if(token!==generation)break;mark();draw();
       }
     }
     stage=null;
     if(token===generation){report.complete=true;await save();setProgress(nodes.length,nodes.length);$('#review-progress-label').textContent='Разбор завершён · '+nodes.length+' позиций';}
   }catch(e){if(token===generation)$('#review-progress-label').textContent='Разбор прерван: '+e.message;}
   finally{if(token===generation){running=false;releaseWorker();draw();onUpdate();}}
 }
 function select(i){
   if(!belongs()||!nodes[i+1])return;
   active=true;onSelect(nodes[i+1]);list.querySelectorAll('[data-review-index]').forEach(el=>el.setAttribute('aria-current',String(Number(el.dataset.reviewIndex)===i)));
 }
 function nextError(){
   if(!belongs()||!report){open();return;}
   const start=Math.max(0,nodes.indexOf(history.current));
   const errors=report.rows.map((r,i)=>isError(r?.grade)?i:-1).filter(i=>i>=0);
   const next=errors.find(i=>i>=start)??errors[0];if(next!==undefined)select(next);else open();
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
   draw();
 }
 $('#review-run').addEventListener('click',()=>run('quick'));
 $('#review-detail').addEventListener('click',()=>run('detail'));
 $('#review-deep').addEventListener('click',()=>run('deep'));
 $('#review-pause').addEventListener('click',pause);
 $('#review-next-error').addEventListener('click',nextError);
 list.addEventListener('click',e=>{const ref=e.target.closest('[data-review-examples]');if(ref){const i=Number(ref.dataset.reviewExamples);if(belongs()&&nodes[i])onExamples?.(nodes[i],report.rows[i].grade.bestSan);return;}const el=e.target.closest('[data-review-index]');if(el)select(Number(el.dataset.reviewIndex));});
 return {
   open, nextError, get running(){return running;},
   navigate(){if(nodes.length&&!belongs()){pause();generation++;active=false;report=null;nodes=[];persistKey=null;draw();setProgress(0,0);}else if(report)mark();if(!panel.hidden&&!report&&!loading)open();},
   lookup(node){if(!active||!report||!belongs())return null;const i=nodes.indexOf(node);if(i<0)return null;return {result:report.rows[i]?.result,grade:i>0?report.rows[i-1]?.grade:null};},
   deactivate(){active=false;},
 };
}
