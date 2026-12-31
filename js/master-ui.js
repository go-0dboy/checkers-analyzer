import {rdgRequest,cancelRDG} from './rdg-library-service.js';
import {downloadBlob,downloadText} from './storage.js';
import {showToast} from './toast.js';
const $=s=>document.querySelector(s);
export function initMasterUI({onUpdate}){
 const status=$('#master-status'),input=$('#master-file'),progress=$('#master-progress');let busy=false,errors=[],errorTotal=0,countToken=0,lastCount=0;
 async function count(){const token=++countToken;try{const n=await rdgRequest('count');if(token===countToken)$('#master-count').textContent=n.toLocaleString('ru-RU');}catch(e){if(token===countToken)$('#master-count').textContent='Ошибка';showStatus(e.message);}}
 function showStatus(s){status.hidden=false;status.textContent=s;}
 function setBusy(v){busy=v;$('#master-import').disabled=v;$('#master-save').disabled=v;$('#master-stop').disabled=!v;}
 function update(d){progress.max=Math.max(1,d.total);progress.value=d.bytes;showStatus(d.stage==='export'?'Упаковка RDG: '+Math.round(d.bytes/progress.max*100)+'%':'Импорт: '+d.added+' · дубли '+d.duplicates+' · пропущено '+d.invalid);if(Date.now()-lastCount>1000){lastCount=Date.now();count();}}
 $('#settings-toggle').addEventListener('click',count);
 $('#master-import').addEventListener('click',()=>input.click());
 input.addEventListener('change',async()=>{
  const file=input.files?.[0];input.value='';if(!file||busy)return;
  errors=[];errorTotal=0;$('#master-errors-download').hidden=true;setBusy(true);progress.value=0;
  try{const d=await rdgRequest('import',{file,encoding:$('#master-encoding').value},update);errors=d.errors||[];errorTotal=d.invalid||0;$('#master-errors-download').hidden=!errors.length;showStatus((d.error?'Ошибка: '+d.error+' · ':d.cancelled?'Остановлено · ':'Готово: ')+d.added+' · дубли '+d.duplicates+' · пропущено '+d.invalid);if(!d.cancelled&&!d.error)progress.value=progress.max;}
  catch(e){showStatus('Ошибка: '+e.message);}finally{setBusy(false);count();onUpdate?.();}
 });
 $('#master-save').addEventListener('click',async()=>{if(busy)return;setBusy(true);progress.value=0;try{const blob=await rdgRequest('export',{},update);if(!blob){showStatus('Сохранение отменено');return;}$('#master-stop').disabled=true;const r=await downloadBlob('Checkers-Base.rdg',blob);showStatus(r?'RDG сохранён · '+blob.size.toLocaleString('ru-RU')+' Б · без индекса':'Сохранение отменено');}catch(e){showStatus('Ошибка: '+e.message);}finally{setBusy(false);}});
 $('#master-stop').addEventListener('click',()=>{if(busy){cancelRDG();$('#master-stop').disabled=true;showStatus('Останавливаем…');}});
 $('#master-errors-download').addEventListener('click',async()=>{try{await downloadText('PDN-import-errors.txt','Ошибок: '+errorTotal+'\n'+errors.join('\n')+(errorTotal>errors.length?'\nЖурнал ограничен первыми 10000 ошибками.':''),'text/plain');}catch(e){showToast(e.message,'error');}});
 return {count};
}
