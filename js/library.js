/**
 * @module library
 * База партий «Библиотека» на IndexedDB + админ-инструмент.
 * Поиск по FEN текущей позиции; выводятся ВСЕ найденные группы ходов.
 * Шапка — ход-кандидат с номером/цветом; под ним продолжение в нотации PDN
 * (номер один раз на пару). Клик по ходу — сыграть; «?» — карточка партии.
 * Админ (?admin=1): пакетная загрузка PDN (дубликаты — с вопросом о перезаписи),
 * экспорт games.json, удаление, перезагрузка из IndexedDB.
 */
import { nameToIdx, getLegalMoves, stateToFEN } from './engine.js';
import { parsePDNBatch } from './pdn.js';
import { downloadText, saveFileWithPicker } from './storage.js';
import { showToast } from './toast.js';
import { idbAll, idbPut, idbDel, idbBulkPut, idbSeedIfEmpty } from './idb.js';

const ADMIN_KEY = 'ru-checkers-analyzer:admin';

let games = [], index = new Map();
let adminMode = false, historyRef = null;
let currentList = [];
let tipEl = null;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const real = (v) => typeof v === 'string' && v.trim() !== '' && v.trim() !== '?';

function classify(side, result) {
  const w = result === '1-0' || result === '2-0';
  const b = result === '0-1' || result === '0-2';
  if (result === '1/2-1/2' || result === '1-1' || result === '0-0') return 'd';
  return ((side === 'w' && w) || (side === 'b' && b)) ? 'w' : 'l';
}
const orderRes = (side, r) => ({ w: 0, d: 1, l: 2 }[classify(side, r)]);

