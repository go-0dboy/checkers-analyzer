import {applyResearchDiscoveries} from './research-notation.js';
import {getLegalMoves,moveToString} from './rules.js';
import {researchSaveKey} from './research-knowledge.js';
import {mainLine} from './analysis-cache.js';
const $=s=>document.querySelector(s);
const exact=b=>b[0]===b[1];
export function initResearchUI({history,stopLive,onUpdate,onSelect,ordinaryBusy,onBusy,onNotation,onResearchStart}){
 const controls=$('#research-controls'),toggle=$('#research-toggle'),start=$('#research-start'),pause=$('#research-pause'),limit=$('#research-limit'),status=$('#research-status'),bar=$('#research-progress'),list=$('#research-results');
 let worker=null,seq=0,nodes=[],rows=[],busy=false,pausing=false;
 const native=globalThis.CheckersAndroid&&typeof CheckersAndroid.startResearch==='function'&&typeof CheckersAndroid.researchStatus==='function';
 let nativeBusy=false,jobKey=null,lineSeq=0,lastNative='',needsInspect=false;
 async function refreshKey(){const token=++lineSeq,line=mainLine(history.root),key=await researchSaveKey(line.map(n=>n.state));if(token===lineSeq){jobKey=key;lastNative='';if(native)pollNative();}return key;}

 const belongs=()=>{const line=mainLine(history.root);return line.length===nodes.length&&line.every((n,i)=>n===nodes[i]);};
 function sync(notify=true){start.disabled=busy||nativeBusy||ordinaryBusy()||history.isEmpty;pause.disabled=(!busy&&!nativeBusy)||pausing;limit.disabled=busy||nativeBusy;toggle.disabled=ordinaryBusy();if(notify)onBusy?.();}
 function updateSelection(){}
 function display(){
   list.innerHTML='';updateSelection();onBusy?.();
 }
 function finish(message){busy=false;pausing=false;worker?.terminate();worker=null;if(message)status.textContent=message;sync();onUpdate?.();}
 function renderStatus(d){
   rows=d.rows||[];display();
   if(d.type==='done'&&belongs()){const edits=applyResearchDiscoveries(history,nodes,d.discoveries);if(edits)onNotation?.();}bar.max=Math.max(1,(d.target||1)-(d.originElapsed||0));bar.value=Math.max(0,(d.elapsed||0)-(d.originElapsed||0));
   const referee=rows.some(r=>r.reason==='6.1.8.5-exception');
   status.textContent=(d.type==='done'?'Варианты и комментарии в нотации: '+(d.discoveries?.length||0)+' · ':'Поиск доказательств · ')+Math.floor(Math.max(0,(d.elapsed||0)-(d.originElapsed||0))/1000)+' с'+(referee?' · требуется судейское решение':'');
 }
 function pollNative(){
   if(!native)return;
   let raw,d;try{raw=CheckersAndroid.researchStatus();d=JSON.parse(raw||'{}');}catch{return;}
   if(raw===lastNative)return;lastNative=raw;
   const was=nativeBusy;nativeBusy=!!d.active;
   if(d.key&&d.key===jobKey){
     nodes=mainLine(history.root);
     if(d.type==='progress'||d.type==='done'){
       renderStatus(d);
       if(d.type==='done'&&!Array.isArray(d.discoveries))needsInspect=true;
       if(!d.active)status.textContent=(d.paused?'Пауза. ':d.blocked?'Лимит памяти. ':'Исследование завершено. ')+status.textContent;
     }else if(d.type==='starting')status.textContent='Запуск фоновой службы…';
     else if(d.type==='error'||d.type==='interrupted'){needsInspect=!d.rows;status.textContent=d.error||'Исследование прервано. Можно продолжить.';}
     if(d.active&&d.notifications===false)status.textContent+=' · уведомления отключены в Android';
   }else if(d.active){status.textContent='В фоне исследуется другая партия';}
   if(!d.active)pausing=false;
   sync();if(was&&!nativeBusy)onUpdate?.();
 }
 async function launchNative(){
   if(busy||nativeBusy||ordinaryBusy()||history.isEmpty)return;
   stopLive();const line=mainLine(history.root);nodes=line;rows=[];display();busy=true;sync();
   try{
     const key=await researchSaveKey(line.map(n=>n.state));
     if(!belongs())return;
     jobKey=key;
     onResearchStart?.();
     if(!CheckersAndroid.startResearch(JSON.stringify({key,states:line.map(n=>n.state),budgetMs:Number(limit.value)*60000})))throw Error('Фоновая служба уже занята или недоступна');
     nativeBusy=true;status.textContent='Исследование запущено в фоне';lastNative='';pollNative();
   }catch(e){status.textContent=e.message;}finally{busy=false;sync();}
 }
 function launch(inspect=false){
   if(native&&!inspect){launchNative();return;}
   if(busy||nativeBusy||ordinaryBusy()||history.isEmpty)return;
   stopLive();nodes=mainLine(history.root);if(!inspect)onResearchStart?.();rows=[];display();busy=true;pausing=false;sync();
   status.textContent='Загрузка базы доказательств…';bar.value=0;bar.max=1;
   const id=++seq;worker=new Worker('js/research-worker.js',{type:'module'});
   worker.onerror=e=>finish('Исследование прервано: '+(e.message||'ошибка воркера'));
   worker.onmessage=e=>{
     const d=e.data;if(d.id!==id||id!==seq)return;
     if(!belongs()){worker?.postMessage({type:'pause'});return;}
     if(d.type==='error'){finish('Ошибка исследования: '+d.error);return;}
     renderStatus(d);
     if(d.type==='done')finish((d.inspect?'Сохранённые результаты. ':d.paused?'Пауза. ':d.blocked?'Лимит памяти. ':'Исследование завершено. ')+status.textContent);
   };
   worker.postMessage({id,type:'start',states:nodes.map(n=>n.state),budgetMs:Number(limit.value)*60000,inspect});
 }
 function stop(){if((!busy&&!nativeBusy)||pausing)return;pausing=true;status.textContent='Сохранение результатов…';sync();if(nativeBusy)CheckersAndroid.pauseResearch();else worker?.postMessage({type:'pause'});}
 toggle.addEventListener('click',()=>{if(busy&&!nativeBusy)return;controls.hidden=!controls.hidden;toggle.setAttribute('aria-expanded',String(!controls.hidden));$('#ordinary-review-controls').hidden=!controls.hidden;toggle.textContent=controls.hidden?'Исследование':'Исследование ▾';toggle.title=controls.hidden?'Открыть исследование':'Вернуться к обычному разбору';sync();if(!controls.hidden&&native){lastNative='';pollNative();if(!nativeBusy&&(!belongs()||needsInspect)){needsInspect=false;launch(true);}}else if(!controls.hidden&&!belongs())launch(true);});
 start.addEventListener('click',()=>launch(false));pause.addEventListener('click',stop);
 if(native){refreshKey();setInterval(pollNative,500);document.addEventListener('visibilitychange',()=>{if(!document.hidden){lastNative='';pollNative();}});}
 return {get busy(){return busy||nativeBusy;},get visible(){return !controls.hidden;},boardMoves(node){if(!belongs())return null;const i=nodes.indexOf(node),row=rows.find(r=>r.i===i),played=nodes[i+1]?.move||null;if(!row||!exact(row.bounds))return {played,best:null};const known=row.moves.find(m=>exact(m.bounds)&&m.bounds[0]===row.bounds[0]);return {played,best:row.bounds[0]>=0&&known?getLegalMoves(node.state).find(m=>moveToString(m)===known.san)||null:null};},sync,stop,navigate(){if(nodes.length&&!belongs()){if(busy){seq++;worker?.terminate();worker=null;busy=false;pausing=false;}nodes=[];rows=[];display();status.textContent='Подтверждённые исходы · отдельный профиль правил';bar.value=0;if(native){jobKey=null;lastNative='';refreshKey();}}else if(native&&!nodes.length){lastNative='';refreshKey();}updateSelection();sync();}};
}
