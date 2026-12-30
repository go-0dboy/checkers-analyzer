import {idbLibraryCount} from './idb.js';
import {masterCount} from './master-index.js';
import {downloadText} from './storage.js';
import {showToast} from './toast.js';
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function initMasterUI({onUpdate}){
 const status=$('#master-status'),input=$('#master-file'),progress=$('#master-progress');
 let worker=null,importErrors=[],errorTotal=0;
 let countToken=0,lastCount=0;
 async function count(){const token=++countToken;try{const [builtIn,added]=await Promise.all([idbLibraryCount(),masterCount()]);if(token===countToken)$('#master-count').textContent=(builtIn+added).toLocaleString('ru-RU');}catch{}}
 function showStatus(value){status.hidden=false;status.textContent=value;}
 function showErrors(d){importErrors=d.errors||[];errorTotal=d.invalid||0;$('#master-errors-download').hidden=!importErrors.length;}
 $('#master-errors-download').addEventListener('click',async()=>{try{await downloadText('PDN-import-errors.txt','Ошибок: '+errorTotal+'\n'+importErrors.join('\n')+(errorTotal>importErrors.length?'\nЖурнал ограничен первыми 10000 ошибками.':''),'text/plain');}catch(e){showToast(e.message,'error');}});
 $('#settings-toggle').addEventListener('click',count);
 $('#master-import').addEventListener('click',()=>input.click());
 input.addEventListener('change',()=>{
   const file=input.files?.[0];input.value='';if(!file||worker)return;
   importErrors=[];errorTotal=0;$('#master-errors-download').hidden=true;
   worker=new Worker('js/master-import-worker.js',{type:'module'});$('#master-import').disabled=true;$('#master-stop').disabled=false;progress.value=0;
   const finish=()=>{worker?.terminate();worker=null;$('#master-import').disabled=false;$('#master-stop').disabled=true;count();onUpdate?.();};
   worker.onerror=e=>{showStatus('Ошибка импорта: '+e.message);finish();};
   worker.onmessage=e=>{const d=e.data;
     if(d.type==='progress'){progress.max=Math.max(1,d.total);progress.value=d.bytes;showStatus('Импорт: '+d.added+' · дубли '+d.duplicates+' · пропущено '+d.invalid);if(Date.now()-lastCount>400){lastCount=Date.now();count();}}
     else if(d.type==='done'){showErrors(d);progress.value=progress.max;showStatus('Готово: '+d.added+' · дубли '+d.duplicates+' · пропущено '+d.invalid+(d.errors.length?' ('+d.errors[0]+')':''));finish();}
     else if(d.type==='error'){showErrors(d);showStatus('Ошибка: '+d.error+' · сохранено '+d.added);finish();}
   };
   worker.postMessage({type:'import',file,encoding:$('#master-encoding').value});
 });
 $('#master-stop').addEventListener('click',()=>{if(!worker)return;worker.terminate();worker=null;$('#master-import').disabled=false;$('#master-stop').disabled=true;showStatus('Импорт остановлен. Сохранённые партии остаются.');count();onUpdate?.();});
 return {count};
}
