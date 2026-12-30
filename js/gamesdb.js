/**
 * @module gamesdb
 * Панель «База партий». База данных = объект {name, bases:[{id,name,games:[]}]}.
 * Рабочая копия — в IndexedDB (kv 'gamesdb'); файловый handle (File System Access)
 * хранится в kv 'gamesdb-handle' и при включённой настройке gdbAutosave база
 * дописывается в файл при каждом изменении (с запросом разрешения).
 * Команды: новая/открыть/сохранить базу, создать/переименовать/удалить базу,
 * поиск, сортировка, добавить партию (через диалог тегов — канал 'gdb' в main),
 * удалить партию, клик по карточке — загрузить партию в анализатор.
 */
import { idbGet, idbPut, idbBulkPut } from './idb.js';
import { downloadText, pickAndReadFile, loadPrefs } from './storage.js';
import { showToast } from './toast.js';
import { stateToFEN, moveToString } from './rules.js';
import { normalizedMove, resultFor,gameIdentity } from './master-index.js';
import { parsePDN } from './pdn.js';

let gdIndex = new Map(),dbLoad=null,dbWired=false,statsSeq=0,positionIndex=null,indexGeneration=0;
let historyRef = null, loadPdnRef = null;
let db = null, fileHandle = null,committedDb=null,persistQueue=Promise.resolve(),dbVersion=0;
let currentBaseId = null, selectedId = null;
let searchStr = '', sortMode = 'date';
const SORT_NEXT = { date: 'white', white: 'result', result: 'date' };
const SORT_TITLE = { date: 'Сортировка: по дате', white: 'Сортировка: по игроку', result: 'Сортировка: по результату' };

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const real = (v) => typeof v === 'string' && v.trim() !== '' && v.trim() !== '?';
const safeName = (s) => (s || 'database').replace(/[^\wа-яёА-ЯЁ -]/g, '').trim().replace(/\s+/g, '_') || 'database';
const serializeDb = (data=db) => JSON.stringify({ app: 'ru-checkers-analyzer', kind: 'gamesdb', version: 1, name: data.name, bases: data.bases }, null, 1);

export function initGamesDBUI({ history, loadPdn }) {
  historyRef = history; loadPdnRef = loadPdn;
  const visible=()=>{if(!document.getElementById('gamesdb-panel')?.hidden)ensureDb().catch(e=>console.warn('gamesdb init:',e));};
  document.addEventListener('app:sync',visible);visible();
}
function ensureDb(){
 if(db)return Promise.resolve(db);
 if(!dbLoad)dbLoad=Promise.resolve().then(restoreHandle).then(loadWorking).then(()=>{
   if(!dbWired){wire();dbWired=true;}refreshUI();return db;
 }).catch(e=>{dbLoad=null;throw e;});
 return dbLoad;
}

