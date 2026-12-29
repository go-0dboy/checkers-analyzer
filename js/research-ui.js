import {getLegalMoves,moveToString} from './rules.js';
import {mainLine} from './analysis-cache.js';
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const exact=b=>b[0]===b[1];
const phrase=v=>v===1?'Выигрыш':v===0?'Ничья':'Проигрыш';
function useful(row){
 if(!exact(row.bounds))return null;
 const value=row.bounds[0];if(value<0)return null;
 const known=row.moves.filter(m=>exact(m.bounds)&&m.bounds[0]===value);
 const played=row.moves.find(m=>m.san===row.played);
 const unique=known.length===1&&row.moves.length>1&&row.moves.every(m=>m===known[0]||m.bounds[1]<value);
 if(unique)return {title:value?'Единственный выигрышный ход':'Единственный ход на ничью',moves:known.map(m=>m.san)};
 if(played&&played.bounds[1]<value&&known.length)return {title:value?'Упущенный выигрыш':'Упущенная ничья',moves:known.map(m=>m.san)};
 if(!row.played&&known.length)return {title:value===0?'Ничья подтверждена':'Выигрыш подтверждён',moves:known.map(m=>m.san)};
 return null;
}
export function initResearchUI({history,stopLive,onUpdate,onSelect,ordinaryBusy,onBusy}){
 const controls=$('#research-controls'),toggle=$('#research-toggle'),start=$('#research-start'),pause=$('#research-pause'),limit=$('#research-limit'),status=$('#research-status'),bar=$('#research-progress'),list=$('#research-results');
 let worker=null,seq=0,nodes=[],rows=[],busy=false,pausing=false;
 const belongs=()=>{const line=mainLine(history.root);return line.length===nodes.length&&line.every((n,i)=>n===nodes[i]);};
 function sync(notify=true){start.disabled=busy||ordinaryBusy()||history.isEmpty;pause.disabled=!busy||pausing;limit.disabled=busy;toggle.disabled=busy||ordinaryBusy();if(notify)onBusy?.();}
 function updateSelection(){for(const el of list.querySelectorAll('[data-research-index]'))el.classList.toggle('active',nodes[Number(el.dataset.researchIndex)]===history.current);}
 function display(){
   list.innerHTML=rows.map(row=>{const u=useful(row);if(!u)return '';const n=nodes[row.i];if(!n)return '';
     const move=Math.floor(row.plies/2+1)+(row.turn==='w'?'.':'…')+' '+(row.played||'Позиция');
     return '<div class="lib-group review-entry" data-research-index="'+row.i+'"><button class="lib-move" type="button"><span class="ai-mv">'+esc(move)+'</span></button><div class="lib-stat review-reason">'+esc(u.title)+'</div><div class="lib-stat">'+esc(u.moves.join(', '))+'</div></div>';
   }).join('');updateSelection();onBusy?.();
 }
 function finish(message){busy=false;pausing=false;worker?.terminate();worker=null;if(message)status.textContent=message;sync();onUpdate?.();}
 function launch(inspect=false){
   if(busy||ordinaryBusy()||history.isEmpty)return;
   stopLive();nodes=mainLine(history.root);rows=[];display();busy=true;pausing=false;sync();
   status.textContent='Загрузка базы доказательств…';bar.value=0;bar.max=1;
   const id=++seq;worker=new Worker('js/research-worker.js',{type:'module'});
   worker.onerror=e=>finish('Исследование прервано: '+(e.message||'ошибка воркера'));
   worker.onmessage=e=>{
     const d=e.data;if(d.id!==id||id!==seq)return;
     if(!belongs()){worker?.postMessage({type:'pause'});return;}
     if(d.type==='error'){finish('Ошибка исследования: '+d.error);return;}
     rows=d.rows||[];display();bar.max=Math.max(1,d.target||1);bar.value=d.elapsed||0;
     const known=rows.filter(r=>exact(r.bounds)).length,referee=rows.some(r=>r.reason==='6.1.8.5-exception');
     status.textContent='Подтверждено '+known+' из '+rows.length+' позиций · '+Math.floor(d.elapsed/1000)+' с'+(referee?' · требуется судейское решение':'');
     if(d.type==='done')finish((d.inspect?'Сохранённые результаты. ':d.paused?'Пауза. ':d.blocked?'Лимит памяти. ':'Исследование завершено. ')+status.textContent);
   };
   worker.postMessage({id,type:'start',states:nodes.map(n=>n.state),budgetMs:Number(limit.value)*60000,inspect});
 }
 function stop(){if(!busy||pausing)return;pausing=true;status.textContent='Сохранение результатов…';sync();worker?.postMessage({type:'pause'});}
 toggle.addEventListener('click',()=>{if(busy)return;controls.hidden=!controls.hidden;toggle.setAttribute('aria-expanded',String(!controls.hidden));$('#ordinary-review-controls').hidden=!controls.hidden;toggle.textContent=controls.hidden?'Исследование':'Исследование ▾';toggle.title=controls.hidden?'Открыть исследование':'Вернуться к обычному разбору';sync();if(!controls.hidden&&!belongs())launch(true);});
 start.addEventListener('click',()=>launch(false));pause.addEventListener('click',stop);
 list.addEventListener('click',e=>{const el=e.target.closest('[data-research-index]');if(el&&belongs())onSelect(nodes[Number(el.dataset.researchIndex)]);});
 return {get busy(){return busy;},get visible(){return !controls.hidden;},boardMoves(node){if(!belongs())return null;const i=nodes.indexOf(node),row=rows.find(r=>r.i===i),played=nodes[i+1]?.move||null;if(!row||!exact(row.bounds))return {played,best:null};const known=row.moves.find(m=>exact(m.bounds)&&m.bounds[0]===row.bounds[0]);return {played,best:row.bounds[0]>=0&&known?getLegalMoves(node.state).find(m=>moveToString(m)===known.san)||null:null};},sync,stop,navigate(){if(nodes.length&&!belongs()){if(busy){seq++;worker?.terminate();worker=null;busy=false;pausing=false;}nodes=[];rows=[];display();status.textContent='Подтверждённые исходы · отдельный профиль правил';bar.value=0;}updateSelection();sync();}};
}
