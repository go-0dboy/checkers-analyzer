import {masterCount} from './master-index.js';
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function initMasterUI({onUpdate}){
 const status=$('#master-status'),input=$('#master-file'),progress=$('#master-progress');
 let worker=null;
 async function count(){try{$('#master-count').textContent=(await masterCount()).toLocaleString()+' добавленных партий';}catch{}}
 $('#settings-toggle').addEventListener('click',count);
 $('#master-import').addEventListener('click',()=>input.click());
 input.addEventListener('change',()=>{
   const file=input.files?.[0];input.value='';if(!file||worker)return;
   worker=new Worker('js/master-import-worker.js',{type:'module'});$('#master-import').disabled=true;$('#master-stop').disabled=false;progress.value=0;
   const finish=()=>{worker?.terminate();worker=null;$('#master-import').disabled=false;$('#master-stop').disabled=true;count();onUpdate?.();};
   worker.onerror=e=>{status.textContent='Ошибка импорта: '+e.message;finish();};
   worker.onmessage=e=>{const d=e.data;
     if(d.type==='progress'){progress.max=Math.max(1,d.total);progress.value=d.bytes;status.textContent='Импорт: '+d.added+' · дубли '+d.duplicates+' · пропущено '+d.invalid;}
     else if(d.type==='done'){progress.value=progress.max;status.textContent='Готово: '+d.added+' · дубли '+d.duplicates+' · пропущено '+d.invalid+(d.errors.length?' ('+d.errors[0]+')':'');finish();}
     else if(d.type==='error'){status.textContent='Ошибка: '+d.error+' · сохранено '+d.added;finish();}
   };
   worker.postMessage({type:'import',file,encoding:$('#master-encoding').value});
 });
 $('#master-stop').addEventListener('click',()=>{if(!worker)return;worker.terminate();worker=null;$('#master-import').disabled=false;$('#master-stop').disabled=true;status.textContent='Импорт остановлен. Сохранённые партии остаются; повторный импорт пропустит дубли.';count();onUpdate?.();});
 return {count};
}