/* ── файловый handle и автосохранение ── */
async function restoreHandle() {
  try { const rec = await idbGet('kv', 'gamesdb-handle'); fileHandle = globalThis.CheckersAndroid?null:rec?.value || null; }
  catch { fileHandle = null; }
}
async function setFileHandle(h) {
  invalidateBinding();fileHandle = h;
  try { await idbPut('kv', { key: 'gamesdb-handle', value: h }); } catch { }
}
async function ensurePermission(h) {
  if (!h?.queryPermission) return true;
  if ((await h.queryPermission({ mode: 'readwrite' })) === 'granted') return true;
  if (!h.requestPermission) return false;
  return (await h.requestPermission({ mode: 'readwrite' })) === 'granted';
}
async function writeToHandle(h, text) {
  const w = await h.createWritable();
  await w.write(text); await w.close();
}
let autosaveTimer=null,bindingEpoch=0,fileWrites=Promise.resolve();
function invalidateBinding(){clearTimeout(autosaveTimer);autosaveTimer=null;bindingEpoch++;}
function scheduleAutosave(){
 clearTimeout(autosaveTimer);autosaveTimer=null;
 if(globalThis.CheckersAndroid||!loadPrefs().gdbAutosave||!fileHandle)return;
 // A delayed write owns an immutable snapshot and the old destination.
 const epoch=bindingEpoch,h=fileHandle,text=serializeDb();
 autosaveTimer=setTimeout(()=>{
   autosaveTimer=null;
   fileWrites=fileWrites.then(async()=>{
     if(epoch!==bindingEpoch||h!==fileHandle||!loadPrefs().gdbAutosave)return;
     // Background work may not pop permission prompts.
     if(h.queryPermission&&await h.queryPermission({mode:'readwrite'})!=='granted')return;
     if(epoch!==bindingEpoch||h!==fileHandle)return;
     await writeToHandle(h,text);
   }).catch(e=>showToast('Автосохранение базы: '+e.message,'error'));
 },500);
}
async function replaceDb(next,h=null){
 // Finish only an already-started write to the old file, and never let the
 // new database contents reach that destination.
 invalidateBinding();await persistQueue;invalidateBinding();await fileWrites;
 const old=committedDb||db,previousHandle=fileHandle;
 try{
   await idbBulkPut('kv',[...(old?[{key:'gamesdb-previous',value:old}]:[]),{key:'gamesdb',value:next},{key:'gamesdb-handle',value:h}]);
 }catch(e){fileHandle=previousHandle;throw e;}
 db=next;committedDb=JSON.parse(JSON.stringify(next));dbVersion++;fileHandle=h;gdIndex.clear();statsSeq++;positionIndex=null;indexGeneration++;currentBaseId=db.bases[0]?.id??null;selectedId=null;refreshUI();
}
/* ── состояние ── */
async function loadWorking() {
  gdIndex.clear();statsSeq++;positionIndex=null;indexGeneration++;
  const rec=await idbGet('kv','gamesdb');
  if(rec&&!Array.isArray(rec.value?.bases)&&!Array.isArray(rec.value?.games))throw Error('Сохранённая база партий имеет неизвестный формат; запись не изменена');
  db = normalizeDb(rec?.value);committedDb=JSON.parse(JSON.stringify(db));
  if (!rec) await idbPut('kv', { key: 'gamesdb', value: db });
  if (!db.bases.some((b) => b.id === currentBaseId)) currentBaseId = db.bases[0]?.id ?? null;
}
export function normalizeDb(raw,{strict=false}={}){
 const empty=()=>({name:'Моя база данных',bases:[{id:1,name:'Мои партии',games:[]}]});
 if(raw==null&&!strict)return empty();
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('Не объект базы данных');
 if(raw.kind!==undefined&&raw.kind!=='gamesdb'||raw.app!==undefined&&raw.app!=='ru-checkers-analyzer'||raw.version!==undefined&&raw.version!==1)throw Error('Неизвестный тип или версия базы');
 const source=Array.isArray(raw.bases)?raw.bases:Array.isArray(raw.games)?[{id:1,name:'Импортированные партии',games:raw.games}]:null;
 if(!source)throw Error('Нет списка баз или партий');
 const ids=new Set();
 const string=(v,fallback)=>typeof v==='string'?v:v==null?fallback:(()=>{throw Error('Некорректное текстовое поле')})();
 const bases=source.map((b,i)=>{
   if(!b||typeof b!=='object'||!Array.isArray(b.games))throw Error('Некорректная база №'+(i+1));
   const id=Number(b.id??i+1);if(!Number.isSafeInteger(id)||id<1||ids.has(id))throw Error('Повторяющийся или недопустимый ID базы');ids.add(id);
   const gids=new Set(),games=b.games.map((g,j)=>{
     if(!g||typeof g!=='object'||typeof g.pdn!=='string'||!g.pdn.trim())throw Error('Нет PDN в партии №'+(j+1));
     const gid=Number(g.id??j+1);if(!Number.isSafeInteger(gid)||gid<1||gids.has(gid))throw Error('Повторяющийся или недопустимый ID партии');gids.add(gid);
     if(strict){const parsed=parsePDN(g.pdn,{strict:true});if(!parsed.tree.length&&!parsed.headers.FEN)throw Error('Нет ходов или позиции в партии '+gid);}
     return {...g,id:gid,white:string(g.white,'?'),black:string(g.black,'?'),event:string(g.event,'?'),site:string(g.site,'?'),date:string(g.date,'?'),round:string(g.round,'?'),result:string(g.result,'*')};
   });
   return {id,name:string(b.name,'База '+(i+1)),games};
 });
 return {name:string(raw.name,'База данных'),bases:bases.length?bases:[{id:1,name:'Мои партии',games:[]}]};
}
async function persist(){
 gdIndex.clear();statsSeq++;positionIndex=null;indexGeneration++;
 const snapshot=JSON.parse(JSON.stringify(db)),version=++dbVersion;
 const work=persistQueue.then(async()=>{
   try{await idbPut('kv',{key:'gamesdb',value:snapshot});committedDb=snapshot;if(version===dbVersion)scheduleAutosave();return true;}
   catch(e){
     if(version===dbVersion&&committedDb){db=JSON.parse(JSON.stringify(committedDb));if(!db.bases.some(b=>b.id===currentBaseId))currentBaseId=db.bases[0]?.id??null;selectedId=null;refreshUI();}
     showToast('Не удалось сохранить рабочую базу: '+e.message,'error');return false;
   }
 });
 persistQueue=work.then(()=>{},()=>{});return work;
}
const curBase = () => db?.bases.find((b) => b.id === currentBaseId) || null;

