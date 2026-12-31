/** Personal game collections, RDP1 files/working snapshots; no JSON migration. */
import {idbGet,idbPut,idbBulkPut} from './idb.js';
import {downloadBlob,loadPrefs} from './storage.js';
import {readBlobBytes} from './pdn-stream.js';
import {showToast} from './toast.js';
import {stateToFEN,moveToString} from './rules.js';
import {normalizedMove,resultFor,gameIdentity} from './master-index.js';
import {encodePersonal,decodePersonal,emptyPersonal,snapshotGame,RDP_MIME} from './rdg/personal.js';
const KEY='gamesdb-rdp-v1',HANDLE=KEY+'-handle',PREVIOUS=KEY+'-previous';
const $=s=>document.querySelector(s),esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const real=v=>typeof v==='string'&&v.trim()!==''&&v.trim()!=='?';
const safeName=s=>(s||'database').replace(/[^\wа-яёА-ЯЁ -]/g,'').trim().replace(/\s+/g,'_')||'database';
const SORT_NEXT={date:'white',white:'result',result:'date'},SORT_TITLE={date:'Сортировка: по дате',white:'Сортировка: по игроку',result:'Сортировка: по результату'};
let db=null,committed=null,dbLoad=null,fileHandle=null,currentBaseId=null,selectedId=null,loadGameRef=null,dbWired=false,busy=false,dialogPending=false,searchStr='',sortMode='date',positionIndex=null,indexGeneration=0;
let autosaveTimer=null,bindingEpoch=0,fileWrites=Promise.resolve();
const curBase=()=>db?.bases.find(b=>b.id===currentBaseId)||null;
function dirtyIndex(){positionIndex=null;indexGeneration++;}
function invalidateBinding(){clearTimeout(autosaveTimer);autosaveTimer=null;bindingEpoch++;}
async function writeToHandle(h,bytes){const w=await h.createWritable();try{await w.write(bytes);await w.close();}catch(e){try{await w.abort?.();}catch{}throw e;}}
function scheduleAutosave(bytes){
 clearTimeout(autosaveTimer);if(globalThis.CheckersAndroid||!loadPrefs().gdbAutosave||!fileHandle)return;
 const epoch=bindingEpoch,h=fileHandle;
 autosaveTimer=setTimeout(()=>{fileWrites=fileWrites.then(async()=>{if(epoch!==bindingEpoch||h!==fileHandle||!loadPrefs().gdbAutosave)return;if(h.queryPermission&&await h.queryPermission({mode:'readwrite'})!=='granted')return;if(epoch===bindingEpoch&&h===fileHandle)await writeToHandle(h,bytes);}).catch(e=>showToast('Автосохранение: '+e.message,'error'));},500);
}
async function replaceDb(next,h=null){
 const bytes=encodePersonal(next);invalidateBinding();await fileWrites;
 await idbBulkPut('kv',[...(committed?[{key:PREVIOUS,value:committed}]:[]),{key:KEY,value:bytes},{key:HANDLE,value:h}]);
 db=next;committed=bytes;fileHandle=h;currentBaseId=db.bases[0].id;selectedId=null;dirtyIndex();refreshUI();
}
async function persist(){
 try{const bytes=encodePersonal(db);await idbPut('kv',{key:KEY,value:bytes});committed=bytes;dirtyIndex();scheduleAutosave(bytes);refreshUI();return true;}
 catch(e){if(committed){db=decodePersonal(committed);if(!curBase())currentBaseId=db.bases[0].id;selectedId=null;dirtyIndex();refreshUI();}showToast('Не удалось сохранить базу: '+e.message,'error');return false;}
}
function ensureDb(){
 if(db)return Promise.resolve(db);
 if(!dbLoad)dbLoad=(async()=>{
  const rec=await idbGet('kv',KEY),handle=await idbGet('kv',HANDLE).catch(()=>null);
  const next=rec?decodePersonal(rec.value):emptyPersonal();const bytes=rec?rec.value:encodePersonal(next);
  if(!rec)await idbPut('kv',{key:KEY,value:bytes});
  db=next;committed=bytes;fileHandle=globalThis.CheckersAndroid?null:handle?.value||null;currentBaseId=db.bases[0].id;
  if(!dbWired){wire();dbWired=true;}refreshUI();return db;
 })().catch(e=>{dbLoad=null;throw e;});
 return dbLoad;
}
export function initGamesDBUI({loadGame}){loadGameRef=loadGame;const visible=()=>{if(!$('#gamesdb-panel')?.hidden)ensureDb().catch(e=>{const body=$('#gdb-list');if(body)body.textContent='Ошибка базы: '+e.message;});};document.addEventListener('app:sync',visible);visible();}
function refreshUI(){
 if(!db)return;$('#gdb-db-name').textContent=db.name;
 const sel=$('#gdb-base');sel.innerHTML=db.bases.map(b=>'<option value="'+b.id+'" '+(b.id===currentBaseId?'selected':'')+'>'+esc(b.name)+' ('+b.games.length+')</option>').join('');renderList();
}
const tag=(g,k)=>g.headers[k]??'?';
function alignPersonalList(){
 const list=$('#gdb-list');if(!list||list.scrollTop<=0)return;
 const top=list.getBoundingClientRect().top+list.clientTop;
 const card=[...list.querySelectorAll('.gdb-card')].find(e=>e.getBoundingClientRect().bottom>top+.5);
 if(card)list.scrollTop=Math.max(0,list.scrollTop+card.getBoundingClientRect().top-top-(parseFloat(getComputedStyle(list).paddingTop)||0));
}
function renderList(reset=false){
 const list=$('#gdb-list');if(!list)return;const games=curBase()?.games||[],q=searchStr.trim().toLowerCase();
 let arr=games.filter(g=>!q||Object.values(g.headers).some(v=>real(v)&&v.toLowerCase().includes(q)));
 arr.sort((a,b)=>sortMode==='white'?tag(a,'White').localeCompare(tag(b,'White'),'ru'):sortMode==='result'?tag(a,'Result').localeCompare(tag(b,'Result')):tag(b,'Date').localeCompare(tag(a,'Date')));
 list.innerHTML=arr.length?arr.map(g=>'<div class="gdb-card'+(g.id===selectedId?' sel':'')+'" data-id="'+g.id+'" title="Открыть партию в анализаторе"><div class="gdb-line1"><span class="gdb-names">'+esc(tag(g,'White'))+' — '+esc(tag(g,'Black'))+'</span><span class="gdb-res">'+esc(tag(g,'Result'))+'</span></div><div class="gdb-line2">'+([tag(g,'Event'),tag(g,'Date')].filter(real).map(esc).join(' · ')||'—')+'</div></div>').join(''):'<div class="lib-empty">'+(q?'Партии не найдены':'В базе пока нет партий')+'</div>';
 if(reset)list.scrollTop=0;
}
// Native prompt/confirm leaks WebView's origin. Use the existing app modal styles.
function ask({title,message='',value=null,actions=[['yes','Подтвердить']]}) {
 if(dialogPending)return Promise.resolve(null);dialogPending=true;const modal=$('#gdb-dialog'),input=$('#gdb-dialog-input'),msg=$('#gdb-dialog-message'),foot=$('#gdb-dialog-actions');
 $('#gdb-dialog-title').textContent=title;msg.textContent=message;msg.hidden=!message;input.hidden=value===null;input.value=value??'';
 foot.innerHTML='<button class="btn-secondary" data-gdb-choice="cancel">Отмена</button>'+actions.map(([k,label],i)=>'<button class="'+(i===actions.length-1?'btn-primary':'btn-secondary')+'" data-gdb-choice="'+esc(k)+'">'+esc(label)+'</button>').join('');
 modal.hidden=false;
 return new Promise(resolve=>{
   const finish=k=>{if(value!==null&&k==='yes'&&!input.value.trim()){input.focus();return;}const result=k==='cancel'?null:value===null?k:input.value.trim();modal.hidden=true;dialogPending=false;modal.removeEventListener('click',click);document.removeEventListener('keydown',key);resolve(result);};
   const click=e=>{const b=e.target.closest('[data-gdb-choice]');if(b)finish(b.dataset.gdbChoice);else if(e.target===modal)finish('cancel');};
   const key=e=>{if(e.key==='Escape')finish('cancel');else if(e.key==='Enter'&&value!==null&&e.target===input){e.preventDefault();finish('yes');}};
   modal.addEventListener('click',click);document.addEventListener('keydown',key);(value===null?foot.querySelector('[data-gdb-choice="cancel"]'):input).focus();
 });
}
async function operation(fn){if(busy)return false;busy=true;try{return await fn();}catch(e){showToast(e.message||String(e),'error');return false;}finally{busy=false;}}
const nextId=items=>items.reduce((max,g)=>Math.max(max,g.id),0)+1;
export async function addCurrentToDb(headers,history){
 let saved;try{saved=snapshotGame(headers,history);}catch(e){showToast(e.message,'error');return false;}
 return operation(async()=>{await ensureDb();const b=curBase();if(!b)return false;
   let choice='new',sel=b.games.find(g=>g.id===selectedId);
   if(sel)choice=await ask({title:'Сохранение партии',message:'«'+tag(sel,'White')+' — '+tag(sel,'Black')+'»',actions:[['new','Новая'],['overwrite','Заменить']]});
   if(!choice)return false;
   if(choice==='overwrite'){const i=b.games.indexOf(sel);b.games[i]={id:sel.id,...saved};selectedId=sel.id;}else{const id=nextId(b.games);b.games.push({id,...saved});selectedId=null;}
   if(await persist()){showToast(choice==='overwrite'?'Партия обновлена':'Партия добавлена');return true;}return false;
 });
}
function pickFile(){return new Promise((resolve,reject)=>{const i=$('#gdb-db-file');i.value='';const cleanup=()=>{i.removeEventListener('change',change);i.removeEventListener('cancel',cancel);};const change=()=>{const f=i.files?.[0];cleanup();resolve(f||null);};const cancel=()=>{cleanup();resolve(null);};i.addEventListener('change',change);i.addEventListener('cancel',cancel);i.click();});}
function wire(){
 const on=(id,fn)=>$(id)?.addEventListener('click',()=>operation(fn));
 on('#gdb-new-db',async()=>{const name=await ask({title:'Новый файл базы',message:'Текущая рабочая база будет закрыта. Сохраните её заранее, если нужно.',value:'Новая база данных',actions:[['yes','Создать']]});if(name){await replaceDb(emptyPersonal(name));showToast('Создана новая база');}});
 on('#gdb-open-db',async()=>{
  let file,h=null;if(!globalThis.CheckersAndroid&&window.showOpenFilePicker){try{[h]=await window.showOpenFilePicker({types:[{description:'Личная база RDP',accept:{[RDP_MIME]:['.rdp']}}]});file=await h.getFile();}catch(e){if(e.name==='AbortError')return;h=null;}}
  if(!file)file=await pickFile();if(!file)return;if(file.size>16*1024*1024+65556)throw Error('Файл RDP слишком велик');
  const next=decodePersonal(await readBlobBytes(file));
  if(db.bases.some(b=>b.games.length)&&!await ask({title:'Открыть другую базу?',message:'Текущая рабочая база будет заменена.',actions:[['yes','Открыть']]}))return;
  await replaceDb(next,h);showToast('Открыта база «'+db.name+'»');
 });
 on('#gdb-save-db',async()=>{
  const bytes=encodePersonal(db),name=safeName(db.name)+'.rdp';
  if(!globalThis.CheckersAndroid&&window.showSaveFilePicker){try{const h=await window.showSaveFilePicker({suggestedName:name,types:[{description:'Личная база RDP',accept:{[RDP_MIME]:['.rdp']}}]});invalidateBinding();await fileWrites;await writeToHandle(h,bytes);await idbPut('kv',{key:HANDLE,value:h});fileHandle=h;showToast('База сохранена');return;}catch(e){if(e.name==='AbortError')return;throw e;}}
  if(await downloadBlob(name,new Blob([bytes],{type:RDP_MIME})))showToast('База сохранена');
 });
 $('#gdb-base').addEventListener('change',e=>{if(busy){refreshUI();return;}currentBaseId=Number(e.target.value);selectedId=null;renderList(true);});
 on('#gdb-base-new',async()=>{const name=await ask({title:'Новая база',value:'',actions:[['yes','Создать']]});if(name){const id=nextId(db.bases);db.bases.push({id,name,games:[]});currentBaseId=id;selectedId=null;if(await persist())showToast('База создана');}});
 on('#gdb-base-rename',async()=>{const b=curBase();if(!b)return;const name=await ask({title:'Название базы',value:b.name,actions:[['yes','Сохранить']]});if(name){b.name=name;if(await persist())showToast('База переименована');}});
 on('#gdb-base-del',async()=>{const b=curBase();if(!b||!await ask({title:'Удалить базу?',message:'«'+b.name+'» · партий '+b.games.length,actions:[['yes','Удалить']]}))return;db.bases=db.bases.filter(x=>x!==b);if(!db.bases.length)db.bases=emptyPersonal().bases;currentBaseId=db.bases[0].id;selectedId=null;if(await persist())showToast('База удалена');});
 $('#gdb-search-btn').addEventListener('click',()=>{const i=$('#gdb-search');i.hidden=!i.hidden;if(!i.hidden){alignPersonalList();i.focus();}else{i.value='';searchStr='';renderList(true);}});
 $('#gdb-search').addEventListener('input',e=>{searchStr=e.target.value;renderList(true);});$('#gdb-sort').addEventListener('click',e=>{sortMode=SORT_NEXT[sortMode];e.currentTarget.title=SORT_TITLE[sortMode];renderList(true);});
 $('#gdb-add').addEventListener('click',()=>{if(!busy)document.dispatchEvent(new CustomEvent('app:gdb-add'));});
 on('#gdb-del',async()=>{const b=curBase(),g=b?.games.find(x=>x.id===selectedId);if(!g){showToast('Сначала выберите партию');return;}if(!await ask({title:'Удалить партию?',message:tag(g,'White')+' — '+tag(g,'Black'),actions:[['yes','Удалить']]}))return;b.games=b.games.filter(x=>x!==g);selectedId=null;if(await persist())showToast('Партия удалена');});
 $('#gdb-list').addEventListener('click',e=>{const card=e.target.closest('.gdb-card');if(!card)return;operation(async()=>{const g=curBase()?.games.find(x=>x.id===Number(card.dataset.id));if(g&&await loadGameRef(g)){selectedId=g.id;renderList();}});});
}
async function buildPersonalIndex(){
 const version=indexGeneration,source=db,groups=new Map();let count=0;
 for(const b of source?.bases||[])for(const game of b.games){
  if(version!==indexGeneration)return null;const h=game.headers;if(h.XRecovered)continue;
  let node=game.tree[0],seen=new Set(),line=[],cursor=node;while(cursor){line.push(moveToString(cursor.move));cursor=cursor.children[0];}
  const identity=await gameIdentity({white:h.White,black:h.Black,event:h.Event,site:h.Site,date:h.Date,round:h.Round,result:h.Result,fen:stateToFEN(game.rootState),moves:line});
  while(node){const fen=stateToFEN(node.before),mv=normalizedMove(moveToString(node.move)),key=fen+'|'+mv;
   if(!seen.has(key)){seen.add(key);let byMove=groups.get(fen);if(!byMove)groups.set(fen,byMove=new Map());const g=byMove.get(mv)||{from:node.move.from,to:node.move.to,mv,w:0,d:0,l:0,unknown:0,total:0,records:[]};
    if(!g.records.some(x=>x.id===identity)){const outcome=resultFor(fen[0],h.Result);g[outcome]++;g.total++;g.records.push({id:identity,outcome});}byMove.set(mv,g);}
   node=node.children[0];
  }
  if(++count%12===0)await new Promise(r=>setTimeout(r,0));
 }
 return version===indexGeneration?groups:null;
}
export async function getGamesDbStats(fen){await ensureDb();if(!positionIndex)positionIndex=buildPersonalIndex().catch(()=>null);const i=await positionIndex;return i?[...(i.get(fen)?.values()||[])]:[];}
