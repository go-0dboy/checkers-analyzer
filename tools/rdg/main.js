import {BoardUI} from '../../js/board.js';
import {initialState,createState,stateToFEN,isDarkSquare,nameToIdx} from './rules.js';
import {strictFEN,RESULT} from './codec.js';
import {downloadBlob} from './storage.js';
const $=id=>document.getElementById(id),fmt=n=>Number(n||0).toLocaleString('ru-RU'),outcomes=['Белые победили','Ничья','Чёрные победили'];
let info={games:0,plies:0,index:false},ready=false,busy=false,unsaved=false,current=null,ply=0,boardState=initialState(),setup=false,selectedPiece='w',gOffset=0,sOffset=0,gTotal=0,sTotal=0,searchActive=false,fileMode='open',seq=0,worker;
const queue=new Map(),limit=50;
function status(s){$('message').textContent=s;}
function safety(fn){return async(...args)=>{if(!ready||busy)return;try{await fn(...args);}catch(e){status('Ошибка: '+(e?.message||e));}};}
function infoUpdate(i){if(i)info=i;$('count').textContent=fmt(info.games);$('plies').textContent=fmt(info.plies);$('idx').textContent=info.index?fmt(info.unique):'Нет';$('idx').title=info.index?fmt(info.positions)+' вхождений, '+fmt(info.indexBytes)+' байт':'Индекс не построен';enable();}
function enable(){for(const id of ['import','open','merge','build','save','export-pdn','clear-db','go-game','search','save-game','gp','gn','sp','sn','tab-games','tab-position','setup','current-pos','apply-setup'])$(id).disabled=!ready||busy;
 $('build').disabled||=!info.games;$('save').disabled||=!info.games;$('export-pdn').disabled||=!info.games;$('clear-db').disabled||=!info.games;$('go-game').disabled||=!info.games;$('search').disabled||=!info.index;$('save-game').disabled||=!current||setup;$('gp').disabled||=gOffset===0;$('gn').disabled||=gOffset+limit>=gTotal;$('sp').disabled||=sOffset===0;$('sn').disabled||=sOffset+limit>=sTotal;
 for(const [id,dis] of [['first',ply===0],['prev',ply===0],['next',!current||ply===current.route.length],['last',!current||ply===current.route.length]])$(id).disabled=busy||setup||!current||dis;
 $('progress-row').hidden=!busy;$('cancel').disabled=!busy;
}
const board=new BoardUI({boardEl:$('board'),frameEl:$('board-frame'),coords:{top:$('ct'),bottom:$('cb'),left:$('cl'),right:$('cr')}});board.setInteractive(false);
const filters=()=>({player:$('filter-player').value,event:$('filter-event').value,site:$('filter-site').value,date:$('filter-date').value});
function updateBoard(){
 if(!setup&&current){boardState=strictFEN(current.states[ply]);const p=ply?current.route[ply-1].split(/[-:]/):null;board.render(boardState,{lastMove:p?{from:nameToIdx(p[0]),to:nameToIdx(p.at(-1))}:null});$('game-title').textContent='Партия № '+fmt(current.game+1)+' · '+RESULT[current.result];const m=current.metadata||[];$('game-meta').textContent=[m[0]||'?',m[1]||'?'].join(' — ')+[m[2],m[3],m[4],m[5]&&'Тур '+m[5]].filter(v=>v&&v!=='?').map(v=>' · '+v).join('');}
 else{board.render(boardState);$('game-title').textContent=setup?'Расстановка позиции':'Позиция';$('game-meta').textContent='';}
 $('turn').textContent=boardState.turn==='w'?'Ход белых':'Ход чёрных';$('ply-label').textContent=current&&!setup?fmt(ply)+' / '+fmt(current.route.length):'0 / 0';
 $('notation').querySelectorAll('button').forEach((b,i)=>b.classList.toggle('active',i+1===ply&&!setup));
 const active=$('notation').querySelector('.active');if(active&&$('notation').scrollHeight>$('notation').clientHeight){const box=$('notation'),r=active.getBoundingClientRect(),b=box.getBoundingClientRect();if(r.top<b.top)box.scrollTop+=r.top-b.top;else if(r.bottom>b.bottom)box.scrollTop+=r.bottom-b.bottom;}
 enable();
}
function setPly(p){if(!current||setup)return;ply=Math.min(current.route.length,Math.max(0,p));updateBoard();}
function showGame(g,p=0){current=g;ply=Math.min(g.route.length,Math.max(0,p));setup=false;board.setSetupMode(false);$('setup-panel').hidden=true;$('notation').replaceChildren();const root=strictFEN(g.start),fragment=document.createDocumentFragment();
 for(let i=0;i<g.route.length;i++){const n=i+(root.turn==='b'?1:0),b=document.createElement('button');b.textContent=(n%2===0?Math.floor(n/2)+1+'. ':i===0?'1... ':'')+g.route[i];b.addEventListener('click',()=>setPly(i+1));fragment.append(b);}$('notation').append(fragment);updateBoard();}
