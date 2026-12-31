import {rdgRequest} from './rdg-library-service.js';
import {showToast} from './toast.js';
const $=id=>document.getElementById(id),ROW=56,OVER=24,KEY='ru-checkers-analyzer:archive-view-v1',RESULT=['1-0','1/2-1/2','0-1'];
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fields=['search','player','opponent','event','from','to','result','sort-order'];
export function archiveRow(c,i){
 const {table:t,strings:s,baseCount,overlayIds}=c,p=i*6;
 return {id:i<baseCount?'b:'+i:'i:'+overlayIds[i-baseCount],white:s[t[p]],black:s[t[p+1]],event:s[t[p+2]],date:s[t[p+3]],year:t[p+4]||null,result:RESULT[t[p+5]]};
}
function card(g,selected){
 const known=v=>v&&v!=='?',detail=[g.year??'Год неизвестен',g.event].filter(known).map(esc).join(' · ');
 return '<button type="button" class="gdb-card'+(g.id===selected?' sel':'')+'" data-archive-game="'+esc(g.id)+'" title="'+esc((g.white||'?')+' — '+(g.black||'?')+' · '+(g.event||'?')+' · '+(g.date||'?'))+'"><span class="gdb-line1"><span class="gdb-names">'+esc(g.white||'?')+' — '+esc(g.black||'?')+'</span><span class="gdb-res">'+esc(g.result)+'</span></span><span class="gdb-line2">'+detail+'</span></button>';
}
export function initArchiveUI({openGame}){
 const panel=$('archive-panel'),list=$('archive-list'),suggestions=$('archive-suggestions');
 let selected=null,catalog=null,catalogToken=null,indices=null,track=null,box=null,start=-1,end=-1,request=0,dirty=true,visible=false,timer=null,saveTimer=null,suggestSeq=0,suggestTimer=null,selectionBusy=false,position=0,playerExact=false,opponentExact=false;
 const val=k=>$('archive-'+k).value;
 try{const saved=JSON.parse(localStorage.getItem(KEY)||'null');if(saved){for(const k of fields)if(typeof saved[k]==='string')$('archive-'+k).value=saved[k];position=Number.isFinite(Number(saved.position))?Math.max(0,Number(saved.position)):0;playerExact=!!saved.playerExact;opponentExact=!!saved.opponentExact;selected=typeof saved.selected==='string'?saved.selected:null;}}catch{}
 function save(){clearTimeout(saveTimer);try{localStorage.setItem(KEY,JSON.stringify({...Object.fromEntries(fields.map(k=>[k,val(k)])),playerExact,opponentExact,position,selected}));}catch{}}
 function filters(){return {q:val('search'),player:val('player'),opponent:val('opponent'),event:val('event'),from:val('from'),to:val('to'),result:val('result'),sort:val('sort-order'),playerExact,opponentExact};}
 function resultOptions(){const has=!!val('player').trim(),s=$('archive-result');if(!s.value)s.value='all';for(const o of s.options)if(o.value==='win'||o.value==='loss')o.disabled=!has;if(!has&&['win','loss'].includes(s.value))s.value='all';$('archive-filter').classList.toggle('active-filter',['player','opponent','event','from','to'].some(k=>val(k).trim())||s.value!=='all');}
 function sortTitle(){const s=$('archive-sort-order'),b=$('archive-sort');if(!s.value)s.value='year-desc';b.title='Сортировка: '+s.selectedOptions[0].textContent;b.setAttribute('aria-label',b.title);}
 function controlsOpen(){return !$('archive-filter-box').hidden||!$('archive-sort-box').hidden||!suggestions.hidden;}
 // Opening a fixed header must align the first partially visible game with
 // the top of the result area. Preserve its index, not a clipped pixel offset.
 let alignTimer=null;
 function alignList(){
  if(!visible||!indices?.length)return;
  const max=Math.max(0,list.scrollHeight-list.clientHeight);
  const top=Math.floor((Math.min(list.scrollTop,max)+.5)/ROW)*ROW;
  if(Math.abs(list.scrollTop-top)>.5)list.scrollTop=top;
  position=list.scrollTop;paint(true);save();
 }
 function queueAlignment(){clearTimeout(alignTimer);if(controlsOpen())alignTimer=setTimeout(()=>{if(controlsOpen())alignList();},100);}
 function toggle(id,force){const b=$(id),container=$(id+'-box'),show=force??container.hidden;container.hidden=!show;b.setAttribute('aria-expanded',String(show));if(id==='archive-filter')$('archive-reset').hidden=!show;}
 function clearSuggestions(){suggestSeq++;clearTimeout(suggestTimer);suggestions.hidden=true;suggestions.replaceChildren();}
 function closeControls(){
  clearTimeout(alignTimer);
  if(!$('archive-filter-box').hidden||!$('archive-sort-box').hidden||!suggestions.hidden){
   clearSuggestions();toggle('archive-filter',false);toggle('archive-sort',false);
   if(panel.contains(document.activeElement)&&document.activeElement?.matches('input,select'))document.activeElement.blur();
  }
 }
 // Keep the scroll track in the DOM. Only a small overscanned window of
 // cards is rebuilt; there is no worker message, disk I/O or timer on scroll.
 function paint(force=false){
  if(!visible||!box||!indices?.length)return;
  const total=indices.length,first=Math.max(0,Math.min(total-1,Math.floor(list.scrollTop/ROW))),last=Math.min(total,Math.ceil((list.scrollTop+list.clientHeight)/ROW)+1);
  if(!force&&start>=0&&first>=start+(start?8:0)&&last<=end-(end<total?8:0))return;
  const size=Math.max(64,last-first+OVER*2);
  start=Math.max(0,Math.min(first-OVER,Math.max(0,total-size)));end=Math.min(total,start+size);
  box.style.top=(start*ROW)+'px';box.dataset.start=String(start);box.dataset.end=String(end);
  let html='';for(let j=start;j<end;j++)html+=card(archiveRow(catalog,indices[j]),selected);
  box.innerHTML=html;
 }
 function render(){
  const total=indices.length;list.dataset.total=String(total);
  if(!total){track=box=null;list.innerHTML='<div class="lib-empty">Партии не найдены</div>';position=0;return;}
  if(!track||!track.isConnected){track=document.createElement('div');track.className='archive-track';box=document.createElement('div');box.className='archive-window';track.append(box);list.replaceChildren(track);}
  track.style.height=(total*ROW)+'px';start=end=-1;
  if(visible){position=Math.min(position,Math.max(0,total*ROW-list.clientHeight));list.scrollTop=position;position=list.scrollTop;if(controlsOpen())alignList();else paint(true);}
 }
 async function load(){
  const seq=++request;
  try{
   const r=await rdgRequest('archive-view',{filters:filters(),token:catalogToken});
   if(seq!==request)return;
   if(r.catalog){catalog=r.catalog;catalogToken=r.token;}
   if(!catalog||r.token!==catalogToken||!(r.indices instanceof Uint32Array))throw Error('Не удалось прочитать каталог');
   indices=r.indices;dirty=false;render();save();
  }catch(e){if(seq===request){dirty=true;indices=track=box=null;delete list.dataset.total;list.innerHTML='<div class="lib-empty">Ошибка архива: '+esc(e.message)+' <button class="nt-btn" data-archive-retry aria-label="Повторить">↻</button></div>';}}
 }
 function refresh(reset=true){
  request++;dirty=true;clearTimeout(timer);
  if(reset){position=0;list.scrollTop=0;paint(true);}
  if(visible){
   // Keep current visible cards while a new filter is computed, but do
   // not allow selecting stale search results. Only first load has a message.
   delete list.dataset.total;
   if(!indices){list.innerHTML='<div class="lib-empty">Читаем архив…</div>';track=box=null;}
   timer=setTimeout(()=>{if(visible)load();},reset?70:0);
  }save();
 }
 function sync(){
  const next=!panel.hidden;if(next===visible)return;visible=next;
  if(!visible){clearSuggestions();save();return;}
  if(dirty)refresh(false);else{list.scrollTop=position;paint(true);}
 }
 function askSuggestions(k){
  clearSuggestions();const q=val(k),kind=k==='search'?'all':k==='event'?'event':'player';if(q.trim().length<2)return;
  const seq=suggestSeq;
  suggestTimer=setTimeout(async()=>{try{const a=await rdgRequest('archive-suggest',{query:q,kind});if(seq!==suggestSeq||!visible||document.activeElement!==$('archive-'+k)||q!==val(k))return;
    suggestions.innerHTML=a.map(x=>'<button type="button" class="set-opt" data-archive-suggestion="'+esc(x.label)+'" data-kind="'+x.kind+'" data-field="'+k+'"><span>'+esc(x.label)+'</span><small>'+(x.kind==='player'?'Игрок':'Турнир')+'</small></button>').join('');suggestions.hidden=!a.length;if(a.length)alignList();
   }catch{}},150);
 }
 for(const k of fields){
  const el=$('archive-'+k);
  const change=()=>{if(k==='player')playerExact=false;if(k==='opponent')opponentExact=false;resultOptions();sortTitle();refresh();if(['search','player','opponent','event'].includes(k))askSuggestions(k);};
  el.addEventListener(el.tagName==='SELECT'?'change':'input',change);
  if(['search','player','opponent','event'].includes(k))el.addEventListener('focus',()=>askSuggestions(k));
 }
 $('archive-filter').addEventListener('click',()=>{clearSuggestions();toggle('archive-sort',false);toggle('archive-filter');if(controlsOpen())alignList();else paint();});
 $('archive-sort').addEventListener('click',()=>{clearSuggestions();toggle('archive-filter',false);toggle('archive-sort');if(controlsOpen())alignList();else paint();});
 $('archive-sort-order').addEventListener('change',()=>toggle('archive-sort',false));
 $('archive-reset').addEventListener('click',()=>{for(const k of fields)if(k!=='sort-order')$('archive-'+k).value=k==='result'?'all':'';playerExact=opponentExact=false;clearSuggestions();resultOptions();refresh();});
 suggestions.addEventListener('pointerdown',e=>e.preventDefault());
 suggestions.addEventListener('click',e=>{const b=e.target.closest('[data-archive-suggestion]');if(!b)return;
  let k=b.dataset.field;if(k==='search'){$('archive-search').value='';k=b.dataset.kind==='player'?'player':'event';toggle('archive-filter',true);}
  $('archive-'+k).value=b.dataset.archiveSuggestion;if(k==='player')playerExact=true;if(k==='opponent')opponentExact=true;clearSuggestions();resultOptions();refresh();
 });
 // A real scroll, including at an end of the list, collapses the controls.
 // Do not let old touch momentum or programmatic filter resets close a freshly opened panel.
 let touchY=null,mouseY=null;
 list.addEventListener('touchstart',e=>{touchY=e.touches[0]?.clientY??null;},{passive:true});
 list.addEventListener('touchmove',e=>{if(touchY!==null&&Math.abs((e.touches[0]?.clientY??touchY)-touchY)>6){touchY=null;closeControls();paint();}},{passive:true});
 list.addEventListener('touchend',()=>{touchY=null;},{passive:true});
 list.addEventListener('touchcancel',()=>{touchY=null;},{passive:true});
 list.addEventListener('wheel',()=>{closeControls();paint();},{passive:true});
 list.addEventListener('pointerdown',e=>{if(e.pointerType!=='touch')mouseY=e.clientY;});
 list.addEventListener('pointermove',e=>{if(mouseY!==null&&e.buttons&&Math.abs(e.clientY-mouseY)>6){closeControls();paint();}});
 for(const event of ['pointerup','pointercancel','pointerleave'])list.addEventListener(event,()=>{mouseY=null;});
 list.addEventListener('keydown',e=>{if(['ArrowUp','ArrowDown','PageUp','PageDown','Home','End',' '].includes(e.key)){closeControls();paint();}});

 list.addEventListener('scroll',()=>{if(!visible||!indices)return;if(mouseY!==null&&Math.abs(list.scrollTop-position)>0.5)closeControls();position=list.scrollTop;paint();queueAlignment();clearTimeout(saveTimer);saveTimer=setTimeout(save,180);},{passive:true});
 list.addEventListener('click',async e=>{if(e.target.closest('[data-archive-retry]')){refresh(false);return;}const b=e.target.closest('[data-archive-game]');if(!b||selectionBusy||dirty)return;
  selectionBusy=true;clearSuggestions();b.disabled=true;try{const g=await rdgRequest('game',{gameId:b.dataset.archiveGame,ply:0});if(await openGame(g.pdn)){selected=g.id;save();for(const c of list.querySelectorAll('[data-archive-game]'))c.classList.toggle('sel',c.dataset.archiveGame===selected);}}catch(err){showToast(err.message,'error');}finally{b.disabled=false;selectionBusy=false;}
 });
 document.addEventListener('app:sync',sync);
 panel.addEventListener('pointerdown',e=>{if(!e.target.closest('#archive-suggestions, #archive-search, #archive-player, #archive-opponent, #archive-event'))clearSuggestions();});
 window.addEventListener('resize',()=>{if(visible){if(controlsOpen())alignList();else paint();}});
 window.addEventListener('pagehide',save);
 resultOptions();sortTitle();sync();
 return {refresh(){refresh(false);}};
}