function refreshUI() {
  if (!db) return;
  const nameEl = $('#gdb-db-name');
  if (nameEl) nameEl.textContent = db.name || '';
  renderBaseSelect(); renderList();
}
function renderBaseSelect() {
  const sel = $('#gdb-base'); if (!sel || !db) return;
  sel.innerHTML = db.bases.map((b) => `<option value="${esc(b.id)}" ${b.id === currentBaseId ? 'selected' : ''}>${esc(b.name)} (${b.games.length})</option>`).join('');
}
function renderList() {
  const list = $('#gdb-list'); if (!list) return;
  const base = curBase(); const games = base ? base.games : [];
  const q = searchStr.trim().toLowerCase();
  let arr = games.slice();
  if (q) arr = arr.filter((g) => [g.white, g.black, g.event, g.site].some((v) => real(v) && v.toLowerCase().includes(q)));
  arr.sort((a, b) => {
    if (sortMode === 'white') return String(a.white).localeCompare(String(b.white), 'ru');
    if (sortMode === 'result') return String(a.result).localeCompare(String(b.result));
    return (b.date || '').localeCompare(a.date || '');
  });
  if (!arr.length) { list.innerHTML = '<div class="lib-empty">В базе пока пусто — добавьте партию или откройте файл базы</div>'; return; }
  list.innerHTML = arr.map((g) => `
    <div class="gdb-card${g.id === selectedId ? ' sel' : ''}" data-id="${esc(g.id)}" title="Открыть партию в анализаторе">
      <div class="gdb-line1"><span class="gdb-names">${esc(g.white)} — ${esc(g.black)}</span><span class="gdb-res">${esc(g.result || '*')}</span></div>
      <div class="gdb-line2">${[g.event, g.date].filter(real).map(esc).join(' · ') || '—'}</div>
    </div>`).join('');
}