function setPosition(s){setup=false;board.setSetupMode(false);$('setup-panel').hidden=true;current=null;ply=0;boardState=s;$('notation').replaceChildren();updateBoard();}
board.on('squareclick',({sq})=>{if(!setup||busy||!isDarkSquare(sq))return;const b=boardState.board.slice();b[sq]=selectedPiece||null;boardState=createState(b,boardState.turn);board.render(boardState);$('fen').value=stateToFEN(boardState);});
function clearSearch(){searchActive=false;sOffset=0;sTotal=0;$('match-count').textContent='';$('stats').replaceChildren();$('matches').replaceChildren();$('move-filter').replaceChildren(new Option('Все ходы','*'));$('search-page').textContent='';enable();}
function row(el,one,fn){const b=document.createElement('button');b.className='rdg-row';const left=document.createElement('span');left.textContent='№ '+fmt(one.game+1)+(one.move!==undefined?' · '+(one.move||'Конец партии'):'');const right=document.createElement('small');right.textContent=RESULT[one.result]+' · '+fmt(one.ply)+(one.move===undefined?' пх.':' пх.');const m=one.metadata||[];const detail=document.createElement('small');detail.className='rdg-row-meta';detail.textContent=[(m[0]||'?')+' — '+(m[1]||'?'),m[2],m[3],m[4],m[5]&&'Тур '+m[5]].filter(v=>v&&v!=='?').join(' · ');b.append(left,right,detail);b.onclick=fn;el.append(b);}
function pagesText(offset,total){return total?fmt(offset+1)+'–'+fmt(Math.min(offset+limit,total))+' из '+fmt(total):'0';}
function renderList(r){gTotal=r.total;$('games-list').replaceChildren();for(const one of r.rows)row($('games-list'),one,safety(()=>openGame(one.game,0)));$('games-page').textContent=pagesText(gOffset,gTotal);enable();}
function renderMatches(r){sTotal=r.total;$('matches').replaceChildren();for(const one of r.rows)row($('matches'),one,safety(()=>openGame(one.game,one.ply)));$('search-page').textContent=pagesText(sOffset,sTotal);enable();}
function renderStats(stats){
 $('stats').replaceChildren();$('move-filter').replaceChildren(new Option('Все ходы','*'));let total=0;
 for(const a of stats){total+=a.count;$('move-filter').append(new Option((a.move||'Конец партии')+' · '+fmt(a.count),a.move));const line=document.createElement('div');line.className='rdg-stat';const b=document.createElement('button'),t=document.createElement('b');t.textContent=a.move||'Конец';b.append(t);b.onclick=safety(async()=>{$('move-filter').value=a.move;sOffset=0;await refreshMatches();});const bar=document.createElement('span');bar.className='rdg-mbar';for(const n of a.result){const x=document.createElement('i');x.style.width=(100*n/a.count)+'%';bar.append(x);}const counts=document.createElement('small');counts.textContent=a.result.map(fmt).join(' / ');line.title='Белые / ничьи / чёрные';line.append(b,bar,counts);$('stats').append(line);}
 $('match-count').textContent=fmt(total)+' вхождений · '+fmt(stats.length)+' вариантов (Б / Н / Ч)';
}
function rpc(type,data={}){return new Promise((resolve,reject)=>{const id=++seq;queue.set(id,{resolve,reject});worker.postMessage({type,id,...data});});}
function countsText(c){return 'Добавлено '+fmt(c.added)+' · дубли '+fmt(c.duplicates)+' · различающиеся исходы '+fmt(c.conflicts)+' · ошибки '+fmt(c.invalid)+(c.expanded?' · раскрыто взятий '+fmt(c.expanded):'');}
async function operation(type,data={}){
 busy=true;$('progress').value=0;enable();try{const v=await rpc(type,data);infoUpdate(v.info);return v;}finally{busy=false;enable();}
}
async function refreshList(){renderList(await rpc('list',{offset:gOffset,limit,result:+$('list-result').value,filters:filters()}));}
async function refreshMatches(){if(!searchActive)return;const move=$('move-filter').value;renderMatches(await rpc('queryPage',{offset:sOffset,limit,move:move==='*'?null:move,result:+$('search-result').value}));}
async function openGame(game,at){const g=await operation('view',{game});showGame(g,at);if(innerWidth<=760)$('board-frame').scrollIntoView({block:'center',behavior:'smooth'});}
async function save(name,blob){if(!blob)return;busy=true;enable();try{status('Сохранение файла…');const v=await downloadBlob(name,blob);if(v){status('Файл подготовлен: '+name+' · '+fmt(blob.size)+' Б');return true;}status('Сохранение отменено');return false;}finally{busy=false;enable();}}
function confirmDiscard(){return !unsaved||confirm('Есть изменения, не сохранённые в RDG-файл. Продолжить?');}
function chooseRDG(mode){if(mode==='open'&&!confirmDiscard())return;fileMode=mode;$('rdg-file').value='';$('rdg-file').click();}
$('toggle-ops').onclick=()=>{const e=$('operations');const c=e.classList.toggle('collapsed');$('toggle-ops').textContent=c?'▾ Управление базой':'▴ Управление базой';};
function clearError(){ $('errors').hidden=true;$('error-text').textContent='';}
function report(v){if(v.counts){status((v.cancelled?'Остановлено. ':'')+countsText(v.counts));if(v.counts.errors?.length){$('errors').hidden=false;$('error-text').textContent=v.counts.errors.join('\n');}}else if(v.cancelled)status('Операция отменена');}
$('import').onclick=safety(()=>{$('pdn-file').value='';$('pdn-file').click();});
$('open').onclick=safety(()=>chooseRDG('open'));$('merge').onclick=safety(()=>chooseRDG('merge'));
$('pdn-file').onchange=safety(async()=>{const files=[...$('pdn-file').files];if(!files.length)return;clearError();const v=await operation('import',{files,encoding:$('encoding').value});if(v.counts.added){unsaved=true;clearSearch();}report(v);gOffset=0;await refreshList();});
$('rdg-file').onchange=safety(async()=>{const file=$('rdg-file').files[0];if(!file)return;clearError();const v=await operation(fileMode,{file});if(!v.cancelled){if(fileMode==='open'){setPosition(initialState());unsaved=false;clearSearch();status('Открыто '+fmt(v.info.games)+' партий · '+(v.info.index?'индекс готов':'индекс отсутствует'));}else{if(v.counts.added){unsaved=true;clearSearch();}report(v);}}else if(v.counts){if(v.counts.added){unsaved=true;clearSearch();}report(v);}else status('Операция отменена');gOffset=0;await refreshList();});
$('build').onclick=safety(async()=>{const v=await operation('index');if(v.cancelled){status('Построение индекса отменено');return;}unsaved=true;clearSearch();status('Индекс построен: '+fmt(info.positions)+' позиций · '+fmt(info.indexBytes)+' Б (оценка контейнера)');});
$('save').onclick=safety(async()=>{const v=await operation('export');if(v.cancelled){status('Упаковка отменена');return;}if(await save('Checkers-Base.rdg',v.blob))unsaved=false;});
$('export-pdn').onclick=safety(async()=>{const v=await operation('exportPDN');if(v.cancelled){status('Экспорт отменён');return;}await save('Checkers-Base.pdn',v.blob);});
$('save-game').onclick=safety(async()=>{if(!current)return;const v=await operation('exportGame',{game:current.game});await save('Game-'+(current.game+1)+'.pdn',v.blob);});
$('clear-db').onclick=safety(async()=>{if(!confirmDiscard()||!confirm('Создать пустую базу? Текущая рабочая копия будет удалена.'))return;await operation('clear');unsaved=false;clearSearch();setPosition(initialState());gOffset=0;await refreshList();status('Создана пустая база');});
$('cancel').onclick=()=>{worker.postMessage({type:'cancel'});$('cancel').disabled=true;status('Остановка после текущего шага…');};
for(const k of ['filter-player','filter-event','filter-site','filter-date'])$(k).onchange=safety(async()=>{gOffset=0;await refreshList();if(searchActive){const v=await operation('query',{fen:$('fen').value,limit,filters:filters()});sOffset=0;$('search-result').value='-1';renderStats(v.stats);renderMatches(v);}});
$('clear-filters').onclick=safety(async()=>{for(const k of ['filter-player','filter-event','filter-site','filter-date'])$(k).value='';gOffset=0;await refreshList();if(searchActive){const v=await operation('query',{fen:$('fen').value,limit});sOffset=0;$('search-result').value='-1';renderStats(v.stats);renderMatches(v);}});
$('list-result').onchange=safety(async()=>{gOffset=0;await refreshList();});$('gp').onclick=safety(async()=>{gOffset=Math.max(0,gOffset-limit);await refreshList();});$('gn').onclick=safety(async()=>{gOffset+=limit;await refreshList();});
$('go-game').onclick=safety(async()=>{const n=+$('game-number').value;if(!Number.isInteger(n)||n<1||n>info.games)throw Error('Номер партии вне диапазона');await openGame(n-1,0);});
$('game-number').onkeydown=e=>{if(e.key==='Enter')$('go-game').click();};
$('first').onclick=()=>setPly(0);$('prev').onclick=()=>setPly(ply-1);$('next').onclick=()=>setPly(ply+1);$('last').onclick=()=>setPly(current?.route.length||0);$('flip').onclick=()=>board.toggleFlip();
window.addEventListener('keydown',e=>{if(busy||setup||['INPUT','SELECT','TEXTAREA','BUTTON'].includes(e.target.tagName))return;if(e.key==='ArrowLeft')setPly(ply-1);if(e.key==='ArrowRight')setPly(ply+1);});
function tab(which){for(const x of ['games','position']){$('tab-'+x).classList.toggle('active',x===which);$('tab-'+x).setAttribute('aria-selected',String(x===which));$(x+'-panel').hidden=x!==which;}if(which==='position'&&!$('fen').value)$('fen').value=stateToFEN(boardState);}
$('tab-games').onclick=()=>tab('games');$('tab-position').onclick=()=>tab('position');
$('current-pos').onclick=()=>{$('fen').value=stateToFEN(boardState);};
$('setup').onclick=safety(()=>{setup=true;boardState=$('fen').value?strictFEN($('fen').value):boardState;board.setSetupMode(true);$('setup-panel').hidden=false;$('setup-turn').value=boardState.turn;$('fen').value=stateToFEN(boardState);updateBoard();$('board-frame').scrollIntoView({block:'center',behavior:'smooth'});});
$('palette').querySelectorAll('[data-piece]').forEach(b=>b.onclick=()=>{selectedPiece=b.dataset.piece;$('palette').querySelectorAll('[data-piece]').forEach(e=>e.classList.toggle('active',e===b));});
$('setup-turn').onchange=()=>{boardState=createState(boardState.board,$('setup-turn').value);$('fen').value=stateToFEN(boardState);updateBoard();};
$('empty').onclick=()=>{boardState=createState(Array(64).fill(null),$('setup-turn').value);$('fen').value=stateToFEN(boardState);updateBoard();};$('initial').onclick=()=>{boardState=initialState();$('setup-turn').value='w';$('fen').value=stateToFEN(boardState);updateBoard();};
$('apply-setup').onclick=safety(()=>{setPosition(strictFEN(stateToFEN(boardState)));$('fen').value=stateToFEN(boardState);});
$('search').onclick=safety(async()=>{const s=strictFEN($('fen').value||stateToFEN(boardState));setPosition(s);$('fen').value=stateToFEN(s);$('search-result').value='-1';const v=await operation('query',{fen:$('fen').value,limit,filters:filters()});searchActive=true;sOffset=0;renderStats(v.stats);renderMatches(v);status('Поиск завершён');});
$('move-filter').onchange=$('search-result').onchange=safety(async()=>{sOffset=0;await refreshMatches();});$('sp').onclick=safety(async()=>{sOffset=Math.max(0,sOffset-limit);await refreshMatches();});$('sn').onclick=safety(async()=>{sOffset+=limit;await refreshMatches();});
for(const [id,attr] of [['theme','theme'],['skin','board']]){let value='';try{value=localStorage.getItem('rdg-'+id)||'';}catch{}if([...$(id).options].some(o=>o.value===value))$(id).value=value;document.documentElement.dataset[attr]=$(id).value;$(id).onchange=()=>{document.documentElement.dataset[attr]=$(id).value;try{localStorage.setItem('rdg-'+id,$(id).value);}catch{}};}
window.addEventListener('beforeunload',e=>{if(unsaved||busy){e.preventDefault();e.returnValue='';}});
function startup(){const url=globalThis.__RDG_WORKER?URL.createObjectURL(new Blob([globalThis.__RDG_WORKER],{type:'text/javascript'})):null;worker=new Worker(url||'worker.js');worker.onerror=e=>{status('Ошибка рабочего процесса: '+e.message);for(const q of queue.values())q.reject(Error(e.message||'Рабочий процесс остановлен'));queue.clear();ready=false;busy=false;enable();};worker.onmessage=async e=>{const m=e.data;if(m.type==='ready'){if(url)URL.revokeObjectURL(url);ready=true;infoUpdate(m.info);unsaved=!!m.info.games;status(m.info.games?'Рабочая база восстановлена':'Добавьте PDN или откройте RDG');$('storage').textContent=m.storageError||'Рабочая копия сохраняется в браузере; экспортируйте RDG для переноса.';await refreshList();}else if(m.type==='progress'){const pct=m.total?Math.min(100,m.done/m.total*100):0;$('progress').value=pct;status(m.stage+' · '+pct.toFixed(1)+'%'+(m.counts?' · '+countsText(m.counts):''));}else if(m.type==='warning')$('storage').textContent=m.message;else if(m.type==='reply'){const p=queue.get(m.id);queue.delete(m.id);if(p){if(m.error){infoUpdate(m.info);p.reject(Error(m.error));}else p.resolve(m.value);}}};}
try{updateBoard();enable();startup();globalThis.CheckersAndroid?.ready();}catch(e){status('Ошибка запуска: '+e.message);globalThis.CheckersAndroid?.startupError(e.message);}
