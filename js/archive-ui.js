import {rdgRequest} from './rdg-library-service.js';
import {showToast} from './toast.js';
const $=id=>document.getElementById(id),ROW=56,PAGE=80,OVER=12,KEY='ru-checkers-analyzer:archive-view-v1';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fields=['search','player','opponent','event','from','to','result','sort-order'];
function card(g,selected){
 const known=v=>v&&v!=='?',detail=[g.year??'Год неизвестен',g.event].filter(known).map(esc).join(' · ');
 return '<button type="button" class="gdb-card'+(g.id===selected?' sel':'')+'" data-archive-game="'+esc(g.id)+'" title="'+esc((g.white||'?')+' — '+(g.black||'?')+' · '+(g.event||'?')+' · '+(g.date||'?'))+'"><span class="gdb-line1"><span class="gdb-names">'+esc(g.white||'?')+' — '+esc(g.black||'?')+'</span><span class="gdb-res">'+esc(g.result)+'</span></span><span class="gdb-line2">'+detail+'</span></button>';
}
export function initArchiveUI({openGame}){
 const panel=$('archive-panel'),list=$('archive-list'),count=$('archive-count'),suggestions=$('archive-suggestions');
 let selected=null,total=0,page=null,version=0,request=0,loading=false,dirty=true,visible=false,timer=null,scrollTimer=null,suggestSeq=0,suggestTimer=null,selectionBusy=false,position=0,playerExact=false,opponentExact=false;
 const val=k=>$('archive-'+k).value;
 try{const saved=JSON.parse(localStorage.getItem(KEY)||'null');if(saved){for(const k of fields)if(typeof saved[k]==='string')$('archive-'+k).value=saved[k];position=Number.isFinite(Number(saved.position))?Math.max(0,Number(saved.position)):0;playerExact=!!saved.playerExact;opponentExact=!!saved.opponentExact;selected=typeof saved.selected==='string'?saved.selected:null;}}catch{}
 function save(){try{localStorage.setItem(KEY,JSON.stringify({...Object.fromEntries(fields.map(k=>[k,val(k)])),playerExact,opponentExact,position,selected}));}catch{}}
 function filters(){return {q:val('search'),player:val('player'),opponent:val('opponent'),event:val('event'),from:val('from'),to:val('to'),result:val('result'),sort:val('sort-order'),playerExact,opponentExact};}
 function resultOptions(){const has=!!val('player').trim(),s=$('archive-result');if(!s.value)s.value='all';for(const o of s.options)if(o.value==='win'||o.value==='loss')o.disabled=!has;if(!has&&['win','loss'].includes(s.value))s.value='all';$('archive-filter').classList.toggle('active-filter',['player','opponent','event','from','to'].some(k=>val(k).trim())||s.value!=='all');}
 function sortTitle(){const s=$('archive-sort-order'),b=$('archive-sort');if(!s.value)s.value='year-desc';b.title='Сортировка: '+s.selectedOptions[0].textContent;b.setAttribute('aria-label',b.title);}
 function toggle(id,force){const box=$(id+'-box'),b=$(id),show=force??box.hidden;box.hidden=!show;b.setAttribute('aria-expanded',String(show));}
 function clearSuggestions(){suggestSeq++;clearTimeout(suggestTimer);suggestions.hidden=true;suggestions.replaceChildren();}
 function paint(){
  if(!page)return;
  const top=page.offset*ROW,bottom=Math.max(0,(total-page.offset-page.games.length)*ROW);
  list.innerHTML=total?'<div class="archive-spacer" style="height:'+top+'px"></div>'+page.games.map(g=>card(g,selected)).join('')+'<div class="archive-spacer" style="height:'+bottom+'px"></div>':'<div class="lib-empty">Партии не найдены</div>';
  count.textContent=total.toLocaleString('ru-RU');
 }
 async function load(offset,reset=false){
  const seq=++request,v=version;loading=true;
  try{const r=await rdgRequest('archive',{filters:filters(),offset,limit:PAGE});
   if(seq!==request||v!==version)return;
   total=r.total;page=r;dirty=false;
   if(!reset&&visible)position=list.scrollTop;else position=Math.min(position,Math.max(0,total*ROW-list.clientHeight));
   paint();list.scrollTop=position;save();
   if(reset&&position>0&&!inWindow())windowPage();
  }catch(e){if(seq===request&&v===version){dirty=true;page=null;count.textContent='—';list.innerHTML='<div class="lib-empty">Ошибка архива: '+esc(e.message)+' <button class="nt-btn" data-archive-retry aria-label="Повторить">↻</button></div>';}}
  finally{if(seq===request){loading=false;if(!dirty&&visible&&page&&!inWindow())windowPage();}}
 }
 function desired(){return Math.max(0,Math.min(Math.floor(position/ROW)-OVER,Math.max(0,total-PAGE)));}
 function inWindow(){if(!page)return false;const first=Math.floor(position/ROW),last=Math.ceil((position+list.clientHeight)/ROW);return first>=page.offset&&last<=page.offset+page.games.length||first>=page.offset&&page.offset+page.games.length===total;}
 function windowPage(){if(!visible||dirty||loading||!page||!total)return;if(!inWindow())load(desired());}
 function refresh(reset=true){
  version++;request++;loading=false;dirty=true;page=null;total=0;
  if(reset)position=0;clearTimeout(timer);
  if(visible){count.textContent='…';list.innerHTML='<div class="lib-empty">Читаем архив…</div>';timer=setTimeout(()=>{if(visible)load(Math.max(0,Math.floor(position/ROW)-OVER),true);},reset?100:0);}save();
 }
 function sync(){
  const next=!panel.hidden;
  if(next===visible)return;visible=next;
  if(!visible){clearSuggestions();save();return;}
  if(dirty)refresh(false);else{list.scrollTop=position;windowPage();}
 }
 function askSuggestions(k){
  clearSuggestions();const q=val(k),kind=k==='search'?'all':k==='event'?'event':'player';if(q.trim().length<2)return;
  const seq=suggestSeq;
  suggestTimer=setTimeout(async()=>{try{const a=await rdgRequest('archive-suggest',{query:q,kind});if(seq!==suggestSeq||!visible||document.activeElement!==$('archive-'+k)||q!==val(k))return;
    suggestions.innerHTML=a.map(x=>'<button type="button" class="set-opt" data-archive-suggestion="'+esc(x.label)+'" data-kind="'+x.kind+'" data-field="'+k+'"><span>'+esc(x.label)+'</span><small>'+(x.kind==='player'?'Игрок':'Турнир')+'</small></button>').join('');suggestions.hidden=!a.length;
   }catch{}},150);
 }
 for(const k of fields){
  const el=$('archive-'+k);
  const change=()=>{if(k==='player')playerExact=false;if(k==='opponent')opponentExact=false;resultOptions();sortTitle();refresh();if(['search','player','opponent','event'].includes(k))askSuggestions(k);};
  el.addEventListener(el.tagName==='SELECT'?'change':'input',change);
  if(['search','player','opponent','event'].includes(k))el.addEventListener('focus',()=>askSuggestions(k));
 }
 $('archive-filter').addEventListener('click',()=>{clearSuggestions();toggle('archive-sort',false);toggle('archive-filter');});
 $('archive-sort').addEventListener('click',()=>{clearSuggestions();toggle('archive-filter',false);toggle('archive-sort');});
 $('archive-sort-order').addEventListener('change',()=>toggle('archive-sort',false));
 $('archive-reset').addEventListener('click',()=>{for(const k of fields)if(k!=='sort-order')$('archive-'+k).value=k==='result'?'all':'';playerExact=opponentExact=false;clearSuggestions();resultOptions();refresh();});
 suggestions.addEventListener('pointerdown',e=>e.preventDefault());
 suggestions.addEventListener('click',e=>{const b=e.target.closest('[data-archive-suggestion]');if(!b)return;
  let k=b.dataset.field;if(k==='search'){$('archive-search').value='';k=b.dataset.kind==='player'?'player':'event';toggle('archive-filter',true);}
  $('archive-'+k).value=b.dataset.archiveSuggestion;if(k==='player')playerExact=true;if(k==='opponent')opponentExact=true;clearSuggestions();resultOptions();refresh();
 });
 list.addEventListener('scroll',()=>{if(!visible||dirty||!page)return;position=list.scrollTop;clearTimeout(scrollTimer);scrollTimer=setTimeout(()=>{save();windowPage();},25);});
 list.addEventListener('click',async e=>{if(e.target.closest('[data-archive-retry]')){refresh(false);return;}const b=e.target.closest('[data-archive-game]');if(!b||selectionBusy)return;
  selectionBusy=true;clearSuggestions();b.disabled=true;try{const g=await rdgRequest('game',{gameId:b.dataset.archiveGame,ply:0});if(await openGame(g.pdn)){selected=g.id;save();for(const c of list.querySelectorAll('[data-archive-game]'))c.classList.toggle('sel',c.dataset.archiveGame===selected);}}catch(err){showToast(err.message,'error');}finally{b.disabled=false;selectionBusy=false;}
 });
 document.addEventListener('app:sync',sync);
 panel.addEventListener('pointerdown',e=>{if(!e.target.closest('#archive-suggestions, #archive-search, #archive-player, #archive-opponent, #archive-event'))clearSuggestions();});
 window.addEventListener('resize',()=>{if(visible)windowPage();});
 resultOptions();sortTitle();sync();
 return {refresh(){refresh(false);}};
}