/** Сохранение текущей партии в базу с переданными (отредактированными) тегами. */
export async function addCurrentToDb(headers, pdn) {
  if (!db) await ensureDb();
  const base = curBase(); if (!base) { showToast('Сначала создайте базу', 'error'); return; }
  const nextId = base.games.reduce((m, g) => Math.max(m, g.id || 0), 0) + 1;
  const rec = {
    id: nextId,
    white: headers.White || '?', black: headers.Black || '?', event: headers.Event || '?', site: headers.Site || '?',
    date: headers.Date || '?', round: headers.Round || '?', result: headers.Result || '*',
    pdn, createdAt: Date.now(),
  };
  let message='Партия добавлена в базу';
  if (selectedId) {
    const sel = base.games.find((g) => g.id === selectedId);
    if (sel && confirm(`Перезаписать выбранную партию\n«${sel.white} — ${sel.black}»?\n\nОК — перезаписать, Отмена — добавить как новую.`)) {
      rec.id = sel.id; rec.createdAt = sel.createdAt || Date.now();
      base.games = base.games.map((g) => (g.id === sel.id ? rec : g));
      message='Партия перезаписана';
    } else { base.games.push(rec); message='Партия добавлена как новая'; }
  } else { base.games.push(rec); }
  if(await persist()){renderBaseSelect();renderList();showToast(message);}
}

function wire() {
  /* файл базы данных */
  $('#gdb-new-db')?.addEventListener('click', async () => {
    if (!confirm('Создать новую пустую базу данных?\nТекущая будет закрыта (её файл на диске не изменяется).')) return;
    try{await replaceDb({name:'Новая база данных',bases:[{id:1,name:'Мои партии',games:[]}]});showToast('Создана новая база данных — сохраните её в файл');}catch(e){showToast(e.message,'error');}
  });
  $('#gdb-open-db')?.addEventListener('click', async () => {
    if (!globalThis.CheckersAndroid && window.showOpenFilePicker) {
      try {
        const [h] = await window.showOpenFilePicker({ types: [{ description: 'База данных партий', accept: { 'application/json': ['.json'] } }] });
        const file = await h.getFile();
        await applyDbText(await file.text(),h);
        return;
      } catch (e) { if (e?.name === 'AbortError') return; }
    }
    let text;
    try { text = await pickAndReadFile($('#gdb-db-file'), '.json'); } catch (e) { showToast(e.message, 'error'); return; }
    if (text == null) return;
    await applyDbText(text);
  });
  $('#gdb-save-db')?.addEventListener('click', async () => {
    if (!db) return;
    const text = serializeDb();
    const name = safeName(db.name) + '.json';
    if (!globalThis.CheckersAndroid && window.showSaveFilePicker) {
      try {
        const h = await window.showSaveFilePicker({ suggestedName: name, types: [{ description: 'База данных партий', accept: { 'application/json': ['.json'] } }] });
        invalidateBinding();await fileWrites;await writeToHandle(h, text);
        await setFileHandle(h);
        showToast('База данных сохранена в файл');
        return;
      } catch (e) { if (e?.name === 'AbortError') return; }
    }
    try { if (await downloadText(name, text, 'application/json')) showToast('База данных сохранена в файл'); }
    catch (err) { showToast(err.message, 'error'); }
  });

  /* базы внутри файла */
  $('#gdb-base')?.addEventListener('change', (e) => { currentBaseId = Number(e.target.value); selectedId = null; renderList(); });
  $('#gdb-base-new')?.addEventListener('click', async () => {
    const name = prompt('Название новой базы:', 'Новая база'); if (!name) return;
    const id = db.bases.reduce((m, b) => Math.max(m, b.id || 0), 0) + 1;
    db.bases.push({ id, name, games: [] }); currentBaseId = id;selectedId=null;
    await persist(); refreshUI();
  });
  $('#gdb-base-rename')?.addEventListener('click', async () => {
    const base = curBase(); if (!base) return;
    const name = prompt('Новое название базы:', base.name); if (!name) return;
    base.name = name; await persist(); refreshUI();
  });
  $('#gdb-base-del')?.addEventListener('click', async () => {
    const base = curBase(); if (!base) return;
    if (!confirm(`Удалить базу «${base.name}» и все её партии?`)) return;
    db.bases = db.bases.filter((b) => b.id !== base.id);
    if (!db.bases.length) db.bases.push({ id: 1, name: 'Мои партии', games: [] });
    currentBaseId = db.bases[0].id; selectedId = null;
    await persist(); refreshUI();
  });

  /* поиск/сортировка */
  $('#gdb-search-btn')?.addEventListener('click', () => { const inp = $('#gdb-search'); inp.hidden = !inp.hidden; if (!inp.hidden) inp.focus(); else { searchStr = ''; renderList(); } });
  $('#gdb-search')?.addEventListener('input', (e) => { searchStr = e.target.value; renderList(); });
  $('#gdb-sort')?.addEventListener('click', (e) => { sortMode = SORT_NEXT[sortMode]; e.currentTarget.title = SORT_TITLE[sortMode]; renderList(); });

  /* добавить партию — открывает диалог тегов (канал 'gdb' в main) */
  $('#gdb-add')?.addEventListener('click', () => {
    if (!curBase()) { showToast('Сначала создайте базу', 'error'); return; }
    document.dispatchEvent(new CustomEvent('app:gdb-add'));
  });

  $('#gdb-del')?.addEventListener('click', async () => {
    const base = curBase(); if (!base) return;
    if (!selectedId) { showToast('Сначала выберите партию в списке', 'error'); return; }
    base.games = base.games.filter((g) => g.id !== selectedId); selectedId = null;
    if(await persist()){renderBaseSelect();renderList();showToast('Партия удалена из базы');}
  });

  $('#gdb-list')?.addEventListener('click', async (e) => {
    const card = e.target.closest('.gdb-card'); if (!card) return;
    const base = curBase(); if (!base) return;
    const g = base.games.find((x) => x.id === Number(card.dataset.id)); if (!g) return;
    if(await loadPdnRef?.(g.pdn)){selectedId = g.id; renderList();}
  });
}

