import {decodePDNFile} from './pdn-stream.js';
/**
 * @module library
 * База партий «Библиотека» на IndexedDB + админ-инструмент.
 * Поиск по FEN текущей позиции; выводятся ВСЕ найденные группы ходов.
 * Шапка — ход-кандидат с номером/цветом; под ним продолжение в нотации PDN
 * (номер один раз на пару). Клик по ходу — сыграть; «?» — карточка партии.
 * Админ (?admin=1): пакетная загрузка PDN (дубликаты — с вопросом о перезаписи),
 * экспорт games.json, удаление, перезагрузка из IndexedDB.
 */
import { nameToIdx, getLegalMoves, stateToFEN, initialState,getGameStatus } from './rules.js';
import { normalizedMove, resultFor, lookupMaster, masterGame, masterExamples,gameIdentity } from './master-index.js';
import { parsePDNBatch } from './pdn.js';
import { downloadText, saveFileWithPicker } from './storage.js';
import { showToast } from './toast.js';
import { idbAll, idbPut, idbDel, idbBulkPut, idbSeedIfEmpty, forLibraryPosition } from './idb.js';

const ADMIN_KEY = 'ru-checkers-analyzer:admin';

let games = [];
const lookupCache=new Map();
let queryToken=0,pendingQuery=null,renderToken=0;
let adminLoaded=false;const identityCache=new Map();let masterExcluded=null;
function invalidate(){queryToken++;lookupCache.clear();identityCache.clear();pendingQuery=null;}

let adminMode = false, historyRef = null;
let currentList = [], currentExamples=[];
let tipEl = null, libraryFilter=null, openGameRef=null, rootRequested=false;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const real = (v) => typeof v === 'string' && v.trim() !== '' && v.trim() !== '?';

function classify(side,result){return resultFor(side,result);}
const orderRes = (side, r) => ({ w: 0, d: 1, l: 2, unknown:3 }[classify(side, r)]);

