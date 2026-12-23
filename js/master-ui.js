import {masterCount,lookupMaster,masterGame,masterExamples,normalizedMove} from './master-index.js';
import {stateToFEN} from './rules.js';
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function initMasterUI({history,openGame,onUpdate}){
 const modal=$('#master-modal'),list=$('#master-results'),status=$('#master-status'),input=$('#master-file'),progress=$('#master-progress');
 let worker=null,groups=[],token=0,selected=null,shownFen=null;
 async function count(){try{$('#master-count').textContent=(await masterCount()).toLocaleString()+' партий';}catch{}}
 async function search(move=null){
   const own=++token,fen=stateToFEN(history.currentState);
   selected=move?normalizedMove(move):null;shownFen=fen;modal.hidden=false;
   list.textContent='Поиск позиции…';await count();
   try{const all=await lookupMaster(fen);if(own!==token)return;
     groups=selected?all.filter(g=>g.move===selected):all;
     list.innerHTML=groups.length?groups.map((g,i)=>`<div class="master-group"><button class="set-opt" data-master-group="${i}">${esc(g.move)} · ${g.total} · ${g.w}–${g.d}–${g.l}${g.unknown?' · ? '+g.unknown:''}</button><div data-master-examples="${i}"></div></div>`).join(''):'<div class="lib-empty">В импортированной базе нет этой позиции или хода</div>';
   }catch(e){list.textContent=e.message;}
 }
 async function examples(i,offset=0){
   const g=groups[i],target=list.querySelector('[data-master-examples="'+i+'"]');if(!g||!target)return;
   if(!offset&&target.childElementCount){target.replaceChildren();return;}
   const refs=await masterExamples(shownFen,g.move,offset,20);
   const games=await Promise.all(refs.map(r=>masterGame(r.gameId)));
   if(!target.isConnected)return;
   target.querySelector('[data-master-more]')?.remove();
   target.insertAdjacentHTML('beforeend',games.map((game,j)=>game?`<button class="review-row" data-master-game="${esc(game.id)}" data-master-ply="${refs[j].ply}"><span>${esc(game.white)} — ${esc(game.black)}</span><span>${esc(game.result)}</span><small>${esc(game.event)} · ${esc(game.date)} · полуход ${refs[j].ply+1}</small></button>`:'').join(''));
   const next=offset+refs.length;
   if(next<g.total)target.insertAdjacentHTML('beforeend',`<button class="set-opt" data-master-more="${i}" data-offset="${next}">Ещё · ${next} из ${g.total}</button>`);
 }
 $('#master-open').addEventListener('click',()=>search());
 $('#master-import').addEventListener('click',()=>input.click());
 input.addEventListener('change',()=>{
   const file=input.files?.[0];input.value='';if(!file||worker)return;
   worker=new Worker('js/master-import-worker.js',{type:'module'});$('#master-import').disabled=true;$('#master-stop').disabled=false;progress.value=0;
   const finish=()=>{worker?.terminate();worker=null;$('#master-import').disabled=false;$('#master-stop').disabled=true;count();onUpdate?.();};
   worker.onerror=e=>{status.textContent='Ошибка импорта: '+e.message;finish();};
   worker.onmessage=e=>{const d=e.data;
     if(d.type==='progress'){progress.max=Math.max(1,d.total);progress.value=d.bytes;status.textContent='Импорт: '+d.added+' · дубли '+d.duplicates+' · пропущено '+d.invalid;}
     else if(d.type==='done'){progress.value=progress.max;status.textContent='Готово: '+d.added+' · дубли '+d.duplicates+' · пропущено '+d.invalid+(d.errors.length?' ('+d.errors[0]+')':'');finish();if(!modal.hidden)search();}
     else if(d.type==='error'){status.textContent='Ошибка: '+d.error+' · сохранено '+d.added;finish();}
   };
   worker.postMessage({type:'import',file,encoding:$('#master-encoding').value});
 });
 $('#master-stop').addEventListener('click',()=>{if(!worker)return;worker.terminate();worker=null;$('#master-import').disabled=false;$('#master-stop').disabled=true;status.textContent='Импорт остановлен. Сохранённые партии остаются; повторный импорт пропустит дубли.';count();onUpdate?.();});
 list.addEventListener('click',async e=>{
   const more=e.target.closest('[data-master-more]');if(more){await examples(Number(more.dataset.masterMore),Number(more.dataset.offset));return;}
   const group=e.target.closest('[data-master-group]');if(group){await examples(Number(group.dataset.masterGroup));return;}
   const btn=e.target.closest('[data-master-game]');if(!btn)return;
   const g=await masterGame(btn.dataset.masterGame);if(!g)return;
   if(!history.isEmpty&&!confirm('Открыть мастерскую партию на доске? Сохраните текущую партию перед заменой.'))return;
   modal.hidden=true;openGame(g.pdn,Number(btn.dataset.masterPly));
 });
 modal.addEventListener('click',e=>{if(e.target===modal||e.target.closest('[data-close]'))modal.hidden=true;});
 return {search,count};
}