export function initLibraryUI({ history }) {
  historyRef = history;
  const q = new URLSearchParams(location.search);
  try {
    if (q.get('admin') === '1') localStorage.setItem(ADMIN_KEY, '1');
    if (q.get('admin') === '0') localStorage.removeItem(ADMIN_KEY);
    adminMode = localStorage.getItem(ADMIN_KEY) === '1';
  } catch { adminMode = false; }
  if (adminMode) document.getElementById('menu-db')?.removeAttribute('hidden');

  wireAdmin();

  const body = document.getElementById('library-body');
  body?.addEventListener('click', (e) => {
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

  loadDB().then(() => {
    if (adminMode) renderAdmin();
    document.addEventListener('app:sync', () => renderLibrary());
    renderLibrary();
  });
}

async function loadDB() {
  await idbSeedIfEmpty();
  games = await idbAll('libraryGames');
  buildIndex();
}

function buildIndex() {
  index = new Map();
  games.forEach((g, gi) => (g.plies || []).forEach((p, pi) => {
    const a = index.get(p.fen) || []; a.push({ g: gi, p: pi }); index.set(p.fen, a);
  }));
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

function renderLibrary() {
  const body = document.getElementById('library-body');
  const cnt = document.getElementById('library-count');
  if (!body) return;
  hideTip();

  const played = [];
  let n = historyRef.current;
  while (n && n.move) { played.unshift(n.move); n = n.parent; }

  currentList = [];
  if (!played.length) {
    if (cnt) cnt.textContent = '0';
    body.innerHTML = '<div class="lib-empty">Сделайте ход — покажу ходы из базы</div>';
    return;
  }

  const state = historyRef.currentState;
  const fen = stateToFEN(state);
  const side = state.turn;
  const rows = (index.get(fen) || []).map((e) => ({ g: games[e.g], p: e.p }));

  const groups = new Map();
  for (const r of rows) {
    const mv = r.g.plies[r.p].m;
    const g = groups.get(mv) || { mv, rows: [], w: 0, d: 0, l: 0 };
    const c = classify(side, r.g.result);
    if (c === 'w') g.w++; else if (c === 'd') g.d++; else g.l++;
    g.rows.push(r); groups.set(mv, g);
  }
  const arr = [...groups.values()].sort((a, b) => (b.w - a.w) || (b.rows.length - a.rows.length));

  if (cnt) cnt.textContent = String(arr.length);
  if (!arr.length) { body.innerHTML = '<div class="lib-empty">В базе нет ходов из этой позиции</div>'; return; }

  const curPly = state.plies;
  const hn = Math.floor(curPly / 2) + 1;
  const headNum = curPly % 2 === 0 ? `${hn}.` : `${hn}…`;

  body.innerHTML = arr.map((g, i) => {
    const best = g.rows.slice().sort((a, b) => orderRes(side, a.g.result) - orderRes(side, b.g.result))[0];
    currentList[i] = best.g;
    const startPly = best.g.startPly ?? 0;
    const parts = [];
    const upto = Math.min(best.g.plies.length, best.p + 1 + 8);
    for (let k = best.p + 1; k < upto; k++) {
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
          <span class="lib-stat">${g.rows.length} · ${g.w}–${g.d}–${g.l}</span>
          <button class="open-help" data-i="${i}" title="Данные партии" aria-label="Данные партии">?</button>
        </span>
      </div>
      <div class="open-line">${esc(seq)}</div>
    </div>`;
  }).join('');
}

function playLibraryMove(moveStr) {
  if (!historyRef || !moveStr) return;
  const clean = String(moveStr).replace(/^\s*\d+[.…]+\s*/, '').trim();
  const state = historyRef.currentState;
  const squares = clean.toLowerCase().split(/[x:×-]/);
  if (squares.length < 2) return;
  const from = nameToIdx(squares[0]);
  const to = nameToIdx(squares[squares.length - 1]);
  const path = squares.map(nameToIdx);
  const candidates = getLegalMoves(state).filter((m) => m.from === from && m.to === to);
  if (!candidates.length) { showToast('Этот ход недоступен в текущей позиции', 'error'); return; }
  const move = candidates.find((m) => m.path.length === path.length && m.path.every((s, i) => s === path[i])) || candidates[0];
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
    const sig = [h.White, h.Black, h.Date, h.Event, game.result, plies.map((p) => p.m).join(' ')].join('|');
    const rec = { sig, event: h.Event || '?', site: h.Site || '?', date: h.Date || '?', round: h.Round || '?', white: h.White || '?', black: h.Black || '?', result: game.result, gameType: h.GameType || '25', startPly: line[0].before.plies, plies };
    const existing = games.find((g) => g.sig === sig);
    if (existing) { dups.push({ oldId: existing.id, rec }); continue; }
    newGames.push(rec);
  }
  // перезапись дубликатов — с вопросом пользователю
  if (dups.length && confirm(`Найдено совпадающих партий: ${dups.length}. Перезаписать их в библиотеке?`)) {
    for (const d of dups) { await idbDel('libraryGames', d.oldId); newGames.push(d.rec); }
  } else if (dups.length) {
    skipped += dups.length;
  }
  if (newGames.length) await idbBulkPut('libraryGames', newGames);
  games = await idbAll('libraryGames');
  buildIndex(); renderAdmin(); renderLibrary();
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
  document.getElementById('menu-db')?.addEventListener('click', () => { document.getElementById('db-modal').hidden = false; renderAdmin(); });
  document.getElementById('db-modal')?.addEventListener('click', (e) => { if (e.target.id === 'db-modal' || e.target.closest('[data-close]')) document.getElementById('db-modal').hidden = true; });
  document.getElementById('db-add-file')?.addEventListener('click', () => document.getElementById('db-file-input').click());
  document.getElementById('db-file-input')?.addEventListener('change', async (e) => {
    const f = e.target.files?.[0]; if (!f) return;
    try { await validateAndAddBatch(await f.text()); } catch (err) { showToast(err.message, 'error', 4200); }
    e.target.value = '';
  });
  document.getElementById('db-add-text')?.addEventListener('click', async () => {
    const t = document.getElementById('db-paste').value;
    try { await validateAndAddBatch(t); document.getElementById('db-paste').value = ''; } catch (err) { showToast(err.message, 'error', 4200); }
  });
  document.getElementById('db-export')?.addEventListener('click', async () => {
    let res; try { res = await saveFileWithPicker('games.json', JSON.stringify({ version: 1, games }, null, 1), 'application/json', { description: 'Библиотека партий', extensions: ['.json'] }); } catch (err) { showToast(err.message, 'error'); return; }
    if (res) showToast('games.json выгружен — положите файл в data/ и добавьте в manifest.json');
  });
  document.getElementById('db-reload')?.addEventListener('click', async () => { games = await idbAll('libraryGames'); buildIndex(); renderAdmin(); renderLibrary(); showToast('Библиотека перечитана из IndexedDB'); });
  document.getElementById('db-list')?.addEventListener('click', async (e) => {
    const d = e.target.closest('[data-del]'); if (!d) return;
    await idbDel('libraryGames', Number(d.dataset.del));
    games = await idbAll('libraryGames');
    buildIndex(); renderAdmin(); renderLibrary();
  });
}

export function getLibraryStats(fen) {
  const side = fen[0].toLowerCase() === 'b' ? 'b' : 'w';
  const rows = (index.get(fen) || []).map((e) => ({ g: games[e.g], p: e.p }));
  const groups = new Map();
  for (const r of rows) {
    const mv = r.g.plies[r.p].m;
    const sq = mv.toLowerCase().split(/[x:×-]/);
    const from = nameToIdx(sq[0]), to = nameToIdx(sq[sq.length - 1]);
    const g = groups.get(from + '-' + to) || { from, to, mv, w: 0, d: 0, l: 0, total: 0 };
    const c = classify(side, r.g.result);
    if (c === 'w') g.w++; else if (c === 'd') g.d++; else g.l++;
    g.total++; groups.set(from + '-' + to, g);
  }
  return [...groups.values()];
}

export function sampleGames(n){
  const idx=[...games.keys()], out=[];
  for (let i=0; i<n && idx.length; i++){
    const g=games[idx.splice((Math.random()*idx.length)|0,1)[0]];
    out.push({ moves: g.plies.map(p=>p.m), result: g.result });
  }
  return out;
}