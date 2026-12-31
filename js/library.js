/** Unified RDG2 library, lazy packaged index + indexed newly imported PDN. */
import { getLegalMoves,stateToFEN,initialState,getGameStatus,moveToString } from './rules.js';
import { normalizedMove } from './master-index.js';
import { rdgRequest } from './rdg-library-service.js';
import { showToast } from './toast.js';
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let historyRef,openGameRef,rootRequested=false,libraryFilter=null,token=0,indexProgress=null;
const cache=new Map();
function lookup(fen,preview=false){const k=fen+'|'+preview;if(cache.has(k))return cache.get(k);const p=rdgRequest('query',{fen,preview}).catch(e=>{cache.delete(k);throw e;});cache.set(k,p);while(cache.size>20)cache.delete(cache.keys().next().value);return p;}
export function getLibraryStats(fen){return rdgRequest('query',{fen,passive:true});}
function gameButton(g){return '<button class="set-opt lib-game" data-rdg-game="'+esc(g.id)+'" data-rdg-ply="'+g.ply+'"><span>'+esc(g.white||'?')+' — '+esc(g.black||'?')+'</span><span>'+esc(g.result)+'</span><small>'+esc([g.event,g.site,g.date,g.round&&'Тур '+g.round].filter(v=>v&&v!=='?').join(' · '))+'</small></button>';}
function lineText(g,state){return g.continuation.map((m,i)=>{const p=state.plies+1+i;return (p%2===0?(Math.floor(p/2)+1)+'. ':i===0?(Math.floor(p/2)+1)+'… ':'')+m;}).join(' ')||'—';}
async function renderLibrary(){
 const body=$('#library-body'),cnt=$('#library-count');if(!body||$('#library-panel')?.hidden||!historyRef)return;
 const id=++token,state=historyRef.currentState,fen=stateToFEN(state);if(libraryFilter?.fen!==fen)libraryFilter=null;
 if(!rootRequested&&!libraryFilter&&historyRef.isEmpty&&fen===stateToFEN(initialState())){if(cnt)cnt.textContent='0';body.innerHTML='<div class="lib-empty">Выберите вкладку или сделайте ход — покажу партии из библиотеки</div>';return;}
 const display=indexProgress?.stage==='index'?indexProgress.text+' · '+Math.floor(indexProgress.done/Math.max(1,indexProgress.total)*100)+'%':'Читаем библиотеку RDG…';body.innerHTML='<div class="lib-empty"></div>';body.firstChild.textContent=display;let arr;
 try{arr=await lookup(fen,true);}catch(e){if(id===token)body.textContent='Ошибка библиотеки: '+e.message;return;}
 if(id!==token||stateToFEN(historyRef.currentState)!==fen)return;
 if(libraryFilter)arr=arr.filter(g=>g.mv===libraryFilter.move);
 const filter=libraryFilter?'<div class="lib-filter"><span>Ход: '+esc(libraryFilter.move)+'</span><button class="set-opt" data-library-reset>Все ходы</button></div>':'';
 if(cnt)cnt.textContent=String(arr.length);
 if(!arr.length){body.innerHTML=filter+'<div class="lib-empty">В библиотеке нет партий с этим ходом из позиции</div>';return;}
 const num=Math.floor(state.plies/2)+1+(state.plies%2?'…':'.');
 body.innerHTML=filter+arr.map(g=>'<div class="lib-group"><div class="lib-head"><span class="lib-move" data-move="'+esc(g.mv)+'" title="Сыграть этот ход">'+num+' '+esc(g.mv)+'</span><span class="lib-head-right"><span class="lib-stat">'+g.total+' · '+g.w+'–'+g.d+'–'+g.l+'</span></span></div>'+(g.best?'<div class="open-line">'+esc(lineText(g.best,state))+'</div>'+gameButton(g.best):'')+'<button class="set-opt lib-imported" data-library-examples="'+esc(g.mv)+'" data-offset="0" data-total="'+g.total+'">Другие партии: '+g.total+'</button><div class="lib-examples"></div></div>').join('');
}
async function examples(btn){
 const group=btn.closest('.lib-group'),box=group.querySelector('.lib-examples'),fen=stateToFEN(historyRef.currentState),move=btn.dataset.libraryExamples,offset=Number(btn.dataset.offset);
 if(!offset&&box.childElementCount){box.replaceChildren();return;}btn.disabled=true;
 try{const r=await rdgRequest('examples',{fen,move,offset,limit:20});if(!box.isConnected||stateToFEN(historyRef.currentState)!==fen)return;
  box.querySelector('[data-library-examples]')?.remove();box.insertAdjacentHTML('beforeend',r.games.map(gameButton).join(''));const next=offset+r.games.length;
  if(next<r.total)box.insertAdjacentHTML('beforeend','<button class="set-opt" data-library-examples="'+esc(move)+'" data-offset="'+next+'">Ещё '+(r.total-next)+'</button>');
 }catch(e){showToast(e.message,'error');}finally{btn.disabled=false;}
}
export function initLibraryUI({history,openGame}){
 historyRef=history;openGameRef=openGame;
 document.addEventListener('rdg:index-progress',e=>{indexProgress=e.detail;const body=$('#library-body');if(body&&!$('#library-panel')?.hidden&&indexProgress.stage==='index'){body.innerHTML='<div class="lib-empty"></div>';body.firstChild.textContent=indexProgress.text+' · '+Math.floor(indexProgress.done/Math.max(1,indexProgress.total)*100)+'%';}if(indexProgress.stage==='warning')showToast(indexProgress.text,'error');});
 $('#library-body')?.addEventListener('click',async e=>{
  if(e.target.closest('[data-library-reset]')){libraryFilter=null;$('#library-body').scrollTop=0;renderLibrary();return;}
  const more=e.target.closest('[data-library-examples]');if(more){await examples(more);return;}
  const btn=e.target.closest('[data-rdg-game]');if(btn){btn.disabled=true;try{const g=await rdgRequest('game',{gameId:btn.dataset.rdgGame,ply:Number(btn.dataset.rdgPly)});await openGameRef(g.pdn,g.ply);}catch(err){showToast(err.message,'error');}finally{btn.disabled=false;}return;}
  const mv=e.target.closest('.lib-move');if(mv){const s=historyRef.currentState;if(getGameStatus(s).over){showToast('Партия завершена');return;}const m=getLegalMoves(s).find(m=>normalizedMove(moveToString(m))===normalizedMove(mv.dataset.move));if(m)historyRef.addMove(m);}
 });
 document.addEventListener('click',e=>{if(e.target.closest('[data-tab="library-panel"]')){rootRequested=true;renderLibrary();}});
 document.addEventListener('app:sync',renderLibrary);renderLibrary();
 return {showMove(move){rootRequested=true;libraryFilter={fen:stateToFEN(historyRef.currentState),move:normalizedMove(move)};$('#library-body').scrollTop=0;renderLibrary();},refresh(){cache.clear();renderLibrary();}};
}
// Historical record converter retained for tests and migration tools; never used to seed the old library.
export function libraryPDN(game){
 const headers={Event:game.event,Site:game.site,Date:game.date,Round:game.round,White:game.white,Black:game.black,Result:game.result||'*',GameType:game.gameType||'25',SetUp:'1',FEN:game.plies[0].fen};
 const tags=Object.entries(headers).map(([k,v])=>'['+k+' "'+String(v??'?').replace(/\\/g,'\\\\').replace(/"/g,'\\"').replace(/[\r\n]/g,' ')+'"]').join('\n');
 const plies=game.plies.map((r,i)=>{const p=(game.startPly||0)+i;return (p%2===0?(Math.floor(p/2)+1)+'. ':i===0?(Math.floor(p/2)+1)+'... ':'')+r.m;});
 return tags+'\n\n'+plies.join(' ')+' '+headers.Result;
}