async function applyDbText(text,h=null){
 try{
   const next=normalizeDb(JSON.parse(text),{strict:true});
   if(db?.bases.some(b=>b.games.length)&&!confirm('Открыть другую базу? Сохраните текущую в файл при необходимости. Предыдущая рабочая копия будет сохранена.'))return false;
   await replaceDb(next,h);showToast('Открыта база данных «'+db.name+'»');return true;
 }catch(e){showToast('Файл не является корректной базой: '+e.message,'error');return false;}
}
async function buildPersonalIndex(){
 const version=indexGeneration,source=db,groups=new Map();let count=0;
 for(const b of source?.bases||[])for(const game of b.games||[]){
   if(version!==indexGeneration)return null;
   try{
     const parsed=parsePDN(game.pdn,{strict:true});if(parsed.headers.XRecovered)continue;
     let node=parsed.tree[0],seen=new Set(),line=[],cursor=node;while(cursor){line.push(moveToString(cursor.move));cursor=cursor.children[0];}
     const h=parsed.headers,id=await gameIdentity({white:h.White,black:h.Black,event:h.Event,site:h.Site,date:h.Date,round:h.Round,result:parsed.result,fen:stateToFEN(parsed.rootState),moves:line});
     while(node){
       const fen=stateToFEN(node.before),mv=normalizedMove(moveToString(node.move)),key=fen+'|'+mv;
       if(!seen.has(key)){
         seen.add(key);let byMove=groups.get(fen);if(!byMove)groups.set(fen,byMove=new Map());
         const g=byMove.get(mv)||{from:node.move.from,to:node.move.to,mv,w:0,d:0,l:0,unknown:0,total:0,records:[]};
         if(!g.records.some(x=>x.id===id)){const outcome=resultFor(fen[0],parsed.result||game.result);g[outcome]++;g.total++;g.records.push({id,outcome});}byMove.set(mv,g);
       }
       node=node.children[0];
     }
   }catch{}
   if(++count%12===0)await new Promise(r=>setTimeout(r,0));
 }
 return version===indexGeneration?groups:null;
}
export async function getGamesDbStats(fen){
 await ensureDb();
 if(!positionIndex)positionIndex=buildPersonalIndex().catch(()=>null);
 const index=await positionIndex;
 return index?[...(index.get(fen)?.values()||[])]:[];
}
