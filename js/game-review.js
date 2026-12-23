import {mainLine,reviewKey,positionKey} from './analysis-cache.js';
import {idbGet,idbPut} from './idb.js';
import {isError,displayScore,whiteShare,QUALITY} from './move-quality.js';
import {moveToString} from './rules.js';
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function initGameReview({history,getOptions,stopLive,decorateGrade,onUpdate,onSelect}){
 const modal=$('#review-modal'),list=$('#review-list'),progress=$('#review-progress'),summary=$('#review-summary');
 let report=null,nodes=[],running=false,worker=null,request=0,generation=0,persistKey=null,active=false;
 let pendingReject=null,stage=null,loading=false;
 const optsFor=mode=>({...getOptions(),lines:Math.max(3,getOptions().lines),timeMs:mode==='quick'?Math.min(700,getOptions().timeMs):getOptions().timeMs});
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
   summary.textContent=report?('Позиций: '+done+' · ошибок и неточностей: '+errors+' (белые '+w+', чёрные '+b+')'):'';
   if(report){
     const counts=Object.keys(QUALITY).map(type=>({type,w:rows.filter((r,i)=>r?.grade?.type===type&&nodes[i].state.turn==='w').length,b:rows.filter((r,i)=>r?.grade?.type===type&&nodes[i].state.turn==='b').length})).filter(x=>x.w||x.b);
     summary.insertAdjacentHTML('beforeend','<div class="review-counts">'+counts.map(c=>'<span><b class="move-quality '+QUALITY[c.type].cls+'">'+QUALITY[c.type].symbol+'</b> '+QUALITY[c.type].label+' <em>'+c.w+' / '+c.b+'</em></span>').join('')+'</div>');
   }
   const points=rows.map((r,i)=>r?.result?[(i/Math.max(1,nodes.length-1))*320,80-whiteShare(r.result.scoreWhite)*.8]:null).filter(Boolean);
   $('#review-graph').innerHTML='<path d="M0 40H320" class="review-axis"/>'+ (points.length?'<polyline points="'+points.map(p=>p.join(',')).join(' ')+'" class="review-curve"/>':'');
   list.innerHTML=rows.map((r,i)=>{
     if(!r?.grade||!nodes[i+1])return '';
     const g=r.grade;
     return '<button class="review-row '+esc(g.cls)+'" data-review-index="'+i+'"><span>'+Math.floor((nodes[i].state.plies||0)/2+1)+(nodes[i].state.turn==='w'?'.':'…')+' '+esc(moveToString(nodes[i+1].move))+'</span><span>'+esc(g.symbol)+' '+esc(g.label)+'</span><small>Лучше: '+esc(g.bestSan)+' · '+displayScore(g.playedWhite)+' → '+displayScore(g.bestWhite)+'</small></button>';
   }).join('');
   $('#review-pause').disabled=!running;$('#review-run').disabled=running||loading;
   $('#review-deep').disabled=running||loading;
   $('#review-next-error').disabled=!errors;
 }
 async function load(mode){
   const token=++generation;
   resetMarks();nodes=mainLine(history.root);
   const opts=optsFor(mode);
   const key=await reviewKey(nodes,opts,mode);
   let saved=await idbGet('kv',key).catch(()=>null);
   if(!saved&&mode==='deep'){const quickKey=await reviewKey(nodes,optsFor('quick'),'quick');const q=await idbGet('kv',quickKey).catch(()=>null);if(q?.value?.rows?.length===nodes.length)saved={value:{...q.value,mode:'deep',opts,complete:false,deepDone:[]}};}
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
   onUpdate();
 }
 async function run(mode){
   if(running||loading||history.isEmpty)return;
   loading=true;draw();let loaded=false;
   try{loaded=await load(mode);}finally{loading=false;draw();}
   if(!loaded)return;
   if(!belongs())return;
   stopLive();running=true;draw();const token=++generation;
   try{
     const quick={...report.opts,timeMs:Math.min(700,report.opts.timeMs)};
     for(let i=0;i<nodes.length&&token===generation;i++){
       if(!report.rows[i]){
         report.rows[i]=await requestPosition(i,quick,token);
         await save();if(token!==generation)break;mark();draw();
       }
       setProgress(i+1,nodes.length);
     }
     if(mode==='deep'&&token===generation){
       const candidates=report.rows.map((row,i)=>({row,i})).filter(({row,i})=>row&&(isError(row.grade)||!row.grade&&i<nodes.length-1||row.result.depth<2&&!row.result.exact&&!row.result.over)&&!report.deepDone.includes(i));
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
   active=true;modal.hidden=true;onSelect(nodes[i+1]);
 }
 function nextError(){
   if(!belongs()||!report){open();return;}
   const start=Math.max(0,nodes.indexOf(history.current));
   const errors=report.rows.map((r,i)=>isError(r?.grade)?i:-1).filter(i=>i>=0);
   const next=errors.find(i=>i>=start)??errors[0];if(next!==undefined)select(next);else open();
 }
 async function open(){
   modal.hidden=false;
   if(running||loading){draw();return;}
   if(!belongs()||!report){
     loading=true;draw();
     try{
       const loaded=await load('deep');
       if(loaded&&!report?.rows.some(Boolean))await load('quick');
     }catch(e){$('#review-progress-label').textContent='Ошибка: '+e.message;}
     finally{loading=false;}
   }
   draw();
 }
 $('#review-open').addEventListener('click',open);
 $('#review-run').addEventListener('click',()=>run('quick'));
 $('#review-deep').addEventListener('click',()=>run('deep'));
 $('#review-pause').addEventListener('click',pause);
 $('#review-next-error').addEventListener('click',nextError);
 list.addEventListener('click',e=>{const el=e.target.closest('[data-review-index]');if(el)select(Number(el.dataset.reviewIndex));});
 modal.addEventListener('click',e=>{if(e.target===modal||e.target.closest('[data-close]'))modal.hidden=true;});
 return {
   open, nextError, get running(){return running;},
   navigate(){if(report&&!belongs()){pause();active=false;report=null;nodes=[];persistKey=null;}else if(report)mark();},
   lookup(node){if(!active||!report||!belongs())return null;const i=nodes.indexOf(node);if(i<0)return null;return {result:report.rows[i]?.result,grade:i>0?report.rows[i-1]?.grade:null};},
   deactivate(){active=false;},
 };
}