export function initLibraryUI({ history, openGame }) {
  historyRef = history;openGameRef=openGame;
  const q = new URLSearchParams(location.search);
  try {
    if (q.get('admin') === '1') localStorage.setItem(ADMIN_KEY, '1');
    if (q.get('admin') === '0') localStorage.removeItem(ADMIN_KEY);
    adminMode = localStorage.getItem(ADMIN_KEY) === '1';
  } catch { adminMode = false; }
  if (adminMode) document.getElementById('menu-db')?.removeAttribute('hidden');

  wireAdmin();

  const body = document.getElementById('library-body');
  body?.addEventListener('click', async (e) => {
    if(e.target.closest('[data-library-reset]')){libraryFilter=null;renderLibrary();return;}
    const examples=e.target.closest('[data-library-examples]');if(examples){await showExamples(examples);return;}
    const builtin=e.target.closest('[data-library-game]');if(builtin){const item=currentExamples[Number(builtin.dataset.libraryGame)];if(item){try{await openGameRef?.(libraryPDN(item.g),item.p);}catch(err){showToast(err.message,'error');}}return;}
    const game=e.target.closest('[data-master-game]');if(game){const g=await masterGame(game.dataset.masterGame);if(g)await openGameRef?.(g.pdn,Number(game.dataset.masterPly));return;}
    const h = e.target.closest('.open-help');
    if (h) {
      e.stopPropagation();
      const i = Number(h.dataset.i);
      const g = currentList[i];
      if (!g) return;
      if (tipEl && !tipEl.hidden && tipEl.dataset.for === 'L' + i) { hideTip(); return; }
      showTip(h, gameMetaHTML(g), 'L' + i);
      return;
    }
    const mv = e.target.closest('.lib-move');
    if (mv) playLibraryMove(mv.dataset.move || mv.textContent);
  });
  body?.addEventListener('scroll', hideTip, { passive: true });
  document.addEventListener('click', (e) => { if (tipEl && !tipEl.hidden && !e.target.closest('.open-help')) hideTip(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hideTip(); });
  window.addEventListener('resize', hideTip);

  document.addEventListener('click',e=>{if(e.target.closest('[data-tab="library-panel"]')){rootRequested=true;renderLibrary();}});
  document.addEventListener('app:sync',()=>renderLibrary());
  renderLibrary();
  return {showMove(move){rootRequested=true;libraryFilter={fen:stateToFEN(historyRef.currentState),move:normalizedMove(move)};renderLibrary();},refresh(){invalidate();renderLibrary();}};
}
async function loadAdminDB(){
 await idbSeedIfEmpty();
 games=await idbAll('libraryGames');adminLoaded=true;
}
// Read bounded IndexedDB pages. Do not hold 48 MB of JSON + all FEN strings
// and a 500k-entry in-memory index alongside the engine in the renderer.
function lookup(fen){
 if(lookupCache.has(fen)){const r=lookupCache.get(fen);lookupCache.delete(fen);lookupCache.set(fen,r);return Promise.resolve(r);}
 if(pendingQuery?.fen===fen)return pendingQuery.promise;
 const token=++queryToken;
 const promise=(async()=>{
   const groups=new Map(),side=fen[0].toLowerCase();
   await forLibraryPosition(fen,game=>{
     if(token!==queryToken)return false;
     const seen=new Set();
     for(let p=0;p<(game.plies||[]).length;p++){
       const row=game.plies[p];if(row.fen!==fen)continue;
       const mv=normalizedMove(row.m);if(seen.has(mv))continue;seen.add(mv);
       const sq=mv.split(/[:-]/),g=groups.get(mv)||{mv,from:nameToIdx(sq[0]),to:nameToIdx(sq.at(-1)),w:0,d:0,l:0,unknown:0,total:0,best:null,ids:[]};
       const c=classify(side,game.result);g[c]++;g.total++;
       let identity=identityCache.get(game.id);if(!identity){identity=gameIdentity({white:game.white??'?',black:game.black??'?',date:game.date??'?',event:game.event??'?',round:game.round??'?',result:game.result,fen:game.plies[0].fen,moves:game.plies.map(p=>p.m)});identityCache.set(game.id,identity);}g.ids.push(identity);
       if(!g.best||orderRes(side,game.result)<orderRes(side,g.best.g.result))g.best={g:game,p};groups.set(mv,g);
     }
   });
   if(token!==queryToken)return [];
   const result=await Promise.all([...groups.values()].map(async g=>({...g,ids:await Promise.all(g.ids||[])})));
   lookupCache.set(fen,result);while(lookupCache.size>64)lookupCache.delete(lookupCache.keys().next().value);
   return result;
 })().finally(()=>{if(pendingQuery?.token===token)pendingQuery=null;});
 pendingQuery={fen,token,promise};return promise;
}
function gameMetaHTML(g) {
  const pr = { white: false, black: false, draw: false };
  if (g.result === '1-0' || g.result === '2-0') pr.white = true;
  else if (g.result === '0-1' || g.result === '0-2') pr.black = true;
  else if (g.result === '1/2-1/2' || g.result === '1-1') pr.draw = true;
  let html = `<div class="meta-match"><div class="meta-players">
    <div class="meta-player${pr.white ? ' win' : pr.black ? ' lose' : ''}"><span class="meta-disc disc-white"></span><span class="pname">${esc(g.white)}</span></div>
    <div class="meta-player${pr.black ? ' win' : pr.white ? ' lose' : ''}"><span class="meta-disc disc-black"></span><span class="pname">${esc(g.black)}</span></div>
  </div><span class="meta-score${pr.draw ? ' draw' : ''}">${esc(g.result || '*')}</span></div>`;
  const chips = [];
  if (real(g.event)) chips.push(g.event);
  if (real(g.site)) chips.push(g.site);
  if (real(g.date)) chips.push(g.date);
  if (real(g.round)) chips.push('Тур ' + g.round);
  if (chips.length) html += `<div class="meta-tags">${chips.map((v) => `<span class="meta-chip"><span class="chip-val">${esc(v)}</span></span>`).join('')}</div>`;
  return html;
}

async function renderLibrary() {
  const body = document.getElementById('library-body');
  const cnt = document.getElementById('library-count');
  if (!body || document.getElementById('library-panel')?.hidden) return;
  const token=++renderToken;
  hideTip();

  currentList = [];currentExamples=[];
  const state = historyRef.currentState;
  const fen = stateToFEN(state);
  if(libraryFilter?.fen!==fen)libraryFilter=null;
  if(!rootRequested&&!libraryFilter&&historyRef.isEmpty&&fen===stateToFEN(initialState())){if(cnt)cnt.textContent='0';body.innerHTML='<div class="lib-empty">Выберите вкладку или сделайте ход — покажу партии из библиотеки</div>';return;}
  body.innerHTML='<div class="lib-empty">Читаем библиотеку…</div>';
  let arr;
  try{const base=await lookup(fen),excluded=new Set(base.flatMap(g=>g.ids||[])),imported=await lookupMaster(fen,0,excluded);if(token!==renderToken)return;masterExcluded=excluded;const merged=new Map(base.map(g=>[g.mv,{...g}]));for(const g of imported){const old=merged.get(g.move)||{mv:g.move,total:0,w:0,d:0,l:0,unknown:0,best:null};old.imported=g;merged.set(g.move,old);}arr=[...merged.values()];}catch(e){if(token===renderToken)body.textContent='Ошибка библиотеки: '+e.message;return;}
  if(token!==renderToken||stateToFEN(historyRef.currentState)!==fen)return;
  if(libraryFilter)arr=arr.filter(g=>g.mv===libraryFilter.move);
  arr=arr.slice().sort((a,b)=>(b.w+(b.imported?.w||0)-a.w-(a.imported?.w||0))||(b.total+(b.imported?.total||0)-a.total-(a.imported?.total||0)));
  const filter=libraryFilter?'<div class="lib-filter"><span>Ход: '+esc(libraryFilter.move)+'</span><button class="set-opt" data-library-reset>Все ходы</button></div>':'';

  if (cnt) cnt.textContent = String(arr.length);
  if (!arr.length) { body.innerHTML = filter+'<div class="lib-empty">В библиотеке нет партий с этим ходом из позиции</div>'; return; }

  const curPly = state.plies;
  const hn = Math.floor(curPly / 2) + 1;
  const headNum = curPly % 2 === 0 ? `${hn}.` : `${hn}…`;

  body.innerHTML = filter+arr.map((g, i) => {
    const best=g.best;
    if(best){currentList[i]=best.g;currentExamples[i]=best;}
    const startPly = best?.g.startPly ?? 0;
    const parts = [];
    const upto = best?Math.min(best.g.plies.length, best.p + 1 + 8):0;
    for (let k = (best?.p??0) + 1; k < upto; k++) {
      const ply = startPly + k;
      const num = Math.floor(ply / 2) + 1;
      const first = k === best.p + 1;
      const pre = ply % 2 === 0 ? `${num}. ` : (first ? `${num}… ` : '');
      parts.push(pre + best.g.plies[k].m);
    }
    const seq = parts.join(' ') || '—';
    return `<div class="lib-group">
      <div class="lib-head">
        <span class="lib-move" data-move="${esc(g.mv)}" title="Сыграть этот ход">${headNum} ${esc(g.mv)}</span>
        <span class="lib-head-right">
          ${best?`<span class="lib-stat">${g.total} · ${g.w}–${g.d}–${g.l}${g.unknown?' · ? '+g.unknown:''}</span><button class="open-help" data-i="${i}" title="Данные партии" aria-label="Данные партии">?</button>`:''}
        </span>
      </div>
      ${best?`<div class="open-line">${esc(seq)}</div><button class="set-opt lib-game" data-library-game="${i}"><span>${esc(best.g.white)} — ${esc(best.g.black)}</span><span>${esc(best.g.result)}</span><small>${esc(best.g.event)} · ${esc(best.g.date)}</small></button>`:''}
      ${g.imported?`<button class="set-opt lib-imported" data-library-examples="${esc(g.mv)}" data-offset="0" data-total="${g.imported.total}">Добавленные: ${g.imported.total} · ${g.imported.w}–${g.imported.d}–${g.imported.l}${g.imported.unknown?' · ? '+g.imported.unknown:''}</button><div class="lib-examples"></div>`:''}
    </div>`;
  }).join('');
}

// Built-in records contain validated mainline moves and starting FEN.
export function libraryPDN(game){
 const headers={Event:game.event,Site:game.site,Date:game.date,Round:game.round,White:game.white,Black:game.black,Result:game.result||'*',GameType:game.gameType||'25',SetUp:'1',FEN:game.plies[0].fen};
 const tags=Object.entries(headers).map(([k,v])=>'['+k+' "'+String(v??'?').replace(/\\/g,'\\\\').replace(/"/g,'\\"').replace(/[\r\n]/g,' ')+'"]').join('\n');
 const plies=game.plies.map((r,i)=>{const p=(game.startPly||0)+i;return (p%2===0?(Math.floor(p/2)+1)+'. ':i===0?(Math.floor(p/2)+1)+'... ':'')+r.m;});
 return tags+'\n\n'+plies.join(' ')+' '+headers.Result;
}

async function showExamples(btn){
 const group=btn.closest('.lib-group'),target=group.querySelector('.lib-examples');
 const move=btn.dataset.libraryExamples,offset=Number(btn.dataset.offset),total=Number(btn.dataset.total);
 if(!offset&&target.childElementCount){target.replaceChildren();return;}
 btn.disabled=true;
 try{
  const fen=stateToFEN(historyRef.currentState),refs=await masterExamples(fen,move,offset,20,masterExcluded);
  const records=await Promise.all(refs.map(r=>masterGame(r.gameId)));
  if(!target.isConnected||stateToFEN(historyRef.currentState)!==fen)return;
  target.querySelector('[data-library-examples]')?.remove();
  target.insertAdjacentHTML('beforeend',records.map((g,i)=>g?'<button class="lib-game set-opt" data-master-game="'+esc(g.id)+'" data-master-ply="'+refs[i].ply+'"><span>'+esc(g.white)+' — '+esc(g.black)+'</span><span>'+esc(g.result)+'</span><small>'+esc(g.event)+' · '+esc(g.date)+'</small></button>':'').join(''));
  const next=offset+refs.length;
  if(next<total)target.insertAdjacentHTML('beforeend','<button class="set-opt" data-library-examples="'+esc(move)+'" data-offset="'+next+'" data-total="'+total+'">Ещё '+(total-next)+'</button>');
 }catch(e){showToast('Библиотека: '+e.message,'error');}finally{btn.disabled=false;}
}

function playLibraryMove(moveStr) {
  if (!historyRef || !moveStr) return;
  const clean = String(moveStr).replace(/^\s*\d+[.…]+\s*/, '').trim();
  const state = historyRef.currentState;
  if(getGameStatus(state).over){showToast('Партия завершена');return;}
  const squares = clean.toLowerCase().split(/[x:×-]/);
  if (squares.length < 2) return;
  const from = nameToIdx(squares[0]);
  const to = nameToIdx(squares[squares.length - 1]);
  const path = squares.map(nameToIdx);
  const candidates = getLegalMoves(state).filter((m) => m.from === from && m.to === to);
  if (!candidates.length) { showToast('Этот ход недоступен в текущей позиции', 'error'); return; }
  const move=candidates.find(m=>m.path.length===path.length&&m.path.every((s,i)=>s===path[i]));
  if(!move){showToast('Неоднозначный маршрут из библиотеки','error');return;}
  historyRef.addMove(move);
}

function ensureTip() {
  if (!tipEl) {
    tipEl = document.createElement('div');
    tipEl.id = 'lib-tip'; tipEl.className = 'open-tip'; tipEl.hidden = true;
    document.body.appendChild(tipEl);
    tipEl.addEventListener('click', (e) => e.stopPropagation());
  }
  return tipEl;
}
function hideTip() { if (tipEl) tipEl.hidden = true; }
function showTip(btn, html, key) {
  const tip = ensureTip();
  tip.innerHTML = html; tip.dataset.for = key; tip.hidden = false;
  const r = btn.getBoundingClientRect();
  const tw = tip.offsetWidth, th = tip.offsetHeight;
  let left = r.left - tw - 10;
  if (left < 8) left = Math.max(8, Math.min(r.left, window.innerWidth - tw - 8));
  let top = r.top - 4;
  if (top + th > window.innerHeight - 8) top = window.innerHeight - th - 8;
  if (top < 8) top = 8;
  tip.style.left = left + 'px'; tip.style.top = top + 'px';
}

/* ── админ ── */
function moveStrOf(n) {
  const sep = n.move.isCapture ? ':' : '-';
  return n.move.path.map((i) => 'abcdefgh'[i % 8] + (Math.floor(i / 8) + 1)).join(sep);
}

async function validateAndAddBatch(text) {
  if(!adminLoaded)await loadAdminDB();
  const parsed = parsePDNBatch(text);
  const newGames = [], dups = [];
  let skipped = 0; const errors = [];
  for (const game of parsed) {
    if (game.error) { skipped++; errors.push(game.error); continue; }
    const line = []; let n = game.tree[0];
    while (n) { line.push(n); n = n.children[0]; }
    if (!line.length) { skipped++; continue; }
    const plies = line.map((n) => ({ m: moveStrOf(n), fen: stateToFEN(n.before) }));
    const h = game.headers;
    const sig = [h.White,h.Black,h.Date,h.Event,h.Round,game.result,plies[0].fen,plies.map(p=>p.m).join(' ')].join('|');
    const rec = { sig, event: h.Event || '?', site: h.Site || '?', date: h.Date || '?', round: h.Round || '?', white: h.White || '?', black: h.Black || '?', result: game.result, gameType: h.GameType || '25', startPly: line[0].before.plies, plies };
    const existing = games.find((g) => g.sig === sig);
    if (existing) { dups.push({ oldId: existing.id, rec }); continue; }
    if(newGames.some(g=>g.sig===sig)){skipped++;continue;}newGames.push(rec);
  }
  // перезапись дубликатов — с вопросом пользователю
  if (dups.length && confirm(`Найдено совпадающих партий: ${dups.length}. Перезаписать их в библиотеке?`)) {
    for (const d of dups) newGames.push({...d.rec,id:d.oldId});
  } else if (dups.length) {
    skipped += dups.length;
  }
  if (newGames.length) await idbBulkPut('libraryGames', newGames);
  games = await idbAll('libraryGames');
  invalidate(); renderAdmin(); renderLibrary();
  const added = newGames.length;
  if (added && !skipped) showToast(`Загружено партий: ${added}`);
  else if (added) showToast(`Загружено: ${added}, пропущено: ${skipped}`, 'error', 5000);
  else showToast(`Пропущено партий: ${skipped}. ${errors.slice(0, 2).join('; ')}`, 'error', 6000);
}

function renderAdmin() {
  const c = document.getElementById('db-count'); if (c) c.textContent = String(games.length);
  const list = document.getElementById('db-list'); if (!list) return;
  if (!games.length) { list.innerHTML = '<div class="lib-empty">База пуста</div>'; return; }
  list.innerHTML = games.map((g) =>
    `<div class="db-row"><span class="db-name">${esc(g.white)} — ${esc(g.black)} · ${esc(g.event)} ${esc(String(g.date).slice(0, 4))} · ${esc(g.result)}</span><button class="db-del" data-del="${g.id}" title="Удалить">✕</button></div>`).join('');
}

function wireAdmin() {
  document.getElementById('menu-db')?.addEventListener('click',async()=>{document.getElementById('db-modal').hidden=false;try{await loadAdminDB();renderAdmin();}catch(e){showToast(e.message,'error');}});
  document.getElementById('db-modal')?.addEventListener('click', (e) => { if(e.target.id==='db-modal'||e.target.closest('[data-close]')){document.getElementById('db-modal').hidden=true;games=[];adminLoaded=false;} });
  document.getElementById('db-add-file')?.addEventListener('click', () => document.getElementById('db-file-input').click());
  document.getElementById('db-file-input')?.addEventListener('change', async (e) => {
    const f = e.target.files?.[0]; if (!f) return;
    try { await validateAndAddBatch(await decodePDNFile(f)); } catch (err) { showToast(err.message, 'error', 4200); }
    e.target.value = '';
  });
  document.getElementById('db-add-text')?.addEventListener('click', async () => {
    const t = document.getElementById('db-paste').value;
    try { await validateAndAddBatch(t); document.getElementById('db-paste').value = ''; } catch (err) { showToast(err.message, 'error', 4200); }
  });
  document.getElementById('db-export')?.addEventListener('click', async () => {
    let res; try { if(!adminLoaded)await loadAdminDB();res = await saveFileWithPicker('games.json', JSON.stringify({ version: 1, games }, null, 1), 'application/json', { description: 'Библиотека партий', extensions: ['.json'] }); } catch (err) { showToast(err.message, 'error'); return; }
    if (res) showToast('games.json выгружен — положите файл в data/ и добавьте в manifest.json');
  });
  document.getElementById('db-reload')?.addEventListener('click', async () => { games = await idbAll('libraryGames'); invalidate(); renderAdmin(); renderLibrary(); showToast('Библиотека перечитана из IndexedDB'); });
  document.getElementById('db-list')?.addEventListener('click', async (e) => {
    const d = e.target.closest('[data-del]'); if (!d) return;
    await idbDel('libraryGames', Number(d.dataset.del));
    games = await idbAll('libraryGames');
    invalidate(); renderAdmin(); renderLibrary();
  });
}

export async function getLibraryStats(fen){
 const rows=await lookup(fen);
 return rows.map(({best,...stats})=>stats);
}
